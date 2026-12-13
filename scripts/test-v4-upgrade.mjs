import assert from "node:assert/strict";
import {createHash,randomUUID as id} from "node:crypto";
import {execFileSync} from "node:child_process";
import {copyFileSync,mkdirSync,mkdtempSync,readdirSync,rmSync} from "node:fs";
import pg from "pg";
import {safeTestDatabase} from "./student-ai-fixture.mjs";

// Requires a freshly bootstrapped, explicitly marked, disposable local database.
// Replay unmodified migration files using the actual migrator and its normal ledger.
const guard=async db=>{
  const root=new URL(safeTestDatabase()),migration=new URL(process.env.MIGRATION_DATABASE_URL);
  assert.equal(root.pathname,"/lumina_student_progress_qa");
  assert.equal(root.host+root.pathname,migration.host+migration.pathname);
  assert.equal((await db.query("select shobj_description(oid,'pg_database') as label from pg_database where datname=current_database()")).rows[0].label,"synthetic-v4-upgrade");
};
const migrate=through=>{
  const tmp=mkdtempSync("work/v4-history-");
  try{
    mkdirSync(tmp+"/scripts");mkdirSync(tmp+"/db/migrations",{recursive:true});
    copyFileSync("scripts/db-migrate.mjs",tmp+"/scripts/db-migrate.mjs");
    for(const file of readdirSync("db/migrations"))if(file.endsWith(".sql")&&file.split("_")[0]<=through)
      copyFileSync("db/migrations/"+file,tmp+"/db/migrations/"+file);
    execFileSync(process.execPath,[tmp+"/scripts/db-migrate.mjs"],{timeout:45000,stdio:"inherit"});
  }finally{rmSync(tmp,{recursive:true});}
};
const ledger=async db=>{
  const {rows}=await db.query("select name,checksum from app_meta.schema_migrations order by name");
  const digest=createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  console.log("Migration prefix",rows.length,rows.at(-1).name,digest);
  return rows;
};
async function prepare(){
  const db=new pg.Client({connectionString:safeTestDatabase()});await db.connect();
  try{
    await guard(db);
    assert.equal((await db.query("select to_regclass('app_meta.schema_migrations') as ledger")).rows[0].ledger,null);
    migrate("202612100151");
    const first=await ledger(db);
    const ws=id(),u=id(),person=id(),student=id();
    await db.query("insert into workspaces(id,slug,name) values($1,$1::uuid::text,'Example school')",[ws]);
    await db.query("insert into app_auth.accounts(id,email,username,must_change_password) values($1,$2,$3,false)",[u,u+"@example.invalid","staff-"+u.slice(0,8)]);
    await db.query("insert into workspace_memberships(workspace_id,user_id,role,must_change_password) values($1,$2,'SUPER_ADMIN',false)",[ws,u]);
    await db.query("insert into contacts(id,workspace_id,owner_id,created_by,name_en,name_zh) values($1,$2,$3,$3,'Example','示例')",[person,ws,u]);
    await db.query("insert into students(id,workspace_id,owner_id,created_by,person_id,current_grade,academic_year) values($1,$2,$3,$3,$4,'G5','2025-2026')",[student,ws,u,person]);
    for(const name of ["Example course east","Example course west"]){
      const school=id();
      await db.query("insert into organizations(id,workspace_id,owner_id,created_by,name_en,name_zh) values($1,$2,$3,$3,$4,$4)",[school,ws,u,name]);
      await db.query(`insert into student_academic_records(workspace_id,student_id,school_id,curriculum,grade,academic_year,valid_from,status,created_by)
        values($1,$2,$3,'Example curriculum','G5','2025-2026','2025-09-01','CURRENT',$4)`,[ws,student,school,u]);
    }
    const snapshot=async()=> (await db.query("select s.person_id,s.current_grade,a.id,a.student_id,a.school_id,a.grade,a.academic_year,a.valid_from,a.status from student_academic_records a join students s on a.student_id=s.id where s.id=$1 order by a.id",[student])).rows;
    const task=(await db.query(`insert into crm_tasks(workspace_id,title_zh,title_en,related_type,related_id,related_label,status,priority,owner_id,due_at,created_by)
      values($1,'历史跟进','Historical follow-up','STUDENT',$2,'','TODO','NORMAL',$3,'2026-01-01 09:00+08',$3) returning id,revision`,[ws,student,u])).rows[0];
    await db.query("begin");
    await db.query("select set_config('app.workspace_id',$1,true),set_config('app.user_id',$2,true),set_config('app.aal','aal2',true)",[ws,u]);
    await db.query("set local role crm_app");
    await db.query("select complete_crm_tasks_command($1,$2)",[{operation:"complete",tasks:[{id:task.id,expectedRevision:task.revision}]},id()]);
    await db.query("commit");
    const taskHistory=async()=> (await db.query("select id,revision,status,owner_id,due_at,updated_at from crm_tasks where id=$1",[task.id])).rows[0];
    const done=await taskHistory();
    assert.equal(done.status,"DONE");
    const before=await snapshot();
    assert.equal(before.length,2);
    migrate("202612130161");
    assert.deepEqual((await ledger(db)).slice(0,first.length),first);
    assert.deepEqual(await snapshot(),before);
    assert.deepEqual(await taskHistory(),done);
    console.log("PASS 151 to 161 retained completed work, parallel placements and identity");
  }finally{await db.end();}
}

export async function upgradePublished(db,app){
  await guard(db);
  const rows=await ledger(db);
  assert.match(rows.at(-1).name,/0161_/);
  const snapshot=async()=>{
    const state={};
    for(const table of ["students","student_academic_records","student_enrollments","student_assessment_versions",
      "student_progress_tracking","student_success_cases","student_reports","report_grants","ai_student_permissions","crm_tasks"]){
      const {rows}=await db.query(`select to_jsonb(t) doc from public.${table} t order by 1`);
      assert.ok(rows.length>0,table);
      state[table]=createHash("sha256").update(JSON.stringify(rows)).digest("hex");
    }
    return state;
  };
  const token="select public.approval_review_token(jsonb_populate_record(null::public.approval_requests, jsonb_build_object('id',$1::uuid,'created_at','2026-01-02 11:00+08'))) as token";
  const args=[id()],before=await snapshot();
  const original=(await db.query(token,args)).rows[0].token;
  await assert.rejects(app.query(token,args),{code:"42883",message:/digest/});
  execFileSync(process.execPath,["scripts/db-migrate.mjs"],{timeout:30000,stdio:"inherit"});
  assert.deepEqual((await ledger(db)).slice(0,rows.length),rows);
  assert.deepEqual(await snapshot(),before);
  assert.equal((await app.query(token,args)).rows[0].token,original);
  console.log("PASS v3.58.0 populated upgrade, published document, report grant, evidence, policy and invoker review token",before);
}
if(import.meta.main){
  await prepare();
  execFileSync(process.execPath,["--import","tsx","scripts/test-student-reports-postgres.mjs"],{
    env:{...process.env,QA_V4_UPGRADE:"1"},timeout:65000,stdio:"inherit"});
}
