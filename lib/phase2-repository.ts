import {qualityDefaults,type QualityFilters} from "./quality-contract";
import {applyReportFilter,type ReportFilter} from "./management-trend-contract";
import { databaseJson, databaseRequest, DatabaseRequestError } from "./db/gateway";
import {z} from "zod";

export type TimelineEvent={occurredAt:string;type:string;entityId:string;titleZh:string;titleEn:string;summary:string;metadata:Record<string,unknown>};
export type TimelinePage={items:TimelineEvent[];total:number;page:number;pageSize:number};
export type Organization360={id:string;nameZh:string;nameEn:string;status:string;city:string;curriculum:string;completeness:number;timeline:TimelinePage};

export async function loadOrganization360(id:string,page=1,pageSize=20,types:string[]=[]):Promise<Organization360>{
  const organizations=await databaseJson<Array<{id:string;name_zh:string;name_en:string;status:string;city:string;curriculum:string;completeness:number}>>(`/db/table/organizations?select=id,name_zh,name_en,status,city,curriculum,completeness&id=eq.${id}&limit=1`);
  if(!organizations[0])throw new Error("ORGANIZATION_NOT_FOUND");
  const timeline=await databaseJson<TimelinePage>("/db/rpc/customer_timeline",{method:"POST",body:JSON.stringify({target_organization:id,page_number:page,page_size:pageSize,event_types:types.length?types:null})});
  const organization=organizations[0];return{id:organization.id,nameZh:organization.name_zh,nameEn:organization.name_en,status:organization.status,city:organization.city,curriculum:organization.curriculum,completeness:organization.completeness,timeline};
}

export type ConsentRecord={id:string;channel:string;purpose:string;status:string;source:string;evidenceNote:string;obtainedAt:string|null;revokedAt:string|null;retentionUntil:string|null;quietStart:string|null;quietEnd:string|null};
export type ConsentChange={id:string;channel:string;purpose:string;status:string;source:string;effective_at:string;retention_until:string|null;recorded_by:string;recorded_at:string};
export type ContactPrivacy={canManageConsent?:boolean;consentHistory?:ConsentChange[];id:string;nameZh:string;nameEn:string;email:string;phone:string;title:string;contactType:string;recordStatus:string;contactStatus:string;communicationLevel:number;notesMarkdown:string;ownerId:string|null;ownerName:string;preferredContactMethod:string;preferredLanguage:string;acquisitionSource:string;decisionRole:string;tags:string[];nextFollowUpAt:string|null;households:Array<{id:string;nameZh:string;nameEn:string;role:string;primary:boolean}>;doNotContact:boolean;doNotContactReason:string;consents:ConsentRecord[]};
export async function loadContactPrivacy(id:string):Promise<ContactPrivacy>{
  const contacts=await databaseJson<Array<{id:string;name_zh:string;name_en:string;email:string|null;phone:string|null;title:string;contact_type:string;status:string;contact_status:string;communication_level:number;notes_markdown:string;owner_id:string|null;preferred_contact_method:string;preferred_language:string;acquisition_source:string;decision_role:string;tags:string[];next_follow_up_at:string|null;do_not_contact:boolean;do_not_contact_reason:string}>>(`/db/table/contacts?select=id,name_zh,name_en,email,phone,title,contact_type,status,contact_status,communication_level,notes_markdown,owner_id,preferred_contact_method,preferred_language,acquisition_source,decision_role,tags,next_follow_up_at,do_not_contact,do_not_contact_reason&id=eq.${encodeURIComponent(id)}&limit=1`);const contact=contacts[0];if(!contact)throw new DatabaseRequestError(404,"CONTACT_NOT_FOUND","Contact unavailable");
  const [consents,memberships,owners]=await Promise.all([databaseJson<Array<{id:string;channel:string;purpose:string;status:string;source:string;evidence_note:string;obtained_at:string|null;revoked_at:string|null;retention_until:string|null;quiet_hours_start:string|null;quiet_hours_end:string|null}>>(`/db/table/contact_consents?select=*&contact_id=eq.${id}&order=channel,purpose`),databaseJson<Array<{member_role:string;primary_contact:boolean;households:{id:string;name_zh:string;name_en:string}|null}>>(`/db/table/household_members?select=member_role,primary_contact,households:households!household_members_household_id_fkey(id,name_zh,name_en)&contact_id=eq.${id}`),contact.owner_id?databaseJson<Array<{display_name_zh:string;display_name_en:string}>>(`/db/table/user_profiles?select=display_name_zh,display_name_en&user_id=eq.${contact.owner_id}&limit=1`):Promise.resolve([])]);
  const access=await databaseJson<{canEdit:boolean}>("/db/rpc/contact_access_snapshot",{method:"POST",body:JSON.stringify({identity:id})});
  const consentHistory=await databaseJson<ConsentChange[]>(`/db/table/contact_consent_events?select=id,channel,purpose,status,source,effective_at,retention_until,recorded_by,recorded_at&contact_id=eq.${id}&order=recorded_at.desc&limit=100`);
  const owner=owners[0];return{canManageConsent:access.canEdit,consentHistory,id:contact.id,nameZh:contact.name_zh,nameEn:contact.name_en,email:contact.email??"",phone:contact.phone??"",title:contact.title,contactType:contact.contact_type,recordStatus:contact.status,contactStatus:contact.contact_status,communicationLevel:Number(contact.communication_level),notesMarkdown:contact.notes_markdown,ownerId:contact.owner_id,ownerName:owner?`${owner.display_name_zh} / ${owner.display_name_en}`:"—",preferredContactMethod:contact.preferred_contact_method,preferredLanguage:contact.preferred_language,acquisitionSource:contact.acquisition_source,decisionRole:contact.decision_role,tags:contact.tags??[],nextFollowUpAt:contact.next_follow_up_at,households:memberships.flatMap(item=>item.households?[{id:item.households.id,nameZh:item.households.name_zh,nameEn:item.households.name_en,role:item.member_role,primary:item.primary_contact}]:[]),doNotContact:contact.do_not_contact,doNotContactReason:contact.do_not_contact_reason,consents:consents.map(item=>({id:item.id,channel:item.channel,purpose:item.purpose,status:item.status,source:item.source,evidenceNote:item.evidence_note,obtainedAt:item.obtained_at,revokedAt:item.revoked_at,retentionUntil:item.retention_until,quietStart:item.quiet_hours_start,quietEnd:item.quiet_hours_end}))};
}
export async function saveContactConsent(input:{contactId:string;channel:string;purpose:string;status:string;source:string;evidence?:string;retentionUntil?:string|null;quietStart?:string|null;quietEnd?:string|null}){return databaseJson("/db/rpc/save_contact_consent",{method:"POST",body:JSON.stringify({target_contact:input.contactId,target_channel:input.channel,target_purpose:input.purpose,target_status:input.status,consent_source:input.source,evidence:input.evidence??"",retained_until:input.retentionUntil||null,quiet_start:input.quietStart||null,quiet_end:input.quietEnd||null})});}
export async function setContactDoNotContact(id:string,enabled:boolean,reason:string){return databaseJson(`/db/table/contacts?id=eq.${id}`,{method:"PATCH",headers:{Prefer:"return=representation"},body:JSON.stringify({do_not_contact:enabled,do_not_contact_reason:enabled?reason:"",updated_at:new Date().toISOString()})});}

