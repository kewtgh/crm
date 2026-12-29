import assert from "node:assert/strict";
import {randomUUID as id} from "node:crypto";
import {writeFileSync} from "node:fs";
import {commitResearch} from "../lib/customer-research-repository.ts";
import {improvementQuery} from "../lib/product-improvement.ts";
import {changeImprovement,improvementListSql} from "../lib/product-improvement-repository.ts";
import {performanceSql} from "../lib/product-performance-query.ts";

// Extra history is a load fixture only, added after the genuine joint case and UI readback.
async function populate({ws,one,q,owner,reviewer,enrollment,p,p2,c},level,count,studies){
 const u=owner.authorization.userId;
 const {school,h}=await one("select source_organization_id school,household_id h from enrollment_attributions a join student_enrollments e on a.enrollment_id=e.id where e.id=$1",[enrollment]);
  await q(`insert into products(workspace_id,code,name_zh,name_en,billing_unit,duration_zh,duration_en)
    select $1,'SYN-${level}-'||i,'示例'||i,'Example '||i,'TERM','一','One' from generate_series(1,${count}) i`,[ws]);
  await q(`insert into product_cohorts(workspace_id,product_id,code,name_zh,name_en,status,capacity,target_enrollment)
    select $1,id,code||'-'||i,'示例','Parallel','ACTIVE',25,20 from products cross join generate_series(1,2) i where workspace_id=$1 and code like 'SYN-${level}-%'`,[ws]);
  await q(`insert into student_enrollments(workspace_id,cohort_id,student_id,owner_id,household_id)
    select $1,c.id,e.student_id,$2,$3 from product_cohorts c cross join student_enrollments e
    where c.workspace_id=$1 and c.code like 'SYN-${level}-%' and e.id=$4`,[ws,u,h,enrollment]);
  await q(`insert into opportunities(workspace_id,product_id,cohort_id,organization_id,title_zh,title_en,owner_id,created_by,expected_close_date,next_action_zh,next_action_en,
      stage,closed_at,won_evidence,lost_reason,amount,currency)
    select $1,product_id,id,$2,'示例','Test',$3,$3,'2026-03-03','跟进','Review',case when code like '%-1' then 'WON' else 'LOST' end,
      '2026-03-01T06:00Z','Synthetic evidence','Example reason',300,'USD' from product_cohorts where workspace_id=$1 and code like 'SYN-${level}-%'`,[ws,school,u]);
  await q(`insert into contracts(workspace_id,contract_number,organization_id,product_id,start_date,end_date,currency,contract_value,owner_id,created_by)
    select $1,code,$2,id,'2026-01-01','2027-01-01','USD',50,$3,$3 from products where workspace_id=$1 and code like 'SYN-${level}-%'`,[ws,school,u]);
  await q(`insert into payments(workspace_id,contract_id,product_id,amount,currency,status,paid_at,reference,refunded_amount)
    select $1,id,product_id,40,'USD','CONFIRMED','2026-03-05',contract_number,5 from contracts
    where workspace_id=$1 and contract_number like 'SYN-${level}-%'`,[ws]);
  await q(`insert into refunds(workspace_id,refund_number,payment_id,amount,reason,status,refunded_at)
    select $1,'RF-'||reference,id,5,'Test adjustment','PAID','2026-04-12' from payments
    where workspace_id=$1 and reference like 'SYN-${level}-%'`,[ws]);
  await q(`insert into enrollment_attributions(workspace_id,enrollment_id,attribution_type,source_organization_id)
    select $1,e.id,'PRIMARY',$2 from student_enrollments e join product_cohorts c on c.id=e.cohort_id
    where e.workspace_id=$1 and c.code like 'SYN-${level}-%'`,[ws,school]);
  await q(`insert into student_success_cases(workspace_id,enrollment_id,owner_id,status)
    select $1,e.id,$2,'PLANNING' from student_enrollments e join product_cohorts c on c.id=e.cohort_id
    where e.workspace_id=$1 and c.code like 'SYN-${level}-%'`,[ws,u]);

 const {category}=await one("select id category from need_categories limit 1");
 const date=d=>new Date(Date.now()+d*86400000).toISOString().slice(0,10);
 for(let i=0;i<studies;i++){
   const tag=level+"-"+i;
   let {project,revision}=await commitResearch(owner,{op:"create",requestKey:id(),name:"Workshop "+tag,question:"Study schedule?",objective:"Understand timing",audience:"Families",
     unit:"PERSON",products:[p,p2],method:"MIXED",starts:date(-7),ends:date(30),expected:15});
   const write=async(data,actor=owner)=>{
    const result=await commitResearch(actor,{project,revision,requestKey:id(),...data});
    revision=result.revision;
    return result.id;
   };
   await write({op:"member",id:reviewer.authorization.userId,role:"REVIEWER"});
   await write({op:"status",status:"IN_PROGRESS"});
   const evidence=[];
   for(let j=0;j<10;j++){
     const participant=await write({op:"participant",participation:"DECISION_MAKER",recruitment:"Forum",basis:"ANONYMOUS",kind:"ANONYMOUS",protocol:"SCALE-V1",scope:"Pacing",
       authorized:date(-5),validUntil:date(10),retainUntil:date(30),reuse:false,recontact:false,status:"JOINED",adult:true});
     evidence.push(await write({op:"evidence",kind:"INTERVIEW",method:"INTERVIEW",observed:date(-1),summary:"Schedule preference "+j,participant}));
   }
   const review=async fields=>{
     const ref=await write({op:"document",narrative:"Families compare intervals",limits:"Study only",audience:"Families",...fields});
     await write({op:"review",id:ref,verdict:"REVIEWED",checked:true},reviewer);return ref;
   };
   const finding=await review({kind:"FINDING",title:"Intervals "+tag,question:"Pacing?",support:evidence.slice(0,5),counter:evidence.slice(5)});
   const submit=(data,actor=owner)=>changeImprovement(actor,{project,requestKey:id(),...data});
   const {today}=await one("select (now() at time zone business_timezone)::date::text today from workspaces where id=$1",[ws]);
   for(let n=0;n<4;n++){
    const need=await submit({op:"need",title:"Workshop "+tag+"-"+n,category,problem:"Late scheduling",jobs:"Compare options",audience:"Families",workaround:"Call",importance:"HIGH",limits:"Study only",purpose:"USE-1",checked:true,support:[finding],counter:[],profiles:[]});
    const checked=await submit({op:"approveNeed",...need,checked:true},reviewer);
    const assessment={op:"coverage",basis:"Advisory plan",gap:"Timing",limits:"Pilot"};
    const current=await submit({...assessment,...checked,level:"PARTIAL",product:p});
    await submit({...assessment,...current,level:"FULL",product:p2});
    const coverage=await one("select id from product_need_coverage where need_id=$1 and product_id=$2",[need.id,p]);
    const proposed=await submit({op:"propose",scope:[coverage.id],product:p,cohort:c,title:"Workshop pilot "+tag+"-"+n,problem:"Timing",
      proposal:"Monthly discussion",customerValue:"Advice",businessValue:"Repeatable",difficulty:"LOW",limits:"Pilot",baseline:"Current sessions",comparison:"Enrollments",
      starts:today,ends:today,independent:true,criteria:"Attendance",reason:"Pilot"});
    if(n===0)await submit({op:"move",...proposed,action:"APPROVE",priority:"HIGH",reason:"Workshop",conditions:"Study scope"},reviewer);
   }
 }
}
export async function measure(inputs,project,focus){
 const {one,q,base,owner,ws,p,p2,out,filter}=inputs;
 const routes={
  directory:"product-directory",performance:"product-performance?currency=CNY&from="+filter.from+"&to="+filter.to,
  projects:"customer-research?view=projects",overview:"customer-research?view=overview&project="+project,
  evidence:"customer-research?view=evidence&project="+project,findings:"customer-research?view=findings&project="+project,
  matrix:"product-improvement?view=matrix&products="+p+","+p2,board:"product-improvement?view=board",
  dependencies:"product-improvement?view=board&project="+project+"&focus="+focus
 };
 const stats=[];
 for(const [level,count,studies,clients] of [["base",24,3,1],["expanded",96,6,2]]){
  await populate(inputs,level,count,studies);
  const sizes={};
  for(const table of ["products","product_cohorts","student_enrollments","opportunities","contracts","payments","refunds","commission_accruals","recognized_revenue_facts",
    "student_success_cases","report_feedback","research_projects","research_participants","research_evidence","research_documents","customer_needs","product_need_coverage","product_improvements","improvement_events","improvement_tasks","improvement_reviews"]){
    sizes[table]=(await one("select count(*)::int n from "+table+" where workspace_id=$1",[ws])).n;
  }
  console.log("Scale",level,JSON.stringify(sizes));
  const http={};
  for(const [name,route] of Object.entries(routes)){
   const sample=async()=>{
    const start=performance.now();
    const res=await fetch(base+"/api/"+route,{headers:{cookie:"crm_session="+owner.token+"; crm_csrf="+owner.csrf},signal:AbortSignal.timeout(15000)});
    const body=await res.text();
    assert.equal(res.status,200,name+" "+res.status);
    const data=JSON.parse(body);assert.ok(data);
    if(name==="matrix"||name==="board")assert.equal(data.total,sizes.customer_needs);
    if(name==="projects")assert.equal(data.total,sizes.research_projects);
    return {ms:Math.round(performance.now()-start),bytes:Buffer.byteLength(body)};
   };
   const first=await sample(),warm=[];
   if(name==="matrix"||name==="board"){
    const ids=new Set();
    for(let page=1;page<=Math.ceil(sizes.customer_needs/12);page++){
     const response=await fetch(base+"/api/"+route+"&page="+page,{headers:{cookie:"crm_session="+owner.token}});
     assert.equal(response.status,200);
     const data=await response.json();
     assert.equal(data.total,sizes.customer_needs);
     for(const item of data.board??data.needs)ids.add(item.id);
    }
    assert.equal(ids.size,sizes.customer_needs);
   }
   for(let batch=0;batch<6;batch++)warm.push(...(await Promise.all(Array.from({length:clients},sample))).map(x=>x.ms));
   warm.sort((a,b)=>a-b);
   http[name]={first:first.ms,bytes:first.bytes,p50:warm[Math.ceil(warm.length*.5)-1],p95:warm[Math.ceil(warm.length*.95)-1],warm};
   console.log(level,name,http[name].p50,http[name].p95,first.bytes);
  }
  const plans={};
  await q("begin");
  try{
   await q("select set_config('app.user_id',$1,true),set_config('app.workspace_id',$2,true),set_config('app.aal','aal2',true)",[owner.authorization.userId,ws]);
   await q("select set_config('TimeZone',business_timezone,true) from workspaces where id=$1",[ws]);
   await q("set local role crm_app");
   const matrix=improvementListSql(improvementQuery.parse({view:"matrix",products:p+","+p2}),[p,p2]);
   const board=improvementListSql(improvementQuery.parse({view:"board"}),[]);
   for(const [key,query,values] of [
    ["performance",performanceSql,[ws,[],[],false,false,"CNY",filter.from,filter.to,null,0,true,true,true,true,true,true,true,true,0,"ADMIN"]],
    ["matrix",matrix.text,matrix.args],
    ["board",board.text,board.args],
    ["source","select public.improvement_state($1)",[focus]]]){
     const plan=(await one("explain (analyze,buffers,format json) "+query,values))["QUERY PLAN"][0];
     writeFileSync(out+"/"+level+"-"+key+".json",JSON.stringify(plan));
     plans[key]=plan["Execution Time"];
   }
  }finally{await q("rollback");}
  stats.push({level,sizes,clients,http,plans});
  writeFileSync(out+"/metrics.json",JSON.stringify(stats,null,2));
 }
}
