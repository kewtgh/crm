"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { apiFetch, ApiClientError } from "@/lib/api-client";
import { defaultTransferOffsets, entryStatuses, progressSaveSchema, transferStatuses, visaStatuses,
  type ProgressKind, type ProgressPage, type ProgressRow, type TransferPolicy } from "@/lib/student-progress-contract";
import type { ProgressEnrollment } from "@/lib/student-progress-repository";
import type { ApplicationPage } from "@/lib/application-repository";
import type { MilestonePage } from "@/lib/admission-milestone-repository";
import { useScopeQuery } from "@/hooks/use-scope-query";
import { AccessibleDrawer, InlineMessage, Pagination } from "./ui";
import { EnrollmentRelation } from "./enrollment-relation";
import { useI18n } from "./i18n-provider";
import { DateInput } from "./structured-inputs";

export const progressEndpoint = "/api/student-progress";
const decodePolicy = (response: unknown) => response as {item: TransferPolicy | null};
const decodeApplications = (value: unknown) => value as ApplicationPage;
const decodeMilestones = (value: unknown) => value as MilestonePage;
const decodeEntries = (value: unknown) => value as ProgressPage<ProgressRow>;
const decodeEnrollments = (value: unknown) => value as ProgressPage<ProgressEnrollment>;
const defaultStatus = {VISA:"UNKNOWN", MATRICULATION:"PENDING", TRANSFER:"NOT_STARTED"};

export function TrackingField({name, children}: {name: string; children: ReactNode}) {
  const {t} = useI18n();
  return <label className="field"><span>{t("tracking."+name)}</span>{children}</label>;
}
export function ReminderOffsets({offsets}: {offsets: readonly number[]}) {
  const {t} = useI18n();
  return <fieldset className="track-offsets"><legend>{t("tracking.offsets")}</legend>
    <div className="form-grid two-column">{offsets.map((value,index)=><TrackingField key={index} name={"checkpoint"+(index+1)}>
      <input type="number" name={"offset"+index} min={0} max={730} defaultValue={value} required/>
    </TrackingField>)}</div>
  </fieldset>;
}

export const readOffsets = (form: FormData) => [0,1,2,3].map(index=>Number(form.get("offset"+index)));
const value = (form: FormData, name: string) => String(form.get(name) ?? "").trim() || null;

export function StudentProgressEditor({kind,row,studentId,viewerId,onClose,onSaved}:
 {kind: ProgressKind; row?: ProgressRow; studentId: string; viewerId: string; onClose:()=>void; onSaved:()=>void}) {
  const {t, locale} = useI18n();
  const [page,setPage] = useState(1);
  const [enrollment,setEnrollment] = useState(row?.enrollment_id ?? "");
  const [source,setSource] = useState(row?.source_id ?? "");
  const [pending,setPending] = useState(false);
  const options = useScopeQuery(progressEndpoint,new URLSearchParams({resource:"enrollments",studentId,page:String(page)}).toString(),decodeEnrollments);
  const entries = useScopeQuery(progressEndpoint,new URLSearchParams({studentId,kind:"MATRICULATION"}).toString(),decodeEntries);
  const selectedSource = entries.data?.items.find(item=>item.id===source);
  const selectedEnrollment = enrollment || selectedSource?.enrollment_id || "";
  const enrollmentOptions=options.data?.items.filter(item=>item.can_edit)??[];
  const entryOptions=entries.data?.items.filter(item=>item.can_edit&&!["CANCELLED","NO_SHOW"].includes(item.status))??[];
  const label = (zh?: string|null,en?: string|null) => (locale==="zh-CN" ? zh || en : en || zh) || t("tracking.none");
  const title = row ? t("common.edit")+" · "+t("tracking.kind."+kind)
    : t(kind==="VISA"?"tracking.addVisa":kind==="MATRICULATION"?"tracking.addEntry":"tracking.addTransfer");
  return <AccessibleDrawer guardChanges pending={pending} title={title} onClose={onClose}>
    {!row && (kind==="TRANSFER" ? <TrackingField name="source">
      <select value={source} onChange={event=>setSource(event.target.value)} disabled={pending||entries.loading}>
        <option value="">{t("common.select")}</option>
        {entryOptions.map(item=><option key={item.id} value={item.id}>{[label(item.school_name_zh,item.school_name_en),item.program,item.actual_on||item.planned_on,label(item.cohort_name_zh,item.cohort_name_en)].filter(Boolean).join(" · ")}</option>)}
      </select>
    </TrackingField> : <TrackingField name="enrollment">
      <select value={enrollment} onChange={event=>setEnrollment(event.target.value)} disabled={pending||options.loading}>
        <option value="">{t("common.select")}</option>
        {enrollmentOptions.map(item=><option key={item.id} value={item.id}>{label(item.product_name_zh,item.product_name_en)} · {label(item.cohort_name_zh,item.cohort_name_en)}</option>)}
      </select>
    </TrackingField>)}
    {!row&&kind!=="TRANSFER"&&options.data&&options.data.total>options.data.pageSize&&<Pagination page={page} totalPages={Math.ceil(options.data.total/options.data.pageSize)} total={options.data.total} pageSize={options.data.pageSize} onPage={setPage}/>}
    {(options.failure || (kind==="TRANSFER"&&entries.failure))&&<InlineMessage type="error">{t("modules.loadFailed")}</InlineMessage>}
    {selectedEnrollment ? <TrackingFields key={selectedEnrollment+":"+source} kind={kind} row={row} studentId={studentId}
      enrollmentId={selectedEnrollment} source={source} owner={row?.owner_id||options.data?.items.find(item=>item.id===selectedEnrollment)?.owner_id||viewerId}
      pending={pending} setPending={setPending} onClose={onClose} onSaved={onSaved}/>
      : <p className="field-help">{t(kind==="TRANSFER"?"tracking.destinationHelp":"tracking.enrollFirst")}</p>}
  </AccessibleDrawer>;
}

