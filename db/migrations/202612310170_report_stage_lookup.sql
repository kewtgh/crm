-- Source stages are PK lookups. A correlated NOT EXISTS inside the OR could build
-- a hashed subplan checking enrollment access across every row for this student.
-- Missing, mismatched or inaccessible stages still fail the entire visibility check.
create or replace function public.report_visible(r public.student_reports) returns boolean
language sql stable security definer set search_path=pg_catalog,public as $$
 select r.workspace_id=public.current_workspace_id() and public.ai_actor_role(r.workspace_id) is not null
 and public.staff_role_table_access('students',false) and public.education_business_student_access(r.student_id,true)
 and (r.enrollment_id is null or exists(select 1 from public.student_enrollments e where e.id=r.enrollment_id
  and e.student_id=r.student_id and public.student_enrollment_access(to_jsonb(e),false)))
 and (r.case_id is null or public.student_success_parent_access(r.case_id,false))
 and not exists(select 1 from jsonb_to_recordset(r.sources) as s(id uuid,kind text,stage uuid,"caseId" uuid)
  where (s.stage is not null and not coalesce((
    select public.student_enrollment_access(to_jsonb(e),false)
    from public.student_enrollments e where e.id=s.stage and e.student_id=r.student_id
  ),false))
    or (s."caseId" is not null and not public.student_success_parent_access(s."caseId",false))
    or (s.kind='APPLICATION' and not exists(select 1 from public.student_applications a where a.id=s.id
      and public.student_application_access(to_jsonb(a),false)))
    or (s.kind in ('VISA','TRANSFER','MATRICULATION') and not exists(select 1 from public.student_progress_tracking j
      where j.id=s.id and public.student_progress_access(j,false))))
$$;
