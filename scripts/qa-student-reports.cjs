/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const path = require("node:path");
const {Client}=require("pg");

async function browserFor(browser, base, identity, locale = "en") {
  const context = await browser.newContext({ locale, viewport: { width: 1440, height: 900 } });
  await context.addCookies([
    { name: "crm_session", value: identity.token.access_token, url: base, httpOnly: true, sameSite: "Lax" },
    { name: "crm_csrf", value: identity.token.csrf_token, url: base, sameSite: "Lax" },
    { name: "lumina-locale", value: locale, url: base, sameSite: "Lax" },
  ]);
  const headers = { origin: base, "x-csrf-token": identity.token.csrf_token };
  const json = async (method, route, data, expected) => {
    const response = await context.request.fetch(base + route, { method, headers, data });
    const body = await response.json();
    assert.ok(expected ? response.status() === expected : response.ok(), `${method} ${route} ${response.status()} ${body.code ?? ""}`);
    return body;
  };
  return { context, json };
}


module.exports=async function studentReports({browser,base,output,report,createIdentity}){
  const {fixtureServer,seedStudent,configure,safeTestDatabase}=await import("./student-ai-fixture.mjs");
  assert.ok(["localhost","127.0.0.1"].includes(new URL(base).hostname));
  const client=new Client({connectionString:safeTestDatabase()});
  const workspace=process.env.CRM_WORKSPACE_ID;
  await client.connect();
  const fixture=await fixtureServer();
  const contexts=[],accounts=[];
  let contact,student,program,page,provider,model,recipient;
  try{
    const owner=await createIdentity("SUPER_ADMIN","reports");
    accounts.push(owner.id);
    await client.query("insert into public.user_preferences(user_id,workspace_id,locale) values($1,$2,'en') on conflict(user_id) do update set locale=excluded.locale",[owner.id,workspace]);
    const s=await seedStudent(client,workspace,owner.id);
    ({student,contact,program}=s);
    const {context,json}=await browserFor(browser,base,owner);
    contexts.push(context);
    const admin="/api/admin/ai",api="/api/ai-assist";
    const send=value=>json("POST",admin,value);
    const settings=await configure(send);
    ({model,provider}=settings);
    page=await context.newPage();
    page.setDefaultTimeout(6500);

    const capture=async(label,locale="en")=>{
      const screenshot=label+".png";
      const dimensions=await page.evaluate(()=>({width:innerWidth,content:document.documentElement.scrollWidth,
        drawers:Array.from(document.querySelectorAll('[role=dialog]')).filter(el=>el.offsetWidth).map(el=>[el.clientWidth,el.scrollWidth])}));
      if(dimensions.content>dimensions.width+1)console.log("OVERFLOW",dimensions,await page.evaluate(()=>Array.from(document.querySelectorAll("body *")).filter(el=>el.getBoundingClientRect().right>innerWidth+2).slice(0,7).map(x=>[x.className,x.clientWidth,x.scrollWidth])));
      assert.ok(dimensions.content<=dimensions.width+1);
      for(const [width,content] of dimensions.drawers)assert.ok(content<=width+1);
      await page.screenshot({path:path.join(output,screenshot),animations:"disabled"});
      report.pages.push({label,screenshot,locale,route:new URL(page.url()).pathname,dimensions});
    };
    const navigate=async url=>{await page.goto(base+url,{waitUntil:"domcontentloaded"});};
    const mutate=async(locator,path,method="POST")=>{
      const [response]=await Promise.all([page.waitForResponse(r=>r.url()===base+path&&r.request().method()===method),locator.click()]);
      const body=await response.json();
      assert.ok(response.ok(),method+" "+path+" "+response.status()+" "+(body.code??body.error?.code??""));
      return body;
    };

    const {guardian}=await import("./report-fixture.mjs");
    ({recipient}=await guardian(client,workspace,owner.id,student,true,false));
    const route="student.report.draft",endpoint="/api/student-reports";
    await send({kind:"route",route,version:0,settings:settings.settings});
    await send({kind:"permission",studentId:student,providerId:provider,providerVersion:1,version:0,
      settings:{...settings.grant,routes:[route],reportApproval:"FICT-REPORT"}});
    await publishJourney({page,mutate,navigate,capture,context,json,browser,contexts,base,api,endpoint,client,student,recipient,workspace,owner,report,output});
  }catch(error){
    await client.query("rollback");
    throw error;
  } finally {
    fixture.close();
    await Promise.all(contexts.map(context => context.close()));
    try {
      await client.query("begin");
      await client.query("delete from public.record_collaborators where workspace_id=$1 and granted_by=any($2::uuid[])", [workspace, accounts]);
      if(provider){
        await client.query("delete from public.ai_platform_runs where workspace_id=$1 and actor_id=any($2::uuid[])",[workspace,accounts]);
        await client.query("delete from public.ai_routes where workspace_id=$1 and settings->>'primaryModel'=$2",[workspace,model]);
        await client.query("delete from public.ai_model_registry where workspace_id=$1 and id=$2",[workspace,model]);
        await client.query("delete from public.ai_providers where workspace_id=$1 and id=$2",[workspace,provider]);
        await client.query("delete from public.ai_platform_policies where workspace_id=$1 and version=1",[workspace]);
      }
      if(recipient){
        await client.query("delete from public.leads where workspace_id=$1 and created_by=any($2::uuid[]) and buyer_contact_id=$3",[workspace,accounts,recipient]);
        await client.query("delete from public.student_guardian_relationships where workspace_id=$1 and student_id=$2 and guardian_contact_id=$3",[workspace,student,recipient]);
        await client.query("delete from public.contacts where workspace_id=$1 and id=$2",[workspace,recipient]);
      }
      if (student) {
        await client.query("delete from public.students where workspace_id=$1 and id=$2", [workspace, student]);
        await client.query("delete from public.contacts where workspace_id=$1 and id=$2", [workspace, contact]);
      }
      await client.query("delete from public.reminders where workspace_id=$1 and recipient_id=any($2::uuid[])",[workspace,accounts]);
      await client.query("delete from public.crm_tasks where workspace_id=$1 and created_by=any($2::uuid[])",[workspace,accounts]);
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


async function publishJourney({page,mutate,navigate,capture,context,json,browser,contexts,base,api,endpoint,
    client,student,recipient,workspace,owner,report,output,recipientName="合成监护人",reviewer}){
    const btn=(name,p=page)=>p.getByRole("button",{name,exact:true});
    const post=name=>mutate(btn(name),endpoint);
    await navigate("/students?focus="+student);
    await page.getByRole("link",{name:"Student reports",exact:true}).first().click();
    await page.getByRole("link",{name:"New report",exact:true}).click();
    const form=page.locator("form.report-flow").first();
    await form.getByLabel("Report language").selectOption("both");
    await form.locator("[name=from]").fill("2024-01-01");
    await form.locator("[name=through]").fill("2028-12-31");
    await form.locator("[name=caption]").fill("Development update");
    await page.locator(".report-evidence").first().waitFor();
    const options=page.locator(".report-evidence input");
    assert.ok(await options.count()>=5);
    for(const option of await options.all())await option.check();
    for(const key of ["DEVELOPMENT","LEARNING","PLAN","FAMILY"]){
      await form.locator("[name="+key+"zh]").fill("请核实语言学习计划。");
      await form.locator("[name="+key+"en]").fill("Please review our learning plan. <b>text</b>");
    }
    const first=await post("Save and preview");
    const paper=page.locator(".report-paper");
    await paper.getByText(/1\.5/).first().waitFor();
    assert.equal(await paper.locator("b").count(),0);
    assert.doesNotMatch(await paper.innerText(),/Private|Fictional/);
    await capture("staff-preview");
    console.log("PASS Student 360 to reviewed evidence, bilingual draft and escaped preview");
    await btn("Edit draft").click();
    const root=page.locator('[data-ai-route="student.report.draft"]');
    await root.locator("summary").click();
    const {draft}=await mutate(root.locator(".ai-assist-content > .ai-platform-actions button").first(),api);
    assert.equal(draft.state,"SUCCEEDED",draft.failure);
    await mutate(btn("Accept draft"),api,"PATCH");
    await btn("Use in editor").click();
    const suggested=form.locator("[name=PLANen]");
    assert.ok((await suggested.inputValue()).length>60);
    await suggested.fill("Confirm the assessment plan with the family.");
    await post("Save and preview");
    await paper.getByText(/Confirm the assessment/).waitFor();
    await post("Submit for review");
    const approver=reviewer?.page??page;
    if(reviewer)await approver.goto(page.url());
    const check=approver.locator("form").filter({hasText:"I checked the student"});
    await check.locator('input[type=checkbox]').check();
    if(reviewer){
      await reviewer.mutate(btn("Approve content",approver),endpoint);
      await page.reload();
    }else await post("Approve content");
    await btn("Authorized recipient").click();
    await page.getByRole("option").filter({hasText:recipientName}).first().click();
    await page.locator("[name=basis]").fill("TEST-001");
    await page.locator("[name=expires]").fill(new Date(Date.now()+86400000).toISOString().slice(0,10));
    await page.locator("form").filter({hasText:"I verified identity"}).locator("input[type=checkbox]").check();
    await post("Publish report");
    const url=await page.getByLabel("Report access link").inputValue();
    assert.ok(url.startsWith(base+"/portal/report#"));
    await btn("Hide link").click();
    console.log("PASS HTTPS drafting, adoption, human edit, review and named publication");
    const family=await browser.newContext({locale:"zh-CN",viewport:{width:375,height:812}});
    contexts.push(family);
    const reader=await family.newPage();
    reader.setDefaultTimeout(4600);
    const requests=[];reader.on("request",r=>requests.push(r.url()));
    await reader.goto(url,{waitUntil:"domcontentloaded"});
    const opened=async()=> (await client.query("select opened_at from public.report_grants where report_id=$1",[first.id])).rows[0].opened_at;
    assert.equal(await opened(),null);
    assert.equal(await reader.locator(".report-paper").count(),0);
    await btn("获取设备验证码",reader).click();
    const code=await reader.locator("output.report-code").innerText();
    assert.equal(new URL(reader.url()).hash,"");
    await btn("核验后打开报告",reader).click();
    await reader.getByText(/等待工作人员/).waitFor();
    assert.equal(await opened(),null);
    await page.locator("[name=method]").selectOption("IN_PERSON");
    await page.locator("[name=code]").fill(code);
    await post("Confirm identity and device");
    await btn("核验后打开报告",reader).click();
    const mobile=reader.locator(".report-paper");
    await mobile.getByText(/Confirm the assessment/).waitFor();
    assert.doesNotMatch(await mobile.innerText(),/Fictional|Private|[0-9a-f]{8}-[0-9a-f]{4}/);
    assert.equal(await mobile.locator("b").count(),0);
    assert.ok(await opened());
    assert.equal(await reader.getByRole("heading",{level:1}).count(),1);
    assert.ok(await reader.getByRole("heading",{level:2}).first().isVisible());
    assert.ok(await reader.locator(".report-paper li>span").evaluateAll(nodes=>nodes.every(n=>n.clientHeight<32)));
    assert.ok(await reader.evaluate(()=>document.documentElement.scrollWidth<=376&&localStorage.length===0));
    assert.ok(requests.every(u=>!u.includes(url.split("#")[1])));
    await reader.screenshot({path:path.join(output,"mobile.png"),fullPage:true});
    report.pages.push({label:"family",screenshot:"mobile.png",locale:"zh-CN",route:"/portal/report"});
    await reader.emulateMedia({media:"print"});
    assert.equal(await reader.locator("textarea").isVisible(),false);
    assert.ok(await mobile.isVisible());
    assert.ok((await reader.pdf({format:"A4"})).length>1000);
    await reader.emulateMedia({media:"screen"});
    await btn("确认已阅读",reader).click();
    await btn("已确认阅读",reader).waitFor();
    await reader.locator("[name=kind]").selectOption("CORRECTION");
    await reader.locator("textarea").fill("Please verify <b>exam</b> details.");
    await btn("提交反馈",reader).click();
    await reader.getByText(/反馈已收到/).waitFor();
    await page.reload();
    await page.getByText(/Please verify/).waitFor();
    assert.equal(await page.locator(".report-response b").count(),0);
    await page.locator("[name=due]").fill("2028-06-10T10:00");
    await post("Create my follow-up task");
    await page.getByRole("link",{name:"Open follow-up task"}).waitFor();
    const detail=await json("GET",endpoint+"?studentId="+student+"&report="+first.id);
    assert.ok(detail.ai_assisted&&detail.grants[0].acknowledged_at&&detail.feedback[0].task_id);
    assert.equal((await client.query("select related_id from public.crm_tasks where id=$1",[detail.feedback[0].task_id])).rows[0].related_id,student);
    const taskPage=await context.newPage();
    await taskPage.goto(base+"/tasks/"+detail.feedback[0].task_id);
    await taskPage.locator('a[href*="/student-reports?"][href*="'+first.id+'"]').first().waitFor({timeout:5500});
    await taskPage.close();
    await reader.locator("[name=kind]").selectOption("NEXT_STAGE");
    await reader.locator("textarea").fill("A private next phase request");
    await Promise.all([reader.waitForResponse(r=>r.request().method()==="POST"),btn("提交反馈",reader).click()]);
    await page.reload();
    await page.getByText("A private next phase request").waitFor();
    page.once("dialog",dialog=>dialog.accept());
    await post("Confirm inquiry and create lead");
    const link=page.getByRole("link",{name:"Open inquiry lead"});
    await link.waitFor();
    const lead=(await client.query("select * from public.leads where buyer_contact_id=$1 and workspace_id=$2 and created_by=$3",[recipient,workspace,owner.id])).rows;
    assert.equal(lead.length,1);assert.equal(lead[0].status,"NEW");
    assert.equal(lead[0].pool_visibility,"PRIVATE");assert.doesNotMatch(JSON.stringify(lead),/private next phase/);
    const back=page.url();
    await link.click();
    await page.waitForURL("**/leads?focus="+lead[0].id);
    await page.getByRole("dialog").first().waitFor();
    await page.goto(back);
    console.log("PASS guardian inquiry confirmation, private lead and exact lead detail");
    page.once("dialog",dialog=>dialog.accept());
    await post("Revoke access");
    await btn("打印",reader).click();
    await reader.getByText("本次访问已结束").waitFor();
    console.log("PASS private mobile opening, print, acknowledgement, feedback, CRM Task and revocation");
    return {leadId:lead[0].id,reportId:first.id,feedbackTask:detail.feedback[0].task_id};
}
module.exports.publishJourney=publishJourney;
