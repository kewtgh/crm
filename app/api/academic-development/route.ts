import { NextResponse } from "next/server";
import { apiRoute, ApiError, requireApiCapability } from "@/lib/api";
import { mutationIsTrusted } from "@/lib/request-security";
import { academicCommand, academicQuery } from "@/lib/academic-development";
import { readAcademicDevelopment, saveAcademicDevelopment } from "@/lib/academic-development-repository";
import { DatabaseRequestError } from "@/lib/db/gateway";

export const GET=apiRoute(async (request:Request)=>{
  await requireApiCapability("education.view");
  const input=academicQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if(!input.success)throw new ApiError("ACADEMIC_INVALID",400);
  const result=await readAcademicDevelopment(input.data);
  if(!result)throw new ApiError("STUDENT_NOT_FOUND",404);
  return NextResponse.json(result,{headers:{"Cache-Control":"private, no-store"}});
},"ACADEMIC_LOAD_FAILED");

export const POST=apiRoute(async (request:Request)=>{
  if(!mutationIsTrusted(request))throw new ApiError("UNTRUSTED_ORIGIN",403);
  await requireApiCapability("education.manage");
  const input=academicCommand.safeParse(await request.json().catch(()=>null));
  if(!input.success)throw new ApiError("ACADEMIC_INVALID",400);
  const command=input.data;
  if(command.operation==="review" && command.data.operation!=="link" && command.data.task_due_at)await requireApiCapability("tasks.manage");
  try {
    return NextResponse.json({item:await saveAcademicDevelopment(command)});
  } catch(error){
    if(error instanceof DatabaseRequestError){
      if(["RECORD_CONFLICT","SUCCESS_VERSION_CONFLICT","SUCCESS_REQUEST_CONFLICT"].includes(error.code))throw new ApiError("RECORD_CONFLICT",409);
      if(error.code==="PERMISSION_DENIED")throw new ApiError(error.code,403);
      if(error.code.startsWith("ACADEMIC_"))throw new ApiError(error.code,422);
    }
    throw error;
  }
},"ACADEMIC_SAVE_FAILED");
