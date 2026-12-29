import assert from "node:assert/strict";
import {randomUUID as id} from "node:crypto";
import test from "node:test";
import {researchCommand,researchQuery} from "../lib/customer-research.ts";
import {visibleDestinations} from "../lib/navigation-destinations.ts";

const core={requestKey:id(),project:id(),revision:1};
test("anonymous research has no identity, reusable material or follow-up channel",()=>{
 const sample={...core,op:"participant",kind:"ANONYMOUS",basis:"ANONYMOUS",recruitment:"Forum",participation:"BUYER",
  adult:true,status:"JOINED",scope:"Program planning",protocol:"PLAN-V1",authorized:"2026-01-01",validUntil:"2026-03-01",
  retainUntil:"2026-04-01",reuse:false,recontact:false};
 assert.ok(researchCommand.safeParse(sample).success);
 for(const extra of [{respondent:id()},{adult:false},{reuse:true},{recontact:true},{retainUntil:"2026-02-01"},{guardian:id()}])
  assert.equal(researchCommand.safeParse({...sample,...extra}).success,false);
});
test("research inputs separate counterexamples, avoid obvious identifiers and validate secondary use",()=>{
 const material={...core,op:"evidence",participant:id(),method:"SALES",kind:"ACTIVITY",id:id(),summary:"Observed planning",fingerprint:"a".repeat(64)};
 assert.ok(researchCommand.safeParse(material).success);
 for(const extra of [{id:undefined},{summary:"test@example.invalid"},{observed:"2026-01-01"},{fingerprint:"stale"},{summary:id()}])
  assert.equal(researchCommand.safeParse({...material,...extra}).success,false);
 const doc={...core,op:"document",kind:"FINDING",title:"Guidance",question:"What timing?",narrative:"Earlier meetings",audience:"Parents",limits:"Study only",support:[id()],counter:[id()]};
 assert.ok(researchCommand.safeParse(doc).success);
 assert.equal(researchCommand.safeParse({...doc,counter:doc.support}).success,false);
 assert.equal(researchCommand.safeParse({...doc,verdict:"REVIEWED"}).success,false);
});
test("research schema bounds paging, filters and project-level editor access",()=>{
 assert.equal(researchQuery.safeParse({page:"0"}).success,false);
 assert.equal(researchQuery.safeParse({since:"2026-01-05",until:"2026-01-04"}).success,false);
 assert.equal(visibleDestinations("FINANCE_MANAGER").some(x=>x.id==="research"),false);
 assert.ok(visibleDestinations("ACADEMIC_SPECIALIST").some(x=>x.id==="research"));
 assert.equal(researchCommand.safeParse({...core,id:id(),op:"review",verdict:"REVIEWED",checked:false}).success,false);
});
