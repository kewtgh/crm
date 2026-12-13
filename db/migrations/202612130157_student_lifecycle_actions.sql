-- The worker and readers share exactly one schedule. The migration owner keeps
-- the worker's existing scope. Staff callers now use their own tracking RLS.
alter view public.student_progress_reminder_schedule set (security_invoker=true);
grant select on public.student_progress_reminder_schedule to crm_app;
create index student_action_review_task on public.student_learning_reviews(task_link_id) where task_link_id is not null;
create index student_action_milestones on public.admission_milestones(workspace_id,enrollment_id)
 where archived_at is null and milestone_type='SUPPLEMENTARY_MATERIALS' and status not in ('COMPLETED','CANCELLED','WAIVED');
create index student_action_task_subject on public.crm_tasks(workspace_id,related_id) where related_type='STUDENT' and archived_at is null;
create index student_action_progression on public.progression_batch_items(student_id,batch_id);
create policy read_progress_task_match on public.student_progress_task_links for select to crm_app using (
  exists(select 1 from public.student_progress_tracking p where p.id=tracking_id)
  and exists(select 1 from public.crm_tasks t where t.id=task_id)
);
grant select on public.student_progress_task_links to crm_app;

-- Only for explicit relations that have no link in the originating domain.
-- No queue, owner, status, deadline or student data snapshot.
create table public.student_action_task_refs(
 task_id uuid primary key references public.crm_tasks(id) on delete cascade,
 workspace_id uuid not null references public.workspaces(id) on delete cascade,
 student_id uuid not null references public.students(id) on delete cascade,
 origin text not null check(origin in ('APPLICATION','MILESTONE','ASSESSMENT','CASE')),
 source_id uuid not null,
 cycle text not null
);
create index student_action_refs_subject on public.student_action_task_refs(workspace_id,student_id);
alter table public.student_action_task_refs enable row level security;
revoke all on public.student_action_task_refs from public,crm_app,crm_system,crm_worker;
grant select on public.student_action_task_refs to crm_app;
create policy readable_action_reference on public.student_action_task_refs for select to crm_app using(
 workspace_id=public.current_workspace_id() and public.education_business_student_access(student_id,false)
 and exists(select 1 from public.crm_tasks t where t.id=task_id)
 and case origin
  when 'CASE' then public.student_success_parent_access(source_id,false)
  when 'APPLICATION' then exists(select 1 from public.student_applications a where a.id=source_id)
  when 'MILESTONE' then exists(select 1 from public.admission_milestones m where m.id=source_id)
  when 'ASSESSMENT' then exists(select 1 from public.student_assessments x where x.id=source_id)
 end
);

-- Called with the current actor (including an explicitly checked recipient).
-- Verify the stored subject, never a caller-supplied student/owner pair.
create function public.action_subject_allowed(subject uuid,origin text,source uuid,edit boolean)
returns boolean language sql stable security definer set search_path=public,app_auth as $$
 select public.staff_role_table_access('students',false)
 and public.education_business_student_access(subject,edit)
 and case origin
  when 'APPLICATION' then exists(select 1 from public.student_applications a
    join public.student_enrollments e on e.id=a.enrollment_id and e.workspace_id=a.workspace_id
    where a.id=source and e.student_id=subject and public.student_application_access(to_jsonb(a),edit))
  when 'MILESTONE' then exists(select 1 from public.admission_milestones m
    join public.student_enrollments e on e.id=m.enrollment_id and e.workspace_id=m.workspace_id
    where m.id=source and m.archived_at is null and e.student_id=subject and public.admission_milestone_access(to_jsonb(m),edit))
  when 'ASSESSMENT' then exists(select 1 from public.student_assessment_versions x
    where x.id=$3 and x.student_id=subject and x.workspace_id=public.current_workspace_id()
      and not exists(select 1 from public.student_assessment_versions newer where newer.id=x.id and newer.revision>x.revision)
      and (x.enrollment_id is null or exists(select 1 from public.student_enrollments e where e.id=x.enrollment_id
        and e.student_id=subject and public.student_enrollment_access(to_jsonb(e),edit))))
  when 'CASE' then public.staff_role_table_access('student_success_cases',edit) and public.student_success_parent_access(source,edit)
  else false end
$$;
revoke all on function public.action_subject_allowed(uuid,text,uuid,boolean) from public;

-- Hide a student task on revocation even before the next worker cycle. A
-- pre-existing independent task merely linked by staff keeps its own ACL.
create function public.student_task_available(target uuid)
returns boolean language plpgsql stable security definer set search_path=public,app_auth as $$
declare t public.crm_tasks; ref public.student_action_task_refs; link uuid;
begin
 select * into t from public.crm_tasks where id=target and workspace_id=public.current_workspace_id();
 if not found then return true;end if;
 select * into ref from public.student_action_task_refs where task_id=target;
 if found then return public.action_subject_allowed(ref.student_id,ref.origin,ref.source_id,false);end if;
 if t.related_type is distinct from 'STUDENT' then return true;end if;
 if not public.staff_role_table_access('students',false) or not public.education_business_student_access(t.related_id,false)
   then return false;end if;
 select tracking_id into link from public.student_progress_task_links where task_id=target;
 if found then return exists(select 1 from public.student_progress_tracking p where p.id=link and public.student_progress_access(p,false));end if;
 select case_id into link from public.student_success_task_links where task_id=target;
 if found then return public.student_success_parent_access(link,false);end if;
 return true;
end $$;
revoke all on function public.student_task_available(uuid) from public;
create policy notification_task_visible on public.user_notifications as restrictive for select to crm_app using(
 source_type is distinct from 'TASK' or exists(select 1 from public.crm_tasks t where t.id=source_id));
create policy reminder_task_visible on public.reminders as restrictive for select to crm_app using(
 source_type is distinct from 'TASK' or exists(select 1 from public.crm_tasks t where t.id=source_id));

-- Check active membership once per workspace, not per action. Existing
-- team membership limits the display filter and never grants record access.
create function public.student_action_staff() returns table(person uuid,teammate boolean)
language sql stable security definer set search_path=public,app_auth as $$
 select m.user_id, m.user_id=app_auth.current_user_id() or exists(
   select 1 from public.sales_team_members me
   join public.sales_team_memberships mine on mine.member_id=me.id and mine.workspace_id=me.workspace_id and mine.status='ACTIVE'
   join public.sales_teams team on team.id=mine.team_id and team.workspace_id=mine.workspace_id and team.active
   join public.sales_team_memberships shared on shared.team_id=team.id and shared.workspace_id=team.workspace_id and shared.status='ACTIVE'
   join public.sales_team_members peer on peer.id=shared.member_id and peer.workspace_id=shared.workspace_id and peer.active
   where me.workspace_id=m.workspace_id and me.active and me.auth_user_id=app_auth.current_user_id()
     and peer.auth_user_id=m.user_id)
 from public.workspace_memberships m join app_auth.accounts a on a.id=m.user_id
 where m.workspace_id=public.current_workspace_id() and public.is_workspace_member(m.workspace_id)
 and public.staff_role_table_access('students',false) and m.status='ACTIVE'
 and a.status='ACTIVE' and a.disabled_at is null and a.purged_at is null
 and m.role not in ('FINANCE_MANAGER','FINANCE_SPECIALIST')
