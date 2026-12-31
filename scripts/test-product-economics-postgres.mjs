import {readDatabaseSchema,applicationRollbackDecision} from './lib/deployment-schema.mjs';
import pg from 'pg';
import assert from "node:assert/strict";
import {randomUUID as id,randomBytes,createHash} from "node:crypto";
import {copyFileSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync} from "node:fs";
import {spawnSync} from "node:child_process";
import path from "node:path";
const password=()=>randomBytes(32).toString("hex"),container="lumina-economics-"+id().slice(0,10);
const out=path.resolve("work/economics-postgres");
mkdirSync(out,{recursive:true});
const temp=mkdtempSync(path.join(out,"run-"));
const env={...process.env,NODE_ENV:"test",DATABASE_SSL:"false",OBJECT_STORAGE_PROVIDER:"local",OBJECT_STORAGE_LOCAL_ROOT:path.join(temp,"objects")};
for(const key of Object.keys(env))if(/DATABASE_URL$|DATABASE_ADMIN_URL|CRM_.*DB_PASSWORD|ENCRYPTION_KEY|HASH_SECRET|WEBHOOK|API_KEY|APP_URL/.test(key))delete env[key];
for(const role of ["APP","SYSTEM","WORKER","MIGRATOR","BACKUP"])env["CRM_"+role+"_DB_PASSWORD"]=password();
function run(command,args,vars=env,timeout=20000){
 const r=spawnSync(command,args,{env:vars,encoding:"utf8",windowsHide:true,timeout,maxBuffer:8*1024*1024});
 if(r.error||r.status!==0)throw Error(`${command} failed ${r.error?.code??r.status} ${r.stderr?.slice(-2300)}`);
 return r.stdout.trim();
}
const hash=s=>createHash("sha256").update(s).digest("hex");
let db,cid;
try{
 const pass=password();
 cid=run("docker",["run","--detach","--rm","--pull=never","--name",container,"--label","com.lumina.crm.test=economics",
   "--publish","127.0.0.1::5432","--tmpfs","/var/lib/postgresql:rw,noexec,nosuid,size=768m",
   "--env","POSTGRES_DB=lumina_economics_test","--env","POSTGRES_PASSWORD","postgres:18.7-trixie"],{...env,POSTGRES_PASSWORD:pass});
 assert.match(cid,/^[a-f0-9]{64}$/);
 const port=run("docker",["inspect","--format",'{{(index (index .NetworkSettings.Ports "5432/tcp") 0).HostPort}}',cid]);
 assert.match(port,/^\d+$/);
 const url=(role,pw)=>`postgresql://${role}:${pw}@127.0.0.1:${port}/lumina_economics_test`;
 const root=url("postgres",pass);
 for(let i=0;i<30;i++){
  db=new pg.Client({connectionString:root,connectionTimeoutMillis:500,statement_timeout:10000});
  try{await db.connect();break;}catch{await db.end().catch(()=>{});db=null;if(i===29)throw Error("PG_NOT_READY");await new Promise(r=>setTimeout(r,200));}
 }
 Object.assign(env,{DATABASE_ADMIN_URL:root,MIGRATION_DATABASE_URL:root,DATABASE_URL:url("crm_app",env.CRM_APP_DB_PASSWORD),
   SYSTEM_DATABASE_URL:url("crm_system",env.CRM_SYSTEM_DB_PASSWORD),WORKER_DATABASE_URL:url("crm_worker",env.CRM_WORKER_DB_PASSWORD)});
 Object.assign(process.env,{DATABASE_SSL:"false",DATABASE_URL:env.DATABASE_URL,SYSTEM_DATABASE_URL:env.SYSTEM_DATABASE_URL,WORKER_DATABASE_URL:env.WORKER_DATABASE_URL});
 run(process.execPath,["scripts/db-bootstrap.mjs"]);
 const files=readdirSync("db/migrations").filter(x=>x.endsWith(".sql")).sort();
 const old=files.filter(f=>f<"202612310179");assert.equal(old.length,183);
 mkdirSync(path.join(temp,"db/migrations"),{recursive:true});mkdirSync(path.join(temp,"scripts"));
 for(const f of old)copyFileSync("db/migrations/"+f,path.join(temp,"db/migrations",f));
 const migrator=path.join(temp,"scripts/db-migrate.mjs");copyFileSync("scripts/db-migrate.mjs",migrator);
 run(process.execPath,[migrator]);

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

 const owner=await staff("SUPER_ADMIN"),reviewer=await staff("ADMIN"),reader=await staff("SALES_SPECIALIST"),outside=await staff("SUPER_ADMIN",other);
 const draft=(await db.query("insert into products(workspace_id,code,name_en,name_zh,billing_unit,duration_zh,duration_en,lifecycle_status,active) values($1,'TEST','Test','Test','PROJECT','一年','One year','DRAFT',false) returning id",[ws])).rows[0].id;

 // Construct historical rows through the v3.67.1 commands before the forward upgrade.
 const user=owner.authorization.userId;
 const org=(await db.query("insert into organizations(workspace_id,name_zh,name_en,owner_id,created_by) values($1,'历史合成学校','Previous school',$2,$2) returning id",[ws,user])).rows[0].id;
 const legacy=(await db.query("insert into products(workspace_id,code,name_en,name_zh,billing_unit,duration_zh,duration_en) values($1,'OLD','Legacy','旧版','PROJECT','一年','One year') returning id",[ws])).rows[0].id;
 await db.query("begin");
 await db.query("select set_config('app.user_id',$1,true),set_config('app.workspace_id',$2,true),set_config('app.aal','aal2',true)",[user,ws]);
 await db.query("set local role crm_app");
 await db.query("select public.set_product_price($1,'CNY',900,current_date)",[legacy]);
 const spec=(await db.query("select spec_commit($1,$2) result",[{op:"save",requestKey:id(),confirmed:true,title:"Original scope",product:legacy,brief:{change:"Original"},sections:[]},owner.id])).rows[0].result;
 const historical=(await db.query("select id from create_customer_quote(quote_no=>$1,target_organization=>$2,target_household=>null,target_opportunity=>null,target_product=>$3,target_bundle=>null,target_exchange_rate=>null,quote_currency=>'CNY',quote_subtotal=>900,quote_discount=>0,valid_through=>current_date+30,p_request_key=>$4)",["OLD-"+id(),org,legacy,id()])).rows[0].id;
 await db.query("select submit_quote($1,'Review')",[historical]);await db.query("select idempotent_accept_quote($1,$2)",[historical,id()]);
 const agreement=(await db.query("select id from convert_quote_to_contract($1,$2,current_date,current_date+100)",[historical,"OLD-"+id()])).rows[0].id;
 await db.query("commit");
 const commercial=async()=>(await db.query("select to_jsonb(v) quote,to_jsonb(c) contract,to_jsonb(s) spec,(select jsonb_agg(to_jsonb(h) order by h.id) from contract_versions h where h.contract_id=c.id) versions from quote_versions v,contracts c,product_specs s where v.quote_id=$1 and c.id=$2 and s.id=$3",[historical,agreement,spec.id])).rows;
 const frozen=await commercial();assert.equal(frozen.length,1);assert.ok(!frozen[0].quote.line_items?.length);
 const previousImageSchema=await readDatabaseSchema(db);

 run(process.execPath,["scripts/db-migrate.mjs"]);
 const database=await readDatabaseSchema(db);
 assert.deepEqual(await commercial(),frozen);
 assert.equal((await db.query("select count(*)::int n from economic_policy_requests")).rows[0].n,0);
 console.log("PASS untouched historical quote without lines, contract, definition and closed policy inbox");
 assert.equal(applicationRollbackDecision({migrationState:"COMPLETED",database,previousImageSchema}).status,"UNSAFE");
 console.log("PASS incompatible rollback refused",old.length,files.length);
 assert.deepEqual((await db.query("select name,checksum from app_meta.schema_migrations order by name")).rows,files.map(name=>({name,checksum:hash(readFileSync("db/migrations/"+name))})));
 assert.equal((await db.query("select id from products where id=$1",[draft])).rowCount,1);

 console.log("PASS upgrade, ledger",files.length);

 const {seedEconomics}=await import('./test-product-economics-fixture.mjs');
 if(process.env.PHASE10_CASE==="controls"){
  await controlsCase({db,ws,owner:reviewer,reviewer:owner,staff,seedEconomics});
 }else{
 const seed=await seedEconomics({db,ws,owner,reviewer,staff});
 assert.equal(seed.entities.length,2);
 console.log('PASS two active synthetic entities with formal posted facts and commissions');
 const {withAiActor}=await import('../lib/ai/repository.ts');
 const {readEconomics,writeEconomics}=await import('../lib/product-economics-repository.ts');
 const {economicsQuery}=await import('../lib/product-economics-query.ts');
 const {d,product,cohort,otherCohort,auditor,earned,fixed,entities:[A,B]}=seed;
 const q={entity:A.entity,products:product,from:d("2026-07-01"),to:d("2026-12-31"),currency:"CNY",source:"channels"};
 const report=async(actor=auditor,scope={})=>(await readEconomics(actor,{...q,...scope})).report;
 const metric=async(actor,scope)=>(await report(actor,scope)).rows[0];
 const explain=async(prefix="")=>withAiActor(auditor,async c=>(await c.query(prefix+economicsQuery("channels"),[A.entity,[product],[],q.from,q.to,q.currency,0])).rows);
 const choices=await withAiActor(auditor,async c=>(await c.query("select public.revenue_workspace_read() w")).rows[0].w);
 assert.equal(choices.state,"SELECT_ENTITY");assert.equal(choices.entities.length,2);
 assert.ok(!choices.facts);
 const restricted=await withAiActor(seed.observer,async c=>(await c.query("select public.revenue_workspace_read() w")).rows[0].w);
 assert.equal(restricted.state,"SELECT_ENTITY");assert.deepEqual(restricted.entities.map(e=>e.id),[A.entity]);
 await assert.rejects(withAiActor(seed.observer,c=>c.query("select public.revenue_workspace_read($1)",[B.entity])));
 assert.equal((await withAiActor(owner,async c=>(await c.query("select cost_default_allowed($1) ok",[A.entity])).rows[0])).ok,false);
 console.log("PASS one authorized entity in multi-entity workspace still requires explicit selection");
 await explain();
 const {costFixture}=await import('./test-product-economics-fixture.mjs');
 const {a}=await costFixture({owner,seed});
 const limited=await metric();
 console.log("Pre-review",limited.gate,limited.revenue,limited.cost,limited.channel_net,limited.hourly,limited.unresolved);
 assert.equal(limited.gate,"COMMISSION");
 assert.equal(limited.difference,"40000.00");
 assert.equal(limited.contribution,null);
 assert.equal(limited.rate,null);
 assert.equal(limited.hourly,"120.50");
 assert.equal(limited.denominator,"8.0000");
 assert.equal(limited.numerator,"964.00");
 const cmd=(actor,input)=>writeEconomics(actor,{requestKey:id(),basis:"Fictional coverage evidence",...input});
 async function assign(entity,accrual,revision=0){
  const input={entity,accrual,revision,requestKey:id(),op:"PROPOSE"};
  assert.equal((await cmd(owner,input)).revision,revision+1);
  assert.equal((await cmd(owner,input)).replayed,true);
  const decision={entity,accrual,revision:revision+1,op:"APPROVE"};
  await assert.rejects(cmd(owner,decision));
  const settled=await Promise.allSettled([cmd(auditor,decision),cmd(auditor,decision)]);
  assert.equal(settled.filter(x=>x.status==="fulfilled").length,1,JSON.stringify(settled));
  return input;
 }
 await A.configure(1,"WITHDRAW",{4:"EX-ONLY-0"});
 const withoutMandate=await metric();
 assert.deepEqual([withoutMandate.revenue,withoutMandate.cost,withoutMandate.contribution],["100000.00","60000.00",null]);
 console.log("PASS no mandate: authorized revenue and costs remain independent, contribution blocked");
 await assert.rejects(cmd(owner,{entity:A.entity,accrual:earned,revision:0,op:"PROPOSE"}));
 await A.configure(2,"ACTIVATE");
 const initial=await assign(A.entity,earned);
 assert.equal((await metric()).gate,"COMMISSION");
 await assign(B.entity,fixed);
 async function approve(entity,scope={}){
  const r=await metric(auditor,{entity,...scope});
  assert.equal(r.gate,"REVIEW",JSON.stringify(r));
  const proof={entity,op:"REVIEW",product,cohort:r.cid??undefined,from:r.lo,to:r.hi,currency:q.currency,costReview:r.cost_review,stamp:r.stamp,coverage:r.coverage,exclusions:"Verified scope only",requestKey:id()};
  await cmd(auditor,proof);
  assert.equal((await cmd(auditor,proof)).replayed,true);
  return metric(auditor,{entity,...scope});
 }
 const first=await approve(A.entity),second=await approve(B.entity);
 assert.deepEqual([first.revenue,first.cost,first.commission,first.contribution,first.rate],["100000.00","60000.00","10000.00","30000.00","30.00"]);
 assert.deepEqual([second.revenue,second.cost,second.commission,second.contribution,second.rate],["80000.00","50000.00","5000.00","25000.00","31.25"]);
 console.log("PASS A 100000/60000/10000/30000/30%, B 80000/50000/5000/25000/31.25%, 964/8=120.50");
 assert.equal((await withAiActor(owner,c=>c.query('select id from economic_reviews'))).rowCount,0);
 await assert.rejects(withAiActor(owner,c=>c.query('delete from economic_designations')));
 await assert.rejects(cmd(owner,{...initial,requestKey:id()}));
 if(process.env.PHASE10_CASE==="privacy"){
  await seed.refund();
  await (await import("./phase10-privacy.mjs")).privacyCase({reversed:true,db,env,ws,seed,owner,reviewer:await staff("SUPER_ADMIN"),run,other});
  assert.equal((await metric()).contribution,null);
  console.log("PASS Worker erase retains finance and blocks previous contribution");
 }else{
 await A.configure(3,"WITHDRAW",{4:"EX-ONLY-2"});
 assert.equal((await metric()).contribution,null);await assert.rejects(cmd(owner,initial));
 await A.configure(4,"ACTIVATE");
 assert.equal((await metric(auditor,{entity:B.entity})).contribution,null);await approve(B.entity);
 assert.equal((await metric()).contribution,null);await approve(A.entity);
 assert.equal((await metric()).contribution,"30000.00");
 console.log("PASS controlled policy, dry run, receipt, withdrawal and manual re-review");
 const past={from:d("2025-12-29"),to:d("2026-06-30")};
 for(const ent of [A,B])assert.equal((await approve(ent.entity,past)).commission,"0");
 const trend=async(entity,metric)=>(await report(auditor,{entity})).changes.find(r=>r.metric===metric);
 const positive=await trend(A.entity,"revenue");
 assert.deepEqual([positive.previous,positive.delta,positive.percent],["50000.00","50000.00","100.00"]);
 for(const [entity,prior] of [[A.entity,"0.00"],[B.entity,"-1000.00"]]){
  const v=await trend(entity,"contribution");
  assert.equal(v.previous,prior);assert.notEqual(v.delta,null);assert.equal(v.percent,null);
 }
 const {readCosts}=await import('../lib/product-cost-repository.ts');
 assert.equal((await readCosts(owner,{})).profiles.length,2);
 for(const entity of [A.entity,B.entity]){
  const s=await readCosts(owner,{entity,product,from:q.from,to:q.to,currency:"CNY"});
  assert.equal(s.summary[0].net,entity===A.entity?"60000.00":"50000.00");
 }
 await assert.rejects(readCosts(owner,{entity:B.entity,focus:a.current.id}));
 for(const source of ["usage","costs","revenue","channels"])assert.ok((await report(auditor,{source})).items.length);
 assert.equal((await metric(auditor,{currency:"USD"})).revenue,null);
 assert.equal((await metric(auditor,{currency:"USD"})).cost,"625.00");
 const batch=await metric(auditor,{cohorts:cohort});
 assert.deepEqual([batch.revenue,batch.cost],["100000.00","964.00"]);
 const pair=await report(auditor,{cohorts:cohort+","+otherCohort});
 assert.equal(pair.rows.length,4);
 assert.equal(pair.total.contribution,null);
 assert.equal(pair.rows.find(r=>r.cid===otherCohort).revenue,null);
 assert.equal((await metric(owner)).contribution,null);
 const onlyRevenue=await metric(seed.observer);
 assert.equal(onlyRevenue.revenue,"100000.00");
 assert.equal(onlyRevenue.cost,null);
 assert.equal(onlyRevenue.difference,null);
 assert.equal(onlyRevenue.unallocated,null);
 assert.equal(onlyRevenue.channel_net,null);
 await assert.rejects(report(seed.observer,{entity:B.entity}));
 assert.equal((await metric(reviewer)).revenue,null);
 for(const actor of [outside,reader,await staff("ADMIN"),{...owner,authorization:{...owner.authorization,aal:"aal1"}}])await assert.rejects(report(actor));
 for(const bad of [{currency:"EUR"},{products:product+","+product},{cohorts:id()},{to:d("2028-01-01")},{entity:id()}])await assert.rejects(report(owner,bad));
 await assert.rejects(cmd(owner,{entity:A.entity,op:"PROPOSE",revision:0,accrual:id()}));
 await db.query("revoke select on cost_splits from crm_app");
 try{
  const independent=await metric();
  assert.equal(independent.gate,"UNAVAILABLE");
  assert.equal(independent.revenue,"100000.00");assert.equal(independent.contribution,undefined);
 }finally{await db.query("grant select on cost_splits to crm_app");}
 console.log("PASS same-length trend and zero/negative bases, exclusive cohort, two currencies, limited roles and independent fallback");
 // Scope corrections invalidate both affected sets. Even approved amounts
 // never follow a new entity without an independent decision.
 await assign(B.entity,earned,2);
 assert.equal((await metric()).contribution,null);
 assert.equal((await metric(auditor,{entity:B.entity})).commission,"15000.00");
 await assign(A.entity,earned,4);
 assert.equal((await metric()).contribution,null);
 await approve(A.entity);
 await seed.refund();
 const reversed=await metric();
 assert.equal(reversed.commission,"8000.00");
 assert.equal(reversed.valid,false);assert.equal(reversed.contribution,null);
 assert.equal((await trend(A.entity,"contribution")).delta,null);
 await a.check();await approve(A.entity);
 const shared=await a.post({...a.cost,product:undefined,cohort:undefined,document:"Shared",amount:"10000"});
 const split=await a.confirm(await a.act(owner,{...shared,op:"allocate",lines:[{product,amount:"6000"},{product:draft,amount:"3000"}]}));
 const aggregate=await report(auditor,{products:product+","+draft});
 assert.deepEqual([aggregate.total.cost,aggregate.total.contribution],["69000.00",null]);
 assert.equal((await metric()).unallocated,"1000.00");
 assert.equal((await metric()).gate,"BALANCE");
 assert.equal((await metric(auditor,{cohorts:cohort})).cost,"964.00");
 await a.confirm(await a.act(owner,{...split,op:"reverse",adjustment:d("2026-12-01")}));
 assert.equal((await metric()).cost,"60000.00");
 const reversal=await a.confirm(await a.act(owner,{...a.prior,op:"reverse",adjustment:d("2026-12-01")}));
 await a.post({...a.cost,starts:d("2026-04-01"),ends:d("2026-04-30"),occurred:d("2026-04-01"),document:"Prior-A",amount:"52000",replaces:reversal.id});
 assert.equal((await metric(auditor,past)).cost,"52000.00");
 await A.signedPeriods();
 for(const [at,expected,net] of [["2026-09-15","0.00","-10.00"],["2026-10-15","-20.00","-30.00"]]){
  const day=d(at),period={from:day,to:day};
  assert.equal((await metric(auditor,period)).cost,null);
  const range={starts:day,ends:day},voucher={...a.cost,...range,occurred:day,document:"Period-"+day,amount:"10.00"};
  const r=await a.post(voucher);
  await a.check(range);
  const row=await approve(A.entity,period);
  assert.deepEqual([row.revenue,row.cost,row.contribution,row.rate,row.coverage],[expected,"10.00",net,null,"NONE_APPLICABLE"]);
  await a.confirm(await a.act(owner,{...r,op:"reverse",adjustment:q.to}));
  const cleared=await metric(auditor,period);
  assert.equal(Number(cleared.cost),0);assert.notEqual(cleared.cost,null);assert.equal(cleared.contribution,null);
  await assert.rejects(a.check(range));
 }
 console.log("PASS posted corrections, signed zero and negative revenue, null rates, confirmed no commissions, zero net vs no cost");
 await a.post({...a.cost,starts:d("2026-06-01"),ends:d("2026-08-01"),occurred:d("2026-07-01"),document:"Cross",amount:"1000"});
 assert.equal((await metric()).gate,"CROSSING");
 assert.equal((await metric()).cost,"60000.00");
 await a.post({...a.scope,kind:"USAGE",title:"Unpriced",resource:"Tutor",document:"Unpriced",quantity:"1",unit:"HOUR"});
 assert.equal((await metric()).unpriced,true);
 assert.equal((await metric()).hourly,"120.50");
 console.log("PASS approved remapping, refund reversal, invalidation, shared splits, historical adjustment, crossing periods, unpriced usage");
 await withAiActor(owner,c=>c.query("select * from public.link_contract_enrollment($1,$2,$3,$4)",[id(),A.contract.id,seed.en2.id,id()]));
 const sharedBatch=await metric(auditor,{cohorts:cohort});
 assert.equal(sharedBatch.ambiguous,true);assert.equal(sharedBatch.revenue,null);
 assert.equal((await metric()).revenue,"100080.00");
 await db.query("update workspace_memberships set role='SALES_SPECIALIST' where user_id=any($1::uuid[])",[[owner.authorization.userId,auditor.authorization.userId]]);
 await assert.rejects(report(auditor));await assert.rejects(cmd(owner,initial));
 console.log("PASS hidden shared enrollment, no duplicated revenue, revoked session and receipt denied");
 }
 }
}finally{
 await (await import('../lib/db/pools.ts')).closeDatabasePools();
 rmSync(temp,{recursive:true,force:true});if(db)await db.end();
 if(cid&&/^[a-f0-9]{64}$/.test(cid))run("docker",["stop","--time","3",cid]);
}

