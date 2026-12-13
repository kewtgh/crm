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
  const pass=message=>process.stdout.write("[education-journey] PASS "+message+"\n");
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
    const key=id();
    const base={enrollment_id:fixture.enrollment, owner_id:owner, application_id:applicationA};
    const save=(record,revision,data,confirm=false,start=false,request=id())=>scalar(app,
      "select public.save_student_progress($1,$2,$3,$4,$5,$6)",[record,revision,request,data,confirm,start]);
    const read=rid=>one(app,"select * from public.student_journey_records where id=$1",[rid]);
    const origin={studentId:student,enrollmentId:fixture.enrollment,applicationId:applicationA,applicationRevision:1,
      attemptId:id(),attemptRevision:null,type:"VISA_RESULT"};
    const result={enrollment_id:fixture.enrollment,application_id:applicationA,milestone_type:"VISA_RESULT",status:"COMPLETED",
      due_at:null,scheduled_at:null,completed_at:"2024-01-11T00:00:00Z",outcome:null,owner_id:owner,external_reference:null,
      note:null,metadata:{result:"REFUSED"},sequence:1};
    const mark=(from,data,record=id(),version=null,request=id())=>one(app,
      "select * from public.save_visa_milestone($1,$2,$3,$4,'',$5)",[record,version,data,request,from]);
    const refused=id();
    const first=await mark(origin,result,refused,null,key);
    assert.equal((await mark(origin,result,refused,null,key)).id,first.id);
    await assert.rejects(mark({...origin,attemptId:id()},result,refused,null,key),/MILESTONE_REQUEST_CONFLICT/);
    const visa={...base,kind:"VISA",status:"UNDER_REVIEW",visa_requirement:"REQUIRED",lead_days:30};
    const journey={studentId:student,applicationRevision:1,resultRevision:1};
    await save(origin.attemptId,null,{...visa,result_id:refused,journey,confirmation_reference:"Example refusal"},true);
    assert.equal((await read(origin.attemptId)).progress_status,"REFUSED");
    await assert.rejects(mark(origin,result),/MILESTONE_PARENT_CONFLICT/);
    const second=id(),appointment=id(),secondAppointment=id();
    await save(second,null,{...visa,status:"MORE_DOCUMENTS",journey});
    const retry={...origin,attemptId:second,attemptRevision:1};
    await assert.rejects(mark({...retry,applicationId:applicationB},{...result,application_id:applicationB}),/MILESTONE_PARENT_CONFLICT/);
    await assert.rejects(mark({...retry,studentId:id()},result),/MILESTONE_ENROLLMENT_NOT_FOUND/);
    await assert.rejects(mark(retry,result,refused,1),/MILESTONE_PARENT_CONFLICT/);
    await assert.rejects(save(second,1,{...visa,result_id:refused,journey}),/TRACKING_EVIDENCE_INVALID/);
    const evidence={...result,milestone_type:"VISA_APPOINTMENT",metadata:{},scheduled_at:"2024-03-02T10:00:00Z",status:"SCHEDULED",completed_at:null};
    await mark({...retry,type:"VISA_APPOINTMENT"},evidence,appointment);
    await save(second,1,{...visa,appointment_id:appointment,journey:{...journey,appointmentRevision:1}});
    await mark({...retry,attemptRevision:2,type:"VISA_APPOINTMENT"},{...evidence,sequence:2},secondAppointment);
    const approved={...result,sequence:2,metadata:{result:"APPROVED"}};
    const decision=await mark({...retry,attemptRevision:2},approved);
    const confirmation={...visa,appointment_id:secondAppointment,result_id:decision.id,confirmation_reference:"Example review",
      journey:{...journey,appointmentRevision:1}};
    await save(second,2,confirmation,true);
    assert.equal((await read(second)).progress_status,"APPROVED");
    assert.equal((await read(second)).issued_on,null);
    await mark({...retry,attemptRevision:3},{...approved,note:"Fictional corrected evidence"},decision.id,1);
    await assert.rejects(save(second,3,confirmation,true),/TRACKING_VERSION_CONFLICT/);
    assert.equal((await read(second)).visa_attention,true);
    const issue={...confirmation,issued_on:"2024-03-09",journey:{...confirmation.journey,resultRevision:2}};
    await assert.rejects(save(second,3,issue),/TRACKING_CONFIRMATION_REQUIRED/);
    await save(second,3,issue,true);
    assert.equal((await read(second)).progress_status,"ISSUED");
    assert.equal((await read(origin.attemptId)).progress_status,"REFUSED");
    const appointments=await app.query("select distinct appointment_sequence from public.student_journey_history where tracking_id=$1 and appointment_sequence is not null order by 1",[second]);
    assert.deepEqual(appointments.rows.map(r=>r.appointment_sequence),[1,2]);
    assert.equal(await scalar(app,"select attempt_id from public.student_visa_options where id=$1",[decision.id]),second);
    await admin.query("delete from public.admission_milestones where id=$1",[secondAppointment]);
    assert.equal((await read(second)).appointment_id,null);
    await assert.rejects(save(second,4,issue,true),/TRACKING_EVIDENCE_INVALID/);
    await mark({...origin,attemptId:id(),applicationId:null,applicationRevision:null},{...result,application_id:null});
    pass("C: refusal, resubmission, multiple appointments, scoped node receipt, revised evidence, issuance and deletion");
    const caseId=id();
    await app.query("select public.save_student_success_case($1,null,$2,$3,'')",[caseId,{enrollment_id:fixture.enrollment,status:"ACTIVE",
      owner_id:owner,health_status:"UNKNOWN",next_review_on:null,success_summary:null,plan_summary:null},id()]);
    const placement=async school=>scalar(admin,"insert into public.student_academic_records(workspace_id,student_id,school_id,academic_year,grade,curriculum,status,valid_from,created_by) values ($1,$2,$3,'2024-2025','G11','Fictional','CURRENT','2024-09-01',$4) returning id",[ws,student,school,owner]);
    const firstPlacement=await placement(fixture.origin),parallel=await placement(fixture.target);
    const entry=id(),destination=id(),plan=id(),policy=id();
    const start={...base,kind:"MATRICULATION",status:"CONFIRMED",actual_on:"2024-09-03",confirmation_reference:"Example presence",
      journey:{studentId:student,fromApplication:true,applicationRevision:1}};
    await save(entry,null,{...base,kind:"MATRICULATION",status:"DEFERRED",note:"Fictional visa delay",planned_on:"2024-09-03"});
    await save(entry,1,start,true);
    await assert.rejects(save(id(),null,start,true),/TRACKING_ENTRY_CONFLICT/);
    assert.equal((await read(entry)).success_case_id,caseId);
    assert.equal((await read(entry)).placement_id,null);
    const assign=placementId=>({...start,journey:{...start.journey,placementId,placementRevision:1}});
    await assert.rejects(save(entry,2,assign(parallel)),/TRACKING_CONTEXT_INVALID/);
    await save(entry,2,assign(firstPlacement));
    assert.equal((await read(entry)).placement_id,firstPlacement);
    await app.query("select public.save_student_transfer_policy($1,null,$2)",[policy,{product_id:fixture.product,cohort_id:null,enabled:true,study_months:24,reminder_days:[180,90,30,0]}]);
    const planContext={studentId:student,sourceRevision:3,policyId:policy,policyRevision:1};
    const planData={...base,kind:"TRANSFER",application_id:null,source_id:entry,study_months:24,reminder_days:[180,90,30,0],status:"PLANNING",journey:planContext};
    await assert.rejects(save(plan,null,{...planData,journey:{...planContext,sourceRevision:2}}),/TRACKING_VERSION_CONFLICT/);
    await assert.rejects(save(plan,null,{...planData,journey:{...planContext,policyRevision:2}}),/TRACKING_POLICY_REQUIRED/);
    const planKey=id();
    await save(plan,null,planData,false,false,planKey);
    await save(plan,null,planData,false,false,planKey);
    await assert.rejects(save(plan,null,{...planData,journey:{...planContext,policyRevision:2}},false,false,planKey),/TRACKING_REQUEST_CONFLICT/);
    await assert.rejects(save(id(),null,planData),/TRACKING_TRANSFER_CONFLICT/);
    assert.equal((await read(entry)).transfer_id,plan);
    assert.equal((await read(plan)).business_dates.expected_transfer_on,"2026-09-03");
    pass("A: delayed entry, explicit placement and case, policy, duplicate and stale guards");
    const otherSchool=await scalar(admin,"insert into public.organizations(workspace_id,name_en,name_zh,created_by,owner_id) select workspace_id,name_en||' Annex',name_zh,created_by,owner_id from public.organizations where id=$1 returning id",[fixture.target]);
    const alt=await application(fixture.destinationEnrollment,otherSchool);
    const decisionData={enrollment_id:fixture.destinationEnrollment,target_organization_id:otherSchool,external_application_id:"FICT-REJECTED",deadline_on:null,
      status:"DECIDED",decision:"REJECTED",submitted_at:"2025-01-01T00:00:00Z",decision_at:"2025-02-01T00:00:00Z",withdrawn_at:null,owner_id:owner};
    await app.query("select public.save_student_application($1,1,$2,$3,'')",[alt,decisionData,id()]);
    await save(plan,1,{...planData,application_id:alt,journey:{...planContext,applicationRevision:2}});
    await assert.rejects(app.query("select public.save_student_application($1,2,$2,$3,'')",[alt,{...decisionData,target_organization_id:fixture.target},id()]),/APPLICATION_TARGET_CONFLICT/);
    const transferOrigin={studentId:student,transferId:plan,transferRevision:2,sourceId:entry,sourceRevision:3};
    const appKey=id(),destinationApplication=id();
    const createTarget=(origin,data)=>scalar(app,
      "select (public.save_transfer_application($1,null,$2,$3,'',$4)).id",
      [destinationApplication,{...decisionData,status:"DRAFT",decision:null,submitted_at:null,decision_at:null,
        external_application_id:"FICT-SELECTED",target_organization_id:fixture.target,...data},appKey,origin]);
    const outsider=await person("Fictional parallel student");
    const unrelated=await scalar(admin,"insert into public.student_enrollments(workspace_id,student_id,cohort_id,owner_id,status,enrolled_at) values ($1,$2,$3,$4,'ACTIVE',now()) returning id",[ws,outsider.student,fixture.targetCohort,owner]);
    await assert.rejects(createTarget({...transferOrigin,transferRevision:1}),/application_version_conflict/i);
    await assert.rejects(createTarget(transferOrigin,{enrollment_id:unrelated}),/application_version_conflict/i);
    assert.equal(await createTarget(transferOrigin),destinationApplication);
    assert.equal(await createTarget(transferOrigin),destinationApplication);
    const chosen={...planData,application_id:destinationApplication,planned_on:"2026-01-05",journey:{...planContext,applicationRevision:1}};
    await save(plan,2,chosen);
    const history=await one(app,"select * from public.student_journey_history where tracking_id=$1 and revision=3",[plan]);
    assert.equal(history.target_changed,true);assert.equal(history.former_number,"FICT-REJECTED");
    assert.equal(await scalar(app,"select decision from public.student_applications where id=$1",[alt]),"REJECTED");
    assert.equal((await read(plan)).application_enrollment_id,fixture.destinationEnrollment);
    const arrival={...start,application_id:destinationApplication,enrollment_id:fixture.destinationEnrollment,actual_on:"2026-01-05"};
    await assert.rejects(save(destination,null,{...arrival,journey:{...arrival.journey,transferOrigin}},true),/TRACKING_VERSION_CONFLICT/);
    await save(destination,null,{...arrival,journey:{...arrival.journey,transferOrigin:{...transferOrigin,transferRevision:3}}},true);
    const complete={...chosen,destination_id:destination,journey:{...chosen.journey,destinationRevision:1}};
    await assert.rejects(save(plan,3,{...complete,application_id:applicationB}),/TRACKING_DESTINATION_INVALID/);
    await save(plan,3,complete);
    const final=await read(plan);
    assert.equal(final.progress_status,"COMPLETED");assert.equal(final.departure_on,null);assert.equal(final.actual_on,null);
    await assert.rejects(save(plan,4,chosen),/TRACKING_REASON_REQUIRED/);
    await assert.rejects(save(entry,3,{...start,actual_on:"2026-01-06"},true),/TRACKING_DESTINATION_IN_USE/);
    await assert.rejects(save(destination,1,{...arrival,actual_on:"2024-08-03"},true),/TRACKING_DESTINATION_IN_USE/);
    assert.equal((await read(entry)).placement_id,firstPlacement);
    assert.equal((await read(destination)).success_case_id,null);
    assert.equal(await scalar(app,"select count(*)::int from public.student_academic_records where student_id=$1 and status='CURRENT'",[student]),2);
    pass("B/E: same names, parallel placements, historical rejection, cross-enrollment switch and independent departure");
    await context(foreign,outside);
    assert.equal(await read(entry),undefined);
    assert.equal(await scalar(app,"select count(*)::int from public.student_journey_history where tracking_id=$1",[plan]),0);
    await context(viewer);
    await assert.rejects(mark({...retry,attemptRevision:4},approved),/MILESTONE_ENROLLMENT_NOT_FOUND|MILESTONE_PARENT_CONFLICT/);
    await context();
    await admin.query("update public.contacts set archived_at=now() where id=$1",[contact]);
    assert.equal(await read(plan),undefined);
    await assert.rejects(save(plan,null,planData,false,false,planKey),/TRACKING_NOT_FOUND/);
    await admin.query("update public.contacts set archived_at=null where id=$1",[contact]);
    assert.equal((await read(plan)).progress_status,"COMPLETED");
    const {studentProgressPrivacyRecords}=await import("./lib/milestone-privacy-export.mjs");
    const privacy=await studentProgressPrivacyRecords(async url=>{
      const table=url.includes("student_progress_history")?"student_progress_history":"student_progress_tracking";
      return (await worker.query("select * from public."+table+" where workspace_id=$1",[ws])).rows;
    },ws,[fixture.enrollment,fixture.destinationEnrollment]);
    assert.ok(privacy.history.some(r=>r.former_application_id===alt&&r.target_application_id===destinationApplication));
    assert.ok(privacy.history.some(r=>r.entry_placement_id===firstPlacement));
    await admin.query("update public.contacts set do_not_contact_reason='PRIVACY_DELETION:synthetic' where id=$1",[contact]);
    assert.equal(await scalar(worker,"select count(*)::int from public.student_progress_history where workspace_id=$1",[ws]),0);
    pass("RLS, revoked access, archive/recovery, Worker export scope and privacy erasure");
  } finally {await Promise.allSettled([admin.end(),app.end(),worker.end()]);}
}
await main();
