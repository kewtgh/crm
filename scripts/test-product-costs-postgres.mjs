import pg from 'pg';
import assert from "node:assert/strict";
import {randomUUID as id,randomBytes,createHash} from "node:crypto";
import {copyFileSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync} from "node:fs";
import {spawnSync} from "node:child_process";
import path from "node:path";
const password=()=>randomBytes(32).toString("hex"),container="lumina-costs-"+id().slice(0,10);
const out=path.resolve("work/costs-postgres");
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
 cid=run("docker",["run","--detach","--rm","--pull=never","--name",container,"--label","com.lumina.crm.test=costs",
   "--publish","127.0.0.1::5432","--tmpfs","/var/lib/postgresql:rw,noexec,nosuid,size=768m",
   "--env","POSTGRES_DB=lumina_costs_test","--env","POSTGRES_PASSWORD","postgres:18.7-trixie"],{...env,POSTGRES_PASSWORD:pass});
 assert.match(cid,/^[a-f0-9]{64}$/);
 const port=run("docker",["inspect","--format",'{{(index (index .NetworkSettings.Ports "5432/tcp") 0).HostPort}}',cid]);
 assert.match(port,/^\d+$/);
 const url=(role,pw)=>`postgresql://${role}:${pw}@127.0.0.1:${port}/lumina_costs_test`;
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
 const old=files.filter(f=>f<"202612310174");assert.equal(old.length,178);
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

 run(process.execPath,["scripts/db-migrate.mjs"]);
 assert.deepEqual((await db.query("select name,checksum from app_meta.schema_migrations order by name")).rows,files.map(name=>({name,checksum:hash(readFileSync("db/migrations/"+name))})));
 assert.equal((await db.query("select id from products where id=$1",[draft])).rowCount,1);

 console.log("PASS upgrade, ledger",files.length);
 const {withAiActor}=await import('../lib/ai/repository.ts');
 const entity=await provision(db,ws,owner,reviewer,withAiActor);
 const act=(a,c)=>withAiActor(a,async d=>(await d.query("select public.cost_commit($1,$2) result",[{entity,requestKey:id(),reason:"verified fixture",...c},a.id])).rows[0].result);
 const cat=await act(owner,{op:"category",title:"Delivery"});

 const product=draft,second=(await db.query("insert into products(workspace_id,code,name_en,name_zh,billing_unit,duration_zh,duration_en,lifecycle_status,active) values($1,'OTHER','Other','Other','PROJECT','一年','One year','DRAFT',false) returning id",[ws])).rows[0].id;
 const dates={starts:'2026-01-01',ends:'2026-01-31'},scope={...dates,occurred:'2026-01-20',basis:"January voucher",origin:"External",line:"1"};
 const cost={op:"create",kind:"COST",title:"Materials",...scope,category:cat.id,currency:"CNY",document:"A",amount:"10000"};
 const submit=row=>act(owner,{op:"submit",...row});
 const confirm=row=>act(reviewer,{op:"confirm",...row});
 const post=async c=>confirm(await submit(await act(owner,c)));
 const balance=async row=>withAiActor(owner,async c=>(await c.query("select net,remaining from cost_balances where id=$1",[row.id])).rows[0]);
 const use=await post({...scope,op:"create",kind:"USAGE",title:"Support",resource:"Mentoring",product,document:"U",quantity:"8",unit:"HOUR"});
 const rated={...cost,product,usage:use.id,document:"RATE",rate:"101.234567",amount:undefined,rateFrom:dates.starts,rateTo:dates.ends,rateBasis:"Verified rate"};
 assert.equal((await balance(await post(rated))).net,"809.88");
 await assert.rejects(act(owner,{...rated,document:"RATE2"}),/cost_meter/);
 await assert.rejects(act(owner,{...cost,origin:"Commission"}),/COST_SOURCE/);
 const review={op:"review",title:"January",basis:"Occurrence",...dates,currency:"CNY",product,expected:"All external vouchers",checked:"Register",limitations:"No commission",conclusion:"SCOPED"};
 const {readCosts}=await import('../lib/product-cost-repository.ts');
 const check=await act(reviewer,review);
 const current=()=>withAiActor(reviewer,async c=>(await c.query("select cost_review_current($1) valid",[check.id])).rows[0].valid);
 assert.equal(await current(),true);
 const cmd={...cost,requestKey:id()},a=await act(owner,cmd);
 assert.equal((await act(owner,cmd)).replayed,true);
 assert.equal(await current(),false);
 await assert.rejects(act(owner,{...cost,document:" a "}),/cost_source/);
 const pending=await submit(a);
 await assert.rejects(act(owner,{...pending,op:"confirm"}),/COST_DENIED/);
 const race=async f=>{
  const results=await Promise.allSettled([f(),f()]);
  assert.equal(results.filter(v=>v.status==="fulfilled").length,1,JSON.stringify(results));
  return results.find(v=>v.status==="fulfilled").value;
 };
 const shared=await race(()=>confirm(pending));
 const allocate=lines=>act(owner,{...shared,op:"allocate",lines});
 await assert.rejects(allocate([{product,amount:"10000.01"}]),/COST_EXCESS/);
 await assert.rejects(allocate([{product,amount:"1",currency:"USD"}]),/COST_INVALID/);
 const batch=await race(()=>allocate([{product,amount:"6000"},{product:second,amount:"3000"}]));
 const split=await confirm(batch);
 assert.deepEqual(await balance(split),{net:"10000.00",remaining:"1000.00"});
 await assert.rejects(act(reviewer,review),/COST_INCOMPLETE/);
 const updated=await confirm(await act(owner,{...split,op:"allocate",lines:[{product,amount:"10000"}]}));
 assert.deepEqual(await balance(updated),{net:"10000.00",remaining:"0.00"});
 const reverse=row=>act(owner,{...row,op:"reverse",adjustment:"2026-02-01"});
 await confirm(await reverse(updated));
 assert.equal(Number((await balance(updated)).net),0);
 const orig={...cost,document:"B",amount:"20400",product},posted=await post(orig);
 const reversed=await confirm(await reverse(posted));
 await assert.rejects(reverse(reversed),/COST_LOCKED/);
 const replacement=await post({...orig,amount:"19200",replaces:posted.id});
 assert.equal((await db.query("select sum(delta)::text net from cost_events where record_id in ($1,$2)",[posted.id,replacement.id])).rows[0].net,"19200.00");
 await post({...cost,currency:"USD",line:"2",product});
 await assert.rejects(act(owner,{...cost,cohort:id(),product,document:"Z"}),/COST_INVALID/);
 await assert.rejects(act(owner,{...cost,entity:id()}),/COST_DENIED/);
 for(const a of [reader,outside]){
  await assert.rejects(act(a,cmd),/COST_DENIED/);
  assert.equal(await withAiActor(a,async c=>(await c.query("select * from cost_balances")).rowCount),0);
 }
 await assert.rejects(act(owner,{...replacement,op:"edit",amount:"0"}),/COST_LOCKED/);
 await assert.rejects(act(owner,{...replacement,revision:1,op:"reverse",adjustment:"2026-02-01"}),/COST_CONFLICT/);
 await assert.rejects(withAiActor(owner,c=>c.query("update cost_records set amount=0 where id=$1",[replacement.id])),/permission denied/);
 await assert.rejects(withAiActor(owner,c=>c.query("delete from cost_events where record_id=$1",[replacement.id])),/permission denied/);
 const undesignated=await staff("ADMIN");
 await assert.rejects(readCosts(undesignated,{}),{code:"COST_DENIED"});
 await assert.rejects(readCosts({...owner,authorization:{...owner.authorization,aal:"aal1"}},{}),{code:"COST_DENIED"});
 const summary=await readCosts(owner,{product});
 assert.equal(summary.summary.find(r=>r.currency==='CNY').net,'20009.88');
 assert.equal(summary.summary.find(r=>r.currency==='USD').net,'10000.00');
 for(const input of [{view:'commissions'},{focus:shared.id},{view:'REVIEW'},{picker:'plan',product},{picker:'item',plan:id()},{view:'categories'}])await readCosts(owner,input);
 await db.query("update workspace_memberships set role='SALES_SPECIALIST' where user_id=$1",[owner.authorization.userId]);
 await assert.rejects(act(owner,cmd));
 console.log("PASS exact consumption, approval, RLS, review invalidation, source, concurrency, correction and allocation");

}finally{
 await (await import('../lib/db/pools.ts')).closeDatabasePools();
 rmSync(temp,{recursive:true,force:true});if(db)await db.end();
 if(cid&&/^[a-f0-9]{64}$/.test(cid))run("docker",["stop","--time","3",cid]);
}

