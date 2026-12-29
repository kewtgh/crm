import type {PoolClient} from "pg";
import {z} from "zod";
import {ApiError} from "./api";
import {withAiActor,type AiActor} from "./ai/repository";
import {researchCommand,researchQuery,type ResearchQuery,type ResearchResult,type Project,type Choice} from "./customer-research";

const denied=()=>new ApiError("RESEARCH_DENIED",403);
function scopeFailure(error:unknown):never{
 // A suspended membership can lose the workspace row before the session guard runs.
 if(error instanceof Error&&["WORKSPACE_BUSINESS_TIMEZONE_NOT_FOUND","AI_ACCESS_CHANGED"].includes(error.message))throw denied();
 throw error;
}
const receipt=z.strictObject({project:z.uuid(),revision:z.int().positive(),id:z.uuid().optional(),replayed:z.boolean().optional()});
export async function commitResearch(actor:AiActor,input:unknown){
 const parsed=researchCommand.safeParse(input);
 if(!parsed.success)throw new ApiError("RESEARCH_INVALID",400);
 try{
  return await withAiActor(actor,async db=>{
   const result=await db.query("select public.research_commit($1::jsonb,$2) as receipt",[parsed.data,actor.id]);
   return receipt.parse(result.rows[0].receipt);
  },{capability:"education.manage"}).catch(scopeFailure);
 }catch(error){
  if(error instanceof ApiError)throw error;
  const e=error as {code?:string;message?:string};
  if(e.message==="RESEARCH_DENIED")throw denied();
  if(e.message&&/^RESEARCH_(CONFLICT|BASIS|STAGE|STALE|SUPPORT|INVALID)$/.test(e.message))throw new ApiError(e.message,409);
  if(["23505","23503","23514","40001"].includes(e.code??""))throw new ApiError("RESEARCH_CONFLICT",409);
  throw new ApiError("RESEARCH_SAVE_FAILED",500);
 }
}

const staffName=(alias:string)=>`coalesce(nullif(${alias}.display_name_zh,''),nullif(${alias}.display_name_en,''),${alias}.username::text,'—')`;
const sampleKey=`case p.unit when 'HOUSEHOLD' then t.household_id when 'ORGANIZATION' then t.organization_id
 when 'STUDENT' then t.student_id else coalesce(t.respondent,t.id) end`;
const protect=(s:string)=>`case when (${s})>=5 then (${s})::int end`;
const projects=`select p.id,p.name,p.question,p.objective,p.audience,p.method,p.unit,p.status,p.revision,p.starts,p.ends,p.expected,p.closure,
  public.research_role(p.id) role,${staffName("u")} as owner,
  coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'zh',b.name_zh,'en',b.name_en,'detail',b.code) order by b.code)
    from public.research_products r join public.products b on b.id=r.product_id where r.project_id=p.id),'[]') products
 from public.research_projects p left join public.user_profiles u on u.user_id=p.owner_id`;

// Every selector is RLS-filtered before search and paging. The only identifiers interpolated
// into SQL below are internal expressions or names from a closed list.
async function options(db:PoolClient,q:ResearchQuery,workspace:string,project?:Project){
 const values:unknown[]=[];
 const param=(v:unknown)=>"$"+values.push(v);
 const filter=param(q.q),offset=param((q.page-1)*12);
 let from:string;
 const lookup=q.picker;
 if(lookup==="staff"||lookup==="owner"){
  if(lookup==="staff"&&project?.role!=="OWNER")throw denied();
  const scope=lookup==="owner"?"and exists(select 1 from public.research_projects p where p.owner_id=m.user_id)":"and m.user_id<>app_auth.current_user_id()";
  from=`select m.user_id id,u.display_name_zh zh,u.display_name_en en,u.username::text detail
    from public.workspace_memberships m join public.user_profiles u on u.user_id=m.user_id
    where m.workspace_id=${param(workspace)} and m.status='ACTIVE' and m.role not like 'FINANCE_%' ${scope}`;
 }else if(lookup==="product"){
  from=`select id,name_zh zh,name_en en,code detail from public.products where workspace_id=${param(workspace)} and archived_at is null`;
 }else{
  if(!project||project.role==="VIEWER")throw denied();
  if(lookup==="CONTACT"||lookup==="HOUSEHOLD"||lookup==="ORGANIZATION"){
   const table={CONTACT:"contacts",HOUSEHOLD:"households",ORGANIZATION:"organizations"}[lookup];
   from=`select id,name_zh zh,name_en en from public.${table} where workspace_id=${param(workspace)} and archived_at is null
     ${lookup==="HOUSEHOLD"?"and status='ACTIVE'":""}`;
  }else if(lookup==="STUDENT"){
   from=`select s.id,c.name_zh zh,c.name_en en,s.student_number detail from public.students s join public.contacts c on c.id=s.person_id
     where s.workspace_id=${param(workspace)} and public.education_business_student_access(s.id,false)`;
  }else if(lookup==="participant"){
   from=`select id,'S'||sample_no zh,'S'||sample_no en,kind||' · '||participation detail from public.research_participants
     where project_id=${param(project.id)} and status='JOINED'`;
  }else if(lookup==="evidence"){
   from=`select e.id,e.summary zh,e.summary en,'S'||t.sample_no||' · '||e.observed||' · '||e.kind detail
     from public.research_evidence e join public.research_participants t on t.id=e.participant_id where e.project_id=${param(project.id)}`;
  }else if(lookup==="FEEDBACK"||lookup==="ACTIVITY"){
   if(!q.sample)throw denied();
   from=`select id,label zh,label en,observed::text detail,fingerprint from public.research_sources(${param(project.id)},${param(q.sample)},${param(lookup)})`;
  }else{
   from=`select d.id,d.title zh,d.title en,'v'||version||' · '||coalesce(r.verdict,'—') detail from public.research_documents d
    left join public.research_reviews r on r.document_id=d.id where d.project_id=${param(project.id)} and d.kind=${param(lookup==="finding"?"FINDING":"SEGMENT")}
    and d.retired_at is null`;
  }
 }
 const {rows}=await db.query<Choice>(`select * from (${from}) options where
   strpos(lower(concat_ws(' ',zh,en,to_jsonb(options)->>'detail')),lower(${filter}))>0 order by zh,en,id limit 13 offset ${offset}`,values);
 return {items:rows.slice(0,12),more:rows.length>12};
}

