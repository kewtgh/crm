-- Preserve the catalog command signature. Both callers share the same product creation path.
create function public.catalog_create(
  product_code text,product_name_zh text,product_name_en text,product_billing text,
  product_duration_zh text,product_duration_en text,product_description_zh_markdown text,
  product_description_en_markdown text,product_lifecycle_status text,price_currency text,price_amount numeric,unpriced boolean
) returns public.products language plpgsql security definer set search_path=public,app_auth,extensions
as $$
declare created public.products; normalized_lifecycle text:=upper(trim(product_lifecycle_status));
begin
  if public.crm_role() not in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER') then raise exception 'product_not_authorized'; end if;
  if product_code !~ '^[A-Za-z0-9-]{2,40}$' or price_amount<0
    or normalized_lifecycle not in ('DRAFT','ACTIVE','PAUSED') then raise exception 'product_invalid'; end if;
  if unpriced and (normalized_lifecycle is distinct from 'DRAFT' or product_code is null
   or nullif(trim(product_name_zh),'') is null or nullif(trim(product_name_en),'') is null
   or nullif(trim(product_duration_zh),'') is null or nullif(trim(product_duration_en),'') is null
   or coalesce(product_billing,'') not in ('PROJECT','TERM','MONTH','YEAR','SCHOOL_YEAR','SEASON')) then raise exception 'PLAN_INCOMPLETE';end if;
  insert into public.products(
    workspace_id,code,name_zh,name_en,billing_unit,duration_zh,duration_en,
    description_zh_markdown,description_en_markdown,lifecycle_status,active,created_by
  ) values(
    public.current_workspace_id(),upper(product_code),trim(product_name_zh),trim(product_name_en),
    upper(product_billing),trim(product_duration_zh),trim(product_duration_en),
    coalesce(product_description_zh_markdown,''),coalesce(product_description_en_markdown,''),
    normalized_lifecycle,normalized_lifecycle='ACTIVE',app_auth.current_user_id()
  ) returning * into created;
  if unpriced then return created;end if;
  insert into public.product_prices(product_id,currency,amount,effective_from,created_by)
  values(created.id,upper(price_currency),price_amount,current_date,app_auth.current_user_id());
  return created;
end;
$$;
revoke all on function public.catalog_create(text,text,text,text,text,text,text,text,text,text,numeric,boolean) from public,crm_app,crm_system,crm_worker;
create or replace function public.create_product_with_price(
  product_code text,product_name_zh text,product_name_en text,product_billing text,
  product_duration_zh text,product_duration_en text,product_description_zh_markdown text,
  product_description_en_markdown text,product_lifecycle_status text,price_currency text,price_amount numeric
) returns public.products language plpgsql security definer set search_path=public,app_auth,extensions
as $$
begin
 return public.catalog_create($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,false);
end $$;

create table public.product_plans(
 workspace_id uuid not null references public.workspaces,id uuid primary key default gen_random_uuid(),
 kind text not null check(kind in ('strategy','concept','portfolio','roadmap')),
 product_id uuid references public.products,concept_id uuid,strategy_id uuid,
 previous_id uuid,version int not null default 1,revision int not null default 1,
 owner_id uuid not null references app_auth.accounts, created_at timestamptz not null default now(),
 status text not null default 'DRAFT' check(status in ('DRAFT','SUBMITTED','APPROVED','REJECTED','DEFERRED','REWORK','RETIRED','CONVERTED','SUPERSEDED')),
 title text not null check(length(trim(title)) between 1 and 120),
 problem text,audience text,buyer text,proposition text,vision text,jobs text,positioning text,hypothesis text,observations text,feasibility text,risks text,goal text,criteria text,dependencies text,
 horizon text check(horizon in ('NOW','NEXT','LATER')),portfolio_role text check(portfolio_role in ('CORE','GROWTH','EXPLORE','SUPPORT')),
 direction text check(direction in ('INVEST','MAINTAIN','REFINE','REDUCE','EXIT')), priority text check(priority in ('HIGH','NORMAL','LOW')),
 starts date,ends date check(ends>=starts),review_on date,task_id uuid references public.crm_tasks,
 converted_id uuid references public.products,converted_at timestamptz,converted_by uuid references app_auth.accounts,
 unique(workspace_id,id),
 foreign key(workspace_id,previous_id) references public.product_plans(workspace_id,id),
 foreign key(workspace_id,concept_id) references public.product_plans(workspace_id,id),
 foreign key(workspace_id,strategy_id) references public.product_plans(workspace_id,id),
 check(case kind when 'concept' then product_id is null and concept_id is null when 'strategy' then product_id is not null and concept_id is null else num_nonnulls(product_id,concept_id)=1 end),
 check((kind='roadmap')=(horizon is not null)),
 check(kind<>'portfolio' or (portfolio_role is not null and direction is not null))
);
create unique index plan_current on public.product_plans(workspace_id,kind,coalesce(product_id,concept_id))
 where kind in ('strategy','portfolio') and status='APPROVED';
