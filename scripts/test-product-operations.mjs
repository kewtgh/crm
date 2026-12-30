import {writeSpec} from "../lib/product-specification-repository.ts";
import assert from "node:assert/strict";
import {randomUUID as id} from "node:crypto";
import {readOperations,writeOperation,observeOperations} from "../lib/product-operations-repository.ts";

const send=(actor,x)=>writeOperation(actor,{reason:"Checked",requestKey:id(),...x});
const cmd=(p,op,extra={})=>({op,id:p.id,revision:p.revision,...extra});
const scope={title:"Annual support",starts:"2026-01-01",ends:"2027-12-31",review:"2027-06-30",goal:"Support learners",requirements:"Prepare staff"};
export async function checkTask({owner,reader,product,task,reviewer,db}){
 const draft=await send(owner,{op:"create",product,...scope});
 const link=cmd(draft,"link",{task});
 await assert.rejects(send(reader,link),{code:"OPS_DENIED"});
 await assert.rejects(send(owner,{...link,task:id()}),{code:"OPS_DENIED"});
 const saved=await send(owner,link);
 const detail=await readOperations(owner,{focus:saved.id});
 assert.equal(detail.tasks[0].id,task);
 assert.equal(detail.items[0].status,"DRAFT");
 await assert.rejects(send(owner,cmd(saved,"submit")),{code:"OPS_VERSION"});
 const observed=await observeOperations(owner,saved.id);
 assert.ok(observed.created>=1);
 const publish=(a,data)=>writeSpec(a,{...data,product,requestKey:id()});
 const section=id();
 let spec=await publish(owner,{op:"save",confirmed:true,title:"Academic study",brief:{change:"New",format:"STAGED",scope:"Advisory",goal:"Preparation",audience:"Learners",exclusions:"Placement"},
  sections:["module","deliverable","standard"].map((kind,j)=>({kind,id:j?id():section,title:kind,properties:{criteria:"Documented"}}))});
 for(const op of ["submit","approve","publish"])spec=await publish(op==="approve"?reviewer:owner,cmd(spec,op,{reason:"Reviewed"}));
 let plan=await send(owner,cmd(saved,"revise",{...scope,spec:spec.id}));
 plan=await send(owner,cmd(plan,"add",{category:"QUALITY",title:"Quality check",section,required:true,requirement:"Review"}));
 const item=plan.item;
 plan=await send(owner,cmd(plan,"link",{item,task}));
 plan=await send(owner,cmd(plan,"submit"));
 plan=await send(reviewer,cmd(plan,"approve"));
 assert.equal((await readOperations(owner,{focus:plan.id})).tasks[0].status,"TODO");
 return async()=>{
 const ready=await readOperations(owner,{focus:plan.id});
 assert.equal(ready.tasks[0].status,"DONE");
 assert.equal(ready.items[0].pending,1);
 await assert.rejects(send(owner,cmd(plan,"start")),{code:"OPS_BLOCKED"});
 plan=await send(owner,cmd(plan,"verify",{item,state:"PASS"}));
 plan=await send(owner,cmd(plan,"start"));
 const facts=await observeOperations(owner,plan.id);
 assert.equal(facts.created,observed.created);
 const stats=(await db.query("select count(*) filter(where e.status='ACTIVE')::int active,count(*) filter(where e.status='COMPLETED')::int completed from student_enrollments e join product_cohorts h on e.cohort_id=h.id where h.product_id=$1 and h.archived_at is null and e.archived_at is null",[product])).rows[0];
 assert.equal(facts.active,stats.active);assert.equal(facts.completed,stats.completed);
 plan=await send(owner,cmd(plan,"review",{actual:"New registrations observed",basis:"Enrollment created",variance:"Limited history",issues:"Review staffing",state:"PARTIAL",followUp:"Check next cycle"}));
 plan=await send(owner,cmd(plan,"close"));
 assert.equal((await readOperations(owner,{focus:plan.id})).tasks[0].status,"DONE");
 console.log("PASS operations link to actual product task, no plan transition, live enrollment",observed.created);
 };
}
export async function checkOperations({owner,reviewer,reader,outside,p,other,cohort,v1,db}){
 const plan={...scope,op:"create",product:p,cohort,spec:v1.id};
 const post=(x,a=owner)=>send(a,x);
 const detail=r=>readOperations(owner,{focus:r.id});
 const before=async()=>JSON.stringify((await db.query("select to_jsonb(h) h,to_jsonb(p) p from product_cohorts h join products p on p.id=h.product_id where h.id=$1",[cohort])).rows);
 const initial=await before();
 await assert.rejects(post({...plan,product:other}),{code:"OPS_DENIED"});
 await assert.rejects(post({...plan,product:other,cohort:undefined}),{code:"OPS_VERSION"});
 let r=await post(plan);
 await assert.rejects(readOperations(outside,{focus:r.id}),{code:"OPS_DENIED"});
 await assert.rejects(detail({id:id()}),{code:"OPS_DENIED"});
 await assert.rejects(post(cmd(r,"submit")),{code:"OPS_INCOMPLETE"});
 assert.equal((await readOperations(owner,{overview:"1",product:p})).totals.PREPARING,0);
 assert.ok((await readOperations(owner,{picker:"cohort",product:p})).items.some(c=>c.id===cohort));
 const stale=r;
 const section=(await detail(r)).sections.find(x=>x.kind==="module").id;
 const add=cmd(r,"add",{category:"SERVICE",required:true,title:"Materials",requirement:"Approval",section,requestKey:id()});
 r=await post(add);
 const item=r.item;
 assert.equal((await post(add)).replayed,true);
 await db.query("update workspace_memberships set role='SALES_SPECIALIST' where user_id=$1 and workspace_id=$2",[owner.authorization.userId,owner.authorization.workspaceId]);
 try{
  await assert.rejects(post(add),{status:403});
  await assert.rejects(detail(r),{status:403});
 }finally{
  await db.query("update workspace_memberships set role=$3 where user_id=$1 and workspace_id=$2",[owner.authorization.userId,owner.authorization.workspaceId,owner.authorization.role]);
 }
 await assert.rejects(post(add,reader),{code:"OPS_DENIED"});
 await assert.rejects(post(cmd(stale,"cancel")),{code:"OPS_CONFLICT"});
 let labor;
 for(const [category,unit] of [["LABOR","hours"],["PEOPLE","people"],["EXTERNAL","sessions"]]){
  r=await post(cmd(r,"add",{category,unit,required:false,title:category,requirement:"Check availability",quantity:"5"}));
  if(category==="LABOR")labor=r.item;
 }
 r=await post(cmd(r,"submit"));
 await assert.rejects(post(cmd(r,"approve")),{code:"OPS_LOCKED"});
 r=await post(cmd(r,"approve"),reviewer);
 await assert.rejects(post(cmd(r,"edit",scope)),{code:"OPS_LOCKED"});
 const stats=await observeOperations(owner,r.id);
 assert.equal(stats.active,0);assert.equal(stats.capacity,null);
 await assert.rejects(observeOperations(reader,r.id),{code:"OPS_DENIED"});
 r=await post(cmd(r,"verify",{item:labor,confirmed:"1.25"}));
 assert.equal((await detail(r)).entries.find(x=>x.id===labor).gap,"3.75");
 r=await post(cmd(r,"verify",{item:labor,confirmed:"5"}));
 assert.equal((await detail(r)).items[0].gaps,0);
 r=await post(cmd(r,"verify",{item,state:"NA"}));
 await assert.rejects(post(cmd(r,"start")),{code:"OPS_BLOCKED"});
 const race=await Promise.allSettled(["PASS","PASS"].map(state=>post(cmd(r,"verify",{item,state}))));
 assert.equal(race.filter(x=>x.status==="fulfilled").length,1);
 r=race.find(x=>x.status==="fulfilled").value;
 assert.equal(await before(),initial);
 console.log("PASS cohort plan, distinct roles, version scope, receipt, concurrency, gates, resource history");
 return async()=>{
  const old=await detail(r);
  assert.equal(old.items[0].spec_status,"SUPERSEDED");assert.equal(old.entries.length,4);
  await assert.rejects(post(plan),{code:"OPS_VERSION"});
  r=await post(cmd(r,"start"));
  r=await post(cmd(r,"review",{state:"INSUFFICIENT",actual:"No events",basis:"Enrollment",variance:"Unknown",issues:"Gap",followUp:"Recheck"}));
  r=await post(cmd(r,"close"));
  assert.equal((await detail(r)).events[1].state,"INSUFFICIENT");
  const spec=(await readOperations(owner,{picker:"spec",product:p})).items[0].id;
  const next=await post({...plan,spec});
  await assert.rejects(post(cmd(next,"submit")),{code:"OPS_VERSION"});
  const annual=await post({...plan,spec,cohort:undefined});
  assert.equal((await detail(annual)).items[0].cohort_id,null);
  const replacement=await post(cmd(annual,"revise",{...scope,spec}));
  assert.equal((await detail(replacement)).items[0].previous_id,annual.id);
  assert.equal(await before(),initial);
  console.log("PASS superseded approved basis stable, explicit start, review and closure, V2 mismatch, independent period plan revision");
 };
}
