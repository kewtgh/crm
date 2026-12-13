import {z} from "zod";
import {ApiError} from "../api";
import {hasCapability} from "../capabilities";
import {actionTask} from "../student-actions";
import {serviceSave} from "../student-service";
import {successGoalSaveSchema} from "../student-success-input";
import {successInterventionSaveSchema} from "../student-success-operations-input";
import {unsealAiValue,fingerprintAiRequest} from "./credentials";
import {findRun} from "./gateway";
import {draftBinding,type AiActor,withAiActor} from "./repository";
import {currentStudentContext} from "./student-evidence";
import {isStudentRoute,studentCatalog,validAnalysis} from "./student-contracts";

const review={aiDraftKey:z.uuid(),aiStep:z.int().min(0).max(3).default(0)};
const submission=z.union([
  z.strictObject({...review,operation:z.literal("goal"),input:successGoalSaveSchema}),
  z.strictObject({...review,operation:z.literal("intervention"),input:successInterventionSaveSchema}),
  serviceSave.extend(review),
  actionTask.extend(review)
]);

// This is only the reviewed branch of the original editors. The business RPC remains
// the sole writer. Bind one submission to one draft in the same transaction.
export async function submitStudentSuggestion(actor:AiActor,body:unknown,entry:"case"|"service"|"action"){
  const parsed=submission.safeParse(body);
  if(!parsed.success)throw new ApiError("AI_INVALID_INPUT",400);
  const value=parsed.data;
  const invalid=()=>new ApiError("AI_DRAFT_UNAVAILABLE",409);
  if(entry!==("operation" in value?"case":"command" in value?"service":"action"))throw invalid();
  return withAiActor(actor,async(db,ws)=>{
    const run=await findRun(db,actor,value.aiDraftKey);
    if(!run||run.route_key==="student.report.draft"||!isStudentRoute(run.route_key)||run.state!=="SUCCEEDED"||!run.output_envelope||
      (run.decision!=="ACCEPTED"&&run.decision!=="EDITED")||run.expires_at.getTime()<=Date.now())throw invalid();
    const task="task" in value||("command" in value&&value.command.kind==="TASK");
    if(!hasCapability(actor.authorization.role,"ai.use")||!hasCapability(actor.authorization.role,"education.view")||!hasCapability(actor.authorization.role,"ai.drafts.review")||task&&!hasCapability(actor.authorization.role,"tasks.manage"))throw new ApiError("CAPABILITY_FORBIDDEN",403);
    const signature=fingerprintAiRequest(value,run.student_submission??undefined);
    if(run.student_submission&&run.student_submission!==signature)throw new ApiError("AI_REQUEST_CONFLICT",409);
    const {view}=await currentStudentContext(db,ws,run,Boolean(run.student_submission));
    // Exact receipt recovery returns no previously visible business data.
    if(run.student_submission)return {saved:true,replayed:true};
    const output=studentCatalog[run.route_key].output.safeParse(JSON.parse(unsealAiValue(run.output_envelope,draftBinding(ws,run.id))));
    if(!output.success||!validAnalysis(output.data,view.evidence))throw invalid();
    const step=output.data.steps[value.aiStep];
    const source=view.evidence.find(f=>f.key===step?.key);
    if(!source||task&&step.step==="USE_TASK")throw invalid();
    if("task" in value){
      if(!view.tasks.some(t=>t.source_id===value.source&&t.student_id===value.subject&&t.cycle===value.cycle&&
        t.revision===value.expectedRevision&&t.origin===value.origin))throw invalid();
    }else{
      const c=view.cases.find(c=>c.id===("command" in value?value.caseId:value.input.data.case_id));
      if(!c||task&&c.openTasks>0||source.caseId&&source.caseId!==c.id||
        source.stage&&source.stage!==view.evidence.find(f=>f.key===c.key)?.stage)throw invalid();
    }
    const claimed=await db.query(`update public.ai_platform_runs set student_submission=$2
      where id=$1 and student_submission is null and output_envelope is not null and source_revision=$3
       and expires_at>clock_timestamp() and decision in ('ACCEPTED','EDITED')`,[run.id,signature,run.source_revision]);
    if(!claimed.rowCount)throw invalid();
    try{
      if("task" in value){
        await db.query("select public.create_student_action_task($1,$2,$3,$4,$5,$6,$7)",
          [value.subject,value.origin,value.source,value.expectedRevision,value.cycle,value.task,value.requestKey]);
      }else if("command" in value){
        const c=value.command;
        if(c.kind!=="TASK"&&(c.kind!=="VISIT"||c.health||c.task||c.rationale))throw invalid();
        await db.query("select public.save_student_service($1,$2,$3,$4)",[value.caseId,value.expectedRevision,c,value.requestKey]);
      }else if(value.operation==="goal"){
        const {id,data,expectedRevision,requestKey}=value.input;
        if(expectedRevision!==null||data.achieved_at||data.status!=="PLANNED")throw invalid();
        await db.query("select public.save_student_success_goal($1,null,$2,$3)",[id,data,requestKey]);
      }else{
        const {id,data,expectedRevision,requestKey,statusReason}=value.input;
        if(expectedRevision!==null||data.status!=="PLANNED"||data.outcome_note||data.completed_at||data.started_on)throw invalid();
        await db.query("select public.save_student_success_intervention($1,null,$2,$3,$4)",[id,data,requestKey,statusReason]);
      }
    }catch(error){
      if(error instanceof ApiError)throw error;
      if(error instanceof Error&&/^(success_|service_|record_conflict|related_record|student_)/i.test(error.message))throw new ApiError("AI_SOURCE_CHANGED",409);
      throw error;
    }
    return {saved:true};
  },{lock:true,capability:"education.manage"});
}
