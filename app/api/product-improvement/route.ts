import {apiRoute,ApiError,requireApiCapability} from "@/lib/api";
import {readAiJson,requireAiApiActor} from "@/lib/ai/http";
import {mutationIsTrusted} from "@/lib/request-security";
import {readImprovement,changeImprovement} from "@/lib/product-improvement-repository";
import {improvementCommand} from "@/lib/product-improvement";

const headers={"cache-control":"private, no-store","referrer-policy":"no-referrer"};
export const GET=apiRoute(async(request:Request)=>{
 const actor=await requireAiApiActor("education.view");
 const params=new URL(request.url).searchParams;
 if(params.size!==new Set(params.keys()).size)throw new ApiError("IMPROVEMENT_INVALID",400);
 return Response.json(await readImprovement(actor,Object.fromEntries(params)),{headers});
},"IMPROVEMENT_UNAVAILABLE");
export const POST=apiRoute(async(request:Request)=>{
 if(!mutationIsTrusted(request))throw new ApiError("UNTRUSTED_ORIGIN",403);
 const actor=await requireAiApiActor("education.manage");
 const input=improvementCommand.safeParse(await readAiJson(request,24576));
 if(!input.success)throw new ApiError("IMPROVEMENT_INVALID",400);
 const {op}=input.data;
 if(!["need","approveNeed","withdrawNeed","propose"].includes(op))await requireApiCapability("catalog.manage");
 if(["move","review"].includes(op))await requireApiCapability("approvals.decide");
 if(["task","link","unlink"].includes(op))await requireApiCapability("tasks.manage");
 return Response.json(await changeImprovement(actor,input.data),{headers});
},"IMPROVEMENT_SAVE_FAILED");
