"use client";
import {useEffect,useState} from "react";
import {useSearchParams} from "next/navigation";
import {ArrowUp,Trash2} from "lucide-react";
import {apiFetch} from "@/lib/api-client";
import {chapters,emptySections,reportTypes,type ReportType,type ReportList,type Candidate,type Source,type ReportDetail,type Section} from "@/lib/student-reports";
import {aiIntegrationEn,aiIntegrationZh} from "@/lib/i18n/locales/ai-integration";
import type {AiDraft} from "@/lib/ai/contracts";
import type {StudentAnalysis} from "@/lib/ai/student-contracts";
import {DateInput} from "./structured-inputs";
import {SearchableSelect} from "./ui";
import {useI18n} from "./i18n-provider";
import {StudentAssist} from "./ai-assist";
import {label,factText} from "./report-paper";

export type Write=(input:Record<string,unknown>)=>Promise<void>;
export function ReportEditor({student,list,record,write,close}:{student:string;list:ReportList;record?:ReportDetail;write:Write;close:()=>void}){
 const {locale}=useI18n(),en=locale==="en",say=(a:string,b:string)=>en?b:a;
 const params=useSearchParams(),doc=record?.document;
 const initial=reportTypes.find(t=>params.get("type")===t)??"PROGRESS";
 const [type,choose]=useState<ReportType>(doc?.type??initial);
 const [language,setLang]=useState(doc?.language??(en?"en":"zh"));
 const [sections,setSections]=useState<Section[]>(doc?.sections??emptySections(type));
 const [stage,setStage]=useState(record?(record.placement_id??record.enrollment_id??""):params.get("enrollment")??"");
 const selectedStage=list.stages.find(x=>x.id===stage);
 const [service,setService]=useState(record?record.case_id:params.get("caseId"));
 const [from,start]=useState(doc?.from??""),[through,finish]=useState(doc?.through??"");
 const [page,go]=useState(1);
 const [selected,select]=useState<Source[]>(record?.sources??[]);
 const [result,update]=useState<{url:string;items:Candidate[];more:boolean;error?:boolean}>();
 const [ai,apply]=useState("");
 const [modified,dirty]=useState(false);
 const scope={studentId:student,from,through,enrollment:stage&&!selectedStage?.placement?stage:null,placement:selectedStage?.placement?stage:null,caseId:service};
 const url="/api/student-reports?view=facts&page="+page+"&"+new URLSearchParams(Object.entries(scope).map(([k,v])=>[k,v??""]).filter(([,v])=>v));
 const ready=!!from&&!!through&&from<=through&&(!stage||!!selectedStage)&&(!service||selectedStage?.caseId===service);
 useEffect(()=>{
  if(!ready)return;
  const controller=new AbortController(),signal=controller.signal;
  void apiFetch<{items:Candidate[];more:boolean}>(url,{signal}).then(v=>{if(!signal.aborted)update({...v,url});})
   .catch(()=>{if(!signal.aborted)update({url,items:[],more:false,error:true});});
  return ()=>controller.abort();
 },[url,ready]);
 useEffect(()=>{
  if(!modified)return;
  const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true;};
  window.addEventListener("beforeunload",warn);return ()=>window.removeEventListener("beforeunload",warn);
 },[modified]);
 function edit(i:number,patch:Partial<Section>){setSections(sections.map((v,j)=>i===j?{...v,...patch}:v));dirty(true);}
 function changeScope(){select([]);go(1);dirty(true);}
 function useDraft(d:AiDraft){
  const plan=d.output as StudentAnalysis;
  const draft=(dict:Record<string,string>)=>[...plan.findings.map(f=> (dict===aiIntegrationZh?"记录 ":"Record ")+f.key.slice(1)+" · "+dict["studentAi.reason."+f.reason]),
    ...plan.steps.map(s=>dict["studentAi."+s.step]),...plan.questions.map(q=>dict["studentAi."+q])].join("\n");
  const chapter=sections.find(x=>x.key==="PLAN")??{key:"PLAN",zh:"",en:""};
  const next:Section={key:"PLAN",zh:language==="en"?"":[chapter.zh,draft(aiIntegrationZh)].filter(Boolean).join("\n"),
    en:language==="zh"?"":[chapter.en,draft(aiIntegrationEn)].filter(Boolean).join("\n")};
  setSections([...sections.filter(x=>x.key!=="PLAN"),next]);apply(d.requestKey);dirty(true);
 }
 const blocked=!!ai;
 return <form className="surface report-flow" onChange={e=>{if(!(e.target as HTMLElement).closest(".student-ai-tools"))dirty(true);}} onSubmit={e=>{
   e.preventDefault();const data=new FormData(e.currentTarget);
   void write({op:"save",scope,type,language,caption:data.get("caption"),independent:!!record?.independent||data.has("independent"),
    sections:sections.map(x=>({...x,zh:language==="en"?"":x.zh,en:language==="zh"?"":x.en})),
    selected:selected.map(({id,kind,stamp})=>({id,kind,stamp})),...(ai?{aiDraftKey:ai}:{})});
 }}>
  <h2>{say("报告范围","Report scope")}</h2>
  <div className="report-columns">
   <label className="field"><span>{say("报告类型","Report type")}</span><select disabled={blocked} value={type} onChange={e=>{
    const next=e.target.value as ReportType;
    if(sections.some(s=>s.en||s.zh)&&!confirm(say("切换模板将清空章节，继续吗？","Changing templates clears the sections. Continue?")))return;
    choose(next);setSections(emptySections(next));
   }}>{reportTypes.map(t=><option key={t} value={t}>{label(t,en)}</option>)}</select></label>
   <label className="field"><span>{say("输出语言","Report language")}</span><select value={language} disabled={blocked} onChange={e=>setLang(e.target.value as typeof language)}>
    <option value="zh">中文</option><option value="en">English</option><option value="both">中文 / English</option></select></label>
   <label className="field"><span>{say("报告开始日","Report start")}</span><DateInput required name="from" value={from} disabled={blocked} onChange={e=>{start(e.target.value);changeScope();}}/></label>
   <label className="field"><span>{say("报告结束日","Report end")}</span><DateInput required name="through" min={from} value={through} disabled={blocked} onChange={e=>{finish(e.target.value);changeScope();}}/></label>
  </div>
  {record?<strong>{selectedStage?.label??say("学生整体","Whole student")}</strong>:
    <SearchableSelect label={say("教育阶段","Education stage")} value={stage} placeholder={say("学生整体","Whole student")}
      options={list.stages.map((s,i)=>({value:s.id,label:(s.placement?say("学籍","Placement"):say("报名","Enrollment"))+" "+(i+1)+" · "+s.label}))}
      onChange={v=>{setStage(v);setService(null);changeScope();}}/>}
  {selectedStage?.caseId&&<label className="check-row"><input type="checkbox" checked={!!service} disabled={!!record}
   onChange={e=>{setService(e.target.checked?selectedStage.caseId:null);changeScope();}}/>{say("关联本阶段服务个案","Link the service case for this stage")}</label>}
  <label className="field"><span>{say("对外副标题或学生称呼（选填）","Public subtitle or preferred name (optional)")}</span>
   <input name="caption" maxLength={80} defaultValue={doc?.caption}/></label>
  <div className="report-bar"><h2>{say("选择披露记录","Select records to disclose")} · {selected.length}/20</h2>
   <button type="button" className="text-button" disabled={blocked} onClick={changeScope}>{say("清空选择","Clear selection")}</button></div>
  <p className="field-help">{say("右侧来源名称仅内部可见。核对可比成绩请同时选择两次记录。","Source names stay internal. Select both comparable assessments to include the change.")}</p>
  {!ready?<p>{say("请选择有效日期及阶段。","Choose valid dates and stage.")}</p>:result?.url!==url?<p role="status">…</p>:
   result.error?<p role="alert">{say("来源读取失败","Unable to read sources")}</p>:<>
   {result.items.map(row=>{
    const prior=selected.find(s=>s.id===row.id),changed=prior&&prior.stamp!==row.stamp;
    return <div className="report-evidence" key={row.id}>
     <label><input type="checkbox" checked={!!prior&&!changed} disabled={blocked||!prior&&selected.length>=20}
      onChange={e=>{const rest=selected.filter(s=>s.id!==row.id);select(e.target.checked?[...rest,row]:rest);}}/>
      <span>{factText(row.fact,en)} {changed&&say("（来源已变，请重新选择）","(changed, reselect)")}</span></label>
     <a href={row.href} target="_blank" rel="noreferrer">{row.label||say("核对来源","Check source")} ↗</a>
    </div>;
   })}
   {!result.items.length&&<p>{say("此范围没有可披露记录","No eligible records in this scope")}</p>}
   {(page>1||result.more)&&<div className="report-bar"><button type="button" disabled={page<=1} onClick={()=>go(page-1)}>←</button>{page}
     <button type="button" disabled={!result.more} onClick={()=>go(page+1)}>→</button></div>}
  </>}
  {record?.status==="DRAFT"&&!record.stale&&!modified&&<StudentAssist studentId={student} sourceId={record.id} routes={["student.report.draft"]} onUse={useDraft}/>}
  <h2>{say("家长可见章节","Family-facing sections")}</h2>
  <p className="field-help">{ai?say("建议已加入下一步，请核对后修改。","Review the suggested next steps before saving. "):""}
    {say("只写核实过的内容。请勿复制内部评估、私人备注或任何敏感信息。","Include verified information only. Omit internal assessments, private notes and sensitive information.")}</p>
  {sections.map((s,i)=><div key={s.key} className="report-flow">
   <div className="report-bar"><h3>{label(s.key,en)}</h3><div className="report-tools">
    <button type="button" className="text-button" disabled={!i} aria-label={say("上移","Move up")+" "+label(s.key,en)}
     onClick={()=>{const a=[...sections];a.splice(i,1);a.splice(i-1,0,s);setSections(a);dirty(true);}}><ArrowUp size={16}/></button>
    <button type="button" className="text-button" disabled={sections.length===1} aria-label={say("移除","Remove")+" "+label(s.key,en)}
     onClick={()=>{setSections(sections.filter(x=>x!==s));dirty(true);}}><Trash2 size={16}/></button></div></div>
   {(["zh","en"] as const).filter(l=>language==="both"||language===l).map(l=><label className="field" key={l}>
     <span>{l==="zh"?"中文":"English"}</span><textarea name={s.key+l} value={s[l]} rows={3} required maxLength={1200}
      onChange={e=>edit(i,{[l]:e.target.value})}/></label>)}
  </div>)}
  <div className="report-tools">{chapters.filter(k=>!sections.some(s=>s.key===k)).map(key=><button className="secondary-button" key={key} type="button"
    onClick={()=>{setSections([...sections,{key,en:"",zh:""}]);dirty(true);}}>＋ {label(key,en)}</button>)}</div>
  <label className="check-row"><input name="independent" type="checkbox" defaultChecked={record?.independent} disabled={record?.independent}/>
   {say("要求独立审核（启用后不可取消）","Require an independent reviewer (cannot be removed)")}</label>
  <div className="report-tools"><button type="submit" className="primary-button" disabled={!ready||!selected.length}>{say("保存并预览","Save and preview")}</button>
   <button className="secondary-button" type="button" onClick={()=>{if(!modified||confirm(say("放弃未保存的修改？","Discard unsaved edits?")))close();}}>{say("取消","Cancel")}</button></div>
 </form>;
}
