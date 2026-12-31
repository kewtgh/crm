import {apiRoute,ApiError} from "@/lib/api";
import {requireFinanceSession} from "@/lib/finance-guidance";
import {getCurrentSession} from "@/lib/auth";
import {readAiJson} from "@/lib/ai/http";
import {mutationIsTrusted} from "@/lib/request-security";
import {readEconomics,writeEconomics} from "@/lib/product-economics-repository";

const headers={"cache-control":"private, no-store","referrer-policy":"no-referrer"};
async function actor(){
 const current=await getCurrentSession();
 if(!current)throw new ApiError("AUTH_REQUIRED",401);
 requireFinanceSession(current.user);
 return current;
}
export const GET=apiRoute(async(request:Request)=>{
 const params=new URL(request.url).searchParams;
 if(params.size!==new Set(params.keys()).size)throw new ApiError("ECON_INVALID",400);
 return Response.json(await readEconomics(await actor(),Object.fromEntries(params)),{headers});
},"ECON_UNAVAILABLE");
export const POST=apiRoute(async(request:Request)=>{
 if(!mutationIsTrusted(request))throw new ApiError("UNTRUSTED_ORIGIN",403);
 return Response.json(await writeEconomics(await actor(),await readAiJson(request,8192)),{headers});
},"ECON_UNAVAILABLE");
