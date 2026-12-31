import {commissionPrivacyRecords} from "./lib/commission-privacy-export.mjs";
import {studentSuccessPrivacyRecords} from "./lib/student-success-privacy-export.mjs";
import {leadPoolPrivacyRecords} from "./lib/lead-pool-privacy-export.mjs";
import {contactIntelligencePrivacyRecords} from "./lib/contact-intelligence-privacy-export.mjs";
import { createWorkerHeartbeat } from "./worker-heartbeat.mjs";
import { boundedWorkerInteger } from "./lib/bounded-concurrency.mjs";
import { workerJson } from "./lib/worker-database.mjs";
import {contractEnrollmentPrivacyRecords} from "./lib/contract-enrollment-privacy-export.mjs";
import { enrollmentPrivacyRecords } from "./lib/enrollment-privacy-export.mjs";
import { applicationPrivacyRecords } from "./lib/application-privacy-export.mjs";
import {workflowPrivacyRecords} from "./lib/workflow-privacy-export.mjs";
import { milestonePrivacyRecords, studentProgressPrivacyRecords } from "./lib/milestone-privacy-export.mjs";
import { workerObjectStore } from "./lib/worker-object-store.mjs";
import { createHash } from "node:crypto";
import {processContractExtraction} from "./lib/contract-extraction-worker.mjs";
import {processContractDocument} from "./lib/contract-document-worker.mjs";
import { readFile } from "node:fs/promises";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import writeXlsxFile from "write-excel-file/node";

const required=["WORKER_DATABASE_URL","OBJECT_STORAGE_PROVIDER"];
const missing=required.filter(key=>!process.env[key]);
if(missing.length)throw new Error(`Missing export-worker variables: ${missing.join(", ")}`);
const heartbeat=createWorkerHeartbeat("GENERATED_JOBS");
const workerId=process.env.WORKER_ID?.trim()||`generated-jobs:${process.pid}:${crypto.randomUUID()}`;
const exportFormats=new Set(["CSV","XLSX","PDF"]);
const artifactTypes={
  CSV:{extension:"csv",contentType:"text/csv; charset=utf-8"},
  XLSX:{extension:"xlsx",contentType:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"},
  PDF:{extension:"pdf",contentType:"application/pdf"},
};

async function request(path,options={}){return workerJson(path,options);}
const csvCell=value=>{const text=String(value??"");const safe=typeof value==="string"&&/^[=+@-]/.test(text)?`'${text}`:text;return`"${safe.replaceAll('"','""')}"`;};
const csv=rows=>`\uFEFF${rows.map(row=>row.map(csvCell).join(",")).join("\r\n")}\r\n`;

let notoFontRanges;
async function loadNotoFontRanges(){
  if(notoFontRanges)return notoFontRanges;
  const css=await readFile(new URL("../node_modules/@fontsource/noto-sans-sc/400.css",import.meta.url),"utf8");
  const ranges=[];
  const block=/src:\s*url\(\.\/files\/([^)]+\.woff2)\)[\s\S]*?unicode-range:\s*([^;]+);/g;
  for(const match of css.matchAll(block)){
    const intervals=match[2].split(",").map(value=>value.trim()).flatMap(value=>{
      const parsed=/^U\+([0-9a-f]+)(?:-([0-9a-f]+))?$/i.exec(value);
      return parsed?[[Number.parseInt(parsed[1],16),Number.parseInt(parsed[2]??parsed[1],16)]]:[];
    });
    ranges.push({file:match[1],intervals});
  }
  notoFontRanges=ranges;
  return ranges;
}
function splitCell(value,maxUnits){
  const text=String(value??"");
  if(!text)return[""];
  const lines=[];let current="";let units=0;
  for(const character of text){
    const width=character.codePointAt(0)>255?2:1;
    if(current&&units+width>maxUnits){lines.push(current);current="";units=0;}
    current+=character;units+=width;
  }
  if(current||!lines.length)lines.push(current);
  return lines;
}
async function pdf(rows){
  const document=await PDFDocument.create();
  document.registerFontkit(fontkit);
  const latin=await document.embedFont(StandardFonts.Helvetica);
  const fontCache=new Map();
  const ranges=await loadNotoFontRanges();
  const fontFor=async character=>{
    const point=character.codePointAt(0);
    if(point<=255)return latin;
    const source=ranges.find(item=>item.intervals.some(([from,to])=>point>=from&&point<=to));
    if(!source)return latin;
    if(!fontCache.has(source.file)){
      const bytes=await readFile(new URL(`../node_modules/@fontsource/noto-sans-sc/files/${source.file}`,import.meta.url));
      fontCache.set(source.file,await document.embedFont(bytes,{subset:true}));
    }
    return fontCache.get(source.file);
  };
  const drawText=async(page,text,x,y,size,color)=>{
    let cursor=x;let run="";let runFont;
    const flush=()=>{if(!run)return;page.drawText(run,{x:cursor,y,size,font:runFont,color});cursor+=runFont.widthOfTextAtSize(run,size);run="";};
    for(const rawCharacter of String(text??"")){
      const point=rawCharacter.codePointAt(0);
      const character=point>255&&!ranges.some(item=>item.intervals.some(([from,to])=>point>=from&&point<=to))?"?":rawCharacter;
      const characterFont=await fontFor(character);
      if(runFont&&runFont!==characterFont)flush();
      runFont=characterFont;run+=character;
    }
    flush();
  };
  const pageWidth=841.89,pageHeight=595.28,margin=24,fontSize=6.5,lineHeight=8.5;
  const columnCount=Math.max(1,rows[0]?.length??1);
  const columnWidth=(pageWidth-margin*2)/columnCount;
  const maxUnits=Math.max(5,Math.floor(columnWidth/fontSize*1.7));
  let page;let y;
  const addPage=()=>{
    page=document.addPage([pageWidth,pageHeight]);
    y=pageHeight-margin-lineHeight;
  };
  addPage();
  for(let rowIndex=0;rowIndex<rows.length;rowIndex+=1){
    const row=rows[rowIndex];
    const cells=Array.from({length:columnCount},(_,index)=>splitCell(row[index],maxUnits));
    const rowLines=Math.max(1,...cells.map(value=>value.length));
    const rowHeight=rowLines*lineHeight+4;
    if(y-rowHeight<margin){addPage();}
    if(rowIndex===0)page.drawRectangle({x:margin,y:y-rowHeight+2,width:pageWidth-margin*2,height:rowHeight,color:rgb(0.91,0.94,0.98)});
    for(let column=0;column<columnCount;column+=1){
      const x=margin+column*columnWidth+2;
      for(let line=0;line<cells[column].length;line+=1){
        await drawText(page,cells[column][line],x,y-line*lineHeight,fontSize,rgb(0.08,0.11,0.17));
      }
    }
    y-=rowHeight;
    page.drawLine({start:{x:margin,y:y+2},end:{x:pageWidth-margin,y:y+2},thickness:0.25,color:rgb(0.78,0.81,0.86)});
  }
  const bytes=await document.save();
  return Buffer.from(bytes);
}
async function artifact(rows,format){
  if(format==="XLSX"){
    const sheet=rows.map((row,rowIndex)=>row.map(value=>({
      value:String(value??""),
      type:String,
      wrap:true,
      fontWeight:rowIndex===0?"bold":undefined,
      backgroundColor:rowIndex===0?"#E8EEF7":undefined,
    })));
    return writeXlsxFile(sheet,{orientation:"landscape",stickyRowsCount:1,columns:rows[0]?.map(()=>({width:24}))??[]}).toBuffer();
  }
  if(format==="PDF")return pdf(rows);
  return csv(rows);
}

