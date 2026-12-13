-- Only references are carried by the existing, scoped revision history.
-- A placement is an explicit link to the opening segment, never an inferred school history.
alter table public.student_progress_history
  add column entry_placement_id uuid,
  add column target_application_id uuid,
  add column target_school_id uuid,
  add column former_application_id uuid,
  add column former_school_id uuid,
  add column target_changed boolean,
  add column linked_destination_id uuid,
  add column linked_appointment_id uuid,
  add column linked_result_id uuid;

-- A later rename of an application target must not rewrite attendance or a selected destination.
create function public.guard_journey_school() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if new.target_organization_id is distinct from old.target_organization_id and exists(
    select 1 from public.student_progress_tracking t where t.workspace_id=old.workspace_id and t.application_id=old.id
      and (t.kind='TRANSFER' or (t.kind='MATRICULATION' and t.status='CONFIRMED'))
  ) then raise exception 'APPLICATION_TARGET_CONFLICT'; end if;
  return new;
end $$;
revoke all on function public.guard_journey_school() from public;
create trigger guard_journey_school before update of target_organization_id on public.student_applications
  for each row execute function public.guard_journey_school();

-- Recheck both sides before a nested Admissions or destination-entry save. The plan
-- may still be a draft. Its UUID is not authority to access an enrollment.
create function public.valid_transfer_origin(origin jsonb, student uuid) returns boolean
language plpgsql security definer set search_path=public,app_auth as $$
declare
  ws uuid:=public.current_workspace_id(); source_entry public.student_progress_tracking;
  plan public.student_progress_tracking;
begin
  if jsonb_typeof(origin) is distinct from 'object' or origin->>'studentId' is distinct from student::text
    or origin->>'transferId' is null or not (origin ? 'transferRevision') then return false; end if;
  select t.* into source_entry from public.student_progress_tracking t
    join public.student_enrollments e on e.workspace_id=t.workspace_id and e.id=t.enrollment_id
    where t.workspace_id=ws and t.id=(origin->>'sourceId')::uuid and t.kind='MATRICULATION'
      and t.revision=(origin->>'sourceRevision')::int and t.status not in ('CANCELLED','NO_SHOW')
      and e.student_id=student and e.archived_at is null and public.student_progress_access(t,false)
    for share of t,e;
  if not found then return false; end if;
  select t.* into plan from public.student_progress_tracking t
    where t.workspace_id=ws and t.id=(origin->>'transferId')::uuid for share;
  if not found then
    return origin->>'transferRevision' is null and public.student_progress_access(source_entry,true)
      and not exists(select 1 from public.student_progress_tracking t where t.workspace_id=ws
        and t.source_id=source_entry.id and t.status not in ('CANCELLED','NOT_REQUIRED'));
  end if;
  return plan.kind='TRANSFER' and plan.source_id=source_entry.id and public.student_progress_access(plan,true)
    and plan.revision is not distinct from (origin->>'transferRevision')::int;
end $$;
revoke all on function public.valid_transfer_origin(jsonb,uuid) from public;

create function public.save_transfer_application(record_id uuid,expected_revision integer,data jsonb,p_request_key text,status_reason text,origin jsonb)
returns public.student_applications language plpgsql security definer set search_path=public,app_auth as $$
declare
  ws uuid:=public.current_workspace_id(); student uuid; saved public.student_applications;
  signature text:=encode(sha256(convert_to(origin::text,'UTF8')),'hex'); receipt public.mutation_receipts;
