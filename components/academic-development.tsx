"use client";
import {ReportEntry} from "./report-entry";
import {StudentAssist} from "./ai-assist";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { useScopeQuery } from "@/hooks/use-scope-query";
import { assessmentKinds, assessmentPage, casePage, feedbackPage, goalPage, summarySchema, trendPage,
  type AcademicCase, type AcademicGoal, type AcademicSummary, type Assessment } from "@/lib/academic-development";
import type { StudentDetail } from "@/lib/v200-repository";
import { useI18n } from "./i18n-provider";
import { useUserPreferences } from "./user-preferences-context";
import { AssessmentEditor, placementLabel, PlacementSelect } from "./academic-assessment-editor";
import {useSearchParams} from "next/navigation";
import { AcademicReview, caseForGoal } from "./academic-review";
import { SuccessGoalEditor } from "./student-success-editor";
import { SuccessOutcomeEditor } from "./student-success-outcomes-panel";
import { SectionHeader } from "./responsive-detail-layout";
import { AcademicYearInput, DateInput } from "./structured-inputs";
import { AccessibleDrawer, InlineMessage, Pagination, StatusBadge } from "./ui";

const endpoint="/api/academic-development";
const queryFor=(studentId:string,resource:string,page=1,filters:Record<string,string>={})=>
  new URLSearchParams({studentId,resource,page:String(page),...filters}).toString();
type PageInfo = {page:number;total:number;pageSize:number};
function ListState({query,children,onPage}:{query:{loading:boolean;failure?:string;retry:()=>void;data:PageInfo|null};children:ReactNode;onPage:(page:number)=>void}){
  const {t}=useI18n();
  if(query.loading)return <p role="status">{t("common.loading")}</p>;
  if(query.failure)return <InlineMessage type="error">{t(query.failure==="restricted"?"workspace.restricted":"modules.loadFailed")} <button type="button" className="text-button" onClick={query.retry}>{t("common.retry")}</button></InlineMessage>;
  if(!query.data)return null;
  const {page,total,pageSize}=query.data;
  return <>{children}{(page>1||total>pageSize)&&<Pagination page={page} total={total} pageSize={pageSize} totalPages={Math.max(1,Math.ceil(total/pageSize))} onPage={onPage}/>}</>;
}

export function AcademicHighlights({studentId,compact=false}:{studentId:string;compact?:boolean}){
  const {t}=useI18n();
  const {formatDate}=useUserPreferences();
  const summary=useScopeQuery(endpoint,queryFor(studentId,"summary"),summarySchema.parse);
  const result=summary.data;
  const tile=(key:string,row:AcademicSummary["recent"])=><div>
    <dt>{t("academic."+key)}</dt>
    <dd>{row?<><b>{row.name} · {row.scores[0]?.value??formatDate(row.assessed_on,{dateOnly:true})}</b>
      <small>{[row.dimension,row.edition,row.scale,key==="planned"?null:formatDate(row.assessed_on,{dateOnly:true})].filter(Boolean).join(" · ")}</small></>:t("ux.record.notRecorded")}</dd>
  </div>;
  return <section className="detail-section academic-highlights" aria-label={t("academic.title")}>
    {compact&&<SectionHeader title={t("academic.title")} action={<Link className="text-button" href={`/students?focus=${studentId}&view=academic`}>{t("academic.open")}</Link>}/>}
    {summary.loading?<p role="status">{t("common.loading")}</p>:summary.failure||!result?
      <InlineMessage type="error">{t("modules.loadFailed")} <button className="text-button" onClick={summary.retry}>{t("common.retry")}</button></InlineMessage>:
      <dl className="academic-strip">
        {tile("recent",result.recent)}{tile("language",result.language)}
        <div><dt>{t("success.activeGoals")}</dt><dd><b>{result.active}</b>
          {result.review&&<small>{t("success.nextReview")} · {formatDate(result.review,{dateOnly:true})}</small>}</dd></div>
        {result.planned&&tile("planned",result.planned)}
      </dl>}
  </section>;
}

