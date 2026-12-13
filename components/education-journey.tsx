"use client";
import {ReportEntry} from "./report-entry";

import Link from "next/link";
import {useState} from "react";
import {useScopeQuery} from "@/hooks/use-scope-query";
import type {ApplicationRecord} from "@/lib/application-repository";
import type {EnrollmentRecord} from "@/lib/enrollment-repository";
import type {JourneyAnchor,ProgressPage,ProgressRow} from "@/lib/student-progress-contract";
import {useAppUser,useCapability} from "./app-user-context";
import {useI18n} from "./i18n-provider";
import {useUserPreferences} from "./user-preferences-context";
import {StudentProgressEditor,progressEndpoint} from "./student-progress-editor";
import {InlineMessage,Pagination} from "./ui";

const parse=(value:unknown)=>value as ProgressPage<ProgressRow>;
export const trackingPath=(student:string,id:string)=>"/students?focus="+student+"&view=tracking&trackingId="+id;

function LinkedProgress({studentId,filters,refresh,visa=false}:{
  studentId:string;filters:Record<string,string>;refresh:number;visa?:boolean;
}){
  const {t,locale}=useI18n();
  const {formatDate}=useUserPreferences();
  const [page,setPage]=useState(1);
  const query=useScopeQuery(progressEndpoint,new URLSearchParams({studentId,...filters,page:String(page)}).toString(),parse,refresh);
  if(query.loading)return <p role="status">{t("common.loading")}</p>;
  if(query.failure||!query.data)return <InlineMessage type="error">{t("modules.loadFailed")} <button className="text-button" type="button" onClick={query.retry}>{t("common.retry")}</button></InlineMessage>;
  const {items,total,pageSize}=query.data;
  return <>
    {visa&&!total&&<p>{t("tracking.noAttempts")}</p>}
    {items.map(item=>{
      const label=(zh:string|null,en:string|null)=>(locale==="en"?en:zh)||zh||en;
      const day=item.actual_on||item.source_actual_on||item.planned_on||item.submitted_on||item.appointment_on;
      return <div key={item.id} className="journey-link">
        <Link className="text-button" href={trackingPath(studentId,item.id)}>
          {[t("tracking.kind."+item.kind),item.kind==="TRANSFER"?label(item.source_school_zh,item.source_school_en):label(item.school_name_zh,item.school_name_en),
            item.kind==="TRANSFER"?item.source_program:item.program,item.visa_type,item.country,item.application_number,
            label(item.cohort_name_zh,item.cohort_name_en),day?formatDate(day,{dateOnly:true}):null,t("tracking.status."+item.progress_status)].filter(Boolean).join(" · ")}
        </Link>
      </div>;
    })}
    {total>pageSize&&<Pagination page={page} total={total} pageSize={pageSize} totalPages={Math.ceil(total/pageSize)} onPage={setPage}/>}
  </>;
}

export function MilestoneReturn({studentId,milestoneId}:{studentId:string;milestoneId:string}){
  const {t}=useI18n();
  const [open,setOpen]=useState(false);
  return <details className="journey-links" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>{t("tracking.attempts")}</summary>
    {open&&<LinkedProgress studentId={studentId} filters={{milestoneId}} refresh={0} visa/>}
  </details>;
}

export function EducationJourney({record}:{record:ApplicationRecord|EnrollmentRecord}){
  const {t,locale}=useI18n();
  const user=useAppUser();
  const manage=useCapability("education.manage");
  const [edit,setEdit]=useState<"VISA"|"MATRICULATION"|null>(null);
  const [refresh,setRefresh]=useState(0);
  const application="target_organization_id" in record?record:null;
  const existing=useScopeQuery(progressEndpoint,application&&manage&&record.can_edit?new URLSearchParams({
    studentId:record.student_id,applicationId:application.id,kind:"MATRICULATION",filter:"ALL",live:"1"
  }).toString():null,parse,refresh);
  const label=(zh:string|null,en:string|null)=>(locale==="en"?en:zh)||zh||en;
  const initial:JourneyAnchor={enrollmentId:application?.enrollment_id??record.id,applicationId:application?.id,
    applicationRevision:application?.revision,ownerId:record.owner_id,
    label:[label(record.student_name_zh,record.student_name_en),label(record.cohort_name_zh,record.cohort_name_en),
      application&&label(application.target_name_zh,application.target_name_en),application?.external_application_id].filter(Boolean).join(" · ")};
  return <section className="detail-section journey-links" aria-label={t("tracking.nextWork")}>
    <h3>{t("tracking.nextWork")}</h3>
    <ReportEntry student={record.student_id} enrollment={initial.enrollmentId} type="ADMISSIONS"/>
    <LinkedProgress key={record.id} studentId={record.student_id} filters={application?{applicationId:record.id}:{enrollmentId:record.id}} refresh={refresh}/>
    {manage&&record.can_edit&&<div className="student-progress-actions">
      <button type="button" className="secondary-button" onClick={()=>setEdit("VISA")}>{t("tracking.addVisa")}</button>
      {(!application||(!existing.loading&&!existing.failure&&existing.data?.total===0))&&
        <button type="button" className="secondary-button" onClick={()=>setEdit("MATRICULATION")}>{t("tracking.addEntry")}</button>}
    </div>}
    {refresh>0&&<p role="status">{t("tracking.saved")}</p>}
    {edit&&<StudentProgressEditor key={record.id} initial={initial} kind={edit} studentId={record.student_id} viewerId={user.id}
      onSaved={()=>{setEdit(null);setRefresh(n=>n+1);}} onClose={()=>setEdit(null)}/>}
  </section>;
}