$$;
revoke all on function public.student_action_staff() from public;
grant execute on function public.student_action_staff() to crm_app;

-- The Task detail can return to an authorized source even after a signal clears.
-- Service tasks already have the case return link.
create view public.student_action_task_sources with(security_invoker=true) as
 select r.task_id,r.origin,r.student_id,r.source_id,m.enrollment_id from public.student_action_task_refs r
 left join public.admission_milestones m on r.origin='MILESTONE' and m.id=r.source_id
 where r.origin<>'CASE' and (r.origin<>'MILESTONE' or m.id is not null)
 union all
 select l.task_id,p.kind,p.student_id,p.id,p.enrollment_id from public.student_progress_task_links l
 join public.student_progress_records p on p.id=l.tracking_id where not l.suspended;
grant select on public.student_action_task_sources to crm_app;
-- Create an independent follow-up only after manual confirmation. The existing
-- service, assignment, receipt and CRM task commands own the actual work.
create function public.create_student_action_task(subject uuid,origin text,source uuid,expected_revision integer,
 cycle text,task jsonb,p_request_key text) returns jsonb
language plpgsql security definer set search_path=public,app_auth as $$
declare ws uuid:=public.current_workspace_id(); actor uuid:=app_auth.current_user_id();
 staff uuid:=(task->>'ownerId')::uuid; title text:=trim(task->>'title'); due timestamptz:=(task->>'dueAt')::timestamptz;
 receipt public.mutation_receipts; fingerprint text; output jsonb; tid uuid; person uuid; valid boolean;
 a public.student_applications; m public.admission_milestones; x public.student_assessment_versions; c public.student_success_cases;
begin
 if actor is null or not public.is_workspace_member(ws) or not public.staff_role_table_access('crm_tasks',true)
    or not public.action_subject_allowed(subject,origin,source,true) then raise exception 'SUCCESS_UPDATE_FORBIDDEN';end if;
 if coalesce(length(p_request_key),0) not between 8 and 160 or coalesce(length(title),0) not between 1 and 160
   or expected_revision is null or cycle is null or staff is null or due is null or not isfinite(due)
   then raise exception 'SUCCESS_INPUT_INVALID';end if;
 fingerprint:=encode(sha256(convert_to(jsonb_build_array(subject,origin,source,expected_revision,cycle,task)::text,'UTF8')),'hex');
 perform pg_advisory_xact_lock(hashtextextended(ws::text||':'||p_request_key,0));
 if not public.lock_live_student(ws,subject,true) then raise exception 'SUCCESS_UPDATE_FORBIDDEN';end if;
 select person_id into person from public.students where id=subject;
 select * into receipt from public.mutation_receipts where workspace_id=ws and request_key=p_request_key;
 if found then
   if receipt.operation<>'STUDENT_ACTION_TASK' or receipt.created_by is distinct from actor
     or receipt.result->>'hash' is distinct from fingerprint then raise exception 'SUCCESS_REQUEST_CONFLICT';end if;
   if not exists(select 1 from public.crm_tasks t where t.id=(receipt.result->>'taskId')::uuid
     and t.archived_at is null and public.can_access_owned_record(ws,'TASK',t.id,t.owner_id,false)
     and public.student_task_available(t.id)) then raise exception 'SUCCESS_TASK_FORBIDDEN';end if;
   return receipt.result-'hash';
 end if;
 if origin='APPLICATION' then
   select * into a from public.student_applications where id=source and workspace_id=ws for share;
   valid:=a.revision=expected_revision and case when a.status in ('PREPARING','DRAFT') and a.deadline_on is not null
     then cycle='APPLICATION_DEADLINE' when a.status in ('SUBMITTED','UNDER_REVIEW') then cycle='APPLICATION_RESULT' else false end;
 elsif origin='MILESTONE' then
   select * into m from public.admission_milestones where id=source and workspace_id=ws for share;
   valid:=m.revision=expected_revision and m.milestone_type='SUPPLEMENTARY_MATERIALS' and cycle='MATERIALS'
     and m.status not in ('COMPLETED','CANCELLED','WAIVED');
 elsif origin='ASSESSMENT' then
   perform pg_advisory_xact_lock(hashtextextended('assessment:'||ws::text||source::text,0));
   select * into x from public.student_assessment_versions where id=$3 and workspace_id=ws order by revision desc limit 1;
   valid:=x.revision=expected_revision and x.state='PLANNED' and cycle='ASSESSMENT';
 elsif origin='CASE' then
   select * into c from public.student_success_cases where id=source and workspace_id=ws;
   valid:=c.revision=expected_revision and c.status in ('ACTIVE','PLANNING') and cycle='SUPPORT_REVIEW/'||to_char(c.next_review_on,'YYYY-MM-DD');
 end if;
 if valid is not true then raise exception 'SUCCESS_VERSION_CONFLICT';end if;
 if public.action_subject_allowed(subject,origin,source,true) is not true or
    (origin='CASE' and not exists(select 1 from public.student_enrollments e where e.id=c.enrollment_id and e.student_id=subject))
   then raise exception 'SUCCESS_UPDATE_FORBIDDEN';end if;
 perform 1 from public.workspace_memberships u join app_auth.accounts p on p.id=u.user_id
   where u.workspace_id=ws and u.user_id=staff and u.status='ACTIVE' and p.status='ACTIVE'
     and p.disabled_at is null and p.purged_at is null for share of u,p;
 if not found or not public.can_assign_crm_task(staff) then raise exception 'SUCCESS_OWNER_INVALID';end if;
 perform set_config('app.user_id',staff::text,true);
 valid:=public.action_subject_allowed(subject,origin,source,false) and public.staff_role_table_access('crm_tasks',false)
   and public.current_crm_role() not in ('FINANCE_MANAGER','FINANCE_SPECIALIST');
 perform set_config('app.user_id',actor::text,true);
 if valid is not true then raise exception 'SUCCESS_OWNER_INVALID';end if;
 if origin='CASE' then
   output:=public.save_student_service(source,expected_revision,jsonb_build_object('kind','TASK','task',task),
     'action-service-'||gen_random_uuid());
   tid:=(output->>'taskId')::uuid;
 else
   tid:=(public.create_crm_task(title,title,'CONTACT',person,'','NORMAL',due,staff)).id;
 end if;
 insert into public.student_action_task_refs values(tid,ws,subject,origin,source,cycle);
 output:=jsonb_build_object('taskId',tid);
 insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data)
   values(ws,actor,'STUDENT_ACTION_TASK','TASK',tid,jsonb_build_object('origin',origin));
 insert into public.mutation_receipts(workspace_id,request_key,operation,result,created_by)
   values(ws,p_request_key,'STUDENT_ACTION_TASK',output||jsonb_build_object('hash',fingerprint),actor);
 return output;
