import assert from "node:assert/strict";
import {randomUUID as id} from "node:crypto";
import {readSheet} from "read-excel-file/node";
import pg from "pg";
import {readFileSync} from "node:fs";
import path from "node:path";

// Requires the isolated two-accrual economics fixture. Mutations of invalid job states roll back.
export async function privacyCase({reversed=false,db,env,ws,seed,owner,reviewer,run,other}){
 const app=new pg.Client({connectionString:env.DATABASE_URL});
 const worker=new pg.Client({connectionString:env.WORKER_DATABASE_URL});
 await app.connect();await worker.connect();
 const query="select commission_privacy_references($1,$2) refs";
 const as=u=>app.query("select set_config('app.workspace_id',$1,false),set_config('app.user_id',$2,false),set_config('app.aal','aal2',false)",[ws,u.authorization.userId]);
 const contact=(await db.query("select person_id from students where id=$1",[seed.en.student_id])).rows[0].person_id;
 const op=async data=>(await app.query("select public.privacy_request_command($1,$2) result",[data,id()])).rows[0].result;
 async function request(type,person=contact){
  await as(owner);
  const exp=await op({operation:"create",type,contactId:person,changes:{},note:"Fictional economic scope"});
  for(const status of ["IDENTITY_REVIEW","IN_PROGRESS","WAITING_APPROVAL","FULFILLED"]){
   if(status==="FULFILLED"){
    assert.equal((await db.query("select from generated_jobs where privacy_request_id=$1",[exp.id])).rowCount,0);
    await assert.rejects(worker.query(query,[exp.id,id()]),/privacy_scope_invalid/);
    await as(reviewer);
   }
   const reviewToken=(await app.query("select r->>'reviewToken' as token from jsonb_array_elements(public.list_privacy_requests('all','all','all','all',1,20)->'items') r where r->>'id'=$1",[exp.id])).rows[0].token;
   await op({operation:"manage",id:exp.id,status,identityStatus:status==="IDENTITY_REVIEW"?"PENDING":"VERIFIED",reviewToken,decision:"Verified synthetic test"});
  }
  return exp.id;
 }
 const summary=async()=> (await db.query("select (select count(*) from recognized_revenue_facts) revenues,(select count(*) from commission_accruals) commissions,(select count(*) from cost_records) costs,(select count(*) from economic_reviews) reviews,(select count(*) from economic_designations) approvals")).rows[0];
 try{
  const before=await summary();
  const exp=await request("EXPORT");
  const job=(await db.query("select id from generated_jobs where privacy_request_id=$1",[exp])).rows[0].id;
  assert.equal((await worker.query("select * from commission_accruals")).rowCount,0);
  await assert.rejects(worker.query(query,[job,id()]),/privacy_scope_invalid/);
  await worker.query("begin");
  const claim=(await worker.query("select * from claim_generated_jobs_leased(10,'phase10',900)")).rows.find(j=>j.id===job);
  const args=[job,claim.lease_token];
  await assert.rejects(app.query(query,args),/permission denied/);
  await worker.query("rollback");
  await assert.rejects(worker.query(query,args),/privacy_scope_invalid/);
  // In a transaction on the disposable instance exercise the same lease under each boundary.
  await db.query("begin");
  await db.query("set local role crm_worker");
  const leased=(await db.query("select * from claim_generated_jobs_leased(10,'phase10',900)")).rows.find(j=>j.id===job);
  const input=[job,leased.lease_token];
  const rows=(await db.query(query,input)).rows[0].refs;
  assert.deepEqual(rows,["EARNED","EARNED",...reversed?["REVERSAL"]:[]].map(entry_type=>({enrollment_id:seed.en.id,entry_type})));
  for(const [sql,params,expected] of [
   ["update generated_jobs set lease_expires_at=now()-interval '1 minute' where id=$1",[job]],
   ["update generated_jobs set parameters=jsonb_set(parameters,'{contactId}',to_jsonb($2::text)) where id=$1",[job,id()]],
   ["update privacy_requests set status='CANCELLED' where id=$1",[exp]],
   ["update privacy_requests set identity_status='PENDING' where id=$1",[exp]],
   ["update privacy_executions set status='FAILED' where request_id=$1",[exp]],
   ["update privacy_executions set workspace_id=$2 where request_id=$1",[exp,other]],
   ["insert into contract_enrollment_links(workspace_id,contract_id,enrollment_id,linked_by) select workspace_id,contract_id,$2,linked_by from contract_enrollment_links where enrollment_id=$1",[seed.en.id,seed.en2.id],1],
   ["update contract_enrollment_links set status='UNLINKED',unlinked_at=clock_timestamp(),unlinked_by=linked_by,unlink_reason='Fixture' where enrollment_id=$1",[seed.en.id],1],
   ["update students set identity_revoked_at=now() where id=$1",[seed.en.student_id],0]
  ]){
   await db.query("savepoint probe");await db.query("reset role");
   assert.ok((await db.query(sql,params)).rowCount);
   await db.query("set local role crm_worker");
   if(expected==null)await assert.rejects(db.query(query,input),/privacy_scope_invalid/);
   else assert.equal((await db.query(query,input)).rows[0].refs.length,expected);
   await db.query("rollback to probe");
  }
  await db.query("rollback");
  const beforeRun=performance.now();
  run(process.execPath,["scripts/process-generated-jobs.mjs"]);
  const ms=Math.round(performance.now()-beforeRun);
  const ready=async()=>(await db.query("select status,artifact_path,error_message from generated_jobs where id=$1",[job])).rows[0];
  const artifact=await ready();assert.equal(artifact.status,"READY",artifact.error_message);
  const bytes=readFileSync(path.join(env.OBJECT_STORAGE_LOCAL_ROOT,"exports",artifact.artifact_path));
  const sheet=await readSheet(bytes);
  assert.deepEqual(sheet.filter(row=>row[0]==="commission_accrual"),rows.map(r=>["commission_accrual",r.enrollment_id,"entry_type",r.entry_type]));
  assert.ok(sheet.some(r=>r[0]==="student_enrollment"&&r[1]===seed.en.id));
  assert.doesNotMatch(JSON.stringify(sheet),/Fictional coverage evidence|Verified scope only|Verified rate|economic_reviews|economic_designations/);
  await assert.rejects(worker.query(query,input),/privacy_scope_invalid/);
  run(process.execPath,["scripts/process-generated-jobs.mjs"]);
  assert.deepEqual(await ready(),artifact);
  assert.equal((await db.query("select from audit_events where entity_id=$1 and action='PRIVACY_COMMISSION_REFERENCES'",[job])).rowCount,1);
  console.log("PASS leased XLSX, minimized entries, enrollment, rejection probes, audit, replay",rows.map(r=>r.entry_type),ms,"ms",bytes.length,"bytes");
  await as(owner);
  const approval=(await app.query("select id from public.create_crm_export_approval('people','unlikely-fixture-match','all','primary','asc','Internal synthetic check','CSV')")).rows[0].id;
  const decide=()=>app.query("select * from public.decide_approval($1,'APPROVED','Checked scope')",[approval]);
  await assert.rejects(decide());
  const exported=()=>app.query("select id,status,artifact_path,error_message from generated_jobs where approval_request_id=$1",[approval]);
  assert.equal((await exported()).rowCount,0);
  await as(reviewer);await decide();assert.equal((await exported()).rowCount,0);
  run(process.execPath,["scripts/process-generated-jobs.mjs"]);
  await as(owner);const output=(await exported()).rows[0];
  assert.equal(output?.status,"READY",output?.error_message);
  const csv=readFileSync(path.join(env.OBJECT_STORAGE_LOCAL_ROOT,"exports",output.artifact_path),"utf8");
  assert.ok(csv.trim()&&!csv.trim().includes("\n"));
  try{
   await db.query("update workspace_memberships set role='SALES_SPECIALIST' where workspace_id=$1 and user_id=$2",[ws,owner.authorization.userId]);
   assert.equal((await exported()).rowCount,0);
  }finally{await db.query("update workspace_memberships set role='SUPER_ADMIN' where workspace_id=$1 and user_id=$2",[ws,owner.authorization.userId]);}
  console.log("PASS independent staff export, actual Worker, scoped CSV, requester role change");
  if(!env.QA_PHASE10_BROWSER){await request("DELETION");assert.deepEqual(await summary(),before)}
  return {job,bytes};
 }finally{await worker.end();await app.end()}
}
