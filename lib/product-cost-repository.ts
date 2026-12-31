import {z} from "zod";
import {missingEntity} from "./finance-guidance";
import {ApiError} from "./api";
import {withAiActor,type AiActor} from "./ai/repository";
import {hasCapability} from "./capabilities";

const id=z.uuid(),text=z.string().trim().min(1).max(600),date=z.iso.date();
const amount=z.string().regex(/^\d{1,16}(\.\d{1,2})?$/);
const selection={product:id,cohort:id.optional()};
const command=z.strictObject({
 entity:id,requestKey:id,reason:text,op:z.enum(["category","create","edit","submit","void","confirm","reject","allocate","reverse","review"]),
 ...z.object({id,revision:z.int().positive(),kind:z.enum(["USAGE","COST"]),title:text.max(120),description:text,parent:id,position:z.coerce.number().int().min(0).max(9999),enabled:z.boolean(),
 ...selection,plan:id,item:id,usage:id,replaces:id,category:id,resource:text,unit:text,quantity:text,occurred:date,starts:date,ends:date,
 currency:z.string().regex(/^[A-Z]{3}$/),amount,rate:text,rateFrom:date,rateTo:date,rateBasis:text,basis:text,origin:text.max(80),document:text.max(100),line:text.max(80),behavior:text,
 expected:text,checked:text,limitations:text,conclusion:text,adjustment:date,lines:z.array(z.strictObject({...selection,amount})).max(20)}).partial().shape
});
const query=z.strictObject({...z.object({...selection,entity:id,plan:id,focus:id,from:date,to:date,currency:text.max(3),status:text.max(24),
 view:z.enum(["overview","COST","USAGE","REVIEW","categories","commissions"]),picker:z.enum(["product","cohort","plan","item","category","usage","replaces","parent"]),
 q:text.max(100),page:z.coerce.number().int().min(1).max(10000)}).partial().shape});
const capability="revenue.configuration.view";
function authorize(a:AiActor){
 if(a.authorization.aal!=="aal2"||!([capability,"finance.view","catalog.manage"] as const).every(k=>hasCapability(a.authorization.role,k)))throw new ApiError("COST_DENIED",403);
}
function failure(e:unknown):never{
 if(e instanceof ApiError)throw e;
 const {message,code}=e as Error&{code:string};
 if(["COST_DENIED","AI_ACCESS_CHANGED"].includes(message))throw new ApiError("COST_DENIED",403);
 if(["COST_CONFLICT","COST_LOCKED","COST_INCOMPLETE","COST_EXCESS","COST_INVALID","COST_SOURCE"].includes(message))throw new ApiError(message,409);
 if(code==="23505")throw new ApiError("COST_DUPLICATE",409);
 if(["23503","23514","23502","22003","22P02","22008"].includes(code))throw new ApiError("COST_INVALID",400);
 throw new ApiError("COST_UNAVAILABLE",500);
}
export async function writeCost(a:AiActor,input:unknown){
 authorize(a);
 const parsed=command.safeParse(input);
 if(!parsed.success)throw new ApiError("COST_INVALID",400);
 if(["confirm","reject","review"].includes(parsed.data.op)&&!hasCapability(a.authorization.role,"approvals.decide"))throw new ApiError("COST_DENIED",403);
 return withAiActor(a,async db=>z.strictObject({id,revision:z.int(),replayed:z.boolean().optional()}).parse(
  (await db.query("select public.cost_commit($1,$2) result",[parsed.data,a.id])).rows[0].result),{capability}).catch(failure);
}
const profile=z.object({entity:id,name:text,currencies:z.array(z.string()),maker:z.boolean(),checker:z.boolean()});
const picker=z.object({id,label:z.string()});
const row=z.object({id}).catchall(z.union([z.string(),z.number(),z.boolean(),z.null()]));
const context=`left join public.products p on p.id=r.product_id and p.archived_at is null
 left join public.product_cohorts h on h.id=r.cohort_id and h.archived_at is null`;
const names=`concat_ws(' · ',p.code,nullif(p.name_zh,p.code),case when p.name_en is distinct from p.name_zh then nullif(p.name_en,p.code) end) product,concat_ws(' · ',h.code,nullif(h.name_zh,h.code),case when h.name_en is distinct from h.name_zh then nullif(h.name_en,h.code) end) cohort`;
const labels=`case when r.status='SCOPED' then public.cost_review_current(r.id) end valid,
 r.maker=app_auth.current_user_id() mine,${names},k.title category`;
