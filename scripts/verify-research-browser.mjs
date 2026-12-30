import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {existsSync,readFileSync,writeFileSync} from "node:fs";
import {hash} from "argon2";

export async function verifyResearchBrowser({owner,reviewer,reader,finance,outside,env,ws,container,run,db,project,root}){
 const base="http://127.0.0.1:37952",web=container+"-web",network=container+"-net";
 const image=readFileSync("work/research-browser/verify.iid","utf8").trim();
 assert.match(image,/^sha256:[a-f0-9]{64}$/);
 assert.ok(process.env.npm_execpath,"Start via npm run test:research:postgres");
 const schema="test_lumina_deployment_"+randomBytes(6).toString("hex");
 await db.query("create database "+schema);
 console.log(run(process.execPath,["--test","tests/deployment-schema-postgres.test.mjs"],{...env,
  DEPLOYMENT_TEST_DATABASE_URL:root.replace("lumina_research_test",schema)},45000));
 const users={};
 for(const [role,staff] of Object.entries({owner,reviewer,reader,finance,outside})){
  await db.query("insert into app_auth.password_credentials(user_id,password_hash,parameters) values($1,$2,$3)",
   [staff.authorization.userId,await hash(randomBytes(32)),{algorithm:"argon2id"}]);
  users[role]={token:staff.token,csrf:staff.csrf,name:staff.name};
 }
 const vars={CRM_WORKSPACE_ID:ws,APP_URL:base,DATABASE_SSL:"false",
  DATABASE_URL:env.DATABASE_URL.replace(/127\.0\.0\.1:\d+/,container+":5432"),
  SYSTEM_DATABASE_URL:env.SYSTEM_DATABASE_URL.replace(/127\.0\.0\.1:\d+/,container+":5432")};
 const net=run("docker",["network","create",network]);
 let cid;
 try{
  run("docker",["network","connect",network,container]);
  cid=run("docker",["run","--rm","-d","--network",network,"--name",web,"-p","127.0.0.1:37952:3000",
    ...Object.keys(vars).flatMap(k=>["-e",k]),image,"npm","start","--","--hostname","0.0.0.0","--port","3000"],{...env,...vars});
  assert.match(cid,/^[a-f0-9]{64}$/);
  for(let i=0;i<45;i++){
   if(await fetch(base+"/api/health",{signal:AbortSignal.timeout(1000)}).catch(()=>null))break;
   if(i===44)throw Error("Local verification server unavailable");
   await new Promise(r=>setTimeout(r,300));
  }
  if(!existsSync("dist")){
   run("docker",["cp",cid+":/app/dist","./dist"]);
   writeFileSync("work/research-browser/dist-source",image);
  }
  assert.equal(readFileSync("work/research-browser/dist-source","utf8"),image);
  console.log(run(process.execPath,[process.env.npm_execpath,"run","qa:chromium-1260"],{...env,
    QA_BASE_URL:base,QA_PHASE:"customer-research",QA_OUTPUT_DIR:"work/browser-qa-chromium-1260/research-browser",
    QA_RESEARCH_USERS:JSON.stringify(users),QA_RESEARCH_PROJECT:project},110000));
  const item=(await db.query(`select p.status,(select count(*)::int from public.research_documents where project_id=p.id) n,
    (select count(*)::int from public.research_participants where project_id=p.id and status='WITHDRAWN') withdrawn,
    (select count(*)::int from public.research_reviews where project_id=p.id) reviews
    from public.research_projects p where workspace_id=$1 and name='Study cadence'`,[ws])).rows[0];
  assert.deepEqual(item,{status:"IN_PROGRESS",n:3,withdrawn:1,reviews:3});
  const flow=(await db.query(`select i.status,r.verdict,t.status task, (select count(*)::int from improvement_measures where improvement_id=i.id) snapshots
    from product_improvements i join improvement_reviews r on i.id=r.improvement_id join improvement_tasks l on i.id=l.improvement_id
    join crm_tasks t on l.task_id=t.id where i.workspace_id=$1 and i.title='Earlier planning pilot'`,[ws])).rows;
  assert.deepEqual(flow,[{status:"COMPLETED",verdict:"MISSED",task:"DONE",snapshots:2}]);
  console.log("PASS independent database readback",item,flow);
 }finally{
  if(cid&&/^[a-f0-9]{64}$/.test(cid))run("docker",["stop","--time","3",cid]);
  run("docker",["network","disconnect",network,container]);
  run("docker",["network","rm",net]);
 }
}
