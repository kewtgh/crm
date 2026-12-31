import {z} from "zod";
import type {PoolClient} from "pg";
import {missingEntity} from "./finance-guidance";
import {ApiError} from "./api";
import {withAiActor,type AiActor} from "./ai/repository";
import {hasCapability} from "./capabilities";
import {economicsQuery,fallbackQueries} from "./product-economics-query";

const id=z.uuid(),date=z.iso.date(),currency=z.string().regex(/^[A-Z]{3}$/),note=z.string().trim().min(1).max(500);
const ids=z.string().max(147).transform(s=>s.toLowerCase().split(",")).pipe(z.array(id).min(1).max(4).refine(v=>new Set(v).size===v.length));
const common={entity:id,requestKey:id,basis:note};
const command=z.union([
 z.strictObject({...common,op:z.enum(["PROPOSE","APPROVE","REJECT"]),accrual:id,revision:z.int().nonnegative()}),
 z.strictObject({...common,op:z.literal("REVIEW"),product:id,cohort:id.optional(),from:date,to:date,currency,
  costReview:id,stamp:z.string().regex(/^[0-9a-f]{64}$/),coverage:z.enum(["ALL_EARNED","NONE_APPLICABLE"]),exclusions:note})
]);
const query=z.strictObject({
 entity:id.optional(),products:ids.optional(),cohorts:ids.optional(),from:date.optional(),to:date.optional(),currency:currency.optional(),
 source:z.enum(["revenue","channels","costs","usage"]).default("revenue"),
 page:z.coerce.number().int().min(1).max(5000).default(1),
 picker:z.enum(["product","cohort"]).optional(),q:z.string().max(100).optional()
}).refine(o=>!o.cohorts||o.products?.length===1);
const profile=z.strictObject({entity:id,name:z.string(),currencies:z.array(currency),can_cost:z.boolean()});
const row=z.record(z.string(),z.union([z.string(),z.boolean(),z.number(),z.null()]));
const payload=z.object({rows:z.array(row).max(8).nullable(),items:z.array(row).max(21).nullable(),
 changes:z.array(row).max(24).nullable(),observed:z.string(),total:row});
const option=z.strictObject({id,label:z.string()});
export type EconomicsRow=z.infer<typeof row>;
type Query=z.infer<typeof query>;
const capability="revenue.configuration.view";
function authorize(a:AiActor){
 if(a.authorization.aal!=="aal2"||!([capability,"finance.view","contracts.view","education.view","revenue.recognition.view"] as const)
  .every(k=>hasCapability(a.authorization.role,k)))throw new ApiError("ECON_DENIED",403);
}
function failure(e:unknown):never{
 if(e instanceof ApiError)throw e;
 const {message,code}=e as Error&{code:string};
 if(["ECON_DENIED","AI_ACCESS_CHANGED"].includes(message))throw new ApiError("ECON_DENIED",403);
 if(message==="ECON_CONFLICT"||code==="23505")throw new ApiError("ECON_CONFLICT",409);
 throw new ApiError("ECON_UNAVAILABLE",503);
}
const args=(q:Query)=>[q.entity,q.products,q.cohorts??[],q.from,q.to,q.currency];
async function analyze(db:PoolClient,q:Query){
 const result=payload.parse((await db.query(economicsQuery(q.source),[...args(q),(q.page-1)*20])).rows[0]);
 if(!result.rows)throw new ApiError("ECON_DENIED",403);
 return {...result,rows:result.rows,items:result.items?.slice(0,20)??[],changes:result.changes??[],more:result.items?.length===21};
}
async function independentFacts(db:PoolClient,q:Query){
 const rows=new Map<string,EconomicsRow>();
 for(const sql of fallbackQueries){
  await db.query("savepoint independent_fact");
  try{
   for(const x of z.array(row).parse((await db.query(sql,args(q))).rows)){
    const k=JSON.stringify([x.pid,x.cid,x.n]);
    rows.set(k,{...rows.get(k),...x,gate:"UNAVAILABLE"});
   }
  }catch{await db.query("rollback to independent_fact");}
  await db.query("release independent_fact");
 }
 if(!rows.size)throw new ApiError("ECON_UNAVAILABLE",503);
 return {rows:[...rows.values()],items:[],changes:[],total:{} as EconomicsRow,observed:new Date().toISOString(),more:false};
}