begin
  if app_auth.current_user_id() is null or not public.is_workspace_member(ws) or expected_revision is not null
    then raise exception 'application_update_forbidden'; end if;
  perform pg_advisory_xact_lock(hashtextextended('student-progress-writes',0));
  select e.student_id into student from public.student_enrollments e where e.workspace_id=ws
    and e.id=(data->>'enrollment_id')::uuid and e.archived_at is null and public.student_enrollment_access(to_jsonb(e),true) for share;
  if not found or not public.lock_live_student(ws,student,true) then raise exception 'application_enrollment_not_found'; end if;
  if public.valid_transfer_origin(origin,student) is not true then raise exception 'application_version_conflict'; end if;
  perform pg_advisory_xact_lock(hashtextextended(ws::text||':'||p_request_key,0));
  select * into receipt from public.mutation_receipts where workspace_id=ws and request_key=p_request_key;
  if found and receipt.result->>'transferOrigin' is distinct from signature then raise exception 'application_request_conflict'; end if;
  saved:=public.save_student_application(record_id,expected_revision,data,p_request_key,status_reason);
  if receipt.request_key is null then
    update public.mutation_receipts set result=result||jsonb_build_object('transferOrigin',signature)
      where workspace_id=ws and request_key=p_request_key;
  end if;
  return saved;
end $$;
revoke all on function public.save_transfer_application(uuid,integer,jsonb,text,text,jsonb) from public;
grant execute on function public.save_transfer_application(uuid,integer,jsonb,text,text,jsonb) to crm_app;

-- Preserve the original save, including its transaction, receipt and reminder contracts.
alter function public.save_student_progress(uuid,integer,text,jsonb,boolean,boolean) rename to save_student_progress_before155;
revoke all on function public.save_student_progress_before155(uuid,integer,text,jsonb,boolean,boolean)
  from public,crm_app,crm_worker,crm_system;
create function public.save_student_progress(record_id uuid,expected_revision integer,p_request_key text,data jsonb,confirm boolean,start_transfer boolean)
returns jsonb language plpgsql security definer set search_path=public,app_auth as $$
declare
  ws uuid:=public.current_workspace_id(); actor uuid:=app_auth.current_user_id();
  context jsonb:=data->'journey'; payload jsonb:=data-'journey';
  candidate public.student_progress_tracking; prior public.student_progress_tracking;
  rec public.student_progress_tracking; enroll public.student_enrollments;
  school uuid; placement uuid; marker public.admission_milestones; result_version integer;
  receipt public.mutation_receipts; response jsonb; ref record; policy public.student_transfer_policies;
  context_hash text:=encode(sha256(convert_to(coalesce(context::text,''),'UTF8')),'hex');
