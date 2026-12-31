"use client";
import {FinanceGuidance} from "./finance-guidance";
import {useEffect,useRef,useState,type FormEvent} from "react";
import {useSearchParams} from "next/navigation";
import {apiFetch,ApiClientError} from "@/lib/api-client";
import type {EconomicsData,EconomicsRow as Row} from "@/lib/product-economics-repository";
import {useI18n} from "./i18n-provider";
import {PageHeader} from "./workspace-heading";
import {SearchableSelect} from "./ui";
import {DateInput} from "./date-input";
import {MetricStrip} from "./metric-strip";
import css from "./research.module.css";
import styles from "./economics.module.css";

const root="/product-economics",endpoint="/api"+root;
const terms:Record<string,string>={
 overview:"经济性概览|Economics overview",compare:"产品与批次比较|Product & cohort comparison",unit:"单位经济性|Unit economics",trend:"经营趋势|Economic trends",coverage:"分析依据|Analysis coverage",
 revenue:"已确认收入|Recognized revenue",cost:"已归属非佣金成本|Attributed non-commission costs",commission:"已核实归属佣金|Entity-attributed commission",difference:"已知收入成本差额|Known revenue less attributed costs",contribution:"指定范围管理贡献金额|Scoped management contribution",rate:"指定范围管理贡献率|Scoped management contribution rate",
 hourly:"实际计价小时成本|Cost per priced hour",channels:"佣金应计与冲回|Accruals & reversals",usage:"实际资源消耗|Actual consumption",costs:"成本与分配|Costs & allocations",
 ELIGIBLE:"依据有效|Eligible",UNATTRIBUTED:"收入归属依据不足，含共享或未分配情形|Attribution incomplete, including shared or unassigned revenue",RESTRICTED:"完整来源或复核权限不足|Full source or review access required",
 NO_REVENUE:"无正式收入依据|No recognized revenue evidence",CROSSING:"成本跨越期间边界，未拆分|Costs cross period boundaries. No proration applied",BALANCE:"存在未分配余额|Unallocated balance",
 PENDING:"尚有待核实或未计价事项|Pending or unpriced items",COST_REVIEW:"需要本人当前有效的非佣金成本复核|Your current non-commission cost review is required",COMMISSION:"佣金主体或产品归属待核实|Commission scope unresolved",POLICY:"未获主体核验授权|Entity mandate unavailable",REVIEW:"需要核验收入及佣金覆盖|Verify revenue and commission coverage",UNAVAILABLE:"部分来源不可用，请刷新重试|A source failed. Refresh to retry",
 PROPOSE:"提议归属|Propose attribution",APPROVE:"批准归属|Approve attribution",REJECT:"拒绝提案|Reject proposal",SAVE:"确认分析范围|Confirm scope",
 ORIGINAL:"原始确认|Original",REVERSAL:"冲回|Reversal",ADJUSTMENT:"调整|Adjustment",REPLACEMENT:"替代|Replacement",EARNED:"应计|Earned",PAYMENT:"付款|Payment",REFUND:"退款|Refund",ENROLLMENT_ACTIVE:"正式参与|Active enrollment",ENROLLMENT_COMPLETED:"完成参与|Completed enrollment",
 POSTED:"已确认|Confirmed",REVERSED:"已冲销|Reversed",REVERSING:"待冲销|Reversal pending",ALLOCATING:"待分配|Allocation pending",HOUR:"小时|Hours",SESSION:"次|Sessions",DAY:"天|Days",PIECE:"件|Pieces",PERSON_VISIT:"人次|Visits"
};
const tabs=["overview","compare","unit","trend","coverage"],sources=["revenue","costs","channels","usage"];
const keys=["revenue","cost","commission","difference","contribution","rate"];
type Option={id:string;label:string};
function useCopy(){
 const {locale,t}=useI18n(),zh=locale==="zh-CN";
 const tr=(cn:string,en:string)=>zh?cn:en;
 return {t,tr,l:(v:Row[string]|undefined)=>terms[String(v)]?.split("|")[zh?0:1]??String(v??"—")};
}
function value(x:Row[string]){
 return typeof x==="string"?x.replace(/^-?\d+/,s=>s.replace(/\B(?=(\d{3})+(?!\d))/g,",")):"—";
}

