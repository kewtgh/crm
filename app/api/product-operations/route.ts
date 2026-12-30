import {assignedUsage} from "@/lib/assigned-usage";
import {apiRoute,ApiError} from "@/lib/api";
import {getCurrentSession} from "@/lib/auth";
import {readAiJson} from "@/lib/ai/http";
import {mutationIsTrusted} from "@/lib/request-security";
import {readOperations,writeOperation,observeOperations} from "@/lib/product-operations-repository";

const headers={"cache-control":"private, no-store","referrer-policy":"no-referrer"};
async function actor(){
 const current=await getCurrentSession();
 if(!current)throw new ApiError("AUTH_REQUIRED",401);
 return current;
}
export const GET=apiRoute(async(request:Request)=>{
 const params=new URL(request.url).searchParams;
 if(params.size!==new Set(params.keys()).size)throw new ApiError("OPS_INVALID",400);
 if(params.get("view")==="usage"){params.delete("view");return Response.json(await assignedUsage(await actor(),Object.fromEntries(params)),{headers});}
 if(!params.get("status"))params.delete("status");
 if(params.size===1&&params.has("observe"))return Response.json(await observeOperations(await actor(),params.get("observe")!),{headers});
 return Response.json(await readOperations(await actor(),Object.fromEntries(params)),{headers});
},"OPS_UNAVAILABLE");
export const POST=apiRoute(async(request:Request)=>{
 if(!mutationIsTrusted(request))throw new ApiError("UNTRUSTED_ORIGIN",403);
 if(new URL(request.url).searchParams.get("view")==="usage")return Response.json(await assignedUsage(await actor(),await readAiJson(request,4096),true),{headers});
 return Response.json(await writeOperation(await actor(),await readAiJson(request,98304)),{headers});
},"OPS_UNAVAILABLE");
