import {apiRoute,ApiError} from "@/lib/api";
import {getCurrentSession} from "@/lib/auth";
import {readAiJson} from "@/lib/ai/http";
import {mutationIsTrusted} from "@/lib/request-security";
import {readSpec,writeSpec} from "@/lib/product-specification-repository";

const headers={"cache-control":"private, no-store","referrer-policy":"no-referrer"};
async function actor(){
 const current=await getCurrentSession();
 if(!current)throw new ApiError("AUTH_REQUIRED",401);
 return current;
}
export const GET=apiRoute(async(request:Request)=>{
 const params=new URL(request.url).searchParams;
 if(params.size!==new Set(params.keys()).size)throw new ApiError("SPEC_INVALID",400);
 return Response.json(await readSpec(await actor(),Object.fromEntries(params)),{headers});
},"SPEC_UNAVAILABLE");
export const POST=apiRoute(async(request:Request)=>{
 if(!mutationIsTrusted(request))throw new ApiError("UNTRUSTED_ORIGIN",403);
 return Response.json(await writeSpec(await actor(),await readAiJson(request,98304)),{headers});
},"SPEC_UNAVAILABLE");
