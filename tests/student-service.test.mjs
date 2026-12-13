import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {serviceSave,transitions} from "../lib/student-service.ts";
import {studentServiceZh,studentServiceEn} from "../lib/i18n/locales/student-service.ts";

const check=command=>serviceSave.safeParse({command,caseId:randomUUID(),expectedRevision:1,requestKey:randomUUID()}).success;
const notes={reason:"Fictional discussion",nextSteps:"Agree further coaching"};

test("manual evaluation binds explicit business date and paired evidence versions",()=>{
  const goal={kind:"EVALUATE",...notes,goalId:randomUUID(),goalRevision:2,measureRevision:null,
    conclusion:"NOT_ACHIEVED",effectiveOn:"2024-02-29"};
  assert.ok(check(goal));
  for(const invalid of [{effectiveOn:"2025-02-29"},{nextSteps:" "},{assessmentId:randomUUID()},{assessmentRevision:1},{conclusion:"DONE"},{health:"ON_TRACK"}])
    assert.equal(check({...goal,...invalid}),false);
});
test("visit and handover cannot imply a health, task or stage change",()=>{
  const visit={kind:"VISIT",summary:"Fictional feedback",source:"PARENT",occurredAt:"2025-01-12T00:00:00Z",setReview:false,nextSteps:""};
  assert.ok(check(visit));
  for(const invalid of [{setReview:true},{reviewOn:null},{health:"ATTENTION"},{goalId:randomUUID()},{task:{title:"Invalid"}}])
    assert.equal(check({...visit,...invalid}),false);
  const handover={kind:"HANDOVER",...notes,recipientId:randomUUID()};
  assert.ok(check(handover));
  assert.ok(!check({...handover,changeCaseOwner:true}));
  assert.ok(!check({...handover,destinationId:randomUUID()}));
});
test("closure keeps independent work, reassignment requires a distinct intent",()=>{
  const key="TASK:"+randomUUID();
  const closure={kind:"TRANSITION",...notes,token:"a".repeat(64),conclusion:"COMPLETED",reviewOn:null,decisions:{[key]:"KEEP"}};
  assert.ok(check(closure));
  for(const value of ["DONE","CANCEL","REASSIGN"])assert.ok(!check({...closure,decisions:{[key]:value}}));
  assert.deepEqual(transitions("CLOSED"),["ACTIVE"]);
  assert.deepEqual(transitions("ACTIVE"),["PAUSED","COMPLETED","CLOSED"]);
  assert.deepEqual(Object.keys(studentServiceZh),Object.keys(studentServiceEn));
});
