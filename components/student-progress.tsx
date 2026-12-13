"use client";
import {StudentAssist} from "./ai-assist";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useScopeQuery } from "@/hooks/use-scope-query";
import { apiFetch, ApiClientError } from "@/lib/api-client";
import { defaultTransferOffsets, progressFilters, progressKinds, transferPolicySaveSchema,
  type JourneyAnchor, type ProgressFilter, type ProgressHistory, type ProgressKind, type ProgressPage, type ProgressReviewRow, type ProgressRow } from "@/lib/student-progress-contract";
import type { NamedTransferPolicy } from "@/lib/student-progress-repository";
import type { StudentDetail } from "@/lib/v200-repository";
import { businessIdentityName } from "@/lib/ux-presentation";
import { useAppUser, useCapability } from "./app-user-context";
import { EnrollmentRelation } from "./enrollment-relation";
import { useI18n } from "./i18n-provider";
import { useUserPreferences } from "./user-preferences-context";
import { PageHeader } from "./workspace-heading";
import { SectionHeader } from "./responsive-detail-layout";
import { AccessibleDrawer, InlineMessage, Pagination, StatusBadge } from "./ui";
import { DateRangePicker } from "./structured-inputs";
import { trackingPath } from "./education-journey";
import { StudentProgressEditor, TrackingField, ReminderOffsets, progressEndpoint, readOffsets } from "./student-progress-editor";

const readRows = (value: unknown) => value as ProgressPage<ProgressRow>;
const readReview = (value: unknown) => value as ProgressPage<ProgressReviewRow>;
const readHistory = (value: unknown) => value as ProgressPage<ProgressHistory>;
const readPolicies = (value: unknown) => value as ProgressPage<NamedTransferPolicy>;

function useTrackingName() {
  const {t, locale}=useI18n();
  return (zh?:string|null,en?:string|null,fallback?:string|null) =>
    businessIdentityName(locale==="zh-CN"?zh:en)||businessIdentityName(locale==="zh-CN"?en:zh)||businessIdentityName(fallback)||t("tracking.none");
}

function PageControls({data,onPage}: {data: ProgressPage<unknown>;onPage:(page:number)=>void}) {
  return <Pagination page={data.page} totalPages={Math.max(1,Math.ceil(data.total/data.pageSize))}
    total={data.total} pageSize={data.pageSize} onPage={onPage}/>;
}
function QueryFeedback({loading,failure,retry}: {loading:boolean;failure?:string;retry:()=>void}) {
  const {t}=useI18n();
  if(loading)return <p role="status">{t("common.loading")}</p>;
  if(!failure)return null;
  return <InlineMessage type="error">{t(failure==="restricted"?"tracking.restricted":"modules.loadFailed")} <button type="button" className="text-button" onClick={retry}>{t("common.retry")}</button></InlineMessage>;
}

