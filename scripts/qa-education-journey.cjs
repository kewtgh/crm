/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { Client } = require("pg");

module.exports = async function educationJourney({browser,base,output,report,createIdentity}){
  const database=new URL(process.env.DATABASE_ADMIN_URL);
  assert.equal(database.hostname,"127.0.0.1");
  assert.match(database.pathname,/^\/lumina_student_progress_qa(?:_final)?$/);
  assert.ok(["localhost","127.0.0.1"].includes(new URL(base).hostname));
  for(const key of ["DATABASE_URL","SYSTEM_DATABASE_URL"]){
    const url=new URL(process.env[key]);
    assert.equal(url.host+url.pathname,database.host+database.pathname);
  }
  const client=new Client({connectionString:database.href});
  const workspace=process.env.CRM_WORKSPACE_ID;
  const owner=await createIdentity("SUPER_ADMIN","journey");
  const accounts=[owner.id],contexts=[];
  const key=randomUUID().slice(0,8);
  const scalar=async(sql,args)=>(await client.query(sql,args)).rows[0].id;
  const contextFor=async(locale,width,identity)=>{
    const context=await browser.newContext({locale,viewport:{width,height:900}});
    contexts.push(context);
    await context.addCookies([
      {name:"crm_session",value:identity.token.access_token,url:base,httpOnly:true},
      {name:"crm_csrf",value:identity.token.csrf_token,url:base},
      {name:"lumina-locale",value:locale,url:base},
    ]);
    return context;
  };
  let contact,student,program,page;
  await client.connect();
  try{
    await client.query("insert into public.user_preferences(user_id,workspace_id,locale) values($1,$2,'en') on conflict(user_id) do update set locale=excluded.locale",[owner.id,workspace]);
    contact=await scalar("insert into public.contacts(workspace_id,owner_id,created_by,name_en,name_zh) values($1,$2,$2,$3,$4) returning id",[workspace,owner.id,"Fictional journey "+key,"合成衔接 "+key]);
    student=await scalar("insert into public.students(workspace_id,person_id,owner_id,created_by,current_grade,academic_year) values($1,$2,$3,$3,'G11','2025-2026') returning id",[workspace,contact,owner.id]);
    const {seedProgressProgram}=await import("./test-student-progress-postgres.mjs");
    program=await seedProgressProgram(client,workspace,owner.id,student,key);
    await client.query(`insert into public.student_academic_records(workspace_id,student_id,school_id,grade,curriculum,academic_year,valid_from,status,created_by)
      values($1,$2,$3,'G7','Fictional science','2019-2020','2019-01-01','COMPLETED',$4),($1,$2,$5,'G7','Fictional music','2019-2020','2019-01-01','COMPLETED',$4)`,
      [workspace,student,program.origin,owner.id,program.target]);
    const caseId=randomUUID();
    await client.query("begin");
    await client.query("select set_config('app.user_id',$1,true), set_config('app.workspace_id',$2,true),set_config('app.aal','aal2',true)",[owner.id,workspace]);
    await client.query("set local role crm_app");
    await client.query("select public.save_student_success_case($1,null,$2,$3,'')",[caseId,{enrollment_id:program.enrollment,status:"ACTIVE",owner_id:owner.id,health_status:"UNKNOWN",next_review_on:null,success_summary:null,plan_summary:null},randomUUID()]);
    await client.query("select public.save_student_transfer_policy($1,null,$2)",[randomUUID(),{product_id:program.product,cohort_id:null,enabled:true,study_months:24,reminder_days:[180,90,30,0]}]);
    await client.query("commit");
    const context=await contextFor("en",1366,owner);
    page=await context.newPage();
    page.setDefaultTimeout(4800);
    const headers={origin:base,"x-csrf-token":owner.token.csrf_token,"content-type":"application/json"};
    const answer=async(response)=>{
      const body=await response.json();
      assert.equal(response.status(),200,body.code??"Unexpected HTTP status");
      return body;
    };
    const get=async route=>answer(await page.request.get(base+route));
    const progress="/api/student-progress";
    const read=async id=>{
      const result=await get(progress+"?studentId="+student+"&recordId="+id);
      assert.equal(result.total,1);
      assert.equal(result.items[0].id,id);
      return result.items[0];
    };
    const application=(id)=>"/applications?focus="+id;
    const tracking=(id)=>"/students?focus="+student+"&view=tracking&trackingId="+id;
    const link=(route)=>page.locator('a[href="'+route+'"]').first();
    const goto=async route=>page.goto(base+route,{waitUntil:"domcontentloaded"});
    const drawer=()=>page.getByRole("dialog").last();
    const button=(name,scope=drawer())=>scope.getByRole("button",{name,exact:true});
    const save=async(route=progress,method="POST")=>{
      const [response]=await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname===route&&r.request().method()===method),button("Save").click()]);
      return (await answer(response)).item;
    };
    const choose=async(label,text,search)=>{
      await button(label).click();
      if(search)await drawer().getByRole("combobox",{name:label,exact:true}).fill(search);
      await drawer().getByRole("option").filter({hasText:text}).click();
    };
    const capture=async(label,locale="en")=>{
      const dimensions=await page.evaluate(()=>({
        width:innerWidth,documentWidth:document.documentElement.scrollWidth,
        visibleDialogs:Array.from(document.querySelectorAll('[role="dialog"]:not([aria-hidden="true"])')).filter(el=>el.offsetWidth)
          .map(el=>({width:el.clientWidth,content:el.scrollWidth}))
      }));
      assert.ok(dimensions.documentWidth<=dimensions.width+1,label+" page overflow");
      for(const dialog of dimensions.visibleDialogs)assert.ok(dialog.content<=dialog.width+1,label+" dialog overflow");
      const screenshot=label+".png";
      await page.screenshot({path:path.join(output,screenshot),animations:"disabled"});
      report.pages.push({label,screenshot,locale,route:new URL(page.url()).pathname,dimensions});
    };
    const appA=randomUUID(),appB=randomUUID();
    for(const [id,enrollment,school,decision,number] of [
      [appA,program.enrollment,program.origin,"ADMITTED","FICT-A"],
      [appB,program.destinationEnrollment,program.target,"REJECTED","FICT-B"]
    ]){
      await answer(await page.request.post(base+"/api/applications",{headers,data:{
        id,expectedRevision:null,requestKey:randomUUID(),data:{
          enrollment_id:enrollment,target_organization_id:school,external_application_id:number,
          deadline_on:null,status:"DECIDED",decision,submitted_at:"2024-01-01T00:00:00Z",
          decision_at:"2024-01-02T00:00:00Z",withdrawn_at:null,owner_id:owner.id,
        }
      }}));
    }
    await client.query(`insert into public.student_applications
      (workspace_id,enrollment_id,target_organization_id,owner_id,created_by,external_application_id)
      select $1,$2,$3,$4,$4,'FICT-PAGE-'||n from generate_series(1,21) n`,
      [workspace,program.destinationEnrollment,program.target,owner.id]);
    const wrongScope=[];
    page.on("response",response=>{
      const url=new URL(response.url());
      if(url.pathname==="/api/admission-milestones"&&response.status()>=400)wrongScope.push(response.status());
    });
    await goto("/enrollments?focus="+program.enrollment);
    await link(application(appA)).click();
    const next=page.locator("section.journey-links");
    await button("Track a visa attempt",next).click();
    await drawer().getByLabel("Visa requirement").selectOption("REQUIRED");
    await drawer().locator('[name="country"]').fill("Fictional destination");
    const draft="Synthetic unsaved text";
    await drawer().locator('[name="note"]').fill(draft);
    const result=page.locator(".journey-node").nth(2);
    await button("Create milestone",result).click();
    assert.equal(await drawer().locator('[name="milestone_type"]').inputValue(),"VISA_RESULT");
    await drawer().locator('[name="milestone_status"]').selectOption("COMPLETED");
    await drawer().locator('[name="completed_at"]').fill("2024-01-11T10:00");
    await drawer().locator('[name="metadata_result"]').selectOption("REFUSED");
    await capture("journey-nested-result");
    const nodePath="/api/admission-milestones";
    const node=await save(nodePath);
    await result.locator('input[name="resultRevision"][value="1"]').waitFor({state:"attached"});
    assert.equal(await drawer().locator('[name="note"]').inputValue(),draft);
    await button("Review or edit",result).click();
    await drawer().locator('[name="note"]').fill("Synthetic reference correction");
    await save(nodePath,"PATCH");
    await result.locator('input[name="resultRevision"][value="2"]').waitFor({state:"attached"});
    assert.equal(await drawer().locator('[name="note"]').inputValue(),draft);
    assert.equal(await drawer().locator('[name="country"]').inputValue(),"Fictional destination");
    await drawer().getByLabel("Confirm the linked visa result").check();
    await drawer().getByLabel("Confirmation reference",{exact:true}).fill("FICT-RESULT");
    const visa=await save();
    await link(tracking(visa.id)).waitFor();
    const attempt=await read(visa.id);
    assert.equal(attempt.result_id,node.id);
    assert.equal(attempt.progress_status,"REFUSED");
    assert.equal(attempt.note,draft);
    await page.getByText("Admission milestones",{exact:true}).first().click();
    await page.locator("summary").filter({hasText:"Linked visa attempts"}).click();
    await capture("journey-attempt-return");
    await link(tracking(visa.id)).click();
    await link(application(appA)).click();
    const confirmEntry=async day=>{
      await drawer().getByRole("combobox",{name:/^Status/}).selectOption("CONFIRMED");
      await drawer().getByLabel("Actual entry",{exact:true}).fill(day);
      await drawer().getByLabel("Confirm actual entry").check();
      await drawer().getByLabel("Confirmation reference",{exact:true}).fill("FICT-ENTRY-"+day);
      await drawer().getByLabel("Start transfer tracking under this program policy").uncheck();
      return save();
    };
    await button("Track school entry",next).click();
    const entry=await confirmEntry("2024-02-29");
    await link(tracking(entry.id)).click();
    await link("/student-success?focus="+caseId).click();
    await drawer().getByText("Fictional journey "+key,{exact:true}).first().waitFor();
    assert.match(await drawer().innerText(),/Synthetic Foundation/);
    await capture("journey-support");
    await page.goBack({waitUntil:"domcontentloaded"});
    const records=page.locator(".student-progress-records");
    await button("Edit",records).click();
    await choose("Entry placement","Fictional science");
    await save();
    const placement=(await read(entry.id)).placement_id;
    assert.ok(placement);
    await link("/students?focus="+student+"&view=academic&placementId="+placement).click();
    await page.locator("#academic-"+placement+".journey-focus").waitFor();
    await capture("journey-linked-placement");
    await goto(tracking(entry.id));
    await button("Plan transfer from this entry",records).click();
    await drawer().getByText(/Product defaults/).waitFor();
    assert.equal(await drawer().locator('[name="study_months"]').inputValue(),"24");
    await button("School application").click();
    await button("Next page").click();
    const choice=drawer().getByRole("option").filter({hasText:"FICT-B"});
    await choice.waitFor();
    await capture("journey-application-page-two");
    const lookup=drawer().getByRole("combobox",{name:"School application",exact:true});
    await Promise.all([page.waitForResponse(r=>new URL(r.url()).searchParams.get("query")==="FICT-B"),lookup.fill("FICT-B")]);
    await choice.click();
    const plan=await save();
    assert.equal((await read(plan.id)).source_id,entry.id);
    await page.waitForURL(base+tracking(plan.id));
    await goto(tracking(entry.id));
    await link(tracking(plan.id)).waitFor();
    assert.equal(await button("Plan transfer from this entry",records).count(),0);
    await link(tracking(plan.id)).click();
    await button("Edit",records).click();
    await drawer().locator('[name="note"]').fill(draft);
    await button("Create target application").click();
    await choose("Enrollment","Synthetic Destination "+key);
    await choose("Target institution","Fictional Harbor College",key);
    await drawer().locator('[name="external_application_id"]').fill("FICT-C");
    const appC=await save("/api/applications");
    await button("Record destination entry").waitFor();
    assert.equal(await drawer().locator('[name="note"]').inputValue(),draft);
    assert.equal((await get("/api/applications?id="+appC.id)).item.enrollment_id,program.destinationEnrollment);
    await button("Record destination entry").click();
    const destination=await confirmEntry("2026-01-05");
    await drawer().getByText(/Save the transfer to confirm/).waitFor();
    assert.equal(await drawer().locator('[name="note"]').inputValue(),draft);
    assert.equal((await read(plan.id)).destination_id,null);
    await capture("journey-destination-confirm");
    await save();
    await link(application(appC.id)).waitFor();
    await page.reload({waitUntil:"domcontentloaded"});
    const completed=await read(plan.id);
    assert.equal(completed.progress_status,"COMPLETED");
    assert.equal(completed.departure_on,null);
    assert.equal(completed.source_id,entry.id);
    assert.equal(completed.destination_id,destination.id);
    assert.equal(completed.application_id,appC.id);
    assert.equal((await read(destination.id)).enrollment_id,program.destinationEnrollment);
    assert.equal((await read(entry.id)).placement_id,placement);
    assert.equal((await get("/api/applications?id="+appB)).item.decision,"REJECTED");
    await link(application(appC.id)).click();
    await link(tracking(plan.id)).waitFor();
    await link(tracking(destination.id)).waitFor();
    await capture("journey-cross-enrollment");
    await link(tracking(plan.id)).click();
    await link(tracking(destination.id)).click();
    await link(application(appC.id)).waitFor();
    await link("/student-success?enrollmentId="+program.destinationEnrollment).waitFor();
    assert.deepEqual(wrongScope,[]);
    await client.query("update public.user_preferences set locale='zh-CN' where user_id=$1 and workspace_id=$2",[owner.id,workspace]);
    page=await (await contextFor("zh-CN",390,owner)).newPage();
    page.setDefaultTimeout(4800);
    await goto(tracking(entry.id));
    await page.getByText("查看转学计划",{exact:true}).click();
    await link(application(appC.id)).waitFor();
    await capture("journey-transfer-mobile","zh-CN");
    await link(application(appC.id)).click();
    await link(tracking(plan.id)).waitFor();
    await capture("journey-return-mobile","zh-CN");
  }catch(error){
    if(page)await page.screenshot({path:path.join(output,"journey-debug.png"),animations:"disabled"}).catch(()=>{});
    await client.query("rollback");
    throw error;
  } finally {
    await Promise.all(contexts.map(context => context.close()));
    try {
      await client.query("begin");
      await client.query("delete from public.record_collaborators where workspace_id=$1 and granted_by=any($2::uuid[])", [workspace, accounts]);
      if (student) {
        await client.query("delete from public.students where workspace_id=$1 and id=$2", [workspace, student]);
        await client.query("delete from public.contacts where workspace_id=$1 and id=$2", [workspace, contact]);
      }
      if (program) {
        await client.query("delete from public.student_transfer_policies where product_id=$1",[program.product]);
        await client.query("delete from public.product_cohorts where workspace_id=$1 and product_id=$2", [workspace, program.product]);
        await client.query("delete from public.products where workspace_id=$1 and id=$2", [workspace, program.product]);
        await client.query("delete from public.organizations where workspace_id=$1 and id=any($2::uuid[])", [workspace, [program.origin, program.target]]);
      }
      await client.query("delete from public.automation_events where workspace_id=$1 and actor_id=any($2::uuid[])", [workspace, accounts]);
      await client.query("delete from public.mutation_receipts where workspace_id=$1 and created_by=any($2::uuid[])", [workspace, accounts]);
      await client.query("update public.audit_events set actor_id=null where workspace_id=$1 and actor_id=any($2::uuid[])", [workspace, accounts]);
      const removed = await client.query("delete from app_auth.accounts where id=any($1::uuid[])", [accounts]);
      assert.equal(removed.rowCount, accounts.length);
      await client.query("commit");
      report.identity.cleaned += removed.rowCount;
    } catch (error) {
      await client.query("rollback");
      report.errors.push({ kind: "cleanup", message: String(error.message).slice(0, 260) });
    } finally { await client.end(); }
  }
};
