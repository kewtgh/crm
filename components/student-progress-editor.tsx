"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { apiFetch } from "@/lib/api-client";
import { useReceiptMutation } from "@/hooks/use-receipt-mutation";
import type { StudentDetail } from "@/lib/v200-repository";
import type { ApplicationRecord } from "@/lib/application-repository";
import { ApplicationEditor } from "./application-editor";
import { VisaMilestoneField } from "./visa-milestone-field";
import { placementLabel } from "./academic-assessment-editor";
import { useUserPreferences } from "./user-preferences-context";
import { defaultTransferOffsets, entryStatuses, progressSaveSchema, transferStatuses, visaStatuses,
  type ProgressPage, type JourneyAnchor, type ProgressKind, type ProgressOption, type ProgressRow, type TransferPolicy } from "@/lib/student-progress-contract";
import { useScopeQuery } from "@/hooks/use-scope-query";
import { AccessibleDrawer, InlineMessage, Pagination, SearchableSelect } from "./ui";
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

export function StudentProgressEditor({kind,row,studentId,viewerId,onClose,onSaved,initial,placements}:
 {kind: ProgressKind; row?: ProgressRow; studentId: string; viewerId: string; onClose:()=>void; onSaved:(id:string)=>void;initial?:JourneyAnchor;placements?:StudentDetail["academicRecords"]}) {
  const {t} = useI18n();
  const [anchor,setAnchor] = useState<ProgressOption | null>(null);
  const [pending,setPending] = useState(false);
  const [selectionChanged, setSelectionChanged] = useState(false);
  const isTransfer = kind === "TRANSFER";
  const selectedEnrollment = row?.enrollment_id ?? initial?.enrollmentId ?? anchor?.enrollmentId ?? "";
  const source = row?.source_id ?? initial?.sourceId ?? (isTransfer ? anchor?.id : null) ?? "";
  const title = row ? t("common.edit")+" · "+t("tracking.kind."+kind)
    : t(kind==="VISA"?"tracking.addVisa":kind==="MATRICULATION"?"tracking.addEntry":"tracking.addTransfer");
  return <AccessibleDrawer guardChanges dirty={selectionChanged} pending={pending} title={title} onClose={onClose}>
    {initial&&!initial.applicationId&&<p className="field-help">{initial.label}</p>}
    {!row && !initial && <fieldset className="follow-up-fields" disabled={pending}>
      <StudentProgressPicker required label={t(isTransfer ? "tracking.source" : "tracking.enrollment")}
        scope={{optionKind: isTransfer ? "ENTRY_SOURCE" : "ENROLLMENT", studentId}}
        value={anchor?.id ?? ""} onPick={item => { setAnchor(item); setSelectionChanged(true); }}/>
    </fieldset>}
    {selectedEnrollment ? <TrackingFields key={selectedEnrollment+":"+source} kind={kind} row={row} studentId={studentId}
      enrollmentId={selectedEnrollment} source={source} owner={row?.owner_id || initial?.ownerId || anchor?.ownerId || viewerId}
      initial={initial} anchor={anchor} placements={placements} viewerId={viewerId}
      pending={pending} setPending={setPending} onSelectionChanged={() => setSelectionChanged(true)} onSaved={onSaved}/>
      : <p className="field-help">{t(kind==="TRANSFER"?"tracking.destinationHelp":"tracking.enrollFirst")}</p>}
  </AccessibleDrawer>;
}

