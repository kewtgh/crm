import {z} from "zod";
import {ApiError} from "./api";
import {withAiActor,type AiActor} from "./ai/repository";
import {hasCapability} from "./capabilities";
import {command,query} from "./product-operations";
import {listPlans} from "./product-strategy-repository";

function authorize(a:AiActor){
 if((a.authorization.role!=="OPERATIONS_MANAGER"&&!hasCapability(a.authorization.role,"catalog.manage"))||a.authorization.aal!=="aal2")throw new ApiError("OPS_DENIED",403);
}
function failure(e:unknown):never{
 if(e instanceof ApiError)throw e;
 const {message,code}=e as Error&{code:string};
 if(["OPS_DENIED","AI_ACCESS_CHANGED"].includes(message))throw new ApiError("OPS_DENIED",403);
 if(["OPS_LOCKED","OPS_BLOCKED","OPS_INCOMPLETE","OPS_VERSION","OPS_CONFLICT"].includes(message))throw new ApiError(message,409);
 if(["23505","23503","23514","40001","40P01"].includes(code))throw new ApiError("OPS_CONFLICT",409);
 throw new ApiError("OPS_UNAVAILABLE",500);
}
export async function writeOperation(a:AiActor,input:unknown){
 authorize(a);
 const parsed=command.safeParse(input);
 if(!parsed.success)throw new ApiError("OPS_INVALID",400);
 const cmd=parsed.data;
 if(((["approve","return"].includes(cmd.op)||(["start","close"].includes(cmd.op)&&a.authorization.role!=="OPERATIONS_MANAGER"))&&!hasCapability(a.authorization.role,"approvals.decide"))||
 (cmd.op==="link"&&!hasCapability(a.authorization.role,"tasks.manage")))throw new ApiError("OPS_DENIED",403);
 return withAiActor(a,async db=>{
  const {rows:[r]}=await db.query("select public.operating_commit($1::jsonb,$2) result",[cmd,a.id]);
  return z.strictObject({id:z.uuid(),revision:z.int(),item:z.uuid().optional(),replayed:z.boolean().optional()}).parse(r.result);
 },{capability:a.authorization.role==="OPERATIONS_MANAGER"?"education.view":"catalog.manage"}).catch(failure);
}

const cohortVersion=`left join lateral (select s.version from public.spec_references r join public.product_specs s on s.id=r.spec_id
 where r.cohort_id=h.id order by r.recorded desc limit 1) cv on true`;
