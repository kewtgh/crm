import {selectedFacts} from "../report-evidence";
import type {PoolClient} from "pg";
import {ApiError} from "../api";
import {actionPage, studentActionHref, type StudentAction} from "../student-actions";
import {fingerprintAiRequest,sealAiValue,unsealAiValue} from "./credentials";
import type {AiRoute} from "./contracts";
import {readAiPolicy,readAiRoute} from "./repository";
import {isStudentRoute, type EducationFact, type StudentContext, type StudentRoute, type StudentScope} from "./student-contracts";

type Row = {
  id:string; kind:string; version:unknown; stage?:string; series?:string; case_id?:string;
  data:Record<string,string|number|boolean>; editable?:boolean; open_tasks?:number;
};
type Ticket = StudentScope & {hash:string};
type StudentRun = {id:string; route_key:string; source_revision:string|null; source_contact_id:string|null};
const denied=()=>new ApiError("AI_STUDENT_POLICY",403);
const changed=()=>new ApiError("AI_SOURCE_CHANGED",409);
const missing=()=>new ApiError("AI_SOURCE_UNAVAILABLE",404);
const binding=(ws:string,id:string)=>"student-evidence:"+ws+":"+id;

export async function processorStamp(db:PoolClient,ws:string,student:string,route:AiRoute) {
  const ids=[route.settings.primaryModel,...route.settings.fallbackModels];
  if(!route.settings.enabled||route.settings.dataClass!=="STUDENT"||!isStudentRoute(route.route_key))throw denied();
  const {rows}=await db.query(`select m.id,m.version,p.version as pv,
    public.ai_student_permit($2,p.id,$3,list.n>1) as approval
    from unnest($4::uuid[]) with ordinality list(id,n)
    join public.ai_model_registry m on m.id=list.id and m.workspace_id=$1
    join public.ai_providers p on p.id=m.provider_id and p.workspace_id=m.workspace_id
    where m.settings->>'enabled'='true' and m.settings->>'outputMode'<>'TEXT'
      and p.settings->>'enabled'='true' and length(p.settings->>'policyReference')>0 order by list.n`,
    [ws,student,route.route_key,ids]);
  if(rows.length!==ids.length||rows.some(r=>!r.approval))throw denied();
  return rows;
}

function href(student:string,row:Row) {
  const root="/students?focus="+student;
  switch(row.kind){
    case "PLACEMENT":return root+"&view=academic&placementId="+row.id;
    case "PROGRAM":return "/enrollments?focus="+row.id;
    case "ASSESSMENT":return root+"&view=academic&assessmentId="+row.id;
    case "APPLICATION":return "/applications?focus="+row.id;
    case "MILESTONE":return "/enrollments?focus="+row.stage+"&tab=admissions&milestoneId="+row.id;
    case "VISA":case "TRANSFER":case "MATRICULATION":return root+"&view=tracking&trackingId="+row.id;
    case "REVIEW":return root+"&view=academic&feedbackId="+row.id;
    case "ACTION":return row.id;
    default:return "/student-success?focus="+row.case_id+"&work="+row.kind+"&item="+row.id;
  }
}

// All fields below come from typed columns, constrained CRM codes, booleans or exact SQL calculations.
// Local IDs, version stamps, case permissions and URLs never enter the transport projection.
export function projectFact(row:Row,index:number,stage?:string):EducationFact {
  const data=row.data;
  const fact:EducationFact={key:"E"+(index+1),kind:row.kind,...(stage?{stage}:{}),data,reasons:["CONTEXT"],steps:["VERIFY"]};
  if(data.stale){fact.reasons=["CHANGED"];fact.steps=["REVIEW"];return fact;}
  switch(row.kind){
    case "GOAL":
      if(data.gap!==undefined)fact.reasons=[Number(data.gap)>0?"GAP":"MEASURED"];
      else fact.reasons=["PLAN"];
      fact.steps=["REVIEW","PRACTICE","SUPPORT"];break;
    case "ASSESSMENT":
      if(data.change!==undefined)fact.reasons=["TREND"];
      fact.steps=["COMPARE","REVIEW"];break;
    case "REVIEW":fact.reasons=["OBSERVATION"];fact.steps=["REVIEW","SUPPORT"];break;
    case "INTERVENTION":case "OUTCOME":fact.reasons=["EFFECT"];fact.steps=["REVIEW"];break;
    case "CASE":fact.reasons=["PLAN"];fact.steps=["REVIEW","SUPPORT"];break;
    case "TRANSFER":fact.reasons=[data.provisional?"TENTATIVE":data.entered?"CONTEXT":"VERIFY_ENTRY"];
      fact.steps=data.entered?["REVIEW"]:["PREPARE","CHECK_DESTINATION"];break;
    case "MATRICULATION":if(!data.actual)fact.reasons=["VERIFY_ENTRY"];break;
    case "MILESTONE":
      if(data.type==="SUPPLEMENTARY_MATERIALS"){fact.reasons=["MATERIALS"];fact.steps=["CHECK_DOCUMENTS"];}break;
    case "APPLICATION":fact.steps=["CHECK_DOCUMENTS","CHECK_DECISION"];break;
    case "VISA":
      if(data.confirmationRequired)fact.reasons=["CONFIRM_VISA"];
      if(data.validUntil)fact.reasons.push("CHECK_EXPIRY");
      fact.steps=["CHECK_DECISION",...(data.appointment?["CHECK_APPOINTMENT" as const]:[])];break;
    case "ACTION":
      fact.reasons=[data.open?"IN_PROGRESS":data.confirmation?"RECHECK":"FOLLOW_UP"];
      fact.steps=data.open?["USE_TASK"]:["REVIEW"];break;
    case "PROGRAM":case "PLACEMENT":fact.steps=["COMPARE","PREPARE"];break;
  }
  return fact;
}