function TrackingFields({kind,row,studentId,enrollmentId,source,owner,pending,setPending,onClose,onSaved}:
 {kind:ProgressKind;row?:ProgressRow;studentId:string;enrollmentId:string;source:string;owner:string;pending:boolean;
  setPending:(pending:boolean)=>void;onClose:()=>void;onSaved:()=>void}) {
  const {t,locale} = useI18n();
  const [id,setId] = useState(row?.id??"");
  const [status,setStatus] = useState(row?.status||defaultStatus[kind]);
  const [application,setApplication] = useState(row?.application_id??"");
  const [organization,setOrganization] = useState(row?.organization_id??"");
  const [ownerId,setOwnerId] = useState(owner);
  const [visaRequirement,setVisaRequirement] = useState(row?.visa_requirement??"UNKNOWN");
  const [confirm,setConfirm] = useState(false);
  const [error,setError] = useState("");
  const request = useRef<{payload:string;key:string} | null>(null);
  const applications = useScopeQuery("/api/applications",new URLSearchParams({studentId,pageSize:"50",...(kind==="TRANSFER"?{}:{enrollmentId})}).toString(),decodeApplications);
  const policy = useScopeQuery(progressEndpoint,new URLSearchParams({resource:"effectivePolicy",enrollmentId}).toString(),decodePolicy);
  const entries = useScopeQuery(progressEndpoint,new URLSearchParams({studentId,kind:"MATRICULATION"}).toString(),decodeEntries);
  const list = useScopeQuery("/api/admission-milestones",new URLSearchParams({enrollmentId,pageSize:"50",...(application?{applicationId:application}:{})}).toString(),decodeMilestones);
  const statuses = kind==="VISA"?visaStatuses:kind==="MATRICULATION"?entryStatuses:transferStatuses;
  const display = (zh:string|null,en:string|null) => (locale==="zh-CN"?zh||en:en||zh)||t("tracking.none");
  const isVisa=kind==="VISA", isEntry=kind==="MATRICULATION", isTransfer=kind==="TRANSFER";
  const noVisa=isVisa&&visaRequirement==="NOT_REQUIRED";
  const evidenceOptions=(type:string)=>list.data?.items.filter(item=>item.milestone_type===type&&(item.application_id||"")===application)??[];

  const submit=async(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    if(pending)return;
    const form=new FormData(event.currentTarget);
    const inputId=id||crypto.randomUUID();
    if(!id)setId(inputId);
    const base={kind,enrollment_id:enrollmentId,owner_id:ownerId,application_id:application||null,status,
      note:value(form,"note"),follow_up_on:value(form,"follow_up_on")};
    const school={organization_id:application?null:organization||null,program:value(form,"program")};
    const dateValues={planned_on:value(form,"planned_on"),actual_on:value(form,"actual_on")};
    const confirmation_reference=confirm?value(form,"confirmation_reference"):null;
    const details=isVisa?{
      visa_requirement:visaRequirement,country:value(form,"country"),visa_type:value(form,"visa_type"),
      lead_days:Number(form.get("lead_days")),submission_id:value(form,"submission_id"),appointment_id:value(form,"appointment_id"),
      result_id:value(form,"result_id"),issued_on:value(form,"issued_on"),valid_from:value(form,"valid_from"),valid_until:value(form,"valid_until"),confirmation_reference,
    }:isEntry?{
      ...school,...dateValues,confirmation_reference,
    }:{
      ...school,...dateValues,source_id:source,destination_id:value(form,"destination_id"),country:value(form,"country"),
      departure_on:value(form,"departure_on"),study_months:Number(form.get("study_months")),reminder_days:readOffsets(form),
    };
    const common={operation:"progress",id:inputId,expectedRevision:row?.revision??null,
      confirm,startTransfer:form.get("start_transfer")==="on"&&confirm,data:{...base,...details}};
    const payload=JSON.stringify(common);
    if(request.current?.payload!==payload)request.current={payload,key:crypto.randomUUID()};
    const checked=progressSaveSchema.safeParse({...common,requestKey:request.current.key});
    if(!checked.success){setError(t("tracking.error.TRACKING_INPUT_INVALID"));return;}
    setPending(true);
    setError("");
    try{
      await apiFetch(progressEndpoint,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(checked.data)});
      onSaved();
    } catch(failure) {
      const code=failure instanceof ApiClientError?failure.code:"";
      const translation=t("tracking.error."+code);
      setError(failure instanceof ApiClientError&&failure.status===409&&code!=="TRACKING_DESTINATION_IN_USE"?t("crm.conflict")
        : translation!=="tracking.error."+code?translation:t("education.saveFailed"));
    }finally{setPending(false);}
  };
  const date=(name:string,label:string,current?:string|null,required=false)=><TrackingField name={label}>
    <DateInput name={name} aria-label={t("tracking."+label)} defaultValue={current??""} required={required}/>
  </TrackingField>;
  const evidence=(name:string,field:string,type:string,current?:string|null)=><TrackingField name={name}>
    <select key={application+field+Boolean(list.data)} name={field} defaultValue={application===(row?.application_id??"")?current??"":""} disabled={list.loading||Boolean(list.failure)}>
      <option value="">{t("tracking.none")}</option>
      {evidenceOptions(type).map(item=><option key={item.id} value={item.id}>{[t("milestones.type."+type),item.sequence,
        t("milestones.status."+item.status),item.scheduled_at?.slice(0,10)||item.completed_at?.slice(0,10)].filter(Boolean).join(" · ")}</option>)}
      {current&&application===(row?.application_id??"")&&!evidenceOptions(type).some(item=>item.id===current)&&
        <option value={current}>{t("milestones.type."+type)}</option>}
    </select>
  </TrackingField>;
  return <form onSubmit={submit}>
    <fieldset className="follow-up-fields" disabled={pending}>
      <div className="form-grid two-column">
        <TrackingField name="application"><select value={application} onChange={event=>{setApplication(event.target.value);setConfirm(false);}}>
          <option value="">{t("tracking.none")}</option>
          {applications.data?.items.map(item=><option key={item.id} value={item.id}>
            {[display(item.target_name_zh,item.target_name_en),item.external_application_id,item.deadline_on,t("applications.status."+item.status)].filter(Boolean).join(" · ")}
          </option>)}
          {application&&!applications.loading&&!applications.data?.items.some(item=>item.id===application)&&
            <option value={application}>{row?.application_id===application?display(row.school_name_zh,row.school_name_en):t("tracking.none")}</option>}
        </select></TrackingField>
        <EnrollmentRelation label={t("enrollments.owner")} type="USER" value={ownerId} required
          initialLabel={row?display(row.owner_name_zh,row.owner_name_en):undefined} onChange={setOwnerId}/>
        {!isVisa&&!application&&<EnrollmentRelation type="ORGANIZATION" label={t("tracking.school")} value={organization}
          initialLabel={row?display(row.school_name_zh,row.school_name_en):undefined} onChange={setOrganization}/>}
        {!isVisa&&<TrackingField name="program"><input name="program" maxLength={160} defaultValue={row?.program??""}/></TrackingField>}
        {!isEntry&&<TrackingField name="country"><input name="country" maxLength={80} defaultValue={row?.country??""}/></TrackingField>}
        <label className="field"><span>{t("common.status")}</span><select value={status} onChange={event=>{setStatus(event.target.value);setConfirm(false);}}>
          {statuses.map(item=><option key={item} value={item}>{t("tracking.status."+item)}</option>)}
        </select></label>
        {date("follow_up_on","next",row?.follow_up_on)}
        {isVisa&&<TrackingField name="requirement"><select value={visaRequirement} onChange={event=>{setVisaRequirement(event.target.value);setConfirm(false);}}>
          {["UNKNOWN","REQUIRED","NOT_REQUIRED"].map(item=><option key={item} value={item}>{t("tracking.status."+item)}</option>)}
        </select></TrackingField>}
        {isVisa&&!noVisa&&<>
          <TrackingField name="visaType"><input name="visa_type" maxLength={100} defaultValue={row?.visa_type??""}/></TrackingField>
          {evidence("submission","submission_id","VISA_APPLICATION",row?.submission_id)}
          {evidence("appointment","appointment_id","VISA_APPOINTMENT",row?.appointment_id)}
          {evidence("result","result_id","VISA_RESULT",row?.result_id)}
          <TrackingField name="leadDays"><input name="lead_days" type="number" min={0} max={365} defaultValue={row?.lead_days??30} required/></TrackingField>
          {date("issued_on","issued",row?.issued_on)}{date("valid_from","validityStart",row?.valid_from)}{date("valid_until","validityEnd",row?.valid_until)}
        </>}
        {isEntry&&<>{date("planned_on","planned",row?.planned_on)}{status==="CONFIRMED"&&date("actual_on","actual",row?.actual_on,true)}</>}
        {isTransfer&&<>
          <TrackingField name="months"><input key={policy.data?.item?.id??"default"} name="study_months" type="number" min={1} max={120} defaultValue={row?.study_months??policy.data?.item?.study_months??24} required/></TrackingField>
          {date("planned_on","override",row?.planned_on)}{date("departure_on","departure",row?.departure_on)}{date("actual_on","transferred",row?.actual_on)}
          <TrackingField name="destination"><select key={Boolean(entries.data)?"loaded":"loading"} name="destination_id" defaultValue={row?.destination_id??""}>
            <option value="">{t("tracking.none")}</option>
            {entries.data?.items.filter(item=>item.id!==source&&item.status==="CONFIRMED").map(item=>
              <option key={item.id} value={item.id}>{[display(item.school_name_zh,item.school_name_en),item.program,item.actual_on].filter(Boolean).join(" · ")}</option>)}
            {row?.destination_id&&!entries.data?.items.some(item=>item.id===row.destination_id)&&
              <option value={row.destination_id}>{display(row.school_name_zh,row.school_name_en)}</option>}
          </select></TrackingField>
        </>}
      </div>
      {isVisa&&!noVisa&&<p className="field-help">{t("tracking.milestoneHelp")} <Link href={"/enrollments?focus="+enrollmentId+"&tab=admissions"}>{t("tracking.milestoneLink")}</Link></p>}
      {isTransfer&&<><p className="field-help">{t("tracking.destinationHelp")}</p><ReminderOffsets key={policy.data?.item?.id??"default"} offsets={row?.reminder_days??policy.data?.item?.reminder_days??defaultTransferOffsets}/></>}
      {(isVisa&&!noVisa||(isEntry&&status==="CONFIRMED"))&&<label className="checkbox-row">
        <input type="checkbox" checked={confirm} onChange={event=>setConfirm(event.target.checked)}/>
        {t(isVisa?"tracking.confirmVisa":"tracking.confirmEntry")}
      </label>}
      {confirm&&<><TrackingField name="reference"><input name="confirmation_reference" maxLength={200} required defaultValue={row?.confirmation_reference??""}/></TrackingField>
        <p className="field-help">{t("tracking.referenceHelp")}</p></>}
      {isEntry&&confirm&&policy.data?.item?.enabled&&<label className="checkbox-row"><input type="checkbox" name="start_transfer" defaultChecked/>{t("tracking.start")}</label>}
      <TrackingField name="note"><textarea name="note" maxLength={1000} defaultValue={row?.note??""}/></TrackingField>
    </fieldset>
    {(error||applications.failure||policy.failure||(isVisa&&list.failure))&&<InlineMessage type="error">{error||t("modules.loadFailed")}</InlineMessage>}
    <div className="drawer-actions"><button type="button" className="secondary-button" disabled={pending} onClick={onClose}>{t("common.cancel")}</button>
      <button className="primary-button" disabled={pending||!ownerId||applications.loading||Boolean(applications.failure)||(isVisa&&(list.loading||Boolean(list.failure)))
        ||(isTransfer&&(entries.loading||policy.loading||Boolean(entries.failure||policy.failure)))
        ||(isEntry&&status==="CONFIRMED"&&(policy.loading||Boolean(policy.failure)||(!row?.confirmed_at&&!confirm)))}>{t("common.save")}</button>
    </div>
  </form>;
}
