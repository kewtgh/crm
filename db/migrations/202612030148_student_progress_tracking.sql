set search_path=public,app_auth,extensions;

-- Admissions owns applications and operational milestones. This table owns the
-- attempt, actual attendance episode, and transitions between attendance episodes.
create table public.student_progress_tracking (
  id uuid primary key,
  workspace_id uuid not null references public.workspaces(id),
  kind text not null check(kind in ('VISA','MATRICULATION','TRANSFER')),
  enrollment_id uuid not null,
  application_id uuid,
  owner_id uuid not null,
  organization_id uuid,
  source_id uuid,
  destination_id uuid,
  status text not null,
  planned_on date,
  actual_on date,
  follow_up_on date,
  departure_on date,
  study_months integer,
  reminder_days integer[],
  country text check(length(country)<=80),
  program text check(length(program)<=160),
  visa_type text check(length(visa_type)<=100),
  visa_requirement text check(visa_requirement in ('UNKNOWN','REQUIRED','NOT_REQUIRED')),
  submission_id uuid unique,
  appointment_id uuid unique,
  result_id uuid unique,
  issued_on date,
  valid_from date,
  valid_until date,
  confirmed_by uuid references app_auth.accounts(id) on delete set null,
  confirmed_at timestamptz,
  confirmed_result_revision integer,
  confirmation_reference text check(length(confirmation_reference)<=200),
  note text check(length(note)<=1000),
  lead_days integer check(lead_days between 0 and 365),
  revision integer not null default 1 check(revision>0),
  updated_at timestamptz not null default clock_timestamp(),
  unique(workspace_id,id),
  foreign key(workspace_id,enrollment_id) references public.student_enrollments(workspace_id,id) on delete cascade,
  foreign key(workspace_id,owner_id) references public.workspace_memberships(workspace_id,user_id),
  foreign key(workspace_id,application_id) references public.student_applications(workspace_id,id) on delete set null(application_id),
  foreign key(workspace_id,organization_id) references public.organizations(workspace_id,id) on delete set null(organization_id),
  foreign key(workspace_id,source_id) references public.student_progress_tracking(workspace_id,id) on delete cascade,
  foreign key(workspace_id,destination_id) references public.student_progress_tracking(workspace_id,id) on delete set null(destination_id),
  foreign key(workspace_id,submission_id) references public.admission_milestones(workspace_id,id) on delete set null(submission_id),
  foreign key(workspace_id,appointment_id) references public.admission_milestones(workspace_id,id) on delete set null(appointment_id),
  foreign key(workspace_id,result_id) references public.admission_milestones(workspace_id,id) on delete set null(result_id),
  check(valid_from is null or valid_until is null or valid_until>=valid_from),
  check(kind<>'VISA' or (visa_requirement is not null and lead_days is not null and status in
    ('UNKNOWN','PREPARING','SUBMITTED','AWAITING_APPOINTMENT','UNDER_REVIEW','MORE_DOCUMENTS','CANCELLED'))),
  check(kind<>'MATRICULATION' or (status in
    ('PENDING','OFFER_ACCEPTED','PREPARING','AWAITING_ARRIVAL','ARRIVED','REGISTERED','CONFIRMED','DEFERRED','NO_SHOW','CANCELLED')
    and ((status='CONFIRMED')=(actual_on is not null)))),
  check(kind<>'TRANSFER' or (source_id is not null and study_months is not null and study_months between 1 and 120 and status in
    ('NOT_STARTED','PLANNING','TARGET_CONFIRMED','ARRANGING','AWAITING_ENTRY','DEFERRED','CANCELLED','NOT_REQUIRED'))),
  check(kind='TRANSFER' or (source_id is null and destination_id is null)),
  check(kind='VISA' or num_nonnulls(submission_id,appointment_id,result_id,issued_on,valid_from,valid_until)=0)
);
create index student_progress_enrollment_idx on public.student_progress_tracking(workspace_id,enrollment_id,updated_at desc);
create index student_progress_application_idx on public.student_progress_tracking(application_id) where application_id is not null;
create index student_progress_destination_idx on public.student_progress_tracking(destination_id) where destination_id is not null;
create unique index student_progress_open_transfer_idx on public.student_progress_tracking(source_id)
  where kind='TRANSFER' and status not in ('CANCELLED','NOT_REQUIRED');

create function public.tracking_reminder_offsets_valid(offsets integer[]) returns boolean
language sql immutable set search_path=pg_catalog as $$
 select coalesce(array_length(offsets,1)=4 and offsets[1]<=730 and offsets[4]>=0
   and offsets[1]>offsets[2] and offsets[2]>offsets[3] and offsets[3]>offsets[4],false)
$$;
alter table public.student_progress_tracking add constraint student_tracking_transfer_offsets
  check(kind<>'TRANSFER' or public.tracking_reminder_offsets_valid(reminder_days));

create table public.student_transfer_policies (
  id uuid primary key,
  workspace_id uuid not null references public.workspaces(id),
  product_id uuid not null,
  cohort_id uuid,
  enabled boolean not null,
  study_months integer not null default 24 check(study_months between 1 and 120),
  reminder_days integer[] not null default array[180,90,30,0] check(public.tracking_reminder_offsets_valid(reminder_days)),
  revision integer not null default 1 check(revision>0),
  unique nulls not distinct(workspace_id,product_id,cohort_id),
  foreign key(workspace_id,product_id) references public.products(workspace_id,id) on delete cascade,
  foreign key(workspace_id,cohort_id) references public.product_cohorts(workspace_id,id) on delete cascade
);

create table public.student_progress_history (
  tracking_id uuid not null references public.student_progress_tracking(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id),
  revision integer not null,
  status text not null,
  milestone_result text,
  changed_by uuid references app_auth.accounts(id) on delete set null,
  changed_at timestamptz not null default clock_timestamp(),
  primary key(tracking_id,revision)
);

-- A task has one dispatch identity per tracked episode and reminder checkpoint.
-- Snoozing a generated task does not create another task on the next worker run.
create table public.student_progress_task_links (
  tracking_id uuid not null references public.student_progress_tracking(id) on delete cascade,
  checkpoint text not null,
  task_id uuid unique references public.crm_tasks(id) on delete set null,
  suspended boolean not null default false,
  scheduled_for date not null,
  primary key(tracking_id,checkpoint)
);

