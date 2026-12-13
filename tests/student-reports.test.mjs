import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID as id} from "node:crypto";
import {reportCommand,reportTypes,readerInput,emptySections} from "../lib/student-reports.ts";
import {studentPermission} from "../lib/ai/student-contracts.ts";

const studentId=id();
const scope={studentId,from:"2024-01-01",through:"2024-02-29",enrollment:null,placement:null,caseId:null};
const core={studentId,id:id(),revision:1,requestKey:id()};
const example={...core,op:"save",scope,type:"PROGRESS",language:"both",independent:true,caption:"",
  selected:[{kind:"ASSESSMENT",id:id(),stamp:"a".repeat(64)}],sections:[{key:"PLAN",en:"Discuss plans",zh:"讨论下一阶段"}]};
test("all six templates have distinct editable chapters and require the selected languages",()=>{
 assert.equal(reportTypes.length,6);
 for(const type of reportTypes){
  const sections=emptySections(type);
  assert.ok(sections.length>=3);
  assert.equal(new Set(sections.map(s=>s.key)).size,sections.length);
  assert.ok(!reportCommand.safeParse({...example,type,sections}).success);
  assert.ok(reportCommand.safeParse({...example,type,sections:sections.map(s=>({...s,zh:"讨论计划",en:"Discuss plans"}))}).success);
 }
 assert.equal(reportCommand.safeParse({...example,sections:[{...example.sections[0],en:""}]}).success,false);
});
test("author cannot supply public scores, a different student, incompatible stages or a prior approval",()=>{
 assert.ok(reportCommand.safeParse(example).success);
 for(const field of [{scope:{...scope,studentId:id()}},{scope:{...scope,caseId:id()}},{scope:{...scope,enrollment:id(),placement:id()}},
  {scope:{...scope,from:"2024-03-01"}},{status:"APPROVED"},{facts:[]},{recipient:id()},{caption:"/portal/report#secret"},
  {selected:[{...example.selected[0],actual:99}]}])assert.ok(!reportCommand.safeParse({...example,...field}).success);
});
test("public operations cannot select a subject, exchange an invitation or write a task",()=>{
 const session="A".repeat(43);
 for(const value of [{op:"open",link:session},{op:"open",session,id:id()},{op:"verify",session},{op:"ack",session,studentId},{op:"task",session}])
   assert.equal(readerInput.safeParse(value).success,false);
 assert.ok(readerInput.safeParse({op:"feedback",session,requestKey:id(),kind:"CORRECTION",body:"<b>untrusted</b>"}).success);
});
test("a separate approval reference is mandatory for the optional drafting purpose",()=>{
 const policy={enabled:true,fields:"education-v1",basis:"SERVICE",routes:["student.report.draft"],region:"TEST",
   through:"2030-12-01",fallback:false,retentionDays:1,safeguards:"SAFE",deletion:"DELETE",approval:"BASE"};
 assert.ok(!studentPermission.safeParse(policy).success);
 assert.ok(!studentPermission.safeParse({...policy,reportApproval:"BASE"}).success);
 assert.ok(studentPermission.safeParse({...policy,reportApproval:"SEPARATE"}).success);
});
