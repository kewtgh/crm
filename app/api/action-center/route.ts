import {submitStudentSuggestion} from "@/lib/ai/student-submit";
import {requireAiApiActor} from "@/lib/ai/http";
import {NextResponse} from "next/server";
import {z} from "zod";
import {ApiError,apiRoute,requireApiUser,requireApiCapability} from "@/lib/api";
import {loadActionCenter} from "@/lib/action-center-repository";
import {actionFilters,actionTask} from "@/lib/student-actions";
import {studentActions} from "@/lib/student-action-repository";
import {mutationIsTrusted} from "@/lib/request-security";
import {databaseJson,DatabaseRequestError} from "@/lib/db/gateway";

async function get(request:Request){
  const {resource,...query}=Object.fromEntries(new URL(request.url).searchParams);
  if(resource==="students"){
    await requireApiCapability("education.view");
    const filters=actionFilters.safeParse(query);
    if(!filters.success)throw new ApiError("SUCCESS_INPUT_INVALID",400);
    const result=await studentActions(filters.data);
    if(!result)throw new ApiError("SUCCESS_NOT_FOUND",404);
    return NextResponse.json(result);
  }
  const user=await requireApiUser();
  return NextResponse.json(await loadActionCenter(user));
}

async function post(request:Request){
  if(!mutationIsTrusted(request))throw new ApiError("UNTRUSTED_ORIGIN",403);
  await requireApiCapability("education.manage");
  await requireApiCapability("tasks.manage");
  const raw=await request.json().catch(()=>null);
  if(raw?.aiDraftKey!==undefined)return NextResponse.json(await submitStudentSuggestion(await requireAiApiActor("ai.use"),raw,"action"));
  const body=actionTask.safeParse(raw);
  if(!body.success)throw new ApiError("SUCCESS_INPUT_INVALID",400);
  const {subject,origin,source,expectedRevision,cycle,task,requestKey}=body.data;
  try{
    const item=await databaseJson("/db/rpc/create_student_action_task",{method:"POST",body:JSON.stringify({
      subject,origin,source,expected_revision:expectedRevision,cycle,task,p_request_key:requestKey,
    })});
    return NextResponse.json({item:z.object({taskId:z.uuid()}).parse(item)});
  }catch(error){
    if(error instanceof DatabaseRequestError&&/^(SUCCESS_|SERVICE_|CONSTRAINT_VIOLATION)/.test(error.code)){
      throw new ApiError(error.code,error.code.endsWith("_FORBIDDEN")?403:error.code.endsWith("_CONFLICT")?409:400);
    }
    throw error;
  }
}
export const GET=apiRoute(get,"ACTION_CENTER_FAILED");
export const POST=apiRoute(post,"SUCCESS_SAVE_FAILED");
