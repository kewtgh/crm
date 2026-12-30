-- Owner provisioned only. NULL cohort denotes product-level work, never a wildcard.
create table public.product_duties(
 id uuid primary key default gen_random_uuid(),workspace_id uuid not null,
 user_id uuid not null references app_auth.accounts(id),product_id uuid not null,cohort_id uuid,
 plan_id uuid,entity_id uuid,kind text not null check(kind in ('PLAN','USAGE')),
 starts timestamptz not null default now(), expires timestamptz not null check(isfinite(expires) and expires>starts),
 approval_reference text not null check(length(trim(approval_reference)) between 1 and 128),revoked_at timestamptz,
 check((kind='PLAN' and plan_id is null and entity_id is null) or (kind='USAGE' and plan_id is not null and entity_id is not null)),
 foreign key(workspace_id,product_id) references public.products(workspace_id,id),
 foreign key(workspace_id,cohort_id) references public.product_cohorts(workspace_id,id),
 foreign key(workspace_id,plan_id) references public.operating_plans(workspace_id,id),
 foreign key(workspace_id,entity_id) references public.revenue_reporting_profiles(workspace_id,reporting_entity_id)
);
create unique index product_duty_scope on public.product_duties(workspace_id,user_id,product_id,cohort_id,plan_id,entity_id)
 nulls not distinct where revoked_at is null;
alter table public.product_duties enable row level security;
revoke all on public.product_duties from public,crm_app,crm_system,crm_worker;
create function public.duty_guard() returns trigger language plpgsql set search_path=pg_catalog,public as $$
begin
 if tg_op='DELETE' or (tg_op='UPDATE' and (old.revoked_at is not null or new.revoked_at is null or
    (to_jsonb(old)-'revoked_at')<>(to_jsonb(new)-'revoked_at'))) then raise exception 'DUTY_LOCKED'; end if;
 if tg_op='INSERT' and (not exists(select from public.workspace_memberships where workspace_id=new.workspace_id
     and user_id=new.user_id and status='ACTIVE' and role::text=case new.kind when 'PLAN' then 'OPERATIONS_MANAGER' else 'OPERATIONS_SPECIALIST' end)
   or not exists(select from public.products where workspace_id=new.workspace_id and id=new.product_id and archived_at is null)
   or new.cohort_id is not null and not exists(select from public.product_cohorts where id=new.cohort_id and product_id=new.product_id and archived_at is null)
   or new.plan_id is not null and not exists(select from public.operating_plans where id=new.plan_id and product_id=new.product_id
     and cohort_id is not distinct from new.cohort_id and status in ('PREPARING','IN_OPERATION','UNDER_REVIEW'))
   or new.entity_id is not null and not exists(select from public.revenue_reporting_profiles where workspace_id=new.workspace_id
    and reporting_entity_id=new.entity_id and status='ACTIVE')) then raise exception 'DUTY_INVALID'; end if;
 if tg_op='UPDATE' then new.revoked_at:=clock_timestamp();end if;
 insert into public.audit_events(workspace_id,action,entity_type,entity_id,after_data)
 values(new.workspace_id,'PRODUCT_DUTY_'||tg_op,'PRODUCT_DUTY',new.id,jsonb_build_object('kind',new.kind,'operator',session_user));
 return new;
end $$;
create trigger duty_history before insert or update or delete on public.product_duties for each row execute function public.duty_guard();
revoke all on function public.duty_guard() from public,crm_app,crm_system,crm_worker;

create function public.assigned_product_work() returns table(duty uuid,kind text,product uuid,cohort uuid,plan uuid,entity uuid,caption text)
 language sql stable security definer set search_path=pg_catalog,public as $$
 select d.id,d.kind,d.product_id,d.cohort_id,d.plan_id,d.entity_id,concat_ws(' · ',p.code,p.name_zh,p.name_en,c.code,o.title,r.legal_name)
 from public.product_duties d join public.products p on p.id=d.product_id and p.archived_at is null
 left join public.product_cohorts c on c.id=d.cohort_id and c.product_id=p.id and c.archived_at is null
 left join public.operating_plans o on o.id=d.plan_id and o.status in ('PREPARING','IN_OPERATION','UNDER_REVIEW')
 left join public.revenue_reporting_profiles r on r.workspace_id=d.workspace_id and r.reporting_entity_id=d.entity_id and r.status='ACTIVE'
 where d.workspace_id=public.current_workspace_id() and d.user_id=app_auth.current_user_id()
  and current_setting('app.aal',true)='aal2' and d.revoked_at is null and d.starts<=now() and d.expires>now()
  and (d.cohort_id is null or c.id is not null)
  and ((d.kind='PLAN' and public.ai_actor_role(d.workspace_id)='OPERATIONS_MANAGER')
   or (d.kind='USAGE' and public.ai_actor_role(d.workspace_id)='OPERATIONS_SPECIALIST' and o.id is not null and r.id is not null))
$$;
revoke all on function public.assigned_product_work() from public,crm_system,crm_worker;
grant execute on function public.assigned_product_work() to crm_app;
create policy delegated_plans on public.operating_plans for select to crm_app using(
 workspace_id=public.current_workspace_id() and owner_id=app_auth.current_user_id() and
 exists(select from public.assigned_product_work() d where d.kind='PLAN' and d.product=product_id and d.cohort is not distinct from cohort_id));

