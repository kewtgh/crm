-- Keep the Action Center pupil lookup bounded on the first request after a
-- bulk import, before the statistics reflect the new tenant cardinality.
do $migration$
declare
  target regprocedure := 'public.student_lifecycle_actions(jsonb)'::regprocedure;
  source text := pg_get_functiondef(target);
  prior constant text := $old$join public.contacts c on c.id=s.person_id and c.workspace_id=s.workspace_id and c.archived_at is null$old$;
  replacement constant text := $new$join lateral (
    select x.* from public.contacts x where x.id=s.person_id offset 0
  ) c on c.workspace_id=s.workspace_id and c.archived_at is null$new$;
begin
  if cardinality(string_to_array(source,prior)) <> 2 then
    raise exception 'unexpected student lifecycle directory join';
  end if;
  execute replace(source,prior,replacement);
end $migration$;
