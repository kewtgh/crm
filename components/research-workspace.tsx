"use client";
import {useEffect,useState} from "react";
import {useRouter,useSearchParams} from "next/navigation";
import {ArrowUpRight,ClipboardList,FileSearch,UsersRound,Lightbulb,ChartNoAxesColumn,Plus} from "lucide-react";
import {apiFetch} from "@/lib/api-client";
import {materials,methods,stages,transitions,type ResearchResult,type DocumentRow,type Project} from "@/lib/customer-research";
import {DateInput} from "./structured-inputs";
import {ResearchNavigation} from "./research-navigation";
import {useI18n} from "./i18n-provider";
import {PageHeader} from "./workspace-heading";
import {InlineMessage} from "./ui";
import {endpoint,useResearchText} from "./research-labels";
import {ResearchEditor,ResearchPicker,type Action} from "./research-editor";
import css from "./research.module.css";

const root="/customer-research";
const url=(project?:string,view="overview",extra:Record<string,string>={})=>root+"?"+new URLSearchParams({view,...(project?{project}:{}),...extra});
const stamp=(v:string)=>v.slice(0,10);
type Open=(a:Action)=>void;
function Filters({params,view,p}:{params:URLSearchParams;view:string;p?:Project}){
 const router=useRouter();
 const {label,t}=useResearchText();
 const select=(key:string,caption:string,choices:readonly string[])=><label className="field"><span>{caption}</span>
  <select name={key} defaultValue={params.get(key)??""}><option value="">{t("全部","All")}</option>
   {choices.map(x=><option key={x} value={x}>{label(x)}</option>)}</select></label>;
 const stale=params.get("validity")==="STALE";
 return <form className={`surface phase-filter ${css.filters}`} action={root} onSubmit={event=>{
   event.preventDefault();
   const next=new URLSearchParams();
   for(const [key,value] of new FormData(event.currentTarget)){
    if(typeof value==="string"&&value.trim())next.append(key,value);
   }
   router.push(root+"?"+next);
  }}>
  <input name="view" type="hidden" value={view}/>{p&&<input name="project" type="hidden" value={p.id}/>}
  {params.has("bucket")&&<input type="hidden" name="bucket" value={params.get("bucket")!}/>}
  {view!=="evidence"&&<label className="field"><span>{t("搜索","Search")}</span><input name="q" maxLength={90} defaultValue={params.get("q")??""}/></label>}
  {view==="projects"&&<>
   {select("status",t("阶段","Stage"),stages)}
   <ResearchPicker name="owner" picker="owner" title={label("OWNER")} initial={params.has("owner")?[{id:params.get("owner")!,zh:"已选负责人",en:"Selected owner"}]:[]}/>
  </>}
  {view==="profiles"&&select("kind",t("类型","Type"),["SEGMENT","PERSONA"])}
  {(view==="projects"||view==="evidence"&&!stale)&&select("method",label("method"),methods)}
  {view==="evidence"&&<>
   {!stale&&<>{select("kind",t("来源","Source"),materials)}
    <label className="field"><span>{t("从","From")}</span><DateInput name="since" defaultValue={params.get("since")??""}/></label>
    <label className="field"><span>{t("至","Through")}</span><DateInput name="until" defaultValue={params.get("until")??""}/></label></>}
   <a className="secondary-button" href={url(p?.id,view,stale?{}:{validity:"STALE"})}>{stale?t("有效材料","Valid materials"):t("失效记录","Stale records")}</a>
   {stale&&<input type="hidden" name="validity" value="STALE"/>}
  </>}
  <div className={css.actions}>{!stale&&<button className="primary-button">{t("筛选","Apply")}</button>}
  <a className="secondary-button" href={url(p?.id,view)}>{t("重置","Reset")}</a></div>
 </form>;
}

