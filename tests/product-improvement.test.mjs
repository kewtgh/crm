import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID as uuid} from "node:crypto";
import {improvementCommand,improvementQuery,moves} from "../lib/product-improvement.ts";

const target={requestKey:uuid(),project:uuid(),id:uuid(),revision:1};
const accepts=x=>improvementCommand.safeParse(x).success;
test("needs preserve separate versioned support, counterexamples and purpose",()=>{
 const support=[uuid()];
 const n={...target,op:"need",title:"Advisory timing",problem:"Long waits",category:uuid(),jobs:"Plan early",audience:"Families",
  workaround:"Call",limits:"Pilot",importance:"UNKNOWN",purpose:"PLAN-V1",checked:true,support,counter:[],profiles:[]};
 assert.ok(accepts(n));
 for(const delta of [{id:undefined},{purpose:""},{checked:false},{support:[...support,...support]},{counter:support},
  {problem:"person@example.test"},{score:1}])assert.equal(accepts({...n,...delta}),false);
});
test("only supported board moves and explicit independent review verdicts are accepted",()=>{
 const proposal={...target,op:"move",action:"APPROVE",reason:"Pilot"};
 assert.equal(accepts(proposal),false);
 assert.ok(accepts({...proposal,priority:"HIGH"}));
 assert.equal(accepts({...proposal,action:"DEFER"}),false);
 assert.equal(accepts({...proposal,action:"COMPLETED"}),false);
 assert.ok(!moves.VERIFY.includes("COMPLETED"));
 const review={...target,op:"review",verdict:"INSUFFICIENT",actual:"No change",reason:"Too early",limits:"Local",checked:true};
 assert.ok(accepts(review));
 assert.equal(accepts({...review,finding:uuid()}),false);
 assert.ok(accepts({...review,finding:uuid(),purpose:"CHECK-1"}));
});
test("task commands accept execution templates only and a version for existing tasks",()=>{
 const t={...target,op:"task",work:"CHECK",due:"2027-03-25T11:00",owner:uuid(),priority:"NORMAL"};
 assert.ok(accepts(t));
 for(const extra of [{description:"Free text"},{title:"Research"},{work:"INTERVIEW"},{due:"2027-02-29"}])assert.equal(accepts({...t,...extra}),false);
 const link={...target,op:"link",task:uuid()};
 assert.ok(!accepts(link));assert.ok(accepts({...link,taskRevision:2}));
});
test("coverage matrix limits distinct product columns and bounds history reads",()=>{
 const products=Array.from({length:5},()=>uuid());
 const valid=products.slice(0,4).join(",");
 assert.ok(improvementQuery.safeParse({view:"matrix",products:valid,page:"2"}).success);
 for(const filter of [{products:products.join(",")},{products:[products[0],products[0]].join(",")},{page:0},{part:0},{workspace:uuid()}])
  assert.ok(!improvementQuery.safeParse(filter).success);
});