end $$;
revoke all on function public.create_student_action_task(uuid,text,uuid,integer,text,jsonb,text) from public;
grant execute on function public.create_student_action_task(uuid,text,uuid,integer,text,jsonb,text) to crm_app;

create function public.erase_action_reference() returns trigger language plpgsql security definer set search_path=public as $$
begin
 delete from public.mutation_receipts where workspace_id=old.workspace_id and operation='STUDENT_ACTION_TASK'
   and result->>'taskId'=old.task_id::text;
 delete from public.notification_outbox o where o.workspace_id=old.workspace_id and exists(
  select 1 from public.reminders r where r.source_type='TASK' and r.source_id=old.task_id and r.id::text=o.payload->>'reminderId');
 delete from public.user_notifications where workspace_id=old.workspace_id and source_type='TASK' and source_id=old.task_id;
 delete from public.reminders where workspace_id=old.workspace_id and source_type='TASK' and source_id=old.task_id;
 return old;
end $$;
revoke all on function public.erase_action_reference() from public;
create trigger erase_action_ref after delete on public.student_action_task_refs for each row execute function public.erase_action_reference();
alter function public.academic_privacy_records(uuid,uuid) rename to academic_privacy_before_actions;
revoke all on function public.academic_privacy_before_actions(uuid,uuid) from public,crm_worker;
create function public.academic_privacy_records(job_id uuid,token uuid) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare checked jsonb;
begin
 checked:=public.academic_privacy_before_actions(job_id,token);
 return checked||jsonb_build_object('actionReferences',coalesce((
   select jsonb_agg(jsonb_build_object('id',r.task_id,'origin',r.origin,'source',r.source_id,'cycle',r.cycle) order by r.task_id)
   from public.generated_jobs j join public.students s on s.workspace_id=j.workspace_id and s.person_id=(j.parameters->>'contactId')::uuid
    join public.student_action_task_refs r on r.student_id=s.id where j.id=job_id),'[]'::jsonb));
end $$;
revoke all on function public.academic_privacy_records(uuid,uuid) from public;
grant execute on function public.academic_privacy_records(uuid,uuid) to crm_worker;

-- Contact privacy erasure can retain the Student row for historical purposes.
-- Remove only the independent CRM tasks created by the action command.
create function public.erase_contact_action_tasks() returns trigger
language plpgsql security definer set search_path=public as $$
begin
 delete from public.crm_tasks t using public.student_action_task_refs r,public.students s
 where r.workspace_id=new.workspace_id and r.student_id=s.id and s.person_id=new.id
   and r.task_id=t.id and r.origin<>'CASE';
 return new;
end $$;
revoke all on function public.erase_contact_action_tasks() from public;
create trigger student_action_erasure after update of do_not_contact_reason on public.contacts for each row
 when(new.do_not_contact_reason like 'PRIVACY_DELETION:%' and old.do_not_contact_reason is distinct from new.do_not_contact_reason)
 execute function public.erase_contact_action_tasks();
