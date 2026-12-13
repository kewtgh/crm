"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { apiFetch, ApiClientError } from "@/lib/api-client";
import { defaultTransferOffsets, entryStatuses, progressSaveSchema, transferStatuses, visaStatuses,
  type ProgressKind, type ProgressOption, type ProgressRow, type TransferPolicy } from "@/lib/student-progress-contract";
import { useScopeQuery } from "@/hooks/use-scope-query";
import { AccessibleDrawer, InlineMessage } from "./ui";
import { EnrollmentRelation } from "./enrollment-relation";
import { useI18n } from "./i18n-provider";
import { DateInput } from "./structured-inputs";
import { StudentProgressPicker } from "./student-progress-picker";

export const progressEndpoint = "/api/student-progress";
const decodePolicy = (response: unknown) => response as {item: TransferPolicy | null};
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
  const {t} = useI18n();
  const [anchor,setAnchor] = useState<ProgressOption | null>(null);
  const [pending,setPending] = useState(false);
  const [selectionChanged, setSelectionChanged] = useState(false);
  const isTransfer = kind === "TRANSFER";
  const selectedEnrollment = row?.enrollment_id ?? anchor?.enrollmentId ?? "";
  const source = row?.source_id ?? (isTransfer ? anchor?.id : null) ?? "";
  const title = row ? t("common.edit")+" · "+t("tracking.kind."+kind)
    : t(kind==="VISA"?"tracking.addVisa":kind==="MATRICULATION"?"tracking.addEntry":"tracking.addTransfer");
  return <AccessibleDrawer guardChanges dirty={selectionChanged} pending={pending} title={title} onClose={onClose}>
    {!row && <fieldset className="follow-up-fields" disabled={pending}>
      <StudentProgressPicker required label={t(isTransfer ? "tracking.source" : "tracking.enrollment")}
        scope={{optionKind: isTransfer ? "ENTRY_SOURCE" : "ENROLLMENT", studentId}}
        value={anchor?.id ?? ""} onPick={item => { setAnchor(item); setSelectionChanged(true); }}/>
    </fieldset>}
    {selectedEnrollment ? <TrackingFields key={selectedEnrollment+":"+source} kind={kind} row={row} studentId={studentId}
      enrollmentId={selectedEnrollment} source={source} owner={row?.owner_id || anchor?.ownerId || viewerId}
      pending={pending} setPending={setPending} onSelectionChanged={() => setSelectionChanged(true)} onSaved={onSaved}/>
      : <p className="field-help">{t(kind==="TRANSFER"?"tracking.destinationHelp":"tracking.enrollFirst")}</p>}
  </AccessibleDrawer>;
}

