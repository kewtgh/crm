-- Each row is a signed-in staff revision of one sitting. Neither a pathway
-- intention nor an admissions checkpoint is evidence of an exam result.
create table public.student_assessment_versions (
  workspace_id uuid not null, student_id uuid not null, id uuid not null, revision integer not null check (revision > 0),
  series_id uuid not null, enrollment_id uuid, placement_id uuid references public.student_academic_records(id) on delete set null,
  kind text not null check (kind in ('SCHOOL','SUBJECT','GPA','LANGUAGE','STANDARDIZED','ENTRANCE','PERIODIC','OTHER')),
  name text not null, edition text not null, dimension text not null, scale text not null,
  assessed_on date not null check (isfinite(assessed_on)), academic_year text, term text,
  state text not null check (state in ('PLANNED','ABSENT','UNKNOWN','REPORTED','CONFIRMED','VOID')),
  scores jsonb not null, comparison_key text not null,
  source text not null check (source in ('SCHOOL','EXAM','TEACHER','ADVISER','STUDENT','PARENT','OTHER')),
  evidence text, notes text, change_reference text,
  recorded_by uuid not null references app_auth.accounts(id), recorded_at timestamptz not null default clock_timestamp(),
  confirmed_at timestamptz,
  primary key (workspace_id,id,revision),
  foreign key (workspace_id,student_id) references public.students(workspace_id,id) on delete cascade,
  foreign key (workspace_id,enrollment_id) references public.student_enrollments(workspace_id,id) on delete cascade,
  check ((state='CONFIRMED') = (confirmed_at is not null)),
  check (state <> 'CONFIRMED' or (evidence is not null and source in ('SCHOOL','EXAM','TEACHER','OTHER'))),
  check ((revision=1) = (change_reference is null))
);
create index student_assessment_dates on public.student_assessment_versions(workspace_id,student_id,assessed_on desc,id);
create index student_assessment_comparison on public.student_assessment_versions(workspace_id,student_id,comparison_key,assessed_on);
create index student_assessment_enrollment on public.student_assessment_versions(workspace_id,enrollment_id) where enrollment_id is not null;

-- Goal, owner, plan, due date and outcome stay on their original Success records.
create table public.student_goal_measures (
  workspace_id uuid not null, case_id uuid not null, goal_id uuid not null, revision integer not null check (revision>0),
  assessment_id uuid not null, assessment_revision integer not null, target_value numeric,
  primary key (workspace_id,goal_id),
  foreign key (workspace_id,case_id,goal_id) references public.student_success_goals(workspace_id,case_id,id) on delete cascade,
  foreign key (workspace_id,assessment_id,assessment_revision) references public.student_assessment_versions(workspace_id,id,revision) on delete cascade
);
-- Annotate a real academic Check-in with provenance. No duplicate narratives or judgments.
create table public.student_learning_reviews (
  workspace_id uuid not null, case_id uuid not null, checkin_id uuid not null, goal_id uuid,
  assessment_id uuid, assessment_revision integer, task_link_id uuid,
  source text not null check (source in ('SCHOOL','TEACHER','ADVISER','STUDENT','PARENT','OTHER')),
  review_kind text not null check (review_kind in ('FEEDBACK','REVIEW')),
  primary key (workspace_id,checkin_id),
  foreign key (workspace_id,case_id,checkin_id) references public.student_success_checkins(workspace_id,case_id,id) on delete cascade,
  foreign key (workspace_id,case_id,goal_id) references public.student_success_goals(workspace_id,case_id,id) on delete set null(goal_id),
  foreign key (workspace_id,assessment_id,assessment_revision) references public.student_assessment_versions(workspace_id,id,revision)
    on delete set null(assessment_id,assessment_revision),
  check ((assessment_id is null)=(assessment_revision is null))
);

alter table public.student_assessment_versions enable row level security;
create policy assessment_read on public.student_assessment_versions for select to crm_app using (
  workspace_id=public.current_workspace_id() and public.is_workspace_member(workspace_id)
  and public.current_crm_role() in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER','SALES_SPECIALIST','SALES_SUPPORT',
    'OPERATIONS_MANAGER','OPERATIONS_SPECIALIST','ACADEMIC_SPECIALIST','CUSTOMER_SUCCESS_SPECIALIST')
  and public.education_business_student_access(student_id,false)
  and (enrollment_id is null or exists(select 1 from public.student_enrollments e
    where e.workspace_id=student_assessment_versions.workspace_id and e.id=student_assessment_versions.enrollment_id
      and e.student_id=student_assessment_versions.student_id and e.archived_at is null))
);
alter table public.student_goal_measures enable row level security;
alter table public.student_learning_reviews enable row level security;
create policy measure_read on public.student_goal_measures for select to crm_app using
  (workspace_id=public.current_workspace_id() and public.student_success_parent_access(case_id,false)
   and exists(select 1 from public.student_assessment_versions a where a.workspace_id=student_goal_measures.workspace_id
     and a.id=student_goal_measures.assessment_id and a.revision=student_goal_measures.assessment_revision));