async function collect(db:PoolClient,ws:string,route:StudentRoute,{studentId:id,sourceId}:StudentScope) {
  const subject=(await db.query(`select s.person_id,s.updated_at::text,c.updated_at::text contact_stamp,s.owner_id
    from public.students s join public.contacts c on c.id=s.person_id and c.workspace_id=s.workspace_id
    where s.workspace_id=$1 and s.id=$2 and public.student_identity_is_live(s) and c.archived_at is null
    and coalesce(c.do_not_contact_reason,'') not like 'PRIVACY_DELETION:%'`,[ws,id])).rows[0];
  if(!subject)throw missing();
  const items:Row[]=[];
  let partial=false;
  async function take(sql:string,values:unknown[],limit:number,required=false){
    const rows=(await db.query<Row>(sql+" limit "+(limit+1),values)).rows;
    if(required&&!rows.length)throw missing();
    if(rows.length>limit)partial=true;
    items.push(...rows.slice(0,limit));
    return rows[0];
  }
  const review=route==="student.progress.review", summary=route==="student.summary", path=route==="student.pathway.plan";
  const transfer=route==="student.transfer.plan", visa=route==="visa.review", admission=route==="admission.review";
  let enrollment:string|undefined;
  if(route==="student.report.draft"){
    const report=(await db.query(`select * from public.student_reports where id=$1 and student_id=$2 and workspace_id=$3
      and status='DRAFT'`,[sourceId,id,ws])).rows[0];
    if(!report)throw missing();
    const {sources,facts,stamp}=await selectedFacts(db,ws,{studentId:id,enrollment:report.enrollment_id,caseId:report.case_id,
      placement:report.placement_id,from:report.document.from,through:report.document.through},report.sources);
    if(report.fingerprint!==stamp)throw changed();
    for(const [i,s] of sources.entries()){
      const data:Row["data"]={};
      for(const [k,v] of Object.entries(facts[i].data)){
        if(["minimum","maximum","grade","actualEntry"].includes(k))continue;
        data[k]=k==="provisional"?v==="true":v;
      }
      if(facts[i].series)data.series=facts[i].series!;
      if(facts[i].data.actualEntry)data.actual=facts[i].data.actualEntry;
      if(s.kind==="INTERVENTION"){delete data.type;data.status="COMPLETED";}
      items.push({id:s.id,kind:s.kind,version:[s.stamp,report.id,report.revision],stage:s.stage??undefined,case_id:s.caseId??undefined,data});
    }
  }
  if(visa||transfer){
    const row=await take(`select j.id,j.kind,j.enrollment_id stage,
      jsonb_build_array(j.revision,j.owner_id,j.application_revision,j.source_revision,j.destination_revision,j.policy_id,
        j.policy_months,j.policy_days,j.result_revision,j.confirmed_result_revision,j.destination_id,j.application_id,e.revision) version,
      jsonb_strip_nulls(jsonb_build_object('status',case when j.kind='VISA' and j.result_id is not null and (j.result_revision is null or j.result_revision is distinct from j.confirmed_result_revision) then null else j.progress_status end,'followUp',j.follow_up_on)||case when j.kind='VISA' then
        jsonb_build_object('appointment',j.appointment_on,'submitted',j.submitted_on,'issued',j.issued_on,'validUntil',j.valid_until,
          'confirmationRequired',j.result_id is not null and (j.result_revision is null or j.result_revision is distinct from j.confirmed_result_revision),
          'confirmedResult',case when j.result_revision=j.confirmed_result_revision then j.visa_result end)
        else jsonb_build_object('months',j.study_months,'expected',j.expected_transfer_on,'provisional',j.provisional,
          'sourceEntry',j.source_actual_on,'entered',j.destination_actual_on,'targetStage',j.application_status,
          'targetDecision',j.application_decision,'checkpoints',nullif(array_to_string(j.reminder_days,','),'')) end) data
      from public.student_journey_records j join public.student_enrollment_records e on e.id=j.enrollment_id
      where j.student_id=$1 and j.id=$2 and j.kind=$3 and e.student_id=$1 and e.status not in ('CANCELLED','WITHDRAWN')
      and (j.application_id is null or exists(select 1 from public.student_application_records a where a.id=j.application_id and a.student_id=$1))`,
    [id,sourceId,visa?"VISA":"TRANSFER"],1,true);
    enrollment=row.stage;
    if(visa)await take(`select m.id,'MILESTONE' kind,m.enrollment_id stage,m.revision version,
      jsonb_strip_nulls(jsonb_build_object('type',m.milestone_type,'status',m.status,'scheduled',m.scheduled_at::date,'completed',m.completed_at::date)) data
      from public.student_journey_records j join public.admission_milestone_records m
        on m.id in(j.submission_id,j.appointment_id,j.result_id) and m.enrollment_id=j.enrollment_id
        and m.application_id is not distinct from j.application_id
      where j.id=$1 and j.student_id=$2 order by m.id`,[sourceId,id],3);
  }
  if(admission){
    const row=await take(`select a.id,'APPLICATION' kind,a.enrollment_id stage,jsonb_build_array(a.revision,a.owner_id,e.revision) version,
      jsonb_strip_nulls(jsonb_build_object('status',a.status,'decision',a.decision,'deadline',a.deadline_on)) data
      from public.student_application_records a join public.student_enrollment_records e on e.id=a.enrollment_id
      where a.student_id=$1 and a.id=$2 and e.student_id=$1 and e.status not in ('CANCELLED','WITHDRAWN')`,[id,sourceId],1,true);
    enrollment=row.stage;
    await take(`select id,'MILESTONE' kind,enrollment_id stage,revision version,
      jsonb_strip_nulls(jsonb_build_object('type',milestone_type,'status',status,'due',due_at::date,'completed',completed_at::date)) data
      from public.admission_milestone_records where application_id=$1 and enrollment_id=$2 and milestone_type not like 'VISA%'
      order by milestone_type='SUPPLEMENTARY_MATERIALS' desc,updated_at desc,id`,[sourceId,enrollment],6);
  }
  if(summary||path){
    await take(`select id,'PLACEMENT' kind,revision version,jsonb_strip_nulls(jsonb_build_object('status',status,'start',valid_from,'end',valid_to)) data
      from public.student_academic_records where student_id=$1 and archived_at is null order by status='CURRENT' desc,valid_from desc,id`,[id],3);
    await take(`select e.id,'PROGRAM' kind,e.id stage,jsonb_build_array(e.revision,h.revision,p.updated_at,e.owner_id) version,
      jsonb_strip_nulls(jsonb_build_object('status',e.status,'start',h.start_on,'end',h.end_on,'intake',h.application_deadline,'available',p.active)) data
      from public.student_enrollment_records e join public.product_cohorts h on h.id=e.cohort_id and h.archived_at is null
      join public.products p on p.id=h.product_id and p.archived_at is null
      where e.student_id=$1 order by e.status='ACTIVE' desc,e.enrolled_at desc,e.id`,[id],3);
  }
  if(summary||admission)await take(`select id,kind,enrollment_id stage,revision version,
     jsonb_strip_nulls(jsonb_build_object('status',progress_status,'planned',planned_on,'actual',actual_on)) data
     from public.student_journey_records where student_id=$1 and kind='MATRICULATION'
       and ($2::uuid is null or application_id=$2) order by updated_at desc,id`,[id,sourceId??null],2);
  const cases:Row[]=[];
  if(summary||review||path||transfer){
    const offset=items.length;
    const current=await take(`select c.id,'CASE' kind,c.id case_id,c.enrollment_id stage,
      jsonb_build_array(c.revision,c.owner_id,e.revision,e.owner_id) version,c.can_edit editable,(select count(*)::int from public.student_success_task_records t where t.case_id=c.id and t.status<>'DONE') open_tasks,
      jsonb_strip_nulls(jsonb_build_object('status',c.status,'review',c.next_review_on,'hasPlan',nullif(c.plan_summary,'') is not null)) data
      from public.student_success_records c join public.student_enrollment_records e on e.id=c.enrollment_id
      where c.student_id=$1 and ($2::uuid is null or c.id=$2) and ($3::uuid is null or c.enrollment_id=$3)
        and e.status not in ('CANCELLED','WITHDRAWN') order by c.status='ACTIVE' desc,c.updated_at desc,c.id`,
      [id,review?sourceId??null:null,enrollment??null],3,review&&!!sourceId);
    cases.push(...items.slice(offset));
    if(review&&sourceId)enrollment=current.stage;
    const selected=cases.map(c=>c.id);
    if(selected.length)await take(`select g.id,'GOAL' kind,g.case_id,g.enrollment_id stage,
      jsonb_build_array(g.revision,g.measure_revision,g.owner_id,g.case_revision,m.assessment_id,m.assessment_revision,
       (select max(k.recorded_at) from public.student_assessment_versions k where k.student_id=g.student_id and
        (k.enrollment_id=g.enrollment_id or k.enrollment_id is null))) version,
      jsonb_strip_nulls(jsonb_build_object('type',g.goal_type,'status',g.status,'targetDate',g.target_on,
        'hasPlan',nullif(g.description,'') is not null,'stale',g.stale,'target',g.target_value,
        'latest',g.latest_on,'actual',g.actual,'gap',g.gap)) data
      from public.student_academic_goals g left join public.student_goal_measures m on m.goal_id=g.id
      where g.student_id=$1 and g.case_id=any($2) and g.status in ('ACTIVE','PLANNED')
      order by g.target_on,g.id`,[id,selected],4);
    await take(`select a.id,'ASSESSMENT' kind,a.enrollment_id stage,a.comparison_key series,a.revision version,
      jsonb_strip_nulls(jsonb_build_object('type',a.kind,'date',a.assessed_on,
       'actual',case when a.scores->0->>'format'='NUMBER' then a.scores->0->>'value' end,
       'change',case when $2::uuid is null then t.change end)) data
      from public.student_assessments a left join public.student_academic_trends t on t.student_id=a.student_id
        and t.comparison_key=a.comparison_key and t.assessed_on=a.assessed_on and t.sittings=1
      where a.student_id=$1 and a.state='CONFIRMED' and ($2::uuid is null or a.enrollment_id is null or a.enrollment_id=$2)
      order by a.assessed_on desc,a.id`,[id,enrollment??null],4);
    if(selected.length&&(review||transfer)){
      await take(`select r.id,'REVIEW' kind,r.case_id,c.enrollment_id stage,
        jsonb_build_array(k.revision,r.assessment_revision) version,
        jsonb_strip_nulls(jsonb_build_object('date',r.occurred_at::date,'type',r.review_kind,'source',r.source,'stale',r.stale)) data
        from public.student_academic_feedback r join public.student_success_checkins k on k.id=r.id
        join public.student_success_cases c on c.id=r.case_id
        where r.case_id=any($1) order by r.occurred_at desc,r.id`,[selected],2);
      await take(`select i.id,'INTERVENTION' kind,i.case_id,c.enrollment_id stage,jsonb_build_array(i.revision,i.owner_id) version,
        jsonb_strip_nulls(jsonb_build_object('status',i.status,'review',i.target_end_on,'effectRecorded',nullif(i.outcome_note,'') is not null)) data
        from public.student_success_intervention_records i join public.student_success_cases c on c.id=i.case_id
        where i.case_id=any($1) and i.intervention_type in ('ACADEMIC_SUPPORT','LANGUAGE_SUPPORT') order by i.updated_at desc,i.id`,[selected],2);
      await take(`select o.id,'OUTCOME' kind,o.case_id,c.enrollment_id stage,jsonb_build_array(o.revision,o.owner_id) version,
        jsonb_build_object('date',o.occurred_on,'recorded',true,'serviceResult',o.result,'type',o.outcome_type) data
        from public.student_success_outcome_records o join public.student_success_cases c on c.id=o.case_id
        where o.case_id=any($1) and o.record_status='RECORDED' and o.outcome_type in ('ACADEMIC','LANGUAGE','TRANSITION') order by o.occurred_on desc,o.id`,[selected],2);
    }
  }
  const work:StudentAction[]=[];
  if(!path&&route!=="student.report.draft"){
    const origins=visa?"VISA":transfer?"TRANSFER":admission?"APPLICATION,MILESTONE,MATRICULATION":
      review?"GOAL,CASE,ASSESSMENT,REVIEW,INTERVENTION":"APPLICATION,MATRICULATION,TRANSFER,CASE,ASSESSMENT,GOAL,REVIEW,TASK";
    const result=await db.query("select public.student_lifecycle_actions($1) page",[{student:id,origins}]);
    const page=actionPage.parse(result.rows[0].page);
    if(page.total>page.items.length)partial=true;
    for(const a of page.items){
      if(visa||transfer){if(a.source_id!==sourceId)continue;}
      if(admission&&a.application_id!==sourceId)continue;
      if(review&&sourceId&&a.case_id!==sourceId)continue;
      if(a.origin==="INTERVENTION"&&!items.some(i=>i.id===a.source_id))continue;
      if(work.length===4){partial=true;break;}
      work.push(a);
      items.push({id:studentActionHref(a),stage:a.enrollment_id??undefined,kind:"ACTION",
        version:[a.action_id,a.state,a.revision,a.owner_id,a.task_count,a.tasks.map(t=>[t.id,t.revision,t.owner_id,t.status])],
        data:{type:a.work_kind,confirmation:a.confirmation,open:a.open_count,...(a.due_on?{due:a.due_on}:{})}});
    }
  }
  if(!items.length)throw missing();
  const stages=new Map<string,string>(), series=new Map<string,string>();
  const facts=items.map((row,i)=>{
    if(row.stage&&!stages.has(row.stage))stages.set(row.stage,"P"+(stages.size+1));
    if(row.series){
      if(!series.has(row.series))series.set(row.series,"S"+(series.size+1));
      row.data.series=series.get(row.series)!;
    }
    const fact=projectFact(row,i,row.stage?stages.get(row.stage):undefined);
    if(Object.values(fact.data).some(v=>typeof v==="string"&&!/^(?:[A-Z][A-Z_0-9]{0,48}|-?\d{1,8}(?:\.\d{1,5})?|\d{4}-\d\d-\d\d|[\d,]{1,60})$/.test(v)))throw missing();
    return fact;
  });
  const evidence=items.map((r,i)=>({...facts[i],href:href(id,r),...(r.case_id?{caseId:r.case_id}:{}),
    ...(r.kind==="ACTION"&&work.find(a=>studentActionHref(a)===r.id)?.tasks[0]?{taskId:work.find(a=>studentActionHref(a)===r.id)!.tasks[0].id}:{})}));
  const view:StudentContext={studentId:id,evidence,partial,existingWork:work.some(a=>a.open_count>0),
    cases:cases.filter(r=>r.editable&&["ACTIVE","PLANNING"].includes(String(r.data.status)))
      .map(r=>({id:r.id,key:facts[items.indexOf(r)].key,openTasks:r.open_tasks??0})),
    tasks:work.filter(a=>admission&&a.can_create&&a.task_count===0&&a.origin==="APPLICATION").map(a=>({
      student_id:id,source_id:a.source_id,case_id:a.case_id,case_revision:a.case_revision,revision:a.revision,
      cycle:a.cycle,work_kind:a.work_kind,origin:a.origin
    }))};
  return {subject,items,view,work,transport:{primary:facts[0].key,partial,facts}};
}