export function StudentProgress({student,recordId,reviewEnrollmentId}: {student: StudentDetail;recordId?:string;reviewEnrollmentId?:string}) {
  const {t}=useI18n();
  const viewer=useAppUser();
  const canManage=useCapability("education.manage");
  const [kind,setKind]=useState<ProgressKind|"">("");
  const [record,setRecord]=useState(recordId??"");
  const [page,setPage]=useState(1);
  const [refresh,setRefresh]=useState(0);
  const [saved,setSaved]=useState(false);
  const [edit,setEdit]=useState<{kind:ProgressKind;row?:ProgressRow;initial?:JourneyAnchor}|null>(null);
  const params=new URLSearchParams({studentId:student.id,page:String(page),...(kind?{kind}:{}),...(record?{recordId:record}:{})});
  const result=useScopeQuery(progressEndpoint,params.toString(),readRows,refresh);
  const open=(next:ProgressKind)=>{setSaved(false);setEdit({kind:next});};
  return <section className="detail-section" aria-label={t("tracking.title")}>
    <SectionHeader title={t("tracking.title")} help={t("tracking.summary")} action={record?<Link className="secondary-button" href={"/students?focus="+student.id+"&view=tracking"}>{t("tracking.allForStudent")}</Link>:
      <Link className="secondary-button" href="/students?view=tracking">{t("tracking.queue")}</Link>}/>
    {!record&&<div className="record-quick-actions student-progress-actions">
      {canManage&&<><button type="button" className="secondary-button" onClick={()=>open("VISA")}>{t("tracking.addVisa")}</button>
        <button type="button" className="secondary-button" onClick={()=>open("MATRICULATION")}>{t("tracking.addEntry")}</button>
        <button type="button" className="secondary-button" onClick={()=>open("TRANSFER")}>{t("tracking.addTransfer")}</button></>}
    </div>}
    {reviewEnrollmentId&&<p className="field-help"><Link href={"/enrollments?focus="+reviewEnrollmentId}>{t("tracking.enrollment")}</Link> · {t("tracking.reviewHelp")}</p>}
    {!record&&<label className="field student-progress-kind"><span>{t("tracking.filter")}</span><select value={kind} onChange={event=>{setKind(event.target.value as ProgressKind|"");setPage(1);}}>
        <option value="">{t("tracking.filter.ALL")}</option>
        {progressKinds.map(value=><option key={value} value={value}>{t("tracking.kind."+value)}</option>)}
      </select></label>}
    {saved&&<InlineMessage type="success">{t("tracking.saved")}</InlineMessage>}
    <QueryFeedback {...result}/>
    {result.data&&!result.failure&&<>
      <ProgressList rows={result.data.items} onPlan={initial=>{setSaved(false);setEdit({kind:"TRANSFER",initial});}} onEdit={row=>{setSaved(false);setEdit({kind:row.kind,row});}}/>
      <PageControls data={result.data} onPage={setPage}/>
    </>}
    {edit&&<StudentProgressEditor kind={edit.kind} row={edit.row} initial={edit.initial} placements={student.academicRecords} studentId={student.id} viewerId={viewer.id}
      onClose={()=>setEdit(null)} onSaved={id=>{if(edit.initial){
        const url=new URL(window.location.href);url.searchParams.set("trackingId",id);window.history.pushState({},"",url.pathname+url.search);
        setRecord(id);setPage(1);
      }setEdit(null);setSaved(true);setRefresh(value=>value+1);}}/>}
  </section>;
}

