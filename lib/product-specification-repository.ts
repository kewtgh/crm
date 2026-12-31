import {z} from "zod";
import type {PoolClient} from "pg";
import {ApiError} from "./api";
import {withAiActor,type AiActor} from "./ai/repository";
import {hasCapability} from "./capabilities";
import {querySchema,specCommand,type Target} from "./product-specification";

function denied():never{throw new ApiError("SPEC_DENIED",403);}
function failure(e:unknown):never{
 if(e instanceof ApiError)throw e;
 const {code,message}=e as {code:string;message:string};
 if(["SPEC_DENIED","AI_ACCESS_CHANGED"].includes(message))denied();
 if(["SPEC_CONFLICT","SPEC_LOCKED"].includes(message))throw new ApiError(message,409);
 if(["SPEC_INVALID","SPEC_INCOMPLETE"].includes(message))throw new ApiError(message,400);
 if(["23505","23503","23514","40001","40P01"].includes(code))throw new ApiError("SPEC_CONFLICT",409);
 throw new ApiError("SPEC_UNAVAILABLE",500);
}
const subjectSql={
 quote:`select q.revision::text||'/'||v.id stamp,q.product_id,v.id quote_version_id,v.bundle_id,v.line_items,
    q.status='DRAFT' and public.can_access_owned_record(q.workspace_id,'QUOTE',q.id,q.owner_id,true)
    and (q.buyer_contact_id is null or public.contact_record_access(q.buyer_contact_id,true))
    and (v.bundle_id is not null or not exists(select from public.quote_versions where quote_id=q.id and bundle_id is not null)) editable
    from public.quotes q join public.quote_versions v on v.quote_id=q.id and v.version=q.current_version where q.id=$1`,
 contract:`select updated_at::text stamp,product_id,source_quote_version_id quote_version_id,
    public.direct_spec_open(id) and status='DRAFT' and quote_id is null and signed_at is null and public.can_access_owned_record(workspace_id,'CONTRACT',id,owner_id,true)
    and (buyer_contact_id is null or public.contact_record_access(buyer_contact_id,true)) editable from public.contracts where id=$1`,
 cohort:`select revision::text stamp,product_id,status in ('DRAFT','RECRUITING') and public.improvement_manager() editable from public.product_cohorts where id=$1 and archived_at is null`
};
async function context(db:PoolClient,actor:AiActor,kind:Target,id:string,writing=false){
 const role=actor.authorization.role;
 if(kind==="quote"&&!hasCapability(role,writing?"finance.quote.create":"finance.view"))denied();
 if(kind==="contract"&&!hasCapability(role,writing?"contracts.manage":"contracts.view"))denied();
 if(kind==="cohort"&&writing&&(!hasCapability(role,"catalog.manage")||actor.authorization.aal!=="aal2"))denied();
 const {rows:[row]}=await db.query(subjectSql[kind],[id]);
 if(!row)denied();
 return row;
}
async function references(db:PoolClient,actor:AiActor,kind:Target,id:string){
 const row=await context(db,actor,kind,id);
 const viaQuote=kind==="contract"&&!!row.quote_version_id;
 const items=kind==="quote"&&row.bundle_id?row.line_items.flatMap((item:{productId:string;optional:boolean},index:number)=>item.optional===false?[{product:item.productId,line:index+1}]:[]):
  row.product_id?[{product:row.product_id,line:0}]:[];
 const editable=!!row.editable&&(kind==="quote"?hasCapability(actor.authorization.role,"finance.quote.create"):kind==="contract"?hasCapability(actor.authorization.role,"contracts.manage"):true);
 const {rows}=await db.query(`with refs as materialized (
    select distinct on (line) line,product_id,spec_id,scope_note from public.spec_references
    where quote_version_id=$1 or contract_id=$2 or cohort_id=$3 order by line,recorded desc
   ), lines as (select product,line from jsonb_to_recordset($4::jsonb) x(product uuid,line int) where not exists(select from refs)
    union select product,line from jsonb_to_recordset($4::jsonb) x(product uuid,line int) where not $5
    union select product_id,line from refs)
   select p.id product,p.name_zh zh,p.name_en en,l.line,r.scope_note note,
     case when a.id is not null then json_build_object('id',a.id,'title',a.title,'version',a.version,'status',a.status) end assigned,
     case when b.id is not null then json_build_object('id',b.id,'title',b.title,'version',b.version,'revision',b.revision) end current
   from lines l join public.products p on p.id=l.product and p.archived_at is null
   left join refs r on r.product_id=l.product and r.line=l.line
   left join public.product_specs a on a.id=r.spec_id
   left join public.product_specs b on b.product_id=p.id and b.status='PUBLISHED' order by l.line limit 81`,
   [row.quote_version_id??null,kind==="contract"?id:null,kind==="cohort"?id:null,JSON.stringify(items),viaQuote]);
 if(rows.length>80)throw new ApiError("SPEC_LIMIT",409);
 return {items:rows.map(r=>({...r,viaQuote,stamp:row.stamp,editable:editable&&(!r.assigned||kind==="cohort")&&r.current?.id!==r.assigned?.id}))};
}
const summary="s.id,s.version,s.title,s.status,s.revision,s.previous_id,s.published_at,s.author=app_auth.current_user_id() mine";
export async function readSpec(actor:AiActor,input:unknown){
 const parsed=querySchema.safeParse(input);
 if(!parsed.success)throw new ApiError("SPEC_INVALID",400);
 const q=parsed.data;
 return withAiActor(actor,async db=>{
  if("subject" in q)return references(db,actor,q.kind,q.subject);
  const {rows:[product]}=await db.query("select name_zh zh,name_en en from public.products where id=$1 and archived_at is null",[q.product]);
  if(!product)denied();
  const manage=hasCapability(actor.authorization.role,"catalog.manage")&&actor.authorization.aal==="aal2";
  const {rows:history}=await db.query(`select ${summary} from public.product_specs s where product_id=$1 order by version desc limit 11 offset $2`,[q.product,(q.page-1)*10]);
  const {rows:top}=await db.query(`select ${summary} from public.product_specs s where product_id=$1 and status<>'CANCELLED' order by version desc limit 2`,[q.product]);
  const latest=top.find(r=>r.published_at),working=top.find(r=>!r.published_at),current=top.find(r=>r.status==="PUBLISHED");
  const focus=q.focus??current?.id??working?.id??latest?.id;
  const {rows:details}=await db.query(`select ${summary},s.brief,coalesce(u.display_name_zh,u.display_name_en) author,
   coalesce((select json_agg(json_strip_nulls(json_build_object('kind',kind,'id',id,'title',title,'parent',parent_id,'stages',nullif(stage_links,'[]'),'properties',properties)) order by position)
    from public.spec_sections where spec_id=s.id),'[]') sections,
   coalesce((select json_agg(h) from (select action,reason,recorded,coalesce(a.display_name_zh,a.display_name_en) actor
    from public.spec_events e left join public.user_profiles a on a.user_id=e.actor where e.spec_id=s.id order by revision desc limit 30) h),'[]') events
   from public.product_specs s left join public.user_profiles u on u.user_id=s.author
   where s.product_id=$1 and s.id in ($2,$3)`,[q.product,focus,q.compare]);
  const selected=details.find(x=>x.id===focus),comparison=details.find(x=>x.id===q.compare);
  if((q.focus&&!selected)||(q.compare&&!comparison))denied();
  const strategy=manage?(await db.query("select id from public.product_plans where product_id=$1 and kind='strategy' and status='APPROVED'",[q.product])).rows[0]?.id:undefined;
  return {product,manage,current,working,latest,history:history.slice(0,10),more:history.length>10,selected,comparison,strategy};
 }).catch(failure);
}
export async function writeSpec(actor:AiActor,input:unknown){
 const parsed=specCommand.safeParse(input);
 if(!parsed.success)throw new ApiError("SPEC_INVALID",400);
 const data=parsed.data;
 return withAiActor(actor,async db=>{
  if(data.op==="bind")await context(db,actor,data.kind,data.subject,true);
  else if(actor.authorization.aal!=="aal2"||!hasCapability(actor.authorization.role,"catalog.manage")||
    (["approve","return","publish"].includes(data.op)&&!hasCapability(actor.authorization.role,"approvals.decide")))denied();
  const {rows:[row]}=await db.query("select public.spec_commit($1::jsonb,$2) receipt",[data,actor.id]);
  return z.strictObject({id:z.uuid(),revision:z.int(),ref:z.uuid().optional(),replayed:z.boolean().optional()}).parse(row.receipt);
 }).catch(failure);
}
