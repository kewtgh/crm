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


module.exports=async function continuity({browser,base,output,report,createIdentity}){
  const {randomUUID:id}=require("node:crypto");
  const {safeTestDatabase}=await import("./student-ai-fixture.mjs");
  assert.ok(["localhost","127.0.0.1"].includes(new URL(base).hostname));
  const client=new Client({connectionString:safeTestDatabase()});
  const ws=process.env.CRM_WORKSPACE_ID;
  await client.connect();
  const q=(sql,values)=>client.query(sql,values);
  const contexts=[],accounts=[],h=id(),p=id(),c=id(),s=id(),ct=id(),o=id(),ref="QC"+p.slice(0,8);
  let contract,page;
  try{
    const admin=await createIdentity("SUPER_ADMIN","continuity");
    accounts.push(admin.id);
    const intake=await createIdentity("OPERATIONS_SPECIALIST","intake");
    accounts.push(intake.id);
    const sales=await createIdentity("SALES_DIRECTOR","advisor");
    accounts.push(sales.id);
    const finance=await createIdentity("FINANCE_SPECIALIST","finance");
    accounts.push(finance.id);
    const u=admin.id,v=intake.id;
    await q("update user_profiles set display_name_en='Intake advisor',display_name_zh='招生顾问' where user_id=$1",[v]);
    await q("update user_profiles set display_name_en='Sales director',display_name_zh='销售负责人' where user_id=$1",[sales.id]);
    for(const [x,l] of [[u,"en"],[v,"zh-CN"],[sales.id,"en"],[finance.id,"en"]]){
      await q("insert into public.user_preferences(user_id,workspace_id,locale) values($1,$2,$3) on conflict(user_id) do update set locale=excluded.locale",[x,ws,l]);
    }
    await q("insert into households(id,workspace_id,name_en,name_zh,owner_id,created_by) values($1,$2,'Example family','虚构家庭',$3,$3)",[h,ws,u]);
    await q("insert into contacts(id,workspace_id,name_en,name_zh,owner_id,created_by) values($1,$2,'Example learner','虚构学生',$3,$3)",[ct,ws,v]);
    await q("insert into students(id,person_id,workspace_id,household_id,owner_id,created_by) values($1,$2,$3,$4,$5,$5)",[s,ct,ws,h,v]);
    await q("insert into products(id,workspace_id,code,name_en,name_zh,billing_unit,duration_en,duration_zh) values($1,$2,$3,'Learning project','学习项目','PROJECT','One','一')",[p,ws,ref]);
    await q("insert into product_cohorts(id,workspace_id,product_id,code,name_en,name_zh,status) values($1,$2,$3,$4,'Bridge term','衔接班','ACTIVE')",[c,ws,p,ref+"Z"]);
    await q("insert into opportunities(id,workspace_id,household_id,subject_type,pipeline_key,product_id,cohort_id,owner_id,created_by,title_en,title_zh,next_action_en,next_action_zh,expected_close_date) values($1,$2,$3,'HOUSEHOLD','HOUSEHOLD_DEFAULT',$4,$5,$6,$6,'Family opportunity','家庭商机','Call','联系',current_date+10)",[o,ws,h,p,c,u]);
    const {context,json}=await browserFor(browser,base,admin);contexts.push(context);
    const receiver=await browserFor(browser,base,intake,"zh-CN");contexts.push(receiver.context);
    page=await context.newPage();
    page.setDefaultTimeout(6000);
    const capture=async(label,locale="en")=>{
      const dimensions=await page.evaluate(()=>({width:innerWidth,content:document.documentElement.scrollWidth,
        drawers:Array.from(document.querySelectorAll('[role=dialog]')).filter(el=>el.offsetWidth).map(el=>[el.clientWidth,el.scrollWidth])}));
      assert.ok(dimensions.content<=dimensions.width+1,label+" overflow");
      for(const [width,content] of dimensions.drawers)assert.ok(content<=width+1);
      const screenshot=label+".png";
      await page.screenshot({path:path.join(output,screenshot),animations:"disabled"});
      report.pages.push({label,screenshot,locale,route:new URL(page.url()).pathname,dimensions});
    };
    const visit=route=>page.goto(base+route,{waitUntil:"domcontentloaded"});
    const btn=(name,where=page)=>where.getByRole("button",{name,exact:true});
    const post=async(control,route="/api/enrollments")=>{
      const [r]=await Promise.all([page.waitForResponse(r=>r.url()===base+route&&r.request().method()==="POST"),control.click()]);
      const body=await r.json();
      assert.ok(r.ok(),"Save "+r.status()+" "+(body.code??body.error?.code??""));
      return body;
    };
    await visit("/opportunities?focus="+o);
    await page.locator('a[href="/enrollments?opportunityId='+o+'"]').first().click();
    const dialog=page.getByRole("dialog");
    const select=async()=>{
      await btn("Create enrollment").click();
      await btn("Student",dialog).click();
      await dialog.getByRole("option",{name:/Example learner/}).first().click();
      assert.equal(await btn("Cohort",dialog).innerText(),"Bridge term");
      assert.match(await btn("Household context",dialog).innerText(),/Example family/);
    };
    await select();
    await capture("enrollment-prefill");
    const created=(await post(btn("Save",dialog))).item;
    assert.equal(created.opportunity_id,o);assert.equal(created.student_id,s);
    const list=await json("GET","/api/enrollments?opportunityId="+o);
    assert.equal(list.total,1);assert.equal(list.items[0].cohort_id,c);
    await receiver.json("GET","/api/enrollments?opportunityId="+o,undefined,403);
    await visit("/enrollments?opportunityId="+o);
    await select();
    await dialog.getByRole("link",{name:"Open existing enrollment"}).click();
    await page.locator(".enrollment-summary").waitFor();
    assert.equal(new URL(page.url()).searchParams.get("focus"),created.id);
    console.log("PASS A opportunity navigation, fixed context, create and exact duplicate readback");
    const cohorts=(await q(`insert into product_cohorts(workspace_id,product_id,code,name_en,name_zh,status)
      select $1,$2,$3::text||lpad(i::text,2,'0'),'Repeat term','同名班','ACTIVE' from generate_series(1,21) i returning id,code`,[ws,p,ref])).rows;
    for(const co of cohorts.slice(0,20)){
      await q("insert into student_enrollments(workspace_id,student_id,cohort_id,household_id,owner_id,status,created_by) values($1,$2,$3,$4,$5,'INTERESTED',$5)",[ws,s,co.id,h,u]);
    }
    await q("begin");
    await q("select set_config('app.workspace_id',$1,true),set_config('app.user_id',$2,true),set_config('app.aal','aal2',true)",[ws,u]);
    await q("set local role crm_app");
    contract=(await q("select id from public.create_buyer_contract($1,null,$2,$3,'2027-01-01','2028-01-01','CNY',900)",[ref,h,p])).rows[0].id;
    await q("commit");
    await visit("/contracts?focus="+contract);
    await btn("Link enrollment").click();
    const form=page.locator("form").filter({has:page.locator(".multi-select")});
    await form.getByRole("combobox").click();
    await form.getByRole("option").filter({hasText:ref+"01"}).click();
    await form.locator(".multi-select-panel .page-actions button").last().click();
    await form.getByRole("option").filter({hasText:ref+"Z"}).click();
    assert.equal(await form.locator(".multi-selected li").count(),2);
    await form.getByRole("combobox").press("Escape");
    await capture("contract-page-two");
    await post(btn("Save",form),"/api/contracts/"+contract+"/enrollments");
    const links=await json("GET","/api/contracts/"+contract+"/enrollments");
    assert.equal(links.items.length,2);assert.ok(links.items.some(x=>x.enrollment_id===created.id));
    assert.equal((await q("select contract_value::int amount from contracts where id=$1",[contract])).rows[0].amount,900);
    console.log("PASS shared contract selection across 21 candidates and atomic save");

    const financial=await browserFor(browser,base,finance);contexts.push(financial.context);
    await financial.json("GET","/api/contracts/"+contract+"/enrollments",undefined,403);
    await financial.json("GET","/api/enrollments?studentId="+s,undefined,403);
    page=await financial.context.newPage();page.setDefaultTimeout(6000);
    await visit("/finance");
    await page.getByText(/Individual household, student/).waitFor();
    assert.equal(await btn("Student").count(),0);
    await capture("finance-scope");
    const advisor=await browserFor(browser,base,sales);contexts.push(advisor.context);
    page=await advisor.context.newPage();page.setDefaultTimeout(6000);
    const next=id();
    const body={id:next,expectedRevision:null,requestKey:id(),statusReason:"",data:{student_id:s,cohort_id:cohorts[20].id,household_id:h,opportunity_id:null,
      status:"INTERESTED",owner_id:v,sales_owner_id:sales.id,enrolled_at:null,completed_at:null,withdrawn_at:null,withdrawal_reason:""}};
    await advisor.json("POST","/api/enrollments",body,404);
    const share=level=>json("POST","/api/contacts/"+ct+"/access",{recipient:sales.id,level,requestKey:id()});
    await share("READ");
    await advisor.json("POST","/api/enrollments",body);
    await advisor.json("POST","/api/enrollments",body);
    await visit("/enrollments?focus="+next);
    await post(btn("Send to owner · Admissions preparation"));
    await page.getByText(/Awaiting receipt/).waitFor();
    await capture("handoff-sent");
    await share("REVOKE");
    await advisor.json("GET","/api/enrollments?resource=handoffs&id="+next,undefined,404);
    assert.equal((await receiver.json("GET","/api/enrollments?inbox=1")).total,1);
    await receiver.json("GET","/api/enrollments?resource=contracts&id="+next,undefined,403);
    page=await receiver.context.newPage();
    page.setDefaultTimeout(6000);
    await page.setViewportSize({width:375,height:812});
    await visit("/enrollments?inbox=1");
    await btn("详情",page.locator(".enrollment-records")).click();
    await btn("确认接收").waitFor();
    await btn("确认接收").scrollIntoViewIfNeeded();
    await capture("handoff-mobile","zh-CN");
    await post(btn("确认接收"));
    await page.getByText(/招生准备 · 已接收/).waitFor();
    assert.equal((await receiver.json("GET","/api/enrollments?inbox=1")).total,0);
    await visit("/enrollments?focus="+next);
    await page.getByText(/招生准备 · 已接收/).waitFor();
    assert.equal((await q("select owner_id from student_enrollments where id=$1",[next])).rows[0].owner_id,v);
    console.log("PASS G staff receipt, independent permissions, no automatic transfer, mobile reload");
  }catch(error){
    await q("rollback");
    throw error;
  }finally{
    await Promise.all(contexts.map(x=>x.close()));
    try{
      await q("begin");
      await q("delete from students where workspace_id=$1 and id=$2",[ws,s]);
      if(contract)await q("delete from contracts where workspace_id=$1 and id=$2",[ws,contract]);
      await q("delete from opportunities where workspace_id=$1 and id=$2",[ws,o]);
      await q("delete from product_cohorts where workspace_id=$1 and product_id=$2",[ws,p]);
      await q("delete from products where workspace_id=$1 and id=$2",[ws,p]);
      await q("delete from contacts where workspace_id=$1 and id=$2",[ws,ct]);
      await q("delete from households where workspace_id=$1 and id=$2",[ws,h]);
      await q("delete from automation_events where workspace_id=$1 and actor_id=any($2::uuid[])",[ws,accounts]);
      await q("delete from mutation_receipts where workspace_id=$1 and created_by=any($2::uuid[])",[ws,accounts]);
      await q("update audit_events set actor_id=null where workspace_id=$1 and actor_id=any($2::uuid[])",[ws,accounts]);
      await q("delete from record_collaborators where workspace_id=$1 and granted_by=any($2::uuid[])",[ws,accounts]);
      await q("delete from staff_business_profiles where workspace_id=$1 and member_id in(select id from sales_team_members where workspace_id=$1 and auth_user_id=any($2::uuid[]))",[ws,accounts]);
      await q("delete from sales_team_members where workspace_id=$1 and auth_user_id=any($2::uuid[])",[ws,accounts]);
      const removed=await q("delete from app_auth.accounts where id=any($1::uuid[])",[accounts]);
      assert.equal(removed.rowCount,accounts.length);
      await q("commit");
      report.identity.cleaned+=removed.rowCount;
    }catch(e){await q("rollback");report.errors.push({kind:"cleanup",message:String(e.message).slice(0,200)});}
    finally{await client.end();}
  }
};