-- One read snapshot. Materialize the authorized parent sets once. Dates on
-- schedule rows are action dates; event_on preserves the real appointment,
-- validity or expected entry date. Timestamps remain instants.
create function public.student_lifecycle_actions(filters jsonb) returns jsonb
language sql stable security invoker set search_path=public,app_auth set jit=off as $$
with
 args as materialized (
  select w.id ws, w.business_timezone tz,(now() at time zone w.business_timezone)::date today,
    app_auth.current_user_id() actor,(filters->>'student')::uuid subject,
    greatest(1,least(coalesce((filters->>'page')::integer,1),100000)) page,
    case when filters->>'compact'='true' then 6 else 20 end lim
  from public.workspaces w where w.id=public.current_workspace_id() and public.is_workspace_member(w.id)
    and public.staff_role_table_access('students',false)
 ),
 pupils as materialized (
  select s.id,s.owner_id,s.student_number,s.academic_year,s.status,c.name_zh,c.name_en
  from args f join public.students s on s.workspace_id=f.ws
  join public.contacts c on c.id=s.person_id and c.workspace_id=s.workspace_id and c.archived_at is null
  where (f.subject is null or s.id=f.subject) and public.student_identity_is_live(s)
    and (filters->>'q' is null or strpos(lower(concat_ws(' ',s.student_number,c.name_zh,c.name_en)),lower(filters->>'q'))>0)
 ),
 enrollments as materialized (
  select e.id,e.student_id,e.cohort_id,h.product_id,h.name_zh,h.name_en,e.status
  from public.student_enrollments e join pupils s on s.id=e.student_id
  join public.product_cohorts h on h.id=e.cohort_id and h.workspace_id=e.workspace_id
  where e.archived_at is null
 ),
 applications as materialized (
  select a.*,e.student_id from public.student_applications a join enrollments e on e.id=a.enrollment_id
  where a.archived_at is null
 ),
 progress as materialized (
  select p.* from public.student_progress_records p join pupils s on s.id=p.student_id
  join enrollments e on e.id=p.enrollment_id where e.status not in ('CANCELLED','WITHDRAWN')
 ),
 schedule as materialized (
  select x.* from public.student_progress_reminder_schedule x join progress p on p.id=x.tracking_id
 ),
 cases as materialized (
  select c.*,e.student_id,public.student_success_case_access(to_jsonb(c),true) can_edit,
    c.status in ('PLANNING','ACTIVE') active
  from public.student_success_cases c join enrollments e on e.id=c.enrollment_id where c.archived_at is null
 ),
 events as materialized (
  select h.* from public.student_service_events h join cases c on c.id=h.case_id
 ),
 decisions as materialized (
  select d.* from public.student_service_decisions d join (
    select distinct on(case_id) case_id,id from events where kind='TRANSITION'
     order by case_id,case_revision desc,recorded_at desc,id desc
  ) h on d.event_id=h.id
 ),
 exams as materialized (
  select x.id,x.student_id,x.enrollment_id,x.placement_id,x.name,x.revision,x.assessed_on,x.state,x.can_edit
    from public.student_assessments x join pupils s on s.id=x.student_id
 ),
 assessments as materialized (
  select distinct on(goal_id) h.* from events h where h.kind='EVALUATE'
   order by goal_id,goal_revision desc,recorded_at desc,id desc
 ),
 -- An obsolete review keeps its historical evidence. A fresh review or
 -- manual evaluation for this same goal and sitting clears the follow-up.
 review_evidence as materialized (
   select distinct on(r.case_id,r.goal_id,r.assessment_id) r.case_id,r.goal_id,r.assessment_id,
     r.checkin_id,r.assessment_revision,x.revision,x.name,x.state
   from public.student_learning_reviews r join cases c on c.id=r.case_id and c.active
   join public.student_success_checkins k on k.id=r.checkin_id and k.archived_at is null
   join exams x on x.id=r.assessment_id and x.student_id=c.student_id
   where r.review_kind='REVIEW'
   order by r.case_id,r.goal_id,r.assessment_id,r.assessment_revision desc,k.occurred_at desc,k.id desc
 ),
 -- Each fact emits at most one row per defined work kind or checkpoint.
 facts(student_id,origin,source_id,cycle,work_kind,state,due_on,due_at,event_on,owner_id,
       enrollment_id,school_id,application_id,case_id,caption,confirmation,revision,can_create) as materialized (
  select a.student_id,'APPLICATION',a.id,k.kind,k.kind,a.status,
   case when k.kind='APPLICATION_DEADLINE' then a.deadline_on end,null::timestamptz,null::date,a.owner_id,
   a.enrollment_id,a.target_organization_id,a.id,null::uuid,a.external_application_id,
   k.kind='APPLICATION_RESULT',a.revision,public.student_application_access(to_jsonb(a),true)
  from applications a cross join lateral (values(case
    when a.status in ('DRAFT','PREPARING') and a.deadline_on is not null then 'APPLICATION_DEADLINE'
    when a.status in ('SUBMITTED','UNDER_REVIEW') then 'APPLICATION_RESULT' end)) k(kind)
  where k.kind is not null
  union all
  select e.student_id,'MILESTONE',m.id,'MATERIALS','MATERIALS',m.status,
    (coalesce(m.due_at,m.scheduled_at) at time zone f.tz)::date,coalesce(m.due_at,m.scheduled_at),null,m.owner_id,
    e.id,a.target_organization_id,m.application_id,null,a.external_application_id,false,m.revision,
    public.admission_milestone_access(to_jsonb(m),true)
  from public.admission_milestones m join enrollments e on e.id=m.enrollment_id cross join args f
   left join applications a on a.id=m.application_id
  where m.milestone_type='SUPPLEMENTARY_MATERIALS' and m.archived_at is null
    and m.status not in ('COMPLETED','CANCELLED','WAIVED') and (m.application_id is null or a.id is not null)
  union all
  select p.student_id,p.kind,p.id,s.checkpoint,
    case when s.checkpoint='ENTRY_FOLLOW_UP' and p.planned_on<=p.local_today and p.open_for_follow_up then 'ENTRY_CONFIRM'
      when s.checkpoint ~ '^TRANSFER_[0-9]+$'
      then case when s.due_on=p.expected_transfer_on then 'TRANSFER_ENTRY' else 'TRANSFER_PREP' end
      else s.checkpoint end,p.progress_status,s.due_on,null,
    case s.checkpoint when 'VISA_APPOINTMENT' then p.appointment_on when 'VISA_EXPIRY' then p.valid_until
     when 'ENTRY_FOLLOW_UP' then p.planned_on else case when p.kind='TRANSFER' and not p.provisional then p.expected_transfer_on end end,
    p.owner_id,p.enrollment_id,p.school_id,p.application_id,null,p.application_number,
    coalesce((p.kind='MATRICULATION' and p.planned_on<=p.local_today and p.open_for_follow_up)
     or (p.kind='TRANSFER' and s.due_on=p.expected_transfer_on and not p.provisional)
     or (s.checkpoint='VISA_EXPIRY' and p.progress_status='EXPIRED'),false),p.revision,false
  from progress p join schedule s on s.tracking_id=p.id
  union all
  select p.student_id,p.kind,p.id,k.kind,k.kind,p.progress_status,k.due,null,null,p.owner_id,
    p.enrollment_id,p.school_id,p.application_id,null,p.application_number,true,p.revision,false
  from progress p cross join lateral (values
   (case when p.kind='VISA' and p.status not in ('CANCELLED','NOT_REQUIRED')
       and p.result_id is not null and p.visa_result is not null and p.result_revision is distinct from p.confirmed_result_revision
      then case when p.confirmed_result_revision is null then 'VISA_REVIEW' else 'VISA_CHANGED' end
     when p.kind='VISA' and p.progress_status='MORE_DOCUMENTS' and p.follow_up_on is null then 'VISA_DOCUMENTS' end,null::date),
   (case when p.kind='TRANSFER' and p.open_for_follow_up and not p.provisional
       and (p.expected_transfer_on<=p.local_today or p.progress_status='AWAITING_ENTRY') and not exists(select 1 from schedule s
         where s.tracking_id=p.id and s.due_on=p.expected_transfer_on) then 'TRANSFER_ENTRY' end,p.expected_transfer_on)
  ) k(kind,due) where k.kind is not null
  union all
  select x.student_id,'ASSESSMENT',x.id,'ASSESSMENT','ASSESSMENT',x.state,x.assessed_on,null,null,null,
    x.enrollment_id,r.school_id,null,null,x.name,false,x.revision,x.can_edit
  from exams x left join public.student_academic_records r on r.id=x.placement_id and r.archived_at is null
  where x.state='PLANNED'
  union all
  select c.student_id,'REVIEW',r.checkin_id,'REVIEW','REVIEW_EVIDENCE',r.state,null,null,null,null,
    c.enrollment_id,null,null,c.id,r.name,true,r.assessment_revision,false
  from review_evidence r join cases c on c.id=r.case_id
   left join assessments v on v.case_id=r.case_id and v.goal_id=r.goal_id and v.assessment_id=r.assessment_id
  where r.revision<>r.assessment_revision and v.assessment_revision is distinct from r.revision
  union all
  select c.student_id,'CASE',c.id,'SUPPORT_REVIEW/'||to_char(c.next_review_on,'YYYY-MM-DD'),'SUPPORT_REVIEW',c.status,
   c.next_review_on,null,null,c.owner_id,c.enrollment_id,null,null,c.id,null,true,c.revision,c.can_edit
  from cases c where c.active and c.next_review_on is not null
  union all
  select c.student_id,'HANDOVER',h.id,'HANDOVER','HANDOVER',c.status,null,null,null,h.recipient_id,
    c.enrollment_id,null,null,c.id,null,true,c.revision,false
  from events h join cases c on c.id=h.case_id
  where h.kind='HANDOVER' and not exists(select 1 from events r where r.previous_event=h.id and r.kind in ('WITHDRAW','ACCEPT'))
  union all
  select c.student_id,'GOAL',g.id,'GOAL',
   case when checkup.stale then 'EVIDENCE' when g.target_on<=f.today and v.goal_revision+1 is distinct from g.revision
     then 'GOAL_REVIEW' else 'GOAL' end,
   g.status,g.target_on,null,null,g.owner_id,c.enrollment_id,null,null,c.id,g.title,
   checkup.stale or coalesce(g.target_on<=f.today and v.goal_revision+1 is distinct from g.revision,false),
   g.revision,c.can_edit and c.active
  from public.student_success_goals g join cases c on c.id=g.case_id cross join args f
  left join decisions d on d.kind='GOAL' and d.item_id=g.id
  left join public.student_goal_measures m on m.goal_id=g.id left join exams base on base.id=m.assessment_id
  left join assessments v on v.goal_id=g.id left join exams ev on ev.id=v.assessment_id
  cross join lateral (values ((m.goal_id is not null and (base.revision is distinct from m.assessment_revision or base.state='VOID'))
     or (v.assessment_id is not null and (ev.revision is distinct from v.assessment_revision or ev.state='VOID')))) checkup(stale)
  where g.archived_at is null and (g.status in ('ACTIVE','PLANNED') or checkup.stale)
    and (c.active or d.action='KEEP')
  union all
  select c.student_id,'INTERVENTION',i.id,'INTERVENTION',
    case when i.status='COMPLETED' then 'EFFECT' else 'INTERVENTION' end,i.status,
    case when i.status<>'COMPLETED' then i.target_end_on end,null,null,i.owner_id,
    c.enrollment_id,null,null,c.id,i.summary,i.status='COMPLETED',i.revision,c.can_edit and c.active and i.status<>'COMPLETED'
  from public.student_success_interventions i join cases c on c.id=i.case_id
   left join decisions d on d.kind='INTERVENTION' and d.item_id=i.id
  where i.archived_at is null and (i.status in ('PLANNED','ACTIVE') or (i.status='COMPLETED' and nullif(trim(i.outcome_note),'') is null))
   and (c.active or d.action='KEEP')
  union all
  select c.student_id,'RISK',r.id,'RISK','SUPPORT_ISSUE',r.status,null,null,null,r.owner_id,
    c.enrollment_id,null,null,c.id,r.summary,true,r.revision,false
  from public.student_success_risk_signals r join cases c on c.id=r.case_id
    left join decisions d on d.kind='RISK' and d.item_id=r.id
  where r.archived_at is null and r.status in ('OPEN','MONITORING') and (c.active or d.action='KEEP')
  union all
  select s.id,'PROGRESSION',i.id,'PROGRESSION','PROGRESSION',i.error_code,null,null,null,s.owner_id,
    null,null,null,null,b.to_academic_year,true,null,false
  from public.progression_batch_items i join public.progression_batches b on b.id=i.batch_id
    join pupils s on s.id=i.student_id and s.status='ACTIVE' and s.academic_year=b.from_academic_year
  where i.status='FAILED' and b.status='PARTIAL_FAILED' and i.error_code in ('STUDENT_VERSION_CONFLICT','GRADE_MAPPING_REQUIRED')
    and not exists(select 1 from public.progression_batch_items n join public.progression_batches nb on nb.id=n.batch_id
      where n.student_id=s.id and nb.from_academic_year=b.from_academic_year and nb.status in ('APPLIED','PARTIAL_FAILED')
        and (nb.applied_at,nb.id)>(b.applied_at,b.id))
 ),
 staff as materialized (
  select s.person,s.teammate,p.display_name_zh zh,p.display_name_en en
   from public.student_action_staff() s left join public.user_profiles p on p.user_id=s.person
 ),
 task_matches as materialized (
  select t.id,t.title_zh,t.title_en,t.revision,t.due_at,t.owner_id,t.priority,t.status,
    coalesce(ref.student_id,c.student_id,case when t.related_type='STUDENT' then t.related_id end) student_id,
    l.case_id,c.enrollment_id,coalesce(l.checkin_id,r.checkin_id) checkin_id,pl.tracking_id,
    coalesce(pl.tracking_id,ref.source_id,l.intervention_id,l.goal_id) source_id,
    coalesce(pl.checkpoint,ref.cycle,case when l.intervention_id is not null then 'INTERVENTION' when l.goal_id is not null then 'GOAL' end) cycle
  from public.crm_tasks t join args f on t.workspace_id=f.ws
    left join public.student_progress_task_links pl on pl.task_id=t.id
    left join public.student_action_task_refs ref on ref.task_id=t.id
    left join public.student_success_task_links l on l.task_id=t.id
    left join public.student_learning_reviews r on r.task_link_id=l.id and r.case_id=l.case_id
    left join cases c on c.id=l.case_id
    left join decisions d on d.kind='TASK' and d.item_id=t.id
  where t.archived_at is null and not coalesce(pl.suspended,false)
    and (t.related_type='STUDENT' or ref.task_id is not null or c.id is not null)
    and (c.active or c.id is null or d.action is distinct from 'DEFER')
 ),
 visible_tasks as materialized (
  select t.*,p.zh,p.en,p.teammate,p.person is null unavailable,
    (t.due_at at time zone a.tz)::date as day,
    public.can_access_owned_record(a.ws,'TASK',t.id,t.owner_id,true) editable,
    matched.source_id is not null attached
  from task_matches t join pupils s on s.id=t.student_id cross join args a
    left join staff p on p.person=t.owner_id
    left join facts matched on matched.source_id=t.source_id and matched.cycle=t.cycle and matched.student_id=t.student_id
  where matched.source_id is not null or (t.status<>'DONE' and t.tracking_id is null)
 ),
 actions as materialized (
  select * from facts
  union all
  select v.student_id,'TASK',v.id,'TASK',case when v.checkin_id is not null then 'VISIT_TASK' else 'TASK' end,
    v.status,v.day,v.due_at,null,v.owner_id,v.enrollment_id,null,null,v.case_id,null,false,v.revision,false
   from visible_tasks v where not v.attached
 ),
 grouped as materialized (
  select v.student_id,case when v.attached then v.source_id else v.id end source_id,case when v.attached then v.cycle else 'TASK' end cycle,
    count(*) task_count,count(*) filter(where v.status<>'DONE') open_count,
    bool_or(v.status<>'DONE' and v.owner_id=a.actor) mine,bool_or(v.status<>'DONE' and v.teammate) team,
    bool_or(v.status<>'DONE' and v.unavailable) unassigned,
    bool_or(v.status<>'DONE' and v.owner_id=(filters->>'owner')::uuid) owned,
    min(v.day) filter(where v.status<>'DONE') earliest,
    bool_or(v.status<>'DONE' and v.due_at<now()) late,
    bool_or(v.status<>'DONE' and v.day=a.today) today,
    bool_or(v.status<>'DONE' and v.day between a.today and a.today+7) week,
    bool_or(v.status<>'DONE' and v.day between a.today and a.today+30) next_month,
    bool_or(v.status<>'DONE' and v.due_at is null) undated,
    bool_or(v.status<>'DONE' and v.priority='URGENT') urgent
  from visible_tasks v cross join args a group by 1,2,3
 ),
 enriched as materialized (
  select b.*,a.ws::text||'/'||b.origin||'/'||b.source_id::text||'/'||b.cycle action_id,
   s.name_en student_en,s.name_zh student_zh,s.student_number,
   coalesce(o.name_zh,e.name_zh) name_zh,coalesce(o.name_en,e.name_en) name_en,
   e.name_zh cohort_zh,e.name_en cohort_en,e.cohort_id,e.product_id,
   p.zh owner_name_zh,p.en owner_name_en,p.person is null owner_missing,
   c.owner_id case_owner,cp.zh case_owner_zh,cp.en case_owner_en,c.revision case_revision,c.status case_status,
   coalesce(g.task_count,0) task_count,coalesce(g.open_count,0) open_count,
   coalesce(g.urgent,false) urgent,least(b.due_on,g.earliest) next_on,
   coalesce(case when b.due_at is not null then b.due_at<now() else b.due_on<a.today end,false) or coalesce(g.late,false) overdue,
   coalesce(b.due_on=a.today,false) or coalesce(g.today,false) due_today,
   coalesce(b.due_on between a.today and a.today+7,false) or coalesce(g.week,false) week,
   coalesce(b.due_on between a.today and a.today+30,false) or coalesce(g.next_month,false) next_month,
   (b.due_on is null or coalesce(g.undated,false)) undated,
   (p.person is null or coalesce(g.unassigned,false)) unassigned,
   coalesce(b.owner_id=a.actor or (b.origin='HANDOVER' and c.owner_id=a.actor) or g.mine,false) mine,
   coalesce(p.teammate or (b.origin='HANDOVER' and cp.teammate) or g.team,false) team
  from actions b join pupils s on s.id=b.student_id cross join args a
    left join enrollments e on e.id=b.enrollment_id
    left join public.organizations o on o.id=b.school_id and o.archived_at is null
    left join cases c on c.id=b.case_id
    left join staff p on p.person=b.owner_id left join staff cp on cp.person=c.owner_id
    left join grouped g on g.student_id=b.student_id and g.source_id=b.source_id and g.cycle=b.cycle
  where (filters->>'owner' is null or b.owner_id=(filters->>'owner')::uuid or g.owned)
   and (filters->>'product' is null or e.product_id=(filters->>'product')::uuid)
   and (filters->>'cohort' is null or e.cohort_id=(filters->>'cohort')::uuid)
   and (filters->>'school' is null or o.id=(filters->>'school')::uuid)
   and (filters->>'origins' is null or b.origin=any(string_to_array(filters->>'origins',',')))
 ),
 filtered as materialized (
  select * from enriched where case filters->>'scope' when 'mine' then mine when 'team' then team else true end
    and case filters->>'when' when 'today' then due_today when 'overdue' then overdue when 'week' then week
      when 'month' then next_month when 'undated' then undated else true end
    and case filters->>'need' when 'confirm' then confirmation or (task_count>0 and open_count=0) when 'handover' then origin='HANDOVER'
      when 'unassigned' then unassigned else true end
 ),
 paged as materialized (
  select * from filtered order by overdue desc,next_on asc nulls last,confirmation desc,action_id
    limit (select lim from args) offset (select (page-1)*lim from args)
 ),
 work as materialized (
  select p.action_id,v.*,row_number() over(partition by p.action_id order by v.status='DONE',v.due_at,v.id) pos
   from visible_tasks v join paged p on p.student_id=v.student_id and p.source_id=case when v.attached then v.source_id else v.id end
     and p.cycle=case when v.attached then v.cycle else 'TASK' end
 ),
 details as (
  select w.action_id,jsonb_agg(jsonb_build_object('id',w.id,'title_zh',w.title_zh,'title_en',w.title_en,
   'owner_id',w.owner_id,'owner_zh',w.zh,'owner_en',w.en,'unavailable',w.unavailable,
   'status',w.status,'priority',w.priority,'due_at',w.due_at,'revision',w.revision,'editable',w.editable,
   'reminder',exists(select 1 from public.reminders r where r.source_type='TASK' and r.source_id=w.id and r.status='PENDING'),
   'unread',exists(select 1 from public.user_notifications n where n.source_type='TASK' and n.source_id=w.id and n.read_at is null)
   ) order by w.pos) tasks
  from work w cross join lateral (values(case when w.action_id=filters->>'detail'
      then (greatest(1,least(coalesce((filters->>'taskPage')::int,1),100000))-1)*5 else 0 end)) off(n)
   where w.pos between off.n+1 and off.n+5 group by 1
 )
 select jsonb_build_object('page',a.page,'pageSize',a.lim,'today',a.today,'timezone',a.tz,
    'total',count(b.action_id),'students',count(distinct b.student_id),'tasks',coalesce(sum(b.task_count),0),
    'openTasks',coalesce(sum(b.open_count),0),'overdue',count(*) filter(where b.overdue),
    'unassigned',count(*) filter(where b.unassigned),'dueToday',count(*) filter(where b.due_today),
    'items',coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object('tasks',coalesce(d.tasks,'[]'::jsonb))
      order by p.overdue desc,p.next_on asc nulls last,p.confirmation desc,p.action_id)
      from paged p left join details d using(action_id)),'[]'::jsonb))
 from args a left join filtered b on true
 where a.subject is null or exists(select 1 from pupils where id=a.subject)
 group by a.page,a.lim,a.today,a.tz