type QuoteRow={id:string;product_id:string|null;cohort_id:string|null;revision:number;quote_number:string;organization_id:string|null;household_id:string|null;buyer_contact_id:string|null;representative_contact_id:string|null;currency:string;valid_until:string;status:string;current_version:number;created_at:string};
type QuoteVersionRow={quote_id:string;version:number;subtotal:number;discount_amount:number;total_amount:number;terms_zh:string;terms_en:string;bundle_id:string|null;bundle_version:number|null;base_currency:string|null;base_total_amount:number|null};
export type QuoteRecord={id:string;productId?:string|null;cohortId?:string|null;revision?:number;cohortZh?:string;cohortEn?:string;number:string;organizationId:string|null;householdId?:string|null;buyerContactId?:string|null;representativeName?:string;organizationZh:string;organizationEn:string;currency:string;validUntil:string;status:string;version:number;subtotal:number;discount:number;total:number;termsZh:string;termsEn:string;bundleId:string|null;bundleVersion:number|null;baseCurrency:string|null;baseTotal:number|null;createdAt:string};
export type ReceivableRecord={id:string;contractId:string;contractNumber:string;installment:number;dueDate:string;amount:number;paidAmount:number;status:string;currency:string};
export type RefundRecord={id:string;number:string;paymentId:string;amount:number;reason:string;status:string;receipt:string;createdAt:string};
type PaymentPayer={type:"CONTACT"|"ORGANIZATION";nameZh:string;nameEn:string};
type PaymentPayerRow={payment_id:string;payer_type:PaymentPayer["type"];name_zh:string;name_en:string};
export type PaymentRecord={id:string;contractId:string;scheduleId:string|null;amount:number;refundedAmount:number;currency:string;status:string;reference:string;paidAt:string|null;payer?:PaymentPayer|null};
export type ReconciliationRecord={id:string;contractId:string;paymentId:string|null;expected:number;actual:number;difference:number;status:string;reason:string;updatedAt:string;payer?:PaymentPayer|null};
export type ContractFinanceRecord={id:string;number:string;currency:string;value:number;status:string;hasSchedule:boolean};
export type FinanceRiskSummary={
  openReceivables:number;
  overdueReceivables:number;
  pendingRefunds:number;
  reconciliationExceptions:number;
};
export type FinanceOverview={
  collectionSeries?:Array<{currency:string;month:string;scheduled:string;settled:string}>;
  quotes:QuoteRecord[];
  quoteTotal:number;
  contracts:ContractFinanceRecord[];
  contractTotal:number;
  receivables:ReceivableRecord[];
  receivableTotal:number;
  payments:PaymentRecord[];
  paymentTotal:number;
  refunds:RefundRecord[];
  refundTotal:number;
  reconciliations:ReconciliationRecord[];
  reconciliationTotal:number;
  pageSize:number;
  risk:FinanceRiskSummary;
  products:Array<{id:string;code:string;nameZh:string;nameEn:string}>;
  bundles:Array<{id:string;code:string;nameZh:string;nameEn:string;version:number}>;
  exchangeRates:Array<{id:string;base:string;quote:string;rate:number;source:string;effectiveAt:string}>;
};
type FinancePages={
  quotePage?:number;
  contractPage?:number;
  receivablePage?:number;
  paymentPage?:number;
  refundPage?:number;
  reconciliationPage?:number;
};
type ContractRow={id:string;contract_number:string;currency:string;contract_value:number;status:string};
type ReceivableRow={id:string;contract_id:string;installment_number:number;due_date:string;amount:number;paid_amount:number;status:string};
type PaymentRow={id:string;contract_id:string;receivable_schedule_id:string|null;amount:number;refunded_amount:number;currency:string;status:string;reference:string|null;paid_at:string|null};
type RefundRow={id:string;refund_number:string;payment_id:string;amount:number;reason:string;status:string;receipt_reference:string|null;created_at:string};
type ReconciliationRow={id:string;contract_id:string;payment_id:string|null;expected_amount:number;actual_amount:number;difference:number;status:string;reason:string;updated_at:string};

