"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { useReceiptMutation } from "@/hooks/use-receipt-mutation";
import { academicCommand, assessmentKinds, decimalPattern, formats, resultStates, scoreSources, type Assessment, type Score } from "@/lib/academic-development";
import type { StudentDetail } from "@/lib/v200-repository";
import { useI18n } from "./i18n-provider";
import { StudentProgressPicker } from "./student-progress-picker";
import { AcademicYearInput, DateInput } from "./structured-inputs";
import { AccessibleDrawer, InlineMessage, SearchableSelect } from "./ui";

export type EditorActions = { onClose:()=>void; onSaved:()=>void };
export function AcademicForm({ title, onClose, onSaved, payload, children, invalid="academic.invalid" }: EditorActions & {
  title:string; payload:(form:FormData)=>Record<string,unknown>; children:ReactNode; invalid?:string;
}) {
  const { t } = useI18n();
  const [error,setError] = useState(false);
  const mutation = useReceiptMutation("/api/academic-development");
  const locked = mutation.pending || mutation.uncertain;
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(false);
    let command:Record<string,unknown> = {};
    if (!mutation.uncertain) {
      try {
        command=payload(new FormData(event.currentTarget));
        if (!academicCommand.safeParse({...command,requestKey:crypto.randomUUID()}).success) {setError(true);return;}
      } catch {setError(true);return;}
    }
    if (await mutation.send(command)) onSaved();
  };
  return <AccessibleDrawer title={title} guardChanges pending={locked} onClose={onClose}>
    <form onSubmit={save} className="academic-form">
      <fieldset className="follow-up-fields" disabled={locked}>{children}</fieldset>
      {(error||mutation.error)&&<InlineMessage type="error">{error?t(invalid):mutation.error}</InlineMessage>}
      <div className="drawer-actions">
        <button className="secondary-button" type="button" disabled={locked} data-drawer-dismiss>{t("common.cancel")}</button>
        <button className="primary-button" disabled={mutation.pending}>{t(mutation.pending?"common.saving":mutation.uncertain?"success.retry":"common.save")}</button>
      </div>
    </form>
  </AccessibleDrawer>;
}

type Placement = StudentDetail["academicRecords"][number];
export function placementLabel(record:Placement,locale:string){
  return [(locale==="en"?record.schoolEn:record.schoolZh)||record.schoolEn||record.schoolZh,record.curriculum,record.grade,record.academicYear,record.validFrom].filter(Boolean).join(" · ");
}
export function PlacementSelect({student,value,onChange}:{student:StudentDetail;value:string;onChange:(v:string)=>void}){
  const {t,locale}=useI18n();
  const options=student.academicRecords.filter(r=>!["PLANNED","CANCELLED"].includes(r.status)).map(r=>({value:r.id,label:placementLabel(r,locale)}));
  return <SearchableSelect label={t("academic.placement")} options={options} value={value} onChange={onChange}
    valueLabel={value&&!options.some(o=>o.value===value)?t("academic.schoolUnavailable"):undefined}
    actions={value?<button type="button" className="text-button" onClick={()=>onChange("")}>{t("business.clear")}</button>:undefined}/>;
}

type EditablePart = {key:string;format:Score["format"];initial?:Score};
function ScoreFields({part,index,readOnly,withResult,update,remove}:{
  part:EditablePart;index:number;readOnly:boolean;withResult:boolean;update:(format:Score["format"])=>void;remove:()=>void;
}){
  const {t}=useI18n();
  const prefix="score_"+part.key+"_";
  const initial=part.initial;
  return <div className="academic-score form-grid two-column">
    {index===0?<strong>{t("academic.total")}</strong>:<label className="field"><span>{t("academic.component")}</span>
      <input name={prefix+"label"} maxLength={80} defaultValue={initial?.label} readOnly={readOnly} required/></label>}
    <label className="field"><span>{t("academic.format")}</span>
      <select value={part.format} disabled={readOnly} onChange={e=>update(e.target.value as Score["format"])}>
        {formats.map(f=><option key={f} value={f}>{t("academic.format."+f)}</option>)}
      </select>
    </label>
    {part.format==="NUMBER"&&(["min","max"] as const).map(field=><label key={field} className="field">
      <span>{t("academic."+field)}</span><input name={prefix+field} required inputMode="decimal" pattern={decimalPattern}
        readOnly={readOnly} defaultValue={initial?.[field]??""}/></label>)}
    {part.format==="GRADE"&&<label className="field"><span>{t("academic.levels")}</span>
      <input name={prefix+"levels"} defaultValue={initial?.levels.join(", ")} required readOnly={readOnly} maxLength={1680}/></label>}
    {withResult&&<label className="field"><span>{t("academic.value")}</span>
      <input key={part.format} name={prefix+"value"} required={index===0} maxLength={200} defaultValue={initial?.value??""}
        inputMode={part.format==="NUMBER"?"decimal":"text"} pattern={part.format==="NUMBER"?decimalPattern:undefined}/></label>}
    {index>0&&!readOnly&&<button type="button" className="text-button" onClick={remove}>{t("academic.remove")}</button>}
  </div>;
}

