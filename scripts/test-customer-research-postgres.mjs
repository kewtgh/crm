import assert from "node:assert/strict";
import {randomUUID as id,randomBytes,createHash} from "node:crypto";
import {copyFileSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,rmSync} from "node:fs";
import {spawnSync} from "node:child_process";
import path from "node:path";
import pg from "pg";
import {readSheet} from "read-excel-file/node";
import {seedStudent} from "./student-ai-fixture.mjs";
import {guardian} from "./report-fixture.mjs";
import {changeReport,loadReports,readFamily} from "../lib/student-report-repository.ts";
import {commitResearch,loadResearch} from "../lib/customer-research-repository.ts";
import {closeDatabasePools} from "../lib/db/pools.ts";

const password=()=>randomBytes(32).toString("hex"),container="lumina-research-"+id().slice(0,10);
const out=path.resolve("work/research-postgres");
mkdirSync(out,{recursive:true});
const temp=mkdtempSync(path.join(out,"run-"));
const env={...process.env,NODE_ENV:"test",DATABASE_SSL:"false",OBJECT_STORAGE_PROVIDER:"local",OBJECT_STORAGE_LOCAL_ROOT:path.join(temp,"objects")};
for(const key of Object.keys(env))if(/DATABASE_URL$|DATABASE_ADMIN_URL|CRM_.*DB_PASSWORD|ENCRYPTION_KEY|HASH_SECRET|WEBHOOK|API_KEY|APP_URL/.test(key))delete env[key];
for(const role of ["APP","SYSTEM","WORKER","MIGRATOR","BACKUP"])env["CRM_"+role+"_DB_PASSWORD"]=password();
function run(command,args,vars=env,timeout=20000){
 const r=spawnSync(command,args,{env:vars,encoding:"utf8",windowsHide:true,timeout,maxBuffer:8*1024*1024});
 if(r.error||r.status!==0)throw Error(`${command} failed ${r.error?.code??r.status} ${r.stderr?.slice(-900)}`);
 return r.stdout.trim();
}
const hash=s=>createHash("sha256").update(s).digest("hex");
let db,app,cid;
try{
 const pass=password();
 cid=run("docker",["run","--detach","--rm","--pull=never","--name",container,"--label","com.lumina.crm.test=research",
   "--publish","127.0.0.1::5432","--tmpfs","/var/lib/postgresql:rw,noexec,nosuid,size=768m",
   "--env","POSTGRES_DB=lumina_research_test","--env","POSTGRES_PASSWORD","postgres:18.7-trixie"],{...env,POSTGRES_PASSWORD:pass});
 assert.match(cid,/^[a-f0-9]{64}$/);
 const port=run("docker",["inspect","--format",'{{(index (index .NetworkSettings.Ports "5432/tcp") 0).HostPort}}',cid]);
 assert.match(port,/^\d+$/);
 const url=(role,pw)=>`postgresql://${role}:${pw}@127.0.0.1:${port}/lumina_research_test`;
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
 const old=files.filter(f=>f<"202612300168");assert.equal(old.length,172);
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
 const owner=await staff("SUPER_ADMIN"),reviewer=await staff("SUPER_ADMIN"),reader=await staff("SALES_SPECIALIST"),
       viewer=await staff("SUPER_ADMIN"),outside=await staff("SUPER_ADMIN",other),user=owner.authorization.userId;
 const s=await seedStudent(db,ws,user),g=await guardian(db,ws,user,s.student);
 await db.query("insert into contracts(workspace_id,contract_number,organization_id,product_id,start_date,end_date,currency,contract_value,owner_id,created_by) values($1,'PRESERVE',$2,$3,'2026-01-01','2027-01-01','CNY',500,$4,$4)",[ws,s.program.origin,s.program.product,user]);
 const report=id(),range={from:"2024-01-01",through:"2028-12-31"},studentId=s.student;
 const selected=(await loadReports(owner,{studentId,...range,view:"facts"})).items.map(({id,kind,stamp})=>({id,kind,stamp}));
 const change=(op,revision,extra={},actor=owner)=>changeReport(actor,{op,id:report,revision,studentId,requestKey:id(),...extra});
 await change("save",0,{type:"PROGRESS",language:"en",caption:"Study progress",scope:{studentId,...range,enrollment:null,caseId:null,placement:null},
   independent:true,selected,sections:[{key:"PLAN",en:"Review next steps together.",zh:""}]});
 await change("submit",1);await change("approve",2,{checked:true},reviewer);
 const pub=await change("publish",3,g);
 const device=await readFamily({op:"pair",link:pub.link});
 const grantId=(await loadReports(owner,{studentId,report})).grants[0].id;
 await change("verify",4,{grantId,method:"IN_PERSON",code:device.code});
 await readFamily({op:"open",session:device.session});
 await readFamily({op:"feedback",session:device.session,kind:"COMMENT",body:"Private raw feedback",requestKey:id()});
 const research=files.find(name=>name.endsWith("_customer_research.sql"));
 copyFileSync("db/migrations/"+research,path.join(temp,"db/migrations",research));
 run(process.execPath,[migrator]);
 const ledger=(await db.query("select name,checksum from app_meta.schema_migrations order by name")).rows;
 assert.deepEqual(ledger,[...old,research].map(name=>({name,checksum:hash(readFileSync("db/migrations/"+name))})));
 console.log("PASS PG 18.7 upgrade from 172 with real report and feedback, hashes",ledger.length);
 app=new pg.Client({connectionString:env.DATABASE_URL});await app.connect();
 const as=u=>app.query("select set_config('app.workspace_id',$1,false),set_config('app.user_id',$2,false),set_config('app.aal','aal2',false)",[ws,u]);
 await as(user);
 const date=(days=0)=>new Date(Date.now()+days*86400000).toISOString().slice(0,10);
 const base={op:"create",name:"Decision research",question:"What determines course choice?",objective:"Understand planning",audience:"Families",
   unit:"PERSON",products:[s.program.product],method:"MIXED",starts:date(-7),ends:date(30),expected:15};
 const init={...base,requestKey:id()},first=await commitResearch(owner,init);
 let {project,revision}=first;
 const read=(view,opts={},actor=owner)=>loadResearch(actor,{project,view,...opts});
 const send=async(data,actor=owner)=>{
  const r=await commitResearch(actor,{project,revision,requestKey:id(),...data});
  revision=r.revision;return r.id;
 };
 assert.equal((await commitResearch(owner,init)).replayed,true);
 await assert.rejects(read("overview",{},reviewer),{code:"RESEARCH_DENIED"});
 await assert.rejects(read("overview",{},outside),{code:"RESEARCH_DENIED"});
 assert.equal((await loadResearch(outside,{})).total,0);
 const assign=(actor,role)=>send({op:"member",id:actor.authorization.userId,role});
 await assign(reviewer,"REVIEWER");await assign(reader,"RESEARCHER");await assign(viewer,"VIEWER");
 assert.equal((await read("members")).total,3);
 await send({op:"status",status:"IN_PROGRESS"});
 const consent={op:"participant",participation:"DECISION_MAKER",recruitment:"Workshop",basis:"CONSENT",protocol:"TEST-V1",scope:"Study planning",
   authorized:date(-5),validUntil:date(10),retainUntil:date(30),reuse:false,recontact:false,status:"JOINED",adult:true};
 const learner={...consent,kind:"STUDENT",respondent:g.recipient,id:s.student,adult:false,guardian:g.recipient,guardianRef:"TEST-G",assentRef:"TEST-A"};
 await assert.rejects(send({...consent,kind:"CONTACT",respondent:s.contact}),{code:"RESEARCH_BASIS"});
 await assert.rejects(send({...consent,kind:"STUDENT",respondent:s.contact,id:s.student}),{code:"RESEARCH_BASIS"});
 const p=await send({...learner,reuse:true});
 assert.equal((await read("participants",{},reader)).total,0);
 await assert.rejects(read("participants",{},viewer),{code:"RESEARCH_DENIED"});
 const src=(await read("overview",{picker:"FEEDBACK",sample:p})).items[0];assert.ok(src);
 const note={op:"evidence",kind:"INTERVIEW",method:"INTERVIEW",observed:date(-1),summary:"Private interview summary",participant:p};
 const linked={op:"evidence",kind:"FEEDBACK",method:"FEEDBACK",participant:p,summary:"Review timing matters",id:src.id,fingerprint:src.fingerprint};
 await assert.rejects(send({...linked,fingerprint:"1".repeat(64)}),{code:"RESEARCH_STALE"});
 const m=await send(linked),interview=await send(note);
 const replay={...note,requestKey:id(),revision,project};await send(replay);
 assert.equal((await read("evidence")).total,3);
 assert.equal((await read("overview")).counts.samples,null);
 assert.equal((await read("evidence",{},reader)).total,0);
 const anon={...consent,kind:"ANONYMOUS",basis:"ANONYMOUS"};
 for(let i=0;i<12;i++)await send({...note,participant:await send(anon),summary:"Fictional anonymous sample "+i});
 assert.equal((await read("overview")).counts.samples,13);
 assert.equal((await read("overview")).counts.interviews,14);
 assert.equal((await read("evidence",{page:2,kind:"INTERVIEW"})).evidence.length,2);
 const edu={op:"document",kind:"FINDING",title:"Planning cadence",narrative:"Families compare support intervals",limits:"Local study only",
  audience:"Prospective families",question:base.question,support:[m],counter:[interview],nextReview:date(5)};
 const finding=await send(edu);
 assert.equal((await read("findings")).findings[0].citations.filter(x=>x.counter).length,1);
 const review=key=>send({op:"review",id:key,verdict:"REVIEWED",checked:true},reviewer);
 await review(finding);
 assert.equal((await read("findings",{},reader)).total,0);
 assert.equal((await read("findings",{},viewer)).findings[0].citations.length,0);
 const details={op:"document",title:"Planning families",narrative:"Advisory service",audience:edu.audience,limits:edu.limits,goals:"Reliable guidance",decisions:"Frequency"};
 const segment=await send({...details,kind:"SEGMENT",stage:"Secondary",customerRole:"Buyer",needs:"Support",inclusion:"Seeking guidance",exclusion:"Already enrolled",support:[interview],counter:[]});
 await review(segment);
 const persona={...details,kind:"PERSONA",segment,findings:[finding],jobs:"Compare options",pain:"Complex timing",barriers:"Clarity",expectations:"Clear milestones"};
 const v1=await send(persona);await review(v1);const v2=await send({...persona,id:v1});await review(v2);
 const doc=(await read("profiles",{kind:"PERSONA"})).profiles[0];
 assert.equal(doc.version,2);assert.equal(doc.sources.length,2);
 assert.doesNotMatch(JSON.stringify(doc),new RegExp(g.recipient+"|Private interview|Private raw"));
 assert.equal((await read("history",{kind:"PERSONA"})).total,2);
 const metrics=(await read("overview")).counts;
 assert.equal(metrics.reviewed,3);
 for(const bucket of ["reviewed","pending"])assert.equal((await read("history",{bucket})).total,metrics[bucket]);
 console.log("PASS live participant, separate respondent, purpose and guardian gates, masked samples, independent reviewer, counterexample, versioned persona");
 for(const f of files.filter(name=>/0169_|0170_/.test(name)))copyFileSync("db/migrations/"+f,path.join(temp,"db/migrations",f));
 run(process.execPath,[migrator]);
 assert.equal((await db.query("select count(*)::int n from app_meta.schema_migrations")).rows[0].n,175);
 const planning=files.find(name=>name.endsWith("_product_planning.sql"));
 copyFileSync("db/migrations/"+planning,path.join(temp,"db/migrations",planning));
 run(process.execPath,[migrator]);
 assert.equal((await db.query("select count(*)::int n from app_meta.schema_migrations")).rows[0].n,176);
 const specifications=files.find(name=>name.endsWith("_product_specifications.sql"));
 copyFileSync("db/migrations/"+specifications,path.join(temp,"db/migrations",specifications));
 run(process.execPath,[migrator]);
 assert.equal((await db.query("select count(*)::int n from app_meta.schema_migrations")).rows[0].n,177);
 run(process.execPath,["scripts/db-migrate.mjs"]);
 const upgraded=(await db.query("select name,checksum from app_meta.schema_migrations order by name")).rows;
 assert.deepEqual(upgraded,files.map(name=>({name,checksum:hash(readFileSync("db/migrations/"+name))})));
 console.log("PASS migrated populated research project from 173 to",upgraded.length);
 if(process.env.RESEARCH_BROWSER==="1"){
   const {verifyResearchBrowser}=await import("./verify-research-browser.mjs");
   await verifyResearchBrowser({finance:await staff("FINANCE_SPECIALIST"),owner,reviewer,reader,outside,env,ws,container,run,db,project,root});
 }
 const {exerciseImprovement}=await import("./test-product-improvement.mjs");
 const integrated=process.env.PHASE10_CASE==="journey";
 const journey=integrated?(await import("./phase10-journey.mjs")).journey({db,ws,staff,owner,reader,reviewer,app,other,project,outside}):null;
 const downstream=await exerciseImprovement({owner,reviewer,viewer,reader,outside,db,app,ws,project,send,review,staff,
   finding,segment,v1,v2,edu,note,s,journey});
 if(integrated){await send({op:"withdraw",id:p});await downstream();}else{
 await db.query("update report_feedback set body='Corrected fictional response' where id=$1",[src.id]);
 await downstream.changed();
 assert.equal((await read("attention")).total,2);
 assert.equal((await read("evidence",{validity:"STALE"})).total,1);
 assert.equal((await read("findings")).total,0);
 await assert.rejects(send(edu),{code:"RESEARCH_STALE"});
 await send({op:"withdraw",id:p});
 assert.equal((await read("profiles")).total,0);
 assert.equal((await read("attention")).total,3);
 await assert.rejects(commitResearch(owner,replay),{code:"RESEARCH_DENIED"});
 await assert.rejects(send(note),{code:"RESEARCH_DENIED"});
 const noReuse=await send(learner);
 await assert.rejects(send({...linked,participant:noReuse}),{code:"RESEARCH_STALE"});
 const ref=await send({...note,participant:noReuse});
 const current=(await db.query("select updated_at::text stamp from students where id=$1",[s.student])).rows[0];
 await app.query("select archive_business_record('STUDENT',$1,null,$2,$3)",[studentId,current.stamp,id()]);
 assert.equal((await read("evidence",{focus:ref})).total,0);
 const archived=(await db.query("select archived_at::text as stamp from students where id=$1",[studentId])).rows[0].stamp;
 await app.query("select public.restore_recycle_record_command('workspace','STUDENT',$1,$2,$3)",[studentId,archived,id()]);
 assert.equal((await read("evidence",{focus:ref})).total,0);
 await assign(reader,"REMOVE");
 await downstream.removed();
 await assert.rejects(read("evidence",{},reader),{code:"RESEARCH_DENIED"});
 await assert.rejects(review(finding),{code:"RESEARCH_DENIED"});
 const cmd={project,revision,op:"participant",...anon,requestKey:id()};
 const concurrent=await Promise.allSettled([commitResearch(owner,cmd),commitResearch(owner,{...cmd,requestKey:id()})]);
 assert.equal(concurrent.filter(x=>x.status==="fulfilled").length,1);revision++;
 const oldKey=id();const created=await send({...anon,requestKey:oldKey},owner);

 await downstream.dependencyChecks(created,anon);
 await db.query("update research_participants set authorized=current_date-5,valid_until=current_date-3,retain_until=current_date-1 where id=$1",[created]);
 await send({op:"status",status:"IN_REVIEW"});
 await send({op:"status",status:"COMPLETED",closure:"Insufficient coverage. Repeat next year."});
 const cancelled=await commitResearch(owner,{...base,name:"Cancelled study",requestKey:id()});
 await commitResearch(owner,{op:"status",project:cancelled.project,revision:cancelled.revision,status:"CANCELLED",closure:"No recruitment",requestKey:id()});
 await downstream.terminal(cancelled.project);
 console.log("PASS correction propagation, stale sources, withdrawal, archive and restore, concurrency, closure");

 const family=await commitResearch(owner,{...base,unit:"HOUSEHOLD",requestKey:id()});project=family.project;revision=1;
 await send({op:"status",status:"IN_PROGRESS"});
 let orgPerson;
 for(let i=0;i<5;i++){
  const hh=id();await db.query("insert into households(id,workspace_id,name_zh,name_en,created_by) values($1,$2,$3,$3,$4)",[hh,ws,"Synthetic household "+i,user]);
  for(let j=0;j<2;j++){
   orgPerson=id();
   await db.query("insert into contacts(id,workspace_id,organization_id,name_zh,name_en,created_by,owner_id) values($1,$2,$3,$4,$4,$5,$5)",[orgPerson,ws,s.program.origin,"Family delegate "+i+j,user]);
   await db.query("insert into household_members(workspace_id,household_id,contact_id,member_role,created_by) values($1,$2,$3,'PARENT',$4)",[ws,hh,orgPerson,user]);
   const participant=await send({...consent,kind:"HOUSEHOLD",respondent:orgPerson,id:hh});
   await send({...note,participant});
  }
 }
 const counts=(await read("overview")).counts;assert.equal(counts.samples,5);assert.equal(counts.joined,10);
 const org=await commitResearch(owner,{...base,unit:"ORGANIZATION",requestKey:id()});project=org.project;revision=1;
 await send({op:"status",status:"IN_PROGRESS"});
 const delegate=await send({...consent,reuse:true,kind:"ORGANIZATION",respondent:orgPerson,id:s.program.origin,participation:"REPRESENTATIVE",status:"INVITED"});
 await assert.rejects(send({...note,participant:delegate}),{code:"RESEARCH_DENIED"});
 assert.equal((await read("participants",{bucket:"joined"})).total,0);
 await send({op:"join",id:delegate});await send({...note,participant:delegate});
 assert.equal((await read("participants",{bucket:"joined"})).total,1);
 assert.equal((await read("evidence")).total,1);
 const manual=(await read("evidence")).evidence[0];
 await send({op:"invalidate",id:manual.id});
 assert.equal((await read("evidence")).total,0);
 await send({...note,participant:delegate,summary:"Corrected manual material"});
 await db.query("insert into crm_activities(workspace_id,contact_id,owner_id,created_by,activity_type,summary_zh,summary_en) values($1,$2,$3,$3,'NOTE','内部资料','Raw internal note')",[ws,orgPerson,user]);
 const activity=(await read("overview",{picker:"ACTIVITY",sample:delegate})).items[0];
 const activityId=await send({...linked,participant:delegate,kind:"ACTIVITY",method:"SALES",id:activity.id,fingerprint:activity.fingerprint});
 const authorized=await read("evidence",{focus:activityId});assert.equal(authorized.total,1);
 assert.equal(authorized.evidence[0].respondent,orgPerson);
 assert.doesNotMatch(JSON.stringify(authorized),/Raw internal note/);
 await assign(reader,"RESEARCHER");
 const oldMemberRequest={op:"participant",project,revision,requestKey:id(),...consent,kind:"ORGANIZATION",id:s.program.origin,respondent:orgPerson};
 await db.query("update workspace_memberships set status='SUSPENDED' where workspace_id=$1 and user_id=$2",[ws,reader.authorization.userId]);
 await assert.rejects(read("overview",{},reader),{status:403});
 await assert.rejects(commitResearch(reader,oldMemberRequest),{status:403});
 console.log("PASS five households, ten respondents, representative and invited vs joined");
 const privacy=async(contactId,type)=>{
  await as(user);
  const op=async data=>(await app.query("select public.privacy_request_command($1,$2) result",[data,id()])).rows[0].result;
  const exp=await op({operation:"create",type,contactId,changes:{},note:"Fictional research test"});
  for(const status of ["IDENTITY_REVIEW","IN_PROGRESS","WAITING_APPROVAL","FULFILLED"]){
   if(status==="FULFILLED")await as(reviewer.authorization.userId);
   const reviewToken=(await app.query("select r->>'reviewToken' as token from jsonb_array_elements(public.list_privacy_requests('all','all','all','all',1,20)->'items') r where r->>'id'=$1",[exp.id])).rows[0].token;
   await op({operation:"manage",id:exp.id,status,identityStatus:status==="IDENTITY_REVIEW"?"PENDING":"VERIFIED",reviewToken,decision:"Verified synthetic test"});
  }
  if(type==="EXPORT"){
   run(process.execPath,["scripts/process-generated-jobs.mjs"]);
   const job=(await db.query("select id,status from generated_jobs where privacy_request_id=$1",[exp.id])).rows[0];assert.equal(job.status,"READY");
   const data=JSON.stringify(await readSheet(readFileSync(path.join(temp,"objects","exports",ws,job.id+".xlsx"))));
   assert.match(data,/research_participation/);assert.doesNotMatch(data,/Private interview|Private raw|TEST-V1|Planning families|Planning cadence/);
  }
 };
 await privacy(g.recipient,"EXPORT");
 assert.equal((await db.query("select id from research_participants where id=$1",[created])).rowCount,0);
 await privacy(g.recipient,"DELETION");
 await downstream.erased();
 assert.equal((await db.query("select id from research_participants where respondent=$1",[g.recipient])).rowCount,0);
 assert.equal((await db.query("select id from research_documents where title='' and erased_at is not null and id=any($1)",[[finding,segment,v1,v2]])).rowCount,4);
 assert.equal((await db.query("select id from student_success_cases where id=$1",[s.caseId])).rowCount,1);
 assert.equal((await db.query("select id from contracts where contract_number='PRESERVE' and contract_value=500")).rowCount,1);
 console.log("PASS real generated jobs Worker, minimized XLSX, expired participation, formal erasure, preserved service and contract");
 }
}finally{
 await closeDatabasePools();await app?.end();await db?.end();
 if(cid&&/^[a-f0-9]{64}$/.test(cid))run("docker",["stop","--time","3",cid]);
 if(path.dirname(temp)===out&&path.basename(temp).startsWith("run-"))rmSync(temp,{recursive:true});
}
