-- Approved scope belongs to the plan. Execution is an append-only sequence per revision.
create table public.operating_plans(
 workspace_id uuid not null, id uuid primary key default gen_random_uuid(), product_id uuid not null,
 cohort_id uuid,spec_id uuid,previous_id uuid unique, owner_id uuid not null references app_auth.accounts,
 title text not null check(length(trim(title)) between 1 and 120),
 starts date,ends date,review_on date,goal text,recruitment text,requirements text,risks text,
 status text not null default 'DRAFT' check(status in ('DRAFT','IN_REVIEW','PREPARING','IN_OPERATION','UNDER_REVIEW','CLOSED','CANCELLED')),
 revision int not null default 1,created_at timestamptz not null default now(),
 check(ends>=starts),unique(workspace_id,id),unique(workspace_id,id,spec_id),
 foreign key(workspace_id,previous_id) references public.operating_plans(workspace_id,id),
 foreign key(workspace_id,product_id) references public.products(workspace_id,id),
 foreign key(workspace_id,cohort_id) references public.product_cohorts(workspace_id,id),
 foreign key(workspace_id,product_id,spec_id) references public.product_specs(workspace_id,product_id,id)
);
create index ops_queue on public.operating_plans(workspace_id,created_at desc,id);
create index ops_product on public.operating_plans(workspace_id,product_id,starts,ends);
create table public.operating_items(
 workspace_id uuid not null,plan_id uuid not null,spec_id uuid not null,section_id uuid,
 id uuid primary key default gen_random_uuid(),title text not null check(length(trim(title)) between 1 and 120),
 category text not null,required boolean not null,due date,requirement text not null check(trim(requirement)<>''),
 unit text,quantity numeric(12,2) check(quantity>=0),
 check((category in ('COMMERCIAL','SERVICE','PARTNER','QUALITY','STAFFING') and unit is null and quantity is null)
 or (category in ('PEOPLE','EXPERTISE','LABOR','EXTERNAL','ROOM','EQUIPMENT','OTHER') and unit is not null and trim(unit)<>'' and not required)),
 unique(plan_id,id),unique(plan_id,category,title),
 foreign key(workspace_id,plan_id,spec_id) references public.operating_plans(workspace_id,id,spec_id),
 foreign key(spec_id,section_id) references public.spec_sections(spec_id,id)
);
create table public.operating_events(
 workspace_id uuid not null,plan_id uuid not null,revision int not null,item_id uuid,
 actor uuid not null references app_auth.accounts,recorded timestamptz not null default clock_timestamp(),
 action text not null,state text,confirmed numeric(12,2) check(confirmed>=0),reason text not null,
 actual text,basis text,variance text,issues text,follow_up text,next_review date,
 primary key(plan_id,revision),foreign key(workspace_id,plan_id) references public.operating_plans(workspace_id,id),
 foreign key(plan_id,item_id) references public.operating_items(plan_id,id)
);
create index ops_checks on public.operating_events(item_id,revision desc) where action='verify';
create table public.operating_tasks(
 workspace_id uuid not null,plan_id uuid not null,item_id uuid,task_id uuid not null references public.crm_tasks,
 revision int not null,primary key(plan_id,revision),unique nulls not distinct(plan_id,item_id,task_id),
 foreign key(plan_id,revision) references public.operating_events(plan_id,revision),
 foreign key(workspace_id,plan_id) references public.operating_plans(workspace_id,id),
 foreign key(plan_id,item_id) references public.operating_items(plan_id,id)
);
do $$declare t text;begin
 foreach t in array array['operating_plans','operating_items','operating_events','operating_tasks'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,crm_app,crm_worker,crm_system',t);
  execute format('grant select on public.%I to crm_app',t);
 end loop;
end $$;
create policy ops_scope on public.operating_plans for select to crm_app using(
 workspace_id=(select public.current_workspace_id()) and (select public.improvement_manager())
 and exists(select from public.products p where p.id=product_id and p.archived_at is null)
 and (cohort_id is null or exists(select from public.product_cohorts h where h.id=cohort_id and h.product_id=operating_plans.product_id and h.archived_at is null)));
create policy ops_items on public.operating_items for select to crm_app using(exists(select from public.operating_plans p where p.id=plan_id));
create policy ops_events on public.operating_events for select to crm_app using(exists(select from public.operating_plans p where p.id=plan_id));
create policy ops_tasks on public.operating_tasks for select to crm_app using(exists(select from public.operating_plans p where p.id=plan_id)
 and exists(select from public.crm_tasks t where t.id=task_id and t.archived_at is null
 and (t.owner_id=app_auth.current_user_id() or public.can_assign_crm_task(t.owner_id))));

create function public.operating_commit(cmd jsonb,session_id uuid) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 ws uuid:=public.current_workspace_id(); actor uuid:=app_auth.current_user_id();
 req text:='ops-'||(cmd->>'requestKey')::uuid; sig text:=encode(sha256(convert_to(cmd::text,'UTF8')),'hex');
 prior public.mutation_receipts; result jsonb;
 op text:=cmd->>'op'; target uuid:=(cmd->>'id')::uuid; prod uuid:=(cmd->>'product')::uuid;
 h uuid:=(cmd->>'cohort')::uuid; spec uuid:=(cmd->>'spec')::uuid; assigned uuid;
 task uuid:=(cmd->>'task')::uuid; item uuid:=(cmd->>'item')::uuid; p public.operating_plans; i public.operating_items;
 spec_state text; next_status text; reason text:=nullif(trim(cmd->>'reason'),''); verdict text:=cmd->>'state';
 qty numeric:=(cmd->>'confirmed')::numeric;
begin
 if public.ai_active_session(ws,session_id) is not true or public.improvement_manager() is not true
    or req is null or op is null or reason is null or pg_column_size(cmd)>32768 then raise exception 'OPS_DENIED';end if;
 perform pg_advisory_xact_lock(hashtextextended(req,0));
 if op<>'create' then
  select * into p from public.operating_plans where workspace_id=ws and id=target for update;
  if not found then raise exception 'OPS_DENIED';end if;
  prod:=p.product_id;
  if op<>'revise' then h:=p.cohort_id;spec:=p.spec_id;end if;
 end if;
 if h is not null then
  perform 1 from public.product_cohorts where workspace_id=ws and id=h and product_id=prod and archived_at is null for share;
  if not found then raise exception 'OPS_DENIED';end if;
  select spec_id into assigned from public.spec_references where cohort_id=h order by recorded desc limit 1;
 end if;
 perform 1 from public.products where workspace_id=ws and id=prod and archived_at is null for share;
 if not found then raise exception 'OPS_DENIED';end if;
 if op='revise' and (h is distinct from p.cohort_id or actor<>p.owner_id) then raise exception 'OPS_DENIED';end if;
 if op='link' and not exists(select from public.crm_tasks t where t.workspace_id=ws and t.id=task and t.archived_at is null
  and ((t.related_type='GENERAL' and t.related_id is null) or (t.related_type='PRODUCT' and t.related_id=prod))
  and public.can_access_owned_record(ws,'TASK',t.id,t.owner_id,true) and public.can_assign_crm_task(t.owner_id) for share)
 then raise exception 'OPS_DENIED';end if;
 select * into prior from public.mutation_receipts where workspace_id=ws and request_key=req;
 if found then
  if prior.operation<>'OPERATIONS' or prior.created_by is distinct from actor or prior.result->>'hash' is distinct from sig then raise exception 'OPS_CONFLICT';end if;
  return (prior.result-'hash')||jsonb_build_object('replayed',true);
 end if;
 if op<>'create' and p.revision is distinct from (cmd->>'revision')::int then raise exception 'OPS_CONFLICT';end if;
 select status into spec_state from public.product_specs where workspace_id=ws and product_id=prod and id=spec;
 if (op in ('create','revise') and spec is not null or op in ('submit','approve')) and spec_state is distinct from 'PUBLISHED'
  or op='start' and coalesce(spec_state,'') not in ('PUBLISHED','SUPERSEDED')
  or op in ('submit','approve','start') and assigned is not null and assigned is distinct from spec then raise exception 'OPS_VERSION';end if;
 if op in ('create','revise') then
  if op='revise' then
   if p.status not in ('DRAFT','PREPARING','IN_OPERATION') or actor<>p.owner_id or h is distinct from p.cohort_id then raise exception 'OPS_LOCKED';end if;
   update public.operating_plans set status='CANCELLED',revision=revision+1 where id=p.id;
   insert into public.operating_events(workspace_id,plan_id,revision,actor,action,reason)
    values(ws,p.id,p.revision+1,actor,'replace',reason);
  end if;
  insert into public.operating_plans(workspace_id,product_id,cohort_id,spec_id,previous_id,owner_id,title,starts,ends,review_on,goal,recruitment,requirements,risks)
   values(ws,prod,h,spec,p.id,actor,cmd->>'title',(cmd->>'starts')::date,(cmd->>'ends')::date,(cmd->>'review')::date,
    cmd->>'goal',cmd->>'recruitment',cmd->>'requirements',cmd->>'risks') returning * into p;
 else
  next_status:=p.status;
  if item is not null then
   select * into i from public.operating_items where plan_id=p.id and id=item;
   if not found then raise exception 'OPS_DENIED';end if;
  end if;
  if op='edit' and p.status='DRAFT' and actor=p.owner_id then
   update public.operating_plans set title=cmd->>'title',starts=(cmd->>'starts')::date,ends=(cmd->>'ends')::date,
    review_on=(cmd->>'review')::date,goal=cmd->>'goal',recruitment=cmd->>'recruitment',requirements=cmd->>'requirements',risks=cmd->>'risks' where id=p.id;
  elsif op='add' and p.status='DRAFT' and actor=p.owner_id then
   if spec is null or (select count(*) from public.operating_items where plan_id=p.id)>=80 then raise exception 'OPS_LOCKED';end if;
   insert into public.operating_items(workspace_id,plan_id,spec_id,section_id,title,category,required,due,requirement,unit,quantity)
    values(ws,p.id,spec,(cmd->>'section')::uuid,cmd->>'title',cmd->>'category',(cmd->>'required')::boolean,
     (cmd->>'due')::date,cmd->>'requirement',cmd->>'unit',(cmd->>'quantity')::numeric) returning id into item;
  elsif op='submit' and p.status='DRAFT' and actor=p.owner_id then
   if p.starts is null or p.ends is null or p.review_on is null or nullif(trim(p.goal),'') is null or nullif(trim(p.requirements),'') is null
    or not exists(select from public.operating_items where plan_id=p.id and required)
    then raise exception 'OPS_INCOMPLETE';end if;
   next_status:='IN_REVIEW';
  elsif op='approve' and p.status='IN_REVIEW' and actor<>p.owner_id then next_status:='PREPARING';
  elsif op='return' and p.status='IN_REVIEW' and actor<>p.owner_id then next_status:='DRAFT';
  elsif op='cancel' and p.status not in ('CLOSED','CANCELLED') then next_status:='CANCELLED';
  elsif op='verify' and item is not null and p.status in ('PREPARING','IN_OPERATION') then
   if i.unit is null and (qty is not null or coalesce(verdict,'') not in ('PENDING','PASS','CONDITIONAL','BLOCKED','NA'))
     or i.unit is not null and (qty is null or verdict is not null) then raise exception 'OPS_INCOMPLETE';end if;
  elsif op='link' and p.status not in ('CANCELLED','CLOSED') then
   if (select count(*) from public.operating_tasks where plan_id=p.id)>=80 then raise exception 'OPS_LOCKED';end if;
  elsif op='start' and p.status='PREPARING' then
   if exists(select from public.operating_items x where x.plan_id=p.id and x.required and
    (select e.state from public.operating_events e where e.item_id=x.id and e.action='verify' order by e.revision desc limit 1) is distinct from 'PASS')
    then raise exception 'OPS_BLOCKED';end if;
   next_status:='IN_OPERATION';
  elsif op='review' and p.status='IN_OPERATION' then
   if coalesce(verdict,'') not in ('MET','PARTIAL','MISSED','INSUFFICIENT','UNKNOWN') or
    exists(select from unnest(array['actual','basis','variance','issues','followUp']) k where nullif(trim(cmd->>k),'') is null)
    then raise exception 'OPS_INCOMPLETE';end if;
   next_status:='UNDER_REVIEW';
  elsif op='close' and p.status='UNDER_REVIEW' then next_status:='CLOSED';
  else raise exception 'OPS_LOCKED';end if;
  update public.operating_plans set status=next_status,revision=revision+1 where id=p.id returning * into p;
 end if;
 insert into public.operating_events(workspace_id,plan_id,revision,item_id,actor,action,state,confirmed,reason,actual,basis,variance,issues,follow_up,next_review)
 values(ws,p.id,p.revision,item,actor,op,verdict,qty,reason,cmd->>'actual',cmd->>'basis',cmd->>'variance',cmd->>'issues',cmd->>'followUp',(cmd->>'nextReview')::date);
 if op='link' then insert into public.operating_tasks values(ws,p.id,item,task,p.revision);end if;
 result:=jsonb_strip_nulls(jsonb_build_object('id',p.id,'revision',p.revision,'item',item,'hash',sig));
 insert into public.mutation_receipts(workspace_id,request_key,operation,result,created_by) values(ws,req,'OPERATIONS',result,actor);
 insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data)
 values(ws,actor,'OPS_'||upper(op),'OPERATING_PLAN',p.id,jsonb_build_object('revision',p.revision,'status',p.status));
 return result-'hash';
end $$;
revoke all on function public.operating_commit(jsonb,uuid) from public,crm_system,crm_worker;
grant execute on function public.operating_commit(jsonb,uuid) to crm_app;