function Portfolio({data,board}:{data:ResearchResult;board:boolean}){
 const {label,t}=useResearchText();
 const card=(x:Project)=><a href={url(x.id)} className={css.project} key={x.id}>
   <span className={css.kicker}>{board?label(x.method):label(x.status)} <ArrowUpRight size={16}/></span>
   <strong>{x.name}</strong><p>{x.question}</p>
   <small>{x.owner} · {x.ends}</small>
  </a>;
 return <>
  {!board&&data.counts&&<section className={`surface ${css.panel}`}>
   <h2>{t("我的研究项目","My studies")} · {data.total}</h2>
   <div className={css.stats}>{stages.map(k=>{
    const n=data.counts?.[k]??0;
    return <a key={k} href={url(undefined,"projects",{status:k})}><span>{label(k)}</span>
     <strong>{n}</strong></a>;
   })}</div>
  </section>}
  {board?<section className={css.board} aria-label={label("projects")}>
   {stages.map(k=>{
    const items=data.projects?.filter(x=>x.status===k)??[];
    return <section key={k} data-stage={k} className={css.lane}><h3>{label(k)} <span>{items.length}</span></h3>{items.map(card)}</section>;
   })}
  </section>:<div className={css.grid}>{data.projects?.map(card)}</div>}
 </>;
}
function Overview({data,p}:{data:ResearchResult;p:Project}){
 const {label,t,en}=useResearchText(),counts=data.counts??{};
 const drill:Record<string,string>={participants:"participants",joined:"participants",interviews:"evidence",samples:"evidence",evidence:"evidence",
  findings:"findings",reviewed:"history",pending:"history",stale:"attention"};
 return <>
 <div className={css.split}>
  <section className={`surface ${css.panel}`}>
   <span className={css.kicker}>{label(p.method)} · {p.starts} – {p.ends}</span>
   <h2>{p.question}</h2><p>{p.objective}</p><p>{label("audience")} · {p.audience}</p>
   <div className={css.row}>{p.products.map(x=><a className={css.tag} key={x.id} href={"/products?focus="+x.id}>{en?x.en:x.zh}</a>)}</div>
   {p.closure&&<p>{label("closure")} · {p.closure}</p>}
  </section>
  <section className={`surface ${css.panel}`}>
   <span className={css.kicker}><UsersRound size={18}/>{label("unit")} · {label(p.unit)}</span>
   <h2>{t("有效样本 / 计划","Samples / target")}　{counts.samples??"—"} / {p.expected??"—"}</h2>
   {counts.samples!=null&&p.expected&&<progress aria-label={label("samples")} max={p.expected} value={Math.min(counts.samples,p.expected)}/>}
   <p>{p.role==="VIEWER"?t("只读成员仅可查看有权访问的已审核结论。","Viewers see authorized reviewed conclusions only."):
    t("只统计有有效证据的去重单位。少于 5 的样本和材料统计隐藏，含零。研究结果不代表整体市场。","Distinct units with valid evidence. Sample and material totals below 5, including zero, are hidden. Results do not represent the market.")}</p>
  </section>
 </div>
 <section className={`surface ${css.panel}`}><h2>{t("当前有效范围","Current authorized scope")}</h2>
  <div className={css.stats}>{Object.entries(counts).map(([k,n])=>{
   const content=<><span>{label(k)}</span><strong>{n??"—"}</strong></>;
   if(p.role==="VIEWER"||k==="samples")return <div key={k}>{content}</div>;
   const filters:Record<string,string>={};
   if(k==="interviews")filters.kind="INTERVIEW";
   if(["joined","reviewed","pending"].includes(k))filters.bucket=k;
   return <a key={k} href={url(p.id,drill[k],filters)}>{content}</a>;
  })}</div>
  <small>{t("参与者按登记关系计，样本按统计单位计。访谈计材料条数。审核数字包含发现、细分与画像的当前版本。","Participants count registrations. Interviews count records. Review totals include current findings, segments and personas.")}</small>
 </section>
 </>;
}

