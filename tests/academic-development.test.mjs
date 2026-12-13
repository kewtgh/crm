import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { academicCommand, academicQuery, assessmentData } from "../lib/academic-development.ts";
import { academicYearOptions } from "../lib/structured-inputs.ts";

const result = {
  name:"Fictional external exam",kind:"LANGUAGE",edition:"Sample A",dimension:"Language",scale:"Bands v2",state:"CONFIRMED",
  assessed_on:"2001-02-03",academic_year:"2000-2001",term:null,source:"EXAM",evidence:"EXAMPLE-1",notes:null,
  change_reference:null,placement_id:null,enrollment_id:null,repeat_id:null,repeat_revision:null,
  scores:[{label:"TOTAL",format:"NUMBER",value:"0",min:"0",max:"10",levels:[]}],
};
test("Academic results keep optional historical scope, exact zero and independently scaled parts",()=>{
  assert.ok(academicYearOptions("",90).includes("2000-2001"));
  const grade={label:"Reading",format:"GRADE",value:"A",levels:["A","B"],min:null,max:null};
  const text={...grade,label:"Writing",format:"TEXT",value:"Structured paragraphs",levels:[]};
  assert.equal(assessmentData.parse({...result,scores:[...result.scores,grade,text]}).scores[0].value,"0");
  for(const invalid of [{value:""},{value:"1e1"},{value:"11"},{value:"-1"},{value:"NaN"},{value:null},{min:"10"}]){
    assert.equal(assessmentData.safeParse({...result,scores:[{...result.scores[0],...invalid}]}).success,false);
  }
  for(const part of [{...grade,value:"C"},{...grade,levels:["A","A"]},{...grade,label:"total"}])
    assert.equal(assessmentData.safeParse({...result,scores:[...result.scores,part]}).success,false);
});
test("Academic provenance and review inputs reject unsupported confirmation or injected actions",()=>{
  for(const patch of [{source:"STUDENT"},{source:"ADVISER"},{evidence:null},{state:"ABSENT"},{state:"PLANNED"},{state:"UNKNOWN"},{gradeRank:1},{repeat_id:randomUUID()}])
    assert.equal(assessmentData.safeParse({...result,...patch}).success,false);
  const header={id:randomUUID(),studentId:randomUUID(),requestKey:randomUUID()};
  const change={...header,operation:"assessment",expectedRevision:1,data:result};
  assert.equal(academicCommand.safeParse(change).success,false);
  assert.ok(academicCommand.safeParse({...change,data:{...result,change_reference:"QA correction"}}).success);
  const data={operation:"FEEDBACK",case_id:randomUUID(),case_revision:1,goal_id:null,goal_revision:null,
    assessment_id:null,assessment_revision:null,source:"PARENT",occurred_at:"2026-03-01T00:00:00Z",
    summary:"Fictional observation",next_steps:null,next_review_on:null,task_due_at:null};
  const review={...header,operation:"review",data};
  assert.ok(academicCommand.safeParse(review).success);
  for(const patch of [{health_status:"AT_RISK"},{goal_id:randomUUID()},{assessment_revision:1},{next_review_on:"2026-03-02"}])
    assert.equal(academicCommand.safeParse({...review,data:{...data,...patch}}).success,false);
});
test("Academic list filters require exact dates and scoped history, trend and assessment selectors",()=>{
  const scope={studentId:randomUUID(),resource:"assessments"};
  assert.equal(academicQuery.parse({...scope,from:"2024-02-29",page:"2"}).page,2);
  for(const patch of [{resource:"trends"},{resource:"history"},{resource:"options"},{from:"2025-02-29"},{from:"2025-12-01",to:"2025-01-01"},{page:"0"}])
    assert.equal(academicQuery.safeParse({...scope,...patch}).success,false);
});