function Selector({title,values,select,product}:{title:string;values:Option[];select:(v:Option[])=>void;product?:string}){
 const {tr}=useCopy();
 const [q,search]=useState(""),[page,turn]=useState(1);
 const [result,set]=useState<{key:string;options:Option[];more:boolean}>();
 const key=endpoint+"?picker="+(product?"cohort&products="+product:"product")+"&page="+page+"&q="+encodeURIComponent(q);
 useEffect(()=>{
  const c=new AbortController();
  apiFetch<{options:Option[];more:boolean}>(key,{signal:c.signal,cache:"no-store"}).then(r=>set({...r,key})).catch(()=>{if(!c.signal.aborted)set({key:"error",options:[],more:false});});
  return ()=>c.abort();
 },[key]);
 const items=result?.key===key?result.options.filter(o=>!values.some(x=>x.id===o.id)):[];
 return <div className={styles.select}>
 {values.length<4&&<SearchableSelect key={values.length} label={title} value="" options={items.map(x=>({value:x.id,label:x.label}))}
 loading={result?.key!==key&&result?.key!=="error"} onSearch={s=>{search(s);turn(1);}}
 onChange={s=>{const o=items.find(x=>x.id===s);if(o){select([...values,o]);search("");turn(1);}}}
 resultsFooter={<div className={css.row}>{page>1&&<button type="button" onClick={()=>turn(page-1)}>←</button>}{result?.more&&<button type="button" onClick={()=>turn(page+1)}>→</button>}</div>}/>}
 {result?.key==="error"&&<small role="alert">{tr("选项读取失败","Failed to load options")}</small>}
 {values.map(o=><button className={styles.chip} key={o.id} type="button" onClick={()=>select(values.filter(x=>x.id!==o.id))}>{o.label} ×</button>)}
 </div>;
}
function Filters({data,params}:{data:EconomicsData;params:URLSearchParams}){
 const {tr}=useCopy();
 const [entity,set]=useState(params.get("entity")??""),[products,choose]=useState(data.products),[cohorts,pick]=useState(data.cohorts);
 const currencies=data.entities.find(p=>p.entity===entity)?.currencies;
 return <form className={"surface "+css.filters+" "+styles.filters} action={root}>
 <input type="hidden" name="view" value={params.get("view")||"overview"}/>
 <input type="hidden" name="products" value={products.map(p=>p.id).join(",")}/>
 {!!cohorts.length&&<input type="hidden" name="cohorts" value={cohorts.map(p=>p.id).join(",")}/>}
 <label className="field"><span>{tr("报告主体","Reporting entity")}</span><select name="entity" required value={entity} onChange={e=>set(e.target.value)}>
 <option value="">—</option>{data.entities.map(p=><option value={p.entity} key={p.entity}>{p.name}</option>)}</select></label>
 <label className="field"><span>{tr("币种","Currency")}</span><select key={entity} required name="currency" defaultValue={params.get("currency")??""}>
 <option value="">—</option>{currencies?.map(c=><option key={c}>{c}</option>)}</select></label>
 <label className="field"><span>{tr("起始日期","Start date")}</span><DateInput name="from" required defaultValue={params.get("from")??""}/></label>
 <label className="field"><span>{tr("结束日期","End date")}</span><DateInput name="to" required defaultValue={params.get("to")??""}/></label>
 <Selector title={tr("产品（最多四项）","Products (up to four)")} values={products} select={p=>{choose(p);pick([]);}}/>
 {products.length===1&&<Selector title={tr("批次（可选）","Cohorts (optional)")} product={products[0].id} values={cohorts} select={pick}/>}
 <div className={css.actions}><button className="primary-button" disabled={!products.length}>{tr("分析","Analyze")}</button><a className="secondary-button" href={root}>{tr("重置","Reset")}</a></div>
 </form>;
}

