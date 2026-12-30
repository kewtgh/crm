import {randomUUID as id} from 'node:crypto';
import assert from "node:assert/strict";
import {designer} from "./test-product-specifications.mjs";
import {seedEconomics,costFixture} from "./test-product-economics-fixture.mjs";
import {changePlan,listPlans} from "../lib/product-strategy-repository.ts";
import {readSpec} from "../lib/product-specification-repository.ts";
import {readOperations,writeOperation} from "../lib/product-operations-repository.ts";
import {assignedUsage} from "../lib/assigned-usage.ts";
import {writeCost,readCosts} from "../lib/product-cost-repository.ts";
import {writeEconomics,readEconomics} from "../lib/product-economics-repository.ts";
import {withAiActor} from "../lib/ai/repository.ts";

export function journey({db,ws,staff,owner,reader,reviewer,project,outside}){
 const one=async(sql,args=[])=>withAiActor(owner,async client=>(await client.query(sql,args)).rows[0]);
 const write=(data,actor=owner)=>changePlan(actor,{requestKey:id(),...data});
 const confirm=async draft=>write({op:"decide",...await write({op:"submit",...draft}),action:"APPROVED",reason:"Scope checked"},reviewer);
 const {publish,post,m,approve}=designer(owner,reader,reviewer);
 let product,cohort,seed,contract,q,spec,strategy,period,plan,manager,recorder,otherProduct,grouped,bundleContract;
 const refs=async(kind,subject)=>(await readSpec(owner,{kind,subject})).items;
 const bind=async(kind,subject,version,p=product)=>{
  const t=(await refs(kind,subject)).find(x=>x.product===p);
  await post({op:"bind",kind,subject,product:p,line:t.line,stamp:t.stamp,...version,reason:"Confirmed service scope"});
 };
 async function prepare(need,second){
  otherProduct=second;
  const source={need,project,basis:"PLAN-01",confirmed:true,judgment:"Test cadence",expires:"2099-01-01"};
  const save={op:"save",title:"Academic guidance",priority:"HIGH",problem:"Timing",proposition:"Monthly",audience:"Families",hypothesis:"Regularity helps",goal:"Pilot"};
  const concept=await confirm(await write({...save,...source,kind:"concept",feasibility:"Staff available"}));
  const convert={op:"convert",...concept,confirm:true,requestKey:id(),code:"INT-01",zh:"升学咨询",en:"School advisory",duration:"一季",durationEn:"Quarter",billing:"PROJECT"};
  product=(await write(convert)).product;assert.equal((await write(convert)).product,product);
  strategy=await confirm(await write({...save,...source,kind:"strategy",product}));
  const sourcePlan=async()=>(await listPlans(owner,{kind:"strategy",focus:strategy.id})).items[0];
  assert.equal((await sourcePlan()).source.need,need);
  spec=await publish(product);
  assert.deepEqual(await one("select active,lifecycle_status,exists(select from product_prices where product_id=p.id) priced from products p where id=$1",[product]),{active:false,lifecycle_status:"DRAFT",priced:false});
  await one("select set_product_price($1,'CNY',900000,current_date)",[product]);
  await one("select idempotent_set_product_lifecycle($1,'ACTIVE',$2)",[product,id()]);
  await one("select set_product_price($1,'CNY',100,current_date)",[otherProduct]);
  const otherSpec=await publish(otherProduct);
  const org=(await db.query("insert into organizations(workspace_id,name_zh,name_en,owner_id,created_by) values($1,'虚构学校','Fictional school',$2,$2) returning id",[ws,owner.authorization.userId])).rows[0].id;
  cohort=id();
  await one("select save_product_cohort($1,null,$2,$3)",[cohort,{product_id:product,code:"INT-01",name_zh:"指导",name_en:"Advisory",intake_type:"CUSTOM",academic_year:"",application_open_on:null,application_deadline:null,start_on:null,end_on:null,target_enrollment:15,capacity:20,status:"RECRUITING",default_currency:"CNY",owner_id:owner.authorization.userId},id()]);
  await bind("cohort",cohort,spec);
  const quote=async(bundle=null)=>(await one("select * from create_customer_quote(quote_no=>$1,target_organization=>$2,target_household=>null,target_opportunity=>null,target_product=>$3,target_bundle=>$4,target_exchange_rate=>null,quote_currency=>'CNY',quote_subtotal=>900000,quote_discount=>0,valid_through=>current_date+30,p_request_key=>$5)",["Q-"+id(),org,bundle?null:product,bundle,id()])).id;
  const convertQuote=async key=>{
   await one("select submit_quote($1,'Review')",[key]);await one("select idempotent_accept_quote($1,$2)",[key,id()]);
   return one("select * from convert_quote_to_contract($1,$2,current_date-365,current_date+365)",[key,"C-"+id()]);
  };
  q=await quote();await bind("quote",q,spec);contract=await convertQuote(q);
  const bundle=await one("select id from create_product_bundle('INT-SET','组合','Set',$1)",[JSON.stringify([product,second].map(productId=>({productId,optional:false,quantity:1,discountCeiling:0})))]);
  grouped=await quote(bundle.id);
  await bind("quote",grouped,spec);await bind("quote",grouped,otherSpec,second);
  bundleContract=await convertQuote(grouped);
  assert.equal((await refs("contract",bundleContract.id)).length,2);
  console.log("PASS reviewed research → need → concept → draft → V1 → price → quote, bundle and contracts");
  seed=await seedEconomics({db,ws,owner,reviewer,staff,journey:{product,cohort,org,contract}});
  assert.equal(seed.product,product);assert.equal(seed.cohort,cohort);await one("select link_contract_enrollment($1,$2,$3,$4)",[id(),contract.id,seed.en.id,id()]);
  await one("select save_student_success_case($1,null,$2,$3)",[id(),{enrollment_id:seed.en.id,status:"ACTIVE",
   owner_id:owner.authorization.userId,health_status:"UNKNOWN",next_review_on:seed.d("2027-01-15"),success_summary:null,plan_summary:"Coaching"},id()]);
  manager=await staff("OPERATIONS_MANAGER");recorder=await staff("OPERATIONS_SPECIALIST");
  return {product,entryCohort:cohort};
 }
 const issued=async(actor,kind,batch,op=null,entity=null)=>(await db.query("insert into product_duties(workspace_id,user_id,kind,product_id,cohort_id,plan_id,entity_id,expires,approval_reference) values($1,$2,$3,$4,$5,$6,$7,now()+interval '1 day','SYN-01') returning id",[ws,actor.authorization.userId,kind,product,batch,op,entity])).rows[0].id;
 const send=(x,actor=manager)=>writeOperation(actor,{reason:"Checked",requestKey:id(),...x});
 const move=async(op,opt={},actor=manager)=>{plan=await send({op,id:plan.id,revision:plan.revision,...opt},actor);return plan.item};
 async function setup(task){
  const {d}=seed;
  const create={op:"create",title:"Annual support",product,spec:spec.id,cohort,starts:d("2026-07-01"),ends:d("2026-12-31"),review:d("2026-12-31"),goal:"Support learners",requirements:"Prepare staff",requestKey:id()};
  await assert.rejects(send(create));await assert.rejects(readOperations(manager,{}));
  const permission=await issued(manager,"PLAN",cohort);
  for(const bad of [{cohort:undefined},{cohort:seed.otherCohort},{product:otherProduct}])await assert.rejects(send({...create,...bad}));
  await assert.rejects(send(create,outside));
  assert.ok((await readOperations(manager,{picker:"product"})).items.some(x=>x.id===product));
  assert.deepEqual((await readOperations(manager,{picker:"cohort",product})).items.map(x=>x.id),[cohort]);
  assert.equal((await readOperations(manager,{picker:"spec",product})).items[0].id,spec.id);
  plan=await send(create);assert.ok((await send(create)).replayed);
  await issued(manager,"PLAN",null);
  period=await send({...create,requestKey:id(),cohort:undefined,title:"Product only"});
  assert.equal((await readOperations(manager,{focus:period.id})).items[0].cohort_id,null);
  await move("edit",{title:"Annual support",starts:create.starts,ends:create.ends,review:create.review,goal:create.goal,requirements:create.requirements});
  const required=await move("add",{category:"QUALITY",title:"Delivery check",required:true,requirement:"Review"});
  const item=await move("add",{title:"Tutor hours",category:"LABOR",required:false,unit:"HOUR",quantity:"12",requirement:"Documented"});
  await move("link",{task,item:required},owner);
  await move("submit");await assert.rejects(send({op:"approve",id:plan.id,revision:plan.revision}));
  await move("approve",{},reviewer);
  const snapshots=async()=>JSON.stringify((await db.query("select to_jsonb(c) c,to_jsonb(e) e,to_jsonb(v) v,(select to_jsonb(x) from student_success_cases x where x.enrollment_id=e.id) as support from product_cohorts c join student_enrollments e on e.cohort_id=c.id join contract_versions v on v.contract_id=$2 where c.id=$1 order by e.id,v.id",[cohort,contract.id])).rows);
  const original=await snapshots();
  m.properties.quantity=3;
  const v2=await post(await approve(product,spec.id));
  for(const [kind,key] of [["quote",q],["contract",contract.id],["cohort",cohort]]){
   const [ref]=await refs(kind,key);assert.equal(ref.assigned.id,spec.id);assert.equal(ref.current.id,v2.id);
  }
  assert.equal((await readOperations(manager,{focus:plan.id})).items[0].spec_id,spec.id);
  const paymentCount=async()=>JSON.stringify((await db.query("select (select count(*) from payments) payments,(select count(*) from recognized_revenue_facts) facts")).rows);
  const originalCounts=await paymentCount();
  return async()=>{
   const view=await readOperations(owner,{focus:plan.id});
   assert.equal(view.tasks[0].status,"DONE");assert.equal(view.items[0].pending,1);
   await assert.rejects(move("start"),{code:"OPS_BLOCKED"});
   await move("verify",{item:required,state:"PASS"});await move("verify",{item,confirmed:"10"});
   await move("start");assert.equal(await snapshots(),original);
   const entity=seed.entities[0].entity;
   const duty=await issued(recorder,"USAGE",cohort,plan.id,entity);
   const usage=(data,actor=recorder)=>assignedUsage(actor,data,true);
   const draft={op:"create",title:"Tutor",duty,quantity:"8",unit:"HOUR",document:"Tutorial-1",occurred:d("2026-11-20"),basis:"Session register",requestKey:id()};
   await assert.rejects(usage({...draft,rate:"10"}));await assert.rejects(usage({...draft,duty:id()}));
   const saved=await usage(draft);assert.ok((await usage(draft)).replayed);
   const submit={op:"submit",duty,...saved,requestKey:id()};
   const pending=await usage(submit);assert.ok((await usage(submit)).replayed);
   const restricted=await assignedUsage(recorder,{duty});
   assert.equal(restricted.entries[0].status,"PENDING");
   assert.equal(restricted.entries[0].occurred,draft.occurred);
   assert.doesNotMatch(JSON.stringify(restricted),/amount|salary|currency|rate_basis/);
   for(const actor of [manager,recorder,reader,await staff("ADMIN"),await staff("FINANCE_MANAGER")]){
    await assert.rejects(readCosts(actor,{entity}));await assert.rejects(readEconomics(actor,{entity}));
   }
   seed.hours=await writeCost(seed.auditor,{entity,op:"confirm",...pending,requestKey:id(),reason:"Hours checked"});
   seed.plan=plan.id;
   const {a}=await costFixture({owner,seed});
   assert.equal(await paymentCount(),originalCounts);
   const ready=(await readOperations(manager,{focus:plan.id})).entries.find(x=>x.id===item);
   assert.equal(Number(ready.quantity),12);assert.equal(Number(ready.confirmed),10);
   console.log("PASS same quote, enrollment, V1 plan preserved under V2, task DONE gate, manager, specialist, 12/10/8");
   await economics(a);
   await move("review",{state:"PARTIAL",actual:"Eight verified hours",basis:"Session register",variance:"Two hours unused",issues:"Schedule",followUp:"Review"});
   await move("close");
   for(const key of [duty,permission])await db.query("update product_duties set revoked_at=now() where id=$1",[key]);
   await assert.rejects(usage(submit));await assert.rejects(send(create));
   await assert.rejects(readOperations(manager,{focus:plan.id}));await assert.rejects(assignedUsage(recorder,{duty}));
  };
 }
 async function economics(a){
  const {d,auditor,entities:[A,B]}=seed;
  const scope={entity:A.entity,from:d("2026-07-01"),to:d("2026-12-31"),currency:"CNY",products:product};
  const get=async()=>(await readEconomics(auditor,scope)).report.rows[0];
  const cmd=(data,actor=auditor)=>writeEconomics(actor,{basis:"Independent coverage",requestKey:id(),...data});
  const cover=async()=>{
   const r=await get();assert.equal(r.gate,"REVIEW");
   await cmd({op:"REVIEW",product,entity:A.entity,from:scope.from,to:scope.to,currency:"CNY",costReview:r.cost_review,stamp:r.stamp,coverage:r.coverage,exclusions:"None within scope"});
   return get();
  };
  const limited=await get();
  assert.equal(limited.difference,"40000.00");assert.equal(limited.contribution,null);
  for(const [accrual,entity] of [[seed.earned,A.entity],[seed.fixed,B.entity]]){
   await cmd({op:"PROPOSE",accrual,entity,revision:0},owner);
   await cmd({op:"APPROVE",accrual,entity,revision:1});
  }
  const first=await cover();
  assert.deepEqual([first.revenue,first.cost,first.commission,first.contribution,first.rate,first.hourly],["100000.00","60000.00","10000.00","30000.00","30.00","120.50"]);
  const shared=await a.post({...a.cost,product:undefined,cohort:undefined,document:"Shared",amount:"10000"});
  const split=await a.confirm(await a.act(owner,{...shared,op:"allocate",lines:[{product,amount:"6000"},{product:otherProduct,amount:"3000"}]}));
  assert.equal((await get()).unallocated,"1000.00");assert.equal((await get()).contribution,null);
  const released=await a.confirm(await a.act(owner,{...split,op:"allocate",lines:[]}));
  assert.equal((await get()).unallocated,"10000.00");
  const reversed=await a.confirm(await a.act(owner,{...released,op:"reverse",adjustment:scope.to}));
  await a.post({...a.cost,document:"Shared",amount:"1000",replaces:reversed.id});
  await a.check();assert.equal((await cover()).contribution,"29000.00");
  await seed.refund();assert.equal((await get()).contribution,null);
  await a.check();assert.equal((await cover()).contribution,"31000.00");
  await A.mixed(bundleContract);
  const blocked=await get();
  assert.equal(blocked.revenue,"100000.00");assert.equal(blocked.ambiguous,true);assert.equal(blocked.contribution,null);
  console.log("PASS two-line Bundle formal posted revenue explicitly unassigned");
  console.log("PASS 100000-60000-10000; shared release, correction, commission reversal and re-review 31000");
 }
 function finish(improvement,task){
  return async()=>{
   const s=(await listPlans(owner,{kind:"strategy",focus:strategy.id})).items[0];
   assert.equal(s.source,null);
   assert.equal((await one("select status from crm_tasks where id=$1",[task])).status,"DONE");
   assert.equal((await one("select active from products where id=$1",[product])).active,true);
   assert.equal((await one("select count(*)::int n from recognized_revenue_facts where contract_id=$1",[seed.entities[0].contract.id])).n,2);
   console.log("PASS feedback MISSED, withdrawal, independent facts retained", JSON.stringify({project,product,cohort,spec:spec.id,quote:q,contract:contract.id,bundle:bundleContract.id,enrollment:seed.en.id,plan:plan.id,task,improvement}));
  };
 }
 return {prepare,plan:setup,finish};
}