function TrackingFields({kind,row,studentId,enrollmentId,source,owner,pending,setPending,onSelectionChanged,onSaved,initial,anchor,placements,viewerId}:
 {kind:ProgressKind;row?:ProgressRow;studentId:string;enrollmentId:string;source:string;owner:string;pending:boolean;
  setPending:(pending:boolean)=>void;onSelectionChanged:()=>void;onSaved:(id:string)=>void; initial?:JourneyAnchor;anchor:ProgressOption|null;placements?:StudentDetail["academicRecords"];viewerId:string}) {
  const {t,locale} = useI18n();
  const [id] = useState(()=>row?.id??crypto.randomUUID());
  const mutation=useReceiptMutation(progressEndpoint);
  useEffect(()=>{setPending(mutation.pending||mutation.uncertain);},[mutation.pending,mutation.uncertain,setPending]);
  const [creating,setCreating]=useState(false);
  const [placement,setPlacement]=useState(row?.placement_id??"");
  const [target,setTarget]=useState<ProgressOption|null>(null);
  const [destination,setDestination]=useState<ProgressOption|null>(null);
  const [pickerVersion,reloadPicker]=useState(0);
  const [status,setStatus] = useState(row?.status||defaultStatus[kind]);
  const [application,setApplication] = useState(row?.application_id??initial?.applicationId??"");
  const [organization,setOrganization] = useState(row?.organization_id??"");
  const [ownerId,setOwnerId] = useState(owner);
  const [visaRequirement,setVisaRequirement] = useState(row?.visa_requirement??"UNKNOWN");
  const [submissionId, setSubmissionId] = useState(row?.submission_id ?? "");
  const [appointmentId, setAppointmentId] = useState(row?.appointment_id ?? "");
  const [resultId, setResultId] = useState(row?.result_id ?? "");
  const [destinationId, setDestinationId] = useState(row?.destination_id ?? "");
  const [confirm,setConfirm] = useState(false);
  const [error,setError] = useState("");
  const policy = useScopeQuery(progressEndpoint,kind === "VISA" ? null : new URLSearchParams({resource:"effectivePolicy",enrollmentId}).toString(),decodePolicy);
  const statuses = kind==="VISA"?visaStatuses:kind==="MATRICULATION"?entryStatuses:transferStatuses;
  const display = (zh:string|null,en:string|null) => (locale==="zh-CN"?zh||en:en||zh)||t("tracking.none");
  const isVisa=kind==="VISA", isEntry=kind==="MATRICULATION", isTransfer=kind==="TRANSFER";
  const noVisa=isVisa&&visaRequirement==="NOT_REQUIRED";
  const selectApplication = (next: ProgressOption | null) => {
    if ((next?.id ?? "") === application) return;
    onSelectionChanged();
    setTarget(next);
    setApplication(next?.id ?? "");
    setOrganization("");
    setDestination(null);
    setPlacement("");
    setSubmissionId("");
    setAppointmentId("");
    setResultId("");
    setDestinationId("");
    setConfirm(false);
  };

  const appRevision=application?(target?.revision??row?.application_revision??initial?.applicationRevision??null):null;
  const appLabel=target?[display(target.nameZh,target.nameEn),target.context].filter(Boolean).join(" · "):
    row?[display(row.school_name_zh,row.school_name_en),row.application_number].filter(Boolean).join(" · "):initial?.label;
  const enrollmentLabel=row?display(row.cohort_name_zh,row.cohort_name_en):anchor?display(anchor.contextZh,anchor.contextEn):initial?.label;
  const placementOptions=(placements??[]).filter(p=>p.schoolId&&p.schoolId===row?.school_id&&!["PLANNED","CANCELLED"].includes(p.status));
  const sameSchool=row&&row.application_id===(application||null)&&row.organization_id===(organization||null);
  const sourceRevision=row?.source_revision??initial?.sourceRevision??anchor?.revision;
  const transferOrigin=isTransfer&&sourceRevision?{studentId,sourceId:source,sourceRevision,transferId:id,transferRevision:row?.revision??null}:undefined;
  const createApplicationSaved=async(savedId:string)=>{
    try{
      const {item}=await apiFetch<{item:ApplicationRecord}>("/api/applications?id="+savedId);
      if(item.student_id!==studentId||item.id!==savedId)throw new Error();
      selectApplication({id:item.id,enrollmentId:item.enrollment_id,ownerId:item.owner_id,revision:item.revision,nameZh:item.target_name_zh,
        nameEn:item.target_name_en,context:item.external_application_id,contextZh:item.cohort_name_zh,contextEn:item.cohort_name_en,
        date:item.deadline_on,sequence:null,status:item.status});
      reloadPicker(n=>n+1);
    }catch{setError(t("audit.savedRefreshFailed"));reloadPicker(n=>n+1);}
    finally{setCreating(false);}
  };
  const submit=async(event:FormEvent<HTMLFormElement>)=>{
    if(event.target!==event.currentTarget)return;
    event.preventDefault();
    if(mutation.pending)return;
    if(mutation.uncertain){
      if(await mutation.send({})) onSaved(id);
      return;
    }
    const form=new FormData(event.currentTarget);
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
    const nodeRevision=(name:string)=>Number(form.get(name+"Revision"))||null;
    const journey={studentId,transferOrigin:initial?.transferOrigin,fromApplication:Boolean(initial?.applicationId),applicationRevision:appRevision,
      sourceRevision:transferOrigin?.sourceRevision??null,
      destinationRevision:destinationId?destination?.revision??row?.destination_revision??null:null,
      policyId:policy.data?.item?.id??null,policyRevision:policy.data?.item?.revision??null,
      placementId:isEntry&&status==="CONFIRMED"&&sameSchool?placement||null:null,
      placementRevision:placementOptions.find(p=>p.id===placement)?.revision??row?.placement_revision??null,
      submissionRevision:nodeRevision("submission"),appointmentRevision:nodeRevision("appointment"),resultRevision:nodeRevision("result")};
    if(isVisa&&!noVisa&&((submissionId&&!journey.submissionRevision)||(appointmentId&&!journey.appointmentRevision)||(resultId&&!journey.resultRevision))){
      setError(t("tracking.staleNode"));return;
    }
    const common={operation:"progress",id,expectedRevision:row?.revision??null,journey,
      confirm,startTransfer:form.get("start_transfer")==="on"&&confirm,data:{...base,...details}};
    const checked=progressSaveSchema.safeParse({...common,requestKey:crypto.randomUUID()});
    if(!checked.success){setError(t("tracking.error.TRACKING_INPUT_INVALID"));return;}
    setError("");
    if(await mutation.send(common))onSaved(id);
  };
  const date=(name:string,label:string,current?:string|null,required=false)=><TrackingField name={label}>
    <DateInput name={name} aria-label={t("tracking."+label)} defaultValue={current??""} required={required}/>
  </TrackingField>;
  const evidence=(name:string, optionKind: "VISA_APPLICATION" | "VISA_APPOINTMENT" | "VISA_RESULT", current: string, setSelection: (id: string) => void) =>
    <VisaMilestoneField key={name+":"+application} origin={{studentId,enrollmentId,applicationId:application||null,
      applicationRevision:appRevision,attemptId:id,attemptRevision:row?.revision??null,type:optionKind}} name={name}
      id={current} owner={ownerId} context={[enrollmentLabel,application?appLabel:t("tracking.noApplication")].filter(Boolean).join(" · ")}
      canOpen={!row||row.application_id===(application||null)}
      choose={next=>{onSelectionChanged();setSelection(next);setConfirm(false);}}/>;
  return <><form onSubmit={submit}>
    <fieldset className="follow-up-fields" disabled={pending||mutation.uncertain}>
      {isTransfer&&<p className="field-help">{row&&t("tracking.personalPolicy")+" · "}
        {policy.data?.item?.id?t(policy.data.item.cohort_id?"tracking.cohortPolicy":"tracking.productPolicy")+
        " · "+(policy.data.item.enabled?policy.data.item.study_months+" "+t("tracking.monthsLabel")+" · "+policy.data.item.reminder_days.join(" / ")+" "+t("tracking.beforeDays"):t("tracking.disabledPolicy")):
          policy.loading?t("common.loading"):t("tracking.disabledPolicy")}</p>}
      {row?.destination_id&&<p className="field-help">{t("tracking.correction")}</p>}
      <div className="form-grid two-column">
        {initial?.applicationId?<p><strong>{t("tracking.application")}</strong> · {initial.label}</p>:<div>
        <StudentProgressPicker key={pickerVersion} scope={{optionKind:"APPLICATION", studentId, enrollmentId: isTransfer ? undefined : enrollmentId}}
          label={t("tracking.application")} value={application} onPick={selectApplication} initialLabel={application?appLabel:undefined}/>
        {isTransfer&&<div className="student-progress-actions">
          <button type="button" className="text-button" disabled={!transferOrigin} onClick={()=>setCreating(true)}>{t("tracking.createTarget")}</button>
          {application&&<Link className="text-button" target="_blank" rel="noopener" href={"/applications?focus="+application}>{t("tracking.openTarget")}</Link>}
        </div>}</div>}
        <EnrollmentRelation label={t("enrollments.owner")} type="USER" value={ownerId} required
          initialLabel={row?display(row.owner_name_zh,row.owner_name_en):undefined} onChange={setOwnerId}/>
        {!isVisa&&!application&&<EnrollmentRelation type="ORGANIZATION" label={t("tracking.school")} value={organization}
          initialLabel={row?display(row.school_name_zh,row.school_name_en):undefined} onChange={next=>{setOrganization(next);setPlacement("");setDestinationId("");setDestination(null);setConfirm(false);}}/>}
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
          <div className="journey-validity" key={resultId}>
            {date("issued_on","issued",row?.result_id===resultId?row.issued_on:null)}
            {date("valid_from","validityStart",row?.result_id===resultId?row.valid_from:null)}
            {date("valid_until","validityEnd",row?.result_id===resultId?row.valid_until:null)}
          </div>
        </>}
        {isEntry&&<>{date("planned_on","planned",row?.planned_on)}{status==="CONFIRMED"&&date("actual_on","actual",row?.actual_on,true)}</>}
        {isTransfer&&<>
          <TrackingField name="months"><input key={policy.data?.item?.id??"default"} name="study_months" type="number" min={1} max={120} defaultValue={row?.study_months??policy.data?.item?.study_months??24} required/></TrackingField>
          {date("planned_on","override",row?.planned_on)}{date("departure_on","departure",row?.departure_on)}{date("actual_on","transferred",row?.actual_on)}
          <StudentProgressPicker key={application+":"+pickerVersion} scope={{optionKind:"ENTRY_DESTINATION", studentId, sourceId: source,
            applicationId: application || undefined}} label={t("tracking.destination")} value={destinationId}
            onPick={item => { onSelectionChanged();setDestination(item);setDestinationId(item?.id ?? ""); }} initialLabel={destination?display(destination.nameZh,destination.nameEn):row&&row.destination_id===destinationId?display(row.school_name_zh,row.school_name_en):undefined}/>
        </>}
      </div>
      {isVisa&&!noVisa&&<p className="field-help">{t(row&&row.application_id!==(application||null)?"tracking.changesPending":"tracking.attachHelp")}</p>}
      {isEntry&&status==="CONFIRMED"&&(row&&sameSchool&&placements?<div>
        <SearchableSelect label={t("tracking.placement")} value={placement} options={placementOptions.map(p=>({value:p.id,label:placementLabel(p,locale)}))}
          valueLabel={placement&&!placementOptions.some(p=>p.id===placement)?t("tracking.none"):undefined}
          actions={placement?<button type="button" className="text-button" onClick={()=>{setPlacement("");onSelectionChanged();}}>{t("business.clear")}</button>:undefined}
          onChange={id=>{setPlacement(id);onSelectionChanged();}}/>
        <p className="field-help">{t("tracking.placementHint")}</p></div>:<p className="field-help">{t("tracking.placementHelp")}</p>)}
      {transferOrigin&&application&&<DestinationEntry key={application} studentId={studentId} source={source} viewerId={viewerId}
        initial={{transferOrigin,enrollmentId:target?.enrollmentId??row?.application_enrollment_id??"",applicationId:application,applicationRevision:appRevision??undefined,label:appLabel??""}}
        onConfirmed={item=>{setDestination(item);setDestinationId(item.id);onSelectionChanged();reloadPicker(n=>n+1);}}/>}
      {isTransfer&&<><p className="field-help">{t("tracking.destinationHelp")}</p><ReminderOffsets key={policy.data?.item?.id??"default"} offsets={row?.reminder_days??policy.data?.item?.reminder_days??defaultTransferOffsets}/></>}
      {(isVisa&&!noVisa||(isEntry&&status==="CONFIRMED"))&&<label className="checkbox-row">
        <input type="checkbox" checked={confirm} onChange={event=>setConfirm(event.target.checked)}/>
        {t(isVisa?"tracking.confirmVisa":"tracking.confirmEntry")}
      </label>}
      {confirm&&<><TrackingField name="reference"><input name="confirmation_reference" maxLength={200} required defaultValue={row?.confirmation_reference??""}/></TrackingField>
        <p className="field-help">{t("tracking.referenceHelp")}</p></>}
      {isEntry&&confirm&&!row?.transfer_id&&policy.data?.item?.enabled&&<label className="checkbox-row"><input type="checkbox" name="start_transfer" defaultChecked/>{t("tracking.start")}</label>}
      <TrackingField name="note"><textarea name="note" maxLength={1000} defaultValue={row?.note??""}/></TrackingField>
    </fieldset>
    {mutation.error&&<InlineMessage type="error">{mutation.error}</InlineMessage>}
    {(error||policy.failure)&&<InlineMessage type="error">{error||t("modules.loadFailed")} {policy.failure&&<button className="text-button" type="button" onClick={policy.retry}>{t("common.retry")}</button>}</InlineMessage>}
    <div className="drawer-actions"><button type="button" className="secondary-button" disabled={pending||mutation.uncertain} data-drawer-dismiss>{t("common.cancel")}</button>
      <button className="primary-button" disabled={mutation.pending||(!mutation.uncertain&&(!ownerId||(isTransfer&&(policy.loading||Boolean(policy.failure)))
        ||(isEntry&&status==="CONFIRMED"&&(policy.loading||Boolean(policy.failure)||(!row?.confirmed_at&&!confirm)))))}>{t(mutation.uncertain?"enrollments.retry":"common.save")}</button>
    </div>
  </form>
  {creating&&transferOrigin&&<ApplicationEditor journey={{origin:transferOrigin,studentId,enrollmentId,label:enrollmentLabel??"",school:organization||undefined,
    schoolLabel:row&&row.organization_id===organization?display(row.school_name_zh,row.school_name_en):undefined}}
    onClose={()=>setCreating(false)} onSaved={createApplicationSaved}/>}</>;
}


