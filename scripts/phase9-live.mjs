import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {existsSync,readFileSync,writeFileSync} from "node:fs";
import {hash} from "argon2";
import {setTimeout as delay} from "node:timers/promises";
import {spawnSync} from "node:child_process";

const secret=()=>randomBytes(32).toString("hex");
export async function browserTest(inputs){
 const {run,env,net,root,ws,filter,p2,expected,contract,enrollment,one,db,owner,reviewer,authorize,staff,connect,flags,docker,image}=inputs;
 const base="http://127.0.0.1:37952",iid=image("app");
 const decision=await staff("ADMIN");
 if(!inputs.fresh)await authorize(decision.authorization.userId);
 const people={owner,reviewer,decision,researcher:await staff("SALES_SPECIALIST"),finance:await staff("FINANCE_SPECIALIST"),
    viewer:await staff("ADMIN"),catalog:await staff("ADMIN"),assignee:await staff("ACADEMIC_SPECIALIST"),
    outsider:await staff("ADMIN",(await one("select id from workspaces where id<>$1",[ws])).id)};
 const users={};
 for(const [role,seat] of Object.entries(people)){
  await db.query("insert into app_auth.password_credentials(user_id,password_hash,parameters) values($1,$2,$3)",
   [seat.authorization.userId,await hash(randomBytes(32)),{algorithm:"argon2id"}]);
  users[role]={token:seat.token,csrf:seat.csrf,name:seat.name};
 }
 const full=!process.env.PHASE9_STAGE||inputs.fresh;
 const common={CRM_WORKSPACE_ID:ws,DATABASE_SSL:"false",OBJECT_STORAGE_PROVIDER:"local",OBJECT_STORAGE_LOCAL_ROOT:"/tmp/objects",
  INVITATION_CREDENTIAL_ENCRYPTION_KEY:secret(),EMAIL_DELIVERY_WEBHOOK_URL:"http://127.0.0.1:1",EMAIL_DELIVERY_WEBHOOK_TOKEN:secret()};
 const web={...common,APP_URL:base,DATABASE_URL:connect(env.DATABASE_URL),SYSTEM_DATABASE_URL:connect(env.SYSTEM_DATABASE_URL),
  NEXT_PUBLIC_TURNSTILE_SITE_KEY:"fictional",TURNSTILE_SECRET_KEY:secret(),TURNSTILE_EXPECTED_HOSTNAME:"127.0.0.1",ALTCHA_HMAC_SECRET:secret(),
  LOGIN_THROTTLE_HASH_SECRET:secret(),TRUSTED_DEVICE_HASH_SECRET:secret(),TOTP_ENCRYPTION_KEY:secret(),OBJECT_STORAGE_SIGNING_SECRET:secret()};
 const worker={...common,WORKER_DATABASE_URL:connect(env.WORKER_DATABASE_URL)};
 const live=[];
 const start=(service,vars)=>{
   const cid=docker(["run","--rm","--pull=never","--network",net,"-d",...(service==="web"?["-p","127.0.0.1:37952:3200"]:[]),...flags(vars),iid,service],vars);
   assert.match(cid,/^[a-f0-9]{64}$/);live.push(cid);return cid;
 };
 const ready=async(cid,name)=>{
   for(let i=0;i<20;i++){
     try{docker(["exec",cid,"node","scripts/container-entrypoint.mjs",name+"-health"]);return;}
     catch(e){if(i===19||!docker(["ps","--quiet","--filter","id="+cid]))throw e;await delay(500);}
   }
 };
 try{
   if(full){
    const schema="test_lumina_deployment_"+randomBytes(6).toString("hex");
    await db.query("create database "+schema);
    console.log(run(process.execPath,["--test","tests/deployment-schema-postgres.test.mjs"],{...env,
     DEPLOYMENT_TEST_DATABASE_URL:root.replace("/lumina_crm","/"+schema)},45000));
    const broken={...web};delete broken.ALTCHA_HMAC_SECRET;
    assert.throws(()=>docker(["run","--rm","--pull=never","--network",net,...flags(broken),iid,"web"],broken),/ALTCHA_HMAC_SECRET/);
    assert.throws(()=>docker(["run","--rm","--pull=never","--network",net,...flags(worker),iid,"worker-health"],worker),/health|heartbeat|WORKER/i);
    const cid=start("worker",worker);
    await ready(cid,"worker");
    console.log("PASS post-migration failed preflight, negative health and actual worker heartbeat");
    docker(["stop","--time","6",live.pop()]);
   }
   const cid=start("web",web);
   await ready(cid,"web");
   console.log("PASS production web",iid);
   if(inputs.fresh){
    const empty=await fetch(base+"/api/customer-research?view=projects",{headers:{cookie:"crm_session="+owner.token}});
    assert.equal(empty.status,200);
    assert.equal((await empty.json()).total,0);
    assert.equal(Number((await one("select count(*) from research_projects")).count),0);
    console.log("PASS clean workspace authorized first read");
    return;
   }
   if(!existsSync("dist")){
    run("docker",["cp",cid+":/app/dist","./dist"]);
    writeFileSync("work/p9d/dist-source",iid);
   }
   assert.equal(readFileSync("work/p9d/dist-source","utf8"),iid);
   assert.ok(process.env.npm_execpath);
   const qa=spawnSync(process.execPath,[process.env.npm_execpath,"run","qa:chromium-1260"],{env:{...env,
    QA_BASE_URL:base,QA_PHASE:"customer-research",QA_OUTPUT_DIR:"work/browser-qa-chromium-1260/p9d",
    QA_RESEARCH_USERS:JSON.stringify(users),QA_PHASE9:JSON.stringify({filter,p2,expected,contract,enrollment})},
    windowsHide:true,timeout:110000,stdio:"inherit"});
   if(qa.error)throw qa.error;
   assert.equal(qa.status,0,"Chromium integrated journey");

   const flow=await one(`select i.status,r.verdict,t.status task,i.independent,i.owner_id=$2 proposer,
    r.reviewer=$3 reviewer,t.owner_id=$4 assignee,r.finding_id is not null followup,
    (select count(*)::int from improvement_measures where improvement_id=i.id) snapshots
    from product_improvements i join improvement_reviews r on i.id=r.improvement_id join improvement_tasks l on i.id=l.improvement_id
    join crm_tasks t on l.task_id=t.id where i.workspace_id=$1 and i.title='Earlier planning pilot'`,[ws,owner.authorization.userId,decision.authorization.userId,people.assignee.authorization.userId]);
   assert.deepEqual(flow,{status:"COMPLETED",verdict:"MISSED",task:"DONE",snapshots:2,independent:true,proposer:true,reviewer:true,assignee:true,followup:true});
   console.log("Independent readback",flow);
   if(full||process.env.PHASE9_STAGE==="ui"){
     const {postChecks}=await import("./phase9-dependencies.mjs");
     await postChecks({...inputs,people,base});
   }
 }finally{
  for(const cid of live.reverse())if(docker(["ps","--quiet","--filter","id="+cid]))docker(["stop","--time","4",cid]);
 }
}
