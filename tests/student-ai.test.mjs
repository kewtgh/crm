import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {aiGenerateSchema,aiCatalog} from "../lib/ai/contracts.ts";
import {studentRoutes,studentPermission,studentPromptOptions,validAnalysis,reasons,steps} from "../lib/ai/student-contracts.ts";
import {projectFact} from "../lib/ai/student-evidence.ts";
import {aiIntegrationEn,aiIntegrationZh} from "../lib/i18n/locales/ai-integration.ts";

const record={studentId:randomUUID(),requestKey:randomUUID(),locale:"zh"};
const goal=projectFact({kind:"GOAL",data:{gap:"1.5"}},0,"P1");
const assessment=projectFact({kind:"ASSESSMENT",data:{change:"1.5"}},1,"P2");

test("only the selected record scope can reach a student route",()=>{
  for(const route of studentRoutes){
    const scoped=["visa.review","admission.review","student.transfer.plan","student.report.draft"].includes(route);
    const input={route,...record,...(scoped?{sourceId:randomUUID()}:{})};
    assert.ok(aiGenerateSchema.safeParse(input).success);
    assert.equal(aiGenerateSchema.safeParse({route,...record}).success,!scoped);
    for(const field of ["text","data","approval","facts","tools","evidence","apiKey","studentName"]){
      assert.equal(aiGenerateSchema.safeParse({...input,[field]:"untrusted"}).success,false);
    }
  }
  assert.equal(studentPermission.safeParse({enabled:true,fields:"INTERNAL",routes:studentRoutes}).success,false);
});

test("only a server-calculated gap, comparable trend and evidence-specific actions can be explained",()=>{
  const result={findings:[{key:"E1",reason:"GAP"},{key:"E2",reason:"TREND"}],steps:[{key:"E1",step:"REVIEW"}],questions:["COMPARABLE"]};
  const schema=aiCatalog["student.progress.review"].output;
  assert.ok(validAnalysis(schema.parse(result),[goal,assessment]));
  for(const data of [{gap:"0"},{gap:"-1"},{stale:true,gap:"1.5"},{}])
    assert.equal(validAnalysis(result,[projectFact({kind:"GOAL",data},0),assessment]),false);
  for(const field of ["summary","score","risk","date","profile","tools","goalId","prediction","instructions"]){
    assert.equal(schema.safeParse({...result,[field]:"invented"}).success,false);
  }
  for(const key of ["E77","E2"])assert.equal(validAnalysis({...result,steps:[{key,step:"PRACTICE"}]},[goal,assessment]),false);
  assert.equal(validAnalysis({...result,findings:[result.findings[1]]},[goal,assessment]),false);
  assert.deepEqual(projectFact({kind:"ACTION",data:{open:1}},0).steps,["USE_TASK"]);
  assert.deepEqual(projectFact({kind:"TRANSFER",data:{provisional:true}},0).reasons,["TENTATIVE"]);
  assert.deepEqual(projectFact({kind:"VISA",data:{confirmationRequired:true}},0).reasons,["CONFIRM_VISA"]);
});

test("distinct future options, route-specific questions, English and Chinese decision vocabulary",()=>{
  const data={findings:[{key:"E1",reason:"GAP"}],steps:[{key:"E1",step:"REVIEW"}],questions:["ENTRY_RULES"]};
  const schema=aiCatalog["student.pathway.plan"].output;
  assert.equal(schema.safeParse(data).success,false);
  assert.ok(validAnalysis(schema.parse({...data,options:["CONSOLIDATE","LATER_INTAKE"]}),[goal]));
  assert.equal(validAnalysis({...data,options:["ENTRY_CHECK","ENTRY_CHECK"]},[goal]),false);
  assert.equal(aiCatalog["visa.review"].output.safeParse(data).success,false);
  for(const route of studentRoutes){
    assert.equal(new Set(studentPromptOptions(route)).size,3);
    const keys=[...aiCatalog[route].output.shape.questions.element.options,...steps,...reasons.map(k=>"reason."+k),route];
    for(const key of keys){
      const tag="studentAi."+key;
      assert.ok(aiIntegrationEn[tag]&&aiIntegrationZh[tag]&&aiIntegrationEn[tag]!==aiIntegrationZh[tag],tag);
    }
  }
});
