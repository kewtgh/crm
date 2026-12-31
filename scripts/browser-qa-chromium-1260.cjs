/* eslint-disable @typescript-eslint/no-require-imports */
const fs=require("node:fs");
const path=require("node:path");
const crypto=require("node:crypto");
const assert=require("node:assert/strict");

const pg=require("pg");
const argon2=require("argon2");

const { chromium1260Path, launchChromium1260 } = require("./lib/chromium-runtime-path.cjs");
const executable = chromium1260Path();
const base=(process.env.QA_BASE_URL||process.env.APP_URL||"http://localhost:3200").replace(/\/$/,"");
const output=path.resolve(process.env.QA_OUTPUT_DIR||"work/browser-qa-chromium-1260");
fs.mkdirSync(output,{recursive:true});

const {candidate}=require("./lib/qa-identity.cjs");
function envFile(){
  const values={};
  if(["customer-research","student-progress","student-360","education-journey","service-continuity","lifecycle-actions","academic-development","product-acceptance","business-continuity","student-reports","student-ai","ai-platform"].includes(process.env.QA_SCOPE))return values;
  if(["privacy-calendar","personal-settings","global-discovery","approval-review","communications-recovery","recycle-recovery","student-lifecycle","task-completion","notification-integrity","quality-triage","calendar-exports","action-review","staff-lifecycle","personal-governance"].includes(process.env.QA_SCOPE))return values;
  const filename=path.resolve(".env.local");
  if(!fs.existsSync(filename))return values;
  for(const raw of fs.readFileSync(filename,"utf8").split(/\r?\n/)){
    const line=raw.trim();if(!line||line.startsWith("#"))continue;
    const at=line.indexOf("=");if(at<1)continue;
    let value=line.slice(at+1).trim();
    if((value.startsWith('"')&&value.endsWith('"'))||(value.startsWith("'")&&value.endsWith("'")))value=value.slice(1,-1);
    values[line.slice(0,at).trim()]=value;
  }
  return values;
}
const env={...envFile(),...process.env};
let qaDatabasePromise;
function qaDatabase(){
  if(!env.SYSTEM_DATABASE_URL)throw new Error("SYSTEM_DATABASE_URL is required for browser QA");
  process.env.WORKER_DATABASE_URL=env.SYSTEM_DATABASE_URL;
  qaDatabasePromise??=import("./lib/worker-database.mjs");
  return qaDatabasePromise;
}
async function qaQuery(text,values=[]){
  const client=new pg.Client({connectionString:env.SYSTEM_DATABASE_URL});
  await client.connect();
  try{return await client.query(text,values);}finally{await client.end();}
}
const actionTimeoutMs=12_000;
const report={runId:process.env.QA_RUN_ID,phase:process.env.QA_RUN_PHASE,runAt:new Date().toISOString(),browser:"ms-playwright/chromium-1260",executable,browserVersion:"",evidence:candidate(base,actionTimeoutMs),pages:[],errors:[],warnings:[],identity:{created:0,cleaned:0}};