async function contractExport(job){
  const id=String(job.parameters?.objectId??"");
  const rows=await request(`/db/table/contracts?select=contract_number,start_date,end_date,currency,contract_value,status,relationship_level,organizations(name_zh,name_en),products(name_zh,name_en)&id=eq.${encodeURIComponent(id)}&workspace_id=eq.${job.workspace_id}&limit=1`);
  if(!rows[0])throw new Error("Contract not found");const item=rows[0];
  return [["Contract number","Organization (ZH)","Organization (EN)","Product (ZH)","Product (EN)","Start date","End date","Currency","Value","Status","Relationship level"],[item.contract_number,item.organizations?.name_zh,item.organizations?.name_en,item.products?.name_zh,item.products?.name_en,item.start_date,item.end_date,item.currency,item.contract_value,item.status,item.relationship_level]];
}
function periodRange(objectId){const match=/^(\d{4}-\d{2}-\d{2})_(month|quarter|year)_/.exec(objectId);if(!match)throw new Error("Invalid performance period");const start=new Date(`${match[1]}T00:00:00Z`);const end=new Date(start);if(match[2]==="month")end.setUTCMonth(end.getUTCMonth()+1);if(match[2]==="quarter")end.setUTCMonth(end.getUTCMonth()+3);if(match[2]==="year")end.setUTCFullYear(end.getUTCFullYear()+1);return{start:match[1],end:end.toISOString().slice(0,10)};}
async function performanceExport(job){
  const range=periodRange(String(job.parameters?.objectId??""));const ws=job.workspace_id;if(!ws)throw new Error("Export job workspace is missing");
  const rows=await requestAll("/db/rpc/performance_export_rows_v220",{method:"POST",body:JSON.stringify({target_workspace:ws,period_from:range.start,period_to:range.end})});
  return [["Staff ID","Name (ZH)","Name (EN)","Role","Team","Period start","Period end","Currency","Allocated target","Confirmed performance","Base currency","Exchange rate","Rate source","Rate effective at","Base target","Base actual"],...rows.map(item=>[item.staff_id,item.name_zh,item.name_en,item.staff_role,item.team,item.period_start,item.period_end,item.currency,item.allocated_target,item.confirmed_performance,item.base_currency,item.exchange_rate,item.rate_source,item.rate_effective_at,item.base_target,item.base_actual])];
}
async function filterContactExport(job,rows,key="id"){
  const allowed=new Set();
  for(let offset=0;offset<rows.length;offset+=1000){
    const result=await requestAll("/db/rpc/contact_export_allowed_rows",{method:"POST",workspaceId:job.workspace_id,body:JSON.stringify({target_job:job.id,target_ids:rows.slice(offset,offset+1000).map(row=>row[key])})});
    for(const row of result)allowed.add(row.id);
  }
  return rows.filter(row=>allowed.has(row[key]));
}
async function marketingContactsExport(job){
  const channel=String(job.parameters?.channel??"").toUpperCase();if(!["EMAIL","SMS","PHONE","WECHAT","WHATSAPP"].includes(channel))throw new Error("Invalid marketing channel");
  let rows=await requestAll(`/db/rpc/marketing_export_rows`,{
    method:"POST",
    body:JSON.stringify({target_workspace:job.workspace_id,export_channel:channel}),
    workspaceId:job.workspace_id,
  });
  rows=await filterContactExport(job,rows,"contact_id");
  return [["Contact ID","Name (ZH)","Name (EN)","Email","Phone","Authorized channel","Consent source","Obtained at","Retention until"],...rows.map(item=>[item.contact_id,item.name_zh,item.name_en,item.email,item.phone,item.channel,item.consent_source,item.obtained_at,item.retention_until])];
}
async function requestAll(path,options={}){
  const rows=[];
  const maximum=Math.max(10_000,Number(process.env.EXPORT_MAX_ROWS??250_000));
  for(let start=0;start<maximum;start+=500){
    const page=await request(path,{...options,headers:{...options.headers,Range:`${start}-${start+499}`}});
    rows.push(...page);
    if(page.length<500)break;
    if(start+500>=maximum)throw new Error(`EXPORT_ROW_LIMIT_EXCEEDED:${maximum}`);
  }
  return rows;
}
const exportValue=value=>value&&typeof value==="object"?JSON.stringify(value):value;
function appendPrivacyRecords(rows,resource,records){
  for(const record of records){
    const id=String(record.id??record.contact_id??record.student_id??"");
    for(const [field,value] of Object.entries(record))rows.push([resource,id,field,exportValue(value)]);
  }
}
async function privacyExport(job){
  const requestId=String(job.parameters?.privacyRequestId??"");
  const contactId=String(job.parameters?.contactId??"");
  if(!requestId||!contactId)throw new Error("Privacy export scope is missing");
  const [privacyRequests,contacts,consents,activities,appointments,memberships,guardianRelations,students]=await Promise.all([
    request(`/db/table/privacy_requests?select=id,request_type,request_note,decision_note,created_at,due_at&id=eq.${encodeURIComponent(requestId)}&workspace_id=eq.${job.workspace_id}&limit=1`),
    request(`/db/table/contacts?select=id,name_zh,name_en,contact_type,email,phone,title,status,decision_role,wechat_id,created_at,updated_at&id=eq.${encodeURIComponent(contactId)}&workspace_id=eq.${job.workspace_id}&limit=1`),
    requestAll(`/db/table/contact_consents?select=id,channel,purpose,status,source,evidence_note,obtained_at,revoked_at,retention_until,created_at,updated_at&contact_id=eq.${encodeURIComponent(contactId)}&workspace_id=eq.${job.workspace_id}&order=created_at`),
    requestAll(`/db/table/crm_activities?select=id,activity_type,occurred_at,summary_zh,summary_en,next_step_zh,next_step_en,created_at&contact_id=eq.${encodeURIComponent(contactId)}&workspace_id=eq.${job.workspace_id}&order=occurred_at`),
    requestAll(`/db/table/appointment_attendees?select=id,appointment_id,email,name,consent_confirmed,created_at&contact_id=eq.${encodeURIComponent(contactId)}&workspace_id=eq.${job.workspace_id}&order=created_at`),
    requestAll(`/db/table/household_members?select=id,household_id,member_role,primary_contact,created_at&contact_id=eq.${encodeURIComponent(contactId)}&workspace_id=eq.${job.workspace_id}&order=created_at`),
    requestAll(`/db/table/student_guardian_relationships?select=id,student_id,relationship_type,primary_guardian,emergency_contact,legal_authority,created_at&guardian_contact_id=eq.${encodeURIComponent(contactId)}&workspace_id=eq.${job.workspace_id}&order=created_at`),
    requestAll(`/db/table/students?select=id,student_number,birth_date,current_grade,academic_year,status,created_at,updated_at&person_id=eq.${encodeURIComponent(contactId)}&workspace_id=eq.${job.workspace_id}&order=created_at`),
  ]);
  if(!privacyRequests[0]||!contacts[0])throw new Error("Privacy export subject was not found");
  const academicRecords=students.length?await requestAll(`/db/table/student_academic_records?select=id,student_id,curriculum,grade,academic_year,valid_from,valid_to,status,created_at&student_id=in.(${students.map(item=>item.id).join(",")})&workspace_id=eq.${job.workspace_id}&order=created_at`):[];
  const [pathways,introducedReferrals,organizationContactRoles,applicationTasks]=await Promise.all([
    students.length?requestAll(`/db/table/student_pathways?select=id,student_id,program_type,target_organization_id,target_region,target_major,intake_date,application_deadline,language_test,language_score,stage,next_action,updated_at&student_id=in.(${students.map(item=>item.id).join(",")})&workspace_id=eq.${job.workspace_id}&order=updated_at`):[],
    requestAll(`/db/table/education_family_referrals?select=id,source_organization_id,introduced_by_contact_id,referred_on,status,updated_at&introduced_by_contact_id=eq.${encodeURIComponent(contactId)}&workspace_id=eq.${job.workspace_id}&order=updated_at`),
    requestAll(`/db/table/organization_business_profiles?select=id,primary_contact_id,updated_at&primary_contact_id=eq.${encodeURIComponent(contactId)}&workspace_id=eq.${job.workspace_id}&order=updated_at`),
    students.length?requestAll(`/db/table/student_application_tasks?select=id,student_id,application_id,title,due_on,status,next_action,updated_at&student_id=in.(${students.map(item=>item.id).join(",")})&workspace_id=eq.${job.workspace_id}&order=updated_at`):[],
  ]);
  const rows=[["Resource","Record ID","Field","Value"]];
  appendPrivacyRecords(rows,"privacy_request",privacyRequests);
  appendPrivacyRecords(rows,"contact",contacts);
  appendPrivacyRecords(rows,"uploaded_contract_document",await request("/db/rpc/upload_privacy_records",{method:"POST",body:JSON.stringify({job_id:job.id,token:job.lease_token})}));
  appendPrivacyRecords(rows,"generated_contract_document",await request("/db/rpc/document_privacy_records",{method:"POST",body:JSON.stringify({job_id:job.id,token:job.lease_token})}));
  appendPrivacyRecords(rows,"import_lineage",await request("/db/rpc/import_privacy_records",{method:"POST",body:JSON.stringify({job_id:job.id,token:job.lease_token})}));
  const customer=await request("/db/rpc/privacy_customer_records",{
    method:"POST",body:JSON.stringify({job_id:job.id,token:job.lease_token}),
  });
  if(!Array.isArray(customer.leads)||!Array.isArray(customer.opportunities))throw new Error("Invalid privacy customer scope");
  const leadContext=await leadPoolPrivacyRecords(requestAll,job.workspace_id,[...new Set(memberships.map(m=>m.household_id))],contactId,customer.leads);
  appendPrivacyRecords(rows,"household_lead",leadContext.leads.filter(lead=>lead.subject_type==="HOUSEHOLD"));
  appendPrivacyRecords(rows,"individual_lead",leadContext.leads.filter(lead=>lead.subject_type==="CONTACT"));
  appendPrivacyRecords(rows,"lead_assignment_history",leadContext.assignments);
  const [personalOpportunities,payerLinks]=await Promise.all([
    customer.opportunities,
    requestAll(`/db/table/trade_payment_payers?payer_contact_id=eq.${encodeURIComponent(contactId)}&workspace_id=eq.${job.workspace_id}&order=payment_id`),
  ]);
  appendPrivacyRecords(rows,"individual_opportunity",personalOpportunities.map(({id,title_zh,title_en,stage,created_at})=>({id,title_zh,title_en,stage,created_at})));
  appendPrivacyRecords(rows,"payment_payer",payerLinks.map(({payment_id})=>({id:payment_id,payer_contact_id:contactId})));
  const commercial=await contactIntelligencePrivacyRecords(requestAll,job.workspace_id,contactId);
  appendPrivacyRecords(rows,"contact_intelligence",commercial.intelligence);
  appendPrivacyRecords(rows,"contact_relationship",commercial.relationships);
  appendPrivacyRecords(rows,"consent",consents);
  appendPrivacyRecords(rows,"activity",activities);
  appendPrivacyRecords(rows,"appointment_attendee",appointments);
  appendPrivacyRecords(rows,"appointment_relation",await request("/db/rpc/calendar_privacy_records",{
    method:"POST",body:JSON.stringify({job_id:job.id,token:job.lease_token}),
  }));
  appendPrivacyRecords(rows,"household_membership",memberships);
  appendPrivacyRecords(rows,"guardian_relationship",guardianRelations);
  appendPrivacyRecords(rows,"student",students);
  const academic=await request("/db/rpc/academic_privacy_records",{
    method:"POST",body:JSON.stringify({job_id:job.id,token:job.lease_token}),
  });
  appendPrivacyRecords(rows,"academic_assessment_version",academic.versions);
  appendPrivacyRecords(rows,"academic_goal_measure",academic.measures);
  appendPrivacyRecords(rows,"academic_review_context",academic.reviews);
  appendPrivacyRecords(rows,"student_service_event",academic.serviceEvents);
  appendPrivacyRecords(rows,"student_service_decision",academic.serviceDecisions);
  appendPrivacyRecords(rows,"student_action_reference",academic.actionReferences);
  appendPrivacyRecords(rows,"student_processing_scope",academic.studentProcessing);
  appendPrivacyRecords(rows,"student_analysis_history",academic.studentAnalysis);
  appendPrivacyRecords(rows,"student_report",academic.studentReports);
  appendPrivacyRecords(rows,"guardian_report_access",academic.guardianAccess);
  appendPrivacyRecords(rows,"research_participation",academic.research);
  const enrollmentRecords=await enrollmentPrivacyRecords(requestAll,job.workspace_id,students.map(item=>item.id));
  appendPrivacyRecords(rows,"student_enrollment",enrollmentRecords.enrollments);
  if(privacyRequests[0].request_type==="EXPORT"){
    for(const row of await commissionPrivacyRecords(request,job,enrollmentRecords.enrollments.map(item=>item.id)))rows.push(row);
  }
  appendPrivacyRecords(rows,"contract_enrollment_link",await contractEnrollmentPrivacyRecords(requestAll,job.workspace_id,enrollmentRecords.enrollments.map(item=>item.id)));
  appendPrivacyRecords(rows,"student_enrollment_status_history",enrollmentRecords.history);
  appendPrivacyRecords(rows,"enrollment_attribution",enrollmentRecords.attributions);
  const success=await studentSuccessPrivacyRecords(requestAll,job.workspace_id,enrollmentRecords.enrollments.map(item=>item.id));
  appendPrivacyRecords(rows,"student_success_case",success.cases);
  appendPrivacyRecords(rows,"student_success_case_status_history",success.history);
  appendPrivacyRecords(rows,"student_success_goal",success.goals);
  appendPrivacyRecords(rows,"student_success_task_link",success.links);
  appendPrivacyRecords(rows,"student_success_checkin",success.checkins);
  appendPrivacyRecords(rows,"student_success_health_assessment",success.assessments);
  appendPrivacyRecords(rows,"student_success_risk_signal",success.risks);
  appendPrivacyRecords(rows,"student_success_risk_status_history",success.riskHistory);
  appendPrivacyRecords(rows,"student_success_intervention",success.interventions);
  appendPrivacyRecords(rows,"student_success_intervention_status_history",success.interventionHistory);
  appendPrivacyRecords(rows,"student_success_outcomes",success.outcomes);
  appendPrivacyRecords(rows,"success_crm_task",success.tasks);
  const applications=await applicationPrivacyRecords(requestAll,job.workspace_id,enrollmentRecords.enrollments.map(item=>item.id));
  appendPrivacyRecords(rows,"student_application",applications.applications);
  appendPrivacyRecords(rows,"student_application_status_history",applications.history);
  const milestones=await milestonePrivacyRecords(requestAll,job.workspace_id,enrollmentRecords.enrollments.map(item=>item.id));
  appendPrivacyRecords(rows,"admission_milestone",milestones.milestones);
  appendPrivacyRecords(rows,"admission_milestone_status_history",milestones.history);
  const progress=await studentProgressPrivacyRecords(requestAll,job.workspace_id,enrollmentRecords.enrollments.map(item=>item.id));
  appendPrivacyRecords(rows,"student_progress",progress.records);
  appendPrivacyRecords(rows,"student_progress_history",progress.history);
  const workflows=await workflowPrivacyRecords(requestAll,job.workspace_id,enrollmentRecords.enrollments.map(item=>item.id));
  appendPrivacyRecords(rows,"workflow_instance",workflows.instances);
  appendPrivacyRecords(rows,"workflow_step_instance",workflows.steps);
  appendPrivacyRecords(rows,"workflow_template_reference",workflows.templates);
  appendPrivacyRecords(rows,"academic_record",academicRecords);
  appendPrivacyRecords(rows,"student_pathway",pathways);
  appendPrivacyRecords(rows,"application_task",applicationTasks);
  appendPrivacyRecords(rows,"introduced_referral",introducedReferrals);
  appendPrivacyRecords(rows,"organization_contact_role",organizationContactRoles);
  return rows;
}
async function crmExport(job){
  const resource=String(job.parameters?.resource??"");
  const definitions={
    schools:{
      table:"organizations",
      select:"id,name_zh,name_en,city,curriculum,status,owner_id,key_contact_coverage,completeness,last_contact_at,updated_at",
      search:["name_zh","name_en","city","curriculum"],
      sort:{primary:"name_zh",secondary:"city",status:"status",meta:"key_contact_coverage",extra:"last_contact_at",completeness:"completeness"},
      header:["ID","Name (ZH)","Name (EN)","City","Curriculum","Status","Owner ID","Key contact coverage","Completeness","Last contact","Updated at"],
      row:item=>[item.id,item.name_zh,item.name_en,item.city,item.curriculum,item.status,item.owner_id,item.key_contact_coverage,item.completeness,item.last_contact_at,item.updated_at],
    },
    people:{
      table:"contacts",
      select:"id,name_zh,name_en,title,email,phone,status,owner_id,completeness,last_interaction_at,updated_at",
      search:["name_zh","name_en","title","email","phone"],
      sort:{primary:"name_zh",secondary:"title",status:"status",meta:"email",extra:"last_interaction_at",completeness:"completeness"},
      header:["ID","Name (ZH)","Name (EN)","Title","Email","Phone","Status","Owner ID","Completeness","Last interaction","Updated at"],
      row:item=>[item.id,item.name_zh,item.name_en,item.title,item.email,item.phone,item.status,item.owner_id,item.completeness,item.last_interaction_at,item.updated_at],
    },
    tasks:{
      table:"crm_tasks",
      select:"id,title_zh,title_en,related_type,related_label,status,priority,owner_id,due_at,sla_due_at,completed_at,updated_at",
      search:["title_zh","title_en","related_label"],
      sort:{primary:"title_zh",secondary:"related_label",status:"status",meta:"owner_id",extra:"due_at",completeness:"updated_at"},
      header:["ID","Title (ZH)","Title (EN)","Related type","Related record","Status","Priority","Owner ID","Due at","SLA due at","Completed at","Updated at"],
      row:item=>[item.id,item.title_zh,item.title_en,item.related_type,item.related_label,item.status,item.priority,item.owner_id,item.due_at,item.sla_due_at,item.completed_at,item.updated_at],
    },
    students:{
      table:"students",
      select:"id,student_number,current_grade,academic_year,status,owner_id,created_at,updated_at,contacts(name_zh,name_en),households(name_zh,name_en)",
      search:[],
      sort:{primary:"updated_at",secondary:"current_grade",status:"status",meta:"academic_year",extra:"created_at",completeness:"updated_at"},
      header:["ID","Student number","Name (ZH)","Name (EN)","Household (ZH)","Household (EN)","Grade","Academic year","Status","Owner ID","Created at","Updated at"],
      row:item=>[item.id,item.student_number,item.contacts?.name_zh,item.contacts?.name_en,item.households?.name_zh,item.households?.name_en,item.current_grade,item.academic_year,item.status,item.owner_id,item.created_at,item.updated_at],
    },
    households:{
      table:"households",
      select:"id,name_zh,name_en,status,address,owner_id,created_at,updated_at",
      search:["name_zh","name_en","address"],
      sort:{primary:"name_zh",secondary:"name_en",status:"status",meta:"address",extra:"created_at",completeness:"updated_at"},
      header:["ID","Name (ZH)","Name (EN)","Status","Address","Owner ID","Created at","Updated at"],
      row:item=>[item.id,item.name_zh,item.name_en,item.status,item.address,item.owner_id,item.created_at,item.updated_at],
    },
    leads:{
      table:"leads",
      select:"id,subject_type,name_zh,name_en,source,status,qualification_score,qualification_note,pipeline_key,owner_id,pool_visibility,revision,next_action,converted_at,created_at,updated_at",
      search:["name_zh","name_en","source"],
      activeFilter:false,
      sort:{primary:"updated_at",secondary:"name_en",status:"status",meta:"qualification_score",extra:"created_at",completeness:"updated_at"},
      header:["ID","Subject type","Name (ZH)","Name (EN)","Source","Status","Qualification score","Evidence","Pipeline","Owner ID","Pool visibility","Revision","Next action","Converted at","Created at","Updated at"],
      row:item=>[item.id,item.subject_type,item.name_zh,item.name_en,item.source,item.status,item.qualification_score,item.qualification_note,item.pipeline_key,item.owner_id,item.pool_visibility,item.revision,item.next_action,item.converted_at,item.created_at,item.updated_at],
    },
    sales:{
      table:"opportunities",
      select:"id,title_zh,title_en,stage,probability,amount,currency,owner_id,expected_close_date,created_at,updated_at",
      search:["title_zh","title_en"],
      activeFilter:false,
      sort:{primary:"updated_at",secondary:"title_en",status:"stage",meta:"amount",extra:"expected_close_date",completeness:"probability"},
      statusField:"stage",
      header:["ID","Title (ZH)","Title (EN)","Stage","Probability","Amount","Currency","Owner ID","Expected close","Created at","Updated at"],
      row:item=>[item.id,item.title_zh,item.title_en,item.stage,item.probability,item.amount,item.currency,item.owner_id,item.expected_close_date,item.created_at,item.updated_at],
    },
    finance:{
      table:"contracts",
      select:"id,contract_number,start_date,end_date,currency,contract_value,status,relationship_level,owner_id,created_at,updated_at,organizations(name_zh,name_en),payments(amount,currency,status,paid_at,refunded_amount)",
      search:["contract_number"],
      activeFilter:false,
      sort:{primary:"updated_at",secondary:"contract_number",status:"status",meta:"contract_value",extra:"end_date",completeness:"relationship_level"},
      header:["Contract ID","Contract number","Organization (ZH)","Organization (EN)","Start","End","Contract currency","Contract value","Status","Relationship level","Owner ID","Payment currency totals","Refunded currency totals","Created at","Updated at"],
      row:item=>{
        const totals=new Map(),refunds=new Map();
        for(const payment of item.payments??[]){if(payment.status==="CONFIRMED"){totals.set(payment.currency,(totals.get(payment.currency)??0)+Number(payment.amount));refunds.set(payment.currency,(refunds.get(payment.currency)??0)+Number(payment.refunded_amount??0));}}
        const display=map=>[...map].map(([currency,value])=>`${currency} ${value}`).join("; ");
        return[item.id,item.contract_number,item.organizations?.name_zh,item.organizations?.name_en,item.start_date,item.end_date,item.currency,item.contract_value,item.status,item.relationship_level,item.owner_id,display(totals),display(refunds),item.created_at,item.updated_at];
      },
    },
  };
  const definition=definitions[resource];
  if(!definition)throw new Error("Invalid CRM export resource");
  const query=String(job.parameters?.query??"").replace(/[*,()]/g," ").trim().slice(0,100);
  const status=String(job.parameters?.status??"all");
  const sort=String(job.parameters?.sort??"primary");
  const direction=job.parameters?.direction==="desc"?"desc":"asc";
  const params=new URLSearchParams({select:definition.select,workspace_id:`eq.${job.workspace_id}`});
  if(definition.activeFilter!==false)params.set("archived_at","is.null");
  if(query&&definition.search.length)params.set("or",`(${definition.search.map(field=>`${field}.ilike.*${query}*`).join(",")})`);
  if(status!=="all")params.set(definition.statusField??"status",`eq.${status}`);
  if(job.parameters?.scope==="OWNER"){
    const requester=String(job.parameters?.requesterId??job.created_by);
    params.set("owner_id",`eq.${requester}`);
  }
  if(resource==="people")params.set("do_not_contact","eq.false");
  params.set("order",`${definition.sort[sort]??definition.sort.primary}.${direction}`);
  let rows=await requestAll(`/db/table/${definition.table}?${params}`);
  if(["people","students","tasks","sales","leads"].includes(resource))rows=await filterContactExport(job,rows);
  return [definition.header,...rows.map(definition.row)];
}
async function setJob(id,status,extra={}){return request(`/db/table/generated_jobs?id=eq.${id}`,{method:"PATCH",headers:{Prefer:"return=representation"},body:JSON.stringify({status,updated_at:new Date().toISOString(),...extra})});}
async function expireArtifacts(){const expired=await request(`/db/table/generated_jobs?select=id,artifact_path&status=eq.READY&expires_at=lt.${encodeURIComponent(new Date().toISOString())}&limit=50`);for(const job of expired){if(job.artifact_path)await workerObjectStore().delete(`exports/${job.artifact_path}`).catch(()=>undefined);await setJob(job.id,"EXPIRED");}}

