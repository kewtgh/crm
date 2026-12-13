"use client";
import Link from "next/link";
import {useState} from "react";
import {apiFetch} from "@/lib/api-client";
import type {AiDraft} from "@/lib/ai/contracts";
import type {StudentAnalysis,StudentContext,StudentEvidence,Step} from "@/lib/ai/student-contracts";
import type {SuccessCase} from "@/lib/student-success-repository";
import {serviceBrief,type ServiceBrief} from "@/lib/student-service";
import {useCapability} from "./app-user-context";
import {useI18n} from "./i18n-provider";
import {InlineMessage} from "./ui";
import {NewTask} from "./student-action-task-editor";
import {SuccessGoalEditor} from "./student-success-editor";
import {ServiceEditor} from "./student-service-editor";
import {SuccessOperationEditor} from "./student-success-operations-editor";

type Editor="TASK"|"VISIT"|"GOAL"|"INTERVENTION";
function StudentNextStep({draft,context,output}:{draft:AiDraft;context:StudentContext;output:StudentAnalysis}){
  const {t}=useI18n();
  const canWrite=useCapability("education.manage"),canTask=useCapability("tasks.manage");
  const [choice,choose]=useState(context.cases.length===1?context.cases[0].id:"");
  const [error,setError]=useState(false),[pending,setPending]=useState(false),[saved,setSaved]=useState(false);
  const [editor,setEditor]=useState<{kind:Editor;record:SuccessCase;brief:ServiceBrief}>();
  const [task,showTask]=useState(false);
  const [index,selectStep]=useState(0);
  const step=output.steps[index];
  const source=context.evidence.find(f=>f.key===step.key);
  const compatible=context.cases.filter(c=>(!source?.caseId||source.caseId===c.id)&&
    (!source?.stage||context.evidence.find(f=>f.key===c.key)?.stage===source.stage));
  const selected=compatible.find(c=>c.id===choice);
  const title=t("studentAi."+step.step);
  const plan=[title,...output.questions.map(q=>t("studentAi."+q))].join(" ");
  const suggestion={key:draft.requestKey,index,title,plan};
  const close=()=>{setEditor(undefined);showTask(false);};
  const complete=async()=>{close();setSaved(true);};
  const open=async(kind:Editor)=>{
    setError(false);setPending(true);
    try{
      const fresh=await apiFetch<{drafts:AiDraft[]}>("/api/ai-assist?requestKey="+draft.requestKey);
      const current=fresh.drafts[0];
      if(!current?.student||!current.output||current.decision!==draft.decision)throw new Error();
      if(context.tasks.length&&kind==="TASK"){showTask(true);return;}
      if(!current.student.cases.some(c=>c.id===choice))throw new Error();
      const [{item},brief]=await Promise.all([
        apiFetch<{item:SuccessCase}>("/api/student-success/"+choice),
        apiFetch<unknown>("/api/student-service?resource=brief&caseId="+choice).then(v=>serviceBrief.parse(v))]);
      if(item.id!==choice||item.student_id!==context.studentId||!item.can_edit||item.revision!==brief.revision)throw new Error();
      setEditor({record:item,brief,kind});
    }catch{setError(true);}finally{setPending(false);}
  };
  if(saved)return <InlineMessage type="success">{t("studentAi.saved")} <Link href={choice?"/student-success?focus="+choice:"/action-center?view=students&student="+context.studentId}>{t("actions.open")}</Link></InlineMessage>;
  if(!canWrite||(!context.cases.length&&!context.tasks.length))return <p className="field-help">{t("studentAi.sourceHelp")}</p>;
  const choices:Editor[]=selected?["GOAL","VISIT","INTERVENTION"]:[];
  if(canTask&&step.step!=="USE_TASK"&&((selected&&selected.openTasks===0)||context.tasks.length))choices.push("TASK");
  return <div className="student-ai-next">
    <strong>{t("studentAi.next")}</strong>
    {context.cases.length>1&&<label className="field"><span>{t("studentAi.select")}</span>
      <select value={selected?.id??""} disabled={pending} onChange={e=>choose(e.target.value)}>
        <option value="">{t("common.none")}</option>
        {compatible.map(c=><option key={c.id} value={c.id}>{c.key} · {context.evidence.find(f=>f.key===c.key)?.stage}</option>)}
      </select>
    </label>}
    {context.cases.length>0&&!compatible.length&&<p className="field-help">{t("studentAi.sourceHelp")}</p>}
    {output.steps.length>1&&<label className="field"><span>{t("studentAi.steps")}</span><select disabled={pending} value={index} onChange={e=>selectStep(Number(e.target.value))}>
      {output.steps.map((s,i)=><option value={i} key={s.key}>{s.key} · {t("studentAi."+s.step)}</option>)}</select></label>}
    <div className="ai-platform-actions">
      {choices.map(k=><button type="button" disabled={pending} className="secondary-button" key={k} onClick={()=>void open(k)}>{t("studentAi.new"+k)}</button>)}
    </div>
    {!!selected?.openTasks&&<small>{t("studentAi.existing")}</small>}
    {error&&<InlineMessage type="warning">{t("aiPlatform.error.AI_SOURCE_CHANGED")}</InlineMessage>}
    {editor?.kind==="GOAL"&&<SuccessGoalEditor academic caseRecord={editor.record} suggestion={suggestion} onSaved={complete} onClose={close} onReload={close}/>}
    {editor?.kind==="INTERVENTION"&&<SuccessOperationEditor kind="intervention" caseRecord={editor.record} suggestion={suggestion} onSaved={complete} onClose={close} onReload={close}/>}
    {editor&&(editor.kind==="VISIT"||editor.kind==="TASK")&&<ServiceEditor record={editor.record} brief={editor.brief} action={{kind:editor.kind}} suggestion={suggestion} onSaved={complete} onClose={close}/>}
    {task&&<NewTask row={context.tasks[0]} suggestion={suggestion} close={close} saved={complete}/>}
  </div>;
}

