import {randomBytes,randomInt} from "node:crypto";
import {z} from "zod";
import {ApiError} from "./api";
import {withDatabaseContext} from "./db/context";
import {draftBinding,withAiActor,type AiActor} from "./ai/repository";
import {findRun} from "./ai/gateway";
import {currentStudentContext,readStudentTicket} from "./ai/student-evidence";
import {studentCatalog,validAnalysis} from "./ai/student-contracts";
import {unsealAiValue} from "./ai/credentials";
import {digest,reportEvidence,selectedFacts,stale} from "./report-evidence";
import {readerInput,reportCommand,scopeSchema,statuses,type ReportDetail,type ReportScope} from "./student-reports";

const denied=()=>new ApiError("REPORT_DENIED",403);
const token=()=>randomBytes(32).toString("base64url");
const query=z.strictObject({studentId:z.uuid().optional(),report:z.uuid().optional(),status:z.enum([...statuses,"FEEDBACK"]).optional(),
 page:z.coerce.number().int().min(1).max(10000).default(1),view:z.literal("facts").optional(),
 enrollment:z.uuid().optional(),placement:z.uuid().optional(),caseId:z.uuid().optional(),from:z.iso.date().optional(),through:z.iso.date().optional()});
function scopeFor(r:ReportDetail):ReportScope{
 return {studentId:r.student_id,enrollment:r.enrollment_id,caseId:r.case_id,placement:r.placement_id,from:r.document.from,through:r.document.through};
}
const person="coalesce(nullif(c.name_zh,''),nullif(c.name_en,''),'—')";
const profile=(field:string)=>`(select coalesce(nullif(p.display_name_zh,''),p.display_name_en)
 from public.user_profiles p where p.user_id=r.${field})`;
const main=`r.id,r.student_id,r.status,r.revision,r.version,r.updated_at,${person} name,r.document->>'type' type,
 r.document->>'from' "from",r.document->>'through' through`;
// Probe the student's contact before evaluating the contact policy. With
// stale statistics a flattened join can scan every visible contact per report.
const joins=`from public.student_reports r join public.students s on s.id=r.student_id
 join lateral (select p.name_zh,p.name_en from public.contacts p
   where p.id=s.person_id and p.archived_at is null offset 0) c on true`;
