"use client";

import Link from "next/link";
import {useRouter,useSearchParams} from "next/navigation";
import {useCallback,useEffect,useMemo,useState,type FormEvent} from "react";
import {ArrowLeft,ArrowRight,Check,Plus,RefreshCw} from "lucide-react";
import {useScopeQuery} from "@/hooks/use-scope-query";
import {useTaskCompletion} from "@/hooks/use-task-completion";
import {useReceiptMutation} from "@/hooks/use-receipt-mutation";
import {actionPage,origins,periods,scopes,needs,studentActionHref,type StudentAction,type ActionTask} from "@/lib/student-actions";
import {useAppUser,useCapability} from "./app-user-context";
import {useI18n} from "./i18n-provider";
import {useUserPreferences} from "./user-preferences-context";
import {PageHeader} from "./workspace-heading";
import {EnrollmentRelation} from "./enrollment-relation";
import {SearchableMultiSelect} from "./searchable-multi-select";
import {DateInput} from "./structured-inputs";
import {AccessibleDrawer,InlineMessage,Pagination,StatusBadge} from "./ui";

const recordFilters=[["student","STUDENT"],["owner","USER"],["school","ORGANIZATION"],["product","PRODUCT"],["cohort","COHORT"]] as const;
const statusPrefix={APPLICATION:"applications.status.",MILESTONE:"milestones.status.",VISA:"tracking.status.",MATRICULATION:"tracking.status.",
  TRANSFER:"tracking.status.",REVIEW:"academic.state.",ASSESSMENT:"academic.state.",CASE:"success.status.",GOAL:"success.goalStatus.",RISK:"successOps.riskStatus.",
  INTERVENTION:"successOps.interventionStatus.",HANDOVER:"success.status.",PROGRESSION:"actions.",TASK:"actions."};

function NewTask({row,close,saved}:{row:StudentAction;close:()=>void;saved:()=>void}){
  const {t}=useI18n(),user=useAppUser(),{localDateTimeToIso}=useUserPreferences();
  const service=row.origin==="GOAL"||row.origin==="INTERVENTION";
  const mutation=useReceiptMutation(service?"/api/student-service":"/api/action-center","success.saveFailed");
  const [owner,setOwner]=useState(user.id),[invalid,setInvalid]=useState(false);
  const locked=mutation.pending||mutation.uncertain;
  const submit=async(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    if(mutation.uncertain){if(await mutation.send({}))saved();return;}
    const data=new FormData(event.currentTarget);
    let dueAt:string;
    try{dueAt=localDateTimeToIso(String(data.get("dueAt")??""));}catch{setInvalid(true);return;}
    const task={ownerId:owner,title:String(data.get("title")??"").trim(),dueAt};
    if(!task.dueAt||!task.title||!owner){setInvalid(true);return;}
    setInvalid(false);
    const link=row.origin==="GOAL"?{goalId:row.source_id,goalRevision:row.revision}:{interventionId:row.source_id,interventionRevision:row.revision};
    const payload=service?{caseId:row.case_id,expectedRevision:row.case_revision,command:{kind:"TASK",...link,task}}:
      {subject:row.student_id,source:row.source_id,cycle:row.cycle,origin:row.origin,expectedRevision:row.revision,task};
    if(await mutation.send(payload))saved();
  };
  return <AccessibleDrawer title={t("actions.create")} description={t("actions.kind."+row.work_kind)} guardChanges pending={locked} onClose={close}>
    <form onSubmit={submit} className="student-action-editor">
      <fieldset disabled={locked}>
        <label className="field"><span>{t("actions.label")}</span><input name="title" required maxLength={160} defaultValue={t("actions.kind."+row.work_kind)}/></label>
        <EnrollmentRelation type="USER" required label={t("actions.owner")} value={owner} initialLabel={owner===user.id?user.displayName:undefined} onChange={setOwner}/>
        <label className="field"><span>{t("actions.due")}</span><DateInput type="datetime-local" name="dueAt" required/></label>
      </fieldset>
      {(mutation.error||invalid)&&<InlineMessage type="error">{mutation.error||t("error.invalidLocalTime")}</InlineMessage>}
      <div className="drawer-actions">
        <button type="button" className="secondary-button" disabled={locked} onClick={close}>{t("common.cancel")}</button>
        <button className="primary-button" type="submit" disabled={mutation.pending}>{t(mutation.uncertain?"business.retrySame":"common.save")}</button>
      </div>
    </form>
  </AccessibleDrawer>;
}

