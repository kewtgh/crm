"use strict";
// eslint-disable-next-line @typescript-eslint/no-require-imports -- CommonJS Chromium runner
const assert=require("node:assert/strict");
module.exports=async function nextStage(j){
  const {id,one,student,worker,log,command,first,entry,transfer,staff:{sales,review,advisor}}=j;
  const {tasks,workerMs,initial}=j;
  await worker();
  assert.ok((await tasks()).slice(1).every(x=>x.archived_at),"No reminders to admissions after removal of enrollment access");

  const save=(key,revision,data,confirm=false)=>command(review,"select save_student_progress($1,$2,$3,$4,$5,false)",[key,revision,id(),data,confirm]);
  const plan={enrollment_id:first.id,kind:"TRANSFER",status:"PLANNING",source_id:entry,
    study_months:24,reminder_days:[180,90,30,0],owner_id:sales.id,application_id:j.rejected};
  await save(transfer,1,{...plan,planned_on:"2026-01-31"});
  await worker();
  const early=await tasks();
  assert.equal(early[0].status,"DONE");
  assert.equal(early[0].owner_id,initial[0].owner_id);
  assert.equal(early[3].owner_id,sales.id);
  assert.match(early[3].due,/2026-01-31/);
  await save(transfer,2,{...plan,status:"DEFERRED",note:"Waiting for the next project"});
  await worker();
  assert.ok((await tasks()).slice(1).every(x=>x.archived_at));
  log("E concurrent reminder workers, early adjustment and deferral",{workerMs,initial,early});
  // Read access to the guardian does not qualify the director to own this individual inquiry.
  const blocked=await review.post("/api/leads/"+j.leadId+"/reassign",{ownerId:sales.id,expectedRevision:1,reason:"Follow-up consultation",requestKey:id()},400);
  assert.equal(blocked.code??blocked.error?.code,"OPPORTUNITY_BUYER_NOT_ACCESSIBLE");
  await j.qualify(review,j.leadId);
  const opportunity=await j.convert(review,j.leadId,j.p2,j.c2);
  const later=await j.enroll(j.enrollmentData(student,sales.id,opportunity,j.c2));
  assert.notEqual(later.id,first.id);
  const final=await j.apply(sales,later.id,j.college,"FINAL-SCHOOL","ADMITTED");
  for(let i=0;i<21;i++)await j.apply(sales,later.id,i%2?j.college:j.other,"CHOICE-"+i);
  const page=review.page,drawer=page.getByRole("dialog").last();
  await page.goto(j.base+"/students?focus="+student+"&view=tracking&trackingId="+transfer);
  const button=(name,scope=drawer)=>scope.getByRole("button",{name,exact:true});
  await button("Edit",page.locator(".student-progress-records")).click();
  await drawer.getByRole("combobox",{name:/^Status/}).selectOption("PLANNING");
  await button("School application").click();
  await button("Next page").click();
  const choice=drawer.getByRole("option").filter({hasText:"FINAL-SCHOOL"});
  await choice.waitFor();
  await j.capture(page,"transfer-target-page-two");
  const search=drawer.getByRole("combobox",{name:"School application",exact:true});
  await Promise.all([page.waitForResponse(r=>new URL(r.url()).searchParams.get("query")==="FINAL-SCHOOL"),search.fill("FINAL-SCHOOL")]);
  await choice.click();
  await j.click(page,button("Save"),"/api/student-progress");
  const progress=async key=>(await review.get("/api/student-progress?studentId="+student+"&recordId="+key)).items[0];
  assert.equal((await progress(transfer)).application_id,final);
  assert.equal((await progress(transfer)).progress_status,"ADMITTED");
  assert.deepEqual(await one("select status,actual_on,destination_id from student_progress_tracking where id=$1",[transfer]),
    {status:"PLANNING",actual_on:null,destination_id:null});
  await worker();
  assert.deepEqual((await tasks()).map(x=>x.task_id),initial.map(x=>x.task_id));
  assert.ok((await tasks()).every(x=>!x.archived_at));
  log("B/I second project and explicit page-two transfer choice",{opportunity,enrollment:later.id,final});
  const destination=id();
  await save(destination,null,{enrollment_id:later.id,application_id:final,kind:"MATRICULATION",status:"CONFIRMED",owner_id:sales.id,
    actual_on:"2026-03-01",confirmation_reference:"Second school registrar"},true);
  await save(transfer,4,{...plan,application_id:final,actual_on:"2026-02-25",departure_on:"2026-02-23",destination_id:destination});
  const arrived=await progress(transfer);
  assert.equal(arrived.progress_status,"COMPLETED");
  assert.equal(arrived.destination_actual_on,"2026-03-01");
  assert.equal(arrived.departure_on,"2026-02-23");
  assert.equal((await progress(entry)).school_id,j.campus);
  assert.equal((await progress(destination)).school_id,j.college);
  await j.place(j.placement,1,{...j.academic,status:"TRANSFERRED",valid_to:"2026-02-23"});
  const newPlacement=id();
  await j.place(newPlacement,null,{...j.academic,school_id:j.college,valid_from:"2026-03-01",curriculum:"Degree",academic_year:"2026-2027",grade:"Year one"});
  await worker();
  assert.equal((await tasks())[0].status,"DONE");
  const nextCase=await j.openCase(sales,later.id);
  const send=await j.submit(review,{kind:"HANDOVER",...j.notes,recipientId:sales.id,destinationId:nextCase,destinationRevision:1});
  await j.submit(sales,{kind:"ACCEPT",reason:"Start the next project",previousEvent:send.id});
  assert.equal((await j.state()).status,"COMPLETED");
  assert.equal((await one("select status from student_success_cases where id=$1 and enrollment_id=$2",[nextCase,later.id])).status,"ACTIVE");
  assert.equal((await one("select case_id from student_success_goals where id=$1",[j.goal])).case_id,j.caseId);
  assert.equal((await one("select count(*)::int n from students where household_id=$1",[j.h])).n,2);
  assert.equal((await one("select owner_id from crm_tasks where id=$1",[j.check.taskId])).owner_id,advisor.id);
  assert.deepEqual(await j.snapshot(),j.amounts);
  assert.deepEqual(await j.published(),j.history);
  log("E/G/I actual destination, completed service, explicit stage handover, preserved history and outstanding balance",{destination,nextCase,transfer});
};


module.exports.initialCheckpoints=async function initialCheckpoints(j){
  const {query,transfer,worker,staff:{intake}}=j;
  const tasks=()=>query(`select l.checkpoint,l.task_id,t.status,t.owner_id,t.archived_at,t.due_at::text due
    from student_progress_task_links l join crm_tasks t on t.id=l.task_id where l.tracking_id=$1 order by t.due_at`,[transfer]);
  const workerMs=await Promise.all([worker(),worker()]);
  const initial=await tasks();
  assert.equal(initial.length,4);
  assert.equal(new Set(initial.map(x=>x.task_id)).size,4);
  const key=initial[0].task_id;
  const task=await j.one("select revision from crm_tasks where id=$1",[key]);
  await j.command(intake,"select complete_crm_tasks_command($1,$2)",[{operation:"complete",tasks:[{id:key,expectedRevision:task.revision}]},j.id()]);
  Object.assign(j,{tasks,workerMs,initial});
  j.log("E four distinct checkpoint tasks, one completed before reassignment",{initial});
};
