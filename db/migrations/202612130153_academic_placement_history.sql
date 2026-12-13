alter table public.student_academic_records
  add column revision integer not null default 1 check (revision > 0),
  drop constraint student_academic_records_status_check,
  add constraint student_academic_records_status_check
    check (status in ('PLANNED', 'CURRENT', 'COMPLETED', 'ON_LEAVE', 'WITHDRAWN', 'TRANSFERRED', 'GRADUATED', 'CANCELLED')),
  add constraint student_academic_records_end_date_check
    check (status not in ('ON_LEAVE', 'WITHDRAWN', 'TRANSFERRED', 'GRADUATED') or valid_to is not null);

revoke update, delete on public.student_academic_records from crm_app;
create policy academic_placement_create_boundary on public.student_academic_records as restrictive for insert to crm_app
  with check (public.education_business_student_access(student_id, true)
    and (school_id is null or exists(select 1 from public.organizations o
      where o.id = student_academic_records.school_id and o.workspace_id = student_academic_records.workspace_id and o.archived_at is null)));

create function public.revise_student_academic_placement() returns trigger
language plpgsql set search_path = public as $$
begin
  new.revision := old.revision + 1;
  return new;
end $$;
revoke all on function public.revise_student_academic_placement() from public;
create trigger revise_student_academic_placement before update on public.student_academic_records
for each row execute function public.revise_student_academic_placement();

create function public.save_student_academic_placement(
  target_student uuid, record_id uuid, expected_revision integer, data jsonb, change_reason text, p_request_key text
) returns jsonb
language plpgsql security definer set search_path = public, app_auth, extensions as $$
declare
  ws uuid := public.current_workspace_id(); actor uuid := app_auth.current_user_id();
  prior public.student_academic_records; proposed public.student_academic_records;
  receipt public.mutation_receipts; fingerprint text;
  result jsonb;
begin
  if actor is null or not public.is_workspace_member(ws)
    or not public.education_business_student_access(target_student, true)
    or not public.lock_live_student(ws, target_student, true)
  then raise exception 'STUDENT_NOT_FOUND'; end if;
  if record_id is null or expected_revision < 1
    or (expected_revision is not null and length(coalesce(trim(change_reason), '')) not between 5 and 300)
    or (expected_revision is null and change_reason is not null)
    or length(coalesce(p_request_key, '')) not between 8 and 120 or jsonb_typeof(data) is distinct from 'object'
    or not data ?& array['curriculum','grade','academic_year','valid_from','valid_to','status']
    or exists(select 1 from jsonb_object_keys(data) as field where field not in ('school_id','curriculum','grade','academic_year','valid_from','valid_to','status'))
  then raise exception 'ACADEMIC_PLACEMENT_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended(ws::text || ':' || p_request_key, 0));
  select * into prior from public.student_academic_records
  where workspace_id = ws and student_id = target_student and id = record_id and archived_at is null for update;
  if not found and expected_revision is not null then raise exception 'ACADEMIC_PLACEMENT_NOT_FOUND'; end if;

  fingerprint := encode(extensions.digest(jsonb_build_array(target_student, record_id, expected_revision, data, trim(change_reason))::text, 'sha256'), 'hex');
  select * into receipt from public.mutation_receipts where workspace_id = ws and request_key = p_request_key;
  if found then
    if receipt.operation <> 'ACADEMIC_PLACEMENT_SAVE' or receipt.created_by is distinct from actor
       or receipt.result->>'fingerprint' is distinct from fingerprint then raise exception 'RECORD_CONFLICT'; end if;
    if prior.id is null then raise exception 'ACADEMIC_PLACEMENT_NOT_FOUND'; end if;
    return receipt.result->'item';
  end if;
  if prior.revision is distinct from expected_revision then raise exception 'RECORD_CONFLICT'; end if;

  proposed := jsonb_populate_record(prior, data);
  if coalesce(length(trim(proposed.curriculum)),0) not between 1 and 120
    or coalesce(length(trim(proposed.grade)),0) not between 1 and 40
    or coalesce(length(trim(proposed.academic_year)),0) not between 4 and 20
    or proposed.valid_from is null or not isfinite(proposed.valid_from)
    or (proposed.valid_to is not null and (not isfinite(proposed.valid_to) or proposed.valid_to < proposed.valid_from))
    or proposed.status is null or proposed.status not in ('PLANNED','CURRENT','COMPLETED','ON_LEAVE','WITHDRAWN','TRANSFERRED','GRADUATED','CANCELLED')
    or (proposed.status in ('ON_LEAVE','WITHDRAWN','TRANSFERRED','GRADUATED') and proposed.valid_to is null)
  then raise exception 'ACADEMIC_PLACEMENT_INVALID'; end if;
  if proposed.school_id is distinct from prior.school_id and proposed.school_id is not null then
    perform 1 from public.organizations
    where workspace_id = ws and id = proposed.school_id and archived_at is null
      and public.customer_subject_access('ORGANIZATION', id, false) for share;
    if not found then raise exception 'RELATED_RECORD_UNAVAILABLE'; end if;
  end if;

  if prior.id is null then
    insert into public.student_academic_records(id, workspace_id, student_id, school_id, curriculum, grade, academic_year,
      valid_from, valid_to, status, created_by)
    values(record_id, ws, target_student, proposed.school_id, trim(proposed.curriculum), trim(proposed.grade), trim(proposed.academic_year),
      proposed.valid_from, proposed.valid_to, proposed.status, actor)
    on conflict (id) do nothing returning * into proposed;
    if not found then raise exception 'RECORD_CONFLICT'; end if;
  else
    update public.student_academic_records set school_id = proposed.school_id, curriculum = trim(proposed.curriculum),
      grade = trim(proposed.grade), academic_year = trim(proposed.academic_year), valid_from = proposed.valid_from,
      valid_to = proposed.valid_to, status = proposed.status
    where id = record_id and workspace_id = ws returning * into proposed;
  end if;
  insert into public.audit_events(workspace_id, actor_id, action, entity_type, entity_id, before_data, after_data)
  values(ws, actor, case when prior.id is null then 'ACADEMIC_PLACEMENT_CREATED' else 'ACADEMIC_PLACEMENT_UPDATED' end, 'ACADEMIC_RECORD', record_id,
    to_jsonb(prior) - array['created_by','created_at','workspace_id','archived_at'],
    (to_jsonb(proposed) - array['created_by','created_at','workspace_id','archived_at']) || jsonb_build_object('changeReference', trim(change_reason)));
  result := jsonb_build_object('id', proposed.id, 'revision', proposed.revision);
  insert into public.mutation_receipts(workspace_id, request_key, operation, result, created_by)
  values(ws, p_request_key, 'ACADEMIC_PLACEMENT_SAVE', jsonb_build_object('fingerprint', fingerprint, 'item', result), actor);
  return result;
