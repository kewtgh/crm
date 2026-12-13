-- Review facts and explicit responsibility changes. No inferred dates or status backfill.
create table public.student_service_events(
  id uuid primary key, workspace_id uuid not null, case_id uuid not null, case_revision int not null,
  kind text not null check(kind in ('EVALUATE','TRANSITION','ASSIGN','HANDOVER','ACCEPT','WITHDRAW')),
  actor_id uuid not null, recorded_at timestamptz not null default clock_timestamp(), effective_on date not null,
  reason text not null check(length(trim(reason)) between 1 and 1000), next_steps text check(length(next_steps)<=2000),
  goal_id uuid, goal_revision int, assessment_id uuid, assessment_revision int, conclusion text,
  previous_owner uuid, recipient_id uuid, destination_id uuid, destination_revision int, previous_event uuid,
  unique(workspace_id,case_id,id),
  foreign key(workspace_id,case_id) references public.student_success_cases(workspace_id,id) on delete cascade,
  foreign key(workspace_id,destination_id) references public.student_success_cases(workspace_id,id) on delete cascade,
  foreign key(workspace_id,case_id,goal_id) references public.student_success_goals(workspace_id,case_id,id) on delete cascade,
  foreign key(workspace_id,assessment_id,assessment_revision) references public.student_assessment_versions(workspace_id,id,revision) on delete cascade,
  foreign key(workspace_id,case_id,previous_event) references public.student_service_events(workspace_id,case_id,id) on delete cascade,
  check((kind='EVALUATE')=(goal_id is not null)), check((assessment_id is null)=(assessment_revision is null)),
  check(case when kind='TRANSITION' then recipient_id is null or conclusion='ACTIVE' else (kind in ('ASSIGN','HANDOVER','ACCEPT','WITHDRAW'))=(recipient_id is not null) end),
  check(kind not in ('ACCEPT','WITHDRAW') or previous_event is not null)
);
create index service_event_case_idx on public.student_service_events(workspace_id,case_id,recorded_at desc);
create index service_event_destination_idx on public.student_service_events(workspace_id,destination_id) where destination_id is not null;
create unique index service_event_response_idx on public.student_service_events(previous_event) where previous_event is not null;
-- Per-item decisions carry references and versions only. Task visibility is checked independently.
create table public.student_service_decisions(
  workspace_id uuid not null,case_id uuid not null,event_id uuid not null,
  kind text not null check(kind in ('GOAL','RISK','INTERVENTION','TASK')),item_id uuid not null,
  item_revision int not null,previous_owner uuid,action text not null check(action in ('KEEP','DEFER','REASSIGN')),
  primary key(event_id,kind,item_id),
  foreign key(workspace_id,case_id,event_id) references public.student_service_events(workspace_id,case_id,id) on delete cascade deferrable initially deferred
);
alter table public.student_service_events enable row level security;
alter table public.student_service_decisions enable row level security;
revoke all on public.student_service_events,public.student_service_decisions from public,crm_app,crm_worker;
grant select on public.student_service_events,public.student_service_decisions to crm_app;
create policy service_events_read on public.student_service_events for select to crm_app using(
  workspace_id=public.current_workspace_id() and public.staff_role_table_access('student_success_cases',false)
  and public.student_success_parent_access(case_id,false)
  and (destination_id is null or public.student_success_parent_access(destination_id,false))
  and (goal_id is null or exists(select 1 from public.student_success_goals g where g.id=goal_id and g.archived_at is null))
);
create policy service_decisions_read on public.student_service_decisions for select to crm_app using(
  workspace_id=public.current_workspace_id() and exists(select 1 from public.student_service_events e where e.id=event_id)
  and case kind
    when 'TASK' then exists(select 1 from public.student_success_task_records t where t.task_id=item_id and t.case_id=student_service_decisions.case_id)
    when 'GOAL' then exists(select 1 from public.student_success_goals g where g.id=item_id and g.archived_at is null)
    when 'RISK' then exists(select 1 from public.student_success_risk_signals r where r.id=item_id and r.archived_at is null)
    when 'INTERVENTION' then exists(select 1 from public.student_success_interventions i where i.id=item_id and i.archived_at is null)
    else false end
);
-- Apply the same staff boundary as each parent. The separate Case and Task RLS policies still intersect.
alter policy staff_role_read_boundary on public.student_success_task_links using(public.staff_role_table_access('student_success_cases',false));
alter policy staff_role_read_boundary on public.student_success_case_status_history using(public.staff_role_table_access('student_success_cases',false));
alter policy staff_role_read_boundary on public.student_success_health_assessments using(public.staff_role_table_access('student_success_checkins',false));
alter policy staff_role_read_boundary on public.student_success_risk_status_history using(public.staff_role_table_access('student_success_risk_signals',false));
alter policy staff_role_read_boundary on public.student_success_intervention_status_history using(public.staff_role_table_access('student_success_interventions',false));

create view public.student_service_work with(security_invoker=true) as
select g.workspace_id,g.case_id,'GOAL'::text kind,g.id,g.revision,g.title label,g.title label_zh,g.owner_id,g.status,
  g.target_on due,true editable,null::uuid goal_id,null::uuid intervention_id
  from public.student_success_goals g where g.archived_at is null and g.status in ('ACTIVE','PLANNED')
