import {apiRoute,ApiError} from "@/lib/api";
import {readAiJson,requireAiApiActor} from "@/lib/ai/http";
import {mutationIsTrusted} from "@/lib/request-security";
import {changePlan,listPlans} from "@/lib/product-strategy-repository";

const headers={"cache-control":"private, no-store","referrer-policy":"no-referrer"};
export const GET=apiRoute(async(request:Request)=>{
 const actor=await requireAiApiActor("catalog.manage");
 const params=new URL(request.url).searchParams;
 if(params.size!==new Set(params.keys()).size)throw new ApiError("PLAN_INVALID",400);
 for(const k of ["status","from","to"])if(params.get(k)==="")params.delete(k);
 return Response.json(await listPlans(actor,Object.fromEntries(params)),{headers});
},"PLAN_UNAVAILABLE");
export const POST=apiRoute(async(request:Request)=>{
 if(!mutationIsTrusted(request))throw new ApiError("UNTRUSTED_ORIGIN",403);
 const actor=await requireAiApiActor("catalog.manage");
 return Response.json(await changePlan(actor,await readAiJson(request,24576)),{headers});
},"PLAN_UNAVAILABLE");
