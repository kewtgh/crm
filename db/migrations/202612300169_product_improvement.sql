-- Research-derived work is scoped to one project. The vocabulary contains no customer material.
create table public.need_categories(
 workspace_id uuid not null references public.workspaces, id uuid primary key default gen_random_uuid(),
 parent_id uuid, name text not null check(length(trim(name)) between 2 and 80), description text not null,
 position int not null check(position between 0 and 9999), archived_at timestamptz,
 revision int not null default 1, created_by uuid not null references app_auth.accounts, created_at timestamptz not null default now(),
 unique(workspace_id,id), foreign key(workspace_id,parent_id) references public.need_categories(workspace_id,id)
);
create unique index need_category_siblings on public.need_categories(workspace_id,parent_id,lower(trim(name))) nulls not distinct;

create table public.customer_needs(
 workspace_id uuid not null, project_id uuid not null, id uuid primary key default gen_random_uuid(),
 category_id uuid not null, title text not null, problem text not null, jobs text not null, audience text not null,
 workaround text not null, limits text not null, purpose_ref text not null, review_on date,
 importance text not null check(importance in ('UNKNOWN','LOW','MEDIUM','HIGH')),
 status text not null check(status in ('HYPOTHESIS','SUPPORTED','REVIEWED','CONFLICT','WITHDRAWN')),
 version int not null, revision int not null default 1, previous_id uuid unique,
 owner_id uuid not null references app_auth.accounts, created_at timestamptz not null default now(),
 reviewer uuid references app_auth.accounts, reviewed_at timestamptz, retired_at timestamptz, erased_at timestamptz,
 unique(workspace_id,project_id,id),
 foreign key(workspace_id,project_id) references public.research_projects(workspace_id,id),
 foreign key(workspace_id,category_id) references public.need_categories(workspace_id,id),
 foreign key(workspace_id,project_id,previous_id) references public.customer_needs(workspace_id,project_id,id)
);
create index needs_by_project on public.customer_needs(workspace_id,project_id,category_id,created_at desc);
create table public.need_sources(
 workspace_id uuid not null,project_id uuid not null,need_id uuid not null,document_id uuid not null,
 purpose text not null check(purpose in ('SUPPORT','COUNTER','PROFILE')),
 primary key(need_id,document_id),
 foreign key(workspace_id,project_id,need_id) references public.customer_needs(workspace_id,project_id,id),
 foreign key(workspace_id,project_id,document_id) references public.research_documents(workspace_id,project_id,id)
);
create index need_source_lookup on public.need_sources(document_id);

create table public.product_need_coverage(
 workspace_id uuid not null,project_id uuid not null,id uuid primary key default gen_random_uuid(),
 need_id uuid not null,product_id uuid not null references public.products,version int not null,
 level text not null check(level in ('UNASSESSED','UNMET','PARTIAL','FULL','NA')),
 basis text not null,gap text not null,limits text not null,
 assessor uuid not null references app_auth.accounts, assessed_at timestamptz not null default now(),
 retired_at timestamptz, unique(workspace_id,project_id,product_id,id),unique(need_id,product_id,version),
 foreign key(workspace_id,project_id,need_id) references public.customer_needs(workspace_id,project_id,id)
);
create unique index product_current_coverage on public.product_need_coverage(product_id,need_id) where retired_at is null;

create table public.product_improvements(
 workspace_id uuid not null,project_id uuid not null, id uuid primary key default gen_random_uuid(),
 product_id uuid not null references public.products,cohort_id uuid references public.product_cohorts,
 title text not null,problem text not null,proposal text not null,customer_value text not null,business_value text not null,
 difficulty text not null check(difficulty in ('UNKNOWN','LOW','MEDIUM','HIGH')),
 priority text not null default 'UNKNOWN' check(priority in ('UNKNOWN','LOW','MEDIUM','HIGH')),
 limits text not null,criteria text not null,baseline text not null,comparison text not null,
 starts date not null,ends date not null check(ends>=starts and ends-starts<=729),
 owner_id uuid not null references app_auth.accounts, independent boolean not null,
 status text not null default 'PROPOSED' check(status in ('PROPOSED','APPROVED','IMPLEMENTING','VERIFY','COMPLETED','REJECTED','CANCELLED')),
 version int not null,revision int not null default 1,previous_id uuid unique,
 created_at timestamptz not null default now(),started_at timestamptz,erased_at timestamptz,
 unique(workspace_id,project_id,id),unique(workspace_id,project_id,product_id,id),
 foreign key(workspace_id,project_id) references public.research_projects(workspace_id,id),
 foreign key(workspace_id,project_id,product_id,previous_id) references public.product_improvements(workspace_id,project_id,product_id,id)
);
create index improvements_by_product on public.product_improvements(workspace_id,product_id,status,created_at desc);
create table public.improvement_scope(
 workspace_id uuid not null,project_id uuid not null,product_id uuid not null,improvement_id uuid not null,coverage_id uuid not null,
 primary key(improvement_id,coverage_id),
 foreign key(workspace_id,project_id,product_id,improvement_id) references public.product_improvements(workspace_id,project_id,product_id,id),
 foreign key(workspace_id,project_id,product_id,coverage_id) references public.product_need_coverage(workspace_id,project_id,product_id,id)
);
create index improvement_coverage_lookup on public.improvement_scope(coverage_id);

