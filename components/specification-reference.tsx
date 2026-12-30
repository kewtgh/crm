"use client";
import {useEffect,useRef,useState} from "react";
import {apiFetch,ApiClientError} from "@/lib/api-client";
import {type Summary,type Binding,type Target} from "@/lib/product-specification";
import {useI18n} from "./i18n-provider";

export const api="/api/product-specifications";
const names:Record<string,string>={
 change:"变更说明|Changes",audience:"服务对象及教育阶段|Beneficiaries and stage",buyer:"购买者|Buyer",eligibility:"准入及前置条件|Prerequisites",
 goal:"服务目标|Objectives",scope:"服务内容与包含范围|Included services",exclusions:"排除范围与限制|Exclusions and limits",cooperation:"客户配合事项|Client responsibilities",
 thirdParty:"第三方责任边界|Third-party responsibilities",applicability:"适用及例外说明|Applicability",format:"服务形式|Service model",title:"版本名称|Version name",
 stage:"服务阶段|Stages",module:"服务模块|Modules",deliverable:"交付成果|Deliverables",standard:"质量标准|Quality standards",brief:"服务范围|Scope",
 description:"内容及目标|Description and objectives",conditions:"适用条件|Conditions",timing:"时间或触发条件|Timing or trigger",criteria:"完成与验收要求|Acceptance criteria",
 exceptions:"例外与限制|Exceptions",method:"服务方式或成果形式|Method or format",skills:"人员角色与专业能力|Roles and skills",resources:"场所、工具及资源|Resources and tools",
 frequency:"频率与周期|Frequency",quantity:"数量或指标值|Quantity or target",unit:"数量单位|Unit",duration:"计划时长|Duration",durationUnit:"时间单位|Time unit",
 optional:"可选模块|Optional module",manual:"需人工审核|Manual review required",measure:"标准类型|Measure",parent:"所属阶段或模块|Parent section",
 ONCE:"一次性|One-off",SESSION:"按次|Per session",PERIOD:"固定周期|Fixed period",STAGED:"分阶段|Staged",CONTINUOUS:"持续|Continuous",CONDITIONAL:"有条件|Conditional",
 QUANTITATIVE:"定量|Quantitative",QUALITATIVE:"定性|Qualitative",MANUAL:"人工确认|Manual",NA:"不适用|Not applicable",
 MINUTE:"分钟|Minutes",HOUR:"小时|Hours",DAY:"天|Days",WEEK:"周|Weeks",MONTH:"月|Months",
 DRAFT:"草稿|Draft",IN_REVIEW:"待审核|In review",APPROVED:"已批准|Approved",PUBLISHED:"当前正式版|Published",SUPERSEDED:"历史正式版|Superseded",RETIRED:"已退役|Retired",CANCELLED:"已取消|Cancelled",
 save:"保存草稿|Save draft",submit:"提交审核|Submit for review",approve:"批准|Approve",return:"退回调整|Request changes",publish:"正式发布|Publish",cancel:"取消版本|Cancel version",retire:"停止新增使用|Retire",supersede:"已替代|Superseded",
 design:"服务设计|Service Design",history:"版本历史|Version history",compare:"版本比较|Compare versions",events:"决策记录|Decisions"
};
export const link=(product:string,spec?:string)=>"/products?view=design&focus="+product+(spec?"&spec="+spec:"");
export function useLabels(){
 const {locale}=useI18n(),zh=locale==="zh-CN";
 return {zh,l:(key:string)=>names[key]?.split("|")[zh?0:1]??key,tr:(a:string,b:string)=>zh?a:b};
}
export function useCommand(){
 const {tr}=useLabels();
 const [error,fail]=useState(""),[busy,wait]=useState(false);
 const request=useRef({data:"",key:"",sending:false});
 async function execute(payload:object,done:(id:string)=>void){
  if(request.current.sending)return;
  const data=JSON.stringify(payload);
  if(request.current.data!==data)request.current={data,key:crypto.randomUUID(),sending:false};
  request.current.sending=true;wait(true);fail("");
  try{
   const result=await apiFetch<{id:string}>(api,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...payload,requestKey:request.current.key})});
   done(result.id);
  }catch(e){
   const code=e instanceof ApiClientError?e.code:"";
   fail(code==="SPEC_INCOMPLETE"?tr("请补齐变更、对象、目标、范围、排除项和形式，添加模块、成果与标准，并填写每项验收要求。","Complete changes, audience, objective, scope, exclusions and model. Add modules, deliverables, standards and acceptance criteria."):
    code==="SPEC_INVALID"?tr("请检查名称、数量与单位、时长及所属关系。","Check names, quantities, units, durations and parent sections."):
    code==="SPEC_DENIED"?tr("当前权限不足。","Access denied."):code==="SPEC_CONFLICT"||code==="SPEC_LOCKED"?tr("记录已变化或已锁定，请刷新核对后再操作。","Changed or locked. Refresh to verify."):
    tr("保存结果未知，请保持内容不变重试。","Result unknown. Retry without changes."));
   request.current.sending=false;
  }finally{wait(false);}
 }
 return {execute,busy,error};
}