create function public.student_progress_access(rec public.student_progress_tracking, edit boolean default false)
returns boolean language plpgsql stable security definer set search_path=public,app_auth as $$
declare e public.student_enrollments; a public.student_applications; parent public.student_progress_tracking;
begin
 if rec.workspace_id is distinct from public.current_workspace_id() then return false; end if;
 select * into e from public.student_enrollments where id=rec.enrollment_id and workspace_id=rec.workspace_id and archived_at is null;
 if not found or not public.student_enrollment_access(to_jsonb(e),edit)
    or not public.can_access_owned_record(rec.workspace_id,'STUDENT_PROGRESS',rec.id,rec.owner_id,edit) then return false; end if;
 if rec.application_id is not null then
   select * into a from public.student_applications where id=rec.application_id and workspace_id=rec.workspace_id;
   if not found or not public.student_application_access(to_jsonb(a),false)
     or not exists(select 1 from public.student_enrollments x where x.id=a.enrollment_id and x.workspace_id=rec.workspace_id
       and x.archived_at is null and x.student_id=e.student_id)
     or (rec.kind<>'TRANSFER' and a.enrollment_id<>rec.enrollment_id) then return false; end if;
 end if;
 if rec.organization_id is not null and not exists(select 1 from public.organizations o where o.id=rec.organization_id
   and o.workspace_id=rec.workspace_id and o.archived_at is null and public.customer_subject_access('ORGANIZATION',o.id,false))
 then return false; end if;
 if rec.kind='TRANSFER' then
   for parent in select * from public.student_progress_tracking where workspace_id=rec.workspace_id
      and id in (rec.source_id,rec.destination_id)
   loop
     if parent.kind<>'MATRICULATION' or not public.student_progress_access(parent,false)
       or not exists(select 1 from public.student_enrollments x where x.id=parent.enrollment_id
         and x.workspace_id=rec.workspace_id and x.student_id=e.student_id) then return false;end if;
   end loop;
 end if;
 return true;
end $$;
revoke all on function public.student_progress_access(public.student_progress_tracking,boolean) from public;
grant execute on function public.student_progress_access(public.student_progress_tracking,boolean) to crm_app;

alter table public.student_progress_tracking enable row level security;
alter table public.student_transfer_policies enable row level security;
alter table public.student_progress_history enable row level security;
alter table public.student_progress_task_links enable row level security;
revoke all on public.student_progress_tracking,public.student_transfer_policies,public.student_progress_history,public.student_progress_task_links from public,crm_app,crm_system,crm_worker;
grant select on public.student_progress_tracking,public.student_transfer_policies,public.student_progress_history to crm_app;
grant select on public.student_progress_tracking,public.student_progress_history to crm_worker;
create policy progress_read on public.student_progress_tracking for select to crm_app using(public.student_progress_access(student_progress_tracking,false));
create policy progress_privacy on public.student_progress_tracking for select to crm_worker using(true);
create policy progress_history_read on public.student_progress_history for select to crm_app using(
 exists(select 1 from public.student_progress_tracking r where r.id=tracking_id and r.workspace_id=student_progress_history.workspace_id));
create policy progress_history_privacy on public.student_progress_history for select to crm_worker using(true);
create policy transfer_policy_read on public.student_transfer_policies for select to crm_app
 using(workspace_id=public.current_workspace_id() and public.is_workspace_member(workspace_id)
   and exists(select 1 from public.products p where p.id=product_id and p.workspace_id=student_transfer_policies.workspace_id));

-- An unconfigured product has no transfer requirement. An explicit Cohort
-- decision (including disabled) wins over the product defaults.
create function public.student_transfer_policy(target_enrollment uuid) returns public.student_transfer_policies
language sql stable set search_path=public as $$
 select policy from public.student_enrollments e
 join public.product_cohorts c on c.id=e.cohort_id and c.workspace_id=e.workspace_id
 join public.student_transfer_policies policy on policy.workspace_id=e.workspace_id and policy.product_id=c.product_id
 where e.id=$1 and e.archived_at is null
   and (policy.cohort_id is null or policy.cohort_id=c.id)
 order by (policy.cohort_id is not null) desc limit 1
$$;
revoke all on function public.student_transfer_policy(uuid) from public;
grant execute on function public.student_transfer_policy(uuid) to crm_app;

create function public.save_student_transfer_policy(record_id uuid,expected_revision integer,data jsonb) returns jsonb
language plpgsql security definer set search_path=public,app_auth as $$
declare ws uuid:=public.current_workspace_id(); prior public.student_transfer_policies; proposed public.student_transfer_policies;
begin
 if not public.is_workspace_member(ws) or public.current_crm_role() not in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR')
 then raise exception 'TRACKING_FORBIDDEN';end if;
 perform pg_advisory_xact_lock(hashtextextended('student-progress-writes',0));
 proposed:=jsonb_populate_record(null::public.student_transfer_policies,data);
 select * into prior from public.student_transfer_policies where id=record_id and workspace_id=ws for update;
 if expected_revision is distinct from prior.revision then raise exception 'TRACKING_VERSION_CONFLICT';end if;
 if prior.id is not null and (prior.product_id,prior.cohort_id) is distinct from (proposed.product_id,proposed.cohort_id)
 then raise exception 'TRACKING_CONTEXT_IMMUTABLE';end if;
 if not exists(select 1 from public.products p where p.id=proposed.product_id and p.workspace_id=ws and p.archived_at is null)
   or (proposed.cohort_id is not null and not exists(select 1 from public.product_cohorts c
     where c.id=proposed.cohort_id and c.workspace_id=ws and c.product_id=proposed.product_id))
 then raise exception 'TRACKING_CONTEXT_INVALID';end if;
 insert into public.student_transfer_policies(id,workspace_id,product_id,cohort_id,enabled,study_months,reminder_days,revision)
 values(record_id,ws,proposed.product_id,proposed.cohort_id,proposed.enabled,proposed.study_months,proposed.reminder_days,coalesce(prior.revision,0)+1)
 on conflict(id) do update set enabled=excluded.enabled,study_months=excluded.study_months,reminder_days=excluded.reminder_days,revision=excluded.revision
 where student_transfer_policies.workspace_id=ws returning * into proposed;
 if not found then raise exception 'TRACKING_FORBIDDEN';end if;
 insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data)
 values(ws,app_auth.current_user_id(),'STUDENT_TRANSFER_POLICY_SAVED','STUDENT_TRANSFER_POLICY',record_id,
   jsonb_build_object('revision',proposed.revision,'productId',proposed.product_id,'cohortId',proposed.cohort_id,'enabled',proposed.enabled));
 return to_jsonb(proposed);
