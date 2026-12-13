/* eslint-disable @typescript-eslint/no-require-imports */
const assert=require("node:assert/strict");

module.exports=async function salesAndService(j){
  const {id,one,log,h,p,c,campus,contacts,ref,grant,staff:{review,sales,finance,intake,advisor}}=j;
  const lead=id(),schoolLead=id();
  const leads="/api/leads",education="/api/education",money="/api/finance",registrations="/api/enrollments";
  const open={operation:"create",nameEn:"Family project",score:0,source:"INQUIRY",status:"NEW"};
  await review.post(leads,{...open,id:schoolLead,type:"SCHOOL",organizationId:campus,poolVisibility:"WORKSPACE_PUBLIC",requestKey:id()});
  await sales.post(leads+"/"+schoolLead+"/claim",{expectedRevision:1,requestKey:id()});
  await review.post(leads,{...open,id:lead,type:"HOUSEHOLD",householdId:h,requestKey:id()});
  await review.post(leads+"/"+lead+"/reassign",{ownerId:sales.id,expectedRevision:1,reason:"Family territory",requestKey:id()});
  const qualify=async(actor,key)=>{
    const {item}=await actor.get(leads+"?id="+key);
    assert.equal(item.owner_id,actor.id);
    await actor.post(leads,{operation:"update",id:key,expectedRevision:item.revision,status:"QUALIFIED",score:70,
      nextAction:"Review course options",note:"Confirmed educational inquiry",requestKey:id()});
  };
  await qualify(sales,lead);
  log("A/G HTTP school claim and private household assignment",{lead,schoolLead});
  const pupils=[];
  for(const [i,contactId] of contacts.entries()){
    await grant(contactId,sales,"READ");
    await sales.post(education,{operation:"saveHouseholdMember",householdId:h,contactId,role:["STUDENT","STUDENT","PARENT","OTHER"][i],primary:i===2,requestKey:id()});
    if(i>=2)continue;
    assert.equal((await one("select count(*)::int n from students where person_id=$1",[contactId])).n,0);
    const data={operation:"createStudent",personId:contactId,grade:"Foundation",academicYear:"2024",studentNumber:ref+i,householdId:h,requestKey:id()};
    const {item}=await sales.post(education,data);
    assert.equal((await sales.post(education,data)).item.id,item.id);
    assert.equal((await one("select id from students where person_id=$1 and household_id=$2",[contactId,h])).id,item.id);
    pupils.push(item.id);
  }
  const [student,second]=pupils;
  await sales.post(education,{operation:"saveStudentGuardian",studentId:student,contactId:j.parent,relationship:"GUARDIAN",primary:true,legalAuthority:true});
  await sales.post(education,{operation:"saveStudentGuardian",studentId:second,contactId:j.relative,relationship:"RELATIVE",legalAuthority:false});
  const convert=async(actor,key,productId,cohortId)=>{
    const cmd={operation:"convert",id:key,amount:500,currency:"CNY",titleEn:"Bridge inquiry",productId,cohortId,requestKey:id()};
    const {item}=await actor.post(leads,cmd);
    assert.ok(item.id);
    assert.equal((await actor.post(leads,cmd)).item.id,item.id);
    assert.equal((await one("select cohort_id from opportunities where id=$1 and product_id=$2",[item.id,productId])).cohort_id,cohortId);
    return item.id;
  };
  const opportunity=await convert(sales,lead,p,c);
  log("A explicit student identity and conversion replay",{student,second,opportunity});
  const approve=async(type,objectId)=>{
    const {id:key,requester_id}=await one("select id,requester_id from approval_requests where business_object_id=$1 and request_type=$2 and status='PENDING'",[objectId,type]);
    const item=(await review.get("/api/approvals?scope=reviewable")).items.find(item=>item.id===key);
    assert.ok(item?.canDecide,type);
    assert.notEqual(requester_id,review.id);
    const decision=await review.post("/api/approvals/"+key+"/decision",{decision:"APPROVED",expectedReviewToken:item.reviewToken,requestKey:id(),comment:"Checked service terms and evidence"});
    assert.equal(decision.item.executionStatus,"SUCCEEDED");
    assert.equal((await one("select status from approval_requests where id=$1",[key])).status,"APPROVED");
    log("G independent "+type+" approval via HTTP",{key});
  };
  const financial=async(actor,operation,fields)=>{
    const {item}=await actor.post(money,{operation,...fields});
    return Array.isArray(item)?item[0]:item;
  };
  const quote=(await financial(sales,"createQuote",{quote_no:"Q-"+ref,target_household:h,target_opportunity:opportunity,target_product:p,
    target_cohort:c,quote_currency:"CNY",quote_subtotal:550,quote_discount:50,valid_through:"2099-01-01",requestKey:id()})).id;
  assert.ok(quote);
  await financial(sales,"submitQuote",{target_quote:quote,business_reason:"Family discount"});
  await approve("QUOTE_DISCOUNT",quote);
  const acceptance={target_quote:quote,requestKey:id()};
  await financial(sales,"acceptQuote",acceptance);
  await financial(sales,"acceptQuote",acceptance);
  assert.equal((await one("select status from quotes where id=$1",[quote])).status,"ACCEPTED");
  const contract=(await financial(sales,"convertQuote",{target_quote:quote,contract_no:"C-"+ref,period_start:"2024-01-01",period_end:"2025-12-31"})).id;
  assert.ok(contract);
  await sales.post("/api/approvals",{type:"CONTRACT_SIGN",objectType:"CONTRACT",objectId:contract,reason:"Verified agreement"});
  await approve("CONTRACT_SIGN",contract);
  const terms=await one("select status,contract_value::int amount,start_date::text starts,end_date::text through from contracts where quote_id=$1",[quote]);
  assert.equal(terms.status,"ACTIVE");
  assert.equal(terms.amount,500);
  const current=async()=> (await sales.get("/api/contracts?focus="+contract)).items.find(x=>x.id===contract);
  const term=await current();
  const expected=await j.command(sales,"select end_date-current_business_date()::date days from contracts where id=$1",[contract]);
  j.checkTerm=()=>{
    assert.ok(term.days<0);
    assert.equal(term.days,expected.days);
    assert.equal(term.start,terms.starts);
    assert.equal(term.end,terms.through);
  };
  log("A accepted quote, approved contract beyond its calendar term",{contract,quote,terms,days:term.days,readEnd:term.end});
  // One recipient cannot read the sales opportunity. Use the approved shared
  // contract for that registration. Never remove the source from an existing one.
  const enrollmentData=(student_id,owner_id,opportunity_id=null,cohort_id=c)=>({student_id,owner_id,opportunity_id,cohort_id,
    sales_owner_id:sales.id,household_id:h,status:"ACTIVE",enrolled_at:"2024-01-01T00:00:00Z",
    completed_at:null,withdrawn_at:null,withdrawal_reason:""});
  const enroll=async(data,key=id(),expectedRevision=null)=>{
    const input={id:key,expectedRevision,requestKey:id(),data};
    const {item}=await sales.post(registrations,input);
    assert.equal(item.id,key);
    assert.equal((await sales.post(registrations,input)).item.id,key);
    return item;
  };
  const first=await enroll(enrollmentData(student,intake.id));
  const sibling=await enroll(enrollmentData(second,sales.id,opportunity));
  const link="/api/contracts/"+contract+"/enrollments";
  await sales.post(link,{operation:"link-batch",items:[first,sibling].map(x=>({id:id(),enrollmentId:x.id})),requestKey:id()});
  assert.equal((await sales.get(link)).items.length,2);
  await finance.get(registrations+"?studentId="+student,403);
  await intake.get(money,403);
  assert.equal((await j.command(sales,"select count(*)::int n from enrollment_contract_finance where contract_id=$1 and active_enrollment_link_count=2",[contract])).n,2);
  const schedule=(await financial(sales,"saveReceivables",{target_contract:contract,installments:[{dueDate:"2024-01-10",amount:500}]})).id;
  const pay=async(amount,requestKey)=>financial(finance,"recordPayment",{target_contract:contract,target_schedule:schedule,payment_amount:amount,
    payment_currency:"CNY",payment_reference:"Fictional "+requestKey,paid_on:"2024-01-12T00:00:00Z",requestKey});
  const k=id(),payment=(await pay(100,k)).id;
  assert.ok(payment);
  assert.equal((await pay(100,k)).id,payment);
  assert.notEqual((await pay(200,id())).id,payment);
  const refund=(await financial(sales,"requestRefund",{target_payment:payment,refund_amount:25,refund_reason:"Partial service adjustment",requestKey:id()})).id;
  await approve("REFUND",refund);
  await financial(review,"completeRefund",{target_refund:refund,receipt:"Synthetic receipt "+ref});
  const snapshot=async()=>j.command(sales,"select contracted,receivable,collected,refunded,outstanding from contract_finance_snapshot where contract_id=$1",[contract]);
  const amounts=await snapshot();
  assert.deepEqual([amounts.contracted,amounts.receivable,amounts.collected,amounts.refunded].map(Number),[500,500,275,25]);
  assert.ok(Number(amounts.outstanding)>0);
  log("A/G independent payment, replay, approved refund and two registrations",{enrollment:first.id,sibling:sibling.id,amounts});
  Object.assign(j,{student,second,opportunity,contract,quote,first,siblingEnrollment:sibling,snapshot,amounts,qualify,convert,enroll,enrollmentData});
  await grant(j.person,advisor,"READ");
};
