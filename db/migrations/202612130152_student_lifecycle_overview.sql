-- Assemble a student's live view from canonical records. Both views run with the
-- caller's existing RLS and intentionally omit narratives and evidence references.
create view public.student_lifecycle_events with (security_invoker = true) as
select a.student_id, a.id as source_id, a.id as record_id, 'PLACEMENT'::text as event_kind,
       a.valid_from as event_on, o.name_zh, o.name_en, a.status as fact_status
from public.student_academic_records a
left join public.organizations o on (o.workspace_id, o.id) = (a.workspace_id, a.school_id) and o.archived_at is null
where a.status in ('CURRENT', 'COMPLETED') and a.valid_from <= current_date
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

create view public.student_lifecycle_followups with (security_invoker = true) as
select a.student_id, a.id as source_id, 'APPLICATION_DEADLINE'::text as work_kind,
       a.deadline_on as due_on, a.target_name_zh as name_zh, a.target_name_en as name_en,
       a.owner_name_zh, a.owner_name_en
from public.student_application_records a
where a.status in ('DRAFT', 'PREPARING') and a.deadline_on is not null
union all
select p.student_id, p.id, case
         when p.kind = 'VISA' and p.visa_attention then 'VISA_REVIEW'
         when p.kind = 'VISA' then 'VISA_FOLLOWUP'
         when p.kind = 'MATRICULATION' then 'ENTRY_FOLLOWUP'
         else 'TRANSFER_FOLLOWUP' end,
       due.date, p.school_name_zh, p.school_name_en, p.owner_name_zh, p.owner_name_en
from public.student_progress_records p
cross join lateral (values (case when p.kind = 'TRANSFER' and p.provisional then p.follow_up_on else p.next_on end)) as due(date)
where (p.open_for_follow_up and due.date is not null) or (p.kind = 'VISA' and p.status <> 'CANCELLED' and p.visa_attention)
union all
select c.student_id, c.id, 'SUPPORT_REVIEW', c.next_review_on,
       c.product_name_zh, c.product_name_en, c.owner_name_zh, c.owner_name_en
from public.student_success_records c
where c.status = 'ACTIVE' and c.next_review_on is not null;

revoke all on public.student_lifecycle_events, public.student_lifecycle_followups from public;
grant select on public.student_lifecycle_events, public.student_lifecycle_followups to crm_app;
