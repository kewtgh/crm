-- A repeated per-record access check must probe the student's own person
-- before checking workspace equality, including with cold statistics.
CREATE OR REPLACE FUNCTION public.education_business_student_access(subject uuid, edit boolean DEFAULT false)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app_auth', 'extensions'
AS $function$
  select exists(select 1 from public.students s join lateral (
      select x.id,x.workspace_id from public.contacts x where x.id=s.person_id offset 0
    ) c on c.workspace_id=s.workspace_id
    where s.id=subject and s.workspace_id=public.current_workspace_id() and public.student_identity_is_live(s)
      and public.contact_record_access(c.id,false)
      and (not edit or public.current_crm_role() in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER','SALES_SPECIALIST','SALES_SUPPORT','OPERATIONS_MANAGER','OPERATIONS_SPECIALIST','ACADEMIC_SPECIALIST')));
$function$;

-- Three invoker views share the same enrollment / pupil / contact path.
-- Avoid scanning all pupils for each progress or assessment row before
-- statistics are available. Keep workspace matches outside the keyed probes.
do $migration$
declare
  target regclass;
  definition text;
  student_join constant text := 'JOIN students s ON (((s.id = e.student_id) AND (s.workspace_id = e.workspace_id)))';
  student_key constant text := 'JOIN LATERAL (
    SELECT x.id,x.person_id,x.student_number,x.workspace_id FROM public.students x WHERE x.id = e.student_id OFFSET 0
  ) s ON (s.workspace_id = e.workspace_id)';
  contact_join text;
  alias_name text;
begin
  perform set_config('search_path','pg_catalog,public',true);
  foreach target in array array['public.student_enrollment_records'::regclass,
    'public.student_application_records'::regclass,'public.student_success_records'::regclass]
  loop
    definition := pg_get_viewdef(target,false);
    alias_name := case when target='public.student_enrollment_records'::regclass then 'c' else 'p' end;
    contact_join := format('JOIN contacts %s ON (((%s.id = s.person_id) AND ',alias_name,alias_name);
    if cardinality(string_to_array(definition,student_join)) <> 2
      or cardinality(string_to_array(definition,contact_join)) <> 2 then
      raise exception 'unexpected education subject join on %',target;
    end if;
    definition := replace(definition,student_join,student_key);
    definition := replace(definition,contact_join,format('JOIN LATERAL (
      SELECT x.id,x.workspace_id,x.name_zh,x.name_en FROM public.contacts x WHERE x.id = s.person_id OFFSET 0
    ) %s ON ((s.person_id = %s.id AND ',alias_name,alias_name));
    execute format('create or replace view public.%s with (security_invoker=true) as %s',target,definition);
  end loop;
end $migration$;