$$;
revoke all on function public.student_lifecycle_actions(jsonb) from public;
grant execute on function public.student_lifecycle_actions(jsonb) to crm_app;
-- Check eligibility at dispatch, including reminders queued before revocation.
create function public.student_reminder_allowed(ws uuid,task uuid,person uuid) returns boolean
language plpgsql security definer set search_path=public,app_auth as $$
declare t public.crm_tasks; allowed boolean;
 before_actor text:=current_setting('app.user_id',true);
 before_workspace text:=current_setting('app.workspace_id',true);
 before_aal text:=current_setting('app.aal',true);
begin
 select * into t from public.crm_tasks where workspace_id=ws and id=task;
 if not found then return false;end if;
 if t.related_type is distinct from 'STUDENT' and not exists(select 1 from public.student_action_task_refs where task_id=task)
   then return true;end if;
 if t.status='DONE' or t.archived_at is not null or t.owner_id is distinct from person or not exists(
   select 1 from public.workspace_memberships m join app_auth.accounts a on a.id=m.user_id
    where m.workspace_id=ws and m.user_id=person and m.status='ACTIVE' and a.status='ACTIVE'
      and a.purged_at is null and a.disabled_at is null) then return false;end if;
 perform set_config('app.user_id',person::text,true);
 perform set_config('app.workspace_id',ws::text,true);
 perform set_config('app.aal','aal2',true);
 allowed:=public.student_task_available(task) and public.staff_role_table_access('crm_tasks',false)
    and public.can_access_owned_record(ws,'TASK',t.id,t.owner_id,false);
 perform set_config('app.user_id',coalesce(before_actor,''),true);
 perform set_config('app.workspace_id',coalesce(before_workspace,''),true);
 perform set_config('app.aal',coalesce(before_aal,''),true);
 return coalesce(allowed,false);
