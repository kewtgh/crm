import {z} from "zod";
import type {PoolClient} from "pg";
import {ApiError} from "./api";
import {hasCapability} from "./capabilities";
import {withAiActor,type AiActor} from "./ai/repository";
import {performanceSchema} from "./product-performance";
import {readPerformance} from "./product-performance-query";
import {improvementCommand,improvementQuery,type ImprovementQuery,type ImprovementPage,type Option} from "./product-improvement";

function denied():never{throw new ApiError("IMPROVEMENT_DENIED",403);}
function failure(e:unknown):never{
 if(e instanceof ApiError)throw e;
 const {message="",code=""}=e as {message?:string;code?:string};
 if(["IMPROVEMENT_DENIED","WORKSPACE_BUSINESS_TIMEZONE_NOT_FOUND","AI_ACCESS_CHANGED"].includes(message))denied();
 if(/^IMPROVEMENT_(CATEGORY|CONFLICT|STAGE|TASK|BASIS)$/.test(message))throw new ApiError(message,409);
 if(["23505","23514","23503","40001","40P01"].includes(code))throw new ApiError("IMPROVEMENT_CONFLICT",409);
 throw new ApiError("IMPROVEMENT_UNAVAILABLE",500);
}
const receipt=z.strictObject({id:z.uuid(),revision:z.int().positive(),task:z.uuid().optional(),replayed:z.boolean().optional()});
export async function changeImprovement(actor:AiActor,input:unknown){
 const parsed=improvementCommand.safeParse(input);
 if(!parsed.success)throw new ApiError("IMPROVEMENT_INVALID",400);
 const {op}=parsed.data;
 const allowed=(cap:Parameters<typeof hasCapability>[1])=>hasCapability(actor.authorization.role,cap);
 if(!["need","propose","approveNeed","withdrawNeed"].includes(op)&&
    (!allowed("catalog.manage")||!allowed("performance.manage")||actor.authorization.aal!=="aal2"))denied();
 if(["move","review"].includes(op)&&!allowed("approvals.decide"))denied();
 if(["task","link","unlink"].includes(op)&&!allowed("tasks.manage"))denied();
 return withAiActor(actor,async db=>{
  const {rows:[r]}=await db.query("select public.improvement_commit($1::jsonb,$2) item",[parsed.data,actor.id]);
  return receipt.parse(r.item);
 },{capability:"education.manage"}).catch(failure);
}

const size=12;
const staff=(s:string)=>`coalesce(nullif(${s}.display_name_zh,''),nullif(${s}.display_name_en,''),${s}.username::text,'—')`;
const projects=`select p.id,p.name zh,p.name en,public.research_role(p.id) detail from public.research_projects p
 where p.status in ('IN_PROGRESS','IN_REVIEW','COMPLETED') and public.research_role(p.id) in ('OWNER','RESEARCHER','REVIEWER')`;
const products="select id,name_zh zh,name_en en,code detail from public.products where archived_at is null";
const categories=`select c.id,c.name zh,c.name en,p.name detail from public.need_categories c
 left join public.need_categories p on p.id=c.parent_id where c.archived_at is null`;