union all select r.workspace_id,r.case_id,'RISK',r.id,r.revision,r.summary,r.summary,r.owner_id,r.status,null,true,null,null
  from public.student_success_risk_signals r where r.archived_at is null and r.status in ('OPEN','MONITORING')
union all select i.workspace_id,i.case_id,'INTERVENTION',i.id,i.revision,i.summary,i.summary,i.owner_id,i.status,i.target_end_on,true,null,null
  from public.student_success_interventions i where i.archived_at is null and i.status in ('PLANNED','ACTIVE')
union all select t.workspace_id,l.case_id,'TASK',t.id,t.revision,t.title_en,t.title_zh,t.owner_id,t.status,
  (t.due_at at time zone w.business_timezone)::date,public.can_access_owned_record(t.workspace_id,'TASK',t.id,t.owner_id,true),l.goal_id,l.intervention_id
  from public.student_success_task_links l join public.crm_tasks t on t.workspace_id=l.workspace_id and t.id=l.task_id
  join public.workspaces w on w.id=l.workspace_id where t.archived_at is null and t.status<>'DONE'
    and public.can_access_owned_record(t.workspace_id,'TASK',t.id,t.owner_id,false);
grant select on public.student_service_work to crm_app;

-- A snapshot protects exactly the visible work reviewed by this actor. No hidden Task counts or IDs.
create function public.service_review_token(target_case uuid) returns text
language sql stable security invoker set search_path=public as $$
  select encode(sha256(convert_to(jsonb_build_array(
    (select jsonb_agg(jsonb_build_array(kind,id,revision,editable,goal_id,intervention_id) order by kind,id)
      from public.student_service_work where case_id=target_case),
    (select jsonb_agg(jsonb_build_array(id,revision) order by id) from public.student_success_goals where case_id=target_case and archived_at is null),
    (select jsonb_agg(jsonb_build_array(id,revision) order by id) from public.student_success_outcomes where case_id=target_case),
    (select jsonb_agg(jsonb_build_array(id,revision) order by id) from public.student_success_checkins where case_id=target_case and archived_at is null),
    (select jsonb_agg(jsonb_build_array(m.goal_id,m.revision,a.latest_on,a.actual,a.stale) order by m.goal_id)
      from public.student_goal_measures m join public.student_academic_goals a on a.id=m.goal_id where m.case_id=target_case)
  )::text,'UTF8')),'hex')
$$;
revoke all on function public.service_review_token(uuid) from public;
grant execute on function public.service_review_token(uuid) to crm_app;

create view public.student_service_event_records with(security_invoker=true) as
select e.*,s.cohort_name_en source_en,s.cohort_name_zh source_zh,dest.cohort_name_en destination_en,dest.cohort_name_zh destination_zh,
  u.display_name_en actor_en,u.display_name_zh actor_zh,r.display_name_en recipient_en,r.display_name_zh recipient_zh,
  p.display_name_en previous_en,p.display_name_zh previous_zh,g.title goal_title,a.name evidence,
  e.assessment_id is not null and (a.revision is distinct from e.assessment_revision or a.state='VOID') evidence_stale,
  (select x.kind from public.student_service_events x where x.previous_event=e.id) response,
  (select jsonb_agg(jsonb_build_object('item_id',d.item_id,'kind',d.kind,'action',d.action,'label',coalesce(t.title_en,gg.title,rs.summary,i.summary),
    'label_zh',coalesce(t.title_zh,gg.title,rs.summary,i.summary),'revision',d.item_revision) order by d.kind,d.item_id)
    from public.student_service_decisions d
    left join public.crm_tasks t on d.kind='TASK' and t.id=d.item_id
    left join public.student_success_goals gg on d.kind='GOAL' and gg.id=d.item_id
    left join public.student_success_risk_signals rs on d.kind='RISK' and rs.id=d.item_id
    left join public.student_success_interventions i on d.kind='INTERVENTION' and i.id=d.item_id where d.event_id=e.id) decisions
from public.student_service_events e
join public.student_success_records s on s.id=e.case_id
left join public.student_success_records dest on dest.id=e.destination_id
left join public.user_profiles u on u.user_id=e.actor_id
left join public.user_profiles r on r.user_id=e.recipient_id
left join public.user_profiles p on p.user_id=e.previous_owner
left join public.student_success_goals g on g.id=e.goal_id
left join public.student_assessments a on a.id=e.assessment_id;
grant select on public.student_service_event_records to crm_app;

