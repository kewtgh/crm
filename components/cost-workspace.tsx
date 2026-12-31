"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import {useSearchParams} from "next/navigation";
import {FinanceGuidance} from "./finance-guidance";
import {apiFetch,ApiClientError} from "@/lib/api-client";
import type {CostData} from "@/lib/product-cost-repository";
import {useI18n} from "./i18n-provider";
import {PageHeader} from "./workspace-heading";
import {SearchableSelect} from "./ui";
import {DateInput} from "./date-input";
import css from "./research.module.css";

const endpoint="/api/product-costs",root="/product-costs";
const labels:Record<string,string>={
 overview:"成本概览|Cost overview",COST:"成本记录|Cost records",USAGE:"实际消耗|Consumption",REVIEW:"成本复核|Cost review",categories:"成本分类|Categories",commissions:"渠道佣金|Commission",
 create:"新建记录|New record",edit:"编辑草稿|Edit draft",submit:"提交审核|Submit",confirm:"审核并确认|Approve & confirm",reject:"退回|Return",void:"作废|Void",allocate:"重新指定分配|Propose allocation",reverse:"申请全额冲销|Request reversal",review:"登记复核|Record review",category:"成本分类|Cost category",
 title:"名称|Name",description:"说明|Description",parent:"上级分类|Parent",position:"排序|Position",product:"产品|Product",cohort:"批次|Cohort",plan:"运营计划|Plan",item:"计划资源|Planned resource",usage:"已核验消耗|Verified usage",replaces:"更正原记录|Replaces reversal",
 quantity:"实际数量|Quantity",resource:"资源类别|Resource type",unit:"单位|Unit",HOUR:"小时|Hours",DAY:"天|Days",PIECE:"件|Pieces",SESSION:"服务次数|Sessions",PERSON_VISIT:"人次|Person-visits",
 occurred:"发生日期|Occurred",starts:"期间起|From",ends:"期间止|Through",origin:"外部来源系统|External system",document:"凭证编号|Voucher",line:"明细号|Line",basis:"实际依据与期间归属|Actual & period basis",
 behavior:"成本习性|Behavior",UNKNOWN:"未知|Unknown",FIXED:"固定|Fixed",VARIABLE:"变动|Variable",MIXED:"混合|Mixed",amount:"金额|Amount",currency:"币种|Currency",rate:"实际单位成本|Actual unit cost",rate_basis:"成本率依据|Rate source",rate_from:"费率起|Rate from",rate_to:"费率止|Rate through",rateBasis:"成本率依据|Rate source",rateFrom:"费率起|Rate from",rateTo:"费率止|Rate through",
 reason:"操作理由与核验依据|Decision & evidence",adjustment:"调整日期|Correction date",expected:"应纳入来源|Expected sources",checked:"已核实来源|Checked sources",limitations:"缺失、排除原因及限制|Gaps, exclusions & limits",conclusion:"人工结论|Assessment",
 DRAFT:"草稿|Draft",PENDING:"待审核|Pending",VERIFIED:"已核验|Verified",POSTED:"已确认|Confirmed",REVERSING:"待冲销|Reversal pending",REVERSED:"已冲销|Reversed",ALLOCATING:"分配待审|Allocation pending",VOID:"已作废|Void",SCOPED:"指定非佣金口径完整|Non-commission scope checked",INCOMPLETE:"不完整|Incomplete",INSUFFICIENT:"证据不足|Insufficient evidence",stale:"需重新复核|Recheck required",
 COST_INVALID:"请检查日期、数量、币种、来源与必填项。|Check dates, values, currency, scope and required fields.",COST_DENIED:"请核对当前主体的成本职责与记录权限。|Check your cost authority and record access.",COST_CONFLICT:"版本冲突，请刷新核对。|Revision conflict. Refresh to verify.",COST_DUPLICATE:"重复来源、目标或分类。|Duplicate source, target or category.",COST_EXCESS:"分配超出原始金额。|Allocation exceeds source.",COST_INCOMPLETE:"缺少已确认成本，或有待审、跨期、未计价或未分配事项。|Check confirmed costs, pending, overlapping, unpriced or unallocated items.",COST_LOCKED:"当前状态不允许操作。|Action unavailable.",COST_SOURCE:"来源受限，或消耗范围及期间不一致。|Restricted source or usage scope and period mismatch.",
 created_at:"登记时间|Recorded",posted_at:"确认时间|Confirmed",remaining:"未分配|Unallocated",net:"有效净额|Net",adjusted_on:"调整日期|Adjustment date",actual:"实际消耗|Actual",original:"原记录|Original",number:"编号|Number",status:"状态|Status"
};
function useText(){
 const zh=useI18n().locale==="zh-CN";
 return {tr:(cn:string,en:string)=>zh?cn:en,l:(key:string)=>labels[key]?.split("|")[zh?0:1]??key};
}
type Row=CostData["rows"][number];
type Option={id:string;label:string};
function Picker({name,filters="",initial,onPick,field=name}:{name:string;filters?:string;initial?:Option;onPick?:(id:string)=>void;field?:string}){
 const {l,tr}=useText();
 const [value,set]=useState(initial),[q,search]=useState(""),[page,turn]=useState(1);
 const [data,load]=useState<{items:Option[];more:boolean;key:string}>();
 const entity=useSearchParams().get("entity");
 const key=endpoint+"?"+(entity?"entity="+entity+"&":"")+"picker="+name+"&page="+page+"&"+filters+(q?"&q="+encodeURIComponent(q):"");
 useEffect(()=>{
  const c=new AbortController();
  const timer=setTimeout(()=>{apiFetch<{items:Option[];more:boolean}>(key,{signal:c.signal}).then(r=>{if(!c.signal.aborted)load({...r,key});}).catch(()=>{if(!c.signal.aborted)load({items:[],more:false,key:"error"});});},180);
  return ()=>{clearTimeout(timer);c.abort();};
 },[key]);
 const ready=key===data?.key,rows=ready?data.items:[];
 return <div><input type="hidden" name={field} value={value?.id??""}/><SearchableSelect label={l(name)} value={value?.id} valueLabel={value?.label}
 options={rows.map(o=>({label:o.label,value:o.id}))} onChange={v=>{set(rows.find(o=>o.id===v));onPick?.(v||"");}}
 loading={!ready&&data?.key!=="error"} onSearch={v=>{search(v);turn(1);}}
 resultsFooter={<div className={css.row}>{page>1&&<button type="button" onClick={()=>turn(page-1)}>←</button>}{ready&&data.more&&<button type="button" onClick={()=>turn(page+1)}>→</button>}</div>}/>
 {data?.key==="error"&&<small role="alert">{tr("加载失败","Load failed")}</small>}</div>;
}
function Context({row,kind,index}:{row?:Row;kind:string;index?:number}){
 const initial=(name:string)=>row?.[name+"_id"]?{id:String(row[name+"_id"]),label:String(row[name]||"—")}:undefined;
 const [product,setProduct]=useState(initial("product")?.id),[cohort,setCohort]=useState(initial("cohort")?.id),[plan,setPlan]=useState(initial("plan")?.id);
 const filters="product="+product+(cohort?"&cohort="+cohort:"");
 const suffix=index===undefined?"":String(index);
 const same=initial("product")?.id===product,match=same&&initial("cohort")?.id===cohort;
 return <><Picker name="product" field={"product"+suffix} initial={initial("product")} onPick={v=>{setProduct(v);setCohort("");setPlan("");}}/>
 {product&&<Picker key={product} name="cohort" field={"cohort"+suffix} initial={same?initial("cohort"):undefined} filters={"product="+product} onPick={v=>{setCohort(v);setPlan("");}}/>}
 {product&&["COST","USAGE"].includes(kind)&&<Picker key={filters} name="plan" filters={filters} initial={match?initial("plan"):undefined} onPick={setPlan}/>}
 {plan&&kind==="USAGE"&&<Picker key={plan} name="item" filters={"plan="+plan} initial={initial("plan")?.id===plan?initial("item"):undefined}/>}
 {product&&kind==="COST"&&<Picker key={"use"+product} name="usage" filters={"product="+product} initial={same?initial("usage"):undefined}/>}</>;
}
function Editor({data,row,op,kind,back}:{data:CostData;row?:Row;op:string;kind:string;back:()=>void}){
 const {l,tr}=useText(),[busy,lock]=useState(false),[error,fail]=useState(""),[count,resize]=useState(1);
 const last=useRef({body:"",key:""});
 const editing=op==="edit"||op==="create"||op==="review";
 const val=(k:string)=>op==="allocate"?"":String(row?.[k.replace(/[A-Z]/g,m=>"_"+m.toLowerCase())]??"");
 const field=(k:string,required=false,choices?:string[],name=k)=><label className="field" key={name}><span>{l(k)}{required?" *":""}</span>
 {choices?<select name={name} defaultValue={val(k)} required={required}><option value="">—</option>{choices.map(x=><option key={x} value={x}>{l(x)}</option>)}</select>:
 ["starts","ends","rateFrom","rateTo","occurred","adjustment"].includes(k)?<DateInput name={name} defaultValue={val(k)} required={required}/>:
 <input name={name} defaultValue={name===k?val(k):""} required={required} maxLength={k==="title"?120:600}/>}</label>;
 async function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();if(busy)return;
  const fields=Object.fromEntries([...new FormData(e.currentTarget)].map(([k,v])=>[k,String(v).trim()]).filter(([,v])=>v));
  const lines=op==="allocate"?Array.from({length:count},(_,i)=>{
   const part={product:fields["product"+i],cohort:fields["cohort"+i],amount:fields["amount"+i]};
   for(const k of ["product","cohort","amount"])delete fields[k+i];
   return part;
  }):undefined;
  const active=fields.active;delete fields.active;
  const body=JSON.stringify({entity:data.info.entity,op,kind:op==="create"?kind:undefined,id:row?.id,revision:row?.revision,lines,...fields,...op==="category"&&row?{enabled:active==="yes"}:{}});
  if(last.current.body!==body)last.current={body,key:crypto.randomUUID()};
  lock(true);fail("");
  try{
   const r=await apiFetch<{id:string}>(endpoint,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...JSON.parse(body),requestKey:last.current.key})});
   window.location.href=root+(op==="category"?"?view=categories":"?focus="+r.id)+"&entity="+data.info.entity;
  }catch(err){
   fail(err instanceof ApiClientError&&labels[err.code]?l(err.code):tr("结果未确定，请保持输入重试或刷新核对。","Result uncertain. Retry unchanged or refresh to verify."));lock(false);
  }
 }
 return <form className={"surface "+css.panel} onSubmit={save}>
 <h2>{l(op)} · {row?.title??l(kind)}</h2><p>{tr("仅登记独立非个人依据。禁止佣金、工资明细及估算。共享费用留空产品，在依据中说明未分配原因。","Only independent non-personal evidence. No commission, payroll details or estimates. Leave product blank for shared costs and explain the balance.")}</p>
 {(editing||op==="category")&&<div className={css.filters}>
 {op==="category"&&<>{!row&&<>{field("title",true)}<Picker name="parent"/></>}{field("position")}{field("description")}{row&&<label className="field"><span>{l("status")}</span><select name="active" defaultValue={row.enabled?"yes":"no"}><option value="yes">{tr("启用","Enabled")}</option><option value="no">{tr("归档","Archived")}</option></select></label>}</>}
 {editing&&<>{field("title",true)}<Context kind={kind} row={row}/>{field("starts")}{field("ends")}{field("basis")}
 {kind!=="USAGE"&&field("currency",false,data.info.currencies)}
 {kind!=="REVIEW"&&<>{field("occurred")}{field("origin")}{field("document")}{field("line")}</>}
 {kind==="USAGE"&&<>{field("resource")}{field("quantity")}{field("unit",false,["HOUR","SESSION","DAY","PERSON_VISIT","PIECE"])}</>}
 {kind==="COST"&&<><Picker name="category" initial={row?.category_id?{id:String(row.category_id),label:val("category")}:undefined}/>
 {field("behavior",false,["UNKNOWN","FIXED","VARIABLE","MIXED"])}{field("amount")}<Picker name="replaces" initial={row?.replaces?{id:val("replaces"),label:"#"+val("original")}:undefined}/>
 <details open={!!row?.rate}><summary>{tr("按实际消耗计价（金额留空）","Verified usage × rate (leave amount blank)")}</summary>{field("rate")}{field("rateFrom")}{field("rateTo")}{field("rateBasis")}</details></>}
 {kind==="REVIEW"&&<>{field("expected",true)}{field("checked",true)}{field("limitations",true)}{field("conclusion",true,["INSUFFICIENT","INCOMPLETE","SCOPED"])}</>}</>}
 </div>}
 {op==="reverse"&&field("adjustment",true)}
 {op==="allocate"&&<><p>{tr("提交整套新分配，确认后替代原分配。零行将全部转回未分配。","Replace the whole allocation on approval. Zero rows release the full amount.")} {row?.currency} {row?.amount}</p>
 {Array.from({length:count},(_,i)=><div key={i} className={css.filters}><Context kind="split" index={i}/>{field("amount",true,undefined,"amount"+i)}</div>)}
 <div className={css.row}><button type="button" aria-label={tr("新增目标","Add target")} className="secondary-button" disabled={count>=20} onClick={()=>resize(count+1)}>＋</button><button type="button" aria-label={tr("移除目标","Remove target")} className="secondary-button" disabled={!count} onClick={()=>resize(count-1)}>−</button></div></>}
 {field("reason",true)}{error&&<p role="alert">{error}</p>}
 <div className={css.row}><button disabled={busy} className="primary-button">{busy?"…":tr("确认保存","Save")}</button><button disabled={busy} className="secondary-button" type="button" onClick={back}>{tr("取消","Cancel")}</button></div></form>;
}