export function display(v:Summary){return "V"+v.version+" · "+v.title;}
function Assignment({row,kind,subject,reload,readonly}:{row:Binding;kind:Target;subject:string;reload:()=>void;readonly:boolean}){
 const {l,zh,tr}=useLabels(),{execute,busy,error}=useCommand();
 const current=row.current;
 return <section className="surface" style={{display:"grid",gap:10,padding:12,background:"var(--surface-soft)"}}>
 <strong>{row.line?"#"+row.line+" · ":""}{zh?row.zh:row.en}</strong>
 <small>{row.viaQuote?tr("沿用报价","From quote"):kind==="cohort"?tr("运营计划参考","Operations reference"):tr("服务参考","Service reference")}</small>
 {row.assigned?<><a href={link(row.product,row.assigned.id)}>{display(row.assigned)} · {l(row.assigned.status)}</a><p>{row.note}</p></>:<span>{tr("未关联","Unlinked")}</span>}
 <small>{tr("当前正式版","Current release")} · {current?display(current):"—"}</small>
 {!readonly&&row.editable&&current&&<form style={{display:"grid",gap:10}} onSubmit={e=>{
   e.preventDefault();void execute({op:"bind",id:current.id,product:row.product,revision:current.revision,stamp:row.stamp,kind,subject,line:row.line,reason:new FormData(e.currentTarget).get("reason")},reload);
 }}>
 <label className="field"><span>{tr("适用说明（仅限非个人内容）","Applicability (non-personal only)")}</span><input name="reason" maxLength={300} required/></label>
 <button disabled={busy} type="submit" className="secondary-button">{tr("确认关联","Confirm link")} V{current.version}</button>
 {error&&<p role="alert">{error}</p>}</form>}
 </section>;
}
export function SpecificationReference({kind,subject,readonly=false,onBound}:{kind:Target;subject:string;readonly?:boolean;onBound?:()=>void}){
 const {l,tr}=useLabels();
 const [open,show]=useState(false),[result,set]=useState<{items:Binding[]}>(),[error,fail]=useState(false),[tick,bump]=useState(0);
 useEffect(()=>{
  if(!open)return;
  const c=new AbortController();
  apiFetch<{items:Binding[]}>(api+"?kind="+kind+"&subject="+subject,{signal:c.signal,cache:"no-store"})
   .then(set).catch(()=>{if(!c.signal.aborted)fail(true);});
  return ()=>c.abort();
 },[subject,kind,tick,open]);
 return <div style={{minWidth:0,overflowWrap:"anywhere"}}>
 <button type="button" className="secondary-button" aria-expanded={open} onClick={()=>{show(!open);set(undefined);fail(false);}}>{l("design")} · {tr("适用版本","Applicable version")}</button>
 {open&&(error?<p role="alert">{tr("无法读取关联，请核对权限后重试。","Unavailable. Check access and retry.")}</p>:!result?<small>{tr("加载中…","Loading…")}</small>:result.items.length?result.items.map(row=>
  <Assignment key={row.product+row.line} row={row} kind={kind} subject={subject} readonly={readonly} reload={()=>{set(undefined);bump(n=>n+1);onBound?.();}}/>):<p>{tr("没有可确认的单品或必选产品行。","No confirmed product or required line.")}</p>)}
 </div>;
}
