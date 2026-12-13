import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import pg from "pg";

const run = promisify(execFile);
const one = async (client, sql, values = []) => (await client.query(sql, values)).rows[0];
const scalar = async (client, sql, values) => Object.values(await one(client, sql, values))[0];

export async function seedProgressProgram(admin, workspace, owner, student, suffix = randomUUID().slice(0,8)) {
  const school = async (code, zh) => scalar(admin,
    "insert into public.organizations(workspace_id,owner_id,created_by,name_en,name_zh) values($1,$2,$2,$3,$4) returning id",
    [workspace,owner,"Fictional "+code+" "+suffix,zh+" "+suffix]);
  const origin = await school("Foundation Academy","合成预科学院");
  const target = await school("Harbor College","合成海港学院");
  const product = await scalar(admin,
    "insert into public.products(workspace_id,code,name_en,name_zh,billing_unit,duration_en,duration_zh) values($1,$2,'Fictional Foundation','合成预科','PROJECT','Two years','两年') returning id",
    [workspace,"TRACK-"+suffix]);
  const cohort = async name => scalar(admin,
    "insert into public.product_cohorts(workspace_id,product_id,code,name_en,name_zh,status) values($1,$2,$3,$4,$4,'RECRUITING') returning id",
    [workspace,product,name.replaceAll(" ","-").toUpperCase(),name]);
  const entryCohort = await cohort("Synthetic Foundation "+suffix);
  const targetCohort = await cohort("Synthetic Destination "+suffix);
  const enrollment = async c => scalar(admin,
    "insert into public.student_enrollments(workspace_id,student_id,cohort_id,owner_id,status,enrolled_at) values($1,$2,$3,$4,'ACTIVE','2024-01-01T00:00:00Z') returning id",
    [workspace,student,c,owner]);
  return {origin,target,product,entryCohort,targetCohort,enrollment:await enrollment(entryCohort),destinationEnrollment:await enrollment(targetCohort)};
}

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
  const pass=message=>process.stdout.write("[student-progress] PASS "+message+"\n");
  try {
    await Promise.all([admin.connect(),app.connect(),worker.connect()]);
    assert.match(await scalar(admin,"show server_version"),/^18\.7\b/);
    const ws=id(),outside=id(),owner=id(),other=id(),viewer=id(),foreign=id();
    await admin.query("insert into public.workspaces(id,slug,name,business_timezone) values($1,$1::uuid::text,'Fictional tracking tenant','America/New_York'),($2,$2::uuid::text,'Fictional tracking outsider','Asia/Shanghai')",[ws,outside]);
    for(const [actor,workspace,role] of [[owner,ws,"SUPER_ADMIN"],[other,ws,"SUPER_ADMIN"],[viewer,ws,"CUSTOMER_SUCCESS_SPECIALIST"],[foreign,outside,"SUPER_ADMIN"]]){
      await admin.query("insert into app_auth.accounts(id,email,username) values($1,$2,$3)",[actor,actor+"@example.test","progress-"+actor.slice(0,8)]);
      await admin.query("insert into public.workspace_memberships(workspace_id,user_id,role) values($1,$2,$3)",[workspace,actor,role]);
    }
    const context=(actor=owner,workspace=ws)=>app.query(
      "select set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false),set_config('app.aal','aal2',false)",[actor,workspace]);
    const person=async label=>{
      const contact=await scalar(admin,"insert into public.contacts(workspace_id,owner_id,created_by,name_en,name_zh) values($1,$2,$2,$3,$3) returning id",[ws,owner,label]);
      const student=await scalar(admin,"insert into public.students(workspace_id,owner_id,created_by,person_id) values($1,$2,$2,$3) returning id",[ws,owner,contact]);
      return {contact,student};
    };
    const {student,contact}=await person("Fictional progress student");
    const fixture=await seedProgressProgram(admin,ws,owner,student);
    await context();
    const application=async(enrollment,school)=>scalar(app,
      "select (public.save_student_application($1,null,$2,$3,'')).id",
      [id(),{enrollment_id:enrollment,target_organization_id:school,external_application_id:null,deadline_on:null,
        status:"DRAFT",decision:null,submitted_at:null,decision_at:null,withdrawn_at:null,owner_id:owner},id()]);
    const applicationA=await application(fixture.enrollment,fixture.origin);
    const applicationB=await application(fixture.enrollment,fixture.target);
    const destinationApplication=await application(fixture.destinationEnrollment,fixture.target);
    const key=id();
    const base={enrollment_id:fixture.enrollment, owner_id:owner, application_id:applicationA};
    const save=(record,revision,data,confirm=false,start=false,request=id())=>scalar(app,
      "select public.save_student_progress($1,$2,$3,$4,$5,$6)",[record,revision,request,data,confirm,start]);
    const read=rid=>one(app,"select * from public.student_progress_records where id=$1",[rid]);
    const field=async(rid,name)=>scalar(app,"select "+name+"::text from public.student_progress_records where id=$1",[rid]);
    const rows=async kind=>(await app.query("select id from public.student_progress_records where kind=$1",[kind])).rows;
    const marker=async (type,applicationId,result,record=id(),revision=null)=>scalar(app,
      "select (public.save_admission_milestone($1,$2,$3,$4,'')).id",
      [record,revision,{enrollment_id:fixture.enrollment,application_id:applicationId,milestone_type:type,status:"COMPLETED",
        due_at:null,scheduled_at:null,completed_at:"2024-01-11T00:00:00Z",outcome:null,owner_id:owner,external_reference:null,note:null,
        metadata:result?{result}:{},sequence:1},id()]);
    const visaA=id(),visaB=id(),visaC=id();
    const visa={...base,kind:"VISA",status:"PREPARING",visa_requirement:"REQUIRED",lead_days:30};
    assert.deepEqual(await save(visaA,null,visa,false,false,key),await save(visaA,null,visa,false,false,key));
    await assert.rejects(save(visaA,null,{...visa,country:"Different"},false,false,key),/TRACKING_REQUEST_CONFLICT/);
    await save(visaB,null,{...visa,application_id:applicationB});
    await save(visaC,null,{...visa,application_id:applicationA});
    assert.equal((await rows("VISA")).length,3);
    const resultId=await marker("VISA_RESULT",applicationA);
    await save(visaA,1,{...visa,result_id:resultId});
    assert.equal((await read(visaA)).visa_result,null);
    await assert.rejects(save(visaB,1,{...visa,application_id:applicationB,result_id:resultId}),/TRACKING_EVIDENCE_INVALID/);
    await marker("VISA_RESULT",applicationA,"APPROVED",resultId,1);
    assert.equal((await read(visaA)).progress_status,"APPROVED");
    assert.equal((await read(visaA)).issued_on,null);
    assert.equal((await read(visaB)).visa_result,null);
    const actions=async origins=>(await scalar(app,"select public.student_lifecycle_actions($1)",[{student,origins}]))?.items??[];
    assert.ok((await actions("VISA")).some(r=>r.source_id===visaA&&r.work_kind==="VISA_REVIEW"));
    assert.ok(!(await actions("VISA")).some(r=>r.source_id===visaB&&r.work_kind==="VISA_REVIEW"));
    await save(visaA,2,{...visa,result_id:resultId,issued_on:"2024-02-02",valid_until:"2025-02-02",confirmation_reference:"QA-148-VISA"},true);
    assert.equal((await read(visaA)).progress_status,"EXPIRED");
    assert.ok((await read(visaA)).confirmed_at);
    await assert.rejects(save(visaA,2,visa),/TRACKING_VERSION_CONFLICT/);
    pass("independent visa attempts, live Admissions evidence, explicit confirmation, conflict and idempotency");

    const config = (rid,cohort,enabled,months=24)=>scalar(app,"select public.save_student_transfer_policy($1,null,$2)",
      [rid,{product_id:fixture.product,cohort_id:cohort,enabled,study_months:months,reminder_days:[180,90,30,0]}]);
    await config(id(),null,true);
    await config(id(),fixture.targetCohort,false);
    assert.equal((await one(app,"select (public.student_transfer_policy($1)).*",[fixture.enrollment])).enabled,true);
    assert.equal((await one(app,"select (public.student_transfer_policy($1)).*",[fixture.destinationEnrollment])).enabled,false);
    const entryId=id(),targetId=id(),plannedId=id();
    const entry={...base,kind:"MATRICULATION",status:"PENDING",planned_on:"2024-02-29"};
    await save(entryId,null,entry);
    await scalar(app,"select (public.save_student_application($1,1,$2,$3,'')).id",[applicationA,{
      enrollment_id:fixture.enrollment,target_organization_id:fixture.origin,external_application_id:null,deadline_on:null,
      status:"DECIDED",decision:"ADMITTED",submitted_at:"2024-01-01T00:00:00Z",decision_at:"2024-01-02T00:00:00Z",
      withdrawn_at:null,owner_id:owner,
    },id()]);
    const contractId=await scalar(app,"select (public.create_buyer_contract($1,$2,null,$3,'2024-01-01','2028-01-01','CNY',100)).id",
      ["Fictional progress "+id(),fixture.origin,fixture.product]);
    await scalar(app,"select (public.link_contract_enrollment($1,$2,$3,$4)).id",[id(),contractId,fixture.enrollment,id()]);
    const schedule=await scalar(app,"select (public.save_receivable_schedule($1,$2)).id",
      [contractId,JSON.stringify([{dueDate:"2024-02-29",amount:100}])]);
    const paid=await scalar(app,"select (public.record_trade_payment($1,$2,100,'CNY','Fictional paid receipt',now(),$3,null)).id",
      [contractId,schedule,id()]);
    assert.ok(paid);
    assert.equal((await read(entryId)).application_decision,"ADMITTED");
    assert.equal((await read(entryId)).actual_on,null);
    assert.equal((await rows("TRANSFER")).length,0);
    await assert.rejects(save(entryId,1,{...entry,status:"CONFIRMED",actual_on:"2024-02-29"}),/TRACKING_CONFIRMATION_REQUIRED/);
    const confirmed={...entry,status:"CONFIRMED",actual_on:"2024-02-29",confirmation_reference:"QA-148-ENTRY"};
    await save(entryId,1,confirmed,true,true);
    const [transferRow]=await rows("TRANSFER");
    const transferId=transferRow.id;
    assert.equal(await field(transferId,"expected_transfer_on"),"2026-02-28");
    const destination={...confirmed,enrollment_id:fixture.destinationEnrollment,application_id:destinationApplication,actual_on:"2026-02-28"};
    await assert.rejects(save(targetId,null,destination,true,true),/TRACKING_POLICY_REQUIRED/);
    await save(targetId,null,destination,true);
    assert.equal((await rows("TRANSFER")).length,1);
    await save(plannedId,null,{...entry,application_id:applicationB,planned_on:"2025-08-31"});
    const draftTransfer={...base,application_id:null,kind:"TRANSFER",status:"NOT_STARTED",study_months:18,
      reminder_days:[180,90,30,0],source_id:plannedId};
    const tentative=id(),unknownEntry=id(),unknownTransfer=id();
    await save(tentative,null,draftTransfer);
    assert.equal(await field(tentative,"expected_transfer_on"),"2027-02-28");
    assert.equal((await read(tentative)).provisional,true);
    await save(unknownEntry,null,{...entry,application_id:applicationB,planned_on:null});
    await save(unknownTransfer,null,{...draftTransfer,source_id:unknownEntry});
    assert.equal((await read(unknownTransfer)).expected_transfer_on,null);
    assert.equal(await scalar(admin,"select count(*)::int from public.student_progress_reminder_schedule where tracking_id in ($1,$2)",[tentative,unknownTransfer]),0);
    pass("offer and posted payment independent of actual entry; 24 calendar months, policy override and tentative dates");

    const runWorker=()=>run(process.execPath,["scripts/process-reminders.mjs"],{env:{...process.env,WORKER_DATABASE_URL:urls[2].href,DATABASE_SSL:"false"},timeout:15000});
    const appointment=id();
    const appointmentData={enrollment_id:fixture.enrollment,application_id:applicationB,milestone_type:"VISA_APPOINTMENT",
      status:"SCHEDULED",due_at:null,scheduled_at:"2026-11-10T15:00:00Z",completed_at:null,outcome:null,owner_id:owner,
      external_reference:null,note:null,metadata:{},sequence:1};
    await scalar(app,"select (public.save_admission_milestone($1,null,$2,$3,'')).id",[appointment,appointmentData,id()]);
    await save(visaB,1,{...visa,application_id:applicationB,appointment_id:appointment,status:"AWAITING_APPOINTMENT"});
    const counts=()=>admin.query("select l.checkpoint,l.task_id,t.status,t.owner_id,t.archived_at,t.due_at::text due,r.recipient_id from public.student_progress_task_links l join public.crm_tasks t on t.id=l.task_id left join public.reminders r on r.source_id=l.task_id and r.status='PENDING' where l.tracking_id=$1 order by l.checkpoint",[transferId]).then(result=>result.rows);
    await Promise.all([runWorker(),runWorker()]);
    const appointmentTask=await scalar(admin,"select task_id from public.student_progress_task_links where tracking_id=$1 and checkpoint='VISA_APPOINTMENT'",[visaB]);
    assert.ok(appointmentTask);
    assert.equal((await actions("VISA")).find(r=>r.source_id===visaB&&r.cycle==="VISA_APPOINTMENT").tasks[0].id,appointmentTask);
    await scalar(app,"select (public.save_admission_milestone($1,1,$2,$3,'')).id",
      [appointment,{...appointmentData,status:"COMPLETED",completed_at:"2026-11-10T15:00:00Z"},id()]);
    const first=await counts();
    assert.equal(first.length,4);
    const transferWork=async()=>(await actions("TRANSFER")).filter(r=>r.source_id===transferId);
    const checkpoints=await transferWork();
    assert.equal(checkpoints.length,4);
    assert.equal(new Set(checkpoints.map(r=>r.action_id)).size,4);
    for(const task of first)assert.deepEqual(checkpoints.find(r=>r.cycle===task.checkpoint).tasks.map(t=>t.id),[task.task_id]);
    assert.match(first[3].due,/2026-02-28 14:00:00/);
    await runWorker();
    assert.ok(await scalar(admin,"select archived_at is not null from public.crm_tasks where id=$1",[appointmentTask]));
    assert.deepEqual((await counts()).map(task=>task.task_id),first.map(task=>task.task_id));
    const revision=await scalar(admin,"select revision from public.crm_tasks where id=$1",[first[0].task_id]);
    await scalar(app,"select public.complete_crm_tasks_command($1,$2)",[{operation:"complete",tasks:[{id:first[0].task_id,expectedRevision:revision}]},id()]);
    const transfer={...base,application_id:null,kind:"TRANSFER",status:"PLANNING",source_id:entryId,
      study_months:24,reminder_days:[180,90,30,0],owner_id:other};
    await save(transferId,1,{...transfer,planned_on:"2026-01-31"});
    await runWorker();
    const revised=await counts();
    assert.equal(revised[0].status,"DONE");
    assert.equal(revised[0].owner_id,owner);
    assert.equal(revised[3].owner_id,other);
    assert.match(revised[3].due,/2026-01-31 14:00:00/);
    assert.equal(revised[3].task_id,first[3].task_id);
    assert.equal((await transferWork()).find(row=>row.cycle===first[0].checkpoint).tasks[0].status,"DONE");
    assert.equal((await transferWork()).find(row=>row.cycle===first[3].checkpoint).due_on,"2026-01-31");
    await save(transferId,2,{...transfer,status:"DEFERRED",note:"Fictional date review"});
    await runWorker();
    assert.ok((await counts()).slice(1).every(task=>task.archived_at!==null));
    await save(transferId,3,{...transfer,status:"PLANNING",planned_on:"2026-01-31"});
    await runWorker();
    assert.ok((await counts()).slice(1).every(task=>task.archived_at===null));
    pass("real reminder worker concurrency, date change, reassignment, completed task preservation and deferral");

    await context(foreign,outside);
    assert.equal(await read(visaA),undefined);
    await assert.rejects(save(visaB,1,visa),/TRACKING_NOT_FOUND|TRACKING_FORBIDDEN/);
    await context(viewer,ws);
    assert.equal(await read(visaA),undefined);
    await context();
    const beforeContact=await scalar(admin,"select updated_at::text from public.contacts where id=$1",[contact]);
    await scalar(app,"select public.archive_business_record($1,$2,null,$3,$4)",["CONTACT",contact,beforeContact,id()]);
    assert.equal(await read(visaA),undefined);
    assert.ok((await counts()).slice(1).every(task=>task.archived_at!==null));
    await assert.rejects(save(visaB,1,visa),/TRACKING_NOT_FOUND/);
    await runWorker();
    const archivedAt=await scalar(admin,"select archived_at::text from public.contacts where id=$1",[contact]);
    await scalar(app,"select public.restore_recycle_record_command('workspace','CONTACT',$1,$2,$3)",[contact,archivedAt,id()]);
    await runWorker();
    assert.equal((await counts()).length,4);
    assert.ok((await counts()).slice(1).every(task=>task.archived_at===null));
    await admin.query("update public.students set identity_revoked_at=now() where id=$1",[student]);
    assert.equal(await read(visaB),undefined);
    await runWorker();
    assert.ok((await counts()).slice(1).every(task=>task.archived_at!==null));
    await admin.query("update public.students set identity_revoked_at=null where id=$1",[student]);
    pass("workspace and role isolation, archive, stale write rejection, revocation and recovery");

    await save(transferId,4,{...transfer,application_id:destinationApplication,actual_on:"2026-02-25",destination_id:targetId});
    assert.equal((await read(transferId)).progress_status,"COMPLETED");
    assert.equal(await field(transferId,"destination_actual_on"),"2026-02-28");
    assert.equal((await transferWork()).length,0);
    pass("E live action checkpoints and tasks, replan, distinct visa evidence and destination entry resolution");
    assert.equal((await read(entryId)).school_id,fixture.origin);
    assert.equal((await read(targetId)).school_id,fixture.target);
    await save(unknownTransfer,1,{...draftTransfer,source_id:unknownEntry,status:"NOT_REQUIRED",note:"Fictional opt-out"});
    await save(tentative,1,{...draftTransfer,status:"CANCELLED",note:"Fictional cancellation"});
    await runWorker();
    assert.ok((await counts()).slice(1).every(task=>task.archived_at!==null));
    assert.ok(await scalar(worker,"select count(*)::int from public.student_progress_history where workspace_id=$1",[ws])>3);
    await admin.query("update public.contacts set do_not_contact_reason='PRIVACY_DELETION:synthetic' where id=$1",[contact]);
    assert.equal(await scalar(admin,"select count(*)::int from public.student_progress_tracking where workspace_id=$1",[ws]),0);
    assert.equal(await scalar(admin,"select count(*)::int from public.student_progress_history where workspace_id=$1",[ws]),0);
    assert.equal((await counts()).length,0);
    pass("transfer completion comes from the new school entry; current school retained; privacy cleanup removes tracking data");
  } finally { await Promise.allSettled([admin.end(),app.end(),worker.end()]); }
}
if(import.meta.main)await main();