-- Decisions and milestones are append-only. A completed review has its own outcome and evidence.
create table public.improvement_events(
 workspace_id uuid not null,project_id uuid not null,improvement_id uuid not null,revision int not null,
 action text not null check(action in ('PROPOSE','APPROVE','DEFER','RESEARCH','ADJUST','REJECT','START','VERIFY','CANCEL','REVIEW','SUPERSEDE')),
 reason text not null,conditions text,review_on date,priority text,
 actor uuid not null references app_auth.accounts,created_at timestamptz not null default now(),
 primary key(improvement_id,revision),
 foreign key(workspace_id,project_id,improvement_id) references public.product_improvements(workspace_id,project_id,id)
);
create table public.improvement_reviews(
 workspace_id uuid not null,project_id uuid not null,improvement_id uuid primary key,
 finding_id uuid,purpose_ref text,actual text not null,limits text not null,
 verdict text not null check(verdict in ('MET','PARTIAL','MISSED','INSUFFICIENT','UNDETERMINED')),
 reviewer uuid not null references app_auth.accounts,created_at timestamptz not null default now(),
 foreign key(workspace_id,project_id,improvement_id) references public.product_improvements(workspace_id,project_id,id),
 foreign key(workspace_id,project_id,finding_id) references public.research_documents(workspace_id,project_id,id)
);
create index improvement_review_source on public.improvement_reviews(finding_id);
create table public.improvement_tasks(
 workspace_id uuid not null,project_id uuid not null,improvement_id uuid not null,task_id uuid not null,revision int not null,
 linked_by uuid not null references app_auth.accounts,linked_at timestamptz not null default now(),
 unlinked_by uuid references app_auth.accounts,unlinked_at timestamptz,
 primary key(improvement_id,revision),
 foreign key(workspace_id,project_id,improvement_id) references public.product_improvements(workspace_id,project_id,id),
 foreign key(workspace_id,task_id) references public.crm_tasks(workspace_id,id)
);
create unique index improvement_active_tasks on public.improvement_tasks(improvement_id,task_id) where unlinked_at is null;
-- Actor-bound, closed-period enrollment event observations. Never grant raw snapshot access.
create table public.improvement_measures(
 workspace_id uuid not null,project_id uuid not null,improvement_id uuid not null,baseline boolean not null,
 actor uuid not null references app_auth.accounts,actor_role text not null,first_day date not null,last_day date not null,
 observed_at timestamptz not null default now(),quantity int not null,scope_hash text not null,
 primary key(improvement_id,baseline),
 foreign key(workspace_id,project_id,improvement_id) references public.product_improvements(workspace_id,project_id,id)
);

create function public.improvement_manager() returns boolean language sql stable security definer set search_path=pg_catalog,public as $$
 select coalesce(public.report_manager() and public.ai_actor_role(public.current_workspace_id()) in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR')
    and current_setting('app.aal',true)='aal2',false)
$$;
create function public.need_state(target uuid) returns text language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare n public.customer_needs; item record; s text; stale boolean:=false;
begin
 select * into n from public.customer_needs where id=target and workspace_id=public.current_workspace_id();
 if not found or n.erased_at is not null or coalesce(public.research_role(n.project_id),'') not in ('OWNER','RESEARCHER','REVIEWER')
   or not exists(select from public.research_projects where id=n.project_id and status in ('IN_PROGRESS','IN_REVIEW','COMPLETED')) then return null; end if;
 for item in select document_id from public.need_sources where need_id=target loop
   s:=public.research_document_state(item.document_id);
   if s is null then return null; end if;
   if s<>'VALID' or not exists(select from public.research_reviews where document_id=item.document_id and verdict='REVIEWED') then stale:=true; end if;
 end loop;
 if stale then return 'STALE'; end if;
 if n.retired_at is not null then return 'HISTORY'; end if;
 return 'LIVE';