const latest=`left join lateral (select e.* from public.operating_events e where e.item_id=i.id and e.action='verify' order by revision desc limit 1) v on true`;
export async function readOperations(a:AiActor,input:unknown){
 authorize(a);
 const parsed=query.safeParse(input);
 if(!parsed.success)throw new ApiError("OPS_INVALID",400);
 const q=parsed.data,offset=(q.page-1)*12;
 const scoped=a.authorization.role==="OPERATIONS_MANAGER";
 if(!scoped&&(q.picker==="product"||q.picker==="task"))return listPlans(a,{picker:q.picker,product:q.product,page:q.page,q:q.q});
 return withAiActor(a,async db=>{
  const read=async(sql:string,args:unknown[])=>(await db.query(sql,args)).rows;
  if(scoped){
   const allowed=await read("select 1 from public.assigned_product_work() where kind='PLAN' and ($1::uuid is null or product=$1) limit 1",[q.product]);
   if(!allowed.length||(q.picker&&!["product","cohort","spec"].includes(q.picker)))throw new ApiError("OPS_DENIED",403);
   if(q.picker==="product"){
    const items=await read(`select p.id,p.name_zh zh,p.name_en en from public.products p
     where p.id in (select product from assigned_product_work()) and strpos(lower(concat_ws(' ',p.name_zh,p.name_en,p.code)),lower($1))>0 order by zh,id limit 13 offset $2`,[q.q,offset]);
    return {items:items.slice(0,12),more:items.length>12};
   }
  }
  if(q.picker){
   const options=q.picker==="responsible"?
    "select user_id id,display_name_zh zh,display_name_en en from public.user_profiles where $1::uuid is not null and public.can_assign_crm_task(user_id)":
    q.picker==="template"?
    "select id,name_zh||' · V'||version zh,name_en||' · V'||version en from public.workflow_templates where product_id=$1 and status='ACTIVE'":
    q.picker==="instance"?
    `select w.id,concat_ws(' · ',t.name_zh,'V'||t.version,h.code,w.started_at::text,w.status) zh,concat_ws(' · ',t.name_en,'V'||t.version,h.code,w.started_at::text,w.status) en
      from public.workflow_instances w join public.workflow_templates t on t.id=w.template_id join public.student_enrollments e on e.id=w.enrollment_id
      join public.product_cohorts h on h.id=e.cohort_id where t.product_id=$1 and h.product_id=$1 and e.archived_at is null and h.archived_at is null and w.status<>'CANCELLED' and ($4::uuid is null or h.id=$4)`:
    q.picker==="improvement"?
    "select id,title||' · V'||version zh,title||' · V'||version en from public.product_improvements where product_id=$1 and status in ('APPROVED','IMPLEMENTING','VERIFY','COMPLETED') and public.improvement_state(id)='LIVE'":
    q.picker==="spec"?
    "select id,'V'||version||' · '||title zh,'V'||version||' · '||title en from public.product_specs where product_id=$1 and status='PUBLISHED'":
    `select h.id,h.code||' · '||h.name_zh zh,h.code||' · '||h.name_en en,h.status,h.application_deadline::text deadline,
     h.capacity,h.target_enrollment target,cv.version assigned from public.product_cohorts h ${cohortVersion} where h.product_id=$1 and h.archived_at is null ${scoped?"and h.id in (select cohort from public.assigned_product_work())":""}`;
   const items=await read("select * from ("+options+") x where strpos(lower(concat_ws(' ',zh,en)),lower($2))>0 order by zh,id limit 13 offset $3",[q.product,q.q,offset,...q.picker==="instance"?[q.cohort]:[]]);
   return {items:items.slice(0,12),more:items.length>12};
  }
  const items=await read(`with page as materialized (
    select p.* from public.operating_plans p where ($1::uuid is null or p.product_id=$1) and ($2::uuid is null or p.cohort_id=$2)
     and ($3::uuid is null or p.id=$3) and ($4::text is null or p.status=$4) and strpos(lower(p.title),lower($5))>0
    order by p.created_at desc,p.id limit 13 offset $6)
   select p.id,p.product_id,p.cohort_id,p.title,p.pending_switch,p.revision,p.status,p.starts::text,p.ends::text,p.review_on::text,p.review_on<=current_date+7 review_due,p.starts between current_date and current_date+7 soon,
    p.owner_id=app_auth.current_user_id() mine,coalesce(u.display_name_zh,u.display_name_en) owner,
    concat_ws(' · ',b.code,nullif(b.name_zh,b.code),case when b.name_en is distinct from b.name_zh then nullif(b.name_en,b.code) end) product,concat_ws(' · ',h.code,nullif(h.name_zh,h.code),case when h.name_en is distinct from h.name_zh then nullif(h.name_en,h.code) end) cohort,
    p.spec_id,s.version,s.status spec_status,cv.version assigned,x.pending,x.gaps,
    exists(select from public.operating_plans o where o.id<>p.id and o.product_id=p.product_id and o.status not in ('CANCELLED','CLOSED')
      and (o.cohort_id is null or p.cohort_id is null or o.cohort_id=p.cohort_id) and o.starts<=p.ends and o.ends>=p.starts) overlap
    ${q.focus?",p.goal,p.requirements,p.recruitment,p.risks,p.previous_id,(select revision from public.operating_plans where id=p.previous_id) prior_revision,(select id from public.operating_plans where previous_id=p.id and status<>'CANCELLED') successor":""}
   from page p join public.products b on b.id=p.product_id left join public.user_profiles u on u.user_id=p.owner_id
   left join public.product_cohorts h on h.id=p.cohort_id ${cohortVersion}
   left join public.product_specs s on s.id=p.spec_id
   cross join lateral (select count(*) filter(where i.required and v.state is distinct from 'PASS')::int pending,
      count(*) filter(where i.quantity>v.confirmed)::int gaps from public.operating_items i ${latest} where i.plan_id=p.id) x
   order by p.created_at desc,p.id`,[q.product,q.cohort,q.focus,q.status,q.q,q.focus?0:offset]);
  if(!q.focus){
   const totals=q.overview?(await read(`select count(*) filter(where status='IN_REVIEW')::int "IN_REVIEW",
    count(*) filter(where status='PREPARING')::int "PREPARING",
    count(*) filter(where status='IN_OPERATION')::int "IN_OPERATION",
    count(*) filter(where status='UNDER_REVIEW')::int "UNDER_REVIEW"
    from public.operating_plans where ($1::uuid is null or product_id=$1) and ($2::uuid is null or cohort_id=$2)`,[q.product,q.cohort]))[0]:undefined;
   return {items:items.slice(0,12),more:items.length>12,totals};
  }
  const [p]=items;
  if(!p)throw new ApiError("OPS_DENIED",403);
  const sections=await read(`select id,title,kind,properties->>'resources' resources from public.spec_sections where spec_id=$1 order by position limit 80`,[p.spec_id]);
  const entries=await read(`select i.id,i.title,i.category,i.unit,i.quantity,i.required,i.section_id,i.requirement,i.due::text due,
    (select coalesce(display_name_zh,display_name_en) from public.user_profiles where user_id=i.responsible) responsible,v.state,v.confirmed,
    case when i.quantity is not null and v.confirmed is not null then greatest(i.quantity-v.confirmed,0) end gap,
    v.reason,v.recorded,coalesce(u.display_name_zh,u.display_name_en) actor
    from public.operating_items i ${latest} left join public.user_profiles u on u.user_id=v.actor where i.plan_id=$1 order by i.category,i.title,i.id limit 80`,[p.id]);
  const events=await read(`select e.observation,case when t.id is not null then concat_ws(' · ',t.name_zh,t.name_en,'V'||t.version) end workflow,
    w.status instance,g.id improvement,g.project_id project,g.title||' · V'||g.version improvement_title,e.revision,e.action,e.item_id,e.state,e.confirmed,e.reason,e.recorded,e.actual,e.basis,e.variance,e.issues,e.follow_up,e.next_review::text,
    coalesce(u.display_name_zh,u.display_name_en) actor from public.operating_events e left join public.user_profiles u on u.user_id=e.actor
    left join public.operating_links k on (k.plan_id,k.revision)=(e.plan_id,e.revision)
    left join public.workflow_templates t on t.id=k.template_id left join public.workflow_instances w on w.id=k.instance_id
    left join public.product_improvements g on g.id=k.improvement_id
    where e.plan_id=$1 order by e.revision desc limit 13 offset $2`,[p.id,offset]);
  const tasks=await read(`select t.id,t.status,concat_ws(' · ',t.title_zh,t.title_en) title,k.item_id from public.operating_tasks k
    join public.crm_tasks t on t.id=k.task_id and t.archived_at is null where k.plan_id=$1 order by k.revision limit 80`,[p.id]);
  return {items,entries,sections,tasks,events:events.slice(0,12),more:events.length>12};
 },{capability:a.authorization.role==="OPERATIONS_MANAGER"?"education.view":"catalog.manage"}).catch(failure);
}

