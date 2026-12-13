"use client";
import Link from "next/link";
import {useSearchParams} from "next/navigation";
import {useEffect,useRef,useState} from "react";
import {apiFetch,ApiClientError} from "@/lib/api-client";
import {isDefinitiveMutationFailure} from "@/lib/mutation-outcome";
import {reportLink,statuses,type ReportList,type ReportDetail} from "@/lib/student-reports";
import {useI18n} from "./i18n-provider";
import {InlineMessage,Pagination} from "./ui";
import {ReportEditor} from "./report-editor";
import {ReportPaper,label} from "./report-paper";
import {Publication} from "./report-publication";
import {PageHeader} from "./workspace-heading";

const endpoint="/api/student-reports";
export function ReportWorkspace(){
 const params=useSearchParams();
 return <Workspace key={params.toString()}/>;
}
function Workspace(){
 const params=useSearchParams(),student=params.get("studentId")??"";
 const report=params.get("report"),base=student?reportLink(student):"/student-reports";
 const {locale,t}=useI18n(),en=locale==="en",say=(a:string,b:string)=>en?b:a;
 const [id,open]=useState(report??"");
 const [editing,edit]=useState(report==="new");
 const [filter,change]=useState(params.get("status")??""),[page,go]=useState(1);
 const [view,update]=useState<{key:string;list:ReportList;r?:ReportDetail}>();
 const [tick,reload]=useState(0);
 const [failed,fail]=useState(false),[pending,busy]=useState(false),[problem,error]=useState(""),[access,share]=useState("");
 const [retry,uncertain]=useState<Record<string,unknown>>();
 const lock=useRef(false);
 const url=endpoint+"?page="+page+(student?"&studentId="+student:"")+(filter?"&status="+filter:"");
 const key=[id,url,tick].join("/");
 useEffect(()=>{
  const controller=new AbortController(),signal=controller.signal;
  Promise.all([apiFetch<ReportList>(url,{signal}),id&&id!=="new"?
    apiFetch<ReportDetail>(endpoint+"?studentId="+student+"&report="+id,{signal}):undefined])
   .then(([list,r])=>{if(!signal.aborted)update({key,list,r});}).catch(()=>{if(!signal.aborted)fail(true);});
  return ()=>controller.abort();
 },[id,key,student,url]);
 const {r,list}=view??{};
 const refresh=()=>{fail(false);reload(n=>n+1);};
 async function write(data:Record<string,unknown>){
  if(lock.current)return;
  const body=retry??{studentId:student,id:r?.id??crypto.randomUUID(),revision:r?.revision??0,requestKey:crypto.randomUUID(),...data};
  lock.current=true;busy(true);error("");
  try{
   const result=await apiFetch<{id:string;access?:string;replayed?:boolean}>(endpoint,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
   uncertain(undefined);share(result.access??"");edit(false);open(result.id);
   if(result.id!==id)window.history.replaceState(window.history.state,"",reportLink(student,result.id));
   if(result.replayed)error(say("已核对原操作，链接不会再次显示。必要时请重新授权。","Original operation confirmed. Reissue access if the link was lost."));
   refresh();window.scrollTo(0,0);
  }catch(e){
   const code=e instanceof ApiClientError?e.code:"";
   if(!isDefinitiveMutationFailure(e)){uncertain(body);error(t("business.retrySame"));}
   else if(e.status===403||e.status===401||e.status===404){fail(true);share("");}
   else error(code==="REPORT_INDEPENDENT"?say("请由未参与编写的审核人核对。","Ask an independent reviewer."):
    code==="REPORT_CHALLENGE"?say("验证码无效或已过期。","Invalid or expired device code."):
    code==="REPORT_RECIPIENT"?say("请核对监护授权、有效期和通信许可。","Check guardian authority, expiry and contact permissions."):
    code==="REPORT_INVALID"?say("请核对日期、语言和章节内容。","Check dates, languages and chapter content."):
    say("来源、权限或版本可能已变更，请重新读取并核对。","Recheck the latest evidence, permissions and version."));
  }finally{busy(false);lock.current=false;}
 }
 const button=(title:string,op:string)=> <button type="button" className="primary-button" disabled={r?.stale} onClick={()=>void write({op})}>{title}</button>;
 const index=!id||!student;
 return <div className="report-work report-flow">
  <PageHeader eyebrow={list?.student??say("家庭门户","Family portal")} title={say("学生报告","Student reports")}
   actions={<div className="report-tools">{!index?<Link className="secondary-button" href={base}>{say("报告列表","Reports")}</Link>:
    student?<><Link href={"/students?focus="+student}>{say("学生概览","Student overview")}</Link>
     <Link className="primary-button" href={reportLink(student,"new")}>{say("新建报告","New report")}</Link></>:
    <Link className="secondary-button" href="/students">{say("前往学生档案新建","Start from a student")}</Link>}</div>}/>
  {problem&&<InlineMessage type="warning">{problem} {retry?<button className="secondary-button" onClick={()=>void write(retry)}>{t("common.retry")}</button>:
    <button className="secondary-button" onClick={()=>{error("");refresh();}}>{say("刷新","Refresh")}</button>}</InlineMessage>}
  {access&&<section className="surface report-flow"><strong>{say("仅显示一次，请通过受控渠道交给此接收人。","Shown once. Share privately with this recipient.")}</strong>
    <input type="text" readOnly value={access} aria-label={say("报告访问链接","Report access link")} onFocus={e=>e.target.select()}/>
    <div><button className="secondary-button" onClick={()=>share("")}>{say("隐藏链接","Hide link")}</button></div></section>}
  {failed?<InlineMessage type="error">{t("modules.loadFailed")} <button className="secondary-button" onClick={refresh}>{t("common.retry")}</button></InlineMessage>:
   !list||view?.key!==key?<p role="status">{t("common.loading")}</p>:index?<section className="surface report-flow">
    <div className="report-bar"><h2>{say("报告及版本","Reports and versions")} · {list.total}</h2>
     <select aria-label={say("报告状态","Report status")} value={filter} onChange={e=>{change(e.target.value);go(1);}}>
      <option value="">{say("全部状态","All statuses")}</option>
      {[...statuses,...(list.manager?["FEEDBACK"]:[])].map(k=><option key={k} value={k}>{label(k,en)}</option>)}
     </select></div>
    {!list.items.length&&<p>{say("此范围没有报告。","No reports in this view.")}</p>}
    {list.items.map(x=><Link className="report-list-item" key={x.id} href={reportLink(x.student_id,x.id)}>
     <div><strong>{x.name} · {label(x.type,en)}</strong><p>{x.from} — {x.through} · V{x.version}</p></div>
     <span>{label(x.status,en)}{x.waiting>0&&" · "+label("FEEDBACK",en)+" "+x.waiting} →</span>
    </Link>)}
    {list.total>20&&<Pagination page={page} total={list.total} pageSize={20} totalPages={Math.ceil(list.total/20)} onPage={go}/>}
   </section>:<fieldset className="report-flow" disabled={pending||!!retry} aria-busy={pending}>
    {editing?<ReportEditor list={list} record={r} write={write} student={student}
      close={()=>{if(r)edit(false);else location.assign(base);}}/>:r&&<>
      <section className="surface report-flow">
       <div className="report-bar"><strong>{label(r.status,en)} · V{r.version}{r.ai_assisted&&say(" · AI 辅助"," · AI assisted")}</strong>
        <div className="report-tools">
         {r.previous_id&&<Link href={reportLink(student,r.previous_id)}>{say("上一版","Previous version")}</Link>}
         {r.next&&<Link href={reportLink(student,r.next)}>{say("下一版","Next version")}</Link>}
         <button className="secondary-button" onClick={()=>window.print()}>{say("打印预览","Print preview")}</button>
        </div></div>
       <p>{[r.author,r.reviewer&&say("审核人 ","Reviewer ")+r.reviewer,r.publisher&&say("发布人 ","Publisher ")+r.publisher,r.reason,r.withdrawal].filter(Boolean).join(" · ")}</p>
       {r.stale&&<InlineMessage type="warning">{say("来源已变化。请重新核对后送审，历史版本保持原样。","Evidence changed. Recheck before review. Historical content is frozen.")}</InlineMessage>}
       <details><summary>{say("核对内部来源","Verify internal evidence")} · {r.sources.length}</summary>
        <ol>{r.sources.map((x,i)=><li key={x.id}><a href={x.href} target="_blank" rel="noreferrer">{t("studentAi.kind."+x.kind)} · {r.document.facts[i].data.date??r.document.facts[i].data.targetDate??r.document.facts[i].stageLabel} ↗</a></li>)}</ol>
       </details>
       <div className="report-tools">
        {["DRAFT","APPROVED","IN_REVIEW"].includes(r.status)&&<button className="secondary-button" onClick={()=>edit(true)}>{say("编辑并重新送审","Edit draft")}</button>}
        {r.status==="DRAFT"&&button(say("提交审核","Submit for review"),"submit")}
        {list.manager&&["IN_REVIEW","APPROVED"].includes(r.status)&&<button className="secondary-button" onClick={()=>void write({op:"return"})}>{say("退回草稿","Return to draft")}</button>}
       </div>
      </section>
      <ReportPaper value={r.document} status={r.status} version={r.version} published={r.published_at}/>
      {list.manager&&r.status==="IN_REVIEW"&&!r.stale&&<form className="surface report-flow" onSubmit={e=>{e.preventDefault();void write({op:"approve",checked:true});}}>
       {r.independent&&<strong>{say("须由独立审核人批准","Independent approval required")}</strong>}
       <label className="check-row"><input required type="checkbox"/>{say("已核实学生、阶段、期间、全部证据和 AI 辅助内容。已逐一审核各语言版本及对外披露范围。","I checked the student, stage, dates, sources and AI contributions. I reviewed every language and authorized disclosure scope.")}</label>
       <div><button className="primary-button">{say("批准内容","Approve content")}</button></div>
      </form>}
      {list.manager&&<Publication r={r} list={list} write={write}/>}
      {["PUBLISHED","WITHDRAWN"].includes(r.status)&&<div className="surface report-flow">
       <p>{say("撤回或替代会阻断后续访问。已打印或另存的内容无法收回。","Withdrawal or replacement blocks future access. Printed or saved copies remain outside the portal.")}</p>
       {(!r.next||r.status==="PUBLISHED"&&list.manager)&&<form className="report-tools" onSubmit={e=>{
         e.preventDefault();const reason=new FormData(e.currentTarget).get("reason");
         const op=(e.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
         if(op==="correct")void write({op,reason,id:crypto.randomUUID(),previousId:r.id});
         if(op==="withdraw"&&confirm(say("确认撤回所有授权？","Withdraw all access?")))void write({op,reason});
        }}>
        <label className="field"><span>{say("更正或撤回原因","Correction or withdrawal reason")}</span><input required name="reason" minLength={3} maxLength={400}/></label>
        {!r.next&&<button className="secondary-button" value="correct">{say("创建更正版","Create correction")}</button>}
        {list.manager&&r.status==="PUBLISHED"&&<button className="secondary-button" value="withdraw">{say("撤回报告","Withdraw report")}</button>}
       </form>}
      </div>}
     </>}
   </fieldset>}
 </div>;
}
