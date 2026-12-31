"use client";
import {useCapability} from "./app-user-context";
import {useEffect,useRef,useState,type FormEvent} from "react";
import {useSearchParams} from "next/navigation";
import {apiFetch,ApiClientError} from "@/lib/api-client";
import {statuses,checks,resources,results,states,type Item,type Operations,type Plan,type Option} from "@/lib/product-operations";
import {useI18n} from "./i18n-provider";
import {PageHeader} from "./workspace-heading";
import {SearchableSelect} from "./ui";
import {DateInput} from "./date-input";
import css from "./research.module.css";

const endpoint="/api/product-operations",root="/product-operations";
const labels:Record<string,string>={
 overview:"运营概览|Overview",plans:"运营计划|Operating Plans",capacity:"招生与容量|Recruitment & Capacity",checks:"交付准备|Delivery Readiness",resources:"资源协调|Resource Coordination",history:"复盘与历史|Review & History",
 product:"产品|Product",cohort:"项目批次|Cohort",spec:"服务定义|Specification",task:"正式任务|CRM Task",title:"名称|Name",starts:"计划开始|Start",ends:"计划结束|End",reviewDate:"复核日期|Review date",goal:"运营目标|Objective",recruitment:"招生安排|Recruitment",requirements:"准备要求|Readiness requirements",risks:"风险与限制|Risks & limits",
 create:"新建计划|New plan",edit:"编辑草稿|Edit draft",revise:"创建修订草稿|Draft revision",switch:"替代旧版|Replace predecessor",responsible:"条目责任人|Item owner",workflow:"引用流程|Link workflow",template:"已启用模板|Active template",instance:"已有流程实例|Existing workflow",improvement:"改进方案版本|Improvement version",replace:"已修订|Replaced",submit:"提交审核|Submit",approve:"批准计划|Approve",return:"退回|Return",cancel:"取消计划|Cancel plan",start:"启动运营|Start operations",review:"提交复盘|Record review",close:"运营结案|Close plan",verify:"核验|Verify",link:"关联任务|Link task",add:"新增条目|Add item",
 DRAFT:"草稿|Draft",IN_REVIEW:"待审核|In review",PREPARING:"已批准 · 准备中|Approved · Preparing",IN_OPERATION:"运营中|In operation",UNDER_REVIEW:"已复盘 · 待结案|Reviewed · Awaiting closure",CLOSED:"已结案|Closed",CANCELLED:"已取消|Cancelled",PUBLISHED:"正式版|Published",SUPERSEDED:"历史版|Superseded",RETIRED:"已退役|Retired",
 COMMERCIAL:"招生与商业|Recruitment",SERVICE:"服务交付|Delivery",PARTNER:"外部合作|Partner",QUALITY:"质量与合规|Quality & compliance",STAFFING:"人员准备|Staff readiness",
 PEOPLE:"人员角色|Personnel",EXPERTISE:"专业能力|Expertise",LABOR:"人工服务时长|Labor time",EXTERNAL:"外部服务|External service",ROOM:"场所|Venue",EQUIPMENT:"设备与工具|Equipment",OTHER:"其他|Other",
 MET:"达到预期|Met",PARTIAL:"部分达到|Partially met",MISSED:"未达到|Missed",INSUFFICIENT:"证据不足|Insufficient evidence",UNKNOWN:"无法判断|Unknown",
 PENDING:"待准备|Pending",PASS:"已确认|Confirmed",CONDITIONAL:"有条件通过|Conditional",BLOCKED:"阻断|Blocked",NA:"不适用|Not applicable",DONE:"任务已完成|Task done",
 actual:"实际结果|Actual outcome",basis:"依据与期间口径|Source and period",variance:"计划差异|Variance",issues:"准备、资源限制及问题|Readiness, constraints & issues",followUp:"后续行动|Follow-up",nextReview:"下次复核|Next review",
 required:"必需|Required",due:"计划完成日|Due",requirement:"要求及限制|Requirements & limits",unit:"计量单位|Unit",quantity:"计划量|Planned",confirmed:"已确认总量|Confirmed total",gap:"缺口|Gap",reason:"操作理由、依据及例外|Reason, evidence & limits",category:"类别|Category",section:"定义分项|Section",state:"结论|Conclusion",status:"状态|Status",q:"搜索计划|Search plans",
 OPS_VERSION:"请核对当前正式版及批次参考版本，必要时修订计划。|Check the release and cohort version. Revise if needed.",
 OPS_BLOCKED:"仍有必需项未确认，不能启动。|Confirm all required items before launch.",
 OPS_DENIED:"权限不足或记录不可用。|Access denied or unavailable.",OPS_CONFLICT:"版本冲突、重复或范围无效，请刷新核对。|Conflict, duplicate or invalid scope. Refresh to check.",
 OPS_LOCKED:"状态不允许此操作。|Action unavailable.",OPS_INVALID:"请核对输入、日期及数量（最多两位小数）。|Check dates and quantities (up to two decimals).",
 OPS_INCOMPLETE:"请补齐期间、目标、复核日、准备要求及必需项。|Complete dates, objective, review date, requirements and a mandatory check."
};
function useText(){
 const {locale}=useI18n();
 const zh=locale==="zh-CN";
 const tr=(cn:string,en:string)=>zh?cn:en;
 return {zh,tr,l:(key?:string)=>key?labels[key]?.split("|")[zh?0:1]??key:"—"};
}
function Picker({name,product,cohort,onPick,required=false}:{name:string;product?:string;cohort?:string;onPick:(v?:Option)=>void;required?:boolean}){
 const {l,zh,tr}=useText();
 const [value,set]=useState<Option>(),[q,search]=useState(""),[page,turn]=useState(1);
 const [loaded,mark]=useState("");
 const [rows,load]=useState<Option[]>([]),[more,next]=useState(false),[error,fail]=useState(false);
 useEffect(()=>{
  const controller=new AbortController();
  const timer=setTimeout(()=>{
   apiFetch<{items:Option[];more:boolean}>(endpoint+"?"+new URLSearchParams({picker:name,...cohort?{cohort}:{},q,page:String(page),...product?{product}:{}}),{signal:controller.signal})
    .then(r=>{mark(q+":"+page);load(r.items);next(r.more);fail(false);}).catch(()=>{if(!controller.signal.aborted)fail(true);});
  },200);
  return ()=>{clearTimeout(timer);controller.abort();};
 },[q,page,product,name,cohort]);
 const text=(o:Option)=>zh?o.zh:o.en;
 return <div><SearchableSelect label={l(name)} required={required} loading={!error&&loaded!==q+":"+page} options={(loaded===q+":"+page&&!error?rows:[]).map(o=>({label:text(o),value:o.id}))}
 value={value?.id} valueLabel={value&&text(value)} onSearch={v=>{search(v);turn(1);}}
 onChange={v=>{const o=rows.find(x=>x.id===v);set(o);onPick(o);}}
 resultsFooter={<div className={css.row}>{page>1&&<button type="button" onClick={()=>turn(page-1)}>←</button>}{more&&<button type="button" onClick={()=>turn(page+1)}>→</button>}</div>}/>
 {value&&!required&&<button type="button" className="secondary-button" onClick={()=>{set(undefined);onPick(undefined);}}>{tr("清除","Clear")}</button>}
 {error&&<small role="alert">{tr("读取失败","Unable to load")}</small>}</div>;
}
const panel="surface "+css.panel;
function Metrics({plan}:{plan:Plan}){
 const {tr}=useText(),[m,set]=useState<Operations["metrics"]>(),[error,fail]=useState(false);
 useEffect(()=>{
  const c=new AbortController();
  apiFetch<NonNullable<Operations["metrics"]>>(endpoint+"?observe="+plan.id,{signal:c.signal,cache:"no-store"}).then(set).catch(()=>{if(!c.signal.aborted)fail(true);});
  return ()=>c.abort();
 },[plan.id]);
 if(!m)return <p role="status">{error?tr("数据受限或不可用","Restricted or unavailable"):tr("加载中…","Loading…")}</p>;
 const total=m.active+m.completed;
 const long=plan.starts&&plan.ends&&Date.parse(plan.ends)-Date.parse(plan.starts)>730*86400000;
 return <section className={panel}><h2>{tr("当前可见报名 · 实时读取","Visible enrollments · Live")}</h2>
 <small>{m.observed} · {m.zone} · {tr("当前状态不代表历史结果","Current status is not a historical observation")}</small>
 <div className={css.stats}>
 <div>{tr("期间新增报名","Created in period")}<strong>{m.created??"—"}</strong></div>
 <div>{tr("期间确认入学记录","Confirmed entries in period")}<strong>{m.entered??"—"}</strong></div>
 <div>{tr("当前在读 / 已完成","Active / Completed")}<strong>{m.active} / {m.completed}</strong></div>
 {plan.cohort_id&&<><div>{tr("在读 + 完成 / 目标","Active + completed / target")}<strong>{total} / {m.target??"—"}</strong>
 {m.target!=null&&<small>{tr("距目标","Target less total")} {m.target-total}</small>}</div>
 <div>{tr("当前在读 / 容量","Active / capacity")}<strong>{m.active} / {m.capacity??"—"}</strong>
 {m.capacity!=null&&m.active>m.capacity&&<b>{tr("超过容量","Over capacity")}</b>}</div></>}</div>
 <small>{tr("期间按报名创建日及确认入学日统计。按记录计，非独立学生。","By creation or confirmed matriculation date. Records, not distinct students.")}</small>
 {plan.cohort_id&&<p>{m.status} · {tr("招生截止","Deadline")} {m.deadline??"—"} {m.near&&tr("七日内截止","Due within seven days")}</p>}
 {long&&<small>{tr("超过经营分析期间上限，进入后请另选区间。","Period too long for analytics. Select a shorter interval there.")}</small>}
 <a href={"/products?view=performance&products="+plan.product_id+(plan.cohort_id?"&cohorts="+plan.cohort_id+"&group=cohort":"")+(!long&&plan.starts&&plan.ends?"&from="+plan.starts+"&to="+plan.ends:"")}>{tr("产品经营分析与明细","Product Intelligence & drill-down")}</a></section>;
}
function Editor({op,p,item,resource,data,back}:{op:string;p?:Plan;item?:Item;resource:boolean;data:Operations;back:()=>void}){
 const {tr,l}=useText(),[product,pick]=useState<Option>(),[cohort,choose]=useState<Option>(),[spec,select]=useState<Option>(),[task,link]=useState<Option>();
 const [busy,wait]=useState(false),[error,fail]=useState(""),last=useRef({body:"",key:"",sending:false});
 const manager=useCapability("catalog.manage");
 const [ref,setRef]=useState<Option>(),[flow,setFlow]=useState("template");
 const prod=p?.product_id||product?.id;
 function field(key:string,value?:string,required=false,date=false){
  return <label className="field" key={key}><span>{l(key==="review"?"reviewDate":key)}{required&&<span className="required-indicator" aria-hidden="true"> *</span>}</span>
  {date?<DateInput name={key} defaultValue={value??""} required={required}/>:<input name={key} required={required} maxLength={key==="title"?120:key==="unit"?32:600} defaultValue={value??""} inputMode={["confirmed","quantity"].includes(key)?"decimal":undefined}/>}</label>;
 }
 const options=(key:string,list:readonly string[])=><label className="field"><span>{l(key)}</span><select name={key} required defaultValue=""><option value="">—</option>{list.map(k=><option key={k} value={k}>{l(k)}</option>)}</select></label>;
 async function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(last.current.sending)return;
  const form=new FormData(e.currentTarget);
  const body=JSON.stringify({op,...p?{id:p.id,revision:p.revision}:{},...op==="create"?{product:prod}:{},
   ...["create","revise"].includes(op)?{cohort:p?.cohort_id??cohort?.id,spec:spec?.id}:{},
   ...op==="switch"?{priorRevision:p?.prior_revision}:{},
   ...op==="workflow"?{[flow]:ref?.id}:{},...op==="review"?{improvement:ref?.id}:{},
   ...op==="add"?{responsible:ref?.id,required:form.has("mandatory")}:{},item:item?.id,task:task?.id,
   ...Object.fromEntries([...form.entries()].filter(([k,v])=>k!=="mandatory"&&String(v).trim()))});
  if(last.current.body!==body)last.current={body,key:crypto.randomUUID(),sending:false};
  last.current.sending=true;wait(true);fail("");
  try{
   const r=await apiFetch<{id:string}>(endpoint,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...JSON.parse(body),requestKey:last.current.key})});
   // A full navigation also refreshes an unchanged detail URL after a receipt.
   const destination=root+"?focus="+r.id+"&view="+(op==="review"||op==="close"?"history":op==="add"||op==="verify"?resource?"resources":"checks":"plans");
   window.location.href=destination;
  }catch(e){
   const code=e instanceof ApiClientError?e.code:"";
   fail(labels[code]?l(code):tr("结果未知，请保持内容不变重试。","Outcome unknown. Retry unchanged."));
   last.current.sending=false;wait(false);
  }
 }
 return <form className={panel} onSubmit={save}><h2>{l(op)} {item?.title}</h2>
 {op==="revise"&&<p role="alert">{tr("正式旧版保持有效，草稿将被替换。请重选定义，重编条目并独立审批。","Live plans remain in effect. Drafts are replaced. Reselect a release, rebuild checks and obtain approval.")}</p>}
 <div className={css.grid}>
 {op==="create"&&<Picker name="product" required onPick={x=>{pick(x);choose(undefined);select(undefined);}}/>}
 {op==="create"&&prod&&<Picker key={"cohort"+prod} name="cohort" product={prod} onPick={choose}/>}
 {["create","revise"].includes(op)&&prod&&<Picker key={"spec"+prod} name="spec" product={prod} onPick={select}/>}
 {["create","edit","revise"].includes(op)&&<>
 {field("title",p?.title,true)}{field("starts",p?.starts,false,true)}{field("ends",p?.ends,false,true)}{field("review",p?.review_on,false,true)}
 {field("goal",p?.goal)}{field("recruitment",p?.recruitment)}{field("requirements",p?.requirements)}{field("risks",p?.risks)}</>}
 {op==="link"&&<Picker name="task" product={prod} required onPick={link}/>}
 {op==="workflow"&&<><label className="field"><span>{l("workflow")}</span><select value={flow} onChange={e=>{setFlow(e.target.value);setRef(undefined);}}>{["template","instance"].map(k=><option value={k} key={k}>{l(k)}</option>)}</select></label>
 <Picker key={flow} name={flow} product={prod} cohort={p?.cohort_id} required onPick={setRef}/></>}
 {op==="switch"&&<p>{tr("终止旧版并启用新版准备阶段。既有执行、核验和成本保留在旧版。","End the predecessor and begin preparation. Execution, checks and costs remain on the previous plan.")}</p>}
 {op==="add"&&<>
 {manager&&<Picker name="responsible" product={prod} onPick={setRef}/>}
 {field("title","",true)}{options("category",resource?resources:checks)}
 <label className="field"><span>{l("section")}</span><select name="section"><option value="">—</option>{data.sections.map(s=><option key={s.id} value={s.id}>{s.title} {s.resources}</option>)}</select></label>
 {field("requirement","",true)}{field("due","",false,true)}
 {resource?<>{field("quantity")}{field("unit","",true)}</>:<label><input name="mandatory" type="checkbox"/> {l("required")}</label>}</>}
 {op==="verify"&&(resource?field("confirmed","",true):options("state",states))}
 {op==="review"&&<>{manager&&<Picker name="improvement" product={prod} onPick={setRef}/>}{options("state",results)}{["actual","basis","variance","issues","followUp"].map(k=>field(k,"",true))}{field("nextReview","",false,true)}</>}
 {field("reason","",true)}</div>
 {op==="create"&&<small>{tr("不选批次即产品级。未选定义仅能起草。","Leave cohort blank for product scope. Without a release only drafting is possible.")} {cohort?.assigned&&" · "+l("cohort")+" V"+cohort.assigned}</small>}
 <small>{tr("仅记录独立非个人业务内容，不含研究材料、个人资料或受限指标。","Use independent non-personal facts only. Exclude research, personal data and restricted metrics.")}</small>
 {error&&<p role="alert">{error}</p>}<div className={css.row}><button className="primary-button" disabled={busy}>{busy?tr("保存中","Saving"):tr("确认保存","Confirm save")}</button>
 <button type="button" className="secondary-button" onClick={back} disabled={busy}>{tr("返回","Back")}</button></div></form>;
}
function Workspace({query}:{query:string}){
 const scoped=!useCapability("catalog.manage");
 const canCost=useCapability("revenue.configuration.view");const params=new URLSearchParams(query),focus=params.get("focus"),page=Number(params.get("page")||1);
 const {tr,l}=useText(),{t}=useI18n();
 const [data,set]=useState<Operations>(),[error,fail]=useState(""),[op,act]=useState(""),[item,choose]=useState<Item>();
 const [attempt,retry]=useState(0);
 const [product,pick]=useState<Option>(),[cohort,select]=useState<Option>();
 const request=new URLSearchParams(params);request.delete("view");
 const view=params.get("view")||(focus?"plans":"overview");
 if(view==="overview"&&!focus)request.set("overview","1");
 const url=request.toString();
 useEffect(()=>{
  const c=new AbortController();
  apiFetch<Operations>(endpoint+"?"+url,{signal:c.signal,cache:"no-store"}).then(set).catch(e=>{if(!c.signal.aborted)fail(e.status===403?"denied":"error");});
  return ()=>c.abort();
 },[url,attempt]);
 if(!data)return <section className={panel} role="status">{!error?tr("加载中…","Loading…"):error==="denied"?l("OPS_DENIED"):tr("读取失败","Load failed")} {error==="error"&&<button type="button" className="secondary-button" onClick={()=>{fail("");retry(n=>n+1)}}>{tr("重新加载","Retry")}</button>} {error&&<a href={root}>{tr("返回概览","Overview")}</a>}</section>;
 const p=focus?data.items[0]:undefined;
 const href=(id:string,k="plans")=>root+"?focus="+id+"&view="+k;
 const button=(key:string,x?:Item)=><button key={key} className={["create","submit","approve","start","review","add","close"].includes(key)?"primary-button":"secondary-button"} onClick={()=>{choose(x);act(key);window.scrollTo(0,0);}}>{l(key)}</button>;
 const resource=view==="resources";
 const pager=(n:number)=>{const u=new URLSearchParams(params);u.set("page",String(n));return root+"?"+u;};
 const pages=<div className={css.footer}>{page>1&&<a href={pager(page-1)}>← {tr("上一页","Previous")}</a>} {page} {data.more&&<a href={pager(page+1)}>{tr("下一页","Next")} →</a>}</div>;
 const summary=(x:Plan)=><>
 <div className={css.row}><span className={css.tag}>{l(x.status)}</span><b>{x.version?"V"+x.version+" · "+l(x.spec_status):tr("未关联版本","No release")}</b> · {x.owner||"—"}</div>
 <span>{x.product} · {x.cohort||tr("产品级","Product scope")} {x.assigned&&" · "+l("cohort")+" V"+x.assigned}</span>
 <small>{x.starts||"—"} — {x.ends||"—"} · {l("reviewDate")} {x.review_on||"—"}</small>
 {x.soon&&x.status==="PREPARING"&&<b>{tr("七日内计划启动","Planned start within seven days")}</b>}
 {x.review_due&&!["CANCELLED","CLOSED"].includes(x.status)&&<b>{tr("近期或已到期复核","Review due or upcoming")}</b>}
 {x.overlap&&<small>{tr("有期间重叠，请勿合计重复范围。","Overlapping period. Do not sum overlapping scopes.")}</small>}
 {(x.assigned&&x.assigned!==x.version||x.spec_status==="RETIRED")&&<b>{tr("依据变化，需复核，禁止新增启动。","Basis changed. Review required before launch.")}</b>}
 <div className={css.row}><a href={href(x.id,"checks")}>{tr("未通过必需项","Required checks pending")} · {x.pending}</a>
 <a href={href(x.id,"resources")}>{tr("已知缺口项","Known shortfalls")} · {x.gaps}</a></div></>;
 const actions=p?[
  ...p.status==="DRAFT"&&p.mine?["edit","submit"]:[],
  ...!scoped&&p.status==="IN_REVIEW"&&!p.mine?["approve","return"]:[],
  ...p.status==="PREPARING"?p.pending_switch?p.mine?["switch"]:[]:["start"]:[],
  ...!p.pending_switch&&!scoped&&["PREPARING","IN_OPERATION"].includes(p.status)?["workflow"]:[],
  ...p.status==="IN_OPERATION"?["review"]:[],
  ...p.status==="UNDER_REVIEW"?["close"]:[],
  ...!scoped&&!p.pending_switch&&!p.successor&&p.mine&&["DRAFT","PREPARING","IN_OPERATION"].includes(p.status)?["revise"]:[],
  ...!scoped&&!["CLOSED","CANCELLED"].includes(p.status)?["link","cancel"]:[]
 ]:[];
 const entries=data.entries?.filter(x=>Boolean(x.unit)===resource);
 const tasks=(x?:Item)=>data.tasks.filter(k=>(k.item_id??undefined)===x?.id).map(k=><a key={k.id} href={"/tasks?focus="+k.id}>{k.title} · {l(k.status)}</a>);
 return <div className={"page-stack "+css.workspace}>
 <PageHeader title={p?.title||t("ia.productOperations")} eyebrow={p?t("ia.productOperations"):undefined}
 description={tr("计划、准备与复盘独立于实际服务和财务结果。","Coordinate readiness and review plans independently of delivery and financial results.")}
 actions={p?<a className="secondary-button" href={root}>{l("plans")}</a>:!op?button("create"):undefined}/>
 {op?<Editor op={op} p={p} item={item} resource={resource} data={data} back={()=>act("")}/>:<>
 <nav className={css.tabs} aria-label={t("ia.productOperations")}>{(p?["plans","capacity","checks","resources","history"]:["overview","plans"]).map(k=>
 <a key={k} href={p?href(p.id,k):root+"?view="+k} aria-current={k===view?"page":undefined}>{l(k)}</a>)}</nav>
 {!p?<>{view==="overview"&&<div className={css.stats}>{["IN_REVIEW","PREPARING","IN_OPERATION","UNDER_REVIEW"].map(k=><a key={k} href={root+"?view=plans&status="+k+(params.has("product")?"&product="+params.get("product"):"")+(params.has("cohort")?"&cohort="+params.get("cohort"):"")}><strong>{data.totals?.[k]??"—"}</strong>{l(k)} →</a>)}</div>}
 <form className={"surface "+css.filters} action={root}>
 <input type="hidden" name="view" value="plans"/>
 <label className="field"><span>{l("q")}</span><input name="q" maxLength={80} defaultValue={params.get("q")||""}/></label>
 <label className="field"><span>{l("status")}</span><select name="status" defaultValue={params.get("status")||""}><option value="">{tr("全部","All")}</option>{statuses.map(k=><option key={k} value={k}>{l(k)}</option>)}</select></label>
 <Picker name="product" onPick={x=>{pick(x);select(undefined);}}/>
 {params.get("product")&&!product&&<input type="hidden" name="product" value={params.get("product")!}/>}
 {params.get("cohort")&&!product&&<input type="hidden" name="cohort" value={params.get("cohort")!}/>}
 {product&&<><input type="hidden" name="product" value={product.id}/><Picker key={product.id} name="cohort" product={product.id} onPick={select}/></>}
 {cohort&&<input type="hidden" name="cohort" value={cohort.id}/>}
 <div className={css.actions}><button className="primary-button">{tr("筛选","Apply")}</button><a href={root}>{tr("重置","Reset")}</a></div></form>
 {params.has("product")&&<small>{tr("已限定产品范围","Product filter active")} {params.has("cohort")&&l("cohort")}</small>}
 <div className={css.grid}>{data.items.map(x=><section className={panel} key={x.id}><h2><a href={href(x.id)}>{x.title}</a></h2>{summary(x)}</section>)}</div>
 {!data.items.length&&<div className={"surface "+css.empty}>{tr("当前范围内没有可见计划。可调整筛选或新建计划。","No visible plans. Adjust filters or start a new plan.")}</div>}{pages}</>:<>
 <section className={panel}>{summary(p)}
 <div className={css.row}>{canCost&&<a href={"/product-costs?plan="+p.id+"&product="+p.product_id+(p.cohort_id?"&cohort="+p.cohort_id:"")}>{t("ia.productCosts")}</a>}<a href={"/products?focus="+p.product_id}>{tr("产品与批次","Product & cohorts")}</a>
 {p.spec_id&&<a href={"/products?view=design&focus="+p.product_id+"&spec="+p.spec_id}>{l("spec")} V{p.version}</a>}
 {!scoped&&<a href={"/product-strategy?product="+p.product_id}>{t("ia.strategy")}</a>}
 {p.pending_switch&&<strong>{tr("待显式替代，旧版尚未切换","Pending replacement · predecessor retained")}</strong>}{p.previous_id&&<a href={href(p.previous_id)}>{tr("修订前","Predecessor")}</a>}{p.successor&&<a href={href(p.successor)}>{tr("修订后","Successor")}</a>}</div>
 {view==="plans"&&<><div className={css.grid}>{(["goal","recruitment","requirements","risks"] as const).map(k=><div key={k}><b>{l(k)}</b><p>{p[k]||"—"}</p></div>)}</div>
 {tasks()}<div className={css.row}>{actions.map(k=>button(k))}</div></>}</section>
 {["capacity","history"].includes(view)&&<Metrics plan={p}/>}
 {["checks","resources"].includes(view)&&<>
 <div className={css.row}><small>{resource?tr("同一期间和单位按条核对，未确认不计缺口。不代表实际投入。","Per item and unit for this plan. Unconfirmed is unknown, not actual usage."):tr("至少登记一项必需检查。所有必需项须明确通过才能启动。","At least one mandatory check. Each must pass before launch.")}</small>
 {p.mine&&p.status==="DRAFT"&&p.spec_id&&button("add")}</div>
 {!entries.length&&<div className={"surface "+css.empty}>{p.spec_id?tr("暂无条目","No items"):tr("需先修订并关联正式定义","Revise to select a release first")}</div>}
 <div className={css.pair}>{entries.map(x=><section key={x.id} className={panel}>
 <small>{l(x.category)} · {x.responsible||p.owner} · {x.due||"—"}</small>
 <h2>{x.title} {x.required&&<span className={css.tag}>{l("required")}</span>}</h2>
 {x.section_id&&<b>{data.sections.find(s=>s.id===x.section_id)?.title}</b>}<p>{x.requirement}</p>
 {resource?<b>{l("quantity")} {x.quantity??"—"} · {l("confirmed")} {x.confirmed??"—"} · {l("gap")} {x.gap??"—"} {x.unit}</b>:<b>{x.state?l(x.state):tr("未核验","Unchecked")}</b>}
 {x.reason&&<p>{x.actor} · {x.recorded} · {x.reason}</p>}{tasks(x)}
 <div className={css.row}>{["PREPARING","IN_OPERATION"].includes(p.status)&&button("verify",x)}{actions.includes("link")&&button("link",x)}</div>
 </section>)}</div></>}
 {view==="history"&&<section className={panel}><div className={css.row}><h2>{l("history")}</h2>{actions.includes("review")&&button("review")}<a href="/product-improvement">{tr("客户需求与产品改进","Needs & improvements")}</a></div>
 <p>{l("goal")} · {p.goal||"—"}</p>
 {data.events.map(e=><article className={css.project} key={e.revision}><b>R{e.revision} · {l(e.action)} {e.state&&l(e.state)} {data.entries.find(x=>x.id===e.item_id)?.title} {e.confirmed}</b>
 <small>{e.recorded} · {e.actor}</small><p>{e.reason}</p>
 {e.workflow&&<p>{e.workflow} · {e.instance||l("template")}</p>}
 {e.improvement&&<a href={"/product-improvement?view=board&project="+e.project+"&focus="+e.improvement}>{e.improvement_title} ↗</a>}
 {e.observation&&<p>{tr("复盘时必需项通过","Required checks at review")} {e.observation.passed}/{e.observation.required} · {tr("已核实资源项","Resource items checked")} {e.observation.confirmed}/{e.observation.resources} · {e.observation.from} — {e.observation.to} · {e.observation.basis}</p>}
 {e.actual&&<><p>{l("actual")} · {e.actual}</p><p>{l("basis")} · {e.basis}</p><p>{l("variance")} · {e.variance}</p><p>{l("issues")} · {e.issues}</p><p>{l("followUp")} · {e.follow_up} {e.next_review}</p></>}</article>)}{pages}</section>}
 </>}</>}</div>;
}
export function OperationsWorkspace(){
 const query=useSearchParams().toString();
 return <Workspace key={query} query={query}/>;
}
