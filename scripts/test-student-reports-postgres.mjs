import {createServer} from "node:https";
import {readFileSync} from "node:fs";
import {execFileSync} from "node:child_process";
import path from "node:path";
import {readSheet} from "read-excel-file/node";
import {processCommunicationDeliveries} from "./process-communication-deliveries.mjs";
import {workerJson,closeWorkerDatabase} from "./lib/worker-database.mjs";
import {guardian} from "./report-fixture.mjs";
import {changeReport,loadReports,readFamily} from "../lib/student-report-repository.ts";
import {randomUUID as id,randomBytes} from "node:crypto";
import assert from "node:assert/strict";
import pg from "pg";
import {fixtureServer,seedStudent,configure,safeTestDatabase} from "./student-ai-fixture.mjs";


import {executeAiAdminCommand} from "../lib/ai/admin.ts";
import {aiAdminCommand,aiGenerateSchema} from "../lib/ai/contracts.ts";
import {generateAiDraft,reviewAiDraft,fetchAiDrafts} from "../lib/ai/gateway.ts";
const db=new pg.Client({connectionString:safeTestDatabase()});
const ws=id(),user=id(),actor={id:id(),authorization:{userId:user,workspaceId:ws,role:"SUPER_ADMIN",aal:"aal2"}};
const fixture=await fixtureServer();
await db.connect();
const save=cmd=>executeAiAdminCommand(actor,aiAdminCommand.parse(cmd));
const app=new pg.Client({connectionString:process.env.DATABASE_URL});
await app.connect();
const as=u=>app.query("select set_config('app.workspace_id',$1,false),set_config('app.user_id',$2,false),set_config('app.aal','aal2',false)",[ws,u]);
const sent=[];
const sink=createServer({cert:readFileSync(process.env.QA_AI_CERT_PATH),key:readFileSync(process.env.QA_AI_KEY_PATH)},async(req,res)=>{
 const bytes=[];for await(const chunk of req)bytes.push(chunk);sent.push(Buffer.concat(bytes).toString());
 if(sent.length===1){res.writeHead(400);res.end(JSON.stringify({error:{code:"PROVIDER_REJECTED"}}));}
 else res.end(JSON.stringify({id:"receipt"}));
});
await new Promise(resolve=>sink.listen(0,"127.0.0.1",resolve));
const deliver=()=>processCommunicationDeliveries({environment:{...process.env,CRM_WORKSPACE_ID:ws,EMAIL_DELIVERY_WEBHOOK_URL:"https://127.0.0.1:"+sink.address().port,
 EMAIL_DELIVERY_WEBHOOK_TOKEN:id()},rpc:(name,body)=>workerJson("/db/rpc/"+name,{method:"POST",body:JSON.stringify(body)})});
