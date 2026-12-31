import {z} from "zod";
import {ApiError,apiRoute,requireApiCapability} from "@/lib/api";
import {getCurrentSession} from "@/lib/auth";
import {withAiActor} from "@/lib/ai/repository";
import {mutationIsTrusted} from "@/lib/request-security";
import {readAiJson} from "@/lib/ai/http";

const headers={"Cache-Control":"private, no-store"};
const amount=z.string().regex(/^\d{1,12}([.]\d{1,2})?$/);
const revision=z.strictObject({id:z.uuid(),requestKey:z.uuid(),revision:z.number().int().positive(),
 subtotal:amount,discount:amount,quantity:z.coerce.number().int().min(1).max(99999),
 zh:z.string().max(2000),en:z.string().max(2000),reason:z.string().trim().min(1).max(500)});
async function actor(){
 await requireApiCapability("finance.quote.create");
 const a=await getCurrentSession();
 if(!a||a.authorization.aal!=="aal2")throw new ApiError("QUOTE_DENIED",403);
 return a;
}
export const POST=apiRoute(async(req:Request)=>{
 if(!mutationIsTrusted(req))throw new ApiError("UNTRUSTED_ORIGIN",403);
 const a=await actor(),parsed=revision.safeParse(await readAiJson(req,24000));
 if(!parsed.success)throw new ApiError("QUOTE_INVALID",400);
 try{
  const result=await withAiActor(a,async db=>(await db.query("select public.revise_commercial_quote($1,$2) result",[parsed.data,a.id])).rows[0].result);
  return Response.json(result,{headers});
 }catch(e){
  if(e instanceof Error&&e.message.startsWith("QUOTE_"))throw new ApiError("QUOTE_CONFLICT",409);
  throw e;
 }
},"QUOTE_FAILED");
export const GET=apiRoute(async(req:Request)=>{
 const a=await actor(),params=new URL(req.url).searchParams;
 const query=z.object({id:z.uuid(),page:z.coerce.number().int().positive().max(10000)}).safeParse(Object.fromEntries(params));
 if(!query.success)throw new ApiError("QUOTE_INVALID",400);
 const rows=await withAiActor(a,async db=>(await db.query(`select v.version,v.total_amount::text as total,v.change_note as note,
   case when v.bundle_id is null then v.line_items->0->>'quantity' end as quantity
   from public.quote_versions v join public.quotes q on q.id=v.quote_id and q.workspace_id=v.workspace_id
   where q.id=$1 and q.archived_at is null and public.can_access_owned_record(q.workspace_id,'QUOTE',q.id,q.owner_id,true)
   and (q.buyer_contact_id is null or public.contact_record_access(q.buyer_contact_id,true))
   order by v.version desc limit 6 offset $2`,[query.data.id,(query.data.page-1)*5])).rows);
 return Response.json({items:rows.slice(0,5),more:rows.length>5},{headers});
},"QUOTE_FAILED");
