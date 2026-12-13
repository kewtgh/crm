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


module.exports=async function studentAi({browser,base,output,report,createIdentity}){
  const {fixtureServer,seedStudent,configure,safeTestDatabase,routes}=await import("./student-ai-fixture.mjs");
  assert.ok(["localhost","127.0.0.1"].includes(new URL(base).hostname));
  const client=new Client({connectionString:safeTestDatabase()});
  const workspace=process.env.CRM_WORKSPACE_ID;
  await client.connect();
  const fixture=await fixtureServer();
  const contexts=[],accounts=[];
  let contact,student,program,page,provider,model;
  try{
    const owner=await createIdentity("SUPER_ADMIN","studentai");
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
    const drawer=()=>page.getByRole("dialog").last();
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
    assert.deepEqual((await json("GET",api+"?view=available&studentId="+student)).routes,[]);
    await navigate(admin.replace("/api",""));
    await page.getByRole("tab",{name:"Policies & Budgets"}).click();
    const panel=page.locator("section.ai-config-section").filter({has:page.locator("[name=studentProcessor]")});
    await panel.locator("[name=studentProcessor]").selectOption(provider);
    await panel.getByRole("button",{name:"Student",exact:true}).click();
    await panel.getByRole("combobox",{name:"Student",exact:true}).fill("Fictional Learner");
    await page.getByRole("option").filter({hasText:"Fictional Learner"}).click();
    const form=panel.locator("form");
    await form.locator("[name=basis]").selectOption("SERVICE");
    for(const k of ["approval","region","safeguards","deletion","through","retentionDays"])
      await form.locator("[name="+k+"]").fill(String(settings.grant[k]));
    for(const key of routes)await form.locator('[name=routes][value="'+key+'"]').check();
    await form.locator("[name=enabled]").check();
    await mutate(form.locator('button[type="submit"]'),admin);
    const permit=(await json("GET",admin+"?provider="+provider+"&student="+student)).permission;
    assert.equal(permit.version,1);
    assert.equal(permit.settings.routes.length,6);
    await capture("admin-approval");
    const {analyze,focus,visa}=await analyzeJourney({s,student,currentPage:()=>page,navigate,mutate,drawer,capture,api,client,owner,json,context});
    await client.query("update public.user_preferences set locale='zh-CN' where user_id=$1",[owner.id]);
    const mobile=await browserFor(browser,base,owner,"zh-CN");
    contexts.push(mobile.context);
    page=await mobile.context.newPage();
    page.setDefaultTimeout(6500);
    await page.setViewportSize({width:390,height:844});
    await navigate(focus+"&view=academic");
    const academic=await analyze("student.progress.review");
    await academic.root.getByText("建议行动",{exact:true}).first().waitFor();
    await capture("academic-mobile","zh-CN");
    const rejected=await mutate(academic.root.locator(".ai-draft-result > .ai-platform-actions button").last(),api,"PATCH");
    assert.equal(rejected.draft.decision,"REJECTED");
    assert.equal((await json("GET",api+"?requestKey="+academic.draft.requestKey)).drafts[0].output,null);
    await send({kind:"permission",studentId:student,providerId:provider,providerVersion:1,version:1,settings:{...settings.grant,enabled:false}});
    assert.equal((await json("GET",api+"?requestKey="+visa.draft.requestKey)).drafts[0].output,null);
    await page.reload();
    await page.getByText(/暂无获准的 AI 分析/).first().waitFor();
    console.log("PASS approval, six HTTPS routes, 360, goal evidence, edited task and readback, action center, mobile feedback and revocation");
  }catch(error){
    if(page)await page.screenshot({path:path.join(output,"student-ai-debug.png"),animations:"disabled"}).catch(()=>{});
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
      if (student) {
        await client.query("delete from public.students where workspace_id=$1 and id=$2", [workspace, student]);
        await client.query("delete from public.contacts where workspace_id=$1 and id=$2", [workspace, contact]);
      }
      await client.query("delete from public.crm_tasks where created_by=any($1::uuid[])",[accounts]);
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


async function analyzeJourney({s,student,currentPage,navigate,mutate,drawer,capture,api,client,owner,json,context}){
    const page=currentPage();
    const focus="/students?focus="+student;
    const generated=new Set();
    const analyze=async(key,scope=currentPage(),lazy=false)=>{
      if(lazy)await scope.locator("details.student-ai-tools > summary").first().click();
      const root=scope.locator('[data-ai-route="'+key+'"]').first();
      await root.locator(":scope > summary").click();
      const {draft}=await mutate(root.locator(".ai-assist-content > .ai-platform-actions button").first(),api);
      assert.equal(draft.state,"SUCCEEDED",key+" "+draft.failure);
      assert.equal(draft.student.studentId,student);
      await root.locator(".student-ai-fact").first().waitFor();
      assert.doesNotMatch(await root.innerText(),/studentAi\.|aiPlatform\.|Fictional Learner|learner@example|Private fixture/);
      console.log('Verified analysis',key);
      generated.add(draft.route);
      return {root,draft};
    };
    await navigate(focus);
    const {root,draft}=await analyze("student.summary");
    await capture("summary");
    await root.locator(".ai-draft-result > .ai-platform-actions button").nth(1).click();
    const edit=root.locator("fieldset select").first();
    // A parallel enrollment cannot receive this case's work.
    const evidence=draft.student.evidence.find(e=>e.kind==="GOAL"&&e.caseId===s.caseId);
    await edit.selectOption(evidence.key+".PRACTICE");
    const reviewed=await mutate(root.locator(".ai-draft-result > .ai-platform-actions button").first(),api,"PATCH");
    assert.equal(reviewed.draft.decision,"EDITED");
    assert.equal(reviewed.draft.output.steps[0].step,"PRACTICE");
    assert.equal((await client.query("select id from public.crm_tasks where created_by=$1 and title_en=$2",[owner.id,"Fictional AI review"])).rowCount,0);
    await root.getByRole("button",{name:"Draft task"}).click();
    const title=drawer().locator('[name="title"]');
    assert.ok(await title.inputValue());
    await title.fill("Fictional AI review");
    await drawer().locator("[name=dueAt]").fill("2030-05-21T10:00");
    await capture("reviewed-task");
    await mutate(drawer().locator("button[type=submit]"),"/api/student-service");
    await root.getByText(/Saved through the original/).waitFor();
    assert.equal((await client.query("select id from public.crm_tasks where created_by=$1 and title_en=$2",[owner.id,"Fictional AI review"])).rowCount,1);
    assert.equal((await json("GET",api+"?requestKey="+draft.requestKey)).drafts[0].output,null);
    await page.reload();
    const plan=await analyze("student.pathway.plan");
    await plan.root.getByText("Options to discuss").waitFor();
    await navigate("/student-success?focus="+s.caseId);
    const review=await analyze("student.progress.review");
    await page.reload();
    await review.root.locator(":scope > summary").click();
    await review.root.getByRole("button",{name:"Reopen latest analysis"}).click();
    await review.root.locator(".student-ai-fact").first().waitFor();
    assert.match(await review.root.innerText(),/1\.5/);
    await mutate(review.root.locator(".ai-draft-result > .ai-platform-actions button").first(),api,"PATCH");
    await review.root.getByText("Continue in the editor").waitFor();
    assert.equal(await review.root.getByRole("button",{name:"Draft task"}).count(),0);
    const brief=await json("GET","/api/student-service?resource=brief&caseId="+s.caseId);
    assert.ok(brief.work.some(w=>w.kind==="TASK"&&w.label==="Fictional AI review"));
    const link=review.root.locator('.student-ai-fact a[href*="work=GOAL"]').first();
    assert.equal(await link.getAttribute("target"),"_blank");
    await link.evaluate(el=>el.scrollIntoView({block:"center",behavior:"instant"}));
    console.log("Checking evidence navigation");
    const [source]=await Promise.all([context.waitForEvent("page",{timeout:8000}),link.click({timeout:4500})]);
    await source.getByText("Fictional speaking practice",{exact:true}).first().waitFor({timeout:6500});
    assert.equal(new URL(source.url()).searchParams.get("item"),s.goal);
    await source.close();
    console.log("Verified exact goal and original review");
    await review.root.getByText("Continue in the editor").waitFor();
    await navigate("/applications?focus="+s.application);
    const admission=await analyze("admission.review");
    assert.equal(admission.draft.student.evidence[0].href,"/applications?focus="+s.application);
    await navigate(focus+"&view=tracking&trackingId="+s.visa);
    const visa=await analyze("visa.review",page,true);
    assert.equal(visa.draft.student.evidence[0].href,focus+"&view=tracking&trackingId="+s.visa);
    await navigate(focus+"&view=tracking&trackingId="+s.transfer);
    const transfer=await analyze("student.transfer.plan",page,true);
    assert.match(await transfer.root.innerText(),/2026-02-28/);
    await capture("transfer");
    await navigate("/action-center?view=students&student="+student);
    const row=page.locator('[data-action*="/TRANSFER/"]').first();
    await analyze("student.transfer.plan",row,true);
    assert.equal(generated.size,6);
    return {analyze,focus,visa};
}
module.exports.analyzeJourney=analyzeJourney;