try{
  await db.query("insert into public.workspaces(id,name,slug) values($1,'Fictional school',$1::uuid::text)",[ws]);
  await db.query("insert into app_auth.accounts(id,email,username,must_change_password) values($1,$2,$3,false)",[user,user+"@example.invalid","ai-"+user.slice(0,8)]);
  await db.query("insert into public.workspace_memberships(workspace_id,user_id,role,must_change_password) values($1,$2,'SUPER_ADMIN',false)",[ws,user]);
  await db.query("insert into app_auth.sessions(id,user_id,token_hash,csrf_hash,aal,password_version,idle_expires_at,absolute_expires_at) values($1,$2,$3,$4,'aal2',1,now()+interval '1 hour',now()+interval '1 hour')",[actor.id,user,randomBytes(32).toString("hex"),randomBytes(32).toString("hex")]);
  const s=await seedStudent(db,ws,user);
  const {student:studentId}=s;

  const teammate=async(workspaceId=ws)=>{
    const member={id:id(),authorization:{...actor.authorization,userId:id(),workspaceId}};
    const u=member.authorization.userId;
    await db.query("insert into app_auth.accounts(id,email,username,must_change_password) values($1,$2,$3,false)",[u,u+"@example.invalid","staff-"+u.slice(0,8)]);
    await db.query("insert into public.workspace_memberships(workspace_id,user_id,role,must_change_password) values($1,$2,'SUPER_ADMIN',false)",[workspaceId,u]);
    await db.query("insert into app_auth.sessions(id,user_id,token_hash,csrf_hash,aal,password_version,idle_expires_at,absolute_expires_at) values($1,$2,$3,$4,'aal2',1,now()+interval '1 hour',now()+interval '1 hour')",[member.id,u,randomBytes(32).toString("hex"),randomBytes(32).toString("hex")]);
    return member;
  };
  const checker=await teammate(),other=id();
  await db.query("insert into public.workspaces(id,name,slug) values($1,'Other school',$1::uuid::text)",[other]);
  const outsider=await teammate(other);
  await as(user);
  await app.query("select public.save_student_success_intervention($1,null,$2,$3,'')",[id(),{case_id:s.caseId,risk_signal_id:null,intervention_type:"LANGUAGE_SUPPORT",status:"COMPLETED",owner_id:user,started_on:"2024-02-03",target_end_on:null,completed_at:"2024-04-02T10:00:00Z",summary:"Private tutoring detail",outcome_note:null},id()]);
  await app.query("select public.save_student_service($1,1,$2,$3)",[s.caseId,{kind:"VISIT",source:"TEACHER",summary:"Private feedback",occurredAt:"2024-06-06T10:00:00Z",goalId:s.goal,goalRevision:1},id()]);
  await app.query("select public.save_student_success_outcome($1,null,$2,$3)",[id(),{case_id:s.caseId,goal_id:s.goal,outcome_type:"LANGUAGE",result:"OBSERVED",occurred_on:"2024-07-01",title:"Fictional participation",summary:null,owner_id:user},id()]);
  const g=await guardian(db,ws,user,studentId);
  const family=id(),sibling=id(),siblingContact=id();
  await db.query("insert into public.households(id,workspace_id,name_zh,name_en,owner_id,created_by) values($1,$2,'合成家庭','Fictitious family',$3,$3)",[family,ws,user]);
  await db.query("update public.students set household_id=$2 where id=$1",[studentId,family]);
  await db.query("insert into public.contacts(id,workspace_id,owner_id,created_by,name_en,name_zh) values($1,$2,$3,$3,'Sample sibling','合成同胞')",[siblingContact,ws,user]);
  await db.query("insert into public.students(id,workspace_id,person_id,owner_id,created_by,household_id) values($1,$2,$3,$4,$4,$5)",[sibling,ws,siblingContact,user,family]);
  const otherParent=await guardian(db,ws,user,sibling,true,false);
  await db.query("insert into public.household_members(workspace_id,household_id,contact_id,member_role,created_by) values($1,$2,$3,'PARENT',$4)",[ws,family,otherParent.recipient,user]);
  const range={from:"2024-01-01",through:"2028-12-31"};
  const scope={studentId,...range,enrollment:null,caseId:null,placement:null};
  const list=await loadReports(actor,{studentId});
  assert.equal(list.recipients[0].id,g.relationship);
  const facts=()=>loadReports(actor,{studentId,...range,view:"facts"});
  const {items}=await facts();
  assert.equal(items.filter(i=>i.kind==="ASSESSMENT").length,3);
  const selected=items.map(({kind,id,stamp})=>({kind,id,stamp}));
  const report=id(),get=()=>loadReports(actor,{studentId,report});
  const call=(op,revision,extra={})=>changeReport(actor,{op,id:report,studentId,requestKey:id(),revision,...extra});
  const edit={type:"PROGRESS",language:"both",caption:"Learning journey",scope,independent:true,selected,
    sections:[{key:"PLAN",zh:"核对下一阶段计划。",en:"Review next steps <script>invalid</script>."}]};
  await call("save",0,edit);
  const initial=await get();
  assert.equal(initial.stale,false);
  assert.deepEqual(initial.document.facts.filter(x=>x.data.change).map(x=>x.data.change),["1.5"]);
  console.log("PASS scoped facts",items.map(x=>x.kind));

  assert.ok(items.some(x=>x.kind==="OUTCOME"&&x.fact.data.serviceResult==="OBSERVED"));
  assert.ok(items.some(x=>x.kind==="INTERVENTION"));
  assert.ok(items.some(x=>x.kind==="GOAL"&&x.fact.data.status==="ACTIVE"));
  await assert.rejects(loadReports(outsider,{studentId,report}));
  await assert.rejects(call("save",1,{...edit,scope:{...scope,enrollment:s.program.destinationEnrollment,caseId:s.caseId}}));
  const route="student.report.draft";
  const config=await configure(save);
  await save({kind:"route",route,version:0,settings:config.settings});
  const permission=(version,allow)=>save({kind:"permission",providerId:config.provider,providerVersion:1,studentId,version,
    settings:{...config.grant,...(allow?{routes:[route],reportApproval:"REPORT-ONLY"}:{})}});
  const generate=()=>generateAiDraft(actor,aiGenerateSchema.parse({studentId,sourceId:report,requestKey:id(),route,locale:"en"}));
  await permission(0,false);
  await assert.rejects(generate(),{code:"AI_STUDENT_POLICY"});
  await permission(1,true);
  for(const mode of ["badKey","badFact"]){fixture.mode=mode;assert.equal((await generate()).output,null);}
  fixture.mode="normal";
  const draft=await generate();
  assert.ok(draft.output,draft.failure);
  const adopt=key=>reviewAiDraft(actor,key,{decision:"ACCEPTED",decisionKey:id()});
  await adopt(draft.requestKey);
  await permission(2,false);
  await assert.rejects(call("save",1,{...edit,aiDraftKey:draft.requestKey}));
  assert.equal((await fetchAiDrafts(actor,draft.requestKey))[0].output,null);
  await permission(3,true);
  const next=await generate();
  await adopt(next.requestKey);
  await call("save",1,{...edit,aiDraftKey:next.requestKey});
  assert.equal((await get()).ai_assisted,true);
  assert.doesNotMatch(JSON.stringify(fixture.hits),/private|fictional|learning journey|script>|example.invalid|[0-9a-f]{8}-[0-9a-f]{4}/i);
  await save({kind:"policy",version:1,settings:{...config.policy,monthlyMicros:1}});
  assert.equal((await generate()).failure,"AI_BUDGET_EXHAUSTED");
  console.log("PASS H independent purpose, no private fields, invalid evidence, review, revocation, budget");
  const approve=(revision)=>changeReport(checker,{op:"approve",id:report,studentId,requestKey:id(),revision,checked:true});
  await call("submit",2);
  await assert.rejects(call("approve",3,{checked:true}),{code:"REPORT_INDEPENDENT"});
  const both=await Promise.allSettled([approve(3),approve(3)]);
  assert.equal(both.filter(x=>x.status==="fulfilled").length,1);
  await app.query("select public.save_student_progress($1,1,$2,$3,false,false)",[s.transfer,id(),{
    enrollment_id:s.program.enrollment,owner_id:user,application_id:null,kind:"TRANSFER",status:"PLANNING",source_id:s.entry,
    study_months:24,reminder_days:[180,90,30,0],planned_on:"2026-01-31"}]);
  await assert.rejects(call("publish",4,g),{code:"REPORT_STALE"});
  edit.selected=(await facts()).items.map(({kind,id,stamp})=>({kind,id,stamp}));
  await call("save",4,edit);
  await call("submit",5);await approve(6);
  const second=await guardian(db,ws,user,studentId);
  const unauthorized=await guardian(db,ws,user,studentId,false);
  await assert.rejects(call("publish",7,otherParent),{code:"REPORT_RECIPIENT"});
  await assert.rejects(call("publish",7,unauthorized),{code:"REPORT_RECIPIENT"});
  const key=id(),pub=await call("publish",7,{...g,requestKey:key});
  if(process.env.QA_V4_UPGRADE==="1")await (await import("./test-v4-upgrade.mjs")).upgradePublished(db,app);
  assert.equal((await call("publish",7,{...g,requestKey:key})).link,undefined);
  await assert.rejects(call("publish",7,g));
  const pair=link=>readFamily({op:"pair",link});
  const device=await pair(pub.link);
  const access=(op,body={})=>readFamily({op,session:device.session,...body});
  assert.ok((await access("open")).pending);
  const grantId=(await get()).grants[0].id;
  const verify={grantId,method:"IN_PERSON",code:device.code};
  await assert.rejects(call("verify",8,{...verify,code:String(99999999-Number(device.code)).padStart(8,"0")}));
  await call("verify",8,verify);
  await assert.rejects(pair(pub.link));
  const shared=await access("open");
  assert.doesNotMatch(JSON.stringify(shared),/Private|Fictional|@|owner|href|[0-9a-f]{8}-[0-9a-f]{4}/i);
  assert.equal((await access("ack")).acknowledged,true);
  const comment={requestKey:id(),kind:"CORRECTION",body:"<b>Check next term</b>"};
  for(let i=0;i<2;i++)assert.equal((await access("feedback",comment)).responses,1);
  const feedback=(await get()).feedback[0].id;
  await assert.rejects(call("consult",9,{grantId,feedback,confirmed:true}),/REPORT_RECIPIENT/);
  await call("task",9,{grantId,feedback,dueAt:g.expires});
  await assert.rejects(call("task",10,{grantId,feedback,dueAt:g.expires}));
  const task=(await get()).feedback[0].task_id;
  assert.ok(task);
  assert.equal((await app.query("select source_id from public.student_action_task_sources where task_id=$1 and origin='REPORT'",[task])).rows[0].source_id,report);
  assert.ok((await app.query("select public.student_lifecycle_actions($1) as actions",[{student:studentId,origins:"TASK"}])).rows[0].actions.items.some(t=>t.source_id===task));
  console.log("PASS D F G concurrent review, stale evidence, narrow publication, recipient device, feedback and action");

  await call("notify",10,{grantId});
  assert.equal((await deliver()).failed,1);
  assert.equal((await deliver()).claimed,0);
  const otherLink=await call("grant",11,second);
  const otherGrant=(await get()).grants[0].id;
  await call("notify",12,{grantId:otherGrant});
  await call("revoke",13,{grantId:otherGrant});
  await assert.rejects(pair(otherLink.link));
  assert.equal((await deliver()).failed,1);
  assert.equal(sent.length,1);
  await call("grant",14,second);
  const third=(await get()).grants[0].id;
  await call("notify",15,{grantId:third});
  assert.equal((await deliver()).sent,1);
  assert.equal((await deliver()).claimed,0);
  assert.equal(sent.length,2);assert.doesNotMatch(sent.join(""),/Fictional|Learning journey|portal\/report|6\.5/);
  console.log("PASS Communication Worker with local HTTPS failure, withdrawal before dispatch and repeat-safe provider receipt");

  const corrected=id();
  await access("feedback",{requestKey:id(),kind:"NEXT_STAGE",body:"Private plan for a later course"});
  const question=(await get()).feedback.find(f=>f.kind==="NEXT_STAGE").id;
  const consultation={grantId,feedback:question,confirmed:true,requestKey:id()};
  await call("consult",16,consultation);
  assert.equal((await call("consult",16,consultation)).replayed,true);
  await assert.rejects(call("consult",17,{...consultation,requestKey:id()}));
  const inquiry=(await get()).feedback.find(f=>f.id===question).inquiry_id;
  assert.ok(inquiry);
  const lead=(await db.query("select * from public.leads where id=$1",[inquiry])).rows[0];
  assert.equal(lead.buyer_contact_id,g.recipient);
  assert.equal(lead.pool_visibility,"PRIVATE");assert.equal(lead.status,"NEW");
  assert.doesNotMatch(JSON.stringify(lead),/Private plan|Private feedback|Learning journey/);
  console.log("PASS I explicit inquiry, existing recipient, receipt replay, no private notes");
  await call("correct",17,{previousId:report,id:corrected,reason:"Fictional revision"});
  const amend=(op,revision,extra={},person=actor)=>changeReport(person,{id:corrected,studentId,requestKey:id(),op,revision,...extra});
  await amend("save",1,{...edit,caption:"Updated"});
  await amend("submit",2);await amend("approve",3,{checked:true},checker);
  const replacement=await amend("publish",4,g);
  await assert.rejects(access("open"));
  const original=await get();
  assert.equal(original.status,"SUPERSEDED");
  assert.equal(original.document.caption,"Learning journey");
  const replacementDevice=await pair(replacement.link);
  await db.query("update public.student_guardian_relationships set legal_authority=false where id=$1",[g.relationship]);
  await assert.rejects(readFamily({op:"open",session:replacementDevice.session}));
  await db.query("update public.student_guardian_relationships set legal_authority=true where id=$1",[g.relationship]);
  await assert.rejects(pair(replacement.link));
  const expired=await amend("grant",5,second);
  await db.query("update public.report_grants set expires_at=now()-interval '1 minute' where report_id=$1 and revoked_at is null",[corrected]);
  await assert.rejects(pair(expired.link));
  const limited=await amend("grant",6,second);
  for(let i=0;i<5;i++)await pair(limited.link);
  await assert.rejects(pair(limited.link));
  const live=await amend("grant",7,second);
  const current=(await db.query("select updated_at::text stamp from students where id=$1",[studentId])).rows[0];
  assert.equal((await app.query("select archive_business_record('STUDENT',$1,null,$2,$3) as archived",[studentId,current.stamp,id()])).rows[0].archived,true);
  await assert.rejects(get());
  await assert.rejects(pair(live.link));
  const archived=(await db.query("select archived_at::text as stamp from public.students where id=$1",[studentId])).rows[0].stamp;
  await app.query("select public.restore_recycle_record_command('workspace','STUDENT',$1,$2,$3)",[studentId,archived,id()]);
  await assert.rejects(pair(live.link));
  await amend("withdraw",8,{reason:"End of access"});
  const brief=(await app.query("select public.student_service_brief($1) data",[s.caseId])).rows[0].data;
  await app.query("select public.save_student_service($1,(select revision from public.student_success_cases where id=$1),$2,$3)",[s.caseId,{
    kind:"TRANSITION",token:brief.token,reason:"Fictional stage done",nextSteps:"Evaluate new stage",conclusion:"COMPLETED",
    decisions:Object.fromEntries(brief.work.map(x=>[x.kind+":"+x.id,"KEEP"]))},id()]);
  const destination=id(),later=id();
  await app.query("select public.save_student_success_case($1,null,$2,$3,'')",[destination,{enrollment_id:s.program.destinationEnrollment,owner_id:user,
    status:"ACTIVE",health_status:"UNKNOWN",next_review_on:"2027-06-30",success_summary:null,plan_summary:null},id()]);
  const laterScope={...scope,enrollment:s.program.destinationEnrollment,caseId:destination};
  const nextItems=(await loadReports(actor,{studentId,view:"facts",...range,enrollment:laterScope.enrollment,caseId:destination})).items;
  assert.ok(nextItems.length&&nextItems.every(i=>i.stage===laterScope.enrollment&&i.caseId!==s.caseId));
  await call("save",0,{...edit,scope:laterScope,id:later,selected:nextItems.map(({kind,id,stamp})=>({kind,id,stamp}))});
  assert.deepEqual((await get()).document,original.document);
  console.log("PASS I version replacement, relationship loss, expiry, rate limit, archive, closure and independent next-stage report");
  assert.equal(process.env.OBJECT_STORAGE_PROVIDER,"local");
  assert.ok(path.resolve(process.env.OBJECT_STORAGE_LOCAL_ROOT).startsWith(path.resolve("work")+path.sep));
  async function privacyRequest(contactId,type="EXPORT"){
    await as(user);
    const command=async data=>(await app.query("select public.privacy_request_command($1,$2) result",[data,id()])).rows[0].result;
    const exp=await command({operation:"create",type,contactId,changes:{},note:"Fictional report data"});
    for(const status of ["IDENTITY_REVIEW","IN_PROGRESS","WAITING_APPROVAL","FULFILLED"]){
      if(status==="FULFILLED")await as(checker.authorization.userId);
      const reviewToken=(await app.query("select r->>'reviewToken' as token from jsonb_array_elements(public.list_privacy_requests('all','all','all','all',1,20)->'items') r where r->>'id'=$1",[exp.id])).rows[0].token;
      await command({operation:"manage",id:exp.id,status,identityStatus:status==="IDENTITY_REVIEW"?"PENDING":"VERIFIED",reviewToken,decision:"Fictitious authorization"});
    }
    if(type==="DELETION"){
      const erased=(await db.query("select do_not_contact_reason from public.contacts where id=$1",[contactId])).rows[0];
      assert.equal(erased.do_not_contact_reason,"PRIVACY_DELETION:"+exp.id);
      return;
    }
    execFileSync(process.execPath,["scripts/process-generated-jobs.mjs"],{stdio:"inherit",timeout:20000});
    const job=(await db.query("select id from public.generated_jobs where privacy_request_id=$1",[exp.id])).rows[0];
    const data=JSON.stringify(await readSheet(readFileSync(path.join(process.env.OBJECT_STORAGE_LOCAL_ROOT,"exports",ws,job.id+".xlsx"))));
    assert.doesNotMatch(data,/SYNTH-REPORT|Check next term|script>invalid/);
    return data;
  }
  const former=await teammate();
  const formerId=former.authorization.userId;
  await db.query("update public.workspace_memberships set role='ACADEMIC_SPECIALIST' where user_id=$1",[formerId]);
  former.authorization.role="ACADEMIC_SPECIALIST";
  await db.query("insert into public.record_collaborators(workspace_id,resource_type,resource_id,user_id,access_level,granted_by) values($1,'CONTACT',$2,$3,'READ',$4)",[ws,s.contact,formerId,user]);
  const solo=items=>items.filter(x=>x.kind==="ASSESSMENT").map(({kind,id,stamp})=>({kind,id,stamp}));
  const own=id();
  await changeReport(former,{...edit,op:"save",id:own,revision:0,requestKey:id(),studentId,
    selected:solo((await loadReports(former,{view:"facts",studentId,...range})).items)});
  assert.equal((await loadReports(former,{studentId,report:own})).status,"DRAFT");
  await assert.rejects(changeReport(former,{op:"approve",checked:true,id:own,revision:1,requestKey:id(),studentId}));
  await db.query("delete from public.record_collaborators where resource_id=$1 and user_id=$2",[s.contact,formerId]);
  await assert.rejects(loadReports(former,{studentId,report:own}));
  console.log("PASS family boundaries, sibling guardian exclusion and author access revocation");
  const learner=await privacyRequest(s.contact),guardianExport=await privacyRequest(g.recipient);
  assert.match(learner,/student_report/);assert.doesNotMatch(learner,/guardian_report_access/);
  assert.match(guardianExport,/guardian_report_access/);assert.doesNotMatch(guardianExport,/student_report/);
  for(const contact of [g.recipient,s.contact])await privacyRequest(contact,"DELETION");
  for(const table of ["student_reports","report_grants","report_feedback"])assert.equal((await db.query("select id from public."+table+" where workspace_id=$1",[ws])).rowCount,0);
  console.log("PASS privacy Worker isolated subject exports, report and grant erasure");
}finally{sink.closeAllConnections();sink.close();await closeWorkerDatabase();await app.end();fixture.close();await db.end()}