function ResultDetail({item,student}:{item:Assessment;student:StudentDetail}){
  const {locale,t}=useI18n();
  const {formatDate}=useUserPreferences();
  const placement=student.academicRecords.find(p=>p.id===item.placement_id);
  const names=(zh:string|null,en:string|null)=>(locale==="en"?en:zh)||zh||en;
  return <dl className="academic-facts">
    {item.scores.map((part,i)=><div key={part.label}><dt>{i?part.label:t("academic.total")}</dt><dd>{part.value??t("ux.record.notRecorded")}
      <small>{part.format==="NUMBER"?part.min+" – "+part.max:part.format==="GRADE"?part.levels.join(" · "):t("academic.format.TEXT")}</small></dd></div>)}
    {item.placement_id&&<div><dt>{t("academic.placement")}</dt><dd>{placement?placementLabel(placement,locale):t("academic.schoolUnavailable")}</dd></div>}
    {item.enrollment_id&&<div><dt>{t("applications.enrollment")}</dt><dd>{names(item.cohort_name_zh,item.cohort_name_en)||t("workspace.restricted")}</dd></div>}
    <div><dt>{t("academic.source")}</dt><dd>{t("academic.source."+item.source)}</dd></div>
    {item.evidence&&<div><dt>{t("academic.evidence")}</dt><dd>{item.evidence}</dd></div>}
    <div><dt>{t("academic.by")}</dt><dd>{names(item.recorder_zh,item.recorder_en)||t("workspace.unavailable")}<small>{formatDate(item.recorded_at,{includeTime:true})}</small></dd></div>
    {item.confirmed_at&&<div><dt>{t("academic.confirmedAt")}</dt><dd>{formatDate(item.confirmed_at,{includeTime:true})}</dd></div>}
    {item.notes&&<div><dt>{t("academic.notes")}</dt><dd>{item.notes}</dd></div>}
    {item.change_reference&&<div><dt>{t("academic.reason")}</dt><dd>{item.change_reference}</dd></div>}
  </dl>;
}

function EvidenceDrawer({student,item,mode,onClose}:{student:StudentDetail;item:Assessment;mode:"history"|"trend";onClose:()=>void}){
  const {t}=useI18n();
  const {formatDate}=useUserPreferences();
  const [page,setPage]=useState(1);
  const history=useScopeQuery(endpoint,mode==="history"?queryFor(student.id,"history",page,{recordId:item.id}):null,assessmentPage.parse);
  const trend=useScopeQuery(endpoint,mode==="trend"?queryFor(student.id,"trends",page,{series:item.comparison_key}):null,trendPage.parse);
  return <AccessibleDrawer title={t("academic."+mode)} description={[item.name,item.edition,item.dimension,item.scale].join(" · ")} onClose={onClose}>
    {mode==="history"?<ListState query={history} onPage={setPage}>
      {history.data?.items.map(row=><section key={row.revision} className="detail-section">
        <h3>v{row.revision} · {row.name} · {t("academic.state."+row.state)}</h3>
        <p>{[t("academic.kind."+row.kind),row.edition,row.dimension,row.scale,formatDate(row.assessed_on,{dateOnly:true}),row.academic_year,row.term].filter(Boolean).join(" · ")}</p>
        <ResultDetail item={row} student={student}/>
      </section>)}
    </ListState>:<ListState query={trend} onPage={setPage}>
      <p className="field-help">{t("academic.comparison")}</p>
      {(trend.data?.total??0)<2&&<p>{t("academic.notEnough")}</p>}
      <table className="academic-trend"><thead><tr><th>{t("academic.assessed")}</th><th>{t("academic.total")}</th><th>{t("academic.change")}</th></tr></thead>
        <tbody>{trend.data?.items.map(point=><tr key={point.assessed_on}><td>{formatDate(point.assessed_on,{dateOnly:true})}</td>
          <td>{point.actual??t("academic.sameDay")}</td><td>{point.change===null?"—":(Number(point.change)>0?"+":"")+point.change}</td></tr>)}</tbody>
      </table>
    </ListState>}
  </AccessibleDrawer>;
}

