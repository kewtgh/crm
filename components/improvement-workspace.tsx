"use client";
import {useEffect,useState} from "react";
import {useSearchParams,useRouter} from "next/navigation";
import {ArrowUpRight,Layers,Plus} from "lucide-react";
import {apiFetch} from "@/lib/api-client";
import {views,planStages,needStages,importance,levels,outcomes,moves,
 type ImprovementPage,type Need,type Plan} from "@/lib/product-improvement";
import {ResearchNavigation} from "./research-navigation";
import {useI18n} from "./i18n-provider";
import {PageHeader} from "./workspace-heading";
import {InlineMessage} from "./ui";
import {useUserPreferences} from "./user-preferences-context";
import {ImprovementEditor,PickerField,type Edit} from "./improvement-editor";
import {endpoint,href,useImprovementText} from "./improvement-labels";
import css from "./research.module.css";
import styles from "./improvement.module.css";

type Open=(e:Edit)=>void;
const origin=(project:string,id:string)=>"/customer-research?view=history&project="+project+"&focus="+id;
const needUrl=(n:Need,product?:string,history?:string)=>href("needs",{project:n.project_id,focus:n.id,product,history});
const planUrl=(p:Plan)=>href("board",{project:p.project_id,focus:p.id});
const day=(s:string)=>s.slice(0,10);

function Filters({data,params,view}:{data:ImprovementPage;params:URLSearchParams;view:string}){
 const {t,label}=useImprovementText();
 const board=view==="board",needs=view==="needs",matrix=view==="matrix";
 const select=(key:string,caption:string,items:readonly string[])=><label className="field"><span>{caption}</span>
  <select name={key} defaultValue={params.get(key)??""}><option value="">{t("全部","All")}</option>
  {items.map(x=><option key={x} value={x}>{key==="outcome"&&x==="PARTIAL"?t("部分达到","Partly met"):label(x)}</option>)}</select></label>;
 return <form className={`surface phase-filter ${css.filters}`} onSubmit={e=>{
   e.preventDefault();
   const form=new FormData(e.currentTarget),filters:Record<string,string>={};
   for(const [k,v] of form)if(v)filters[k]=String(v);
   if(matrix)filters.products=form.getAll("products").join(",");
   window.location.assign(href(view,filters));
  }}>
  <label className="field"><span>{t("搜索","Search")}</span><input name="q" maxLength={90} defaultValue={params.get("q")??""}/></label>
  {(board||needs||matrix)&&<PickerField name="project" picker="project" initial={data.project?[data.project]:[]}/>}
  {(matrix||needs)&&<PickerField name="category" picker="category" initial={data.filters.category?[data.filters.category]:[]}/>}
  {matrix?<PickerField name="products" picker="product" max={4} initial={data.products}/>:
   (needs||board)&&<PickerField name="product" picker="product" initial={data.products}/>}
  {(needs||board||matrix)&&<>
    {select("stage",t("状态","Stage"),board?planStages:needStages)}
    {select("grade",label(board?"priority":"importance"),importance)}
  </>}
  {board&&<>
   <PickerField name="owner" picker="responsible" initial={data.filters.owner?[data.filters.owner]:[]}/>
   {select("outcome",label("verdict"),outcomes)}
   {params.has("need")&&<input name="need" type="hidden" value={params.get("need")!}/>}
  </>}
  {(needs||view==="categories")&&<label className={css.check}><input type="checkbox" name="history" value="1" defaultChecked={params.has("history")}/>{t("含历史","History")}</label>}
  <div className={css.actions}><button type="submit" className="primary-button">{t("筛选","Apply")}</button>
  <a className="secondary-button" href={href(view)}>{t("重置","Reset")}</a></div>
 </form>;
}

