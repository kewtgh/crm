/* eslint-disable @typescript-eslint/no-require-imports */
const assert=require("node:assert/strict");
const {execFile}=require("node:child_process");
const {promisify}=require("node:util");
module.exports=async function admissions(j){
  const {id,student,campus,other,college,command,first,base,capture,log,one,staff:{sales,review,intake}}=j;
  const {page}=intake;
  const btn=(scope,name)=>scope.getByRole("button",{name,exact:true});
  const visit=route=>page.goto(base+route,{waitUntil:"domcontentloaded"});
  const click=async(view,locator,route,method="POST")=>{
    const [r]=await Promise.all([view.waitForResponse(r=>new URL(r.url()).pathname===route&&r.request().method()===method),locator.click()]);
    const result=await r.json();
    assert.ok(r.ok(),[route,r.status(),result.code??result.error?.code,result.field].join(" "));
    return result.item;
  };
  const enroll="/api/enrollments";
  await sales.page.goto(base+"/enrollments?focus="+first.id);
  await click(sales.page,btn(sales.page,"Send to owner · Admissions preparation"),enroll);
  await sales.page.getByText(/Awaiting receipt/).waitFor();
  await capture(sales.page,"commercial-handoff");
  await page.setViewportSize({width:375,height:812});
  await visit("/enrollments?inbox=1");
  await btn(page.locator(".enrollment-records"),"Details").click();
  await btn(page,"Accept handoff").waitFor();
  await capture(page,"mobile-inbox");
  await click(page,btn(page,"Accept handoff"),enroll);
  assert.equal((await intake.get(enroll+"?inbox=1")).total,0);
  assert.equal((await one("select status from enrollment_handoffs where enrollment_id=$1 and receiver_id=$2",[first.id,intake.id])).status,"ACCEPTED");
  await page.setViewportSize({width:1440,height:900});
  log("G browser sales handoff to mobile admissions",{purpose:"ADMISSIONS",enrollment:first.id});
  const apply=async(actor,enrollment,school,label,decision,withdraw=false)=>{
    const key=id();
    const data={enrollment_id:enrollment,target_organization_id:school,external_application_id:label,
      deadline_on:null,status:"SUBMITTED",decision:null,submitted_at:"2024-01-01T00:00:00Z",decision_at:null,withdrawn_at:null,owner_id:actor.id};
    await actor.post("/api/applications",{id:key,expectedRevision:null,requestKey:id(),data});
    if(decision||withdraw)await actor.json("PATCH","/api/applications",{id:key,expectedRevision:1,requestKey:id(),data:{...data,
      status:withdraw?"WITHDRAWN":"DECIDED",decision:decision??null,decision_at:decision?"2024-01-02T00:00:00Z":null,withdrawn_at:withdraw?"2024-01-03T00:00:00Z":null}});
    const saved=(await actor.get("/api/applications?id="+key)).item;
    assert.equal(saved.decision,decision??null);
    assert.equal(saved.enrollment_id,enrollment);
    if(withdraw)assert.equal(saved.status,"WITHDRAWN");
    return key;
  };
  const application=await apply(intake,first.id,campus,"ENTRY","ADMITTED");
  const rejected=await apply(sales,first.id,other,"SECOND","REJECTED");
  await apply(intake,first.id,college,"WAIT","WAITLISTED");
  await apply(intake,first.id,other,"END",null,true);
  log("B mixed outcomes and owners",{application,rejected});
  const progress="/api/student-progress",milestones="/api/admission-milestones";
  const drawer=()=>page.getByRole("dialog").last();
  const button=(name,where=drawer())=>btn(where,name);
  const save=(route=progress,method="POST")=>click(page,button("Save"),route,method);
  const tracking=key=>"/students?focus="+student+"&view=tracking&trackingId="+key;
  const read=async key=>{
    const result=await intake.get(progress+"?studentId="+student+"&recordId="+key);
    assert.equal(result.total,1);
    assert.equal(result.items[0].id,key);
    return result.items[0];
  };
  const next=page.locator("section.journey-links");
  const edit=async key=>{
    await visit(tracking(key));
    await button("Edit",page.locator(".student-progress-records")).click();
  };
  const status=value=>drawer().getByRole("combobox",{name:/^Status/}).selectOption(value);
  const fill=(name,value)=>drawer().locator('[name="'+name+'"]').fill(value);
  const node=async(index,day,decision)=>{
    const slot=page.locator(".journey-node").nth(index);
    await button("Create milestone",slot).click();
    await drawer().locator("[name=milestone_status]").selectOption("COMPLETED");
    if(index===1)await fill("scheduled_at",day+"T09:00");
    await fill("completed_at",day+"T11:00");
    if(decision)await drawer().locator("[name=metadata_result]").selectOption(decision);
    const item=await save(milestones);
    await slot.locator('input[value="1"][name$="Revision"]').waitFor({state:"attached"});
    return item.id;
  };
  const confirmVisa=async reference=>{
    await drawer().getByLabel("Confirm the linked visa result").check();
    await fill("confirmation_reference",reference);
    return save();
  };
  const worker=async()=>{
    const started=performance.now();
    await promisify(execFile)(process.execPath,["scripts/process-reminders.mjs"],{timeout:15000});
    return Math.round(performance.now()-started);
  };
  const attempt=async (outcome,month)=>{
    const day="2024-"+month+"-";
    await visit("/applications?focus="+application);
    await button("Track a visa attempt",next).click();
    await drawer().getByLabel("Visa requirement").selectOption("REQUIRED");
    await fill("country","Example destination");
    await status("PREPARING");
    const {id:key}=await save();
    await edit(key);
    await fill("note","Unsaved attempt "+month);
    const submitted=await node(0,day+"03");
    await status("SUBMITTED");
    await save();
    await edit(key);
    const appointment=await node(1,day+"04");
    await status("UNDER_REVIEW");
    await save();
    if(outcome==="REFUSED"){
      await edit(key);
      await status("MORE_DOCUMENTS");
      await save();
      const data={enrollment_id:first.id,application_id:application,milestone_type:"SUPPLEMENTARY_MATERIALS",
        status:"PENDING",due_at:day+"07T06:00:00Z",scheduled_at:null,completed_at:null,outcome:null,
        owner_id:intake.id,external_reference:null,note:"Additional materials requested",metadata:{},sequence:1};
      const supplement=id();
      for(const blocked of [j.staff.finance,j.staff.advisor]){
        const denied=id();
        await blocked.post(milestones,{id:denied,expectedRevision:null,requestKey:id(),data:{...data,owner_id:blocked.id}},blocked===j.staff.finance?403:404);
        assert.equal((await one("select count(*)::int n from admission_milestones where id=$1",[denied])).n,0);
      }
      await intake.post(milestones,{id:supplement,expectedRevision:null,requestKey:id(),data});
      await intake.json("PATCH",milestones,{id:supplement,expectedRevision:1,requestKey:id(),data:{...data,status:"COMPLETED",completed_at:day+"06T06:00:00Z"}});
    }
    await edit(key);
    const result=await node(2,day+"08",outcome);
    assert.equal(await drawer().locator("[name=note]").inputValue(),"Unsaved attempt "+month);
    await confirmVisa("Decision "+month);
    const record=await read(key);
    assert.deepEqual([record.submission_id,record.appointment_id,record.result_id,record.progress_status],[submitted,appointment,result,outcome]);
    return record;
  };
  const refusal=await attempt("REFUSED","01");
  const visa=await attempt("APPROVED","02");
  assert.notEqual(visa.result_id,refusal.result_id);
  assert.notEqual(visa.appointment_id,refusal.appointment_id);
  assert.equal(visa.issued_on,null);
  await edit(visa.id);
  const slot=page.locator(".journey-node").nth(2);
  await button("Review or edit",slot).click();
  await fill("note","Corrected reference");
  await save(milestones,"PATCH");
  await slot.locator('input[name="resultRevision"][value="2"]').waitFor({state:"attached"});
  const changed=await read(visa.id);
  assert.equal(changed.result_revision,2);
  assert.equal(changed.confirmed_result_revision,1);
  const work=await command(intake,"select student_lifecycle_actions($1) actions",[{student,origins:"VISA"}]);
  assert.ok(work.actions.items.some(row=>row.source_id===visa.id&&row.work_kind==="VISA_CHANGED"));
  await drawer().getByLabel("Issued on",{exact:true}).fill("2024-02-11");
  await drawer().getByLabel("Valid from",{exact:true}).fill("2024-02-12");
  await drawer().getByLabel("Valid until",{exact:true}).fill("2027-02-12");
  await capture(page,"corrected-result");
  await confirmVisa("Reconfirmed approval");
  const issued=await read(visa.id);
  assert.equal(issued.result_revision,issued.confirmed_result_revision);
  assert.equal(issued.issued_on,"2024-02-11");
  assert.equal((await read(refusal.id)).progress_status,"REFUSED");
  await worker();
  log("C browser submission, appointment, supplement, refusal, new approval, revision and issuance",{refusal:refusal.id,visa:visa.id});
  await command(review,"select save_student_transfer_policy($1,null,$2)",[id(),{product_id:j.p,cohort_id:null,enabled:true,study_months:24,reminder_days:[180,90,30,0]}]);
  await visit("/applications?focus="+application);
  await button("Track school entry",next).click();
  await status("CONFIRMED");
  await drawer().getByLabel("Actual entry",{exact:true}).fill("2024-02-29");
  await drawer().getByLabel("Confirm actual entry").check();
  await fill("confirmation_reference","Registrar evidence");
  await drawer().getByLabel("Start transfer tracking under this program policy").check();
  const entry=(await save()).id;
  assert.equal((await read(entry)).application_id,application);
  const placement=id();
  const academic={school_id:campus,curriculum:"Foundation science",grade:"G11",academic_year:"2024-2025",valid_from:"2024-02-29",valid_to:null,status:"CURRENT"};
  const place=(key,revision,fields)=>command(review,"select save_student_academic_placement($1,$2,$3,$4,$5,$6)",[student,key,revision,fields,revision?"Verified episode":null,id()]);
  await place(placement,null,academic);
  await edit(entry);
  await button("Entry placement").click();
  await drawer().getByRole("option").filter({hasText:"Foundation science"}).click();
  await save();
  assert.equal((await read(entry)).placement_id,placement);
  const transfer=(await command(intake,"select id from student_progress_records where source_id=$1 and kind='TRANSFER'",[entry])).id;
  const plan=await read(transfer);
  assert.equal(plan.expected_transfer_on,"2026-02-28");
  log("A/E exact entry, placement and 24-month transfer",{entry,placement,transfer});
  Object.assign(j,{application,rejected,visa:visa.id,entry,placement,transfer,academic,place,worker,apply,click});
};