export async function loadReports(actor:AiActor,raw:unknown){
 const parsed=query.safeParse(raw);
 if(!parsed.success)throw new ApiError("REPORT_INVALID",400);
 const q=parsed.data;
 return withAiActor(actor,async(db,ws)=>{
  if(q.view){
   const s=scopeSchema.safeParse({studentId:q.studentId,enrollment:q.enrollment??null,caseId:q.caseId??null,placement:q.placement??null,from:q.from,through:q.through});
   if(!s.success)throw new ApiError("REPORT_INVALID",400);
   const {items,more}=await reportEvidence(db,ws,s.data,null,q.page);
   return {items,more};
  }
  const manager=(await db.query("select public.report_manager() ok")).rows[0].ok;
  if(q.report){
   const r=(await db.query<ReportDetail&{fingerprint:string}>(`select ${main},r.enrollment_id,r.case_id,r.placement_id,r.document,r.sources,
     r.fingerprint,r.independent,r.ai_assisted,r.reason,r.withdrawal,r.previous_id,r.reviewed_at,r.published_at,
     ${profile("author_id")} author,${profile("reviewer_id")} reviewer,${profile("publisher_id")} publisher,
     (select n.id from public.student_reports n where n.previous_id=r.id) as next
     ${joins} where r.id=$1 and r.student_id=$2 and r.workspace_id=$3`,[q.report,q.studentId,ws])).rows[0];
   if(!r)throw denied();
   try{r.stale=(await selectedFacts(db,ws,scopeFor(r),r.sources)).stamp!==r.fingerprint;}
   catch(e){if(!(e instanceof ApiError&&e.code==="REPORT_STALE"))throw e;r.stale=true;}
   r.grants=manager?(await db.query(`select g.id,${person} name,g.expires_at,g.revoked_at,g.verified_at,g.challenge_until,g.opened_at,
     g.acknowledged_at,m.delivery_status,g.message_id,g.basis,g.method from public.report_grants g
     join public.contacts c on c.id=g.recipient_id and c.archived_at is null
     left join public.communication_messages m on m.id=g.message_id
     where g.report_id=$1 order by g.created_at desc`,[r.id])).rows:[];
   r.feedback=manager?(await db.query(`select f.id,f.grant_id,f.body,f.kind,f.created_at,f.handled_at,t.id task_id,l.id inquiry_id
     from public.report_feedback f join public.report_grants g on g.id=f.grant_id
     left join public.lead_pool_records l on l.id=f.inquiry_id
     left join public.crm_tasks t on t.id=f.task_id and t.archived_at is null where g.report_id=$1 order by f.created_at desc`,[r.id])).rows:[];
   return r;
  }
  let student;
  if(q.studentId){
   student=(await db.query(`select ${person} name from public.students s join public.contacts c on c.id=s.person_id
    where s.id=$1 and s.workspace_id=$2 and public.student_identity_is_live(s) and c.archived_at is null
    and public.education_business_student_access(s.id,true)`,[q.studentId,ws])).rows[0]?.name;
   if(!student)throw denied();
  }
  const stages=student?(await db.query(`select e.id,concat_ws(' · ',e.cohort_name_zh,e.cohort_name_en,e.enrolled_at::date) label,
    k.id "caseId",false placement from public.student_enrollment_records e
    left join public.student_success_records k on k.enrollment_id=e.id where e.student_id=$1
    union all select p.id,concat_ws(' · ',p.academic_year,p.curriculum,p.grade,p.valid_from),null,true
    from public.student_academic_records p where p.student_id=$1 and p.archived_at is null order by label,id`,[q.studentId])).rows:[];
  const recipients=manager&&student?(await db.query(`select l.id,l.guardian_contact_id recipient,l.revision,to_jsonb(c.updated_at)#>>'{}' "contactVersion",concat_ws(' · ',${person},nullif(c.email::text,''),nullif(c.phone,'')) name
    from public.student_guardian_relationships l join public.contacts c on c.id=l.guardian_contact_id
    where l.workspace_id=$1 and l.student_id=$2 and c.archived_at is null and l.legal_authority and not c.do_not_contact
    order by name,l.id`,[ws,q.studentId])).rows:[];
  const rows=(await db.query(`with visible as (
    select ${main},(select count(*)::int from public.report_feedback f join public.report_grants g on g.id=f.grant_id
      where g.report_id=r.id and f.handled_at is null) waiting
    ${joins} where r.workspace_id=$1 and ($2::uuid is null or r.student_id=$2))
    select *,count(*) over()::int total from visible where $3::text is null or status=$3 or ($3='FEEDBACK' and waiting>0)
    order by updated_at desc,id limit 20 offset $4`,[ws,q.studentId,q.status,(q.page-1)*20])).rows;
  return {student,manager,items:rows,total:rows[0]?.total??0,stages,recipients};
 },{capability:"education.manage"});
}