async function overview(db:PoolClient,p:Project){
 if(p.role==="VIEWER")return (await db.query(`select count(*)::int reviewed from public.research_documents where project_id=$1`,[p.id])).rows[0];
 return (await db.query(`with samples as materialized (
   select t.id,t.status,${sampleKey} as unit from public.research_participants t join public.research_projects p on p.id=t.project_id where p.id=$1
 ), materials as materialized (
   select e.id,e.kind,s.unit from public.research_evidence e join samples s on s.id=e.participant_id where e.project_id=$1
 ), docs as materialized (
   select d.kind,r.verdict,d.next_review from public.research_documents d left join public.research_reviews r on r.document_id=d.id
   where d.project_id=$1 and d.retired_at is null
 )
 select (select ${protect("count(*)")} from samples) participants,
   (select ${protect("count(*)")} from samples where status='JOINED') joined,
   (select ${protect("count(distinct unit)")} from materials) samples,
   (select ${protect("count(*)")} from materials where kind='INTERVIEW') interviews,
   (select ${protect("count(*)")} from materials) evidence,
   (select count(*)::int from docs where kind='FINDING') findings,
   (select count(*)::int from docs where verdict='REVIEWED') reviewed,
   (select count(*)::int from docs where verdict is null or next_review<=current_date) pending,
   (select count(*)::int from public.research_attention($1) where kind<>'EVIDENCE') stale`,[p.id])).rows[0];
}