export function AssessmentEditor({student,record,repeat=false,...actions}:EditorActions & {student:StudentDetail;record?:Assessment;repeat?:boolean}) {
  const {t,locale}=useI18n();
  const prior=repeat?undefined:record;
  const [id]=useState(()=>prior?.id??crypto.randomUUID());
  const [placement,setPlacement]=useState(prior?.placement_id??"");
  const [enrollment,setEnrollment]=useState(prior?.enrollment_id??"");
  const [state,setState]=useState<Assessment["state"]>(prior?.state??"UNKNOWN");
  const [parts,setParts]=useState<EditablePart[]>(()=>record?.scores.map(s=>({key:crypto.randomUUID(),format:s.format,initial:repeat?{...s,value:null}:s}))
    ??[{key:crypto.randomUUID(),format:"NUMBER"}]);
  const withResult=state==="CONFIRMED"||state==="REPORTED";
  const payload=(form:FormData)=>{
    const scores=parts.map((part,index)=>{
      const field=(name:string)=>String(form.get("score_"+part.key+"_"+name)??"").trim();
      return {label:index?field("label"):"TOTAL",format:part.format,min:field("min")||null,max:field("max")||null,
        levels:part.format==="GRADE"?field("levels").split(/[,，]/).map(s=>s.trim()):[],value:withResult?field("value")||null:null};
    });
    return {id,operation:"assessment",studentId:student.id,expectedRevision:prior?.revision??null,data:{
      name:form.get("name"),kind:repeat?record?.kind:form.get("kind"),edition:form.get("edition"),dimension:form.get("dimension"),
      scale:form.get("scale"),state,scores,placement_id:placement||null,enrollment_id:enrollment||null,assessed_on:form.get("assessed_on"),
      academic_year:form.get("academic_year")||null,term:form.get("term")||null,source:form.get("source"),evidence:form.get("evidence")||null,
      notes:form.get("notes")||null,change_reference:form.get("change_reference")||null,
      repeat_id:repeat?record?.id:null,repeat_revision:repeat?record?.revision:null,
    }};
  };
  return <AcademicForm {...actions} payload={payload} title={t(repeat?"academic.repeat":prior?"academic.correct":"academic.add")}>
    {repeat&&<p className="field-help">{t("academic.same")}</p>}
    <div className="form-grid two-column">
      <label className="field"><span>{t("academic.kind")}</span>
        <select name="kind" defaultValue={record?.kind??""} disabled={repeat} required>
          <option value="">{t("common.select")}</option>
          {assessmentKinds.map(k=><option key={k} value={k}>{t("academic.kind."+k)}</option>)}
        </select></label>
      {(["name","edition","dimension","scale"] as const).map(field=><label key={field} className="field">
        <span>{t("academic."+field)}</span><input name={field} defaultValue={record?.[field]} required readOnly={repeat} maxLength={field==="name"?120:field==="scale"?100:80}/></label>)}
      <label className="field"><span>{t("academic.assessed")}</span><DateInput name="assessed_on" aria-label={t("academic.assessed")} required defaultValue={prior?.assessed_on}/></label>
      <label className="field"><span>{t("education.academicYear")}</span><AcademicYearInput name="academic_year" defaultValue={prior?.academic_year??""} pastYears={90}/></label>
      <label className="field"><span>{t("academic.term")}</span><input name="term" defaultValue={prior?.term??""} maxLength={40}/></label>
    </div>
    <PlacementSelect student={student} value={placement} onChange={setPlacement}/>
    {prior?<p className="field-help">{t("applications.enrollment")} · {(locale==="en"?prior.cohort_name_en:prior.cohort_name_zh)||prior.cohort_name_en||prior.cohort_name_zh||t("ux.record.notRecorded")}</p>
      :<><StudentProgressPicker scope={{studentId:student.id,optionKind:"ENROLLMENT"}} label={t("academic.enrollment")} value={enrollment} onPick={e=>setEnrollment(e?.id??"")}/>
        <p className="field-help">{t("academic.before")}</p></>}
    <label className="field"><span>{t("academic.state")}</span>
      <select name="state" value={state} onChange={e=>setState(e.target.value as Assessment["state"])}>
        {resultStates.filter(s=>prior||s!=="VOID").map(s=><option key={s} value={s}>{t("academic.state."+s)}</option>)}
      </select></label>
    {parts.map((part,index)=><ScoreFields key={part.key} part={part} index={index} withResult={withResult} readOnly={repeat}
      update={format=>setParts(old=>old.map(p=>p===part?{...p,format}:p))} remove={()=>setParts(old=>old.filter(p=>p!==part))}/>)}
    {!repeat&&parts.length<21&&<button type="button" className="secondary-button" onClick={()=>setParts([...parts,{key:crypto.randomUUID(),format:"NUMBER"}])}>{t("academic.parts")}</button>}
    <label className="field"><span>{t("academic.source")}</span><select name="source" required defaultValue={prior?.source??""}>
      <option value="">{t("common.select")}</option>
      {scoreSources.map(s=><option key={s} value={s}>{t("academic.source."+s)}</option>)}</select></label>
    <label className="field"><span>{t("academic.evidence")}</span><input name="evidence" required={state==="CONFIRMED"} maxLength={200} defaultValue={prior?.evidence??""}/></label>
    <p className="field-help">{t("academic.confirmation")}</p>
    <label className="field"><span>{t("academic.notes")}</span><textarea name="notes" maxLength={1000} rows={2} defaultValue={prior?.notes??""}/></label>
    {prior&&state==="CONFIRMED"&&<label className="checkbox-field"><input type="checkbox" required/>{t("academic.verify")}</label>}
    {prior&&<label className="field"><span>{t("academic.reason")}</span><input name="change_reference" required minLength={5} maxLength={200}/></label>}
  </AcademicForm>;
}