function ProgressList({rows,onEdit,onPlan}: {rows:ProgressRow[];onPlan?:(initial:JourneyAnchor)=>void;onEdit?:(row:ProgressRow)=>void}) {
  const {t}=useI18n();
  const name=useTrackingName();
  const {formatDate}=useUserPreferences();
  const date=(value:string|null)=>value?formatDate(value,{dateOnly:true}):t("tracking.none");
  if(!rows.length)return <p className="workspace-empty">{t("tracking.empty")}</p>;
  return <div className="detail-record-list student-progress-records">
    {rows.map(row=>{
      const detailLink="/students?focus="+row.student_id+"&view=tracking&trackingId="+row.id;
      const school=name(row.school_name_zh,row.school_name_en);
      const title=row.kind==="VISA"?[row.country,row.visa_type].filter(Boolean).join(" · ")||t("tracking.kind.VISA"):school;
      return <article key={row.id}>
        <div>
          <div className="workspace-related-row">
            <div className="student-progress-identity"><small>{t("tracking.kind."+row.kind)}</small>
              {onEdit?<b>{title}</b>:<Link href={detailLink}><b>{name(row.student_name_zh,row.student_name_en,row.student_number)} · {title}</b></Link>}
            </div>
            <StatusBadge tone={row.overdue||(row.kind==="VISA"&&row.visa_attention)?"coral":"blue"}>{t("tracking.status."+row.progress_status)}</StatusBadge>
          </div>
          <small>{[name(row.product_name_zh,row.product_name_en),name(row.cohort_name_zh,row.cohort_name_en),row.program].filter(Boolean).join(" · ")}</small>
          <dl className="workspace-info-grid">
            <div><dt>{t("enrollments.owner")}</dt><dd>{name(row.owner_name_zh,row.owner_name_en)}</dd></div>
            {row.open_for_follow_up&&<div><dt>{t("tracking.next")}</dt><dd>{date(row.next_on)} {row.overdue&&<StatusBadge tone="coral">{t("tracking.overdue")}</StatusBadge>}</dd></div>}
            {row.kind==="VISA"&&<>
              <div><dt>{t("tracking.requirement")}</dt><dd>{t("tracking.status."+(row.visa_requirement??"UNKNOWN"))}</dd></div>
              <div><dt>{t("tracking.submitted")}</dt><dd>{date(row.submitted_on)}</dd></div>
              <div><dt>{t("tracking.appointmentDate")}</dt><dd>{date(row.appointment_on)}</dd></div>
              <div><dt>{t("tracking.resultOn")}</dt><dd>{row.visa_result?t("tracking.status."+row.visa_result):t("tracking.noEvidence")}</dd></div>
              {row.issued_on&&row.result_revision===row.confirmed_result_revision&&<div><dt>{t("tracking.issued")}</dt><dd>{date(row.issued_on)}</dd></div>}
              {row.valid_from&&<div><dt>{t("tracking.validityStart")}</dt><dd>{date(row.valid_from)}</dd></div>}
              {row.valid_until&&<div><dt>{t("tracking.validityEnd")}</dt><dd>{date(row.valid_until)}</dd></div>}
            </>}
            {row.kind==="MATRICULATION"&&<><div><dt>{t("tracking.planned")}</dt><dd>{date(row.planned_on)}</dd></div>
              <div><dt>{t("tracking.actual")}</dt><dd data-testid="tracking-actual-entry">{date(row.actual_on)}</dd></div></>}
            {row.kind==="TRANSFER"&&<>
              <div><dt>{t("tracking.source")}</dt><dd>{name(row.source_school_zh,row.source_school_en)}{row.source_program&&" · "+row.source_program} · {date(row.source_actual_on)}</dd></div>
              <div><dt>{t("tracking.expected")}</dt><dd data-testid="tracking-expected-transfer">{row.expected_transfer_on?date(row.expected_transfer_on):t("tracking.needsDate")}{row.provisional&&" · "+t("tracking.tentative")}</dd></div>
              {row.departure_on&&<div><dt>{t("tracking.departure")}</dt><dd>{date(row.departure_on)}</dd></div>}
              {row.actual_on&&<div><dt>{t("tracking.transferred")}</dt><dd>{date(row.actual_on)}</dd></div>}
              {row.destination_actual_on&&<div><dt>{t("tracking.destination")}</dt><dd>{date(row.destination_actual_on)}</dd></div>}
            </>}
            {row.confirmed_at&&(row.kind!=="VISA"||row.result_revision===row.confirmed_result_revision)&&
              <div><dt>{t("tracking.confirmed")}</dt><dd>{name(row.confirmer_name_zh,row.confirmer_name_en)} · {formatDate(row.confirmed_at,{includeTime:true})}</dd></div>}
          </dl>
          {row.kind==="VISA"&&row.confirmed_at&&row.result_revision!==row.confirmed_result_revision&&<p className="field-help">{t("tracking.resultChanged")}</p>}
          {row.kind==="MATRICULATION"&&<small>{[row.flight_confirmed&&t("tracking.flight"),row.arrival_recorded&&t("tracking.arrival"),row.orientation_recorded&&t("tracking.orientation")].filter(Boolean).join(" · ")}</small>}
          {onEdit&&row.kind!=="VISA"&&<p className="field-help">
            {row.kind==="TRANSFER"?[t("tracking.personalPolicy"),row.study_months+" "+t("tracking.monthsLabel"),row.reminder_days?.join(" / ")+" "+t("tracking.beforeDays")].join(" · "):
            [row.policy_id&&t(row.policy_cohort_id?"tracking.cohortPolicy":"tracking.productPolicy"),
              row.policy_enabled?row.policy_months+" "+t("tracking.monthsLabel")+" · "+row.policy_days?.join(" / ")+" "+t("tracking.beforeDays"):t("tracking.disabledPolicy")].filter(Boolean).join(" · ")}
          </p>}
          {onEdit&&(row.kind!=="MATRICULATION"||row.application_id)&&<StudentAssist lazy studentId={row.student_id}
            sourceId={row.kind==="MATRICULATION"?row.application_id!:row.id}
            routes={[row.kind==="VISA"?"visa.review":row.kind==="TRANSFER"?"student.transfer.plan":"admission.review"]}/>}
          {onEdit&&row.note&&<p>{row.note}</p>}
          {onEdit&&row.confirmed_at&&row.confirmation_reference&&(row.kind!=="VISA"||row.result_revision===row.confirmed_result_revision)&&<p>{t("tracking.reference")} · {row.confirmation_reference}</p>}
          <div className="student-progress-actions">
            <Link className="text-button" href={"/enrollments?focus="+row.enrollment_id+(row.kind==="VISA"?"&tab=admissions":"")}>{t(row.kind==="VISA"?"tracking.milestoneLink":"tracking.enrollment")}</Link>
            {row.application_id&&<Link className="text-button" href={"/applications?focus="+row.application_id}>{t("tracking.application")}{row.application_number&&" · "+row.application_number}{row.application_decision&&" · "+t("applications.decision."+row.application_decision)}</Link>}
            {onEdit&&row.kind==="MATRICULATION"&&row.status==="CONFIRMED"&&<>
              {row.transfer_id?<Link className="secondary-button" href={trackingPath(row.student_id,row.transfer_id)}>{t("tracking.openTransfer")}</Link>:
                row.can_edit&&onPlan&&<button type="button" className="secondary-button" onClick={()=>onPlan({
                  enrollmentId:row.enrollment_id,sourceId:row.id,sourceRevision:row.revision,ownerId:row.owner_id,
                  label:[school,row.program,name(row.cohort_name_zh,row.cohort_name_en),date(row.actual_on)].filter(Boolean).join(" · ")})}>{t("tracking.startFromEntry")}</button>}
              <Link className="text-button" href={"/students?focus="+row.student_id+"&view=academic"+(row.placement_id?"&placementId="+row.placement_id:"")}>
                {row.placement_id?[t("tracking.placement"),row.placement_year,row.placement_grade].filter(Boolean).join(" · "):t("academic.title")}</Link>
              <Link className="text-button" href={row.success_case_id?"/student-success?focus="+row.success_case_id:"/student-success?enrollmentId="+row.enrollment_id}>
                {t(row.success_case_id?"tracking.support":"success.title")}</Link>
            </>}
            {onEdit&&row.source_id&&<Link className="text-button" href={trackingPath(row.student_id,row.source_id)}>{t("tracking.source")}</Link>}
            {onEdit&&row.destination_id&&<Link className="text-button" href={trackingPath(row.student_id,row.destination_id)}>{t("tracking.destination")}</Link>}
            {onEdit&&row.can_edit&&<button type="button" className="secondary-button" onClick={()=>onEdit(row)}>{t("common.edit")}</button>}
            {onEdit&&<ProgressHistoryPanel recordId={row.id}/>}
          </div>
        </div>
      </article>;
    })}
  </div>;
}