export async function readEconomics(a:AiActor,input:unknown){
 authorize(a);
 const request=query.safeParse(input);
 if(!request.success)throw new ApiError("ECON_INVALID",400);
 const q=request.data;
 return withAiActor(a,async db=>{
  const entities=z.array(profile).parse((await db.query("select * from public.economic_entities()")).rows);
  const current=entities.find(p=>p.entity===q.entity);
  if(!entities.length||q.entity&&!current)return missingEntity(db,a.authorization.role,"ECON_DENIED",!!q.entity);
  if(q.picker){
   const src=q.picker==="product"?"public.products":"public.product_cohorts";
   const options=z.array(option).parse((await db.query(`select * from (select id,concat_ws(' · ',code,nullif(name_zh,code),case when name_en is distinct from name_zh then nullif(name_en,code) end) label
    from `+src+` where archived_at is null`+(q.picker==="product"?"":" and product_id=$3")+`) p
    where strpos(lower(label),lower($1))>0 order by label,id limit 21 offset $2`,
    [q.q??"",(q.page-1)*20,...q.picker==="product"?[]:[q.products?.[0]]])).rows);
   return {options:options.slice(0,20),more:options.length===21};
  }
  const names=async(table:"products"|"product_cohorts",keys?:string[])=>keys?z.array(option).parse((await db.query(
   `select id,concat_ws(' · ',code,nullif(name_zh,code),case when name_en is distinct from name_zh then nullif(name_en,code) end) label from public.`+table+` where archived_at is null and id=any($1::uuid[])`+
   (table==="products"?"":" and product_id=$2"),table==="products"?[keys]:[keys,q.products?.[0]])).rows):[];
  const products=await names("products",q.products),cohorts=await names("product_cohorts",q.cohorts);
  if(products.length!==(q.products?.length??0)||cohorts.length!==(q.cohorts?.length??0))throw new ApiError("ECON_DENIED",403);
  const scope={entities,products,cohorts};
  if(!current||!q.products||!q.currency||!q.from||!q.to)return {...scope,report:null};
  if(!current.currencies.includes(q.currency)||q.from>q.to||Date.parse(q.to)-Date.parse(q.from)>365*86400000)
   throw new ApiError("ECON_INVALID",400);
  await db.query("savepoint comparison");
  try{return {...scope,report:await analyze(db,q)};}
  catch(e){
   if(e instanceof ApiError)throw e;
   await db.query("rollback to comparison");
   return {...scope,report:await independentFacts(db,q)};
  }
 },{capability}).catch(failure);
}
export type EconomicsData=Extract<Awaited<ReturnType<typeof readEconomics>>,{entities:unknown}>;

export async function writeEconomics(a:AiActor,input:unknown){
 authorize(a);
 const parsed=command.safeParse(input);
 if(!parsed.success)throw new ApiError("ECON_INVALID",400);
 const cmd=parsed.data;
 if(cmd.op!=="PROPOSE"&&!hasCapability(a.authorization.role,"approvals.decide"))throw new ApiError("ECON_DENIED",403);
 return withAiActor(a,async db=>{
  if(cmd.op==="REVIEW"){
   const r=await analyze(db,{...cmd,source:"channels",products:[cmd.product],cohorts:cmd.cohort?[cmd.cohort]:[],page:1});
   const current=r.rows.find(x=>x.n===0);
   if(current?.stamp!==cmd.stamp||current.cost_review!==cmd.costReview||current.coverage!==cmd.coverage)
    throw new ApiError("ECON_CONFLICT",409);
  }
  return z.strictObject({id,revision:z.int(),replayed:z.boolean().optional()}).parse(
   (await db.query("select public.economic_commit($1,$2) result",[cmd,a.id])).rows[0].result);
 },{capability}).catch(failure);
}