begin
  if actor is null or not public.is_workspace_member(ws) or jsonb_typeof(data) is distinct from 'object'
    or record_id is null or coalesce(length(p_request_key),0) not between 8 and 160
  then raise exception 'TRACKING_INPUT_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended('student-progress-writes',0));
  candidate:=jsonb_populate_record(null::public.student_progress_tracking,payload);
  candidate.id:=record_id; candidate.workspace_id:=ws;
  select * into enroll from public.student_enrollments where id=candidate.enrollment_id and workspace_id=ws
    and archived_at is null and public.student_enrollment_access(to_jsonb(student_enrollments),true) for share;
  if not found or not public.lock_live_student(ws,enroll.student_id,true) then raise exception 'TRACKING_NOT_FOUND'; end if;
  select * into prior from public.student_progress_tracking where workspace_id=ws and id=record_id for update;
  if (prior.id is not null and not public.student_progress_access(prior,true)) or not public.student_progress_access(candidate,true)
    then raise exception 'TRACKING_FORBIDDEN'; end if;
  select * into receipt from public.mutation_receipts where workspace_id=ws and request_key=p_request_key;
  if found then
    if receipt.operation<>'STUDENT_PROGRESS_SAVE' or receipt.created_by is distinct from actor
      or receipt.result->>'journeyHash' is distinct from (case when context is not null then context_hash end)
      then raise exception 'TRACKING_REQUEST_CONFLICT'; end if;
    if candidate.kind='VISA' and exists(select 1 from unnest(array[candidate.submission_id,candidate.appointment_id,candidate.result_id]) mid
      where mid is not null and not exists(select 1 from public.admission_milestones m where m.workspace_id=ws and m.id=mid
        and public.admission_milestone_access(to_jsonb(m),false))) then raise exception 'TRACKING_FORBIDDEN'; end if;
    return public.save_student_progress_before155(record_id,expected_revision,p_request_key,payload,confirm,start_transfer);
  end if;
  if prior.revision is distinct from expected_revision then raise exception 'TRACKING_VERSION_CONFLICT'; end if;
  if context is not null and (jsonb_typeof(context) is distinct from 'object' or context->>'studentId' is distinct from enroll.student_id::text)
    then raise exception 'TRACKING_CONTEXT_INVALID'; end if;
  if candidate.application_id is not null then
    select a.target_organization_id into school from public.student_applications a
      where a.id=candidate.application_id and a.workspace_id=ws
        and (context is null or a.revision=(context->>'applicationRevision')::int) for share;
    if not found then raise exception 'TRACKING_VERSION_CONFLICT'; end if;
  else school:=candidate.organization_id; end if;
  if context is not null and (candidate.kind='TRANSFER' or start_transfer) then
    perform 1 from public.student_transfer_policies p join public.product_cohorts c
      on c.workspace_id=p.workspace_id and c.product_id=p.product_id
      where c.workspace_id=ws and c.id=enroll.cohort_id and (p.cohort_id=c.id or p.cohort_id is null) for share of p;
    policy:=public.student_transfer_policy(enroll.id);
    if (policy.id,policy.revision) is distinct from ((context->>'policyId')::uuid,(context->>'policyRevision')::int)
      then raise exception 'TRACKING_POLICY_REQUIRED'; end if;
  end if;
  if candidate.kind='VISA' then
    for ref in select * from (values(candidate.submission_id,'submissionRevision'),(candidate.appointment_id,'appointmentRevision'),
      (candidate.result_id,'resultRevision')) as nodes(id,revision_key) where id is not null loop
      select * into marker from public.admission_milestones m where m.id=ref.id and m.workspace_id=ws
        and public.admission_milestone_access(to_jsonb(m),false) for share;
      if not found or exists(select 1 from public.student_progress_tracking t where t.workspace_id=ws and t.id<>record_id
        and ref.id in (t.submission_id,t.appointment_id,t.result_id)) then raise exception 'TRACKING_EVIDENCE_INVALID'; end if;
      if ref.id=candidate.result_id then result_version:=marker.revision; end if;
      if context is not null and marker.revision is distinct from (context->>ref.revision_key)::int
        then raise exception 'TRACKING_VERSION_CONFLICT'; end if;
    end loop;
    if candidate.issued_on is not null and (candidate.issued_on is distinct from prior.issued_on
      or prior.confirmed_result_revision is distinct from result_version) and not coalesce(confirm,false)
      then raise exception 'TRACKING_CONFIRMATION_REQUIRED'; end if;
  elsif candidate.kind='MATRICULATION' then
    if context ? 'transferOrigin' and (candidate.application_id is null or
      public.valid_transfer_origin(context->'transferOrigin',enroll.student_id) is not true)
      then raise exception 'TRACKING_VERSION_CONFLICT'; end if;
    if prior.status='CONFIRMED' and candidate.status<>'CONFIRMED' and nullif(trim(candidate.note),'') is null
      then raise exception 'TRACKING_REASON_REQUIRED'; end if;
    if prior.id is not null and exists(
      select 1 from public.student_progress_tracking t
      join public.student_progress_tracking d on d.workspace_id=t.workspace_id and d.id=t.destination_id
      join public.student_progress_tracking s on s.workspace_id=t.workspace_id and s.id=t.source_id
      where t.workspace_id=ws and (
        (s.id=prior.id and (candidate.status<>'CONFIRMED' or candidate.application_id is distinct from prior.application_id
          or candidate.organization_id is distinct from prior.organization_id
          or candidate.actual_on>least(d.actual_on,t.departure_on,t.actual_on)))
        or (d.id=prior.id and candidate.actual_on<s.actual_on)
      )
    ) then raise exception 'TRACKING_DESTINATION_IN_USE'; end if;
    if candidate.application_id is not null and exists(select 1 from public.student_progress_tracking t
       where t.workspace_id=ws and t.id<>record_id and t.kind='MATRICULATION' and t.application_id=candidate.application_id
         and t.status not in ('CANCELLED','NO_SHOW') and
         ((prior.id is null and coalesce((context->>'fromApplication')::boolean,false))
           or (candidate.status='CONFIRMED' and t.status='CONFIRMED' and t.actual_on=candidate.actual_on
               and t.program is not distinct from candidate.program)))
       then raise exception 'TRACKING_ENTRY_CONFLICT'; end if;
    if context ? 'placementId' then placement:=(context->>'placementId')::uuid;
    else
      select entry_placement_id into placement from public.student_progress_history h
        where h.workspace_id=ws and h.tracking_id=prior.id and h.revision=prior.revision;
    end if;
    if placement is not null then
      perform 1 from public.student_academic_records a where a.id=placement and a.workspace_id=ws and a.student_id=enroll.student_id
        and a.school_id=school and a.archived_at is null and a.status not in ('PLANNED','CANCELLED') and candidate.status='CONFIRMED'
        and (not coalesce(context ? 'placementId',false) or a.revision=(context->>'placementRevision')::int) for share;
      if not found then raise exception 'TRACKING_CONTEXT_INVALID'; end if;
    end if;
  elsif candidate.kind='TRANSFER' then
    if prior.destination_id is not null and (prior.destination_id,prior.application_id,prior.organization_id,prior.actual_on,prior.departure_on)
      is distinct from (candidate.destination_id,candidate.application_id,candidate.organization_id,candidate.actual_on,candidate.departure_on)
      and (nullif(trim(candidate.note),'') is null or candidate.note is not distinct from prior.note)
      then raise exception 'TRACKING_REASON_REQUIRED'; end if;
    if context is not null then
      for ref in select * from (values(candidate.source_id,'sourceRevision'),(candidate.destination_id,'destinationRevision'))
        as entries(id,revision_key) where id is not null loop
        select * into rec from public.student_progress_tracking t where t.workspace_id=ws and t.id=ref.id and t.kind='MATRICULATION'
          and public.student_progress_access(t,false) for share;
        if not found or rec.revision is distinct from (context->>ref.revision_key)::int then raise exception 'TRACKING_VERSION_CONFLICT'; end if;
      end loop;
    end if;
    if candidate.status not in ('CANCELLED','NOT_REQUIRED') and exists(select 1 from public.student_progress_tracking t
      where t.workspace_id=ws and t.source_id=candidate.source_id and t.id<>record_id and t.status not in ('CANCELLED','NOT_REQUIRED'))
      then raise exception 'TRACKING_TRANSFER_CONFLICT'; end if;
  end if;
  response:=public.save_student_progress_before155(record_id,expected_revision,p_request_key,payload,confirm,start_transfer);
  if context is not null then
    update public.mutation_receipts set result=result||jsonb_build_object('journeyHash',context_hash)
      where workspace_id=ws and request_key=p_request_key;
  end if;
  update public.student_progress_history set entry_placement_id=placement,
    target_application_id=candidate.application_id,target_school_id=school,
    former_application_id=prior.application_id,former_school_id=coalesce(prior.organization_id,
      (select target_organization_id from public.student_applications where id=prior.application_id and workspace_id=ws)),
    target_changed=candidate.kind='TRANSFER' and (prior.application_id,prior.organization_id) is distinct from (candidate.application_id,candidate.organization_id),
    linked_destination_id=candidate.destination_id,linked_appointment_id=candidate.appointment_id,linked_result_id=candidate.result_id
    where tracking_id=record_id and workspace_id=ws and revision=(response->>'revision')::int;
  return response;