function Evidence({fact}:{fact:StudentEvidence}){
  const {t}=useI18n();
  const value=(key:string,v:string|number|boolean)=>{
    if(typeof v==="boolean")return t(v?"studentAi.yes":"studentAi.no");
    if(typeof v!=="string")return v;
    const prefix:Record<string,string>={CASE:"success.status.",GOAL:"success.goalStatus.",INTERVENTION:"successOps.interventionStatus.",MILESTONE:"milestones.status.",
      APPLICATION:"applications.status.",VISA:"tracking.status.",TRANSFER:"tracking.status.",MATRICULATION:"tracking.status.",PROGRAM:"enrollments.status."};
    const code=key==="status"?(fact.kind==="PLACEMENT"?"education.academic."+v.toLowerCase():prefix[fact.kind]+v):
      key==="type"&&fact.kind==="ACTION"?"actions.kind."+v:
      key==="type"&&fact.kind==="REVIEW"?"academic."+v.toLowerCase():
      key==="type"&&fact.kind==="ASSESSMENT"?"academic.kind."+v:
      key==="serviceResult"?"successOutcome.result."+v:
      key==="type"&&["GOAL","OUTCOME"].includes(fact.kind)?"success.goalType."+v:
      key==="type"&&fact.kind==="MILESTONE"?"milestones.type."+v:
      key==="source"?"academic.source."+v:key==="targetStage"?"applications.status."+v:
      key==="targetDecision"||key==="decision"?"applications.decision."+v:key==="confirmedResult"?"tracking.status."+v:"";
    if(!code)return v;
    const text=t(code);
    return text===code?v:text;
  };
  return <div className="student-ai-fact">
    <Link href={fact.href} target="_blank" rel="noopener noreferrer" title={t("studentAi.open")}>{fact.key} · {t("studentAi.kind."+fact.kind)}{fact.stage?" · "+fact.stage:""}</Link>
    <span>{Object.entries(fact.data).map(([key,v])=>t("studentAi.field."+key)+" "+value(key,v)).join(" · ")}</span>
    {fact.taskId&&<Link href={"/tasks/"+fact.taskId} target="_blank" rel="noopener noreferrer" title={t("studentAi.open")}>{t("studentAi.task")}</Link>}
  </div>;
}

export function StudentAnalysisView({draft,context,output}:{draft:AiDraft;context:StudentContext;output:StudentAnalysis}){
  const {t}=useI18n();
  const chosen=context.evidence.filter(e=>output.findings.some(f=>f.key===e.key)||output.steps.some(s=>s.key===e.key));
  return <>
    <strong>{t("studentAi.facts")}</strong><small>{t("studentAi.open")}</small>
    {chosen.map(f=><Evidence key={f.key} fact={f}/>)}
    {chosen.length<context.evidence.length&&<details><summary>{t("studentAi.all")}</summary>
      {context.evidence.filter(f=>!chosen.includes(f)).map(f=><Evidence key={f.key} fact={f}/>)}</details>}
    <strong>{t("studentAi.explain")}</strong>
    {output.findings.map(f=><p key={f.key}>{f.key} · {t("studentAi.reason."+f.reason)}</p>)}
    {"options" in output&&<><strong>{t("studentAi.paths")}</strong>{output.options.map(o=><p key={o}>{t("studentAi."+o)}</p>)}</>}
    <strong>{t("studentAi.questions")}</strong>
    {output.questions.map(q=><p key={q}>{t("studentAi."+q)}</p>)}
    <strong>{t("studentAi.steps")}</strong>
    {output.steps.map(s=><p key={s.key}>{s.key} · {t("studentAi."+s.step)}</p>)}
    <p className="field-help">{context.partial&&t("studentAi.partial")+" "}{t("studentAi.limit")}</p>
    {context.existingWork&&<p className="field-help">{t("studentAi.existing")}</p>}
    {draft.route!=="student.report.draft"&&(draft.decision==="ACCEPTED"||draft.decision==="EDITED")&&<StudentNextStep draft={draft} context={context} output={output}/>}
  </>;
}

export function StudentAnalysisEdit({draft,context,output,disabled,onChange}:{draft:AiDraft;context:StudentContext;output:StudentAnalysis;disabled:boolean;onChange:(draft:AiDraft)=>void}){
  const {t}=useI18n();
  return <fieldset disabled={disabled} className="ai-edit-fields">
    <legend>{t("studentAi.steps")}</legend>
    {output.steps.map((s,i)=><label className="field" key={i}><span>{t("studentAi.steps")} {i+1}</span>
      <select value={s.key+"."+s.step} onChange={e=>{
        const [key,step]=e.target.value.split(".");
        const steps=output.steps.map((v,j)=>j===i?{key,step:step as Step}:v);
        onChange({...draft,output:{...output,steps}} as AiDraft);
      }}>
        {context.evidence.filter(f=>!output.steps.some((v,j)=>i!==j&&v.key===f.key)).flatMap(f=>f.steps.map(step=>
          <option key={f.key+step} value={f.key+"."+step}>{f.key} · {t("studentAi."+step)}</option>))}
      </select>
    </label>)}
  </fieldset>;
}
