import assert from "node:assert/strict";
import {randomUUID as id} from "node:crypto";
import {readPerformance,performanceSql} from "../lib/product-performance-query.ts";
import {performanceSchema} from "../lib/product-performance.ts";
import {buyersSql,directorySql} from "../lib/product-directory-query.ts";

export async function verifyPerformance({db,ws,u,as,v,finance,p,c,siblings,school,contract,h}) {
  const q=(sql,args)=>db.query(sql,args);
  const read=(filter,role="SUPER_ADMIN")=>readPerformance(db,ws,role,performanceSchema.parse(filter));
  const march={from:"2026-03-01",to:"2026-03-31",products:p};
  const data=await read({...march,detail:"receipts"});
  assert.equal(Number(data.totals.contracted),500);
  assert.equal(Number(data.totals.receipts),300);
  assert.equal(Number(data.totals.collected),275);
  assert.equal(data.totals.shared,"1");
  assert.equal(data.detailCount,2);
  assert.ok(data.details.every(item=>item.id===contract));
  assert.equal(Number((await read({products:p})).totals.refunds),25);
  const scoped=await read({...march,cohorts:c});
  assert.equal(scoped.totals.shared,"1");
  assert.equal(scoped.totals.contracted,undefined);
  assert.equal(scoped.totals.receipts,undefined);
  assert.equal((await read({products:p,from:"2024-02-29",to:"2024-02-29"})).totals.entered,"1");
  assert.equal(data.totals.closed,"1");
  assert.equal(await read({products:id()}),null);
  await as(v);
  assert.equal(await read(march),null);
  assert.equal(await read({...march,detail:"contracts"},"OPERATIONS_SPECIALIST"),null);
  assert.equal((await read(march,"OPERATIONS_SPECIALIST")).totals.collected,undefined);
  await as(u);

  // Populate actual domain records for query planning. Isolated rollback fixture.
  const secondCase=id();
  await q("select save_student_success_case($1,null,$2,$3)",[secondCase,{enrollment_id:siblings[1],status:"ACTIVE",owner_id:u,health_status:"UNKNOWN",next_review_on:null,success_summary:null,plan_summary:"Practice weekly"},id()]);
  const other=id(),foreign=id(),org=id();
  await q("reset role");
  await q("insert into workspaces(id,name,slug) values($1,'Second fixture',$1::uuid::text)",[other]);
  await q("insert into products(id,workspace_id,code,name_zh,name_en,billing_unit,duration_zh,duration_en) values($1,$2,'HIDDEN','隔离','Hidden','TERM','一','One')",[foreign,other]);
  await q("update organizations set organization_type='SCHOOL' where id=$1",[school]);
  await q("insert into organizations(id,workspace_id,owner_id,created_by,name_en,name_zh,organization_type) values($1,$2,$3,$3,'Example partner','示例机构','PARTNER')",[org,ws,u]);
  await q("insert into enrollment_attributions(workspace_id,enrollment_id,source_organization_id,attribution_type,created_by) values($1,$2,$3,'PRIMARY',$5),($1,$2,$4,'ASSIST',$5)",[ws,siblings[0],school,org,u]);
  await q("insert into student_success_goals(workspace_id,case_id,goal_type,title,status,achieved_at) values($1,$2,'ACADEMIC','First','ACHIEVED',now()),($1,$2,'ACADEMIC','Second','NOT_ACHIEVED',null)",[ws,secondCase]);
  await q("insert into student_success_outcomes(workspace_id,case_id,outcome_type,result,occurred_on,title,summary) values($1,$2,'ACADEMIC','OBSERVED','2026-03-01','Review','Fictional observation')",[ws,secondCase]);
  await q(`insert into products(workspace_id,code,name_zh,name_en,billing_unit,duration_zh,duration_en)
    select $1,'SYN-'||i,'示例'||i,'Example '||i,'TERM','一','One' from generate_series(1,120) i`,[ws]);
  await q(`insert into product_cohorts(workspace_id,product_id,code,name_zh,name_en,status,capacity,target_enrollment)
    select $1,id,code||'-'||i,'示例','Parallel','ACTIVE',25,20 from products cross join generate_series(1,2) i where workspace_id=$1 and code like 'SYN-%'`,[ws]);
  const second=(await q("select product_id,id from product_cohorts where workspace_id=$1 and code='SYN-1-1'",[ws])).rows[0];
  await q(`insert into student_enrollments(workspace_id,cohort_id,student_id,owner_id,household_id)
    select $1,c.id,e.student_id,$2,$3 from product_cohorts c cross join student_enrollments e
    where c.workspace_id=$1 and c.code like 'SYN-%' and e.id=$4`,[ws,u,h,siblings[0]]);
  await q(`insert into opportunities(workspace_id,product_id,cohort_id,organization_id,title_zh,title_en,owner_id,created_by,expected_close_date,next_action_zh,next_action_en,
      stage,closed_at,won_evidence,lost_reason,amount,currency)
    select $1,product_id,id,$2,'示例','Test',$3,$3,'2026-03-03','跟进','Review',case when code like '%-1' then 'WON' else 'LOST' end,
      '2026-03-01T06:00Z','Synthetic evidence','Example reason',300,'USD' from product_cohorts where workspace_id=$1 and code like 'SYN-%'`,[ws,school,u]);
  await q(`insert into contracts(workspace_id,contract_number,organization_id,product_id,start_date,end_date,currency,contract_value,owner_id,created_by)
    select $1,code,$2,id,'2026-01-01','2027-01-01','USD',50,$3,$3 from products where workspace_id=$1 and code like 'SYN-%'`,[ws,school,u]);
  await q("insert into contracts(workspace_id,contract_number,organization_id,start_date,end_date,currency,contract_value,owner_id,created_by) values($1,'NO-PRODUCT',$2,'2026-01-01','2027-01-01','USD',999,$3,$3)",[ws,school,u]);
  await q(`insert into payments(workspace_id,contract_id,product_id,amount,currency,status,paid_at,reference,refunded_amount)
    select $1,id,product_id,40,'USD','CONFIRMED','2026-03-05',contract_number,5 from contracts
    where workspace_id=$1 and contract_number like 'SYN-%'`,[ws]);
  await q(`insert into refunds(workspace_id,refund_number,payment_id,amount,reason,status,refunded_at)
    select $1,'RF-'||reference,id,5,'Test adjustment','PAID','2026-04-12' from payments
    where workspace_id=$1 and reference like 'SYN-%'`,[ws]);
  await q(`insert into enrollment_attributions(workspace_id,enrollment_id,attribution_type,source_organization_id)
    select $1,e.id,'PRIMARY',$2 from student_enrollments e join product_cohorts c on c.id=e.cohort_id
    where e.workspace_id=$1 and c.code like 'SYN-%'`,[ws,school]);
  await q(`insert into student_success_cases(workspace_id,enrollment_id,owner_id,status)
    select $1,e.id,$2,'PLANNING' from student_enrollments e join product_cohorts c on c.id=e.cohort_id
    where e.workspace_id=$1 and c.code like 'SYN-%'`,[ws,u]);
  await q("set local role crm_app");
  assert.equal(await read({products:foreign}),null);
  assert.equal(await read({products:p,cohorts:second.id}),null);
  assert.equal((await read({...march,products:p+","+second.product_id})).totals.students,"3");
  const filter={...march,products:"",currency:"USD"};
  const result=await read(filter);
  assert.equal(result.total,121);
  assert.equal(result.rows.length,12);
  assert.equal(Number(result.totals.contracted),6000);
  assert.equal(result.totals.won,"120");
  assert.equal(result.totals.lost,"120");
  assert.equal(result.totals.enrollments,"243");
  assert.equal(result.totals.students,"3");
  assert.equal(result.totals.goals,"2");
  assert.equal(result.totals.achieved,"1");
  assert.equal(result.totals.outcomes,"1");
  assert.equal(result.totals.primary,"241");
  assert.equal(result.totals.assist,"1");
  assert.equal(result.partners.length,2);
  assert.equal((await read({...filter,group:"cohort"})).total,241);
  assert.equal((await read({...filter,page:11})).rows.length,1);
  assert.equal((await read({...filter,detail:"won",detailPage:10})).details.length,12);
  assert.equal((await read({...filter,picker:"cohort",search:"Parallel",page:20})).items.length,12);
  assert.equal(Number(result.totals.receipts),4800);
  assert.equal(Number(result.totals.collected),4200);
  assert.equal(result.totals.refunds,undefined);
  const april=await read({...filter,from:"2026-04-01",to:"2026-04-30"});
  assert.equal(april.totals.won,undefined);
  assert.equal(Number(april.totals.refunds),600);
  assert.equal(Number(april.totals.collected),4200);
  await as(finance);
  const limited=await read(filter,"FINANCE_SPECIALIST");
  assert.ok(!limited.allowed.includes("education")&&!limited.allowed.includes("sales"));
  assert.equal(limited.totals.students,undefined);
  await as(u);
  const list=async(board=false,search="")=>(await q(directorySql,[ws,"ALL",search,"USD",board,board?24:10,1,1,1,1,1,p])).rows[0];
  const catalog=await list();
  assert.equal(catalog.total,121);
  assert.equal(catalog.records.length,11);
  assert.ok(catalog.records.every(item=>!("purchasers" in item)));
  const board=await list(true);
  assert.equal(board.ranked,120);
  assert.equal(board.records.filter(r=>r.section===2).length,24);
  assert.equal((await list(false,"SYN-1-")).total,0);
  assert.equal((await q(buyersSql,[p,ws,0])).rows[0].contractId,contract);
  const start=performance.now();
  const measured=await read(filter);
  const elapsed=performance.now()-start;
  const plan=(await q("explain (analyze,buffers,format json) "+performanceSql,
    [ws,[],[],false,false,"USD",filter.from,filter.to,null,0,true,true,true,true,true,true,true,true,0,"SUPER_ADMIN"])).rows[0]["QUERY PLAN"][0];
  console.log("PASS multi-product, mixed currency, enrollment, goal, distinct attribution and finance roles",
    {ms:elapsed,planMs:plan["Execution Time"],hits:plan.Plan["Shared Hit Blocks"],bytes:Buffer.byteLength(JSON.stringify(measured))});
  if(process.env.PERFORMANCE_PLAN==="1")console.log("Plan",JSON.stringify(plan));
}
