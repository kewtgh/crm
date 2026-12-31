// Synthetic education and reporting authority. Requires a new isolated test database.
import {randomUUID as id} from 'node:crypto';
import assert from 'node:assert/strict';

export async function seedEconomics({db:client,ws,owner,reviewer,staff,journey}){
 const {today}= (await client.query("select (clock_timestamp() at time zone business_timezone)::date::text today from workspaces where id=$1",[ws])).rows[0];
 const d=relativeBusinessDate(today);
 console.log("Business day and synthetic periods",today,d("2025-12-29"),d("2026-07-01"),d("2026-12-31"));
 const channel=await seedChannel(client,ws,d,journey);
 const uuid=id,maker=owner.authorization.userId,checker=reviewer.authorization.userId;
 const auditor=await staff('ADMIN'),observer=await staff('ADMIN');
 const [verifier,verifier2,poster,poster2]=[(await staff('ADMIN')).authorization.userId,(await staff('ADMIN')).authorization.userId,(await staff('ADMIN')).authorization.userId,(await staff('ADMIN')).authorization.userId];
 async function revenue(label){
  const entity=id();
  const context = async (user = maker, workspace = ws, aal = "aal2", role = "crm_app", connection = client) => {
    await connection.query("reset role");
    await connection.query("select set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false),set_config('app.aal',$3,false)", [user, workspace, aal]);
    if (role) await connection.query(`set role ${role}`);
  };
  const one = async (sql, args = [], connection = client) => (await connection.query(sql, args)).rows[0];
  const foundation = async (command, target, data = {}, rev = null, key = uuid()) => (await one("select public.revenue_foundation_command($1,$2,$3,$4,$5,$6) x", [entity, command, target, rev, data, key])).x;
  const approve = async row => { await context(checker); await client.query("select public.decide_revenue_approval($1,$2,'APPROVED','Example review',$3)", [row.approval_reference, row.revision, uuid()]); await context(); };
  const att = async (command, target, data = {}, rev = null, key = uuid(), connection = client, ent = entity) => (await one("select public.revenue_attestation_command($1,$2,$3,$4,$5,$6) x", [ent, command, target, rev, data, key], connection)).x;
  await context(maker, ws, "aal2", null);
  const tz = (await one("select business_timezone from public.workspaces where id=$1", [ws])).business_timezone;
  const profile = (await one("select public.provision_revenue_profile($1,$2,$3,$4,$5) x", [entity, maker, checker, { legal_name: "Example Entity "+label+"", accounting_framework: "Example Framework", business_timezone: tz, allowed_currencies: ["USD", "CNY", "JPY"], cutoff_reference: "EX-CUTOFF", correction_reference: "EX-CORRECTION", retention_reference: "EX-RETENTION", authority_reference: "EX-ONBOARDING" }, uuid()])).x;

  await context();
  const activation=await foundation("PROFILE_SUBMIT",profile.id,{},1);
  await approve(activation);

  for (const user of [verifier, verifier2, maker]) {
    const a = await foundation("AUTHORITY_ASSIGN", uuid(), { user_id: user, authority: "EVIDENCE_VERIFIER", effective_from: "2020-01-01T00:00:00Z", reference: "EX-EVIDENCE-AUTHORITY" });
    await approve(a);
  }
  await foundation("PERIOD_CREATE", uuid(), { period_key: "EX-2026-H1", start_on: d("2025-12-29"), end_on: d("2026-06-30") });
  await foundation("PERIOD_CREATE", uuid(), { period_key: "EX-2026-H2", start_on: d("2026-07-01"), end_on: d("2026-12-31") });
  const fromQuote=journey&&label==="A";
  const org = fromQuote?journey.org:uuid(), product = channel.product;
  if(!fromQuote)await client.query("insert into public.organizations(id,workspace_id,name_zh,name_en,owner_id,created_by) values($1,$2,'示例机构'||$4,'Example Organization '||$4,$3,$3)", [org, ws, maker,label]);
  const contract=fromQuote?journey.contract:(await client.query(`select * from public.create_buyer_contract($1,$2,null,$3,'${d("2026-01-01")}','${d("2026-12-31")}','CNY',900000)`,["EX-"+label,org,product])).rows[0];
  await client.query('select * from public.link_contract_enrollment($1,$2,$3,$4)',[uuid(),contract.id,channel.en.id,uuid()]);
  const cv = await one("select id,version,snapshot from public.contract_versions where contract_id=$1 order by version desc limit 1", [contract.id]);
  await foundation("CONTRACT_ACCEPT", cv.id, { reference: "EX-ACCEPTANCE",quote_version_id:cv.snapshot.source_quote_version_id }, cv.version);
  const activity = async (day = d("2026-01-31"), organization = org) => {
    return (await one("select (public.record_customer_activity($1,null,null,'MEETING',($2::date+time '12:00') at time zone $3,'示例交付','Example delivery','确认交付','Confirm delivery')).id", [organization, day, tz])).id;
  };
  const a = await activity(), a2 = await activity();
  async function service(key, strategy = "POINT_IN_TIME_ON_APPROVED_EVIDENCE", units = [{ key: "DELIVERABLE", units: "1" }], sources = [a, a2], configure = true, domain = "CRM_ACTIVITY", options = {}) {
    const p = await foundation("POLICY_CREATE", uuid(), { policy_key: `EX_${key}`, recognition_strategy: strategy, amount_strategy: options.amountStrategy || "ACCEPTED_SERVICE_CONSIDERATION", presentation: options.agent ? "NET" : "GROSS", fulfillment_rule_reference: "EX-EXPLICIT-EVIDENCE", refund_correction_reference: "EX-REFUND", currency: options.currency || "USD", effective_from: "2020-01-01" });
    await one("select public.revenue_set_correction_rule($1,$2,1,$3,$4) x",[entity,p.id,{method: options.blockCorrections ? "BLOCKED" : "REVISED_ENTITLEMENT",allow_prior_period: !!options.priorPeriod,reference:"EX-CORRECTION-RULE"},uuid()]);
    await approve(await foundation("POLICY_SUBMIT", p.id, {}, 2));
    const s = await foundation("SERVICE_CREATE", uuid(), { contract_id: options.contract?.id || contract.id, contract_version_id: options.cv?.id || cv.id, stable_service_key: options.stableKey || key, supersedes_service_id: options.supersedes, product_id: product, accepted_amount: options.accepted || "842.60", accepted_quantity: "1", currency: options.currency || "USD", source_quote_line_reference: options.quoteLine, accepted_price_source: options.quoteLine ? "QUOTE_VERSION" : "CONTRACT_VERSION", accepted_price_reference: "EX-ACCEPTED", service_classification: "OWN_SERVICE", description_snapshot: "Example evidence service" });
    const b = await foundation("BINDING_CREATE", uuid(), { specified_service_id: s.id, policy_version_id: p.id, principal_agent_role: options.agent ? "AGENT" : "PRINCIPAL", presentation: options.agent ? "NET" : "GROSS", assessment_basis_reference: "EX-ASSESSMENT", assessment_sources: ["EX-V1"], amount: options.amount || options.accepted || "842.60", agent_fee: options.agent ? options.amount : undefined, allocation_decision_reference: options.allocation, recognition_unit_schedule: units });
    let rev = 1;
    if (configure) {
      const requirements = Object.fromEntries(units.map(u => [u.key, { source_domain: domain, source_ids: sources, evidence_type: strategy === "OVER_TIME_BY_VERIFIED_UNITS" ? "COVERAGE" : "DELIVERABLE", condition: domain === "CRM_ACTIVITY" ? "MEETING" : "COMPLETED", date_basis: domain === "CRM_ACTIVITY" ? "OCCURRED_ON" : "COMPLETED_ON" }]));
      rev = (await one("select public.revenue_set_fulfillment_requirements($1,$2,1,$3,$4) x", [entity, b.id, requirements, uuid()])).x.revision;
    }
    await approve(await foundation("BINDING_SUBMIT", b.id, {}, rev));
    return { s, b, p };
  }
  // The preparer and reviewers have explicit designations independent of role.

  for (const [user, authority] of [...(label==="A"?[[observer.authorization.userId,"RECOGNITION_REVIEWER"]]:[]),[auditor.authorization.userId,"POLICY_APPROVER"],[auditor.authorization.userId,"RECOGNITION_REVIEWER"],[maker,"RECOGNITION_PREPARER"],[maker,"RECOGNITION_REVIEWER"],[verifier,"RECOGNITION_REVIEWER"],[verifier2,"RECOGNITION_REVIEWER"],[poster,"POSTING_AUTHORITY"],[poster2,"POSTING_AUTHORITY"],[maker,"POSTING_AUTHORITY"],[verifier,"POSTING_AUTHORITY"]]) {
    const assigned = await foundation("AUTHORITY_ASSIGN",uuid(),{user_id:user,authority,effective_from:"2020-01-01T00:00:00Z",reference:"EX-RECOGNITION-AUTHORITY"});
    await approve(assigned);
  }
  const candidate = async(command,target=null,data={},rev=null,key=uuid(),connection=client,ent=entity)=>(await one("select public.revenue_candidate_command($1,$2,$3,$4,$5,$6) x",[ent,command,target,rev,data,key],connection)).x;
  const evaluate = (x,unit="DELIVERABLE",connection=client,key=uuid())=>candidate("EVALUATE",null,{specified_service_id:x.s.id,binding_id:x.b.id,recognition_unit_key:unit},null,key,connection);
  const submit = c=>candidate("SUBMIT",c.id,{},c.revision);
  const review = (c,connection=client,key=uuid())=>candidate("APPROVE",c.id,{reference:"EX-REVIEW"},c.revision,key,connection);
  const evidence = async(x,{unit="DELIVERABLE",source=a,day=d("2026-01-31"),units="1",from,to}={})=>{
    await context();
    const draft = await att("CREATE",uuid(),{specified_service_id:x.s.id,binding_id:x.b.id,recognition_unit_key:unit,evidence_type:from?"COVERAGE":"DELIVERABLE",source_domain:"CRM_ACTIVITY",source_id:source,business_date:day,verified_units:units,coverage_from:from,coverage_to:to});
    const submitted = await att("SUBMIT",draft.id,{},draft.revision);
    await context(verifier); const accepted = await att("ACCEPT",draft.id,{reference:"EX-EVIDENCE"},submitted.revision); await context(); return accepted;
  };
  const approved = async c => { await context();const pending=await submit(c);await context(verifier);const result=await review(pending);await context();assert.equal(result.status,"APPROVED");return result; };
  const post = async(c,key=uuid(),connection=client,ent=entity,reference="EX-POST")=>(await one("select public.revenue_post_candidate($1,$2,$3,$4,$5) x",[ent,c.id,c.revision,reference,key],connection)).x;

  async function recognize(key,day,accepted) {
    await context();
    const source=await activity(day);
    const x=await service(key,undefined,undefined,[source],true,undefined,{currency:"CNY",accepted,quoteLine:fromQuote?"LINE_1":undefined});
    await evidence(x,{source,day});
    const ready=await approved(await evaluate(x));
    await context(poster);
    const fact=await post(ready);
    await context();
    return fact;
  }
  await recognize("DIRECT",d("2026-11-01"),label==="A"?"100000.00":"80000.00");
  await recognize("PRIOR",d("2026-04-01"),"50000.00");
  await client.query("reset role");
  const configure=async(revision,action,override={})=>{
   const params=[ws,entity,revision,action,"EX-ONLY-"+revision,"EX-APPROVAL-"+revision,maker,checker,d("2026-01-01"),d("2027-12-31"),uuid(),false];
   Object.assign(params,override);
   const invoke=()=>one("select public.configure_economic_mandate($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) result",params);
   const count=async()=>(await one("select count(*) n from economic_authorizations")).n;
   const n=await count();
   assert.ok((await invoke()).result.dryRun);assert.equal(await count(),n);
   await context();await assert.rejects(invoke(),/permission denied/);await client.query("reset role");
   params[11]=true;
   assert.equal((await invoke()).result.revision,revision+1);assert.ok((await invoke()).result.replayed);
  };
  for(const bad of [{0:uuid()},{1:uuid()},{4:""},{7:maker},{9:d("2025-12-29")}])
   await assert.rejects(configure(0,"ACTIVATE",bad),/MANDATE_INVALID/);
  assert.equal((await one("select count(*)::int n from economic_mandates where entity_id=$1",[entity])).n,0);
  if(label==="A"){
   const invoke=async (cmd,actor=owner)=>{
    await context(actor.authorization.userId);
    try{return (await one("select public.economic_policy_request($1,$2) result",[{entity,...cmd},actor.id])).result;}
    finally{await client.query("reset role");}
   };
   const payload={operation:"ACTIVATE",revision:0,instrument:"EX-ONLY-0",approval:"EX-APPROVAL-0",starts:d("2026-01-01"),expires:d("2027-12-31"),reviewer:checker,requestKey:id()};
   await assert.rejects(invoke({...payload,op:"PREVIEW",reviewer:maker}));
   await assert.rejects(invoke({...payload,op:"SUBMIT"},auditor));
   assert.equal((await invoke({...payload,op:"PREVIEW"})).dryRun,true);
   assert.equal((await invoke({op:"READ"})).revision,0);
   const request=await invoke({...payload,op:"SUBMIT"});
   assert.ok((await invoke({...payload,op:"SUBMIT"})).replayed);
   assert.equal((await invoke({op:"READ"},reviewer)).active,false);
   const accept={op:"APPROVE",revision:0,id:request.id,requestKey:id()};
   await assert.rejects(invoke(accept));await assert.rejects(invoke(accept,auditor));
   await invoke(accept,reviewer);assert.ok((await invoke(accept,reviewer)).replayed);
   assert.ok((await invoke({op:"READ"})).active);
   console.log("PASS mandate preview, independent session, reviewer identity, receipt and activation");
  }else await configure(0,"ACTIVATE");
  await assert.rejects(configure(1,"ACTIVATE"),/MANDATE_CONFLICT/);
  async function revise(x,amount,day="2026-01-31") {
    await context(verifier);await att("WITHDRAW",x.e.id,{reference:"EX-REVISED-BASIS"},x.e.revision);await context();
    const source=await activity(day);
    const b=await foundation("BINDING_CREATE",uuid(),{specified_service_id:x.s.id,policy_version_id:x.p.id,predecessor_id:x.b.id,principal_agent_role:"PRINCIPAL",presentation:"GROSS",assessment_basis_reference:"EX-REASSESSMENT",assessment_sources:["EX-V2"],amount,allocation_decision_reference:"EX-APPROVED-ALLOCATION",recognition_unit_schedule:[{key:"DELIVERABLE",units:"1"}]});
    const v=(await one("select public.revenue_set_fulfillment_requirements($1,$2,1,$3,$4) x",[entity,b.id,{DELIVERABLE:{source_domain:"CRM_ACTIVITY",source_ids:[source],evidence_type:"DELIVERABLE",condition:"MEETING",date_basis:"OCCURRED_ON"}},uuid()])).x;
    await approve(await foundation("BINDING_SUBMIT",b.id,{},v.revision));
    x.b=b;x.e=await evidence(x,{source,day});x.c=await approved(await evaluate(x));return x.c;
  }
  async function signedPeriods(){
   await context();
   const day=d("2026-07-10"),src=await activity(day);
   const x=await service("SIGNED",undefined,undefined,[src],true,undefined,{accepted:"200.00",amount:"100.00",currency:"CNY",
    amountStrategy:"APPROVED_ALLOCATED_CONSIDERATION",allocation:"EX-ALLOCATION",priorPeriod:true});
   x.e=await evidence(x,{source:src,day});
   const original=await approved(await evaluate(x));
   await context(poster);const fact=await post(original);
   for(const [date,value] of [["2026-09-15","40.00"],["2026-10-15","20.00"]]){
    await revise(x,value,d(date));
    const correction=await approved((await one("select public.revenue_evaluate_correction($1,$2,$3) x",[entity,{
     original_fact_id:fact.id,revised_candidate_id:x.c.id,candidate_kind:"REPLACEMENT",correction_intent_key:uuid(),reason_reference:"EX-REVISED"},uuid()])).x);
    await context(poster);await post(correction);
   }
   await recognize("OFFSET",d("2026-09-15"),"60.00");
   await client.query("reset role");
  }
  async function mixed(target){
   await context();
   const version=await one("select id,version,snapshot from contract_versions where contract_id=$1 order by version desc limit 1",[target.id]);
   await foundation("CONTRACT_ACCEPT",version.id,{reference:"EX-CHECK",quote_version_id:version.snapshot.source_quote_version_id},version.version);
   const day=d("2026-12-01"),src=await activity(day);
   const x=await service("MIXED",undefined,undefined,[src],true,undefined,{accepted:"200.00",currency:"CNY",contract:target,cv:version,quoteLine:"LINE_1"});
   await evidence(x,{source:src,day});
   const ready=await approved(await evaluate(x));await context(poster);await post(ready);
   await client.query("reset role");
  }
  return {entity,contract,recognize,configure,signedPeriods,mixed};
 }
 const entities=[await revenue("A"),await revenue("B")];
 return {...channel,entities,auditor,observer,d};
}