function Decision({item,entity,currency}:{item:Row;entity:string;currency:string}){
 const {tr,l}=useCopy(),review=Boolean(item.stamp);
 const [message,show]=useState(""),[pending,lock]=useState(false);
 const last=useRef({key:"",body:""});
 async function submit(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(pending)return;
  const op=(e.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
  const body=JSON.stringify({entity,op,...Object.fromEntries(new FormData(e.currentTarget)),...review?
   {product:item.pid,cohort:item.cid??undefined,from:item.lo,to:item.hi,currency,costReview:item.cost_review,stamp:item.stamp,coverage:item.coverage}:
   {accrual:item.id,revision:item.revision}});
  if(body!==last.current.body)last.current={key:crypto.randomUUID(),body};
  lock(true);show("");
  try{
   await apiFetch(endpoint,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...JSON.parse(body),requestKey:last.current.key})});
   show(tr("已保存，正在更新…","Saved. Refreshing…"));location.reload();
  }catch(error){
   lock(false);show(error instanceof ApiClientError&&[400,403,409].includes(error.status)?
    tr("依据、权限或版本已变化，请刷新核对。","Verify evidence, authority and revision before retrying."):
    tr("结果未确定。请按原内容重试或刷新核对。","Result uncertain. Retry unchanged or refresh to verify."));
  }
 }
 return <form onSubmit={submit} className={styles.form}>
 <strong>{review?(item.coverage==="ALL_EARNED"?tr("核实全部相关应计及冲回","Verify all relevant accruals and reversals"):tr("确认本范围无适用佣金","Confirm no applicable commission")):tr("仅核验原应计的管理报告主体","Verify the reporting entity of the original accrual only")}</strong>
 <label className="field"><span>{review?tr("收入归属与佣金覆盖依据","Revenue attribution and commission coverage"):tr("归属依据及变更理由","Basis and reason for change")}</span><input required pattern=".*\S.*" maxLength={500} name="basis"/></label>
 {review&&<label className="field"><span>{tr("排除事项、理由及限制","Exclusions, reasons and limitations")}</span><input required maxLength={500} name="exclusions"/></label>}
 <small>{tr("只记录获授权的非个人核验依据。","Only authorized non-personal evidence.")}</small>
 <div className={css.row}>{(review?["REVIEW"]:item.proposal?["PROPOSE"]:["APPROVE","REJECT"]).map(k=><button key={k} className={k==="REJECT"?"secondary-button":"primary-button"} value={k} disabled={pending}>{l(review?"SAVE":k)}</button>)}</div>
 {message&&<small role="status">{message}</small>}</form>;
}