async function options(db:PoolClient,q:ImprovementQuery,ws:string){
 const args:unknown[]=[q.q,(q.page-1)*size],bind=(v:unknown)=>"$"+args.push(v);
 const project=()=>bind(q.project??null),product=()=>bind(q.product??null);
 let sql:string;
 switch(q.picker){
 case "root":sql=categories+" and c.parent_id is null";break;
 case "category":sql=categories;break;
 case "project":sql=projects;break;
 case "product":sql=products;break;
 case "cohort":sql=`select id,name_zh zh,name_en en,code detail from public.product_cohorts where product_id=${product()} and archived_at is null`;break;
 case "owner":
  sql=`select m.user_id id,u.display_name_zh zh,u.display_name_en en,u.username::text detail from public.workspace_memberships m
    join public.user_profiles u on u.user_id=m.user_id where m.workspace_id=${bind(ws)} and m.status='ACTIVE'
      and public.improvement_manager() and public.can_assign_crm_task(m.user_id)`;break;
 case "responsible":sql=`select distinct u.user_id id,u.display_name_zh zh,u.display_name_en en,u.username::text detail
    from public.product_improvements i join public.user_profiles u on u.user_id=i.owner_id`;break;
 case "task":sql=`select t.id,t.title_zh zh,t.title_en en,t.status detail,t.revision from public.crm_tasks t
   where t.archived_at is null and t.status<>'DONE' and public.improvement_manager()
     and ((t.related_type='PRODUCT' and t.related_id=${product()}) or (t.related_type='GENERAL' and t.related_id is null))
     and public.can_access_owned_record(t.workspace_id,'TASK',t.id,t.owner_id,true) and public.can_assign_crm_task(t.owner_id)
     and not exists(select from public.improvement_tasks a where a.task_id=t.id and a.improvement_id=${bind(q.focus)} and a.unlinked_at is null)`;break;
 case "scope":sql=`select c.id,n.title zh,n.title en,'v'||n.version||' · '||c.level detail
    from public.product_need_coverage c join public.customer_needs n on n.id=c.need_id
    where c.product_id=${product()} and n.project_id=${project()} and c.retired_at is null and n.retired_at is null
      and n.status='REVIEWED' and c.level not in ('NA','UNASSESSED')`;break;
 default:sql=`select d.id,d.title zh,d.title en,d.kind||' · v'||d.version detail
   from public.research_documents d join public.research_reviews r on r.document_id=d.id
   where d.project_id=${project()} and r.verdict='REVIEWED' and d.retired_at is null
    and public.research_role(d.project_id) in ('OWNER','REVIEWER','RESEARCHER')
    and d.kind${q.picker==="profile"?"<>":"="}'FINDING'`;
   if(q.picker==="followup")sql+=` and exists(select from public.product_improvements i where i.id=${bind(q.focus)}
     and i.project_id=d.project_id and i.started_at<=d.created_at and exists(select from public.research_citations x
       join public.research_evidence e on e.id=x.evidence_id where x.document_id=d.id and not x.counter
       and e.created_at>=i.started_at and e.observed>=i.started_at::date))`;
 }
 const {rows}=await db.query(`select * from (${sql}) x where strpos(lower(concat_ws(' ',zh,en,detail)),lower($1))>0
   order by zh,en,id limit 13 offset $2`,args);
 return {items:rows.slice(0,size),more:rows.length>size};
}

// Only whole-project, same-unit participation with valid materials. Do not expose small complements.
const prevalence=`with units as materialized(
 select e.id,p.unit,case p.unit when 'HOUSEHOLD' then t.household_id when 'STUDENT' then t.student_id
   when 'ORGANIZATION' then t.organization_id else coalesce(t.respondent,t.id) end sample
 from public.research_evidence e join public.research_participants t on t.id=e.participant_id
 join public.research_projects p on p.id=e.project_id where p.id=$1
), votes as (
 select u.unit,u.sample,bool_or(s.need_id=$2 and s.purpose='SUPPORT' and not c.counter) yes
 from units u left join public.research_citations c on c.evidence_id=u.id
 left join public.need_sources s on s.document_id=c.document_id and s.need_id=$2 group by u.unit,u.sample
)
select unit,count(*)::int total,count(*) filter(where yes)::int supported from votes group by unit
having count(*) filter(where yes)>=5 and count(*) filter(where yes is not true)>=5`;

const needColumns=`select n.*,p.name project,public.research_role(p.id) member,c.name category,h.name parent,
  ${staff("u")} as owner,n.owner_id=app_auth.current_user_id() mine,${staff("r")} reviewer
 from public.customer_needs n join public.research_projects p on p.id=n.project_id
 join public.need_categories c on c.id=n.category_id left join public.need_categories h on h.id=c.parent_id
 left join public.user_profiles u on u.user_id=n.owner_id left join public.user_profiles r on r.user_id=n.reviewer where true`;
const planColumns=`select i.*,p.name project,public.research_role(p.id) member,b.code,co.code cohort,
  ${staff("u")} as owner,i.owner_id=app_auth.current_user_id() mine,v.verdict,v.actual,v.limits review_limits,v.finding_id,
  ${staff("r")} reviewer,v.created_at reviewed_at
 from public.product_improvements i join public.research_projects p on p.id=i.project_id
 join public.products b on b.id=i.product_id left join public.product_cohorts co on co.id=i.cohort_id
 left join public.user_profiles u on u.user_id=i.owner_id left join public.improvement_reviews v on v.improvement_id=i.id
 left join public.user_profiles r on r.user_id=v.reviewer where true`;
const coverColumns=`select c.*,p.code,p.name_zh zh,p.name_en en,${staff("u")} assessor
 from public.product_need_coverage c join public.products p on p.id=c.product_id
 left join public.user_profiles u on u.user_id=c.assessor`;
const scopeColumns=`select c.id,c.level,n.id need_id,n.title zh,n.title en,n.version,'v'||n.version||' · '||c.level detail,l.improvement_id
 from links l join assessments c on c.id=l.coverage_id join needs n on n.id=c.need_id`;

