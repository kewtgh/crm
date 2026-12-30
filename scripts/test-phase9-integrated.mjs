import assert from "node:assert/strict";
import {randomUUID as id,randomBytes,createHash} from "node:crypto";
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from "node:fs";
import {spawnSync} from "node:child_process";
import path from "node:path";
import pg from "pg";
import {readPerformance,performanceSql} from "../lib/product-performance-query.ts";
import {performanceSchema} from "../lib/product-performance.ts";
import {exerciseImages} from "./phase9-runtime.mjs";
import {changeReport,loadReports,readFamily} from "../lib/student-report-repository.ts";
import {closeDatabasePools} from "../lib/db/pools.ts";

const password=()=>randomBytes(32).toString("hex"),container="lumina-integrated-"+id().slice(0,10);
const phase10=process.env.PHASE9_STAGE==="phase10";
const out=path.resolve(phase10?"..":"work/p9d");
if(phase10)assert.equal(path.resolve(""),path.join(out,"snapshot"));
mkdirSync(out,{recursive:true});
const temp=mkdtempSync(path.join(out,"run-"));
const env={...process.env,NODE_ENV:"test",DATABASE_SSL:"false",OBJECT_STORAGE_PROVIDER:"local",OBJECT_STORAGE_LOCAL_ROOT:path.join(temp,"objects")};
for(const key of Object.keys(env))if(/DATABASE_URL$|DATABASE_ADMIN_URL|CRM_.*DB_PASSWORD|ENCRYPTION_KEY|HASH_SECRET|WEBHOOK|API_KEY|APP_URL/.test(key))delete env[key];
for(const role of ["APP","SYSTEM","WORKER","MIGRATOR","BACKUP"])env["CRM_"+role+"_DB_PASSWORD"]=password();
function run(command,args,vars=env,timeout=20000){
 const r=spawnSync(command,args,{env:vars,encoding:"utf8",windowsHide:true,timeout,maxBuffer:8*1024*1024});
 if(r.error||r.status!==0)throw Error(`${command} failed ${r.error?.code??r.status} ${(r.stderr||r.stdout)?.slice(-1600).replace(/postgres(?:ql)?:\/\/[^\s]+/g,"[redacted]")}`);
 return r.stdout.trim();
}
const hash=s=>createHash("sha256").update(s).digest("hex");
let db,cid;
try{
 const pass=password();
 cid=run("docker",["run","--detach","--rm","--pull=never","--name",container,"--label","com.lumina.crm.test=research",
   "--publish","127.0.0.1::5432","--tmpfs","/var/lib/postgresql:rw,noexec,nosuid,size=768m",
   "--env","POSTGRES_DB=lumina_crm","--env","POSTGRES_PASSWORD","postgres:18.7-trixie"],{...env,POSTGRES_PASSWORD:pass});
 assert.match(cid,/^[a-f0-9]{64}$/);
 const port=run("docker",["inspect","--format",'{{(index (index .NetworkSettings.Ports "5432/tcp") 0).HostPort}}',cid]);
 assert.match(port,/^\d+$/);
 const url=(role,pw)=>`postgresql://${role}:${pw}@127.0.0.1:${port}/lumina_crm`;
 const root=url("postgres",pass);
 for(let i=0;i<30;i++){
  db=new pg.Client({connectionString:root,connectionTimeoutMillis:500,statement_timeout:10000});
  try{await db.connect();break;}catch{await db.end().catch(()=>{});db=null;if(i===29)throw Error("PG_NOT_READY");await new Promise(r=>setTimeout(r,200));}
 }
 Object.assign(env,{DATABASE_ADMIN_URL:root,MIGRATION_DATABASE_URL:url("crm_migrator",env.CRM_MIGRATOR_DB_PASSWORD),DATABASE_URL:url("crm_app",env.CRM_APP_DB_PASSWORD),
   SYSTEM_DATABASE_URL:url("crm_system",env.CRM_SYSTEM_DB_PASSWORD),WORKER_DATABASE_URL:url("crm_worker",env.CRM_WORKER_DB_PASSWORD)});
 Object.assign(process.env,{DATABASE_SSL:"false",DATABASE_URL:env.DATABASE_URL,SYSTEM_DATABASE_URL:env.SYSTEM_DATABASE_URL,WORKER_DATABASE_URL:env.WORKER_DATABASE_URL});

 const legacy=path.resolve(out,"legacy"),snapshot=path.resolve(out,"snapshot");
 const migrate=(dir,script="db-migrate")=>run(process.execPath,[path.join(dir,"scripts",script+".mjs")],env,60000);
 const q=(s,p)=>db.query(s,p),one=async(s,p)=>(await q(s,p)).rows[0];
 const ledger=async(name,n)=>{
   const entries=(await q("select name,checksum from app_meta.schema_migrations order by name")).rows;
   const manifest=JSON.parse(readFileSync(path.join(out,name+".json"),"utf8"));
   assert.equal(entries.length,n);
   for(const entry of entries)assert.equal(entry.checksum,manifest["db/migrations/"+entry.name],entry.name);
   console.log(name,n,hash(JSON.stringify(entries)));
 };
 const stage=process.env.PHASE9_STAGE;
 assert.ok([undefined,"","domain","restore","ui","fresh","fault","phase10"].includes(stage));
 const fresh=stage==="fresh", source=fresh?snapshot:legacy;
 migrate(source,"db-bootstrap");
 migrate(source);
 if(fresh)await ledger("snapshot",175);
 else await ledger("legacy",172);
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

 const owner=await staff("ADMIN"),reviewer=await staff("ADMIN"),user=owner.authorization.userId;
 if(fresh){
   const net=run("docker",["network","create",container+"-fresh"]);
   assert.match(net,/^[a-f0-9]{64}$/);
   try{
     run("docker",["network","connect","--alias","postgres",net,container]);
     await exerciseImages("browser",{run,env,net,ws,root,out,q,one,url,owner,reviewer,staff,db,fresh});
   }finally{
     run("docker",["network","disconnect",net,container]);
     run("docker",["network","rm",net]);
   }
 }else{
 const actor=async(person=user,root=false)=>{
   await q("reset role");
   await q("select set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false),set_config('app.aal','aal2',false)",[person,ws]);
   if(!root)await q("set role crm_app");
 };
 const school=(await one("insert into public.organizations(workspace_id,name_zh,name_en,owner_id,created_by) values($1,'示例合作校','Example Academy',$2,$2) returning id",[ws,user])).id;
 await actor();
 const product=async name=>(await one("select * from create_product_with_price('AUTO',$1,$1,'PROJECT','一年','Year','','','ACTIVE','CNY',500)",[name])).id;
 const p=await product("Cadence Academy"),p2=await product("Workshop Academy");
 const c=id();
 await q("select save_product_cohort($1,null,$2,$3)",[c,{product_id:p,code:"CADENCE-01",name_zh:"学习支持",name_en:"Study cadence",intake_type:"FALL",academic_year:"2026-27",
   application_open_on:"2026-01-01",application_deadline:"2026-06-01",start_on:"2026-09-01",end_on:"2028-05-31",
   target_enrollment:20,capacity:30,status:"RECRUITING",default_currency:"CNY",owner_id:user},id()]);
 const family=(await one("select create_household_with_people($1,$2) x",[{household:{nameZh:"示例家庭",nameEn:"Sample Household"},people:[
   {nameEn:"Example Guardian",role:"PARENT",primary:true,email:"respondent@example.invalid"}]},id()])).x;
 const recipient=family.members[0].contact_id;
 const h=(await one("select household_id from household_members where contact_id=$1",[recipient])).household_id;
 const student=(await one("select create_education_identity('STUDENT',$1,$2) x",[{nameZh:"示例学生",nameEn:"Study Learner",grade:"Grade 7",academicYear:"2026-2027",currentClass:"",interests:[],preferredLearningStyle:"UNSPECIFIED"},id()])).x;
 await q("select save_household_member($1,$2,'STUDENT',false)",[h,student.person_id]);
 const relationship=(await one("select id from save_student_guardian($1,$2,'GUARDIAN',true,false,true)",[student.id,recipient])).id;
 const lead=id();
 await q("select save_lead($1,null,$2,$3)",[lead,{subject_type:"HOUSEHOLD",household_id:h,name_zh:"家庭咨询",name_en:"Family consultation",source:"INQUIRY",qualification_score:0,qualification_note:"",status:"NEW",pool_visibility:"PRIVATE",next_action:""},id()]);
 await q("select save_lead($1,1,$2,$3)",[lead,{status:"QUALIFIED",qualification_score:80,next_action:"Review study plan"},id()]);
 const o=(await one("select id from convert_lead_to_opportunity($1,'教育规划','Education plan',500,'CNY',$2,$3,$4)",[lead,id(),p,c])).id;
 // A required product line provides authoritative quote-line provenance for fulfillment.
 const bundle=await one("select id from create_product_bundle('CADENCE-TERM','学期支持','Study term',$1)",[JSON.stringify([{productId:p,quantity:1,optional:false,discountCeiling:0}])]);
 const quote=(await one("select id from create_buyer_quote($1,null,$2,$3,null,$4,null,'CNY',500,0,'2099-01-01','','',null)",["QT-"+id(),h,o,bundle.id])).id;
 await q("select submit_quote($1,'Fictional terms')",[quote]);
 await q("select idempotent_accept_quote($1,$2)",[quote,id()]);
 const contract=await one("select * from convert_quote_to_contract($1,$2,current_date,current_date+365)",[quote,"C-"+id()]);
 const enrollment=id(),serviceCase=id(),enrolled=new Date(Date.now()-3600*1000).toISOString();
 const data={student_id:student.id,cohort_id:c,household_id:h,opportunity_id:o,status:"ACTIVE",owner_id:user,sales_owner_id:user,enrolled_at:enrolled,completed_at:null,withdrawn_at:null,withdrawal_reason:""};
 const original=await one("select * from save_student_enrollment($1,null,$2,$3,'')",[enrollment,data,id()]);
 await q("select link_contract_enrollment($1,$2,$3,$4)",[id(),contract.id,enrollment,id()]);
 const schedule=(await one("select id from save_receivable_schedule($1,$2)",[contract.id,JSON.stringify([{dueDate:(await one("select current_date::text d")).d,amount:500}])])).id;
 await q("select record_trade_payment($1,$2,300,'CNY','Sample receipt',current_date,$3,null)",[contract.id,schedule,id()]);
 await q("select save_student_success_case($1,null,$2,$3)",[serviceCase,{enrollment_id:enrollment,status:"ACTIVE",owner_id:user,health_status:"UNKNOWN",next_review_on:"2027-01-15",success_summary:null,plan_summary:"Practice weekly"},id()]);
 console.log("PASS household, student, product, cohort, accepted offer, contract, enrollment, payment and case");
 await q("select create_student_action_task($1,'CASE',$2,1,'SUPPORT_REVIEW/2027-01-15',$3,$4)",[student.id,serviceCase,{title:"Arrange study review",dueAt:"2027-01-15T01:00:00Z",ownerId:user},id()]);
 const fixed={scope_type:"PRODUCT",product_id:p,cohort_id:null,attribution_type:"PRIMARY",basis_type:"FIXED_PER_ENROLLMENT",fixed_amount:"30.00",fixed_currency:"CNY",rate_bps:null,earning_event:"ENROLLMENT_ACTIVE"};
 const vid=id(),terms={organization_id:school,agreement_code:"CADENCE-1",name_zh:"渠道协议",name_en:"Channel agreement",effective_from:"2026-01-01",effective_to:"2028-12-31",signed_on:null,reference_number:null,notes:"Fictional terms",rules:[fixed]};
 await q("select save_channel_agreement($1,$2,null,$3,$4)",[id(),vid,terms,id()]);
 await q("select change_channel_agreement_status($1,1,'ACTIVE','Reviewed terms',$2)",[vid,id()]);
 await q("select save_enrollment_attribution($1,$2,$3)",[id(),{enrollment_id:enrollment,attribution_type:"PRIMARY",source_organization_id:school,source_contact_id:null,source_event_id:null,source_campaign_id:null,source_referral_id:null,note:""},id()]);
 const rule=await one("select id from channel_commission_rules where agreement_version_id=$1",[vid]);
 await q("select generate_commission_accrual($1,$2,null,$3)",[rule.id,enrollment,id()]);
 await q("select save_student_enrollment($1,$2,$3,$4,'Confirmed instruction delivered')",[enrollment,original.revision,{...data,status:"COMPLETED",completed_at:new Date().toISOString()},id()]);
 await q("reset role");
 const authorize=async member=>{
  // Only the two explicitly assigned CRM subjects. Project membership grants neither.
  for(const subject of [student.person_id,recipient])await q("insert into record_collaborators(workspace_id,resource_type,resource_id,user_id,access_level,granted_by) values($1,'CONTACT',$2,$3,'READ',$4)",[ws,subject,member,user]);
 };
 await authorize(reviewer.authorization.userId);
 const contactVersion=(await one("select to_jsonb(updated_at)#>>'{}' as stamp from public.contacts where id=$1",[recipient])).stamp;
 const g={recipient,contactVersion,relationship,relationshipRevision:1,basis:"SYNTH-REPORT",expires:new Date(Date.now()+86400000).toISOString()};
 const report=id(),range={from:"2024-01-01",through:"2028-12-31"},studentId=student.id;
 const selected=(await loadReports(owner,{studentId,...range,enrollment,caseId:serviceCase,view:"facts"})).items.map(({id,kind,stamp})=>({id,kind,stamp}));
 const change=(op,revision,extra={},actor=owner)=>changeReport(actor,{op,id:report,revision,studentId,requestKey:id(),...extra});
 await change("save",0,{type:"PROGRESS",language:"en",caption:"Study progress",scope:{studentId,...range,enrollment,caseId:serviceCase,placement:null},
   independent:true,selected,sections:[{key:"PLAN",en:"Review next steps together.",zh:""}]});
 await change("submit",1);await change("approve",2,{checked:true},reviewer);
 const pub=await change("publish",3,g);
 const device=await readFamily({op:"pair",link:pub.link});
 const grantId=(await loadReports(owner,{studentId,report})).grants[0].id;
 await change("verify",4,{grantId,method:"IN_PERSON",code:device.code});
 await readFamily({op:"open",session:device.session});
 await readFamily({op:"feedback",session:device.session,kind:"COMMENT",body:"Private raw feedback",requestKey:id()});

 console.log("PASS activated agreement, accrual and independently reviewed, paired, opened report with feedback");
 await postRevenue({q,one,actor,staff,user,reviewer,contract,p,enrollment,ws,authorize});
 console.log("PASS distinct financial authorities, evidence and posting");

 const yearEnd=(await one("select greatest(date '2026-12-31',(now() at time zone business_timezone)::date)::text d from workspaces where id=$1",[ws])).d;
 const filter={products:p,cohorts:c,group:"cohort",currency:"CNY",from:"2026-01-01",to:yearEnd};
 const expected={revenue:500,commission:30,feedback:1,receipts:300};
 const history=async()=>{
   const result={};
   for(const table of ["products","contacts","students","households","student_enrollments","opportunities","contracts","payments",
    "receivable_schedules","contract_enrollment_links","recognized_revenue_facts","commission_accruals","student_success_cases","student_reports","report_grants","report_feedback","crm_tasks"]){
     const rows=(await q("select to_jsonb(t) j from public."+table+" t where workspace_id=$1 order by id",[ws])).rows;
     assert.ok(rows.length>0,table);
     result[table]=[rows.length,hash(JSON.stringify(rows))];
   }
   console.log("Historical record digest",hash(JSON.stringify(result)),Object.values(result).map(x=>x[0]).join("/"));
   return result;
 };
 const verifySource=async()=>{
   await actor();
   const result=await one(`select public.report_visible(r) visible,
     public.report_visible(jsonb_populate_record(r,jsonb_build_object('sources',jsonb_build_array(jsonb_build_object('stage',r.enrollment_id))))) matching,
     public.report_visible(jsonb_populate_record(r,jsonb_build_object('sources',jsonb_build_array(jsonb_build_object('stage',gen_random_uuid()))))) missing
     from public.student_reports r where id=$1`,[report]);
   assert.deepEqual(result,{visible:true,matching:true,missing:false});
   await q("reset role");
   console.log("PASS report visibility, matching and missing source stage");
 };
 await verifySource();
 const before=await history();
 const facts=await one(`select
   (select sum(amount) from recognized_revenue_facts where contract_id=$1 and currency='CNY') revenue,
   (select sum(commission_amount) from commission_accruals where enrollment_id=$2 and currency='CNY') commission,
   (select count(*) from report_feedback f join report_grants g on g.id=f.grant_id join student_reports r on r.id=g.report_id where r.enrollment_id=$2) feedback,
   (select sum(amount) from payments where contract_id=$1 and status='CONFIRMED') receipts`,[contract.id,enrollment]);
 for(const [key,value] of Object.entries(expected))assert.equal(Number(facts[key]),value,key);
 console.log("Authoritative CNY",facts);
 const net=run("docker",["network","create",container+"-suite"]);
 assert.match(net,/^[a-f0-9]{64}$/);
 try{
   run("docker",["network","connect","--alias","postgres",net,container]);
   const inputs={run,env,container,net,ws,root,out,q,one,url,owner,reviewer,staff,authorize,db,filter,p,p2,c,recipient,student,serviceCase,enrollment,expected};
   if(phase10){
    const {readDatabaseSchema,applicationRollbackDecision,schemaEvidence}=await import("./lib/deployment-schema.mjs");
    const previousImageSchema=await readDatabaseSchema(db);
    const beforeRestore=async(imageRows)=>{
     const legacyImage=schemaEvidence(imageRows);
     assert.deepEqual(legacyImage,previousImageSchema);
     console.log("Legacy image and pre-upgrade ledger",legacyImage);
     migrate(snapshot);
     await ledger("snapshot",183);
     assert.deepEqual(await history(),before);
     await verifySource();
     const database=await readDatabaseSchema(db);
     assert.equal(applicationRollbackDecision({migrationState:"COMPLETED",database,previousImageSchema}).status,"UNSAFE");
     const decision=applicationRollbackDecision({migrationState:"COMPLETED",database,previousImageSchema:legacyImage});
     assert.deepEqual(decision,{status:"UNSAFE",reason:"APPLICATION_ROLLBACK_UNSAFE"});
     console.log("Old image refused",decision,database);
     await ledger("snapshot",183);
     for(const table of ["economic_mandates","product_duties","economic_authorizations"])
      assert.equal((await q("select 1 from "+table)).rowCount,0);
     run(process.execPath,["scripts/process-generated-jobs.mjs"],env);
     console.log("PASS populated upgrade, application read, worker, default deny and incompatible rollback refusal");
    };
    await exerciseImages("restore",{...inputs,beforeRestore});
   }
   if(!stage||stage==="restore")await exerciseImages("restore",inputs);
   if(stage==="restore"||phase10)console.log(phase10?"PASS synthetic historical upgrade and recovery":"Backup rehearsal only");
   else {
     if(stage==="fault"){
       // Disposable namespace collision, never touch a migration receipt.
       await q("create table public.research_projects(test_marker integer)");
       await assert.rejects(exerciseImages("upgrade",inputs),/already exists|42P07/i);
       await ledger("legacy",172);
       assert.deepEqual(await history(),before);
       await q("alter table public.research_projects rename to synthetic_collision");
       console.log("PASS failed migration retained ledger and historical facts, retrying after collision isolated");
     }
     if(stage!=="domain")await exerciseImages("upgrade",inputs);
     else migrate(snapshot);
     await ledger("snapshot",175);
     await verifySource();
     assert.deepEqual(await history(),before);
     await actor();
     for(const [detail,value] of Object.entries(expected)){
       const result=await readPerformance(db,ws,"ADMIN",performanceSchema.parse({...filter,detail}));
       assert.equal(Number(result.totals[detail]),value,detail);
       assert.equal(result.detailCount,1);
       assert.equal(Number(result.details[0].amount),value);
       assert.equal(result.details[0].id,["receipts","revenue"].includes(detail)?contract.id:enrollment);
     }
     const plan=(await one("explain (analyze,buffers,format json) "+performanceSql,
       [ws,[p],[c],true,true,"CNY",filter.from,filter.to,null,0,true,true,true,true,true,true,true,true,0,"ADMIN"]))["QUERY PLAN"][0];
     writeFileSync(path.join(out,"joint-plan.json"),JSON.stringify(plan));
     console.log("PASS one product, cohort and period with authoritative drill IDs",plan["Execution Time"]);
     await q("reset role");
     if(!stage)await exerciseImages("candidateBackup",inputs);
     if(!stage||stage==="ui")await exerciseImages("browser",{...inputs,contract:contract.id,temp,change,grantId});
   }
 }finally{
   run("docker",["network","disconnect",net,container]);
   run("docker",["network","rm",net]);
 }
 }
 }finally{
 await closeDatabasePools();await db?.end();
 if(cid&&/^[a-f0-9]{64}$/.test(cid))run("docker",["stop","--time","3",cid]);
 if(path.dirname(temp)===out&&path.basename(temp).startsWith("run-"))rmSync(temp,{recursive:true});
}