function DocumentCard({d,p,data,open}:{d:DocumentRow;p:Project;data:ResearchResult;open:Open}){
 const {label,t}=useResearchText();
 const writer=["OWNER","RESEARCHER"].includes(p.role),active=["IN_PROGRESS","IN_REVIEW"].includes(p.status);
 const fields={question:d.question,stage:d.stage,customerRole:d.customer_role,goals:d.goals,needs:d.needs,
  decisions:d.decisions,inclusion:d.inclusion,exclusion:d.exclusion,jobs:d.jobs,pain:d.pain,barriers:d.barriers,expectations:d.expectations,hypothesis:d.hypothesis};
 const counts=[d.citations.filter(c=>!c.counter),d.citations.filter(c=>c.counter)];
 const Icon=d.kind==="PERSONA"?UsersRound:d.kind==="FINDING"?Lightbulb:ChartNoAxesColumn;
 return <article className={`surface ${css.panel}`}>
  <div className={css.row}><Icon size={19}/><small>{label(d.kind)} · v{d.version}</small>
   <span className={css.tag}>{d.retired_at?t("历史版本","Retired"):label(d.verdict)}</span></div>
  <h2>{d.title}</h2><p>{d.narrative}</p>
  <p><b>{label("audience")}</b> · {d.audience}</p>
  {d.kind==="SEGMENT"&&<small>{t("人工定义 · 实际 CRM 客户数未知","Manual definition · CRM population unknown")}</small>}
  <div className={css.limit}>{d.limits}</div>
  {d.sources.map(x=><a className={css.source} key={x.id} href={url(p.id,p.role==="VIEWER"?x.kind==="SEGMENT"?"profiles":"findings":"history",{focus:x.id})}>
    {label(x.kind)} · {x.zh} {x.detail} <ArrowUpRight size={14}/></a>)}
  {d.kind!=="PERSONA"&&p.role!=="VIEWER"&&<>
    <div className={css.balance}>{counts.map((arr,i)=><div key={i}><b>{label(i?"counter":"support")} · {arr.length}</b>
     <progress aria-label={label(i?"counter":"support")} value={arr.length} max={d.citations.length||1}/>
    </div>)}</div>
    <small>{label("samples")} · {d.coverage??t("少于 5 或无样本","Under 5 or none")} · {label(p.unit)}</small>
    {d.citations.length>0&&<details><summary>{t("核对引用","Inspect citations")}</summary>{d.citations.map(x=>
     <a className={css.source} key={x.id} href={url(p.id,"evidence",{focus:x.id})}>{label(x.counter?"counter":"support")} · {x.detail} · {x.zh}</a>)}</details>}
  </>}
  <details><summary>{t("查看详情与审核记录","Details & review")}</summary>
   {Object.entries(fields).map(([k,v])=>v&&<p key={k}><b>{label(k)}</b> · {v}</p>)}
   <p>{d.author} · {stamp(d.created_at)}</p>
   {d.reviewed_at&&<p>{label(d.verdict)} · {d.reviewer} · {stamp(d.reviewed_at)}</p>}
   {d.previous_id&&p.role!=="VIEWER"&&<a href={url(p.id,"history",{focus:d.previous_id})}>{t("查看前一版本","Previous version")}</a>}
  </details>
  {d.next_review&&<small>{label("nextReview")} · {d.next_review}</small>}
  {!d.retired_at&&<div className={css.row}>
   {active&&["OWNER","REVIEWER"].includes(p.role)&&!d.reviewed_at&&
    (data.canReview?<button className="primary-button" onClick={()=>open({op:"review",id:d.id,kind:d.kind,note:d.title})}>{label("review")}</button>:<small>{t("审核需要强化认证","AAL2 required to review")}</small>)}
   {writer&&p.status!=="CANCELLED"&&d.kind==="FINDING"&&d.verdict==="REVIEWED"&&
    <a className="secondary-button" href={"/product-improvement?project="+p.id+"&source="+d.id}>{t("用于客户需求","Use for a need")}</a>}
   {writer&&active&&<button className="secondary-button" onClick={()=>open({op:"document",kind:d.kind,id:d.id,row:d})}>{t("新版本","Revise")}</button>}
   {writer&&<button className="text-button" onClick={()=>open({op:"retire",kind:d.kind,id:d.id,note:d.title})}>{label("retire")}</button>}
  </div>}
 </article>;
}