function Matrix({data}:{data:ImprovementPage}){
 const {t,label,en}=useImprovementText(),rows=data.needs??[];
 if(!data.products.length)return <InlineMessage type="info">{t("选择一到四个产品，应用筛选后比较明确登记的覆盖。","Choose up to four products and apply filters to compare assessed coverage.")}</InlineMessage>;
 const points=rows.flatMap(n=>n.coverage.filter(c=>n.importance!=="UNKNOWN"&&["UNMET","PARTIAL","FULL"].includes(c.level))
  .map(c=>({n,c})));
 return <>
  <section className={`surface ${css.panel}`}>
   <h2>{label("matrix")}</h2>
   <p>{t("每格为最新人工评估。选择格子查看依据。仅展示授权记录，空格表示未登记关联。","Latest human assessments in authorized scope. Open a cell for evidence. A dash means no explicit link.")}</p>
   <div className={styles.scroll} tabIndex={0} role="region" aria-label={label("matrix")}>
    <table><thead><tr><th scope="col">{label("needs")}</th><th scope="col">{label("importance")}</th>
     {data.products.map(x=><th key={x.id} scope="col">{en?x.en:x.zh}<br/>{x.detail}</th>)}
    </tr></thead><tbody>{rows.map(n=><tr key={n.id}><th scope="row"><a href={needUrl(n)}>{n.title} · v{n.version}</a><br/><small>{n.project}</small></th>
      <td>{label(n.importance)}</td>{data.products.map(x=>{
       const c=n.coverage.find(a=>a.product_id===x.id);
       return <td key={x.id}>{c?<a data-level={c.level} className={styles.cell} href={needUrl(n,x.id)}>{label(c.level)} · v{c.version}</a>:<span>—</span>}</td>;
      })}</tr>)}</tbody></table>
   </div>
  </section>
  <section className={`surface ${css.panel}`}>
   <h2>{t("机会矩阵","Opportunity matrix")}</h2>
   <small>{t("本页按需求重要性和产品满足程度归类。未知、未评估或不适用的组合只列在上表。分区不决定优先级。","This page groups importance by coverage. Unknown, unassessed and inapplicable pairs stay in the table above. Placement does not set priority.")}</small>
   <div className={styles.scroll} tabIndex={0} role="region" aria-label={t("机会矩阵","Opportunity matrix")}>
    <table><thead><tr><th>{label("importance")} ↓</th>{levels.slice(1,4).map(k=><th key={k}>{label(k)}</th>)}</tr></thead>
     <tbody>{importance.slice(1).map(i=><tr key={i}><th scope="row">{label(i)}</th>{levels.slice(1,4).map(k=>{
       const items=points.filter(x=>x.c.level===k&&x.n.importance===i);
       return <td key={k} data-active={!!items.length}>{items.map(({n,c})=>
        <a className={styles.cell} data-level={k} key={c.id} href={needUrl(n,c.product_id)}>{c.code} · {n.title}</a>)}{!items.length&&"—"}</td>;
     })}</tr>)}</tbody>
    </table>
   </div>
  </section>
 </>;
}

