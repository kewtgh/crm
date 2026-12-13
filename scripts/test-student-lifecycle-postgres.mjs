import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {setTimeout as pause} from "node:timers/promises";
import pg from "pg";

// This suite writes only to the disposable candidate database described in the runbook.
const adminUrl=new URL(process.env.DATABASE_ADMIN_URL);
const appUrl=new URL(process.env.DATABASE_URL);
for (const url of [adminUrl,appUrl]) {
  assert.equal(url.hostname,"127.0.0.1");
  assert.equal(url.pathname,"/lumina_student_lifecycle_final");
  assert.equal(url.port,adminUrl.port);
}
assert.equal(appUrl.username,"crm_app");
const admin=new pg.Client({connectionString:adminUrl.href,statement_timeout:10_000});
const app=new pg.Client({connectionString:appUrl.href,statement_timeout:10_000});
let groups=0;
const pass=label=>{groups++;process.stdout.write(`[student-lifecycle] PASS ${label}\n`);};
const first=async(client,query,values=[])=>(await client.query(query,values)).rows[0];
const scalar=async(client,query,values=[])=>Object.values(await first(client,query,values))[0];
const uuid=randomUUID;
try {
  await admin.connect();await app.connect();
  assert.match(await scalar(admin,"show server_version"),/^18\.7\b/);
  const ws=uuid(), other=uuid(), owner=uuid(), outside=uuid(), viewer=uuid();
  const short=ws.slice(0,8);
  await admin.query("insert into public.workspaces(id,slug,name) values($1,$3,'Fictional school'),($2,$4,'Fictional other school')",[ws,other,`student-qa-${short}`,`outside-qa-${short}`]);
  for(const [id,workspace,role] of [[owner,ws,"SUPER_ADMIN"],[outside,other,"SUPER_ADMIN"],[viewer,ws,"SALES_SPECIALIST"]]) {
    await admin.query("insert into app_auth.accounts(id,email,username) values($1,$2,$3)",[id,`${id}@example.test`,`student-qa-${id.slice(0,18)}`]);
    await admin.query("insert into public.workspace_memberships(workspace_id,user_id,role) values($1,$2,$3)",[workspace,id,role]);
  }
  const actor=async(id=owner,workspace=ws,aal="aal2")=>app.query("select set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false),set_config('app.aal',$3,false)",[id,workspace,aal]);
  await actor();
  const contact=(label,type="CONTACT",workspace=ws,creator=owner)=>scalar(admin,`insert into public.contacts
    (workspace_id,owner_id,created_by,name_zh,name_en,contact_type) values($1,$2,$2,$3,$3,$4) returning id`,[workspace,creator,label,type]);
  const student=(id,status="ACTIVE",year="2040-2041",workspace=ws,creator=owner)=>scalar(admin,`insert into public.students
    (workspace_id,owner_id,created_by,person_id,current_grade,academic_year,status) values($1,$2,$2,$3,'G5',$4,$5) returning id`,[workspace,creator,id,year,status]);
  const timestamp=(table,id,column="updated_at")=>scalar(admin,`select ${column}::text from public.${table} where id=$1`,[id]);
  const archive=async(kind,table,id)=>{
    const row=await first(admin,`select (to_jsonb(x)->>'revision')::integer revision,updated_at::text stamp from public.${table} x where id=$1`,[id]);
    assert.equal(await scalar(app,"select public.archive_business_record($1,$2,$3,$4,$5)",[kind,id,row.revision,row.stamp,uuid()]),true);
    return timestamp(table,id,"archived_at");
  };
  const restore=(kind,id,stamp,scope="workspace")=>scalar(app,"select public.restore_recycle_record_command($1,$2,$3,$4,$5)",[scope,kind,id,stamp,uuid()]);
  const inspect=(id,person=null)=>scalar(app,"select public.inspect_student_identity($1,$2)",[person,id]);
  const review=async(id,decision)=>scalar(app,"select public.review_student_identity($1,$2,$3,'Fictional provenance review QA-147')",[id,await timestamp("students",id),decision]);
  const search=(q)=>app.query("select id from public.list_students_page($1,1,20,'all')",[q]).then(result=>result.rows.map(row=>row.id));
  const read=(id)=>scalar(app,"select count(*)::integer from public.students where id=$1",[id]);
  const classified=await contact("Classified contact without profile","STUDENT");
  const namesake1=await student(await contact("Synthetic same name","PARENT"));
  const namesake2=await student(await contact("Synthetic same name","SCHOOL_STAFF"));
  const alumni=await student(await contact("Synthetic Alumni"),"ALUMNI");
  const contactDeleted=await contact("Synthetic Archived Contact");
  const child=await student(contactDeleted);
  const studentDeleted=await student(await contact("Synthetic Recycled Student"));
  const erroneous=await student(await contact("Synthetic Wrong Profile"));
  const foreign=await student(await contact("Synthetic Foreign", "CONTACT",other,outside),"ACTIVE","2040-2041",other,outside);
  assert.deepEqual(await search("Classified contact"),[]);
  assert.equal((await inspect(null,classified)).classification,"CONTACT_ONLY");
  assert.deepEqual(new Set(await search("Synthetic same name")),new Set([namesake1,namesake2]));
  assert.equal(await read(alumni),1);
  assert.equal(await read(foreign),0);
  assert.equal(await scalar(app,"select count(*)::integer from public.list_student_family_page('same name',1,20,'all',null,null)"),2);
  pass("canonical Student, mixed roles, namesakes, alumni and cross-workspace RLS");

  assert.equal(await scalar(admin,"select count(*)::integer from public.grade_progression_rules where workspace_id=$1 and from_grade='G5' and active",[ws]),1);
  const conflict=await student(await contact("Fictional grade correction"));
  const batch=await scalar(app,"select (public.preview_student_progression('2040-2041','2041-2042',$1)).id",[uuid()]);
  const items=async()=>(await app.query("select * from public.read_progression_batch_items($1)",[batch])).rows;
  assert.equal((await items()).some(row=>row.student_id===alumni||row.student_id===foreign),false);
  await admin.query("update public.students set current_grade='G6',updated_at=clock_timestamp() where id=$1",[conflict]);
  const childItem=(await items()).find(row=>row.student_id===child);
  const revokedItem=(await items()).find(row=>row.student_id===erroneous);
  assert.ok(childItem?.eligible&&revokedItem?.eligible);

  const contactStamp=await archive("CONTACT","contacts",contactDeleted);
  const studentStamp=await archive("STUDENT","students",studentDeleted);
  assert.equal(await read(child),0);
  assert.equal(await read(studentDeleted),0);
  assert.deepEqual(await search("Synthetic Archived Contact"),[]);
  assert.deepEqual(await search("Synthetic Recycled Student"),[]);
  assert.equal(await scalar(app,"select count(*)::integer from public.contacts where id=$1",[contactDeleted]),0);
  assert.equal(await scalar(app,"select count(*)::integer from public.contact_visible_records where id=$1",[contactDeleted]),0);
  assert.equal(await scalar(app,"select public.contact_record_access($1,false)",[contactDeleted]),false);
  await assert.rejects(app.query("select public.update_progression_batch_item($1,true,'G7','ADVANCE','')",[childItem.id]),/STUDENT_NOT_FOUND/);
  await assert.rejects(app.query(`select public.update_student_profile($1,$2,null,null,'G6','','2041-2042',null,'ACTIVE','','','','',array[]::text[],'UNSPECIFIED')`,
    [child,await timestamp("students",child)]),/STUDENT_NOT_FOUND/);
  const household=await scalar(admin,"insert into public.households(workspace_id,owner_id,created_by,name_zh,name_en) values($1,$2,$2,'Household','Household') returning id",[ws,owner]);
  await assert.rejects(app.query("select public.save_household_member($1,$2,'OTHER',false)",[household,contactDeleted]),/INVALID_REFERENCE|RELATED_RECORD_UNAVAILABLE/);
  await assert.rejects(app.query("insert into public.student_academic_records(workspace_id,student_id,curriculum,grade,academic_year,valid_from,created_by) values($1,$2,'Test','G5','2040-2041',current_date,$3)",[ws,child,owner]),/RELATED_RECORD_UNAVAILABLE/);
  pass("archive hides both identities at the database; stale writes are rejected");

  assert.equal((await inspect(erroneous)).classification,"IDENTITY_UNCONFIRMED");
  await actor(owner,ws,"aal1");
  await assert.rejects(review(erroneous,"REVOKE"),/MFA_REQUIRED|PERMISSION_DENIED/);
  await actor(viewer,ws);
  await assert.rejects(inspect(erroneous),/PERMISSION_DENIED/);
  assert.deepEqual((await items()),[]);
  await actor();
  assert.equal((await review(erroneous,"REVOKE")).classification,"REVOKED");
  assert.equal((await review(erroneous,"REVOKE")).classification,"REVOKED");
  assert.equal(await read(erroneous),0);
  assert.equal(await scalar(app,"select count(*)::integer from public.contacts where name_en='Synthetic Wrong Profile'"),1);
  assert.deepEqual(await search("Synthetic Wrong Profile"),[]);
  assert.equal(await scalar(admin,"select count(*)::integer from public.audit_events where entity_id=$1 and action='STUDENT_IDENTITY_REVOKED'",[erroneous]),1);
  for(const [id,availability] of [[childItem.id,"DELETED"],[revokedItem.id,"REVOKED"]]) {
    const row=(await items()).find(item=>item.id===id);
    assert.equal(row.availability,availability);assert.equal(row.student_id,null);assert.equal(row.eligible,false);assert.ok(row.name_en);
  }
  pass("scoped diagnosis, affirmative review, audit and idempotent revocation");

  const key=uuid();
  assert.equal(await scalar(app,"select (public.apply_student_progression($1,$2)).status",[batch,key]),"PARTIAL_FAILED");
  assert.equal(await scalar(app,"select (public.apply_student_progression($1,$2)).status",[batch,key]),"PARTIAL_FAILED");
  const after=await items();
  const exceptions=await scalar(app,"select public.student_lifecycle_actions($1)",[{origins:"PROGRESSION"}]);
  assert.deepEqual(exceptions.items.map(r=>[r.student_id,r.state]),[[conflict,"STUDENT_VERSION_CONFLICT"]]);
  assert.ok(after.some(row=>row.student_id===namesake1&&row.status==="APPLIED"));
  assert.ok(after.some(row=>row.student_id===namesake2&&row.status==="APPLIED"));
  assert.ok(after.some(row=>row.id===childItem.id&&row.status==="FAILED"&&row.error_code==="STUDENT_UNAVAILABLE"));
  assert.equal(await scalar(admin,"select academic_year from public.students where id=$1",[child]),"2040-2041");
  await assert.rejects(review(namesake1,"REVOKE"),/STUDENT_IDENTITY_REVIEW_REQUIRED/);
  await assert.rejects(app.query("select public.update_progression_batch_item($1,true,'G7','ADVANCE','')",[childItem.id]),/progression_not_editable/);
  pass("apply rechecks existing preview; history and legitimate placement changes survive");

  const archivedContact=await contact("Synthetic jointly archived person");
  const archivedAlumni=await student(archivedContact,"ALUMNI");
  const alumniStamp=await archive("STUDENT","students",archivedAlumni);
  const bothStamp=await archive("CONTACT","contacts",archivedContact);
  await assert.rejects(restore("STUDENT",archivedAlumni,alumniStamp),/RESTORE_CONTACT_FIRST/);
  const page=await scalar(app,"select public.query_recycle_records('workspace','jointly archived person','all','all',1,20)");
  assert.deepEqual(new Set(page.items.map(i=>i.id)),new Set([archivedContact,archivedAlumni]));
  assert.ok(page.items.every(i=>i.labelEn==="Synthetic jointly archived person"));
  assert.equal((await restore("CONTACT",archivedContact,bothStamp)).restored,true);
  assert.equal((await restore("STUDENT",archivedAlumni,alumniStamp)).restored,true);
  assert.equal(await scalar(app,"select status from public.students where id=$1",[archivedAlumni]),"ALUMNI");
  assert.equal((await restore("CONTACT",contactDeleted,contactStamp,"personal")).restored,true);
  assert.equal((await restore("STUDENT",studentDeleted,studentStamp,"personal")).restored,true);
  assert.equal(await read(child),1);
  assert.equal(await read(erroneous),0);
  assert.equal((await review(erroneous,"REINSTATE")).revokedAt,null);
  assert.equal(await read(erroneous),1);
  pass("recycle names, personal recovery, dependency ordering and alumni placement");

  const concurrentContact=await contact("Synthetic concurrent archive");
  const appPid=await scalar(app,"select pg_backend_pid()");
  await admin.query("begin");
  try {
    await admin.query("update public.contacts set archived_at=clock_timestamp() where id=$1",[concurrentContact]);
    const link=app.query("insert into public.household_members(workspace_id,household_id,contact_id,member_role,created_by) values($1,$2,$3,'OTHER',$4)",
      [ws,household,concurrentContact,owner]).then(()=>null,error=>error);
    let blocked=false;
    for(let tryCount=0;tryCount<30&&!blocked;tryCount++) {
      await admin.query("select pg_stat_clear_snapshot()");
      blocked=Boolean(await scalar(admin,"select wait_event_type='Lock' from pg_stat_activity where pid=$1",[appPid]));
      if(!blocked)await pause(30);
    }
    await admin.query("commit");
    assert.equal(blocked,true);
    assert.match((await link)?.message??"",/RELATED_RECORD_UNAVAILABLE/);
  } catch(error) {await admin.query("rollback");throw error;}
  pass("concurrent link waits on the archive and rechecks before writing");

  const year=await scalar(admin,"select public.academic_progression_year(current_timestamp,'UTC')");
  const current=`${year-1}-${year}`, next=`${year}-${year+1}`;
  const annualLive=await student(await contact("Fictional annual student"),"ACTIVE",current);
  const annualAlumni=await student(await contact("Fictional annual alumnus"),"ALUMNI",current);
  const annualContact=await contact("Fictional annual archived contact");
  const annualInvalid=await student(annualContact,"ACTIVE",current);
  await archive("CONTACT","contacts",annualContact);
  await admin.query("set role crm_worker");
  try {assert.ok(await scalar(admin,"select public.process_annual_student_progression()")>=1);}
  finally {await admin.query("reset role");}
  assert.equal(await scalar(admin,"select academic_year from public.students where id=$1",[annualLive]),next);
  for(const id of [annualAlumni,annualInvalid])assert.equal(await scalar(admin,"select academic_year from public.students where id=$1",[id]),current);
  pass("real annual Worker ignores archived contacts and alumni");
  console.log(`[student-lifecycle] ${groups} PostgreSQL groups passed`);
} finally {
  await Promise.allSettled([admin.end(),app.end()]);
}