create policy review_read on public.student_learning_reviews for select to crm_app using
  (workspace_id=public.current_workspace_id() and public.student_success_parent_access(case_id,false));
revoke all on public.student_assessment_versions, public.student_goal_measures, public.student_learning_reviews from public,crm_app,crm_worker,crm_system;
grant select on public.student_assessment_versions, public.student_goal_measures, public.student_learning_reviews to crm_app;

-- Values are kept as decimal strings or original labels. The first dimension
-- is the overall result. Additional parts may have independent scoring rules.
create function public.validate_assessment_scores(scores jsonb, state text) returns jsonb
language plpgsql immutable set search_path=public as $$
declare part jsonb; used text[]:='{}'; rules jsonb:='[]'; number_pattern constant text:='^-?(0|[1-9][0-9]{0,7})([.][0-9]{1,4})?$';
begin
  if jsonb_typeof(scores) is distinct from 'array' or jsonb_array_length(scores) not between 1 and 21
    or octet_length(scores::text)>32000 then raise exception 'ACADEMIC_INVALID'; end if;
  for part in select value from jsonb_array_elements(scores) loop
    if jsonb_typeof(part) is distinct from 'object' or not part ?& array['label','format','min','max','levels','value']
      or part-array['label','format','min','max','levels','value'] <> '{}'
      or jsonb_typeof(part->'label')<>'string' or length(trim(part->>'label')) not between 1 and 80
      or lower(trim(part->>'label'))=any(used) or coalesce(part->>'format','') not in ('NUMBER','GRADE','TEXT')
      or jsonb_typeof(part->'levels')<>'array'
      or jsonb_typeof(part->'value') not in ('string','null')
      or (part->>'value' is not null and length(trim(part->>'value')) not between 1 and 200)
      or (state in ('REPORTED','CONFIRMED') and cardinality(used)=0 and part->>'value' is null)
      or (state not in ('REPORTED','CONFIRMED') and part->>'value' is not null)
      then raise exception 'ACADEMIC_INVALID'; end if;
    if part->>'format'='NUMBER' then
      if jsonb_typeof(part->'min')<>'string' or jsonb_typeof(part->'max')<>'string'
        or part->>'min' !~ number_pattern or part->>'max' !~ number_pattern or part->>'value' !~ number_pattern
        then raise exception 'ACADEMIC_INVALID'; end if;
      if (part->>'min')::numeric >= (part->>'max')::numeric or
        (part->>'value')::numeric not between (part->>'min')::numeric and (part->>'max')::numeric
        then raise exception 'ACADEMIC_INVALID'; end if;
    elsif part->>'min' is not null or part->>'max' is not null then raise exception 'ACADEMIC_INVALID';
    end if;
    if part->>'format'='GRADE' then
      if jsonb_array_length(part->'levels') not between 2 and 40
        or exists(select 1 from jsonb_array_elements(part->'levels') l where jsonb_typeof(l)<>'string' or length(trim(l#>>'{}')) not between 1 and 40)
        or (select count(distinct trim(l)) from jsonb_array_elements_text(part->'levels') l)<>jsonb_array_length(part->'levels')
        or (part->>'value' is not null and not (part->'levels' ? (part->>'value'))) then raise exception 'ACADEMIC_INVALID'; end if;
    elsif part->'levels'<>'[]' then raise exception 'ACADEMIC_INVALID';
    end if;
    used:=array_append(used,lower(trim(part->>'label')));
    rules:=rules||jsonb_build_array(part-'value');
  end loop;
  return rules;
end $$;
revoke all on function public.validate_assessment_scores(jsonb,text) from public;

create function public.save_student_assessment(target_student uuid,record_id uuid,expected_revision integer,data jsonb,p_request_key text)
returns jsonb language plpgsql security definer set search_path=public,app_auth,extensions as $$
declare
  ws uuid:=public.current_workspace_id(); actor uuid:=app_auth.current_user_id();
  prior public.student_assessment_versions; item public.student_assessment_versions; template public.student_assessment_versions;
  receipt public.mutation_receipts; fingerprint text; rules jsonb; result jsonb;
  fields text[]:=array['enrollment_id','placement_id','kind','name','edition','dimension','scale','assessed_on','academic_year','term',
    'state','scores','source','evidence','notes','change_reference','repeat_id','repeat_revision'];
begin
  if actor is null or not public.is_workspace_member(ws) or not public.education_business_student_access(target_student,true)
    or not public.lock_live_student(ws,target_student,true) then raise exception 'STUDENT_NOT_FOUND'; end if;
  if record_id is null or expected_revision<1 or length(coalesce(p_request_key,'')) not between 8 and 120
    or jsonb_typeof(data) is distinct from 'object' or not data ?& fields or data-fields<>'{}'
    or exists(select 1 from jsonb_each(data) where key not in ('scores','repeat_revision') and jsonb_typeof(value) not in ('string','null'))
    then raise exception 'ACADEMIC_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended(ws::text||':'||p_request_key,0));
  perform pg_advisory_xact_lock(hashtextextended('assessment:'||ws::text||record_id::text,0));
  select * into prior from public.student_assessment_versions where workspace_id=ws and id=record_id order by revision desc limit 1;
  item:=jsonb_populate_record(null::public.student_assessment_versions,data);
  if prior.id is not null and (prior.student_id<>target_student or prior.enrollment_id is distinct from item.enrollment_id)
    then raise exception 'RELATED_RECORD_UNAVAILABLE'; end if;
  if item.enrollment_id is not null then
    perform 1 from public.student_enrollments e where e.workspace_id=ws and e.id=item.enrollment_id
      and e.student_id=target_student and public.student_enrollment_access(to_jsonb(e),true) for share;
    if not found then raise exception 'RELATED_RECORD_UNAVAILABLE'; end if;
  end if;
  fingerprint:=encode(extensions.digest(jsonb_build_array(target_student,record_id,expected_revision,data)::text,'sha256'),'hex');
  select * into receipt from public.mutation_receipts where workspace_id=ws and request_key=p_request_key;
  if found then
    if receipt.operation<>'ACADEMIC_ASSESSMENT' or receipt.created_by is distinct from actor or prior.id is null
      or receipt.result->>'fingerprint' is distinct from fingerprint then raise exception 'RECORD_CONFLICT'; end if;
    return receipt.result->'item';
  end if;
  if prior.revision is distinct from expected_revision then raise exception 'RECORD_CONFLICT'; end if;
  if item.placement_id is not null then
    perform 1 from public.student_academic_records where workspace_id=ws and id=item.placement_id
      and student_id=target_student and archived_at is null and status not in ('PLANNED','CANCELLED') for share;
    if not found then raise exception 'RELATED_RECORD_UNAVAILABLE'; end if;
  end if;
  if coalesce(length(trim(item.name)),0) not between 1 and 120 or coalesce(length(trim(item.edition)),0) not between 1 and 80
    or coalesce(length(trim(item.dimension)),0) not between 1 and 80 or coalesce(length(trim(item.scale)),0) not between 1 and 100
    or item.assessed_on is null or not isfinite(item.assessed_on) or (item.state not in ('PLANNED','VOID') and item.assessed_on>current_date)
    or length(trim(item.term)) not between 1 and 40 or length(trim(item.academic_year)) not between 4 and 20
    or length(trim(item.notes)) not between 1 and 1000 or length(trim(item.evidence)) not between 1 and 200
    or (item.state='CONFIRMED' and (item.evidence is null or item.source not in ('SCHOOL','EXAM','TEACHER','OTHER')))
    or (prior.id is null and (item.change_reference is not null or item.state='VOID'))
    or (prior.id is not null and coalesce(length(trim(item.change_reference)),0) not between 5 and 200)
    or ((data->>'repeat_id' is null)<>(data->>'repeat_revision' is null))
    then raise exception 'ACADEMIC_INVALID'; end if;
  rules:=public.validate_assessment_scores(item.scores,item.state);
  if data->>'repeat_id' is not null then
    if prior.id is not null then raise exception 'ACADEMIC_INVALID'; end if;
    perform pg_advisory_xact_lock(hashtextextended('assessment:'||ws::text||(data->>'repeat_id')::uuid::text,0));
    select * into template from public.student_assessment_versions a
      where a.workspace_id=ws and a.id=(data->>'repeat_id')::uuid and a.student_id=target_student order by a.revision desc limit 1;
    if template.id is null or template.revision<>(data->>'repeat_revision')::integer or template.state='VOID'
      or (template.enrollment_id is not null and not exists(select 1 from public.student_enrollments e
        where e.id=template.enrollment_id and e.workspace_id=ws and public.student_enrollment_access(to_jsonb(e),true)))
      then raise exception 'RELATED_RECORD_UNAVAILABLE'; end if;
  end if;
  item.series_id:=coalesce(prior.series_id,template.series_id,record_id);
  item.comparison_key:=encode(extensions.digest(jsonb_build_array(item.series_id,item.kind,item.name,item.edition,item.dimension,item.scale,rules)::text,'sha256'),'hex');
  if template.id is not null and item.comparison_key<>template.comparison_key then raise exception 'ACADEMIC_SCALE_CHANGED'; end if;
  item.workspace_id:=ws; item.id:=record_id; item.student_id:=target_student; item.revision:=coalesce(expected_revision,0)+1;
  item.recorded_by:=actor; item.recorded_at:=clock_timestamp();
  if item.state='CONFIRMED' then item.confirmed_at:=item.recorded_at; end if;
  insert into public.student_assessment_versions select item.*;
  result:=jsonb_build_object('id',item.id,'revision',item.revision);
  insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data)
    values(ws,actor,'ACADEMIC_ASSESSMENT_SAVED','ACADEMIC_ASSESSMENT',record_id,result);
  insert into public.mutation_receipts(workspace_id,request_key,operation,result,created_by)
    values(ws,p_request_key,'ACADEMIC_ASSESSMENT',jsonb_build_object('fingerprint',fingerprint,'item',result),actor);
  return result;
end $$;
revoke all on function public.save_student_assessment(uuid,uuid,integer,jsonb,text) from public;
grant execute on function public.save_student_assessment(uuid,uuid,integer,jsonb,text) to crm_app;

-- Review is a single commit. The nested commands retain their own validation,
-- audit and privacy cleanup. Only an explicit staff choice creates a CRM Task.
create function public.save_academic_review(target_student uuid, record_id uuid, data jsonb, p_request_key text)
returns jsonb language plpgsql security definer set search_path=public,app_auth,extensions as $$
declare
  ws uuid:=public.current_workspace_id(); actor uuid:=app_auth.current_user_id();
  parent public.student_success_cases; goal public.student_success_goals; exam public.student_assessment_versions;
  measure public.student_goal_measures; receipt public.mutation_receipts; fingerprint text; result jsonb; options jsonb:='{}';
  task_id uuid; link_id uuid; target numeric; due_at timestamptz; occurred timestamptz;
  is_link boolean:=data->>'operation'='link';
  fields text[]:=array['operation','case_id','case_revision','goal_id','goal_revision','assessment_id','assessment_revision'];
begin
  if actor is null or not public.is_workspace_member(ws) or not public.education_business_student_access(target_student,true)
    or not public.lock_live_student(ws,target_student,true) then raise exception 'STUDENT_NOT_FOUND'; end if;
  fields:=fields||case when is_link then array['target_value','measure_revision']
    else array['source','occurred_at','summary','next_steps','next_review_on','task_due_at'] end;
  if record_id is null or length(coalesce(p_request_key,'')) not between 8 and 120 or jsonb_typeof(data) is distinct from 'object'
    or not data ?& fields or data-fields<>'{}' or coalesce(data->>'operation','') not in ('link','REVIEW','FEEDBACK')
    or (data->>'assessment_id' is null)<>(data->>'assessment_revision' is null)
    or (data->>'goal_id' is null)<>(data->>'goal_revision' is null)
    or (is_link and (data->>'goal_id' is distinct from record_id::text or data->>'assessment_id' is null))
    then raise exception 'ACADEMIC_INVALID'; end if;
  perform pg_advisory_xact_lock(hashtextextended(ws::text||':'||p_request_key,0));
  if data->>'assessment_id' is not null then
    perform pg_advisory_xact_lock(hashtextextended('assessment:'||ws::text||(data->>'assessment_id')::uuid::text,0));
    select * into exam from public.student_assessment_versions a where a.workspace_id=ws and a.id=(data->>'assessment_id')::uuid
      and a.student_id=target_student order by a.revision desc limit 1;
    if exam.id is null then raise exception 'RELATED_RECORD_UNAVAILABLE'; end if;
  end if;
  select c.* into parent from public.student_success_cases c join public.student_enrollments e
    on e.workspace_id=c.workspace_id and e.id=c.enrollment_id
    where c.workspace_id=ws and c.id=(data->>'case_id')::uuid and e.student_id=target_student
    and public.student_success_case_access(to_jsonb(c),true) for share of e;
  if not found or (exam.enrollment_id is not null and exam.enrollment_id<>parent.enrollment_id)
    then raise exception 'RELATED_RECORD_UNAVAILABLE'; end if;
  perform pg_advisory_xact_lock(hashtextextended('success-enrollment:'||ws::text||':'||parent.enrollment_id::text,0));
  select * into parent from public.student_success_cases c where c.id=parent.id and c.workspace_id=ws
    and public.student_success_case_access(to_jsonb(c),true) for update;
  if not found then raise exception 'RELATED_RECORD_UNAVAILABLE'; end if;
  if data->>'goal_id' is not null then
    select * into goal from public.student_success_goals where workspace_id=ws and case_id=parent.id and id=(data->>'goal_id')::uuid for share;
    if not found then raise exception 'RELATED_RECORD_UNAVAILABLE'; end if;
  end if;
  fingerprint:=encode(extensions.digest(jsonb_build_array(target_student,record_id,data)::text,'sha256'),'hex');
  select * into receipt from public.mutation_receipts where workspace_id=ws and request_key=p_request_key;
  if found then
    if receipt.operation<>'ACADEMIC_REVIEW' or receipt.created_by is distinct from actor
      or receipt.result->>'fingerprint' is distinct from fingerprint then raise exception 'RECORD_CONFLICT'; end if;
    return receipt.result->'item';
  end if;
  if parent.revision is distinct from (data->>'case_revision')::integer or parent.status in ('COMPLETED','CLOSED')
    or goal.revision is distinct from (data->>'goal_revision')::integer or exam.revision is distinct from (data->>'assessment_revision')::integer
    or exam.state='VOID' then raise exception 'RECORD_CONFLICT'; end if;
  if is_link then
    select * into measure from public.student_goal_measures where workspace_id=ws and goal_id=goal.id for update;
    if measure.revision is distinct from (data->>'measure_revision')::integer then raise exception 'RECORD_CONFLICT'; end if;
    if data->>'target_value' is not null then
      if exam.scores->0->>'format'<>'NUMBER' or data->>'target_value' !~ '^-?(0|[1-9][0-9]{0,7})([.][0-9]{1,4})?$'
        then raise exception 'ACADEMIC_INVALID'; end if;
      target:=(data->>'target_value')::numeric;
      if target not between (exam.scores->0->>'min')::numeric and (exam.scores->0->>'max')::numeric
        then raise exception 'ACADEMIC_INVALID'; end if;
    end if;
    insert into public.student_goal_measures(workspace_id,case_id,goal_id,revision,assessment_id,assessment_revision,target_value)
      values(ws,parent.id,goal.id,coalesce(measure.revision,0)+1,exam.id,exam.revision,target)
      on conflict(workspace_id,goal_id) do update set revision=excluded.revision,assessment_id=excluded.assessment_id,
        assessment_revision=excluded.assessment_revision,target_value=excluded.target_value returning * into measure;
    result:=jsonb_build_object('id',goal.id,'revision',measure.revision);
  else
    occurred:=(data->>'occurred_at')::timestamptz;
    due_at:=(data->>'task_due_at')::timestamptz;
    if occurred is null or not isfinite(occurred) or occurred>now() or not isfinite(due_at)
      or coalesce(length(trim(data->>'summary')),0) not between 1 and 2000 or length(data->>'next_steps')>4000
      or coalesce(data->>'source','') not in ('SCHOOL','TEACHER','ADVISER','STUDENT','PARENT','OTHER')
      or (data->>'operation'='REVIEW' and (data->>'next_review_on' is not null and
        (not isfinite((data->>'next_review_on')::date) or (data->>'next_review_on')::date<occurred::date)))
      or (data->>'operation'='FEEDBACK' and data->>'next_review_on' is not null)
      then raise exception 'ACADEMIC_INVALID'; end if;
    if data->>'next_review_on' is not null then
      options:=jsonb_build_object('update_next_review',true,'next_review_on',data->>'next_review_on','expected_case_revision',parent.revision);
    end if;
    perform public.save_student_success_checkin(record_id,null,jsonb_build_object('case_id',parent.id,'checkin_type','ACADEMIC',
      'conducted_by',actor,'occurred_at',occurred,'summary',trim(data->>'summary'),'next_steps',data->>'next_steps'),
      'academic-checkin-'||record_id::text,options);
    if due_at is not null then
      if not public.can_assign_crm_task(actor) then raise exception 'PERMISSION_DENIED'; end if;
      insert into public.crm_tasks(workspace_id,title_zh,title_en,related_type,related_id,owner_id,due_at,created_by)
        values(ws,'跟进学业复核与学习计划','Follow up on academic review and study plan','STUDENT',target_student,actor,due_at,actor)
        returning id into task_id;
      link_id:=gen_random_uuid();
      perform public.save_student_success_task_link(link_id,parent.id,task_id,goal.id,null,false,'academic-task-'||link_id::text);
    end if;
    insert into public.student_learning_reviews(workspace_id,case_id,checkin_id,goal_id,assessment_id,assessment_revision,task_link_id,source,review_kind)
      values(ws,parent.id,record_id,goal.id,exam.id,exam.revision,link_id,data->>'source',data->>'operation');
    result:=jsonb_build_object('id',record_id,'revision',1);
  end if;
  insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data)
    values(ws,actor,case when is_link then 'ACADEMIC_MEASURE_SAVED' else 'ACADEMIC_REVIEW_RECORDED' end,
      case when is_link then 'STUDENT_SUCCESS_GOAL' else 'STUDENT_SUCCESS_CHECKIN' end,record_id,
      result||jsonb_build_object('assessmentId',exam.id,'assessmentRevision',exam.revision,'taskId',task_id));
  insert into public.mutation_receipts(workspace_id,request_key,operation,result,created_by)
    values(ws,p_request_key,'ACADEMIC_REVIEW',jsonb_build_object('fingerprint',fingerprint,'item',result),actor);
  return result;
end $$;
revoke all on function public.save_academic_review(uuid,uuid,jsonb,text) from public;
grant execute on function public.save_academic_review(uuid,uuid,jsonb,text) to crm_app;

create view public.student_assessment_history with(security_invoker=true) as
select a.*,u.display_name_zh recorder_zh,u.display_name_en recorder_en,e.cohort_name_zh,e.cohort_name_en,
  public.education_business_student_access(a.student_id,true) and (a.enrollment_id is null or coalesce(e.can_edit,false)) can_edit
from public.student_assessment_versions a
left join public.user_profiles u on u.user_id=a.recorded_by
left join public.student_enrollment_records e on e.workspace_id=a.workspace_id and e.id=a.enrollment_id;

create view public.student_assessments with(security_invoker=true) as
select a.* from public.student_assessment_history a
where not exists(select 1 from public.student_assessment_versions newer
  where newer.workspace_id=a.workspace_id and newer.id=a.id and newer.revision>a.revision);

-- Never imply ordering between multiple sittings on the same date.
create view public.student_academic_trends with(security_invoker=true) as
with points as (
  select workspace_id,student_id,comparison_key,assessed_on,count(*) sittings,
    case when count(*)=1 then min((scores->0->>'value')::numeric) end as actual
  from public.student_assessments where state='CONFIRMED' and scores->0->>'format'='NUMBER'
  group by workspace_id,student_id,comparison_key,assessed_on
)
select student_id,comparison_key,assessed_on,sittings,actual::text as actual,
  (actual-lag(actual) over(partition by workspace_id,student_id,comparison_key order by assessed_on))::text as change
from points;

create view public.student_academic_goals with(security_invoker=true) as
select g.id,g.title,g.description,g.goal_type,g.status,g.target_on,g.achieved_at,g.revision,g.owner_id,g.owner_name_zh,g.owner_name_en,
  c.enrollment_id,c.owner_id case_owner_id,c.owner_name_zh case_owner_zh,c.owner_name_en case_owner_en,
  c.student_id,c.id case_id,c.revision case_revision,c.status case_status,c.cohort_name_zh,c.cohort_name_en,
  c.next_review_on,c.can_edit and c.status not in ('CLOSED','COMPLETED') can_edit,
  m.revision measure_revision,m.target_value::text target_value,a.name,a.dimension,a.scale,a.edition,
  a.assessed_on baseline_on,a.scores->0->>'value' baseline_value,
  m.revision is not null and (a.revision is null or m.assessment_revision<>a.revision or a.state='VOID') stale,
  last_exam.assessed_on latest_on,last_exam.actual,
  case when m.target_value is not null and last_exam.actual is not null
    then (m.target_value-last_exam.actual::numeric)::text end gap,
  (select count(*) from public.student_success_outcomes o where o.workspace_id=c.workspace_id and o.case_id=c.id
    and o.goal_id=g.id and o.record_status='RECORDED') outcomes
from public.student_success_goal_records g join public.student_success_records c on c.workspace_id=g.workspace_id and c.id=g.case_id
left join public.student_goal_measures m on m.workspace_id=g.workspace_id and m.goal_id=g.id
left join public.student_assessments a on a.workspace_id=m.workspace_id and a.id=m.assessment_id
left join lateral (
  select x.assessed_on,case when count(*)=1 then min(x.scores->0->>'value') end actual
  from public.student_assessments x where x.workspace_id=c.workspace_id and x.student_id=c.student_id
    and x.comparison_key=a.comparison_key and a.revision=m.assessment_revision and a.state<>'VOID' and x.state='CONFIRMED'
    and (x.enrollment_id is null or x.enrollment_id=c.enrollment_id)
    and (x.assessed_on>=a.assessed_on or a.state='PLANNED')
  group by x.assessed_on order by x.assessed_on desc limit 1
) last_exam on true
where g.goal_type in ('ACADEMIC','LANGUAGE','TRANSITION') or m.goal_id is not null;

create view public.student_academic_feedback with(security_invoker=true) as
select k.id,k.case_id,c.student_id,k.occurred_at,k.summary,k.next_steps,k.conducted_name_zh,k.conducted_name_en,
  r.review_kind,r.source,g.title goal_title,a.name assessment,a.assessed_on,r.assessment_revision,
  r.assessment_id is not null and (a.revision is null or r.assessment_revision<>a.revision or a.state='VOID') stale,
  t.task_id,t.status task_status
from public.student_success_checkin_records k join public.student_success_records c on c.workspace_id=k.workspace_id and c.id=k.case_id
left join public.student_learning_reviews r on r.workspace_id=k.workspace_id and r.checkin_id=k.id
left join public.student_success_goals g on g.workspace_id=k.workspace_id and g.id=r.goal_id
left join public.student_assessments a on a.workspace_id=k.workspace_id and a.id=r.assessment_id
left join public.student_success_task_records t on t.workspace_id=k.workspace_id and t.id=r.task_link_id
where k.checkin_type='ACADEMIC';

grant select on public.student_assessment_history,public.student_assessments,public.student_academic_trends,
  public.student_academic_goals,public.student_academic_feedback to crm_app;

-- Contact erasure may retain a redacted student. Remove stand-alone sittings
-- as well as enrollment-linked ones. Do not touch ordinary archive / restore.
create function public.erase_academic_context() returns trigger language plpgsql security definer set search_path=public as $$
begin
  if tg_table_name='contacts' then
    delete from public.student_assessment_versions a using public.students s
      where s.workspace_id=new.workspace_id and s.person_id=new.id and a.workspace_id=s.workspace_id and a.student_id=s.id;
    return new;
  end if;
  delete from public.mutation_receipts where workspace_id=old.workspace_id and
    operation=case when tg_table_name='student_assessment_versions' then 'ACADEMIC_ASSESSMENT' else 'ACADEMIC_REVIEW' end
    and result->'item'->>'id'=coalesce(to_jsonb(old)->>'id',to_jsonb(old)->>'checkin_id',to_jsonb(old)->>'goal_id');
  return old;
end $$;
revoke all on function public.erase_academic_context() from public;
create trigger academic_privacy_erasure after update of do_not_contact_reason on public.contacts
for each row when (new.do_not_contact_reason like 'PRIVACY_DELETION:%' and old.do_not_contact_reason is distinct from new.do_not_contact_reason)
execute function public.erase_academic_context();
create trigger assessment_receipt_erasure after delete on public.student_assessment_versions for each row execute function public.erase_academic_context();
create trigger measure_receipt_erasure after delete on public.student_goal_measures for each row execute function public.erase_academic_context();
create trigger review_receipt_erasure after delete on public.student_learning_reviews for each row execute function public.erase_academic_context();

alter function public.student_identity_evidence(uuid,uuid) rename to student_identity_evidence_before154;
create function public.student_identity_evidence(ws uuid,student uuid) returns jsonb language sql stable set search_path=public as $$
  select public.student_identity_evidence_before154(ws,student) || jsonb_build_object('assessments',
    (select count(distinct id) from public.student_assessment_versions where workspace_id=ws and student_id=student));
$$;
revoke all on function public.student_identity_evidence(uuid,uuid) from public,crm_app,crm_system,crm_worker;

create function public.academic_privacy_records(job_id uuid,token uuid) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare job public.generated_jobs; subject uuid; student uuid;
begin
  select * into job from public.generated_jobs where id=job_id and job_type='PRIVACY_EXPORT' and status='PROCESSING'
    and lease_token=token and lease_expires_at>=now();
  if not found then raise exception 'worker_lease_lost'; end if;
  select requester_contact_id into subject from public.privacy_requests
    where id=job.privacy_request_id and workspace_id=job.workspace_id and identity_status='VERIFIED' and status='EXECUTING';
  if subject is null or subject::text is distinct from job.parameters->>'contactId'
    or job.privacy_request_id::text is distinct from job.parameters->>'privacyRequestId' then raise exception 'privacy_scope_invalid'; end if;
  select id into student from public.students where workspace_id=job.workspace_id and person_id=subject;
  return (with cases as (
    select c.id from public.student_success_cases c join public.student_enrollments e
      on e.workspace_id=c.workspace_id and e.id=c.enrollment_id where e.workspace_id=job.workspace_id and e.student_id=student
  )
  select jsonb_build_object(
    'versions',coalesce((select jsonb_agg((to_jsonb(a)-array['workspace_id','comparison_key']) || jsonb_build_object('id',a.id::text||'/'||a.revision)
      order by a.id,a.revision) from public.student_assessment_versions a where a.workspace_id=job.workspace_id and a.student_id=student),'[]'),
    'measures',coalesce((select jsonb_agg((to_jsonb(m)-'workspace_id') || jsonb_build_object('id',m.goal_id) order by m.goal_id)
      from public.student_goal_measures m where m.workspace_id=job.workspace_id and m.case_id in(select id from cases)),'[]'),
    'reviews',coalesce((select jsonb_agg((to_jsonb(r)-'workspace_id') || jsonb_build_object('id',r.checkin_id) order by r.checkin_id)
      from public.student_learning_reviews r where r.workspace_id=job.workspace_id and r.case_id in(select id from cases)),'[]')));
end $$;
revoke all on function public.academic_privacy_records(uuid,uuid) from public,crm_app,crm_system;
grant execute on function public.academic_privacy_records(uuid,uuid) to crm_worker;

-- crm_app has no USAGE on extensions in a role-separated installation.
-- Keep the exact token bytes and invoker privileges without a new schema grant.
create or replace function public.privacy_review_token(r public.privacy_requests) returns text
language sql immutable set search_path=pg_catalog as $$
 select encode(sha256(convert_to(((to_jsonb(r)-array['created_at','updated_at','due_at','fulfilled_at'])||jsonb_build_object(
 'created_at',extract(epoch from r.created_at),'updated_at',extract(epoch from r.updated_at),
 'due_at',extract(epoch from r.due_at),'fulfilled_at',extract(epoch from r.fulfilled_at)))::text,'UTF8')),'hex');
$$;

-- The same approved export also needs Lead and Opportunity context. The
-- worker has no general read privilege on either table.
create function public.privacy_customer_records(job_id uuid,token uuid) returns jsonb
language plpgsql stable security definer set search_path=public as $$
declare ws uuid; subject uuid;
begin
  select j.workspace_id,r.requester_contact_id into ws,subject
  from public.generated_jobs j join public.privacy_requests r on r.workspace_id=j.workspace_id and r.id=j.privacy_request_id
  where j.id=job_id and j.job_type='PRIVACY_EXPORT' and j.status='PROCESSING' and j.lease_token=token and j.lease_expires_at>=now()
    and j.parameters->>'contactId'=r.requester_contact_id::text and j.parameters->>'privacyRequestId'=r.id::text
    and r.identity_status='VERIFIED' and r.status='EXECUTING';
  if not found then raise exception 'privacy_scope_invalid'; end if;
  return jsonb_build_object(
    'leads',coalesce((select jsonb_agg(to_jsonb(l) order by l.created_at,l.id) from public.leads l
      where l.workspace_id=ws and ((l.subject_type='CONTACT' and l.buyer_contact_id=subject) or
        (l.subject_type='HOUSEHOLD' and exists(select 1 from public.household_members m where m.workspace_id=ws
          and m.contact_id=subject and m.household_id=l.household_id)))),'[]'),
    'opportunities',coalesce((select jsonb_agg(jsonb_build_object('id',o.id,'title_zh',o.title_zh,'title_en',o.title_en,
      'stage',o.stage,'created_at',o.created_at) order by o.created_at,o.id)
      from public.opportunities o where o.workspace_id=ws and o.buyer_contact_id=subject),'[]'));
end $$;
revoke all on function public.privacy_customer_records(uuid,uuid) from public,crm_app,crm_system;
grant execute on function public.privacy_customer_records(uuid,uuid) to crm_worker;

-- The existing Success privacy trigger deletes linked personal tasks when
-- the Case is physically erased. Remove their academic dispatch rows first.
create function public.erase_academic_task_reminders() returns trigger
language plpgsql security definer set search_path=public as $$
declare tasks uuid[];
begin
  select array_agg(l.task_id) into tasks from public.student_learning_reviews r
    join public.student_success_task_links l on l.workspace_id=r.workspace_id and l.id=r.task_link_id and l.case_id=r.case_id
    where r.workspace_id=old.workspace_id and r.case_id=old.id;
  if tasks is not null then
    delete from public.notification_outbox o where o.workspace_id=old.workspace_id and o.template_key='reminder'
      and o.status in ('PENDING','FAILED','DEAD') and exists(select 1 from public.reminders r where r.workspace_id=o.workspace_id
        and r.source_type='TASK' and r.source_id=any(tasks) and r.id::text=o.payload->>'reminderId');
    delete from public.user_notifications where workspace_id=old.workspace_id and source_type='TASK' and source_id=any(tasks);
    delete from public.reminders where workspace_id=old.workspace_id and source_type='TASK' and source_id=any(tasks);
  end if;
  return old;
end $$;
revoke all on function public.erase_academic_task_reminders() from public;
create trigger academic_case_reminder_erasure before delete on public.student_success_cases
for each row execute function public.erase_academic_task_reminders();
