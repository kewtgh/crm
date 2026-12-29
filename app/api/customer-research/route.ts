import {NextResponse} from "next/server";
import {ApiError,apiRoute,requireApiCapability} from "@/lib/api";
import {readAiJson,requireAiApiActor} from "@/lib/ai/http";
import {commitResearch,loadResearch} from "@/lib/customer-research-repository";
import {mutationIsTrusted} from "@/lib/request-security";
import {researchCommand} from "@/lib/customer-research";

const headers={"cache-control":"private, no-store","referrer-policy":"no-referrer"};
export const GET=apiRoute(async(request:Request)=>{
 const actor=await requireAiApiActor("education.view");
 return NextResponse.json(await loadResearch(actor,Object.fromEntries(new URL(request.url).searchParams)),{headers});
},"RESEARCH_LOAD_FAILED");
export const POST=apiRoute(async(request:Request)=>{
 if(!mutationIsTrusted(request))throw new ApiError("UNTRUSTED_ORIGIN",403);
 const actor=await requireAiApiActor("education.manage");
 const parsed=researchCommand.safeParse(await readAiJson(request,32*1024));
 if(!parsed.success)throw new ApiError("RESEARCH_INVALID",400);
 if(["create","status","member"].includes(parsed.data.op))await requireApiCapability("performance.manage");
 return NextResponse.json(await commitResearch(actor,parsed.data),{headers});
},"RESEARCH_SAVE_FAILED");
