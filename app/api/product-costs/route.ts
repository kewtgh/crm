import {apiRoute,ApiError} from "@/lib/api";
import {requireFinanceSession} from "@/lib/finance-guidance";
import {getCurrentSession} from "@/lib/auth";
import {readAiJson} from "@/lib/ai/http";
import {mutationIsTrusted} from "@/lib/request-security";
import {readCosts,writeCost} from "@/lib/product-cost-repository";

const headers={"cache-control":"private, no-store","referrer-policy":"no-referrer"};
async function actor(){
 const current=await getCurrentSession();
 if(!current)throw new ApiError("AUTH_REQUIRED",401);
 requireFinanceSession(current.user);
 return current;
}
export const GET=apiRoute(async(request:Request)=>{
 const params=new URL(request.url).searchParams;
 if(params.size!==new Set(params.keys()).size)throw new ApiError("COST_INVALID",400);
 if(!params.get("status"))params.delete("status");
 return Response.json(await readCosts(await actor(),Object.fromEntries(params)),{headers});
},"COST_UNAVAILABLE");
export const POST=apiRoute(async(request:Request)=>{
 if(!mutationIsTrusted(request))throw new ApiError("UNTRUSTED_ORIGIN",403);
 return Response.json(await writeCost(await actor(),await readAiJson(request,98304)),{headers});
},"COST_UNAVAILABLE");
