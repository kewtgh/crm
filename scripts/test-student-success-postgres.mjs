import assert from "node:assert/strict";
import {reviewTransition} from "./lib/test-service-transition.mjs";
import {randomBytes,randomUUID} from "node:crypto";
import {spawnSync} from "node:child_process";
import pg from "pg";
import {studentSuccessPrivacyRecords} from "./lib/student-success-privacy-export.mjs";
// Disposable local DB only; never loads .env.local or existing application credentials.
const container=`lumina-crm-success-it-${randomBytes(5).toString("hex")}`,deadline=Date.now()+50_000,password=randomBytes(32).toString("hex");
const image=process.env.SUCCESS_TEST_POSTGRES_IMAGE||"postgres:18.7-trixie";
assert.match(image,/^postgres:18\.\d+-(trixie|bookworm)$/);
let client,otherClient;
function run(command,args,env=process.env){const result=spawnSync(command,args,{env,encoding:"utf8",timeout:Math.max(1,Math.min(15_000,deadline-Date.now())),windowsHide:true});if(result.error)throw result.error;if(result.status!==0)throw new Error(`${command} failed: ${result.stderr.trim()}`);return result.stdout.trim();}
try{
  run("docker",["run","--detach","--rm","--pull=never","--name",container,"--label","com.lumina.crm.test=success","--publish","127.0.0.1::5432","--tmpfs","/var/lib/postgresql:rw,noexec,nosuid,size=768m","--env","POSTGRES_DB=lumina_applications_test","--env","POSTGRES_USER=postgres","--env","POSTGRES_PASSWORD",image],{...process.env,POSTGRES_PASSWORD:password});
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
  const target=await organization(ws,admin,"University");
  const journey=(await client.query("insert into public.admission_journeys(workspace_id,student_id,owner_id,created_by,stage) values($1,$2,$3,$3,'INQUIRY') returning *",[ws,st,admin])).rows[0];
  await context();
  await client.query('reset role');
  await client.query("update public.student_enrollments set status='ACTIVE',enrolled_at=now(),revision=revision+1 where id=any($1::uuid[])",[[en,en2,foreignEn]]);
  const co2=await cohort(ws,p,'SUMMER'),enSame=await enrollment(ws,st,co2,admin);
  await client.query("update public.student_enrollments set status='REGISTERING',revision=revision+1 where id=$1",[enSame]);
  await context();
  const data={enrollment_id:en,status:'PLANNING',health_status:'UNKNOWN',owner_id:admin,next_review_on:null,success_summary:null,plan_summary:null};
  const save=async(id,revision,input=data,key=randomUUID(),reason='',connection=client)=>(await connection.query('select * from public.save_student_success_case($1,$2,$3,$4,$5)',[id,revision,input,key,reason])).rows[0];
  const goalSave=async(id,revision,input,key=randomUUID(),connection=client)=>(await connection.query('select * from public.save_student_success_goal($1,$2,$3,$4)',[id,revision,input,key])).rows[0];
  const count=async(table,condition='',args=[])=>Number((await client.query(`select count(*) n from public.${table} ${condition}`,args)).rows[0].n);
  const id=randomUUID(),key=randomUUID(),first=await save(id,null,data,key);
  assert.equal(first.revision,1);assert.equal(first.health_status,'UNKNOWN');assert.deepEqual(await save(id,null,data,key),first);
  await assert.rejects(save(id,null,{...data,health_status:'ON_TRACK'},key),/success_request_conflict/);
  await assert.rejects(save(randomUUID(),null,data),/success_case_exists/);
  const same=await save(randomUUID(),null,{...data,enrollment_id:enSame});assert.equal(same.enrollment_id,enSame);
  const other=await save(randomUUID(),null,{...data,enrollment_id:en2});
  const history=async()=>count('student_success_case_status_history','where case_id=$1',[id]);
  assert.equal(await history(),1);
  await assert.rejects(save(randomUUID(),null,{...data,enrollment_id:foreignEn}),/success_enrollment_not_found/);
  await assert.rejects(save(id,1,{...data,enrollment_id:en2}),/success_parent_immutable/);
  await assert.rejects(save(id,1,{...data,owner_id:stranger}),/success_owner_invalid/);
  await client.query('reset role');await client.query("update public.workspace_memberships set status='SUSPENDED' where workspace_id=$1 and user_id=$2",[ws,sales]);await context();await assert.rejects(save(id,1,{...data,owner_id:sales}),/success_owner_invalid/);await client.query('reset role');await client.query("update public.workspace_memberships set status='ACTIVE' where workspace_id=$1 and user_id=$2",[ws,sales]);await context();
  for(const patch of [{status:'INVALID'},{health_status:'HEALTHY'},{health_status:null},{success_summary:'x'.repeat(2001)}])await assert.rejects(save(id,1,{...data,...patch}),/check constraint|not-null/);
  await assert.rejects(save(id,1,{...data,student_id:st}),/success_input_invalid/);
  const ordinary=await save(id,1,{...data,health_status:'ATTENTION',success_summary:'Human delivery summary'});assert.equal(ordinary.revision,2);assert.equal(await history(),1);
  await save(id,2,{...data,status:'ACTIVE'},randomUUID(),'Start delivery');assert.equal(await history(),2);
  await assert.rejects(save(id,2,data),/success_version_conflict/);
  const goalData={case_id:id,goal_type:'ACADEMIC',title:'Maintain B+ average',description:null,status:'PLANNED',target_on:null,achieved_at:null,owner_id:admin};
  const gid=randomUUID(),gkey=randomUUID(),g1=await goalSave(gid,null,goalData,gkey);assert.deepEqual(await goalSave(gid,null,goalData,gkey),g1);
  await goalSave(randomUUID(),null,{...goalData,goal_type:'ENGAGEMENT'});await goalSave(randomUUID(),null,goalData);
  assert.equal(await count('student_success_goals','where case_id=$1',[id]),3);
  await assert.rejects(goalSave(gid,1,{...goalData,status:'ACHIEVED'}),/check constraint/);
  await assert.rejects(goalSave(gid,1,{...goalData,case_id:other.id}),/success_parent_immutable/);
  await goalSave(gid,1,{...goalData,status:'ACHIEVED',achieved_at:'2026-10-05T00:00:00Z'});await assert.rejects(goalSave(gid,1,goalData),/success_version_conflict/);
  await client.query('reset role');
  const task=async(studentId,owner=admin)=>(await client.query("insert into public.crm_tasks(workspace_id,title_zh,title_en,related_type,related_id,owner_id,created_by) values($1,'准备提纲','Prepare outline','STUDENT',$2,$3,$3) returning *",[ws,studentId,owner])).rows[0];
  const t=await task(st),wrongTask=await task(st2),hiddenTask=await task(st,sales);
  await context();
  const link=async(linkId,caseId,taskId,goalId=null,revision=null,unlink=false,request=randomUUID())=>(await client.query('select public.save_student_success_task_link($1,$2,$3,$4,$5,$6,$7) item',[linkId,caseId,taskId,goalId,revision,unlink,request])).rows[0].item;
  const lid=randomUUID(),lkey=randomUUID();const linked=await link(lid,id,t.id,gid,null,false,lkey);assert.deepEqual(await link(lid,id,t.id,gid,null,false,lkey),linked);
  await assert.rejects(link(randomUUID(),id,wrongTask.id),/success_task_context_mismatch/);
  const foreignGoal=await goalSave(randomUUID(),null,{...goalData,case_id:other.id});await assert.rejects(link(randomUUID(),id,hiddenTask.id,foreignGoal.id),/success_goal_context_mismatch/);
  await assert.rejects(link(randomUUID(),same.id,t.id),/success_task_already_linked/);
  assert.equal(await count('student_success_task_records','where case_id=$1',[id]),1);
  await client.query("select public.save_crm_record('tasks',$1,(select updated_at from public.crm_tasks where id=$1),$2)",[t.id,{status:'DONE'}]);
  assert.equal((await client.query('select status from public.student_success_task_records where task_id=$1',[t.id])).rows[0].status,'DONE');
  assert.equal((await client.query('select health_status from public.student_success_cases where id=$1',[id])).rows[0].health_status,'UNKNOWN');
  await client.query('reset role');await assert.rejects(client.query("update public.crm_tasks set related_id=$1 where id=$2",[st2,t.id]),/success_task_context_mismatch/);
  await client.query("update public.student_enrollments set status='COMPLETED',completed_at=now(),revision=revision+1 where id=$1",[en]);
  await context();assert.equal((await client.query('select status from public.student_success_cases where id=$1',[id])).rows[0].status,'ACTIVE');
  await client.query('reset role');const blockedCo=await cohort(ws,p,'LEAD-ONLY');const blocked=await enrollment(ws,st,blockedCo,admin);await context();await assert.rejects(save(randomUUID(),null,{...data,enrollment_id:blocked}),/success_enrollment_status_invalid/);
  await client.query('reset role');
  const failCounts=async()=>({history:await history(),audit:await count('audit_events',"where entity_id=$1",[id]),receipt:await count('mutation_receipts',"where operation like 'SUCCESS_%'")});
  const beforeFailure=await failCounts();
  for(const [table,name] of [['student_success_case_status_history','history'],['audit_events','audit']]){
   await client.query(`create function public.success_test_${name}_fail() returns trigger language plpgsql as $$begin raise exception 'success_test_failure';end $$; create trigger success_test_failure before insert on public.${table} for each row execute function public.success_test_${name}_fail()`);
   await context();await assert.rejects(reviewTransition(client,id,3,'PAUSED'),/success_test_failure/);await client.query('reset role');assert.deepEqual(await failCounts(),beforeFailure);
   assert.equal((await client.query('select revision from public.student_success_cases where id=$1',[id])).rows[0].revision,3);await client.query(`drop trigger success_test_failure on public.${table}`);
  }
  otherClient=new pg.Client({connectionString,statement_timeout:5000});await otherClient.connect();await context();await context(admin,ws,otherClient);
  const race=await Promise.allSettled([reviewTransition(client,id,3,'PAUSED'),reviewTransition(otherClient,id,3,'PAUSED')]);assert.equal(race.filter(r=>r.status==='fulfilled').length,1);assert.match(race.find(r=>r.status==='rejected').reason.message,/success_version_conflict/i);
  await client.query('reset role');const raceCo=await cohort(ws,p,'CASE-RACE'),raceEn=await enrollment(ws,st,raceCo,admin);await client.query("update public.student_enrollments set status='REGISTERING',revision=revision+1 where id=$1",[raceEn]);await context();
  const creationRace=await Promise.allSettled([save(randomUUID(),null,{...data,enrollment_id:raceEn},randomUUID(),'',client),save(randomUUID(),null,{...data,enrollment_id:raceEn},randomUUID(),'',otherClient)]);assert.equal(creationRace.filter(r=>r.status==='fulfilled').length,1);assert.match(creationRace.find(r=>r.status==='rejected').reason.message,/success_case_exists/);assert.equal(await count('student_success_cases','where enrollment_id=$1',[raceEn]),1);
  await otherClient.end();otherClient=undefined;
  await client.query('reset role');
  assert.deepEqual((await client.query('select * from public.admission_journeys where id=$1',[journey.id])).rows[0],journey);
  assert.equal(await count('student_applications'),0);assert.equal(await count('admission_milestones'),0);assert.equal(await count('workflow_instances'),0);
  await assert.rejects(client.query('update public.student_success_cases set enrollment_id=$1 where id=$2',[en2,id]),/success_parent_immutable/);
  await assert.rejects(client.query("update public.student_success_case_status_history set reason='rewrite' where case_id=$1",[id]),/success_history_immutable/);
  await assert.rejects(client.query("insert into public.student_success_cases(workspace_id,enrollment_id) values($1,$2)",[ws,foreignEn]),/RELATED_RECORD_UNAVAILABLE/);
  // The live-subject guard now rejects a foreign Enrollment before the composite FK fires.
  assert.equal((await client.query(`select count(*)::int n from pg_constraint
    where conrelid='public.student_success_cases'::regclass and confrelid='public.student_enrollments'::regclass
      and contype='f' and convalidated and pg_get_constraintdef(oid) like
      'FOREIGN KEY (workspace_id, enrollment_id) REFERENCES student_enrollments(workspace_id, id)%'`)).rows[0].n,1);
  const audit=(await client.query("select after_data from public.audit_events where entity_id=$1 and action='STUDENT_SUCCESS_CASE_UPDATED'",[id])).rows;
  assert.ok(!JSON.stringify(audit).includes('Human delivery summary'));assert.ok(!JSON.stringify(audit).includes('Maintain B+'));
  // Hidden Task and hidden Enrollment do not leak through case counts or cached findings.
  await context();await link(randomUUID(),other.id,wrongTask.id);
  await client.query('reset role');await client.query('update public.crm_tasks set owner_id=$1 where id=$2',[admin,wrongTask.id]);await client.query('update public.contacts set owner_id=$1 where id=$2',[sales,contact2]);await client.query('update public.students set owner_id=$1 where id=$2',[sales,st2]);await client.query('update public.student_enrollments set owner_id=$1 where id=$2',[sales,en2]);await client.query('update public.student_success_cases set owner_id=$1 where id=$2',[sales,other.id]);
  await context(sales);assert.equal(await count('student_success_records','where id=$1',[other.id]),1);assert.equal(await count('student_success_task_records','where case_id=$1',[other.id]),0);assert.equal((await client.query('select open_task_count from public.student_success_records where id=$1',[other.id])).rows[0].open_task_count,'0');assert.equal(await count('student_success_records','where id=$1',[id]),0);await assert.rejects(save(id,4,data),/success_enrollment_not_found/);await assert.rejects(link(randomUUID(),other.id,wrongTask.id),/success_task_forbidden/);
  await context(stranger,otherWs);for(const table of ['student_success_records','student_success_goals','student_success_case_status_history','student_success_task_records'])assert.equal(await count(table),0);await assert.rejects(save(id,4,data),/success_enrollment_not_found/);
  await context();const dq=await save(randomUUID(),null,{...data,enrollment_id:await (async()=>{await client.query('reset role');const cohortId=await cohort(ws,p,'QUALITY');const e=await enrollment(ws,st,cohortId,admin);await client.query("update public.student_enrollments set status='REGISTERING',revision=revision+1 where id=$1",[e]);await context();return e;})(),status:'ACTIVE',owner_id:null});await client.query("select public.execute_quality_command($1,$2)",[{operation:"run"},randomUUID()]);assert.equal(await count('data_quality_issues',"where entity_id=$1 and status='OPEN'",[dq.id]),2);
  const {rows:[{brief}]}=await client.query("select public.student_service_brief($1) brief",[dq.id]);
  await client.query("select public.save_student_service($1,1,$2,$3)",[dq.id,{kind:"ASSIGN",recipientId:admin,changeCaseOwner:true,token:brief.token,
    decisions:{},reason:"Confirm primary owner",nextSteps:"Set next review"},randomUUID()]);
  await save(dq.id,2,{...data,enrollment_id:dq.enrollment_id,status:'ACTIVE',next_review_on:'2027-01-01'});await client.query("select public.execute_quality_command($1,$2)",[{operation:"run"},randomUUID()]);assert.equal(await count('data_quality_issues',"where entity_id=$1 and status='OPEN'",[dq.id]),0);
  const overdue=await goalSave(randomUUID(),null,{...goalData,status:'ACTIVE',target_on:'2020-01-01'});await client.query("select public.execute_quality_command($1,$2)",[{operation:"run"},randomUUID()]);assert.equal(await count('data_quality_issues',"where entity_id=$1 and status='OPEN'",[overdue.id]),1);await goalSave(overdue.id,1,{...goalData,status:'ACHIEVED',achieved_at:new Date().toISOString(),target_on:'2020-01-01'});await client.query("select public.execute_quality_command($1,$2)",[{operation:"run"},randomUUID()]);assert.equal(await count('data_quality_issues',"where entity_id=$1 and status='OPEN'",[overdue.id]),0);
  await client.query('reset role');await client.query("update public.student_success_cases set status='ACTIVE',health_status='UNKNOWN',created_at=now()-interval '40 days',revision=revision+1 where id=$1",[id]);await context();await client.query("select public.execute_quality_command($1,$2)",[{operation:"run"},randomUUID()]);assert.equal(await count('data_quality_issues',"where entity_id=$1 and rule_key='SUCCESS_CASE_HEALTH_NOT_ASSESSED' and status='OPEN'",[id]),1);
  await client.query('reset role');await client.query('set role crm_worker');
  const exported=await studentSuccessPrivacyRecords(async url=>{const parsed=new URL(url,'http://localhost'),table=parsed.pathname.split('/').at(-1),column=table==='student_success_cases'?'enrollment_id':table==='student_success_privacy_tasks'?'id':'case_id',ids=parsed.searchParams.get(column).slice(4,-1).split(',');assert.ok(['student_success_outcomes','student_success_cases','student_success_case_status_history','student_success_goals','student_success_task_links','student_success_privacy_tasks','student_success_checkins','student_success_health_assessments','student_success_risk_signals','student_success_risk_status_history','student_success_interventions','student_success_intervention_status_history'].includes(table));return(await client.query(`select * from public.${table} where workspace_id=$1 and ${column}=any($2::uuid[])`,[ws,ids])).rows;},ws,[en,enSame]);assert.equal(exported.cases.length,2);assert.ok(exported.goals.length>=3);assert.equal(exported.tasks.length,1);assert.equal(exported.links[0].task_id,t.id);
  await client.query('reset role');await context();
  const retainedContract=(await client.query("select * from public.create_buyer_contract($1,$2,null,$3,'2026-01-01','2028-01-01','CNY',100000)",['SUCCESS-'+randomUUID(),target,p])).rows[0];
  await client.query('select * from public.link_contract_enrollment($1,$2,$3,$4)',[randomUUID(),retainedContract.id,en,randomUUID()]);const installments=(await client.query('select * from public.save_receivable_schedule($1,$2)',[retainedContract.id,JSON.stringify([{dueDate:'2026-01-01',amount:100000}])])).rows;
  await client.query("select * from public.record_payment($1,$2,50000,'CNY','SUCCESS-RETAIN',now())",[retainedContract.id,installments[0].id]);await client.query('reset role');
  const finances=async()=>{const counts=[];for(const table of ['contracts','receivable_schedules','payments'])counts.push(await count(table));return counts;};const retained=await finances();
  await client.query('delete from public.students where id=$1',[st]);for(const table of ['student_success_cases','student_success_goals','student_success_case_status_history','student_success_task_links'])assert.equal(await count(table,table==='student_success_cases'?'where id=any($1::uuid[])':table==='student_success_goals'||table==='student_success_task_links'||table==='student_success_case_status_history'?'where case_id=any($1::uuid[])':'',[ [id,same.id,dq.id] ]),0);
  assert.equal(await count('crm_tasks','where id=$1',[t.id]),0);assert.deepEqual(await finances(),retained);assert.equal(await count('mutation_receipts',"where operation like 'SUCCESS_%' and (result->'item'->>'id'=any($1::text[]) or result->'item'->>'case_id'=any($1::text[]))",[[id,same.id,dq.id]]),0);
  console.log(`PASS ${image}: Success Case golden path; Enrollment 0..1; same Student multiple Cases; human Health; Goals; real Tasks; status history; retry; strict revision; concurrent creation; audit/history rollback; owner/tenant/hidden-task security; quality resolution; privacy export/purge with Finance retention; Admissions independence`);
}finally{
 await otherClient?.end().catch(()=>{});await client?.end().catch(()=>{});assert.match(container,/^lumina-crm-success-it-[a-f0-9]{10}$/);
 const cleanup=spawnSync('docker',['rm','--force',container],{encoding:'utf8',timeout:10000,windowsHide:true});if(cleanup.status!==0&&!cleanup.stderr?.includes('No such container'))throw new Error(`Could not remove isolated test container ${container}: ${cleanup.stderr}`);
}