end $$;
revoke all on function public.save_student_progress(uuid,integer,text,jsonb,boolean,boolean) from public;
grant execute on function public.save_student_progress(uuid,integer,text,jsonb,boolean,boolean) to crm_app;

-- A nested node is an Admissions save. Attaching it to the attempt remains a separate staff action.
create function public.save_visa_milestone(record_id uuid,expected_revision integer,data jsonb,p_request_key text,status_reason text,origin jsonb)
returns public.admission_milestones language plpgsql security definer set search_path=public,app_auth as $$
declare
  ws uuid:=public.current_workspace_id(); attempt public.student_progress_tracking; parent public.student_enrollments;
  saved public.admission_milestones; marker public.admission_milestones;
  signature text:=encode(sha256(convert_to(origin::text,'UTF8')),'hex'); receipt public.mutation_receipts;
begin
  if app_auth.current_user_id() is null or not public.is_workspace_member(ws)
    or jsonb_typeof(origin) is distinct from 'object' or origin->>'attemptId' is null
    or not origin ?& array['studentId','attemptRevision','applicationId','enrollmentId','type']
    or origin->>'type' is distinct from data->>'milestone_type'
    or origin->>'type' not in ('VISA_APPLICATION','VISA_APPOINTMENT','VISA_RESULT')
    or origin->>'applicationId' is distinct from data->>'application_id'
    or origin->>'enrollmentId' is distinct from data->>'enrollment_id' then raise exception 'MILESTONE_INPUT_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended('student-progress-writes',0));
  select * into parent from public.student_enrollments e where e.workspace_id=ws and e.id=(origin->>'enrollmentId')::uuid
    and e.student_id=(origin->>'studentId')::uuid and e.archived_at is null and public.student_enrollment_access(to_jsonb(e),true) for share;
  if not found or not public.lock_live_student(ws,parent.student_id,true) then raise exception 'MILESTONE_ENROLLMENT_NOT_FOUND'; end if;
  select * into attempt from public.student_progress_tracking t where t.workspace_id=ws and t.id=(origin->>'attemptId')::uuid for share;
  if attempt.revision is distinct from (origin->>'attemptRevision')::int or (attempt.id is not null and
      (attempt.enrollment_id<>parent.id or attempt.kind<>'VISA' or not public.student_progress_access(attempt,true)
       or attempt.application_id is distinct from (origin->>'applicationId')::uuid)) then raise exception 'MILESTONE_PARENT_CONFLICT'; end if;
  if origin->>'applicationId' is not null and not exists(select 1 from public.student_applications a
    where a.id=(origin->>'applicationId')::uuid and a.enrollment_id=parent.id and a.workspace_id=ws
      and a.revision=(origin->>'applicationRevision')::int and public.student_application_access(to_jsonb(a),false) for share)
    then raise exception 'MILESTONE_PARENT_CONFLICT'; end if;
  if exists(select 1 from public.student_progress_tracking t where t.workspace_id=ws and t.id<>(origin->>'attemptId')::uuid
    and record_id in (t.submission_id,t.appointment_id,t.result_id)) then raise exception 'MILESTONE_PARENT_CONFLICT'; end if;
  if expected_revision is not null then
    select * into marker from public.admission_milestones m where m.workspace_id=ws and m.id=record_id
      and public.admission_milestone_access(to_jsonb(m),true) for update;
    if not found or marker.enrollment_id<>parent.id or marker.application_id is distinct from (origin->>'applicationId')::uuid
      or marker.milestone_type<>origin->>'type' then raise exception 'MILESTONE_PARENT_CONFLICT'; end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(ws::text||':'||p_request_key,0));
  select * into receipt from public.mutation_receipts where workspace_id=ws and request_key=p_request_key;
  if found and receipt.result->>'visaOrigin' is distinct from signature then raise exception 'MILESTONE_REQUEST_CONFLICT';end if;
  saved:=public.save_admission_milestone(record_id,expected_revision,data,p_request_key,status_reason);
  if receipt.request_key is null then
    update public.mutation_receipts set result=result||jsonb_build_object('visaOrigin',signature)
      where workspace_id=ws and request_key=p_request_key;
  end if;
  return saved;