async function seedChannel(client,ws,d,journey){const randomUUID=id;
  const otherWs=randomUUID(),admin=randomUUID(),sales=randomUUID(),stranger=randomUUID();
  await client.query("insert into app_auth.accounts(id,email,username) values($1,'enrollment-admin@example.test','enrollment-admin'),($2,'enrollment-sales@example.test','enrollment-sales'),($3,'enrollment-stranger@example.test','enrollment-stranger')",[admin,sales,stranger]);
  await client.query("insert into public.workspaces(id,slug,name) values($1,'enrollment-other','Other')",[otherWs]);
  await client.query("insert into public.workspace_memberships(workspace_id,user_id,role) values($1,$2,'ADMIN'),($1,$3,'SALES_SPECIALIST'),($4,$5,'ADMIN')",[ws,admin,sales,otherWs,stranger]);
  const context=async(user=admin,workspace=ws,connection=client)=>{await connection.query("reset role");await connection.query("select set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false),set_config('app.aal','aal2',false)",[user,workspace]);await connection.query("set role crm_app");};
  const contact=async(workspace,owner,name)=>(await client.query("insert into public.contacts(workspace_id,name_zh,name_en,owner_id,created_by,email) values($1,$3,$3,$2,$2,$4) returning id",[workspace,owner,name,`${name}@example.test`])).rows[0].id;
  const person=await contact(ws,sales,"student-a"),person2=await contact(ws,admin,"student-b"),foreignPerson=await contact(otherWs,stranger,"foreign-student");
  const household=(await client.query("insert into public.households(workspace_id,name_zh,name_en,created_by) values($1,'家庭','Family',$2) returning id",[ws,admin])).rows[0].id;
  const student=(await client.query("insert into public.students(workspace_id,person_id,household_id,owner_id,created_by) values($1,$2,$3,$4,$4) returning id",[ws,person,household,admin])).rows[0].id;
  const student2=(await client.query("insert into public.students(workspace_id,person_id,owner_id,created_by) values($1,$2,$3,$3) returning id",[ws,person2,admin])).rows[0].id;
  await client.query("insert into public.students(workspace_id,person_id,owner_id,created_by,student_number) values($1,$2,$3,$3,'FOREIGN-NUMBER')",[otherWs,foreignPerson,stranger]);
  const product=async(workspace,code)=>(await client.query("insert into public.products(workspace_id,code,name_zh,name_en,billing_unit,duration_zh,duration_en) values($1,$2::text,$2::text,$2::text,'PROJECT','一年','Year') returning id",[workspace,code])).rows[0].id;
  const p=journey?.product??await product(ws,"ENROLLMENT-PRODUCT"),foreignProduct=await product(otherWs,"FOREIGN-PRODUCT");
  const cohort=async(workspace,prod,code,status="RECRUITING")=>(await client.query("insert into public.product_cohorts(workspace_id,product_id,code,name_zh,name_en,status,capacity,target_enrollment) values($1,$2,$3::text,$3::text,$3::text,$4,0,0) returning id",[workspace,prod,code,status])).rows[0].id;
  const co=journey?.cohort??await cohort(ws,p,"FALL-2027"),co2=await cohort(ws,p,"FALL-2028");await cohort(otherWs,foreignProduct,"FOREIGN-COHORT");
  const org=async(workspace,owner,name)=>(await client.query("insert into public.organizations(workspace_id,name_zh,name_en,owner_id,created_by) values($1,$3,$3,$2,$2) returning id",[workspace,owner,name])).rows[0].id;
  const school=await org(ws,admin,"school");
 await context();
 const scalar=async(sql,args=[])=>(await client.query(sql,args)).rows[0];
 const data={student_id:student,cohort_id:co,household_id:household,opportunity_id:null,status:'INTERESTED',owner_id:admin,sales_owner_id:null,enrolled_at:null,completed_at:null,withdrawn_at:null,withdrawal_reason:''};
 const save=async(input=data,id=randomUUID(),rev=null,key=randomUUID())=>(await client.query('select * from public.save_student_enrollment($1,$2,$3,$4)',[id,rev,input,key])).rows[0];
 const en=await save(),en2=await save({...data,student_id:student2});
 const attribution=async(e,type='PRIMARY',organization=school)=>(await client.query('select public.save_enrollment_attribution($1,$2,$3) item',[randomUUID(),{enrollment_id:e,attribution_type:type,source_organization_id:organization,source_contact_id:null,source_event_id:null,source_campaign_id:null,source_referral_id:null,note:''},randomUUID()])).rows[0].item;
 await attribution(en.id);await attribution(en2.id);
 // Same student, different participation. An entry milestone and a completion
 // are independently confirmed and have no per-student financial allocation.
 const extra=await save({...data,cohort_id:co2});
 const active=await save({...data,cohort_id:co2,status:"ACTIVE",enrolled_at:d("2026-02-02")+"T00:00:00Z"},extra.id,1);
 const parent={enrollment_id:extra.id,owner_id:admin},application=id();
 await client.query("select public.save_student_application($1,null,$2,$3,'')",[application,{...parent,target_organization_id:school,external_application_id:null,
  deadline_on:d("2027-01-20"),status:"DRAFT",decision:null,submitted_at:null,decision_at:null,withdrawn_at:null},id()]);
 await client.query("select public.save_student_progress($1,null,$2,$3,true,false)",[id(),id(),{...parent,application_id:application,kind:"MATRICULATION",
  status:"CONFIRMED",actual_on:d("2026-03-01"),confirmation_reference:"Fictional register"}]);
 await save({...data,cohort_id:co2,status:"COMPLETED",enrolled_at:d("2026-02-02")+"T00:00:00Z",completed_at:d("2026-05-01")+"T00:00:00Z"},extra.id,active.revision);
 assert.deepEqual(await scalar("select count(*)::int entries,count(distinct student_id)::int students,count(*) filter(where status='COMPLETED')::int finished from student_enrollments where workspace_id=$1 and cohort_id in ($2,$3)",[ws,co,co2]),{entries:3,students:2,finished:1});
 assert.equal((await scalar("select count(*)::int total from student_progress_records where enrollment_id=$1 and kind='MATRICULATION' and status='CONFIRMED'",[extra.id])).total,1);
 const fixed={scope_type:'PRODUCT',product_id:p,cohort_id:null,attribution_type:'PRIMARY',basis_type:'FIXED_PER_ENROLLMENT',fixed_amount:'5000.00',fixed_currency:'CNY',rate_bps:null,earning_event:'ENROLLMENT_ACTIVE'};
 const percent={...fixed,basis_type:'PERCENT_OF_NET_COLLECTED',fixed_amount:null,fixed_currency:null,rate_bps:1000,earning_event:null};
 const aid=randomUUID(),vid=randomUUID(),terms={organization_id:school,agreement_code:'CHANNEL-1',name_zh:'渠道协议',name_en:'Channel agreement',effective_from:d("2026-01-01"),effective_to:d("2027-12-31"),signed_on:null,reference_number:null,notes:'Human terms',rules:[fixed,percent]};
 const agreement=async(a=aid,v=vid,rev=null,body=terms,key=randomUUID())=>(await client.query('select public.save_channel_agreement($1,$2,$3,$4,$5) item',[a,v,rev,body,key])).rows[0].item;
 const version=await agreement();assert.equal(version.version,1);
 const change=async(v,rev,status='ACTIVE',key=randomUUID())=>(await client.query('select public.change_channel_agreement_status($1,$2,$3,\'Confirmed terms\',$4) item',[v,rev,status,key])).rows[0].item;
 const activateKey=randomUUID();await change(vid,1,'ACTIVE',activateKey);await change(vid,1,'ACTIVE',activateKey);
 const rules=(await client.query('select * from public.channel_commission_rules where agreement_version_id=$1',[vid])).rows,fr=rules.find(r=>r.basis_type==='FIXED_PER_ENROLLMENT'),pr=rules.find(r=>r.basis_type==='PERCENT_OF_NET_COLLECTED');
 await save({...data,status:'ACTIVE',enrolled_at:d("2026-10-01")+"T00:00:00Z"},en.id,1);assert.equal((await scalar("select count(*)::int n from public.commission_accruals where rule_id=$1 and enrollment_id=$2",[fr.id,en.id])).n,1);
 const contract=async(currency='CNY')=>(await client.query(`select * from public.create_buyer_contract($1,null,$2,$3,'${d("2026-01-01")}','${d("2028-01-01")}',$4,100000)`,['COMM-'+randomUUID(),household,p,currency])).rows[0];
 const link=async(c,e)=>(await client.query('select * from public.link_contract_enrollment($1,$2,$3,$4)',[randomUUID(),c,e,randomUUID()])).rows[0];
 const receipt=async(c,amount=100000,currency='CNY')=>{const schedule=(await client.query('select * from public.save_receivable_schedule($1,$2)',[c,JSON.stringify([{dueDate:d("2026-01-01"),amount:100000}])])).rows[0];return(await client.query('select * from public.record_payment($1,$2,$3,$4,$5,now())',[c,schedule.id,amount,currency,'COMM-RECEIPT-'+randomUUID()])).rows[0];};
 const exclusive=await contract();await link(exclusive.id,en.id);const payment=await receipt(exclusive.id);
 const earned=(await scalar("select * from public.commission_accruals where rule_id=$1 and source_type='PAYMENT' and source_id=$2",[pr.id,payment.id]));assert.equal(earned.basis_amount,'100000.00');assert.equal(earned.commission_amount,'10000.00');
 const checkCostProjection=true;
 const projected=async ids=>(await scalar("select sum(commission_amount)::text net from public.cost_commissions where id=any($1::uuid[]) and cohort_id=(select cohort_id from student_enrollments where id=$2)",[ids,en.id])).net;
 if(checkCostProjection)assert.equal(await projected([earned.id]),'10000.00');
 const settlementData={organization_id:school,currency:'CNY',period_start:null,period_end:null,reference_number:'SET-1',notes:'',accrual_ids:[earned.id]};
 const settle=async(id=randomUUID(),rev=null,body=settlementData,key=randomUUID(),connection=client)=>(await connection.query('select public.save_commission_settlement($1,$2,$3,$4) item',[id,rev,body,key])).rows[0].item;
 const settlement=await settle();
 const transition=async(id,rev,status,reference='External receipt',reason='Manual confirmation',key=randomUUID())=>(await client.query('select public.change_commission_settlement_status($1,$2,$3,$4,$5,$6) item',[id,rev,status,reference,reason,key])).rows[0].item;
 await transition(settlement.id,1,'APPROVED');await assert.rejects(settle(settlement.id,2,{...settlementData,accrual_ids:[]}),/commission_settlement_immutable/);await transition(settlement.id,2,'PAID');
 if(checkCostProjection)assert.equal(await projected([earned.id]),'10000.00');
 const fixedId=(await scalar("select id from commission_accruals where rule_id=$1 and enrollment_id=$2",[fr.id,en.id])).id;
 await client.query('reset role');
 return {product:p,cohort:co,otherCohort:co2,household,en,en2,earned:earned.id,fixed:fixedId,refund:async()=>{
 await context();
 const refund=(await client.query("select * from public.request_refund($1,20000,'Real refund')",[payment.id])).rows[0];await client.query('reset role');await client.query("update public.refunds set status='APPROVED' where id=$1",[refund.id]);await context();await client.query("select * from public.complete_refund($1,'Refund receipt')",[refund.id]);
 const reversal=await scalar("select * from public.commission_accruals where source_type='REFUND' and source_id=$1",[refund.id]);assert.equal(reversal.commission_amount,'-2000.00');assert.equal(reversal.reverses_accrual_id,earned.id);
await client.query("reset role");
return reversal;}};
}

