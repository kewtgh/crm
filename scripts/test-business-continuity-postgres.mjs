import assert from "node:assert/strict";
import pg from "pg";
import {randomUUID as id} from "node:crypto";
import {safeTestDatabase} from "./student-ai-fixture.mjs";
import {pathToFileURL} from "node:url";

export async function runBusinessContinuity(db,extra){
const q=(sql,args)=>db.query(sql,args);
const finance=id(),academic=id(),ws=id(),u=id(),v=id(),h=id(),b=id(),p=id(),c=id(),s=id(),school=id(),ct=id();
try{
 await q("begin");
 await q("insert into public.workspaces(id,name,slug) values($1,'Fictional business',$1::uuid::text)",[ws]);
 for(const [x,r] of [[u,"SUPER_ADMIN"],[v,"OPERATIONS_SPECIALIST"],[finance,"FINANCE_SPECIALIST"],[academic,"ACADEMIC_SPECIALIST"]]){
 await q("insert into app_auth.accounts(id,email,username,must_change_password) values($1,$2,$3,false)",[x,x+"@example.invalid","p-"+x.slice(0,10)]);
 await q("insert into public.workspace_memberships(workspace_id,user_id,role,must_change_password) values($1,$2,$3,false)",[ws,x,r]);}
 for(const a of [h,b])await q("insert into households(id,workspace_id,name_en,name_zh,owner_id,created_by) values($1,$2,'Fictional '||left($1::uuid::text,8),'合成家庭'||left($1::uuid::text,8),$3,$3)",[a,ws,u]);
 await q("insert into contacts(id,workspace_id,name_en,name_zh,owner_id,created_by) values($1,$2,'Fictional student','虚构学生',$3,$3)",[ct,ws,v]);
 await q("insert into students(id,person_id,workspace_id,household_id,owner_id,created_by) values($1,$2,$3,$4,$5,$5)",[s,ct,ws,h,v]);
 await q("insert into products(id,workspace_id,code,name_en,name_zh,billing_unit,duration_en,duration_zh) values($1,$2,'F','Fictional','示例','PROJECT','One','一')",[p,ws]);
 await q("insert into product_cohorts(id,workspace_id,product_id,code,name_en,name_zh,status) values($1,$2,$3,'COURSE','Synthetic','示例','ACTIVE')",[c,ws,p]);
 await q("insert into organizations(id,workspace_id,owner_id,created_by,name_en,name_zh) values($1,$2,$3,$3,'Example campus','虚构学校')",[school,ws,u]);
 const as=async user=>q("select set_config('app.workspace_id',$1,true),set_config('app.user_id',$2,true),set_config('app.aal','aal2',true)",[ws,user]);
 await as(u);await q("set local role crm_app");
 const reject=async(action,re)=>{
   await q("savepoint refusal");
   await assert.rejects(action,re);
   await q("rollback to savepoint refusal");
 };
 const lead=id(),conversion=id();
 await q("select save_lead($1,null,$2,$3)",[lead,{subject_type:"HOUSEHOLD",household_id:h,name_zh:"家庭咨询",name_en:"Family consultation",source:"INQUIRY",qualification_score:0,qualification_note:"",status:"NEW",pool_visibility:"PRIVATE",next_action:""},id()]);
 await q("select save_lead($1,1,$2,$3)",[lead,{status:"QUALIFIED",qualification_score:80,next_action:"Review study plan"},id()]);
 const convert=async()=>(await q("select id from convert_lead_to_opportunity($1,'教育规划','Education plan',500,'CNY',$2,$3,$4)",[lead,conversion,p,c])).rows[0].id;
 const o=await convert();
 assert.equal(await convert(),o);
 const quote=(await q("select id from create_buyer_quote($1,null,$2,$3,$4,null,null,'CNY',500,0,'2099-01-01','','',$5)",["QT-"+id(),h,o,p,c])).rows[0].id;
 // This fixture supplies an accepted quote, it does not exercise quote approval.
 await q("reset role");await q("update quotes set status='ACCEPTED' where id=$1",[quote]);await q("set local role crm_app");
 const contract=(await q("select id from convert_quote_to_contract($1,$2,'2024-01-01','2028-01-01')",[quote,"C-"+id()])).rows[0].id;
 const data={student_id:s,cohort_id:c,household_id:h,opportunity_id:o,status:"INTERESTED",
   owner_id:u,sales_owner_id:u,enrolled_at:null,completed_at:null,withdrawn_at:null,withdrawal_reason:""};
 const save=(delta={},row=id(),revision=null,key=id())=>q("select * from save_student_enrollment($1,$2,$3,$4,'')",[row,revision,{...data,...delta},key]);
 await reject(()=>save({household_id:b}),/enrollment_household_mismatch/);
 await reject(()=>save({household_id:null}),/enrollment_household_mismatch/);
 await reject(()=>save({owner_id:v}),/enrollment_receiver_forbidden/);
 const service={owner_id:v,opportunity_id:null};
 const first=id(),request=id();
 await save(service,first,null,request);
 assert.equal((await save(service,first,null,request)).rows[0].id,first);
 const hand=(op,key,rev=1,req=key,reason="ADMISSIONS")=>q("select decide_enrollment_handoff($1,$2,$3,$4,$5,$6) x",[first,rev,reason,op,key,req]).then(r=>r.rows[0].x);
 const key=id();
 assert.equal((await hand("SEND",key)).status,"PENDING");
 assert.equal((await hand("SEND",key)).replayed,true);
 await reject(()=>hand("SEND",id()),/enrollment_request_conflict/);
 await reject(()=>hand("ACCEPT",key,1,id()),/enrollment_update_forbidden/);
 const visible=async(table="enrollment_inbox")=>(await q("select count(*)::int n from "+table)).rows[0].n;
 assert.equal(await visible(),0);
 for(const role of [finance,academic]){
  await as(role);assert.equal(await visible(),0);assert.equal(await visible("enrollment_handoff_records"),0);
  await reject(()=>hand("ACCEPT",key,1,id()),/enrollment_update_forbidden/);
 }
 await as(v);
 assert.equal(await visible(),1);
 assert.equal(await visible("enrollment_handoff_records"),1);
 const ack=id();
 assert.equal((await hand("ACCEPT",key,1,ack)).status,"ACCEPTED");
 assert.equal((await hand("ACCEPT",key,1,ack)).replayed,true);
 assert.equal(await visible(),0);
 await as(u);
 const next=id();
 await hand("SEND",next,1,next,"SERVICE");
 await save(service,first,1);
 await as(v);
 assert.equal(await visible(),0);
 await reject(()=>hand("ACCEPT",next,1,id(),"SERVICE"),/enrollment_version_conflict/);
 await as(u);
 const another=id();
 await hand("SEND",another,2);
 await q("reset role");
 const disable=async flag=>q("update public.workspace_memberships set status=$2 where workspace_id=$1 and user_id=$3",[ws,flag,v]);
 await disable("SUSPENDED");
 await q("set local role crm_app");await as(v);
 assert.equal(await visible(),0);
 await reject(()=>hand("ACCEPT",another,2,id()),/enrollment_update_forbidden/);
 await as(u);
 await hand("WITHDRAW",another,2,id());
 assert.deepEqual((await q("select status from enrollment_handoff_records order by sent_at")).rows.map(r=>r.status),["ACCEPTED","STALE","WITHDRAWN"]);
 await q("reset role");await disable("ACTIVE");await q("set local role crm_app");
 // Two distinct family students can use the same originating opportunity.
 const siblings=[];
 for(let i=0;i<2;i++){
   const person=id(),student=id();
   await q("reset role");
   await q("insert into contacts(id,workspace_id,name_en,name_zh,owner_id,created_by) values($1,$2,'Fictional sibling','虚构同名',$3,$3)",[person,ws,u]);
   await q("insert into students(id,person_id,workspace_id,household_id,owner_id,created_by) values($1,$2,$3,$4,$5,$5)",[student,person,ws,h,u]);
   await q("set local role crm_app");
   siblings.push((await save({student_id:student,status:"ACTIVE",enrolled_at:"2024-01-01T00:00:00Z"})).rows[0].id);
 }
 assert.equal((await q("select count(distinct student_id)::int n from student_enrollment_records where opportunity_id=$1",[o])).rows[0].n,2);
 assert.equal(await visible("student_success_cases"),0);
 await q("select link_contract_enrollments_batch($1,$2,$3)",[contract,JSON.stringify(siblings.map(enrollmentId=>({id:id(),enrollmentId}))),id()]);
 assert.equal((await q("select count(*)::int n from contract_enrollment_records where contract_id=$1",[contract])).rows[0].n,2);
 assert.equal((await q("select sum(contract_value)::int amount from contracts where quote_id=$1",[quote])).rows[0].amount,500);
 const application=id(),stage={enrollment_id:siblings[0],owner_id:u,application_id:application};
 await q("select save_student_application($1,null,$2,$3)",[application,{enrollment_id:siblings[0],target_organization_id:school,external_application_id:null,
  deadline_on:null,status:"DECIDED",decision:"ADMITTED",submitted_at:"2024-01-01T00:00:00Z",decision_at:"2024-01-02T00:00:00Z",withdrawn_at:null,owner_id:u},id()]);
 const progress=(details,confirm=false,start=false)=>q("select save_student_progress($1,null,$2,$3,$4,$5)",[id(),id(),{...stage,...details},confirm,start]);
 await progress({kind:"VISA",status:"PREPARING",visa_requirement:"REQUIRED",lead_days:30});
 assert.equal(await visible("student_progress_records"),1);
 await q("select save_student_transfer_policy($1,null,$2)",[id(),{product_id:p,cohort_id:null,enabled:true,study_months:24,reminder_days:[180,90,30,0]}]);
 await progress({kind:"MATRICULATION",status:"CONFIRMED",planned_on:"2024-02-29",actual_on:"2024-02-29",confirmation_reference:"Fictional registrar"},true,true);
 assert.equal(await visible("student_success_cases"),0);
 await q("select save_student_success_case($1,null,$2,$3)",[id(),{enrollment_id:siblings[0],status:"ACTIVE",owner_id:u,health_status:"UNKNOWN",next_review_on:null,success_summary:null,plan_summary:"Practice weekly"},id()]);
 assert.equal(await visible("student_success_cases"),1);
 assert.equal((await q("select count(*)::int n from student_progress_records where enrollment_id=$1 and kind='TRANSFER'",[siblings[0]])).rows[0].n,1);
 const schedule=(await q("select id from save_receivable_schedule($1,$2)",[contract,JSON.stringify([{dueDate:"2026-01-01",amount:500}])])).rows[0].id;
 const pay=async(amount,key)=>(await q("select id from record_trade_payment($1,$2,$3,'CNY',$4,'2026-03-01',$5,null)",[contract,schedule,amount,"Example receipt "+key,key])).rows[0].id;
 const paymentKey=id(),paid=await pay(100,paymentKey);
 assert.equal(await pay(100,paymentKey),paid);
 assert.notEqual(await pay(200,id()),paid);
 const refund=(await q("select id from request_refund($1,25,'Fictional return')",[paid])).rows[0].id;
 // The approval state is a fixture. Exercise the formal refund completion and subsequent reads.
 await q("reset role");await q("update refunds set status='APPROVED' where id=$1",[refund]);await q("set local role crm_app");
 await q("select complete_refund($1,'Fictional return receipt')",[refund]);
 const financial=async()=>(await q("select contracted,receivable,collected,refunded,outstanding from contract_finance_snapshot where contract_id=$1",[contract])).rows[0];
 const snapshot=await financial();
 assert.deepEqual([snapshot.contracted,snapshot.receivable,snapshot.collected,snapshot.refunded].map(Number),[500,500,275,25]);
 assert.ok(Number(snapshot.outstanding)>0);
 assert.equal((await q("select count(*)::int n from enrollment_contract_finance where contract_id=$1 and active_enrollment_link_count=2",[contract])).rows[0].n,2);
 // The contract has no COMPLETED state. Test the actual end-of-term status.
 await q("reset role");await q("update contracts set status='EXPIRED' where id=$1",[contract]);await q("set local role crm_app");
 const serviceCase=(await q("select id,status,revision from student_success_cases where enrollment_id=$1",[siblings[0]])).rows[0];
 assert.equal(serviceCase.status,"ACTIVE");
 const review=(await q("select student_service_brief($1) item",[serviceCase.id])).rows[0].item;
 const beforeClose=await financial();
 await q("select save_student_service($1,$2,$3,$4)",[serviceCase.id,serviceCase.revision,{kind:"TRANSITION",conclusion:"COMPLETED",token:review.token,
   reason:"Term review completed",nextSteps:"Finance follows the outstanding balance",decisions:Object.fromEntries(review.work.map(w=>[w.kind+":"+w.id,"KEEP"]))},id()]);
 assert.equal((await q("select status from student_success_cases where id=$1",[serviceCase.id])).rows[0].status,"COMPLETED");
 assert.deepEqual(await financial(),beforeClose);
 assert.ok(Number(beforeClose.outstanding)>0);
 assert.equal(await visible("recognized_revenue_facts"),0);
 if(extra)await extra({db,ws,u,as,v,finance,p,c,siblings,school,contract,h});
 console.log("PASS two payments plus replay, refund, shared scope, expired contract with active service, closure with outstanding balance and no automatic Revenue");
 console.log("PASS A family lead, conversion replay, quote conversion, one shared contract, two enrollments, application, visa preparation, confirmed entry, transfer plan and separate service");
 console.log("PASS two siblings, buyer guard, owner eligibility, receipt replay, independent roles, acceptance, stale source, revocation and withdrawal");
} finally {await q("rollback")}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
 const db=new pg.Client({connectionString:safeTestDatabase()});
 await db.connect();
 try {await runBusinessContinuity(db)} finally {await db.end()}
}
