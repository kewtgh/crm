// Isolated PostgreSQL and application fixtures. Actions, HTTP calls and SQL checks retain distinct evidence.
import assert from "node:assert/strict";
import {randomUUID as id,randomBytes,createHash} from "node:crypto";
import {writeFileSync} from "node:fs";
import pg from "pg";
import {hash as argon} from "argon2";
import rt from "./lib/chromium-runtime-path.cjs";
import identity from "./lib/qa-identity.cjs";
import {isolatedDatabase, productionServer} from "./lib/synthetic-stack.mjs";
import {managementActions} from "./lib/browser-gate.mjs";

const passName=process.env.QA_OUTPUT_DIR;
assert.ok(passName && process.env.QA_RUN_PHASE==="management");
const runAt=new Date().toISOString();
const hash=s=>createHash("sha256").update(s).digest("hex");
const {env,run,dispose}=await isolatedDatabase();
const root=env.DATABASE_ADMIN_URL,base=env.APP_URL;
const db=new pg.Client({connectionString:root,statement_timeout:15000});
try{
 await db.connect();
 env.NODE_ENV="test";
 env.MIGRATION_DATABASE_URL=root;
 Object.assign(process.env,{DATABASE_SSL:"false",DATABASE_URL:env.DATABASE_URL,SYSTEM_DATABASE_URL:env.SYSTEM_DATABASE_URL,WORKER_DATABASE_URL:env.WORKER_DATABASE_URL});
 run(process.execPath,["scripts/db-bootstrap.mjs"]);
 run(process.execPath,["scripts/db-migrate.mjs"]);
 const ws=id(),other=id();
 for(const key of [ws,other])await db.query("insert into workspaces(id,name,slug) values($1,'Fictional Institute',$1::uuid::text)",[key]);
 const staff=async(role,workspaceId=ws)=>{
  const userId=id(),session=id(),token=randomBytes(32).toString("base64url"),csrf=randomBytes(32).toString("base64url"),name="staff-"+userId.slice(0,8);
  await db.query("insert into app_auth.accounts(id,email,username,must_change_password,email_confirmed_at) values($1,$2,$3,false,now())",[userId,userId+"@example.invalid",name]);
  await db.query("insert into public.user_profiles(user_id,username,display_name_zh,display_name_en) values($1,$2::text,$2,$2)",[userId,name]);
  await db.query("insert into public.workspace_memberships(workspace_id,user_id,role,must_change_password) values($1,$2,$3,false)",[workspaceId,userId,role]);
  await db.query("insert into app_auth.sessions(id,user_id,token_hash,csrf_hash,aal,password_version,idle_expires_at,absolute_expires_at) values($1,$2,$3,$4,'aal2',1,now()+interval '1 hour',now()+interval '1 hour')",[session,userId,hash(token),hash(csrf)]);
  return {id:session,authorization:{userId,workspaceId,role,aal:"aal2"},token,csrf,name};
 };
 const owner=await staff("SUPER_ADMIN"),admin=await staff("ADMIN"),reader=await staff("SALES_SPECIALIST");
 const {withAiActor}=await import('../lib/ai/repository.ts');
 const {seedEconomics,costFixture}=await import('./test-product-economics-fixture.mjs');
 const seed=await seedEconomics({db,ws,owner,reviewer:admin,staff});
 const {auditor,observer,entities:[A],product,cohort}=seed;
 const {a}=await costFixture({owner,seed});


 const otherProduct=(await db.query("insert into products(workspace_id,code,name_en,name_zh,billing_unit,duration_zh,duration_en,lifecycle_status,active) values($1,'COURSE','Field study','研学服务','PROJECT','一年','Year','DRAFT',false) returning id",[ws])).rows[0].id;
 const manager=await staff("OPERATIONS_MANAGER"),recorder=await staff("OPERATIONS_SPECIALIST"),noGrant=await staff("OPERATIONS_MANAGER"),finance=await staff("FINANCE_MANAGER");
 const {designer}=await import("./test-product-specifications.mjs");
 const spec=designer(owner,reader,admin);const version=await spec.publish(product);
 const grant=async(user,kind,plan=null,entity=null)=>(await db.query("insert into product_duties(workspace_id,user_id,kind,product_id,cohort_id,plan_id,entity_id,expires,approval_reference) values($1,$2,$3,$4,$5,$6,$7,now()+interval '1 day','SYN-01') returning id",[ws,user.authorization.userId,kind,product,cohort,plan,entity])).rows[0].id;
 await grant(manager,"PLAN");
 const {writeOperation}=await import("../lib/product-operations-repository.ts");
 const opsDraft=await writeOperation(manager,{op:"create",requestKey:id(),reason:"Authorization test",product,cohort,spec:version.id,title:"Fictional coaching",goal:"Support",requirements:"Verify",starts:seed.d("2026-07-01"),ends:seed.d("2026-12-31"),review:seed.d("2026-12-31")});
 const {privacyCase}=await import("./phase10-privacy.mjs");
 const artifact=await privacyCase({db,env:{...env,QA_PHASE10_BROWSER:"1"},ws,seed,owner,reviewer:await staff("SUPER_ADMIN"),run,other});
 const fileOwner=(await db.query("select created_by from generated_jobs where id=$1",[artifact.job])).rows[0];
 assert.equal(fileOwner.created_by,owner.authorization.userId);
 assert.ok(process.env.npm_execpath,"Start via npm run qa:chromium-1260");
 const schema="test_lumina_deployment_"+randomBytes(6).toString("hex");
 await db.query("create database "+schema);
 console.log(run(process.execPath,["--test","tests/deployment-schema-postgres.test.mjs"],{...env,
  DEPLOYMENT_TEST_DATABASE_URL:root.replace("lumina_research_test",schema)},45000));
 for(const staff of [owner,reader,admin,auditor,observer,manager,recorder,noGrant,finance]){
  await db.query("insert into app_auth.password_credentials(user_id,password_hash,parameters) values($1,$2,$3)",
   [staff.authorization.userId,await argon(randomBytes(32)),{algorithm:"argon2id"}]);
 }
 const stop=await productionServer(env);
 try{
  const browser=await rt.launchChromium1260(rt.chromium1260Path());
  try{
   const session=async(user,lang='zh-CN')=>{
    const ctx=await browser.newContext({viewport:{width:1600,height:1030}});
    await ctx.addCookies([{name:'crm_session',value:user.token,url:base,httpOnly:true},{name:'crm_csrf',value:user.csrf,url:base},{name:'lumina-locale',value:lang,url:base}]);return ctx;
   };
   const ctx=await session(owner),otherCtx=await session(auditor),deniedCtx=await session(reader);
   const p=await ctx.newPage(),r=await otherCtx.newPage();
   for(const tab of [p,r]){
    tab.setDefaultTimeout(11000);
    tab.on("pageerror",e=>console.log("error",e.message.slice(0,120)));
    tab.on("response",async res=>{if(res.url().includes("/api/product-economics")&&!res.ok())console.log("http",res.status(),(await res.text()).slice(0,140))});
   }
   try{
   const screenshot=async(tab,name,width)=>{
    await tab.setViewportSize({width,height:width>800?995:900});await tab.waitForTimeout(330);
    await tab.evaluate(()=>scrollTo(0,0));await tab.waitForTimeout(300);await tab.screenshot({path:name+'.png',fullPage:true});
    const extra=await tab.evaluate(()=>document.documentElement.scrollWidth-innerWidth);console.log(name,extra);
    assert.ok(extra<=1);
   };
   const screens=[
   ["finance","/finance",1440],["commission","/commissions?view=agreements",1280],["accrual","/commissions",1440],
   ["policies","/finance/revenue?entity="+A.entity,1440],["ops","/product-operations?focus="+opsDraft.id,1280],["design","/products?focus="+product+"&view=design&spec="+version.id,1440],
   ["planning","/product-strategy",1280],["pricing","/products?view=pricing",1280],["cost","/product-costs?entity="+A.entity,1440],["products","/products",1920],
   ["economics","/product-economics?entity="+A.entity+"&products="+product+"&currency=CNY&from="+seed.d("2026-07-01")+"&to="+seed.d("2026-12-31"),1280],
   ["privacy","/privacy-requests",1440],["exports","/reports/exports",1280],["contracts","/contracts",1440],
   ["performance","/products?view=performance",1024],["research","/customer-research",1440],["needs","/product-improvement",1440],["opportunities","/opportunities",1280],
   ["users","/admin/users",1440],["approvals","/admin/approvals",1280],["restore","/admin/recycle-bin",1024],["dashboard","/dashboard",1440],["action","/action-center",1024],
   ["communication","/messages",1920],["calendar","/calendar",1280],["mobile","/finance",390],["tablet","/commissions?view=agreements",768],["small-ops","/product-operations?focus="+opsDraft.id,390],
   ["english","/finance",1280,"en"],["en-channel","/commissions?view=agreements",1440,"en"]];
   const gallery=[],observed=[];
   const timings=async(tab,scope)=>{
    const series=await tab.evaluate(()=>[...performance.getEntriesByType("navigation"),...performance.getEntriesByType("resource").filter(r=>r.name.includes("/api/"))].map(r=>({path:new URL(r.name).pathname,ms:Math.round(r.duration),bytes:r.decodedBodySize,status:r.responseStatus})));
    observed.push({scope,series});writeFileSync(passName+"/timings.json",JSON.stringify(observed,null,2))
   };
   const eng=await session(owner,"en"),enpage=await eng.newPage();
   for(const [name,address,width,lang] of screens){if(name==='english'){const pref=await eng.request.patch(base+'/api/settings',{headers:{origin:base,'x-csrf-token':owner.csrf},data:{section:'locale',locale:'en'}});assert.ok(pref.ok());}
    const page=lang?enpage:p;
    await page.setViewportSize({width,height:970});
    const response=await page.goto(base+address);
    await page.waitForLoadState("networkidle");await page.waitForTimeout(380);
    const view=await page.locator("main").innerText({timeout:5000});
    const extra=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
    console.log(name,response.status(),extra,view.slice(0,46).replaceAll("\n"," "));
    assert.ok(response.ok() && extra<=1 && view.trim(),name);await timings(page,name);gallery.push({name,address,width,lang:lang||"zh-CN",status:response.status(),extra,view:view.slice(0,110)});
    await page.screenshot({path:passName+"/"+name+".png",fullPage:true});
   }
   if(gallery.length)writeFileSync(passName+"/gallery.json",JSON.stringify(gallery,null,2));
   if(gallery.length){const pref=await ctx.request.patch(base+'/api/settings',{headers:{origin:base,'x-csrf-token':owner.csrf},data:{section:'locale',locale:'zh-CN'}});assert.ok(pref.ok());}
   const failures=[],results=[];
   const check=async(label,cb)=>{
     try{await cb();results.push(label);console.log("PASS",label)}
     catch(e){failures.push(label);console.log("FAILED",label,e.message.slice(0,480),e.stack.split("\n").slice(-3));await p.screenshot({path:passName+"/failed-"+label+".png"}).catch(()=>{});}
     writeFileSync(passName+"/actions.json",JSON.stringify({results,failures},null,2))
   };
   const org=(await db.query("select id from organizations where name_en='school' and workspace_id=$1",[ws])).rows[0].id;
   const one=async(sql,args=[])=>withAiActor(owner,async c=>(await c.query(sql,args)).rows[0]);
   const nav=async(tab,url)=>{await tab.goto(base+url);await tab.waitForLoadState("networkidle")};
   const button=(tab,name)=>tab.getByRole('button',{name,exact:true}).first();
   const post=async(tab,url,trigger)=>{const [res]=await Promise.all([tab.waitForResponse(x=>x.request().method()==="POST"&&x.url().includes(url),{timeout:8200}),trigger()]);console.log(url,res.status());if(!res.ok())throw Error((await res.text()).slice(0,100));await tab.waitForTimeout(1200);};
   await check("nav",async()=>{
    await p.setViewportSize({width:1440,height:980});await nav(p,"/products");
    const collapse=p.locator("button.sidebar-collapse:visible");await collapse.click();
    assert.equal(await collapse.getAttribute("aria-pressed"),"true");await screenshot(p,passName+"/collapse",1440);
    await collapse.click();assert.equal(await collapse.getAttribute("aria-pressed"),"false");
    const search=p.locator(".global-search input:visible");await search.fill("产品运营");
    await p.locator("#global-search-results").getByText(/产品运营/).first().waitFor();
    await screenshot(p,passName+"/search",1440);await search.press("Escape");
    await p.setViewportSize({width:390,height:920});const menu=p.locator("button.mobile-menu:visible");
    await menu.click();await screenshot(p,passName+"/navigation",390);await p.keyboard.press("Escape");await p.waitForTimeout(300);
    assert.equal(await menu.getAttribute("aria-expanded"),"false");
   });
   await check("research",async()=>{
    await p.setViewportSize({width:1280,height:980});await nav(p,"/product-improvement");
    for(const view of ['matrix','board','categories','needs']){
     const link=p.locator('main a[href*="view='+view+'"]:visible').first();
     if(await link.count()) await link.click();else await nav(p,"/product-improvement?view="+view);
     await p.waitForLoadState("networkidle");await screenshot(p,passName+"/"+view,1280);assert.ok((await p.locator("main").innerText()).includes("客户洞察"));
    }
    await nav(p,"/customer-research");const project=p.getByRole('link',{name:'研究项目',exact:true}).first();if(await project.count()){await project.click();await p.waitForLoadState("networkidle");await screenshot(p,passName+"/projects",1280);}
   });
   await check("revenue",async()=>{
    await p.setViewportSize({width:1440,height:980});await nav(p,"/finance/revenue?entity="+A.entity+"&tab=services");await timings(p,"services");
    await screenshot(p,passName+"/services",1440);
    if(await button(p,"创建服务绑定").count()){
     await button(p,"创建服务绑定").click();await screenshot(p,passName+"/binding",1280);
     await p.keyboard.press("Escape");console.log("binding drawer checked without posting")
    }else console.log("Read only revenue role");
    await nav(p,"/finance/revenue?entity="+A.entity+"&tab=evidence");await screenshot(p,passName+"/evidence",1280);
    await nav(p,"/finance/revenue?entity="+A.entity+"&tab=configuration");await screenshot(p,passName+"/config",1440);
   });
   await check("strategy",async()=>{
    await nav(p,"/product-strategy");
    for(const view of ['portfolio','roadmap','concept']){
     const a=p.locator('main a[href="/product-strategy?kind='+view+'"]').first();
     await a.click();await p.waitForLoadState("networkidle");await screenshot(p,passName+"/"+view,1280);
     assert.equal(await a.getAttribute("aria-current"),"page");
     const text=await p.locator('main').innerText();
     assert.doesNotMatch(text,/无法加载|刷新重试/);
     console.log("view",view,text.slice(-90));
    }
   });
   await check("quote",async()=>{
    await one("select set_product_price($1,'CNY',100,current_date)",[product]);
    const q=(await one("select * from create_customer_quote(quote_no=>$1,target_organization=>$2,target_household=>null,target_opportunity=>null,target_product=>$3,target_bundle=>null,target_exchange_rate=>null,quote_currency=>'CNY',quote_subtotal=>1000,quote_discount=>0,valid_through=>current_date+30,p_request_key=>$4)",["Q-"+id(),org,product,id()])).id;
    await nav(p,"/finance");
    const filter=p.locator("details.finance-advanced>summary").first();
    await filter.click();await screenshot(p,passName+"/finance-filter",1440);await filter.click();
    await button(p,"版本与修订").click();
    const drawer=p.getByRole("dialog").last();
    await drawer.locator('[name=quantity]').fill("2");
    await drawer.locator('[name=subtotal]').fill("1250");
    await drawer.locator('[name=reason]').fill("Confirmed two packages");
    await screenshot(p,passName+"/revise",1440);
    await post(p,"/api/quote-revisions",()=>button(p,"保存新版本").click());
    const versions=(await db.query("select version,subtotal,line_items from quote_versions where quote_id=$1 order by version",[q])).rows;
    assert.deepEqual(versions.map(v=>[v.version,Number(v.subtotal),v.line_items[0].quantity]),[[1,1000,1],[2,1250,2]]);
    await p.reload();await p.waitForLoadState('networkidle');await button(p,"版本与修订").click();
    await screenshot(p,passName+"/readback",1280);await timings(p,"quote");
    assert.match(await p.getByRole("dialog").last().innerText(),/1250|1,250/);
    await p.keyboard.press("Escape");
    console.log("quote",q,versions.map(v=>[v.version,v.subtotal]));
   });
   await check("admin",async()=>{
    let a1=await writeOperation(admin,{op:"create",requestKey:id(),reason:"Admin review",product,spec:version.id,title:"Annual services",goal:"Support",requirements:"Verify",starts:seed.d("2026-07-01"),ends:seed.d("2026-12-31"),review:seed.d("2026-12-31")});
    const act=async(op,actor=admin,data={})=>a1=await writeOperation(actor,{op,id:a1.id,revision:a1.revision,requestKey:id(),reason:"Checked by management",...data});
    await act("add",admin,{category:"QUALITY",title:"Checklist",required:true,requirement:"Check",responsible:admin.authorization.userId,due:seed.d("2026-12-31")});
    await act("submit");await act("approve",owner);
    const ap=await (await session(admin)).newPage();ap.setDefaultTimeout(8500);
    try{
     await nav(ap,"/product-operations?focus="+a1.id);await button(ap,"创建修订草稿").click();
     const form=ap.locator("form").filter({has:ap.locator('[name=reason]')}).last();
     await form.locator(".select-trigger,[role=combobox]").first().click();
     await ap.locator('[role=option]').first().click();
     await form.locator('[name=title]').fill("Annual services II");await form.locator('[name=reason]').fill("Review for the new period");
     const marks=await form.locator("label.field:has(input[name=title]),label.field:has(input[name=reason])").evaluateAll(fields=>
      fields.map(field=>{
       const span=field.querySelector("span");
       return {required:field.querySelector("input").required,marks:((span.textContent+getComputedStyle(span,"::after").content).match(/\*/g)??[]).length};
      }));
     assert.deepEqual(marks,[{required:true,marks:1},{required:true,marks:1}]);
     await screenshot(ap,passName+"/admin-revision",1280);
     await post(ap,"/api/product-operations",()=>button(ap,"确认保存").click());
     const data=await db.query("select status,revision,previous_id from operating_plans where id=$1 or previous_id=$1 order by previous_id nulls first",[a1.id]);
     console.log("plans",data.rows);assert.deepEqual(data.rows.map(v=>v.status),["PREPARING","DRAFT"]);
     await screenshot(ap,passName+"/admin-successor",1280);
    }catch(e){await ap.screenshot({path:passName+'/admin-failure.png'});throw e}
   });
   await check("policy",async()=>{
    await nav(p,"/finance/revenue?entity="+A.entity);
    await p.locator("details.finance-advanced > summary").filter({hasText:"佣金归属政策与主体职责"}).click();await p.locator('[name=instrument]').waitFor();await p.locator('[name=operation]').selectOption("WITHDRAW");
    const pane=p.locator("details.finance-advanced");
    await pane.locator('[name=approval]').fill("SYNTHETIC-REVIEW-001");
    await pane.locator('[name=reviewer]').selectOption(admin.authorization.userId);
    const dates=pane.locator("[data-date-type=datetime-local]");
    await dates.nth(0).fill(seed.d("2026-01-01")+"T09:00");
    await dates.nth(1).fill(seed.d("2027-12-31")+"T12:00");
    await pane.locator('[type=checkbox]').check();
    assert.ok(await p.locator('[name=reviewer] option').count()>1);await screenshot(p,passName+"/mandate",1440);
    const policy="/api/revenue/economic-policy";
    await post(p,policy,()=>button(p,"预演配置").click());
    const status=async()=> (await db.query("select enabled from economic_mandates where workspace_id=$1 and entity_id=$2",[ws,A.entity])).rows[0].enabled;
    assert.ok(await status());
    await post(p,policy,()=>button(p,"预演成功，提交独立审核").click());
    assert.ok(await status());
    const ap=await (await session(admin)).newPage();ap.setDefaultTimeout(9000);
    await nav(ap,"/finance/revenue?entity="+A.entity);await ap.locator("details.finance-advanced > summary").filter({hasText:"佣金归属政策与主体职责"}).click();
    await button(ap,"批准并执行").waitFor();
    await screenshot(ap,passName+"/mandate-approval",1440);
    await post(ap,policy,()=>button(ap,"批准并执行").click());assert.equal(await status(),false);
    await screenshot(ap,passName+"/mandate-withdrawal",1440);
    await ap.close();
   });
   await check("commission",async()=>{
    await nav(p,"/commissions?view=agreements&organization="+org);
    await button(p,"创建协议草稿").click();
    const dlg=p.getByRole("dialog").last();
    await dlg.locator('[name=nameZh]').fill("合成比例协议");await dlg.locator('[name=nameEn]').fill("Synthetic agreement");
    const start=dlg.locator("input[data-date-type=date]").first();await start.fill(seed.d("2026-01-01"));await start.press("Tab");
    const basis=dlg.locator("select").filter({has:p.locator("option[value=PERCENT_OF_NET_COLLECTED]")}).first();
    await basis.selectOption("FIXED_PER_ENROLLMENT");
    const fixed=dlg.locator("input[data-money-input]").first();await fixed.fill("1500");await fixed.press("Tab");await fixed.scrollIntoViewIfNeeded();
    await screenshot(p,passName+"/fixed",1280);await basis.selectOption("PERCENT_OF_NET_COLLECTED");
    await dlg.locator("[name=percent-0]").fill("20");await dlg.getByText(/2000 CNY/).waitFor();
    await screenshot(p,passName+"/pct",1280);
    await post(p,"/api/channel-agreements",()=>dlg.locator('button.primary-button[type=submit]').last().click());
    const rate=(await db.query("select count(*)::int n from channel_commission_rules where workspace_id=$1 and rate_bps=2000",[ws])).rows[0].n;
    assert.ok(rate>=1);await p.reload();await p.waitForLoadState("networkidle");await p.getByText("合成比例协议",{exact:false}).first().waitFor();await screenshot(p,passName+"/agreement-readback",1440);
    await nav(p,"/commissions?view=accruals&organization="+org);await screenshot(p,passName+"/accrual-list",1440);
   });
   await check("links",async()=>{
    await nav(p,"/product-strategy");await nav(p,"/product-operations?focus="+opsDraft.id);
    await p.goBack();await p.waitForLoadState("networkidle");assert.match(p.url(),/product-strategy/);
    await p.reload();await p.waitForLoadState("networkidle");assert.match(await p.locator("main").innerText(),/战略/);
    await p.route("**/api/product-operations**",route=>route.abort());
    await nav(p,"/product-operations?focus="+opsDraft.id);await screenshot(p,passName+"/retry",1024);
    await p.unroute("**/api/product-operations**");await button(p,"重新加载").click();await p.getByText('Fictional coaching').first().waitFor();
   });
   await check("export",async()=>{
    const pending=await withAiActor(admin,async c=>(await c.query("select id from public.create_crm_export_approval('people','review-test','all','primary','asc','Staff synthetic review','CSV')")).rows[0].id);
    await nav(p,"/admin/approvals");
    await p.locator('[data-approval-id="'+pending+'"] button').last().click();
    const review=p.getByRole("dialog").last();
    await review.locator("textarea[name=comment]").fill("Checked applicant, filter and audience");
    await screenshot(p,passName+"/export-check",1280);
    await post(p,"/api/approvals",()=>review.locator("button.primary-button").last().click());
    const result=(await db.query("select status,decided_by from approval_requests where id=$1",[pending])).rows[0];
    assert.equal(result.status,"APPROVED");assert.equal(result.decided_by,owner.authorization.userId);
   });
   await check("delete",async()=>{
    await nav(p,"/products");
    await p.locator(".product-identity-button").filter({hasText:"研学服务"}).click();
    await p.locator(".detail-actions summary:visible").last().click();
    await p.locator('button.danger-menu-action[role=menuitem]:visible').last().click();
    await screenshot(p,passName+"/archive-check",1280);
    await post(p,"/api/products",()=>p.getByRole("button",{name:"删除",exact:true}).last().click());
    assert.ok((await db.query("select archived_at from products where id=$1",[otherProduct])).rows[0].archived_at);
    await nav(p,"/admin/recycle-bin");await p.getByText(/研学服务/).first().waitFor();
    await screenshot(p,passName+"/recycle",1280);
   });
   await check("contract",async()=>{
    const direct=await one("select id,created_by from public.create_buyer_contract($1,$2,null,$3,current_date,current_date+60,'CNY',500,1::smallint)",["V368-"+id(),org,product]);
    const api=base+"/api/product-specifications?kind=contract&subject="+direct.id;
    const eligible=async()=>{const response=await ctx.request.get(api);assert.ok(response.ok());return (await response.json()).items[0].editable};
    assert.equal(await eligible(),true);
    const denied=await deniedCtx.request.get(api);assert.ok([403,404].includes(denied.status())||denied.ok()&&!(await denied.json()).items.some(q=>q.editable));
    await nav(p,"/contracts?focus="+direct.id);
    const versions=p.getByRole('button',{name:/适用版本/}).first();await versions.click();
    const link=p.getByRole('button',{name:/确认关联/});await link.first().waitFor();
    await screenshot(p,passName+"/draft-open",1440);
    await db.query("insert into public.contract_documents(workspace_id,contract_id,version,storage_path,checksum,created_by) values($1,$2,1,'fictional.pdf',repeat('a',64),$3)",[ws,direct.id,direct.created_by]);
    assert.equal(await eligible(),false);await nav(p,"/contracts?focus="+direct.id);
    await versions.click();await p.waitForLoadState("networkidle");await p.waitForTimeout(600);assert.equal(await link.count(),0);
    await screenshot(p,passName+"/draft-locked",1440);
    const active=await one("select id from public.create_buyer_contract($1,$2,null,$3,current_date,current_date+60,'CNY',500,1::smallint)",["SIGNED-"+id(),org,product]);
    const fixture=await db.query("update public.contracts set status='ACTIVE',signed_at=now() where id=$1 and workspace_id=$2 and status='DRAFT'",[active.id,ws]);
    assert.equal(fixture.rowCount,1);
    const signedView=await ctx.request.get(base+"/api/product-specifications?kind=contract&subject="+active.id);
    assert.ok(signedView.ok());assert.equal((await signedView.json()).items[0].editable,false);
    await nav(p,"/contracts?focus="+active.id);await versions.click();await p.waitForLoadState("networkidle");await p.waitForTimeout(450);
    assert.equal(await link.count(),0);await screenshot(p,passName+"/signed",1440);
    const signed=await one("select count(*)::int n, count(*) filter(where direct_spec_open(id))::int allowed from public.contracts where workspace_id=$1 and (status<>'DRAFT' or signed_at is not null)",[ws]);
    console.log("Synthetic active/signed fixture",signed);assert.ok(signed.n>0&&signed.allowed===0);console.log("direct draft before + after file, unrelated user and confirmed contracts protected");
   });
   await check("allocation",async()=>{
    const shared=await a.post({...a.cost,product:undefined,cohort:undefined,document:"Allocation",amount:"10000"});
    const path="/product-costs?entity="+A.entity+"&focus="+shared.id;
    await nav(p,path);await button(p,"重新指定分配").click();
    const pick=p.locator('main form:has([name=amount0]) button.select-trigger').first();
    await pick.click();await p.locator('input[role=combobox][aria-expanded=true]:visible').last().fill("ENROLLMENT");
    await p.getByRole('option',{name:/ENROLLMENT-PRODUCT/i}).first().click();
    assert.equal(await p.locator('main input[name=product0]').inputValue(),product);
    await p.locator('main [name=amount0]').fill('6000');await p.locator('main [name=reason]').fill('Cost item 1');
    await screenshot(p,passName+"/allocate",1280);
    await post(p,"/api/product-costs",()=>button(p,"确认保存").click());
    await nav(r,path);await button(r,"审核并确认").click();await r.locator("main [name=reason]").fill("Verified item 1");
    await post(r,"/api/product-costs",()=>button(r,"确认保存").click());
    await nav(p,path);await screenshot(p,passName+"/allocated",1440);
    console.log("Allocation", (await p.locator("main").innerText()).slice(0,309));
    assert.match(await p.locator("main").innerText(),/4,?000/);
   });
   await check("compare",async()=>{
    spec.m.properties.quantity=3;spec.design.brief.change="Three sessions";
    const v2=await spec.post(await spec.approve(product,version.id));
    await nav(p,"/products?view=design&focus="+product+"&spec="+v2.id);
    await p.locator('main a[href*="compare="]').first().click();await p.waitForLoadState('networkidle');
    assert.ok(p.url().includes("compare="));await screenshot(p,passName+"/compare",1440);
    const text=await p.locator("main").innerText();console.log("comparison",text.slice(0,185));
    assert.match(text,/V[12] *→ *V[12]/);
   });
   assert.deepEqual(failures,[]);
   assert.deepEqual(results,managementActions);
   assert.equal(gallery.length,30);
   const restricted=await deniedCtx.newPage();
   await nav(restricted,"/product-economics");
   assert.doesNotMatch(await restricted.locator("body").innerText(),/100,000|60,000|30,000/);
   await screenshot(restricted,passName+"/restricted",390);
   const metrics=restricted.locator(".ux-dashboard-business .metric-card > div");
   await metrics.first().waitFor({state:"visible",timeout:8500});
   const widths=await metrics.evaluateAll(items=>items.map(item=>[item.clientWidth,item.parentElement.clientWidth]));
   assert.ok(widths.length>0 && widths.every(([label,card])=>label>=card*0.75),"mobile dashboard text must use the card width when icons are hidden");
   console.log("mobile dashboard [text px,card px]",widths);
   writeFileSync(passName+"/report.json",JSON.stringify({
     runAt,runId:process.env.QA_RUN_ID,phase:process.env.QA_RUN_PHASE,browser:"ms-playwright/chromium-1260",
     executable:rt.chromium1260Path(),browserVersion:browser.version(),evidence:identity.candidate(base),
     pages:gallery,actions:results,errors:[],warnings:[],identity:{created:0,cleaned:0}
   }));
}catch(e){for(const [tab,key] of [[p,'proposer'],[r,'reviewer']])if(tab.url().startsWith(base)){await tab.screenshot({path:passName+'/gallery-debug-'+key+'.png'});console.log(key,(await tab.locator('main').innerText()).slice(-310))}throw e}
  }finally{await browser.close()}
 }finally{stop()}
}finally{
 try{
   await (await import("../lib/db/pools.ts")).closeDatabasePools();
   await db.end();
 }finally{dispose()}
}