const readEntries=(value:unknown)=>value as ProgressPage<ProgressRow>;

function DestinationEntry({studentId,source,viewerId,initial,onConfirmed}:{
  studentId:string;source:string;viewerId:string;initial:JourneyAnchor;onConfirmed:(option:ProgressOption)=>void;
}){
  const {t,locale}=useI18n();
  const {formatDate}=useUserPreferences();
  const [editor,setEditor]=useState<{row?:ProgressRow}|null>(null);
  const [revision,refresh]=useState(0);
  const [page,setPage]=useState(1);
  const [notice,setNotice]=useState("");
  const scope=new URLSearchParams({studentId,applicationId:initial.applicationId!,kind:"MATRICULATION",live:"1",page:String(page)});
  const entries=useScopeQuery(progressEndpoint,scope.toString(),readEntries,revision);
  const pick=(item:ProgressRow)=>{
    if(item.id===source||item.application_id!==initial.applicationId||item.enrollment_id!==initial.enrollmentId||
      item.student_id!==studentId||item.kind!=="MATRICULATION"||item.status!=="CONFIRMED")return;
    onConfirmed({id:item.id,revision:item.revision,enrollmentId:item.enrollment_id,ownerId:item.owner_id,
      nameZh:item.school_name_zh,nameEn:item.school_name_en,context:item.program,contextZh:item.cohort_name_zh,
      contextEn:item.cohort_name_en,status:null,date:item.actual_on,sequence:null});
    setNotice(t("tracking.saveTransfer"));
  };
  const saved=async(id:string)=>{
    try{
      const result=await apiFetch<ProgressPage<ProgressRow>>(progressEndpoint+"?"+new URLSearchParams({studentId,recordId:id}));
      const entry=result.items[0];
      if(!entry||entry.id!==id||entry.application_id!==initial.applicationId)throw new Error();
      if(entry.status==="CONFIRMED") pick(entry);
      else setNotice(t("tracking.saved"));
    }catch{setNotice(t("audit.savedRefreshFailed"));}
    finally{setEditor(null);refresh(n=>n+1);}
  };
  const data=entries.data;
  return <section className="journey-node" aria-label={t("tracking.destinationEntry")}>
    {entries.loading?<p role="status">{t("common.loading")}</p>:entries.failure||!data?
      <button type="button" className="text-button" onClick={entries.retry}>{t("common.retry")}</button>:<>
      {data.items.map(item=><div key={item.id} className="student-progress-actions">
        <span>{[locale==="en"?item.cohort_name_en:item.cohort_name_zh,item.program,t("tracking.status."+item.status),
          item.actual_on||item.planned_on?formatDate((item.actual_on||item.planned_on)!,{dateOnly:true}):null].filter(Boolean).join(" · ")}</span>
        {item.id!==source&&item.status==="CONFIRMED"&&<button type="button" className="text-button" onClick={()=>pick(item)}>{t("tracking.useEntry")}</button>}
        {item.id!==source&&item.status!=="CONFIRMED"&&item.can_edit&&<button type="button" className="text-button" onClick={()=>setEditor({row:item})}>{t("tracking.destinationEntry")}</button>}
      </div>)}
      {data.total>data.pageSize&&<Pagination page={page} totalPages={Math.ceil(data.total/data.pageSize)} total={data.total} pageSize={data.pageSize} onPage={setPage}/>}
      {!data.total&&<button className="secondary-button" type="button" onClick={()=>setEditor({})}>{t("tracking.destinationEntry")}</button>}
    </>}
    {notice&&<p role="status">{notice}</p>}
    {editor&&<StudentProgressEditor kind="MATRICULATION" row={editor.row} initial={initial} viewerId={viewerId}
      studentId={studentId} onClose={()=>setEditor(null)} onSaved={saved}/>}
  </section>;
}