end $$;
revoke all on function public.save_student_transfer_policy(uuid,integer,jsonb) from public;
grant execute on function public.save_student_transfer_policy(uuid,integer,jsonb) to crm_app;

-- Linked evidence remains editable in Admissions, but its case identity is
-- immutable while linked. The projected result always comes from that node.
create function public.guard_student_visa_evidence() returns trigger
language plpgsql security definer set search_path=public as $$
begin
 if (new.milestone_type,new.enrollment_id,new.application_id) is distinct from (old.milestone_type,old.enrollment_id,old.application_id)
   and exists(select 1 from public.student_progress_tracking t where old.id in (t.submission_id,t.appointment_id,t.result_id))
 then raise exception 'TRACKING_EVIDENCE_IN_USE';end if;
 return new;
end $$;
revoke all on function public.guard_student_visa_evidence() from public;
create trigger student_visa_evidence before update on public.admission_milestones
 for each row execute function public.guard_student_visa_evidence();

create function public.save_student_progress(record_id uuid,expected_revision integer,p_request_key text,data jsonb, confirm boolean, start_transfer boolean)
returns jsonb language plpgsql security definer set search_path=public,app_auth,extensions as $$
declare ws uuid:=public.current_workspace_id(); actor uuid:=app_auth.current_user_id();
 prior public.student_progress_tracking; proposed public.student_progress_tracking;
 source_stage public.student_progress_tracking; destination_stage public.student_progress_tracking;
 e public.student_enrollments; marker public.admission_milestones;
 policy public.student_transfer_policies; with_application public.student_applications;
 entry record; outcome text; scope_org uuid; destination_org uuid; source_org uuid; receipt public.mutation_receipts;
 result jsonb; hash text;