-- Only non-monetary fields of the recorder's own usage in a still-live assignment.
create function public.personal_usage(target uuid,offset_rows integer) returns table(id uuid,revision int,title text,
 quantity numeric,unit text,occurred date,status text) language sql stable security definer set search_path=pg_catalog,public as $$
 select u.id,u.revision,u.title,u.quantity,u.unit,u.occurred,u.status from public.assigned_product_work() d
 join public.cost_records u on u.kind='USAGE' and u.maker=app_auth.current_user_id() and u.plan_id=d.plan and u.entity_id=d.entity
  and u.product_id=d.product and u.cohort_id is not distinct from d.cohort
 where d.duty=target and d.kind='USAGE' order by u.created_at desc,u.id limit 13 offset greatest(offset_rows,0)
$$;
revoke all on function public.personal_usage(uuid,int) from public,crm_system,crm_worker;
grant execute on function public.personal_usage(uuid,int) to crm_app;

-- These private checks run before receipt lookup, with the same write locks as the domain commands.
create function public.delegated_plan(cmd jsonb) returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
declare pid uuid;cid uuid;
begin
 if cmd->>'op'='create' then pid:=(cmd->>'product')::uuid;cid:=(cmd->>'cohort')::uuid;
 elsif cmd->>'op' in ('edit','add','submit','start','verify','review','close') then
  select product_id,cohort_id into pid,cid from public.operating_plans where id=(cmd->>'id')::uuid and workspace_id=public.current_workspace_id()
    and owner_id=app_auth.current_user_id() for update;
 else return false;end if;
 perform 1 from public.product_duties g join public.assigned_product_work() d on g.id=d.duty where d.kind='PLAN' and d.product=pid
  and d.cohort is not distinct from cid and g.revoked_at is null for share of g;
 return found;
end $$;
create function public.delegated_usage(cmd jsonb) returns boolean language plpgsql security definer set search_path=pg_catalog,public as $$
declare p uuid;h uuid;o uuid;
begin
 if cmd->>'op'='create' and cmd->>'kind'='USAGE' and cmd->>'origin'='OPERATIONS' and cmd->>'line'='1'
  and cmd->>'unit' in ('HOUR','SESSION','DAY','PIECE','PERSON_VISIT')
  and cmd->>'occurred'=cmd->>'starts' and cmd->>'starts'=cmd->>'ends' and cmd->>'quantity' ~ '[1-9]'
  and length(trim(cmd->>'basis')) between 1 and 80 and length(trim(cmd->>'document')) between 1 and 80 and
  cmd-array['requestKey','op','kind','entity','product','cohort','plan','occurred','starts','ends','title','resource','basis','origin','line','document','quantity','unit','reason']='{}'::jsonb then
   p:=(cmd->>'product')::uuid;h:=(cmd->>'cohort')::uuid;o:=(cmd->>'plan')::uuid;
 elsif cmd->>'op'='submit' and cmd-array['requestKey','op','id','revision','entity','reason']='{}'::jsonb then
   select product_id,cohort_id,plan_id into p,h,o from public.cost_records where workspace_id=public.current_workspace_id()
    and id=(cmd->>'id')::uuid and entity_id=(cmd->>'entity')::uuid and kind='USAGE' and maker=app_auth.current_user_id() for update;
 else return false;end if;
 perform 1 from public.product_duties g join public.assigned_product_work() d on g.id=d.duty
 join public.operating_plans pl on pl.id=d.plan
 where d.kind='USAGE' and d.entity=(cmd->>'entity')::uuid and d.product=p and d.plan=o and d.cohort is not distinct from h
  and g.revoked_at is null and pl.status in ('PREPARING','IN_OPERATION','UNDER_REVIEW') for share of g,pl;
 return found;
end $$;
revoke all on function public.delegated_usage(jsonb),public.delegated_plan(jsonb) from public,crm_app,crm_system,crm_worker;

-- Patch only the admission predicates. Abort upgrade if either authoritative body changed.
do $$
declare original text; patched text;
begin
 original:=pg_get_functiondef('public.operating_commit(jsonb,uuid)'::regprocedure);
 patched:=replace(original,'or public.improvement_manager() is not true','or (public.improvement_manager() is not true and not public.delegated_plan(cmd))');
 if original=patched then raise exception 'OPS_CONTRACT_CHANGED';end if;
 execute patched;
 original:=pg_get_functiondef('public.cost_commit(jsonb,uuid)'::regprocedure);
 patched:=replace(original,'if not found or public.cost_access(ent) is not true or public.revenue_has_authority(ent,',
 'if not found or ((public.cost_access(ent) is not true or public.revenue_has_authority(ent,');
 if original=patched then raise exception 'COST_CONTRACT_CHANGED';end if;
 patched:=replace(patched,$old$else 'POLICY_OWNER' end) is not true then raise exception 'COST_DENIED'$old$,
 $new$else 'POLICY_OWNER' end) is not true) and not public.delegated_usage(cmd)) then raise exception 'COST_DENIED'$new$);
 execute patched;
end $$;

create function public.assigned_usage_owned(target uuid,record_id uuid) returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select exists(select from public.assigned_product_work() d join public.cost_records u
  on u.kind='USAGE' and u.maker=app_auth.current_user_id() and u.plan_id=d.plan and u.entity_id=d.entity
  where d.kind='USAGE' and d.duty=target and u.id=record_id)
$$;
revoke all on function public.assigned_usage_owned(uuid,uuid) from public,crm_system,crm_worker;
grant execute on function public.assigned_usage_owned(uuid,uuid) to crm_app;