end $$;
revoke all on function public.save_visa_milestone(uuid,integer,jsonb,text,text,jsonb) from public;
grant execute on function public.save_visa_milestone(uuid,integer,jsonb,text,text,jsonb) to crm_app;

-- The effective policy is a default. A saved plan owns its own months and checkpoints.
create view public.student_journey_records with(security_invoker=true) as
select p.*,a.enrollment_id application_enrollment_id,a.revision application_revision,
  origin.revision source_revision,destination.revision destination_revision,
  next_plan.id transfer_id,c.id success_case_id,placement.id placement_id,
  placement.revision placement_revision,placement.academic_year placement_year,placement.grade placement_grade,
  policy.id policy_id,policy.cohort_id policy_cohort_id,policy.enabled policy_enabled,
  policy.study_months policy_months,policy.reminder_days policy_days
from public.student_progress_records p
left join public.student_applications a on a.workspace_id=p.workspace_id and a.id=p.application_id
left join public.student_progress_tracking origin on origin.id=p.source_id and origin.workspace_id=p.workspace_id
left join public.student_progress_tracking destination on destination.id=p.destination_id and destination.workspace_id=p.workspace_id
left join public.student_progress_tracking next_plan on next_plan.source_id=p.id and next_plan.workspace_id=p.workspace_id
  and next_plan.kind='TRANSFER' and next_plan.status not in ('NOT_REQUIRED','CANCELLED')