export async function buildStudentContext(db:PoolClient,ws:string,route:StudentRoute,scope:StudentScope,prior?:string) {
  const policy=await readAiPolicy(db,ws);
  const config=await readAiRoute(db,ws,route);
  if(!policy?.settings.enabled||!config)throw denied();
  const processors=await processorStamp(db,ws,scope.studentId,config);
  const result=await collect(db,ws,route,scope);
  const hash=fingerprintAiRequest([ws,route,policy.version,config.version,processors,result.subject,result.items,result.view.partial],prior);
  if(prior&&hash!==prior)throw changed();
  return {...result,hash};
}

export function studentTicket(ws:string,id:string,scope:StudentScope,hash:string){
  return sealAiValue(JSON.stringify({studentId:scope.studentId,sourceId:scope.sourceId,hash}),binding(ws,id));
}

export function readStudentTicket(ws:string,run:StudentRun){
  if(!run.source_revision||!run.source_contact_id||!isStudentRoute(run.route_key))throw changed();
  let ticket:Ticket;
  try{ticket=JSON.parse(unsealAiValue(run.source_revision,binding(ws,run.id)));}
  catch{throw changed();}
  return ticket;
}

export async function currentStudentContext(db:PoolClient,ws:string,run:StudentRun,receiptOnly=false){
  if(!isStudentRoute(run.route_key))throw changed();
  const ticket=readStudentTicket(ws,run);
  const current=await buildStudentContext(db,ws,run.route_key,ticket,receiptOnly?undefined:ticket.hash);
  if(current.subject.person_id!==run.source_contact_id)throw changed();
  return current;
}
