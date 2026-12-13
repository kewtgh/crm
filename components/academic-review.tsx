"use client";

import { useState } from "react";
import { useScopeQuery } from "@/hooks/use-scope-query";
import { decimalPattern, feedbackSources, optionPage, type AcademicCase, type AcademicGoal, type AssessmentOption } from "@/lib/academic-development";
import { useI18n } from "./i18n-provider";
import { useUserPreferences } from "./user-preferences-context";
import { AcademicForm, type EditorActions } from "./academic-assessment-editor";
import { DateInput } from "./structured-inputs";
import { InlineMessage, SearchableSelect } from "./ui";

export function caseForGoal(goal:AcademicGoal) : AcademicCase {
  return {id:goal.case_id,revision:goal.case_revision,owner_id:goal.case_owner_id,owner_name_zh:goal.case_owner_zh,
    owner_name_en:goal.case_owner_en,cohort_name_en:goal.cohort_name_en,cohort_name_zh:goal.cohort_name_zh,
    enrollment_id:goal.enrollment_id,can_edit:goal.can_edit,next_review_on:goal.next_review_on,status:goal.case_status};
}

export function AssessmentPicker({studentId,enrollment,selected,choose,required}:{
  studentId:string; enrollment:string; selected:AssessmentOption|null; choose:(value:AssessmentOption|null)=>void; required:boolean;
}) {
  const {t}=useI18n();
  const {formatDate}=useUserPreferences();
  const [page,setPage]=useState(1);
  const [q,setSearch]=useState("");
  const [pageCount,setPageCount]=useState(1);
  const result=useScopeQuery("/api/academic-development",new URLSearchParams({studentId,enrollment,q,page:String(page),resource:"options"}).toString(),optionPage.parse);
  const rows=result.failure?[]:result.data?.items??[];
  const label=(item:AssessmentOption)=>[item.name,item.dimension,item.edition,formatDate(item.assessed_on,{dateOnly:true})].join(" · ");
  const pages=result.data?Math.ceil(result.data.total/result.data.pageSize):pageCount;
  const changePage=(next:number)=>{
    if(result.loading||next<1||next>pages)return;
    setPageCount(pages);
    setPage(next);
  };
  return <div className="student-progress-picker">
    <SearchableSelect label={t("academic.assessment")} required={required} value={selected?.id??""} valueLabel={selected?label(selected):undefined}
      placeholder={t("academic.searchScore")} onSearch={text=>{setSearch(text.slice(0,80));setPage(1);setPageCount(1);}} loading={result.loading}
      options={rows.map(item=>({value:item.id,label:label(item),detail:[item.scale,item.scores[0]?.value,t("academic.state."+item.state)].filter(Boolean).join(" · ")}))}
      onChange={id=>choose(rows.find(item=>item.id===id)??null)}
      actions={selected&&!required?<button type="button" className="text-button" onClick={()=>choose(null)}>{t("business.clear")}</button>:undefined}
      resultsFooter={page>1||pages>1?<><button type="button" className="text-button" aria-label={t("common.previousPage")} aria-disabled={page===1||result.loading} onClick={()=>changePage(page-1)}>‹</button>
        <span aria-live="polite">{t("tracking.optionPage",{page})}</span>
        <button type="button" className="text-button" aria-label={t("common.nextPage")} aria-disabled={page>=pages||result.loading} onClick={()=>changePage(page+1)}>›</button></>:undefined}/>
    {result.failure&&<InlineMessage type="error">{t("modules.loadFailed")} <button className="text-button" type="button" onClick={result.retry}>{t("common.retry")}</button></InlineMessage>}
  </div>;
}