begin
 if ws is null or actor is null or record_id is null or p_request_key is null or length(p_request_key) not between 8 and 160
 then raise exception 'TRACKING_INPUT_INVALID';end if;
 if jsonb_typeof(data) is distinct from 'object' or data - array[
  'kind','enrollment_id','application_id','owner_id','organization_id','source_id','destination_id','status',
  'planned_on','actual_on','follow_up_on','departure_on','study_months','reminder_days','country','program',
  'visa_type','visa_requirement','submission_id','appointment_id','result_id','issued_on','valid_from','valid_until',
  'confirmation_reference','note','lead_days'] <> '{}'::jsonb
 then raise exception 'TRACKING_INPUT_INVALID';end if;
 perform pg_advisory_xact_lock(hashtextextended('student-progress-writes',0));
 proposed:=jsonb_populate_record(null::public.student_progress_tracking,data);
 proposed.workspace_id:=ws; proposed.id:=record_id;
 select * into e from public.student_enrollments where id=proposed.enrollment_id and workspace_id=ws and archived_at is null for share;
 if not found or not public.lock_live_student(ws,e.student_id,true) or not public.student_enrollment_access(to_jsonb(e),true)
 then raise exception 'TRACKING_NOT_FOUND';end if;
 select * into prior from public.student_progress_tracking where id=record_id and workspace_id=ws for update;
 if (prior.id is not null and not public.student_progress_access(prior,true))
    or not public.student_progress_access(proposed,true) then raise exception 'TRACKING_FORBIDDEN';end if;
 if prior.id is not null and (proposed.kind,proposed.enrollment_id,proposed.source_id)
     is distinct from (prior.kind,prior.enrollment_id,prior.source_id)
 then raise exception 'TRACKING_CONTEXT_IMMUTABLE';end if;
 if proposed.owner_id is null or not exists(select 1 from public.workspace_memberships
   where workspace_id=ws and user_id=proposed.owner_id and status='ACTIVE')
   or (proposed.owner_id is distinct from prior.owner_id
     and (not public.can_assign_crm_task(proposed.owner_id) or not public.student_progress_owner_access(proposed)))
 then raise exception 'TRACKING_OWNER_INVALID';end if;

 hash:=md5(jsonb_build_array(record_id,expected_revision,data,confirm,start_transfer)::text);
 select * into receipt from public.mutation_receipts where workspace_id=ws and request_key=p_request_key;
 if found then
   if receipt.operation<>'STUDENT_PROGRESS_SAVE' or receipt.created_by is distinct from actor
     or receipt.result->>'hash' is distinct from hash then raise exception 'TRACKING_REQUEST_CONFLICT';end if;
   return receipt.result->'item';
 end if;
 if expected_revision is distinct from prior.revision then raise exception 'TRACKING_VERSION_CONFLICT';end if;
 proposed.revision:=coalesce(prior.revision,0)+1;
 proposed.updated_at:=clock_timestamp();
 proposed.confirmed_at:=prior.confirmed_at;
 proposed.confirmed_by:=prior.confirmed_by;
 proposed.confirmed_result_revision:=prior.confirmed_result_revision;
 if not coalesce(confirm,false) then proposed.confirmation_reference:=prior.confirmation_reference;end if;

 if proposed.application_id is not null then
   select a.* into with_application from public.student_applications a join public.student_enrollments ae
      on ae.id=a.enrollment_id and ae.workspace_id=a.workspace_id
   where a.id=proposed.application_id and a.workspace_id=ws and ae.student_id=e.student_id and ae.archived_at is null
     and public.student_application_access(to_jsonb(a),false) for share of a,ae;
   if not found or (proposed.kind<>'TRANSFER' and with_application.enrollment_id<>e.id)
     or proposed.organization_id is not null then raise exception 'TRACKING_CONTEXT_INVALID';end if;
 end if;
 scope_org:=coalesce(with_application.target_organization_id,proposed.organization_id);
 if scope_org is not null then
   perform 1 from public.organizations o where o.id=scope_org and o.workspace_id=ws and o.archived_at is null for share;
   if not found then raise exception 'TRACKING_CONTEXT_INVALID';end if;
 end if;

 if proposed.kind='VISA' then
   for entry in select * from (values(proposed.submission_id,'VISA_APPLICATION'),
     (proposed.appointment_id,'VISA_APPOINTMENT'),(proposed.result_id,'VISA_RESULT')) as refs(id,kind)
     where id is not null
   loop
     select * into marker from public.admission_milestones m where m.id=entry.id and m.workspace_id=ws
       and m.enrollment_id=e.id and m.application_id is not distinct from proposed.application_id
       and m.milestone_type=entry.kind and public.admission_milestone_access(to_jsonb(m),false) for share;
     if not found then raise exception 'TRACKING_EVIDENCE_INVALID';end if;
     if entry.kind='VISA_RESULT' and marker.status='COMPLETED' then
       outcome:=marker.metadata->>'result';
       if confirm then proposed.confirmed_result_revision:=marker.revision;end if;
     end if;
   end loop;
   if proposed.result_id is distinct from prior.result_id and not coalesce(confirm,false) then
      if prior.confirmed_at is not null or prior.issued_on is not null then raise exception 'TRACKING_EVIDENCE_INVALID';end if;
      proposed.confirmed_at:=null; proposed.confirmed_by:=null;
      proposed.confirmed_result_revision:=null; proposed.confirmation_reference:=null;
   end if;
   if (confirm and outcome is null) or (proposed.issued_on is not null and outcome is distinct from 'APPROVED')
      or (num_nonnulls(proposed.valid_from,proposed.valid_until)>0 and proposed.issued_on is null)
      or (prior.issued_on is not null and proposed.issued_on is distinct from prior.issued_on and not coalesce(confirm,false))
   then raise exception 'TRACKING_EVIDENCE_INVALID';end if;
   if proposed.visa_requirement='NOT_REQUIRED' and num_nonnulls(proposed.submission_id,proposed.appointment_id,proposed.result_id,proposed.issued_on)>0
   then raise exception 'TRACKING_EVIDENCE_INVALID';end if;
 elsif proposed.kind='MATRICULATION' then
   if proposed.status='CONFIRMED' then
     if scope_org is null or proposed.actual_on is null
       or proposed.actual_on>(now() at time zone (select business_timezone from public.workspaces where id=ws))::date
       or (not coalesce(confirm,false) and (prior.status,prior.actual_on,prior.application_id,prior.organization_id,prior.program)
         is distinct from (proposed.status,proposed.actual_on,proposed.application_id,proposed.organization_id,proposed.program))
     then raise exception 'TRACKING_CONFIRMATION_REQUIRED';end if;
   elsif confirm then raise exception 'TRACKING_CONFIRMATION_REQUIRED';end if;
   -- A correction may reschedule future reminders, but cannot invalidate an
   -- attendance episode already used as the destination of a completed transfer.
   if prior.id is not null and exists(select 1 from public.student_progress_tracking t where t.workspace_id=ws
     and t.destination_id=record_id and (proposed.status<>'CONFIRMED' or prior.application_id is distinct from proposed.application_id
       or prior.organization_id is distinct from proposed.organization_id
       or proposed.actual_on<coalesce(t.actual_on,t.departure_on)))
   then raise exception 'TRACKING_DESTINATION_IN_USE';end if;
   if proposed.status<>'CONFIRMED' then
     proposed.confirmed_at:=null; proposed.confirmed_by:=null; proposed.confirmation_reference:=null;
   end if;
 elsif proposed.kind='TRANSFER' then
   if confirm then raise exception 'TRACKING_CONFIRMATION_REQUIRED';end if;
   select * into source_stage from public.student_progress_tracking s where s.id=proposed.source_id
     and s.workspace_id=ws and s.kind='MATRICULATION' and s.enrollment_id=e.id for share;
   if not found or not public.student_progress_access(source_stage,false)
     or source_stage.status in ('CANCELLED','NO_SHOW') then raise exception 'TRACKING_CONTEXT_INVALID';end if;
   select coalesce(source_stage.organization_id,(select target_organization_id from public.student_applications where id=source_stage.application_id)) into source_org;
   if proposed.destination_id is not null then
     select d.* into destination_stage from public.student_progress_tracking d join public.student_enrollments de
       on de.id=d.enrollment_id and de.workspace_id=d.workspace_id
       where d.id=proposed.destination_id and d.workspace_id=ws and d.kind='MATRICULATION' and d.id<>source_stage.id
         and d.status='CONFIRMED' and de.student_id=e.student_id and de.archived_at is null for share of d,de;
     destination_org:=coalesce(destination_stage.organization_id,
       (select target_organization_id from public.student_applications where id=destination_stage.application_id));
     if destination_stage.id is null or destination_org is null or source_org is null or destination_org=source_org
       or (scope_org is not null and destination_org<>scope_org)
       or (proposed.application_id is not null and proposed.application_id is distinct from destination_stage.application_id)
       or source_stage.actual_on is null or destination_stage.actual_on<source_stage.actual_on
       or destination_stage.actual_on<coalesce(proposed.actual_on,proposed.departure_on)
       or proposed.status in ('CANCELLED','DEFERRED','NOT_REQUIRED')
     then raise exception 'TRACKING_DESTINATION_INVALID';end if;
   end if;
   if proposed.actual_on<source_stage.actual_on or proposed.departure_on<source_stage.actual_on
     or proposed.actual_on<proposed.departure_on then raise exception 'TRACKING_DATES_INVALID';end if;
 else raise exception 'TRACKING_INPUT_INVALID';
 end if;

 if proposed.status in ('DEFERRED','CANCELLED','NO_SHOW','NOT_REQUIRED') and nullif(trim(proposed.note),'') is null
 then raise exception 'TRACKING_REASON_REQUIRED';end if;
 if confirm then
   if nullif(trim(proposed.confirmation_reference),'') is null then raise exception 'TRACKING_CONFIRMATION_REQUIRED';end if;
   proposed.confirmed_by:=actor; proposed.confirmed_at:=clock_timestamp();
 end if;

 insert into public.student_progress_tracking select (proposed).*
 on conflict(id) do update set
   application_id=excluded.application_id,owner_id=excluded.owner_id,organization_id=excluded.organization_id,
   destination_id=excluded.destination_id,status=excluded.status,planned_on=excluded.planned_on,actual_on=excluded.actual_on,
   follow_up_on=excluded.follow_up_on,departure_on=excluded.departure_on,study_months=excluded.study_months,
   reminder_days=excluded.reminder_days,country=excluded.country,program=excluded.program,visa_type=excluded.visa_type,
   visa_requirement=excluded.visa_requirement,submission_id=excluded.submission_id,appointment_id=excluded.appointment_id,
   result_id=excluded.result_id,issued_on=excluded.issued_on,valid_from=excluded.valid_from,valid_until=excluded.valid_until,
   confirmed_by=excluded.confirmed_by,confirmed_at=excluded.confirmed_at,confirmation_reference=excluded.confirmation_reference,
   confirmed_result_revision=excluded.confirmed_result_revision,note=excluded.note,lead_days=excluded.lead_days,
   revision=excluded.revision,updated_at=excluded.updated_at
 where student_progress_tracking.workspace_id=ws returning * into proposed;
 if not found then raise exception 'TRACKING_FORBIDDEN';end if;
 insert into public.student_progress_history(tracking_id,workspace_id,revision,status,milestone_result,changed_by)
 values(record_id,ws,proposed.revision,proposed.status,outcome,actor);
 insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data)
 values(ws,actor,'STUDENT_PROGRESS_SAVED','STUDENT_PROGRESS',record_id,
   jsonb_build_object('kind',proposed.kind,'revision',proposed.revision,'status',proposed.status,'confirmed',coalesce(confirm,false)));

 if start_transfer then
   if proposed.kind<>'MATRICULATION' or proposed.status<>'CONFIRMED' or not confirm
   then raise exception 'TRACKING_CONFIRMATION_REQUIRED';end if;
   policy:=public.student_transfer_policy(e.id);
   if policy.enabled is distinct from true then raise exception 'TRACKING_POLICY_REQUIRED';end if;
   if not exists(select 1 from public.student_progress_tracking t where t.source_id=record_id) then
     insert into public.student_progress_tracking(id,workspace_id,kind,enrollment_id,owner_id,source_id,status,study_months,reminder_days)
     values(gen_random_uuid(),ws,'TRANSFER',e.id,proposed.owner_id,record_id,'NOT_STARTED',policy.study_months,policy.reminder_days)
     returning id into source_stage.id;
     insert into public.student_progress_history(tracking_id,workspace_id,revision,status,changed_by)
     values(source_stage.id,ws,1,'NOT_STARTED',actor);
     insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data)
     values(ws,actor,'STUDENT_TRANSFER_STARTED','STUDENT_PROGRESS',source_stage.id,jsonb_build_object('sourceId',record_id,'policyId',policy.id));
   end if;
 end if;

 result:=jsonb_build_object('id',record_id,'revision',proposed.revision);
 insert into public.mutation_receipts(workspace_id,request_key,operation,result,created_by)
 values(ws,p_request_key,'STUDENT_PROGRESS_SAVE',jsonb_build_object('hash',hash,'item',result),actor);
 return result;