export async function costFixture({owner,seed}){
 const {writeCost}=await import('../lib/product-cost-repository.ts');
 const {product,cohort,entities,auditor,d}=seed;
 async function provision(entity,label){
  const act=(actor,c)=>writeCost(actor,{entity,reason:"Example evidence",requestKey:id(),...c});
  const category=(await act(owner,{op:"category",title:"Delivery"})).id;
  const confirm=r=>act(auditor,{op:"confirm",...r});
  const post=async c=>confirm(await act(owner,{op:"submit",...await act(owner,c)}));
  const dates={starts:d("2026-11-01"),ends:d("2026-11-30")};
  const scope={...dates,occurred:d("2026-11-20"),basis:'Delivery voucher',origin:'External',line:'1',product,cohort,op:"create"};
  const cost={...scope,title:"Materials",category,kind:"COST",currency:"CNY",document:"Materials-"+label};
  if(label==="A"){
   const hours=seed.hours??await post({...scope,kind:"USAGE",title:"Tutorials",resource:"Tutor",document:"Session",quantity:"8",unit:"HOUR"});
   await post({...cost,...(seed.hours?{plan:seed.plan,starts:scope.occurred,ends:scope.occurred}:{}),title:"Instruction",usage:hours.id,document:"Instruction",rate:"120.50",rateFrom:dates.starts,rateTo:dates.ends,rateBasis:"Verified rate"});
  }
  const current=await post({...cost,amount:label==="A"?"59036":"50000",cohort:undefined});
  const prior=await post({...cost,starts:d("2026-04-01"),ends:d("2026-04-30"),occurred:d("2026-04-01"),document:"Prior-"+label,amount:label==="A"?"50000":"51000"});
  await post({...cost,document:"Other-"+label,amount:"625",currency:"USD",cohort:undefined});
  const check=(input={})=>act(auditor,{op:"review",title:"Verified occurrence",basis:"All non-commission sources",starts:d("2026-07-01"),ends:d("2026-12-31"),
    currency:"CNY",product,expected:"All vouchers",checked:"Delivery register",limitations:"Commission separate",conclusion:"SCOPED",...input});
  await check();await check({starts:d("2025-12-29"),ends:d("2026-06-30")});
  return {act,check,prior,current,confirm,post,cost,scope};
 }
 const a=await provision(entities[0].entity,"A"),b=await provision(entities[1].entity,"B");
 return {a,b};
}

// A fixed scenario expressed as day offsets from the actual workspace business date.
// Both windows are 184 days, including leap years. Never alter production clocks.
export function relativeBusinessDate(today){
 const offset=Date.parse(today)-Date.parse("2026-12-31");
 return label=>new Date(Date.parse(label)+offset).toISOString().slice(0,10);
}