function Analysis({data,params}:{data:EconomicsData;params:URLSearchParams}){
 const {tr,l,t}=useCopy(),report=data.report;
 const entity=params.get("entity")??"",currency=params.get("currency")??"",page=Number(params.get("page")||1);
 const view=tabs.find(x=>x===params.get("view"))??tabs[0],src=params.get("source")||sources[0];
 function href(tab:string,source?:string,n=1){
  const q=new URLSearchParams(params);q.set("view",tab);q.delete("source");q.delete("page");
  if(source)q.set("source",source);
  if(n>1)q.set("page",String(n));
  return root+"?"+q;
 }
 if(!report)return <section className={"surface "+css.empty}>
 <h2>{tr("选择分析范围","Select an analysis scope")}</h2>
 {tr("指定一个主体、一种币种和不超过 366 天的期间。可比较四个产品，或同一产品的四个批次。","Select one entity, one currency and up to 366 days. Compare up to four products or four cohorts of one product.")}</section>;
 const rows=report.rows.filter(r=>r.n===0),prev=report.rows.find(r=>r.n===1);
 const scope=data.entities.find(x=>x.entity===entity)!;
 const costLink=(r:Row)=>"/product-costs?entity="+entity+"&product="+r.pid+(r.cid?"&cohort="+r.cid:"")+"&from="+r.lo+"&to="+r.hi+"&currency="+currency;
 function show(r:Row,k:string){
  if(r[k]!=null)return value(r[k])+(k==="rate"?"%":"");
  if(r.gate==="UNAVAILABLE")return tr("不可用","Unavailable");
  if(k==="rate"&&r.contribution!=null)return tr("收入非正","Non-positive revenue");
  if(["cost","confirmed","unallocated","actual","hourly","denominator","numerator"].includes(k)&&!r.can_cost||k==="revenue"&&!r.can_revenue||["commission","unresolved","channel_net"].includes(k)&&!r.channel_access)return tr("受限","Restricted");
  if(["commission","unresolved"].includes(k)&&r.incomplete)return tr("未核实","Unverified");
  if(["rate","contribution"].includes(k))return tr("不可计算","Not eligible");
  return tr("依据不足","Insufficient evidence");
 }
 return <>
 <div className={css.row}><strong>{scope.name} · {currency}</strong><span>{params.get("from")} — {params.get("to")}</span>
 <small>{tr("观察时间","Observed")} · {new Date(report.observed).toISOString().slice(0,19).replace("T"," ")} UTC</small></div>
 <nav className={css.tabs}>{tabs.map(k=><a key={k} href={href(k)} aria-current={view===k?"page":undefined}>{l(k)}</a>)}</nav>
 {rows.some(r=>r.gate==="UNAVAILABLE")&&<div role="alert">{l("UNAVAILABLE")} <button className="secondary-button" onClick={()=>location.reload()}>{tr("重试","Retry")}</button></div>}
 {view==="compare"&&<section className={"surface "+css.panel}>
 <h2>{l(view)} · {currency}</h2>
 <div className={styles.table}><table><thead><tr><th>{tr("范围","Scope")}</th>{keys.map(k=><th key={k}>{l(k)}</th>)}</tr></thead>
 <tbody>{rows.map(r=><tr key={String(r.cid||r.pid)}><th>{r.label}<small>{l(r.gate)}</small></th>{keys.map(k=><td key={k}>{show(r,k)}</td>)}</tr>)}
 {rows.length>1&&<tr><th>{tr("所选范围合计","Selection total")}</th>{keys.map(k=><td key={k}>{value(report.total[k])}</td>)}</tr>}</tbody></table></div>
 <small>{tr("合计按完整选择范围计算，任一成员缺少对应依据时不显示该项合计。","Totals require the relevant evidence for every selected member.")}</small>
 </section>}
 {view==="trend"&&<section className={"surface "+css.panel}>
 <h2>{tr("等长相邻期间","Equal-length adjacent periods")} · {currency}</h2>
 <p>{tr("基于当前有效事实重新计算。基期非正时仅显示可比绝对变化。","Recomputed from currently effective facts. Only comparable absolute changes are shown for non-positive bases.")}</p>
 <div className={styles.table}><table><thead><tr><th>{tr("指标","Metric")}</th><th>{prev?.lo} — {prev?.hi}</th><th>{tr("本期","Selected")}</th><th>{tr("变化","Change")}</th><th>%</th></tr></thead>
 {rows.map(r=><tbody key={String(r.cid||r.pid)}><tr><th colSpan={5}>{r.label} · {l(report.rows.find(x=>x.n===1&&r.pid===x.pid&&r.cid===x.cid)?.gate)} → {l(r.gate)}</th></tr>
 {report.changes.filter(x=>r.pid===x.pid&&r.cid===x.cid).map(x=><tr key={String(x.metric)}><th>{l(x.metric)}</th><td>{value(x.previous)}</td><td>{value(x.present)}</td><td>{x.delta==null?tr("不可比较","Not comparable"):value(x.delta)}</td><td>{value(x.percent)}</td></tr>)}</tbody>)}</table></div>
 {prev&&<a href={root+"?"+new URLSearchParams({...Object.fromEntries(params),from:String(prev.lo),to:String(prev.hi),view:"coverage",page:"1"})}>{tr("查看上期依据","Review previous period")}</a>}
 </section>}
 {["overview","coverage","unit"].includes(view)&&rows.map(r=><section className={"surface "+css.panel+" "+(view==="unit"?styles.units:styles.metrics)} key={String(r.pid)+r.cid}>
 <div className={css.row}><h2>{r.label}</h2><span className={css.tag}>{l(r.gate)}</span></div>
 {view==="overview"&&<>
 <MetricStrip label={l(view)} items={keys.map(k=>({id:k,label:l(k),value:show(r,k),currency:k!=="rate"&&r[k]!=null?currency:undefined,mode:"PERIOD",asOf:String(r.hi)}))}/>
 <small>{tr("已知差额仅扣除已归属的非佣金成本。指定范围管理贡献还扣除已核验佣金，属于管理分析，不代表会计净利润。","The known difference deducts attributed non-commission costs only. Scoped management contribution also deducts verified commission. It is a management measure, not accounting profit.")}</small>
 <a href={href("coverage")}>{tr("核对来源和计算条件","Check evidence and eligibility")} →</a></>}
 {view==="unit"&&<>
 <MetricStrip label={l(view)} items={[["actual",tr("已核验小时","Verified hours")],["denominator",tr("已计价小时","Priced hours")],["numerator",tr("对应成本","Matching cost")],["hourly",l("hourly")]].map(([k,label])=>({id:k,label,value:show(r,k),unit:r[k]==null?undefined:k==="hourly"?currency+"/h":k==="numerator"?currency:"h",mode:"PERIOD",asOf:String(r.hi)}))}/>
 <p>{tr("对应成本 ÷ 同范围已核验并按成本率正式计价的实际小时。","Matching confirmed cost ÷ verified hours priced at evidenced rates in this scope.")} {r.unpriced&&<strong>{tr("存在未纳入计价的小时。","Some hours are excluded from pricing.")}</strong>}</p>
 <small>{tr("单位收入与单位贡献不可比较。报名、实际入学、完成参与和独立学生均不能证明收入与成本属于同一人群。","Unit revenue and contribution are not comparable. Registrations, matriculations, completions and distinct students do not establish a common revenue and cost population.")}</small>
 <a href={href("coverage","usage")}>{l("usage")} →</a></>}
 {view==="coverage"&&<>
 <p>{tr("管理口径 1 · 已确认收入 − 全部已复核归属非佣金成本 − 已核实归属佣金净额。贡献率仅在收入大于零时计算。","Management basis 1 · Recognized revenue − reviewed non-commission costs − verified net commission. The rate requires positive revenue.")}</p>
 <div className={styles.evidence}>
 <div><small>{tr("非佣金成本复核","Non-commission review")}</small><strong>{!r.can_cost?tr("受限","Restricted"):r.valid?tr("指定范围有效","Scope verified"):tr("缺少有效复核","Review required")}</strong>
 {r.can_cost&&<a href={r.cost_review?"/product-costs?focus="+r.cost_review:costLink(r)+"&view=REVIEW"}>{tr("查看成本依据","Cost evidence")}</a>}</div>
 <div><small>{tr("主体本期已确认成本（含未分配）","Entity costs including unallocated")}</small><strong>{show(r,"confirmed")} {currency}</strong></div>
 <div><small>{tr("主体本期未分配成本","Entity unallocated balance")}</small><strong>{show(r,"unallocated")} {currency}</strong></div>
 <div><small>{tr("跨主体应计净额 · 仅供核对","All-entity accruals · reconciliation only")}</small><strong>{show(r,"channel_net")} {currency}</strong></div>
 <div><small>{tr("待归属主体 · 未计入","Unassigned entity · excluded")}</small><strong>{show(r,"unresolved")} {currency}</strong></div>
 </div>
 {r.recorded&&<p>{r.recorded} · {r.basis} · {r.exclusions}</p>}
 {r.gate==="REVIEW"&&r.stamp&&<Decision entity={entity} currency={currency} item={r}/>}</>}
 <div className={css.row}>
 <a href={"/products?focus="+r.pid}>{t("nav.products")}</a>
 {r.can_cost&&<a href={costLink(r)}>{t("ia.productCosts")}</a>}
 {r.can_revenue&&<a href={"/finance/revenue?tab=history&entity="+entity}>{l("revenue")}</a>}
 {r.channel_access&&<a href={href("coverage","channels")}>{l("channels")}</a>}
 </div>
 </section>)}
 {view==="coverage"&&<section className={"surface "+css.panel}>
 <nav className={css.tabs}>{sources.map(k=><a href={href(view,k)} aria-current={src===k?"page":undefined} key={k}>{l(k)}</a>)}</nav>
 {src==="channels"&&<p>{tr("核对所选产品或批次在工作区内的全部相关应计。冲回沿用原归属，结算不增加成本。","Reconcile all relevant workspace accruals for this selection. Reversals inherit the original attribution. Settlement adds no cost.")} <a href="/commissions">{tr("渠道台账","Commission ledger")}</a></p>}
 {!report.items.length&&<div className={css.empty}>{tr("当前范围没有可展示的来源明细。","No source detail available for this scope.")}</div>}
 {report.items.map((x,i)=><article key={String(x.id)+i} className={styles.source}>
 <div className={css.row}><span>{x.day}</span><strong>{l(x.label)}</strong><span>{l(x.kind)}</span>
 {x.quantity!=null&&<span>{x.quantity}</span>}
 <strong className={styles.amount}>{value(x.amount)} {x.amount!=null&&currency}</strong></div>
 <div className={css.row}>
 {src==="revenue"&&<><a href={"/finance/revenue?tab=history&entity="+entity+"&contract="+x.contract_id}>{tr("收入确认记录","Revenue history")}</a>
 <a href={"/contracts?focus="+x.contract_id}>{tr("原合同","Contract")}</a></>}
 {["costs","usage"].includes(src)&&<a href={"/product-costs?focus="+x.id}>{tr("查看来源","View source")}</a>}
 {x.priced&&<a href={"/product-costs?focus="+x.priced}>{l("costs")}</a>}
 {x.enrollment_id&&<a href={"/enrollments?focus="+x.enrollment_id}>{tr("项目参与","Enrollment")}</a>}
 {src==="channels"&&<><a href={"/commissions?view=accruals&organization="+x.organization_id}>{tr("原机构应计明细","Organization accruals")}</a><span className={css.tag}>{x.assigned?tr("已归属本主体","Assigned here"):x.assigned===false?tr("归属其他主体","Another entity"):tr("未归属","Unassigned")}</span>
 {x.decision==="PROPOSE"&&<span>{x.proposed?tr("本主体待审","Pending here"):tr("另一主体待审","Pending elsewhere")}</span>}
 <span>{x.basis}</span></>}</div>
 {typeof x.history==="string"&&<details><summary>{tr("近期决定（最多五次）","Recent decisions (up to five)")}</summary>{x.history.split("\n").map(line=><p key={line}>{line.split(" · ").map(part=>l(part)).join(" · ")}</p>)}</details>}
 {(x.proposal||x.decision_allowed)&&<Decision entity={entity} currency={currency} item={x}/>}
 </article>)}
 <div className={css.footer}>{page>1&&<a href={href(view,src,page-1)}>← {tr("上一页","Previous")}</a>} {report.more&&<a href={href(view,src,page+1)}>{tr("下一页","Next")} →</a>}</div>
 </section>}
 </>;
}