function ProgressHistoryPanel({recordId}: {recordId:string}) {
  const {t}=useI18n();
  const [open,setOpen]=useState(false);
  return <details onToggle={event=>setOpen(event.currentTarget.open)}>
    <summary>{t("tracking.history")}</summary>{open&&<ProgressHistoryRows recordId={recordId}/>}
  </details>;
}
function ProgressHistoryRows({recordId}: {recordId:string}) {
  const {t}=useI18n();
  const {formatDate}=useUserPreferences();
  const [page,setPage]=useState(1);
  const name=useTrackingName();
  const history=useScopeQuery(progressEndpoint,new URLSearchParams({resource:"history",recordId,page:String(page)}).toString(),readHistory);
  return <><QueryFeedback {...history}/>{history.data&&<>
    <ol>{history.data.items.map(row=><li key={row.revision}>{formatDate(row.changed_at,{includeTime:true})} · {t("tracking.status."+row.status)}
      {row.milestone_result&&" · "+t("tracking.status."+row.milestone_result)}
      {row.appointment_sequence&&" · "+t("tracking.appointment")+" "+row.appointment_sequence}
      {row.target_changed&&<small>{t("tracking.targetChanged")} · {name(row.former_zh,row.former_en)} {row.former_number} → {name(row.target_zh,row.target_en)} {row.target_number}</small>}</li>)}</ol>
    <PageControls data={history.data} onPage={setPage}/>
  </>}</>;
}