function NeedDetail({n,data,open,history}:{n:Need;data:ImprovementPage;open:Open;history:boolean}){
 const {t,label,en}=useImprovementText();
 const writer=n.member==="OWNER"||n.member==="RESEARCHER";
 const live=!n.retired_at;
 return <>
 <div className={css.split}>
  <section className={`surface ${css.panel}`}>
   <div className={css.kicker}>{n.category} · v{n.version}<span>{live?label(n.status):t("历史","History")}</span></div>
   <h2>{n.title}</h2><p>{n.problem}</p>
   {Object.entries({jobs:n.jobs,audience:n.audience,workaround:n.workaround,limits:n.limits,purpose:n.purpose_ref,
      reviewOn:n.review_on}).map(([k,v])=>v&&<div key={k}><b>{label(k)}</b><p>{v}</p></div>)}
   <small>{n.owner} · {day(n.created_at)} · {label("importance")} {label(n.importance)}</small>
   {n.reviewed_at&&<small>{label("REVIEWED")} · {n.reviewer} · {day(n.reviewed_at)}</small>}
   <div className={css.row}>
    {live&&["SUPPORTED","CONFLICT"].includes(n.status)&&data.canReview&&["OWNER","REVIEWER"].includes(n.member)&&
     <button className="primary-button" onClick={()=>open({op:"approveNeed",need:n})}>{label("approveNeed")}</button>}
    {writer&&live&&<>
     <button className="secondary-button" onClick={()=>open({op:"need",need:n})}>{t("创建新版本","Revise")}</button>
     <button className="text-button" onClick={()=>open({op:"withdrawNeed",need:n})}>{label("withdrawNeed")}</button>
    </>}
    {n.previous_id&&<a href={href("needs",{project:n.project_id,focus:n.previous_id})}>{t("上一版本","Previous version")}</a>}
   </div>
  </section>
  <section className={`surface ${css.panel}`}>
   <h2>{t("来源与适用范围","Evidence and scope")}</h2>
   <a href={"/customer-research?project="+n.project_id}>{n.project} ↗</a>
   {n.sources.map(x=><a key={x.id} className={css.source} href={origin(n.project_id,x.id)}>
     {label(x.purpose)} · {label(x.kind)} · {en?x.en:x.zh} · v{x.version}</a>)}
   <strong>{t("引用支持材料的样本 / 项目有效样本","Samples cited in support / valid project sample")}</strong>
   {n.prevalence?<p>{n.prevalence.supported} / {n.prevalence.total} · {label(n.prevalence.unit)}</p>:
    <small>{t("未知或受保护。仅负责人可查看，支持与其余组均须至少 5 个样本。","Unknown or protected. Owners only, with at least five samples in both groups.")}</small>}
   <p>{t("按项目分析单位去重。计入被支持发现引用的正向样本，未引用不表示反对，不能推及市场。","Deduplicated within the study. Uncited samples are not opposition. No market inference.")}</p>
   <a className="secondary-button" href={href("board",{project:n.project_id,need:n.id})}>{label("board")} · {n.plans}</a>
  </section>
 </div>
 <div className={css.row}><h2>{t("产品需求覆盖","Product coverage")}</h2>
  {live&&data.manager&&n.status==="REVIEWED"&&<button className="primary-button" onClick={()=>open({op:"coverage",need:n})}>{label("coverage")}</button>}
  <a href={needUrl(n,undefined,history?undefined:"1")}>{history?t("当前评估","Current assessments"):t("全部评估版本","Assessment history")}</a>
 </div>
 <div className={css.grid}>{n.coverage.map(c=><article key={c.id} className={`surface ${css.panel}`}>
  <div className={css.kicker}><a href={"/products?focus="+c.product_id}>{c.code} · {en?c.en:c.zh} ↗</a>v{c.version}</div>
  <strong className={styles.cell} data-level={c.level}>{label(c.level)} {c.retired_at&&t("· 历史","· Historical")}</strong>
  <p>{label("basis")} · {c.basis}</p><p>{label("gap")} · {c.gap}</p><p>{label("limits")} · {c.limits}</p>
  <small>{c.assessor} · {day(c.assessed_at)}</small>
  {live&&!c.retired_at&&<div className={css.row}>
   {writer&&["UNMET","PARTIAL","FULL"].includes(c.level)&&<button className="primary-button"
     onClick={()=>open({op:"propose",need:n,coverage:c})}>{label("propose")}</button>}
   {data.manager&&<button className="secondary-button" onClick={()=>open({op:"coverage",need:n,coverage:c})}>{t("重新评估","Reassess")}</button>}
  </div>}
 </article>)}</div>
 </>;
}

