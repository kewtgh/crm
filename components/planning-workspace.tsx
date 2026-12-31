"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import {useSearchParams} from "next/navigation";
import {Plus,ArrowRight} from "lucide-react";
import {apiFetch,ApiClientError} from "@/lib/api-client";
import {kinds,states,fields,decisions,horizons,roles,directions,outcomes,type Plan,type PlanPage,type Kind,type Option} from "@/lib/product-strategy";
import {useI18n} from "./i18n-provider";
import {PageHeader} from "./workspace-heading";
import {SearchableSelect} from "./ui";
import {DateInput} from "./date-input";
import css from "./research.module.css";

const endpoint="/api/product-strategy";
const labels:Record<string,string>={
 strategy:"战略与定位|Strategy & Positioning",concept:"新产品概念|Product Concepts",portfolio:"产品组合|Product Portfolio",roadmap:"路线图|Roadmap",
 responsible:"目标负责人（默认沿用战略负责人）|Objective owner (defaults to strategy owner)",title:"名称|Name",problem:"客户问题与业务目标|Customer problem and objective",audience:"目标客户与服务对象|Audience and beneficiaries",
 buyer:"购买者与决策人|Buyers and decision makers",proposition:"价值主张与预期结果|Value and expected outcome",vision:"愿景与服务构想|Vision and service idea",
 jobs:"客户要完成的事|Jobs to be done",positioning:"定位、差异及与现有产品的关系|Positioning, differentiation and product relationships",
 hypothesis:"待验证假设|Untested hypotheses",observations:"独立市场观察、依据与反例|Independent observations and counterexamples",
 feasibility:"资源及商业可行性|Capacity and commercial feasibility",risks:"限制与风险|Limits and risks",goal:"战略目标|Strategic goal",
 criteria:"成功标准与验证方法|Success criteria and validation",dependencies:"依赖条件|Dependencies",
 starts:"计划开始|Start",ends:"计划结束|End",review:"下次复核|Next review",priority:"优先级|Priority",direction:"发展方向|Direction",
 horizon:"规划阶段|Horizon",role:"战略角色|Strategic role",product:"正式产品|Product",task:"关联任务|Related task",
 need:"已审核需求|Reviewed need",improvement:"有效改进方案|Product improvement",basis:"战略用途批准编号与版本|Strategy purpose approval and version",
 judgment:"受限判断与适用范围|Restricted assessment and scope",expires:"停止使用日期|Stop use on",
 reason:"理由及局限|Reason and limitations",conditions:"条件|Conditions",action:"结论|Conclusion",
 code:"产品编号|Product code",zh:"中文名|Chinese name",en:"英文名|English name",duration:"中文周期|Duration in Chinese",durationEn:"英文周期|Duration in English",billing:"计费单位|Billing unit",
 DRAFT:"草稿|Draft",SUBMITTED:"待审核|In review",APPROVED:"已批准|Approved",REJECTED:"已拒绝|Rejected",DEFERRED:"暂缓|Deferred",REWORK:"需调整或补充研究|Revise or research",RETIRED:"已终止|Retired",SUPERSEDED:"历史版本|Superseded",CONVERTED:"已转化|Converted",
 CORE:"核心|Core",GROWTH:"成长|Growth",EXPLORE:"探索|Exploration",SUPPORT:"支撑|Support",NOW:"近期|Now",NEXT:"中期|Next",LATER:"远期|Later",
 INVEST:"进一步投入|Invest",MAINTAIN:"维持|Maintain",REFINE:"优化|Refine",REDUCE:"收缩|Reduce",EXIT:"考虑退出|Consider exit",
 HIGH:"高|High",NORMAL:"中|Normal",LOW:"低|Low",MET:"达到|Met",PARTIAL:"部分达到|Partly met",MISSED:"未达到|Missed",UNKNOWN:"证据不足|Insufficient evidence",
 withdraw:"撤回战略用途并擦除判断|Withdraw use and erase assessment",WITHDRAWN:"战略用途已撤回|Use withdrawn",
 decide:"管理决策|Decision",retire:"终止规划|Retire plan",convert:"转化为产品|Convert to product",submit:"提交审核|Submit for review",save:"保存新版本|Save version",assess:"目标复核|Review goal",
 ACTIVE:"启用|Active",PAUSED:"暂停|Paused",PROJECT:"项目|Project",MONTH:"月|Month",TERM:"学期|Term",YEAR:"年|Year",DONE:"已完成|Done"
};
function useText(){
 const {locale}=useI18n();
 const zh=locale==="zh-CN";
 const tr=(cn:string,en:string)=>zh?cn:en;
 return {zh,tr,l:(key?:string)=>key?labels[key]?.split("|")[zh?0:1]??key:"—"};
}
function Picker({name,product,onPick,initial,required=false}:{initial?:Option;name:string;product?:string;onPick:(v?:Option)=>void;required?:boolean}){
 const {l,zh,tr}=useText();
 const [value,set]=useState<Option|undefined>(initial),[q,search]=useState(""),[page,turn]=useState(1);
 const [loaded,mark]=useState("");
 const [rows,load]=useState<Option[]>([]),[more,next]=useState(false),[error,fail]=useState(false);
 useEffect(()=>{
  const controller=new AbortController();
  const timer=setTimeout(()=>{
   apiFetch<{items:Option[];more:boolean}>(endpoint+"?"+new URLSearchParams({picker:name,q,page:String(page),...product?{product}:{}}),{signal:controller.signal})
    .then(r=>{mark(q+":"+page);load(r.items);next(r.more);fail(false);}).catch(()=>{if(!controller.signal.aborted)fail(true);});
  },200);
  return ()=>{clearTimeout(timer);controller.abort();};
 },[q,page,product,name]);
 const text=(o:Option)=>zh?o.zh:o.en;
 return <div><SearchableSelect label={l(name)} required={required} loading={!error&&loaded!==q+":"+page} options={(loaded===q+":"+page&&!error?rows:[]).map(o=>({label:text(o),value:o.id}))}
 value={value?.id} valueLabel={value&&text(value)} onSearch={v=>{search(v);turn(1);}}
 onChange={v=>{const o=rows.find(x=>x.id===v);set(o);onPick(o);}}
 resultsFooter={<div className={css.row}>{page>1&&<button type="button" onClick={()=>turn(page-1)}>←</button>}{more&&<button type="button" onClick={()=>turn(page+1)}>→</button>}</div>}/>
 {value&&!required&&<button type="button" className="secondary-button" onClick={()=>{set(undefined);onPick(undefined);}}>{tr("清除","Clear")}</button>}
 {error&&<small role="alert">{tr("读取失败","Unable to load")}</small>}</div>;
}
const relations={PREREQUISITE:["前置产品","Prerequisite"],NEXT:["后续产品","Follow-on"],COMPLEMENT:["互补产品","Complement"],ALTERNATIVE:["替代产品","Alternative"],HANDOFF:["服务衔接","Service handoff"]};
const panel="surface "+css.panel;
function Editor({kind,plan,mode,close,done}:{kind:Kind;plan?:Plan;mode:string;close:()=>void;done:(id:string)=>void}){
 const {l,tr}=useText();
 const [goals,setGoals]=useState(plan?.objectives??[]);
 const [extra,setExtra]=useState<(Option|undefined)[]>([]),[related,relate]=useState<Option>();
 const [subject,choose]=useState("product"),[product,pick]=useState<Option>(),[source,cite]=useState(""),[ref,select]=useState<Option>();
 const [task,link]=useState<Option>(),[strategy,assign]=useState<Option>();
 const [error,fail]=useState(""),[busy,wait]=useState(false);
 const last=useRef({body:"",key:""});
 const item=plan?.product_id??(subject==="product"?product?.id:undefined);
 const save=async(e:FormEvent<HTMLFormElement>)=>{
  e.preventDefault();if(busy)return;
  const form=new FormData(e.currentTarget);
  const data=Object.fromEntries([...form].filter(([k,v])=>v&&!k.startsWith("extra_")));
  const get=(key:string,i:number)=>String(form.get("extra_"+key+i)??"");
  if((mode==="save"&&kind!=="concept"&&!plan&&!product)||(source&&!ref)||(mode==="convert"&&subject==="product"&&!product)){
   fail(tr("请完成关联选择","Complete the selection"));return;
  }
  const payload={...data,op:mode,id:plan?.id,revision:plan?.revision,
   ...mode==="save"?{kind,product:item,concept:plan?.concept_id??(subject==="concept"?product?.id:undefined),
    related:related?.id,
    objectives:goals.length?goals.map((g,i)=>({responsible:g.delegate?.id,goal:get("goal",i),starts:get("starts",i),ends:get("ends",i),method:get("method",i),metric:get("metric",i)||undefined})):undefined,
    sources:source==="need"&&extra.length?extra.map((v,i)=>({project:v?.project,need:v?.id,basis:get("basis",i),judgment:get("judgment",i),confirmed:true,expires:get("expires",i)})):undefined,
    task:task?.id,strategy:strategy?.id,...source?{[source]:ref?.id,project:ref?.project,confirmed:true}:{}}:{},
   ...mode==="convert"?{confirm:true,product:product?.id}:{}};
  const body=JSON.stringify(payload);
  if(last.current.body!==body)last.current={body,key:crypto.randomUUID()};
  wait(true);fail("");
  try{const r=await apiFetch<{id:string}>(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...payload,requestKey:last.current.key})});done(r.id);}
  catch(err){fail(err instanceof ApiClientError&&err.status===403?tr("权限或依据不可用，请核实来源与职责分离。","Check permissions, source validity and separation of duties."):
   err instanceof ApiClientError&&err.status===409?tr("版本冲突或重复，请刷新后核对。","Conflict or duplicate. Refresh to verify."):
   err instanceof ApiClientError&&err.status===400?tr("请补充问题、价值、对象、假设和概念可行性，并检查日期。","Check problem, value, audience, hypothesis, concept feasibility and dates."):
   tr("结果未知。请原样重试。","Result unknown. Retry without editing."));wait(false);}
 };
 const field=(key:string,required=false,value?:string)=><label key={key} className="field"><span>{l(key)}{required?" *":""}</span>
 <input name={key} required={required} maxLength={key==="title"?120:key==="basis"||key.startsWith("duration")?80:key==="code"?40:key==="zh"||key==="en"?100:600} defaultValue={value}/></label>;
 const date=(key:string,value?:string,required=false)=><label key={key} className="field"><span>{l(key)}</span><DateInput name={key} defaultValue={value??""} required={required}/></label>;
 const options=(key:string,values:readonly string[],value?:string,required=true)=><label className="field"><span>{l(key)}{required?" *":""}</span><select required={required} name={key} defaultValue={value??""}><option value="" disabled={required}>—</option>{values.map(v=><option key={v} value={v}>{l(v)}</option>)}</select></label>;
 const reset=()=>{relate(undefined);setExtra([]);pick(undefined);link(undefined);assign(undefined);cite("");select(undefined);};
 return <form className={panel} onSubmit={save}>
 <h2>{l(mode==="review"?"assess":mode)}</h2>
 <small>{tr("仅填写独立、非个人业务事实。研究判断仅填在受限来源区。批准不代表假设成立。","Use independent, non-personal business facts only. Research judgments belong only in the restricted source section. Approval does not validate assumptions.")}</small>
 {mode==="save"?<>
 <div className={css.grid}>
 {field("title",true,plan?.title)}
 {kind!=="concept"&&!plan&&<>
 {kind!=="strategy"&&<label className="field"><span>{tr("规划对象","Subject")}</span><select value={subject} onChange={e=>{reset();choose(e.target.value);}}><option value="product">{l("product")}</option><option value="concept">{l("concept")}</option></select></label>}
 <Picker key={subject} name={subject} required onPick={o=>{reset();pick(o);}}/></>}
 {options("priority",["HIGH","NORMAL","LOW"],plan?.priority)}
 {kind==="portfolio"&&options("role",roles,plan?.portfolio_role)}
 {kind==="roadmap"&&options("horizon",horizons,plan?.horizon)}
 {kind!=="roadmap"&&options("direction",directions,plan?.direction,kind==="portfolio")}
 {date("starts",plan?.starts)}{date("ends",plan?.ends)}{date("review",plan?.review_on)}
 </div>
 <small>{tr("提交审核需填写问题和价值。战略及概念另需对象和假设，概念还需可行性。修订时重新选择关联。","Submission requires a problem and value. Strategy and concepts also need audience and assumptions. Concepts require feasibility. Reselect links on revision.")}</small>
 <div className={css.grid}>{fields.map(f=><label className="field" key={f}><span>{l(f)}</span><textarea rows={2} name={f} defaultValue={plan?.[f]??""} maxLength={600}/></label>)}</div>
 {kind==="portfolio"&&item&&<fieldset><legend>{tr("本产品指向的关联产品","Related product from this product")}</legend>
 <div className={css.grid}><Picker key={item} name="product" onPick={relate}/>{related&&<><label className="field"><span>{tr("关系","Relationship")}</span>
 <select name="relation" required defaultValue=""><option value="">—</option>{Object.entries(relations).map(([k,[a,b]])=><option key={k} value={k}>{tr(a,b)}</option>)}</select></label>
 <label className="field"><span>{tr("关系说明","Rationale")}</span><input name="relationship" required maxLength={600}/></label></>}</div></fieldset>}
 {kind==="strategy"&&<>
 {goals.map((g,i)=><fieldset key={i}><legend>{l("goal")} {i+2}</legend><div className={css.grid}>
 <Picker name="responsible" initial={g.delegate} required={g.unavailable} onPick={o=>setGoals(goals.map((v,j)=>i===j?{...v,delegate:o}:v))}/>
 {([["goal",l("goal")],["method",tr("观察依据","Observation basis")],["metric",tr("量化指标","Measure")]] as const).map(([key,label])=>
 <label key={key} className="field"><span>{label}</span><input required={key!=="metric"} name={"extra_"+key+i} defaultValue={g[key]} maxLength={600}/></label>)}
 {(["starts","ends"] as const).map(key=><label className="field" key={key}><span>{l(key)}</span><DateInput required name={"extra_"+key+i} defaultValue={g[key]}/></label>)}</div></fieldset>)}
 <div className={css.row}><button type="button" className="secondary-button" disabled={goals.length>=9} onClick={()=>setGoals([...goals,{goal:"",starts:"",ends:"",method:""}])}>{tr("增加目标（先填写主目标）","Add objective after the primary goal")}</button>
 {!!goals.length&&<button type="button" onClick={()=>setGoals(goals.slice(0,-1))}>{tr("移除末项目标","Remove last objective")}</button>}</div></>}
 {kind==="roadmap"&&<div className={css.grid} key={item}>{item&&<Picker name="strategy" product={item} onPick={assign}/>}<Picker name="task" product={item} onPick={link}/></div>}
 <label className="field"><span>{tr("受限客户洞察","Restricted insight")}</span><select value={source} onChange={e=>{cite(e.target.value);select(undefined);}}><option value="">{tr("独立规划","Independent plan")}</option><option value="need">{l("need")}</option>{kind==="roadmap"&&item&&<option value="improvement">{l("improvement")}</option>}</select></label>
 {source&&<><div className={css.grid}><Picker key={source} name={source} product={item} required onPick={select}/>{field("basis",true)}{date("expires",undefined,true)}{field("judgment",true)}</div>
 <label><input type="checkbox" required/> {tr("已单独核实研究授权覆盖本版本战略用途、适用范围与期限。不得复制原文。","I verified separate planning permission for this version, scope and period. No source text.")}</label></>}
 {source==="need"&&kind==="strategy"&&<>
 {extra.map((_,i)=><fieldset key={i}><legend>{l("need")} {i+2}</legend><div className={css.grid}>
 <Picker name="need" product={item} required onPick={o=>setExtra(extra.map((v,j)=>i===j?o:v))}/>
 {["basis","judgment"].map(key=><label key={key} className="field"><span>{l(key)}</span><input required name={"extra_"+key+i} maxLength={key==="basis"?80:600}/></label>)}
 <label className="field"><span>{l("expires")}</span><DateInput required name={"extra_expires"+i} defaultValue=""/></label></div>
 <label><input type="checkbox" required/> {tr("已独立核实此版本的战略用途及授权期限","Verified this version’s planning purpose and permission period")}</label></fieldset>)}
 <div className={css.row}><button type="button" className="secondary-button" disabled={extra.length>=5} onClick={()=>setExtra([...extra,undefined])}>{tr("增加依据","Add evidence")}</button>
 {!!extra.length&&<button type="button" onClick={()=>setExtra(extra.slice(0,-1))}>{tr("移除末项依据","Remove last source")}</button>}</div></>}
 </>:mode==="convert"?<>
 <label className="field"><span>{tr("转化方式","Conversion")}</span><select value={subject} onChange={e=>{reset();choose(e.target.value);}}><option value="product">{tr("关联已有产品","Link existing product")}</option><option value="new">{tr("创建无价格草稿","Create unpriced draft")}</option></select></label>
 {subject==="product"?<Picker name="product" onPick={pick} required/>:<div className={css.grid}>{["code","zh","en","duration","durationEn"].map(k=>field(k,true))}{options("billing",["PROJECT","MONTH","TERM","YEAR"])}</div>}
 <label><input type="checkbox" required/> {tr("确认转化，不自动上架","Confirm conversion without activation")}</label>
 </>:mode==="withdraw"?<div>{plan?.sources?.length&&<select name="withdrawNeed" required defaultValue=""><option value="">—</option>{[plan.source,...plan.sources].map(v=>v&&<option key={v.need} value={v.need}>{v.basis}</option>)}</select>}<p>{tr("此操作不可撤销。独立规划与产品保留。","This cannot be undone. Independent plans and products remain.")}</p></div>:mode==="submit"?<p>{tr("提交后由另一位负责人审核。","A different manager must review this submission.")}</p>:<div className={css.grid}>
 {mode==="review"&&!!plan?.objectives?.length&&<label className="field"><span>{l("goal")}</span><select name="goalIndex">{[plan.goal,...plan.objectives.map(g=>g.goal)].map((v,i)=><option key={i} value={i}>{v}</option>)}</select></label>}
 {mode!=="retire"&&options("action",mode==="review"?outcomes:decisions)}{field("reason",true)}{field("conditions")}{date("review")}</div>}
 {error&&<p role="alert">{error}</p>}
 <div className={css.row}><button disabled={busy} className="primary-button">{tr("确认","Confirm")}</button><button type="button" disabled={busy} className="secondary-button" onClick={close}>{tr("取消","Cancel")}</button></div></form>;
}