end $$;
create function public.improvement_state(target uuid) returns text language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare plan public.product_improvements; item record; s text; stale boolean:=false; ref uuid;
begin
 select * into plan from public.product_improvements where id=target and workspace_id=public.current_workspace_id();
 if not found or plan.erased_at is not null or public.research_role(plan.project_id) is null
   or not exists(select from public.products where id=plan.product_id and workspace_id=plan.workspace_id and archived_at is null)
   or (plan.cohort_id is not null and not exists(select from public.product_cohorts where id=plan.cohort_id and product_id=plan.product_id and archived_at is null))
   then return null; end if;
 for item in select c.* from public.improvement_scope l join public.product_need_coverage c on c.id=l.coverage_id where l.improvement_id=target loop
   s:=public.need_state(item.need_id);
   if s is null then return null; end if;
   if s<>'LIVE' or item.retired_at is not null then stale:=true; end if;
 end loop;
 if not found then return null; end if;
 select finding_id into ref from public.improvement_reviews where improvement_id=target;
 if ref is not null then
   s:=public.research_document_state(ref);
   if s is null then return null; end if;
   stale:=stale or s<>'VALID';
 end if;
 return case when stale then 'STALE' else 'LIVE' end;
end $$;

-- No description, no IDs of source records, no indication of inaccessible projects.
create function public.improvement_attention(project uuid) returns table(id uuid, kind text, version int, recorded timestamptz)
language sql stable security definer set search_path=pg_catalog,public as $$
 select n.id,'NEED',n.version,n.created_at from public.customer_needs n where n.project_id=project
   and n.retired_at is null and public.need_state(n.id)='STALE'
 union all select i.id,'PLAN',i.version,i.created_at from public.product_improvements i
   where i.project_id=project and public.improvement_state(i.id)='STALE'
$$;

-- Same unit as Phase 9A 'created'. Recheck the enrollment policy and the exact set before redisplaying.
create function public.improvement_enrollments(plan public.product_improvements,lo date,hi date,cutoff timestamptz)
 returns table(quantity int,scope_hash text) language sql stable security definer set search_path=pg_catalog,public as $$
 select count(*)::int,encode(sha256(convert_to(coalesce(string_agg(e.id::text,',' order by e.id),''),'UTF8')),'hex')
 from public.student_enrollments e join public.product_cohorts c on c.id=e.cohort_id
 where e.workspace_id=plan.workspace_id and c.workspace_id=plan.workspace_id and c.product_id=plan.product_id
  and (plan.cohort_id is null or c.id=plan.cohort_id) and c.archived_at is null and e.archived_at is null
  and e.created_at>=lo and e.created_at<hi+1 and e.created_at<=cutoff
  and public.staff_role_table_access('student_enrollments',false) and public.student_enrollment_access(to_jsonb(e),false)
$$;
create function public.improvement_readings(target uuid) returns table(baseline boolean,first_day date,last_day date,observed_at timestamptz,quantity int)
 language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare plan public.product_improvements;
begin
 if public.improvement_state(target) is distinct from 'LIVE' then return; end if;
 select * into plan from public.product_improvements where id=target;
 return query select m.baseline,m.first_day,m.last_day,m.observed_at,
   case when public.improvement_manager() and m.actor=app_auth.current_user_id() and m.actor_role=public.current_crm_role()
    and m.scope_hash=(select c.scope_hash from public.improvement_enrollments(plan,m.first_day,m.last_day,m.observed_at)c)
    then m.quantity end
   from public.improvement_measures m where m.improvement_id=target;
end $$;