export function StudentProgressWorkspace() {
  const {t}=useI18n();
  const canPolicy=useCapability("catalog.manage");
  const [policies,setPolicies]=useState(false);
  const [filter,setFilter]=useState<ProgressFilter>("ALL");
  const [submitted,setSubmitted]=useState({query:"",from:"",to:"",sort:"followUp"});
  const [owner,setOwner]=useState("");
  const [school,setSchool]=useState("");
  const [product,setProduct]=useState("");
  const [cohort,setCohort]=useState("");
  const [page,setPage]=useState(1);
  const review=filter==="TRANSFER_REVIEW";
  const apply=(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    setSubmitted({query:String(form.get("query")??""),from:String(form.get("from")??""),to:String(form.get("to")??""),sort:String(form.get("sort")??"followUp")});
    setPage(1);
  };
  const params=new URLSearchParams({filter,page:String(page),sort:submitted.sort});
  const fields={query:submitted.query,ownerId:owner,productId:product,cohortId:cohort,schoolId:review?"":school,from:review?"":submitted.from,to:review?"":submitted.to};
  for(const [key,value] of Object.entries(fields))if(value)params.set(key,value);
  return <div className="page-stack">
    <PageHeader title={t("tracking.title")} description={t("tracking.summary")} actions={<div className="student-progress-actions">
      <Link className="secondary-button" href="/students">{t("tracking.back")}</Link>
      {canPolicy&&<button className="secondary-button" onClick={()=>setPolicies(true)}>{t("tracking.policy")}</button>}
    </div>}/>
    <section className="surface">
      <form onSubmit={apply} className="student-progress-filters">
        <label className="field"><span>{t("tracking.filter")}</span><select value={filter} onChange={event=>{setFilter(event.target.value as ProgressFilter);setPage(1);}}>
          {progressFilters.map(value=><option key={value} value={value}>{t("tracking.filter."+value)}</option>)}
        </select></label>
        <label className="field"><span>{t("common.search")}</span><input name="query" maxLength={80}/></label>
        <EnrollmentRelation type="USER" label={t("enrollments.owner")} value={owner} onChange={value=>{setOwner(value);setPage(1);}}/>
        <EnrollmentRelation type="ORGANIZATION" label={t("tracking.school")} value={school} disabled={review} onChange={value=>{setSchool(value);setPage(1);}}/>
        <EnrollmentRelation type="PRODUCT" label={t("business.field.product_id")} value={product} onChange={value=>{setProduct(value);setPage(1);}}/>
        <EnrollmentRelation type="COHORT" label={t("enrollments.cohort")} value={cohort} onChange={value=>{setCohort(value);setPage(1);}}/>
        <DateRangePicker labels={{start:t("tracking.from"),end:t("tracking.to")}} names={{start:"from",end:"to"}} disabled={review}/>
        <TrackingField name="sort"><select name="sort" defaultValue="followUp"><option value="followUp">{t("tracking.next")}</option><option value="updated">{t("tracking.updated")}</option></select></TrackingField>
        <button type="submit" className="secondary-button">{t("common.search")}</button>
      </form>
      {review&&<p className="field-help">{t("tracking.filterDisabled")} {t("tracking.reviewHelp")}</p>}
      {review?<ReviewResults query={params.toString()} onPage={setPage}/>:<ProgressResults query={params.toString()} onPage={setPage}/>}
    </section>
    {policies&&<TransferPolicies onClose={()=>setPolicies(false)}/>}
  </div>;
}

function ProgressResults({query,onPage}:{query:string;onPage:(page:number)=>void}) {
  const result=useScopeQuery(progressEndpoint,query,readRows);
  return <><QueryFeedback {...result}/>{result.data&&!result.failure&&<><ProgressList rows={result.data.items}/><PageControls data={result.data} onPage={onPage}/></>}</>;
}
function ReviewResults({query,onPage}:{query:string;onPage:(page:number)=>void}) {
  const {t}=useI18n();
  const name=useTrackingName();
  const result=useScopeQuery(progressEndpoint,query,readReview);
  return <><QueryFeedback {...result}/>{result.data&&!result.failure&&<>
    <div className="detail-record-list">{result.data.items.map(item=><article key={item.enrollment_id}><div>
      <Link href={"/students?focus="+item.student_id+"&view=tracking&reviewEnrollment="+item.enrollment_id}><b>{name(item.student_name_zh,item.student_name_en,item.student_number)}</b></Link>
      <small>{name(item.product_name_zh,item.product_name_en)} · {name(item.cohort_name_zh,item.cohort_name_en)}</small>
    </div></article>)}</div>
    {!result.data.items.length&&<p>{t("tracking.empty")}</p>}
    <PageControls data={result.data} onPage={onPage}/></>}</>;
}

