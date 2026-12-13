"use strict";
// eslint-disable-next-line @typescript-eslint/no-require-imports -- CommonJS Chromium runner
const assert=require("node:assert/strict");
module.exports=async function service(j){
  const {id,command,one,student,first,log,grant,staff:{advisor,sales,finance}}=j;
  const registration=await j.enroll(j.enrollmentData(student,advisor.id),first.id,1);
  const exchange=(who,operation_key,key,expected)=>who.post("/api/enrollments",{operation:"handoff",enrollment:first.id,
    expected_revision:registration.revision,purpose_key:"SERVICE",operation_key,handoff:key,request_key:operation_key==="SEND"?key:id()},expected);
  const withdrawn=id();
  await exchange(sales,"SEND",withdrawn);
  await exchange(sales,"WITHDRAW",withdrawn);
  await exchange(advisor,"ACCEPT",withdrawn,409);
  const key=id();
  await exchange(sales,"SEND",key);
  await grant(j.person,advisor,"REVOKE");
  await exchange(advisor,"ACCEPT",key,403);
  await grant(j.person,advisor,"READ");
  const race=await Promise.all([1,2].map(()=>exchange(advisor,"ACCEPT",key,[200,409])));
  assert.equal(race.filter(r=>r.status==="ACCEPTED").length,1);
  assert.equal((await one("select responded_by from enrollment_handoffs where id=$1",[key])).responded_by,advisor.id);
  log("G service handoff withdrawn, permission removed and restored, single acceptance under contention");
  const run=(sql,args)=>command(advisor,sql,args);
  const openCase=async(actor,enrollment_id)=>{
    const key=id();
    await command(actor,"select save_student_success_case($1,null,$2,$3,'')",[key,{enrollment_id,status:"ACTIVE",
      owner_id:actor.id,health_status:"UNKNOWN",next_review_on:null,success_summary:null,plan_summary:"Practice weekly"},id()]);
    return key;
  };
  const caseId=await openCase(advisor,first.id),goal=id(),baseline=id(),next=id();
  const score=(value,label="Total")=>({format:"NUMBER",label,value,min:"0",max:"10",levels:[]});
  const data={kind:"LANGUAGE",name:"Example English",edition:"Exam v1",dimension:"Composite",scale:"Ten point v1",
    scores:[score("4"),score("5","Reading")],state:"CONFIRMED",assessed_on:"2023-05-04",source:"EXAM",evidence:"EXAMPLE-1",notes:null,
    term:"Spring",academic_year:"2022-2023",placement_id:null,enrollment_id:null,repeat_id:null,repeat_revision:null,change_reference:null};
  const assess=(key,payload,rev=null)=>run("select save_student_assessment($1,$2,$3,$4,$5)",[student,key,rev,payload,id()]);
  await assess(baseline,data);
  await assess(baseline,{...data,scores:[score("5"),score("5","Reading")],change_reference:"Registrar correction"},1);
  await assess(id(),{...data,kind:"SUBJECT",scale:"Letters",scores:[{label:"Grade",format:"GRADE",levels:["A","B","C"],value:"B",min:null,max:null}]});
  await run("select save_student_success_goal($1,null,$2,$3)",[goal,{case_id:caseId,goal_type:"LANGUAGE",title:"Fictional speaking practice",
    description:"Read each week",status:"ACTIVE",target_on:"2024-12-01",achieved_at:null,owner_id:advisor.id},id()]);
  const academic=(key,payload)=>run("select save_academic_review($1,$2,$3,$4)",[student,key,payload,id()]);
  const refs={case_id:caseId,case_revision:1,goal_id:goal,goal_revision:1,assessment_id:baseline,assessment_revision:2};
  await academic(goal,{...refs,operation:"link",target_value:"8",measure_revision:null});
  const service="/api/student-service";
  const state=()=>one("select status,health_status,revision,owner_id from student_success_cases where id=$1",[caseId]);
  const submit=async(actor,command)=> (await actor.post(service,{caseId,expectedRevision:(await state()).revision,command,requestKey:id()})).item;
  const notes={reason:"Verified against the language assessment",nextSteps:"Review next term"};
  const check=await submit(advisor,{kind:"VISIT",source:"TEACHER",summary:"Speaking practice observed",occurredAt:"2024-06-06T10:00:00Z",
    goalId:goal,goalRevision:1,nextSteps:"Practice again",setReview:false,
    task:{title:"Arrange language practice",dueAt:"2024-09-01T12:00:00Z",ownerId:advisor.id}});
  const complete=async(actor,key)=>{
    const task=await one("select id,revision from crm_tasks where id=$1",[key]);
    await command(actor,"select complete_crm_tasks_command($1,$2)",[{operation:"complete",tasks:[{id:key,expectedRevision:task.revision}]},id()]);
    assert.equal((await one("select status from crm_tasks where id=$1",[key])).status,"DONE");
  };
  await complete(advisor,check.taskId);
  assert.equal((await state()).health_status,"UNKNOWN");
  const support={case_id:caseId,risk_signal_id:null,intervention_type:"LANGUAGE_SUPPORT",status:"ACTIVE",owner_id:advisor.id,
    started_on:"2024-06-07",target_end_on:null,completed_at:null,summary:"Fictional tutoring",outcome_note:null};
  const action=id();
  const plan=(key,rev,data)=>run("select save_student_success_intervention($1,$2,$3,$4,'')",[key,rev,data,id()]);
  await plan(action,null,support);
  await plan(id(),null,{...support,summary:"Additional reading"});
  await plan(action,1,{...support,status:"COMPLETED",completed_at:"2024-10-04T12:00:00Z",outcome_note:"Attendance recorded"});
  await assess(next,{...data,assessed_on:"2024-10-09",academic_year:"2024-2025",term:"Autumn",placement_id:j.placement,
    enrollment_id:first.id,repeat_id:baseline,repeat_revision:2,scores:[score("6.5"),score("7","Reading")]});
  const gap=await run("select gap::text from student_academic_goals where id=$1",[goal]);
  assert.equal(Number(gap.gap),1.5);
  await academic(id(),{...refs,case_revision:(await state()).revision,operation:"REVIEW",assessment_id:next,assessment_revision:1,source:"PARENT",
    occurred_at:"2024-11-03T12:00:00Z",summary:"Fictional observed effort",next_steps:"Schedule support",next_review_on:"2024-12-15",task_due_at:null});
  j.confirmOutcome=async()=>{
    await submit(advisor,{kind:"EVALUATE",...notes,goalId:goal,goalRevision:1,assessmentId:next,assessmentRevision:1,measureRevision:1,
      effectiveOn:"2024-12-15",conclusion:"NOT_ACHIEVED"});
    await run("select save_student_success_outcome($1,null,$2,$3)",[id(),{case_id:caseId,goal_id:goal,outcome_type:"LANGUAGE",
      result:"OBSERVED",occurred_on:"2024-12-16",title:"Fictional participation",summary:null,owner_id:advisor.id},id()]);
  };
  const brief=async(actor)=> (await command(actor,"select student_service_brief($1) b",[caseId])).b;
  const evaluate=async(actor,kind,patch,changes={})=>{
    const b=await brief(actor);
    return submit(actor,{kind,...notes,token:b.token,decisions:{...Object.fromEntries(b.work.map(x=>[x.kind+":"+x.id,"KEEP"])),...changes},...patch});
  };
  await finance.get(service+"?resource=brief&caseId="+caseId,[403,404]);
  const management=await j.staff.manager.get("/api/management/overview");
  assert.equal(management.permissions.delivery,true);
  const scope=await command(j.staff.manager,"select contact_record_access($1,false) visible",[j.person]);
  assert.equal(scope.visible,false);
  log("G manager dashboard access without assigned family access",{visible:scope.visible});
  log("D historical correction, independent scale, task, feedback, interventions, measured gap",{goal,caseId,gap:gap.gap,assessment:next});
  Object.assign(j,{openCase,caseId,goal,baseline,next,complete,submit,state,notes,evaluate,brief,check});
};