type Change=(patch:Record<string,string>)=>void;
function ActionFilters({query,change,disabled}:{query:URLSearchParams;change:Change;disabled:boolean}){
  const {t}=useI18n();
  const types=useMemo(()=>origins.map(value=>({value,label:t("actions.origin."+value)})),[t]);
  const lookup=useCallback(async(q:string)=>({items:types.filter(x=>x.label.toLowerCase().includes(q.trim().toLowerCase()))}),[types]);
  const selected=query.get("origins")?.split(",")??[];
  return <section className="surface student-action-filters">
    <div className="student-action-tools">
      <nav className="action-center-filters" aria-label={t("actions.scope")}>
        {scopes.map(scope=><button type="button" key={scope} disabled={disabled} className={(query.get("scope")||"all")===scope?"active":""}
          aria-pressed={(query.get("scope")||"all")===scope} onClick={()=>change({scope})}>{t("actions."+scope)}</button>)}
      </nav>
      <button type="button" className="text-button" disabled={disabled} onClick={()=>change({reset:"1"})}>{t("actions.reset")}</button>
    </div>
    <div className="student-action-fields">
      <label className="field"><span>{t("actions.period")}</span>
        <select disabled={disabled} value={query.get("when")||"any"} onChange={e=>change({when:e.target.value})}>
          {periods.map(k=><option value={k} key={k}>{t("actions."+k)}</option>)}</select></label>
      <label className="field"><span>{t("actions.need")}</span>
        <select disabled={disabled} value={query.get("need")||"any"} onChange={e=>change({need:e.target.value})}>
          {needs.map(k=><option value={k} key={k}>{t("actions."+k)}</option>)}</select></label>
      <EnrollmentRelation type="STUDENT" label={t("actions.student")} disabled={disabled} value={query.get("student")||""} onChange={student=>change({student})}/>
    </div>
    <details open={selected.length>0||recordFilters.slice(1).some(([key])=>query.has(key))||undefined}>
      <summary>{t("actions.filters")}</summary>
      <div className="student-action-fields">
        <SearchableMultiSelect label={t("actions.origin")} disabled={disabled} max={types.length} value={types.filter(o=>selected.includes(o.value))}
          search={lookup} onChange={items=>change({origins:items.map(x=>x.value).join(",")})}/>
        {recordFilters.slice(1).map(([key,type])=><EnrollmentRelation key={key} type={type} label={t("actions."+key)}
          value={query.get(key)||""} disabled={disabled} onChange={value=>change({[key]:value})}/>)}
      </div>
    </details>
    {query.get("scope")==="team"&&<p className="field-help">{t("actions.teamNote")}</p>}
  </section>;
}