export function AcademicReview({studentId,parent,goal,mode,...actions}:EditorActions & {
  studentId:string;parent:AcademicCase;goal?:AcademicGoal;mode:"link"|"REVIEW"|"FEEDBACK";
}){
  const {t,locale}=useI18n();
  const {localDateTimeInput,localDateTimeToIso,formatDate}=useUserPreferences();
  const [exam,setExam]=useState<AssessmentOption|null>(null);
  const [createTask,setCreateTask]=useState(false);
  const [id]=useState(()=>crypto.randomUUID());
  const score=exam?.scores[0];
  const linking=mode==="link";
  const payload=(form:FormData)=>{
    const refs={case_id:parent.id,case_revision:parent.revision,goal_id:goal?.id??null,goal_revision:goal?.revision??null,
      assessment_id:exam?.id??null,assessment_revision:exam?.revision??null};
    return {operation:"review",studentId,id:linking?goal?.id:id,data:linking?
      {...refs,operation:mode,measure_revision:goal?.measure_revision??null,target_value:form.get("target_value")||null}:
      {...refs,operation:mode,source:form.get("source"),occurred_at:localDateTimeToIso(String(form.get("occurred_at"))),
        summary:form.get("summary"),next_steps:form.get("next_steps")||null,next_review_on:form.get("next_review_on")||null,
        task_due_at:createTask?localDateTimeToIso(String(form.get("task_due_at"))):null}};
  };
  return <AcademicForm {...actions} payload={payload} invalid="academic.invalidReview" title={t(linking?"academic.link":"academic.type."+mode)}>
    <strong>{[locale==="en"?parent.cohort_name_en:parent.cohort_name_zh,goal?.title].filter(Boolean).join(" · ")}</strong>
    {goal?.description&&<p>{goal.description}</p>}
    {linking&&<p className="field-help">{t("academic.measureHelp")}</p>}
    {linking&&goal?.measure_revision&&<InlineMessage type="warning">{t("academic.replaceHelp")} {goal.name} · {goal.target_value??"—"}</InlineMessage>}
    <AssessmentPicker studentId={studentId} enrollment={parent.enrollment_id} selected={exam} choose={setExam} required={linking}/>
    {exam&&<p className="field-help">{[exam.scale,score?.value,t("academic.state."+exam.state)].filter(Boolean).join(" · ")}</p>}
    {linking&&score?.format==="NUMBER"&&<label className="field"><span>{t("academic.target")} · {score.min} – {score.max}</span>
      <input key={exam?.id} name="target_value" inputMode="decimal" pattern={decimalPattern}/></label>}
    {!linking&&<>
      <div className="form-grid two-column">
        <label className="field"><span>{t("academic.source")}</span><select name="source" required defaultValue="">
          <option value="">{t("common.select")}</option>{feedbackSources.map(s=><option key={s} value={s}>{t("academic.source."+s)}</option>)}
        </select></label>
        <label className="field"><span>{t("academic.occurred")}</span><DateInput type="datetime-local" name="occurred_at" required defaultValue={localDateTimeInput(new Date().toISOString())}/></label>
      </div>
      <label className="field"><span>{t("academic.summary")}</span><textarea name="summary" required maxLength={2000} rows={3}/></label>
      <p className="field-help">{t("success.notesHelp")}</p>
      <label className="field"><span>{t("academic.steps")}</span><textarea name="next_steps" maxLength={4000} rows={3}/></label>
      {mode==="REVIEW"&&<label className="field"><span>{t("academic.nextReview")}</span>
        <DateInput name="next_review_on" aria-label={t("academic.nextReview")}/>
        {parent.next_review_on&&<small>{t("success.nextReview")} · {formatDate(parent.next_review_on,{dateOnly:true})}</small>}</label>}
      <label className="checkbox-field"><input type="checkbox" checked={createTask} onChange={e=>setCreateTask(e.target.checked)}/>{t("academic.task")}</label>
      {createTask&&<label className="field"><span>{t("academic.taskDue")}</span><DateInput type="datetime-local" name="task_due_at" aria-label={t("academic.taskDue")} required/></label>}
    </>}
  </AcademicForm>;
}