end $$;
revoke all on function public.student_reminder_allowed(uuid,uuid,uuid) from public;

create or replace function public.process_due_reminders(batch_size integer default 50)
returns integer
language plpgsql
security definer
set search_path=public,app_auth,extensions
as $$
declare
  processed integer:=0;
  item public.reminders;
  preference public.user_preferences;
  wants_email boolean;
  wants_in_app boolean;
  local_time time;
  quiet boolean;
begin
  update public.reminders set
    status='FAILED',last_error='STALE_PROCESSING_RECOVERED'
  where status='PROCESSING' and scheduled_at<now()-interval '15 minutes';

  for item in
    select * from public.reminders
    where status in ('PENDING','FAILED') and scheduled_at<=now() and attempts<5
    order by scheduled_at for update skip locked limit greatest(1,least(batch_size,200))
  loop
    if item.source_type='TASK' and not public.student_reminder_allowed(item.workspace_id,item.source_id,item.recipient_id) then
      update public.reminders set status='CANCELLED' where id=item.id;
      continue;
    end if;
    if item.source_type='APPOINTMENT' and not public.calendar_reminder_eligible(item.workspace_id,item.source_id,item.recipient_id) then
      update public.reminders set status='CANCELLED' where id=item.id;
      continue;
    end if;
    select * into preference from public.user_preferences where user_id=item.recipient_id;
    local_time:=(now() at time zone coalesce(preference.timezone,'UTC'))::time;
    quiet:=preference.quiet_hours_start is not null and preference.quiet_hours_end is not null
      and case when preference.quiet_hours_start<=preference.quiet_hours_end
        then local_time>=preference.quiet_hours_start and local_time<preference.quiet_hours_end
        else local_time>=preference.quiet_hours_start or local_time<preference.quiet_hours_end end;
    if quiet then
      update public.reminders set scheduled_at=now()+interval '30 minutes' where id=item.id;
      continue;
    end if;
    update public.reminders set status='PROCESSING',attempts=attempts+1 where id=item.id;
    wants_in_app:=coalesce((preference.notifications->'tasks'->>'inApp')::boolean,true);
    wants_email:=coalesce((preference.notifications->'tasks'->>'email')::boolean,false);
    if wants_in_app then
      insert into public.user_notifications(
        workspace_id,user_id,kind,title_key,body_key,values,source_type,source_id
      ) values(
        item.workspace_id,item.recipient_id,'REMINDER','notification.reminder.title',
        'notification.reminder.body',jsonb_build_object('type',item.reminder_type),
        item.source_type,item.source_id
      );
    end if;
    if wants_email then
      insert into public.notification_outbox(
        workspace_id,recipient_id,channel,template_key,payload
      ) values(
        item.workspace_id,item.recipient_id,'EMAIL','reminder',
        jsonb_build_object('reminderId',item.id,'locale',coalesce(preference.locale,'zh-CN'),
          'timezone',coalesce(preference.timezone,'UTC'))
      );
    end if;
    update public.reminders set
      status='DELIVERED',delivered_at=now(),last_error=null where id=item.id;
    processed:=processed+1;
  end loop;
  return processed;