function Assessments({student,editable,onChanged}:{student:StudentDetail;editable:boolean;onChanged:()=>void}){
  const {t}=useI18n();
  const {formatDate}=useUserPreferences();
  const [page,setPage]=useState(1);
  const params=useSearchParams();
  const recordId=params.get("focus")===student.id?params.get("assessmentId"):null;
  const [filters,setFilters]=useState<Record<string,string>>(recordId?{recordId}:{});
  const [placement,setPlacement]=useState("");
  const [invalid,setInvalid]=useState(false);
  const [epoch,reset]=useState(0);
  const [editor,edit]=useState<{item?:Assessment;repeat?:boolean}|null>(null);
  const [evidence,setEvidence]=useState<{item:Assessment;mode:"history"|"trend"}|null>(null);
  const results=useScopeQuery(endpoint,queryFor(student.id,"assessments",page,filters),assessmentPage.parse);
  const clear=()=>{setPage(1);setFilters({});setPlacement("");setInvalid(false);reset(v=>v+1);};
  return <>
    <SectionHeader title={t("academic.results")} action={editable&&<button className="primary-button" onClick={()=>edit({})}>{t("academic.add")}</button>}/>
    <details className="academic-filters" open={Object.keys(filters).length>0||undefined}>
      <summary>{t("academic.filter")}</summary>
      <form key={epoch} onSubmit={e=>{
        e.preventDefault();
        const data=Object.fromEntries(new FormData(e.currentTarget)) as Record<string,string>;
        if(data.from&&data.to&&data.from>data.to){setInvalid(true);return;}
        setInvalid(false);setPage(1);setFilters(Object.fromEntries(Object.entries({...data,placement}).filter(([,value])=>value.trim())));
      }}>
        <div className="academic-filter-grid">
          <label className="field"><span>{t("academic.search")}</span><input type="search" name="q" maxLength={80}/></label>
          <label className="field"><span>{t("academic.kind")}</span><select name="kind"><option value="">{t("academic.all")}</option>
            {assessmentKinds.map(k=><option value={k} key={k}>{t("academic.kind."+k)}</option>)}</select></label>
          <PlacementSelect student={student} value={placement} onChange={setPlacement}/>
          <label className="field"><span>{t("education.academicYear")}</span><AcademicYearInput name="year" pastYears={90}/></label>
          {["from","to"].map(field=><label key={field} className="field"><span>{t("academic."+field)}</span><DateInput name={field} aria-label={t("academic."+field)}/></label>)}
        </div>
        {invalid&&<InlineMessage type="error">{t("academic.filtersInvalid")}</InlineMessage>}
        <div className="page-actions"><button className="secondary-button">{t("academic.apply")}</button>
          <button type="button" className="text-button" onClick={clear}>{t("academic.clear")}</button></div>
      </form>
    </details>
    <ListState query={results} onPage={setPage}>
      {!results.data?.items.length&&<p className="detail-empty">{t("academic.empty")}</p>}
      {results.data?.items.map(row=><article key={row.id} className="academic-row">
        <details>
          <summary><span className="academic-result"><span><b>{row.name} · {row.dimension}</b>
            <small>{[formatDate(row.assessed_on,{dateOnly:true}),t("academic.kind."+row.kind),row.edition,row.scale,row.academic_year,row.term].filter(Boolean).join(" · ")}</small></span>
            <span>{row.scores[0]?.value!==null&&<strong>{row.scores[0]?.value}</strong>} <StatusBadge tone={row.state==="CONFIRMED"?"green":"blue"}>{t("academic.state."+row.state)}</StatusBadge></span>
          </span></summary>
          <ResultDetail item={row} student={student}/>
        </details>
        <div className="page-actions">
          {row.state==="CONFIRMED"&&row.scores[0]?.format==="NUMBER"&&<button className="text-button" onClick={()=>setEvidence({item:row,mode:"trend"})}>{t("academic.trend")}</button>}
          {editable&&row.can_edit&&row.state!=="VOID"&&<button className="text-button" onClick={()=>edit({item:row,repeat:true})}>{t("academic.repeat")}</button>}
          {editable&&row.can_edit&&<button className="text-button" onClick={()=>edit({item:row})}>{t("academic.correct")}</button>}
          {row.revision>1&&<button className="text-button" onClick={()=>setEvidence({item:row,mode:"history"})}>{t("academic.history")} · {row.revision}</button>}
        </div>
      </article>)}
    </ListState>
    {editor&&<AssessmentEditor student={student} record={editor.item} repeat={editor.repeat} onClose={()=>edit(null)} onSaved={onChanged}/>}
    {evidence&&<EvidenceDrawer {...evidence} student={student} onClose={()=>setEvidence(null)}/>}
  </>;
}

