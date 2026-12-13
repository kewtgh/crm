-- A fresh bulk load can leave a one-row estimate on the workspace index.
-- Keep the unique ID lookup correlated even before autovacuum has analyzed
-- the new rows. OFFSET 0 preserves that boundary under SQL inlining.
-- The invoker still needs the same workspace match and all existing RLS.
CREATE OR REPLACE FUNCTION public.list_student_family_page(search_query text, page_number integer, page_size integer, status_filter text, grade_filter text, year_filter text)
 RETURNS TABLE(id uuid, person_id uuid, student_number text, current_grade text, academic_year text, status text, updated_at timestamp with time zone, name_zh text, name_en text, household_name_zh text, household_name_en text, total_count bigint, family_members jsonb)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'app_auth', 'extensions'
AS $function$
 with visible as (
 select s.*,c.name_zh,c.name_en,h.name_zh household_name_zh,h.name_en household_name_en,
 coalesce((select jsonb_agg(jsonb_build_object('contactId',f.contact_id,'relationship',f.relationship,'nameZh',p.name_zh,'nameEn',p.name_en) order by f.contact_id)
 from (
 select g.guardian_contact_id contact_id,g.relationship_type relationship from public.student_guardian_relationships g where g.student_id=s.id and g.workspace_id=s.workspace_id
 union all
 select m.contact_id,m.member_role from public.household_members m where m.household_id=s.household_id and m.workspace_id=s.workspace_id and m.contact_id<>s.person_id
 and not exists(select 1 from public.student_guardian_relationships g where g.student_id=s.id and g.workspace_id=s.workspace_id and g.guardian_contact_id=m.contact_id)
 ) f join lateral (
   select a.workspace_id,a.name_zh,a.name_en from public.contacts a where a.id=f.contact_id offset 0
 ) p on p.workspace_id=s.workspace_id),'[]'::jsonb) family_members
 from public.students s join lateral (
   select a.workspace_id,a.name_zh,a.name_en from public.contacts a where a.id=s.person_id offset 0
 ) c on c.workspace_id=s.workspace_id
 left join lateral (
   select a.workspace_id,a.name_zh,a.name_en from public.households a where a.id=s.household_id offset 0
 ) h on h.workspace_id=s.workspace_id
 where s.archived_at is null and s.workspace_id=public.current_workspace_id() and (nullif(grade_filter,'') is null or s.current_grade=grade_filter) and (nullif(year_filter,'') is null or s.academic_year=year_filter) and (coalesce(status_filter,'all')='all' or s.status=status_filter)
 ),matched as (select * from visible v where nullif(trim(search_query),'') is null
 or strpos(lower(v.name_zh),lower(trim(search_query)))>0 or strpos(lower(v.name_en),lower(trim(search_query)))>0
 or strpos(lower(coalesce(v.student_number,'')),lower(trim(search_query)))>0
 or exists(select 1 from jsonb_array_elements(v.family_members) f where strpos(lower(f->>'nameZh'),lower(trim(search_query)))>0 or strpos(lower(f->>'nameEn'),lower(trim(search_query)))>0))
 select m.id,m.person_id,m.student_number,m.current_grade,m.academic_year,m.status,m.updated_at,m.name_zh,m.name_en,m.household_name_zh,m.household_name_en,count(*) over(),m.family_members
 from matched m order by m.updated_at desc,m.id limit least(greatest(page_size,1),50) offset (greatest(page_number,1)-1)*least(greatest(page_size,1),50);
$function$;