function TransferPolicies({onClose}:{onClose:()=>void}) {
  const {t}=useI18n();
  const name=useTrackingName();
  const [page,setPage]=useState(1);
  const [refresh,setRefresh]=useState(0);
  const [edit,setEdit]=useState<NamedTransferPolicy|null|undefined>(undefined);
  const [pending,setPending]=useState(false);
  const result=useScopeQuery(progressEndpoint,new URLSearchParams({resource:"policies",page:String(page)}).toString(),readPolicies,refresh);
  return <AccessibleDrawer guardChanges pending={pending} title={t("tracking.policy")} onClose={onClose}>
    <p>{t("tracking.policyHelp")}</p>
    {edit!==undefined?<PolicyEditor key={edit?.id??"new"} policy={edit} pending={pending} setPending={setPending}
      onCancel={()=>setEdit(undefined)} onSaved={()=>{setEdit(undefined);setRefresh(value=>value+1);}}/>:<>
      <button type="button" className="primary-button" onClick={()=>setEdit(null)}>{t("tracking.newPolicy")}</button>
      <QueryFeedback {...result}/>
      {result.data&&!result.failure&&<>
        <div className="detail-record-list">{result.data.items.map(policy=><article key={policy.id}><div>
          <b>{name(policy.product_name_zh,policy.product_name_en)}{policy.cohort_id&&" · "+name(policy.cohort_name_zh,policy.cohort_name_en)}</b>
          <small>{t("tracking.months")} · {policy.study_months} · {t(policy.enabled?"tracking.enable":"tracking.status.NOT_REQUIRED")}</small>
        </div><button type="button" className="secondary-button" onClick={()=>setEdit(policy)}>{t("common.edit")}</button></article>)}</div>
        <PageControls data={result.data} onPage={setPage}/>
      </>}
    </>}
  </AccessibleDrawer>;
}
function PolicyEditor({policy,pending,setPending,onSaved,onCancel}:{
  policy:NamedTransferPolicy|null;pending:boolean;setPending:(value:boolean)=>void;onSaved:()=>void;onCancel:()=>void;
}) {
  const {t}=useI18n();
  const name=useTrackingName();
  const [product,setProduct]=useState(policy?.product_id??"");
  const [cohort,setCohort]=useState(policy?.cohort_id??"");
  const [error,setError]=useState("");
  const save=async(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    if(pending)return;
    const form=new FormData(event.currentTarget);
    const command=transferPolicySaveSchema.safeParse({operation:"policy",id:policy?.id??crypto.randomUUID(),
      expectedRevision:policy?.revision??null,data:{product_id:product,cohort_id:cohort||null,enabled:form.get("enabled")==="on",
        study_months:Number(form.get("months")),reminder_days:readOffsets(form)}});
    if(!command.success){setError(t("tracking.error.TRACKING_INPUT_INVALID"));return;}
    setPending(true);
    try{
      await apiFetch(progressEndpoint,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(command.data)});
      onSaved();
    }catch(error){
      setError(error instanceof ApiClientError&&error.status===409?t("crm.conflict"):t("education.saveFailed"));
    }finally{setPending(false);}
  };
  return <form onSubmit={save}>
    <fieldset className="follow-up-fields" disabled={pending}>
      <EnrollmentRelation type="PRODUCT" value={product} label={t("business.field.product_id")} required disabled={Boolean(policy)}
        initialLabel={policy?name(policy.product_name_zh,policy.product_name_en):undefined} onChange={value=>{setProduct(value);setCohort("");}}/>
      <EnrollmentRelation type="COHORT" value={cohort} label={t("enrollments.cohort")} disabled={Boolean(policy)}
        initialLabel={policy?name(policy.cohort_name_zh,policy.cohort_name_en):undefined} onChange={setCohort}/>
      <label className="checkbox-row"><input type="checkbox" name="enabled" defaultChecked={policy?.enabled??true}/>{t("tracking.enable")}</label>
      <TrackingField name="months"><input name="months" type="number" min={1} max={120} defaultValue={policy?.study_months??24} required/></TrackingField>
      <ReminderOffsets offsets={policy?.reminder_days??defaultTransferOffsets}/>
    </fieldset>
    {error&&<InlineMessage type="error">{error}</InlineMessage>}
    <div className="drawer-actions"><button type="button" className="secondary-button" onClick={onCancel} disabled={pending}>{t("common.cancel")}</button>
      <button type="submit" className="primary-button" disabled={pending||!product}>{t("common.save")}</button></div>
  </form>;
}
