import assert from "node:assert/strict";
import {randomUUID as id,createHash} from "node:crypto";
import {readFileSync} from "node:fs";
import path from "node:path";
import pg from "pg";
import {readSheet} from "read-excel-file/node";
import {readImprovement} from "../lib/product-improvement-repository.ts";
import {loadResearch} from "../lib/customer-research-repository.ts";
import {measure} from "./phase9-measure.mjs";

export async function postChecks(inputs){
 const {ws,db,one,q,owner,reviewer,recipient,student,people,p,p2,c,env,run,temp,grantId,contract,serviceCase,base}=inputs;
 const user=owner.authorization.userId;
 const {id:focus,project_id:project,cohort_id:cohort,product_id:product}=await one("select * from product_improvements where workspace_id=$1 and title='Earlier planning pilot'",[ws]);
 assert.equal(cohort,c);assert.equal(product,p);
 const plan=actor=>readImprovement(actor,{view:"board",project,focus});
 const read=(await plan(people.decision)).board[0];
 assert.equal(read.events.filter(x=>x.action==="APPROVE").length,1);
 assert.deepEqual(read.readings.map(m=>m.quantity),[0,1]);
 assert.deepEqual((await plan(owner)).board[0].readings.map(m=>m.quantity),[null,null]);
 const counts=(await loadResearch(owner,{project,view:"overview"})).counts;
 for(const key of ["samples","participants","interviews","evidence"])assert.equal(counts[key],null,key);
 const matrix=await readImprovement(owner,{view:"matrix",products:p+","+p2,project});
 assert.equal(matrix.total,1);
 assert.equal(matrix.needs[0].coverage.length,2);
 const need=matrix.needs[0];
 const reviewed=await readImprovement(owner,{project,view:"needs",focus:need.id});
 assert.equal(reviewed.needs[0].prevalence?.total??null,null);
 const event=await one("select actor from improvement_events where improvement_id=$1 and action='APPROVE'",[focus]);
 assert.equal(event.actor,people.decision.authorization.userId);
 const clock=await one(`select bool_and(case when m.baseline then last_day=i.starts-1 and first_day=last_day
  else first_day=i.starts and last_day=i.ends and observed_at>=i.started_at end) ok
  from improvement_measures m join product_improvements i on i.id=m.improvement_id where i.id=$1`,[focus]);
 assert.equal(clock.ok,true);
 console.log("PASS two products, one sample scope suppressed, full-day baseline and partial observation limited to collector");

 const study=await one("select revision from research_projects where id=$1",[project]);
 const participant=(await one("select id from research_participants where project_id=$1 and respondent=$2",[project,recipient])).id;
 const report=await one("select r.id,r.revision from student_reports r join report_grants g on r.id=g.report_id where g.id=$1",[grantId]);
 const app=new pg.Client({connectionString:env.DATABASE_URL});
 await app.connect();
 await app.query("select set_config('TimeZone',$1,false)",[(await one("select business_timezone from workspaces where id=$1",[ws])).business_timezone]);
 const as=u=>app.query("select set_config('app.workspace_id',$1,false),set_config('app.user_id',$2,false),set_config('app.aal','aal2',false)",[ws,u]);
 try{
  await as(user);
  const state=async()=>(await app.query("select public.improvement_state($1) state",[focus])).rows[0].state;
  const probe=async(sql,args,who=user)=>{
    await as(who);
    assert.equal(await state(),"LIVE");
    await app.query("begin");
    try{
     await app.query(sql,args);
     assert.notEqual(await state(),"LIVE");
     assert.equal((await app.query("select * from improvement_readings($1)",[focus])).rowCount,0);
    }finally{await app.query("rollback");}
    assert.equal(await state(),"LIVE");
  };
  for(const op of ["withdraw","revoke"]){
   const cmd={op,...report,studentId:student.id,requestKey:id(),...(op==="withdraw"?{reason:"Panel ended"}:{grantId})};
   await probe("select commit_student_report($1,$2,$3)",[cmd,owner.id,createHash("sha256").update(JSON.stringify(cmd)).digest("hex")]);
  }
  await probe("select research_commit($1,$2)",[{project,revision:study.revision,op:"withdraw",id:participant,requestKey:id()},owner.id]);
  await probe("select improvement_commit($1,$2)",[{project,op:"coverage",product:p,id:need.id,revision:need.revision,
    requestKey:id(),level:"FULL",basis:"New review",gap:"None noted",limits:"Pilot"} ,owner.id]);
  await q("begin");
  try{
   await q("delete from record_collaborators where workspace_id=$1 and user_id=$2 and resource_type='CONTACT' and resource_id=$3",[ws,people.decision.authorization.userId,recipient]);
   await q("select set_config('app.user_id',$1,true),set_config('app.workspace_id',$2,true),set_config('app.aal','aal2',true)",[people.decision.authorization.userId,ws]);
   await q("set local role crm_app");
   assert.equal((await q("select * from product_improvements where id=$1",[focus])).rowCount,0);
  }finally{await q("rollback");}
  console.log("PASS rollback-isolated withdrawal, grant revocation, participation, coverage and subject access");
  await measure(inputs,project,focus);
  const deny=async()=>{
    const r=await fetch(base+"/api/product-improvement?view=board&project="+project+"&focus="+focus,{headers:{cookie:"crm_session="+people.decision.token}});
    assert.equal(r.status,403);
    assert.doesNotMatch(await r.text(),/Timing|Study cadence|Earlier planning/);
  };
  await app.query("select research_commit($1,$2)",[{op:"member",role:"REMOVE",project,revision:study.revision,requestKey:id(),id:people.decision.authorization.userId},owner.id]);
  await deny();
  const marker=/Planning advocate|Earlier planning pilot|Private raw feedback|Timing unchanged|Proceed with pilot|SYNTH-V1/;
  for(const table of ["audit_events","user_notifications","mutation_receipts","crm_tasks"]){
    const exposed=await one("select count(*)::int n from "+table+" t where workspace_id=$1 and to_jsonb(t)::text ~ $2",[ws,marker.source]);
    assert.equal(exposed.n,0,table);
  }
 const privacy=async(contactId,type)=>{
  await as(user);
  const op=async data=>(await app.query("select public.privacy_request_command($1,$2) result",[data,id()])).rows[0].result;
  const exp=await op({operation:"create",type,contactId,changes:{},note:"Fictional research test"});
  for(const status of ["IDENTITY_REVIEW","IN_PROGRESS","WAITING_APPROVAL","FULFILLED"]){
   if(status==="FULFILLED")await as(reviewer.authorization.userId);
   const reviewToken=(await app.query("select r->>'reviewToken' as token from jsonb_array_elements(public.list_privacy_requests('all','all','all','all',1,20)->'items') r where r->>'id'=$1",[exp.id])).rows[0].token;
   await op({operation:"manage",id:exp.id,status,identityStatus:status==="IDENTITY_REVIEW"?"PENDING":"VERIFIED",reviewToken,decision:"Verified synthetic test"});
  }
  if(type==="EXPORT"){
   run(process.execPath,["scripts/process-generated-jobs.mjs"]);
   const job=(await db.query("select id,status from generated_jobs where privacy_request_id=$1",[exp.id])).rows[0];assert.equal(job.status,"READY");
   const data=JSON.stringify(await readSheet(readFileSync(path.join(temp,"objects","exports",ws,job.id+".xlsx"))));
   assert.match(data,/research_participation/);assert.doesNotMatch(data,marker);
  }
 };

 for(const type of ["EXPORT","DELETION"]){
   const start=performance.now();
   await privacy(recipient,type);
   console.log(type,Math.round(performance.now()-start),"ms");
 }
 const blank=async(table,clause,expected)=>{
   const result=await one("select count(*)::int n from "+table+" where project_id=$1 and ("+clause+")",[project]);
   assert.equal(result.n,expected,table);
 };
 await blank("research_documents","erased_at is not null and title='' and narrative=''",3);
 await blank("customer_needs","purpose_ref='' and problem='' and title='' and erased_at is not null",1);
 await blank("product_need_coverage","basis='' and gap='' and limits=''",2);
 await blank("product_improvements","proposal='' and title='' and baseline='' and erased_at is not null",1);
 await blank("improvement_reviews","purpose_ref is null and actual='' and limits=''",1);
 await blank("improvement_events","reason<>'' or conditions is not null",0);
 await blank("improvement_measures","true",0);
 await blank("research_participants","respondent is not null",0);
 assert.equal((await one("select count(*)::int n from crm_tasks t join improvement_tasks l on l.task_id=t.id where l.improvement_id=$1 and t.status='DONE'",[focus])).n,1);
 assert.equal((await one("select count(*)::int n from contracts c join payments p on p.contract_id=c.id join recognized_revenue_facts r on r.contract_id=c.id where c.id=$1 and c.contract_value=500 and p.amount=300 and r.amount=500",[contract])).n,1);
 assert.equal((await one("select count(*)::int n from student_success_cases where id=$1",[serviceCase])).n,1);
 console.log("PASS approved erasure through observations, export, separate task, case, payment and revenue retained");
 }finally{await app.end();}
}