end $$;
revoke all on function public.save_student_progress(uuid,integer,text,jsonb,boolean,boolean) from public;
grant execute on function public.save_student_progress(uuid,integer,text,jsonb,boolean,boolean) to crm_app;

-- Project business results from their owners. A completed visa result milestone
-- without structured evidence contributes no decision. Transfer completion is
-- the linked, confirmed destination attendance, never a due date or a task.
create view public.student_progress_records with(security_invoker=true) as
with context as (
 select t.*,e.student_id,e.cohort_id,c.product_id,e.student_number,e.student_name_zh,e.student_name_en,
   e.cohort_name_zh,e.cohort_name_en,e.product_name_zh,e.product_name_en,
   u.display_name_zh owner_name_zh,u.display_name_en owner_name_en,
   reviewer.display_name_zh confirmer_name_zh,reviewer.display_name_en confirmer_name_en,
   o.id school_id,o.name_zh school_name_zh,o.name_en school_name_en,
   origin.name_zh source_school_zh,origin.name_en source_school_en,source.program source_program,
   a.status application_status,a.decision application_decision,a.external_application_id application_number,
   source.actual_on source_actual_on,source.planned_on source_planned_on,source.status source_status,dest.actual_on destination_actual_on,
   (now() at time zone w.business_timezone)::date local_today,w.business_timezone,
   case when sub.status='COMPLETED' then (sub.completed_at at time zone w.business_timezone)::date end submitted_on,
   case when appt.status in ('SCHEDULED','IN_PROGRESS','COMPLETED') then (appt.scheduled_at at time zone w.business_timezone)::date end appointment_on,
   appt.status in ('SCHEDULED','IN_PROGRESS') appointment_pending,
   case when res.status='COMPLETED' then res.metadata->>'result' end visa_result,
   res.revision result_revision,
   exists(select 1 from public.admission_milestones m where m.workspace_id=t.workspace_id and m.enrollment_id=t.enrollment_id
     and m.application_id is not distinct from t.application_id and m.milestone_type='FLIGHT_CONFIRMED' and m.status='COMPLETED') flight_confirmed,
   exists(select 1 from public.admission_milestones m where m.workspace_id=t.workspace_id and m.enrollment_id=t.enrollment_id
     and m.application_id is not distinct from t.application_id and m.milestone_type='ARRIVAL' and m.status='COMPLETED') arrival_recorded,
   exists(select 1 from public.admission_milestones m where m.workspace_id=t.workspace_id and m.enrollment_id=t.enrollment_id
     and m.application_id is not distinct from t.application_id and m.milestone_type='ORIENTATION' and m.status='COMPLETED') orientation_recorded,
   public.student_progress_access(t,true) can_edit
 from public.student_progress_tracking t
 join public.student_enrollments live on live.id=t.enrollment_id and live.workspace_id=t.workspace_id and live.archived_at is null
 join public.student_enrollment_records e on e.id=live.id and e.workspace_id=live.workspace_id
 join public.product_cohorts c on c.id=e.cohort_id and c.workspace_id=e.workspace_id
 join public.workspaces w on w.id=t.workspace_id
 left join public.student_applications a on a.id=t.application_id and a.workspace_id=t.workspace_id
 left join public.student_progress_tracking source on source.id=t.source_id and source.workspace_id=t.workspace_id
 left join public.student_progress_tracking dest on dest.id=t.destination_id and dest.workspace_id=t.workspace_id and dest.status='CONFIRMED'
 left join public.student_applications source_app on source_app.id=source.application_id and source_app.workspace_id=t.workspace_id
 left join public.student_applications dest_app on dest_app.id=dest.application_id and dest_app.workspace_id=t.workspace_id
 left join public.organizations o on o.id=coalesce(dest_app.target_organization_id,dest.organization_id,a.target_organization_id,t.organization_id)
   and o.workspace_id=t.workspace_id and o.archived_at is null
 left join public.organizations origin on origin.id=coalesce(source_app.target_organization_id,source.organization_id)
   and origin.workspace_id=t.workspace_id and origin.archived_at is null
 left join public.admission_milestones sub on sub.id=t.submission_id and sub.workspace_id=t.workspace_id
 left join public.admission_milestones appt on appt.id=t.appointment_id and appt.workspace_id=t.workspace_id
 left join public.admission_milestones res on res.id=t.result_id and res.workspace_id=t.workspace_id
 left join public.user_profiles u on u.user_id=t.owner_id
 left join public.user_profiles reviewer on reviewer.user_id=t.confirmed_by
), facts as (
 select context.*,
   case when kind='TRANSFER' then coalesce(planned_on, (coalesce(source_actual_on,source_planned_on)+make_interval(months=>study_months))::date) end expected_transfer_on,
   kind='TRANSFER' and source_actual_on is null and planned_on is null and source_planned_on is not null provisional,
   case when kind='VISA' then case
     when status='CANCELLED' then status
     when visa_requirement='NOT_REQUIRED' then 'NOT_REQUIRED'
     when issued_on is not null and visa_result='APPROVED' and valid_until<local_today then 'EXPIRED'
     when issued_on is not null and visa_result='APPROVED' then 'ISSUED'
     when visa_result in ('APPROVED','REFUSED') then visa_result
     when visa_result='ADMINISTRATIVE_PROCESSING' then 'UNDER_REVIEW'
     else status end
   when kind='TRANSFER' then case
     when status in ('DEFERRED','CANCELLED','NOT_REQUIRED') then status
     when destination_actual_on is not null then 'COMPLETED'
     when source_status is null or source_status in ('CANCELLED','NO_SHOW') then 'SOURCE_UNAVAILABLE'
     when status in ('ARRANGING','AWAITING_ENTRY') then status
     when application_decision in ('ADMITTED','CONDITIONAL_ADMIT') and application_status not in ('WITHDRAWN','CLOSED') then 'ADMITTED'
     when application_status='UNDER_REVIEW' then 'AWAITING_OFFER'
     when application_status='SUBMITTED' then 'APPLICATION_SUBMITTED'
     when application_status in ('DRAFT','PREPARING') then 'APPLICATION_PREPARING'
     else status end
   else status end progress_status
 from context
), calendar as (
 select facts.*,
   case kind
    when 'VISA' then least(follow_up_on,case when appointment_pending and progress_status in ('AWAITING_APPOINTMENT','SUBMITTED','UNDER_REVIEW')
      then appointment_on-lead_days end,case when progress_status='ISSUED' then valid_until-lead_days end)
    when 'MATRICULATION' then least(follow_up_on,planned_on)
    else least(follow_up_on,expected_transfer_on)
   end next_on,
   case kind
    when 'VISA' then progress_status not in ('CANCELLED','NOT_REQUIRED','REFUSED','EXPIRED')
    when 'MATRICULATION' then status not in ('CONFIRMED','CANCELLED','NO_SHOW','DEFERRED')
    else progress_status not in ('COMPLETED','CANCELLED','NOT_REQUIRED','DEFERRED','SOURCE_UNAVAILABLE')
   end open_for_follow_up
 from facts
)
select calendar.*,open_for_follow_up and coalesce(next_on<local_today,false) overdue,
 open_for_follow_up and coalesce(next_on between local_today and local_today+30,false) upcoming,
 kind='MATRICULATION' and open_for_follow_up and coalesce(planned_on between local_today and local_today+30,false) entry_upcoming,
 kind='TRANSFER' and open_for_follow_up and coalesce(expected_transfer_on between local_today and local_today+180,false) transfer_upcoming,
 kind='TRANSFER' and open_for_follow_up and not provisional and coalesce(expected_transfer_on<local_today,false) transfer_overdue,
 (kind='VISA' and (visa_result='REFUSED' or progress_status in ('EXPIRED','MORE_DOCUMENTS')
   or (result_id is not null and visa_result is not null and result_revision is distinct from confirmed_result_revision))) visa_attention,
 jsonb_build_object('planned_on',planned_on,'actual_on',actual_on,'follow_up_on',follow_up_on,'departure_on',departure_on,
   'issued_on',issued_on,'valid_from',valid_from,'valid_until',valid_until,'submitted_on',submitted_on,'appointment_on',appointment_on,
   'source_actual_on',source_actual_on,'source_planned_on',source_planned_on,'destination_actual_on',destination_actual_on,
   'expected_transfer_on',expected_transfer_on,'next_on',next_on) business_dates