const tabs=["overview","COST","USAGE","categories","REVIEW","commissions"];
function Workspace({query}:{query:string}){
 const {tr,l}=useText(),{t}=useI18n();
 const [data,load]=useState<CostData|Pick<CostData,"profiles">>(),[error,fail]=useState<ApiClientError>(),[editor,open]=useState<{op:string;row?:Row}>();
 const params=new URLSearchParams(query),page=Number(params.get("page")||1);
 useEffect(()=>{
  const c=new AbortController();
  const q=new URLSearchParams(query);
  for(const [k,v] of [...q])if(!v)q.delete(k);
  apiFetch<CostData>(endpoint+"?"+q,{cache:"no-store",signal:c.signal}).then(load).catch(err=>{if(!c.signal.aborted)fail(err instanceof ApiClientError?err:new ApiClientError("COST_UNAVAILABLE",500));});
  return ()=>c.abort();
 },[query]);
 if(error?.status===403)return <div className="page-stack"><PageHeader title={t("ia.productCosts")}/><FinanceGuidance failure={error} root={root}/></div>;
 if(!data)return <section className="surface" role="status">{error?<button onClick={()=>location.reload()}>{tr("读取失败，重试","Load failed. Retry")}</button>:t("common.loading")}</section>;
 if(!("info" in data))return <section className="surface page-stack"><h2>{tr("选择报告主体","Select reporting entity")}</h2>{data.profiles.map(x=><a className="secondary-button" key={x.entity} href={root+"?"+query+"&entity="+x.entity}>{x.name}</a>)}</section>;
 const {rows,info,summary,events,splits}=data;
 const r=params.has("focus")?rows[0]:undefined,view=String(r?.kind??params.get("view")??"overview");
 const button=(op:string,row?:Row)=><button className="secondary-button" key={op} onClick={()=>open({op,row})}>{l(op)}</button>;
 const status=(a:Row)=>l(a.status==="SCOPED"&&!a.valid?"stale":String(a.status));
 const href=(k:string)=>root+"?entity="+info.entity+"&view="+k+["product","cohort","plan"].filter(n=>params.get(n)&&!(n==="plan"&&k==="commissions")).map(n=>"&"+n+"="+params.get(n)).join("");
 const paging=(n:number)=>{const q=new URLSearchParams(query);q.set("page",String(n));return root+"?"+q;};
 const action=!r&&!editor&&(view==="REVIEW"?info.checker&&button("review"):info.maker&&(view==="categories"?button("category"):["COST","USAGE"].includes(view)&&button("create")));
 return <div className={"page-stack "+css.workspace}>
 <PageHeader title={t("ia.productCosts")} description={info.name+" · "+tr("管理发生口径，按币种分别核对。佣金另列。","Management costs by currency. Commission is separate.")} actions={action}/>
 <div className={css.row}>{data.profiles.length>1&&<a href={root}>{tr("切换主体","Switch entity")}</a>}
 <a href={"/product-economics?entity="+info.entity+["product","cohort","currency","from","to"].map(k=>{
 const value=r?.[{from:"starts",to:"ends",product:"product_id",cohort:"cohort_id"}[k]??k]||params.get(k);
 return value?"&"+k+(["product","cohort"].includes(k)?"s":"")+"="+encodeURIComponent(String(value)):"";
 }).join("")}>{t("ia.productEconomics")}</a></div>
 <nav className={css.tabs}>{tabs.map(k=><a key={k} href={href(k)} aria-current={view===k?"page":undefined}>{l(k)}</a>)}</nav>
 {editor&&<Editor data={data} row={editor.row} op={editor.op} kind={view} back={()=>open(undefined)}/>}
 {!editor&&!r&&view!=="categories"&&<form action={root} className={"surface "+css.filters}>
 <input type="hidden" name="view" value={view}/><input type="hidden" name="entity" value={info.entity}/>
 {params.get("product")?<><input type="hidden" name="product" value={params.get("product")!}/>{["cohort","plan"].map(k=>params.get(k)&&<input key={k} type="hidden" name={k} value={params.get(k)!}/>)}<a href={"/products?focus="+params.get("product")}>{tr("已限定业务范围","Filtered scope")} · {data.scopeLabel||l("product")}</a></>:<Context kind="filter"/>}
 <label className="field"><span>{l("starts")}</span><DateInput name="from" defaultValue={params.get("from")??""}/></label>
 <label className="field"><span>{l("ends")}</span><DateInput name="to" defaultValue={params.get("to")??""}/></label>
 {view!=="USAGE"&&<label className="field"><span>{l("currency")}</span><select name="currency" defaultValue={params.get("currency")??""}><option value="">—</option>{info.currencies.map(c=><option key={c}>{c}</option>)}</select></label>}
 {view!=="commissions"&&<label className="field"><span>{l("status")}</span><select name="status" defaultValue={params.get("status")??""}><option value="">—</option>{(view==="REVIEW"?["INCOMPLETE","INSUFFICIENT"]:view==="USAGE"?["DRAFT","PENDING","VERIFIED","VOID"]:["DRAFT","PENDING","POSTED","ALLOCATING","REVERSING","REVERSED","VOID"]).map(k=><option key={k} value={k}>{l(k)}</option>)}</select></label>}
 <div className={css.actions}><button className="primary-button">{tr("筛选","Filter")}</button><a className="secondary-button" href={root+"?entity="+info.entity+"&view="+view}>{tr("重置","Reset")}</a></div></form>}
 {!editor&&view==="overview"&&<section className={"surface "+css.panel}><h2>{tr("期间内已确认净额","Confirmed net within period")}</h2>
 <p>{tr("仅含完整落入期间的记录。产品汇总只含本产品归属，明细列出原始来源全额。","Fully contained periods only. Product totals use attributed shares. Rows show whole sources.")}</p>
 <div className={css.stats}>{summary.map(s=><div key={String(s.currency)}><strong>{s.currency} {s.net}</strong>{s.remaining!=null&&<span>{l("remaining")} · {s.remaining}</span>}</div>)}</div>
 {!summary.length&&<p>{tr("无可核实金额","No confirmed amount available")}</p>}</section>}
 {view==="commissions"&&<p>{tr("可见净应计，按发生日筛选。无报告主体，不并入上方管理成本。","Visible net accruals by date. Entity unavailable, excluded from management costs.")} <a href="/commissions">{tr("查看渠道台账","Channel ledger")}</a></p>}
 {view==="REVIEW"&&<p>{tr("仅限指定范围全部非佣金类别。历史结论仅原复核人可核实有效性。","All non-commission categories in scope only. Only the original reviewer can validate a previous conclusion.")}</p>}
 {!editor&&!r&&!rows.length&&<div className={css.empty}>{tr("当前范围无可见记录，请核对筛选条件。","No visible records. Check the filters.")}</div>}
 {!editor&&!r&&rows.map(a=>view==="categories"?<section className={"surface "+css.row} key={a.id}><strong>{a.parent} {a.title}</strong> {a.description} · {a.enabled?tr("启用","Enabled"):tr("已归档","Archived")}{info.maker&&<button className="secondary-button" onClick={()=>open({op:"category",row:a})}>{tr("维护","Manage")}</button>}</section>:
 view==="commissions"?<div className={"surface "+css.row} key={a.id}>{a.accrued_at} · {a.product||tr("无法归属","Unattributed")} {a.cohort} · {a.currency} {a.net} · {tr("币种净额","Currency net")} {a.total}</div>:
 <a className={css.project} href={root+"?focus="+a.id} key={a.id}><div className={css.row}><strong>#{a.number} · {a.title}</strong><span className={css.tag}>{status(a)}</span> {a.category} {a.product||tr("未指定产品","No direct product")} {a.cohort}
 <strong style={{marginInlineStart:"auto",fontVariantNumeric:"tabular-nums"}}>{a.currency} {a.amount??a.quantity} {a.unit&&l(String(a.unit))}</strong></div>
 <small>{a.starts??"—"} → {a.ends??"—"} · {a.document} {a.line} {a.kind==="USAGE"?(a.priced?tr("已计价","Costed"):tr("未计价","Unpriced")):a.remaining!=null?l("remaining")+" "+a.remaining:""}</small></a>)}
 {r&&<><section className={"surface "+css.panel}><h2>#{r.number} · {r.title} · {status(r)}</h2>
 <div className={css.grid}>{Object.keys(labels).filter(k=>!["title","status","number","replaces"].includes(k)&&r[k]!=null&&r[k]!=="").map(k=><div key={k}><small>{l(k)}</small><p>{["behavior","unit"].includes(k)?l(String(r[k])):String(r[k])}</p></div>)}</div>
 {r.status==="ALLOCATING"&&!splits.some(s=>s.batch===r.revision)&&<p>{tr("本次提案将撤销全部有效分配。","This proposal releases all active allocations.")}</p>}
 <div className={css.row}>{r.product_id&&<a href={"/products?focus="+r.product_id}>{l("product")}</a>}{r.plan_id&&<a href={"/product-operations?focus="+r.plan_id}>{l("plan")}</a>}
 {r.usage_id&&<a href={root+"?focus="+r.usage_id}>{l("usage")} · {l(String(r.actual_unit))}</a>}{r.replaces&&<a href={root+"?focus="+r.replaces}>{l("original")}</a>}</div>
 {splits.map((s,i)=><p key={i}>R{s.batch} · {s.batch===r.allocation&&r.status!=="REVERSED"?tr("生效","Active"):s.batch===r.revision?tr("提案","Proposed"):tr("历史","Historical")} · {s.product} {s.cohort} · {r.currency} {s.amount}</p>)}
 {!editor&&<div className={css.row}>
 {info.maker&&r.status==="DRAFT"&&r.mine&&["edit","submit","void"].map(k=>button(k,r))}
 {info.maker&&r.status==="VERIFIED"&&button("void",r)}
 {info.maker&&r.status==="POSTED"&&<>{!r.product_id&&button("allocate",r)}{button("reverse",r)}</>}
 {info.checker&&!r.mine&&["PENDING","ALLOCATING","REVERSING"].includes(String(r.status))&&["confirm","reject"].map(k=>button(k,r))}
 </div>}</section>
 <section className={"surface "+css.panel}><h2>{tr("核验与历史","Evidence & history")}</h2>{events.map(e=><p key={String(e.revision)}>R{e.revision} · {l(String(e.action))} · {e.performer} · {e.recorded} · {e.reason} {e.delta!=null&&r.currency} {e.delta} {e.effective}</p>)}</section></>}
 <div className={css.row}>{page>1&&<a href={paging(page-1)}>←</a>}{data.more&&<a href={paging(page+1)}>→</a>}</div>
 </div>;
}
export function CostWorkspace(){
 const query=useSearchParams().toString();
 return <Workspace key={query} query={query}/>;
}