// Separate request so a restricted or unavailable observation cannot block plan work.
export async function observeOperations(a:AiActor,id:string){
 authorize(a);
 if(!hasCapability(a.authorization.role,"education.view")||!z.uuid().safeParse(id).success)throw new ApiError("OPS_DENIED",403);
 return withAiActor(a,async db=>{
  const {rows:[r]}=await db.query(`with p as materialized (select * from public.operating_plans where id=$1),
   e as materialized (select x.id,x.status,x.created_at from p join public.product_cohorts h on h.product_id=p.product_id
    and h.archived_at is null and (p.cohort_id is null or h.id=p.cohort_id)
    join public.student_enrollments x on x.cohort_id=h.id and x.archived_at is null)
   select h.target_enrollment target,h.capacity,h.application_deadline::text deadline,h.status,h.application_deadline between current_date and current_date+7 as near,now() observed,current_setting('TimeZone') zone,
    (select count(*)::int from e where status='ACTIVE') active,(select count(*)::int from e where status='COMPLETED') completed,
    case when p.starts is not null and p.ends is not null then (select count(*)::int from e where created_at::date between p.starts and p.ends) end created,
    case when p.starts is not null and p.ends is not null then (select count(*)::int from public.student_progress_tracking m join e on e.id=m.enrollment_id
     where m.kind='MATRICULATION' and m.status='CONFIRMED' and m.actual_on between p.starts and p.ends) end entered
   from p left join public.product_cohorts h on h.id=p.cohort_id`,[id]);
  if(!r)throw new ApiError("OPS_DENIED",403);
  return r;
 },{capability:a.authorization.role==="OPERATIONS_MANAGER"?"education.view":"catalog.manage"}).catch(failure);
}