from calendar;
grant select on public.student_progress_records to crm_app;

create view public.student_transfer_review with(security_invoker=true) as
select e.id enrollment_id,e.student_id,e.cohort_id,c.product_id,e.student_number,e.student_name_zh,e.student_name_en,
 e.product_name_zh,e.product_name_en,e.cohort_name_zh,e.cohort_name_en,e.updated_at,
 e.owner_id,e.owner_name_zh,e.owner_name_en
from public.student_enrollment_records e
join public.student_enrollments live on live.id=e.id and live.workspace_id=e.workspace_id and live.archived_at is null
join public.product_cohorts c on c.id=e.cohort_id and c.workspace_id=e.workspace_id
where e.status in ('REGISTERING','ACTIVE','COMPLETED') and e.can_edit
 and (public.student_transfer_policy(e.id)).enabled
 and not exists(select 1 from public.student_progress_tracking t where t.enrollment_id=e.id and t.kind='TRANSFER');
grant select on public.student_transfer_review to crm_app;

create view public.student_progress_enrollment_options with(security_invoker=true) as
select e.id,e.id enrollment_id,e.student_id,e.cohort_id,e.student_name_zh,e.student_name_en,e.student_number,
 e.cohort_name_zh,e.cohort_name_en,e.product_name_zh,e.product_name_en,e.owner_id,e.owner_name_zh,e.owner_name_en,
 e.can_edit,e.updated_at
from public.student_enrollment_records e
join public.student_enrollments live on live.id=e.id and live.workspace_id=e.workspace_id and live.archived_at is null;
grant select on public.student_progress_enrollment_options to crm_app;