function Library({p,data,open}:{p:Project;data:ResearchResult;open:Open}){
 const {t,label}=useResearchText(),writer=["OWNER","RESEARCHER"].includes(p.role),active=["IN_PROGRESS","IN_REVIEW"].includes(p.status);
 const docs=data.findings??data.profiles??data.history;
 return <div className={css.grid}>
  {data.members?.map(m=><article className={`surface ${css.panel}`} key={m.id}><h3>{m.name}</h3><p>{label(m.role)}</p>
   {p.role==="OWNER"&&<button className="secondary-button" onClick={()=>open({op:"member",id:m.id,note:m.name})}>{t("调整职责或移除","Change role or remove")}</button>}</article>)}
  {data.participants?.map(x=><article className={`surface ${css.panel}`} key={x.id}>
   <div className={css.row}><span className={css.tag}>S{x.sample_no} · {label(x.kind)}</span><small>{label(x.status)}</small></div>
   <h2>{x.subject||x.respondent_label||label("ANONYMOUS")}</h2>
   <p>{label("PERSON")} · {x.respondent_label||label("ANONYMOUS")} · {label(x.participation)}</p>
   <p>{x.scope}</p>
   <details><summary>{label("basis")} · {label(x.basis)}</summary>
    <p>{x.protocol} · {x.authorized} – {x.valid_until}</p><p>{label("retainUntil")} · {x.retain_until}</p>
    <p>{label("recruitment")} · {x.recruitment}</p>
    <p>{x.adult_verified?t("已核实成年","Adult verified"):t("已核对监护授权与参与意愿","Guardian approval and assent checked")}</p>
    <p>{x.reuse?t("允许复用","Reuse allowed"):t("不可复用","No reuse")} · {x.recontact?t("允许研究回访","Research follow-up allowed"):t("不可回访","No follow-up")}</p>
   </details>
   <div className={css.row}>
    {x.status==="JOINED"&&<a href={url(p.id,"evidence",{sample:x.id})}>{label("evidence")}</a>}
    {writer&&active&&x.status==="JOINED"&&<button className="secondary-button" onClick={()=>open({op:"evidence",sample:{id:x.id,zh:"S"+x.sample_no,en:"S"+x.sample_no}})}>{t("登记证据","Add evidence")}</button>}
    {writer&&p.status==="IN_PROGRESS"&&x.status==="INVITED"&&<button className="secondary-button" onClick={()=>open({op:"join",id:x.id,note:"S"+x.sample_no})}>{label("join")}</button>}
    {writer&&<button className="text-button" onClick={()=>open({op:"withdraw",id:x.id,note:"S"+x.sample_no})}>{label("withdraw")}</button>}
   </div>
  </article>)}
  {data.evidence?.map(x=><article className={`surface ${css.panel}`} key={x.id}>
   <div className={css.row}><FileSearch size={17}/><strong>{label(x.kind)}</strong><span className={css.tag}>S{x.sample_no}</span></div>
   <small>{x.observed} · {label(x.method)}</small><p>{x.summary}</p>
   <small>{x.author} · {stamp(x.created_at)} · {x.scope}</small>
   {x.report&&<a href={`/student-reports?studentId=${x.student_id}&report=${x.report}`}>{t("核对报告反馈","Check report feedback")} ↗</a>}
   {x.activity_id&&<a href={"/people/"+x.respondent}>{t("联系人详情","Contact details")} ↗</a>}
   {writer&&<button className="text-button" onClick={()=>open({op:"invalidate",id:x.id,note:"S"+x.sample_no+" · "+x.observed})}>{label("invalidate")}</button>}
   {x.fingerprint&&<small>{t("来源指纹","Source stamp")} · {x.fingerprint.slice(0,12)}</small>}
  </article>)}
  {docs?.map(d=><DocumentCard key={d.id} d={d} p={p} data={data} open={open}/>)}
  {data.attention?.map(d=><article className={`surface ${css.panel}`} key={d.id}>
   <h3>{label(d.kind==="EVIDENCE"?"evidence":d.kind)} · v{d.version}</h3>
   <small>{stamp(d.created_at)} · {label("STALE")}</small>
   <p>{t("依据已变化或授权已失效，原文停止使用。请以有效材料重新核验。","Source or approval changed. Content withheld. Reassess with valid materials.")}</p>
   {d.kind!=="EVIDENCE"&&active&&writer&&<button className="secondary-button" onClick={()=>open({op:"document",kind:d.kind,id:d.id})}>{t("建立替代版本","Replace version")}</button>}
  </article>)}
 </div>;
}

