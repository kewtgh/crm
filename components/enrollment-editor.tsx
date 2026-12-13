"use client";
import Link from "next/link";
import type {OpportunityRecord} from "@/lib/sales-repository";
import { useEffect,useRef, useState } from "react";
import type { EnrollmentData } from "@/lib/enrollment-input";
import { enrollmentStatuses, enrollmentSaveSchema, enrollmentTimestamp } from "@/lib/enrollment-input";
import type { EnrollmentRecord } from "@/lib/enrollment-repository";

import { apiFetch, ApiClientError } from "@/lib/api-client";
import { presentApiError } from "@/lib/api-error-presenter";

import { useAppUser,useCapability } from "./app-user-context";
import { useI18n } from "./i18n-provider";
import { useUserPreferences } from "./user-preferences-context";
import { DateInput } from "./structured-inputs";
import { AccessibleDrawer, InlineMessage } from "./ui";
import { EnrollmentRelation } from "./enrollment-relation";

export type EnrollmentOrigin=Pick<OpportunityRecord,"id"|"productId"|"cohortId"|"householdId"|"stage"|"titleZh"|"titleEn"|"ownerId"|"ownerZh"|"ownerEn"|"subjectZh"|"subjectEn"|"productZh"|"productEn"|"cohortZh"|"cohortEn">;
export function EnrollmentEditor({opportunity,record, studentId = "", cohortId = "", studentLabel, cohortLabel, onClose, onSaved}: {
  opportunity?:EnrollmentOrigin;record?: EnrollmentRecord; studentId?: string; cohortId?: string; studentLabel?: string; cohortLabel?: string; onClose: () => void; onSaved: (id: string) => Promise<void>;
}) {
  const {t, locale} = useI18n(), user = useAppUser(), preferences = useUserPreferences(), sales=useCapability("opportunities.view");
  const say=(zh?:string|null,en?:string|null)=>(locale==="en"?en:zh)||zh||en||"";
  const buyer=opportunity?.householdId||null;
  const salesOwner=opportunity&&(opportunity.ownerId===user.id||["SUPER_ADMIN","ADMIN","SALES_DIRECTOR","SALES_MANAGER"].includes(user.role))?opportunity.ownerId:null;
  const [id] = useState(() => record?.id ?? crypto.randomUUID());
  const [data, setData] = useState<EnrollmentData>(() => ({student_id: record?.student_id ?? studentId, cohort_id: record?.cohort_id ?? opportunity?.cohortId ?? cohortId,
    household_id: record?.household_id ?? buyer, opportunity_id: record?.opportunity_id ?? opportunity?.id ?? null, status: record?.status ?? "LEAD",
    owner_id: record?.owner_id ?? user.id, sales_owner_id: record?.sales_owner_id ?? salesOwner, enrolled_at: record?.enrolled_at ?? null,
    completed_at: record?.completed_at ?? null, withdrawn_at: record?.withdrawn_at ?? null, withdrawal_reason: record?.withdrawal_reason ?? ""}));
  const [statusReason, setStatusReason] = useState(""), [householdLabel, setHouseholdLabel] = useState(locale === "en" ? record?.household_name_en : record?.household_name_zh);
  const [pending, setPending] = useState(false), [uncertain, setUncertain] = useState(false), [error, setError] = useState("");
  const [committed,setCommitted]=useState(false);
  const [original]=useState(()=>JSON.stringify(data));
  const attempt = useRef<ReturnType<typeof enrollmentSaveSchema.parse> | null>(null), busy = useRef(false);
  const change = <K extends keyof EnrollmentData>(key: K, value: EnrollmentData[K]) => setData(current => ({...current, [key]: value}));
  const manual=useRef(false), student=data.student_id;
  const [family,setFamily]=useState<{student:string;household?:string|null;failed?:boolean}>();
  const [ack,setAck]=useState(false);
  const selectStudent=(value:string)=>{
    manual.current=false;setAck(false);setFamily(undefined);
    setData(current=>({...current,student_id:value,household_id:buyer}));setHouseholdLabel(null);
  };
  useEffect(()=>{
    if(record||!student)return;
    const controller=new AbortController(),signal=controller.signal;
    void apiFetch<{id:string|null;zh:string;en:string}>("/api/enrollments?resource=family&studentId="+student,{signal}).then(row=>{
      if(signal.aborted)return;
      setFamily({student,household:row.id});
      if(!buyer&&!manual.current){
        setData(current=>current.student_id===student?{...current,household_id:row.id}:current);
        setHouseholdLabel(locale==="en"?row.en:row.zh);
      }
    }).catch(()=>{if(!signal.aborted)setFamily({student,failed:true});});
    return ()=>controller.abort();
  },[student,record,buyer,locale]);
  const pair=!record&&student&&data.cohort_id?new URLSearchParams({studentId:student,cohortId:data.cohort_id,pageSize:"1"}).toString():"";
  const [check,setCheck]=useState<{pair:string;existing?:string;failed?:boolean}>();
  useEffect(()=>{
    if(!pair)return;
    const controller=new AbortController(),signal=controller.signal;
    void apiFetch<{items:{id:string}[]}>("/api/enrollments?"+pair,{signal}).then(({items})=>{
      if(!signal.aborted)setCheck({pair,existing:items[0]?.id});
    }).catch(()=>{if(!signal.aborted)setCheck({pair,failed:true});});
    return ()=>controller.abort();
  },[pair]);
  const duplicate=check?.pair===pair&&check.existing;
  const familyMismatch=buyer&&family?.student===student&&family.household!==buyer;
  const checking=!!pair&&(check?.pair!==pair||family?.student!==student);
  const blocked=!!(checking||duplicate||(familyMismatch&&!ack));
  const submit = async (event: React.FormEvent) => {
    event.preventDefault(); if (busy.current||committed||(blocked&&!attempt.current)) return;
    if (!attempt.current) {
      const parsed = enrollmentSaveSchema.safeParse({id, expectedRevision: record?.revision ?? null, requestKey: crypto.randomUUID(), statusReason, data});
      if (!parsed.success) {setError(t("enrollments.invalid")); return;}
      attempt.current = parsed.data;
    }
    busy.current = true; setPending(true); setError("");
    try {
      await apiFetch("/api/enrollments", {method: record ? "PATCH" : "POST", headers: {"content-type": "application/json"}, body: JSON.stringify(attempt.current)});
      attempt.current = null; setUncertain(false);
    } catch (error) {
      const unknown = !(error instanceof ApiClientError) || error.status === 0 || error.status >= 500;
      setUncertain(unknown); if (!unknown) attempt.current = null;
      setError(presentApiError(error, t, "enrollments.saveFailed").message);
      busy.current = false; setPending(false); return;
    }
    // A refresh failure must never repeat the accepted domain mutation.
    setCommitted(true);
    try{await onSaved(id);}catch{setError(t("flow.savedRefreshFailed"));}
    finally{busy.current=false;setPending(false);}
  };
  return <AccessibleDrawer guardChanges={!committed} dirty={JSON.stringify(data)!==original||!!statusReason} pending={pending || uncertain} title={t(record ? "enrollments.edit" : "enrollments.create")} description={t("enrollments.identityHelp")} onClose={onClose}>
    <form onSubmit={submit}>
      <fieldset className="follow-up-fields" disabled={pending || uncertain || committed}>
        {record ? <div className="form-grid two-column"><label className="field"><span>{t("enrollments.student")}</span><input readOnly value={locale === "en" ? record.student_name_en : record.student_name_zh}/></label><label className="field"><span>{t("enrollments.cohort")}</span><input readOnly value={locale === "en" ? record.cohort_name_en : record.cohort_name_zh}/></label></div> : <>
          <EnrollmentRelation studentPages type="STUDENT" label={t("enrollments.student")} value={data.student_id} initialLabel={studentLabel} disabled={!!studentId} required onChange={value => void selectStudent(value)}/>
          <EnrollmentRelation type="COHORT" label={t("enrollments.cohort")} value={data.cohort_id} openCohorts productId={opportunity?.productId??undefined} initialLabel={cohortLabel||say(opportunity?.cohortZh,opportunity?.cohortEn)} disabled={!!cohortId||!!opportunity?.cohortId} required onChange={value => change("cohort_id", value)}/><p className="field-help">{t("enrollments.cohortRule")}</p>
        </>}
        {checking&&<p role="status">{t("common.loading")}</p>}
        {duplicate&&<InlineMessage type="info">{t("enrollments.duplicate")} <Link href={"/enrollments?focus="+duplicate}>{say("打开已有报名","Open existing enrollment")}</Link></InlineMessage>}
        {check?.pair===pair&&check.failed&&<InlineMessage type="warning">{say("未能预查重复报名，保存时将再次验证。","Could not check for duplicates. Saving will validate the enrollment.")}</InlineMessage>}
        {family?.failed&&<InlineMessage type="warning">{t("enrollments.prefillFailed")}</InlineMessage>}
        {familyMismatch&&<label className="field"><input type="checkbox" checked={ack} onChange={event=>setAck(event.target.checked)}/>{say("学生当前家庭不同或尚未登记。我已核实本次报名由该商机家庭购买。","The student's household is different or unknown. I verified that the opportunity household is buying this service.")}</label>}
        <EnrollmentRelation type="HOUSEHOLD" label={t("enrollments.household")} value={data.household_id ?? ""} disabled={!!buyer} initialLabel={buyer?say(opportunity?.subjectZh,opportunity?.subjectEn):householdLabel??undefined} onChange={value=>{manual.current=true;change("household_id",value||null);}}/><p className="field-help">{t("enrollments.householdHelp")}</p>
        {sales&&<EnrollmentRelation disabled={!!opportunity} type="OPPORTUNITY" label={t("enrollments.opportunity")} value={data.opportunity_id ?? ""} initialLabel={opportunity?say(opportunity.titleZh,opportunity.titleEn):say(record?.opportunity_title_zh,record?.opportunity_title_en)} onChange={value => change("opportunity_id", value || null)}/>}
        <label className="field"><span>{t("common.status")}</span><select name="status" value={data.status} onChange={event => change("status", event.target.value as EnrollmentData["status"])}>{enrollmentStatuses.map(value => <option key={value} value={value}>{t(`enrollments.status.${value}`)}</option>)}</select></label>
        <EnrollmentRelation type="USER" label={t("enrollments.owner")} value={data.owner_id} initialLabel={record ? (locale === "en" ? record.owner_name_en : record.owner_name_zh) ?? undefined : user.displayName} required onChange={value => change("owner_id", value)}/>
        <EnrollmentRelation type="USER" label={t("enrollments.salesOwner")} value={data.sales_owner_id ?? ""} initialLabel={record?say(record.sales_owner_name_zh,record.sales_owner_name_en):say(opportunity?.ownerZh,opportunity?.ownerEn)} onChange={value => change("sales_owner_id", value || null)}/>
        <div className="form-grid two-column">{(["enrolled_at", "completed_at", "withdrawn_at"] as const).map(key => <label className="field" key={key}><span>{t(`enrollments.${key}`)}</span><DateInput name={key} type="datetime-local" value={data[key] ? preferences.localDateTimeInput(data[key]) : ""} onChange={event => change(key, enrollmentTimestamp(event.target.value, record?.[key] ?? null, preferences.localDateTimeInput, preferences.localDateTimeToIso))}/></label>)}</div>
        <label className="field"><span>{t("enrollments.withdrawalReason")}</span><textarea name="withdrawal_reason" maxLength={1000} rows={3} value={data.withdrawal_reason} onChange={event => change("withdrawal_reason", event.target.value)}/></label>
        <label className="field"><span>{t("enrollments.statusReason")}</span><textarea name="statusReason" maxLength={1000} rows={2} value={statusReason} onChange={event => setStatusReason(event.target.value)}/></label>
      </fieldset>
      {error && <InlineMessage type="error">{error}</InlineMessage>}{uncertain && <InlineMessage type="warning">{t("enrollments.uncertain")}</InlineMessage>}
      <div className="drawer-actions">{committed?<button type="button" className="primary-button" onClick={onClose}>{t("common.close")}</button>:<><button className="secondary-button" type="button" disabled={pending || uncertain} data-drawer-dismiss onClick={onClose}>{t("common.cancel")}</button><button className="primary-button" disabled={pending||(blocked&&!uncertain)} aria-busy={pending}>{t(pending ? "common.saving" : uncertain ? "enrollments.retry" : "common.save")}</button></>}</div>
    </form>
  </AccessibleDrawer>;
}