end;
$$;
-- Task completion (including replay), ordinary task edits and security-definer
-- task snapshots must enforce the same student scope as direct task reads.
CREATE OR REPLACE FUNCTION public.can_access_owned_record(target_workspace uuid, target_type text, target_id uuid, target_owner uuid, needs_edit boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app_auth', 'extensions'
AS $function$
  select (case when target_type='CONTACT' then public.contact_owner_access(target_workspace,target_id,target_owner,needs_edit) else public.is_workspace_member(target_workspace) and (
    public.current_crm_role() in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR')
    or target_owner = app_auth.current_user_id()
    or exists (
      select 1
      from public.sales_team_members manager
      join public.sales_team_members report on report.manager_member_id = manager.id
      where manager.workspace_id = target_workspace
        and manager.auth_user_id = app_auth.current_user_id()
        and manager.active and report.active
        and report.auth_user_id = target_owner
    )
    or exists (
      select 1 from public.record_collaborators c
      where c.workspace_id = target_workspace
        and c.resource_type = target_type
        and c.resource_id = target_id
        and c.user_id = app_auth.current_user_id()
        and (not needs_edit or c.access_level = 'EDIT')
    )
   ) end) and case
 when target_type='TASK' and target_id is not null then public.student_task_available(target_id)
 when target_type='OPPORTUNITY' then not exists (
   select 1 from public.opportunities o where o.id=target_id and o.workspace_id=target_workspace
     and o.buyer_contact_id is not null and (o.archived_at is not null
       or not public.active_contact_subject_access(o.buyer_contact_id,needs_edit))
 )
 when target_type='QUOTE' then not exists(select 1 from public.quotes q where q.id=target_id and q.workspace_id=target_workspace and q.buyer_contact_id is not null and not public.historical_contact_scope(q.buyer_contact_id))
 when target_type='CONTRACT' then not exists(select 1 from public.contracts c where c.id=target_id and c.workspace_id=target_workspace and c.buyer_contact_id is not null and not public.historical_contact_scope(c.buyer_contact_id))
 else true end;
$function$;

CREATE OR REPLACE FUNCTION public.crm_task_workspace()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app_auth', 'extensions'
AS $function$
declare
  actor_role text:=public.current_crm_role();
  can_view_team boolean:=actor_role in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER');
  result jsonb;
begin
  if app_auth.current_user_id() is null or not public.is_workspace_member(public.current_workspace_id()) then raise exception 'task_workspace_forbidden'; end if;
  select jsonb_build_object(
    'canViewTeam',can_view_team,
    'items',coalesce((
      select jsonb_agg(jsonb_build_object(
        'id',task_rows.id,'titleZh',task_rows.title_zh,'titleEn',task_rows.title_en,
        'related',task_rows.related_label,'status',task_rows.status,'priority',task_rows.priority,
        'ownerId',task_rows.owner_id,
        'ownerName',coalesce(task_rows.owner_name,'—'),
        'dueAt',task_rows.due_at,'slaDueAt',task_rows.sla_due_at,'revision',task_rows.revision
      ) order by task_rows.sort_bucket,task_rows.due_at nulls last,task_rows.created_at,task_rows.id)
      from (
        select t.*,p.display_name_zh||' / '||p.display_name_en owner_name,
          case when t.due_at<now() then 0 when t.sla_due_at<now() then 1 else 2 end sort_bucket
        from public.crm_tasks t
        left join public.user_profiles p on p.user_id=t.owner_id
        where t.workspace_id=public.current_workspace_id() and public.student_task_available(t.id)
          and t.archived_at is null and t.status<>'DONE'
          and (t.owner_id=app_auth.current_user_id() or (can_view_team and public.can_assign_crm_task(t.owner_id)))
        order by sort_bucket,t.due_at nulls last,t.created_at,t.id
        limit 100
      ) task_rows
    ),'[]'::jsonb),
    'capacity',case when can_view_team then coalesce((
      select jsonb_agg(jsonb_build_object(
        'userId',directory.user_id,
        'name',directory.display_name_zh||' / '||directory.display_name_en,
        'role',directory.role,'team',directory.team,
        'open',coalesce(counts.open_count,0),
        'overdue',coalesce(counts.overdue_count,0),
        'dueThisWeek',coalesce(counts.week_count,0),
        'slaBreached',coalesce(counts.sla_count,0)
      ) order by coalesce(counts.open_count,0) desc,directory.display_name_en)
      from public.list_assignable_crm_users('') directory
      left join lateral(
        select
          count(*) filter(where t.status<>'DONE' and t.archived_at is null) open_count,
          count(*) filter(where t.status<>'DONE' and t.archived_at is null and t.due_at<now()) overdue_count,
          count(*) filter(where t.status<>'DONE' and t.archived_at is null and t.due_at>=now() and t.due_at<now()+interval '7 days') week_count,
          count(*) filter(where t.status<>'DONE' and t.archived_at is null and t.sla_due_at<now()) sla_count
        from public.crm_tasks t
        where t.workspace_id=public.current_workspace_id() and public.student_task_available(t.id) and t.owner_id=directory.user_id
      ) counts on true
    ),'[]'::jsonb) else '[]'::jsonb end
  ) into result;
  return result;
end;
$function$;

CREATE OR REPLACE FUNCTION public.dashboard_snapshot(reporting_timezone text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app_auth', 'extensions'
AS $function$
declare
  ws uuid:=public.current_workspace_id();
  actor_role text:=public.current_crm_role();
  elevated boolean:=actor_role in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR');
  progression_visible boolean:=actor_role in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER');
  tz text;
  local_today date;
  month_start timestamptz;
  result jsonb;
begin
  if ws is null then raise exception 'dashboard_not_authorized'; end if;
  select coalesce(nullif(reporting_timezone,''),preference.timezone,'Asia/Taipei') into tz
  from (select 1) seed
  left join public.user_preferences preference on preference.user_id=app_auth.current_user_id();
  if not exists(select 1 from pg_timezone_names where name=tz) then tz:='Asia/Taipei'; end if;
  local_today:=(now() at time zone tz)::date;
  month_start:=date_trunc('month',now() at time zone tz) at time zone tz;
  select jsonb_build_object(
    'todayTasks',(select count(*) from public.crm_tasks where workspace_id=ws and public.student_task_available(id) and archived_at is null and owner_id=app_auth.current_user_id() and status<>'DONE' and (due_at at time zone tz)::date=local_today),
    'overdueTasks',(select count(*) from public.crm_tasks where workspace_id=ws and public.student_task_available(id) and archived_at is null and owner_id=app_auth.current_user_id() and status<>'DONE' and due_at<now()),
    'pendingApprovals',(select count(*) from public.approval_requests where workspace_id=ws and status='PENDING' and (elevated or requester_id=app_auth.current_user_id())),
    'renewalsDue',(select count(*) from public.contracts where workspace_id=ws and archived_at is null and status in ('ACTIVE','RENEWAL_PREP','NEGOTIATING','RISK') and end_date between local_today and local_today+90 and (elevated or owner_id=app_auth.current_user_id())),
    'riskContracts',(select count(*) from public.contracts where workspace_id=ws and archived_at is null and status='RISK' and (elevated or owner_id=app_auth.current_user_id())),
    'activeProducts',(select count(*) from public.products where workspace_id=ws and archived_at is null and active),
    'unreadNotifications',(select count(*) from public.user_notifications where workspace_id=ws and user_id=app_auth.current_user_id() and read_at is null),
    'newLeads',(select count(*) from public.leads where workspace_id=ws and archived_at is null and (created_at at time zone tz)::date>=local_today-30),
    'activeStudents',(select count(*) from public.students where workspace_id=ws and archived_at is null and status='ACTIVE'),
    'pendingProgression',case when progression_visible then
      (select count(*) from public.progression_batches where workspace_id=ws and status='PREVIEWED')
      else 0 end,
    'monthRevenueByCurrency',coalesce((select jsonb_object_agg(currency,total) from (
      select payment.currency,sum(payment.amount) total
      from public.payments payment join public.contracts contract on contract.id=payment.contract_id
      where payment.workspace_id=ws and payment.status='CONFIRMED'
        and payment.paid_at>=month_start and (elevated or contract.owner_id=app_auth.current_user_id())
      group by payment.currency
    ) revenue),'{}'::jsonb),
    'focusTasks',coalesce((select jsonb_agg(jsonb_build_object(
      'id',id,'titleZh',title_zh,'titleEn',title_en,'related',related_label,
      'status',status,'priority',priority,'dueAt',due_at,'revision',revision
    ) order by due_at nulls last,id) from (
      select id,title_zh,title_en,related_label,status,priority,due_at,revision
      from public.crm_tasks where workspace_id=ws and public.student_task_available(id) and archived_at is null and owner_id=app_auth.current_user_id() and status<>'DONE'
      order by due_at nulls last,id limit 6
    ) tasks),'[]'::jsonb)
  ) into result;
  return result;
end;
$function$;