create function public.student_service_brief(target_case uuid) returns jsonb
language sql stable security invoker set search_path=public,app_auth as $$
 select jsonb_build_object('revision',c.revision,'token',public.service_review_token(c.id),
  'work',coalesce((select jsonb_agg(jsonb_build_object('revision',x.revision,'kind',x.kind,'id',x.id,'label',x.label,'label_zh',x.label_zh,
   'status',x.status,'due',x.due,'editable',x.editable,'owner',p.display_name_en,'owner_zh',p.display_name_zh,
   'goal_id',x.goal_id,'intervention_id',x.intervention_id) order by x.due nulls last,x.kind,x.id)
   from public.student_service_work x left join public.user_profiles p on p.user_id=x.owner_id where x.case_id=c.id),'[]'),
  'goals',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'revision',g.revision,'title',g.title,'status',g.status,
    'evaluated_revision',ev.goal_revision,'evaluation',ev.conclusion,'evaluated_on',ev.effective_on,'evaluation_id',ev.id,'stale',ev.evidence_stale,
    'academic',to_jsonb(a)) order by g.target_on nulls last,g.id)
    from public.student_success_goals g left join public.student_academic_goals a on a.id=g.id
    left join lateral(select id,goal_revision,conclusion,effective_on,evidence_stale from public.student_service_event_records e
      where e.goal_id=g.id order by e.recorded_at desc,e.id limit 1) ev on true
    where g.case_id=c.id and g.archived_at is null),'[]'),
  'outcomes',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'title',o.title,'result',o.result,'day',o.occurred_on)
    order by o.occurred_on desc,o.id) from public.student_success_outcomes o where o.case_id=c.id and o.record_status='RECORDED'),'[]'),
  'lastVisit',(select jsonb_build_object('id',k.id,'summary',k.summary,'source',r.source,'next_steps',k.next_steps)
    from public.student_success_checkins k left join public.student_learning_reviews r on r.checkin_id=k.id
    where k.case_id=c.id and k.archived_at is null order by k.occurred_at desc,k.id limit 1),
  'healthAt',(select max(assessed_at) from public.student_success_health_assessments where case_id=c.id),
  'pending',coalesce((select jsonb_agg(to_jsonb(e) order by e.recorded_at desc) from public.student_service_event_records e
    where (e.case_id=c.id or e.destination_id=c.id) and e.kind='HANDOVER' and e.response is null),'[]')
 ) from public.student_success_records c where c.id=target_case
$$;
revoke all on function public.student_service_brief(uuid) from public;
grant execute on function public.student_service_brief(uuid) to crm_app;
-- Check an intended recipient against existing permissions, never grant access.
-- Only a yes/no answer is used inside the write. Restore the session actor before any mutation.
create function public.service_recipient_allowed(person uuid, source_case uuid, next_case uuid, edit_needed boolean)
returns boolean language plpgsql security definer set search_path=public,app_auth as $$
declare ws uuid:=public.current_workspace_id(); actor uuid:=app_auth.current_user_id(); ok boolean;
begin
  perform 1 from public.workspace_memberships m join app_auth.accounts a on a.id=m.user_id
    where m.user_id=person and m.workspace_id=ws and m.status='ACTIVE' and a.disabled_at is null and a.purged_at is null
    and a.status='ACTIVE' for share of m,a;
  if not found then return false; end if;
  perform set_config('app.user_id',person::text,true);
  ok:=public.staff_role_table_access('student_success_cases',edit_needed)
    and public.student_success_parent_access(source_case,edit_needed)
    and (next_case is null or public.student_success_parent_access(next_case,true));
  perform set_config('app.user_id',actor::text,true);
  return ok is true;
end $$;
revoke all on function public.service_recipient_allowed(uuid,uuid,uuid,boolean) from public;

-- General editing never transfers ownership or rewrites a completed service period.
create or replace function public.save_student_success_case(record_id uuid,expected_revision integer,data jsonb,p_request_key text,status_reason text default '')
returns public.student_success_cases language plpgsql security definer set search_path=public,app_auth as $$
declare c public.student_success_cases; ws uuid:=public.current_workspace_id();
begin
  if expected_revision is not null then
    select * into c from public.student_success_cases x where x.id=record_id and x.workspace_id=ws
      and public.student_success_case_access(to_jsonb(x),true);
    if c.id is null then
      if not exists(select 1 from public.student_enrollments e where e.workspace_id=ws and e.id=(data->>'enrollment_id')::uuid
        and public.student_enrollment_access(to_jsonb(e),true)) then raise exception 'success_enrollment_not_found';end if;
      raise exception 'success_update_forbidden';
    end if;
    if c.revision=expected_revision and c.owner_id is distinct from (data->>'owner_id')::uuid
      and not public.can_assign_crm_task((data->>'owner_id')::uuid) then raise exception 'success_owner_invalid';end if;
    if c.revision=expected_revision and (c.status in ('COMPLETED','CLOSED')
      or c.owner_id is distinct from (data->>'owner_id')::uuid
      or (data->>'status' in ('PLANNING','ACTIVE','CLOSED','PAUSED','COMPLETED') and c.status is distinct from data->>'status' and not (c.status='PLANNING' and data->>'status'='ACTIVE')))
      then raise exception 'SERVICE_REVIEW_REQUIRED'; end if;
  elsif data->>'status' not in ('PLANNING','ACTIVE') then raise exception 'SERVICE_REVIEW_REQUIRED';
  end if;
  return jsonb_populate_record(null::public.student_success_cases,
    public.save_student_success_record('CASE',record_id,expected_revision,data,p_request_key,status_reason));
end $$;

