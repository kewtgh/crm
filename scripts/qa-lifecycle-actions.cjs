/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { Client } = require("pg");

module.exports = async function lifecycleActions({browser,base,output,report,createIdentity}){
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
    contact=await scalar("insert into public.contacts(workspace_id,owner_id,created_by,name_en,name_zh) values($1,$2,$2,$3,$4) returning id",[workspace,owner.id,"Fictional action "+key,"合成衔接 "+key]);
    student=await scalar("insert into public.students(workspace_id,person_id,owner_id,created_by,current_grade,academic_year) values($1,$2,$3,$3,'G11','2025-2026') returning id",[workspace,contact,owner.id]);
    const {seedProgressProgram}=await import("./test-student-progress-postgres.mjs");
    program=await seedProgressProgram(client,workspace,owner.id,student,key);
    const caseId=randomUUID();
    await client.query("begin");
    await client.query("select set_config('app.user_id',$1,true), set_config('app.workspace_id',$2,true),set_config('app.aal','aal2',true)",[owner.id,workspace]);
    await client.query("set local role crm_app");
    await client.query("select public.save_student_success_case($1,null,$2,$3,'')",[caseId,{enrollment_id:program.enrollment,status:"ACTIVE",owner_id:owner.id,health_status:"UNKNOWN",next_review_on:"2024-12-31",success_summary:null,plan_summary:null},randomUUID()]);
    const goalId=randomUUID();
    await client.query("select public.save_student_success_goal($1,null,$2,$3)",[goalId,{case_id:caseId,title:"Synthetic speaking practice",description:"Short weekly sessions",goal_type:"LANGUAGE",owner_id:owner.id,target_on:"2024-09-01",status:"ACTIVE",achieved_at:null},randomUUID()]);
    await client.query("commit");
    const context=await contextFor("en",1366,owner);
    page=await context.newPage();
    page.setDefaultTimeout(5500);
    const drawer=()=>page.getByRole("dialog").last();
    const button=(name,scope=drawer())=>scope.getByRole("button",{name,exact:true});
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
    const route="/action-center?view=students&scope=mine&student="+student;
    const endpoint=base+"/api/action-center?resource=students&student="+student;
    const read=async()=>{
      const response=await context.request.get(endpoint);
      assert.equal(response.status(),200);
      return response.json();
    };
    const initial=await read();
    assert.equal(initial.total,2);
    const goal=()=>page.locator('[data-action*="/GOAL/"]');
    const service=()=>page.locator('[data-action*="/CASE/"]');
    const field=name=>drawer().locator('[name="'+name+'"]');
    const save=async(url="/api/student-service",label="Save")=>{
      const [response]=await Promise.all([page.waitForResponse(r=>r.url()===base+url&&r.request().method()==="POST"),button(label).click()]);
      const result=await response.json();
      assert.equal(response.status(),200,result.error?.code||result.code||"save action");
      return result.item;
    };
    await page.goto(base+"/action-center",{waitUntil:"domcontentloaded"});
    await page.getByRole("link",{name:"Student actions",exact:true}).click();
    await goal().waitFor();
    await page.getByRole("combobox",{name:"Due",exact:true}).selectOption("overdue");
    await page.waitForURL(/when=overdue/);
    await goal().getByText("Synthetic speaking practice",{exact:false}).waitFor();
    await capture("action-overdue");
    await button("Create task",goal()).click();
    await field("title").fill("Fictional follow-up "+key);
    await field("dueAt").fill("2030-05-21T10:00");
    await capture("action-create");
    const task=await save();
    const taskLink=()=>goal().getByRole("link",{name:"Fictional follow-up "+key});
    await taskLink().waitFor();
    const linked=(await read()).items.find(item=>item.source_id===goalId);
    assert.equal(linked.tasks[0].id,task.taskId);
    assert.equal(linked.task_count,1);
    assert.equal(linked.tasks[0].reminder,true);
    assert.equal((await read()).total,2);
    await taskLink().click();
    await page.waitForURL("**/tasks/"+task.taskId);
    await page.getByRole("link",{name:"Return to service case"}).waitFor();
    await page.goBack();
    await page.waitForURL(/when=overdue/);
    const [done]=await Promise.all([page.waitForResponse(r=>r.url().endsWith("/api/tasks/"+task.taskId)&&r.request().method()==="PATCH"),
      button("Complete",goal()).click()]);
    assert.equal(done.status(),200);
    await goal().getByText("Done",{exact:true}).waitFor();
    await page.reload();
    await goal().getByText("Work done · verify result").waitFor();
    assert.equal((await read()).openTasks,0);
    assert.equal(await scalar("select status id from public.student_success_goals where id=$1",[goalId]),"ACTIVE");
    await capture("task-complete-source-pending");
    await goal().getByRole("link",{name:"Open source"}).click();
    await button("Evaluate goal").click();
    await field("effectiveOn").fill("2024-09-02");
    await field("conclusion").selectOption("NOT_ACHIEVED");
    await field("reason").fill("Fictional speaking review");
    await field("nextSteps").fill("Continue practice");
    await save();
    await page.getByRole("dialog").nth(1).waitFor({state:"hidden"});
    assert.equal(await scalar("select status id from public.student_success_goals where id=$1",[goalId]),"NOT_ACHIEVED");
    await page.goBack();
    await service().waitFor();
    assert.match(page.url(),/when=overdue/);
    assert.equal(await goal().count(),0);
    const updated=await read();
    assert.equal(updated.total,1);
    assert.equal(updated.tasks,0);
    const compact=await context.request.get(base+"/api/education?resource=studentFollowups&id="+student);
    assert.deepEqual((await compact.json()).items.map(x=>x.action_id),updated.items.map(x=>x.action_id));
    await client.query("update public.user_preferences set locale='zh-CN' where user_id=$1",[owner.id]);
    const mobile=await contextFor("zh-CN",390,owner);
    page=await mobile.newPage();page.setDefaultTimeout(6000);await page.goto(base+route);
    await button("新建任务",service()).click();
    await field("title").fill("虚构复核 "+key);
    await field("dueAt").fill("2030-06-01T09:00");
    await capture("mobile-task","zh-CN");
    const caseTask=await save("/api/action-center","保存");
    await service().getByText("虚构复核 "+key).waitFor();
    await page.reload();
    await service().getByText("虚构复核 "+key).waitFor();
    assert.equal((await read()).items[0].tasks[0].id,caseTask.taskId);
    await service().scrollIntoViewIfNeeded();
    await capture("mobile-readback","zh-CN");
    const finance=await createIdentity("FINANCE_MANAGER","finance");
    accounts.push(finance.id);
    const restricted=await contextFor("en",1280,finance);
    assert.equal((await restricted.request.get(endpoint)).status(),403);
    await client.query("update public.contacts set archived_at=now() where id=$1",[contact]);
    assert.equal((await context.request.get(endpoint)).status(),404);
    const stale=await context.request.patch(base+"/api/tasks/"+caseTask.taskId,{headers:{"x-csrf-token":owner.token.csrf_token,origin:base},
      data:{requestKey:randomUUID(),operation:"complete",tasks:[{id:caseTask.taskId,expectedRevision:1}]}});
    assert.equal(stale.status(),400);
    assert.equal((await stale.json()).code,"TASK_COMPLETION_FORBIDDEN");
    assert.equal(await scalar("select status id from public.crm_tasks where id=$1",[caseTask.taskId]),"TODO");
    await client.query("update public.contacts set archived_at=null where id=$1",[contact]);
    assert.equal((await read()).openTasks,1);
    console.log("PASS student actions, real task creation and completion, manual evaluation, navigation, 360 parity, mobile readback, role and stale task isolation");
  }catch(error){
    if(page)await page.screenshot({path:path.join(output,"action-debug.png"),animations:"disabled"}).catch(()=>{});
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