create view public.student_transfer_policy_records with(security_invoker=true) as
select policy.*,p.name_zh product_name_zh,p.name_en product_name_en,c.name_zh cohort_name_zh,c.name_en cohort_name_en
from public.student_transfer_policies policy
join public.products p on p.id=policy.product_id and p.workspace_id=policy.workspace_id
left join public.product_cohorts c on c.id=policy.cohort_id and c.workspace_id=policy.workspace_id;
grant select on public.student_transfer_policy_records to crm_app;

create function public.student_progress_owner_access(rec public.student_progress_tracking) returns boolean
language plpgsql security definer set search_path=public,app_auth as $$
declare before_actor text:=current_setting('app.user_id',true);
 before_workspace text:=current_setting('app.workspace_id',true);
 before_aal text:=current_setting('app.aal',true); allowed boolean;
begin
 perform set_config('app.user_id',rec.owner_id::text,true);
 perform set_config('app.workspace_id',rec.workspace_id::text,true);
 -- Evaluate the recipient's access, without issuing a session or permitting a write.
 perform set_config('app.aal','aal2',true);
 allowed:=public.student_progress_access(rec,false);
 perform set_config('app.user_id',coalesce(before_actor,''),true);
 perform set_config('app.workspace_id',coalesce(before_workspace,''),true);
 perform set_config('app.aal',coalesce(before_aal,''),true);
 return coalesce(allowed,false);
end $$;
revoke all on function public.student_progress_owner_access(public.student_progress_tracking) from public,crm_app,crm_system,crm_worker;

create view public.student_progress_reminder_schedule as
select r.id tracking_id,r.workspace_id,r.student_id,r.owner_id,r.business_timezone,r.local_today,
  checkpoint.key checkpoint, checkpoint.due_on
from public.student_progress_records r
cross join lateral (
 select key,due_on from (values
  ('VISA_FOLLOW_UP',case when r.kind='VISA' and r.open_for_follow_up then r.follow_up_on end),
  ('VISA_APPOINTMENT',case when r.kind='VISA' and r.appointment_pending and r.progress_status in ('SUBMITTED','AWAITING_APPOINTMENT','UNDER_REVIEW')
    then r.appointment_on-r.lead_days end),
  ('VISA_EXPIRY',case when r.kind='VISA' and r.progress_status in ('ISSUED','EXPIRED') then r.valid_until-r.lead_days end),
  ('ENTRY_FOLLOW_UP',case when r.kind='MATRICULATION' and r.open_for_follow_up then least(r.follow_up_on,r.planned_on)
    when r.kind='MATRICULATION' and r.status='DEFERRED' then r.follow_up_on end),
  ('TRANSFER_FOLLOW_UP',case when r.kind='TRANSFER' and (r.open_for_follow_up or r.status='DEFERRED') then r.follow_up_on end)
 ) spec(key,due_on)
 union all
 select 'TRANSFER_'||idx,(r.expected_transfer_on-offset_days)
 from unnest(r.reminder_days) with ordinality as offsets(offset_days,idx)
 where r.kind='TRANSFER' and r.open_for_follow_up and not r.provisional
) checkpoint
where checkpoint.due_on is not null;
revoke all on public.student_progress_reminder_schedule from public,crm_app,crm_system,crm_worker;

-- The normal reminder worker owns delivery. Reconciliation changes only tasks
-- it created. A manually completed or removed task retains its identity.
create function public.process_student_progress_reminders(batch_size integer default 100) returns integer
language plpgsql security definer set search_path=public,app_auth as $$
declare candidate record; row_data public.student_progress_tracking; task_id uuid; task_due timestamptz;
 titles text[]; affected integer:=0;
