import {exerciseSpecs} from "./test-product-specifications.mjs";
import assert from "node:assert/strict";
import {randomUUID as id} from "node:crypto";
import {changePlan,listPlans} from "../lib/product-strategy-repository.ts";

export async function exercisePlanning({owner,reviewer,reader,outside,viewer,product,second,project,need,task,improvement,db,ws}){
 const write=(data,actor=owner)=>changePlan(actor,{requestKey:id(),...data});
 const detail=async(kind,focus,actor=owner)=>(await listPlans(actor,{kind,focus})).items[0];
 const confirm=async draft=>{
  const submitted=await write({op:"submit",...draft});
  const decision={op:"decide",...submitted,action:"APPROVED",reason:"Scope checked"};
  await assert.rejects(write(decision),{code:"PLAN_DENIED"});
  return write(decision,reviewer);
 };
 const source={need,project,basis:"PLAN-01",confirmed:true,judgment:"Test cadence",expires:"2099-01-01"};
 const save={op:"save",title:"Academic guidance",priority:"HIGH",problem:"Timing",proposition:"Monthly",audience:"Families",hypothesis:"Regularity helps",goal:"Pilot"};
 const strategy={...save,kind:"strategy",product,...source};
 await assert.rejects(write({...strategy,confirmed:undefined}),{code:"PLAN_DENIED"});
 for(const a of [reader,viewer,outside])await assert.rejects(write(strategy,a),{code:"PLAN_DENIED"});
 const independent=await write({...strategy,kind:"concept",product:undefined});
 await write({op:"withdraw",...independent});
 assert.equal((await detail("concept",independent.id)).source,null);
 const draft=await write(strategy);
 assert.equal((await detail("strategy",draft.id)).source.need,need);
 assert.equal((await detail("strategy",draft.id,viewer)).source,null);
 assert.equal(await detail("strategy",draft.id,outside),undefined);
 const approved=await confirm(draft);
 await assert.rejects(write({...strategy,...draft}),{code:"PLAN_CONFLICT"});
 const next=await write({...strategy,...approved});
 assert.equal((await detail("strategy",draft.id)).status,"APPROVED");
 const version=await confirm(next);
 assert.equal((await detail("strategy",draft.id)).status,"SUPERSEDED");
 await write({op:"review",...version,reason:"Inconclusive",action:"UNKNOWN"});
 const concept=await confirm(await write({...save,kind:"concept",feasibility:"Staff available"}));
 const convert={op:"convert",...concept,confirm:true,requestKey:id(),code:"PILOT-A",zh:"模拟服务",en:"Mock service",duration:"一季",durationEn:"Quarter",billing:"PROJECT"};
 const res=await write(convert);
 assert.equal((await write(convert)).product,res.product);
 await assert.rejects(write({...convert,requestKey:id()}),{code:"PLAN_CONFLICT"});
 assert.deepEqual((await db.query("select lifecycle_status,active,exists(select from product_prices where product_id=p.id) priced from products p where id=$1",[res.product])).rows,[{lifecycle_status:"DRAFT",active:false,priced:false}]);
 await exerciseSpecs({owner,reviewer,reader,outside,db,ws,draft:res.product});
 for(const ref of [product,second])await confirm(await write({...save,kind:"portfolio",product:ref,role:ref===second?"GROWTH":"CORE",direction:ref===second?"INVEST":"MAINTAIN"}));
 for(const horizon of ["NOW","NEXT","LATER"]){
  const road=await write({...save,kind:"roadmap",product,horizon,strategy:version.id,...(horizon==="NOW"?{...source,need:undefined,task,improvement}:{})});
  if(horizon==="NOW"){
   const plan=await detail("roadmap",road.id);
   assert.equal(plan.linked_task,task);assert.equal(plan.source.improvement,improvement);
  }
 }
 assert.equal((await listPlans(owner,{kind:"portfolio"})).items.length,2);
 console.log("PASS planning, source purpose, tenant and member isolation, independent decisions, catalog conversion, replay, portfolio, linked task");
 return async(stale=false)=>{
  if(stale){
   assert.equal((await detail("strategy",version.id)).source,null);
   await assert.rejects(write({op:"review",id:version.id,revision:version.revision+1,reason:"Source invalid",action:"UNKNOWN"}),{code:"PLAN_DENIED"});
   return;
  }
  assert.equal((await detail("roadmap",(await listPlans(owner,{kind:"roadmap"})).items.find(x=>x.horizon==="NOW").id)).task_status,"DONE");
  assert.equal((await db.query("select count(*)::int n from plan_evidence where workspace_id=$1 and judgment is null and basis is null and erased_at is not null",[ws])).rows[0].n,4);
  assert.equal((await db.query("select count(*)::int n from products where id=$1",[res.product])).rows[0].n,1);
  console.log("PASS planning dependencies scrubbed, task independent, draft retained");
 };
}
