import {z} from "zod";
import {ApiError} from "./api";
import {withAiActor,type AiActor} from "./ai/repository";
import {hasCapability} from "./capabilities";
import {planCommand,planQuery} from "./product-strategy";

function authorize(actor:AiActor) {
 if(actor.authorization.aal!=="aal2" || !hasCapability(actor.authorization.role,"catalog.manage"))throw new ApiError("PLAN_DENIED",403);
}
function failure(error:unknown):never {
 const {message,code}=error as Error&{code:string};
 if(error instanceof ApiError)throw error;
 if(["PLAN_DENIED","AI_ACCESS_CHANGED"].includes(message))throw new ApiError("PLAN_DENIED",403);
 if(message==="PLAN_INCOMPLETE")throw new ApiError(message,400);
 if(message==="PLAN_CONFLICT"||["23505","23514","23503","40001","40P01"].includes(code))throw new ApiError("PLAN_CONFLICT",409);
 throw new ApiError("PLAN_UNAVAILABLE",500);
}
export async function changePlan(actor:AiActor,input:unknown){
 authorize(actor);
 const parsed=planCommand.safeParse(input);
 if(!parsed.success)throw new ApiError("PLAN_INVALID",400);
 const cmd=parsed.data;
 if((cmd.op==="decide"&&!hasCapability(actor.authorization.role,"approvals.decide"))||
 (cmd.op==="save"&&cmd.task&&!hasCapability(actor.authorization.role,"tasks.manage")))throw new ApiError("PLAN_DENIED",403);
 return withAiActor(actor,async db=>{
  const {rows:[r]}=await db.query("select public.plan_commit($1::jsonb,$2) result",[cmd,actor.id]);
  return z.strictObject({id:z.uuid(),revision:z.int().positive(),product:z.uuid().optional(),replayed:z.boolean().optional()}).parse(r.result);
 },{capability:"catalog.manage"}).catch(failure);
}

const options={
 product:"select id,name_zh zh,name_en en from public.products where archived_at is null",
 concept:"select id,title zh,title en from public.product_plans where kind='concept' and status='APPROVED'",
 strategy:"select id,title zh,title en from public.product_plans where kind='strategy' and status='APPROVED' and product_id=$3",
 need:"select id,title zh,title en,project_id project from public.customer_needs where status='REVIEWED' and retired_at is null",
 improvement:"select id,title zh,title en,project_id project from public.product_improvements where product_id=$3 and status in ('APPROVED','IMPLEMENTING','VERIFY','COMPLETED')",
 task:`select id,title_zh zh,title_en en from public.crm_tasks where archived_at is null
  and ((related_type='GENERAL' and related_id is null) or (related_type='PRODUCT' and related_id=$3))
  and public.can_access_owned_record(workspace_id,'TASK',id,owner_id,true) and public.can_assign_crm_task(owner_id)`
};
const owner=(alias:string)=>`coalesce(nullif(${alias}.display_name_zh,''),${alias}.display_name_en)`;
export async function listPlans(actor:AiActor,input:unknown){
 authorize(actor);
 const result=planQuery.safeParse(input);
 if(!result.success)throw new ApiError("PLAN_INVALID",400);
 const q=result.data;
 return withAiActor(actor,async db=>{
  const args:unknown[]=[q.q,(q.page-1)*12];
  if(q.picker){
   const sql=options[q.picker];
   if(sql.includes("$3"))args.push(q.product??null);
   const {rows}=await db.query(`select * from (`+sql+`) x where strpos(lower(concat_ws(' ',zh,en)),lower($1))>0 order by zh,id limit 13 offset $2`,args);
   return {items:rows.slice(0,12),more:rows.length>12};
  }
  const where=["p.kind=$3","strpos(lower(p.title),lower($1))>0"];
  args.push(q.kind);
  for(const [condition,value] of [["p.id=",q.focus],["p.product_id=",q.product],["p.status=",q.status],["p.ends>=",q.from],["p.starts<=",q.to]]){
   if(value)where.push(condition+"$"+args.push(value));
  }
  const detail=q.focus?`,p.previous_id,p.strategy_id,p.converted_id,p.vision,p.jobs,p.positioning,p.hypothesis,p.observations,p.feasibility,p.risks,p.goal,p.criteria,p.dependencies,p.audience,p.buyer,
    (select id from public.product_plans where previous_id=p.id order by created_at desc limit 1) successor,
    t.id linked_task,t.status task_status,
    (select json_build_object('project',e.project_id,'need',e.need_id,'improvement',e.improvement_id,'basis',e.basis,'judgment',e.judgment,'expires',e.expires)
     from public.plan_evidence e where e.plan_id=p.id) source,
    (select json_agg(h) from (select revision,action,reason,conditions,recorded,review_on,${owner("a")} actor
      from public.plan_events ev left join public.user_profiles a on a.user_id=ev.actor where ev.plan_id=p.id and ev.workspace_id=p.workspace_id order by revision desc limit 30) h) history`:"";
  const {rows}=await db.query(`select p.id,p.kind,p.title,p.version,p.revision,p.status,p.product_id,p.concept_id,p.problem,p.proposition,
    p.horizon,p.priority,p.direction,p.portfolio_role,p.starts::text,p.ends::text,p.review_on::text,p.owner_id=app_auth.current_user_id() mine,
    ${owner("u")} owner,c.title concept_title,b.name_zh product_zh,b.name_en product_en,b.lifecycle_status lifecycle ${detail}
    from (select p.* from public.product_plans p where ${where.join(" and ")}
      order by p.created_at desc,p.id limit 13 offset $2) p
    left join public.user_profiles u on u.user_id=p.owner_id
    left join public.products b on b.id=p.product_id and b.archived_at is null
    left join public.product_plans c on c.id=p.concept_id
    ${q.focus?"left join public.crm_tasks t on t.id=p.task_id and t.archived_at is null":""}
    order by p.created_at desc,p.id`,args);
  return {items:rows.slice(0,12),more:rows.length>12};
 },{capability:"catalog.manage"}).catch(failure);
}