function PlanningView({query}:{query:string}){
 const {l,tr,zh}=useText(),{t}=useI18n();
 const params=new URLSearchParams(query);
 const kind=(params.get("kind")||"strategy") as Kind,focus=params.get("focus"),page=Number(params.get("page")||1);
 const url=(changes:Record<string,string>)=>{
  const p=new URLSearchParams(query);
  for(const [key,v] of Object.entries(changes))if(v)p.set(key,v);else p.delete(key);
  return "/product-strategy?"+p;
 };
 const detail=(id:string,k:Kind=kind)=>"/product-strategy?kind="+k+"&focus="+id;
 const [data,set]=useState<PlanPage>(),[error,fail]=useState(""),[mode,edit]=useState("");
 useEffect(()=>{
  const c=new AbortController();
  apiFetch<PlanPage>(endpoint+"?"+query,{signal:c.signal,cache:"no-store"}).then(set).catch(e=>{if(!c.signal.aborted)fail(e.status===403?"denied":"error");});
  return ()=>c.abort();
 },[query]);
 const plan=focus?data?.items[0]:undefined;
 const list="/product-strategy?kind="+kind;
 const lanes=kind==="roadmap"?horizons:kind==="portfolio"?roles:[];
 const card=(p:Plan)=><article key={p.id} className={panel}>
 <div className={css.kicker}><span className={css.tag}>{l(p.status)}</span>v{p.version} · {l(p.priority)}</div>
 <h3><a className={css.source} href={url({focus:p.id,page:""})}>{p.title}</a></h3>
 <small>{p.concept_title||(zh?p.product_zh:p.product_en)} {p.lifecycle&&l(p.lifecycle)} {p.direction&&" · "+l(p.direction)}</small>
 <p>{p.problem?.slice(0,100)}</p><small>{p.owner} · {l("review")} {p.review_on||"—"}</small>
 </article>;
 const ref=plan?.source,product=plan?.converted_id||plan?.product_id;
 const actions=plan?[
 ...(ref||plan.sources?.length?["withdraw"]:[]),
 ...(plan.mine&&!plan.successor&&!["SUBMITTED","RETIRED","CONVERTED","SUPERSEDED"].includes(plan.status)&&!(kind==="concept"&&plan.status==="APPROVED")?["save"]:[]),
 ...(plan.status==="DRAFT"&&plan.mine?["submit"]:[]),...(plan.status==="SUBMITTED"&&!plan.mine?["decide"]:[]),
 ...(kind==="concept"&&plan.status==="APPROVED"?["convert"]:[]),...(plan.status==="APPROVED"&&plan.goal?["assess"]:[]),
 ...(["APPROVED","DRAFT","SUBMITTED","DEFERRED","REWORK"].includes(plan.status)?["retire"]:[])
 ]:[];
 return <div className={"page-stack "+css.workspace}>
 <PageHeader title={t("ia.strategy")} description={tr("明确服务对象、投资方向和验证计划。规划不会改变在售产品。","Define audiences, priorities and validation plans without changing the catalog.")}
 actions={!focus&&!mode&&data&&<button className="primary-button" onClick={()=>edit("save")}><Plus size={16}/>{tr("新建","New")} · {l(kind)}</button>}/>
 <nav className={"page-tabs "+css.primary} aria-label={t("ia.strategy")}>{kinds.map(k=><a key={k} aria-current={k===kind?"page":undefined} href={"/product-strategy?kind="+k}>{l(k)}</a>)}</nav>
 {error?<section role="alert" className={panel}>{error==="denied"?tr("需要目录管理权限及二次验证。","Catalog management and MFA required."):tr("无法加载，请刷新重试。","Unable to load. Refresh to retry.")}</section>:!data?<p role="status">{tr("正在读取…","Loading…")}</p>:mode?<Editor mode={mode} plan={plan} kind={kind} close={()=>edit("")} done={id=>{window.location.assign(detail(id));}}/>:focus?
 <>
 <div className={css.row}><a href={url({focus:""})}>← {l(kind)}</a>{actions.map(a=><button key={a} className={["submit","decide","convert"].includes(a)?"primary-button":"secondary-button"} onClick={()=>edit(a==="assess"?"review":a)}>{l(a)}</button>)}</div>
 {!plan?<div className={panel}>{tr("记录不可用","Record unavailable")}</div>:<>
 <section className={panel}><div className={css.kicker}><span className={css.tag}>{l(plan.status)}</span>{plan.owner} · v{plan.version}</div>
 <h2>{plan.title}</h2>
 <div className={css.row}>{product&&<><a href={"/products?focus="+product}>{(zh?plan.product_zh:plan.product_en)||l("product")}</a><a href={"/products?view=performance&products="+product}>{tr("产品经营分析","Product Intelligence")}</a></>}
 {plan.related_id&&<a href={"/products?focus="+plan.related_id}>{relations[plan.relation_kind as keyof typeof relations]?.[zh?0:1]} · {plan.relation_note} ↗</a>}
 {plan.concept_id&&<a href={detail(plan.concept_id,"concept")}>{plan.concept_title}</a>}
 {plan.strategy_id&&<a href={detail(plan.strategy_id,"strategy")}>{l("strategy")}</a>}
 {plan.linked_task&&<a href={"/tasks?focus="+plan.linked_task}>{l("task")} · {l(plan.task_status)}</a>}</div>
 <small>{[l(plan.priority),plan.horizon&&l(plan.horizon),plan.portfolio_role&&l(plan.portfolio_role),plan.direction&&l(plan.direction),(plan.starts||plan.ends)&&((plan.starts||"…")+" → "+(plan.ends||"…")),plan.review_on&&l("review")+" "+plan.review_on].filter(Boolean).join(" · ")}</small>
 <div className={css.grid}>{plan.objectives?.map((g,i)=><div key={i}><small>{l("goal")} {i+2} · {g.delegate?g.delegate.zh||g.delegate.en:g.unavailable?tr("人员不可用","Unavailable"):plan.owner} · {g.starts} — {g.ends}</small><p>{g.goal} · {g.method} {g.metric}</p></div>)}{fields.filter(f=>plan[f]).map(f=><div key={f}><small>{l(f)}</small><p>{plan[f]}</p></div>)}</div></section>
 <section className={panel}><h2>{tr("客户洞察与依据","Customer Intelligence and rationale")}</h2>
 {plan.sources?.map(v=><p key={v.need}><a href={"/product-improvement?view=needs&project="+v.project+"&focus="+v.need}>{v.basis} ↗</a> · {v.expires} · {v.judgment}</p>)}
 {ref?<><a href={"/product-improvement?view="+(ref.need?"needs":"board")+"&project="+ref.project+"&focus="+(ref.need||ref.improvement)}>{l(ref.need?"need":"improvement")} ↗</a>
 <p>{ref.judgment}</p><small>{ref.basis} · {l("expires")} {ref.expires}</small></>:!plan.sources?.length&&<small>{tr("无可用引用。决策前请核实依据。","No available citation. Check evidence before deciding.")}</small>}</section>
 <section className={panel}><div className={css.row}><h2>{tr("决策与版本记录","Decisions and versions")}</h2>
 {plan.previous_id&&<a href={detail(plan.previous_id)}>← v{plan.version-1}</a>}{plan.successor&&<a href={detail(plan.successor)}>v{plan.version+1} →</a>}</div>
 {plan.history?.map(e=><div key={e.revision}><strong>{l(e.action)}</strong> {e.goal_index!=null&&(e.goal_index?plan.objectives?.[e.goal_index-1]?.goal:plan.goal)} · {e.actor} · {e.recorded.slice(0,10)}<p>{e.reason} {e.conditions}</p><small>{e.review_on}</small></div>)}</section>
 </>}</>:<>
 <form className={"surface phase-filter "+css.filters} action="/product-strategy">
 <input type="hidden" name="kind" value={kind}/>{params.has("product")&&<input type="hidden" name="product" value={params.get("product")!}/>}
 <label className="field"><span>{l("title")}</span><input name="q" defaultValue={params.get("q")??""} maxLength={120}/></label>
 <label className="field"><span>{tr("状态","Status")}</span><select name="status" defaultValue={params.get("status")??""}><option value="">{tr("全部","All")}</option>{states.map(s=><option value={s} key={s}>{l(s)}</option>)}</select></label>
 {kind==="roadmap"&&["from","to"].map(key=><label key={key} className="field"><span>{l(key==="from"?"starts":"ends")}</span><DateInput name={key} defaultValue={params.get(key)??""}/></label>)}
 <div className={css.actions}><button className="primary-button">{tr("筛选","Filter")}</button><a className="secondary-button" href={list}>{tr("重置","Reset")}</a></div></form>
 {!data.items.length?<div className={"surface "+css.empty}>{tr("暂无符合条件的记录。可重置筛选或新建规划。","No matching records. Reset filters or start a plan.")}</div>:
 lanes.length?<div className={css.board}>{lanes.map(key=><section className={css.lane} key={key}><h2>{l(key)}</h2>{data.items.filter(x=>(x.horizon||x.portfolio_role)===key).map(card)}</section>)}</div>:<div className={css.grid}>{data.items.map(card)}</div>}
 <div className={css.row}>{page>1&&<a href={url({page:String(page-1)})}>← {tr("上一页","Previous")}</a>}<small>{tr("当前页","Page")} {page}</small>{data.more&&<a href={url({page:String(page+1)})}>{tr("下一页","Next")} <ArrowRight size={14}/></a>}</div>
 </>}
 </div>;
}
export function PlanningWorkspace(){
 const query=useSearchParams().toString();
 return <PlanningView key={query} query={query}/>;
}
