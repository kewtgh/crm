/* eslint-disable @typescript-eslint/no-require-imports */
const assert=require("node:assert/strict");
const {analyzeJourney}=require("./qa-student-ai.cjs");
const {publishJourney}=require("./qa-student-reports.cjs");
module.exports=async function family(j){
  const {student,base,staff:{sales,review:owner},log,client,one}=j;
  const {page,context,json}=owner;
  const {fixtureServer,configure,routes}=await import("./student-ai-fixture.mjs");
  const fixture=await fixtureServer();
  try{
    const send=v=>owner.post("/api/admin/ai",v);
    const api="/api/ai-assist";
    const settings=await configure(send);
    const permission=(version,grant)=>send({kind:"permission",studentId:student,providerId:settings.provider,providerVersion:1,version,settings:grant});
    await permission(0,settings.grant);
    const mutateAs=tab=>async(locator,path,method="POST")=>{
      const [response]=await Promise.all([tab.waitForResponse(r=>r.url()===base+path&&r.request().method()===method),locator.click()]);
      const body=await response.json();
      assert.ok(response.ok(),method+" "+path+" "+response.status()+" "+(body.code??body.error?.code??""));
      return body;
    };
    const common={page,mutate:mutateAs(page),navigate:url=>page.goto(base+url),capture:label=>j.capture(page,label),
      context,json,api,client,student,owner};
    await analyzeJourney({...common,s:j,currentPage:()=>page,drawer:()=>page.getByRole("dialog").last()});
    log("H six browser routes, evidence link and human-edited service task",{attempts:fixture.hits.length});
    await j.confirmOutcome();
    log("D independently evaluated unmet goal and actual participation");
    const task=await one("select id from crm_tasks where created_by=$1 and title_en=$2",[owner.id,"Fictional AI review"]);
    await j.evaluate(owner,"ASSIGN",{recipientId:sales.id,changeCaseOwner:true},{["TASK:"+task.id]:"REASSIGN"});
    assert.equal((await j.state()).owner_id,sales.id);
    assert.equal((await one("select owner_id from crm_tasks where id=$1",[task.id])).owner_id,sales.id);
    await j.evaluate(owner,"TRANSITION",{conclusion:"COMPLETED",reviewOn:null});
    assert.equal((await j.state()).status,"COMPLETED");
    assert.equal((await j.brief(owner)).goals[0].evaluation,"NOT_ACHIEVED");
    log("D/G selective reassignment and closure with an unmet goal");
    const route="student.report.draft";
    await send({kind:"route",route,version:0,settings:settings.settings});
    const available=await owner.get(api+"?view=available&studentId="+student);
    assert.ok(!available.routes.includes(route));
    await permission(1,{...settings.grant,routes:[...routes,route],reportApproval:"FICT-REPORT"});
    const record=await publishJourney({...common,browser:j.browser,contexts:j.contexts,base,endpoint:"/api/student-reports",
      recipient:j.parent,recipientName:"Example guardian",workspace:j.ws,report:j.report,output:j.output,
      reviewer:{page:sales.page,mutate:mutateAs(sales.page)}});
    assert.doesNotMatch(JSON.stringify(fixture.hits),/Example guardian|Example learner|Registrar correction|Fictional tutoring|[0-9a-f]{8}-[0-9a-f]{4}-/);
    const usage=await one("select count(distinct route_key)::int routes,count(*)::int calls from ai_platform_runs where actor_id=$1",[owner.id]);
    assert.equal(usage.routes,7);
    const ledger=await one(`select count(*)::int n,sum(cost_micros)::int estimate,sum(reserved_micros)::int reserved
      from ai_provider_attempts where provider_id=$1 and state='ESTIMATED' and settled_at is not null
      and usage->>'input'='260' and usage->>'output'='65'`,[settings.provider]);
    assert.equal(ledger.n,fixture.hits.length);
    assert.equal(ledger.n,usage.calls);
    assert.equal(ledger.estimate,325*ledger.n);
    assert.ok(ledger.reserved>=ledger.estimate);
    const actions=await owner.get("/api/action-center?resource=students&origins=TASK&student="+student);
    assert.equal(actions.items.filter(x=>x.source_id===record.feedbackTask).length,1);
    assert.equal((await one("select source_id from student_action_task_sources where task_id=$1 and origin='REPORT'",[record.feedbackTask])).source_id,record.reportId);
    log("D/G/H/I independently approved bilingual report, guardian device, feedback task, inquiry and revocation",{...record,usage,ledger});
    const published=()=>one("select document,status,version,reviewer_id from student_reports where id=$1",[record.reportId]);
    const history=await published();
    assert.equal(history.reviewer_id,sales.id);
    assert.equal(history.status,"PUBLISHED");
    Object.assign(j,record,{published,history});
  }finally{fixture.close();}
};
