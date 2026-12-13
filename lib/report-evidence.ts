import {createHash} from "node:crypto";
import type {PoolClient} from "pg";
import {ApiError} from "./api";
import type {Candidate,ReportScope,Source} from "./student-reports";

export const digest=(value:string)=>createHash("sha256").update(value).digest("hex");
export const stale=()=>new ApiError("REPORT_STALE",409);
const denied=()=>new ApiError("REPORT_DENIED",403);
type Row={id:string;kind:string;revision:unknown;stage:string|null;service:string|null;placement:string|null;
 date:string|null;data:Record<string,string>;label:string;cohort:string;series?:string;prior?:string};

function sourceLink(student:string,r:Row){
 const root="/students?focus="+student;
 switch(r.kind){
  case "PLACEMENT":return root+"&view=academic&placementId="+r.id;
  case "ASSESSMENT":return root+"&view=academic&assessmentId="+r.id;
  case "APPLICATION":return "/applications?focus="+r.id;
  case "MATRICULATION":case "TRANSFER":case "VISA":return root+"&view=tracking&trackingId="+r.id;
  case "REVIEW":return root+"&view=academic&feedbackId="+r.id;
  case "CASE":return "/student-success?focus="+r.id;
  default:return "/student-success?focus="+r.service+"&work="+r.kind+"&item="+r.id;
 }
}