create index planning_previous on public.product_plans(previous_id);
create index plan_list on public.product_plans(workspace_id,kind,created_at desc,id);
create table public.plan_events(
 workspace_id uuid not null,plan_id uuid not null,revision int not null,actor uuid not null references app_auth.accounts,
 action text not null, reason text,conditions text,review_on date, recorded timestamptz not null default now(),
 primary key(workspace_id,plan_id,revision),foreign key(workspace_id,plan_id) references public.product_plans(workspace_id,id)
);
-- Only this compartment can hold research-derived judgments. Never copy it on revision.
create table public.plan_evidence(
 workspace_id uuid not null,plan_id uuid primary key,project_id uuid not null,need_id uuid,improvement_id uuid,
 basis text,expires date not null,judgment text,erased_at timestamptz,
 foreign key(workspace_id,plan_id) references public.product_plans(workspace_id,id),
 foreign key(workspace_id,project_id,need_id) references public.customer_needs(workspace_id,project_id,id),
 foreign key(workspace_id,project_id,improvement_id) references public.product_improvements(workspace_id,project_id,id),
 check(num_nonnulls(need_id,improvement_id)=1),
 check(erased_at is not null or (basis is not null and length(trim(basis))>=3 and judgment is not null))
);
create index plan_need on public.plan_evidence(need_id);
create index plan_improvement on public.plan_evidence(improvement_id);
create function public.scrub_plan_source() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 update public.plan_evidence set judgment=null,basis=null,erased_at=now()
 where workspace_id=new.workspace_id and erased_at is null and
 case when tg_table_name='customer_needs' then need_id=new.id else improvement_id=new.id end;
 return new;
end $$;
revoke all on function public.scrub_plan_source() from public;
create trigger scrub_strategy after update of erased_at on public.customer_needs for each row when(old.erased_at is null and new.erased_at is not null) execute function public.scrub_plan_source();
create trigger scrub_strategy after update of erased_at on public.product_improvements for each row when(old.erased_at is null and new.erased_at is not null) execute function public.scrub_plan_source();
alter table public.product_plans enable row level security;
alter table public.plan_events enable row level security;
alter table public.plan_evidence enable row level security;
revoke all on public.product_plans,public.plan_events,public.plan_evidence from public,crm_app,crm_worker,crm_system;
grant select on public.product_plans,public.plan_events,public.plan_evidence to crm_app;
create policy planning on public.product_plans for select to crm_app using(workspace_id=(select public.current_workspace_id()) and (select public.improvement_manager()));
create policy history on public.plan_events for select to crm_app using(workspace_id=(select public.current_workspace_id()) and (select public.improvement_manager()));
create policy evidence on public.plan_evidence for select to crm_app using(workspace_id=(select public.current_workspace_id()) and (select public.improvement_manager())
 and erased_at is null and expires>(select (now() at time zone business_timezone)::date from public.workspaces where id=public.current_workspace_id()) and (public.need_state(need_id)='LIVE' or (public.improvement_state(improvement_id)='LIVE' and exists(select from public.product_improvements where id=improvement_id and status in ('APPROVED','IMPLEMENTING','VERIFY','COMPLETED')))));

