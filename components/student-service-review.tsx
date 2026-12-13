"use client";

import Link from "next/link";
import {useState} from "react";
import {useScopeQuery} from "@/hooks/use-scope-query";
import type {SuccessCase} from "@/lib/student-success-repository";
import {serviceHistory,serviceInbox,type ServiceGoal,type ServiceBrief,type ServiceEvent,type ServiceAction} from "@/lib/student-service";
import {useAppUser} from "./app-user-context";
import {useI18n} from "./i18n-provider";
import {useUserPreferences} from "./user-preferences-context";
import {InlineMessage} from "./ui";

type Start=(action:ServiceAction)=>void;
export function GoalProgress({goal}:{goal:ServiceGoal}){
  const {t,locale}=useI18n(),{formatDate}=useUserPreferences();
  const a=goal.academic;
  return <div className="service-progress">
    <b>{goal.title} · {t("success.goalStatus."+goal.status)}</b>
    {a&&<small>{[(locale==="en"?a.owner_name_en:a.owner_name_zh)||a.owner_name_en||a.owner_name_zh,a.target_on&&formatDate(a.target_on,{dateOnly:true})].filter(Boolean).join(" · ")}</small>}
    {a?.measure_revision&&<><small>{a.name} · {a.edition} · {a.dimension} · {a.scale}</small>
      <small>{t("academic.baseline")} {a.baseline_value??"—"} · {t("academic.targetValue")} {a.target_value??"—"} · {t("service.latest")} {a.actual??"—"} · {t("academic.gap")} {a.gap??"—"}</small></>}
    <small>{goal.evaluated_on?[formatDate(goal.evaluated_on,{dateOnly:true}),t("success.goalStatus."+goal.evaluation)].join(" · "):t("service.notEvaluated")}</small>
    {goal.evaluated_revision&&goal.evaluated_revision+1!==goal.revision&&<small>{t("service.adjusted")}</small>}
    {(a?.stale||goal.stale)&&<InlineMessage type="warning">{t("academic.stale")}</InlineMessage>}
  </div>;
}

export function WorkSummary({brief,all=false}:{brief:ServiceBrief;all?:boolean}){
  const {t,locale}=useI18n(),{formatDate}=useUserPreferences();
  const label=(zh:string|null,en:string|null)=>(locale==="en"?en:zh)||zh||en||"—";
  const open=brief.work.filter(x=>x.kind!=="GOAL");
  return <>
    <h3>{t("service.context")}</h3>
    {(all?brief.goals:brief.goals.filter(g=>["ACTIVE","PLANNED"].includes(g.status)).slice(0,3)).map(g=><GoalProgress goal={g} key={g.id}/>)}
    {!brief.work.length&&<p className="field-help">{t("service.empty")}</p>}
    {!all&&open.slice(0,5).map(x=><div className="service-progress" key={x.id}>
      <small>{t(x.kind==="TASK"?"service.taskLabel":"service."+x.kind)} · {label(x.owner_zh,x.owner)} {x.due&&" · "+formatDate(x.due,{dateOnly:true})}</small>
      {x.kind==="TASK"?<Link href={"/tasks/"+x.id}>{label(x.label_zh,x.label)}</Link>:<b>{x.label}</b>}
    </div>)}
    <h3>{t("successOutcome.title")} · {brief.outcomes.length}</h3>
    {(all?brief.outcomes:brief.outcomes.slice(0,2)).map(o=><p className="success-narrative" key={o.id}>
      {formatDate(o.day,{dateOnly:true})} · {o.title} · {t("successOutcome.result."+o.result)}</p>)}
  </>;
}

