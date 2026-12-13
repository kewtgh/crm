-- 129 introduced education staff, but missed the old inline role checks
-- on milestones. Keep the enrollment, application, owner and revision guards.
do $migration$
declare
  target regprocedure;
  source text;
  old_check constant text := $old$public.current_crm_role() not in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER','SALES_SPECIALIST','SALES_SUPPORT')$old$;
  new_check constant text := $new$public.staff_role_table_access('admission_milestones',true) is not true$new$;
begin
  foreach target in array array[
    'public.admission_milestone_access(jsonb,boolean)'::regprocedure,
    'public.save_admission_milestone(uuid,integer,jsonb,text,text)'::regprocedure
  ] loop
    source := pg_get_functiondef(target);
    if cardinality(string_to_array(source,old_check)) <> 2 then
      raise exception 'unexpected milestone access contract for %',target;
    end if;
    execute replace(source,old_check,new_check);
  end loop;
end $migration$;
