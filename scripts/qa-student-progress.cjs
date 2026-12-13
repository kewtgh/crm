/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { Client } = require("pg");

const messages = {
  en: { student: "Student", clear: /clear selection/i, edit: "Edit", name: "Fictional alignment entry" },
  "zh-CN": { student: "学生", clear: /清除选择/, edit: "编辑", name: "合成对齐测试" },
};

async function studentFixture(admin, ws, owner, key) {
  const result = await admin.query("insert into public.contacts(workspace_id,owner_id,created_by,name_en,name_zh) values($1,$2,$2,$3,$4) returning id",
    [ws,owner,messages.en.name+" "+key+" extended student identity for checking containment",messages["zh-CN"].name+" "+key+" 用于核对窄屏长姓名的合成学生档案"]);
  return (await admin.query("insert into public.students(workspace_id,person_id,owner_id,created_by,current_grade,academic_year) values($1,$2,$3,$3,'G9','2040-2041') returning id",
    [ws,result.rows[0].id,owner])).rows[0].id;
}
const distance = (a,b) => Math.abs(a-b);

async function verifyTracking(page,base,token,admin,workspace,owner,studentId,key,output,report) {
  const {seedProgressProgram}=await import("./test-student-progress-postgres.mjs");
  const fixture=await seedProgressProgram(admin,workspace,owner,studentId,key);
  const headers={origin:base,"x-csrf-token":token.csrf_token,"content-type":"application/json"};
  const command=async (route,data)=>{
    const response=await page.request.post(base+route,{data,headers});
    const answer=await response.json();
    assert.equal(response.status(),200,route+" "+(answer.code??""));
    return answer.item;
  };
  const appA=randomUUID(),appB=randomUUID();
  for(const [id,enrollment,school] of [[appA,fixture.enrollment,fixture.origin],[appB,fixture.destinationEnrollment,fixture.target]]){
    await command("/api/applications",{id,expectedRevision:null,requestKey:randomUUID(),data:{
      enrollment_id:enrollment,target_organization_id:school,external_application_id:"QA-"+key+(id===appA?"-A":"-B"),
      deadline_on:null,status:"DECIDED",decision:"ADMITTED",submitted_at:"2024-01-01T00:00:00Z",
      decision_at:"2024-01-02T00:00:00Z",withdrawn_at:null,owner_id:owner,
    }});
  }
  const marker=randomUUID();
  await command("/api/admission-milestones",{id:marker,expectedRevision:null,requestKey:randomUUID(),data:{
    enrollment_id:fixture.enrollment,application_id:appA,milestone_type:"VISA_RESULT",status:"COMPLETED",
    due_at:null,scheduled_at:null,completed_at:"2024-01-11T00:00:00Z",outcome:null,owner_id:owner,external_reference:null,
    note:null,metadata:{result:"APPROVED"},sequence:1,
  }});
  await command("/api/student-progress",{operation:"policy",id:randomUUID(),expectedRevision:null,data:{
    product_id:fixture.product,cohort_id:fixture.entryCohort,enabled:true,study_months:24,reminder_days:[180,90,30,0],
  }});
  const detail=base+"/students?focus="+studentId+"&view=tracking";
  await page.goto(detail,{waitUntil:"domcontentloaded"});
  const section=page.getByRole("region",{name:"Progress tracking"});
  const drawer=page.getByRole("dialog");
  const save=async ()=>{
    const response=page.waitForResponse(result=>result.url()===base+"/api/student-progress"&&result.request().method()==="POST");
    await drawer.getByRole("button",{name:"Save",exact:true}).click();
    const answer=await response;
    assert.equal(answer.status(),200,JSON.stringify(await answer.json()));
    await drawer.waitFor({state:"hidden"});
  };
  const choose = async (label, text) => {
    await drawer.getByRole("button", { name: label, exact: true }).click();
    await drawer.getByRole("option").filter({ hasText: text }).click();
  };
  const chooseEnrollment = id => choose("Program enrollment", (id===fixture.enrollment ? "Synthetic Foundation " : "Synthetic Destination ") + key);
  const chooseApplication = id => choose("School application", "QA-"+key+(id===appA?"-A":"-B"));
  const read=async()=>{
    const result=await page.request.get(base+"/api/student-progress?studentId="+studentId);
    assert.equal(result.status(),200);
    return (await result.json()).items;
  };
  assert.equal((await read()).length,0,"offer alone creates no progress fact");
  await section.getByRole("button",{name:"Track a visa attempt"}).click();
  try{
    await chooseEnrollment(fixture.enrollment);
  }catch(error){
    await page.screenshot({path:path.join(output,"progress-editor-failure.png"),animations:"disabled"});
    const options=await page.request.get(base+"/api/student-progress?resource=enrollments&studentId="+studentId);
    const answer=await options.json();
    throw new Error("Editor enrollment selection failed. Options response "+options.status()+" "+(answer.code??answer.items?.length)
      +". Dialog count "+await drawer.count()+". "+error.message,{cause:error});
  }
  await chooseApplication(appA);
  await drawer.getByLabel("Visa requirement").selectOption("REQUIRED");
  await choose("Visa result milestone", "· 1");
  await drawer.getByLabel("Country or region").fill("Fictional destination");
  await drawer.getByLabel("Confirm the linked visa result").check();
  await drawer.getByLabel("Confirmation reference",{exact:true}).fill("QA-VISA-"+key);
  await save();
  assert.equal((await read()).find(row=>row.kind==="VISA")?.progress_status,"APPROVED");

  const entry=async (enrollment,application,date,hasPolicy)=>{
    await section.getByRole("button",{name:"Track school entry"}).click();
    await chooseEnrollment(enrollment);
    await chooseApplication(application);
    await drawer.getByRole("combobox",{name:/^Status/}).selectOption("CONFIRMED");
    await drawer.getByLabel("Actual entry",{exact:true}).fill(date);
    await drawer.getByLabel("Confirm actual entry").check();
    await drawer.getByLabel("Confirmation reference",{exact:true}).fill("QA-ENTRY-"+key);
    if(hasPolicy){
      const enabled=drawer.getByLabel("Start transfer tracking under this program policy");
      await enabled.waitFor();
      assert.equal(await enabled.isChecked(),true);
    }
    await save();
  };
  await entry(fixture.enrollment,appA,"2024-02-29",true);
  await entry(fixture.destinationEnrollment,appB,"2026-11-15",false);
  const rows=await read();
  const plan=rows.find(row=>row.kind==="TRANSFER");
  const destination=rows.find(row=>row.kind==="MATRICULATION"&&row.enrollment_id===fixture.destinationEnrollment);
  assert.equal(plan.expected_transfer_on,"2026-02-28");
  assert.equal(plan.progress_status,"NOT_STARTED");
  assert.equal(destination.actual_on,"2026-11-15");
  const planCard=section.locator("article").filter({has:page.getByTestId("tracking-expected-transfer")});
  await planCard.getByRole("button",{name:"Edit",exact:true}).click();
  await chooseApplication(appB);
  await choose("Confirmed entry at the new school", "Fictional Harbor College "+key);
  await drawer.getByLabel("Actual transfer date").fill("2026-11-14");
  await save();
  await page.reload({waitUntil:"domcontentloaded"});
  await section.getByText("Transfer complete",{exact:true}).waitFor();
  assert.equal((await read()).find(row=>row.id===plan.id).destination_actual_on,"2026-11-15");
  const overview="after-progress-tracking-1366.png";
  await page.screenshot({path:path.join(output,overview),animations:"disabled"});
  report.pages.push({label:"student-progress-save-reload",screenshot:overview,route:"/students",viewport:{width:1366,height:900}});

  await page.goto(base+"/students?view=tracking",{waitUntil:"domcontentloaded"});
  await page.getByRole("textbox",{name:"Search",exact:true}).fill(key);
  await page.getByRole("button",{name:"Search",exact:true}).click();
  const link=page.locator('a[href*="trackingId='+plan.id+'"]');
  await link.waitFor();
  const queue="after-progress-queue-1366.png";
  await page.screenshot({path:path.join(output,queue),animations:"disabled"});
  report.pages.push({label:"student-progress-queue-and-row-link",screenshot:queue,route:"/students?view=tracking",viewport:{width:1366,height:900}});
  await link.click();
  await section.getByText("Transfer complete",{exact:true}).waitFor();
}

