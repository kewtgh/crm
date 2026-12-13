import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { seedProgressProgram } from "./test-student-progress-postgres.mjs";

import pg from "pg";


const one = async (client, sql, values = []) => (await client.query(sql, values)).rows[0];
const scalar = async (client, sql, values) => Object.values(await one(client, sql, values))[0];

async function main() {
  const urls = ["DATABASE_ADMIN_URL","DATABASE_URL","WORKER_DATABASE_URL"].map(key => new URL(process.env[key]));
  for(const url of urls){
    assert.equal(url.hostname,"127.0.0.1");
    assert.match(url.pathname,/^\/lumina_student_progress_qa(?:_final|_try[0-9]+)?$/);
    assert.equal(url.port,urls[0].port);
    assert.equal(url.pathname,urls[0].pathname);
  }
  assert.equal(urls[1].username,"crm_app");
  assert.equal(urls[2].username,"crm_worker");
  const [admin,app,worker]=urls.map(url=>new pg.Client({connectionString:url.href,statement_timeout:10000}));
  const id=randomUUID;
  const pass=message=>process.stdout.write("[student-actions] PASS "+message+"\n");
  try {
    await Promise.all([admin.connect(),app.connect(),worker.connect()]);
    assert.match(await scalar(admin,"show server_version"),/^18\.7\b/);
    const manager=id(),reader=id(),ws=id(),outside=id(),owner=id(),other=id(),viewer=id(),sales=id(),foreign=id();
    await admin.query("insert into public.workspaces(id,slug,name,business_timezone) values($1,$1::uuid::text,'Fictional tracking tenant','America/New_York'),($2,$2::uuid::text,'Fictional tracking outsider','Asia/Shanghai')",[ws,outside]);
    for(const [actor,workspace,role] of [[manager,ws,"SALES_MANAGER"],[reader,ws,"CUSTOMER_SUCCESS_SPECIALIST"],[owner,ws,"SUPER_ADMIN"],[other,ws,"ACADEMIC_SPECIALIST"],[sales,ws,"SALES_SPECIALIST"],[viewer,ws,"FINANCE_MANAGER"],[foreign,outside,"SUPER_ADMIN"]]){
      await admin.query("insert into app_auth.accounts(id,email,username) values($1,$2,$3)",[actor,actor+"@example.test","progress-"+actor.slice(0,8)]);
      await admin.query("insert into public.workspace_memberships(workspace_id,user_id,role) values($1,$2,$3)",[workspace,actor,role]);
    }
    const context=(actor=owner,workspace=ws)=>app.query(
      "select set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false),set_config('app.aal','aal2',false)",[actor,workspace]);
    const person=async label=>{
      const contact=await scalar(admin,"insert into public.contacts(workspace_id,owner_id,created_by,name_en,name_zh) values($1,$2,$2,$3,$3) returning id",[ws,other,label]);
      const student=await scalar(admin,"insert into public.students(workspace_id,owner_id,created_by,person_id) values($1,$2,$2,$3) returning id",[ws,other,contact]);
      return {contact,student};
    };
    const {student,contact}=await person("Fictional progress student");
    const fixture=await seedProgressProgram(admin,ws,other,student);
    await context();
    const c=id(), dest=id(), goal=id();
    const data={enrollment_id:fixture.enrollment,status:"ACTIVE",owner_id:other,health_status:"UNKNOWN",next_review_on:'2024-03-10',success_summary:null,plan_summary:"Practice weekly"};
    const create=(record,patch)=>app.query("select public.save_student_success_case($1,null,$2,$3,'')",[record,{...data,...patch},id()]);
    await create(c,{});
    await assert.rejects(create(id(),{}),/success_case_exists/);
    await create(dest,{enrollment_id:fixture.destinationEnrollment});
    const goalData={case_id:c,goal_type:"LANGUAGE",title:"Practice speaking",description:"Weekly plan",status:"ACTIVE",target_on:'2024-03-10',achieved_at:null,owner_id:other};
    const saveGoal=(revision)=>app.query("select public.save_student_success_goal($1,$2,$3,$4)",[goal,revision,goalData,id()]);
    await saveGoal(null);
    const save=(revision,input,key=id(),db=app)=>scalar(db,"select public.save_student_service($1,$2,$3,$4)",[c,revision,input,key]);
    const notes={reason:"Fictional weekly review",nextSteps:"Discuss next term"};
    const task={title:"Arrange language practice",dueAt:new Date(Date.now()+7*86400000).toISOString(),ownerId:owner};
    const taskInput={kind:"TASK",goalId:goal,goalRevision:1,task}, key=id();
    const actions=(params={})=>scalar(app,"select public.student_lifecycle_actions($1)",[params]);
    const initial=await actions();
    assert.equal(initial.total,3);
    const today=initial.today;
    assert.equal(today,await scalar(app,"select to_char(now() at time zone 'America/New_York','YYYY-MM-DD')"));
    await admin.query(`insert into public.sales_team_members(workspace_id,auth_user_id,name_zh,name_en,role,team)
      values($1,$2,'虚构甲','Fictional team lead','SUPER_ADMIN','Example team'),($1,$3,'虚构乙','Fictional colleague','ACADEMIC_SPECIALIST','Example team')`,[ws,owner,other]);
    assert.equal((await actions({scope:"mine"})).total,0);
    assert.equal((await actions({scope:"team"})).total,0,"matching legacy team labels are not membership");
    const lead=await scalar(admin,"insert into public.sales_team_members(workspace_id,auth_user_id,name_zh,name_en,role,team) values($1,$2,'虚构主管','Fictional manager','SALES_MANAGER','Example team') returning id",[ws,manager]);
    await admin.query("update public.sales_team_members set manager_member_id=$1 where workspace_id=$2 and auth_user_id=$3",[lead,ws,other]);
    const team=await scalar(admin,"insert into public.sales_teams(workspace_id,code,name_zh,name_en) values($1,'EXAMPLE','示例','Fictional department') returning id",[ws]);
    await admin.query(`insert into public.sales_team_memberships(workspace_id,team_id,member_id,status,requested_by)
      select workspace_id,$2,id,'ACTIVE',auth_user_id from public.sales_team_members where workspace_id=$1`,[ws,team]);
    assert.equal((await actions({scope:"team"})).total,3);
    await context(manager);
    assert.equal((await actions({scope:"team"})).total,3);
    assert.equal((await actions({scope:"mine"})).total,0);
    await context();
    const milestone=id();
    await app.query("select public.save_admission_milestone($1,null,$2,$3,'')",[milestone,{
      enrollment_id:fixture.enrollment,application_id:null,milestone_type:"SUPPLEMENTARY_MATERIALS",owner_id:owner,
      status:"PENDING",due_at:"2024-03-01T04:59:00Z",scheduled_at:null,completed_at:null,outcome:null,
      external_reference:null,note:null,metadata:{},sequence:1},id()]);
    const materials=(await actions({origins:"MILESTONE"})).items[0];
    assert.equal(materials.due_on,"2024-02-29");
    assert.equal(materials.source_id,milestone);
    const createMaterials=recipient=>scalar(app,"select public.create_student_action_task($1,'MILESTONE',$2,1,'MATERIALS',$3,$4)",
      [student,milestone,{...task,ownerId:recipient},id()]);
    await assert.rejects(createMaterials(viewer),/OWNER_INVALID/);
    const material=await createMaterials(owner);
    assert.equal(await scalar(app,"select source_id from public.student_action_task_sources where task_id=$1",[material.taskId]),milestone);
    assert.equal(initial.overdue,3);
    assert.equal(initial.items.find(x=>x.source_id===goal).work_kind,"GOAL_REVIEW");
    const application=await scalar(admin,`insert into public.student_applications(workspace_id,enrollment_id,target_organization_id,
      status,owner_id,deadline_on) values($1,$2,$3,'DRAFT',$4,$5) returning id`,[ws,fixture.enrollment,fixture.origin,owner,today]);
    const schedule=(key,revision=1,ownerId=owner)=>scalar(app,
      "select public.create_student_action_task($1,'APPLICATION',$2,$3,'APPLICATION_DEADLINE',$4,$5)",[student,application,revision,{...task,ownerId},key]);
    const first=await schedule(key);
    assert.deepEqual(await schedule(key),first);
    await assert.rejects(schedule(id(),2),/VERSION_CONFLICT/);
    const now=await actions({when:"today"});
    assert.equal(now.total,1);
    assert.equal(now.tasks,1);
    assert.equal(now.items[0].tasks[0].id,first.taskId);
    assert.equal(now.items[0].tasks[0].reminder,true);
    pass("live role, application date, CRM task receipt and independent reminder count");
    const complete=(row,k=id())=>scalar(app,"select public.complete_crm_tasks_command($1,$2)",[
      {operation:"complete",tasks:[{id:row.id,expectedRevision:row.revision}]},k]);
    await admin.query("insert into public.record_collaborators(workspace_id,resource_type,resource_id,user_id,access_level,granted_by) values($1,'CONTACT',$2,$3,'READ',$4),($1,'TASK',$5,$3,'READ',$4)",[ws,contact,reader,owner,first.taskId]);
    await context(reader);
    assert.equal((await actions()).total,0);
    await assert.rejects(complete(now.items[0].tasks[0]),/task_completion_forbidden/);
    await context();
    const receipt=id();
    await complete(now.items[0].tasks[0],receipt);
    const pending=await actions({origins:"APPLICATION"});
    assert.equal(pending.items[0].tasks[0].status,"DONE");
    assert.equal(pending.total,1);
    assert.equal(pending.openTasks,0);
    await admin.query("update public.student_applications set status='SUBMITTED',submitted_at=now(),revision=revision+1 where id=$1",[application]);
    const result=await actions({need:"confirm",origins:"APPLICATION"});
    assert.equal(result.items[0].work_kind,"APPLICATION_RESULT");
    assert.equal(result.tasks,0);
    await assert.rejects(schedule(id()),/VERSION_CONFLICT/);
    const caseTask=(key,cycle="2024-03-10")=>scalar(app,"select public.create_student_action_task($1,'CASE',$2,1,$3,$4,$5)",
      [student,c,"SUPPORT_REVIEW/"+cycle,task,key]);
    await assert.rejects(caseTask(id(),"2024-03-11"),/VERSION_CONFLICT/);
    const reviewTask=await caseTask(id());
    assert.equal((await actions({origins:"CASE"})).tasks,1);
    await app.query("select public.save_student_success_case($1,1,$2,$3,'')",[c,{...data,next_review_on:"2030-02-28"},id()]);
    assert.equal((await actions({origins:"CASE"})).tasks,0);
    assert.equal((await actions({origins:"TASK"})).items[0].source_id,reviewTask.taskId);
    pass("task completion does not confirm a business result, distinct application stages and independent review cycles");
    for(let n=0;n<7;n++)await save(2,taskInput);
    const goals=await actions({origins:"GOAL"});
    assert.equal(goals.total,1);
    assert.equal(goals.tasks,7);
    const second=await actions({origins:"GOAL",detail:goals.items[0].action_id,taskPage:2});
    assert.equal(new Set([...goals.items[0].tasks,...second.items[0].tasks].map(t=>t.id)).size,7);
    assert.equal((await actions({scope:"mine",origins:"GOAL"})).total,1);
    assert.equal((await actions({owner,origins:"GOAL"})).total,1);
    assert.equal((await actions({cohort:fixture.targetCohort,origins:"GOAL"})).total,0);
    assert.equal((await actions({product:fixture.product,origins:"GOAL"})).total,1);
    const manual=await save(2,{kind:"HANDOVER",...notes,recipientId:other});
    const handover=(await actions({need:"handover"})).items[0];
    assert.equal(handover.owner_id,other);
    assert.equal(handover.source_id,manual.id);
    await context(other);
    assert.equal((await actions({origins:"GOAL"})).tasks,0);
    assert.equal((await actions({need:"handover",scope:"mine"})).total,1);
    await save(2,{kind:"ACCEPT",...notes,previousEvent:manual.id});
    await context();
    assert.equal((await actions({need:"handover"})).total,0);
    const waiting=await save(2,{kind:"HANDOVER",...notes,recipientId:other});
    await admin.query("update app_auth.accounts set disabled_at=now(),status='DISABLED' where id=$1",[other]);
    assert.equal((await actions({need:"unassigned",origins:"HANDOVER"})).total,1);
    await save(2,{kind:"WITHDRAW",...notes,previousEvent:waiting.id});
    await admin.query("update app_auth.accounts set disabled_at=null,status='ACTIVE' where id=$1",[other]);
    pass("G linked task pagination, independent owners, team scope, restricted tasks, disabled recipient, acceptance and withdrawal");
    await admin.query(`insert into public.student_applications(workspace_id,enrollment_id,target_organization_id,
      external_application_id,status,owner_id,deadline_on) select $1,$2,$3,'EXAMPLE-'||i,'DRAFT',$4,$5::date+i
      from generate_series(0,44) i`,[ws,fixture.destinationEnrollment,fixture.target,owner,today]);
    const criteria={student,school:fixture.target};
    const pages=[];
    for(const page of [1,2,3])pages.push(await actions({...criteria,page}));
    assert.equal(pages[0].students,1);
    assert.ok(pages.every(x=>x.total===45));
    assert.equal(new Set(pages.flatMap(p=>p.items.map(x=>x.action_id))).size,45);
    assert.equal((await actions({...criteria,when:"week"})).total,8);
    assert.equal((await actions({...criteria,when:"month"})).total,31);
    assert.equal((await actions({...criteria,when:"overdue"})).total,0);
    const counts=()=>scalar(admin,"select count(*)::int from public.crm_tasks where workspace_id=$1",[ws]);
    const existing=await counts();
    await app.query("begin read only");
    const plan=await scalar(app,"explain (analyze,buffers,format json) select public.student_lifecycle_actions($1)",[criteria]);
    await app.query("rollback");
    console.log("Authorized page query",plan[0]["Execution Time"],"ms",plan[0].Plan["Shared Hit Blocks"],"buffer hits");
    assert.equal(await counts(),existing);
    await admin.query("begin");
    try{
      await admin.query("revoke select on public.student_learning_reviews from crm_app");
      await admin.query("select set_config('app.user_id',$1,true),set_config('app.workspace_id',$2,true),set_config('app.aal','aal2',true)",[owner,ws]);
      await admin.query("set local role crm_app");
      await assert.rejects(admin.query("select public.student_lifecycle_actions('{}')"),/permission denied/);
    }finally{await admin.query("rollback");}
    assert.equal((await actions(criteria)).total,45);
    pass("missing source fails the read instead of returning zero and recovers after rollback");
    pass("three full-scope pages, dates, same titles and same student, read-only query under RLS");
    await admin.query("update public.contacts set archived_at=now() where id=$1",[contact]);
    assert.equal(await actions({student}),null);
    assert.equal((await actions()).total,0);
    assert.equal(await scalar(app,"select count(*)::int from public.crm_tasks where workspace_id=$1",[ws]),0);
    assert.equal((await scalar(app,"select public.crm_task_workspace()")).items.length,0);
    await assert.rejects(complete(now.items[0].tasks[0],receipt),/task_completion_forbidden/);
    await assert.rejects(schedule(key),/FORBIDDEN/);
    await admin.query("update public.reminders set scheduled_at=now()-interval '1 hour' where source_id=$1",[reviewTask.taskId]);
    await worker.query("select public.process_due_reminders(100)");
    assert.equal(await scalar(admin,"select status from public.reminders where source_id=$1",[reviewTask.taskId]),"CANCELLED");
    await admin.query("update public.contacts set archived_at=null where id=$1",[contact]);
    for(const field of ["archived_at","identity_revoked_at"]){
      await admin.query("update public.students set "+field+"=now() where id=$1",[student]);
      assert.equal((await actions()).total,0);
      if(field==="archived_at"){
        const stamp=await scalar(admin,"select archived_at::text from public.students where id=$1",[student]);
        await scalar(app,"select public.restore_recycle_record_command('workspace','STUDENT',$1,$2,$3)",[student,stamp,id()]);
      }else await admin.query("update public.students set identity_revoked_at=null where id=$1",[student]);
      assert.equal((await actions(criteria)).total,45);
    }
    await context(foreign,outside);
    assert.equal(await actions({student}),null);
    assert.equal((await actions()).total,0);
    await context(viewer);
    assert.equal(await actions({student}),null);
    await context();
    pass("F archived student and contact, old task receipts, reminder recipient recheck, identity restoration and tenant isolation");
    await admin.query("update public.contacts set do_not_contact_reason='PRIVACY_DELETION:synthetic' where id=$1",[contact]);
    assert.equal(await scalar(admin,"select count(*)::int from public.student_action_task_refs where student_id=$1",[student]),0);
    pass("privacy erasure of explicit references");
  } finally {await Promise.all([admin.end(),app.end(),worker.end()]);}
}
await main();
