import assert from 'node:assert/strict';
import { randomBytes,randomUUID as id } from 'node:crypto';
import { copyFileSync,readdirSync,readFileSync,writeFileSync,mkdirSync } from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import identity from './lib/qa-identity.cjs';
import {readDatabaseSchema,applicationRollbackDecision} from './lib/deployment-schema.mjs';
import pg from 'pg';
import {hash} from 'argon2';
import rt from './lib/chromium-runtime-path.cjs';
import {qaTotp} from './lib/qa-totp.mjs';
import {isolatedDatabase,productionServer} from './lib/synthetic-stack.mjs';
const out=process.env.QA_OUTPUT_DIR;
assert.ok(out && process.env.QA_RUN_PHASE==='finance-setup');
const runAt=new Date().toISOString(),actions=[],pages=[],errors=[];
function passed(name){actions.push(name);console.log('PASS finance',name);}
const {env,run,dispose}=await isolatedDatabase();
const ws=id(),base=env.APP_URL;
env.CRM_WORKSPACE_ID=ws;
env.NODE_ENV='test';
env.MIGRATION_DATABASE_URL=env.DATABASE_ADMIN_URL;
const db=new pg.Client({connectionString:env.DATABASE_ADMIN_URL,statement_timeout:15000});
const query=async(sql,values)=>(await db.query(sql,values)).rows;
let stop,browser;
try {
 await db.connect();
 run(process.execPath,['scripts/db-bootstrap.mjs']);
 // Use the real migrator twice. Temporary copies are owned and removed by the isolated stack.
 const oldRoot=path.dirname(env.OBJECT_STORAGE_LOCAL_ROOT);
 const files=readdirSync('db/migrations').filter(f=>f.endsWith('.sql')).sort();
 const old=files.filter(name=>name<'202612310187');
 assert.equal(old.length,191);
 mkdirSync(path.join(oldRoot,'db/migrations'),{recursive:true});
 mkdirSync(path.join(oldRoot,'scripts'));
 for(const name of old)copyFileSync('db/migrations/'+name,path.join(oldRoot,'db/migrations',name));
 const migrator=path.join(oldRoot,'scripts/db-migrate.mjs');
 copyFileSync('scripts/db-migrate.mjs',migrator);
 run(process.execPath,[migrator]);
 await query("insert into workspaces(id,name,slug,turnstile_enabled) values($1,'Training Lab','lab',false)",[ws]);
 const staff=async(role,name)=>{
  const uid=id(),password="L!7"+randomBytes(25).toString('hex');
  await query("insert into app_auth.accounts(id,email,username,must_change_password,email_confirmed_at) values($1,$2,$3,false,now())",[uid,uid+'@example.invalid',name]);
  await query("insert into app_auth.password_credentials(user_id,password_hash,parameters) values($1,$2,$3)",[uid,await hash(password),{algorithm:'argon2id'}]);
  await query("insert into user_profiles(user_id,username,display_name_zh,display_name_en) values($1,$2::text,$2,$2)",[uid,name]);
  await query("insert into workspace_memberships(workspace_id,user_id,role,must_change_password) values($1,$2,$3,false)",[ws,uid,role]);
  return {uid,name,password};
 };
 // Policy owner initiates. The super administrator independently checks.
 const owner=await staff("ADMIN","lab-manager"),admin=await staff("SUPER_ADMIN","lab-owner");
 await query("insert into organizations(workspace_id,name_zh,name_en,owner_id,created_by) select $1,'示例学校 '||n,'Example School '||n,$2,$2 from generate_series(1,27) n",[ws,admin.uid]);
 const accounts=()=>query('select id,name_zh,owner_id from organizations where workspace_id=$1 order by id',[ws]);
 const before=await accounts();assert.equal(before.length,27);
 const previousImageSchema=await readDatabaseSchema(db);
 run(process.execPath,['scripts/db-migrate.mjs']);
 assert.deepEqual(await accounts(),before);
 const database=await readDatabaseSchema(db);
 assert.equal(applicationRollbackDecision({migrationState:'COMPLETED',database,previousImageSchema}).status,'UNSAFE');
 assert.deepEqual(await query('select name,checksum from app_meta.schema_migrations order by name'),files.map(name=>({
  name,checksum:createHash('sha256').update(readFileSync('db/migrations/'+name)).digest('hex')
 })));
 console.log('upgrade',old.length,files.length,'original accounts preserved, ledger and rollback checked');
 passed('upgrade');
 stop=await productionServer(env);
 browser=await rt.launchChromium1260(rt.chromium1260Path());
 const shot=async(p,name)=>{
  await p.waitForTimeout(400);
  pages.push({name,address:new URL(p.url()).pathname,width:p.viewportSize().width,lang:await p.locator('html').getAttribute('lang')});
  await p.screenshot({path:out+'/'+name+'.png',fullPage:await p.locator('[role=dialog]:visible').count()===0});
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 };
 const login=async(actor,lang='zh-CN',challenge=false)=>{
  const ctx=await browser.newContext({viewport:{width:1440,height:990}});
  await ctx.addCookies([{name:'lumina-locale',value:lang,url:base}]);
  const p=await ctx.newPage();p.setDefaultTimeout(12000);
  p.on('pageerror',e=>errors.push(e.name));
  console.log('Login',actor.name,lang);
  await p.goto(base+'/login');
  await p.fill('[name=identifier]',actor.name);await p.fill('[name=password]',actor.password);
  await p.waitForSelector('.captcha-status.verified',{timeout:85000}).catch(async e=>{console.log('captcha',await p.locator('.captcha-status').textContent());throw e});
  await p.click('.auth-submit');
  await p.waitForURL('**/'+(challenge?'mfa-challenge':'mfa-setup'));
  for(const url of ['/api/product-costs','/api/product-economics','/api/revenue/configuration']){
   const denied=await ctx.request.get(base+url);
   assert.equal(denied.status(),403);
   const payload=await denied.json();
   assert.equal(payload.code,'MFA_REQUIRED');
   assert.equal(payload.error.details.verification,challenge?'challenge':'setup');
  }
  if(challenge)return p;
  const secret=(await p.locator('.mfa-enrollment code').textContent()).trim();
  await p.fill('[name=code]',qaTotp(secret));await p.click('.auth-submit');
  await p.waitForSelector('.recovery-code-reveal');
  if(lang==='en'){
   const csrf=(await ctx.cookies()).find(c=>c.name==='crm_csrf').value;
   const pref=await ctx.request.patch(base+'/api/settings',{headers:{origin:base,'x-csrf-token':csrf},data:{section:'locale',locale:lang}});
   assert.ok(pref.ok());
  }
  return p;
 };
 const config=async p=>{
  await p.goto(base+'/finance/revenue');
  await p.getByRole('button',{name:/^(收入配置|Revenue configuration)$/}).first().click();
 };
 const refs=['cutoff_reference','correction_reference','retention_reference','authority_reference'];
 const fill=async p=>{
  await p.fill('[name=legal_name]','示例教学中心');
  await p.selectOption('[name=accounting_framework]','CASSBE');
  for(const [i,ref] of refs.entries())await p.fill('[name='+ref+']','《示例管理制度》v1 第 '+(i+1)+' 节');
  await p.selectOption('[name=owner]',owner.uid);
  assert.ok(await p.locator('[name=approver] option[value="'+owner.uid+'"]').isDisabled());
  await p.selectOption('[name=approver]',admin.uid);
  await p.locator('.revenue-currency input').fill('CNY');
  await p.getByRole('option',{name:'CNY',exact:true}).click();
  await p.locator('[name=legal_name]').click();
 };
 const endpoint='/api/revenue/configuration';
 const p=await login(owner);
 const r=await login(admin,'en');
 const challenge=await login(owner,'zh-CN',true);
 await challenge.waitForSelector('.mfa-code-field input');
 await shot(challenge,'session-aal1');
 passed('mfa');
 const request=async(tab,url,body)=>{
  const cookies=await tab.context().cookies();
  const result=body?await tab.request.post(base+url,{headers:{origin:base,'x-csrf-token':cookies.find(c=>c.name==='crm_csrf').value},data:body}):await tab.request.get(base+url);
  return {code:result.status(),json:await result.json()};
 };
 const scope=async(tab,page,reason,name,width=1440)=>{
  await tab.setViewportSize({width,height:990});
  const response=tab.waitForResponse(res=>new URL(res.url()).pathname==='/api/'+page.split('?')[0]);
  await tab.goto(base+'/'+page);
  const result=await response;
  assert.equal(result.status(),reason?403:200);
  if(reason){
   await tab.locator('[data-reason="'+reason+'"]').waitFor();
   assert.equal(await tab.locator('main a[href="/mfa-challenge"]').count(),0);
   assert.ok(await tab.locator('main a[href="/finance/revenue"]').isVisible());
  }else{
   await tab.getByText('示例教学中心',{exact:false}).first().waitFor({state:'attached'});
  }
  if(tab===r)assert.equal(await tab.locator('html').getAttribute('lang'),'en');
  if(name&&page==='product-economics'&&!reason){
   await tab.selectOption('select[name=entity]',entity);
   await tab.selectOption('select[name=currency]','CNY');
  }
  if(name)await shot(tab,name);
  return result.json();
 };
 for(const page of ['product-costs','product-economics'])await scope(p,page,'EMPTY','empty-'+page);
 passed('empty');
 // An already open workspace can outlive its elevated session. Switch only the
 // same synthetic user's browser cookies, retaining the real AAL1 session.
 await p.goto(base+'/finance/revenue');
 await shot(p,'income-empty');
 const elevated=await p.context().cookies();
 await p.context().addCookies(await challenge.context().cookies());
 await p.getByRole('button',{name:'收入配置',exact:true}).first().click();
 await p.locator('[role=dialog] a[href="/mfa-challenge"]').waitFor();
 await shot(p,'verify-session');
 await p.context().addCookies(elevated);
 await config(p);
 await p.waitForSelector('[name=legal_name]');
 await p.keyboard.press('Escape');
 await p.locator('[role=dialog]').waitFor({state:'hidden'});
 await config(p);await fill(p);
 const drawer=tab=>tab.locator('[role=dialog]');
 const save=tab=>drawer(tab).locator('.drawer-actions button');
 const post=async(tab,status=200)=>{
  const response=tab.waitForResponse(res=>res.url().endsWith(endpoint)&&res.request().method()==='POST');
  await save(tab).click();
  const res=await response,body=await res.json();
  assert.equal(res.status(),status,'configuration '+status+' vs '+res.status()+' '+body.code);
  if(status!==200){
   assert.ok(body.error.requestId);
   assert.equal(body.error.requestId,res.headers()['x-request-id']);
   assert.equal(await drawer(tab).locator('a[href^="/mfa-"]').count(),0);
  }else assert.equal(body.accepted,true);
  return {body,input:res.request().postDataJSON()};
 };
 const account=p.locator('[name=legal_name]'),ref=p.locator('[name=cutoff_reference]');
 assert.match(await drawer(p).innerText(),/AAL2/);
 await shot(p,'configuration');
 await p.setViewportSize({width:390,height:870});
 await account.focus();await shot(p,'configuration-mobile');
 await p.setViewportSize({width:1440,height:990});
 await drawer(p).locator('.revenue-responsibilities').scrollIntoViewIfNeeded();
 await shot(p,'responsibilities');
 await p.locator('.revenue-currency .multi-selection-summary button').click();
 assert.equal((await post(p,400)).body.error.details.field,'data.profile.allowed_currencies');
 await p.waitForSelector('.revenue-currency input:focus[aria-invalid=true]');
 await shot(p,'currency-error');
 await p.locator('.revenue-currency input').fill('CNY');
 await p.getByRole('option',{name:'CNY',exact:true}).click();
 await ref.fill('   ');
 const invalid=await post(p,400);
 assert.equal(invalid.body.error.details.field,'data.profile.cutoff_reference');
 await p.waitForSelector('[name=cutoff_reference]:focus[aria-invalid=true]');
 assert.ok(await ref.evaluate(node=>node.getAttribute('aria-describedby').split(' ').some(v=>document.getElementById(v)?.classList.contains('field-error'))));
 assert.equal(await account.inputValue(),'示例教学中心');
 await shot(p,'field-error');
 await p.keyboard.press('Tab');assert.ok(await p.locator('[name=correction_reference]:focus').count());
 await ref.fill('《示例管理制度》v1 第 1 节');
 const valid=structuredClone(invalid.input);
 valid.data.profile.cutoff_reference=await ref.inputValue();
 const cases=[
  [{profile:{allowed_currencies:['人民币']}},'data.profile.allowed_currencies','currency'],
  [{profile:{allowed_currencies:['ZZZ']}},'data.profile.allowed_currencies','currency'],
  [{profile:{correction_reference:'a'.repeat(201)}},'data.profile.correction_reference','length'],
  [{approver:owner.uid},'data.approver','distinct']
 ];
 for(const [change,field,reason] of cases){
  const data={...valid.data,...change,profile:{...valid.data.profile,...change.profile}};
  const result=await request(p,endpoint,{...valid,data,requestKey:id()});
  assert.equal(result.code,400);assert.equal(result.json.code,'REVENUE_INPUT_INVALID');
  assert.deepEqual(result.json.error.details.issues,[{path:field,reason}]);
  assert.ok(!JSON.stringify(result.json).includes('示例教学中心'));
 }
 passed('fields');
 const rows=()=>query('select reporting_entity_id,status,revision from revenue_reporting_profiles where workspace_id=$1',[ws]);
 assert.equal((await rows()).length,0);
 // Commit in the real server, lose only the reply. Retry must keep the exact original intent.
 let original;
 await p.route('**'+endpoint,async route=>{
  assert.equal(route.request().method(),'POST');
  original=route.request().postData();
  const reply=await route.fetch();assert.equal(reply.status(),200);
  await route.abort('failed');
 },{times:1});
 await save(p).click();
 await p.getByRole('button',{name:'用原请求重试'}).waitFor();
 assert.equal((await rows()).length,1);
 await shot(p,'retry-original');
 const retry=await post(p);
 assert.equal(JSON.stringify(retry.input),original);
 const ledger=await query("select operation from mutation_receipts where workspace_id=$1 and request_key=$2",[ws,retry.input.requestKey]);
 assert.deepEqual(ledger,[{operation:'REVENUE_ADMIN_CONFIGURATION'}]);
 assert.equal((await rows()).length,1);
 passed('uncertain');
 const entity=retry.input.entity;
 const status=async(tab,value)=>{
  await tab.locator('[data-profile-status="'+value+'"]').waitFor();
  const list=await rows();
  assert.deepEqual(list.map(x=>[x.reporting_entity_id,x.status]),[[entity,value]]);
  console.log('profile',value,list[0].revision);
 };
 const capture=async(tab,key,width=1920,height=946,view="queue")=>{
  const t=await tab.context().newPage();
  t.setDefaultTimeout(12000);
  await t.setViewportSize({width,height});
  await t.goto(base+'/finance/revenue?entity='+entity+'&tab='+view);
  await t.locator('button[aria-current="page"],[data-income-tabs] [aria-current="page"],[data-revenue-tab][aria-selected="true"]').first().waitFor();
  await t.evaluate(()=>document.fonts.ready);
  await t.waitForTimeout(480);
  const geometry=await t.evaluate(()=>{
   const box=n=>{if(!n)return null;const {x,y,width,height}=n.getBoundingClientRect();return [x,y,width,height].map(Math.round)};
   const root=document.querySelector('[data-revenue-workspace],section[class*="workspace"]:has(form[class*="filters"]),section[class*="workspace"]:has([aria-current="page"])');
   return Object.fromEntries(Object.entries({workspace:root,heading:root?.firstElementChild,entity:root?.querySelector('[data-income-context]'),tabs:root?.querySelector('nav,[data-income-tabs]'),empty:root?.querySelector('[class*="emptyContext"],[data-income-empty]'),filters:root?.querySelector('form[class*="filters"],[data-income-filters]'),...Object.fromEntries([...(root?.querySelectorAll('form[class*="filters"] :is(input,select,button),[data-income-filters] :is(input,select,button)')??[])].map((n,i)=>['control'+i,n]))}).map(([k,n])=>[k,box(n)]));
  });
  writeFileSync(out+'/income-'+key+'.json',JSON.stringify(geometry));
  for(const field of ["heading","entity","tabs","filters","empty"]){
   if(!geometry[field])continue;
   assert.deepEqual(geometry[field].filter((_,i)=>i%2===0),geometry.workspace.filter((_,i)=>i%2===0),key+' '+field);
  }
  if(view==="queue"){
   assert.ok(geometry.filters&&geometry.tabs&&geometry.entity&&geometry.heading);
   if(width>=1280)for(const k of [1,2,3,4])assert.deepEqual(
    [geometry["control"+k][1],geometry["control"+k][3]],[geometry.control0[1],geometry.control0[3]],key+' control '+k);
   if(key!=='posted'){
    assert.ok(geometry.empty);
    assert.equal(await t.locator('[data-revenue-workspace] nav:not([data-income-tabs]),[data-revenue-workspace] dl[class*="summary"]').count(),0);
   }
  }
  await shot(t,'income-'+key);
  await t.close();
 };
 await capture(p,"draft");
 await capture(p,"mobile",390,870);
 await status(p,'DRAFT');
 const controls=tab=>tab.locator('[data-controls]');
 const openControls=async(tab,mode)=>{
  await tab.locator('[data-control-panel]').click();
  await tab.locator('[data-controls="'+mode+'"]').waitFor();
 };
 const apiAction=async(tab,button,route=endpoint)=>{
  const next=tab.waitForResponse(res=>res.request().method()==="POST"&&new URL(res.url()).pathname===route&&res.request().postDataJSON().op!=="READ");
  await button.click();
  const res=await next;
  assert.equal(res.status(),200,route+' '+(await res.json()).code);
  return res.request().postDataJSON();
 };
 const confirm=async(tab,op)=>{
  const button=controls(tab).locator('button[value="'+op+'"]');
  await controls(tab).locator('form').filter({has:tab.locator('button[value="'+op+'"]')}).locator('[name=reference]').fill('TEST-CONTROL-'+op);
  if(op==="CONTROL_PROPOSE")await controls(tab).locator('[name=confirmed]').check();
  const input=await apiAction(tab,button);
  await controls(tab).locator('[data-feedback]').waitFor();
  return input;
 };
 await p.setViewportSize({width:1440,height:1190});
 await openControls(p,"THREE_PERSON");
 await controls(p).locator('[name=checker]').selectOption(admin.uid);
 await controls(p).locator('[name=mode]').selectOption('TWO_PERSON');
 await shot(p,'control-selection');
 const modeInput=await confirm(p,"CONTROL_PROPOSE");
 await p.locator('[data-pending=MODE]').waitFor();
 assert.equal((await request(p,endpoint,modeInput)).code,200);
 assert.equal((await request(challenge,endpoint,modeInput)).code,403);
 await shot(p,'mode-pending');
 await drawer(p).getByRole('button',{name:'返回主体配置'}).click();

 // Edit, withdraw, return and resubmit the same entity. The mode proposal remains pending.
 const edit=async name=>{
  await p.locator('[data-edit-profile]').click();
  await p.fill('[name=legal_name]',name);await p.locator('[name=sameEntity]').check();
  await p.fill('[name=reference]','TEST-SAME-ENTITY');
  await post(p);await status(p,'DRAFT');
  assert.equal((await request(p,endpoint)).json.profiles[0].legal_name,name);
 };
 const change=async(tab,op)=>{
  await drawer(tab).locator('[data-decision='+op+']').click();
  await drawer(tab).locator('[name=reference]').fill('TEST-'+op);
  const {input}=await post(tab);assert.equal(input.command,op);
 };
 await edit('示例教学中心 · 待校对');
 await p.fill('[name=reference]','EX-W');await post(p);await status(p,'IN_REVIEW');
 await change(p,'PROFILE_WITHDRAW');await status(p,'DRAFT');
 await p.fill('[name=reference]','EX-R');await post(p);await status(p,'IN_REVIEW');
 await config(r);await status(r,'IN_REVIEW');await change(r,'PROFILE_RETURN');await status(r,'DRAFT');
 await config(p);await edit('示例教学中心');
 await p.setViewportSize({width:1440,height:990});
 passed('revision');
 await scope(r,'product-costs','DRAFT','draft-cost',768);
 await p.fill('[name=reference]','管理决定 EX-01');const submission=await post(p);
 await status(p,'IN_REVIEW');passed('draft');
 await scope(p,'product-economics','IN_REVIEW','pending-economics',390);
 const self=await request(p,endpoint,{command:'PROFILE_APPROVE',entity,requestKey:id(),data:{revision:(await rows())[0].revision,reference:'EX-02'}});
 assert.equal(self.code,403);
 await r.setViewportSize({width:1440,height:990});await config(r);await status(r,'IN_REVIEW');
 assert.ok((await drawer(r).innerText()).includes(owner.name));
 await capture(r,'review',1440,990);await shot(r,'independent-review');passed('review');
 // Fail just the subsequent GET. The retry must read, never approve again.
 let approvals=0,drop=true;
 const observe=async route=>{
  if(route.request().method()==='POST')approvals++;
  else if(drop){drop=false;return route.abort('failed');}
  return route.continue();
 };
 await r.route('**'+endpoint,observe);
 await r.fill('[name=reference]','EX-02');await post(r);
 const refresh=drawer(r).locator('[data-feedback] button');
 await refresh.waitFor();await shot(r,'refresh-only');
 await refresh.click();await status(r,'ACTIVE');assert.equal(approvals,1);
 await r.unroute('**'+endpoint,observe);
 await r.reload();await config(r);await status(r,'ACTIVE');
 const state=await request(r,endpoint),profile=state.json.profiles[0];
 assert.equal(state.json.aal,'aal2');
 assert.equal(profile.business_timezone,state.json.timezone);
 assert.deepEqual(profile.allowed_currencies,['CNY']);assert.equal(profile.accounting_framework,'CASSBE');
 for(const key of refs.slice(0,3))assert.equal(profile[key],valid.data.profile[key]);
 assert.deepEqual(profile.duties.map(d=>[d.role,d.name,d.reference]),[
  ['POLICY_APPROVER',admin.name,valid.data.profile.authority_reference],['POLICY_OWNER',owner.name,valid.data.profile.authority_reference]
 ]);
 assert.equal((await query('select id from product_duties where workspace_id=$1',[ws])).length,0);
 assert.equal((await query('select entity_id from economic_mandates where workspace_id=$1',[ws])).length,0);
 await capture(r,'active',1280,900);await capture(r,'tablet',768,1024);
 await shot(r,'active-configuration');await drawer(r).locator('[data-periods]').click();passed('active');
 const dates=async(from,to)=>{
  await r.fill('[name=period_key]','FY 01');
  await r.fill('[name=start_on]',from);await r.fill('[name=end_on]',to);
 };
 await dates('2026-12-31','2026-12-01');
 assert.equal((await post(r,400)).body.error.details.issues[0].reason,'order');
 await dates('2026-12-01','2026-12-31');
 await post(r);
 await drawer(r).getByText(/FY 01/).waitFor();
 await dates('2026-12-31','2027-01-31');await r.fill('[name=period_key]','FY 02');
 assert.equal((await post(r,409)).body.code,'REVENUE_PERIOD_OVERLAP');
 await r.waitForSelector('[name=start_on]:focus[aria-invalid=true]');
 await shot(r,'overlap');passed('periods');
 await config(p);await drawer(p).locator('[data-periods]').click();
 await drawer(p).locator('[data-edit-period]').click();
 await p.fill('[name=period_key]','FY revised');await p.fill('[name=reference]','TEST-PERIOD');await post(p);
 await drawer(p).getByText('FY revised').waitFor();
 await shot(p,'income-periods');
 for(const tab of [p,r]){
  const actor=tab===p?'owner':'admin';
  for(const route of ['product-costs','product-economics']){
   const data=await scope(tab,route,null,actor+'-'+route,tab===p?1440:390);
   if(route==='product-costs')assert.deepEqual([data.info.maker,data.info.checker],[tab===p,tab===r]);
   else assert.equal(data.entities[0].entity,entity);
  }
 }
 const wrong=await scope(p,'product-costs?entity='+id(),'SELECTION','reselect');
 assert.ok(!JSON.stringify(wrong).includes('示例教学中心'));passed('scope');
 const channels='/api/analytics/channels';
 for(const value of ['0','5.5','50','abc','10&pageSize=5']){
  const invalidPage=await request(p,channels+'?pageSize='+value);
  assert.equal(invalidPage.code,400);assert.equal(invalidPage.json.code,'CHANNEL_ANALYTICS_INPUT_INVALID');
 }
 const pageOf=async(action,count,page)=>{
  const response=p.waitForResponse(res=>new URL(res.url()).pathname===channels);
  await action();
  const res=await response;
  assert.equal(res.status(),200);
  const data=await res.json();
  assert.deepEqual([data.total,data.pageSize,data.page],[27,count,page]);
  await p.waitForFunction(n=>document.querySelectorAll('.channel-account-grid article').length===n,data.items.length);
  return data;
 };
 const first=await pageOf(()=>p.goto(base+'/reports/channels?tier=UNKNOWN&sort=primary'),10,1);
 const pager=p.locator('.pagination');
 const size=pager.locator('select');
 assert.deepEqual(await size.locator('option').allTextContents(),['5','10','20']);
 assert.equal(await size.inputValue(),'10');assert.equal(first.items.length,10);
 await shot(p,'accounts-10');
 const second=await pageOf(()=>pager.getByRole('button',{name:'2',exact:true}).click(),10,2);
 const combined=[...first.items,...second.items].map(a=>a.organizationId);
 assert.equal(new Set(combined).size,20);
 const twenty=await pageOf(()=>size.selectOption('20'),20,1);
 assert.deepEqual(twenty.items.map(a=>a.organizationId),combined);
 assert.equal(twenty.filters.tier,'UNKNOWN');assert.equal(twenty.filters.sort,'primary');
 await shot(p,'accounts-20');
 await pageOf(()=>pager.getByRole('button',{name:'2',exact:true}).click(),20,2);
 await p.getByRole('button',{name:/^筛选 ·/}).click();
 await p.getByLabel(/^排序依据/).selectOption('name');
 const filtered=await pageOf(()=>p.getByRole('button',{name:'应用筛选',exact:true}).click(),20,1);
 assert.equal(filtered.filters.sort,'name');
 await p.setViewportSize({width:390,height:870});
 await pageOf(()=>size.selectOption('5'),5,1);await shot(p,'accounts-5-mobile');
 passed('pagination');

 // The policy owner and approver complete both ceremonies through separate AAL2 sessions.
 await r.setViewportSize({width:390,height:940});
 await config(r);await openControls(r,"THREE_PERSON");
 await r.locator('[data-pending=MODE]').waitFor();await shot(r,'mode-approval-mobile');
 await confirm(r,"CONTROL_APPROVE");
 await r.locator('[data-controls=TWO_PERSON]').waitFor();
 const readControl=async()=> (await request(p,endpoint)).json.profiles[0].controls;
 const approvedMode=await readControl();assert.equal(approvedMode.mode,'TWO_PERSON');
 assert.equal(approvedMode.staff.length,2);assert.equal(approvedMode.staffed,false);passed('controls');

 await p.setViewportSize({width:1440,height:1050});
 await config(p);await openControls(p,"TWO_PERSON");
 const pane=controls(p);
 await pane.locator('[data-tab=DUTIES]').click();
 await pane.locator('[name=checker]').selectOption(admin.uid);
 await pane.locator('[name=ownerDuties][value=RECOGNITION_PREPARER]').check();
 for(const duty of ['EVIDENCE_VERIFIER','RECOGNITION_REVIEWER','POSTING_AUTHORITY'])
   await pane.locator('[name=approverDuties][value="'+duty+'"]').check();
 const end=new Date(Date.now()+86400000*150).toISOString().slice(0,10)+'T12:00';
 await pane.locator('[data-date-type=datetime-local]').fill(end);
 await pane.locator('[name=reference]').fill('TEST-JOINT-001');
 await pane.locator('[name=confirmed]').check();
 await pane.locator('[name=reference]').scrollIntoViewIfNeeded();await shot(p,'joint-duties');
 const input=await confirm(p,"CONTROL_PROPOSE");await p.locator('[data-pending=DUTIES]').waitFor();
 assert.equal((await readControl()).staff.length,2);
 await r.setViewportSize({width:1440,height:1000});
 await config(r);await openControls(r,"TWO_PERSON");await r.locator('[data-pending=DUTIES]').waitFor();
 await shot(r,'joint-confirm');
 await confirm(r,"CONTROL_APPROVE");
 await r.locator('[data-pending=DUTIES]').waitFor({state:'detached'});
 const activated=await readControl();
 assert.equal(activated.staff.length,6);assert.ok(activated.staffed);
 await shot(r,'joint-active');
 passed('joint');
 await capture(r,'authorized-empty',1280,900);

 const policy='/api/revenue/economic-policy';
 const policyPane=async tab=>{
  await tab.goto(base+'/finance/revenue?entity='+entity);
  const box=tab.locator('details.finance-advanced');
  await box.locator('summary').first().click();return box;
 };
 const maker=await policyPane(p);
 await maker.locator('[name=instrument]').fill("TEST-ACTIVE-001");
 await maker.locator('[name=approval]').fill("TEST-RESOLUTION-001");
 await maker.locator('[name=reviewer]').selectOption(admin.uid);
 const datesPolicy=maker.locator('[data-date-type=datetime-local]');
 await datesPolicy.first().fill(new Date(Date.now()-86400000*3).toISOString().slice(0,10)+'T09:00');
 await datesPolicy.last().fill(end);
 await maker.locator('[type=checkbox]').check();
 await apiAction(p,maker.getByRole('button',{name:'预演配置'}),policy);
 assert.equal((await query('select id from economic_policy_requests where entity_id=$1',[entity])).length,0);
 await shot(p,'mandate-preview');
 await apiAction(p,maker.getByRole('button',{name:'预演成功，提交独立审核'}),policy);
 const checker=await policyPane(r);
 await apiAction(r,checker.getByRole('button',{name:'Approve and apply'}),policy);
 await checker.getByText('Active · V1',{exact:true}).waitFor();
 const [signed]=await query('select issuer,reviewer from economic_authorizations where entity_id=$1',[entity]);
 assert.deepEqual([signed.issuer,signed.reviewer],[owner.uid,admin.uid]);
 await shot(r,'mandate-active');
 passed('mandate');

 // Prepare a real commercial source, policy, binding, accepted attestation and
 // submitted candidate through the same RPCs used by the economics fixture.
 const {seedEconomics}=await import('./test-product-economics-fixture.mjs');
 const {row,prepare}=await seedEconomics({db,ws,owner:{authorization:{userId:owner.uid}},reviewer:{authorization:{userId:admin.uid}},controls:true,browserEntity:entity});
 const facts=()=>query("select id,posted_by,amount from recognized_revenue_facts where candidate_id=$1",[row.id]);
 await r.goto(base+'/finance/revenue?entity='+entity);
 const execute=async(label,tab=r)=>{
  await tab.getByRole("button",{name:label,exact:true}).first().click();
  await drawer(tab).locator('[name=reference]').fill('TEST-DECISION');
  await apiAction(tab,drawer(tab).locator('button[type=submit]'),'/api/revenue');
  await drawer(tab).waitFor({state:'hidden'});
 };
 await execute('Approve candidate');
 await r.getByRole("button",{name:'Post Recognized Revenue',exact:true}).waitFor();
 assert.equal((await facts()).length,0);await shot(r,'approved-not-posted');
 await execute('Post Recognized Revenue');
 const posted=await facts();assert.equal(posted.length,1);
 assert.equal(posted[0].posted_by,admin.uid);assert.equal(posted[0].amount,'10000.00');
 await r.reload();await shot(r,'posted');
 await capture(r,'posted',1440,990);
 for(const k of ['history','services','contracts','evidence','configuration'])await capture(p,k,1440,990,k);
 await r.getByRole('button',{name:'View lineage',exact:true}).first().click();
 await drawer(r).getByText('10000.00',{exact:true}).first().waitFor();
 await shot(r,'income-details');await r.keyboard.press('Escape');
 passed('posting');
 // A separate poster joins only AFTER the two-account journey has closed.
 const third=await staff("ADMIN","lab-poster");
 await config(p);await openControls(p,"TWO_PERSON");
 await pane.locator('[data-tab=STAFF]').click();
 await pane.locator('[name=username]').fill(third.name);
 await pane.locator('[name=duty]').selectOption('POSTING_AUTHORITY');
 await pane.locator('[data-date-type=datetime-local]').fill(end);
 await pane.locator('[name=confirmed]').check();
 await confirm(p,"STAFF_ASSIGN");
 await config(r);await openControls(r,"TWO_PERSON");
 const individual=controls(r).locator("form").filter({hasText:third.name});
 await individual.locator('[name=reference]').fill("TEST-POSTER-APPROVAL");
 await apiAction(r,individual.locator('[value=STAFF_APPROVE]'));
 await individual.waitFor({state:'hidden'});
 await config(p);await openControls(p,"TWO_PERSON");
 await pane.locator('[name=checker]').selectOption(admin.uid);
 await pane.locator('[name=mode]').selectOption('THREE_PERSON');
 await confirm(p,"CONTROL_PROPOSE");
 await config(r);await openControls(r,"TWO_PERSON");
 await confirm(r,"CONTROL_APPROVE");
 await r.locator('[data-controls=THREE_PERSON]').waitFor();
 assert.equal((await readControl()).staffed,true);
 await controls(r).getByText(/Decision history/).click();
 await controls(r).getByText(/Decision history/).scrollIntoViewIfNeeded();
 await shot(r,'three-history');
 const separate=await prepare('THIRD');
 await r.goto(base+'/finance/revenue?entity='+entity);
 await execute('Approve candidate');
 assert.equal(await r.getByRole('button',{name:'Post Recognized Revenue',exact:true}).count(),0);
 await r.getByText('An independent third person must post.',{exact:true}).waitFor();
  await shot(r,'third-required');
 const t=await login(third,'en');
 await t.goto(base+'/finance/revenue?entity='+entity);
 await execute("Post Recognized Revenue",t);
 assert.deepEqual(await query('select posted_by from recognized_revenue_facts where candidate_id=$1',[separate.id]),[{posted_by:third.uid}]);
 assert.deepEqual(await facts(),posted);
 passed("third-poster");
 // Full page of authorized candidates followed by a second page. Only the source
 // setup uses DB commands. Results, filter, paging and history are read in Chromium.
 for(let i=0;i<25;i++)await prepare('EXTRA'+i);
 await r.goto(base+'/finance/revenue?entity='+entity);
 const screen=r.locator('[data-revenue-workspace]');
 const list=screen.locator("article");
 await list.nth(24).waitFor();
 await screen.getByRole('button',{name:'Next page',exact:true}).click();
 await r.waitForURL(/page=2/);await list.nth(1).waitFor();
 assert.equal(await list.count(),2);
 await shot(r,'income-next');
 await screen.locator('input[type=search]').fill('no matching service in lab');
 await screen.getByRole('button',{name:'Search',exact:true}).click();
 await screen.locator('[data-state=FILTERED]').waitFor();assert.match(r.url(),/page=1/);
 await shot(r,'income-filtered');
 await r.goBack();await list.nth(1).waitFor();assert.equal(await list.count(),2);
 await screen.getByRole('button',{name:'Recognized history',exact:true}).click();
 await screen.getByRole('button',{name:'View lineage',exact:true}).first().waitFor();
 await r.reload();await screen.locator('button[aria-current=page]').getByText(/Recognized history/).or(screen.locator('[aria-current=page]').filter({hasText:'Recognized history'})).first().waitFor();
 await r.setViewportSize({width:390,height:870});await shot(r,'income-history-mobile');
 await r.setViewportSize({width:1440,height:990});
 passed('workspace');
 await config(p);await p.locator('[data-edit-profile]').click();
 await p.fill('[name=retention_reference]','EX-RETENTION-V2');await p.locator('[name=sameEntity]').check();
 await p.fill('[name=reference]','EX-NEW-REF');await post(p);
 await drawer(p).locator('[data-decision=CHANGE_CANCEL]').waitFor();
 assert.equal((await request(p,endpoint)).json.profiles[0].retention_reference,valid.data.profile.retention_reference);
 const checkProfile=(await request(r,endpoint)).json.profiles.find(x=>x.reporting_entity_id===entity);
 assert.equal(checkProfile.changes.find(x=>x.pending).mine,false);
 assert.equal(checkProfile.controls.checker,true);
 await config(r);await drawer(r).locator('[data-decision=CHANGE_APPROVE]').waitFor();await shot(r,'income-amendment');
 await change(r,'CHANGE_APPROVE');
 await drawer(r).locator('[data-decision=CHANGE_APPROVE]').waitFor({state:"hidden"});
 assert.equal((await request(r,endpoint)).json.profiles[0].retention_reference,'EX-RETENTION-V2');
 await drawer(r).getByRole('button',{name:'Decisions',exact:true}).click();await shot(r,'income-changes');
 assert.deepEqual(await facts(),posted);
 const [fact]=await query('select accounting_period_id from recognized_revenue_facts where candidate_id=$1',[row.id]);
 const periodRead=(await request(p,endpoint)).json.periods.find(x=>x.id===fact.accounting_period_id);
 assert.equal(periodRead.editable,false);
 const blocked=await request(p,endpoint,{command:"PERIOD_EDIT",entity,requestKey:id(),data:{
  id:periodRead.id,revision:periodRead.revision,period_key:'No change',start_on:periodRead.start_on,end_on:periodRead.end_on,reference:'EX-USED'}});
 assert.equal(blocked.json.code,'REVENUE_PERIOD_IN_USE');
 passed('maintenance');
 await query("select set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false),set_config('app.aal','aal2',false)",[admin.uid,ws]);
 await query('set role crm_app');
 const prep=activated.staff.find(m=>m.duty==='RECOGNITION_PREPARER');
 await query("select public.revenue_foundation_command($1,'AUTHORITY_REVOKE',$2,$3,$4,$5)",[entity,prep.id,prep.revision,{reference:'TEST-END'},id()]);
 await query('reset role');

 const originalOwner=(await readControl()).staff.find(x=>x.duty==='POLICY_OWNER');
 const denied=await request(r,endpoint,{command:"STAFF_REVOKE",entity,requestKey:id(),data:{id:originalOwner.id,revision:originalOwner.revision,reference:'NO-SUCCESSOR'}});
 assert.equal(denied.json.code,'REVENUE_LAST_GOVERNOR');
 await config(p);await openControls(p,'THREE_PERSON');
 await pane.locator('[data-tab=STAFF]').click();
 await pane.locator('[name=username]').fill(third.name);
 await pane.locator('[name=duty]').selectOption('POLICY_OWNER');
 await pane.locator('[name=confirmed]').check();await confirm(p,"STAFF_ASSIGN");
 await config(r);await openControls(r,'THREE_PERSON');
 await individual.locator('[name=reference]').fill('EX-HANDOVER');
 await shot(r,'income-handover');await apiAction(r,individual.locator('[value=STAFF_APPROVE]'));
 await individual.waitFor({state:'hidden'});
 // The independent approver revokes the former owner's assignment through the domain command.
 await query("select set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false),set_config('app.aal','aal2',false)",[admin.uid,ws]);
 await query('set role crm_app');
 const [assignment]=await query("select id,revision from revenue_authority_assignments where workspace_id=$1 and reporting_entity_id=$2 and authority='POLICY_OWNER' and user_id=$3",[ws,entity,owner.uid]);
 await query("select public.revenue_foundation_command($1,'AUTHORITY_REVOKE',$2,$3,$4,$5)",[entity,assignment.id,assignment.revision,{reference:'EX-03'},id()]);
 await query('reset role');
 assert.equal((await request(p,endpoint,input)).code,403);
 const hidden=await request(p,endpoint);
 assert.equal(hidden.json.setup,'UNASSIGNED');
 for(const list of ['profiles','periods','administrators'])assert.deepEqual(hidden.json[list],[]);
 assert.equal((await request(p,endpoint,retry.input)).code,403);
  assert.equal((await request(p,endpoint,submission.input)).code,403);
 for(const route of ['product-costs','product-economics']){
  await scope(p,route,'UNASSIGNED','revoked-'+route);
  const old=await request(p,'/api/'+route+'?entity='+entity),unknown=await request(p,'/api/'+route+'?entity='+id());
  assert.equal(old.code,403);assert.equal(unknown.code,403);
  assert.deepEqual(old.json.error.details,unknown.json.error.details);
  assert.ok(!JSON.stringify(old.json).includes(entity));
 }
 await p.goto(base+'/finance/revenue');await p.locator('[data-state=NO_DESIGNATION]').waitFor();await shot(p,'income-restricted');
 passed('revocation');
 await config(t);await t.locator('[data-add-profile]').click();
 assert.equal(await t.inputValue('[name=owner]'),third.uid);
 await t.fill('[name=legal_name]','Example Second Centre');
 await t.selectOption('[name=accounting_framework]','CASSBE');
 for(const ref of refs)await t.fill('[name='+ref+']','EX-SECOND-REF');
 await t.selectOption('[name=approver]',admin.uid);
 await t.locator('.revenue-currency input').fill('USD');
 await t.getByRole('option',{name:'USD',exact:true}).click();
 await t.locator('[name=legal_name]').click();
 const additionalEntity=(await post(t)).input.entity;
 assert.notEqual(additionalEntity,entity);
 const secondStatus=async(tab,state)=>{
  await tab.locator('[data-profile-status="'+state+'"]').filter({hasText:'Example Second Centre'}).waitFor();
  const records=await rows();
  assert.equal(records.length,2);
  assert.equal(records.find(x=>x.reporting_entity_id===entity).status,'ACTIVE');
  assert.equal(records.find(x=>x.reporting_entity_id===additionalEntity).status,state);
  console.log('Additional profile',state,'original ACTIVE');
 };
 await secondStatus(t,'DRAFT');await t.fill('[name=reference]','EX-SECOND');await post(t);await secondStatus(t,'IN_REVIEW');
 await r.goto(base+'/finance/revenue?entity='+additionalEntity);
 await r.getByRole('button',{name:'Revenue configuration',exact:true}).click();
 await secondStatus(r,'IN_REVIEW');await r.fill('[name=reference]','EX-INDEPENDENT');await post(r);await secondStatus(r,'ACTIVE');
 await shot(r,'income-multiple');
 const two=(await request(r,endpoint)).json.profiles;assert.equal(two.length,2);
 assert.equal(two.find(x=>x.reporting_entity_id===additionalEntity).controls.mode,'THREE_PERSON');
 assert.deepEqual((await request(p,endpoint)).json.profiles,[]);
 assert.deepEqual(await facts(),posted);
 assert.deepEqual(errors,[]);
 writeFileSync(path.join(out,'report.json'),JSON.stringify({
  runAt,runId:process.env.QA_RUN_ID,phase:process.env.QA_RUN_PHASE,browser:'ms-playwright/chromium-1260',
  executable:rt.chromium1260Path(),browserVersion:browser.version(),evidence:identity.candidate(base),
  actions,pages,errors,warnings:[],identity:{created:0,cleaned:0}
 },null,2));
}finally{
 try{await browser?.close();stop?.();await db.end();}finally{dispose();}
}
