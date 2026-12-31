import {z} from "zod";
import {apiRoute,ApiError,requireApiCapability} from "@/lib/api";
import {getCurrentSession} from "@/lib/auth";
import {withAiActor} from "@/lib/ai/repository";
import {mutationIsTrusted} from "@/lib/request-security";
import {readAiJson} from "@/lib/ai/http";

const entity=z.uuid(), ref=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:/-]{2,127}$/);
const base={entity,revision:z.int().nonnegative(),requestKey:z.uuid()};
const schema=z.union([
 z.strictObject({op:z.literal("READ"),entity}),
 z.strictObject({...base,op:z.enum(["SUBMIT","PREVIEW"]),operation:z.enum(["ACTIVATE","WITHDRAW"]),
  instrument:ref,approval:ref,starts:z.iso.datetime(),expires:z.iso.datetime(),reviewer:z.uuid()}),
 z.strictObject({...base,op:z.enum(["DECLINE","CANCEL","APPROVE"]),id:z.uuid()})
]);

export const POST=apiRoute(async(req:Request)=>{
 if(!mutationIsTrusted(req))throw new ApiError("UNTRUSTED_ORIGIN",403);
 await requireApiCapability("revenue.configuration.view");
 const actor=await getCurrentSession();
 if(actor&&actor.authorization.aal!=="aal2")throw new ApiError("MFA_REQUIRED",403);
 if(!actor||!["SUPER_ADMIN","ADMIN"].includes(actor.authorization.role))throw new ApiError("POLICY_DENIED",403);
 const body=schema.safeParse(await readAiJson(req,4096));
 if(!body.success)throw new ApiError("INVALID_REQUEST",400);
 try{
  const result=await withAiActor(actor,async db=>(await db.query("select public.economic_policy_request($1,$2) result",[body.data,actor.id])).rows[0].result,{capability:"revenue.configuration.view"});
  return Response.json(result,{headers:{"Cache-Control":"private, no-store"}});
 }catch(e){
  const code=(e as Error).message;
  if(code==="POLICY_DENIED")throw new ApiError("POLICY_DENIED",403);
  if(code==="MANDATE_INVALID"||code==="MANDATE_CONFLICT")throw new ApiError(code,409);
  throw e;
 }
});