function ActionRow({row,locked,create,complete,query,change}:{
  row:StudentAction;locked:boolean;create:()=>void;complete:(task:ActionTask)=>void;query:URLSearchParams;change:Change;
}){
  const {t,locale}=useI18n(),{formatDate}=useUserPreferences();
  const canManage=useCapability("education.manage"),canWork=useCapability("tasks.manage");
  const name=(zh:string|null,en:string|null)=>(locale==="en"?en:zh)||zh||en;
  const day=(value:string)=>formatDate(value,{dateOnly:true});
  const time=(value:string)=>formatDate(value,{includeTime:true});
  const due=row.due_at?time(row.due_at):row.due_on?day(row.due_on):t("student360.noDueDate");
  const title=t("actions.kind."+row.work_kind);
  const page=query.get("detail")===row.action_id?Number(query.get("taskPage")||1):1;
  const owner=row.owner_missing?t(row.owner_id?"actions.disabled":"actions.unassigned"):
    name(row.owner_name_zh,row.owner_name_en)||t("actions.unnamed");
  const context=[...new Set([name(row.name_zh,row.name_en),name(row.cohort_zh,row.cohort_en),row.caption].filter(Boolean))].join(" · ");
  const lead=row.work_kind==="TRANSFER_PREP"&&row.event_on&&row.due_on?
    (Date.parse(row.event_on)-Date.parse(row.due_on))/86400000:null;
  const destination=studentActionHref(row);
  const remember=()=>{sessionStorage.setItem("student-action-position",JSON.stringify([location.search,row.action_id]));};
  return <article className="student-action-row" data-action={row.action_id} aria-label={title}>
    <div className="student-action-main">
      <div>
        <Link onClick={remember} href={"/students?focus="+row.student_id}>{name(row.student_zh,row.student_en)||row.student_number||t("actions.unnamed")}</Link>
        <h3><Link onClick={remember} href={destination}>{title}{lead!==null?" · "+t("actions.before",{count:lead}):""}</Link></h3>
        {context&&<small>{context}</small>}
        <div className="student-action-tags">
          <StatusBadge tone="gray">{t(statusPrefix[row.origin]+row.state)}</StatusBadge>
          {row.confirmation&&<StatusBadge tone="amber">{t("actions.confirmWork")}</StatusBadge>}
          {row.urgent&&<StatusBadge tone="red">{t("modules.priority.urgent")}</StatusBadge>}
        </div>
        {row.case_status&&["PAUSED","COMPLETED","CLOSED"].includes(row.case_status)&&row.origin!=="HANDOVER"&&
          <small>{t("success.status."+row.case_status)} · {t(row.origin==="TASK"?"actions.undeclared":"actions.keep")}</small>}
      </div>
      <div>
        <strong>{due}</strong>
        {row.overdue&&<StatusBadge tone="red">{t("actions.late")}</StatusBadge>}
        {row.event_on&&row.event_on!==row.due_on&&<small>{t("actions.event")} · {day(row.event_on)}</small>}
        <small>{t(row.origin==="HANDOVER"?"actions.recipient":"actions.owner")} · {owner}</small>
        {row.origin==="HANDOVER"&&<small>{t("actions.caseOwner")} · {name(row.case_owner_zh,row.case_owner_en)||t("actions.unnamed")}</small>}
      </div>
      <div className="student-action-links">
        <Link className="secondary-button" href={destination} onClick={remember}>{t("actions.open")} <ArrowRight size={15}/></Link>
        {row.can_create&&canManage&&canWork&&<button type="button" className="text-button" disabled={locked} onClick={create}><Plus size={15}/>{t("actions.create")}</button>}
        {row.application_id&&row.origin!=="APPLICATION"&&<Link className="text-button" onClick={remember} href={"/applications?focus="+row.application_id}>{t("actions.openApplication")}</Link>}
        {row.origin==="TASK"&&row.case_id&&<Link className="text-button" onClick={remember} href={"/student-success?focus="+row.case_id+"&taskId="+row.source_id}>{t("academic.support")}</Link>}
      </div>
    </div>
    {!row.task_count?<small>{t("actions.none")}{/^(VISA_|ENTRY_|TRANSFER_)/.test(row.cycle)&&!["VISA_CHANGED","VISA_REVIEW","VISA_DOCUMENTS","ENTRY_CONFIRM","TRANSFER_ENTRY"].includes(row.cycle)?" · "+t("actions.scheduled"):""}</small>:
      <div className="student-action-tasks">
        {row.tasks.map(task=><div className="student-action-task" key={task.id}>
          <StatusBadge tone={task.status==="DONE"?"green":"blue"}>{t("actions."+task.status)}</StatusBadge>
          <div><Link onClick={remember} href={"/tasks/"+task.id}>{name(task.title_zh,task.title_en)}</Link>
            <small>{[task.unavailable?t("actions.disabled"):name(task.owner_zh,task.owner_en)||t("actions.unnamed"),
              task.due_at?time(task.due_at):t("student360.noDueDate"),task.reminder?t("actions.reminder"):null,task.unread?t("actions.unread"):null].filter(Boolean).join(" · ")}</small>
          </div>
          {task.editable&&task.status!=="DONE"&&canWork&&<button className="text-button" type="button" disabled={locked} onClick={()=>complete(task)}>
            <Check size={16}/>{t("tasks.complete")}</button>}
        </div>)}
        {row.task_count>5&&<Pagination page={page} pageSize={5} total={row.task_count} totalPages={Math.ceil(row.task_count/5)}
          onPage={n=>change({detail:row.action_id,taskPage:String(n)})}/>}
        {!row.open_count&&row.origin!=="TASK"&&<small>{t("actions.waiting")}</small>}
      </div>}
  </article>;
}