function observe(page){
  page.on("pageerror",error=>report.errors.push({kind:"pageerror",url:page.url(),message:error.message.slice(0,300)}));
  page.on("console",message=>{
    if(message.type()!=="error")return;
    const text=message.text();
    const location=message.location().url||page.url();
    if(/challenges\.cloudflare\.com|ERR_ABORTED/.test(text)||/\.kaspersky-labs\.com\//.test(location))return;
    report.errors.push({kind:"console",url:location,message:text.slice(0,300)});
  });
  page.on("requestfailed",request=>{
    const url=request.url();
    const failure=request.failure()?.errorText??"failed";
    if(failure.includes("ERR_ABORTED")){
      if(process.env.QA_TRACE_ABORTS==="1")report.warnings.push({kind:"navigation-abort",url,message:failure});
      return;
    }
    if(!url.startsWith(base)||url.includes("/api/health"))return;
    report.errors.push({kind:"request",url,message:failure});
  });
  page.on("response",response=>{
    if(response.url().startsWith(base)&&response.status()>=400&&!response.url().includes("/api/health")){
      report.errors.push({kind:"response",url:response.url(),message:String(response.status())});
    }
  });
}
async function inspect(page,label,route,viewport){
  const startedAt=Date.now();
  process.stdout.write(`[QA] start ${label} ${viewport.width}x${viewport.height}\n`);
  await page.setViewportSize(viewport);
  const response=await page.goto(`${base}${route}`,{waitUntil:"domcontentloaded",timeout:30_000});
  await page.waitForLoadState("networkidle",{timeout:5_000}).catch(()=>null);
  await page.waitForTimeout(150);
  const result=await page.evaluate(()=>{
    const below12Elements=[...document.querySelectorAll("body *")].filter(element=>element.getClientRects().length&&[...element.childNodes].some(node=>node.nodeType===3&&node.textContent.trim())&&parseFloat(getComputedStyle(element).fontSize)<12);
    const headings=[...document.querySelectorAll("h1,h2,h3,h4,h5,h6")].filter(element=>element.getClientRects().length).map(element=>({level:Number(element.tagName.slice(1)),text:element.textContent.trim().slice(0,100)}));
    const headingSkips=headings.flatMap((heading,index)=>index&&heading.level>headings[index-1].level+1?[{from:headings[index-1],to:heading}]:[]);
    const parseColor=(value)=>{
      const match=value.match(/rgba?\(([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\)/);
      return match?{r:Number(match[1]),g:Number(match[2]),b:Number(match[3]),a:match[4]===undefined?1:Number(match[4])}:null;
    };
    const composite=(front,back)=>({r:front.r*front.a+back.r*(1-front.a),g:front.g*front.a+back.g*(1-front.a),b:front.b*front.a+back.b*(1-front.a),a:1});
    const luminance=(color)=>{
      const channel=(value)=>{const normalized=value/255;return normalized<=.04045?normalized/12.92:((normalized+.055)/1.055)**2.4;};
      return .2126*channel(color.r)+.7152*channel(color.g)+.0722*channel(color.b);
    };
    const contrast=(first,second)=>{const light=Math.max(luminance(first),luminance(second));const dark=Math.min(luminance(first),luminance(second));return(light+.05)/(dark+.05);};
    const contrastRows=[...document.querySelectorAll("body *")].flatMap(element=>{
      if(!element.getClientRects().length||element.closest("[disabled],[aria-disabled='true']")||![...element.childNodes].some(node=>node.nodeType===3&&node.textContent.trim()))return[];
      const style=getComputedStyle(element);const foreground=parseColor(style.color);if(!foreground)return[];
      let ancestor=element;let background=null;const translucentLayers=[];let uncertain=false;
      while(ancestor){
        const ancestorStyle=getComputedStyle(ancestor);
        const candidate=parseColor(ancestorStyle.backgroundColor);
        if(candidate&&candidate.a>=.99){background=candidate;break;}
        if(candidate&&candidate.a>0)translucentLayers.push(candidate);
        if(ancestorStyle.backgroundImage!=="none"){uncertain=true;break;}
        ancestor=ancestor.parentElement;
      }
      if(!background||uncertain)return[];
      for(const layer of translucentLayers.reverse())background=composite(layer,background);
      const rendered=foreground.a<1?composite(foreground,background):foreground;
      const ratio=contrast(rendered,background);const size=parseFloat(style.fontSize);const weight=Number(style.fontWeight)||400;
      const threshold=size>=24||(size>=18.66&&weight>=700)?3:4.5;
      return ratio+.05<threshold?[{tag:element.tagName.toLowerCase(),className:String(element.className).slice(0,120),text:element.textContent.trim().slice(0,80),ratio:Number(ratio.toFixed(2)),threshold}]:[];
    });
    return{
      title:document.title,
      lang:document.documentElement.lang,
      h1:[...document.querySelectorAll("h1")].filter(element=>element.getClientRects().length).map(element=>element.textContent.trim()),
      overflow:document.documentElement.scrollWidth>innerWidth+2,
      scrollWidth:document.documentElement.scrollWidth,
      overflowSamples:[...document.querySelectorAll("body *")].flatMap(element=>{
        if(!element.getClientRects().length)return[];
        const rect=element.getBoundingClientRect();
        return rect.right>innerWidth+2?[{tag:element.tagName.toLowerCase(),className:String(element.className).slice(0,120),left:Math.round(rect.left),right:Math.round(rect.right),width:Math.round(rect.width),text:element.textContent.trim().slice(0,80)}]:[];
      }).slice(0,50),
      width:innerWidth,
      unnamed:[...document.querySelectorAll("input,select,textarea,button,a[href]")].filter(element=>{
        if(!element.getClientRects().length)return false;
        const idLabel=element.id&&document.querySelector(`label[for="${CSS.escape(element.id)}"]`);
        return!(element.getAttribute("aria-label")||element.getAttribute("aria-labelledby")||element.getAttribute("title")||element.getAttribute("placeholder")||idLabel||element.closest("label")||element.textContent?.trim());
      }).length,
      below12:below12Elements.length,
      below12Samples:below12Elements.slice(0,200).map(element=>({
        tag:element.tagName.toLowerCase(),
        className:element.className,
        text:element.textContent.trim().slice(0,80),
        fontSize:getComputedStyle(element).fontSize,
      })),
      headingSkips,
      lowContrast:contrastRows.length,
      lowContrastSamples:contrastRows.slice(0,100),
      applicationError:/application error|internal server error|暂时无法读取数据|data (?:could not|cannot) be loaded/i.test(document.body.innerText),
    };
  });
  const item={label,route,status:response?.status()??null,finalUrl:page.url().replace(base,""),...result};
  report.pages.push(item);
  await page.screenshot({path:path.join(output,`${label}.png`),fullPage:true});
  if(!response?.ok()||item.finalUrl!==route||item.applicationError||!item.h1.length||item.overflow||item.unnamed||item.below12||item.headingSkips.length||item.lowContrast){
    report.errors.push({kind:"inspection",url:route,message:JSON.stringify(item)});
  }
  process.stdout.write(`[QA] pass ${label} ${Date.now()-startedAt}ms\n`);
}
async function createIdentity(role,label){
  if(!env.SYSTEM_DATABASE_URL)throw new Error("Local PostgreSQL QA variables are missing");
  const suffix=Date.now().toString(36);
  const email=`chromium-1260-${label}-${suffix}@example.invalid`;
  const password=`Qa!${crypto.randomBytes(18).toString("base64url")}A1`;
  const created={id:crypto.randomUUID()};
  const username=`qa.${label}.${suffix}`;
  const passwordHash=await argon2.hash(password,{type:argon2.argon2id,memoryCost:65536,timeCost:3,parallelism:1});
  const sessionToken=crypto.randomBytes(32).toString("base64url");
  const csrfToken=crypto.randomBytes(24).toString("base64url");
  const client=new pg.Client({connectionString:env.SYSTEM_DATABASE_URL});
  await client.connect();
  try{
    await client.query("begin");
    await client.query(`insert into app_auth.accounts(id,email,username,status,email_confirmed_at,must_change_password)
      values($1,$2,$3,'ACTIVE',now(),false)`,[created.id,email,username]);
    await client.query(`insert into app_auth.password_credentials(user_id,password_hash,parameters)
      values($1,$2,$3)`,[created.id,passwordHash,{algorithm:"argon2id",memoryCost:65536,timeCost:3,parallelism:1}]);
    await client.query(`insert into public.user_profiles(user_id,username,display_name_zh,display_name_en)
      values($1,$2,'浏览器验收','Browser QA')`,[created.id,username]);
    await client.query(`insert into public.workspace_memberships(workspace_id,user_id,role,status,must_change_password)
      values($1,$2,$3,'ACTIVE',false)`,[env.CRM_WORKSPACE_ID,created.id,role]);
    if(role.startsWith("SALES_"))await client.query(`insert into public.sales_team_members(
      workspace_id,auth_user_id,name_zh,name_en,role,team,active
    ) values($1,$2,'浏览器验收','Browser QA',$3,'Browser QA',true)`,[env.CRM_WORKSPACE_ID,created.id,role]);
    await client.query(`insert into app_auth.sessions(
      user_id,token_hash,csrf_hash,aal,password_version,idle_expires_at,absolute_expires_at
    ) values($1,$2,$3,$4,1,now()+interval '12 hours',now()+interval '12 hours')`,[
      created.id,
      crypto.createHash("sha256").update(sessionToken).digest("hex"),
      crypto.createHash("sha256").update(csrfToken).digest("hex"),
      role==="SALES_MANAGER"||role==="SUPER_ADMIN"||env.QA_SCOPE==="product-acceptance"?"aal2":"aal1",
    ]);
    await client.query("commit");
  }catch(error){await client.query("rollback").catch(()=>undefined);throw error;}
  finally{await client.end();}
  report.identity.created+=1;
  return{id:created.id,token:{access_token:sessionToken,csrf_token:csrfToken},email,password};
}

async function checkTurnstilePolicy(browser, page, identity) {
  const viewport={width:1440,height:900};
  await page.setViewportSize(viewport);
  await page.goto(`${base}/admin/workspace`,{waitUntil:"domcontentloaded"});
  const structure=page.getByRole("region",{name:"组织架构"});
  await structure.waitFor({state:"visible"});
  const teamLink=structure.getByRole("link",{name:"管理团队与负责人"});
  assert.equal(await teamLink.getAttribute("href"),"/admin/users#team-management");
  assert.equal(await structure.getByRole("link",{name:"管理员工岗位与团队归属"}).getAttribute("href"),"/admin/users#staff-directory");
  assert.equal(await page.getByRole("checkbox",{name:"Cloudflare Turnstile"}).count(),0);
  await page.screenshot({path:path.join(output,"admin-organization-structure.png"),fullPage:true});
  await teamLink.click();
  await page.locator("#team-management").waitFor({state:"visible"});
  await page.locator("#staff-directory").waitFor({state:"visible"});
  report.pages.push({label:"organization-structure",route:"/admin/workspace",viewport});

  const policy=page.getByRole("region",{name:"验证码提供方"});
  const toggle=policy.getByRole("checkbox",{name:"Cloudflare Turnstile"});
  async function readFromServer() {
    await page.goto(`${base}/admin/security`,{waitUntil:"domcontentloaded"});
    await toggle.waitFor({state:"visible"});
    return toggle.isChecked();
  }
  async function save(enabled) {
    await toggle.setChecked(enabled);
    const [response]=await Promise.all([
      page.waitForResponse(candidate=>new URL(candidate.url()).pathname==="/api/admin/workspace"
        &&candidate.request().method()==="PATCH",{timeout:8_000}),
      policy.getByRole("button",{name:"保存",exact:true}).click(),
    ]);
    assert.ok(response.ok(),`CAPTCHA policy update returned ${response.status()}`);
    assert.equal((await response.json()).settings.turnstileEnabled,enabled);
  }

  const originallyEnabled=await readFromServer();
  for(const width of [1440,390]) {
    const securityViewport={width,height:900};
    await page.setViewportSize(securityViewport);
    const layout=await page.locator(".security-grid").evaluate(cards=>{
      const captcha=cards.parentElement?.querySelector('[aria-labelledby="captcha-policy-title"]');
      const audit=cards.parentElement?.querySelector(".audit-stream");
      return {
        cardCount:cards.children.length,
        cardsBeforeCaptcha:captcha&&cards.getBoundingClientRect().bottom<=captcha.getBoundingClientRect().top,
        captchaBeforeAudit:captcha&&audit&&captcha.getBoundingClientRect().bottom<=audit.getBoundingClientRect().top,
      };
    });
    assert.deepEqual(layout,{cardCount:3,cardsBeforeCaptcha:true,captchaBeforeAudit:true});
    const name=width===1440?"admin-security-captcha-policy":"admin-security-captcha-policy-mobile";
    await page.screenshot({path:path.join(output,`${name}.png`),fullPage:true});
    report.pages.push({label:"security-center-layout",route:"/admin/security",viewport:securityViewport});
  }
  await page.setViewportSize(viewport);
  try {
    if(originallyEnabled) {
      await save(false);
      assert.equal(await readFromServer(),false);
      const audit=await qaQuery(`select count(*)::int as count from public.audit_events
        where workspace_id=$1 and actor_id=$2 and action='WORKSPACE_TURNSTILE_POLICY_CHANGED'
        and before_data->>'turnstileEnabled'='true' and after_data->>'turnstileEnabled'='false'`,
      [env.CRM_WORKSPACE_ID,identity.id]);
      assert.equal(audit.rows[0].count,1);
    }
    const publicContext=await browser.newContext({locale:"zh-CN"});
    try {
      const publicPage=await publicContext.newPage();
      const thirdPartyRequests=[];
      await publicPage.route("https://challenges.cloudflare.com/**",route=>{
        thirdPartyRequests.push(route.request().url());
        return route.abort();
      });
      const [challenge]=await Promise.all([
        publicPage.waitForResponse(response=>new URL(response.url()).pathname==="/api/captcha/challenge",{timeout:8_000}),
        publicPage.goto(`${base}/login`,{waitUntil:"domcontentloaded"}),
        publicPage.locator('[data-captcha-provider="altcha"] altcha-widget').waitFor({state:"attached",timeout:8_000}),
      ]);
      assert.ok(challenge.ok());
      assert.equal(new URL(challenge.url()).searchParams.get("reason"),"administrator_disabled");
      assert.equal(await publicPage.locator('[data-captcha-provider="turnstile"]').count(),0);
      assert.equal(thirdPartyRequests.length,0);
    } finally {
      await publicContext.close();
    }
  } finally {
    if(await readFromServer()!==originallyEnabled) await save(originallyEnabled);
    assert.equal(await readFromServer(),originallyEnabled);
  }
  report.pages.push({label:"audited-captcha-policy",route:"/admin/security",viewport});
  process.stdout.write("[QA] pass organization links and audited CAPTCHA policy in Security Center\n");
}

async function serviceJson(identity,path,{method="GET",body,prefer}={}){
  const {workerJson}=await qaDatabase();
  return workerJson(path,{
    method,
    headers:prefer?{Prefer:prefer}:undefined,
    body:body===undefined?undefined:JSON.stringify(body),
  });
}
async function seedV210Scenario(identity){
  const workspaceId="00000000-0000-4000-8000-000000000001";
  const suffix=Date.now().toString(36);
  const contacts=await serviceJson(identity,"/db/table/contacts?select=id,name_zh",{method:"POST",prefer:"return=representation",body:[
    {workspace_id:workspaceId,name_zh:`验收学生${suffix}`,name_en:`QA Student ${suffix}`,contact_type:"STUDENT",status:"ACTIVE",owner_id:identity.id,created_by:identity.id},
    {workspace_id:workspaceId,name_zh:`验收家长${suffix}`,name_en:`QA Parent ${suffix}`,contact_type:"PARENT",status:"ACTIVE",owner_id:identity.id,created_by:identity.id},
  ]});
  const householdRows=await serviceJson(identity,"/db/table/households?select=id,name_zh",{method:"POST",prefer:"return=representation",body:{
    workspace_id:workspaceId,name_zh:`验收家庭${suffix}`,name_en:`QA Household ${suffix}`,address:"Taipei",owner_id:identity.id,created_by:identity.id,
  }});
  const household=householdRows[0];
  const studentRows=await serviceJson(identity,"/db/table/students?select=id",{method:"POST",prefer:"return=representation",body:{
    workspace_id:workspaceId,person_id:contacts[0].id,household_id:household.id,student_number:`QA-${suffix}`,
    current_grade:"G5",academic_year:"2025-2026",status:"ACTIVE",owner_id:identity.id,created_by:identity.id,
  }});
  const leadRows=await serviceJson(identity,"/db/table/leads?select=id",{method:"POST",prefer:"return=representation",body:{
    workspace_id:workspaceId,subject_type:"HOUSEHOLD",household_id:household.id,
    name_zh:`验收家庭线索${suffix}`,name_en:`QA Household Lead ${suffix}`,source:"QA",
    status:"QUALIFIED",qualification_score:90,qualification_note:"Browser acceptance",
    pipeline_key:"HOUSEHOLD_DEFAULT",owner_id:identity.id,created_by:identity.id,
  }});
  return{
    suffix,householdId:household.id,householdName:household.name_zh,
    studentId:studentRows[0].id,studentName:contacts[0].name_zh,
    parentId:contacts[1].id,parentName:contacts[1].name_zh,
    contactIds:contacts.map(item=>item.id),leadId:leadRows[0].id,leadName:`验收家庭线索${suffix}`,
  };
}
async function cleanupV210Scenario(identity,scenario){
  if(!scenario)return;
  const ids=[identity.id,scenario.leadId,scenario.householdId,scenario.studentId,...scenario.contactIds];
  if(ids.some(id=>!/^[0-9a-f-]{36}$/i.test(id)))throw new Error("QA cleanup refused a malformed UUID");
  const sql=`begin;
delete from public.lead_conversions where lead_id='${scenario.leadId}';
delete from public.opportunity_stage_history where opportunity_id in(select id from public.opportunities where household_id='${scenario.householdId}');
delete from public.opportunities where household_id='${scenario.householdId}';
delete from public.leads where id='${scenario.leadId}';
delete from public.student_academic_records where student_id='${scenario.studentId}';
delete from public.progression_batch_items where student_id='${scenario.studentId}';
delete from public.progression_batches where created_by='${identity.id}';
delete from public.student_guardian_relationships where student_id='${scenario.studentId}';
delete from public.students where id='${scenario.studentId}';
delete from public.household_members where household_id='${scenario.householdId}';
delete from public.households where id='${scenario.householdId}';
delete from public.contacts where id in(${scenario.contactIds.map(id=>`'${id}'`).join(",")});
delete from public.automation_events where actor_id='${identity.id}';
delete from public.audit_events where actor_id='${identity.id}';
commit;`;
  await qaQuery(sql);
}
async function exerciseV210Workflows(page,scenario){
  page.setDefaultTimeout(12_000);
  page.setDefaultNavigationTimeout(30_000);
  process.stdout.write("Chromium v2.1 workflow: global search and household member...\n");
  await page.setViewportSize({width:1440,height:900});
  await page.goto(`${base}/dashboard`,{waitUntil:"networkidle"});
  const globalSearch=page.locator(".global-search input");
  await globalSearch.fill("设置");
  const pageCommand=page.locator('.global-results a[href="/settings/profile"]');
  await pageCommand.waitFor({state:"visible",timeout:8_000});
  if(!(await pageCommand.getAttribute("data-source"))?.includes("page")){
    throw new Error("Global command search did not identify the settings page command");
  }
  await globalSearch.fill("");
  await globalSearch.fill(scenario.householdName);
  const householdResult=page.locator(`.global-results a[href="/households?tab=families&focus=${scenario.householdId}"]`);
  await householdResult.waitFor({state:"visible",timeout:8_000});
  await householdResult.click();
  const householdDrawer=page.getByTestId("household-workspace");
  await householdDrawer.waitFor({state:"visible",timeout:8_000});
  await householdDrawer.getByRole("tab",{name:/家庭成员/}).click();
  await householdDrawer.getByRole("button",{name:/关联已有人员/}).click();
  await householdDrawer.getByRole("combobox",{name:/关联已有人员/}).fill(scenario.parentName);
  const memberOption=householdDrawer.getByRole("option").filter({hasText:scenario.parentName});
  await memberOption.waitFor({state:"visible",timeout:8_000});
  await memberOption.click();
  await householdDrawer.getByLabel("主要联系人").check();
  await householdDrawer.getByRole("button",{name:"保存家庭成员"}).click();
  await householdDrawer.locator("article").filter({hasText:scenario.parentName}).waitFor({state:"visible",timeout:8_000});
  const removeMemberButton=householdDrawer.getByRole("button",{name:"移除家庭成员"});
  await removeMemberButton.click();
  const confirmDialog=page.getByRole("alertdialog");
  await confirmDialog.waitFor({state:"visible",timeout:5_000});
  await page.keyboard.press("Escape");
  await confirmDialog.waitFor({state:"hidden",timeout:5_000});
  await page.waitForFunction(()=>{
    const element=document.querySelector('button[aria-label="移除家庭成员"]');
    return element===document.activeElement&&!element?.closest("[inert],[aria-hidden='true']");
  },null,{timeout:5_000}).catch(()=>{throw new Error("Destructive confirmation did not restore focus after Escape");});
  await householdDrawer.getByRole("button",{name:"返回家庭列表"}).click();

  process.stdout.write("Chromium v2.1 workflow: student guardian...\n");
  await page.goto(`${base}/students?focus=${scenario.studentId}`,{waitUntil:"networkidle"});
  const studentDrawer=page.getByTestId("student-workspace");
  await studentDrawer.getByRole("tab",{name:"家庭与联系人"}).click();
  await studentDrawer.waitFor({state:"visible",timeout:8_000});
  await studentDrawer.getByRole("button",{name:"监护人联系人"}).click();
  await studentDrawer.getByRole("combobox",{name:"监护人联系人"}).fill(scenario.parentName);
  const guardianOption=studentDrawer.getByRole("option").filter({hasText:scenario.parentName});
  await guardianOption.waitFor({state:"visible",timeout:8_000});
  await guardianOption.click();
  await studentDrawer.getByLabel("主要监护人").check();
  await studentDrawer.getByRole("button",{name:"保存监护关系"}).click();
  await studentDrawer.locator("article").filter({hasText:scenario.parentName}).getByText(/主要监护人/).waitFor({state:"visible",timeout:8_000});
  await studentDrawer.getByRole("button",{name:"返回学生列表"}).click();

  process.stdout.write("Chromium v2.1 workflow: progression preview and apply...\n");
  await page.goto(`${base}/progression`,{waitUntil:"networkidle"});
  await page.locator("details").filter({has:page.getByLabel("来源学年")}).locator("summary").click();
  await page.getByLabel("来源学年").selectOption({value:"2025-2026"});
  await page.getByLabel("目标学年").selectOption({value:"2026-2027"});
  const preview=page.waitForResponse(resp=>resp.url().includes("/api/education")&&resp.request().method()==="POST",{timeout:8000}).catch(()=>null);
  await page.getByRole("button",{name:"生成预览"}).click();
  const result=await preview;
  if(!result?.ok()){
    const form=page.locator(".v200-action-form");
    const fields=await form.locator("select").evaluateAll(options=>options.map(node=>[node.value,node.validity.valid]));
    throw Error("Progression preview failed "+(result?.status()??"no POST")+" fields "+JSON.stringify(fields));
  }
  const batch=page.locator(".v200-list article").filter({hasText:"2025-2026"});
  await batch.getByRole("button",{name:"复核明细"}).waitFor({state:"visible",timeout:8_000});
  await batch.getByRole("button",{name:"复核明细"}).click();
  const progressionDrawer=page.locator("[role='dialog'].record-drawer");
  await progressionDrawer.getByText(scenario.studentName).waitFor({state:"visible",timeout:8_000});
  await progressionDrawer.getByRole("button",{name:"确认应用"}).click();
  await progressionDrawer.waitFor({state:"hidden",timeout:8_000});
  await page.getByText("升级批次已应用。").waitFor({state:"visible",timeout:8_000});

  process.stdout.write("Chromium v2.1 workflow: household lead conversion...\n");
  await page.goto(`${base}/leads`,{waitUntil:"networkidle"});
  const lead=page.locator(".ux-lead-items article").filter({hasText:scenario.householdName});
  await lead.getByRole("button",{name:/创建商机/}).click();
  const leadDrawer=page.locator("[role='dialog'].record-drawer");
  await leadDrawer.locator('input[name="nameZh"]').fill(scenario.leadName+"商机");
  await leadDrawer.getByRole("button",{name:/^产品/}).first().click();
  await leadDrawer.getByRole("combobox",{name:/产品/}).fill("夏令营");
  await leadDrawer.getByRole("option").filter({hasText:"夏令营"}).click();
  await leadDrawer.getByLabel("预计金额").fill("12000");
  await leadDrawer.locator('button[type="submit"]').click();
  await leadDrawer.waitFor({state:"hidden",timeout:8_000});
  await lead.locator('a[href^="/opportunities?focus="]').waitFor({state:"visible",timeout:8_000});

  process.stdout.write("Chromium v2.6 workflow: cross-device locale preference...\n");
  await page.goto(`${base}/dashboard`,{waitUntil:"networkidle"});
  await page.getByRole("button",{name:"切换语言"}).click();
  await page.waitForFunction(()=>document.documentElement.lang==="en",null,{timeout:8_000});
  await page.reload({waitUntil:"networkidle"});
  if(await page.locator("html").getAttribute("lang")!=="en"){
    throw new Error("Authenticated locale preference did not survive reload");
  }
  await page.getByRole("button",{name:"Switch language"}).click();
  await page.waitForFunction(()=>document.documentElement.lang==="zh-CN",null,{timeout:8_000});
  process.stdout.write("Chromium v2.9 workflow: list history restoration...\n");
  await page.goto(`${base}/schools`,{waitUntil:"networkidle"});
  const statusFilter=page.locator("select:has(option[value=UNVERIFIED])");
  // App Router can publish the URL before the list has restored its query.
  // Check the URL and the rendered filter together before moving through history.
  const expectSchoolStatus=async value=>{
    await page.waitForFunction(expected=>{
      const list=document.querySelector("#record-list");
      return (new URL(location.href).searchParams.get("status")??"all")===expected
        && list?.querySelector("select:has(option[value=UNVERIFIED])")?.value===expected
        && list.getAttribute("aria-busy")==="false";
    },value,{timeout:8_000});
    await page.waitForLoadState("networkidle",{timeout:8_000});
  };
  await statusFilter.selectOption("UNVERIFIED");
  await page.waitForURL(url=>url.searchParams.get("status")==="UNVERIFIED",{timeout:8_000});
  await expectSchoolStatus("UNVERIFIED");
  await page.goBack({waitUntil:"domcontentloaded"});
  await expectSchoolStatus("all");
  await page.goForward({waitUntil:"domcontentloaded"});
  await expectSchoolStatus("UNVERIFIED");
  process.stdout.write("Chromium v2.1 workflow interactions passed.\n");
}
async function main(){
  if(!fs.existsSync(executable))throw new Error(`Required ms-playwright/chromium-1260 executable is missing: ${executable}`);
  const browser=await launchChromium1260(executable, { args: ["--disable-gpu"] });
  report.browserVersion=browser.version();
  const identities=[];
  const scenarios=new Map();
  try{
    if(env.QA_SCOPE==="ai-platform"){await require("./qa-ai-platform.cjs")({browser,base,output,report,createIdentity});}
    else if(env.QA_SCOPE==="privacy-calendar"){await require("./qa-privacy-calendar.cjs")({browser,base,output,report});}
    else if(env.QA_SCOPE==="personal-settings"){await require("./qa-personal-settings.cjs")({browser,base,output,report});}
    else if(env.QA_SCOPE==="global-discovery"){await require("./qa-global-discovery.cjs")({browser,base,output,report});}
    else if(env.QA_SCOPE==="approval-review"){await require("./qa-approval-review.cjs")({browser,base,output,report});}
    else if(env.QA_SCOPE==="communications-recovery"){await require("./qa-communications-recovery.cjs")({browser,base,output,report});}
    else if(env.QA_SCOPE==="recycle-recovery"){await require("./qa-recycle-recovery.cjs")({browser,base,output,report});}
    else if(env.QA_SCOPE==="student-lifecycle"){await require("./qa-student-lifecycle.cjs")({browser,base,output,report,createIdentity});}
    else if(env.QA_SCOPE==="student-progress"){await require("./qa-student-progress.cjs")({browser,base,output,report,createIdentity});}
    else if(env.QA_SCOPE==="product-acceptance"){await require("./qa-v4-acceptance.cjs")({browser,base,output,report,createIdentity});}
    else if(env.QA_SCOPE==="business-continuity"){await require("./qa-business-continuity.cjs")({browser,base,output,report,createIdentity});}
    else if(env.QA_SCOPE==="student-reports"){await require("./qa-student-reports.cjs")({browser,base,output,report,createIdentity});}
    else if(env.QA_SCOPE==="student-ai"){await require("./qa-student-ai.cjs")({browser,base,output,report,createIdentity});}
    else if(env.QA_SCOPE==="lifecycle-actions"){await require("./qa-lifecycle-actions.cjs")({browser,base,output,report,createIdentity});}
    else if(env.QA_SCOPE==="service-continuity"){await require("./qa-service-continuity.cjs")({browser,base,output,report,createIdentity});}
    else if(env.QA_SCOPE==="education-journey"){await require("./qa-education-journey.cjs")({browser,base,output,report,createIdentity});}
    else if(env.QA_SCOPE==="academic-development"){await require("./qa-academic-development.cjs")({browser,base,output,report,createIdentity});}
    else if(env.QA_SCOPE==="student-360"){await require("./qa-student-360.cjs")({browser,base,output,report,createIdentity});}
    else if(["task-completion","notification-integrity"].includes(env.QA_SCOPE)){await require("./qa-daily-work.cjs")({browser,base,output,report});}
    else if(env.QA_SCOPE==="quality-triage"){await require("./qa-quality-triage.cjs")({browser,base,output,report});}
    else if(env.QA_SCOPE==="calendar-exports"){await require("./qa-calendar-exports.cjs")({browser,base,output,report});}
    else if(env.QA_SCOPE==="action-review"){await require("./qa-action-review.cjs")({browser,base,output,report});}
    else if(env.QA_SCOPE==="workflow-quality"){await require("./qa-workflow-quality.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="personal-governance"){await require("./qa-personal-governance.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="staff-lifecycle"){await require("./qa-staff-lifecycle.cjs")({browser,base,output,report,observe});}
    else if(["interaction-mutations","interaction-directories"].includes(env.QA_SCOPE)){await require("./qa-interaction-reliability.cjs")({browser,base,output,report,observe});}
    else if(["workspace-redesign-records","workspace-redesign-tools"].includes(env.QA_SCOPE)){await require("./qa-workspace-redesign.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="revenue-workspace"){await require(env.QA_REVENUE_CURRENT==="1"?"./qa-revenue-current.cjs":"./qa-revenue-workspace.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="ux-closure"){await require("./qa-ux-closure.cjs")({browser,base,output,report,observe});}
    else     if(["frontline-leads","frontline-dashboard"].includes(env.QA_SCOPE)){await require("./qa-frontline-experience.cjs")({browser,base,output,report,observe});}
    else if(["record-students","record-accounts"].includes(env.QA_SCOPE)){await require("./qa-record-workspaces.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="management-experience"){await require("./qa-management-experience.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="analytics-finance"){await require("./qa-workspace-density.cjs")({browser,base,output,report,observe,analyticsOnly:true});}
    else if(env.QA_SCOPE==="workspace-followup"){await require("./qa-workspace-density.cjs")({browser,base,output,report,observe,followupOnly:true});}
    else if(env.QA_SCOPE==="workspace-density"){await require("./qa-workspace-density.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="operations-usability"){await require("./qa-operations-usability.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="operations-repair"){await require("./qa-operations-repair.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="ux-foundation"){await require("./qa-ux-foundation.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="usability"){await require("./qa-workflow-usability.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="experience"){await require("./qa-workflow-experience.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="import-sets"){await require("./qa-import-sets.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="import-v2"){await require("./qa-import-v2.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="contract-extraction"){await require("./qa-contract-extraction.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="contract-documents"){await require("./qa-contract-documents.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="management-attention"){await require("./qa-management-attention.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="management-trends"){await require("./qa-management-trends.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="management-overview"){await require("./qa-management-overview.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="student-success-outcomes"){await require("./qa-student-success-outcomes.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="student-success-operations"){await require("./qa-student-success-operations.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="student-success"){await require("./qa-student-success.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="channel-analytics"){await require("./qa-channel-analytics.cjs")({browser,base,output,report,observe});}
    else if(["commission-agreements","commission-ledger"].includes(env.QA_SCOPE)){await require("./qa-commissions.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="lead-pool-activation"){await require("./qa-lead-pool-activation.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="channel-commercial"){await require("./qa-channel-commercial.cjs")({browser,base,output,report,observe});}
    else if(env.QA_SCOPE==="admissions-workflow-templates"||env.QA_SCOPE==="admissions-workflow-instances"){
      await require("./qa-admissions-workflows.cjs")({browser,base,output,report,observe});
    }else if(env.QA_SCOPE==="admission-milestones"){
      await require("./qa-admission-milestones.cjs")({browser,base,output,report,observe});
    }else if(env.QA_SCOPE==="applications"){
      await require("./qa-applications.cjs")({browser,base,output,report,observe});
    }else if(env.QA_SCOPE==="operational-readiness"){
      await require("./qa-operational-readiness.cjs")({browser,base,output,report,observe});
    }else if(env.QA_SCOPE==="commercial-links"){
      await require("./qa-commercial-links.cjs")({browser,base,output,report,observe});
    }else if(env.QA_SCOPE==="enrollments"){
      await require("./qa-enrollments.cjs")({browser,base,output,report,observe});
    }else if(env.QA_SCOPE==="customer-research"){
      if(process.env.QA_PHASE9)await require("./qa-phase9-integrated.cjs")({browser,base,report,observe,output});
      else await require("./qa-customer-research.cjs")({browser,base,report,observe,output});
    }else if(env.QA_SCOPE==="product-cohorts"){
      await require("./qa-product-cohorts.cjs")({browser,base,output,report,observe});
    }else if(env.QA_SCOPE==="family-purchasing"){
      await require("./qa-family-purchasing.cjs")({browser,base,output,report,observe});
    }else if(env.QA_SCOPE==="education-business"){
      await require("./qa-education-business.cjs")({browser,base,output,report,observe});
    }else if(env.QA_SCOPE==="ux-refinements"){
      await require("./qa-ux-refinements.cjs")({browser,base,output,report,observe});
    }else if(env.QA_SCOPE==="structured-inputs"){
      await require("./qa-structured-inputs.cjs")({browser,base,output,report,observe});
    }else if(env.QA_SCOPE==="ui-system"){
      const suite=require("./qa-ui-system.cjs");
      if(env.QA_UI_SYSTEM_REAL){
        const database=new URL(env.SYSTEM_DATABASE_URL), origin=new URL(base);
        const loopback=["127.0.0.1","localhost","[::1]"];
        if(!loopback.includes(origin.hostname)||!loopback.includes(database.hostname)||database.pathname!=="/lumina_crm_ui_qa")throw new Error("UI route QA requires the local app and its disposable loopback database");
        await suite.routes({browser,base,output,report,observe,mode:env.QA_UI_SYSTEM_REAL,query:qaQuery,workspace:env.CRM_WORKSPACE_ID,identity:async(role,label)=>{
          const created=await createIdentity(role,label);identities.push(created);return created;
        }});
      }else await suite({browser,base,output,report,observe});
    }else if(env.QA_SCOPE==="customer-operations"){
      await require("./qa-customer-operations.cjs")({browser,base,output,report,observe});
    }else if(env.QA_SCOPE==="captcha"){
      report.evidence.buildHash="served-artifact-verified-separately";
      await require("./smoke-captcha-fallback.cjs")({browser,base,output,report});
      if(env.QA_VALIDATE_TURNSTILE_POLICY==="1"){
        const database=new URL(env.SYSTEM_DATABASE_URL);
        if(!["127.0.0.1","localhost","[::1]"].includes(database.hostname)||database.pathname!=="/lumina_crm_captcha_qa"){
          throw new Error("CAPTCHA policy QA requires a disposable loopback database");
        }
        const identity=await createIdentity("SUPER_ADMIN","captcha-policy");
        identities.push(identity);
        const context=await browser.newContext({locale:"zh-CN"});
        try {
          await context.addCookies([{name:"crm_session",value:identity.token.access_token,url:base,httpOnly:true,sameSite:"Lax"},{name:"crm_csrf",value:identity.token.csrf_token,url:base,httpOnly:false,sameSite:"Lax"}]);
          const page=await context.newPage();
          page.setDefaultTimeout(actionTimeoutMs);
          await checkTurnstilePolicy(browser,page,identity);
        } finally {
          await context.close();
        }
      }
    }else if(env.QA_SCOPE==="public"){
      const publicContext=await browser.newContext({locale:"zh-CN"});
      const publicPage=await publicContext.newPage();observe(publicPage);
      publicPage.setDefaultTimeout(actionTimeoutMs);
      const routes=(env.QA_ROUTES||"/login,/forgot-password,/reset-password").split(",").filter(Boolean);
      for(const route of routes){
        const label=route.slice(1).replaceAll("/","-");
        for(const viewport of [{width:1440,height:900},{width:375,height:812}]){
          await inspect(publicPage,`${label}-${viewport.width}`,route,viewport);
          if(route!=="/login")continue;
          const password=publicPage.locator("#password"),toggle=publicPage.locator(".password-control button");
          const gap=await password.evaluate(input=>{
            const textRight=input.getBoundingClientRect().right-input.clientLeft-parseFloat(getComputedStyle(input).paddingRight);
            return input.parentElement.querySelector("button").getBoundingClientRect().left-textRight;
          });
          assert.ok(gap>=2,`Password visibility control overlaps the text area at ${viewport.width}px (${gap.toFixed(1)}px gap)`);
          await password.fill("Fictional-QA-vista-1234");
          await toggle.click();
          await publicPage.locator('#password[type="text"]').waitFor();
          assert.equal(await password.inputValue(),"Fictional-QA-vista-1234");
          await toggle.click();
          await publicPage.locator('#password[type="password"]').waitFor();
          await password.clear();
        }
      }
      await publicPage.goto(`${base}/login`,{waitUntil:"domcontentloaded"});
      const locale=publicPage.locator("button.locale-switcher");
      if(await locale.isVisible()){await locale.click();await publicPage.waitForFunction(()=>document.documentElement.lang==="en",null,{timeout:5_000}).catch(()=>null);if(await publicPage.locator("html").getAttribute("lang")!=="en")report.errors.push({kind:"locale",url:"/login",message:"English locale did not activate"});}
      await publicContext.close();
    }else if(env.QA_SCOPE==="routes"){
      const role=env.QA_ROLE||"SALES_MANAGER";
      if(!["SUPER_ADMIN","ADMIN","SALES_DIRECTOR","SALES_MANAGER","SALES_SPECIALIST","SALES_SUPPORT"].includes(role))throw new Error(`Unsupported QA_ROLE ${role}`);
      const identity=await createIdentity(role,env.QA_LABEL||"routes");identities.push(identity);
      const context=await browser.newContext({locale:"zh-CN"});
      await context.addCookies([{name:"crm_session",value:identity.token.access_token,url:base,httpOnly:true,sameSite:"Lax"},{name:"crm_csrf",value:identity.token.csrf_token,url:base,httpOnly:false,sameSite:"Lax"}]);
      const page=await context.newPage();observe(page);page.setDefaultTimeout(actionTimeoutMs);
      const routes=(env.QA_ROUTES||"/dashboard").split(",").filter(Boolean);
      const mobile=new Set((env.QA_MOBILE_ROUTES||"").split(",").filter(Boolean));
      const tablet=new Set((env.QA_TABLET_ROUTES||"").split(",").filter(Boolean));
      if(role==="SUPER_ADMIN"&&env.QA_LABEL==="admin"){
        await page.setViewportSize({width:1440,height:900});
        await page.goto(`${base}/dashboard`,{waitUntil:"networkidle"});
        const adminGroup=page.locator("#main-navigation").getByRole("button",{name:"系统管理",exact:true});
        if(await adminGroup.getAttribute("aria-expanded")!=="true")await adminGroup.click();
        const landing=page.locator('#main-navigation .nav-group a[href="/admin"]');
        if(await landing.getAttribute("data-navigation")!=="document")throw new Error("Admin landing must reload the document");
        await landing.click();
        await page.waitForURL(url=>url.pathname==="/admin");
        const coldAdminLink=page.locator('a[href="/admin/operations"][data-navigation="document"]').first();
        if(await coldAdminLink.getAttribute("data-navigation")!=="document"){
          report.errors.push({kind:"navigation-contract",url:"/admin/operations",message:"Admin submenu is missing its document-navigation boundary"});
        }
        const documentMarker=`admin-cold-navigation-${Date.now()}`;
        await page.evaluate(marker=>{globalThis.__LUMINA_QA_DOCUMENT_MARKER__=marker;},documentMarker);
        await coldAdminLink.click({noWaitAfter:true});
        const navigatedInCurrentTab=await page.waitForURL(url=>url.pathname==="/admin/operations",{timeout:5_000}).then(()=>true).catch(()=>false);
        const retainedDocument=await page.evaluate(marker=>globalThis.__LUMINA_QA_DOCUMENT_MARKER__===marker,documentMarker).catch(()=>false);
        if(!navigatedInCurrentTab){
          report.errors.push({kind:"navigation-cold",url:"/admin/operations",message:"Cold admin submenu click did not navigate in the current tab"});
        }else if(retainedDocument){
          report.errors.push({kind:"navigation-boundary",url:"/admin/operations",message:"Admin submenu still depends on the unreliable client RSC navigation boundary"});
        }else if(context.pages().length!==1){
          report.errors.push({kind:"navigation-tab",url:"/admin/operations",message:"Admin submenu opened an additional browser tab"});
        }else{
          process.stdout.write("[QA] pass cold admin submenu document navigation in current tab\n");
        }
      }
      for(const route of routes){
        const label=route.slice(1).replaceAll("/","-")||"home";
        await inspect(page,`${label}-1440`,route,{width:1440,height:900});
        if(tablet.has(route))await inspect(page,`${label}-1024`,route,{width:1024,height:768});
        if(mobile.has(route))await inspect(page,`${label}-375`,route,{width:375,height:812});
      }
      if(routes.includes("/tasks")){
        await page.goto(`${base}/tasks`,{waitUntil:"networkidle"});
        const mineFilter=page.getByRole("button",{name:"我的任务"});
        await mineFilter.click();
        // The selected view comes from the router. Check both navigation and
        // the rendered state, including a fresh read from the resulting URL.
        await page.waitForURL(url=>url.pathname==="/tasks" && url.searchParams.get("queue")==="mine",{timeout:5000});
        const activeMine=page.getByRole("button",{name:"我的任务",pressed:true});
        await activeMine.waitFor({state:"visible",timeout:5000});
        await page.reload({waitUntil:"networkidle"});
        await activeMine.waitFor({state:"visible",timeout:5000});
        if(new URL(page.url()).searchParams.get("queue")!=="mine" || await mineFilter.getAttribute("aria-pressed")!=="true")
          report.errors.push({kind:"task-filter",url:"/tasks",message:"My tasks filter did not persist"});
      }
      if(routes.includes("/imports")){
        await page.goto(`${base}/imports`,{waitUntil:"networkidle"});
        if(env.QA_LABEL==="audit-final"){
          await page.locator('#import-source-file').setInputFiles({name:"valid-rows.csv",mimeType:"text/csv",buffer:Buffer.from("nameZh,nameEn\n测试,Test\n")});
          await page.waitForFunction(()=>Boolean(document.querySelector(".mapping-grid")),null,{timeout:5_000});
        }
        await page.locator('#import-source-file').setInputFiles({name:"bad-rows.csv",mimeType:"text/csv",buffer:Buffer.from("nameZh,nameEn\n测试,Test,unexpected\n")});
        const errorVisible=await page.waitForFunction(()=>document.querySelector(".import-create")?.textContent?.includes("第 2 行的数据列与表头不符"),null,{timeout:5_000}).then(()=>true).catch(()=>false);
        if(!errorVisible){
          const detail=await page.locator(".import-create").innerText().catch(()=>"unavailable");
          await page.screenshot({path:path.join(output,"imports-malformed-upload.png"),fullPage:true});
          report.errors.push({kind:"import-preflight",url:"/imports",message:`Malformed CSV did not show a row-specific error: ${detail.slice(0,500)}`});
        }
        if(env.QA_LABEL==="audit-final"&&await page.locator(".mapping-grid").count())throw new Error("Invalid file retained the previous import mapping");
      }
      if(env.QA_LABEL==="audit-final"){
        await require("./lib/audit-2026-09-26-browser.cjs")({page,context,identity,base,workspaceId:env.CRM_WORKSPACE_ID,query:qaQuery});
        report.interactions=["task-table-sync","team-view-save-and-reload","invalid-notification-selection","notification-last-page-recovery","valid-then-invalid-import"];
      }
      if(env.QA_LABEL==="audit-round2"){
        await require("./lib/audit-2026-09-26-round2-browser.cjs")({page,identity,base,workspaceId:env.CRM_WORKSPACE_ID,query:qaQuery,output});
        report.interactions=["notification-entry-points","notification-task-detail","notification-refresh","notification-cross-surface-sync","notification-submit-guard","historical-student-repair","import-pagination-failure"];
      }
      if(role==="SUPER_ADMIN"&&routes.includes("/admin/users")){
        await page.setViewportSize({width:1440,height:900});
        await page.goto(`${base}/admin/users`,{waitUntil:"networkidle"});
        await page.getByRole("button",{name:"创建员工账号"}).click();
        const staffDialog=page.locator('dialog.staff-dialog[aria-labelledby="create-staff-title"]');
        await staffDialog.waitFor({state:"visible",timeout:5_000});
        const box=await staffDialog.boundingBox();
        if(!box||Math.abs(box.x+box.width/2-720)>3||Math.abs(box.y+box.height/2-450)>3){
          report.errors.push({kind:"modal-position",url:"/admin/users",message:`Create-staff dialog is not centered: ${JSON.stringify(box)}`});
        }
        await page.keyboard.press("Escape");
        process.stdout.write("[QA] pass centered create-staff dialog\n");
        const statusFilter=page.getByLabel("生命周期");
        const roleFilter=page.getByLabel("角色筛选");
        await Promise.all([
          page.waitForResponse(response=>response.url().includes("/api/admin/users?")&&response.url().includes("role=SUPER_ADMIN")),
          roleFilter.selectOption("SUPER_ADMIN"),
        ]);
        if(await page.locator(".staff-user-row").count()===0){
          report.errors.push({kind:"interaction",url:"/admin/users",message:"Role filter returned no administrator rows"});
        }
        await Promise.all([
          page.waitForResponse(response=>response.url().includes("/api/admin/users?")&&response.url().includes("status=PENDING")),
          statusFilter.selectOption("PENDING"),
        ]);
        const filteredRows=page.locator(".staff-user-row");
        if(await filteredRows.count()===0){
          report.errors.push({kind:"interaction",url:"/admin/users",message:"Pending lifecycle filter returned no awaiting-confirmation rows"});
        }else{
          const actionTrigger=filteredRows.first().locator(".staff-action-trigger");
          await actionTrigger.click();
          const actionMenu=filteredRows.first().locator("[role='menu']");
          await actionMenu.waitFor({state:"visible",timeout:5_000});
          const enabledItem=actionMenu.locator("[role='menuitem']:not(:disabled)").first();
          // StaffActionMenu moves focus on the next animation frame. Visibility can
          // precede that frame. Observe the exact target without setting focus.
          await page.waitForFunction(
            element=>element.isConnected && document.activeElement===element,
            await enabledItem.elementHandle(),{timeout:1_000,polling:"raf"}
          ).catch(error=>{if(error.name!=="TimeoutError")throw error;});
          if(!await enabledItem.evaluate(element=>document.activeElement===element)){
            report.errors.push({kind:"keyboard",url:"/admin/users",message:"Staff action menu did not focus its first enabled item"});
          }
          await page.keyboard.press("ArrowDown");
          if(!await actionMenu.evaluate(element=>element.contains(document.activeElement))){
            report.errors.push({kind:"keyboard",url:"/admin/users",message:"Staff action menu arrow navigation left the menu"});
          }
          await page.keyboard.press("Escape");
          if(!await actionTrigger.evaluate(element=>document.activeElement===element)){
            report.errors.push({kind:"keyboard",url:"/admin/users",message:"Staff action menu did not restore trigger focus after Escape"});
          }
        }
        await Promise.all([
          page.waitForResponse(response=>response.url().includes("/api/admin/users?")&&response.url().includes("status=ALL")&&response.url().includes("role=ALL")),
          roleFilter.selectOption("ALL"),
          statusFilter.selectOption("ALL"),
        ]);
        process.stdout.write("[QA] pass staff lifecycle/role filters and keyboard action menu\n");
        const activeAdminLinks=page.locator("#main-navigation .nav-group a.active");
        if(await activeAdminLinks.count()!==1||await activeAdminLinks.first().getAttribute("href")!=="/admin/workspace"||await page.locator('a[href="/admin/users"][aria-current="page"]').count()!==1){
          report.errors.push({kind:"navigation-active",url:"/admin/users",message:"Admin navigation must highlight only the current child entry"});
        }
        const profileBackground=await page.locator(".profile-trigger > span:first-child").evaluate(element=>getComputedStyle(element).backgroundImage);
        if(!profileBackground.includes("rgb(68, 111, 145)")||!profileBackground.includes("rgb(22, 70, 83)")){
          report.errors.push({kind:"brand-color",url:"/admin/users",message:`Administrator avatar is not using the Professional Teal palette: ${profileBackground}`});
        }
        await page.getByRole("button",{name:"收起导航"}).click();
        await page.locator(".app-frame.sidebar-collapsed").waitFor({state:"visible",timeout:5_000});
        const collapsedWidth=await page.locator("#main-navigation").evaluate(element=>element.getBoundingClientRect().width);
        if(collapsedWidth>80)report.errors.push({kind:"navigation-collapse",url:"/admin/users",message:`Collapsed sidebar remains ${collapsedWidth}px wide`});
        await page.getByRole("button",{name:"展开导航"}).click();
        await page.locator(".app-frame.sidebar-collapsed").waitFor({state:"detached",timeout:5_000});
        process.stdout.write("[QA] pass single-active, collapsible and brand-colored navigation\n");
      }
      if(env.QA_LABEL==="settings"){
        await context.grantPermissions(["clipboard-read","clipboard-write"],{origin:base});
        await page.setViewportSize({width:1440,height:900});
        await page.goto(`${base}/settings/security`,{waitUntil:"networkidle"});
        await page.getByRole("button",{name:"设置二次验证"}).click();
        const qr=page.locator("img.mfa-qr");
        await qr.waitFor({state:"visible",timeout:8_000});
        const qrSource=await qr.getAttribute("src");
        if(!qrSource?.startsWith("data:image/png;base64,"))report.errors.push({kind:"mfa",url:"/settings/security",message:"MFA enrollment did not render a PNG QR data URL"});
        const secret=(await page.locator(".mfa-enrollment code").textContent())?.trim();
        if(!secret)report.errors.push({kind:"mfa",url:"/settings/security",message:"MFA enrollment did not expose the manual secret"});
        else{
          const{qaTotp}=await import("./lib/qa-totp.mjs");
          await page.getByLabel("6 位验证码").fill(qaTotp(secret));
          const verificationResponse=page.waitForResponse(response=>response.url().includes("/api/settings/mfa")&&response.request().method()==="POST",{timeout:8_000});
          await page.getByRole("button",{name:"验证并启用 MFA"}).click();
          const response=await verificationResponse;
          const payload=await response.json().catch(()=>null);
          if(!response.ok()||!Array.isArray(payload?.recoveryCodes))throw new Error(`MFA verification did not return recovery codes (${response.status()}: ${JSON.stringify(payload)})`);
          await page.locator(".recovery-code-grid code").first().waitFor({state:"visible",timeout:8_000});
          const recoveryCount=await page.locator(".recovery-code-grid code").count();
          if(recoveryCount!==10)report.errors.push({kind:"mfa",url:"/settings/security",message:`Expected 10 recovery codes after enrollment, received ${recoveryCount}`});
          await page.getByRole("button",{name:"复制恢复码"}).click();
          await page.getByRole("button",{name:"恢复码已复制。"}).waitFor({state:"visible",timeout:5_000});
        }
        process.stdout.write("[QA] pass MFA QR, recovery-code enrollment and copy feedback\n");
      }
      if(env.QA_VALIDATE_TURNSTILE_POLICY==="1")await checkTurnstilePolicy(browser,page,identity);
      await context.close();
    }else if(env.QA_SCOPE==="notification"){
      const identity=await createIdentity("SALES_MANAGER","notification");identities.push(identity);
      const context=await browser.newContext({locale:"zh-CN"});
      await context.addCookies([{name:"crm_session",value:identity.token.access_token,url:base,httpOnly:true,sameSite:"Lax"},{name:"crm_csrf",value:identity.token.csrf_token,url:base,httpOnly:false,sameSite:"Lax"}]);
      const page=await context.newPage();observe(page);page.setDefaultTimeout(actionTimeoutMs);
      await page.goto(`${base}/settings/notifications`,{waitUntil:"networkidle"});
      const securityEmail=page.getByRole("checkbox",{name:"系统与安全 · 邮件"});
      const securityInApp=page.getByRole("checkbox",{name:"系统与安全 · 站内"});
      if(!await securityEmail.isVisible()||!await securityInApp.isVisible())report.errors.push({kind:"interaction",url:"/settings/notifications",message:"Security notification channel controls are unavailable"});
      else if(await securityEmail.isChecked()&&await securityInApp.isChecked()){
        await securityEmail.evaluate(element=>element.click());
        await page.waitForFunction(()=>document.querySelector('input[aria-label="系统与安全 · 站内"]')?.disabled);
        if(!await securityInApp.isDisabled())report.errors.push({kind:"interaction",url:"/settings/notifications",message:"The final security notification channel can be disabled"});
      }else{
        const lastChannel=await securityEmail.isChecked()?securityEmail:securityInApp;
        if(!await lastChannel.isDisabled())report.errors.push({kind:"interaction",url:"/settings/notifications",message:"The final security notification channel is not protected"});
      }
      process.stdout.write("[QA] pass security notification invariant\n");
      await page.locator(".profile-trigger").click();
      const signOut=page.locator(".profile-signout");
      if(!await signOut.isVisible()){
        report.errors.push({kind:"interaction",url:"/settings/notifications",message:"Secure sign-out action is unavailable"});
      }else{
        const responsePromise=page.waitForResponse(response=>response.url().includes("/api/auth/logout")&&response.request().method()==="POST",{timeout:8_000});
        await signOut.click();
        const response=await responsePromise;
        if(response.status()!==204)report.errors.push({kind:"interaction",url:"/api/auth/logout",message:`Secure sign-out returned ${response.status()} instead of 204`});
        await page.waitForURL(url=>url.pathname==="/login",{timeout:8_000}).catch(()=>report.errors.push({kind:"interaction",url:"/api/auth/logout",message:"Secure sign-out did not navigate to login"}));
      }
      report.pages.push({label:"security-channel-and-signout",route:"/settings/notifications",viewport:page.viewportSize()});
      process.stdout.write("[QA] pass CSRF-authenticated secure sign-out\n");
      await context.close();
    }else if(env.QA_SCOPE==="workflows"){
      const identity=await createIdentity("SALES_MANAGER","workflows");identities.push(identity);
      const scenario=await seedV210Scenario(identity);scenarios.set(identity.id,scenario);
      const context=await browser.newContext({locale:"zh-CN"});
      await context.addCookies([{name:"crm_session",value:identity.token.access_token,url:base,httpOnly:true,sameSite:"Lax"},{name:"crm_csrf",value:identity.token.csrf_token,url:base,httpOnly:false,sameSite:"Lax"}]);
      const page=await context.newPage();observe(page);page.setDefaultTimeout(actionTimeoutMs);
      await exerciseV210Workflows(page,scenario);
      await page.setViewportSize({width:375,height:812});await page.goto(`${base}/dashboard`,{waitUntil:"networkidle"});const menu=page.locator("button.mobile-menu");
      if(await menu.isVisible()){await menu.focus();await menu.press("Enter");if(await menu.getAttribute("aria-expanded")!=="true")report.errors.push({kind:"keyboard",url:"/dashboard",message:"Mobile menu did not open from keyboard"});await page.keyboard.press("Escape");}
      await page.setViewportSize({width:1440,height:900});await page.goto(`${base}/schools`,{waitUntil:"networkidle"});
      const drawerTrigger=page.locator(".page-actions button.primary-button").first();
      if(!await drawerTrigger.isVisible())report.errors.push({kind:"keyboard",url:"/schools",message:"Expected drawer trigger is not visible"});
      else{
        await drawerTrigger.focus();await drawerTrigger.click();
        const dialog=page.locator("[role='dialog'].record-drawer").first();
        await dialog.waitFor({state:"visible",timeout:5_000});
        if(!await dialog.evaluate(element=>element.contains(document.activeElement)))report.errors.push({kind:"keyboard",url:"/schools",message:"Focus did not enter record drawer"});
        await page.keyboard.press("Escape");await dialog.waitFor({state:"hidden",timeout:5_000});
        if(!await drawerTrigger.evaluate(element=>document.activeElement===element))report.errors.push({kind:"keyboard",url:"/schools",message:"Drawer trigger focus was not restored"});
      }
      report.pages.push({label:"workflow-and-keyboard",route:"/schools",viewport:page.viewportSize()});
      process.stdout.write("[QA] pass workflow and keyboard interactions\n");
      await context.close();
    }else if(env.QA_SCOPE==="support"){
      const support=await createIdentity("SALES_SUPPORT","support-targeted");identities.push(support);
      const supportContext=await browser.newContext({locale:"zh-CN"});
      await supportContext.addCookies([{name:"crm_session",value:support.token.access_token,url:base,httpOnly:true,sameSite:"Lax"},{name:"crm_csrf",value:support.token.csrf_token,url:base,httpOnly:false,sameSite:"Lax"}]);
      const supportPage=await supportContext.newPage();observe(supportPage);supportPage.setDefaultTimeout(actionTimeoutMs);
      await supportPage.goto(`${base}/dashboard`,{waitUntil:"networkidle"});
      const forbiddenLinks=await supportPage.locator('a[href="/imports"],a[href="/duplicates"],a[href="/data-quality"],a[href^="/admin"]').count();
      if(forbiddenLinks)report.errors.push({kind:"permission",url:"/dashboard",message:`Support role exposes ${forbiddenLinks} forbidden navigation link(s)`});
      await supportPage.goto(`${base}/imports`,{waitUntil:"networkidle"});
      if(new URL(supportPage.url()).pathname!=="/dashboard")report.errors.push({kind:"permission",url:"/imports",message:`Support direct route was not redirected (${supportPage.url()})`});
      await inspect(supportPage,"support-leads-1440","/leads",{width:1440,height:900});
      await supportContext.close();
    }else if(env.QA_SCOPE==="admin-security"){
      const admin=await createIdentity("SUPER_ADMIN","admin-targeted");identities.push(admin);
      const adminContext=await browser.newContext({locale:"zh-CN"});
      await adminContext.addCookies([{name:"crm_session",value:admin.token.access_token,url:base,httpOnly:true,sameSite:"Lax"},{name:"crm_csrf",value:admin.token.csrf_token,url:base,httpOnly:false,sameSite:"Lax"}]);
      const adminPage=await adminContext.newPage();observe(adminPage);
      adminPage.setDefaultTimeout(actionTimeoutMs);
      await inspect(adminPage,"admin-security-1440","/admin/security",{width:1440,height:900});
      await inspect(adminPage,"admin-security-375","/admin/security",{width:375,height:812});
      await adminContext.close();
    }else{
    const publicContext=await browser.newContext({locale:"zh-CN"});
    const publicPage=await publicContext.newPage();observe(publicPage);
    publicPage.setDefaultTimeout(actionTimeoutMs);
    await inspect(publicPage,"login-1440","/login",{width:1440,height:900});
    await inspect(publicPage,"login-375","/login",{width:375,height:812});
    await inspect(publicPage,"forgot-password-1440","/forgot-password",{width:1440,height:900});
    await inspect(publicPage,"forgot-password-375","/forgot-password",{width:375,height:812});
    await inspect(publicPage,"reset-password-1440","/reset-password",{width:1440,height:900});
    await inspect(publicPage,"reset-password-375","/reset-password",{width:375,height:812});
    const locale=publicPage.locator("button.locale-switcher");
    if(await locale.isVisible()){await locale.click();await publicPage.waitForFunction(()=>document.documentElement.lang==="en",null,{timeout:5_000}).catch(()=>null);await publicPage.waitForLoadState("networkidle",{timeout:5_000}).catch(()=>null);if(await publicPage.locator("html").getAttribute("lang")!=="en")report.errors.push({kind:"locale",url:"/login",message:"English locale did not activate"});}
    await publicContext.close();
    const identity=await createIdentity("SALES_MANAGER","manager");identities.push(identity);
    const scenario=await seedV210Scenario(identity);scenarios.set(identity.id,scenario);
    const context=await browser.newContext({locale:"zh-CN"});
    await context.addCookies([{name:"crm_session",value:identity.token.access_token,url:base,httpOnly:true,sameSite:"Lax"},{name:"crm_csrf",value:identity.token.csrf_token,url:base,httpOnly:false,sameSite:"Lax"}]);
    const page=await context.newPage();observe(page);
    page.setDefaultTimeout(actionTimeoutMs);
    const routes=["/dashboard","/schools","/people","/calendar","/tasks","/messages","/products","/finance","/imports","/duplicates","/data-quality","/students","/households","/guardian-portal","/progression","/leads","/growth","/opportunities","/contracts","/sales/performance","/sales/allocation","/analytics/consumption","/automation","/ai","/privacy-requests","/reports","/reports/exports","/reports/marketing","/help","/settings/profile","/settings/account","/settings/notifications","/settings/security","/settings/privacy"];
    for(const route of routes)await inspect(page,`${route.slice(1).replaceAll("/","-")}-1440`,route,{width:1440,height:900});
    for(const route of ["/dashboard","/finance","/imports","/students"])await inspect(page,`${route.slice(1)}-1024`,route,{width:1024,height:768});
    for(const route of ["/dashboard","/calendar","/messages","/finance","/imports","/duplicates","/data-quality","/students","/households","/leads","/opportunities","/contracts","/guardian-portal","/analytics/consumption","/reports","/reports/exports","/help"])await inspect(page,`${route.slice(1).replaceAll("/","-")}-375`,route,{width:375,height:812});
    for(const route of ["/settings/notifications","/settings/security","/settings/privacy"])await inspect(page,`${route.slice(1).replaceAll("/","-")}-375`,route,{width:375,height:812});
    await page.setViewportSize({width:1440,height:900});
    await page.goto(`${base}/settings/notifications`,{waitUntil:"networkidle"});
    const securityEmail=page.getByRole("checkbox",{name:"系统与安全 · 邮件"});
    const securityInApp=page.getByRole("checkbox",{name:"系统与安全 · 站内"});
    if(!await securityEmail.isVisible()||!await securityInApp.isVisible()){
      report.errors.push({kind:"interaction",url:"/settings/notifications",message:"Security notification channel controls are unavailable"});
    }else{
      const emailChecked=await securityEmail.isChecked();
      const inAppChecked=await securityInApp.isChecked();
      if(!emailChecked&&!inAppChecked){
        report.errors.push({kind:"interaction",url:"/settings/notifications",message:"Both security notification channels are disabled"});
      }else if(emailChecked&&inAppChecked){
        await securityEmail.evaluate(element=>element.click());
        await page.waitForFunction(()=>document.querySelector('input[aria-label="系统与安全 · 站内"]')?.disabled);
        if(!await securityInApp.isDisabled())report.errors.push({kind:"interaction",url:"/settings/notifications",message:"The final security notification channel can be disabled"});
      }else{
        const lastChannel=emailChecked?securityEmail:securityInApp;
        if(!await lastChannel.isDisabled())report.errors.push({kind:"interaction",url:"/settings/notifications",message:"The final security notification channel is not protected"});
      }
    }
    await exerciseV210Workflows(page,scenario);
    await page.setViewportSize({width:375,height:812});await page.goto(`${base}/dashboard`,{waitUntil:"networkidle"});const menu=page.locator("button.mobile-menu");
    if(await menu.isVisible()){await menu.focus();await menu.press("Enter");await page.waitForFunction(()=>document.querySelector("button.mobile-menu")?.getAttribute("aria-expanded")==="true",null,{timeout:3_000}).catch(()=>null);if(await menu.getAttribute("aria-expanded")!=="true")report.errors.push({kind:"keyboard",url:"/dashboard",message:"Mobile menu did not open from keyboard"});await page.keyboard.press("Escape");}
    await page.setViewportSize({width:1440,height:900});await page.goto(`${base}/schools`,{waitUntil:"networkidle"});
    const drawerTrigger=page.locator(".page-actions button.primary-button").first();
    if(!await drawerTrigger.isVisible()){
      report.errors.push({kind:"keyboard",url:"/schools",message:"Expected drawer trigger is not visible"});
    }else{
      await drawerTrigger.focus();await drawerTrigger.click();
      const dialog=page.locator("[role='dialog'].record-drawer").first();
      await dialog.waitFor({state:"visible",timeout:5_000}).catch(()=>null);
      if(!await dialog.isVisible())report.errors.push({kind:"keyboard",url:"/schools",message:"Record drawer did not open"});
      else{
        const focusInside=await dialog.evaluate(element=>element.contains(document.activeElement));
        if(!focusInside)report.errors.push({kind:"keyboard",url:"/schools",message:"Focus did not enter record drawer"});
        await page.keyboard.press("Escape");await dialog.waitFor({state:"hidden",timeout:5_000}).catch(()=>null);
        if(await dialog.isVisible())report.errors.push({kind:"keyboard",url:"/schools",message:"Escape did not close record drawer"});
        if(!await drawerTrigger.evaluate(element=>document.activeElement===element))report.errors.push({kind:"keyboard",url:"/schools",message:"Drawer trigger focus was not restored"});
      }
    }
    await context.close();
    const admin=await createIdentity("SUPER_ADMIN","admin");identities.push(admin);
    const adminContext=await browser.newContext({locale:"zh-CN"});
    await adminContext.addCookies([{name:"crm_session",value:admin.token.access_token,url:base,httpOnly:true,sameSite:"Lax"},{name:"crm_csrf",value:admin.token.csrf_token,url:base,httpOnly:false,sameSite:"Lax"}]);
    const adminPage=await adminContext.newPage();observe(adminPage);
    adminPage.setDefaultTimeout(actionTimeoutMs);
    await inspect(adminPage,"admin-operations-1440","/admin/operations",{width:1440,height:900});
    await inspect(adminPage,"admin-operations-375","/admin/operations",{width:375,height:812});
    await inspect(adminPage,"admin-dashboard-1440","/admin",{width:1440,height:900});
    await inspect(adminPage,"admin-dashboard-375","/admin",{width:375,height:812});
    await inspect(adminPage,"admin-approvals-1440","/admin/approvals",{width:1440,height:900});
    await inspect(adminPage,"admin-approvals-375","/admin/approvals",{width:375,height:812});
    await inspect(adminPage,"admin-users-1440","/admin/users",{width:1440,height:900});
    await inspect(adminPage,"admin-users-375","/admin/users",{width:375,height:812});
    await inspect(adminPage,"admin-security-1440","/admin/security",{width:1440,height:900});
    await inspect(adminPage,"admin-security-375","/admin/security",{width:375,height:812});
    await adminContext.close();
    const support=await createIdentity("SALES_SUPPORT","support");identities.push(support);
    const supportContext=await browser.newContext({locale:"zh-CN"});
    await supportContext.addCookies([{name:"crm_session",value:support.token.access_token,url:base,httpOnly:true,sameSite:"Lax"},{name:"crm_csrf",value:support.token.csrf_token,url:base,httpOnly:false,sameSite:"Lax"}]);
    const supportPage=await supportContext.newPage();observe(supportPage);
    supportPage.setDefaultTimeout(actionTimeoutMs);
    await supportPage.goto(`${base}/dashboard`,{waitUntil:"networkidle"});
    const forbiddenLinks=await supportPage.locator('a[href="/imports"],a[href="/duplicates"],a[href="/data-quality"],a[href^="/admin"]').count();
    if(forbiddenLinks)report.errors.push({kind:"permission",url:"/dashboard",message:`Support role exposes ${forbiddenLinks} forbidden navigation link(s)`});
    await supportPage.goto(`${base}/imports`,{waitUntil:"networkidle"});
    if(new URL(supportPage.url()).pathname!=="/dashboard")report.errors.push({kind:"permission",url:"/imports",message:`Support direct route was not redirected (${supportPage.url()})`});
    await inspect(supportPage,"support-leads-1440","/leads",{width:1440,height:900});
    await supportContext.close();
    }
  }catch(error){
    report.errors.push({kind:"execution",url:"",message:String(error instanceof Error?error.message:error).slice(0,1000)});
    throw error;
  }finally{
    for(const identity of identities){
      try{
        await cleanupV210Scenario(identity,scenarios.get(identity.id));
        if(scenarios.has(identity.id))await qaQuery("delete from public.mutation_receipts where workspace_id=$1 and created_by=$2",[env.CRM_WORKSPACE_ID,identity.id]);
        await qaQuery("update public.audit_events set actor_id=null where actor_id=$1",[identity.id]);
        await qaQuery("delete from app_auth.accounts where id=$1",[identity.id]);
        report.identity.cleaned+=1;
      }catch(error){
        report.errors.push({kind:"cleanup",url:"",message:String(error instanceof Error?error.message:error).slice(0,300)});
      }
    }
    if(report.identity.cleaned!==report.identity.created)report.errors.push({kind:"cleanup",url:"",message:`QA identity cleanup incomplete (${report.identity.cleaned}/${report.identity.created})`});
    await browser.close();
    report.durationMs=Date.now()-Date.parse(report.runAt);
    fs.writeFileSync(path.join(output,"report.json"),JSON.stringify(report,null,2));
  }
  if(report.errors.length)throw new Error(`Chromium 1260 QA failed with ${report.errors.length} issue(s); see ${path.join(output,"report.json")}`);
  process.stdout.write(`Chromium 1260 QA passed ${report.pages.length} page/viewport checks with ${report.browserVersion}.\n`);
}
main().catch(error=>{console.error(error.stack||error.message);process.exitCode=1;});
