/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { Client } = require("pg");

module.exports = async function serviceContinuity({browser,base,output,report,createIdentity}){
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
  const owner=await createIdentity("SUPER_ADMIN","service");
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
    contact=await scalar("insert into public.contacts(workspace_id,owner_id,created_by,name_en,name_zh) values($1,$2,$2,$3,$4) returning id",[workspace,owner.id,"Fictional service "+key,"合成衔接 "+key]);
    student=await scalar("insert into public.students(workspace_id,person_id,owner_id,created_by,current_grade,academic_year) values($1,$2,$3,$3,'G11','2025-2026') returning id",[workspace,contact,owner.id]);
    const {seedProgressProgram}=await import("./test-student-progress-postgres.mjs");
    program=await seedProgressProgram(client,workspace,owner.id,student,key);
    await client.query(`insert into public.student_academic_records(workspace_id,student_id,school_id,grade,curriculum,academic_year,valid_from,status,created_by)
      values($1,$2,$3,'G7','Fictional science','2019-2020','2019-01-01','COMPLETED',$4),($1,$2,$5,'G7','Fictional music','2019-2020','2019-01-01','COMPLETED',$4)`,
      [workspace,student,program.origin,owner.id,program.target]);
    const receiver=await createIdentity("SUPER_ADMIN","receiver");
    accounts.push(receiver.id);
    await client.query("insert into public.user_preferences(user_id,workspace_id,locale) values($1,$2,'en') on conflict(user_id) do update set locale=excluded.locale",[receiver.id,workspace]);
    await client.query("update public.user_profiles set display_name_en='Fictional Reception',display_name_zh='虚构接收人' where user_id=$1",[receiver.id]);
    const caseId=randomUUID(),destination=randomUUID();
    await client.query("begin");
    await client.query("select set_config('app.user_id',$1,true), set_config('app.workspace_id',$2,true),set_config('app.aal','aal2',true)",[owner.id,workspace]);
    await client.query("set local role crm_app");
    await client.query("select public.save_student_success_case($1,null,$2,$3,'')",[caseId,{enrollment_id:program.enrollment,status:"ACTIVE",owner_id:owner.id,health_status:"UNKNOWN",next_review_on:null,success_summary:null,plan_summary:null},randomUUID()]);
    await client.query("select public.save_student_success_case($1,null,$2,$3,'')",[destination,{enrollment_id:program.destinationEnrollment,status:"ACTIVE",owner_id:owner.id,health_status:"UNKNOWN",next_review_on:null,success_summary:null,plan_summary:null},randomUUID()]);
    const goalId=randomUUID();
    await client.query("select public.save_student_success_goal($1,null,$2,$3)",[goalId,{case_id:caseId,title:"Synthetic speaking practice",description:"Short weekly sessions",goal_type:"LANGUAGE",owner_id:owner.id,target_on:"2026-09-01",status:"ACTIVE",achieved_at:null},randomUUID()]);
    await client.query("commit");
    const context=await contextFor("en",1366,owner);
    page=await context.newPage();
    page.setDefaultTimeout(5500);
    const route="/student-success?focus="+caseId;
    const drawer=()=>page.getByRole("dialog").last();
    const button=(name,scope=drawer())=>scope.getByRole("button",{name,exact:true});
    const tab=async name=>drawer().getByText(name,{exact:true}).first().click();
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
    await page.goto(base+route,{waitUntil:"domcontentloaded"});

    const field=name=>drawer().locator('[name="'+name+'"]');
    const read=async(ctx=context,resource="brief",parent=caseId)=>{
      const response=await ctx.request.get(base+"/api/student-service?caseId="+parent+"&resource="+resource);
      assert.equal(response.status(),200);
      return response.json();
    };
    const choose=async(label,text,search)=>{
      await button(label).click();
      if(search)await drawer().getByRole("combobox",{name:label,exact:true}).fill(search);
      await drawer().getByRole("option").filter({hasText:text}).first().click();
    };
    const save=async(label="Save")=>{
      const [response]=await Promise.all([page.waitForResponse(r=>r.url()===base+"/api/student-service"&&r.request().method()==="POST",{timeout:6000}),button(label).click()]);
      const result=await response.json();
      assert.equal(response.status(),200,result.code||result.error?.code||"save service");
      await page.getByRole("dialog").nth(1).waitFor({state:"hidden"});
      return result.item;
    };
    const notes=async(reason)=>{
      await field("reason").fill(reason);
      if(await field("nextSteps").count())await field("nextSteps").fill("Continue weekly practice");
    };
    const change=async status=>{
      await button("Review service status").click();
      await field("conclusion").selectOption(status);
      assert.equal(await field("reviewOn").inputValue(),"2030-01-02");
      for(const choice of await drawer().locator('select[name*=":"]').all())await choice.selectOption("KEEP");
      await notes("Fictional transition "+status);
      await save();
      await button("Review service status").waitFor();
    };
    assert.equal((await read()).goals[0].id,goalId);
    await drawer().getByText(/Synthetic speaking practice/).first().waitFor();
    await capture("service-overview");
    await tab("Goals");
    await button("Create follow-up task").click();
    await field("title").fill("Schedule speaking practice");
    await field("dueAt").fill("2030-05-21T10:00");
    const task=await save();
    assert.equal((await read()).work.find(x=>x.id===task.id).goal_id,goalId);
    await tab("Overview");
    await drawer().getByRole("link",{name:"Schedule speaking practice"}).click();
    await page.waitForURL("**/tasks/"+task.id);
    await page.getByRole("link",{name:"Return to service case"}).click();
    await drawer().getByRole("link",{name:"Schedule speaking practice"}).waitFor();
    await tab("Overview");
    await button("Check in and review").click();
    await field("source").selectOption("TEACHER");
    await field("summary").fill("Synthetic classroom practice observed");
    await field("occurredAt").fill("2024-03-09T10:00");
    await drawer().getByLabel("Assess health during this visit").check();
    await field("health").selectOption("ATTENTION");
    await field("rationale").fill("Review weekly delivery");
    await drawer().getByLabel("Change next review date").check();
    await field("reviewOn").fill("2030-01-02");
    await save();
    const after=await read();
    assert.equal(after.lastVisit.source,"TEACHER");
    assert.ok(after.healthAt);
    await tab("Goals");
    await button("Evaluate goal").click();
    await field("effectiveOn").fill("2024-03-10");
    await field("conclusion").selectOption("NOT_ACHIEVED");
    await notes("Not enough completed practice sessions");
    await save();
    assert.equal((await read()).goals[0].evaluation,"NOT_ACHIEVED");
    await tab("Overview");
    await change("PAUSED");
    await change("ACTIVE");
    await button("Prepare handover").click();
    await drawer().getByLabel("Hand over to another stage").check();
    await choose("Receiving case","Synthetic Destination");
    await choose("Recipient","Fictional Reception","Reception");
    await notes("Discuss next education stage");
    await capture("prepare-handover");
    const event=await save();
    assert.equal(event.destinationId,destination);
    const receiving=await contextFor("en",1280,receiver);
    page=await receiving.newPage();page.setDefaultTimeout(5500);
    await page.goto(base+"/student-success");
    const inbox=page.locator("section.detail-section").filter({hasText:"Pending handovers"});
    await inbox.getByRole("button").filter({hasText:key}).click();
    await button("Acknowledge receipt").click();
    await notes("Service context reviewed");
    await save();
    const history=await read(receiving,"history");
    assert.equal(history.items.find(x=>x.id===event.id).response,"ACCEPT");
    assert.equal((await read(receiving,"brief",destination)).goals.length,0);
    await button("Assign work").click();
    await choose("Recipient","Fictional Reception","Reception");
    await field("changeCaseOwner").check();
    await field("TASK:"+task.id).check();
    await notes("Confirmed responsibility change");
    await save();
    assert.equal(await scalar("select owner_id id from public.crm_tasks where id=$1",[task.id]),receiver.id);
    await change("COMPLETED");
    await page.reload();
    await button("View support record",page.locator(".success-work-row").filter({hasText:"Synthetic Foundation"})).click();
    await button("Review service status").waitFor();
    assert.equal(await button("Edit support record").count(),0);
    assert.equal(await scalar("select status id from public.student_success_cases where id=$1",[caseId]),"COMPLETED");
    assert.equal((await read()).outcomes.length,0);
    assert.equal(await scalar("select next_review_on::text id from public.student_success_cases where id=$1",[caseId]),"2030-01-02");
    await capture("service-closed");
    await client.query("update public.user_preferences set locale='zh-CN' where user_id=$1",[owner.id]);
    const mobile=await contextFor("zh-CN",390,owner);
    page=await mobile.newPage();page.setDefaultTimeout(5500);await page.goto(base+route);
    await button("服务状态复核").click();
    await field("conclusion").selectOption("ACTIVE");
    await field("TASK:"+task.id).selectOption("KEEP");
    await notes("Fictional reactivation");
    await capture("mobile-reopen","zh-CN");
    await save("保存");
    await button("回访与复核").waitFor();
    await button("查看服务记录").click();
    await drawer().getByText("Fictional reactivation",{exact:true}).first().waitFor();
    await drawer().getByText("Not enough completed practice sessions",{exact:true}).waitFor();
    await capture("mobile-history","zh-CN");
    assert.equal(await scalar("select status id from public.student_success_cases where id=$1",[caseId]),"ACTIVE");
    assert.equal(await scalar("select count(*)::int id from public.student_success_task_links where case_id=$1",[caseId]),1);
    const sales=await createIdentity("SALES_SPECIALIST","sales");
    accounts.push(sales.id);
    const finance=await createIdentity("FINANCE_MANAGER","finance");
    accounts.push(finance.id);
    const adviser=await createIdentity("ACADEMIC_SPECIALIST","adviser");
    accounts.push(adviser.id);
    const endpoint=base+"/api/student-service?resource=brief&caseId="+caseId;
    for(const [identity,code] of [[sales,404],[finance,403],[adviser,404]]){
      const restricted=await contextFor("en",1280,identity);
      assert.equal((await restricted.request.get(endpoint)).status(),code);
    }
    const post=data=>context.request.post(base+"/api/student-service",{data,headers:{"x-csrf-token":owner.token.csrf_token,origin:base}});
    const live=await read();
    const request={caseId,expectedRevision:live.revision,requestKey:randomUUID(),command:{
      kind:"HANDOVER",reason:"Fictional joint review",nextSteps:"Check support",recipientId:receiver.id}};
    const submitted=await post(request);
    assert.equal(submitted.status(),200);
    assert.deepEqual(await submitted.json(),await (await post(request)).json());
    assert.equal((await post({...request,requestKey:randomUUID(),expectedRevision:1})).status(),409);
    await client.query("update public.contacts set archived_at=now() where id=$1",[contact]);
    assert.equal((await context.request.get(endpoint)).status(),404);
    assert.equal((await post(request)).status(),403);
    await client.query("update public.contacts set archived_at=null where id=$1",[contact]);
    assert.equal((await read()).pending.length,1);
    console.log("PASS service case, goal, Task round trip, review, pause, handover, acknowledgement, assignment, closure and mobile resume");
  }catch(error){
    if(page)await page.screenshot({path:path.join(output,"service-debug.png"),animations:"disabled"}).catch(()=>{});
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