async function provision(db,ws,owner,reviewer,withAiActor){
 const entity=id(),maker=owner.authorization.userId,checker=reviewer.authorization.userId;
 await db.query("select set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false),set_config('app.aal','aal2',false)",[maker,ws]);
 const scalar=async(sql,args)=>(await db.query(sql,args)).rows[0];
  const timezone = (await scalar("select business_timezone from public.workspaces where id=$1", [ws])).business_timezone;
  const profileData = { legal_name: "Example Reporting Entity", accounting_framework: "Example Framework", business_timezone: timezone, allowed_currencies: ["USD","CNY"], cutoff_reference: "EX-CUTOFF", correction_reference: "EX-CORRECTION", retention_reference: "EX-RETENTION", authority_reference: "EX-ONBOARDING" };

  const profile = (await scalar("select public.provision_revenue_profile($1,$2,$3,$4,$5) item", [entity, maker, checker, profileData, id()])).item;
 const sub=await withAiActor(owner,async c=>(await c.query("select public.revenue_foundation_command($1,'PROFILE_SUBMIT',$2,1,'{}',$3) item",[entity,profile.id,id()])).rows[0].item);
 await withAiActor(reviewer,c=>c.query("select public.decide_revenue_approval($1,$2,'APPROVED','Verified scope',$3)",[sub.approval_reference,sub.revision,id()]));
 return entity;
}