function EventEntry({item,record,start}:{item:ServiceEvent;record:SuccessCase;start:Start}){
  const {t,locale}=useI18n(),user=useAppUser(),{formatDate}=useUserPreferences();
  const label=(zh:string|null,en:string|null)=>(locale==="en"?en:zh)||zh||en||"—";
  const other=item.case_id===record.id?item.destination_id:item.case_id;
  const decision=item.kind==="TRANSITION"?"success.status.":item.kind==="EVALUATE"?"success.goalStatus.":"service.";
  return <article className="service-progress">
    <b>{t("service."+item.kind)} {item.conclusion&&" · "+t(decision+item.conclusion)}</b>
    <small>{formatDate(item.effective_on,{dateOnly:true})} · {label(item.actor_zh,item.actor_en)} · {t("enrollments.revision",{revision:item.case_revision})}</small>
    {item.goal_title&&<span>{item.goal_title} · {t("enrollments.revision",{revision:item.goal_revision??"—"})}</span>}
    {item.evidence&&<small>{item.evidence} · {t("enrollments.revision",{revision:item.assessment_revision??"—"})}</small>}
    {item.evidence_stale&&<small>{t("academic.stale")}</small>}
    {item.kind==="ASSIGN"&&item.conclusion==="OWNER"&&<small>{t("service.former")} · {label(item.previous_zh,item.previous_en)}</small>}
    {item.recipient_id&&<small>{t("service.recipient")} · {label(item.recipient_zh,item.recipient_en)}</small>}
    <p className="success-narrative">{item.reason}</p>
    {item.next_steps&&<p className="success-narrative">{t("service.next")} · {item.next_steps}</p>}
    {item.kind==="EVALUATE"&&item.response&&<small>{t("service.corrected")}</small>}
    {item.kind==="HANDOVER"&&item.response&&<small>{t("service."+item.response)}</small>}
    {item.decisions?.length?<details><summary>{t("service.check")} · {item.decisions.length}</summary>
      {item.decisions.map(d=><p key={d.kind+d.item_id}>{label(d.label_zh,d.label)} · {t("service."+d.action)}</p>)}</details>:null}
    {other&&<Link className="text-button" href={"/student-success?focus="+other}>{t(other===item.case_id?"service.from":"service.destination")} · {other===item.case_id?label(item.source_zh,item.source_en):label(item.destination_zh,item.destination_en)}</Link>}
    {item.kind==="HANDOVER"&&!item.response&&record.can_edit&&(record.id!==item.case_id?<small>{t("service.onlySource")}</small>:
      <div className="detail-actions">
        {user.id===item.recipient_id&&<button className="primary-button" onClick={()=>start({kind:"ACCEPT",event:item})}>{t("service.ACCEPT")}</button>}
        {(user.id===item.actor_id||user.id===record.owner_id||["SUPER_ADMIN","ADMIN"].includes(user.role))&&
          <button className="secondary-button" onClick={()=>start({kind:"WITHDRAW",event:item})}>{t("service.WITHDRAW")}</button>}
      </div>)}
  </article>;
}

type Props={record:SuccessCase;start:Start};
export function ServiceHistory({record,start,refresh}:Props&{refresh:number}){
  const {t}=useI18n(),[page,setPage]=useState(1);
  const result=useScopeQuery("/api/student-service","caseId="+record.id+"&resource=history&page="+page,serviceHistory.parse,refresh);
  return <section className="detail-section"><h3>{t("service.history")}</h3>
    {result.loading?<p role="status">{t("common.loading")}</p>:result.failure?<InlineMessage type="error">{t("success.loadFailed")} <button onClick={result.retry}>{t("common.retry")}</button></InlineMessage>:
      result.data?.items.map(item=><EventEntry key={item.id} item={item} record={record} start={start}/>)}
    {(page>1||result.data?.items.length===20)&&<div className="detail-actions">
      <button className="secondary-button" disabled={page===1||result.loading} onClick={()=>setPage(page-1)}>{t("cohorts.previous")}</button>
      <button className="secondary-button" disabled={result.data?.items.length!==20||result.loading} onClick={()=>setPage(page+1)}>{t("cohorts.next")}</button>
    </div>}
  </section>;
}