function Workspace({query}:{query:string}){
 const {tr,t}=useCopy(),params=new URLSearchParams(query);
 const [data,set]=useState<EconomicsData>(),[failure,fail]=useState<ApiClientError>();
 useEffect(()=>{
  const c=new AbortController(),p=new URLSearchParams(query);
  p.delete("view");
  apiFetch<EconomicsData>(endpoint+"?"+p,{cache:"no-store",signal:c.signal}).then(set)
   .catch(e=>{if(!c.signal.aborted)fail(e instanceof ApiClientError?e:new ApiClientError("ECON_UNAVAILABLE",500));});
  return ()=>c.abort();
 },[query]);
 return <div className={"page-stack "+css.workspace}>
 <PageHeader title={t("ia.productEconomics")} description={tr("按报告主体核对收入、管理成本和佣金。","Reconcile revenue, management costs and commission by reporting entity.")}/>
 {data?<><Filters data={data} params={params}/><Analysis data={data} params={params}/></>:failure?.status===403?<FinanceGuidance failure={failure} root={root}/>:failure?
 <section className={"surface "+css.panel} role="alert">{tr("请核对主体、币种和日期范围，或重新读取。","Check the entity, currency and dates or retry.")}
 <div className={css.row}><a className="secondary-button" href={root}>{tr("重置","Reset")}</a><button className="secondary-button" onClick={()=>location.reload()}>{tr("重试","Retry")}</button></div></section>:<div role="status">{t("common.loading")}</div>}
 </div>;
}
export function EconomicsWorkspace(){
 const query=useSearchParams().toString();
 return <Workspace key={query} query={query}/>;
}