function PlanDetail({plan:p,data,open}:{plan:Plan;data:ImprovementPage;open:Open}){
 const {t,label,en}=useImprovementText(),{formatDate}=useUserPreferences();
 const assignable=data.manager&&["APPROVED","IMPLEMENTING"].includes(p.status);
 const independent=p.independent&&p.mine;
 const revisionRequired=p.status==="PROPOSED"&&["ADJUST","RESEARCH"].includes(p.decision??"");
 const actions=(moves[p.status]??[]).filter(k=>(!independent||p.status!=="PROPOSED"||k==="CANCEL")
   &&(k!=="APPROVE"||(!revisionRequired&&p.starts>=data.today)));
 const link=(from:string,to:string)=>"/products?"+new URLSearchParams({view:"performance",products:p.product_id,from,to,detail:"created",...(p.cohort_id?{cohorts:p.cohort_id}:{})});
 return <>
 <div className={css.split}>
  <section className={`surface ${css.panel}`}>
   <div className={css.kicker}><a href={"/products?focus="+p.product_id}>{p.code} {p.cohort} ↗</a>{label(p.status)} · v{p.version}</div>
   <h2>{p.title}</h2><p>{p.problem}</p>
   <p><b>{label("proposal")}</b> · {p.proposal}</p>
   <p>{label("customerValue")} · {p.customer_value}</p><p>{label("businessValue")} · {p.business_value}</p>
   <p>{label("limits")} · {p.limits}</p>
   <small>{label("difficulty")} · {label(p.difficulty)}　{label("priority")} · {label(p.priority)}</small>
   <small>{label("owner")} · {p.owner} · {day(p.created_at)}</small>
   <a href={"/customer-research?project="+p.project_id}>{p.project} ↗</a>
   {p.scope.map(s=><a className={css.source} key={s.id} href={href("needs",{project:p.project_id,focus:s.need_id,product:p.product_id})}>
    {s.zh} · v{s.version} · {label(s.level)} ↗</a>)}
   {p.previous_id&&<a href={href("board",{project:p.project_id,focus:p.previous_id})}>{t("上一版提案","Previous proposal")}</a>}
   {p.status==="PROPOSED"&&(p.starts<data.today||revisionRequired)&&<small>{t("请调整方案与验证期间，重新提交后再审批。","Revise the proposal and observation dates before approval.")}</small>}
   {p.independent&&<small>{t("须由提案人以外的人员决策和复核。","Independent decision and review required.")}</small>}
   <div className={css.row}>
    {data.manager&&actions.map(action=><button key={action} className={action===actions[0]?"primary-button":"secondary-button"}
     onClick={()=>open({op:"move",plan:p,action})}>{action==="VERIFY"?t("提交效果复核","Submit for review"):label(action)}</button>)}
    {["OWNER","RESEARCHER"].includes(p.member)&&p.status==="PROPOSED"&&<button className="secondary-button"
     onClick={()=>open({op:"propose",plan:p})}>{t("调整并重新提交","Revise proposal")}</button>}
   </div>
  </section>
  <section className={`surface ${css.panel}`}>
   <h2>{label("review")}</h2>
   <strong>{p.starts} – {p.ends}</strong>
   <p>{label("criteria")} · {p.criteria}</p><p>{label("baseline")} · {p.baseline}</p><p>{label("comparison")} · {p.comparison}</p>
   <h3>{t("新增报名 · 按工作区业务日","New enrollments · workspace days")}</h3>
   {p.readings.map(r=><div className={css.project} key={String(r.baseline)}>
    <div className={css.kicker}>{r.baseline?t("批准时基线","Baseline at approval"):t("复核时观察","At review")}
     <strong>{r.quantity??t("受限或范围变化","Restricted or changed")}</strong></div>
    <a href={link(r.first_day,r.last_day)}>{r.first_day} – {r.last_day} · {t("核对当前明细","Current records")} ↗</a>
    <small>{t("采集时刻","Captured")} · {formatDate(r.observed_at,{includeTime:true})}</small>
   </div>)}
   {p.live!=null&&<a href={link(p.starts,p.ends)}>{t("当前可见新增报名","Current new enrollments")} · {p.live} ↗</a>}
   <small>{t("按报名记录计，基线为批准日前等长期间。当天仅截至观察时点。不同授权范围、期间变化不能证明因果。","Counts enrollment records. Baseline uses preceding full days. Today is partial. Scope and period differences do not establish causation.")}</small>
   {p.verdict&&<>
    <strong>{p.verdict==="PARTIAL"?t("部分达到","Partly met"):label(p.verdict)}</strong><p>{p.actual}</p>
    <p>{label("limits")} · {p.review_limits}</p>
    {p.finding_id&&<a href={origin(p.project_id,p.finding_id)}>{label("finding")} ↗</a>}
    <small>{p.reviewer} · {day(p.reviewed_at!)}</small>
   </>}
   {data.manager&&p.status==="VERIFY"&&!independent&&(data.today>=p.ends?
    <button className="primary-button" onClick={()=>open({op:"review",plan:p})}>{label("review")}</button>:
    <small>{t("验证结束日可提交复核。","Review opens on the final observation date.")}</small>)}
  </section>
 </div>
 <div className={css.split}>
  <section className={`surface ${css.panel}`}>
   <h2>{t("执行任务","Execution tasks")}</h2>
   {assignable&&<div className={css.row}>{(["task","link"] as const).map(op=><button className="secondary-button" key={op}
    onClick={()=>open({op,plan:p})}>{label(op)}</button>)}</div>}
   <small>{t("仅展示有权查看的任务。解除关联、取消方案或任务完成均不会确认效果。","Only visible tasks are listed. Unlinking, cancelling or completing work does not verify impact.")}</small>
   {p.tasks.map(task=><div className={css.project} key={task.id+task.unlinked_at}>
    <a href={"/tasks/"+task.id}>{en?task.en:task.zh} ↗</a>
    <small>{task.owner} · {label(task.status)} · {task.due_at?formatDate(task.due_at,{includeTime:true}):"—"}</small>
    {task.unlinked_at?<small>{t("已解除","Unlinked")} · {day(task.unlinked_at)}</small>:
     <div className={css.row}>
      {data.manager&&task.status!=="DONE"&&<button className="secondary-button" onClick={()=>open({op:"complete",task,plan:p})}>{label("complete")}</button>}
      {data.manager&&["APPROVED","IMPLEMENTING","CANCELLED","VERIFY"].includes(p.status)&&<button className="text-button"
       onClick={()=>open({op:"unlink",task,plan:p})}>{label("unlink")}</button>}
     </div>}
   </div>)}
  </section>
  <section className={`surface ${css.panel}`}>
   <h2>{t("决策与执行记录","Decision history")}</h2>
   {p.events.map(e=><div className={css.project} key={e.revision}>
    <div className={css.kicker}>{label(e.action)}{e.priority&&" · "+label(e.priority)}<small>{formatDate(e.created_at)} · {e.actor}</small></div>
    <p>{e.reason}</p>{e.conditions&&<p>{label("conditions")} · {e.conditions}</p>}
    {e.review_on&&<small>{label("reviewOn")} · {e.review_on}</small>}
   </div>)}
  </section>
 </div>
 </>;
}