async function fetchFinancePage<T>(path:string,page:number,pageSize:number){
  const response=await databaseRequest(path,{headers:{Prefer:"count=exact",Range:`${(page-1)*pageSize}-${page*pageSize-1}`}});
  const items=await response.json() as T[];
  return{items,total:Number((response.headers.get("content-range")??`*/${items.length}`).split("/")[1]??items.length)};
}

async function countFinanceRows(path:string){
  const response=await databaseRequest(path,{headers:{Prefer:"count=exact",Range:"0-0"}});
  await response.json();
  return Number((response.headers.get("content-range")??"*/0").split("/")[1]??0);
}

export async function loadFinanceOverview(options:{query?:string;page?:number;pageSize?:number;quoteId?:string}&FinancePages&{studentId?:string;productId?:string;cohortId?:string;enrollmentId?:string;buyerType?:string;buyerId?:string;reportFilter?:ReportFilter}={}):Promise<FinanceOverview>{
  const pageSize=Math.min(50,Math.max(5,options.pageSize??10));
  const page=(value:number|undefined)=>Math.max(1,value??1);
  const quotePage=page(options.quotePage??options.page);
  const quoteParams=new URLSearchParams({select:"id,product_id,cohort_id,revision,quote_number,organization_id,household_id,buyer_contact_id,representative_contact_id,currency,valid_until,status,current_version,created_at",order:"created_at.desc"});
  const query=(options.query??"").replace(/[*,()]/g," ").trim();
  if(options.quoteId){quoteParams.set("id",`eq.${z.uuid().parse(options.quoteId)}`);quoteParams.set("archived_at","is.null");}
  if(query)quoteParams.set("quote_number",`ilike.*${query}*`);
  const context=Object.fromEntries((["studentId","productId","cohortId","enrollmentId"] as const).flatMap(key=>options[key]?[[key,options[key]]]:[]));
  const financePath=(path:string)=>{
    if(!Object.keys(context).length&&!options.reportFilter&&!options.buyerType)return path;
    const url=new URL(path,"http://database.local");
    const table=url.pathname.split("/").pop()!;
    url.pathname="/db/table/finance_customer_"+table;
    if(options.buyerType){url.searchParams.set("buyer_type","eq."+options.buyerType);if(options.buyerId)url.searchParams.set("buyer_id","eq."+options.buyerId);}
    if(Object.keys(context).length)url.searchParams.set("enrollment_contexts","cs."+JSON.stringify([context]));
    if(options.reportFilter&&table==="payments")applyReportFilter(url.searchParams,options.reportFilter);
    return url.pathname+"?"+url.searchParams;
  };
  if(options.buyerType){const key=options.buyerType==="CONTACT"?"buyer_contact_id":options.buyerType==="HOUSEHOLD"?"household_id":"organization_id";quoteParams.set(key,options.buyerId?"eq."+options.buyerId:"not.is.null");}
  if(options.studentId||options.enrollmentId)quoteParams.set("id","eq.00000000-0000-0000-0000-000000000000");
  if(options.productId)quoteParams.set("product_id","eq."+options.productId);
  if(options.cohortId)quoteParams.set("cohort_id","eq."+options.cohortId);
  const [
    quoteResult,
    contractResult,
    receivableResult,
    paymentResult,
    refundResult,
    reconciliationResult,
    openReceivables,
    overdueReceivables,
    pendingRefunds,
    reconciliationExceptions,
    productRows,
    bundleRows,
    rateRows,
  ]=await Promise.all([
    fetchFinancePage<QuoteRow>(`/db/table/quotes?${quoteParams}`,quotePage,pageSize),
    fetchFinancePage<ContractRow>(financePath("/db/table/contracts?select=id,contract_number,currency,contract_value,status&order=updated_at.desc"),page(options.contractPage),pageSize),
    fetchFinancePage<ReceivableRow>(financePath("/db/table/receivable_schedules?select=id,contract_id,installment_number,due_date,amount,paid_amount,status&order=due_date.asc"),page(options.receivablePage),pageSize),
    fetchFinancePage<PaymentRow>(financePath("/db/table/payments?select=id,contract_id,receivable_schedule_id,amount,refunded_amount,currency,status,reference,paid_at&status=in.(CONFIRMED,REFUNDED)&order=paid_at.desc"),page(options.paymentPage),pageSize),
    fetchFinancePage<RefundRow>(financePath("/db/table/refunds?select=id,refund_number,payment_id,amount,reason,status,receipt_reference,created_at&order=created_at.desc"),page(options.refundPage),pageSize),
    fetchFinancePage<ReconciliationRow>(financePath("/db/table/reconciliation_items?select=id,contract_id,payment_id,expected_amount,actual_amount,difference,status,reason,updated_at&order=updated_at.desc"),page(options.reconciliationPage),pageSize),
    countFinanceRows(financePath("/db/table/receivable_schedules?select=id&status=neq.PAID")),
    countFinanceRows(financePath("/db/table/receivable_schedules?select=id&status=eq.OVERDUE")),
    countFinanceRows(financePath("/db/table/refunds?select=id&status=eq.PENDING_APPROVAL")),
    countFinanceRows(financePath("/db/table/reconciliation_items?select=id&status=not.in.(MATCHED,RESOLVED)")),
    databaseJson<Array<{id:string;code:string;name_zh:string;name_en:string}>>("/db/table/products?select=id,code,name_zh,name_en&active=eq.true&order=code"),
    databaseJson<Array<{id:string;code:string;name_zh:string;name_en:string;version:number}>>("/db/table/product_bundles?select=id,code,name_zh,name_en,version&active=eq.true&effective_to=is.null&order=code"),
    databaseJson<Array<{id:string;base_currency:string;quote_currency:string;rate:number;source:string;effective_at:string}>>("/db/table/exchange_rate_snapshots?select=id,base_currency,quote_currency,rate,source,effective_at&order=effective_at.desc&limit=100"),
  ]);
  const collectionSeries=await databaseJson<NonNullable<FinanceOverview["collectionSeries"]>>("/db/rpc/finance_collection_series",{method:"POST",body:JSON.stringify({filters:{...(options.buyerType?{buyerType:options.buyerType}:{}),...(options.buyerId?{buyerId:options.buyerId}:{}),enrollment:context}})});
  const quoteRows=quoteResult.items;
  const cohortIds=[...new Set(quoteRows.map(row=>row.cohort_id).filter(Boolean))];
  const cohortRows=cohortIds.length?await databaseJson<Array<{id:string;name_zh:string;name_en:string}>>('/db/table/product_cohorts?select=id,name_zh,name_en&id=in.('+cohortIds.join(',')+')'):[];
  const cohortMap=new Map(cohortRows.map(item=>[item.id,item]));
  const contractRows=contractResult.items;
  const receivableRows=receivableResult.items;
  const paymentRows=paymentResult.items;
  const refundRows=refundResult.items;
  const reconciliationRows=reconciliationResult.items;
  const quoteIds=quoteRows.map(item=>item.id);
  const organizationIds=[...new Set(quoteRows.map(item=>item.organization_id).filter(Boolean))];
  const relatedContractIds=[...new Set([
    ...contractRows.map(item=>item.id),
    ...receivableRows.map(item=>item.contract_id),
    ...paymentRows.map(item=>item.contract_id),
    ...reconciliationRows.map(item=>item.contract_id),
  ])];
  const householdIds=[...new Set(quoteRows.map(item=>item.household_id).filter(Boolean))];
  const personIds=[...new Set(quoteRows.flatMap(row=>[row.buyer_contact_id,row.representative_contact_id]).filter(Boolean))];
  const payerPaymentIds=[...new Set([...paymentRows.map(item=>item.id),...reconciliationRows.map(item=>item.payment_id)])].filter(Boolean);
  const [versions,organizations,relatedContracts,scheduleRows,households,people,payers]=await Promise.all([
    quoteIds.length?databaseJson<QuoteVersionRow[]>(`/db/table/quote_versions?select=quote_id,version,subtotal,discount_amount,total_amount,terms_zh,terms_en,bundle_id,bundle_version,base_currency,base_total_amount&quote_id=in.(${quoteIds.join(",")})&order=version.desc`):Promise.resolve([]),
    organizationIds.length?databaseJson<Array<{id:string;name_zh:string;name_en:string}>>(`/db/table/organizations?select=id,name_zh,name_en&id=in.(${organizationIds.join(",")})`):Promise.resolve([]),
    relatedContractIds.length?databaseJson<ContractRow[]>(`/db/table/contracts?select=id,contract_number,currency,contract_value,status&id=in.(${relatedContractIds.join(",")})`):Promise.resolve([]),
    contractRows.length?databaseJson<Array<{contract_id:string}>>(`/db/table/receivable_schedules?select=contract_id&contract_id=in.(${contractRows.map(item=>item.id).join(",")})`):Promise.resolve([]),
    householdIds.length?databaseJson<Array<{id:string;name_zh:string;name_en:string}>>(`/db/table/households?select=id,name_zh,name_en&id=in.(${householdIds.join(",")})`):Promise.resolve([]),
    personIds.length?databaseJson<Array<{id:string;name_zh:string;name_en:string}>>(`/db/table/contacts?select=id,name_zh,name_en&id=in.(${personIds.join(",")})`):Promise.resolve([]),
    payerPaymentIds.length?databaseJson<PaymentPayerRow[]>(`/db/table/trade_payment_payer_names?payment_id=in.(${payerPaymentIds.join(",")})`):Promise.resolve([]),
  ]);
  const payerMap=new Map(payers.map((item):[string,PaymentPayer]=>[item.payment_id,{type:item.payer_type,nameZh:item.name_zh,nameEn:item.name_en}]));
  const householdMap=new Map(households.map(item=>[item.id,item]));
  const versionMap=new Map<string,QuoteVersionRow>();
  versions.forEach(item=>{if(!versionMap.has(item.quote_id))versionMap.set(item.quote_id,item);});
  const orgMap=new Map(organizations.map(item=>[item.id,item]));
  const contractMap=new Map(relatedContracts.map(item=>[item.id,item]));
  const scheduled=new Set(scheduleRows.map(item=>item.contract_id));
  return{
    collectionSeries,quotes:quoteRows.map(item=>{const version=versionMap.get(item.id);const org=item.buyer_contact_id?people.find(p=>p.id===item.buyer_contact_id):item.household_id?householdMap.get(item.household_id):orgMap.get(item.organization_id!);return{id:item.id,productId:item.product_id,cohortId:item.cohort_id,revision:item.revision,cohortZh:cohortMap.get(item.cohort_id??"")?.name_zh,cohortEn:cohortMap.get(item.cohort_id??"")?.name_en,number:item.quote_number,organizationId:item.organization_id,householdId:item.household_id,buyerContactId:item.buyer_contact_id,representativeName:people.find(p=>p.id===item.representative_contact_id)?.name_zh||people.find(p=>p.id===item.representative_contact_id)?.name_en,organizationZh:org?.name_zh??"",organizationEn:org?.name_en??"",currency:item.currency,validUntil:item.valid_until,status:item.status,version:item.current_version,subtotal:Number(version?.subtotal??0),discount:Number(version?.discount_amount??0),total:Number(version?.total_amount??0),termsZh:version?.terms_zh??"",termsEn:version?.terms_en??"",bundleId:version?.bundle_id??null,bundleVersion:version?.bundle_version??null,baseCurrency:version?.base_currency??null,baseTotal:version?.base_total_amount===null||version?.base_total_amount===undefined?null:Number(version.base_total_amount),createdAt:item.created_at};}),
    quoteTotal:quoteResult.total,
    contracts:contractRows.map(item=>({id:item.id,number:item.contract_number,currency:item.currency,value:Number(item.contract_value),status:item.status,hasSchedule:scheduled.has(item.id)})),
    contractTotal:contractResult.total,
    receivables:receivableRows.map(item=>({id:item.id,contractId:item.contract_id,contractNumber:contractMap.get(item.contract_id)?.contract_number??item.contract_id.slice(0,8),installment:item.installment_number,dueDate:item.due_date,amount:Number(item.amount),paidAmount:Number(item.paid_amount),status:item.status,currency:contractMap.get(item.contract_id)?.currency??""})),
    receivableTotal:receivableResult.total,
    payments:paymentRows.map(item=>({id:item.id,contractId:item.contract_id,scheduleId:item.receivable_schedule_id,amount:Number(item.amount),refundedAmount:Number(item.refunded_amount),currency:item.currency,status:item.status,reference:item.reference??"",paidAt:item.paid_at,payer:payerMap.get(item.id)??null})),
    paymentTotal:paymentResult.total,
    refunds:refundRows.map(item=>({id:item.id,number:item.refund_number,paymentId:item.payment_id,amount:Number(item.amount),reason:item.reason,status:item.status,receipt:item.receipt_reference??"",createdAt:item.created_at})),
    refundTotal:refundResult.total,
    reconciliations:reconciliationRows.map(item=>({id:item.id,contractId:item.contract_id,paymentId:item.payment_id,expected:Number(item.expected_amount),actual:Number(item.actual_amount),difference:Number(item.difference),status:item.status,reason:item.reason,updatedAt:item.updated_at,payer:payerMap.get(item.payment_id??"")??null})),
    reconciliationTotal:reconciliationResult.total,
    pageSize,
    risk:{openReceivables,overdueReceivables,pendingRefunds,reconciliationExceptions},
    products:productRows.map(item=>({id:item.id,code:item.code,nameZh:item.name_zh,nameEn:item.name_en})),
    bundles:bundleRows.map(item=>({id:item.id,code:item.code,nameZh:item.name_zh,nameEn:item.name_en,version:Number(item.version)})),
    exchangeRates:rateRows.map(item=>({id:item.id,base:item.base_currency,quote:item.quote_currency,rate:Number(item.rate),source:item.source,effectiveAt:item.effective_at})),
  };
}
export async function financeOperation(input:Record<string,unknown>){
  const {operation,requestKey,payer,...body}=input;
  const rpcs:Record<string,string>={
    updateQuoteCohort:"update_quote_cohort",createQuote:requestKey?"create_customer_quote":"create_buyer_quote",
    submitQuote:"submit_quote",acceptQuote:"idempotent_accept_quote",convertQuote:"convert_quote_to_contract",
    saveReceivables:"save_receivable_schedule",recordPayment:requestKey?"record_trade_payment":"record_payment",
    requestRefund:"request_refund",completeRefund:"complete_refund",
  };
  const rpc=rpcs[String(operation)];
  if(!rpc)throw new Error("INVALID_FINANCE_OPERATION");
  if(operation==="createQuote"){
    for(const field of ["target_organization","target_household","target_opportunity","target_product","target_bundle","target_exchange_rate"]){
      body[field]??=null;
    }
    if(requestKey)body.p_request_key=requestKey;
  }
  if(operation==="acceptQuote"||operation==="updateQuoteCohort")body.p_request_key=requestKey;
  if((operation==="requestRefund"||operation==="recordPayment")&&requestKey)body.request_key=requestKey;
  if(operation==="recordPayment"&&payer){
    const party=payer as {type:"CONTACT"|"ORGANIZATION";id:string};
    if(party.type==="CONTACT")body.payer_contact=party.id;
    else body.payer_organization=party.id;
  }
  return databaseJson(`/db/rpc/${rpc}`,{method:"POST",body:JSON.stringify(body)});
}

