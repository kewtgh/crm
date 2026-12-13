import {NextResponse} from "next/server";
import {ApiError,apiRoute} from "@/lib/api";
import {readAiJson} from "@/lib/ai/http";
import {applyAccountRecoveryRateLimit} from "@/lib/account-recovery-rate-limit";
import {loginThrottleIdentity} from "@/lib/login-rate-limit";
import {digest} from "@/lib/report-evidence";
import {readFamily} from "@/lib/student-report-repository";
import {originIsTrusted} from "@/lib/request-security";

export const POST=apiRoute(async(request:Request)=>{
 if(!originIsTrusted(request))throw new ApiError("UNTRUSTED_ORIGIN",403);
 const input=await readAiJson(request);
 if(input&&typeof input==="object"&&"op" in input&&input.op==="pair"){
  const identity=await loginThrottleIdentity(request,"report-device/"+digest(JSON.stringify(input)));
  const limit=await applyAccountRecoveryRateLimit({...identity,sourceHash:digest("report-device/"+identity.sourceHash)});
  if(!limit.allowed)throw new ApiError("TOO_MANY_ATTEMPTS",429);
 }
 const result=await readFamily(input);
 return NextResponse.json(result,{headers:{"cache-control":"private, no-store","referrer-policy":"no-referrer",
   "x-robots-tag":"noindex, nofollow, noarchive","x-content-type-options":"nosniff"}});
},"REPORT_DENIED");
