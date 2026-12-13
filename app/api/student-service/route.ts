import {submitStudentSuggestion} from "@/lib/ai/student-submit";
import {requireAiApiActor} from "@/lib/ai/http";
import {NextResponse} from "next/server";
import {z} from "zod";
import {ApiError,apiRoute,requireApiCapability} from "@/lib/api";
import {mutationIsTrusted} from "@/lib/request-security";
import {databaseJson,DatabaseRequestError} from "@/lib/db/gateway";
import {getSuccessCase} from "@/lib/student-success-repository";
import {serviceBrief,serviceInbox,serviceHistory,serviceSave,serviceTargets} from "@/lib/student-service";

const query=z.strictObject({caseId:z.uuid(),resource:z.enum(["brief","history","targets"]),
  q:z.string().max(80).optional(),refresh:z.coerce.number().int().nonnegative().optional(),page:z.coerce.number().int().min(1).max(100000).default(1)});

async function get(request:Request){
  const user=await requireApiCapability("education.view");
  const values=Object.fromEntries(new URL(request.url).searchParams);
  if(values.resource==="inbox"){
    const inbox=z.strictObject({resource:z.literal("inbox"),page:z.coerce.number().int().positive().max(100000)}).safeParse(values);
    if(!inbox.success)throw new ApiError("SUCCESS_INPUT_INVALID",400);
    const params=new URLSearchParams({recipient_id:"eq."+user.id,response:"is.null",kind:"eq.HANDOVER",select:"case_id",
      order:"recorded_at.asc,id.asc",offset:String((inbox.data.page-1)*20),limit:"20"});
    const pending=z.array(z.object({case_id:z.uuid()})).parse(await databaseJson("/db/table/student_service_event_records?"+params,{dateOnly:true}));
    if(!pending.length)return NextResponse.json({items:[],more:false});
    const cases=await databaseJson("/db/table/student_success_records?"+new URLSearchParams({
      id:"in.("+pending.map(row=>row.case_id).join(",")+")",select:"id,student_name_en,student_name_zh,cohort_name_en,cohort_name_zh",order:"created_at.asc,id.asc"}));
    return NextResponse.json({...serviceInbox.parse({items:cases}),more:pending.length===20});
  }
  const parsed=query.safeParse(values);
  if(!parsed.success)throw new ApiError("SUCCESS_INPUT_INVALID",400);
  const {caseId,resource,page,q}=parsed.data;
  const parent=await getSuccessCase(caseId);
  if(!parent)throw new ApiError("SUCCESS_NOT_FOUND",404);
  const params=new URLSearchParams({offset:String((page-1)*20),limit:"20"});
  if(resource==="history"){
    params.set("or","(case_id.eq."+caseId+",destination_id.eq."+caseId+")");
    params.set("order","recorded_at.desc,id.desc");
    return NextResponse.json(serviceHistory.parse({items:await databaseJson("/db/table/student_service_event_records?"+params,{dateOnly:true})}));
  }
  if(resource==="targets"){
    await requireApiCapability("education.manage");
    if(!parent.can_edit)throw new ApiError("SUCCESS_UPDATE_FORBIDDEN",403);
    params.set("student_id","eq."+parent.student_id);
    params.set("id","neq."+caseId);
    params.set("can_edit","eq.true");
    params.set("status","in.(PLANNING,ACTIVE,PAUSED)");
    params.set("order","created_at.desc,id.asc");
    const search=q?.replace(/[*,()%_]/g," ").trim();
    if(search)params.set("or","("+["cohort_name_en","cohort_name_zh","product_name_en","product_name_zh"].map(name=>name+".ilike.*"+search+"*").join(",")+")");
    return NextResponse.json(serviceTargets.parse({items:await databaseJson("/db/table/student_success_records?"+params)}));
  }
  const data=await databaseJson("/db/rpc/student_service_brief",{method:"POST",body:JSON.stringify({target_case:caseId})});
  if(!data)throw new ApiError("SUCCESS_NOT_FOUND",404);
  return NextResponse.json(serviceBrief.parse(data));
}

async function post(request:Request){
  if(!mutationIsTrusted(request))throw new ApiError("UNTRUSTED_ORIGIN",403);
  await requireApiCapability("education.manage");
  const raw=await request.json().catch(()=>null);
  if(raw?.aiDraftKey!==undefined)return NextResponse.json(await submitStudentSuggestion(await requireAiApiActor("ai.use"),raw,"service"));
  const input=serviceSave.safeParse(raw);
  if(!input.success)throw new ApiError("SUCCESS_INPUT_INVALID",400);
  const {caseId,expectedRevision,command,requestKey}=input.data;
  if(("task" in command&&command.task)||(command.kind==="ASSIGN"&&Object.keys(command.decisions)
    .some(key=>key.startsWith("TASK:")&&command.decisions[key]==="REASSIGN")))await requireApiCapability("tasks.manage");
  try{
    const receipt=await databaseJson("/db/rpc/save_student_service",{method:"POST",body:JSON.stringify({
      target_case:caseId,expected_revision:expectedRevision,command,p_request_key:requestKey})});
    const item=z.object({id:z.uuid(),caseId:z.literal(caseId),taskId:z.uuid().optional(),checkinId:z.uuid().optional(),destinationId:z.uuid().optional()}).parse(receipt);
    return NextResponse.json({item});
  }catch(error){
    if(error instanceof DatabaseRequestError&&/^(SUCCESS_|SERVICE_|CONSTRAINT_VIOLATION)/.test(error.code)){
      throw new ApiError(error.code,error.code.endsWith("_FORBIDDEN")?403:error.code.endsWith("_CONFLICT")?409:400);
    }
    throw error;
  }
}
export const GET=apiRoute(get,"SUCCESS_LOAD_FAILED");
export const POST=apiRoute(post,"SUCCESS_SAVE_FAILED");