create function public.plan_commit(cmd jsonb,session_id uuid) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 ws uuid:=public.current_workspace_id(); actor uuid:=app_auth.current_user_id(); req text:='planning-'||(cmd->>'requestKey')::uuid;
 signature text:=encode(sha256(convert_to(cmd::text,'UTF8')),'hex'); prior public.mutation_receipts;
 op text:=cmd->>'op'; k text:=cmd->>'kind'; a text:=cmd->>'action'; p public.product_plans; old public.product_plans;
 product uuid:=(cmd->>'product')::uuid; concept uuid:=(cmd->>'concept')::uuid; strategy uuid:=(cmd->>'strategy')::uuid;
 task uuid:=(cmd->>'task')::uuid; project uuid; n uuid:=(cmd->>'need')::uuid;i uuid:=(cmd->>'improvement')::uuid;
 evidence public.plan_evidence; result jsonb; today date:=(select (now() at time zone business_timezone)::date from public.workspaces where id=ws); next_day date:=(cmd->>'review')::date;
begin
 if public.ai_active_session(ws,session_id) is not true or public.improvement_manager() is not true
 or req is null or op is null or pg_column_size(cmd)>24576 then raise exception 'PLAN_DENIED';end if;
 perform pg_advisory_xact_lock(hashtextextended('planning-'||ws,0));
 select * into prior from public.mutation_receipts where workspace_id=ws and request_key=req;
 if found then
  if prior.created_by is distinct from actor or prior.operation<>'PLANNING' or prior.result->>'hash' is distinct from signature then raise exception 'PLAN_CONFLICT';end if;
  if exists(select from public.plan_evidence where plan_id=(prior.result->>'id')::uuid
    and (erased_at is not null or expires<=today or coalesce(public.need_state(need_id),public.improvement_state(improvement_id),'')<>'LIVE'
       or exists(select from public.product_improvements where id=improvement_id and status not in ('APPROVED','IMPLEMENTING','VERIFY','COMPLETED')))) then raise exception 'PLAN_DENIED';end if;
  return (prior.result-'hash')||jsonb_build_object('replayed',true);
 end if;
 if cmd->>'id' is not null then
  select * into old from public.product_plans where workspace_id=ws and id=(cmd->>'id')::uuid for update;
  if not found or old.revision is distinct from (cmd->>'revision')::int then raise exception 'PLAN_CONFLICT'; end if;
 end if;
 if op='save' then
  if exists(select from public.product_plans where previous_id=old.id) then raise exception 'PLAN_CONFLICT';end if;
  if old.id is not null and (old.owner_id<>actor or old.kind<>k or old.product_id is distinct from product or old.concept_id is distinct from concept
    or old.status in ('SUBMITTED','SUPERSEDED','CONVERTED','RETIRED') or (old.status='APPROVED' and k='concept')) then raise exception 'PLAN_CONFLICT';end if;
  if product is not null and not exists(select from public.products where id=product and workspace_id=ws and archived_at is null for share) then raise exception 'PLAN_DENIED';end if;
  if concept is not null and not exists(select from public.product_plans where workspace_id=ws and id=concept and kind='concept' and status='APPROVED') then raise exception 'PLAN_DENIED';end if;
  if strategy is not null and (k<>'roadmap' or not exists(select from public.product_plans where workspace_id=ws and id=strategy and kind='strategy' and product_id=product and status='APPROVED')) then raise exception 'PLAN_DENIED';end if;
  if task is not null and (k<>'roadmap' or not exists(select from public.crm_tasks t where t.workspace_id=ws and t.id=task and t.archived_at is null
    and ((t.related_type='GENERAL' and t.related_id is null) or (t.related_type='PRODUCT' and t.related_id=product))
    and public.can_access_owned_record(ws,'TASK',t.id,t.owner_id,true) and public.can_assign_crm_task(t.owner_id) for share)) then raise exception 'PLAN_DENIED';end if;
  if n is not null or i is not null then
   if (cmd->>'confirmed') is distinct from 'true' or coalesce((cmd->>'expires')::date,today)<=today then raise exception 'PLAN_DENIED';end if;
   select id into project from public.research_projects where workspace_id=ws and id=(cmd->>'project')::uuid for update;
   if project is null or (n is not null and not exists(select from public.customer_needs where id=n and project_id=project and status='REVIEWED' and public.need_state(id)='LIVE'))
     or (i is not null and (k<>'roadmap' or not exists(select from public.product_improvements where id=i and project_id=project and product_id=product and status in ('APPROVED','IMPLEMENTING','VERIFY','COMPLETED') and public.improvement_state(id)='LIVE'))) then raise exception 'PLAN_DENIED';end if;
  end if;
  if old.id is not null and old.status<>'APPROVED' then update public.product_plans set status='SUPERSEDED',revision=revision+1 where id=old.id;end if;
  insert into public.product_plans(workspace_id,kind,product_id,concept_id,strategy_id,previous_id,version,owner_id,title,problem,audience,buyer,proposition,vision,jobs,positioning,hypothesis,observations,feasibility,risks,goal,criteria,dependencies,horizon,portfolio_role,direction,priority,starts,ends,review_on,task_id)
   values(ws,k,product,concept,strategy,old.id,coalesce(old.version,0)+1,actor,cmd->>'title',nullif(trim(cmd->>'problem'),''),nullif(trim(cmd->>'audience'),''),nullif(trim(cmd->>'buyer'),''),nullif(trim(cmd->>'proposition'),''),nullif(trim(cmd->>'vision'),''),nullif(trim(cmd->>'jobs'),''),nullif(trim(cmd->>'positioning'),''),nullif(trim(cmd->>'hypothesis'),''),nullif(trim(cmd->>'observations'),''),nullif(trim(cmd->>'feasibility'),''),nullif(trim(cmd->>'risks'),''),nullif(trim(cmd->>'goal'),''),nullif(trim(cmd->>'criteria'),''),nullif(trim(cmd->>'dependencies'),''),cmd->>'horizon',cmd->>'role',cmd->>'direction',cmd->>'priority',(cmd->>'starts')::date,(cmd->>'ends')::date,next_day,task) returning * into p;
  if project is not null then
   insert into public.plan_evidence(workspace_id,plan_id,project_id,need_id,improvement_id,basis,expires,judgment)
   values(ws,p.id,project,n,i,cmd->>'basis',(cmd->>'expires')::date,cmd->>'judgment');
  end if;
 else
  if old.id is null then raise exception 'PLAN_DENIED';end if;
  select * into evidence from public.plan_evidence where plan_id=old.id;
  if found and op<>'retire' then
   perform 1 from public.research_projects where id=evidence.project_id for update;
   if exists(select from public.product_improvements where id=evidence.improvement_id and status not in ('APPROVED','IMPLEMENTING','VERIFY','COMPLETED'))
    or evidence.erased_at is not null or evidence.expires<=today or
    coalesce(public.need_state(evidence.need_id),public.improvement_state(evidence.improvement_id),'')<>'LIVE' then raise exception 'PLAN_DENIED';end if;
  end if;
  if op not in ('retire','withdraw') and ((old.product_id is not null and not exists(select from public.products where workspace_id=ws and id=old.product_id and archived_at is null for share))
    or exists(select from public.product_plans where id in(old.concept_id,old.strategy_id) and status<>'APPROVED')) then raise exception 'PLAN_CONFLICT';end if;
  if op in ('submit','decide') and old.task_id is not null and not exists(select from public.crm_tasks t where t.workspace_id=ws and t.id=old.task_id and t.archived_at is null and public.can_access_owned_record(ws,'TASK',t.id,t.owner_id,true)) then raise exception 'PLAN_DENIED';end if;
  if op='submit' and old.owner_id=actor and old.status='DRAFT' then
   if nullif(trim(old.problem),'') is null or nullif(trim(old.proposition),'') is null or
     (old.kind in ('strategy','concept') and (old.audience is null or old.hypothesis is null)) or (old.kind='concept' and old.feasibility is null)
     then raise exception 'PLAN_INCOMPLETE';end if;
   a:='SUBMITTED';
  elsif op='decide' and old.status='SUBMITTED' and actor<>old.owner_id and a in ('APPROVED','REJECTED','DEFERRED','REWORK') then
   if a='APPROVED' then
    with recursive lineage as (select previous_id id from public.product_plans where id=old.id union all select x.previous_id from lineage l join public.product_plans x on x.id=l.id)
    update public.product_plans set status='SUPERSEDED',revision=revision+1 where status='APPROVED' and id in(select id from lineage);
   end if;
  elsif op='convert' and old.kind='concept' and old.status='APPROVED' and cmd->>'confirm'='true' then
   if product is null then
    select id into product from public.catalog_create(cmd->>'code',cmd->>'zh',cmd->>'en',cmd->>'billing',cmd->>'duration',cmd->>'durationEn','','','DRAFT',null,null,true);
   elsif not exists(select from public.products where workspace_id=ws and id=product and archived_at is null for share) then raise exception 'PLAN_DENIED';end if;
   a:='CONVERTED';
  elsif op='withdraw' and evidence.plan_id is not null then
   update public.plan_evidence set judgment=null,basis=null,erased_at=now() where plan_id=old.id;
   a:='WITHDRAWN';
  elsif op='retire' and old.status in ('APPROVED','DRAFT','SUBMITTED','DEFERRED','REWORK') then a:='RETIRED';
  elsif op='review' and old.status='APPROVED' and old.goal is not null and a in ('MET','PARTIAL','MISSED','UNKNOWN') then null;
  else raise exception 'PLAN_DENIED';end if;
  if op in ('decide','retire','review') and nullif(trim(cmd->>'reason'),'') is null then raise exception 'PLAN_INCOMPLETE';end if;
  update public.product_plans set revision=revision+1,status=case when op in ('review','withdraw') then status else a end,
   review_on=coalesce(next_day,review_on),converted_id=case when op='convert' then product else converted_id end,
   converted_by=case when op='convert' then actor else converted_by end,converted_at=case when op='convert' then now() else converted_at end where id=old.id returning * into p;
 end if;
 insert into public.plan_events values(ws,p.id,p.revision,actor,case when op='save' then 'DRAFT' else a end,cmd->>'reason',cmd->>'conditions',next_day,now());
 result:=jsonb_strip_nulls(jsonb_build_object('id',p.id,'revision',p.revision,'product',p.converted_id,'hash',signature));
 insert into public.mutation_receipts(workspace_id,request_key,operation,result,created_by) values(ws,req,'PLANNING',result,actor);
 insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data) values(ws,actor,'PLAN_'||upper(op),'PRODUCT_PLAN',p.id,jsonb_build_object('revision',p.revision,'status',p.status));
 return result-'hash';
end $$;
revoke all on function public.plan_commit(jsonb,uuid) from public,crm_worker,crm_system;
grant execute on function public.plan_commit(jsonb,uuid) to crm_app;

create index plan_expiry on public.plan_evidence(expires,plan_id) where erased_at is null;
alter function public.research_expire() rename to research_expire_participants;
revoke all on function public.research_expire_participants() from public,crm_worker;
create function public.research_expire() returns int language plpgsql security definer set search_path=pg_catalog,public as $$
declare n int;
begin
 update public.plan_evidence set erased_at=now(),basis=null,judgment=null where plan_id in (
  select e.plan_id from public.plan_evidence e join public.workspaces w on w.id=e.workspace_id
  where e.erased_at is null and e.expires<=(now() at time zone w.business_timezone)::date
  order by e.expires,e.plan_id limit 50 for update of e skip locked);
 get diagnostics n=row_count;
 return n+public.research_expire_participants();
end $$;
revoke all on function public.research_expire() from public,crm_app,crm_system;
grant execute on function public.research_expire() to crm_worker;