end $$;
revoke all on function public.save_student_academic_placement(uuid,uuid,integer,jsonb,text,text) from public;
grant execute on function public.save_student_academic_placement(uuid,uuid,integer,jsonb,text,text) to crm_app;

create or replace function public.apply_student_progression_internal(target_workspace uuid,target_batch uuid,p_idempotency_key text)
returns public.progression_batches language plpgsql security definer set search_path=public,app_auth,extensions
as $$
declare
  result public.progression_batches;
  item public.progression_batch_items;
  academic public.student_academic_records;
  source_placements uuid[];
  failed_count integer:=0;
begin
  if nullif(trim(p_idempotency_key),'') is null then raise exception 'progression_idempotency_required'; end if;
  select * into result from public.progression_batches
    where id=target_batch and workspace_id=target_workspace for update;
  if not found then raise exception 'progression_not_found'; end if;
  if result.status in ('APPLIED','PARTIAL_FAILED') then return result; end if;
  if result.status<>'PREVIEWED' then raise exception 'progression_not_ready'; end if;
  if result.apply_idempotency_key is not null and result.apply_idempotency_key<>trim(p_idempotency_key) then
    raise exception 'progression_apply_in_progress';
  end if;
  update public.progression_batches set apply_idempotency_key=trim(p_idempotency_key)
  where id=result.id;

  for item in
    select * from public.progression_batch_items
    where batch_id=result.id and status='PENDING' order by id for update
  loop
    perform 1 from public.students where id=item.student_id and workspace_id=result.workspace_id for update;
    if not public.lock_live_student(result.workspace_id,item.student_id,result.execution_source='MANUAL') then
      update public.progression_batch_items
      set status=case when item.selected then 'FAILED' else 'SKIPPED' end,error_code='STUDENT_UNAVAILABLE'
      where id=item.id;
      continue;
    end if;
    if not item.selected then continue;end if;
    if item.action='HOLD' then
      update public.progression_batch_items set status='SKIPPED',error_code='MANUAL_HOLD'
      where id=item.id;
      continue;
    end if;
    if not exists(
      select 1 from public.students
      where id=item.student_id and workspace_id=result.workspace_id
        and academic_year=result.from_academic_year
        and updated_at=item.student_updated_at and status='ACTIVE'
    ) then
      failed_count:=failed_count+1;
      update public.progression_batch_items
      set status='FAILED',error_code='STUDENT_VERSION_CONFLICT'
      where id=item.id;
      continue;
    end if;

    -- Student grade progression carries a single, eligible placement forward.
    -- A valid parallel placement has its own history and continuity.
    select array(
      select id from public.student_academic_records
      where workspace_id=result.workspace_id and student_id=item.student_id
        and archived_at is null and status='CURRENT' and academic_year=result.from_academic_year
        and grade=item.from_grade and valid_from<=current_date
      order by id for update
    ) into source_placements;

    if cardinality(source_placements)=1 then
      select * into academic from public.student_academic_records where id=source_placements[1];
      update public.student_academic_records
      set status='COMPLETED',valid_to=coalesce(valid_to,current_date)
      where id=academic.id;
    else
      academic:=null;
    end if;

    if cardinality(source_placements)<=1 then
      insert into public.student_academic_records(
        workspace_id,student_id,school_id,curriculum,grade,academic_year,
        valid_from,valid_to,status,created_by,progression_batch_id
      ) values(
        result.workspace_id,item.student_id,academic.school_id,coalesce(academic.curriculum,'UNSPECIFIED'),
        case when item.action='GRADUATE' then item.from_grade else item.to_grade end,
        result.to_academic_year,current_date,
        case when item.action='GRADUATE' then current_date else null end,
        case when item.action='GRADUATE' then 'COMPLETED' else 'CURRENT' end,
        app_auth.current_user_id(),result.id
      );
    end if;
    update public.students set
      current_grade=case when item.action='GRADUATE' then current_grade else item.to_grade end,
      academic_year=result.to_academic_year,
      status=case when item.action='GRADUATE' then 'ALUMNI' else status end,
      updated_at=now()
    where id=item.student_id and workspace_id=result.workspace_id;
    update public.progression_batch_items set status='APPLIED',error_code=case when cardinality(source_placements)>1 then 'PARALLEL_PLACEMENTS_PRESERVED' end
    where id=item.id;
  end loop;

  update public.progression_batch_items set status=case when error_code='GRADE_MAPPING_REQUIRED' then 'FAILED' else 'SKIPPED' end
  where batch_id=result.id and status='PENDING';
  select count(*) into failed_count from public.progression_batch_items where batch_id=result.id and status='FAILED';
  update public.progression_batches set
    status=case when failed_count>0 then 'PARTIAL_FAILED' else 'APPLIED' end,
    applied_at=now()
  where id=result.id returning * into result;
  return result;
