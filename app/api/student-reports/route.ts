import {NextResponse} from "next/server";
import {ApiError,apiRoute,requireApiCapability} from "@/lib/api";
import {readAiJson,requireAiApiActor} from "@/lib/ai/http";
import {changeReport,loadReports} from "@/lib/student-report-repository";
import {mutationIsTrusted} from "@/lib/request-security";
import {applicationOrigin} from "@/lib/application-origin.mjs";
import {reportCommand} from "@/lib/student-reports";

const headers={"cache-control":"private, no-store","referrer-policy":"no-referrer"};
export const GET=apiRoute(async(request:Request)=>{
 const actor=await requireAiApiActor("education.manage");
 return NextResponse.json(await loadReports(actor,Object.fromEntries(new URL(request.url).searchParams)),{headers});
},"REPORT_LOAD_FAILED");
export const POST=apiRoute(async(request:Request)=>{
 if(!mutationIsTrusted(request))throw new ApiError("UNTRUSTED_ORIGIN",403);
 const actor=await requireAiApiActor("education.manage");
 const input=reportCommand.safeParse(await readAiJson(request,64*1024));
 if(!input.success)throw new ApiError("REPORT_INVALID",400);
 const {op}=input.data;
 if(!["save","submit","correct"].includes(op))await requireApiCapability("portal.decide");
 if(op==="approve")await requireApiCapability("approvals.decide");
 if(op==="notify")await requireApiCapability("messages.manage");
 if(op==="consult")await requireApiCapability("leads.manage");
 if(op==="task")await requireApiCapability("tasks.manage");
 const {link,...receipt}=await changeReport(actor,input.data);
 return NextResponse.json({...receipt,...(link?{access:applicationOrigin(request.url)+"/portal/report#"+link}:{})},{headers});
},"REPORT_SAVE_FAILED");