export type ImportBatchRecord={id:string;resourceType:string;filename:string;status:string;total:number;valid:number;invalid:number;duplicates:number;applied:number;failed:number;createdAt:string;templateVersion?:string;executionContract?:string};
export type ImportRowRecord={id:string;batchId:string;rowNumber:number;normalized:Record<string,string>;status:string;errors:Array<{code:string;field?:string;reason?:string;row?:number;sheet?:string;column?:string}>;decision:string|null;duplicateId:string|null;score:number|null;reasons:string[];lastError:string|null;reviewRevision?:number;targetRevision?:string|null;templateVersion?:string;executionContract?:string};
export type ImportMappingProfile={id:string;resource:"CONTACTS"|"ORGANIZATIONS"|"HOUSEHOLDS"|"STUDENTS"|"COHORTS"|"ENROLLMENTS";name:string;mapping:Record<string,string>;updatedAt:string;templateVersion?:string;revision?:number};
export async function listImportBatches(page=1,pageSize=10){const start=(Math.max(1,page)-1)*pageSize;const response=await databaseRequest(`/db/table/import_batches?import_set_id=is.null&select=*&order=created_at.desc`,{headers:{Prefer:"count=exact",Range:`${start}-${start+pageSize-1}`}});const rows=await response.json() as Array<Record<string,unknown>>;const total=Number((response.headers.get("content-range")??"*/0").split("/")[1]??rows.length);return{items:rows.map(mapImportBatch),total};}
export function mapImportBatch(item:Record<string,unknown>):ImportBatchRecord{return{id:String(item.id),resourceType:String(item.resource_type),filename:String(item.original_filename),status:String(item.status),total:Number(item.total_rows),valid:Number(item.valid_rows),invalid:Number(item.invalid_rows),duplicates:Number(item.duplicate_rows),applied:Number(item.applied_rows),failed:Number(item.failed_rows),createdAt:String(item.created_at),templateVersion:String(item.template_version??"LEGACY_UNVERSIONED"),executionContract:String(item.execution_contract??"LEGACY_SQL")};}
export async function listImportRows(batchId:string,page=1,pageSize=50){const size=Math.min(100,Math.max(1,pageSize)),start=(Math.max(1,page)-1)*size;const response=await databaseRequest(`/db/table/import_rows?select=*&batch_id=eq.${batchId}&order=row_number.asc`,{headers:{Prefer:"count=exact",Range:`${start}-${start+size-1}`}});const rows=await response.json() as Array<Record<string,unknown>>;return{items:rows.map(item=>({id:String(item.id),batchId:String(item.batch_id),rowNumber:Number((item.source_location as {row?:number})?.row??item.row_number),normalized:flattenImportRow(item.normalized_data),reviewRevision:Number(item.review_revision??1),targetRevision:item.target_revision?String(item.target_revision):null,templateVersion:(item.normalized_data as {patch?:unknown})?.patch?"2":"LEGACY_UNVERSIONED",status:String(item.status),errors:item.errors as Array<{code:string}>,decision:item.decision?String(item.decision):null,duplicateId:item.duplicate_entity_id?String(item.duplicate_entity_id):null,score:item.duplicate_score===null?null:Number(item.duplicate_score),reasons:item.duplicate_reasons as string[],lastError:item.last_error?String(item.last_error):null} satisfies ImportRowRecord)),total:Number((response.headers.get("content-range")??"*/0").split("/")[1]??rows.length),page:Math.max(1,page),pageSize:size};}
export async function importOperation(input:Record<string,unknown>){const operation=String(input.operation);const rpc=operation==="create"?"create_import_batch":operation==="decide"?"decide_import_row":operation==="repair"?"repair_import_row":operation==="process"?"process_import_batch":operation==="rollback"?"idempotent_rollback_import_batch":"";if(!rpc)throw new Error("INVALID_IMPORT_OPERATION");const {operation:_,requestKey,...body}=input;void _;if(operation==="rollback")body.p_request_key=requestKey;const result=await databaseJson<Record<string,unknown>>(`/db/rpc/${rpc}`,{method:"POST",body:JSON.stringify(body)});return operation==="decide"||operation==="repair"?result:mapImportBatch(result);}
export async function listImportMappingProfiles(resource?:string){const filter=resource?`&resource=eq.${encodeURIComponent(resource)}`:"";const rows=await databaseJson<Array<{id:string;resource:ImportMappingProfile["resource"];name:string;mapping:Record<string,string>;updated_at:string;template_version?:string;revision?:number}>>(`/db/table/import_mapping_profiles?select=id,resource,name,mapping,updated_at,template_version,revision${filter}&order=name`);return{items:rows.map(item=>({id:item.id,resource:item.resource,name:item.name,mapping:item.mapping,updatedAt:item.updated_at,templateVersion:item.template_version,revision:item.revision} satisfies ImportMappingProfile))};}
export async function saveImportMappingProfile(input:{resource:ImportMappingProfile["resource"];name:string;mapping:Record<string,string>}){const rows=await databaseJson<Array<{id:string;resource:ImportMappingProfile["resource"];name:string;mapping:Record<string,string>;updated_at:string;template_version?:string;revision?:number}>>("/db/table/import_mapping_profiles?on_conflict=workspace_id,owned_by,resource,template_version,name",{method:"POST",headers:{Prefer:"resolution=merge-duplicates,return=representation"},body:JSON.stringify({resource:input.resource,name:input.name,mapping:input.mapping,updated_at:new Date().toISOString()})});const item=rows[0];if(!item)throw new Error("IMPORT_MAPPING_SAVE_FAILED");return{id:item.id,resource:item.resource,name:item.name,mapping:item.mapping,updatedAt:item.updated_at,templateVersion:item.template_version,revision:item.revision} satisfies ImportMappingProfile;}