// The candidates and the exact IDs of an existing draft use the same invoker query.
// Only structured fields are eligible. Internal labels never enter the publication.
export async function reportEvidence(db:PoolClient,ws:string,s:ReportScope,ids:string[]|null=null,page=1){
 const params=[ws,s.studentId,s.enrollment,s.caseId,s.placement,s.from,s.through,ids,(page-1)*30];
 const auth=await db.query(`select s.person_id,s.updated_at::text,c.updated_at::text person_revision,c.owner_id,
  e.revision enrollment_version,e.owner_id enrollment_owner,k.revision service_version,k.owner_id service_owner,p.revision placement_version
  from public.students s join public.contacts c on c.id=s.person_id and c.workspace_id=s.workspace_id
  left join public.student_enrollment_records e on e.student_id=s.id and e.id=$3
  left join public.student_success_records k on k.enrollment_id=e.id and k.id=$4
  left join public.student_academic_records p on p.student_id=s.id and p.id=$5 and p.archived_at is null
  where s.workspace_id=$1 and s.id=$2 and public.student_identity_is_live(s) and c.archived_at is null
  and public.education_business_student_access(s.id,true) and ($3::uuid is null or e.id is not null)
  and ($4::uuid is null or k.id is not null) and ($5::uuid is null or p.id is not null)`,params.slice(0,5));
 if(!auth.rowCount)throw denied();
 const {rows}=await db.query<Row>(`with
 stages as materialized (select id,revision,cohort_name_en,cohort_name_zh from public.student_enrollment_records
   where student_id=$2 and workspace_id=$1 and ($3::uuid is null or id=$3) and $5::uuid is null),
 services as materialized (select c.* from public.student_success_records c join stages e on e.id=c.enrollment_id
   where c.student_id=$2 and ($4::uuid is null or c.id=$4)),
 exams as materialized (
  select a.*,case when scores->0->>'format'='NUMBER' then scores->0->>'value' end as value,
   count(*) over(partition by comparison_key,enrollment_id,placement_id,assessed_on) as n
  from public.student_assessments a where a.student_id=$2 and a.state='CONFIRMED'
    and ($3::uuid is null or a.enrollment_id=$3) and ($5::uuid is null or a.placement_id=$5)
    and assessed_on between $6 and $7),
 measures as (select x.*,lag(id) over w as prior,case when n=1 and lag(n) over w=1 and comparison_key is not null
    then (value::numeric-lag(value::numeric) over w)::text end as delta
  from exams x window w as (partition by comparison_key,enrollment_id,placement_id order by assessed_on,id)),
 choices(id,kind,revision,stage,service,placement,day,data,label,series,prior) as (
  select id,'ASSESSMENT',to_jsonb(revision),enrollment_id,null::uuid,placement_id,assessed_on,
   jsonb_build_object('type',kind,'date',assessed_on,'actual',value,'change',delta,
     'minimum',case when value is not null then scores->0->>'min' end,'maximum',case when value is not null then scores->0->>'max' end,
     'grade',case when scores->0->>'format'='GRADE' and scores->0->>'value' ~ '^[A-F][+-]?$' then scores->0->>'value' end),
   concat_ws(' · ',name,edition,dimension),comparison_key,prior from measures
  union all
  select id,'PLACEMENT',to_jsonb(revision),null,null,id,valid_from,
   jsonb_build_object('status',status,'start',valid_from,'end',valid_to),concat_ws(' · ',academic_year,grade),null,null
  from public.student_academic_records where student_id=$2 and archived_at is null and $3 is null
    and ($5 is null or id=$5) and valid_from<=$7 and (valid_to is null or valid_to>=$6)
  union all
  select id,'CASE',to_jsonb(revision),enrollment_id,id,null,created_at::date,
    jsonb_build_object('status',status,'review',next_review_on),'',null,null from services
    where created_at::date<=$7
  union all
  select g.id,'GOAL',jsonb_build_array(g.revision,g.measure_revision,c.revision),c.enrollment_id,c.id,null,g.target_on,
    jsonb_build_object('type',g.goal_type,'status',g.status,'targetDate',g.target_on,
      'target',case when not g.stale then g.target_value::text end,
      'latest',case when not g.stale and g.latest_on between $6 and $7 then g.latest_on end,
      'actual',case when not g.stale and g.latest_on between $6 and $7 then g.actual::text end,
      'gap',case when not g.stale and g.latest_on between $6 and $7 then g.gap::text end),
    g.title,null,null from public.student_academic_goals g join services c on c.id=g.case_id
    where g.goal_type in ('ACADEMIC','LANGUAGE','TRANSITION') and (g.target_on between $6 and $7 or g.achieved_at::date between $6 and $7)
  union all
  select r.id,'REVIEW',jsonb_build_array(k.revision,r.assessment_revision,c.revision),c.enrollment_id,c.id,null,r.occurred_at::date,
    jsonb_build_object('date',r.occurred_at::date),'',null,null from public.student_academic_feedback r
    join services c on c.id=r.case_id join public.student_success_checkins k on k.id=r.id
    where r.occurred_at::date between $6 and $7 and not coalesce(r.stale,false)
  union all
  select i.id,'INTERVENTION',jsonb_build_array(i.revision,c.revision),c.enrollment_id,c.id,null,i.completed_at::date,
    jsonb_build_object('type',i.intervention_type,'date',i.completed_at::date),'',null,null
    from public.student_success_intervention_records i join services c on c.id=i.case_id
    where i.status='COMPLETED' and i.completed_at::date between $6 and $7 and i.intervention_type in ('ACADEMIC_SUPPORT','LANGUAGE_SUPPORT')
  union all
  select o.id,'OUTCOME',jsonb_build_array(o.revision,c.revision),c.enrollment_id,c.id,null,o.occurred_on,
    jsonb_build_object('type',o.outcome_type,'serviceResult',o.result,'date',o.occurred_on),o.title,null,null
    from public.student_success_outcome_records o join services c on c.id=o.case_id
    where o.record_status='RECORDED' and o.occurred_on between $6 and $7 and o.outcome_type in ('ACADEMIC','LANGUAGE','TRANSITION')
  union all
  select a.id,'APPLICATION',to_jsonb(a.revision),e.id,null,null,coalesce(a.decision_at::date,a.submitted_at::date,a.deadline_on),
    jsonb_build_object('status',a.status,'decision',a.decision,'deadline',a.deadline_on),coalesce(a.target_name_zh,a.target_name_en),null,null
    from public.student_application_records a join stages e on e.id=a.enrollment_id
    where a.student_id=$2 and (a.deadline_on between $6 and $7 or a.submitted_at::date between $6 and $7 or a.decision_at::date between $6 and $7)
  union all
  select j.id,j.kind,jsonb_build_array(j.revision,j.application_revision,j.source_revision,j.destination_revision,j.result_revision,
    j.confirmed_result_revision,j.policy_id),j.enrollment_id,null,null,coalesce(j.actual_on,j.issued_on,j.expected_transfer_on,j.planned_on),
    case j.kind when 'VISA' then jsonb_build_object('issued',j.issued_on,'submitted',j.submitted_on)
    when 'TRANSFER' then jsonb_build_object('expected',j.expected_transfer_on,'entered',j.destination_actual_on,
      'provisional',j.provisional::text)
    else jsonb_build_object('actualEntry',j.actual_on,'planned',j.planned_on) end,coalesce(j.school_name_zh,j.school_name_en),null,null
    from public.student_journey_records j join stages e on e.id=j.enrollment_id where j.student_id=$2
    and (j.actual_on between $6 and $7 or j.planned_on between $6 and $7 or j.issued_on between $6 and $7 or j.submitted_on between $6 and $7
      or j.expected_transfer_on between $6 and $7 or j.destination_actual_on between $6 and $7)
    and (j.kind<>'VISA' or j.result_id is null or j.result_revision=j.confirmed_result_revision)
 )
 select b.*,day::text date,jsonb_strip_nulls(data) data,concat_ws(' · ',e.cohort_name_zh,e.cohort_name_en) cohort,e.revision program_revision
 from choices b left join stages e on e.id=b.stage where ($8::uuid[] is null or b.id=any($8))
 order by day desc nulls last,b.kind,b.id limit 31 offset $9`,params);
 const items=rows.slice(0,30).map(r=>{
  const data={...r.data};
  if(!ids||!r.prior||!ids.includes(r.prior))delete data.change;
  const item:Candidate={...(r.series?{series:digest(JSON.stringify([r.stage,r.placement,r.series]))}:{}),kind:r.kind,id:r.id,stamp:digest(JSON.stringify([auth.rows[0],r])),caseId:r.service,stage:r.stage,
    label:[r.cohort,r.label].filter(Boolean).join(" · "),href:sourceLink(s.studentId,r),fact:{kind:r.kind,data}};
  return item;
 });
 return {items,more:rows.length>30,subject:auth.rows[0]};
}

export async function selectedFacts(db:PoolClient,ws:string,scope:ReportScope,selected:Pick<Source,"id"|"kind"|"stamp">[]){
 if(!selected.length||selected.length>20||new Set(selected.map(v=>v.id)).size!==selected.length)throw stale();
 const {items}=await reportEvidence(db,ws,scope,selected.map(v=>v.id));
 const stages=new Map<string,number>(),series=new Map<string,number>();
 const sources:Source[]=[],facts:Candidate["fact"][]=[];
 for(const s of selected){
  const r=items.find(i=>s.kind===i.kind&&i.id===s.id&&i.stamp===s.stamp);
  if(!r)throw stale();
  const {fact,series:key,...source}=r;
  sources.push({...source,label:""});
  if(key&&!series.has(key))series.set(key,series.size+1);
  if(key)fact.series="S"+series.get(key);
  if(r.stage&&!stages.has(r.stage))stages.set(r.stage,stages.size+1);
  facts.push({...fact,...(r.stage?{stageLabel:"P"+stages.get(r.stage)}:{})});
 }
 return {sources,facts,stamp:digest(JSON.stringify([scope.studentId,scope.enrollment,scope.caseId,scope.placement,scope.from,scope.through,sources]))};
}