function Board({plans}:{plans:Plan[]}){
 const {label,t}=useImprovementText();
 return <>
  <small>{t("按本页方案分组，审批、实施和复核分别确认。","Grouped by page. Decisions, implementation and impact are confirmed separately.")}</small>
  <div className={css.board}>{planStages.map(stage=>{
    const items=plans.filter(p=>p.status===stage);
    return <section key={stage} data-stage={stage} className={css.lane}>
     <h3>{label(stage)}<span>{items.length}</span></h3>
     {items.map(p=><a key={p.id} className={css.project} href={planUrl(p)}>
      <span className={css.kicker}>{p.code} · v{p.version}<ArrowUpRight size={16}/></span>
      <strong>{p.title}</strong>
      <span>{label("priority")} · {label(p.priority)}</span>
      <small>{p.owner} · {p.starts} – {p.ends}</small>
      <small>{p.verdict==="PARTIAL"?t("部分达到","Partly met"):label(p.verdict??p.decision??p.status)} {p.review_on}</small>
     </a>)}
    </section>;
  })}</div>
 </>;
}

export function ImprovementWorkspace(){
 const params=useSearchParams();
 return <Workspace key={params.toString()} query={params.toString()}/>;
}
function Workspace({query}:{query:string}){
 const router=useRouter(),{label,t}=useImprovementText();
 const params=new URLSearchParams(query),view=params.get("view")??"needs",focus=params.get("focus");
 const [data,set]=useState<ImprovementPage>(),[edit,open]=useState<Edit>(),[error,fail]=useState(false),[tick,refresh]=useState(0);
 useEffect(()=>{
  let controller=new AbortController();
  const fetchPage=()=>{
   controller.abort();controller=new AbortController();const {signal}=controller;
   apiFetch<ImprovementPage>(endpoint+"?"+query,{cache:"no-store",signal}).then(result=>{
    if(signal.aborted)return;
    set(result);fail(false);
    open(old=>{
     const n=result.needs?.find(x=>x.id===old?.need?.id),p=result.board?.find(x=>x.id===old?.plan?.id);
     if(old?.need&&old.need.revision!==n?.revision||old?.plan&&old.plan.revision!==p?.revision)return undefined;
     return old;
    });
   }).catch(()=>{if(!signal.aborted){set(undefined);open(undefined);fail(true);}});
  };
  fetchPage();window.addEventListener("focus",fetchPage);window.addEventListener("pageshow",fetchPage);
  return ()=>{controller.abort();window.removeEventListener("focus",fetchPage);window.removeEventListener("pageshow",fetchPage);};
 },[query,tick]);
 const {t:translate}=useI18n();
 const title=translate("nav.research");
 if(!data)return <div className="page-stack"><PageHeader title={title}/>
   {error?<InlineMessage type="error">{t("权限、来源或查询不可用。请重新核对。","Access, source or filters unavailable. Check the selection.")}
    <a href={href("needs")}>{title}</a></InlineMessage>:<p role="status">{t("加载中…","Loading…")}</p>}</div>;
 const project=data.project?.id;
 const page=focus?Number(params.get("part")??1):data.page;
 const other=(n:number)=>{const q=new URLSearchParams(params);q.set(focus?"part":"page",String(n));return "/product-improvement?"+q;};
 const pages=Math.ceil((focus?data.subTotal??0:data.total)/12);
 const writer=project&&["OWNER","RESEARCHER"].includes(data.project!.detail!);
 const readonly=!!data.needs?.[0]?.retired_at;
 return <div className={`page-stack ${css.workspace}`}>
  <PageHeader title={title} description={translate("nav.research.description")}
   actions={<>
    {view==="categories"&&data.manager&&<button className="primary-button" onClick={()=>open({op:"category"})}><Plus size={16}/>{t("新增分类","New category")}</button>}
    {view==="needs"&&!focus&&writer&&<button className="primary-button" onClick={()=>open({op:"need",finding:data.source})}>
      <Plus size={16}/>{label("need")}</button>}
    <a className="secondary-button" href="/products">{t("产品目录","Products")}</a>
   </>}/>
  <ResearchNavigation active="needs" project={project}/>
  <nav className={css.tabs} aria-label={label("needs")}>{views.filter(v=>v!=="attention").map(v=>
   <a key={v} href={href(v,{project,...(v==="matrix"?{products:params.get("product")??params.get("products")??undefined}:
     ["board","needs"].includes(v)?{product:params.get("product")??undefined}:{})})}
    aria-current={v===view||v==="needs"&&view==="attention"?"page":undefined}>{v==="needs"?t("需求库","Needs Library"):v==="board"?t("产品改进","Product Improvement"):v==="categories"?t("需求分类","Need Categories"):t("覆盖矩阵","Coverage Matrix")}</a>)}</nav>
  {project&&<div className={css.row}>
   <a href={"/customer-research?project="+project}>{data.project?.zh}</a>
   <a className="secondary-button" aria-current={view==="attention"?"page":undefined} href={href("attention",{project})}>{label("attention")}</a>
  </div>}
  {!focus&&view!=="attention"&&<Filters view={view} data={data} params={params}/>}
  {!focus&&view==="needs"&&!project&&<small>{t("选择研究项目并筛选后可登记需求。","Select a study and apply to register a need.")}</small>}
  {data.source&&<InlineMessage type="info">{t("将引用审核版本","Selected reviewed version")} · {data.source.zh} · {data.source.detail}</InlineMessage>}
  {!focus&&<small>{!data.total&&params.get("q")&&t("无匹配结果 · ","No matches · ")}{t("当前授权范围","Authorized matches")} · {data.total}</small>}
  {data.categories&&<div className={css.grid}>{data.categories.map(c=><article className={`surface ${css.panel}`} key={c.id}>
   <div className={css.kicker}>{c.parent??t("一级分类","Top level")} · {c.position}</div><h2>{c.name}</h2><p>{c.description}</p>
   {c.archived_at?<small>{t("已归档","Archived")}</small>:data.manager&&<div className={css.row}>
    <button className="secondary-button" onClick={()=>open({op:"category",category:c})}>{t("编辑","Edit")}</button>
    <button className="text-button" onClick={()=>open({op:"archive",category:c})}>{label("archive")}</button>
   </div>}
  </article>)}</div>}
  {view==="matrix"&&<Matrix data={data}/>}
  {view==="needs"&&(focus&&data.needs?.[0]?<NeedDetail n={data.needs[0]} data={data} open={open} history={params.has("history")}/>:
   <div className={css.grid}>{data.needs?.map(n=><a className={css.project} key={n.id} href={needUrl(n)}>
    <span className={css.kicker}>{[n.parent,n.category].filter(Boolean).join(" / ")} <ArrowUpRight size={16}/></span>
    <strong>{n.title} · v{n.version}</strong><small>{n.project} · {n.owner}</small>
    <div className={css.row}><span className={css.tag}>{n.retired_at?t("历史","History"):label(n.status)}</span>
     <span>{label("importance")} · {label(n.importance)}</span></div>
    <p>{n.problem}</p><small>{t("关联产品","Products")} · {n.linked}　{label("board")} · {n.plans}</small>
    {n.review_on&&<small>{label("reviewOn")} · {n.review_on}</small>}
   </a>)}</div>)}
  {view==="board"&&(focus&&data.board?.[0]?<PlanDetail plan={data.board[0]} data={data} open={open}/>:<Board plans={data.board??[]}/>)}
  {data.attention?.map(x=><article className={`surface ${css.panel}`} key={x.id}>
   <h2>{label(x.kind)} · v{x.version} · {day(x.recorded)}</h2>
   <p>{t("引用依据已变化。停止使用旧内容，请重新核实并以有效版本登记。","Source changed. Old content is withheld. Reassess against current versions.")}</p>
  </article>)}
  {data.total===0&&view!=="board"&&(view!=="matrix"||data.products.length>0)&&<section className={`surface ${css.empty}`}><Layers/><h3>{t("当前范围内没有可见记录","No visible records in scope")}</h3></section>}
  {pages>1&&<nav className={css.row}>{page>1&&<a href={other(page-1)}>{t("上一页","Previous")}</a>}
    <span>{page} / {pages}</span>{page<pages&&<a href={other(page+1)}>{t("下一页","Next")}</a>}</nav>}
  {edit&&!(readonly&&edit.need)&&<ImprovementEditor edit={edit} data={data} close={()=>open(undefined)}
    saved={url=>{open(undefined);set(undefined);if(url&&url!=="/product-improvement?"+query)router.push(url);else refresh(x=>x+1);}}/>}
 </div>;
}
