import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID as id } from "node:crypto";
import { milestoneSaveSchema } from "../lib/admission-milestone-input.ts";
import { applicationSaveSchema } from "../lib/application-input.ts";
import { progressQuerySchema, progressOptionSchema, progressSaveSchema } from "../lib/student-progress-contract.ts";

const studentId=id(),enrollmentId=id(),applicationId=id();
const origin={studentId,transferId:id(),transferRevision:2,sourceId:id(),sourceRevision:3};
const command={id:id(),expectedRevision:null,requestKey:id()};

test("A transfer-origin application is a new, version-bound Admissions command",()=>{
  const save={...command,origin,data:{enrollment_id:enrollmentId,target_organization_id:id(),external_application_id:null,
    deadline_on:null,status:"DRAFT",decision:null,submitted_at:null,decision_at:null,withdrawn_at:null,owner_id:id()}};
  assert.ok(applicationSaveSchema.safeParse(save).success);
  for(const patch of [{expectedRevision:1},{origin:{...origin,sourceRevision:null}},{origin:{...origin,transferRevision:0}},
    {origin:{...origin,autoComplete:true}}])assert.equal(applicationSaveSchema.safeParse({...save,...patch}).success,false);
});

test("Visa handoff binds the node type, Enrollment and explicit Application or absence",()=>{
  const visa={studentId,enrollmentId,applicationId,applicationRevision:1,attemptId:id(),attemptRevision:null,type:"VISA_RESULT"};
  const data={enrollment_id:enrollmentId,application_id:applicationId,milestone_type:"VISA_RESULT",status:"COMPLETED",
    completed_at:"2025-01-18T09:00:00Z",scheduled_at:null,due_at:null,owner_id:id(),metadata:{result:"REFUSED"},
    external_reference:null,note:null,outcome:null,sequence:1};
  const save={...command,origin:visa,data};
  assert.ok(milestoneSaveSchema.safeParse(save).success);
  assert.ok(milestoneSaveSchema.safeParse({...save,origin:{...visa,applicationId:null,applicationRevision:null},
    data:{...data,application_id:null}}).success);
  for(const patch of [{applicationRevision:null},{applicationId:null},{type:"VISA_APPOINTMENT"},{type:"ARRIVAL"},
    {enrollmentId:id()},{returnUrl:"https://example.invalid/"}])
    assert.equal(milestoneSaveSchema.safeParse({...save,origin:{...visa,...patch}}).success,false);
});

test("The destination needs its own Application revision and the matching student",()=>{
  const journey={studentId,transferOrigin:origin,fromApplication:true,applicationRevision:1,sourceRevision:null,destinationRevision:null,
    policyId:null,policyRevision:null,placementId:null,placementRevision:null,submissionRevision:null,appointmentRevision:null,resultRevision:null};
  const save={...command,operation:"progress",journey,confirm:false,startTransfer:false,data:{
    kind:"MATRICULATION",status:"PENDING",owner_id:id(),enrollment_id:enrollmentId,application_id:applicationId,
    actual_on:null,planned_on:null,confirmation_reference:null,organization_id:null,program:null,follow_up_on:null,note:null}};
  assert.ok(progressSaveSchema.safeParse(save).success);
  for(const patch of [{studentId:id()},{fromApplication:false},{applicationRevision:null},{placementId:"unknown"}])
    assert.equal(progressSaveSchema.safeParse({...save,journey:{...journey,...patch}}).success,false);
  const query={applicationId,studentId,kind:"MATRICULATION",live:"1"};
  assert.equal(progressQuerySchema.parse(query).applicationId,applicationId);
  assert.equal(progressQuerySchema.safeParse({...query,milestoneId:"*"}).success,false);
  const options={studentId,optionKind:"VISA_RESULT",attemptId:id(),page:"2"};
  assert.equal(progressOptionSchema.parse(options).page,2);
  assert.equal(progressOptionSchema.safeParse({...options,attemptId:"unscoped"}).success,false);
});
