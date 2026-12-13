import assert from "node:assert/strict";
import {randomBytes,randomUUID} from "node:crypto";
import {spawnSync} from "node:child_process";
import pg from "pg";
import {applicationPrivacyRecords} from "./lib/application-privacy-export.mjs";
// Disposable local DB only; never loads .env.local or existing application credentials.
const container=`lumina-crm-applications-it-${randomBytes(5).toString("hex")}`,deadline=Date.now()+50_000,password=randomBytes(32).toString("hex");
const image=process.env.APPLICATION_TEST_POSTGRES_IMAGE||"postgres:18.7-trixie";
assert.match(image,/^postgres:18\.\d+-(trixie|bookworm)$/);
let client,otherClient;
function run(command,args,env=process.env){const result=spawnSync(command,args,{env,encoding:"utf8",timeout:Math.max(1,Math.min(15_000,deadline-Date.now())),windowsHide:true});if(result.error)throw result.error;if(result.status!==0)throw new Error(`${command} failed: ${result.stderr.trim()}`);return result.stdout.trim();}
try{
  run("docker",["run","--detach","--rm","--pull=never","--name",container,"--label","com.lumina.crm.test=applications","--publish","127.0.0.1::5432","--tmpfs","/var/lib/postgresql:rw,noexec,nosuid,size=768m","--env","POSTGRES_DB=lumina_applications_test","--env","POSTGRES_USER=postgres","--env","POSTGRES_PASSWORD",image],{...process.env,POSTGRES_PASSWORD:password});
  const port=run("docker",["inspect","--format","{{(index (index .NetworkSettings.Ports \"5432/tcp\") 0).HostPort}}",container]);assert.match(port,/^\d+$/);
  const connectionString=`postgresql://postgres:${password}@127.0.0.1:${port}/lumina_applications_test`;
  for(let attempt=0;attempt<20;attempt++){client=new pg.Client({connectionString,connectionTimeoutMillis:500,statement_timeout:5000});try{await client.connect();break;}catch(error){await client.end().catch(()=>{});client=undefined;if(attempt===19)throw error;await new Promise(resolve=>setTimeout(resolve,200));}}
  const env={...process.env,NODE_ENV:"test",DATABASE_SSL:"false",DATABASE_ADMIN_URL:connectionString,MIGRATION_DATABASE_URL:connectionString};
  for(const role of ["APP","SYSTEM","WORKER","MIGRATOR","BACKUP"])env[`CRM_${role}_DB_PASSWORD`]=randomBytes(32).toString("hex");
  run(process.execPath,["scripts/db-bootstrap.mjs"],env);run(process.execPath,["scripts/db-migrate.mjs"],env);
  const ws="00000000-0000-4000-8000-000000000001",otherWs=randomUUID(),admin=randomUUID(),sales=randomUUID(),stranger=randomUUID();
  await client.query("insert into app_auth.accounts(id,email,username) values($1,'enrollment-admin@example.test','enrollment-admin'),($2,'enrollment-sales@example.test','enrollment-sales'),($3,'enrollment-stranger@example.test','enrollment-stranger')",[admin,sales,stranger]);
  await client.query("insert into public.workspaces(id,slug,name) values($1,'enrollment-other','Other')",[otherWs]);
  await client.query("insert into public.workspace_memberships(workspace_id,user_id,role) values($1,$2,'ADMIN'),($1,$3,'SALES_SPECIALIST'),($4,$5,'ADMIN')",[ws,admin,sales,otherWs,stranger]);
  const context=async(user=admin,workspace=ws,connection=client)=>{await connection.query("reset role");await connection.query("select set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false),set_config('app.aal','aal2',false)",[user,workspace]);await connection.query("set role crm_app");};
  const person=async(workspace,owner,name)=>(await client.query("insert into public.contacts(workspace_id,name_zh,name_en,owner_id,created_by) values($1,$3,$3,$2,$2) returning id",[workspace,owner,name])).rows[0].id;
  const contact=await person(ws,admin,"Applicant"),contact2=await person(ws,admin,"Other applicant"),foreignContact=await person(otherWs,stranger,"Foreign applicant");
  const student=async(workspace,owner,personId)=>(await client.query("insert into public.students(workspace_id,person_id,owner_id,created_by) values($1,$3,$2,$2) returning id",[workspace,owner,personId])).rows[0].id;
  const st=await student(ws,admin,contact),st2=await student(ws,admin,contact2),foreignStudent=await student(otherWs,stranger,foreignContact);
  const product=async(workspace,code)=>(await client.query("insert into public.products(workspace_id,code,name_zh,name_en,billing_unit,duration_zh,duration_en) values($1,$2::text,$2::text,$2::text,'PROJECT','一年','Year') returning id",[workspace,code])).rows[0].id;
  const p=await product(ws,"APPLICATION"),foreignP=await product(otherWs,"FOREIGN");
  const cohort=async(workspace,productId,code)=>(await client.query("insert into public.product_cohorts(workspace_id,product_id,code,name_zh,name_en,status) values($1,$2,$3::text,$3::text,$3::text,'RECRUITING') returning id",[workspace,productId,code])).rows[0].id;
  const co=await cohort(ws,p,"FALL"),foreignCo=await cohort(otherWs,foreignP,"FALL");
  const enrollment=async(workspace,studentId,cohortId,owner)=>(await client.query("insert into public.student_enrollments(workspace_id,student_id,cohort_id,owner_id) values($1,$2,$3,$4) returning id",[workspace,studentId,cohortId,owner])).rows[0].id;
  const en=await enrollment(ws,st,co,admin),foreignEn=await enrollment(otherWs,foreignStudent,foreignCo,stranger),en2=await enrollment(ws,st2,co,admin);
  const organization=async(workspace,owner,name)=>(await client.query("insert into public.organizations(workspace_id,name_zh,name_en,owner_id,created_by) values($1,$3,$3,$2,$2) returning id",[workspace,owner,name])).rows[0].id;
  const target=await organization(ws,admin,"University"),foreignTarget=await organization(otherWs,stranger,"Foreign university");
  const journey=(await client.query("insert into public.admission_journeys(workspace_id,student_id,owner_id,created_by,stage) values($1,$2,$3,$3,'INQUIRY') returning *",[ws,st,admin])).rows[0];
  await context();
  const data={enrollment_id:en,target_organization_id:target,external_application_id:null,deadline_on:null,status:"DRAFT",decision:null,submitted_at:null,decision_at:null,withdrawn_at:null,owner_id:admin};
  const save=async(id,revision,input=data,key=randomUUID(),reason="",connection=client)=>(await connection.query("select * from public.save_student_application($1,$2,$3,$4,$5)",[id,revision,input,key,reason])).rows[0];
  const id=randomUUID(),key=randomUUID(),first=await save(id,null,data,key);
  assert.equal(first.revision,1);assert.deepEqual(await save(id,null,data,key),first);
  await assert.rejects(save(id,null,{...data,deadline_on:"2027-01-01"},key),/application_request_conflict/);
  await save(randomUUID(),null,data);await save(randomUUID(),null,{...data,target_organization_id:null});
  assert.equal((await client.query("select count(*)::int n from public.student_applications where enrollment_id=$1",[en])).rows[0].n,3);
  const history=async()=>(await client.query("select * from public.student_application_status_history where application_id=$1 order by id",[id])).rows;
  assert.equal((await history()).length,1);assert.equal((await history())[0].from_status,null);
  await assert.rejects(save(randomUUID(),null,{...data,enrollment_id:foreignEn}),/application_enrollment_not_found/);
  await assert.rejects(save(id,1,{...data,enrollment_id:en2}),/application_parent_immutable/);
  await assert.rejects(save(id,1,{...data,target_organization_id:foreignTarget}),/application_target_forbidden/);
  await assert.rejects(save(id,1,{...data,owner_id:stranger}),/application_owner_invalid/);
  await assert.rejects(save(id,1,{...data,status:"ADMITTED"}),/student_applications_status_check/);
  for(const patch of [{status:"SUBMITTED"},{status:"UNDER_REVIEW"},{status:"DECIDED",submitted_at:"2027-01-01"},{decision:"ADMITTED"},{decision:"INVALID",decision_at:"2027-01-01"},{status:"WITHDRAWN"},{submitted_at:"2027-02-01",decision_at:"2027-01-01"}])await assert.rejects(save(id,1,{...data,...patch}),/student_applications_(lifecycle|decision)_check/);
  const ordinary=await save(id,1,{...data,external_application_id:"PROVIDER-1"});assert.equal(ordinary.revision,2);assert.equal((await history()).length,1);
  const submitted={...data,status:"SUBMITTED",submitted_at:"2027-01-01T00:00:00Z"};
  await save(id,2,submitted,randomUUID(),"Submitted to provider");assert.equal((await history()).length,2);assert.equal((await history())[1].reason,"Submitted to provider");
  await assert.rejects(save(id,2),/application_version_conflict/);
  await assert.rejects(client.query("update public.student_application_status_history set reason='rewrite' where application_id=$1",[id]),/permission denied/);
  await assert.rejects(client.query("delete from public.student_applications where id=$1",[id]),/permission denied/);
  await client.query("reset role");
  await client.query("create function public.test_application_history_failure() returns trigger language plpgsql as $$ begin raise exception 'test_history_failed'; end $$; create trigger test_history_failure before insert on public.student_application_status_history for each row execute function public.test_application_history_failure()");
  await context();await assert.rejects(save(id,3,{...submitted,status:"UNDER_REVIEW"}),/test_history_failed/);assert.equal((await history()).length,2);
  assert.equal((await client.query("select revision from public.student_applications where id=$1",[id])).rows[0].revision,3);
  await client.query("reset role");await client.query("drop trigger test_history_failure on public.student_application_status_history");
  await client.query("create function public.test_application_audit_failure() returns trigger language plpgsql as $$ begin if new.action='STUDENT_APPLICATION_UPDATED' then raise exception 'test_audit_failed'; end if; return new; end $$; create trigger test_audit_failure before insert on public.audit_events for each row execute function public.test_application_audit_failure()");
  await context();await assert.rejects(save(id,3,{...submitted,status:"UNDER_REVIEW"}),/test_audit_failed/);assert.equal((await history()).length,2);
  await client.query("reset role");await client.query("drop trigger test_audit_failure on public.audit_events");await context();
  otherClient=new pg.Client({connectionString,connectionTimeoutMillis:1000,statement_timeout:5000});await otherClient.connect();await context(admin,ws,otherClient);
  const concurrent=await Promise.allSettled([save(id,3,{...submitted,status:"UNDER_REVIEW"},randomUUID(),"",client),save(id,3,{...submitted,status:"UNDER_REVIEW"},randomUUID(),"",otherClient)]);
  assert.equal(concurrent.filter(row=>row.status==="fulfilled").length,1);assert.match(concurrent.find(row=>row.status==="rejected").reason.message,/application_version_conflict/);assert.equal((await history()).length,3);
  await otherClient.end();otherClient=undefined;
  const decided={...submitted,status:"DECIDED",decision:"ADMITTED",decision_at:"2027-01-05T00:00:00Z"};await save(id,4,decided);
  await save(id,5,{...decided,decision:"CONDITIONAL_ADMIT"});assert.equal((await history()).length,4);
  const task=async(taskId,revision,fields)=>(await client.query("select public.save_education_business('applications',$1,$2,$3) item",[taskId,revision,fields])).rows[0].item;
  const fields={student_id:st,title:"Prepare application",due_on:null,status:"TODO",next_action:"",application_id:id};
  const taskId=randomUUID();await task(taskId,null,fields);await task(taskId,1,{...fields,status:"IN_PROGRESS"});
  await assert.rejects(task(randomUUID(),null,{...fields,student_id:st2}),/application_task_student_mismatch/);
  const {application_id:omitted,...legacyFields}=fields;assert.equal(omitted,id);
  const legacyTask=randomUUID();await task(legacyTask,null,legacyFields);
  assert.equal((await client.query("select application_id from public.student_application_tasks where id=$1",[legacyTask])).rows[0].application_id,null);
  await task(taskId,2,{...legacyFields,title:"Legacy editor retained context"});
  assert.equal((await client.query("select application_id from public.student_application_tasks where id=$1",[taskId])).rows[0].application_id,id);
  const retry=await task(taskId,3,{...fields,title:"Retry task"});assert.deepEqual(await task(taskId,3,{...fields,title:"Retry task"}),retry);
  assert.deepEqual((await client.query("select * from public.admission_journeys where id=$1",[journey.id])).rows[0],journey);
  // Owner scope, inaccessible target, forbidden retry and tenant isolation.
  await client.query("reset role");await client.query("update public.contacts set owner_id=$1 where id=$2",[sales,contact]);await client.query("update public.student_enrollments set owner_id=$1 where id=$2",[sales,en]);
  await context(sales);assert.equal((await client.query("select count(*)::int n from public.student_application_records where id=$1",[id])).rows[0].n,0);
  await assert.rejects(save(id,6,{...decided,target_organization_id:null,owner_id:sales}),/application_update_forbidden/);
  await assert.rejects(save(randomUUID(),null,{...data,owner_id:sales}),/application_target_forbidden/);
  const scoped=await save(randomUUID(),null,{...data,owner_id:sales,target_organization_id:null});assert.equal(scoped.owner_id,sales);
  await assert.rejects(save(id,null,data,key),/application_(update|target)_forbidden/);
  await context(stranger,otherWs);assert.equal((await client.query("select count(*)::int n from public.student_applications")).rows[0].n,0);
  await assert.rejects(save(id,6,data),/application_enrollment_not_found/);
  await client.query("reset role");
  await assert.rejects(client.query("insert into public.student_applications(workspace_id,enrollment_id) values($1,$2)",[ws,foreignEn]),/RELATED_RECORD_UNAVAILABLE/);
  // The live-subject guard now rejects a foreign Enrollment before the composite FK fires.
  assert.equal((await client.query(`select count(*)::int n from pg_constraint
    where conrelid='public.student_applications'::regclass and confrelid='public.student_enrollments'::regclass
      and contype='f' and convalidated and pg_get_constraintdef(oid) like
      'FOREIGN KEY (workspace_id, enrollment_id) REFERENCES student_enrollments(workspace_id, id)%'`)).rows[0].n,1);
  await assert.rejects(client.query("update public.student_applications set enrollment_id=$1 where id=$2",[en2,id]),/application_parent_immutable/);
  await assert.rejects(client.query("update public.student_application_status_history set reason='rewrite' where application_id=$1",[id]),/application_history_immutable/);
  await assert.rejects(client.query("insert into public.student_application_tasks(id,workspace_id,student_id,application_id,title) values($1,$2,$3,$4,'Wrong student')",[randomUUID(),ws,st2,id]),/application_task_student_mismatch/);
  const audit=(await client.query("select after_data from public.audit_events where entity_id=$1 and action='STUDENT_APPLICATION_CREATED'",[id])).rows[0].after_data;assert.ok(!JSON.stringify(audit).includes("Applicant"));assert.equal(audit.enrollmentId,en);
  // Quality is contextual warning, never a submission constraint; resolution clears it.
  await context();const overdue=await save(randomUUID(),null,{...data,deadline_on:"2020-01-01"});await client.query("select public.execute_quality_command($1,$2)",[{operation:"run"},randomUUID()]);
  assert.equal((await client.query("select severity from public.data_quality_issues where entity_id=$1 and rule_key='APPLICATION_PAST_DEADLINE_NOT_SUBMITTED' and status='OPEN'",[overdue.id])).rows[0].severity,"MEDIUM");
  await save(overdue.id,1,{...submitted,deadline_on:"2020-01-01"});await client.query("select public.execute_quality_command($1,$2)",[{operation:"run"},randomUUID()]);
  assert.equal((await client.query("select count(*)::int n from public.data_quality_issues where entity_id=$1 and rule_key='APPLICATION_PAST_DEADLINE_NOT_SUBMITTED' and status='OPEN'",[overdue.id])).rows[0].n,0);
  await client.query("reset role");await client.query("set role crm_worker");
  const exported=await applicationPrivacyRecords(async url=>{const parsed=new URL(url,"http://localhost"),table=parsed.pathname.split("/").at(-1),column=table==="student_applications"?"enrollment_id":"application_id",ids=parsed.searchParams.get(column).slice(4,-1).split(",");assert.ok(["student_applications","student_application_status_history"].includes(table));return(await client.query(`select * from public.${table} where workspace_id=$1 and ${column}=any($2::uuid[])`,[ws,ids])).rows;},ws,[en]);assert.equal(exported.applications.length,5);assert.ok(exported.history.length>=8);
  await client.query("reset role");
  await context();const retainedContract=(await client.query("select * from public.create_buyer_contract($1,$2,null,$3,'2026-01-01','2028-01-01','CNY',100000)",['AP-'+randomUUID(),target,p])).rows[0];
  await client.query("select * from public.link_contract_enrollment($1,$2,$3,$4)",[randomUUID(),retainedContract.id,en,randomUUID()]);
  const installments=(await client.query("select * from public.save_receivable_schedule($1,$2)",[retainedContract.id,JSON.stringify([{dueDate:'2026-01-01',amount:100000}])])).rows;
  await client.query("select * from public.record_payment($1,$2,50000,'CNY','PRIVACY-RETAIN',now())",[retainedContract.id,installments[0].id]);await client.query("reset role");
  const financialCounts=async()=>{const counts=[];for(const table of ["contracts","receivable_schedules","payments"])counts.push((await client.query(`select count(*)::int n from public.${table}`)).rows[0].n);return counts;};const retained=await financialCounts();assert.deepEqual(retained,[1,1,1]);
  await client.query("update public.contacts set do_not_contact_reason='PRIVACY_DELETION:application-test' where id=$1",[contact]);
  for(const table of ["student_applications","student_application_status_history","student_application_tasks"])assert.equal((await client.query(`select count(*)::int n from public.${table} where workspace_id=$1`,[ws])).rows[0].n,0);
  assert.deepEqual(await financialCounts(),retained);assert.equal((await client.query("select count(*)::int n from public.mutation_receipts where operation='APPLICATION_SAVE'")).rows[0].n,0);
  await context();const purge=await save(randomUUID(),null,{...data,enrollment_id:en2});await client.query("reset role");await client.query("delete from public.students where id=$1",[st2]);
  assert.equal((await client.query("select count(*)::int n from public.student_application_status_history where application_id=$1",[purge.id])).rows[0].n,0);
  console.log(`PASS ${image}: Enrollment 1:N Application, immutable identity, lifecycle/decision, concurrent revision, idempotency, owner/target/tenant security, atomic history/audit, task student integrity and legacy compatibility, journey unchanged, quality resolution and privacy export/purge`);
}finally{
  await otherClient?.end().catch(()=>{});await client?.end().catch(()=>{});assert.match(container,/^lumina-crm-applications-it-[a-f0-9]{10}$/);
  const cleanup=spawnSync("docker",["rm","--force",container],{encoding:"utf8",timeout:10000,windowsHide:true});if(cleanup.status!==0&&!cleanup.stderr?.includes("No such container"))throw new Error(`Could not remove isolated test container ${container}: ${cleanup.stderr}`);
}
