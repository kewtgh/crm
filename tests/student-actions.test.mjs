import assert from "node:assert/strict";
import test from "node:test";
import {randomUUID} from "node:crypto";
import {actionFilters,actionTask,actionPage,workKinds,studentActionHref} from "../lib/student-actions.ts";
import {studentActionsEn,studentActionsZh} from "../lib/i18n/locales/student-actions.ts";
import {dateKeyFor,zonedLocalDateTimeToUtc} from "../lib/timezone.ts";

test("action request boundary rejects scope injection, unsupported sources and unbounded pagination",()=>{
  for(const params of [{workspace:randomUUID()},{origins:"GOAL,SQL"},{page:-1},{page:"1.5"},{owner:"all"},{student:""},{taskPage:"100001"}])
    assert.equal(actionFilters.safeParse(params).success,false);
  assert.equal(actionFilters.parse({origins:"GOAL,CASE",page:"2"}).page,2);
  assert.equal(actionPage.safeParse({total:0,items:[]}).success,false);
  const command={subject:randomUUID(),origin:"APPLICATION",source:randomUUID(),expectedRevision:1,
    cycle:"APPLICATION_RESULT",task:{ownerId:randomUUID(),title:"Fictional check",dueAt:"2030-01-01T04:00:00Z"},requestKey:randomUUID()};
  assert.ok(actionTask.safeParse(command).success);
  for(const patch of [{expectedRevision:null},{origin:"VISA"},{task:{...command.task,status:"DONE"}},{task:{...command.task,dueAt:"2030-01-01"}}])
    assert.equal(actionTask.safeParse({...command,...patch}).success,false);
});

test("action routes keep independent source, student and case IDs and bilingual reasons",()=>{
  const row={student_id:randomUUID(),case_id:randomUUID(),source_id:randomUUID(),enrollment_id:randomUUID()};
  const url=origin=>new URL(studentActionHref({...row,origin}),"https://example.test");
  assert.equal(url("INTERVENTION").searchParams.get("focus"),row.case_id);
  assert.equal(url("INTERVENTION").searchParams.get("item"),row.source_id);
  assert.equal(url("VISA").searchParams.get("trackingId"),row.source_id);
  assert.equal(url("MILESTONE").searchParams.get("focus"),row.enrollment_id);
  assert.equal(url("ASSESSMENT").searchParams.get("assessmentId"),row.source_id);
  for(const kind of workKinds)for(const locale of [studentActionsZh,studentActionsEn])assert.ok(locale["actions.kind."+kind]);
});

test("workspace midnight, leap day, year end and DST preserve the user's task instant",()=>{
  for(const [iso,expected] of [["2024-03-01T04:59:59Z","2024-02-29"],["2024-03-01T05:00:00Z","2024-03-01"],
    ["2027-01-01T04:59:00Z","2026-12-31"],["2027-01-01T05:00:00Z","2027-01-01"],
    ["2024-03-11T03:59:59Z","2024-03-10"],["2024-03-11T04:00:00Z","2024-03-11"]]){
    assert.equal(dateKeyFor(new Date(iso),"America/New_York"),expected);
  }
  const instant=zonedLocalDateTimeToUtc("2024-03-01T11:00","Asia/Taipei");
  assert.equal(dateKeyFor(instant,"America/New_York"),"2024-02-29");
  assert.throws(()=>zonedLocalDateTimeToUtc("2024-03-10T02:30","America/New_York"));
});
