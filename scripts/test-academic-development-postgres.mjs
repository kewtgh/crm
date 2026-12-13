import assert from "node:assert/strict";
import { randomUUID as uuid } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import { readSheet } from "read-excel-file/node";
import { seedProgressProgram } from "./test-student-progress-postgres.mjs";

const urls = ["DATABASE_ADMIN_URL", "DATABASE_URL", "WORKER_DATABASE_URL"].map(k => new URL(process.env[k]));
for (const u of urls) {
  assert.equal(u.hostname, "127.0.0.1");
  assert.match(u.pathname, /^\/lumina_student_progress_qa(?:_try\d+|_final|_fresh)?$/);
  assert.equal(u.host + u.pathname, urls[0].host + urls[0].pathname);
}
assert.deepEqual(urls.map(u=>u.username), ["postgres","crm_app","crm_worker"]);
assert.equal(process.env.OBJECT_STORAGE_PROVIDER, "local");
assert.ok(path.resolve(process.env.OBJECT_STORAGE_LOCAL_ROOT).startsWith(path.resolve("work")+path.sep));
const [admin, app, worker, peer] = [...urls,urls[1]].map(u=>new pg.Client({connectionString:u.href,statement_timeout:10000}));
const one = async (db,sql,args=[]) => (await db.query(sql,args)).rows[0];
const scalar = async (db,sql,args) => Object.values(await one(db,sql,args))[0];
const ws=uuid(), otherWs=uuid(), actor=uuid(), checker=uuid(), outsider=uuid();
const as = (user=actor,db=app,workspace=ws)=>db.query("select set_config('app.workspace_id',$1,false),set_config('app.user_id',$2,false),set_config('app.aal','aal2',false)",[workspace,user]);
const pass = msg=>console.log("[academic] PASS "+msg);
try {
  await Promise.all([admin,app,peer,worker].map(db=>db.connect()));
  await admin.query("insert into public.workspaces(id,slug,name) values($1,$1::uuid::text,'Fictional grades'),($2,$2::uuid::text,'Fictional other')",[ws,otherWs]);
  for(const user of [actor,checker,outsider]){
    await admin.query("insert into app_auth.accounts(id,email,username) values($1,$2,$3)",[user,user+"@example.test","exam-"+user.substring(0,8)]);
    await admin.query("insert into public.workspace_memberships(workspace_id,user_id,role) values($1,$2,'SUPER_ADMIN')",[user===outsider?otherWs:ws,user]);
  }
  await as(); await as(actor,peer);
  const contact=await scalar(admin,"insert into public.contacts(workspace_id,name_zh,name_en,created_by,owner_id) values($1,'合成测评','Fictional assessment',$2,$2) returning id",[ws,actor]);
  const student=await scalar(admin,"insert into public.students(workspace_id,person_id,owner_id,created_by) values($1,$2,$3,$3) returning id",[ws,contact,actor]);
  const base=uuid(), key=uuid();
  const score=(value,label="Total")=>({format:"NUMBER",label,value,min:"0",max:"10",levels:[]});
  const data={kind:"LANGUAGE",name:"Fictional English",edition:"Exam v1",dimension:"Composite",scale:"Ten point v1",
    scores:[score("0"),score("5.5","Reading")],state:"CONFIRMED",assessed_on:"2019-05-04",source:"EXAM",evidence:"FICT-SOURCE-1",notes:null,
    term:"Spring",academic_year:"2018-2019",placement_id:null,enrollment_id:null,repeat_id:null,repeat_revision:null,change_reference:null};
  const save=(id,payload,rev=null,k=uuid(),db=app)=>scalar(db,"select public.save_student_assessment($1,$2,$3,$4,$5)",[student,id,rev,payload,k]);
  const count=(db,table)=>scalar(db,"select count(*)::int from public."+table+" where student_id=$1",[student]);
  const first=await Promise.all([save(base,data,null,key),save(base,data,null,key,peer)]);
  assert.deepEqual(first,[{id:base,revision:1},{id:base,revision:1}]);
  await assert.rejects(save(base,{...data,name:"Changed"},null,key),/RECORD_CONFLICT/);
  assert.equal(await scalar(app,"select public.inspect_student_identity(null,$1)->'evidence'->>'assessments'",[student]),"1");
  await assert.rejects(app.query("delete from public.student_assessment_versions"),/permission denied/);
  for(const patch of [{scores:[score("11")]},{scores:[score("1"),score("2")]},{source:"PARENT"},{state:"UNKNOWN"},{evidence:null},{scores:[score("NaN")]}]){
    await assert.rejects(save(uuid(),{...data,...patch}),/ACADEMIC_INVALID/);
  }
  for(const state of ["UNKNOWN","ABSENT","PLANNED"]) await save(uuid(),{...data,state,scores:[score(null)],assessed_on:state==="PLANNED"?"2040-04-02":data.assessed_on});
  const level={label:"Grade",format:"GRADE",levels:["A","B","C"],value:"B",min:null,max:null};
  await save(uuid(),{...data,kind:"SUBJECT",scale:"Letters",scores:[level]});
  await assert.rejects(save(uuid(),{...data,scores:[{...level,value:"D"}]}),/ACADEMIC_INVALID/);
  await save(uuid(),{...data,kind:"ENTRANCE",scale:"Narrative",scores:[{...level,format:"TEXT",levels:[],value:"Completed sample"}]});
  const actionList=async origins=>(await scalar(app,"select public.student_lifecycle_actions($1)",[{student,origins}])).items;
  const planned=(await actionList("ASSESSMENT"))[0];
  assert.equal(planned.due_on,"2040-04-02");
  await scalar(app,"select public.create_student_action_task($1,'ASSESSMENT',$2,1,'ASSESSMENT',$3,$4)",
    [student,planned.source_id,{title:"Fictional assessment reminder",ownerId:actor,dueAt:"2040-04-02T12:00:00Z"},uuid()]);
  assert.equal((await actionList("ASSESSMENT"))[0].task_count,1);
  pass("historical results without enrollment, receipt race, identity evidence, zero, absent, unknown, planned, parts, letter and narrative scales");
  const program=await seedProgressProgram(admin,ws,actor,student);
  const place=async school=>scalar(admin,`insert into public.student_academic_records(workspace_id,student_id,school_id,grade,academic_year,curriculum,valid_from,status,created_by)
      values($1,$2,$3,'G9','2020-2021','Example','2020-09-01','CURRENT',$4) returning id`,[ws,student,school,actor]);
  const p1=await place(program.origin),p2=await place(program.target);
  const next=uuid(), nextData={...data,assessed_on:"2020-10-09",placement_id:p1,enrollment_id:program.enrollment,repeat_id:base,repeat_revision:1,scores:[score("6"),score("6.5","Reading")]};
  await save(next,nextData);
  await assert.rejects(save(uuid(),{...nextData,edition:"Other version"}),/ACADEMIC_SCALE_CHANGED/);
  await assert.rejects(save(uuid(),{...nextData,scores:[{...score("6"),max:"100"},score("6.5","Reading")]}),/ACADEMIC_SCALE_CHANGED/);
  await save(uuid(),{...data,placement_id:p2,assessed_on:"2020-11-01",edition:"Other version"});
  await save(uuid(),{...data,assessed_on:"2020-11-03",state:"REPORTED",source:"STUDENT",repeat_id:base,repeat_revision:1});
  const trend=()=>app.query(`select assessed_on::text,actual,change from public.student_academic_trends where student_id=$1
    and comparison_key=(select comparison_key from public.student_assessments where id=$2) order by assessed_on`,[student,base]);
  assert.deepEqual((await trend()).rows.map(x=>[x.actual,x.change]),[["0",null],["6","6"]]);
  await admin.query("update public.student_academic_records set status='GRADUATED',valid_to='2021-06-01' where id=$1",[p1]);
  const correction={...nextData,repeat_id:null,repeat_revision:null,change_reference:"QA-CORRECT",scores:[score("7.5"),score("7","Reading")]};
  await save(next,correction,1);
  await assert.rejects(save(next,correction,1),/RECORD_CONFLICT/);
  await assert.rejects(save(next,{...correction,change_reference:null},2),/ACADEMIC_INVALID/);
  assert.equal(await scalar(app,"select count(*)::int from public.student_assessment_history where id=$1",[next]),2);
  assert.equal((await trend()).rows.at(-1).change,"7.5");
  pass("two placements, graduation retention, corrected trend, independent series, version and scale guards");
  const caseId=uuid(), goalId=uuid();
  await app.query("select public.save_student_success_case($1,null,$2,$3,'')",[caseId,{enrollment_id:program.enrollment,status:"ACTIVE",owner_id:actor,health_status:"UNKNOWN",next_review_on:null,success_summary:null,plan_summary:null},uuid()]);
  await app.query("select public.save_student_success_goal($1,null,$2,$3)",[goalId,{case_id:caseId,goal_type:"LANGUAGE",title:"Fictional study objective",description:"Read each week",status:"ACTIVE",target_on:"2024-06-01",achieved_at:null,owner_id:actor},uuid()]);
  const review=(id,payload,k=uuid())=>scalar(app,"select public.save_academic_review($1,$2,$3,$4)",[student,id,payload,k]);
  const refs={case_id:caseId,case_revision:1,goal_id:goalId,goal_revision:1,assessment_id:base,assessment_revision:1};
  const link={...refs,operation:"link",target_value:"8",measure_revision:null};
  await assert.rejects(review(goalId,{...link,target_value:"11"}),/ACADEMIC_INVALID/);
  await review(goalId,link);
  const goal=()=>one(app,"select * from public.student_academic_goals where id=$1",[goalId]);
  assert.equal((await goal()).gap,"0.5");
  await assert.rejects(review(goalId,link),/RECORD_CONFLICT/);
  const checkId=uuid(),reviewKey=uuid();
  const input={...refs,operation:"REVIEW",assessment_id:next,assessment_revision:2,source:"TEACHER",occurred_at:"2024-02-03T12:00:00Z",
    summary:"Fictional observed effort",next_steps:"Schedule support",next_review_on:"2024-03-01",task_due_at:"2040-02-20T01:00:00Z"};
  await assert.rejects(review(checkId,{...input,assessment_revision:1}),/RECORD_CONFLICT/);
  await assert.rejects(review(checkId,{...input,goal_id:uuid()}),/RELATED_RECORD_UNAVAILABLE/);
  const saved=await review(checkId,input,reviewKey);
  assert.deepEqual(await review(checkId,input,reviewKey),saved);
  const feedback=()=>one(app,"select * from public.student_academic_feedback where id=$1",[checkId]);
  const task=(await feedback()).task_id;
  assert.ok(task);assert.equal((await feedback()).source,"TEACHER");
  assert.equal(await scalar(app,"select next_review_on::text from public.student_success_cases where id=$1",[caseId]),"2024-03-01");
  await review(uuid(),{...input,operation:"FEEDBACK",case_revision:2,source:"PARENT",next_review_on:null,task_due_at:null});
  assert.equal(await count(app,"student_academic_feedback"),2);
  await app.query("select public.save_student_success_intervention($1,null,$2,$3,'')",[uuid(),{case_id:caseId,risk_signal_id:null,intervention_type:"LANGUAGE_SUPPORT",status:"ACTIVE",owner_id:actor,started_on:"2024-02-03",target_end_on:null,completed_at:null,summary:"Fictional tutoring",outcome_note:null},uuid()]);
  await app.query("select public.save_crm_record('tasks',$1,(select updated_at from public.crm_tasks where id=$1),$2)",[task,{status:"DONE"}]);
  await app.query("select public.save_student_success_outcome($1,null,$2,$3)",[uuid(),{case_id:caseId,goal_id:goalId,outcome_type:"LANGUAGE",result:"OBSERVED",occurred_on:"2024-03-01",title:"Fictional progress",summary:null,owner_id:actor},uuid()]);
  assert.equal((await feedback()).task_status,"DONE");
  assert.equal((await goal()).status,"ACTIVE"); assert.equal(Number((await goal()).outcomes),1);
  assert.equal(await scalar(app,"select health_status from public.student_success_cases where id=$1",[caseId]),"UNKNOWN");
  await save(next,{...correction,scores:[score("8"),score("7","Reading")]},2);
  assert.equal((await feedback()).stale,true); assert.equal((await goal()).gap,"0"); assert.equal((await goal()).status,"ACTIVE");
  assert.equal((await actionList("REVIEW"))[0].source_id,checkId);
  const evaluate={kind:"EVALUATE",goalId,goalRevision:1,assessmentId:next,assessmentRevision:3,measureRevision:1,
    effectiveOn:"2024-03-02",conclusion:"ACTIVE",reason:"Fictional evidence review",nextSteps:"Check consistency"};
  const service=(command)=>scalar(app,"select public.save_student_service($1,2,$2,$3)",[caseId,command,uuid()]);
  await assert.rejects(service({...evaluate,assessmentRevision:2}),/SERVICE_EVIDENCE_CONFLICT/);
  await service(evaluate);
  assert.equal((await actionList("REVIEW")).length,0);
  const brief=await scalar(app,"select public.student_service_brief($1)",[caseId]);
  assert.equal(brief.goals[0].evaluation,"ACTIVE");
  await service({kind:"TRANSITION",token:brief.token,conclusion:"PAUSED",reason:"Fictional pause",nextSteps:"Retain open support",
    decisions:Object.fromEntries(brief.work.map(x=>[x.kind+":"+x.id,"KEEP"]))});
  await save(base,{...data,change_reference:"QA-BASE"},1);
  assert.equal((await actionList("GOAL")).find(item=>item.source_id===goalId).work_kind,"EVIDENCE");
  assert.equal((await goal()).stale,true); assert.equal((await goal()).gap,null);
  pass("human review, stale evidence, exact goal gap, case follow-up, task link replay, support and outcome independently recorded");
  const total=await count(app,"student_assessments");
  await as(outsider,app,otherWs);
  assert.equal(await count(app,"student_assessments"),0);
  await assert.rejects(save(uuid(),data),/STUDENT_NOT_FOUND/);
  await as();
  await admin.query("update public.contacts set archived_at=now() where id=$1",[contact]);
  for(const table of ["student_assessment_history","student_academic_feedback","student_academic_goals","student_academic_trends"])assert.equal(await count(app,table),0);
  await assert.rejects(save(base,data,null,key),/STUDENT_NOT_FOUND/);
  await admin.query("update public.contacts set archived_at=null where id=$1",[contact]);
  assert.equal(await count(app,"student_assessments"),total);
  await admin.query("update public.workspace_memberships set role='FINANCE_SPECIALIST' where user_id=$1",[actor]);
  assert.equal(await count(app,"student_assessments"),0);
  await assert.rejects(review(checkId,input,reviewKey),/STUDENT_NOT_FOUND/);
  await admin.query("update public.workspace_memberships set role='SUPER_ADMIN' where user_id=$1",[actor]);
  pass("workspace isolation, contact archive/restore, change of actor capability and revoked replay");
  await assert.rejects(worker.query("select * from public.student_assessment_versions"),/permission denied/);
  await assert.rejects(worker.query("select public.academic_privacy_records($1,$2)",[uuid(),uuid()]),/worker_lease_lost/);
  const processor=uuid(), approval=uuid(), aiRun=uuid();
  const permit=(purpose="student.summary",fallback=false,db=app)=>scalar(db,"select public.ai_student_permit($1,$2,$3,$4)",[student,processor,purpose,fallback]);
  assert.equal(await scalar(app,"select public.ai_actor_role($1)",[ws]),null);
  for(const user of [actor,outsider]){
    await admin.query("update app_auth.accounts set must_change_password=false where id=$1",[user]);
    await admin.query("update public.workspace_memberships set must_change_password=false where user_id=$1",[user]);
  }
  await app.query("insert into public.ai_providers(workspace_id,id,settings) values($1,$2,$3)",[ws,processor,{dataClass:"STUDENT",enabled:true}]);
  assert.equal(await permit(),null);
  await app.query("insert into public.ai_student_permissions(id,workspace_id,student_id,provider_id,provider_version,version,settings) values($1,$2,$3,$4,1,1,$5)",
    [approval,ws,student,processor,{fields:"education-v1",basis:"SERVICE",routes:["student.summary"],enabled:true,through:"2099-01-01",region:"TEST",
      approval:"SYNTHETIC-RESTRICTED",deletion:"TEST-DELETE",safeguards:"TEST-SAFE",fallback:false,retentionDays:0}]);
  assert.equal(await permit(),approval+".1");
  assert.equal(await permit("visa.review"),null);
  assert.equal(await permit("student.summary",true),null);
  await as(outsider,peer,otherWs);
  assert.equal(await permit("student.summary",false,peer),null);
  await app.query("update public.ai_providers set version=2 where id=$1",[processor]);
  assert.equal(await permit(),null);
  await app.query(`insert into public.ai_platform_runs(id,workspace_id,actor_id,request_key,request_fingerprint,route_key,module,route_version,prompt_version,state,source_contact_id,source_revision,output_envelope)
     values($1,$2,$3,$4,'test','student.summary','STUDENTS',1,0,'SUCCEEDED',$5,'SYNTHETIC-TICKET','SYNTHETIC-CIPHER')`,[aiRun,ws,actor,uuid(),contact]);
  await assert.rejects(worker.query("select * from public.ai_student_permissions"),/permission denied/);
  pass("student AI deny by default, explicit purpose, provider version, fallback and tenant checks");
  const privacy=payload=>scalar(app,"select public.privacy_request_command($1,$2)",[payload,uuid()]);
  const exp=await privacy({operation:"create",type:"EXPORT",contactId:contact,changes:{},note:"Fictional academic export approval"});
  const parity=await scalar(admin,`select public.privacy_review_token(r)=encode(extensions.digest(((to_jsonb(r)-array['created_at','updated_at','due_at','fulfilled_at'])||jsonb_build_object(
    'created_at',extract(epoch from r.created_at),'updated_at',extract(epoch from r.updated_at),
    'due_at',extract(epoch from r.due_at),'fulfilled_at',extract(epoch from r.fulfilled_at)))::text,'sha256'),'hex') from public.privacy_requests r where id=$1`,[exp.id]);
  assert.equal(parity,true);
  for(const status of ["IDENTITY_REVIEW","IN_PROGRESS","WAITING_APPROVAL","FULFILLED"]){
    if(status==="FULFILLED")await as(checker);
    await privacy({operation:"manage",id:exp.id,status,identityStatus:status==="IDENTITY_REVIEW"?"PENDING":"VERIFIED",
      reviewToken:await scalar(app,"select r->>'reviewToken' from jsonb_array_elements(public.list_privacy_requests('all','all','all','all',1,20)->'items') r where r->>'id'=$1",[exp.id]),decision:"Fictional authorization"});
  }
  const transient=uuid();
  await admin.query(`insert into public.ai_platform_runs(id,workspace_id,actor_id,request_key,request_fingerprint,route_key,module,route_version,prompt_version,state,source_contact_id,source_revision,output_envelope,expires_at)
    values($1,$2,$3,$4,'test','student.summary','STUDENTS',1,0,'SUCCEEDED',$5,'SYNTHETIC-TICKET','SYNTHETIC-CIPHER',clock_timestamp()+interval '500 milliseconds')`,
    [transient,ws,actor,uuid(),contact]);
  await admin.query("select pg_sleep(0.6)");
  assert.equal(await scalar(admin,"select output_envelope is not null and expires_at<now() from public.ai_platform_runs where id=$1",[transient]),true);
  execFileSync(process.execPath,["scripts/process-generated-jobs.mjs"],{stdio:"inherit",timeout:25000});
  const job=await one(admin,"select id,status,error_message from public.generated_jobs where privacy_request_id=$1",[exp.id]);
  assert.equal(job.status,"READY",job.error_message??undefined);
  assert.equal(await scalar(admin,"select source_contact_id is null and source_revision is null and output_envelope is null from public.ai_platform_runs where id=$1",[transient]),true);
  pass("actual maintenance Worker removed expired student output and evidence while retaining billing metadata");
  const file=await readFile(path.join(process.env.OBJECT_STORAGE_LOCAL_ROOT,"exports",ws,job.id+".xlsx"));
  const exported=JSON.stringify(await readSheet(file));
  assert.equal(await scalar(admin,"select count(*)::int from public.user_notifications where source_id=$1 and kind='EXPORT'",[job.id]),1);
  assert.equal(await scalar(admin,"select status from public.privacy_requests where id=$1",[exp.id]),"FULFILLED");
  assert.doesNotMatch(exported,/SYNTHETIC-(RESTRICTED|CIPHER|TICKET)/);
  for(const value of ["student_processing_scope","student_analysis_history","student_action_reference","student_service_event","student_service_decision","Fictional evidence review","academic_assessment_version","QA-CORRECT","academic_review_context","academic_goal_measure","Fictional observed effort",next+"/1",next+"/3"]) assert.ok(exported.includes(value),value);
  await admin.query("update public.contacts set do_not_contact_reason='PRIVACY_DELETION:fictional' where id=$1",[contact]);
  assert.equal(await scalar(admin,"select count(*)::int from public.ai_student_permissions where student_id=$1",[student]),0);
  assert.equal(await scalar(admin,"select source_contact_id is null and source_revision is null and output_envelope is null from public.ai_platform_runs where id=$1",[aiRun]),true);
  for(const table of ["student_service_events","student_service_decisions","student_assessment_versions","student_goal_measures","student_learning_reviews","student_success_checkins","student_success_goals"])
    assert.equal(await scalar(admin,"select count(*)::int from public."+table+" where workspace_id=$1",[ws]),0);
  assert.equal(await scalar(admin,"select count(*)::int from public.student_action_task_refs where student_id=$1",[student]),0);
  assert.equal(await scalar(admin,"select count(*)::int from public.mutation_receipts where workspace_id=$1 and operation in ('STUDENT_SERVICE','ACADEMIC_ASSESSMENT','ACADEMIC_REVIEW','SUCCESS_CHECKIN_SAVE')",[ws]),0);
  assert.equal(await scalar(admin,"select count(*)::int from public.crm_tasks where id=$1",[task]),0);
  assert.equal(await scalar(admin,"select count(*)::int from public.reminders where source_type='TASK' and source_id=$1",[task]),0);
  pass("leased Worker export readback after two-person approval, scoped subject erasure, revision, receipt and task cleanup");
} finally {
  await Promise.allSettled([admin,app,worker,peer].map(db=>db.end()));
}