// Count and page in one snapshot. Expand citations only for the current page.
export async function loadResearch(actor:AiActor,input:unknown){
 const parsed=researchQuery.safeParse(input);
 if(!parsed.success)throw new ApiError("RESEARCH_INVALID",400);
 const q=parsed.data;
 return withAiActor(actor,async(db,ws)=>{
  const p=q.project?(await db.query(`select to_jsonb(x) as item from (${projects} where p.id=$1) x`,[q.project])).rows[0]?.item as Project|undefined:undefined;
  if(q.project&&!p)throw denied();
  if(q.picker)return options(db,q,ws,p);
  const info=(await db.query(`select public.report_manager() "canCreate",current_date::text today`)).rows[0];
  const data:ResearchResult={...info,project:p,canReview:actor.authorization.aal==="aal2"&&["OWNER","REVIEWER"].includes(p?.role??""),total:0,page:q.page};
  if(!p&&q.view==="overview"){
   const stages=await db.query("select status,count(*)::int n from public.research_projects group by status");
   data.counts=Object.fromEntries(stages.rows.map(r=>[r.status,r.n]));
  }
  if(p&&q.view==="overview"){
   data.counts=await overview(db,p);
   return data;
  }
  const args:unknown[]=[];
  const bind=(v:unknown)=>"$"+args.push(v);
  let body:string,order:string,expand="select * from page",view=q.view;
  if(!p){
   if(view!=="projects"&&view!=="overview")throw denied();
   view="projects";
   const conditions=[`strpos(lower(p.name||' '||p.question),lower(${bind(q.q)}))>0`];
   if(q.owner)conditions.push("p.owner_id="+bind(q.owner));
   if(q.method)conditions.push("p.method="+bind(q.method));
   if(q.status)conditions.push("p.status="+bind(q.status));
   body=projects.replace("select p.id","select p.updated_at,p.id")+" where "+conditions.join(" and ");
   order="updated_at desc,id";
  }else{
   const id=bind(p.id);
   if(p.role==="VIEWER"&&!(["findings","profiles"].includes(view)))throw denied();
   if(view==="members"){
    body=`select m.user_id id,${staffName("u")} as name,m.member_role role from public.research_members m
     left join public.user_profiles u on u.user_id=m.user_id where m.project_id=${id}`;
    order="name,id";
   }else if(view==="participants"){
    body=`select t.id,t.kind,t.sample_no,t.participation,t.status,t.authorized,t.valid_until,t.retain_until,t.protocol,t.scope,t.recruitment,
      t.basis,t.recontact,t.reuse,t.adult_verified,coalesce(nullif(c.name_zh,''),c.name_en) respondent_label,
      coalesce(h.name_zh,o.name_zh,l.name_zh) subject from public.research_participants t left join public.contacts c on c.id=t.respondent
      left join public.households h on h.id=t.household_id left join public.organizations o on o.id=t.organization_id
      left join public.students s on s.id=t.student_id left join public.contacts l on l.id=s.person_id where t.project_id=${id}`;
    if(q.bucket==="joined")body+=" and t.status='JOINED'";
    order="sample_no desc";
   }else if(view==="attention"||view==="evidence"&&q.validity==="STALE"){
    body=`select id,kind,version,created_at from public.research_attention(${id}) where kind${view==="attention"?"<>":"="}'EVIDENCE'`;
    order="created_at desc,id";view="attention";
   }else if(view==="evidence"){
    body=`select e.id,e.kind,e.method,e.observed,e.summary,e.created_at,t.sample_no,t.scope,${staffName("u")} author,
       case when e.feedback_id is not null then t.student_id end student_id,g.report_id report,e.activity_id,
       case when e.activity_id is not null then t.respondent end respondent,e.fingerprint
       from public.research_evidence e join public.research_participants t on t.id=e.participant_id
       left join public.user_profiles u on u.user_id=e.created_by left join public.report_feedback f on f.id=e.feedback_id
       left join public.report_grants g on g.id=f.grant_id where e.project_id=${id}`;
    if(q.method)body+=" and e.method="+bind(q.method);
    if(q.kind)body+=" and e.kind="+bind(q.kind);
    if(q.since)body+=" and e.observed>="+bind(q.since);
    if(q.until)body+=" and e.observed<="+bind(q.until);
    if(q.focus)body+=" and e.id="+bind(q.focus);
    if(q.sample)body+=" and e.participant_id="+bind(q.sample);
    order="observed desc,id";
   }else if(["findings","profiles","history"].includes(view)){
    body=`select d.*,${staffName("u")} author,${staffName("v")} reviewer,r.reviewed_at,coalesce(r.verdict,
       case when exists(select 1 from public.research_citations c where c.document_id=d.id and not counter)
       then 'INITIAL' else 'HYPOTHESIS' end) verdict
       from public.research_documents d left join public.research_reviews r on r.document_id=d.id
       left join public.user_profiles u on u.user_id=d.created_by left join public.user_profiles v on v.user_id=r.reviewer
       where d.project_id=${id}`;
    if(view!=="history")body+=" and d.retired_at is null"+(view==="profiles"?" and d.kind<>'FINDING'":" and d.kind='FINDING'");
    if(q.bucket==="reviewed")body+=" and d.retired_at is null and r.verdict='REVIEWED'";
    if(q.bucket==="pending")body+=" and d.retired_at is null and (r.verdict is null or d.next_review<=current_date)";
    if(q.focus)body+=" and d.id="+bind(q.focus);
    if(q.kind)body+=" and d.kind="+bind(q.kind);
    if(q.q)body+=" and strpos(lower(d.title),lower("+bind(q.q)+"))>0";
    order="created_at desc,id";
    expand=`select d.*,refs.citations,refs.coverage,
      coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'kind',s.kind,'zh',s.title,'en',s.title,'detail','v'||s.version) order by s.title,s.id)
        from public.research_links l join public.research_documents s on s.id=l.source_id where l.document_id=d.id),'[]') sources
      from page d cross join lateral (
       select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'counter',c.counter,'zh',e.summary,'en',e.summary,'detail',e.observed)
         order by c.counter,e.observed,e.id),'[]') citations,${protect("count(distinct ("+sampleKey+"))")} coverage
       from public.research_citations c join public.research_evidence e on e.id=c.evidence_id
       join public.research_participants t on t.id=e.participant_id join public.research_projects p on p.id=e.project_id
       where c.document_id=d.id) refs`;
   }else throw denied();
  }
  const result=await db.query(`with matched as materialized (${body}), page as (select * from matched order by ${order} limit 12 offset ${bind((q.page-1)*12)})
    select (select count(*)::int from matched) total,coalesce(jsonb_agg(x order by ${order}),'[]') items from (${expand}) x`,args);
  data.total=result.rows[0].total;
  return {...data,[view]:result.rows[0].items};
 },{capability:"education.view"}).catch(scopeFailure);
}