create function public.guard_service_history() returns trigger
language plpgsql security definer set search_path=public as $$
declare c public.student_success_cases;
begin
  if tg_op='DELETE' then
    if pg_trigger_depth()=1 and exists(select 1 from public.student_success_cases where workspace_id=old.workspace_id
      and id=old.case_id and status in ('CLOSED','COMPLETED') for share) then raise exception 'SERVICE_REVIEW_REQUIRED';end if;
    return old;
  end if;
  select * into c from public.student_success_cases where workspace_id=new.workspace_id and id=new.case_id for share;
  if c.status in ('CLOSED','COMPLETED') then raise exception 'SERVICE_REVIEW_REQUIRED'; end if;
  return new;
end $$;
revoke all on function public.guard_service_history() from public;
do $$declare rel text;
begin
  foreach rel in array array['student_success_goals','student_success_checkins','student_success_interventions',
    'student_success_risk_signals','student_success_outcomes','student_success_task_links']
  loop
    execute format('create trigger service_history_guard before insert or update on public.%I for each row execute function public.guard_service_history()',rel);
  end loop;
end $$;

create trigger service_unlink_guard before delete on public.student_success_task_links for each row execute function public.guard_service_history();

-- Student tasks keep their own owner, reminder, revision and privacy contracts.
alter table public.student_success_task_links add column checkin_id uuid,
 add constraint service_checkin_task_fk foreign key(workspace_id,case_id,checkin_id)
 references public.student_success_checkins(workspace_id,case_id,id) on delete set null(checkin_id);

create function public.create_service_task(parent public.student_success_cases,student uuid,goal uuid,intervention uuid,visit uuid,task jsonb)
returns uuid language plpgsql security definer set search_path=public,app_auth as $$
declare actor uuid:=app_auth.current_user_id(); staff uuid:=(task->>'ownerId')::uuid;
 due timestamptz:=(task->>'dueAt')::timestamptz; title text:=trim(task->>'title'); new_task_id uuid; link uuid:=gen_random_uuid();
begin
 if coalesce(length(title),0) not between 1 and 160 or due is null or not isfinite(due)
    then raise exception 'SUCCESS_INPUT_INVALID'; end if;
 if not public.can_assign_crm_task(staff) or not public.service_recipient_allowed(staff,parent.id,null,true)
    then raise exception 'SUCCESS_OWNER_INVALID'; end if;
 insert into public.crm_tasks(workspace_id,title_zh,title_en,related_type,related_id,owner_id,due_at,created_by)
    values(parent.workspace_id,title,title,'STUDENT',student,staff,due,actor) returning id into new_task_id;
 if intervention is not null then
   perform public.save_student_success_intervention_task_link(link,parent.id,new_task_id,goal,intervention,null,false,'service-task-'||link);
 else
   perform public.save_student_success_task_link(link,parent.id,new_task_id,goal,null,false,'service-task-'||link);
 end if;
 if visit is not null then
   update public.student_success_task_links set checkin_id=visit where id=link;
 end if;
 return new_task_id;
end $$;
revoke all on function public.create_service_task(public.student_success_cases,uuid,uuid,uuid,uuid,jsonb) from public;

-- An explicit action locks the Case, the selected child revisions and the current authority.
create function public.save_student_service(target_case uuid,expected_revision integer,command jsonb,p_request_key text)
returns jsonb language plpgsql security definer set search_path=public,app_auth as $$
declare
 ws uuid:=public.current_workspace_id(); actor uuid:=app_auth.current_user_id(); op text:=command->>'kind';
 eid uuid:=gen_random_uuid(); en public.student_enrollments; c public.student_success_cases; dest public.student_success_cases;
 staff uuid:=(command->>'recipientId')::uuid;
 fingerprint text; receipt public.mutation_receipts; response jsonb; original public.student_service_events;
 result text:=command->>'conclusion'; reason text:=trim(command->>'reason'); steps text:=trim(command->>'nextSteps');
 today date; effective date; review date; subject uuid; delegated int:=0; prior uuid:=(command->>'previousEvent')::uuid;
 goal public.student_success_goals; exam public.student_assessment_versions; linked public.student_goal_measures;
 sid uuid:=(command->>'goalId')::uuid; iid uuid:=(command->>'interventionId')::uuid;
 vid uuid:=(command->>'checkinId')::uuid; new_task_id uuid; evidence_id uuid:=(command->>'assessmentId')::uuid;
 next_case uuid:=(command->>'destinationId')::uuid; v public.student_success_checkins;
 task public.crm_tasks; item record; action text; owner uuid; payload jsonb; business_tz text; old_owner uuid;
