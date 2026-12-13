"use client";
import type {StudentSuggestion} from "@/lib/ai/student-contracts";

import {useState,type FormEvent} from "react";
import {useReceiptMutation} from "@/hooks/use-receipt-mutation";
import {useScopeQuery} from "@/hooks/use-scope-query";
import {feedbackSources,type AssessmentOption} from "@/lib/academic-development";
import {successHealth} from "@/lib/student-success-input";
import type {SuccessCase} from "@/lib/student-success-repository";
import {serviceSave,serviceTargets,transitions,type ServiceAction,type ServiceBrief} from "@/lib/student-service";
import {AssessmentPicker} from "./academic-review";
import {EnrollmentRelation} from "./enrollment-relation";
import {useAppUser} from "./app-user-context";
import {useI18n} from "./i18n-provider";
import {GoalProgress,WorkSummary} from "./student-service-review";
import {DateInput} from "./structured-inputs";
import {AccessibleDrawer,InlineMessage,SearchableSelect} from "./ui";
import {useUserPreferences} from "./user-preferences-context";

type Destination={id:string;revision:number;label:string};
function DestinationPicker({id,selected,choose}:{id:string;selected?:Destination;choose:(d?:Destination)=>void}){
  const {t,locale}=useI18n(),{formatDate}=useUserPreferences();
  const [page,setPage]=useState(1),[q,search]=useState("");
  const result=useScopeQuery("/api/student-service",new URLSearchParams({caseId:id,resource:"targets",page:String(page),q}).toString(),serviceTargets.parse);
  const label=(zh:string|null,en:string|null)=>(locale==="en"?en:zh)||zh||en||"—";
  const rows=(result.failure?[]:result.data?.items??[]).map(c=>({value:c.id,revision:c.revision,
    label:[label(c.product_name_zh,c.product_name_en),label(c.cohort_name_zh,c.cohort_name_en),
      label(c.owner_name_zh,c.owner_name_en),formatDate(c.created_at,{includeTime:true})].join(" · ")}));
  return <>
    <SearchableSelect required label={t("service.destination")} options={rows} loading={result.loading}
      onSearch={value=>{search(value.slice(0,80));setPage(1);}} value={selected?.id??""} valueLabel={selected?.label}
      onChange={value=>{const row=rows.find(x=>x.value===value);choose(row?{...row,id:row.value}:undefined);}}
      resultsFooter={page>1||rows.length===20?<><button className="text-button" type="button" disabled={page===1||result.loading} onClick={()=>setPage(page-1)}>{t("cohorts.previous")}</button>
        <button className="text-button" type="button" disabled={rows.length!==20||result.loading} onClick={()=>setPage(page+1)}>{t("cohorts.next")}</button></>:undefined}/>
    {result.failure&&<InlineMessage type="error">{t("success.loadFailed")} <button type="button" onClick={result.retry}>{t("common.retry")}</button></InlineMessage>}
  </>;
}

