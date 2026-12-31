import {NextResponse} from "next/server";
import {apiRoute,ApiError,requireApiCapability,requireApiRole} from "@/lib/api";
import {databaseJson,DatabaseRequestError} from "@/lib/db/gateway";
import {requireFinanceSession} from "@/lib/finance-guidance";
import {mutationIsTrusted} from "@/lib/request-security";
import {configurationCommand,configurationIssues} from "@/lib/revenue-configuration-input";

function rejected(code:string,status:number,issues:{path:string;reason:string}[]=[]):never {
 throw new ApiError(code,status,undefined,issues.length?{field:issues[0].path,issues}:undefined);
}
function databaseFailure(error:unknown,period=false):never {
 if(!(error instanceof DatabaseRequestError))throw error;
 const {code}=error;
 switch(code){
  case "REVENUE_PERIOD_IN_USE":case "REVENUE_LAST_GOVERNOR":case "REVENUE_INPUT_INVALID":return rejected(code,409);
  case "REVENUE_CONTROL_PAIR":return rejected(code,409,[{path:"data.checker",reason:"pair"}]);
  case "REVENUE_CONTROL_EXPIRY":return rejected(code,409,[{path:"data.until",reason:"expiry"}]);
  case "REVENUE_CONTROL_STAFF":return rejected(code,409,[{path:"data.username",reason:"membership"}]);
  case "REVENUE_CONTROL_DUPLICATE":return rejected(code,409,[{path:"data.duty",reason:"duplicate"}]);
  case "REVENUE_SELF_ASSIGNMENT_FORBIDDEN":return rejected(code,403);
  case "REVENUE_CURRENCY_INVALID":return rejected(code,400,[{path:"data.profile.allowed_currencies",reason:"currency"}]);
  case "REVENUE_TIMEZONE_INVALID":return rejected(code,409,[{path:"data.profile.business_timezone",reason:"timezone"}]);
  case "REVENUE_MEMBERSHIP_REQUIRED":return rejected(code,409,[{path:"data.owner",reason:"membership"},{path:"data.approver",reason:"membership"}]);
  case "REVENUE_PERIOD_INVALID":return rejected(code,400,[{path:"data.end_on",reason:"order"}]);
  case "REVENUE_PERIOD_OVERLAP":return rejected(code,409,[{path:"data.start_on",reason:"overlap"},{path:"data.end_on",reason:"overlap"}]);
  case "RECORD_CONFLICT":return rejected(code,409,period?[{path:"data.period_key",reason:"duplicate"}]:[]);
  case "REVENUE_AAL2_REQUIRED":case "MFA_REQUIRED":return rejected("MFA_REQUIRED",403);
  case "REVENUE_AUTHORITY_REQUIRED":case "ROLE_FORBIDDEN":case "REVENUE_SELF_APPROVAL_FORBIDDEN":
  case "REVENUE_PROFILE_REQUIRED":case "DATABASE_PERMISSION_DENIED":return rejected("REVENUE_AUTHORITY_REQUIRED",403);
  case "REVENUE_STALE_APPROVAL":case "REVENUE_REVIEW_INVALID":case "REVENUE_VERSION_CONFLICT":
  case "REVENUE_PROVISIONING_INVALID":case "REVENUE_PROFILE_INACTIVE":case "REQUEST_KEY_REUSED":
  case "CONSTRAINT_VIOLATION":return rejected(code,409);
  default:throw new ApiError("REVENUE_OPERATION_FAILED",502);
 }
}
async function get(){
 const user=await requireApiCapability("revenue.configuration.view");
 requireFinanceSession(user);
 try{
  const snapshot=await databaseJson<Record<string,unknown>>("/db/rpc/revenue_admin_configuration_read",{method:"POST",body:"{}"});
  return NextResponse.json({...snapshot,aal:user.aal},{headers:{"cache-control":"private, no-store"}});
 }catch(error){databaseFailure(error);}
}
async function post(request:Request){
 if(!mutationIsTrusted(request))throw new ApiError("UNTRUSTED_ORIGIN",403);
 const user=await requireApiCapability("revenue.configuration.manage");
 requireFinanceSession(user);
 await requireApiRole("ADMIN","SUPER_ADMIN");
 const parsed=configurationCommand.safeParse(await request.json().catch(()=>null));
 if(!parsed.success)rejected("REVENUE_INPUT_INVALID",400,configurationIssues(parsed.error));
 const {command,entity,data,requestKey}=parsed.data;
 try{
  await databaseJson("/db/rpc/revenue_admin_configuration_command",{method:"POST",body:JSON.stringify({command,entity,data,request_key:requestKey})});
  return NextResponse.json({accepted:true});
 }catch(error){databaseFailure(error,command==="PERIOD_CREATE"||command==="PERIOD_EDIT");}
}
export const GET=apiRoute(get,"REVENUE_LOAD_FAILED");
export const POST=apiRoute(post,"REVENUE_OPERATION_FAILED");