async function postRevenue({q,one,actor,staff,user,reviewer,contract,p,enrollment,ws,authorize}) {
 const maker=user,checker=reviewer.authorization.userId,entity=id();
 const verifier=(await staff("ADMIN")).authorization.userId,poster=(await staff("ADMIN")).authorization.userId;
 await authorize(verifier);await authorize(poster);
 await actor(maker,true);
  const foundation = async (command, target, data = {}, rev = null, key = id()) => (await one("select public.revenue_foundation_command($1,$2,$3,$4,$5,$6) x", [entity, command, target, rev, data, key])).x;
  const approve = async row => { await actor(checker); await q("select public.decide_revenue_approval($1,$2,'APPROVED','Example review',$3)", [row.approval_reference, row.revision, id()]); await actor(); };
  const tz = (await one("select business_timezone from public.workspaces where id=$1", [ws])).business_timezone;
  const profile = (await one("select public.provision_revenue_profile($1,$2,$3,$4,$5) x", [entity, maker, checker, { legal_name: "Example Evidence Entity", accounting_framework: "Example Framework", business_timezone: tz, allowed_currencies: ["USD", "CNY", "JPY"], cutoff_reference: "EX-CUTOFF", correction_reference: "EX-CORRECTION", retention_reference: "EX-RETENTION", authority_reference: "EX-ONBOARDING" }, id()])).x;
 await actor();
 await approve(await foundation("PROFILE_SUBMIT",profile.id,{},1));
 for(const [user,authority] of [[verifier,"EVIDENCE_VERIFIER"],[maker,"RECOGNITION_PREPARER"],[verifier,"RECOGNITION_REVIEWER"],[poster,"POSTING_AUTHORITY"]]){
    const assigned = await foundation("AUTHORITY_ASSIGN",id(),{user_id:user,authority,effective_from:"2020-01-01T00:00:00Z",reference:"EX-RECOGNITION-AUTHORITY"});
   await approve(assigned);
 }
 await foundation("PERIOD_CREATE",id(),{period_key:"CALENDAR",start_on:"2026-01-01",end_on:(await one("select greatest(date '2026-12-31',(now() at time zone $1)::date)::text d",[tz])).d});
  const cv = await one("select id,version,snapshot->>'source_quote_version_id' as quote from public.contract_versions where contract_id=$1 order by version desc limit 1", [contract.id]);
  await foundation("CONTRACT_ACCEPT", cv.id, { reference: "EX-ACCEPTANCE",quote_version_id:cv.quote }, cv.version);


 const policy=await foundation("POLICY_CREATE",id(),{policy_key:"CADENCE",recognition_strategy:"POINT_IN_TIME_ON_APPROVED_EVIDENCE",amount_strategy:"ACCEPTED_SERVICE_CONSIDERATION",presentation:"GROSS",fulfillment_rule_reference:"EX-EXPLICIT",refund_correction_reference:"EX-REFUND",currency:"CNY",effective_from:"2020-01-01"});
 await q("select revenue_set_correction_rule($1,$2,1,$3,$4)",[entity,policy.id,{method:"REVISED_ENTITLEMENT",allow_prior_period:false,reference:"EX-RULE"},id()]);
 await approve(await foundation("POLICY_SUBMIT",policy.id,{},2));
 const s=await foundation("SERVICE_CREATE",id(),{contract_id:contract.id,contract_version_id:cv.id,stable_service_key:"CADENCE",product_id:p,accepted_amount:"500.00",accepted_quantity:"1",currency:"CNY",source_quote_line_reference:"LINE_1",accepted_price_source:"QUOTE_VERSION",accepted_price_reference:"EX-TERMS",service_classification:"OWN_SERVICE",description_snapshot:"Study support"});
 const b=await foundation("BINDING_CREATE",id(),{specified_service_id:s.id,policy_version_id:policy.id,principal_agent_role:"PRINCIPAL",presentation:"GROSS",assessment_basis_reference:"EX-BASIS",assessment_sources:["EX-V1"],amount:"500.00",recognition_unit_schedule:[{key:"DELIVERABLE",units:"1"}]});
 const requirements={DELIVERABLE:{source_domain:"STUDENT_ENROLLMENT",source_ids:[enrollment],evidence_type:"DELIVERABLE",condition:"COMPLETED",date_basis:"COMPLETED_ON"}};
 const rev=(await one("select revenue_set_fulfillment_requirements($1,$2,1,$3,$4) x",[entity,b.id,requirements,id()])).x.revision;
 await approve(await foundation("BINDING_SUBMIT",b.id,{},rev));
 const day=(await one("select (completed_at at time zone $2)::date::text as day from student_enrollments where id=$1",[enrollment,tz])).day;
 const att=async(cmd,target,body,version=null)=>(await one("select revenue_attestation_command($1,$2,$3,$4,$5,$6) x",[entity,cmd,target,version,body,id()])).x;
 const candidate=async(cmd,target,body,version=null)=>(await one("select revenue_candidate_command($1,$2,$3,$4,$5,$6) x",[entity,cmd,target,version,body,id()])).x;
 const unit={specified_service_id:s.id,binding_id:b.id,recognition_unit_key:"DELIVERABLE"};
 const draft=await att("CREATE",id(),{...unit,evidence_type:"DELIVERABLE",source_domain:"STUDENT_ENROLLMENT",source_id:enrollment,business_date:day,verified_units:"1"});
 const submitted=await att("SUBMIT",draft.id,{},draft.revision);
 await actor(verifier);
 await att("ACCEPT",draft.id,{reference:"EX-EVIDENCE"},submitted.revision);
 await actor();
 const evaluated=await candidate("EVALUATE",null,unit);
 const pending=await candidate("SUBMIT",evaluated.id,{},evaluated.revision);
 await actor(verifier);
 const approved=await candidate("APPROVE",pending.id,{reference:"EX-REVIEW"},pending.revision);
 assert.equal(approved.status,"APPROVED");
 await actor(poster);
 await q("select revenue_post_candidate($1,$2,$3,'EX-POST',$4)",[entity,approved.id,approved.revision,id()]);
 await q("reset role");
}