export function ServiceEditor({record,brief,action,onClose,onSaved,suggestion}:{suggestion?:StudentSuggestion;
  record:SuccessCase;brief:ServiceBrief;action:ServiceAction;onClose:()=>void;onSaved:()=>void;
}){
  const {kind,goal}=action,{t,locale}=useI18n(),user=useAppUser();
  const {localDateTimeInput,localDateTimeToIso,formatDate}=useUserPreferences();
  const mutation=useReceiptMutation("/api/student-service","success.saveFailed");
  const locked=mutation.pending||mutation.uncertain;
  const [owner,setOwner]=useState(user.id),[recipient,setRecipient]=useState("");
  const [destination,choose]=useState<Destination>(),[stage,setStage]=useState(false);
  const [exam,setExam]=useState<AssessmentOption|null>(null),[health,setHealth]=useState(false);
  const [task,setTask]=useState(kind==="TASK"),[review,setReview]=useState(false),[error,setError]=useState("");
  const [transitionTo,setTransitionTo]=useState("");
  const activate=transitionTo==="ACTIVE";
  const [goalId,setGoal]=useState(goal?.id??"");
  const selected=brief.goals.find(x=>x.id===goalId);
  const visit=kind==="VISIT",evaluate=kind==="EVALUATE",assign=kind==="ASSIGN",transition=kind==="TRANSITION";
  const submit=async(e:FormEvent<HTMLFormElement>)=>{
    e.preventDefault();
    if(mutation.uncertain){if(await mutation.send({}))onSaved();return;}
    const data=new FormData(e.currentTarget),value=(name:string)=>String(data.get(name)??"").trim();
    const notes={reason:value("reason"),nextSteps:value("nextSteps")};
    const evidence=exam?{assessmentId:exam.id,assessmentRevision:exam.revision}:{};
    const related=selected?{goalId:selected.id,goalRevision:selected.revision}:{};
    const decisions=Object.fromEntries(brief.work.map(x=>{const key=x.kind+":"+x.id;return [key,value(key)||"KEEP"];}));
    const work=task?{task:{ownerId:owner,title:value("title"),dueAt:localDateTimeToIso(value("dueAt"))}}:{};
    let command;
    switch(kind){
      case "TASK":command={kind,...work,...related,checkinId:action.checkinId,checkinRevision:action.checkinRevision,
        interventionId:action.interventionId,interventionRevision:action.interventionRevision};break;
      case "VISIT":command={kind,...work,...related,...evidence,source:value("source"),summary:value("summary"),
        occurredAt:localDateTimeToIso(value("occurredAt")),nextSteps:notes.nextSteps,setReview:review,
        ...(review?{reviewOn:value("reviewOn")||null}:{}),...(health?{health:value("health"),rationale:value("rationale")}:{})};break;
      case "EVALUATE":command={kind,...notes,...related,...evidence,measureRevision:goal?.academic?.measure_revision??null,
        effectiveOn:value("effectiveOn"),conclusion:value("conclusion"),...(value("correct")?{previousEvent:goal?.evaluation_id}:{})};break;
      case "TRANSITION":command={kind,...notes,token:brief.token,decisions,...(activate&&recipient?{recipientId:recipient}:{}),conclusion:value("conclusion"),reviewOn:value("reviewOn")||null};break;
      case "ASSIGN":command={kind,...notes,token:brief.token,decisions,recipientId:recipient,changeCaseOwner:Boolean(value("changeCaseOwner"))};break;
      case "HANDOVER":command={kind,...notes,recipientId:recipient,...(stage?{destinationId:destination?.id,destinationRevision:destination?.revision}:{})};break;
      default:command={kind,reason:notes.reason,previousEvent:action.event?.id};
    }
    const payload={caseId:record.id,expectedRevision:brief.revision,command};
    if((stage&&!destination)||!serviceSave.safeParse({...payload,requestKey:"validate-only"}).success){
      setError(t("success.invalid"));return;
    }
    setError("");
    if(await mutation.send({...payload,aiDraftKey:suggestion?.key,aiStep:suggestion?.index}))onSaved();
  };
  const label=(zh:string|null,en:string|null)=>(locale==="en"?en:zh)||zh||en||"—";
  const select=(name:string,key:string,options:readonly string[],prefix:string)=><label className="field"><span>{t(key)}</span>
    <select name={name} required {...(name==="conclusion"&&transition?{value:transitionTo,onChange:(e:React.ChangeEvent<HTMLSelectElement>)=>setTransitionTo(e.target.value)}:{defaultValue:""})}><option value="">{t("service.selection")}</option>
      {options.map(x=><option key={x} value={x}>{t(prefix+x)}</option>)}</select></label>;
  const nextReview=<label className="field"><span>{t("success.nextReview")}</span><DateInput name="reviewOn" defaultValue={record.next_review_on??""}/></label>;
  return <AccessibleDrawer title={t("service."+kind)} guardChanges pending={locked} onClose={onClose}
    description={[label(record.student_name_zh,record.student_name_en),label(record.cohort_name_zh,record.cohort_name_en),t("success.status."+record.status)].join(" · ")}>
    <form onSubmit={submit}>
      <fieldset className="follow-up-fields" disabled={locked}>
        {action.context&&<b>{action.context}</b>}
        {action.event&&<p className="success-narrative">{action.event.reason} · {action.event.next_steps}</p>}
        {!goal&&(visit||kind==="TASK")&&<label className="field"><span>{t("success.goals")}</span>
          <select value={goalId} onChange={e=>setGoal(e.target.value)}><option value="">{t("success.wholeCase")}</option>
            {brief.goals.map(x=><option key={x.id} value={x.id}>{x.title}</option>)}</select></label>}
        {selected&&<GoalProgress goal={selected}/>}
        {(visit||evaluate)&&<AssessmentPicker required={false} studentId={record.student_id} enrollment={record.enrollment_id} selected={exam} choose={setExam}/>}
        {evaluate&&<>
          {select("conclusion","service.conclusion",["ACTIVE","ACHIEVED","NOT_ACHIEVED"],"success.goalStatus.")}
          <label className="field"><span>{t("service.assessment")}</span><DateInput name="effectiveOn" required/></label>
          {goal?.evaluated_revision&&goal.evaluated_revision+1===goal.revision&&<label className="checkbox-field"><input name="correct" type="checkbox"/>{t("service.correct")}</label>}
        </>}
        {visit&&<>
          {select("source","academic.source",feedbackSources,"academic.source.")}
          <label className="field"><span>{t("academic.occurred")}</span><DateInput name="occurredAt" type="datetime-local" defaultValue={localDateTimeInput(new Date().toISOString())} required/></label>
          <label className="field"><span>{t("academic.summary")}</span><textarea name="summary" maxLength={2000} required/></label>
          {!suggestion&&<label className="checkbox-field"><input type="checkbox" checked={health} onChange={e=>setHealth(e.target.checked)}/>{t("service.visitHealth")}</label>}
          {health&&<>{select("health","success.health",successHealth,"success.health.")}
            <label className="field"><span>{t("service.reason")}</span><textarea name="rationale" required maxLength={1000}/></label></>}
          <label className="checkbox-field"><input type="checkbox" checked={review} onChange={e=>setReview(e.target.checked)}/>{t("service.setReview")}</label>
          {review&&nextReview}
          {!suggestion&&<label className="checkbox-field"><input type="checkbox" checked={task} onChange={e=>setTask(e.target.checked)}/>{t("service.visitTask")}</label>}
        </>}
        {task&&<>
          <label className="field"><span>{t("service.title")}</span><input name="title" defaultValue={suggestion?.title} required maxLength={160}/></label>
          <label className="field"><span>{t("academic.taskDue")}</span><DateInput name="dueAt" required type="datetime-local"/></label>
          <EnrollmentRelation type="USER" required label={t("enrollments.owner")} value={owner} initialLabel={owner===user.id?user.displayName:undefined} onChange={setOwner}/>
        </>}
        {(kind==="HANDOVER"||transition||assign)&&<>
          <p>{t("enrollments.owner")} · {label(record.owner_name_zh,record.owner_name_en)} · {t("success.nextReview")} {record.next_review_on?formatDate(record.next_review_on,{dateOnly:true}):"—"}</p>
          {transition&&<>{select("conclusion","service.target",transitions(record.status),"success.status.")}{nextReview}</>}
          {kind==="HANDOVER"&&<>
            <p className="field-help">{t("service.handoverHint")}</p>
            <label className="checkbox-field"><input type="checkbox" checked={stage} onChange={e=>setStage(e.target.checked)}/>{t("service.stage")}</label>
            {stage&&<DestinationPicker id={record.id} selected={destination} choose={choose}/>}
          </>}
          {activate&&<EnrollmentRelation type="USER" label={t("service.OWNER")} value={recipient} onChange={setRecipient}/>}
          {!transition&&<EnrollmentRelation type="USER" required label={t("service.recipient")} value={recipient} onChange={setRecipient}/>}
          {assign&&<label className="checkbox-field"><input type="checkbox" name="changeCaseOwner"/>{t("service.OWNER")}</label>}
          {!assign&&<WorkSummary brief={brief} all/>}
          <h3>{t("service.open")}</h3>
          <small>{t("service.scope")}</small>
          {kind!=="HANDOVER"&&<p className="field-help">{t(assign?"service.assignHint":"service.reviewHint")}</p>}
          {brief.work.map(x=><div className="service-progress" key={x.kind+x.id}>
            <b>{t(x.kind==="TASK"?"service.taskLabel":"service."+x.kind)} · {label(x.label_zh,x.label)}</b>
            <small>{label(x.owner_zh,x.owner)} {x.due&&" · "+formatDate(x.due,{dateOnly:true})}</small>
            {transition&&select(x.kind+":"+x.id,"service.decision",["KEEP","DEFER"],"service.")}
            {assign&&x.editable&&<label className="checkbox-field"><input type="checkbox" name={x.kind+":"+x.id} value="REASSIGN"/>{t("service.REASSIGN")}</label>}
          </div>)}
        </>}
        {!visit&&kind!=="TASK"&&<label className="field"><span>{t("service.reason")}</span><textarea name="reason" rows={3} required maxLength={1000}/></label>}
        {!["TASK","ACCEPT","WITHDRAW"].includes(kind)&&<label className="field"><span>{t("service.next")}</span><textarea name="nextSteps" defaultValue={suggestion?.plan} required={!visit} maxLength={2000}/></label>}
      </fieldset>
      {(error||mutation.error)&&<InlineMessage type="error">{error||mutation.error}</InlineMessage>}
      <div className="drawer-actions"><button type="button" className="secondary-button" disabled={locked} onClick={onClose}>{t("common.cancel")}</button>
        <button className="primary-button" type="submit" disabled={mutation.pending}>{t(mutation.uncertain?"success.retry":"common.save")}</button></div>
    </form>
  </AccessibleDrawer>;
}