export function ResearchWorkspace(){
 const params=useSearchParams();
 // Legacy GET forms included blank optional filters. Keep scope and record keys strict.
 const clean=new URLSearchParams(params);
 for(const name of ["status","method","kind","since","until"])clean.delete(name,"");
 return <Workspace key={clean.toString()} query={clean.toString()}/>;
}
function Workspace({query}:{query:string}){
 const router=useRouter(),{t,label}=useResearchText();
 const params=new URLSearchParams(query),view=params.get("view")??"overview";
 const [tick,reload]=useState(0),[action,open]=useState<Action&{snapshot?:number}>(),[data,set]=useState<ResearchResult>(),[error,fail]=useState(false);
 useEffect(()=>{
  let controller=new AbortController();
  function read(){
   controller.abort();controller=new AbortController();const {signal}=controller;
   void apiFetch<ResearchResult>(endpoint+"?"+query,{signal,cache:"no-store"}).then(value=>{
    if(signal.aborted)return;
    set(value);fail(false);
   }).catch(()=>{if(!signal.aborted){set(undefined);open(undefined);fail(true);}});
  }
  read();window.addEventListener("focus",read);window.addEventListener("pageshow",read);
  return ()=>{controller.abort();window.removeEventListener("focus",read);window.removeEventListener("pageshow",read);};
 },[query,tick]);
 const {t:translate}=useI18n();
 const title=translate("nav.research");
 if(!data)return <div className="page-stack"><PageHeader title={title}/>{error?<InlineMessage type="error">{t("请核对访问权限和筛选条件，或重新加载。","Check permissions and filters or reload.")}
   <a href={root}>{title}</a></InlineMessage>:<p role="status">{t("加载中…","Loading…")}</p>}</div>;
 const edit=(a:Action)=>open({...a,snapshot:data.project?.revision});
 const p=data.project,owner=p?.role==="OWNER",writer=owner||p?.role==="RESEARCHER",active=p&&["IN_PROGRESS","IN_REVIEW"].includes(p.status);
 const tabs=p?.role==="VIEWER"?["overview","findings","profiles"]:["overview","participants","evidence","findings","profiles","attention","members","history"];
 const page=(n:number)=>{const next=new URLSearchParams(params);next.set("page",String(n));return root+"?"+next;};
 const add=(op:string,caption:string,kind?:string)=><button className="primary-button" onClick={()=>edit({op,kind})}><Plus size={16}/>{caption}</button>;
 const totalPages=Math.ceil(data.total/12);
 return <div className={`page-stack ${css.workspace}`}>
  <PageHeader title={p?.name??title} eyebrow={p?<a href={url(undefined,"projects")}>← {title}</a>:undefined}
    description={p?label(p.status)+" · "+p.owner+" · "+label(p.role):translate("nav.research.description")}
    actions={<>
     {!p&&data.canCreate&&add("create",label("create"))}
     {p&&owner&&view==="overview"&&transitions[p.status].length>0&&<button className="primary-button" onClick={()=>edit({op:"status"})}>{label("status")}</button>}
     {p&&owner&&view==="members"&&add("member",label("member"))}
     {writer&&p?.status==="IN_PROGRESS"&&view==="participants"&&add("participant",label("participant"))}
     {writer&&active&&view==="evidence"&&add("evidence",t("登记证据","Add evidence"))}
     {writer&&active&&view==="findings"&&add("document",t("新建发现","New finding"),"FINDING")}
     {writer&&active&&view==="profiles"&&<>{add("document",label("SEGMENT"),"SEGMENT")}{add("document",label("PERSONA"),"PERSONA")}</>}
    </>}/>
  <ResearchNavigation active={p||view==="projects"?"projects":"overview"}
    project={p&&p.role!=="VIEWER"&&["IN_PROGRESS","IN_REVIEW","COMPLETED"].includes(p.status)?p.id:undefined}/>
  {p&&<nav className={css.tabs} aria-label={p.name}>{tabs.map(tab=><a key={tab} href={url(p?.id,tab)} aria-current={tab===view?"page":undefined}>{label(tab)}</a>)}</nav>}
  {params.has("bucket")&&<div className={css.row}><strong>{label(params.get("bucket")!)} · {data.total}</strong>
   <a href={url(p?.id,view)}>{t("查看全部","Show all")}</a></div>}
  {["projects","evidence","findings","profiles","history"].includes(view)&&<Filters view={view} p={p} params={params}/>}
  {p&&["PLANNED","DRAFT"].includes(p.status)&&<InlineMessage type="info">{t("请负责人在概览将项目转为研究中，再登记参与者。","The owner starts collection from Overview before participants can be registered.")}</InlineMessage>}
  {!p&&view==="projects"&&<small>{t("按最近更新时间排列。本页分组，全部匹配项目","Grouped on this page by latest update. All matches")} · {data.total}{!data.total&&t(" · 暂无匹配项目"," · No matching projects")}</small>}
  {!p?<Portfolio board={view==="projects"} data={data}/>:view==="overview"?<Overview p={p} data={data}/>:<Library p={p} data={data} open={edit}/>}
  {(!p||view!=="overview")&&<>{data.total===0&&view!=="projects"&&<section className={`surface ${css.empty}`}><ClipboardList/><h3>{params.get("q")?t("没有匹配结果","No matching records"):t("当前范围内没有可见记录","No visible records in this scope")}</h3>
   <p>{!p&&data.canCreate?t("使用「新建研究项目」开始研究。","Choose New project to begin."):t("仅展示有权读取且符合条件的资料。","Only authorized records matching the filters are shown.")}</p></section>}
   {(totalPages>1||data.page>1)&&<nav className={css.row}>{data.page>1&&<a className="secondary-button" href={page(data.page-1)}>{t("上一页","Previous")}</a>}
    {data.page} / {totalPages} {data.page<totalPages&&<a className="secondary-button" href={page(data.page+1)}>{t("下一页","Next")}</a>}</nav>}</>}
  {action&&action.snapshot!==p?.revision&&<InlineMessage type="warning">{t("项目已更改，请重新打开编辑器。","Project changed. Reopen the editor.")}</InlineMessage>}
  {action&&action.snapshot===p?.revision&&<ResearchEditor action={action} data={data} close={()=>open(undefined)} saved={(project,next)=>{
    open(undefined);set(undefined);reload(n=>n+1);router.replace(url(project,next));
  }}/>}
 </div>;
}