do $$
declare t text;
begin
 foreach t in array array['need_categories','customer_needs','need_sources','product_need_coverage','product_improvements',
  'improvement_scope','improvement_events','improvement_reviews','improvement_tasks','improvement_measures'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,crm_app,crm_worker,crm_system',t);
  if t<>'improvement_measures' then execute format('grant select on public.%I to crm_app',t); end if;
 end loop;
end $$;
create policy vocabulary on public.need_categories for select to crm_app using(
 workspace_id=public.current_workspace_id() and public.is_workspace_member(workspace_id) and public.staff_role_table_access('students',false));
create policy needs on public.customer_needs for select to crm_app using(
 workspace_id=public.current_workspace_id() and public.need_state(id) in ('LIVE','HISTORY'));
create policy sources on public.need_sources for select to crm_app using(
 workspace_id=public.current_workspace_id() and public.need_state(need_id) in ('LIVE','HISTORY'));
create policy coverage on public.product_need_coverage for select to crm_app using(
 workspace_id=public.current_workspace_id() and public.need_state(need_id) in ('LIVE','HISTORY') and
 exists(select from public.products p where p.id=product_id and p.archived_at is null));
create policy plans on public.product_improvements for select to crm_app using(
 workspace_id=public.current_workspace_id() and public.improvement_state(id)='LIVE');
create policy scope on public.improvement_scope for select to crm_app using(public.improvement_state(improvement_id)='LIVE');
create policy events on public.improvement_events for select to crm_app using(public.improvement_state(improvement_id)='LIVE');
create policy outcomes on public.improvement_reviews for select to crm_app using(public.improvement_state(improvement_id)='LIVE');
create policy linked_tasks on public.improvement_tasks for select to crm_app using(public.improvement_state(improvement_id)='LIVE'
 and exists(select from public.crm_tasks t where t.id=task_id and t.archived_at is null
 and (t.owner_id=app_auth.current_user_id() or public.can_assign_crm_task(t.owner_id))));

-- Before the research worker removes source edges, scrub every reachable version, including successors.
create function public.scrub_improvement_dependents() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare needs uuid[]; plans uuid[];
begin
 with recursive affected(id) as (
  select need_id from public.need_sources where document_id=new.id
  union select n.id from public.customer_needs n join affected a on n.previous_id=a.id
 ) select array_agg(id) into needs from affected;
 with recursive affected(id) as (
  (select s.improvement_id from public.improvement_scope s join public.product_need_coverage c on c.id=s.coverage_id where c.need_id=any(needs)
   union select improvement_id from public.improvement_reviews where finding_id=new.id)
  union select i.id from public.product_improvements i join affected a on i.previous_id=a.id
 ) select array_agg(id) into plans from affected;
 update public.customer_needs set title='',problem='',jobs='',audience='',workaround='',limits='',purpose_ref='',
  erased_at=now(),retired_at=coalesce(retired_at,now()) where id=any(needs) and erased_at is null;
 update public.product_need_coverage set basis='',gap='',limits='',retired_at=coalesce(retired_at,now()) where need_id=any(needs);
 update public.product_improvements set title='',problem='',proposal='',customer_value='',business_value='',limits='',criteria='',
  baseline='',comparison='',erased_at=now() where id=any(plans) and erased_at is null;
 update public.improvement_events set reason='',conditions=null where improvement_id=any(plans);
 update public.improvement_reviews set actual='',limits='',purpose_ref=null where improvement_id=any(plans);
 delete from public.improvement_measures where improvement_id=any(plans);
 return null;
end $$;
create trigger erase_product_research after update of erased_at on public.research_documents
 for each row when (old.erased_at is null and new.erased_at is not null) execute function public.scrub_improvement_dependents();

-- A private product overload. The existing eight-argument contact/organization command remains unchanged.
-- The task system owns assignment, SLA, reminders, notifications, revision and completion.
create function public.create_crm_task(product uuid,work_kind text,task_due_at timestamptz,task_owner uuid,task_priority text)
 returns public.crm_tasks language plpgsql security definer set search_path=pg_catalog,public as $$
declare result public.crm_tasks; zh text; en text; ws uuid:=public.current_workspace_id(); code text;
begin
 select p.code into code from public.products p where id=product and workspace_id=ws and archived_at is null;
 if not found or public.can_assign_crm_task(task_owner) is not true or task_due_at is null or task_due_at<=now()
  or task_priority not in ('LOW','NORMAL','HIGH','URGENT') then raise exception 'IMPROVEMENT_TASK'; end if;
 select a,b into zh,en from (values
  ('MATERIALS','核对产品服务材料','Check product service materials'),
  ('PILOT','执行产品服务试点','Run a product service pilot'),
  ('CHECK','复核服务交付流程','Review service delivery procedures')
 ) t(k,a,b) where k=work_kind;
 if not found then raise exception 'IMPROVEMENT_TASK'; end if;
 insert into public.crm_tasks(workspace_id,title_zh,title_en,related_type,related_id,related_label,priority,due_at,owner_id,created_by)
 values(ws,zh,en,'PRODUCT',product,code,task_priority,task_due_at,task_owner,app_auth.current_user_id()) returning * into result;
 return result;
end $$;
revoke all on function public.improvement_enrollments(public.product_improvements,date,date,timestamptz),
 public.scrub_improvement_dependents(), public.create_crm_task(uuid,text,timestamptz,uuid,text),
 public.improvement_manager(),public.improvement_readings(uuid),public.need_state(uuid),public.improvement_state(uuid),
 public.improvement_attention(uuid) from public,crm_app,crm_worker,crm_system;
grant execute on function public.improvement_manager(),public.improvement_readings(uuid),public.need_state(uuid),
 public.improvement_state(uuid),public.improvement_attention(uuid) to crm_app;

create function public.improvement_commit(cmd jsonb, session_id uuid) returns jsonb language plpgsql
security definer set search_path=pg_catalog,public as $$
declare
 ws uuid:=public.current_workspace_id(); actor uuid:=app_auth.current_user_id(); member text;
 op text:=cmd->>'op'; req text:='improvement-'||(cmd->>'requestKey')::uuid;
 signature text:=encode(sha256(convert_to(cmd::text,'UTF8')),'hex'); prior public.mutation_receipts;
 project uuid:=(cmd->>'project')::uuid; target uuid:=(cmd->>'id')::uuid; expected int:=(cmd->>'revision')::int;
 product uuid:=(cmd->>'product')::uuid; cohort uuid:=(cmd->>'cohort')::uuid; ref uuid; item record;
 cat public.need_categories; n public.customer_needs; cover public.product_need_coverage;
 plan public.product_improvements; old_plan public.product_improvements; task public.crm_tasks;
 manager boolean:=public.improvement_manager(); action text:=cmd->>'action'; next_status text;
 author boolean; result jsonb; result_id uuid; result_rev int; resource text; reading boolean;
 day1 date; day2 date; role_name text:=public.ai_actor_role(ws);
begin
 if public.ai_active_session(ws,session_id) is not true or public.staff_role_table_access('students',true) is not true
  or req is null or op is null or pg_column_size(cmd)>24576 then raise exception 'IMPROVEMENT_DENIED'; end if;
 perform pg_advisory_xact_lock(hashtextextended(req,0));
 if op in ('category','archive') then
   if not manager then raise exception 'IMPROVEMENT_DENIED'; end if;
   perform pg_advisory_xact_lock(hashtextextended('categories-'||ws,0));
   resource:='CATEGORY';
 else
   -- The same project lock serializes research substitutions and downstream decisions, without editing the project.
   perform 1 from public.research_projects where workspace_id=ws and id=project and status in ('IN_PROGRESS','IN_REVIEW','COMPLETED') for update;
   if not found then raise exception 'IMPROVEMENT_DENIED'; end if;
   member:=public.research_role(project); author:=member in ('OWNER','RESEARCHER');
   if coalesce(member,'') not in ('OWNER','RESEARCHER','REVIEWER') then raise exception 'IMPROVEMENT_DENIED'; end if;
   if op in ('need','approveNeed','withdrawNeed','coverage') then resource:='NEED'; else resource:='PLAN'; end if;
   if (op in ('need','withdrawNeed','propose') and not author) or
    (op='approveNeed' and (member not in ('OWNER','REVIEWER') or current_setting('app.aal',true) is distinct from 'aal2')) or
    (op not in ('need','withdrawNeed','propose','approveNeed') and not manager)
    then raise exception 'IMPROVEMENT_DENIED'; end if;
 end if;

 select * into prior from public.mutation_receipts where workspace_id=ws and request_key=req;
 if found then
   ref:=(prior.result->>'id')::uuid;
   if prior.created_by is distinct from actor or prior.operation<>'IMPROVEMENT' or prior.result->>'hash' is distinct from signature
     or prior.result->>'member' is distinct from member
     or (resource='NEED' and public.need_state(ref) is distinct from 'LIVE')
     or (resource='PLAN' and public.improvement_state(ref) is distinct from 'LIVE')
     or (prior.result ? 'task' and not exists(select from public.crm_tasks t where t.id=(prior.result->>'task')::uuid
       and t.archived_at is null and public.can_assign_crm_task(t.owner_id)
       and public.can_access_owned_record(ws,'TASK',t.id,t.owner_id,true)))
     then raise exception 'IMPROVEMENT_DENIED'; end if;
   return (prior.result-'hash'-'member')||jsonb_build_object('replayed',true);
 end if;

 if resource='CATEGORY' then
  ref:=(cmd->>'parent')::uuid;
  if target is not null then
   select * into cat from public.need_categories where workspace_id=ws and id=target and archived_at is null for update;
   if not found or cat.revision is distinct from expected then raise exception 'IMPROVEMENT_CONFLICT'; end if;
   if exists(select from public.need_categories where parent_id=target and
     ((op='archive' and archived_at is null) or ref is not null)) then raise exception 'IMPROVEMENT_CATEGORY'; end if;
  end if;
  if ref is not null and (ref=target or not exists(select from public.need_categories
   where workspace_id=ws and id=ref and parent_id is null and archived_at is null)) then raise exception 'IMPROVEMENT_CATEGORY'; end if;
  if op='archive' then
   update public.need_categories set archived_at=now(),revision=revision+1 where id=target returning * into cat;
  elsif target is null then
   insert into public.need_categories(workspace_id,parent_id,name,description,position,created_by)
   values(ws,ref,trim(cmd->>'name'),cmd->>'description',(cmd->>'position')::int,actor) returning * into cat;
  else
   update public.need_categories set name=trim(cmd->>'name'),description=cmd->>'description',position=(cmd->>'position')::int,
     parent_id=ref,revision=revision+1 where id=target returning * into cat;
  end if;
  result_id:=cat.id; result_rev:=cat.revision;
 elsif resource='NEED' then
  if target is not null then
   select * into n from public.customer_needs where id=target and project_id=project and retired_at is null for update;
   if not found or public.need_state(n.id) is distinct from 'LIVE' then raise exception 'IMPROVEMENT_DENIED'; end if;
   if expected is distinct from n.revision then raise exception 'IMPROVEMENT_CONFLICT'; end if;
  end if;
  if op='need' then
   perform 1 from public.need_categories where workspace_id=ws and id=(cmd->>'category')::uuid and archived_at is null for share;
   if not found then raise exception 'IMPROVEMENT_CATEGORY'; end if;
   if cmd->>'checked' is distinct from 'true' or coalesce(cmd->>'purpose','') !~ '^[a-zA-Z0-9_.-]{3,64}$' then raise exception 'IMPROVEMENT_BASIS'; end if;
   update public.customer_needs set retired_at=now() where id=target;
   insert into public.customer_needs(workspace_id,project_id,category_id,title,problem,jobs,audience,workaround,limits,purpose_ref,
    review_on,importance,status,version,previous_id,owner_id)
   values(ws,project,(cmd->>'category')::uuid,cmd->>'title',cmd->>'problem',cmd->>'jobs',cmd->>'audience',
    cmd->>'workaround',cmd->>'limits',cmd->>'purpose',(cmd->>'reviewOn')::date,cmd->>'importance',
    case when jsonb_array_length(cmd->'counter')>0 then 'CONFLICT' when jsonb_array_length(cmd->'support')>0 then 'SUPPORTED' else 'HYPOTHESIS' end,
    coalesce(n.version,0)+1,target,actor) returning * into n;
   for item in select value::uuid id,'SUPPORT' typ from jsonb_array_elements_text(cmd->'support')
     union all select value::uuid,'COUNTER' from jsonb_array_elements_text(cmd->'counter')
     union all select value::uuid,'PROFILE' from jsonb_array_elements_text(cmd->'profiles') loop
     perform 1 from public.research_documents d join public.research_reviews r on r.document_id=d.id
     where d.id=item.id and d.project_id=project and r.verdict='REVIEWED'
       and ((item.typ='PROFILE')=(d.kind<>'FINDING')) and public.research_document_state(d.id)='VALID' for share of d;
     if not found then raise exception 'IMPROVEMENT_BASIS'; end if;
     insert into public.need_sources values(ws,project,n.id,item.id,item.typ);
   end loop;
   if exists(select document_id,purpose from public.need_sources where need_id=target
    except select document_id,purpose from public.need_sources where need_id=n.id) then raise exception 'IMPROVEMENT_BASIS'; end if;
  elsif op='approveNeed' then
   if n.status not in ('SUPPORTED','CONFLICT') or not exists(select from public.need_sources where need_id=target and purpose='SUPPORT')
    or cmd->>'checked' is distinct from 'true' then raise exception 'IMPROVEMENT_BASIS'; end if;
   update public.customer_needs set reviewer=actor,reviewed_at=now(),status='REVIEWED',revision=revision+1 where id=target returning * into n;
  elsif op='withdrawNeed' then
   update public.customer_needs set status='WITHDRAWN',retired_at=now(),revision=revision+1 where id=target returning * into n;
  elsif op='coverage' then
   if n.status is distinct from 'REVIEWED' then raise exception 'IMPROVEMENT_BASIS'; end if;
   perform 1 from public.products where id=product and workspace_id=ws and archived_at is null for share;
   if not found then raise exception 'IMPROVEMENT_DENIED'; end if;
   select * into cover from public.product_need_coverage where need_id=target and product_id=product and retired_at is null for update;
   update public.product_need_coverage set retired_at=now() where id=cover.id;
   insert into public.product_need_coverage(workspace_id,project_id,need_id,product_id,version,level,basis,gap,limits,assessor)
    values(ws,project,target,product,coalesce(cover.version,0)+1,cmd->>'level',cmd->>'basis',cmd->>'gap',cmd->>'limits',actor);
   update public.customer_needs set revision=revision+1 where id=target returning * into n;
  end if;
  result_id:=n.id; result_rev:=n.revision;
 else
  if target is not null then
    select * into plan from public.product_improvements where id=target and project_id=project for update;
    if not found or public.improvement_state(target) is distinct from 'LIVE' then raise exception 'IMPROVEMENT_DENIED'; end if;
    if expected is distinct from plan.revision then raise exception 'IMPROVEMENT_CONFLICT'; end if;
  end if;
  if op='propose' then
    perform 1 from public.products where id=product and workspace_id=ws and archived_at is null for share;
    if not found or (cohort is not null and not exists(select from public.product_cohorts where id=cohort
      and product_id=product and workspace_id=ws and archived_at is null)) then raise exception 'IMPROVEMENT_DENIED'; end if;
    if (cmd->>'starts')::date<current_date or jsonb_array_length(cmd->'scope') not between 1 and 6 then raise exception 'IMPROVEMENT_BASIS'; end if;
    if target is not null then
     if plan.status<>'PROPOSED' or plan.product_id<>product or (plan.independent and cmd->>'independent' is distinct from 'true') then raise exception 'IMPROVEMENT_STAGE'; end if;
     update public.product_improvements set status='CANCELLED',revision=revision+1 where id=target returning * into old_plan;
     insert into public.improvement_events(workspace_id,project_id,improvement_id,revision,action,reason,actor)
       values(ws,project,target,old_plan.revision,'SUPERSEDE',cmd->>'reason',actor);
    end if;
    insert into public.product_improvements(workspace_id,project_id,product_id,cohort_id,title,problem,proposal,customer_value,business_value,
      difficulty,limits,criteria,baseline,comparison,starts,ends,owner_id,independent,version,previous_id)
     values(ws,project,product,cohort,cmd->>'title',cmd->>'problem',cmd->>'proposal',cmd->>'customerValue',cmd->>'businessValue',
      cmd->>'difficulty',cmd->>'limits',cmd->>'criteria',cmd->>'baseline',cmd->>'comparison',(cmd->>'starts')::date,(cmd->>'ends')::date,
      actor,(cmd->>'independent')::boolean,coalesce(old_plan.version,0)+1,target) returning * into plan;
    for ref in select value::uuid from jsonb_array_elements_text(cmd->'scope') loop
     select c.* into cover from public.product_need_coverage c join public.customer_needs b on b.id=c.need_id
      where c.id=ref and c.project_id=project and c.product_id=product and c.retired_at is null and c.level not in ('UNASSESSED','NA')
       and b.status='REVIEWED' and public.need_state(c.need_id)='LIVE' for share of c,b;
     if not found then raise exception 'IMPROVEMENT_BASIS'; end if;
     insert into public.improvement_scope values(ws,project,product,plan.id,ref);
    end loop;
    if exists(select coverage_id from public.improvement_scope where improvement_id=target
      except select coverage_id from public.improvement_scope where improvement_id=plan.id) then raise exception 'IMPROVEMENT_BASIS'; end if;
    if public.improvement_state(plan.id) is distinct from 'LIVE' then raise exception 'IMPROVEMENT_BASIS'; end if;
    action:='PROPOSE';
  elsif op='move' then
    if action in ('APPROVE','REJECT','RESEARCH','ADJUST','DEFER') then
     if plan.status<>'PROPOSED' or (action='APPROVE' and exists(select from public.improvement_events prior_event where prior_event.improvement_id=target and prior_event.action in ('ADJUST','RESEARCH'))) or (plan.independent and actor=plan.owner_id) then raise exception 'IMPROVEMENT_STAGE'; end if;
     if action in ('DEFER','RESEARCH','ADJUST') and cmd->>'reviewOn' is null then raise exception 'IMPROVEMENT_STAGE'; end if;
     if action='APPROVE' and (coalesce(cmd->>'priority','UNKNOWN') not in ('LOW','MEDIUM','HIGH') or plan.starts<current_date)
      then raise exception 'IMPROVEMENT_STAGE'; end if;
     next_status:=case action when 'APPROVE' then 'APPROVED' when 'REJECT' then 'REJECTED' else 'PROPOSED' end;
     if action='APPROVE' then
       reading:=true; day2:=current_date-1; day1:=day2-(plan.ends-plan.starts);
     end if;
    elsif action='START' and plan.status='APPROVED' and current_date<=plan.ends then next_status:='IMPLEMENTING';
    elsif action='VERIFY' and plan.status='IMPLEMENTING' then next_status:='VERIFY';
    elsif action='CANCEL' and plan.status not in ('COMPLETED','REJECTED','CANCELLED') then next_status:='CANCELLED';
    else raise exception 'IMPROVEMENT_STAGE'; end if;
    update public.product_improvements set revision=revision+1,status=next_status,
      started_at=case when action='START' then now() else started_at end,
      priority=case when action='APPROVE' then cmd->>'priority' else priority end where id=target returning * into plan;
  elsif op='review' then
    if cmd->>'checked' is distinct from 'true' or plan.status<>'VERIFY' or current_date<plan.ends or (plan.independent and actor=plan.owner_id) then raise exception 'IMPROVEMENT_STAGE'; end if;
    ref:=(cmd->>'finding')::uuid;
    if ref is not null then
     perform 1 from public.research_documents d join public.research_reviews r on r.document_id=d.id
      where d.id=ref and d.project_id=project and d.kind='FINDING' and r.verdict='REVIEWED'
       and public.research_document_state(ref)='VALID' and d.created_at>=plan.started_at
       and exists(select from public.research_citations x join public.research_evidence e on e.id=x.evidence_id
         where x.document_id=d.id and not x.counter and e.created_at>=plan.started_at and e.observed>=plan.started_at::date)
       and not exists(select from public.improvement_scope l join public.product_need_coverage c on c.id=l.coverage_id
         join public.need_sources s on s.need_id=c.need_id where l.improvement_id=target and s.document_id=ref)
       for share of d;
     if not found or cmd->>'checked' is distinct from 'true' or coalesce(cmd->>'purpose','') !~ '^[a-zA-Z0-9_.-]{3,64}$'
       then raise exception 'IMPROVEMENT_BASIS'; end if;
    end if;
    insert into public.improvement_reviews values(ws,project,target,ref,cmd->>'purpose',cmd->>'actual',cmd->>'limits',cmd->>'verdict',actor,now());
    update public.product_improvements set revision=revision+1,status='COMPLETED' where id=target returning * into plan;
    action:='REVIEW';reading:=false;day1:=plan.starts;day2:=plan.ends;

  elsif op in ('task','link','unlink') then
    if plan.status not in ('APPROVED','IMPLEMENTING') and not (op='unlink' and plan.status in ('CANCELLED','VERIFY')) then
     raise exception 'IMPROVEMENT_STAGE'; end if;
    if op='task' then
     ref:=(cmd->>'owner')::uuid;
     perform 1 from public.workspace_memberships m join app_auth.accounts a on a.id=m.user_id
      where m.workspace_id=ws and m.user_id=ref and m.status='ACTIVE' and a.status='ACTIVE' for share of m,a;
     if not found then raise exception 'IMPROVEMENT_TASK'; end if;
     task:=public.create_crm_task(plan.product_id,cmd->>'work',(cmd->>'due')::timestamptz,ref,cmd->>'priority');
    else
     select * into task from public.crm_tasks t where t.id=(cmd->>'task')::uuid and t.workspace_id=ws
      and t.archived_at is null and ((t.related_type='PRODUCT' and t.related_id=plan.product_id)
        or (t.related_type='GENERAL' and t.related_id is null)) for update;
     if not found or task.revision is distinct from (cmd->>'taskRevision')::int or (op='link' and task.status='DONE')
      then raise exception 'IMPROVEMENT_TASK'; end if;
    end if;
    if public.can_access_owned_record(ws,'TASK',task.id,task.owner_id,true) is not true
      or public.can_assign_crm_task(task.owner_id) is not true or not exists(select from public.workspace_memberships m
        join app_auth.accounts a on a.id=m.user_id where m.workspace_id=ws and m.user_id=task.owner_id
          and m.status='ACTIVE' and a.status='ACTIVE') then raise exception 'IMPROVEMENT_TASK'; end if;
    if op='unlink' then
     update public.improvement_tasks set unlinked_by=actor,unlinked_at=now() where improvement_id=target and task_id=task.id and unlinked_at is null;
     if not found then raise exception 'IMPROVEMENT_CONFLICT'; end if;
    else
     insert into public.improvement_tasks(workspace_id,project_id,improvement_id,task_id,revision,linked_by)
     values(ws,project,target,task.id,plan.revision+1,actor);
    end if;
    update public.product_improvements set revision=revision+1 where id=target returning * into plan;
  else raise exception 'IMPROVEMENT_DENIED'; end if;
  if reading is not null then
    insert into public.improvement_measures
     select ws,project,plan.id,reading,actor,role_name,day1,day2,now(),a.quantity,a.scope_hash
     from public.improvement_enrollments(plan,day1,day2,now()) a;
  end if;
  if op in ('propose','move','review') then
    insert into public.improvement_events(workspace_id,project_id,improvement_id,revision,action,reason,conditions,review_on,priority,actor)
    values(ws,project,plan.id,plan.revision,action,cmd->>'reason',cmd->>'conditions',(cmd->>'reviewOn')::date,cmd->>'priority',actor);
  end if;
  result_id:=plan.id;result_rev:=plan.revision;
 end if;
 if result_id is null then raise exception 'IMPROVEMENT_CONFLICT';end if;
 result:=jsonb_strip_nulls(jsonb_build_object('id',result_id,'revision',result_rev,'task',task.id,'hash',signature,'member',member));
 insert into public.mutation_receipts(workspace_id,request_key,operation,result,created_by)
  values(ws,req,'IMPROVEMENT',result,actor);
 insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data)
 values(ws,actor,'PRODUCT_IMPROVEMENT_'||upper(op),resource,result_id,jsonb_build_object('revision',result_rev,'action',action));
 return result-'hash'-'member';
end $$;
revoke all on function public.improvement_commit(jsonb,uuid) from public,crm_system,crm_worker;
grant execute on function public.improvement_commit(jsonb,uuid) to crm_app;