// The isolated acceptance harness explains this same query under crm_app and the actor's RLS context.
export function improvementListSql(q:ImprovementQuery,ids:string[]){
  const args:unknown[]=[],b=(v:unknown)=>"$"+args.push(v);
  let body:string,order:string,expand="select * from page";
  if(q.view==="categories"){
   body=`select c.*,p.name parent from public.need_categories c left join public.need_categories p on p.id=c.parent_id
     where strpos(lower(c.name),lower(${b(q.q)}))>0`+(q.history?"":" and c.archived_at is null");
   order="position,name,id";
  }else if(q.view==="attention"){
   if(!q.project)denied();
   body=`select * from public.improvement_attention(${b(q.project)})`;order="recorded desc,id";
  }else if(q.view==="board"){
   body=planColumns;order="created_at desc,id";
   if(q.project)body+=" and i.project_id="+b(q.project);
   if(q.product)body+=" and i.product_id="+b(q.product);
   if(q.focus)body+=" and i.id="+b(q.focus);
   if(q.owner)body+=" and i.owner_id="+b(q.owner);
   if(q.outcome)body+=" and v.verdict="+b(q.outcome);
   if(q.stage)body+=" and i.status="+b(q.stage);
   if(q.grade)body+=" and i.priority="+b(q.grade);
   if(q.q)body+=" and strpos(lower(i.title),lower("+b(q.q)+"))>0";
   if(q.need)body+=` and exists(select from public.improvement_scope l join public.product_need_coverage c on c.id=l.coverage_id
      where l.improvement_id=i.id and c.need_id=${b(q.need)})`;
   // Limit each RLS traversal to this page's keys before joining the protected sets.
   expand=`with links as materialized(
      select improvement_id,coverage_id from public.improvement_scope where improvement_id=any(array(select id from page))
    ), assessments as materialized(
      select id,level,need_id from public.product_need_coverage where id=any(array(select coverage_id from links))
    ), needs as materialized(
      select id,title,version from public.customer_needs where id=any(array(select need_id from assessments))
    ), visible_scope as materialized(
      ${scopeColumns}
    ), decision as (
      select distinct on (e.improvement_id) e.improvement_id,e.action,e.review_on
      from public.improvement_events e join page p on p.id=e.improvement_id
      order by e.improvement_id,(p.status='PROPOSED' and e.action in ('ADJUST','RESEARCH')) desc,e.revision desc
    )
    select i.*,d.action decision,d.review_on,
      coalesce((select jsonb_agg(to_jsonb(s)-'improvement_id' order by s.zh,s.id)
        from visible_scope s where s.improvement_id=i.id),'[]') scope
    from page i left join decision d on d.improvement_id=i.id`;
  }else{
   body=needColumns;order="parent nulls first,category,created_at desc,id";
   if(q.project)body+=" and n.project_id="+b(q.project);
   if(q.focus)body+=" and n.id="+b(q.focus);
   if(!q.history&&!q.focus)body+=" and n.retired_at is null";
   if(q.q)body+=" and strpos(lower(n.title||' '||n.problem),lower("+b(q.q)+"))>0";
   if(q.stage)body+=" and n.status="+b(q.stage);
   if(q.category)body+=" and (n.category_id="+b(q.category)+" or c.parent_id="+b(q.category)+")";
   if(q.grade)body+=" and n.importance="+b(q.grade);
   if(q.product&&q.view==="needs")body+=` and exists(select from public.product_need_coverage x where x.need_id=n.id and x.product_id=${b(q.product)} and x.retired_at is null)`;
   const scope=ids.length?" and c.product_id=any("+b(ids)+"::uuid[])":"";
   const historical=q.history&&q.focus;
   expand=`select n.*,
    coalesce((select jsonb_agg(s order by purpose,id) from (select d.id,d.kind,d.title zh,d.title en,d.version,s.purpose,
     d.kind||' · v'||d.version detail from public.need_sources s join public.research_documents d on d.id=s.document_id where s.need_id=n.id)s),'[]') sources,
    (select count(*) from public.product_need_coverage c where c.need_id=n.id ${historical?"":"and c.retired_at is null"}${scope}) linked,
    coalesce((select jsonb_agg(a) from (${coverColumns} where c.need_id=n.id ${historical?"":"and c.retired_at is null"}${scope}
      order by c.assessed_at desc,c.id limit 12 offset ${b((q.part-1)*size)}) a),'[]') coverage,
    (select count(distinct l.improvement_id) from public.improvement_scope l join public.product_need_coverage c on c.id=l.coverage_id
     where c.need_id=n.id) plans from page n`;
  }
  const text=`with matched as materialized(${body}), page as (
   select * from matched order by ${order} limit 12 offset ${b((q.page-1)*size)})
   select (select count(*)::int from matched) total,coalesce(jsonb_agg(x order by ${order}),'[]') items from (${expand}) x`;
  return {text,args};
}