module.exports = async ({browser,base,output,report,createIdentity}) => {
  const baseline = process.env.QA_STUDENT_PROGRESS_BASELINE === "1";
  const adminUrl = new URL(process.env.DATABASE_ADMIN_URL);
  assert.equal(adminUrl.hostname,"127.0.0.1");
  assert.match(adminUrl.pathname,/^\/lumina_student_progress_qa(?:_final|_try[0-9]+)?$/);
  assert.ok(["127.0.0.1","localhost"].includes(new URL(base).hostname));
  const admin = new Client({connectionString:adminUrl.href});
  const ws = process.env.CRM_WORKSPACE_ID;
  const cleanup = [];
  await admin.connect();
  try {
    const jobs = [];
    for (const locale of ["en","zh-CN"]) {
      const id = await createIdentity("SUPER_ADMIN",locale==="en"?"progress-en":"progress-zh");
      const account={id:id.id};
      cleanup.push(account);
      await admin.query("insert into public.user_preferences(user_id,workspace_id,locale) values($1,$2,$3) on conflict(user_id) do update set locale=excluded.locale",[id.id,ws,locale]);
      const key = randomUUID().slice(0,7);
      const studentId = await studentFixture(admin,ws,id.id,key);
      account.student=studentId;
      for (const width of [1366,768,390]) jobs.push({id,locale,key,studentId,width});
    }
    const results=await Promise.allSettled(jobs.map(async ({id,locale,key,studentId,width}) => {
      const context = await browser.newContext({locale,viewport:{width,height:900}});
      await context.addCookies([
        {name:"crm_session",value:id.token.access_token,url:base,httpOnly:true,sameSite:"Lax"},
        {name:"crm_csrf",value:id.token.csrf_token,url:base,sameSite:"Lax"},
        {name:"lumina-locale",value:locale,url:base,sameSite:"Lax"},
      ]);
      try {
        const page=await context.newPage();
        page.setDefaultTimeout(6500);
        assert.equal((await page.goto(base+"/progression",{waitUntil:"domcontentloaded"})).status(),200);
        await page.waitForLoadState("load");
        const correction=page.locator(".academic-correction");
        const names=messages[locale];
        const selector=correction.locator(".select-trigger");
        const edit=correction.getByRole("button",{name:names.edit,exact:true});
        const clear=correction.getByRole("button",{name:names.clear});
        const geometry=async (state,screenshot=false)=>{
          const [selected,editing,clearing]=await Promise.all([selector.boundingBox(),edit.boundingBox(),clear.boundingBox()]);
          assert.ok(selected&&editing&&clearing,"all three controls render");
          const top=[distance(selected.y,editing.y),distance(selected.y,clearing.y)];
          const bottom=[distance(selected.y+selected.height,editing.y+editing.height),distance(selected.y+selected.height,clearing.y+clearing.height)];
          for(const box of [selected,editing,clearing])assert.ok(box.x>=0&&box.x+box.width<=width+1,"control fits viewport");
          assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1),"page fits viewport");
          if(!baseline){
            if(width>=768) assert.ok([...top,...bottom].every(error=>error<=2),JSON.stringify({locale,width,state,top,bottom}));
            else {
              assert.ok(editing.y>=selected.y+selected.height);
              assert.ok(distance(editing.y,clearing.y)<=2);
            }
            assert.ok(distance(selected.height,editing.height)<=2&&distance(selected.height,clearing.height)<=2);
          }
          const file=screenshot ? (baseline?"before":"after")+"-"+locale+"-"+width+"-"+state+".png" : undefined;
          if(file) await correction.screenshot({path:path.join(output,file),animations:"disabled"});
          report.pages.push({label:"academic-correction-"+state,width,locale,selector:selected,edit:editing,clear:clearing,topDelta:top,bottomDelta:bottom,screenshot:file});
        };
        await selector.waitFor();
        assert.equal(await edit.isDisabled(),true);
        assert.equal(await clear.isDisabled(),true);
        await geometry("empty",true);
        const select=async()=>{
          await selector.click();
          await correction.getByRole("combobox",{name:names.student,exact:true}).fill(key);
          await correction.getByRole("option").filter({hasText:key}).click();
        };
        if (!baseline) {
          let release;
          const gate = new Promise(resolve => { release = resolve; });
          let arrived;
          const entered = new Promise(resolve => { arrived = resolve; });
          const route = "**/api/education?resource=studentDetail&id="+studentId;
          // Delay one real response to measure the pending state without changing its body.
          await page.route(route,async request=>{ arrived();await gate;await request.continue(); },{times:1});
          await select();
          await entered;
          try { await geometry("loading"); } finally { release(); }
        } else await select();
        const preview=correction.locator(".workspace-placement-preview");
        await preview.waitFor();
        assert.equal(await preview.getByRole("link").getAttribute("href"),"/students?focus="+studentId);
        await geometry("selected",true);
        await clear.click();
        assert.equal(await preview.count(),0);
        if (!baseline) {
          // Inject only the error-path response. Normal selection and read-back use real APIs.
          await page.route("**/api/education?resource=studentDetail&id="+studentId,request=>request.fulfill({status:503,json:{code:"TEST_UNAVAILABLE"}}),{times:1});
          await select();
          await correction.getByRole("alert").waitFor();
          await geometry("error",true);
          await clear.click();
          assert.equal(await preview.count(),0);
        }
        if (!baseline&&width===1366&&locale==="en")await verifyTracking(page,base,id.token,admin,ws,id.id,studentId,key,output,report);
      } finally { await context.close(); }
    }));
    const failed=results.find(result=>result.status==="rejected");
    if(failed)throw failed.reason;
  } finally {
    try{
      for(const account of cleanup){
        try{
          await admin.query("begin");
          if(account.student){
            const person=(await admin.query("delete from public.students where id=$1 and workspace_id=$2 returning person_id",[account.student,ws])).rows[0]?.person_id;
            await admin.query("delete from public.contacts where id=$1 and workspace_id=$2",[person,ws]);
          }
          if(!baseline)await admin.query("delete from public.organizations where workspace_id=$1 and owner_id=$2",[ws,account.id]);
          await admin.query("delete from public.automation_events where workspace_id=$1 and actor_id=$2",[ws,account.id]);
          await admin.query("delete from public.mutation_receipts where workspace_id=$1 and created_by=$2",[ws,account.id]);
          await admin.query("update public.audit_events set actor_id=null where workspace_id=$1 and actor_id=$2",[ws,account.id]);
          await admin.query("delete from app_auth.accounts where id=$1",[account.id]);
          await admin.query("commit");
          report.identity.cleaned++;
        }catch(error){
          await admin.query("rollback");
          report.errors.push({kind:"cleanup",message:String(error.message).slice(0,260)});
        }
      }
    }finally{await admin.end();}
  }
};