end;
$$;


create or replace view public.student_lifecycle_events with (security_invoker = true) as
select a.student_id, a.id as source_id, a.id as record_id, 'PLACEMENT'::text as event_kind,
       a.valid_from as event_on, o.name_zh, o.name_en,
       case when a.status = 'CURRENT' then a.status else null end as fact_status
from public.student_academic_records a
left join public.organizations o on (o.workspace_id, o.id) = (a.workspace_id, a.school_id) and o.archived_at is null
where a.status in ('CURRENT', 'COMPLETED', 'ON_LEAVE', 'WITHDRAWN', 'TRANSFERRED', 'GRADUATED') and a.valid_from <= current_date
union all
select a.student_id, a.id, a.id, 'PLACEMENT_ENDED', a.valid_to, o.name_zh, o.name_en, a.status
from public.student_academic_records a
left join public.organizations o on (o.workspace_id, o.id) = (a.workspace_id, a.school_id) and o.archived_at is null
where a.status in ('COMPLETED', 'ON_LEAVE', 'WITHDRAWN', 'TRANSFERRED', 'GRADUATED') and a.valid_to <= current_date
union all
select e.student_id, e.id, e.id, event.kind, event.date::date, e.product_name_zh, e.product_name_en, null::text
from public.student_enrollment_records e
cross join lateral (values
  ('ENROLLMENT_STARTED', e.enrolled_at), ('ENROLLMENT_COMPLETED', e.completed_at), ('ENROLLMENT_WITHDRAWN', e.withdrawn_at)
) as event(kind, date)
where event.date is not null
union all
select a.student_id, a.id, a.id, event.kind, event.date::date, a.target_name_zh, a.target_name_en, event.status
from public.student_application_records a
cross join lateral (values
  ('APPLICATION_SUBMITTED', a.submitted_at, null::text),
  ('APPLICATION_DECIDED', case when a.decision is not null then a.decision_at end, a.decision),
  ('APPLICATION_WITHDRAWN', a.withdrawn_at, null::text)
) as event(kind, date, status)
where event.date is not null
union all
select p.student_id, p.id, p.id, event.kind, event.date, p.school_name_zh, p.school_name_en, event.status
from public.student_progress_records p
cross join lateral (values
  ('VISA_REVIEWED', case when p.kind = 'VISA' and p.confirmed_result_revision = p.result_revision
      and p.visa_result is not null then p.confirmed_at::date end, p.visa_result),
  ('VISA_ISSUED', case when p.kind = 'VISA' and p.confirmed_result_revision = p.result_revision
      and p.visa_result = 'APPROVED' then p.issued_on end, null::text),
  ('ENTRY_CONFIRMED', case when p.kind = 'MATRICULATION' and p.status = 'CONFIRMED'
      and p.confirmed_at is not null then p.actual_on end, null::text),
  ('TRANSFER_COMPLETED', case when p.kind = 'TRANSFER' and p.progress_status = 'COMPLETED'
      then p.destination_actual_on end, null::text)
) as event(kind, date, status)
where event.date is not null
union all
select c.student_id, o.id, c.id, 'SUPPORT_OUTCOME', o.occurred_on, c.product_name_zh, c.product_name_en, o.result
from public.student_success_outcomes o
join public.student_success_records c on (c.workspace_id, c.id) = (o.workspace_id, o.case_id)
where o.record_status = 'RECORDED';
