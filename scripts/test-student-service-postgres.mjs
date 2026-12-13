import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { seedProgressProgram } from "./test-student-progress-postgres.mjs";

import pg from "pg";


const one = async (client, sql, values = []) => (await client.query(sql, values)).rows[0];
const scalar = async (client, sql, values) => Object.values(await one(client, sql, values))[0];

async function main() {
  const urls = ["DATABASE_ADMIN_URL","DATABASE_URL","WORKER_DATABASE_URL"].map(key => new URL(process.env[key]));
  for(const url of urls){
    assert.equal(url.hostname,"127.0.0.1");
    assert.match(url.pathname,/^\/lumina_student_progress_qa(?:_final|_try[0-9]+)?$/);
    assert.equal(url.port,urls[0].port);
    assert.equal(url.pathname,urls[0].pathname);
  }
  assert.equal(urls[1].username,"crm_app");
  assert.equal(urls[2].username,"crm_worker");
  const [admin,app,worker]=urls.map(url=>new pg.Client({connectionString:url.href,statement_timeout:10000}));
  const id=randomUUID;
  const pass=message=>process.stdout.write("[student-service] PASS "+message+"\n");
  try {
    await Promise.all([admin.connect(),app.connect(),worker.connect()]);
    assert.match(await scalar(admin,"show server_version"),/^18\.7\b/);
    const ws=id(),outside=id(),owner=id(),other=id(),viewer=id(),sales=id(),foreign=id();
    await admin.query("insert into public.workspaces(id,slug,name,business_timezone) values($1,$1::uuid::text,'Fictional tracking tenant','America/New_York'),($2,$2::uuid::text,'Fictional tracking outsider','Asia/Shanghai')",[ws,outside]);
    for(const [actor,workspace,role] of [[owner,ws,"SUPER_ADMIN"],[other,ws,"ACADEMIC_SPECIALIST"],[sales,ws,"SALES_SPECIALIST"],[viewer,ws,"FINANCE_MANAGER"],[foreign,outside,"SUPER_ADMIN"]]){
      await admin.query("insert into app_auth.accounts(id,email,username) values($1,$2,$3)",[actor,actor+"@example.test","progress-"+actor.slice(0,8)]);
      await admin.query("insert into public.workspace_memberships(workspace_id,user_id,role) values($1,$2,$3)",[workspace,actor,role]);
    }
    const context=(actor=owner,workspace=ws)=>app.query(
      "select set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false),set_config('app.aal','aal2',false)",[actor,workspace]);
    const person=async label=>{
      const contact=await scalar(admin,"insert into public.contacts(workspace_id,owner_id,created_by,name_en,name_zh) values($1,$2,$2,$3,$3) returning id",[ws,other,label]);
      const student=await scalar(admin,"insert into public.students(workspace_id,owner_id,created_by,person_id) values($1,$2,$2,$3) returning id",[ws,other,contact]);
      return {contact,student};
    };
    const {student,contact}=await person("Fictional progress student");
    const fixture=await seedProgressProgram(admin,ws,other,student);
    await context();
    const c=id(), dest=id(), goal=id();
    const data={enrollment_id:fixture.enrollment,status:"ACTIVE",owner_id:other,health_status:"UNKNOWN",next_review_on:null,success_summary:null,plan_summary:"Practice weekly"};
    const create=(record,patch)=>app.query("select public.save_student_success_case($1,null,$2,$3,'')",[record,{...data,...patch},id()]);
    await create(c,{});
    await assert.rejects(create(id(),{}),/success_case_exists/);
    await create(dest,{enrollment_id:fixture.destinationEnrollment});
    const goalData={case_id:c,goal_type:"LANGUAGE",title:"Practice speaking",description:"Weekly plan",status:"ACTIVE",target_on:null,achieved_at:null,owner_id:other};
    const saveGoal=(revision)=>app.query("select public.save_student_success_goal($1,$2,$3,$4)",[goal,revision,goalData,id()]);
    await saveGoal(null);
    const read=(parent=c)=>scalar(app,"select public.student_service_brief($1)",[parent]);
    const save=(revision,input,key=id(),db=app)=>scalar(db,"select public.save_student_service($1,$2,$3,$4)",[c,revision,input,key]);
    const notes={reason:"Fictional weekly review",nextSteps:"Discuss next term"};
    const task={title:"Arrange language practice",dueAt:new Date(Date.now()+7*86400000).toISOString(),ownerId:owner};
    const taskInput={kind:"TASK",goalId:goal,goalRevision:1,task}, key=id();
    assert.equal((await read()).goals[0].title,goalData.title);
    const first=await save(1,taskInput,key);
    assert.deepEqual(await save(1,taskInput,key),first);
    await assert.rejects(save(1,{...taskInput,task:{...task,title:"Mismatch"}},key),/REQUEST_CONFLICT/);
    await assert.rejects(app.query("select public.save_student_success_case($1,1,$2,$3,'')",[c,{...data,status:"CLOSED"},id()]),/SERVICE_REVIEW_REQUIRED/);
    const visit={kind:"VISIT",source:"TEACHER",summary:"Speaking practice observed",occurredAt:"2024-06-06T10:00:00Z",goalId:goal,goalRevision:1};
    await assert.rejects(save(1,{...visit,task:{...task,ownerId:viewer}}),/OWNER_INVALID/);
    assert.equal((await read()).lastVisit,null);
    const record=await save(1,{...visit,task:{...task,ownerId:other}});
    assert.equal((await read()).healthAt,null);
    const assessment={...visit,health:"ON_TRACK",rationale:"Observed progress"};
    await save(1,assessment);await save(2,assessment);
    assert.equal(await scalar(app,"select count(*)::int from public.student_success_health_assessments where case_id=$1 and checkin_id is not null",[c]),2);
    const intervention=id();
    await app.query("select public.save_student_success_intervention($1,null,$2,$3,'')",[intervention,{case_id:c,risk_signal_id:null,intervention_type:"LANGUAGE_SUPPORT",status:"ACTIVE",owner_id:other,started_on:"2024-02-03",target_end_on:null,completed_at:null,summary:"Fictional tutoring",outcome_note:null},id()]);
    const support=await save(3,{kind:"TASK",interventionId:intervention,interventionRevision:1,task});
    const evaluation={kind:"EVALUATE",...notes,goalId:goal,goalRevision:1,effectiveOn:"2024-06-12",conclusion:"ACTIVE"};
    const original=await save(3,evaluation);
    await assert.rejects(save(3,evaluation),/VERSION_CONFLICT/);
    await save(3,{...evaluation,goalRevision:2,previousEvent:original.id,conclusion:"NOT_ACHIEVED",reason:"Needs additional speaking sessions"});
    assert.equal((await read()).goals[0].evaluation,"NOT_ACHIEVED");
    assert.equal((await read()).outcomes.length,0);
    pass("D atomic independent task, visit, repeated Health, intervention, manual evaluation and append-only correction");
    const review=(brief,kind,patch={})=>({kind,...notes,token:brief.token,decisions:Object.fromEntries(brief.work.map(x=>[x.kind+":"+x.id,"KEEP"])),...patch});
    const old=await read();
    await app.query("select public.save_student_success_outcome($1,null,$2,$3)",[id(),{case_id:c,goal_id:goal,outcome_type:"LANGUAGE",result:"OBSERVED",occurred_on:"2024-07-01",title:"Fictional participation",summary:null,owner_id:other},id()]);
    await assert.rejects(save(3,review(old,"TRANSITION",{conclusion:"PAUSED"})),/VERSION_CONFLICT/);
    const serviceActions=async()=> (await scalar(app,"select public.student_lifecycle_actions($1)",[{student}])).items;
    const pause=review(await read(),"TRANSITION",{conclusion:"PAUSED"});
    pause.decisions["INTERVENTION:"+intervention]="DEFER";
    pause.decisions["TASK:"+support.taskId]="DEFER";
    await save(3,pause);
    assert.ok(!(await serviceActions()).some(row=>row.source_id===intervention||row.source_id===support.taskId));
    assert.ok((await serviceActions()).some(row=>row.source_id===first.taskId));
    await save(4,review(await read(),"TRANSITION",{conclusion:"ACTIVE"}));
    assert.ok((await serviceActions()).some(row=>row.source_id===intervention&&row.task_count===1));
    const pending=await read();
    assert.equal(pending.work.filter(x=>x.kind==="TASK").length,3);
    const delegate=review(pending,"ASSIGN",{recipientId:other,changeCaseOwner:false});
    delegate.decisions["TASK:"+first.taskId]="REASSIGN";
    await save(5,delegate);
    assert.equal(await scalar(admin,"select recipient_id from public.reminders where source_id=$1 and status='PENDING'",[first.taskId]),other);
    await context(other);
    assert.equal((await read()).work.filter(x=>x.kind==="TASK").length,2);
    await assert.rejects(save(1,taskInput,key),/REQUEST_CONFLICT/);
    assert.equal(await scalar(app,"select count(*)::int from public.student_service_decisions where item_id=$1",[support.taskId]),0);
    const visitTask=await one(admin,"select * from public.crm_tasks where id=$1",[record.taskId]);
    await app.query("select public.save_crm_record('tasks',$1,(select updated_at from public.crm_tasks where id=$1),$2)",[visitTask.id,{status:"DONE"}]);
    await context();
    await context(other);
    const send=(cmd)=>scalar(app,"select public.save_student_service($1,1,$2,$3)",[dest,cmd,id()]);
    const transfer=await send({kind:'HANDOVER',...notes,recipientId:owner,destinationId:c,destinationRevision:5});
    await assert.rejects(send({kind:"ACCEPT",previousEvent:transfer.id,...notes}),/UPDATE_FORBIDDEN/);
    await context();
    assert.equal((await read()).pending[0].id,transfer.id);
    await admin.query("update app_auth.accounts set disabled_at=now(),status='DISABLED' where id=$1",[owner]);
    await assert.rejects(send({kind:"ACCEPT",previousEvent:transfer.id,...notes}),/UPDATE_FORBIDDEN/);
    await admin.query("update app_auth.accounts set disabled_at=null,status='ACTIVE' where id=$1",[owner]);
    await send({kind:"ACCEPT",previousEvent:transfer.id,...notes});
    assert.equal((await read()).pending.length,0);
    assert.equal((await read(dest)).goals.length,0);
    assert.equal((await read()).goals[0].id,goal);
    pass("E two enrollment cases, explicit receiver, disabled account, acknowledged handover with no reparenting");
    const waiting=await send({kind:"HANDOVER",...notes,recipientId:other});
    await context(other);
    await admin.query("update public.workspace_memberships set status='SUSPENDED' where workspace_id=$1 and user_id=$2",[ws,other]);
    await assert.rejects(send({kind:"ACCEPT",previousEvent:waiting.id,...notes}),/UPDATE_FORBIDDEN/);
    await context();
    await send({kind:"WITHDRAW",previousEvent:waiting.id,...notes});
    await admin.query("update public.workspace_memberships set status='ACTIVE' where workspace_id=$1 and user_id=$2",[ws,other]);
    assert.equal((await read(dest)).pending.length,0);
    const assignment=review(await read(),"ASSIGN",{recipientId:owner,changeCaseOwner:true});
    assignment.decisions["TASK:"+first.taskId]="REASSIGN";
    await save(5,assignment);
    assert.equal(await scalar(admin,"select recipient_id from public.reminders where source_id=$1 and status='PENDING'",[first.taskId]),owner);
    assert.equal(await scalar(admin,"select owner_id from public.crm_tasks where id=$1",[record.taskId]),other);
    assert.equal(await scalar(admin,"select owner_id from public.student_success_interventions where id=$1",[intervention]),other);
    await context(other);assert.equal(await read(),null);
    await context();pass("G delegated work, independent Task visibility, reassignment, reminder restoration and retained completed task");
    const handover={kind:"HANDOVER",...notes,recipientId:other,destinationId:dest,destinationRevision:1};
    await assert.rejects(save(6,handover),/OWNER_INVALID/);
    for(const [actor,workspace] of [[viewer,ws],[sales,ws],[foreign,outside]]){
      await context(actor,workspace);assert.equal(await read(),null);await assert.rejects(save(6,handover),/UPDATE_FORBIDDEN/);
    }
    await context();
    const clinical=await read();
    const close=review(clinical,"TRANSITION",{conclusion:"COMPLETED"});
    await assert.rejects(save(6,{...close,decisions:{}}),/DECISION_REQUIRED/);
    const peer=new pg.Client({connectionString:urls[1].href,statement_timeout:10000});
    await peer.connect();
    try{
      await peer.query("select set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false),set_config('app.aal','aal2',false)",[owner,ws]);
      const concurrent=await Promise.allSettled([save(6,close),save(6,close,id(),peer)]);
      assert.equal(concurrent.filter(x=>x.status==="fulfilled").length,1);
      assert.match(concurrent.find(x=>x.status==="rejected").reason.message,/VERSION_CONFLICT/);
    }finally{await peer.end()}
    assert.ok((await serviceActions()).some(row=>row.source_id===intervention&&!row.can_create));
    await assert.rejects(saveGoal(3),/SERVICE_REVIEW_REQUIRED/);
    await save(7,review(await read(),"TRANSITION",{conclusion:"ACTIVE"}));
    await admin.query("update public.contacts set archived_at=now() where id=$1",[contact]);
    assert.equal(await read(),null);
    await assert.rejects(save(1,taskInput,key),/UPDATE_FORBIDDEN/);
    await admin.query("update public.contacts set archived_at=null where id=$1",[contact]);
    assert.equal((await read()).outcomes.length,1);
    await admin.query("update public.students set identity_revoked_at=now() where id=$1",[student]);
    assert.equal(await read(),null);
    await assert.rejects(save(8,handover),/UPDATE_FORBIDDEN/);
    await admin.query("update public.students set identity_revoked_at=null where id=$1",[student]);
    assert.equal((await read()).goals[0].evaluation,"NOT_ACHIEVED");
    pass("F roles, tenant isolation, competing closure, closed history, resume, contact recovery, identity revocation and receipt denial");
  } finally {await Promise.all([admin.end(),app.end(),worker.end()]);}
}
await main();
