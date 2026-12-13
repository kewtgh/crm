-- Cold statistics can reverse the case-to-enrollment join and run the
-- case RLS policy for every enrollment in the workspace. Probe just the
-- referenced enrollment, preserving both invoker policies and tenant match.
do $migration$
declare
  target constant regclass := 'public.student_success_records'::regclass;
  definition text;
  enrollment_join constant text := 'JOIN student_enrollments e ON (((e.id = c.enrollment_id) AND (e.workspace_id = c.workspace_id)))';
  enrollment_key constant text := 'JOIN LATERAL (
    SELECT x.id,x.student_id,x.cohort_id,x.status,x.owner_id,x.workspace_id
    FROM public.student_enrollments x WHERE x.id = c.enrollment_id OFFSET 0
  ) e ON (e.workspace_id = c.workspace_id)';
begin
  perform set_config('search_path','pg_catalog,public',true);
  definition := pg_get_viewdef(target,false);
  if cardinality(string_to_array(definition,enrollment_join)) <> 2 then
    raise exception 'unexpected service enrollment join on %',target;
  end if;
  execute format('create or replace view public.%s with (security_invoker=true) as %s',
    target,replace(definition,enrollment_join,enrollment_key));
end $migration$;