try{
  await expireArtifacts();
  await request("/db/rpc/research_expire",{method:"POST",body:"{}"});
  await request("/db/rpc/ai_maintain_runs", { method:"POST", body:"{}" }).catch(() => {
    process.stderr.write("[generated-jobs] AI run maintenance deferred\n");
  });
  const jobs=await request("/db/rpc/claim_generated_jobs_leased",{
    method:"POST",
    body:JSON.stringify({batch_size:boundedWorkerInteger(process.env.EXPORT_BATCH_SIZE,{name:"EXPORT_BATCH_SIZE",defaultValue:10,maximum:10}),worker_id:workerId,lease_seconds:900}),
  });
  let ready=0;
  for(const job of jobs){
    try{
      if(job.job_type==="CONTRACT_DOCUMENT_EXTRACTION") { await processContractExtraction(job,request,workerObjectStore());ready+=1;continue; }
      if(job.job_type==="CONTRACT_DOCUMENT_GENERATION") {
        await processContractDocument(job,request,workerObjectStore());ready+=1;continue;
      }
      if(job.job_type!=="PRIVACY_EXPORT"&&!(await request("/db/rpc/staff_export_available",{
        method:"POST",workspaceId:job.workspace_id,body:JSON.stringify({job:job.id,token:job.lease_token})
      })))throw new Error("Export approval or requester scope is no longer valid");
      const rows=job.job_type==="CONTRACT_EXPORT"?await contractExport(job)
        :job.job_type==="MARKETING_CONTACT_EXPORT"?await marketingContactsExport(job)
        :job.job_type==="CRM_EXPORT"?await crmExport(job)
        :job.job_type==="PRIVACY_EXPORT"?await privacyExport(job)
        :await performanceExport(job);
      const requested=String(job.parameters?.format??"CSV").toUpperCase();
      const format=exportFormats.has(requested)?requested:"CSV";
      const content=await artifact(rows,format);
      const type=artifactTypes[format];
      const path=`${job.workspace_id}/${job.id}.${type.extension}`;
      const expiresAt=new Date(Date.now()+86400000).toISOString();
      const exportedRows=Math.max(0,rows.length-1);
      const artifactSha256=createHash("sha256").update(content).digest("hex");
      await workerObjectStore().put(`exports/${path}`,content,{contentType:type.contentType,checksum:artifactSha256});
      const currencyScope=job.job_type==="PERFORMANCE_SUMMARY"
        ?[...new Set(rows.slice(1).map(row=>String(row[7]??"")).filter(Boolean))]
        :[];
      await setJob(job.id,"PROCESSING",{
        expected_row_count:exportedRows,exported_row_count:exportedRows,
        artifact_sha256:artifactSha256,query_snapshot:{...job.parameters,capturedAt:new Date().toISOString()},
        currency_scope:currencyScope,
      });
      await request("/db/rpc/complete_generated_job_leased",{method:"POST",body:JSON.stringify({job_id:job.id,token:job.lease_token,object_path:path,artifact_expires_at:expiresAt})});
      if(job.job_type==="PRIVACY_EXPORT"){
        await request("/db/rpc/complete_privacy_export_execution",{method:"POST",body:JSON.stringify({
          target_request:job.privacy_request_id,target_job:job.id,object_path:path,
          artifact_expires_at:expiresAt,exported_rows:exportedRows,
          artifact_sha256:artifactSha256,
        })});
      }
      await request("/db/table/user_notifications",{method:"POST",headers:{Prefer:"return=minimal"},body:JSON.stringify({workspace_id:job.workspace_id,user_id:job.created_by,kind:"EXPORT",title_key:"notification.export.title",body_key:"notification.export.body",values:{type:job.job_type,format},source_type:"EXPORT",source_id:job.id})});
      ready+=1;
    }catch(error){
      if(["CONTRACT_DOCUMENT_GENERATION","CONTRACT_DOCUMENT_EXTRACTION"].includes(job.job_type))continue;
      const failure=String(error instanceof Error?error.message:"Unknown export error").slice(0,500);
      await request("/db/rpc/fail_generated_job_leased",{method:"POST",body:JSON.stringify({job_id:job.id,token:job.lease_token,failure})});
      if(job.job_type==="PRIVACY_EXPORT")await request("/db/rpc/fail_privacy_export_execution",{method:"POST",body:JSON.stringify({target_request:job.privacy_request_id,target_job:job.id,failure})});
    }
  }
  await heartbeat.success({claimed:jobs.length,ready});
  process.stdout.write(`Processed ${jobs.length} export jobs; ${ready} ready.\n`);
}catch(error){
  await heartbeat.failure(error).catch(()=>undefined);
  throw error;
}
