import assert from "node:assert/strict";
import {randomBytes,randomUUID} from "node:crypto";
import {spawnSync} from "node:child_process";
import pg from "pg";
import {pathToFileURL} from "node:url";
export async function runChannelAnalyticsIntegration(managementCheck){
// Disposable local DB only; never loads .env.local or existing application credentials.
const container=`lumina-crm-channel-analytics-it-${randomBytes(5).toString("hex")}`,deadline=Date.now()+50_000,password=randomBytes(32).toString("hex");
const image=process.env.CHANNEL_ANALYTICS_TEST_POSTGRES_IMAGE||"postgres:18.7-trixie";
assert.match(image,/^postgres:18\.\d+-(trixie|bookworm)$/);
let client,otherClient;
function run(command,args,env=process.env){const result=spawnSync(command,args,{env,encoding:"utf8",timeout:Math.max(1,Math.min(15_000,deadline-Date.now())),windowsHide:true});if(result.error)throw result.error;if(result.status!==0)throw new Error(`${command} failed: ${result.stderr.trim()}`);return result.stdout.trim();}
try{
  run("docker",["run","--detach","--rm","--pull=never","--name",container,"--label","com.lumina.crm.test=commercial-links","--publish","127.0.0.1::5432","--tmpfs","/var/lib/postgresql:rw,noexec,nosuid,size=768m","--env","POSTGRES_DB=lumina_enrollments_test","--env","POSTGRES_USER=postgres","--env","POSTGRES_PASSWORD",image],{...process.env,POSTGRES_PASSWORD:password});
  const port=run("docker",["inspect","--format","{{(index (index .NetworkSettings.Ports \"5432/tcp\") 0).HostPort}}",container]);assert.match(port,/^\d+$/);
  const connectionString=`postgresql://postgres:${password}@127.0.0.1:${port}/lumina_enrollments_test`;
  for(let attempt=0;attempt<20;attempt++){client=new pg.Client({connectionString,connectionTimeoutMillis:500,statement_timeout:5000});try{await client.connect();break;}catch(error){await client.end().catch(()=>{});client=undefined;if(attempt===19)throw error;await new Promise(resolve=>setTimeout(resolve,200));}}
  const env={...process.env,NODE_ENV:"test",DATABASE_SSL:"false",DATABASE_ADMIN_URL:connectionString,MIGRATION_DATABASE_URL:connectionString};
  for(const role of ["APP","SYSTEM","WORKER","MIGRATOR","BACKUP"])env[`CRM_${role}_DB_PASSWORD`]=randomBytes(32).toString("hex");
  run(process.execPath,["scripts/db-bootstrap.mjs"],env);run(process.execPath,["scripts/db-migrate.mjs"],env);
  const ws="00000000-0000-4000-8000-000000000001",otherWs=randomUUID(),admin=randomUUID(),sales=randomUUID(),stranger=randomUUID();
  await client.query("insert into app_auth.accounts(id,email,username) values($1,'enrollment-admin@example.test','enrollment-admin'),($2,'enrollment-sales@example.test','enrollment-sales'),($3,'enrollment-stranger@example.test','enrollment-stranger')",[admin,sales,stranger]);
  await client.query("insert into public.workspaces(id,slug,name) values($1,'enrollment-other','Other')",[otherWs]);
  await client.query("insert into public.workspace_memberships(workspace_id,user_id,role) values($1,$2,'ADMIN'),($1,$3,'SALES_SPECIALIST'),($4,$5,'ADMIN')",[ws,admin,sales,otherWs,stranger]);
  const context=async(user=admin,workspace=ws,connection=client)=>{await connection.query("reset role");await connection.query("select set_config('app.user_id',$1,false),set_config('app.workspace_id',$2,false),set_config('app.aal','aal2',false)",[user,workspace]);await connection.query("set role crm_app");};
  const contact=async(workspace,owner,name)=>(await client.query("insert into public.contacts(workspace_id,name_zh,name_en,owner_id,created_by,email) values($1,$3,$3,$2,$2,$4) returning id",[workspace,owner,name,`${name}@example.test`])).rows[0].id;
  const person=await contact(ws,admin,"student-a"),person2=await contact(ws,admin,"student-b"),foreignPerson=await contact(otherWs,stranger,"foreign-student");
  const household=(await client.query("insert into public.households(workspace_id,name_zh,name_en,created_by) values($1,'家庭','Family',$2) returning id",[ws,admin])).rows[0].id;
  const student=(await client.query("insert into public.students(workspace_id,person_id,household_id,owner_id,created_by) values($1,$2,$3,$4,$4) returning id",[ws,person,household,admin])).rows[0].id;
  const student2=(await client.query("insert into public.students(workspace_id,person_id,owner_id,created_by) values($1,$2,$3,$3) returning id",[ws,person2,admin])).rows[0].id;
  await client.query("insert into public.students(workspace_id,person_id,owner_id,created_by,student_number) values($1,$2,$3,$3,'FOREIGN-NUMBER')",[otherWs,foreignPerson,stranger]);
  const product=async(workspace,code)=>(await client.query("insert into public.products(workspace_id,code,name_zh,name_en,billing_unit,duration_zh,duration_en) values($1,$2::text,$2::text,$2::text,'PROJECT','一年','Year') returning id",[workspace,code])).rows[0].id;
  const p=await product(ws,"ENROLLMENT-PRODUCT"),foreignProduct=await product(otherWs,"FOREIGN-PRODUCT");
  const cohort=async(workspace,prod,code,status="RECRUITING")=>(await client.query("insert into public.product_cohorts(workspace_id,product_id,code,name_zh,name_en,status,capacity,target_enrollment) values($1,$2,$3::text,$3::text,$3::text,$4,0,0) returning id",[workspace,prod,code,status])).rows[0].id;
  const co=await cohort(ws,p,"FALL-2027"),co2=await cohort(ws,p,"FALL-2028");await cohort(otherWs,foreignProduct,"FOREIGN-COHORT");
  const org=async(workspace,owner,name)=>(await client.query("insert into public.organizations(workspace_id,name_zh,name_en,owner_id,created_by) values($1,$3,$3,$2,$2) returning id",[workspace,owner,name])).rows[0].id;
  const school=await org(ws,admin,"school");
 await context();
 const scalar=async(sql,args=[])=>(await client.query(sql,args)).rows[0];
 const data={student_id:student,cohort_id:co,household_id:household,opportunity_id:null,status:'INTERESTED',owner_id:admin,sales_owner_id:null,enrolled_at:null,completed_at:null,withdrawn_at:null,withdrawal_reason:''};
 const save=async(input=data,id=randomUUID(),rev=null,key=randomUUID())=>(await client.query('select * from public.save_student_enrollment($1,$2,$3,$4)',[id,rev,input,key])).rows[0];
 const en=await save(),en2=await save({...data,student_id:student2});
 const attribution=async(e,type='PRIMARY',organization=school)=>(await client.query('select public.save_enrollment_attribution($1,$2,$3) item',[randomUUID(),{enrollment_id:e,attribution_type:type,source_organization_id:organization,source_contact_id:null,source_event_id:null,source_campaign_id:null,source_referral_id:null,note:''},randomUUID()])).rows[0].item;
 await attribution(en2.id);
 // End-to-end channel operations feeding the report, without implicit transitions.
 const profile={id:school,organization_type:'SCHOOL',roles:['SCHOOL_ENTRY'],partnership_stage:'PROSPECT',primary_contact_id:null,focus_regions:['US'],agreement_expires_on:null,next_action:'Contact principal',commercial_tier:'S',partnership_potential_score:80};
 await client.query("select public.save_education_business('organizations',$1,null,$2)",[school,profile]);
 const lead=(await client.query('select * from public.save_lead($1,null,$2,$3)',[randomUUID(),{subject_type:'SCHOOL',organization_id:school,household_id:null,pool_visibility:'WORKSPACE_PUBLIC',name_zh:'渠道线索',name_en:'Channel prospect',source:'RESEARCH',status:'NEW',qualification_score:0,qualification_note:'',next_action:'Call'},randomUUID()])).rows[0];
 const claimed=(await client.query("select * from public.manage_lead_assignment($1,1,'CLAIM',null,'',$2)",[lead.id,randomUUID()])).rows[0];assert.equal(claimed.status,'NEW');
 await client.query('select * from public.save_lead($1,$2,$3,$4)',[lead.id,claimed.revision,{status:'QUALIFIED',next_action:'Explicitly qualified'},randomUUID()]);
 await client.query("select public.update_channel_partnership_stage($1,1,'RECRUITMENT_ACTIVATED','Human confirmation',$2)",[school,randomUUID()]);
 await client.query('reset role');
 const keyContact=(await client.query("insert into public.contacts(workspace_id,organization_id,name_zh,name_en,owner_id,created_by,decision_role) values($1,$2,'校长','Principal',$3,$3,'DECISION_MAKER') returning id",[ws,school,admin])).rows[0].id;
 const counselor=(await client.query("insert into public.contacts(workspace_id,organization_id,name_zh,name_en,owner_id,created_by,decision_role) values($1,$2,'顾问','Counselor',$3,$3,'INFLUENCER') returning id",[ws,school,sales])).rows[0].id;
 // Contact access is explicit; ADMIN no longer implies access to the counselor.
 await client.query("insert into public.record_collaborators(workspace_id,resource_type,resource_id,user_id,access_level,granted_by) values($1,'CONTACT',$2,$3,'READ',$4)",[ws,counselor,admin,sales]);
 const schoolB=await org(ws,admin,'assist-school'),hiddenSchool=await org(ws,admin,'hidden-school');
 await client.query("insert into public.opportunities(workspace_id,organization_id,product_id,cohort_id,title_zh,title_en,owner_id,created_by,next_action_zh,next_action_en,expected_close_date) values($1,$2,$3,$4,'产品机会','Product opportunity',$5,$5,'跟进','Follow up','2027-01-01'),($1,$2,$3,$4,'第二机会','Second opportunity',$5,$5,'跟进','Follow up','2027-01-01')",[ws,school,p,co,admin]);
 await context();
 await client.query('select public.save_organization_contact_intelligence($1,null,$2,$3)',[randomUUID(),{organization_id:school,contact_id:keyContact,key_contact_status:'KEY',decision_power_score:80,contribution_score:10,working_style_markdown:'',cooperation_notes:'',potential_notes:''},randomUUID()]);
 await client.query('select public.save_organization_contact_relationship($1,null,$2,$3)',[randomUUID(),{organization_id:school,source_contact_id:counselor,target_contact_id:keyContact,relationship_type:'REPORTS_TO',status:'ACTIVE',note:''},randomUUID()]);
 const eventId=randomUUID();await client.query("select public.save_education_business('events',$1,null,$2)",[eventId,{organization_id:school,partner_organization_id:null,name:'Recruitment event',kind:'SEMINAR',starts_on:'2026-10-01',ends_on:'2026-10-01',location:'School',capacity:50,attendee_count:20,status:'COMPLETED',next_action:'Follow up',product_id:p,cohort_id:co,campaign_id:null}]);
 assert.equal((await client.query('select partnership_stage from public.organization_business_profiles where id=$1',[school])).rows[0].partnership_stage,'RECRUITMENT_ACTIVATED');
 await client.query('select public.save_enrollment_attribution($1,$2,$3)',[randomUUID(),{enrollment_id:en.id,attribution_type:'PRIMARY',source_organization_id:school,source_contact_id:null,source_event_id:eventId,source_campaign_id:null,source_referral_id:null,note:''},randomUUID()]);
 await attribution(en.id,'ASSIST',schoolB);
 const fixed={scope_type:'PRODUCT',product_id:p,cohort_id:null,attribution_type:'PRIMARY',basis_type:'FIXED_PER_ENROLLMENT',fixed_amount:'1000.00',fixed_currency:'CNY',rate_bps:null,earning_event:'ENROLLMENT_ACTIVE'};
 const percent={...fixed,basis_type:'PERCENT_OF_NET_COLLECTED',fixed_amount:null,fixed_currency:null,rate_bps:1000,earning_event:null};
 const aid=randomUUID(),vid=randomUUID(),terms={organization_id:school,agreement_code:'CHANNEL-1',name_zh:'渠道协议',name_en:'Channel agreement',effective_from:'2026-01-01',effective_to:'2027-12-31',signed_on:null,reference_number:null,notes:'Human terms',rules:[fixed,percent]};
 const agreement=async(a=aid,v=vid,rev=null,body=terms,key=randomUUID())=>(await client.query('select public.save_channel_agreement($1,$2,$3,$4,$5) item',[a,v,rev,body,key])).rows[0].item;
 const version=await agreement();assert.equal(version.version,1);
 const change=async(v,rev,status='ACTIVE',key=randomUUID())=>(await client.query('select public.change_channel_agreement_status($1,$2,$3,\'Confirmed terms\',$4) item',[v,rev,status,key])).rows[0].item;
 const activateKey=randomUUID();await change(vid,1,'ACTIVE',activateKey);await change(vid,1,'ACTIVE',activateKey);
 const rules=(await client.query('select * from public.channel_commission_rules where agreement_version_id=$1',[vid])).rows,fr=rules.find(r=>r.basis_type==='FIXED_PER_ENROLLMENT'),pr=rules.find(r=>r.basis_type==='PERCENT_OF_NET_COLLECTED');
 await assert.rejects(agreement(aid,vid,2,{...terms,rules:[{...percent,rate_bps:1200}]}),/agreement_version_immutable/);
 const secondVersion=await agreement(aid,randomUUID(),null,{...terms,effective_from:'2028-01-01',effective_to:null});assert.equal(secondVersion.version,2);assert.equal((await scalar('select version from public.channel_agreement_versions where id=$1',[vid])).version,1);
 await assert.rejects(agreement(aid,vid,1),/commission_version_conflict/);
 await assert.rejects(agreement(randomUUID(),randomUUID(),null,{...terms,agreement_code:'OVERLAP',rules:[percent,percent]}),/commission_rule_overlap/);
 await assert.rejects(agreement(randomUUID(),randomUUID(),null,{...terms,agreement_code:'INVALID-FIXED',rules:[{...fixed,fixed_amount:null}]}),/check constraint/);
 const wrongCohort=await agreement(randomUUID(),randomUUID(),null,{...terms,agreement_code:'OTHER-COHORT',rules:[{...fixed,scope_type:'COHORT',cohort_id:co2}]});await change(wrongCohort.id,1);
 const eligibility=async(e=en.id)=>(await client.query('select public.commission_eligibility($1,$2) item',[school,e])).rows[0].item;
 assert.ok((await eligibility()).items.some(r=>r.eligibilityStatus==='EVENT_NOT_REACHED'));
 await client.query("insert into public.automation_rules(workspace_id,name_zh,name_en,trigger_key,action_type,action_config,created_by) values($1,'佣金跟进','Commission task','COMMISSION_ACCRUAL_CREATED','TASK','{\"titleZh\":\"佣金检查\",\"titleEn\":\"Commission review\",\"priority\":\"NORMAL\"}',$2)",[ws,admin]);
 const disabledRule=(await client.query("insert into public.automation_rules(workspace_id,name_zh,name_en,trigger_key,action_type,active,created_by) values($1,'关闭','Disabled','COMMISSION_ACCRUAL_CREATED','NOTIFICATION',false,$2) returning id",[ws,admin])).rows[0].id;
 await client.query("insert into public.automation_rules(workspace_id,name_zh,name_en,trigger_key,action_type,created_by) values($1,'结算通知','Settlement notification','COMMISSION_SETTLEMENT_PAID','NOTIFICATION',$2)",[ws,admin]);
 await client.query('reset role');await client.query("create function public.reject_commission_test() returns trigger language plpgsql as $commission_test$begin if new.action='COMMISSION_ACCRUAL_CREATED' then raise exception 'commission_test_rollback';end if;return new;end $commission_test$;create trigger reject_commission_test before insert on public.audit_events for each row execute function public.reject_commission_test();");await context();
 await assert.rejects(save({...data,status:'ACTIVE',enrolled_at:'2026-10-01T00:00:00Z'},en.id,1),/commission_test_rollback/);
 assert.equal((await scalar('select status from public.student_enrollments where id=$1',[en.id])).status,'INTERESTED');assert.equal((await scalar('select count(*)::int n from public.commission_accruals')).n,0);assert.equal((await scalar('select count(*)::int n from public.student_enrollment_status_history where enrollment_id=$1',[en.id])).n,1);
 await client.query('reset role');await client.query('drop trigger reject_commission_test on public.audit_events;drop function public.reject_commission_test()');await context();
 await save({...data,status:'ACTIVE',enrolled_at:'2026-10-01T00:00:00Z'},en.id,1);assert.equal((await scalar("select count(*)::int n from public.commission_accruals where rule_id=$1 and enrollment_id=$2",[fr.id,en.id])).n,1);
 assert.equal((await scalar("select count(*)::int n from public.automation_runs r join public.automation_rules a on a.id=r.rule_id where a.trigger_key='COMMISSION_ACCRUAL_CREATED' and r.status='SUCCEEDED'")).n,1);assert.equal((await scalar('select count(*)::int n from public.automation_runs where rule_id=$1',[disabledRule])).n,0);
 const generate=async(rule=fr.id,e=en.id,pay=null,key=randomUUID(),connection=client)=>(await connection.query('select public.generate_commission_accrual($1,$2,$3,$4) item',[rule,e,pay,key])).rows[0].item;
 const retry=randomUUID(),earnedFixed=await generate(fr.id,en.id,null,retry);assert.equal((await generate(fr.id,en.id,null,retry)).id,earnedFixed.id);assert.equal(earnedFixed.commission_amount,1000);
 const contract=async(currency='CNY')=>(await client.query("select * from public.create_buyer_contract($1,null,$2,$3,'2026-01-01','2028-01-01',$4,100000)",['COMM-'+randomUUID(),household,p,currency])).rows[0];
 const link=async(c,e)=>(await client.query('select * from public.link_contract_enrollment($1,$2,$3,$4)',[randomUUID(),c,e,randomUUID()])).rows[0];
 const receipt=async(c,amount=100000,currency='CNY')=>{const schedule=(await client.query('select * from public.save_receivable_schedule($1,$2)',[c,JSON.stringify([{dueDate:'2026-01-01',amount:100000}])])).rows[0];return(await client.query('select * from public.record_payment($1,$2,$3,$4,$5,now())',[c,schedule.id,amount,currency,'COMM-RECEIPT-'+randomUUID()])).rows[0];};
 const outside=await agreement(randomUUID(),randomUUID(),null,{...terms,agreement_code:'OUTSIDE',effective_from:'2020-01-01',effective_to:'2020-12-31',rules:[fixed]});await change(outside.id,1);const outsideRule=await scalar('select id from public.channel_commission_rules where agreement_version_id=$1',[outside.id]);await assert.rejects(generate(outsideRule.id),/commission_source_ineligible/);
 const wrong=await agreement(randomUUID(),randomUUID(),null,{...terms,agreement_code:'ASSIST',rules:[{...fixed,attribution_type:'ASSIST'}]});await change(wrong.id,1);const wrongRule=await scalar('select id from public.channel_commission_rules where agreement_version_id=$1',[wrong.id]);await assert.rejects(generate(wrongRule.id),/commission_source_ineligible/);
 const wrongCohortRule=await scalar('select id from public.channel_commission_rules where agreement_version_id=$1',[wrongCohort.id]);await assert.rejects(generate(wrongCohortRule.id),/commission_source_ineligible/);
 await client.query('reset role');const otherProduct=await product(ws,'OTHER-COMM');await context();const wrongProduct=await agreement(randomUUID(),randomUUID(),null,{...terms,agreement_code:'OTHER-PRODUCT',rules:[{...fixed,product_id:otherProduct}]});await change(wrongProduct.id,1);const wrongProductRule=await scalar('select id from public.channel_commission_rules where agreement_version_id=$1',[wrongProduct.id]);await assert.rejects(generate(wrongProductRule.id),/commission_source_ineligible/);
 const exclusive=await contract();await link(exclusive.id,en.id);const payment=await receipt(exclusive.id);
 const earned=(await scalar("select * from public.commission_accruals where rule_id=$1 and source_type='PAYMENT' and source_id=$2",[pr.id,payment.id]));assert.equal(earned.basis_amount,'100000.00');assert.equal(earned.commission_amount,'10000.00');
 const settlementData={organization_id:school,currency:'CNY',period_start:null,period_end:null,reference_number:'SET-1',notes:'',accrual_ids:[earned.id]};
 const settle=async(id=randomUUID(),rev=null,body=settlementData,key=randomUUID(),connection=client)=>(await connection.query('select public.save_commission_settlement($1,$2,$3,$4) item',[id,rev,body,key])).rows[0].item;
 const settlement=await settle();
 const customerPaymentsBefore=(await scalar('select count(*)::int n from public.payments')).n;
 const transition=async(id,rev,status,reference='External receipt',reason='Manual confirmation',key=randomUUID())=>(await client.query('select public.change_commission_settlement_status($1,$2,$3,$4,$5,$6) item',[id,rev,status,reference,reason,key])).rows[0].item;
 await transition(settlement.id,1,'APPROVED');await assert.rejects(settle(settlement.id,2,{...settlementData,accrual_ids:[]}),/commission_settlement_immutable/);await transition(settlement.id,2,'PAID');
 assert.equal((await scalar('select count(*)::int n from public.payments')).n,customerPaymentsBefore,'Settlement does not create a customer Payment');
 const refund=(await client.query("select * from public.request_refund($1,20000,'Real refund')",[payment.id])).rows[0];await client.query('reset role');await client.query("update public.refunds set status='APPROVED' where id=$1",[refund.id]);await context();await client.query("select * from public.complete_refund($1,'Refund receipt')",[refund.id]);
 const reversal=await scalar("select * from public.commission_accruals where source_type='REFUND' and source_id=$1",[refund.id]);assert.equal(reversal.commission_amount,'-2000.00');assert.equal(reversal.reverses_accrual_id,earned.id);
 assert.equal((await scalar('select commission_amount from public.commission_accruals where id=$1',[earned.id])).commission_amount,'10000.00');assert.equal((await scalar('select status,revision from public.commission_settlements where id=$1',[settlement.id])).status,'PAID');
 assert.ok((await eligibility()).items.some(r=>r.sourceId===payment.id&&r.eligibleBasis==='80000.00'&&r.commissionPreview==='8000.00'));
 const shared=await contract();await link(shared.id,en.id);await link(shared.id,en2.id);const sharedPayment=await receipt(shared.id);
 assert.ok((await eligibility()).items.some(r=>r.sourceId===sharedPayment.id&&r.eligibilityStatus==='SHARED_CONTRACT_UNALLOCATED'));
 await client.query('select public.execute_quality_command($1,$2)',[{operation:'run'},randomUUID()]);assert.equal((await scalar("select count(*)::int n from public.data_quality_issues where rule_key='COMMISSION_SHARED_CONTRACT_UNALLOCATED' and entity_id=$1 and status='OPEN'",[school])).n,1);
 await assert.rejects(generate(pr.id,en.id,sharedPayment.id),/commission_source_ineligible/);assert.equal((await scalar("select count(*)::int n from public.commission_accruals where source_id=$1",[sharedPayment.id])).n,0);
 await save({...data,student_id:student2,status:'ACTIVE',enrolled_at:'2026-10-01T00:00:00Z'},en2.id,1);assert.equal((await scalar('select count(*)::int n from public.commission_accruals where enrollment_id=$1 and rule_id=$2',[en2.id,fr.id])).n,1);
 const usd=await contract('USD');await link(usd.id,en.id);const usdPayment=await receipt(usd.id,50000,'USD'),usdEarned=await scalar("select id from public.commission_accruals where source_id=$1 and source_type='PAYMENT'",[usdPayment.id]);await assert.rejects(settle(randomUUID(),null,{...settlementData,accrual_ids:[usdEarned.id]}),/commission_line_invalid/);
 const openFixed=await scalar('select id from public.commission_accruals where enrollment_id=$1 and rule_id=$2',[en2.id,fr.id]);otherClient=new pg.Client({connectionString,statement_timeout:5000});await otherClient.connect();await context(admin,ws,otherClient);
 const race=await Promise.allSettled([settle(randomUUID(),null,{...settlementData,accrual_ids:[openFixed.id]},randomUUID(),client),settle(randomUUID(),null,{...settlementData,accrual_ids:[openFixed.id]},randomUUID(),otherClient)]);assert.equal(race.filter(r=>r.status==='fulfilled').length,1);assert.match(race.find(r=>r.status==='rejected').reason.message,/commission_line_reserved_uidx/);
 const raceWinner=race.find(r=>r.status==='fulfilled').value;await transition(raceWinner.id,1,'APPROVED');await client.query('select public.execute_quality_command($1,$2)',[{operation:'run'},randomUUID()]);assert.equal((await scalar("select count(*)::int n from public.data_quality_issues where rule_key='APPROVED_SETTLEMENT_NOT_PAID' and entity_id=$1 and status='OPEN'",[school])).n,1);await transition(raceWinner.id,2,'PAID');await client.query('select public.execute_quality_command($1,$2)',[{operation:'run'},randomUUID()]);assert.equal((await scalar("select count(*)::int n from public.data_quality_issues where rule_key='APPROVED_SETTLEMENT_NOT_PAID' and entity_id=$1 and status='OPEN'",[school])).n,0);
 assert.ok((await scalar("select count(*)::int n from public.automation_runs r join public.automation_rules a on a.id=r.rule_id where a.trigger_key='COMMISSION_SETTLEMENT_PAID' and a.action_type='NOTIFICATION' and r.status='SUCCEEDED'")).n>=1);
 const negative=await settle(randomUUID(),null,{...settlementData,accrual_ids:[reversal.id]});await assert.rejects(transition(negative.id,1,'APPROVED'),/commission_positive_total_required/);await transition(negative.id,1,'CANCELLED');
 await client.query('reset role');await assert.rejects(client.query('update public.commission_accruals set commission_amount=1 where id=$1',[earned.id]),/commission_ledger_immutable/);await assert.rejects(client.query('delete from public.commission_settlement_lines where settlement_id=$1',[settlement.id]),/commission_settlement_immutable/);
 await client.query("insert into public.record_collaborators(workspace_id,resource_type,resource_id,user_id,access_level,granted_by) values($1,'ORGANIZATION',$2,$3,'READ',$4)",[ws,school,sales,admin]);
 await context(sales);const hidden=(await client.query('select public.commission_eligibility($1,null) item',[school])).rows[0].item;assert.equal(hidden.available,false);assert.equal(hidden.items[0].eligibilityStatus,'FINANCE_NOT_VISIBLE');assert.equal((await client.query('select count(*)::int n from public.commission_accruals')).rows[0].n,0);const redacted=(await client.query('select public.get_channel_agreements($1) item',[school])).rows[0].item;assert.equal(redacted.items[0].versions.find(v=>v.id===vid).rules[0].fixed_amount,null);await assert.rejects(agreement(),/commission_forbidden/);await assert.rejects(transition(settlement.id,3,'PAID'),/commission_forbidden/);
 await context(stranger,otherWs);await assert.rejects(client.query('select public.get_channel_agreements($1)',[school]),/commission_forbidden/);assert.equal((await client.query('select count(*)::int n from public.commission_settlements')).rows[0].n,0);
 await context();
 const analytics=async(filters={})=>(await client.query('select public.channel_analytics($1) item',[{from:'2026-01-01',to:'2026-12-31',...filters}])).rows[0].item;
 const emptyDraft=await settle(randomUUID(),null,{...settlementData,accrual_ids:[]});
 assert.equal((await analytics()).settlementByCurrency.find(x=>x.currency==='CNY'&&x.status==='DRAFT').count,1);
 assert.equal((await analytics()).settlementByCurrency.find(x=>x.currency==='CNY'&&x.status==='DRAFT').amount,'0');
 await transition(emptyDraft.id,1,'CANCELLED');
 const report=await analytics(),account=report.items.find(x=>x.organizationId===school),assist=report.items.find(x=>x.organizationId===schoolB);
 assert.equal(account.snapshot.primaryContributions,2);assert.equal(assist.snapshot.assistContributions,1);
 assert.equal(account.snapshot.distinctAttributedEnrollments,2);assert.equal(account.snapshot.activeEnrollments,2);assert.equal(account.enrollmentStatuses.ACTIVE,2);
 assert.equal(account.snapshot.keyContacts,1);assert.equal(account.snapshot.decisionMakers,1);assert.equal(account.period.claims,1);assert.equal(account.period.stageChanges,1);
 assert.equal(account.period.eventAttributedEnrollments,1);assert.equal(report.totals.eventAttributedEnrollments,1);assert.equal(report.snapshotTotals.distinctAttributedEnrollments,2);assert.equal(report.snapshot.activeAttributedEnrollments,2);
 assert.equal(account.snapshot.openOpportunities,2);assert.equal(account.period.eventsHeld,1);assert.equal(report.snapshot.byTier.S,1);assert.ok(report.snapshot.byTier.UNKNOWN>=2);
 assert.equal(account.commissionByCurrency.find(x=>x.currency==='CNY').net,'10000.00'); // 2 fixed + payment - refund
 assert.equal(account.commissionByCurrency.find(x=>x.currency==='CNY').open,'-1000.00'); // paid payment + paid fixed reserved
 assert.equal(account.commissionByCurrency.find(x=>x.currency==='USD').net,'5000.00');
 assert.equal(account.commissionByCurrency.find(x=>x.currency==='CNY').reversals,'-2000.00');
 assert.equal(account.settlementByCurrency.find(x=>x.currency==='CNY'&&x.status==='PAID').amount,'11000.00');
 assert.equal((await analytics({product:p,cohort:co})).items.find(x=>x.organizationId===school).snapshot.primaryContributions,2);
 assert.equal((await analytics({cohort:co2})).total,0);
 const oldPeriod=await analytics({from:'2020-01-01',to:'2020-12-31'});
 assert.equal(oldPeriod.items.find(x=>x.organizationId===school).snapshot.activeEnrollments,2);assert.equal(oldPeriod.totals.claims,0);assert.equal(oldPeriod.items.find(x=>x.organizationId===school).period.newPrimaryContributions,0);
 assert.equal(oldPeriod.commissionByCurrency.find(x=>x.currency==='CNY').period_net,'0');
 await assert.rejects(analytics({from:'2027-01-01',to:'2026-01-01'}),/channel_analytics_input_invalid/);
 await client.query('reset role');await client.query("insert into public.record_collaborators(workspace_id,resource_type,resource_id,user_id,access_level,granted_by) values($1,'CONTACT',$2,$3,'READ',$4)",[ws,counselor,sales,admin]);
 await context(sales);const salesReport=await analytics();assert.equal(salesReport.total,1);const salesAccount=salesReport.items[0];
 assert.equal(salesAccount.snapshot.keyContacts,0);assert.equal(salesAccount.snapshot.decisionMakers,0);assert.deepEqual(salesReport.commissionByCurrency,[]);assert.deepEqual(salesReport.settlementByCurrency,[]);assert.equal(salesReport.permissions.moneyVisible,false);
 assert.ok(!JSON.stringify(salesReport).includes('Principal'));await assert.rejects(analytics({organization:hiddenSchool}),/channel_forbidden/);
 await context(stranger,otherWs);assert.equal((await analytics()).total,0);await assert.rejects(analytics({organization:school}),/channel_forbidden/);
 await client.query('reset role');await client.query("update public.workspace_memberships set role='SALES_MANAGER' where workspace_id=$1 and user_id=$2",[ws,sales]);await context(sales);
 assert.equal((await analytics()).permissions.moneyVisible,true);assert.ok((await analytics()).commissionByCurrency.length>0);
 await context();
 await client.query('reset role');await client.query("update public.workspaces set business_timezone='Asia/Taipei' where id=$1",[ws]);
 await client.query("update public.lead_assignment_history set changed_at='2026-09-30T16:30:00Z' where lead_id=$1",[lead.id]);await context();
 assert.equal((await analytics({from:'2026-10-01',to:'2026-10-01'})).totals.claims,1);
 assert.equal((await analytics({from:'2026-09-30',to:'2026-09-30'})).totals.claims,0);
 assert.equal((await analytics()).period.timezone,'Asia/Taipei');
 const plan=(await client.query('explain (analyze, buffers, format json) select public.channel_analytics($1)',[{from:'2026-01-01',to:'2026-12-31'}])).rows[0]['QUERY PLAN'][0];
 assert.ok(plan['Execution Time']<1500);console.log('PASS bounded analytics query plan: '+plan['Execution Time']+' ms; existing indexes retained.');
 await managementCheck?.({client,context,ws,otherWs,admin,sales,stranger,en,en2,school,hiddenSchool,p,co,exclusive,shared,usd,payment,retained:false});
 await context();const ledgerBefore=(await scalar('select count(*)::int n from public.commission_accruals')).n;await client.query('reset role');await client.query("update public.contacts set do_not_contact_reason='PRIVACY_DELETION:commission-test' where id=$1",[person]);await context();assert.equal((await scalar('select count(*)::int n from public.commission_accruals')).n,ledgerBefore);assert.equal((await scalar('select enrollment_id,attribution_id from public.commission_accruals where id=$1',[earned.id])).enrollment_id,null);assert.equal((await scalar('select status from public.commission_settlements where id=$1',[settlement.id])).status,'PAID');assert.equal((await scalar('select count(*)::int n from public.channel_commission_rules where agreement_version_id=$1',[vid])).n,2);
 assert.equal((await scalar("select count(*)::int n from public.audit_events where entity_type='COMMISSION_ACCRUAL' and after_data::text ~ '(student_name|student_email|passport|guardian)' ")).n,0);
 const retained=await analytics();assert.equal(retained.commissionByCurrency.find(x=>x.currency==='CNY').net,'10000.00');assert.equal(retained.items.find(x=>x.organizationId===school).snapshot.primaryContributions,1);
 assert.ok(!JSON.stringify(retained).match(/student-a|passport|student_name|guardian/i));
 await managementCheck?.({client,context,ws,retained:true});
 await client.query('reset role');
 // Deliberately tied tiers and metrics. Check all four sort keys against the same authorized account set.
 const extra=[];
 for(let n=0;n<21;n++)extra.push(await org(ws,admin,'Tied school '+n));
 await context();
 for(const pageSize of [1,50,21,11,-5,0,5.1,'10',false,null,{},[]])
  await assert.rejects(analytics({pageSize}),/channel_analytics_input_invalid/);
 // Pin the business snapshot (including asOf) for comparisons across pages.
 await client.query('begin isolation level repeatable read read only');
 const first=await analytics();
 assert.equal(first.pageSize,10);assert.equal(first.items.length,10);
 const expected=new Set([...retained.items.map(it=>it.organizationId),...extra]);
 assert.equal(first.total,expected.size);
 const summary=result=>Object.fromEntries(Object.entries(result).filter(([key])=>!["filters","items","page","pageSize"].includes(key)));
 for(const sort of ['name','active','primary','tier']){
  let ordered;
  for(const pageSize of [5,10,20]){
   const ids=[];
   for(let page=1;page<=Math.ceil(first.total/pageSize)+1;page++){
    const result=await analytics({sort,pageSize,page});
    assert.deepEqual(summary(result),summary(first));
    assert.equal(result.page,page);assert.equal(result.pageSize,pageSize);
    assert.equal(result.items.length,Math.min(pageSize,first.total-ids.length));
    ids.push(...result.items.map(it=>it.organizationId));
   }
   assert.equal(ids.length,expected.size);assert.deepEqual(new Set(ids),expected);
   if(ordered)assert.deepEqual(ids,ordered);else ordered=ids;
  }
 }
 await client.query('commit');
 await context(sales);const restrictedTotal=(await analytics({pageSize:5})).total;
 assert.equal((await analytics({pageSize:20,page:2})).total,restrictedTotal);
 console.log('PASS channel account pagination, invalid sizes, ties, full totals and authorized pages.');
 console.log('PASS channel analytics golden path: explicit lead claim/qualification/stage, decision map, opportunities/events, distinct attribution, canonical commission/refund/settlement, currencies, RLS/redaction, privacy retention.');
 console.log('PASS commission PostgreSQL: agreement versions/terms, fixed events, canonical payment, shared no-double-count, refund after PAID settlement, multi-currency, real settlement race, sensitive permissions/RLS, immutable ledger, privacy retention.');
}finally{
  await otherClient?.end().catch(()=>{});await client?.end().catch(()=>{});assert.match(container,/^lumina-crm-channel-analytics-it-[a-f0-9]{10}$/);
  const cleanup=spawnSync("docker",["rm","--force",container],{encoding:"utf8",timeout:10000,windowsHide:true});if(cleanup.status!==0&&!cleanup.stderr?.includes("No such container"))throw new Error(`Could not remove isolated test container ${container}: ${cleanup.stderr}`);
}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await runChannelAnalyticsIntegration();