export async function readCosts(a:AiActor,input:unknown){
 authorize(a);
 const parsed=query.safeParse(input);
 if(!parsed.success)throw new ApiError("COST_INVALID",400);
 const q=parsed.data,offset=((q.page??1)-1)*20;
 return withAiActor(a,async db=>{
  const read=async(sql:string,args:unknown[]=[])=>z.array(row).parse((await db.query(sql,args)).rows);
  const profiles=z.array(profile).parse((await db.query(`select reporting_entity_id entity,legal_name name,allowed_currencies currencies,
    public.revenue_has_authority(reporting_entity_id,'POLICY_OWNER') maker,public.revenue_has_authority(reporting_entity_id,'POLICY_APPROVER') checker
    from public.revenue_reporting_profiles where public.cost_access(reporting_entity_id) and status='ACTIVE' order by legal_name,id limit 51`)).rows);
  const selected=q.entity??(q.focus?(await db.query("select entity_id from public.cost_records where id=$1",[q.focus])).rows[0]?.entity_id:undefined);
  const info=profiles.find(p=>p.entity===selected)??(!q.focus&&!selected&&profiles.length===1&&
    (await db.query("select public.cost_default_allowed($1) ok",[profiles[0].entity])).rows[0].ok?profiles[0]:undefined);
  if(!info){
   if(!q.entity&&!q.focus&&!q.picker&&profiles.length>0)return {profiles};
   return missingEntity(db,a.authorization.role,"COST_DENIED",!!(q.entity||q.focus||q.picker));
  }
  // Validated UUID from the authorized profile, never interpolated from input.
  const entity="'"+info.entity+"'::uuid";
  if(q.picker){
   const sql={
    product:"select id,concat_ws(' · ',code,nullif(name_zh,code),case when name_en is distinct from name_zh then nullif(name_en,code) end) label from public.products where archived_at is null",
    cohort:"select id,concat_ws(' · ',code,nullif(name_zh,code),case when name_en is distinct from name_zh then nullif(name_en,code) end) label from public.product_cohorts where archived_at is null and product_id=$3",
    plan:"select id,title label from public.operating_plans where product_id=$3 and cohort_id is not distinct from $4::uuid and status not in ('DRAFT','IN_REVIEW')",
    item:"select id,title||' · '||unit label from public.operating_items where plan_id=$3 and unit is not null",
    category:"select c.id,concat_ws(' / ',p.title,c.title) label from public.cost_categories c left join public.cost_categories p on p.id=c.parent_id where c.enabled and coalesce(p.enabled,true) and c.entity_id="+entity,
    parent:"select id,title label from public.cost_categories where enabled and parent_id is null and entity_id="+entity,
    usage:"select id,'#'||number||' '||title||' · '||quantity||' '||unit label from public.cost_records where status='VERIFIED' and product_id=$3 and entity_id="+entity,
    replaces:"select id,'#'||number||' '||title label from public.cost_records where status='REVERSED' and entity_id="+entity
   }[q.picker];
   const args=[q.q??"",offset,...q.picker==="plan"?[q.product,q.cohort]:q.picker==="item"?[q.plan]:sql.includes("$3")?[q.product]:[]];
   const items=z.array(picker).parse((await db.query(`select * from (`+sql+`) o where strpos(lower(label),lower($1))>0 order by label,id limit 21 offset $2`,args)).rows);
   return {items:items.slice(0,20),more:items.length>20};
  }
  const args=[q.product,q.cohort,q.from,q.to,q.currency,q.plan,q.status];
  const filter=`r.entity_id=${entity} and ($1::uuid is null or (r.product_id=$1 and ($2::uuid is null or r.cohort_id=$2)) or (r.status<>'REVERSED' and exists(
   select from public.cost_splits s where s.record_id=r.id and s.batch=r.allocation and s.product_id=$1 and ($2::uuid is null or s.cohort_id=$2))))
   and ($2::uuid is null or $1::uuid is not null) and ($3::date is null or r.starts>=$3) and ($4::date is null or r.ends<=$4)
   and ($5::text is null or r.currency=$5) and ($6::uuid is null or r.plan_id=$6) and ($7::text is null or r.status=$7)`;
  let rows: z.infer<typeof row>[]=[],events:typeof rows=[],splits:typeof rows=[],summary:typeof rows=[];
  if(q.focus){
   rows=await read(`select r.*,r.starts::text,r.ends::text,r.occurred::text,r.adjusted_on::text,r.created_at::text,r.posted_at::text,r.rate_from::text,r.rate_to::text,
    ${labels},o.title plan,i.title item,u.number usage,u.quantity actual,u.unit actual_unit,b.number original
    from public.cost_balances r ${context} left join public.cost_categories k on k.id=r.category_id
    left join public.operating_plans o on o.id=r.plan_id left join public.operating_items i on i.id=r.item_id
    left join public.cost_records u on u.id=r.usage_id left join public.cost_records b on b.id=r.replaces where r.id=$1 and r.entity_id=${entity}`,[q.focus]);
   if(!rows.length)throw new ApiError("COST_DENIED",403);
   delete rows[0].commission_stamp;delete rows[0].watermark;
   events=await read(`select e.record_id id,e.revision,e.reason,e.recorded::text,e.action,e.delta,e.effective::text,coalesce(p.display_name_zh,p.display_name_en) performer
    from public.cost_events e left join public.user_profiles p on p.user_id=e.actor where e.record_id=$1 order by e.revision desc limit 21 offset $2`,[q.focus,offset]);
   splits=await read(`select r.record_id id,r.batch,r.amount,${names} from public.cost_splits r ${context} where record_id=$1 and (batch=$2 or batch between $3 and $4) order by batch desc,r.product_id`,[q.focus,rows[0].allocation,events.at(19)?.revision??1,events[0]?.revision??0]);
  }else if(q.view==="categories"){
   rows=await read(`select c.*,p.title parent from public.cost_categories c left join public.cost_categories p on p.id=c.parent_id where c.entity_id=${entity} order by c.position,c.id limit 21 offset $1`,[offset]);
  }else if(q.view==="commissions"){
   rows=await read(`select r.id,r.currency,r.commission_amount net,r.accrued_at::text,${names},
    sum(commission_amount) over(partition by currency)::text total from public.cost_commissions r ${context}
    where ($1::uuid is null or r.product_id=$1) and ($2::uuid is null or r.cohort_id=$2)
    and ($3::date is null or r.accrued_at::date>=$3) and ($4::date is null or r.accrued_at::date<=$4)
    and ($5::text is null or currency=$5) order by r.accrued_at desc,r.id limit 21 offset $6`,[...args.slice(0,5),offset]);
  }else{
   rows=await read(`select r.id,r.kind,r.number,r.title,r.status,r.starts::text,r.ends::text,r.currency,r.amount,r.net,r.remaining,r.quantity,r.unit,r.document,r.line,${labels},
    exists(select from public.cost_records c where c.usage_id=r.id and c.status in ('POSTED','ALLOCATING','REVERSING')) priced
    from public.cost_balances r ${context} left join public.cost_categories k on k.id=r.category_id where ${filter} and r.kind=$8
    order by r.number desc limit 21 offset $9`,[...args,q.view==="overview"||!q.view?"COST":q.view,offset]);
   if(!q.view||q.view==="overview")summary=await read(`select $8::uuid id,currency,
    sum(case when $1::uuid is null or product_id=$1 then net else (select sum(amount) from public.cost_splits s where s.record_id=r.id and s.batch=r.allocation and s.product_id=$1 and ($2::uuid is null or s.cohort_id=$2)) end)::text net,
    case when $1::uuid is null then sum(remaining)::text end remaining
    from public.cost_balances r where kind='COST' and posted_at is not null and ${filter} group by currency order by currency`,[...args,info.entity]);
  }
  const scopeLabel=q.product?z.string().optional().parse((await db.query(`select concat_ws(' · ',p.code,nullif(p.name_zh,p.code),case when p.name_en is distinct from p.name_zh then nullif(p.name_en,p.code) end,h.code,o.title) label from public.products p
   left join public.product_cohorts h on h.product_id=p.id and h.id=$2 and h.archived_at is null
   left join public.operating_plans o on o.product_id=p.id and o.id=$3 where p.id=$1 and p.archived_at is null`,[q.product,q.cohort,q.plan])).rows[0]?.label):undefined;
  return {profiles,info,scopeLabel,rows:rows.slice(0,20),events:events.slice(0,20),splits,summary,more:Math.max(rows.length,events.length)>20};
 },{capability}).catch(failure);
}
export type CostData=Extract<Awaited<ReturnType<typeof readCosts>>,{info:z.infer<typeof profile>}>;