type Action={parent:AcademicCase;goal?:AcademicGoal;mode:"goal"|"link"|"REVIEW"|"FEEDBACK"|"outcome"};
function Plans({studentId,editable,onChanged}:{studentId:string;editable:boolean;onChanged:(feedback:boolean)=>void}){
  const {t,locale}=useI18n();
  const {formatDate}=useUserPreferences();
  const [page,setPage]=useState(1);
  const [caseNumber,setCaseNumber]=useState(1);
  const [caseSearch,setCaseSearch]=useState("");
  const [search,setSearch]=useState("");
  const [action,setAction]=useState<Action|null>(null);
  const cases=useScopeQuery(endpoint,queryFor(studentId,"cases",caseNumber,{q:caseSearch}),casePage.parse);
  const goals=useScopeQuery(endpoint,queryFor(studentId,"goals",page,{q:search}),goalPage.parse);
  const name=(zh:string|null,en:string|null)=>(locale==="en"?en:zh)||zh||en||t("ux.record.notRecorded");
  const day=(value:string)=>formatDate(value,{dateOnly:true});
  const onClose=()=>setAction(null);
  const actions={onClose,onSaved:async()=>onChanged(action?.mode==="REVIEW"||action?.mode==="FEEDBACK"),onReload:()=>{setAction(null);goals.retry();cases.retry();}};
  return <>
    <SectionHeader title={t("academic.case")}/>
    <p className="field-help">{t("academic.goalsHelp")}</p>
    {(caseSearch||cases.data&&cases.data.total>5)&&<input type="search" aria-label={t("academic.caseSearch")} placeholder={t("academic.caseSearch")}
      value={caseSearch} maxLength={80} onChange={e=>{setCaseNumber(1);setCaseSearch(e.target.value);}}/>}
    <ListState query={cases} onPage={setCaseNumber}>
      {!cases.data?.items.length&&<p className="detail-empty">{t("academic.noCase")} <Link href={`/students?focus=${studentId}&view=journey`}>{t("academic.enrollments")}</Link></p>}
      {cases.data?.items.map(parent=><article key={parent.id} className="academic-row">
        <b>{name(parent.cohort_name_zh,parent.cohort_name_en)}</b>
        <small>{[t("success.status."+parent.status),name(parent.owner_name_zh,parent.owner_name_en),
          parent.next_review_on?t("success.nextReview")+" · "+day(parent.next_review_on):null].filter(Boolean).join(" · ")}</small>
        <div className="page-actions">
          {editable&&parent.can_edit&&<>
            <button className="secondary-button" onClick={()=>setAction({parent,mode:"goal"})}>{t("success.addGoal")}</button>
            <button className="text-button" onClick={()=>setAction({parent,mode:"FEEDBACK"})}>{t("academic.newFeedback")}</button>
            <button className="text-button" onClick={()=>setAction({parent,mode:"REVIEW"})}>{t("academic.review")}</button>
          </>}
          <Link className="text-button" href={`/student-success?focus=${parent.id}`}>{t("academic.support")}</Link>
        </div>
      </article>)}
    </ListState>
    <SectionHeader title={t("success.goals")} action={<form onSubmit={e=>{e.preventDefault();setSearch(String(new FormData(e.currentTarget).get("q")??""));setPage(1);}}>
      <input type="search" name="q" maxLength={80} aria-label={t("academic.goalFilter")} placeholder={t("academic.goalFilter")}/>
      <button className="text-button">{t("common.search")}</button>
    </form>}/>
    <ListState query={goals} onPage={setPage}>
      {!goals.data?.items.length&&<p className="detail-empty">{t("academic.noGoal")}</p>}
      {goals.data?.items.map(goal=>{
        const parent=caseForGoal(goal);
        return <article key={goal.id} className="academic-row">
          <b>{goal.title}</b> <StatusBadge tone={goal.status==="ACHIEVED"?"green":"blue"}>{t("success.goalStatus."+goal.status)}</StatusBadge>
          <small>{[name(goal.cohort_name_zh,goal.cohort_name_en),name(goal.owner_name_zh,goal.owner_name_en),
            goal.target_on?t("success.target")+" · "+day(goal.target_on):null,goal.next_review_on?t("success.nextReview")+" · "+day(goal.next_review_on):null].filter(Boolean).join(" · ")}</small>
          {goal.description&&<p>{goal.description}</p>}
          {goal.stale?<InlineMessage type="warning">{t("academic.stale")}</InlineMessage>:goal.measure_revision&&<>
            <p>{[t("academic.baseline"),goal.name,goal.edition,goal.dimension,goal.scale,goal.baseline_on?day(goal.baseline_on):null,goal.baseline_value].filter(Boolean).join(" · ")}</p>
            <dl className="academic-strip">
              <div><dt>{t("academic.targetValue")}</dt><dd>{goal.target_value??"—"}</dd></div>
              <div><dt>{t("academic.latest")}</dt><dd>{goal.actual??(goal.latest_on?t("academic.sameDay"):"—")} {goal.latest_on&&<small>{day(goal.latest_on)}</small>}</dd></div>
              <div><dt>{t("academic.gap")}</dt><dd>{goal.gap??"—"}</dd></div>
            </dl>
          </>}
          <div className="page-actions">
            {editable&&goal.can_edit&&<>
              <button className="text-button" onClick={()=>setAction({parent,goal,mode:"link"})}>{t(goal.measure_revision?"academic.replace":"academic.link")}</button>
              <button className="secondary-button" onClick={()=>setAction({parent,goal,mode:"REVIEW"})}>{t("academic.review")}</button>
              <button className="text-button" onClick={()=>setAction({parent,goal,mode:"goal"})}>{t("success.editGoal")}</button>
              <button className="text-button" onClick={()=>setAction({parent,goal,mode:"outcome"})}>{t("successOutcome.create")}</button>
            </>}
            <Link className="text-button" href={`/student-success?focus=${goal.case_id}`}>{t("academic.outcomes")} · {goal.outcomes}</Link>
          </div>
        </article>;
      })}
    </ListState>
    {action&&(action.mode==="goal"?<SuccessGoalEditor academic caseRecord={action.parent} record={action.goal} {...actions}/>:
      action.mode==="outcome"?<SuccessOutcomeEditor caseRecord={action.parent} goal={action.goal} {...actions}/>:
      <AcademicReview studentId={studentId} mode={action.mode} parent={action.parent} goal={action.goal} {...actions}/>)}
  </>;
}