export function ServiceOverview({record,brief,start,onEdit,show}:Props&{brief:ServiceBrief;onEdit:()=>void;show:(tab:string)=>void}){
  const {t,locale}=useI18n(),{formatDate}=useUserPreferences();
  const label=(zh:string|null,en:string|null)=>(locale==="en"?en:zh)||zh||en||"—";
  const ended=["CLOSED","COMPLETED"].includes(record.status);
  const visit=brief.lastVisit;
  const buttons:ServiceAction["kind"][]=ended?["TRANSITION","HANDOVER"]:["VISIT","TASK","ASSIGN","HANDOVER","TRANSITION"];
  return <section className="detail-section service-overview">
    <dl className="enrollment-summary">
      <div><dt>{t("applications.enrollment")}</dt><dd><Link href={"/enrollments?focus="+record.enrollment_id}>{label(record.product_name_zh,record.product_name_en)} · {label(record.cohort_name_zh,record.cohort_name_en)}</Link></dd></div>
      <div><dt>{t("success.caseStatus")}</dt><dd>{t("success.status."+record.status)} · {label(record.owner_name_zh,record.owner_name_en)}</dd></div>
      <div><dt>{t("success.health")}</dt><dd>{t("success.health."+record.health_status)} {brief.healthAt&&" · "+formatDate(brief.healthAt)}</dd></div>
      <div><dt>{t("success.nextReview")}</dt><dd>{record.next_review_on?formatDate(record.next_review_on,{dateOnly:true}):"—"}</dd></div>
    </dl>
    {record.can_edit&&<div className="detail-actions">
      {buttons.map(kind=><button key={kind} className={kind===buttons[0]?"primary-button":"secondary-button"} onClick={()=>start({kind})}>{t("service."+kind)}</button>)}
      {!ended&&<button className="text-button" onClick={onEdit}>{t("success.edit")}</button>}
    </div>}
    {!!brief.pending.length&&<><h3>{t("service.pending")}</h3>{brief.pending.map(item=><EventEntry key={item.id} item={item} record={record} start={start}/>)}</>}
    {record.success_summary&&<p className="success-narrative">{record.success_summary}</p>}
    {record.plan_summary&&<p className="success-narrative">{t("success.plan_summary")} · {record.plan_summary}</p>}
    {visit&&<div className="service-progress"><b>{t("service.summary")} · {record.last_checkin_at&&formatDate(record.last_checkin_at)} {visit.source&&" · "+t("academic.source."+visit.source)}</b>
      <p className="success-narrative">{visit.summary}</p><small>{visit.next_steps}</small></div>}
    <div className="detail-actions">
      {([["goals","success.activeGoals",record.active_goal_count],["risks","successOps.openRisks",record.open_risk_count],
        ["interventions","successOps.activeInterventions",record.active_intervention_count],["tasks","success.openTasks",brief.work.filter(x=>x.kind==="TASK").length]] as const)
        .map(([tab,k,count])=><button key={tab} className="text-button" onClick={()=>show(tab)}>{t(k)} · {count??0}</button>)}
    </div>
    <WorkSummary brief={brief}/>
    {ended&&!brief.outcomes.length&&<p className="field-help">{t("successOutcome.completionWarning")}</p>}
    <div className="detail-actions"><Link href={"/students?focus="+record.student_id+"&view=academic"}>{t("academic.open")}</Link>
      <button className="text-button" onClick={()=>show("history")}>{t("service.showHistory")}</button></div>
  </section>;
}

const parseInbox=serviceInbox.parse;
export function PendingHandovers({open}:{open:(id:string)=>void}){
  const {t,locale}=useI18n(),[page,setPage]=useState(1);
  const {data,loading,failure,retry}=useScopeQuery("/api/student-service","resource=inbox&page="+page,parseInbox);
  if(failure)return <InlineMessage type="error">{t("service.pending")} · {t("success.loadFailed")} <button onClick={retry}>{t("common.retry")}</button></InlineMessage>;
  if(loading||(!data?.items.length&&page===1))return null;
  const label=(zh:string|null,en:string|null)=>(locale==="en"?en:zh)||zh||en||"—";
  return <section className="detail-section">
    <h3>{t("service.pending")}</h3>
    {data?.items.map(c=><button className="text-button" key={c.id} onClick={()=>open(c.id)}>
      {label(c.student_name_zh,c.student_name_en)} · {label(c.cohort_name_zh,c.cohort_name_en)}
    </button>)}
    <div className="page-actions">
      {page>1&&<button onClick={()=>setPage(page-1)}>{t("cohorts.previous")}</button>}
      {data?.more&&<button onClick={()=>setPage(page+1)}>{t("cohorts.next")}</button>}
    </div>
  </section>;
}