begin
 if actor is null or not public.is_workspace_member(ws) or not public.staff_role_table_access('student_success_cases',true)
   or not public.student_success_parent_access(target_case,true) then raise exception 'SUCCESS_UPDATE_FORBIDDEN';end if;
 if jsonb_typeof(command) is distinct from 'object' or coalesce(op,'') not in
   ('EVALUATE','TRANSITION','ASSIGN','TASK','VISIT','HANDOVER','ACCEPT','WITHDRAW') or expected_revision is null
   or coalesce(length(p_request_key),0) not between 8 and 160 or (op not in ('VISIT','TASK')
   and coalesce(length(reason),0) not between 1 and 1000) or length(steps)>2000
   then raise exception 'SUCCESS_INPUT_INVALID';end if;
 perform 1 from public.workspace_memberships m join app_auth.accounts a on a.id=m.user_id
   where m.workspace_id=ws and m.user_id=actor and m.status='ACTIVE' and a.disabled_at is null and a.purged_at is null for share of m,a;
 if not found then raise exception 'SUCCESS_UPDATE_FORBIDDEN';end if;
 select business_timezone into business_tz from public.workspaces where id=ws;
 today:=(now() at time zone business_tz)::date; effective:=today;
 fingerprint:=encode(sha256(convert_to(jsonb_build_array(target_case,expected_revision,command)::text,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended(ws::text||':'||p_request_key,0));
 if evidence_id is not null then
   perform pg_advisory_xact_lock(hashtextextended('assessment:'||ws::text||evidence_id::text,0));
 end if;
 select e.* into en from public.student_enrollments e join public.student_success_cases p on p.enrollment_id=e.id and p.workspace_id=e.workspace_id
   where p.id=target_case and p.workspace_id=ws and public.student_enrollment_access(to_jsonb(e),true) for share of e;
 if not found or not public.lock_live_student(ws,en.student_id,true) then raise exception 'SUCCESS_ENROLLMENT_NOT_FOUND';end if;
 perform pg_advisory_xact_lock(hashtextextended('success-enrollment:'||ws::text||':'||en.id::text,0));
 if op in ('ACCEPT','WITHDRAW') then
   select * into original from public.student_service_events e where e.case_id=target_case and e.workspace_id=ws and e.id=prior and e.kind='HANDOVER' for update;
   if not found or (op='ACCEPT' and actor<>original.recipient_id) then raise exception 'SUCCESS_UPDATE_FORBIDDEN';end if;
   staff:=original.recipient_id;next_case:=original.destination_id;
 elsif op<>'HANDOVER' then next_case:=null;end if;
 perform 1 from public.student_success_cases where workspace_id=ws and id in (target_case,next_case) order by id for update;
 select * into c from public.student_success_cases p where p.workspace_id=ws and p.id=target_case
   and public.student_success_case_access(to_jsonb(p),true);
 if not found then raise exception 'SUCCESS_UPDATE_FORBIDDEN'; end if;
 old_owner:=c.owner_id;
 if next_case is not null then
   select p.* into dest from public.student_success_cases p join public.student_enrollments e on e.id=p.enrollment_id and e.workspace_id=p.workspace_id
     where p.workspace_id=ws and p.id=next_case and p.id<>c.id and e.student_id=en.student_id
       and public.student_success_case_access(to_jsonb(p),true) for share of e;
   if not found then raise exception 'SUCCESS_UPDATE_FORBIDDEN';end if;
 end if;
 select * into receipt from public.mutation_receipts where workspace_id=ws and request_key=p_request_key;
 if found then
   if receipt.operation<>'STUDENT_SERVICE' or receipt.created_by is distinct from actor or receipt.result->>'hash' is distinct from fingerprint
     then raise exception 'SUCCESS_REQUEST_CONFLICT'; end if;
   if receipt.result->>'taskId' is not null and not exists(select 1 from public.crm_tasks t
     where t.workspace_id=ws and t.id=(receipt.result->>'taskId')::uuid and t.archived_at is null and public.can_access_owned_record(ws,'TASK',t.id,t.owner_id,false))
     then raise exception 'SUCCESS_TASK_FORBIDDEN';end if;
   return receipt.result-'hash';
 end if;
 if c.revision<>expected_revision then raise exception 'SUCCESS_VERSION_CONFLICT'; end if;
 if c.status in ('COMPLETED','CLOSED') and op not in ('TRANSITION','HANDOVER','WITHDRAW','ACCEPT')
    then raise exception 'SERVICE_REVIEW_REQUIRED'; end if;
 if op='VISIT' and (command->>'source' is null or (command->>'health' is not null and coalesce(length(trim(command->>'rationale')),0)=0))
    then raise exception 'SUCCESS_INPUT_INVALID';end if;
 if op in ('EVALUATE','VISIT','TASK') then
   if sid is not null then
     select * into goal from public.student_success_goals g where g.workspace_id=ws and g.id=sid and g.case_id=c.id and g.archived_at is null for update;
     if not found or goal.revision is distinct from (command->>'goalRevision')::int then raise exception 'SUCCESS_VERSION_CONFLICT'; end if;
   end if;
   if evidence_id is not null then
     select * into exam from public.student_assessment_versions x where x.workspace_id=ws and x.id=evidence_id and x.student_id=en.student_id
       and (x.enrollment_id is null or x.enrollment_id=en.id) order by revision desc limit 1;
     if not found or exam.state<>'CONFIRMED' or exam.revision is distinct from (command->>'assessmentRevision')::int
       then raise exception 'SERVICE_EVIDENCE_CONFLICT'; end if;
   end if;
 end if;
 if prior is not null and op not in ('EVALUATE','ACCEPT','WITHDRAW') then raise exception 'SUCCESS_INPUT_INVALID';end if;
 if op='EVALUATE' then
   effective:=(command->>'effectiveOn')::date;
   if goal.id is null or effective is null or not isfinite(effective) or effective>today or effective<exam.assessed_on
     or coalesce(result,'') not in ('ACHIEVED','NOT_ACHIEVED','ACTIVE') or coalesce(length(steps),0)=0 then raise exception 'SUCCESS_INPUT_INVALID'; end if;
   select * into linked from public.student_goal_measures m where m.workspace_id=ws and m.goal_id=sid;
   if linked.revision is distinct from (command->>'measureRevision')::int or (linked.goal_id is not null and not exists(
     select 1 from public.student_assessments a where a.workspace_id=ws and a.id=linked.assessment_id and a.revision=linked.assessment_revision
       and a.state<>'VOID' and (exam.id is null or a.comparison_key=exam.comparison_key)))
     then raise exception 'SERVICE_EVIDENCE_CONFLICT'; end if;
   if prior is not null and not exists(select 1 from public.student_service_events e where e.workspace_id=ws and e.id=prior and e.case_id=c.id
      and e.goal_id=sid and e.kind='EVALUATE' and e.goal_revision+1=goal.revision) then raise exception 'SUCCESS_VERSION_CONFLICT'; end if;
   payload:=jsonb_build_object('case_id',c.id,'goal_type',goal.goal_type,'title',goal.title,'description',goal.description,
     'owner_id',goal.owner_id,'target_on',goal.target_on,'status',result,'achieved_at',
     case when result='ACHIEVED' then effective::timestamp at time zone business_tz end);
   perform public.save_student_success_goal(sid,goal.revision,payload,'service-goal-'||eid);
 elsif op in ('TASK','VISIT') then
   if iid is not null then
     perform 1 from public.student_success_interventions i where i.workspace_id=ws and i.case_id=c.id and i.id=iid
       and i.revision=(command->>'interventionRevision')::int and i.archived_at is null for share;
     if not found then raise exception 'SUCCESS_VERSION_CONFLICT'; end if;
   end if;
   if op='VISIT' then
     vid:=gen_random_uuid();
     if command->>'occurredAt' is null or (command->>'occurredAt')::timestamptz>now() or coalesce(length(trim(command->>'summary')),0)=0
       or (exam.id is not null and (command->>'occurredAt')::timestamptz at time zone business_tz < exam.assessed_on)
       then raise exception 'SUCCESS_INPUT_INVALID'; end if;
     perform public.save_student_success_checkin(vid,null,jsonb_build_object('case_id',c.id,'checkin_type','ACADEMIC',
       'conducted_by',actor,'occurred_at',command->>'occurredAt','summary',command->>'summary','next_steps',steps),
       'service-visit-'||eid,jsonb_build_object('assess_health',command->>'health' is not null,'health_status',command->>'health',
       'rationale',command->>'rationale','update_next_review',coalesce((command->>'setReview')::boolean,false),
       'next_review_on',command->>'reviewOn','expected_case_revision',c.revision));
   elsif vid is not null then
     select * into v from public.student_success_checkins k where k.workspace_id=ws and k.case_id=c.id and k.id=vid and k.archived_at is null for share;
     if not found or v.revision is distinct from (command->>'checkinRevision')::int then raise exception 'SUCCESS_VERSION_CONFLICT';end if;
   end if;
   if command->>'task' is not null then
     new_task_id:=public.create_service_task(c,en.student_id,sid,iid,vid,command->'task');
   elsif op='TASK' then raise exception 'SUCCESS_INPUT_INVALID';end if;
   if op='VISIT' then
     insert into public.student_learning_reviews(workspace_id,case_id,checkin_id,goal_id,assessment_id,assessment_revision,task_link_id,source,review_kind)
       values(ws,c.id,vid,sid,evidence_id,exam.revision,(select l.id from public.student_success_task_links l where l.task_id=new_task_id),
         command->>'source','REVIEW');
   end if;
 elsif op in ('ASSIGN','TRANSITION') then
   perform 1 from public.crm_tasks t join public.student_success_task_links l on l.workspace_id=t.workspace_id and l.task_id=t.id
     where t.workspace_id=ws and l.case_id=c.id and t.archived_at is null and t.status<>'DONE'
       and public.can_access_owned_record(ws,'TASK',t.id,t.owner_id,false) order by t.id for update of t;
   if public.service_review_token(c.id) is distinct from command->>'token' then raise exception 'SUCCESS_VERSION_CONFLICT';end if;
   if jsonb_typeof(command->'decisions') is distinct from 'object' or coalesce(length(steps),0)=0 then raise exception 'SUCCESS_INPUT_INVALID';end if;
   owner:=c.owner_id;review:=c.next_review_on;
   if op='ASSIGN' then
     if not public.can_assign_crm_task(staff) or not public.service_recipient_allowed(staff,c.id,null,true) then raise exception 'SUCCESS_OWNER_INVALID';end if;
     if command->>'changeCaseOwner'='true' then owner:=staff; end if;
     result:=c.status;
   else
     if result is null or not (case c.status
       when 'PLANNING' then result in ('ACTIVE','PAUSED','COMPLETED','CLOSED')
       when 'ACTIVE' then result in ('PAUSED','COMPLETED','CLOSED')
       when 'PAUSED' then result in ('ACTIVE','COMPLETED','CLOSED')
       when 'COMPLETED' then result in ('ACTIVE','CLOSED')
       when 'CLOSED' then result='ACTIVE'
       else false end) then raise exception 'SERVICE_TRANSITION_INVALID';end if;
     if command ? 'reviewOn' then review:=(command->>'reviewOn')::date;end if;
     if staff is not null then
       if result<>'ACTIVE' or not public.can_assign_crm_task(staff) then raise exception 'SUCCESS_OWNER_INVALID';end if;
       owner:=staff;
     end if;
     if result='ACTIVE' and (en.status not in ('REGISTERING','ACTIVE','COMPLETED') or review<today or
       not public.service_recipient_allowed(owner,c.id,null,true)) then raise exception 'SERVICE_RESUME_INVALID';end if;
   end if;
   payload:=command->'decisions';
   for item in select * from public.student_service_work x where x.case_id=c.id and x.workspace_id=ws order by x.kind,x.id
   loop
     action:=payload->>(item.kind||':'||item.id);
     payload:=payload-(item.kind||':'||item.id);
     if action is null or not (action='KEEP' or (op='TRANSITION' and action='DEFER') or (op='ASSIGN' and action='REASSIGN'))
       then raise exception 'SERVICE_DECISION_REQUIRED';end if;
     if action='REASSIGN' then
       if not item.editable or staff=item.owner_id then raise exception 'SERVICE_ASSIGN_INVALID';end if;
       if item.kind='TASK' then
         select * into task from public.crm_tasks t where t.workspace_id=ws and t.id=item.id and t.revision=item.revision for update;
         if not found then raise exception 'SUCCESS_VERSION_CONFLICT';end if;
         if exists(select 1 from public.student_progress_task_links automatic where automatic.task_id=task.id)
            then raise exception 'SERVICE_ASSIGN_INVALID';end if;
         perform public.save_crm_record('tasks',task.id,task.updated_at,jsonb_build_object('ownerId',staff));
         if not exists(select 1 from public.crm_tasks t where t.workspace_id=ws and t.id=task.id and t.owner_id=staff)
           then raise exception 'SERVICE_ASSIGN_INVALID';end if;
         -- Returning to an earlier assignee may hit an existing cancelled reminder with the same key.
         if task.due_at>now() then
           update public.reminders r set status='PENDING' where r.workspace_id=ws and r.source_type='TASK' and r.source_id=task.id
             and r.reminder_type='TASK_DUE' and r.recipient_id=staff and r.status='CANCELLED'
             and r.scheduled_at=greatest(now()+interval '1 minute',task.due_at-interval '1 hour')
             and not exists(select 1 from public.reminders p where p.workspace_id=ws and p.source_type='TASK' and p.source_id=task.id and p.status='PENDING');
         end if;
       else
         -- Narrow ownership-only change. Do not rewrite observed dates, status, assessment or attribution.
         execute format('update public.%I set owner_id=$1,revision=revision+1,updated_at=clock_timestamp()
           where workspace_id=$2 and case_id=$3 and id=$4 and revision=$5 and archived_at is null returning id',
           case item.kind when 'GOAL' then 'student_success_goals' when 'RISK' then 'student_success_risk_signals'
              when 'INTERVENTION' then 'student_success_interventions' end)
           into subject using staff,ws,c.id,item.id,item.revision;
         if subject is null then raise exception 'SUCCESS_VERSION_CONFLICT';end if;
       end if;
       delegated:=delegated+1;
     end if;
     insert into public.student_service_decisions(workspace_id,case_id,event_id,kind,item_id,item_revision,previous_owner,action)
       values(ws,c.id,eid,item.kind,item.id,item.revision,item.owner_id,action);
   end loop;
   if payload<>'{}' then raise exception 'SUCCESS_VERSION_CONFLICT';end if;
   if op='ASSIGN' and delegated=0 and owner is not distinct from c.owner_id then raise exception 'SERVICE_ASSIGN_INVALID';end if;
   if op='TRANSITION' or owner is distinct from c.owner_id then
     perform public.save_student_success_record('CASE',c.id,c.revision,jsonb_build_object('enrollment_id',c.enrollment_id,
       'status',result,'owner_id',owner,'health_status',c.health_status,'next_review_on',review,
       'success_summary',c.success_summary,'plan_summary',c.plan_summary),'service-case-'||eid,reason);
   end if;
   if op='ASSIGN' then result:=case when owner is distinct from c.owner_id then 'OWNER' else 'DELEGATE' end;end if;
 elsif op='HANDOVER' then
   if staff=actor or staff is null or not public.service_recipient_allowed(staff,c.id,next_case,true)
     then raise exception 'SUCCESS_OWNER_INVALID';end if;
   if coalesce(length(steps),0)=0 then raise exception 'SUCCESS_INPUT_INVALID'; end if;
   if dest.revision is distinct from (command->>'destinationRevision')::int or dest.status in ('CLOSED','COMPLETED') then
     raise exception 'SUCCESS_VERSION_CONFLICT';end if;
   if exists(select 1 from public.student_service_events h where h.case_id=c.id and h.kind='HANDOVER' and h.recipient_id=staff
       and h.destination_id is not distinct from next_case and not exists(select 1 from public.student_service_events r where r.previous_event=h.id))
     then raise exception 'SERVICE_HANDOVER_PENDING';end if;
 else
   if exists(select 1 from public.student_service_events where previous_event=prior)
      or (op='ACCEPT' and (original.case_revision<>c.revision or original.destination_revision is distinct from dest.revision))
      then raise exception 'SUCCESS_VERSION_CONFLICT'; end if;
   if op='WITHDRAW' and actor<>original.actor_id and actor is distinct from c.owner_id and public.current_crm_role() not in ('ADMIN','SUPER_ADMIN')
      then raise exception 'SUCCESS_UPDATE_FORBIDDEN';end if;
 end if;
 if op not in ('TASK','VISIT') then
   insert into public.student_service_events(id,workspace_id,case_id,case_revision,kind,actor_id,effective_on,reason,next_steps,
     goal_id,goal_revision,assessment_id,assessment_revision,conclusion,previous_owner,recipient_id,destination_id,destination_revision,previous_event)
   values(eid,ws,c.id,c.revision,op,actor,effective,reason,steps,goal.id,goal.revision,exam.id,exam.revision,
     case when op in ('ASSIGN','EVALUATE','TRANSITION') then result end,old_owner,
     case when op in ('HANDOVER','ACCEPT','WITHDRAW','ASSIGN','TRANSITION') then staff end,dest.id,dest.revision,prior);
 else
   eid:=case when op='TASK' then new_task_id else vid end;
 end if;
 response:=jsonb_strip_nulls(jsonb_build_object('id',eid,'caseId',c.id,'taskId',new_task_id,'checkinId',vid,'destinationId',dest.id));
 insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data)
   values(ws,actor,'STUDENT_SERVICE_'||op,'STUDENT_SUCCESS_CASE',c.id,jsonb_build_object('record',eid,'caseRevision',c.revision,'delegated',delegated));
 insert into public.mutation_receipts(workspace_id,request_key,operation,result,created_by)
   values(ws,p_request_key,'STUDENT_SERVICE',response||jsonb_build_object('hash',fingerprint),actor);
 return response;
end $$;
revoke all on function public.save_student_service(uuid,integer,jsonb,text) from public;
grant execute on function public.save_student_service(uuid,integer,jsonb,text) to crm_app;
-- Erasure includes task dispatch rows and request receipts. The existing privacy command owns deletion.
create function public.erase_service_context() returns trigger
language plpgsql security definer set search_path=public as $$
declare tasks uuid[];
begin
  select array_agg((result->>'taskId')::uuid) into tasks from public.mutation_receipts
    where workspace_id=old.workspace_id and operation='STUDENT_SERVICE' and result->>'caseId'=old.id::text and result ? 'taskId';
  if tasks is not null then
    delete from public.notification_outbox o where o.workspace_id=old.workspace_id and o.template_key='reminder'
      and o.status in ('PENDING','FAILED','DEAD') and exists(select 1 from public.reminders r where r.workspace_id=o.workspace_id
        and r.source_type='TASK' and r.source_id=any(tasks) and r.id::text=o.payload->>'reminderId');
    delete from public.user_notifications where workspace_id=old.workspace_id and source_type='TASK' and source_id=any(tasks);
    delete from public.reminders where workspace_id=old.workspace_id and source_type='TASK' and source_id=any(tasks);
  end if;
  delete from public.mutation_receipts where workspace_id=old.workspace_id and operation='STUDENT_SERVICE'
    and (result->>'caseId'=old.id::text or result->>'destinationId'=old.id::text);
  return old;
end $$;
revoke all on function public.erase_service_context() from public;
create trigger academic_service_erasure before delete on public.student_success_cases for each row execute function public.erase_service_context();

alter function public.academic_privacy_records(uuid,uuid) rename to academic_privacy_before_service;
revoke all on function public.academic_privacy_before_service(uuid,uuid) from public,crm_worker;
create function public.academic_privacy_records(job_id uuid,token uuid) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare checked jsonb;
begin
  checked:=public.academic_privacy_before_service(job_id,token);
  return checked||(with cases as (
    select c.id from public.generated_jobs j join public.students s on s.workspace_id=j.workspace_id and s.person_id=(j.parameters->>'contactId')::uuid
      join public.student_enrollments e on e.student_id=s.id and e.workspace_id=s.workspace_id
      join public.student_success_cases c on c.workspace_id=e.workspace_id and c.enrollment_id=e.id where j.id=job_id
  ) select jsonb_build_object(
    'serviceEvents',coalesce((select jsonb_agg(to_jsonb(h)-'workspace_id' order by h.recorded_at,h.id)
      from public.student_service_events h where h.case_id in(select id from cases)),'[]'),
    'serviceDecisions',coalesce((select jsonb_agg((to_jsonb(d)-'workspace_id')||jsonb_build_object('id',d.event_id::text||'/'||d.kind||'/'||d.item_id)
      order by d.event_id,d.kind,d.item_id) from public.student_service_decisions d where d.case_id in(select id from cases)),'[]')));
end $$;
revoke all on function public.academic_privacy_records(uuid,uuid) from public,crm_app,crm_system;
grant execute on function public.academic_privacy_records(uuid,uuid) to crm_worker;