export async function changeReport(actor:AiActor,raw:unknown){
 const parsed=reportCommand.safeParse(raw);
 if(!parsed.success)throw new ApiError("REPORT_INVALID",400);
 const c=parsed.data,signature=digest(JSON.stringify(c));
 const manage=!["save","submit","correct"].includes(c.op);
 if(manage&&actor.authorization.aal!=="aal2")throw denied();
 try{
  return await withAiActor(actor,async(db,ws)=>{
   const prior=(await db.query("select public.report_lock($1,$2,$3,$4) receipt",[c.studentId,actor.id,c.requestKey,signature])).rows[0].receipt;
   if(prior){
    const current=await db.query("select id from public.student_reports where id=$1 and student_id=$2",[prior.id,c.studentId]);
    if(!current.rowCount)throw denied();
    return {...prior,replayed:true};
   }
   const input:Record<string,unknown>={...c};
   const id=c.op==="correct"?c.previousId:c.id;
   const r=(await db.query<ReportDetail>("select * from public.student_reports where id=$1 and workspace_id=$2 and student_id=$3",[id,ws,c.studentId])).rows[0];
   if(c.revision&&!r)throw denied();
   if((r?.revision??0)!==c.revision)throw new ApiError("REPORT_CONFLICT",409);
   if(c.op==="save"){
    const {scope,caption,type,language,sections,selected}=c;
    const {facts,sources,stamp}=await selectedFacts(db,ws,scope,selected);
    input.sources=sources;input.stamp=stamp;
    input.document={template:1,caption,type,language,sections,facts,from:scope.from,through:scope.through};
    if(c.aiDraftKey){
     const run=await findRun(db,actor,c.aiDraftKey);
     if(!r||run?.route_key!=="student.report.draft"||run.state!=="SUCCEEDED"||!run.output_envelope||
       !["ACCEPTED","EDITED"].includes(run.decision??"")||run.student_submission||readStudentTicket(ws,run).sourceId!==c.id||
       r.sources.length!==sources.length||sources.some((x,i)=>x.stamp!==r.sources[i].stamp)||scope.from!==r.document.from||
       scope.through!==r.document.through||type!==r.document.type||language!==r.document.language)throw stale();
     const {view}=await currentStudentContext(db,ws,run);
     const output=studentCatalog[run.route_key].output.safeParse(JSON.parse(unsealAiValue(run.output_envelope,draftBinding(ws,run.id))));
     if(!output.success||!validAnalysis(output.data,view.evidence))throw stale();
     const claimed=await db.query(`update public.ai_platform_runs set student_submission=$2 where id=$1 and source_revision=$3
       and student_submission is null and expires_at>clock_timestamp() and output_envelope is not null and decision in ('ACCEPTED','EDITED')`,
       [run.id,signature,run.source_revision]);
     if(!claimed.rowCount)throw stale();
    }
   }else if(["submit","approve","publish","grant"].includes(c.op)){
    await db.query("select public.lock_report_evidence($1)",[r.id]);
    input.stamp=(await selectedFacts(db,ws,scopeFor(r),r.sources)).stamp;
   }
   const link=c.op==="publish"||c.op==="grant"?token():undefined;
   if(link)input.linkHash=digest(link);
   if(c.op==="verify"){input.challengeHash=digest(c.code);delete input.code;}
   const result=(await db.query(c.op==="consult"?"select public.create_report_inquiry($1,$2,$3) receipt":"select public.commit_student_report($1,$2,$3) receipt",[input,actor.id,signature])).rows[0].receipt;
   return {...result,...(link&&!result.replayed?{link}:{})};
  },{capability:manage?"portal.decide":"education.manage",lock:c.op==="save"&&!!c.aiDraftKey});
 }catch(error){
  if(error instanceof Error&&/^REPORT_[A-Z_]+$/.test(error.message))throw new ApiError(error.message,error.message==="REPORT_DENIED"?403:409);
  if((error as {code?:string}).code==="23505")throw new ApiError("REPORT_CONFLICT",409);
  throw error;
 }
}

// No portal identity or token is carried in a URL path, cookie or shared storage.
export async function readFamily(raw:unknown){
 const parsed=readerInput.safeParse(raw);
 if(!parsed.success)throw denied();
 const c=parsed.data;
 const pair=c.op==="pair"?{session:token(),code:randomInt(10000000,100000000).toString()}:undefined;
 const command=c.op==="pair"?{op:c.op,linkHash:digest(c.link),sessionHash:digest(pair!.session),challengeHash:digest(pair!.code)}:
  {...c,session:undefined,sessionHash:digest(c.session)};
 const data=await withDatabaseContext({kind:"system"},async db=>(await db.query("select public.service_report($1) data",[command])).rows[0].data);
 if(!data)throw denied();
 return pair??data;
}