async function controlsCase({db,ws,owner,reviewer,staff,seedEconomics}){
 assert.equal(owner.authorization.role,"ADMIN");
 assert.equal(reviewer.authorization.role,"SUPER_ADMIN");
 const seed=await seedEconomics({db,ws,owner,reviewer,staff,controls:true});
 const {costFixture}=await import('./test-product-economics-fixture.mjs');
 const {readEconomics,writeEconomics}=await import('../lib/product-economics-repository.ts');
 const {product,d,entities:[A,B]}=seed;
 const {a}=await costFixture({owner,seed});
 const cmd=(actor,input)=>writeEconomics(actor,{requestKey:id(),basis:"Synthetic management authority",...input});
 const query={entity:A.entity,products:product,from:d("2026-07-01"),to:d("2026-12-31"),currency:"CNY",source:"channels"};
 const metric=async()=>(await readEconomics(reviewer,query)).report.rows[0];
 assert.equal((await metric()).contribution,null);
 for(const [entity,accrual] of [[A.entity,seed.earned],[B.entity,seed.fixed]]){
  await cmd(owner,{entity,accrual,revision:0,op:"PROPOSE"});
  const approve={entity,accrual,revision:1,op:"APPROVE"};
  await assert.rejects(cmd(owner,approve));await cmd(reviewer,approve);
 }
 const r=await metric();assert.equal(r.gate,"REVIEW",JSON.stringify(r));
 await cmd(reviewer,{entity:A.entity,op:"REVIEW",product,from:r.lo,to:r.hi,currency:"CNY",costReview:r.cost_review,stamp:r.stamp,coverage:r.coverage,exclusions:"Checked separate mandates"});
 const done=await metric();
 assert.deepEqual([done.revenue,done.cost,done.commission,done.contribution,done.rate],["100000.00","60000.00","10000.00","30000.00","30.00"]);
 assert.equal((await db.query("select count(*)::int n from revenue_authority_assignments where reporting_entity_id=$1 and user_id<>all($2::uuid[])",[A.entity,[owner.authorization.userId,reviewer.authorization.userId]])).rows[0].n,0);
 console.log("PASS two-person MANAGEMENT_1",done.revenue,done.cost,done.commission,done.contribution,done.rate,a.current.id);
 await B.signedPeriods();
 await db.query("reset role");
 await A.exercise();
}
