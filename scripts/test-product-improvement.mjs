import {checkTask} from "./test-product-operations.mjs";
import {exercisePlanning} from "./test-product-planning.mjs";
import assert from "node:assert/strict";
import {randomUUID as id} from "node:crypto";
import {changeImprovement,readImprovement} from "../lib/product-improvement-repository.ts";

export async function exerciseImprovement({owner,reviewer,viewer,reader,outside,db,app,ws,project,send,review,staff,
 finding,segment,v1,v2,edu,note,s,journey}){
 const write=(cmd,actor=owner)=>changeImprovement(actor,{requestKey:id(),...cmd});
 const run=(payload,actor)=>write({project,...payload},actor);
 const load=(q={},actor=owner)=>readImprovement(actor,{project,...q});
 const denied={code:"IMPROVEMENT_DENIED"},conflict={code:"IMPROVEMENT_CONFLICT"};
 const second=(await db.query("insert into products(workspace_id,code,name_en,name_zh,billing_unit,duration_zh,duration_en) values($1,'AFTER','Advisory follow-up','跟进支持','PROJECT','一年','One year') returning id",[ws])).rows[0].id;
 const category={op:"category",name:"Service experience",description:"Service scope",position:5,checked:true};
 const parent=await write(category);
 await assert.rejects(write(category),conflict);
 const child=await write({...category,parent:parent.id,name:"Learning support"});
 await assert.rejects(write({...category,...parent,parent:child.id}),{code:"IMPROVEMENT_CATEGORY"});
 await assert.rejects(write({op:"archive",...parent}),{code:"IMPROVEMENT_CATEGORY"});
 const need={op:"need",title:"Planning cadence",category:child.id,problem:"Irregular sessions",jobs:"Compare options",
  audience:"Families",workaround:"Use calls",importance:"HIGH",limits:"Study only",purpose:"USE-1",checked:true,
  support:[finding],counter:[],profiles:[segment,v2]};
 const hypothesis=await run({...need,support:[],profiles:[]});
 await assert.rejects(run({...hypothesis,op:"approveNeed",checked:true}),{code:"IMPROVEMENT_BASIS"});
 await assert.rejects(run({...need,profiles:[v1]}),{code:"IMPROVEMENT_BASIS"});
 const key={...need,...hypothesis,requestKey:id()};
 const version=await run(key);
 assert.equal((await run(key)).replayed,true);
 assert.equal((await load({focus:version.id})).needs[0].version,2);
 assert.equal((await load({focus:version.id})).needs[0].prevalence,undefined);
 await assert.rejects(run({...need,...version,profiles:[]}),{code:"IMPROVEMENT_BASIS"});
 const approved=await run({op:"approveNeed",...version,checked:true},reviewer);
 await assert.rejects(run({...need,project:id()}),denied);
 const program=journey?await journey.prepare(approved.id,second,(await run({op:"approveNeed",...await run({...need,title:"Mentoring intervals",problem:"Check-in timing"}),checked:true},reviewer)).id):s.program;
 const product=program.product;
 const assessment={op:"coverage",level:"PARTIAL",basis:"Advisory plan",gap:"Timing",limits:"Pilot",product};
 const raced=await Promise.allSettled([run({...assessment,...approved}),run({...assessment,...approved})]);
 assert.equal(raced.filter(x=>x.status==="fulfilled").length,1);
 assert.equal(raced.find(x=>x.status==="rejected").reason.code,conflict.code);
 const last=raced.find(x=>x.status==="fulfilled").value;
 const current=await run({...assessment,...last,product:second,level:"FULL"});
 const matrix=await load({view:"matrix",products:product+","+second});
 assert.equal(matrix.total,journey?2:1);assert.equal(matrix.needs.find(n=>n.id===approved.id).coverage.length,2);
 assert.equal((await load({product:second})).needs.find(n=>n.id===approved.id).linked,1);
 const {today}=matrix;
 const scope=(await load({picker:"scope",product})).items.map(x=>x.id);
 assert.equal(scope.length,1);
 const proposal={op:"propose",scope,product,cohort:program.entryCohort,title:"Pilot seminar",problem:"Timing",
  proposal:"Monthly session",customerValue:"Support",businessValue:"Repeatable",difficulty:"LOW",limits:"Fictional",
  baseline:"Current sessions",comparison:"Count new enrollments",starts:today,ends:today,independent:true,criteria:"Check attendance",reason:"Trial"};
 await assert.rejects(run({...proposal,product:second,cohort:undefined}),{code:"IMPROVEMENT_BASIS"});
 const initial=await run(proposal);
 const move=(action,record,extra={})=>({op:"move",...record,action,reason:"Confirmed trial",...extra});
 const approval={priority:"HIGH",conditions:"Service scope"};
 await assert.rejects(run(move("APPROVE",initial,approval)),{code:"IMPROVEMENT_STAGE"});
 await assert.rejects(run(move("APPROVE",initial,approval),reader),denied);
 const pending=await run(move("ADJUST",initial,{reviewOn:today}),reviewer);
 await assert.rejects(run(move("APPROVE",pending,approval),reviewer),{code:"IMPROVEMENT_STAGE"});
 const revised=await run({...proposal,...pending,title:"Revised seminar"});
 const decision=move("APPROVE",revised,{...approval,requestKey:id()});
 const yes=await run(decision,reviewer);
 assert.equal((await run(decision,reviewer)).replayed,true);
 const active=await run(move("START",yes),reviewer);
 const recipient=await staff("ACADEMIC_SPECIALIST"), assignee=recipient.authorization.userId;
 const taskCmd={...active,op:"task",work:"PILOT",priority:"NORMAL",owner:assignee,due:today+"T23:59:59",requestKey:id()};
 const allocated=await run(taskCmd,reviewer);
 assert.equal((await run(taskCmd,reviewer)).task,allocated.task);
 const tid=allocated.task;
 const afterCompletion=journey?await journey.plan(tid,active.id):await checkTask({owner,reader,product,task:tid,reviewer,db});
 const checkPlanning=journey?null:await exercisePlanning({owner,reviewer,reader,outside,viewer,product,second,project,need:approved.id,task:tid,improvement:active.id,db,ws});
 const task=(await db.query("select * from crm_tasks where workspace_id=$1 and owner_id=$2",[ws,assignee])).rows;
 assert.equal(task.length,1);assert.equal(task[0].related_type,"PRODUCT");assert.equal(task[0].related_id,product);
 assert.doesNotMatch(JSON.stringify(task),/Timing|Private|Revised seminar|Planning cadence/);
 assert.equal((await db.query("select count(*)::int n from reminders where source_id=$1 and status='PENDING'",[tid])).rows[0].n,1);
 const notifications=(await db.query("select values from user_notifications where source_id=$1",[tid])).rows;
 assert.equal(notifications.length,1);assert.doesNotMatch(JSON.stringify(notifications),/Timing|Private|Revised seminar/);
 const readPlan=async(actor=reviewer)=>(await load({view:"board",focus:active.id},actor)).board[0];
 const {tasks}=await readPlan();assert.equal(tasks[0].id,tid);
 const unlinked=await run({id:allocated.id,revision:allocated.revision,op:"unlink",task:tid,taskRevision:1},reviewer);
 const relinked=await run({...unlinked,op:"link",task:tid,taskRevision:1},reviewer);
 await app.query("select set_config('app.user_id',$1,false)",[assignee]);
 await app.query("select complete_crm_tasks_command($1,$2)",[{operation:"complete",tasks:[{id:tid,expectedRevision:1}]},id()]);
 await app.query("select set_config('app.user_id',$1,false)",[owner.authorization.userId]);
 await afterCompletion();
 const after=await readPlan();
 assert.equal(after.tasks[0].status,"DONE");assert.equal(after.status,"IMPLEMENTING");
 const verify=await run(move("VERIFY",{id:relinked.id,revision:relinked.revision}),reviewer);
 const check=await readPlan();assert.equal(check.status,"VERIFY");assert.equal(check.live,journey?2:1);
 assert.equal(check.readings[0].quantity,0);assert.equal((await readPlan(owner)).readings[0].quantity,null);
 const follow=await send({...note,observed:today,summary:"Additional pilot interview"});
 const source=await send({...edu,title:"After pilot",support:[follow],counter:[]});
 await review(source);
 const effect={op:"review",...verify,actual:journey?"Two participation records":"One new enrollment",limits:"Day incomplete",verdict:"MISSED",reason:"Feedback still unclear",purpose:"USE-1",checked:true};
 await assert.rejects(run({...effect,finding},reviewer),{code:"IMPROVEMENT_BASIS"});
 const closed=await run({...effect,finding:source},reviewer);
 const history=await readPlan();
 assert.equal(history.status,"COMPLETED");assert.equal(history.verdict,"MISSED");assert.equal(history.readings[1].quantity,check.live);
 assert.equal(history.events.filter(e=>e.action==="APPROVE").length,1);
 assert.equal(history.previous_id,initial.id);
 if(journey)return journey.finish(active.id,tid);
 const nonmember=await staff("SUPER_ADMIN");
 for(const actor of [recipient,nonmember,viewer,outside]){
  await assert.rejects(readPlan(actor),denied);
  assert.equal((await readImprovement(actor,{view:"board"})).total,0);
  assert.equal((await readImprovement(actor,{view:"needs"})).total,0);
 }
 assert.equal((await load({view:"board"},reader)).total,0);
 const interviews=(await db.query(`select distinct on(participant_id) e.id from research_evidence e
   join research_participants a on a.id=e.participant_id where e.project_id=$1 and a.kind='ANONYMOUS' limit 5`,[project])).rows;
 const group=await send({...edu,title:"Common themes",support:interviews.map(e=>e.id),counter:[]});
 await review(group);
 const grouped=await run({...need,profiles:[],support:[group]});
 const tested=await run({...grouped,op:"approveNeed",checked:true},reviewer);
 assert.deepEqual((await load({focus:tested.id})).needs[0].prevalence,{unit:"PERSON",supported:5,total:13});
 assert.equal((await load({focus:tested.id},reviewer)).needs[0].prevalence,undefined);
 await send({op:"retire",id:group});
 const extra=await run({...need,title:"Profile-dependent",support:[finding],profiles:[v2]});
 await run({...extra,op:"withdrawNeed",checked:true});
 const drafts={...need,title:"Unverified service concept",support:[],profiles:[],category:parent.id};
 for(let i=0;i<13;i++)await run({...drafts,title:drafts.title+" "+i});
 const list={view:"matrix",products:second+","+product,q:"Unverified service"};
 const first=await load(list),next=await load({...list,page:2});
 assert.equal(first.total,13);assert.equal(next.total,13);
 assert.equal(first.needs.length,12);assert.equal(next.needs.length,1);
 assert.equal(new Set([...first.needs,...next.needs].map(n=>n.id)).size,13);
 const limited={...drafts,requestKey:id()};
 const own=await run(limited,reader);
 assert.equal((await load({focus:own.id},reader)).total,1);
 await assert.rejects(run({...assessment,...own},reader),denied);
 await write({op:"archive",...child});
 assert.equal((await load({focus:current.id})).needs[0].category,"Learning support");
 console.log("PASS need versions, two-product matrix, scope, separate approval, receipts, independent task with reminder and completion, new finding and enrollment comparison, missed effect");
 let expired,terminalRef,terminalActor;
 const fresh=(doc)=>({...need,category:parent.id,profiles:[],support:[doc]});
 return {
  async removed(){
   await assert.rejects(load({focus:own.id},reader),denied);
   await assert.rejects(run(limited,reader),denied);
   console.log("PASS matrix page 12+1 and denial of stale read and receipt after member removal");
  },
  async dependencyChecks(participant,anon){
   const evidence=await send({...note,participant});
   const doc={...edu,support:[evidence],counter:[]};
   const original=await send(doc);await review(original);
   const stale=await run(fresh(original));
   const replacement=await send({...doc,id:original});await review(replacement);
   assert.equal((await load({focus:stale.id})).total,0);
   assert.ok((await load({view:"attention"})).attention.some(x=>x.id===stale.id));
   expired=await run(fresh(replacement));
   terminalActor=await send(anon);
   const active=await send({...note,participant:terminalActor});
   terminalRef=await send({...doc,support:[active]});await review(terminalRef);
  },
  async terminal(cancelled){
   await assert.rejects(run({...fresh(terminalRef),project:cancelled}),denied);
   assert.equal((await load({focus:expired.id})).total,0);
   const record=await run(fresh(terminalRef));
   assert.equal((await load({focus:record.id})).total,1);
   await assert.rejects(send({...note,participant:terminalActor}),{code:"RESEARCH_STAGE"});
   await send({op:"withdraw",id:terminalActor});
   assert.equal((await load({focus:record.id})).total,0);
   await assert.rejects(run({op:"approveNeed",...record,checked:true}),denied);
   console.log("PASS replaced finding, expiry, cancelled study, terminal reference without mutation, withdrawal");
  },
  async changed(){
   await checkPlanning(true);
   assert.equal((await load({view:"board"})).total,0);
   assert.ok((await load({view:"attention"})).attention.some(x=>x.id===closed.id));
   await assert.rejects(run(decision,reviewer),denied);
   await send({op:"retire",id:source});
  },
  async erased(){
   await checkPlanning();
   const one=async(sql,key)=>(await db.query(sql,[key])).rows[0];
   assert.equal((await one("select title from customer_needs where id=$1",expired.id)).title,"");
   assert.equal((await one("select status from crm_tasks where id=$1",tid)).status,"DONE");
   assert.equal((await one("select problem from customer_needs where id=$1",current.id)).problem,"");
   assert.equal((await one("select count(*)::int n from product_need_coverage where need_id=$1 and basis=''",current.id)).n,2);
   assert.equal((await one("select actual from improvement_reviews where improvement_id=$1",closed.id)).actual,"");
   assert.equal((await one("select count(*)::int n from improvement_events where improvement_id=$1 and reason<>''",closed.id)).n,0);
   assert.equal((await one("select title from product_improvements where id=$1",closed.id)).title,"");
   assert.equal((await one("select count(*)::int n from improvement_measures where improvement_id=$1",closed.id)).n,0);
   console.log("PASS dependent text erased through review, original task retained");
  }
 };
}