left join public.student_success_cases c on c.workspace_id=p.workspace_id and c.enrollment_id=p.enrollment_id
left join public.student_progress_history h on h.workspace_id=p.workspace_id and h.tracking_id=p.id and h.revision=p.revision
left join public.student_academic_records placement on placement.id=h.entry_placement_id and placement.student_id=p.student_id
  and placement.workspace_id=p.workspace_id and placement.school_id=p.school_id and placement.archived_at is null
  and placement.status not in ('PLANNED','CANCELLED')
left join lateral public.student_transfer_policy(p.enrollment_id) policy on p.kind in ('MATRICULATION','TRANSFER');

create view public.student_journey_history with(security_invoker=true) as
select h.tracking_id,h.revision,h.status,h.milestone_result,h.changed_at,h.target_changed,
  prev.name_zh former_zh,prev.name_en former_en,case when prev.id is not null or h.former_school_id is null then pa.external_application_id end former_number,
  dest.name_zh target_zh,dest.name_en target_en,case when dest.id is not null or h.target_school_id is null then ta.external_application_id end target_number,
  ap.sequence appointment_sequence
from public.student_progress_history h
left join public.student_application_records pa on pa.workspace_id=h.workspace_id and pa.id=h.former_application_id
left join public.student_application_records ta on ta.workspace_id=h.workspace_id and ta.id=h.target_application_id
left join public.organizations prev on prev.workspace_id=h.workspace_id and prev.id=h.former_school_id and prev.archived_at is null
  and (h.former_application_id is null or pa.id is not null)
left join public.organizations dest on dest.workspace_id=h.workspace_id and dest.id=h.target_school_id and dest.archived_at is null
  and (h.target_application_id is null or ta.id is not null)
left join public.admission_milestones ap on ap.workspace_id=h.workspace_id and ap.id=h.linked_appointment_id;

create view public.student_visa_options with(security_invoker=true) as
select m.*,t.id attempt_id
from public.admission_milestone_records m
left join public.student_progress_tracking t on t.workspace_id=m.workspace_id and t.kind='VISA'
  and m.id in (t.appointment_id,t.submission_id,t.result_id)
where m.milestone_type in ('VISA_APPLICATION','VISA_APPOINTMENT','VISA_RESULT');
grant select on public.student_journey_records,public.student_journey_history,public.student_visa_options to crm_app;