export async function readImprovement(actor:AiActor,input:unknown){
 const parsed=improvementQuery.safeParse(input);
 if(!parsed.success)throw new ApiError("IMPROVEMENT_INVALID",400);
 const q=parsed.data;
 return withAiActor(actor,async(db,ws)=>{
  if(q.picker)return options(db,q,ws);
  const {rows:[ctx]}=await db.query("select current_date::text today, public.improvement_manager() manager");
  const data:ImprovementPage={...ctx,canReview:actor.authorization.aal==="aal2",page:q.page,total:0,products:[],filters:{}};
  if(q.project){
   data.project=(await db.query(projects+" and p.id=$1",[q.project])).rows[0];
   if(!data.project)denied();
  }
  if(q.source){
   data.source=(await db.query(`select d.id,d.title zh,d.title en,'v'||d.version detail from public.research_documents d
     join public.research_reviews r on r.document_id=d.id where d.id=$1 and d.project_id=$2 and d.retired_at is null
     and d.kind='FINDING' and r.verdict='REVIEWED'`,[q.source,q.project])).rows[0];
   if(!data.source)denied();
  }
  const ids=q.view==="matrix"?q.products??[]:q.product?[q.product]:[];
  if(ids.length){
   data.products=(await db.query<Option>(products+" and id=any($1) order by array_position($1::uuid[],id)",[ids])).rows;
   if(data.products.length!==ids.length)denied();
  }
  if(q.category){
    const category=(await db.query(categories+" and c.id=$1",[q.category])).rows[0];
    if(!category)denied();data.filters.category=category;
  }
  if(q.owner){
    const owner=(await db.query(`select u.user_id id,u.display_name_zh zh,u.display_name_en en from public.user_profiles u
      where u.user_id=$1 and exists(select from public.product_improvements i where i.owner_id=u.user_id)`,[q.owner])).rows[0];
    if(!owner)denied();data.filters.owner=owner;
  }
  const {text,args}=improvementListSql(q,ids);
  const {rows:[result]}=await db.query(text,args);
  data.total=result.total;
  Object.assign(data,{[q.view==="matrix"?"needs":q.view]:result.items});
  if(q.focus&&data.needs?.[0]){
   const n=data.needs[0];data.subTotal=n.linked;
   if(n.member==="OWNER"&&!n.retired_at&&n.status==="REVIEWED")n.prevalence=(await db.query(prevalence,[n.project_id,n.id])).rows[0];
  }

  if(q.focus&&data.board?.[0]){
   const plan=data.board[0];
   const {rows:[history]}=await db.query(`with e as materialized(
     select a.*,${staff("u")} actor from public.improvement_events a left join public.user_profiles u on u.user_id=a.actor where a.improvement_id=$1
    ), t as materialized(
     select t.id,t.title_zh zh,t.title_en en,t.status,t.due_at,t.revision,${staff("o")} as owner,l.linked_at,l.unlinked_at
     from public.improvement_tasks l join public.crm_tasks t on l.task_id=t.id left join public.user_profiles o on o.user_id=t.owner_id
      where l.improvement_id=$1
    )
    select greatest((select count(*) from e),(select count(*) from t))::int n,
      coalesce((select jsonb_agg(x) from (select * from e order by revision desc limit 12 offset $2)x),'[]') events,
      coalesce((select jsonb_agg(x) from (select * from t order by linked_at desc,id limit 12 offset $2)x),'[]') tasks,
      coalesce((select jsonb_agg(m order by baseline desc) from public.improvement_readings($1)m),'[]') readings`,
    [plan.id,(q.part-1)*size]);
   data.subTotal=history.n;
   Object.assign(plan,{events:history.events,tasks:history.tasks,readings:history.readings});
   if(data.manager&&plan.status==="VERIFY"&&plan.starts<=data.today){
    const filter=performanceSchema.parse({products:plan.product_id,cohorts:plan.cohort_id??undefined,from:plan.starts,to:plan.ends});
    const metric=await readPerformance(db,ws,actor.authorization.role,filter);
    if(metric&&"totals" in metric&&metric.allowed?.includes("education"))plan.live=Number(metric.totals.created??0);
   }
  }
  return data;
 },{capability:"education.view"}).catch(failure);
}