function TrackingFields({kind,row,studentId,enrollmentId,source,owner,pending,setPending,onSelectionChanged,onSaved}:
 {kind:ProgressKind;row?:ProgressRow;studentId:string;enrollmentId:string;source:string;owner:string;pending:boolean;
  setPending:(pending:boolean)=>void;onSelectionChanged:()=>void;onSaved:()=>void}) {
  const {t,locale} = useI18n();
  const [id,setId] = useState(row?.id??"");
  const [status,setStatus] = useState(row?.status||defaultStatus[kind]);
  const [application,setApplication] = useState(row?.application_id??"");
  const [organization,setOrganization] = useState(row?.organization_id??"");
  const [ownerId,setOwnerId] = useState(owner);
  const [visaRequirement,setVisaRequirement] = useState(row?.visa_requirement??"UNKNOWN");
  const [submissionId, setSubmissionId] = useState(row?.submission_id ?? "");
  const [appointmentId, setAppointmentId] = useState(row?.appointment_id ?? "");
  const [resultId, setResultId] = useState(row?.result_id ?? "");
  const [destinationId, setDestinationId] = useState(row?.destination_id ?? "");
  const [confirm,setConfirm] = useState(false);
  const [error,setError] = useState("");
  const request = useRef<{payload:string;key:string} | null>(null);
  const policy = useScopeQuery(progressEndpoint,kind === "VISA" ? null : new URLSearchParams({resource:"effectivePolicy",enrollmentId}).toString(),decodePolicy);
  const statuses = kind==="VISA"?visaStatuses:kind==="MATRICULATION"?entryStatuses:transferStatuses;
  const display = (zh:string|null,en:string|null) => (locale==="zh-CN"?zh||en:en||zh)||t("tracking.none");
  const isVisa=kind==="VISA", isEntry=kind==="MATRICULATION", isTransfer=kind==="TRANSFER";
  const noVisa=isVisa&&visaRequirement==="NOT_REQUIRED";
  const selectApplication = (next: ProgressOption | null) => {
    if ((next?.id ?? "") === application) return;
    onSelectionChanged();
    setApplication(next?.id ?? "");
    setSubmissionId("");
    setAppointmentId("");
    setResultId("");
    setDestinationId("");
    setConfirm(false);
  };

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
      lead_days:noVisa ? row?.lead_days ?? 30 : Number(form.get("lead_days")),submission_id:noVisa ? null : submissionId || null,
      appointment_id:noVisa ? null : appointmentId || null,result_id:noVisa ? null : resultId || null,
      issued_on:value(form,"issued_on"),valid_from:value(form,"valid_from"),valid_until:value(form,"valid_until"),confirmation_reference,
    }:isEntry?{
      ...school,...dateValues,confirmation_reference,
    }:{
      ...school,...dateValues,source_id:source,destination_id:destinationId || null,country:value(form,"country"),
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
  const evidence=(name:string, optionKind: "VISA_APPLICATION" | "VISA_APPOINTMENT" | "VISA_RESULT", current: string, setSelection: (id: string) => void) =>
    <StudentProgressPicker key={`${name}:${application}`} scope={{optionKind, studentId, enrollmentId, applicationId: application || undefined}}
      label={t(`tracking.${name}`)} value={current} initialLabel={t(`milestones.type.${optionKind}`)}
      onPick={item => { onSelectionChanged(); setSelection(item?.id ?? ""); setConfirm(false); }}/>;
  return <form onSubmit={submit}>
    <fieldset className="follow-up-fields" disabled={pending}>
      <div className="form-grid two-column">
        <StudentProgressPicker scope={{optionKind:"APPLICATION", studentId, enrollmentId: isTransfer ? undefined : enrollmentId}}
          label={t("tracking.application")} value={application} onPick={selectApplication}
          initialLabel={row ? row.application_number || display(row.school_name_zh,row.school_name_en) : undefined}/>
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
          {evidence("submission","VISA_APPLICATION",submissionId,setSubmissionId)}
          {evidence("appointment","VISA_APPOINTMENT",appointmentId,setAppointmentId)}
          {evidence("result","VISA_RESULT",resultId,setResultId)}
          <TrackingField name="leadDays"><input name="lead_days" type="number" min={0} max={365} defaultValue={row?.lead_days??30} required/></TrackingField>
          {date("issued_on","issued",row?.issued_on)}{date("valid_from","validityStart",row?.valid_from)}{date("valid_until","validityEnd",row?.valid_until)}
        </>}
        {isEntry&&<>{date("planned_on","planned",row?.planned_on)}{status==="CONFIRMED"&&date("actual_on","actual",row?.actual_on,true)}</>}
        {isTransfer&&<>
          <TrackingField name="months"><input key={policy.data?.item?.id??"default"} name="study_months" type="number" min={1} max={120} defaultValue={row?.study_months??policy.data?.item?.study_months??24} required/></TrackingField>
          {date("planned_on","override",row?.planned_on)}{date("departure_on","departure",row?.departure_on)}{date("actual_on","transferred",row?.actual_on)}
          <StudentProgressPicker key={application} scope={{optionKind:"ENTRY_DESTINATION", studentId, sourceId: source,
            applicationId: application || undefined}} label={t("tracking.destination")} value={destinationId}
            onPick={item => { onSelectionChanged(); setDestinationId(item?.id ?? ""); }} initialLabel={row ? display(row.school_name_zh,row.school_name_en) : undefined}/>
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
    {(error||policy.failure)&&<InlineMessage type="error">{error||t("modules.loadFailed")} {policy.failure&&<button className="text-button" type="button" onClick={policy.retry}>{t("common.retry")}</button>}</InlineMessage>}
    <div className="drawer-actions"><button type="button" className="secondary-button" disabled={pending} data-drawer-dismiss>{t("common.cancel")}</button>
      <button className="primary-button" disabled={pending||!ownerId||(isTransfer&&(policy.loading||Boolean(policy.failure)))
        ||(isEntry&&status==="CONFIRMED"&&(policy.loading||Boolean(policy.failure)||(!row?.confirmed_at&&!confirm)))}>{t("common.save")}</button>
    </div>
  </form>;
}