export function StudentActions(){
  const params=useSearchParams(),router=useRouter(),{t}=useI18n(),{formatDate}=useUserPreferences();
  const completion=useTaskCompletion(),locked=completion.pending||completion.uncertain;
  const query=new URLSearchParams(params.toString());
  query.delete("view");
  const [draft,setDraft]=useState<StudentAction|null>(null);
  const [notice,setNotice]=useState("");
  const {data,loading,failure,retry}=useScopeQuery("/api/action-center","resource=students&"+query,actionPage.parse);
  const page=loading||failure?null:data;
  const change:Change=patch=>{
    if(locked||draft)return;
    const next=new URLSearchParams(patch.reset?"":query.toString());
    if(!patch.detail){next.delete("page");next.delete("detail");next.delete("taskPage");}
    if(!patch.reset)for(const [key,value] of Object.entries(patch)){if(value)next.set(key,value);else next.delete(key);}
    next.set("view","students");setNotice("");router.push("/action-center?"+next,{scroll:false});
  };
  const saved=()=>{setDraft(null);setNotice(t("actions.saved"));retry();};
  const complete=async(task?:ActionTask)=>{
    const result=await completion.send(task?{operation:"complete",tasks:[{id:task.id,expectedRevision:task.revision}]}:undefined);
    if(result)saved();else retry();
  };
  useEffect(()=>{
    const refresh=()=>{if(!draft&&!locked)retry();};
    window.addEventListener("pageshow",refresh);
    window.addEventListener("focus",refresh);
    return()=>{window.removeEventListener("pageshow",refresh);window.removeEventListener("focus",refresh);};
  },[draft,locked,retry]);
  useEffect(()=>{
    if(!page)return;
    const raw=sessionStorage.getItem("student-action-position");
    if(!raw)return;
    sessionStorage.removeItem("student-action-position");
    try{
      const [scope,key]=JSON.parse(raw);
      if(scope===location.search)Array.from(document.querySelectorAll<HTMLElement>("[data-action]")).find(el=>el.dataset.action===key)?.scrollIntoView({block:"center"});
    }catch{/* Ignore stale browser state. */}
  },[page]);
  return <div className="page-stack action-center-page student-actions">
    <PageHeader eyebrow={t("actionCenter.title")} title={t("actions.title")} description={t("actions.how")}
      actions={<Link className="secondary-button" href="/action-center"><ArrowLeft size={16}/>{t("actions.back")}</Link>}/>
    <ActionFilters query={query} change={change} disabled={locked}/>
    {completion.error&&<InlineMessage type="error">{completion.error} {completion.uncertain&&<button disabled={completion.pending} onClick={()=>void complete()}>{t("business.retrySame")}</button>}</InlineMessage>}
    {notice&&!failure&&<p role="status" className="field-help">{notice}</p>}
    {failure?<InlineMessage type="error">{t(failure==="restricted"?"workspace.restricted":query.has("student")?"actions.missing":"modules.loadFailed")}
      <button type="button" className="text-button" onClick={retry}>{t("common.retry")}</button></InlineMessage>:
      loading?<p role="status">{t("common.loading")}</p>:page&&<>
        <div className="student-action-tools">
          <div className="student-action-totals" role="status">
            {([["actions",page.total],["students",page.students],["today",page.dueToday],["overdue",page.overdue],["unassigned",page.unassigned],["tasks",page.openTasks],["taskTotal",page.tasks]] as const)
              .map(([key,count])=><span key={key}>{t("actions."+key)} <strong>{count}</strong></span>)}
          </div>
          <button type="button" className="secondary-button" disabled={locked} onClick={retry}><RefreshCw size={15}/>{t("flow.refresh")}</button>
        </div>
        <section className="surface student-action-list" aria-label={t("actions.actions")}>
          <p className="field-help">{t("actions.workday")} · {formatDate(page.today,{dateOnly:true})} · {page.timezone}</p>
          {!page.items.length&&<p className="detail-empty">{t(page.total?"actions.emptyPage":"actions.noWork")}</p>}
          {page.items.map(row=><ActionRow key={row.action_id} row={row} locked={locked} query={query} change={change} complete={task=>void complete(task)} create={()=>setDraft(row)}/>)}
        </section>
        {(page.total>page.pageSize||page.page>1)&&<Pagination page={page.page} pageSize={page.pageSize} total={page.total}
          totalPages={Math.max(1,Math.ceil(page.total/page.pageSize))} onPage={n=>{change({page:String(n)});window.scrollTo(0,0);}}/>}
      </>}
    {draft&&<NewTask row={draft} close={()=>setDraft(null)} saved={saved}/>}
  </div>;
}