export type QualityIssue={revision?:number;id:string;ruleKey:string;entityType:string;entityId:string;severity:string;titleKey:string;details:Record<string,string>;status:string;assignedTo:string|null;resolution:string;lastSeenAt:string};
export async function listQualityIssues(options:{query?:string;page?:number;pageSize?:number;status?:string;severity?:string;assignment?:string;actorId?:string}={},request=databaseRequest){
 const filters={...qualityDefaults,q:options.query??"",status:options.status??"active",severity:options.severity??"all",assignment:options.assignment??"all"} as QualityFilters;
 const page=Math.max(1,options.page??1),pageSize=Math.max(1,Math.min(50,options.pageSize??10)),start=(page-1)*pageSize;
 const params=new URLSearchParams({select:"*",order:"last_seen_at.desc,id.asc"});
 if(filters.status==="active")params.set("status","in.(OPEN,ASSIGNED)");else if(filters.status!=="all")params.set("status",`eq.${filters.status}`);
 if(filters.severity!=="all")params.set("severity",`eq.${filters.severity}`);
 if(filters.assignment==="unassigned")params.set("assigned_to","is.null");
 if(filters.assignment==="mine"){if(!options.actorId)throw new Error("QUALITY_ACTOR_REQUIRED");params.set("assigned_to",`eq.${options.actorId}`);}
 const query=filters.q.replace(/[*,()]/g," ").trim().slice(0,100);if(query)params.set("or",`(rule_key.ilike.*${query}*,entity_type.ilike.*${query}*)`);
 const response=await request(`/db/table/data_quality_issues?${params}`,{headers:{Prefer:"count=exact",Range:`${start}-${start+pageSize-1}`}});
 const rows=await response.json() as Array<Record<string,unknown>>;
 return {items:rows.map(item=>({revision:Number(item.revision),id:String(item.id),ruleKey:String(item.rule_key),entityType:String(item.entity_type),entityId:String(item.entity_id),severity:String(item.severity),titleKey:String(item.title_key),details:(item.details??{}) as Record<string,string>,status:String(item.status),assignedTo:item.assigned_to?String(item.assigned_to):null,resolution:String(item.resolution_note??""),lastSeenAt:String(item.last_seen_at)} satisfies QualityIssue)),total:Number((response.headers.get("content-range")??"*/0").split("/")[1]??rows.length),page,pageSize};
}
export async function qualityOperation(input:{operation:"run"|"resolve";id?:string;resolution?:string;dismiss?:boolean}){return input.operation==="run"?databaseJson<number>("/db/rpc/run_data_quality_rules",{method:"POST",body:"{}"}):databaseJson("/db/rpc/resolve_data_quality_issue",{method:"POST",body:JSON.stringify({target_issue:input.id,resolution:input.resolution,dismiss:input.dismiss??false})});}