begin
 if not pg_try_advisory_xact_lock(hashtextextended('student-progress-writes',0)) then return 0;end if;
 for candidate in
   with plan as materialized (
     select s.* from public.student_progress_reminder_schedule s
     join public.student_progress_tracking t on t.id=s.tracking_id
     where (s.due_on<=s.local_today or exists(select 1 from public.student_progress_task_links l
         where l.tracking_id=s.tracking_id and l.checkpoint=s.checkpoint))
       and public.student_progress_owner_access(t)
   )
   select coalesce(p.tracking_id,l.tracking_id) tracking_id,coalesce(p.checkpoint,l.checkpoint) checkpoint,
      p.workspace_id,p.student_id,p.owner_id,p.due_on,p.local_today,p.business_timezone,
      l.task_id existing_task,l.suspended,l.scheduled_for,t.archived_at,t.status task_status,t.owner_id task_owner
   from plan p full join public.student_progress_task_links l using(tracking_id,checkpoint)
   left join public.crm_tasks t on t.id=l.task_id
   where (l.tracking_id is null and p.due_on<=p.local_today)
      or (l.task_id is not null and t.status<>'DONE' and (
        (p.due_on is null and t.archived_at is null)
        or (p.due_on is not null and (t.archived_at is null or l.suspended)
          and (p.due_on is distinct from l.scheduled_for or p.owner_id is distinct from t.owner_id
            or (l.suspended and p.due_on<=p.local_today)))))
   order by (p.due_on is not null),p.due_on,coalesce(p.tracking_id,l.tracking_id),coalesce(p.checkpoint,l.checkpoint)
   limit greatest(1,least(coalesce(batch_size,100),200))
 loop
   if candidate.due_on is null then
     update public.crm_tasks set archived_at=clock_timestamp()
       where id=candidate.existing_task and archived_at is null and status<>'DONE';
     if found then
       update public.student_progress_task_links set suspended=true
        where tracking_id=candidate.tracking_id and checkpoint=candidate.checkpoint;
       update public.reminders set status='CANCELLED' where source_type='TASK' and source_id=candidate.existing_task and status in ('PENDING','FAILED');
       affected:=affected+1;
     end if;
     continue;
   end if;

   select * into row_data from public.student_progress_tracking where id=candidate.tracking_id for share;
   if not found or not public.lock_live_student(candidate.workspace_id,candidate.student_id,false)
      or not public.student_progress_owner_access(row_data) then continue;end if;
   task_due:=(candidate.due_on+time '09:00') at time zone candidate.business_timezone;
   if candidate.existing_task is null then
     titles:=case candidate.checkpoint
       when 'VISA_FOLLOW_UP' then array['跟进签证办理','Follow up on visa processing']
       when 'VISA_APPOINTMENT' then array['确认签证预约','Confirm visa appointment']
       when 'VISA_EXPIRY' then array['确认签证有效期','Review visa validity']
       when 'ENTRY_FOLLOW_UP' then array['确认学生入学进度','Confirm school entry progress']
       when 'TRANSFER_1' then array['启动转学规划','Start transfer planning']
       when 'TRANSFER_2' then array['确认转学目标及申请','Review transfer target and application']
       when 'TRANSFER_3' then array['确认录取与转学安排','Review admission and transfer arrangements']
       when 'TRANSFER_4' then array['确认实际转学情况','Confirm actual transfer']
       else array['跟进转学进度','Follow up on transfer'] end;
     insert into public.crm_tasks(workspace_id,title_zh,title_en,related_type,related_id,related_label,status,priority,owner_id,due_at,created_by)
      values(candidate.workspace_id,titles[1],titles[2],'STUDENT',candidate.student_id,'','TODO','NORMAL',
        candidate.owner_id,task_due,candidate.owner_id) returning id into task_id;
     insert into public.student_progress_task_links(tracking_id,checkpoint,task_id,scheduled_for)
      values(candidate.tracking_id,candidate.checkpoint,task_id,candidate.due_on);
   else
     -- Serialize with a user completing or removing this task.
     update public.crm_tasks set owner_id=candidate.owner_id,due_at=task_due,updated_at=clock_timestamp(),
        status=case when status='OVERDUE' and task_due>now() then 'TODO' else status end,
        archived_at=case when candidate.suspended and candidate.due_on<=candidate.local_today then null else archived_at end
      where id=candidate.existing_task and status<>'DONE' and (archived_at is null or candidate.suspended)
      returning id into task_id;
     if not found then continue;end if;
     update public.student_progress_task_links set scheduled_for=candidate.due_on,
       suspended=candidate.suspended and candidate.due_on>candidate.local_today
      where tracking_id=candidate.tracking_id and checkpoint=candidate.checkpoint;
   end if;
   update public.reminders set status='CANCELLED' where source_type='TASK' and source_id=task_id and status in ('PENDING','FAILED');
   if not (coalesce(candidate.suspended,false) and candidate.due_on>candidate.local_today) then
     insert into public.reminders(workspace_id,recipient_id,source_type,source_id,reminder_type,scheduled_at)
      values(candidate.workspace_id,candidate.owner_id,'TASK',task_id,'DUE',task_due)
      on conflict(recipient_id,source_type,source_id,reminder_type,scheduled_at) do update set status='PENDING',attempts=0,last_error=null
      where reminders.status='CANCELLED';
   end if;
   affected:=affected+1;
 end loop;
 return affected;
end $$;
revoke all on function public.process_student_progress_reminders(integer) from public,crm_app,crm_system;
grant execute on function public.process_student_progress_reminders(integer) to crm_worker;

-- Quiesce unfinished tasks immediately when a subject becomes unavailable.
-- Restoration lets the next worker run reassess current facts and assignment.
create function public.suspend_student_progress_tasks(ws uuid, subject uuid, enrollment uuid) returns void
language sql security definer set search_path=public as $$
 with paused as (
  update public.crm_tasks task set archived_at=clock_timestamp()
   from public.student_progress_task_links l join public.student_progress_tracking t on t.id=l.tracking_id
   join public.student_enrollments e on e.id=t.enrollment_id and e.workspace_id=t.workspace_id
   where l.task_id=task.id and t.workspace_id=ws and task.archived_at is null and task.status<>'DONE'
    and (e.student_id=subject or e.id=enrollment)
   returning task.id
 ), marked as (
  update public.student_progress_task_links set suspended=true where task_id in(select id from paused)
 )
 update public.reminders set status='CANCELLED'
  where source_type='TASK' and source_id in(select id from paused) and status in ('PENDING','FAILED')
$$;
revoke all on function public.suspend_student_progress_tasks(uuid,uuid,uuid) from public,crm_app,crm_system,crm_worker;

create function public.suspend_tracking_after_archive() returns trigger
language plpgsql security definer set search_path=public as $$
declare subject uuid;
begin
 if tg_table_name='contacts' then
   if public.contact_identity_is_live(old) and not public.contact_identity_is_live(new) then
     for subject in select s.id from public.students s where s.workspace_id=new.workspace_id and s.person_id=new.id
     loop perform public.suspend_student_progress_tasks(new.workspace_id,subject,null);end loop;
   end if;
 elsif tg_table_name='students' then
   if public.student_identity_is_live(old) and not public.student_identity_is_live(new)
   then perform public.suspend_student_progress_tasks(new.workspace_id,new.id,null);end if;
 elsif new.archived_at is not null and old.archived_at is null then
   perform public.suspend_student_progress_tasks(new.workspace_id,null,new.id);
 end if;
 return new;
end $$;
revoke all on function public.suspend_tracking_after_archive() from public,crm_app,crm_system,crm_worker;
create trigger student_progress_contact_archive after update of archived_at,do_not_contact_reason on public.contacts
 for each row execute function public.suspend_tracking_after_archive();
create trigger student_progress_student_archive after update of archived_at,identity_revoked_at,status on public.students
 for each row execute function public.suspend_tracking_after_archive();
create trigger student_progress_enrollment_archive after update of archived_at on public.student_enrollments
 for each row execute function public.suspend_tracking_after_archive();

create function public.cleanup_student_progress() returns trigger language plpgsql security definer set search_path=public as $$
begin
 delete from public.reminders where source_type='TASK' and source_id in
   (select task_id from public.student_progress_task_links where tracking_id=old.id);
 delete from public.user_notifications where source_type='TASK' and source_id in
   (select task_id from public.student_progress_task_links where tracking_id=old.id);
 delete from public.crm_tasks where id in (select task_id from public.student_progress_task_links where tracking_id=old.id);
 delete from public.mutation_receipts where workspace_id=old.workspace_id and operation='STUDENT_PROGRESS_SAVE'
   and result->'item'->>'id'=old.id::text;
 return old;
end $$;
revoke all on function public.cleanup_student_progress() from public,crm_app,crm_system,crm_worker;
create trigger cleanup_student_progress before delete on public.student_progress_tracking
 for each row execute function public.cleanup_student_progress();
