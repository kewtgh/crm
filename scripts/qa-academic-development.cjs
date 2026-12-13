/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { Client } = require("pg");

module.exports = async function academicDevelopment({browser,base,output,report,createIdentity}){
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
  const owner=await createIdentity("SUPER_ADMIN","academic");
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
  const geometry=async(target,label,locale)=>{
    const dimensions=await target.evaluate(()=>{
      const box=document.querySelector(".academic-development")?.getBoundingClientRect();
      const visible=[...document.querySelectorAll(".academic-development button, .academic-development a")].filter(e=>e.offsetWidth);
      return {width:innerWidth,documentWidth:document.documentElement.scrollWidth,sectionWidth:box?.width,
        clipped:visible.filter(e=>{const r=e.getBoundingClientRect();return r.left< -1||r.right>innerWidth+1||e.scrollWidth>r.width+2;}).map(e=>e.textContent),
        minHeight:Math.min(...visible.map(e=>e.getBoundingClientRect().height))};
    });
    console.log(label,JSON.stringify(dimensions));
    assert.ok(dimensions.documentWidth<=dimensions.width+1&&dimensions.sectionWidth>200);
    assert.deepEqual(dimensions.clipped,[]);
    assert.ok(dimensions.minHeight>=(dimensions.width===390?44:40));
    const screenshot=label+".png";
    await target.screenshot({path:path.join(output,screenshot),animations:"disabled"});
    report.pages.push({label,screenshot,locale,route:"/students",dimensions});
  };
  await client.connect();
  try{
    await client.query("insert into public.user_preferences(user_id,workspace_id,locale) values($1,$2,'en') on conflict(user_id) do update set locale=excluded.locale",[owner.id,workspace]);
    contact=await scalar("insert into public.contacts(workspace_id,owner_id,created_by,name_en,name_zh) values($1,$2,$2,$3,$4) returning id",[workspace,owner.id,"Fictional academic "+key,"合成学业 "+key]);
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
    for(let i=1;i<=12;i++){
      await client.query("select public.save_student_assessment($1,$2,null,$3,$4)",[student,randomUUID(),{
        kind:"PERIODIC",name:"Sample quiz "+i,edition:"Practice",dimension:"Sample writing",scale:"Letters",
        assessed_on:"2021-02-"+String(i).padStart(2,"0"),academic_year:"2020-2021",term:null,state:"REPORTED",source:"STUDENT",
        scores:[{label:"TOTAL",format:"GRADE",levels:["A","B"],value:"B",min:null,max:null}],notes:null,evidence:null,
        repeat_id:null,repeat_revision:null,placement_id:null,enrollment_id:null,change_reference:null,
      },randomUUID()]);
    }
    await client.query("commit");
    const context=await contextFor("en",1366,owner);
    page=await context.newPage();
    page.setDefaultTimeout(5500);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("response",r=>{if(r.url().includes("/api/academic-development")&&r.status()>=400)errors.push("Academic API "+r.status());});
    const route="/students?focus="+student;
    const api=async(resource,extra="")=>{
      const response=await context.request.get(base+"/api/academic-development?studentId="+student+"&resource="+resource+extra);
      assert.equal(response.status(),200);
      return response.json();
    };
    const button=(label,root=page)=>root.getByRole("button",{name:label,exact:true});
    const drawer=page.getByRole("dialog");
    const field=name=>drawer.locator('[name="'+name+'"]');
    const workspacePanel=page.locator(".academic-development");
    const save=async(endpoint="/api/academic-development")=>{
      const invalid=await drawer.locator("form").evaluate(f=>Array.from(f.elements).filter(e=>e.willValidate&&!e.validity.valid).map(e=>e.name));
      assert.deepEqual(invalid,[]);
      const post=page.waitForResponse(r=>r.url()===base+endpoint&&r.request().method()==="POST");
      await button("Save",drawer).click();
      const response=await post;
      const body=await response.json();
      assert.equal(response.status(),200,body.code);
      await drawer.waitFor({state:"hidden"});
      return body.item;
    };
    await page.goto(base+route,{waitUntil:"domcontentloaded"});
    await page.getByRole("link",{name:"View academic development"}).click();
    await button("Add assessment").click();
    await field("kind").selectOption("LANGUAGE");
    await field("name").fill("Sample Language");
    await field("edition").fill("Form One");
    await field("scale").fill("Ten points");
    await field("dimension").fill("Language");
    await field("assessed_on").fill("2019-10-01");
    await field("academic_year").selectOption("2019-2020");
    await button("School placement",drawer).click();
    await drawer.getByRole("option").filter({hasText:"Fictional science"}).click();
    await field("state").selectOption("CONFIRMED");
    await button("Add component",drawer).click();
    await drawer.locator('[name$="_label"]').fill("Listening");
    for(let i=0;i<2;i++){
      await drawer.locator('[name$="_min"]').nth(i).fill("0");
      await drawer.locator('[name$="_max"]').nth(i).fill("10");
      await drawer.locator('[name$="_value"]').nth(i).fill(i?"4":"0");
    }
    await field("source").selectOption("EXAM");
    await field("evidence").fill("FICT-REPORT-1");
    const first=await save();
    await page.reload({waitUntil:"domcontentloaded"});
    const firstRead=await api("assessments","&kind=LANGUAGE&year=2019-2020&from=2019-10-01&to=2019-10-01");
    assert.equal(firstRead.items[0].id,first.id);
    assert.equal(firstRead.items[0].scores[0].value,"0");
    assert.equal(firstRead.items[0].scores[1].value,"4");
    assert.equal(firstRead.items[0].enrollment_id,null);
    const filter=workspacePanel.locator(".academic-filters");
    await filter.locator("summary").click();
    await filter.locator("select[name=kind]").selectOption("LANGUAGE");
    await filter.locator("select[name=year]").selectOption("2019-2020");
    await filter.locator("input[name=from]").fill("2019-10-01");
    await filter.locator("input[name=to]").fill("2019-10-01");
    await button("School placement",filter).click();
    await filter.getByRole("option").filter({hasText:"Fictional science"}).click();
    await button("Apply filters",filter).click();
    await button("Record another sitting").waitFor();
    assert.equal(await workspacePanel.locator(".academic-row").count(),1);
    console.log("[QA] Historical language result saved with optional enrollment, zero and a component. Filtered by year, range and school.");
    await button("Goals and reviews").click();
    await button("Create goal").click();
    await field("title").fill("Sample language objective");
    await field("goal_type").selectOption("LANGUAGE");
    await field("goal_status").selectOption("ACTIVE");
    await field("target_on").fill("2030-04-02");
    await field("description").fill("Review weekly reading practice");
    await save("/api/student-success");
    await button("Link assessment").click();
    await button("Assessment",drawer).click();
    await button("Next page",drawer).click();
    await drawer.getByRole("option").filter({hasText:"Sample Language"}).waitFor();
    const search=drawer.getByRole("combobox",{name:"Assessment",exact:true});
    await search.fill("Sample Language");
    await page.waitForResponse(r=>new URL(r.url()).searchParams.get("q")==="Sample Language");
    await drawer.getByRole("option").filter({hasText:"Sample Language"}).click();
    await field("target_value").fill("8");
    await save();
    const linked=await api("goals");
    const wrongParent=await context.request.post(base+"/api/student-success/"+randomUUID(),{
      headers:{"x-csrf-token":owner.token.csrf_token,origin:base},
      data:{operation:"goal",input:{id:randomUUID(),expectedRevision:null,requestKey:randomUUID(),data:{
        case_id:caseId,goal_type:"LANGUAGE",title:"Wrong case",description:null,status:"ACTIVE",target_on:null,achieved_at:null,owner_id:owner.id,
      }}},
    });
    assert.equal(wrongParent.status(),400);
    assert.equal((await wrongParent.json()).code,"SUCCESS_INPUT_INVALID");
    assert.equal(linked.items[0].gap,"8");
    assert.equal(linked.items[0].target_on,"2030-04-02");
    console.log("[QA] Real Success goal, plan, second-page and searched baseline linked.");
    await button("Assessments").click();
    await filter.locator("summary").click();
    await filter.locator("select[name=kind]").selectOption("LANGUAGE");
    await button("Apply filters",filter).click();
    await button("Record another sitting").click();
    await field("assessed_on").fill("2023-04-10");
    await field("state").selectOption("CONFIRMED");
    await drawer.locator('[name$="_value"]').first().fill("6");
    await drawer.locator('[name$="_value"]').last().fill("5");
    await field("source").selectOption("EXAM");
    await field("evidence").fill("FICT-REPORT-2");
    const next=await save();
    await button("Correct or confirm").first().click();
    await drawer.locator('[name$="_value"]').first().fill("7.5");
    await field("change_reference").fill("FICT-REVIEW-1");
    await drawer.getByRole("checkbox").check();
    await save();
    await workspacePanel.getByText("Revision history · 2").click();
    await drawer.getByText("FICT-REVIEW-1").waitFor();
    await page.keyboard.press("Escape");
    await button("Compare results").first().click();
    await drawer.locator("tbody tr").first().getByText("7.5").first().waitFor();
    assert.equal(await drawer.locator("tbody tr").count(),2);
    await page.keyboard.press("Escape");
    await button("Goals and reviews").click();
    const goal=workspacePanel.locator(".academic-row").filter({hasText:"Sample language objective"});
    await goal.getByText("0.5",{exact:true}).waitFor();
    assert.equal(await page.locator(".academic-highlights").count(),1);
    await page.locator(".academic-highlights").getByText("Sample Language · 7.5").waitFor();
    await goal.scrollIntoViewIfNeeded();
    await geometry(page,"academic-goal-en-1366","en");
    await button("Review progress",goal).click();
    await button("Assessment",drawer).click();
    await drawer.getByRole("option").filter({hasText:"Sample Language"}).first().click();
    await field("source").selectOption("TEACHER");
    await field("summary").fill("Fictional teacher report");
    await field("next_steps").fill("Schedule writing practice");
    await field("next_review_on").fill("2030-05-01");
    await drawer.getByRole("checkbox").check();
    await field("task_due_at").fill("2030-04-01T15:00");
    await save();
    await workspacePanel.getByText("Fictional teacher report").waitFor();
    const feedback=(await api("feedback")).items[0];
    assert.equal(feedback.source,"TEACHER");
    assert.equal(feedback.assessment_revision,2);
    assert.ok(feedback.task_id);
    assert.equal(await scalar("select count(*)::int id from public.reminders where source_type='TASK' and source_id=$1 and status='PENDING'",[feedback.task_id]),1);
    assert.equal(await scalar("select assessment_id id from public.student_learning_reviews where checkin_id=$1",[feedback.id]),next.id);
    await button("Goals and reviews").click();
    await button("Record Outcome",goal).click();
    await field("title").fill("Sample educational progress");
    await save("/api/student-success");
    await page.reload({waitUntil:"domcontentloaded"});
    const after=(await api("goals")).items[0];
    assert.equal(after.outcomes,1);assert.equal(after.status,"ACTIVE");assert.equal(after.next_review_on,"2030-05-01");
    await page.goto(base+route,{waitUntil:"domcontentloaded"});
    await page.locator(".academic-highlights").getByText("Sample Language · 7.5").waitFor();
    assert.deepEqual(errors,[]);
    console.log("[QA] Repeated exam, revision, trend, review, linked task and independent outcome read back.");
    const viewer=await createIdentity("CUSTOMER_SUCCESS_SPECIALIST","academic-reader");accounts.push(viewer.id);
    const mobile=await contextFor("zh-CN",390,viewer);
    const apiUrl=base+"/api/academic-development?studentId="+student+"&resource=assessments";
    assert.equal((await mobile.request.get(apiUrl)).status(),404);
    await client.query("insert into public.record_collaborators(workspace_id,resource_type,resource_id,user_id,access_level,granted_by) values($1,'CONTACT',$2,$3,'READ',$4)",[workspace,contact,viewer.id,owner.id]);
    const mobilePage=await mobile.newPage();
    mobilePage.setDefaultTimeout(5000);
    await mobilePage.goto(base+route+"&view=academic",{waitUntil:"domcontentloaded"});
    await mobilePage.locator(".academic-row").getByText("7.5",{exact:true}).waitFor();
    assert.equal(await button("新增测评",mobilePage).count(),0);
    await mobilePage.locator(".academic-row summary").first().click();
    await mobilePage.getByText("FICT-REPORT-2",{exact:true}).waitFor();
    await mobilePage.locator(".academic-development").scrollIntoViewIfNeeded();
    await geometry(mobilePage,"academic-reader-zh-390","zh-CN");
    await client.query("delete from public.record_collaborators where workspace_id=$1 and resource_id=$2 and user_id=$3",[workspace,contact,viewer.id]);
    assert.equal((await mobile.request.get(apiUrl)).status(),404);
    assert.equal((await api("assessments")).total,14);
    await page.setViewportSize({width:390,height:844});
    await page.goto(base+route+"&view=academic",{waitUntil:"domcontentloaded"});
    await button("Add assessment").click();
    assert.ok(await drawer.evaluate(node=>node.scrollWidth<=node.clientWidth+1&&node.getBoundingClientRect().right<=innerWidth+1));
    await page.keyboard.press("Escape");
    await geometry(page,"academic-staff-en-390","en");
    await client.query("update public.user_preferences set locale='zh-CN' where user_id=$1 and workspace_id=$2",[owner.id,workspace]);
    const zh=await contextFor("zh-CN",1366,owner);
    const zhPage=await zh.newPage();
    zhPage.setDefaultTimeout(5500);
    await zhPage.goto(base+route+"&view=academic",{waitUntil:"domcontentloaded"});
    await button("目标与复核",zhPage).click();
    await button("记录反馈",zhPage).click();
    const zhForm=zhPage.getByRole("dialog");
    await zhForm.locator("select[name=source]").selectOption("PARENT");
    await zhForm.locator("textarea[name=summary]").fill("虚构家长反馈记录");
    await zhForm.locator("button.primary-button").click();
    await zhPage.locator(".academic-row").getByText("虚构家长反馈记录").waitFor();
    await zhPage.reload({waitUntil:"domcontentloaded"});
    await button("学习反馈",zhPage).click();
    await zhPage.getByText("虚构家长反馈记录").waitFor();
    await geometry(zhPage,"academic-staff-zh-1366","zh-CN");
    assert.equal((await api("feedback")).items.some(r=>r.source==="PARENT"&&r.review_kind==="FEEDBACK"),true);
  }catch(error){
    if(page)await page.screenshot({path:path.join(output,"academic-debug.png"),animations:"disabled"}).catch(()=>{});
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