export type CalendarDeliveryRecord={id:string;appointmentId:string;email:string;name:string;type:string;version:number;status:string;attempts:number;lastError:string;deliveredAt:string|null};
export async function listCalendarDeliveries(appointmentId:string){const rows=await databaseJson<Array<{id:string;appointment_id:string;attendee_id:string;delivery_type:string;event_version:number;status:string;attempts:number;last_error:string|null;delivered_at:string|null}>>(`/db/table/calendar_deliveries?select=id,appointment_id,attendee_id,delivery_type,event_version,status,attempts,last_error,delivered_at&appointment_id=eq.${appointmentId}&order=created_at.desc`);const ids=[...new Set(rows.map(item=>item.attendee_id))];const attendees=ids.length?await databaseJson<Array<{id:string;email:string;name:string}>>(`/db/table/appointment_attendees?select=id,email,name&id=in.(${ids.join(",")})`):[];const map=new Map(attendees.map(item=>[item.id,item]));return rows.map(item=>({id:item.id,appointmentId:item.appointment_id,email:map.get(item.attendee_id)?.email??"",name:map.get(item.attendee_id)?.name??"",type:item.delivery_type,version:item.event_version,status:item.status,attempts:item.attempts,lastError:item.last_error??"",deliveredAt:item.delivered_at}));}

function flattenImportRow(data:unknown):Record<string,string>{
 const value=data as {patch?:Record<string,unknown>;profile?:Record<string,unknown>;operation?:string;targetReference?:string;expected?:{targetLabel?:string}};
 if(!value?.patch)return data as Record<string,string>;
 const display=(v:unknown)=>v===null?"__CLEAR__":Array.isArray(v)?v.join(","):String(v??"");
 return {targetLabel:value.expected?.targetLabel??"",operation:value.operation??"",targetReference:value.targetReference??"",...Object.fromEntries(Object.entries(value.patch).map(([k,v])=>[k,display(v)])),...Object.fromEntries(Object.entries(value.profile??{}).map(([k,v])=>["profile."+k,display(v)]))};
}
