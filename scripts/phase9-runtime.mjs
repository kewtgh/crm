import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {readFileSync} from "node:fs";
import path from "node:path";

// All names, IDs and connection strings are created in the disposable cluster harness.
const secret=()=>randomBytes(32).toString("hex");
export async function exerciseImages(step,inputs){
 const {run,env,net,root,out,url}=inputs;
 const image=key=>{
  const iid=readFileSync(path.join(out,key+".iid"),"utf8").trim();
  assert.match(iid,/^sha256:[a-f0-9]{64}$/);return iid;
 };
 const connect=u=>u.replace(/127\.0\.0\.1:\d+/,"postgres:5432");
 const docker=(args,variables={})=>run("docker",args,{...env,...variables},65000);
 const flags=v=>Object.keys(v).flatMap(k=>["-e",k]);
 const inside=async(iid,fn)=>{
   const cid=docker(["run","--pull=never","--rm","-d","--network",net,"--tmpfs","/tmp:rw,size=384m,mode=1777","--entrypoint","sleep",iid,"240"]);
   assert.match(cid,/^[0-9a-f]{64}$/);
   try{
    const exec=(args,v={})=>docker(["exec",...flags(v),cid,...args],v);
    await fn((cmd,v)=>exec(["node","scripts/container-entrypoint.mjs",cmd],v),exec);
   }finally{docker(["stop","--time","1",cid]);}
 };
 const migration={MIGRATION_DATABASE_URL:connect(env.MIGRATION_DATABASE_URL),DATABASE_SSL:"false"};
 if(step==="restore"||step==="candidateBackup"){
  await inside(image(step==="restore"?"old-ops":"ops"),async(entry,exec)=>{
   const shared={BACKUP_LOCAL_ROOT:"/tmp/sets",BACKUP_ENCRYPTION_KEY:secret(),DATABASE_SSL:"false"};
   exec(["node","-e","const f=require('node:fs');f.mkdirSync('/tmp/files');f.writeFileSync('/tmp/files/proof','example object');"]);
   console.log(entry("backup",{...shared,BACKUP_DATABASE_URL:connect(url("crm_backup",env.CRM_BACKUP_DB_PASSWORD)),BACKUP_MODE:"local",BACKUP_LOCAL_OBJECTS:"true",BACKUP_OBJECTS_ROOT:"/tmp/files"}));
   if(inputs.beforeRestore)await inputs.beforeRestore(JSON.parse(exec(["node","scripts/db-verify-migrations.mjs"])).migrations);
   const restore={...shared,RESTORE_DATABASE_ADMIN_URL:connect(root),RESTORE_REQUIRE_LOCAL_OBJECTS:"true"};
   assert.throws(()=>entry("restore-test",{...restore,BACKUP_ENCRYPTION_KEY:secret()}),/authenticat|decrypt/i);
   const receipt=entry("restore-test",restore);
   assert.match(receipt,/BACKUP_RESTORE_RECEIPT/);
   console.log(receipt);
   if(step==="candidateBackup")return;
   // Check business rows and extracted object contents too. The built-in test removes its own database.
   const script=`
    import {decryptBackup} from "./scripts/lib/backup-crypto.mjs";
    import {execFileSync} from "node:child_process";
    import {readFileSync,readdirSync} from "node:fs";
    import assert from "node:assert/strict";
    import pg from "pg";
    const root=process.env.RESTORE_DATABASE_ADMIN_URL;
    const db=new pg.Client({connectionString:root});await db.connect();
    await db.query("create database lumina_example_copy");
    const dest=new URL(root);dest.pathname="/lumina_example_copy";
    const dir=readdirSync("/tmp/sets").find(n=>/^lumina-crm-/.test(n)),src="/tmp/sets/"+dir+"/"+dir;
    await decryptBackup(src+".dump.enc","/tmp/old.dump");
    await decryptBackup(src+".objects.tar.enc","/tmp/archive");
    execFileSync("mkdir",["/tmp/copy"]);
    execFileSync("tar",["-C","/tmp/copy","-xf","/tmp/archive"]);
    assert.equal(readFileSync("/tmp/copy/proof","utf8"),"example object");
    execFileSync("pg_restore",["--exit-on-error","--no-owner","--no-acl","--dbname",dest.href,"/tmp/old.dump"]);
    const copy=new pg.Client({connectionString:dest.href});await copy.connect();
    for(const table of ["app_meta.schema_migrations","products","contacts","students","contracts","student_enrollments","payments","report_grants","report_feedback","commission_accruals","recognized_revenue_facts","crm_tasks"]){
     const sql="select to_jsonb(t) as data from "+table+" t order by 1";
     if(table==="app_meta.schema_migrations" && ${!!inputs.beforeRestore}){
       const entries=(await copy.query("select name,checksum from app_meta.schema_migrations order by name")).rows;
       assert.equal(entries.length,172);
       assert.deepEqual(entries,(await db.query("select name,checksum from app_meta.schema_migrations order by name limit 172")).rows);
     }else assert.deepEqual((await db.query(sql)).rows,(await copy.query(sql)).rows,table);
    }
    await db.end();await copy.end();
   `;
   exec(["node","--input-type=module","-e",script],restore);
   console.log("PASS decrypted object and historical row parity, wrong key refused");
  });
 }else if(step==="upgrade"){
  await inside(image("app"),async entry=>console.log(entry("migrate",migration)));
 }else{
  const {browserTest}=await import("./phase9-live.mjs");
  await browserTest({...inputs,connect,flags,docker,image});
 }
}