function Feedback({studentId}:{studentId:string}){
  const {t,locale}=useI18n();
  const {formatDate}=useUserPreferences();
  const [page,setPage]=useState(1);
  const params=useSearchParams();
  const [focus,choose]=useState(params.get("focus")===studentId?params.get("feedbackId"):null);
  const reviews=useScopeQuery(endpoint,queryFor(studentId,"feedback",page,focus?{recordId:focus}:{}),feedbackPage.parse);
  return <ListState query={reviews} onPage={setPage}>
    {focus&&<button type="button" className="text-button" onClick={()=>choose(null)}>{t("actions.reset")}</button>}
    {!reviews.data?.items.length&&<p className="detail-empty">{t("academic.noFeedback")}</p>}
    {reviews.data?.items.map(item=><article key={item.id} className="academic-row">
      <b>{item.review_kind?t("academic.type."+item.review_kind):t("academic.checkin")}</b> · {item.source?t("academic.source."+item.source):t("ux.record.notRecorded")}
      <small>{[formatDate(item.occurred_at,{includeTime:true}),locale==="en"?item.conducted_name_en:item.conducted_name_zh,item.goal_title,item.assessment,
        item.assessed_on?formatDate(item.assessed_on,{dateOnly:true}):null,item.assessment_revision?"v"+item.assessment_revision:null].filter(Boolean).join(" · ")}</small>
      {item.stale&&<InlineMessage type="warning">{t("academic.stale")}</InlineMessage>}
      <p>{item.summary}</p>
      {item.next_steps&&<p><strong>{t("academic.steps")}</strong> · {item.next_steps}</p>}
      <div className="page-actions">
        {item.task_id&&<Link className="text-button" href={`/tasks/${item.task_id}`}>{t("academic.taskLink")} · {t("crm.status."+item.task_status)}</Link>}
        <Link className="text-button" href={`/student-success?focus=${item.case_id}`}>{t("academic.support")}</Link>
      </div>
    </article>)}
  </ListState>;
}

export function AcademicDevelopment({student,editable}:{student:StudentDetail;editable:boolean}){
  const {t}=useI18n();
  const params=useSearchParams();
  const [section,show]=useState(params.get("focus")===student.id&&params.has("feedbackId")?"feedback":"results");
  const [revision,update]=useState(0);
  const [saved,setSaved]=useState(false);
  const refresh=(feedback=false)=>{if(feedback)show("feedback");update(r=>r+1);setSaved(true);};
  return <section className="detail-section academic-development" aria-label={t("academic.title")}>
    <SectionHeader title={t("academic.title")}/>
    <ReportEntry student={student.id} type="ACADEMIC"/>
    <StudentAssist studentId={student.id} routes={["student.progress.review"]}/>
    <AcademicHighlights key={"summary-"+revision} studentId={student.id}/>
    <div className="academic-switch" role="group" aria-label={t("academic.title")}>
      {["results","goals","feedback"].map(key=><button type="button" className="text-button" key={key} aria-pressed={section===key}
        onClick={()=>{show(key);setSaved(false);}}>{t("academic."+key)}</button>)}
    </div>
    {saved&&<InlineMessage type="success">{t("academic.saved")}</InlineMessage>}
    {section==="results"?<Assessments key={"results-"+revision} student={student} editable={editable} onChanged={()=>refresh()}/>:
      section==="goals"?<Plans key={"goals-"+revision} studentId={student.id} editable={editable} onChanged={refresh}/>:<Feedback key={"feedback-"+revision} studentId={student.id}/>}
  </section>;
}
