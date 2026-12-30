import {z} from "zod";
import {withAiActor,type AiActor} from "./ai/repository";
import {ApiError} from "./api";

const id=z.uuid(),reference=z.string().trim().min(1).max(80);
const base={requestKey:id,duty:id};
const input=z.discriminatedUnion("op",[
 z.strictObject({...base,op:z.literal("create"),title:reference,quantity:z.string().regex(/^\d{1,10}(\.\d{1,4})?$/).refine(x=>/[1-9]/.test(x)),
 unit:z.enum(["HOUR","SESSION","DAY","PIECE","PERSON_VISIT"]),occurred:z.iso.date(),basis:reference,document:reference}),
 z.strictObject({...base,op:z.literal("submit"),id,revision:z.int().positive()})
]);
const filter=z.strictObject({duty:id.optional(),page:z.coerce.number().int().positive().max(10000).default(1)});
export async function assignedUsage(actor:AiActor,data:unknown,write=false){
 if(actor.authorization.role!=="OPERATIONS_SPECIALIST"||actor.authorization.aal!=="aal2")throw new ApiError("OPS_DENIED",403);
 const request=(write?input:filter).safeParse(data);
 if(!request.success)throw new ApiError("OPS_INVALID",400);
 const q=request.data;
 return withAiActor(actor,async db=>{
  const scopes=(await db.query("select * from public.assigned_product_work() where kind='USAGE' order by caption,duty")).rows;
  const scope=q.duty?scopes.find(r=>r.duty===q.duty):scopes[0];
  if(!scope)throw new ApiError("OPS_DENIED",403);
  if(!("op" in q)){
   const entries=(await db.query(`select id,revision,title,quantity,unit,
     to_char(occurred,'YYYY-MM-DD') as occurred,status
     from public.personal_usage($1,$2)`,[scope.duty,(q.page-1)*12])).rows;
   return {duty:scope.duty,options:scopes.map(({duty,caption})=>({duty,caption})),entries:entries.slice(0,12),more:entries.length>12};
  }
  const baseCmd={op:q.op,entity:scope.entity,requestKey:q.requestKey,reason:"Resource consumption"};
  const cmd=q.op==="submit"?{...baseCmd,id:q.id,revision:q.revision}:
   {...baseCmd,kind:"USAGE",title:q.title,resource:q.title,basis:q.basis,quantity:q.quantity,unit:q.unit,
    plan:scope.plan,product:scope.product,cohort:scope.cohort,origin:"OPERATIONS",document:q.document,line:"1",
    starts:q.occurred,ends:q.occurred,occurred:q.occurred};
  if(q.op==="submit"&&!(await db.query("select 1 where public.assigned_usage_owned($1,$2)",[scope.duty,q.id])).rowCount)
   throw new ApiError("OPS_DENIED",403);
  const result=(await db.query("select public.cost_commit($1,$2) r",[cmd,actor.id])).rows[0].r;
  return z.strictObject({id,revision:z.int(),replayed:z.boolean().optional()}).parse(result);
 }).catch(e=>{
  if(e instanceof ApiError)throw e;
  if(["COST_DENIED","AI_ACCESS_CHANGED"].includes(e.message))throw new ApiError("OPS_DENIED",403);
  if(/^COST_/.test(e.message)||e.code?.startsWith("23"))throw new ApiError("OPS_INVALID",409);
  throw new ApiError("OPS_UNAVAILABLE",503);
 });
}
