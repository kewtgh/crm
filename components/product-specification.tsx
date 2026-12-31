"use client";
import {useEffect,useState,type FormEvent} from "react";
import {apiFetch} from "@/lib/api-client";
import {attributes,fields,kinds,formats,measures,units,type Design,type Part,type Definition,type SpecPage} from "@/lib/product-specification";
import {PageHeader} from "./workspace-heading";
import css from "./research.module.css";

import {api,link,useLabels,useCommand,display} from "./specification-reference";

const panel="surface "+css.panel;
function Editor({product,base,close}:{product:string;base?:Definition;close:()=>void}){
 const {l,tr}=useLabels(),{execute,busy,error}=useCommand(),editing=base?.status==="DRAFT";
 const [draft,set]=useState<Design>({title:base?.title??"",brief:editing?base!.brief:{...base?.brief,change:""},sections:base?.sections??[]});
 const [tab,choose]=useState<string>("brief");
 const update=(id:string,patch:Partial<Part>)=>set({...draft,sections:draft.sections.map(p=>p.id===id?{...p,...patch}:p)});
 const move=(p:Part,by:number)=>{
  const parts=draft.sections.slice(),group=parts.filter(x=>x.kind===p.kind),other=group[group.indexOf(p)+by];
  if(!other)return;
  const a=parts.indexOf(p),b=parts.indexOf(other);
  parts[a]=other;parts[b]=p;set({...draft,sections:parts});
 };
 const options=(key:string,items:readonly string[],value:string,change:(s:string)=>void)=><label className="field"><span>{l(key)}</span>
  <select value={value||""} onChange={e=>change(e.target.value)}><option value="">—</option>{items.map(k=><option key={k} value={k}>{l(k)}</option>)}</select></label>;
 function input(key:string,value:string|number,change:(v:string)=>void,num=false){
  return <label key={key} className="field"><span>{l(key)}</span><input name={key} type={num?"number":"text"} min={num?1:undefined} max={num?100000:undefined} maxLength={key==="title"?120:600} value={value??""} onChange={e=>change(e.target.value)}/></label>;
 }
 function save(e:FormEvent<HTMLFormElement>){
  e.preventDefault();
  const clean=(o:object)=>Object.fromEntries(Object.entries(o).filter(([,v])=>v!==""&&v!==undefined));
  void execute({op:"save",confirmed:true,product,...editing?{id:base!.id,revision:base!.revision}:{previous:base?.id},
   title:draft.title,brief:clean(draft.brief),sections:draft.sections.map(p=>({...p,properties:clean(p.properties)}))},id=>location.assign(link(product,id)));
 }
 const visible=draft.sections.filter(x=>x.kind===tab);
 return <form onSubmit={save} className={panel}>
 <div className={css.grid}>{input("title",draft.title,v=>set({...draft,title:v}))}
 {options("format",formats,draft.brief.format,v=>set({...draft,brief:{...draft.brief,format:v}}))}</div>
 <div className={css.row}>{["brief",...kinds].map(k=><button type="button" key={k} aria-pressed={k===tab} className={k===tab?"primary-button":"secondary-button"} onClick={()=>choose(k)}>{l(k)} {k!=="brief"&&draft.sections.filter(p=>p.kind===k).length}</button>)}</div>
 {tab==="brief"?<div className={css.grid}>{fields.map(k=>input(k,draft.brief[k],v=>set({...draft,brief:{...draft.brief,[k]:v}})))}</div>:<>
 {visible.map((p,index)=>{
  const props=p.properties,patch=(k:string,v:string|number|boolean)=>update(p.id,{properties:{...props,[k]:v}});
  const parents=draft.sections.filter(x=>tab==="module"?x.kind==="stage":tab==="deliverable"?["module","stage"].includes(x.kind):tab==="standard"&&["deliverable","module"].includes(x.kind));
  const used=draft.sections.some(x=>x.parent===p.id||x.stages?.some(s=>s.stage===p.id));
  return <fieldset className={panel} key={p.id}><legend>{l(tab)} {index+1}</legend>
   <div className={css.grid}><label className="field"><span>{tr("名称","Name")}</span><input name="part" value={p.title} maxLength={120} onChange={e=>update(p.id,{title:e.target.value})}/></label>
   {parents.length>0&&<label className="field"><span>{l("parent")}</span><select name="parent" value={p.parent??""} onChange={e=>update(p.id,{parent:e.target.value||undefined,stages:p.stages?.filter(x=>x.stage!==e.target.value)})}><option value="">—</option>{parents.map(x=><option key={x.id} value={x.id}>{l(x.kind)} · {x.title}</option>)}</select></label>}
   {tab==="module"&&parents.filter(x=>x.id!==p.parent).map(x=>{
    const links=p.stages??[], selected=links.find(a=>a.stage===x.id);
    return <div key={x.id}><label><input type="checkbox" checked={!!selected} onChange={()=>update(p.id,{stages:selected?links.filter(a=>a!==selected):[...links,{stage:x.id}]})}/> {tr("同时适用于","Also applies to")} {x.title}</label>
     {selected&&input("applicability",selected.condition??"",condition=>update(p.id,{stages:links.map(a=>a===selected?{...a,condition:condition||undefined}:a)}))}</div>;
   })}
   {attributes.filter(k=>tab==="module"||!["skills","resources","frequency"].includes(k)&&!(tab==="stage"&&k==="unit")).map(k=>input(k,String(props[k]??""),v=>patch(k,v)))}
   {tab!=="stage"&&input("quantity",String(props.quantity??""),v=>patch("quantity",v?Number(v):""),true)}
   {tab==="module"&&<>{input("duration",String(props.duration??""),v=>patch("duration",v?Number(v):""),true)}{options("durationUnit",units,String(props.durationUnit??""),v=>patch("durationUnit",v))}</>}
   {tab==="standard"&&options("measure",measures,String(props.measure??""),v=>patch("measure",v))}
   {["module","deliverable"].includes(tab)&&[tab==="module"?"optional":"manual"].map(k=><label key={k}><input type="checkbox" checked={!!props[k]} onChange={e=>patch(k,e.target.checked)}/> {l(k)}</label>)}
   </div><div className={css.row}>
   <button type="button" className="secondary-button" disabled={!index} onClick={()=>move(p,-1)}>{tr("上移","Move up")}</button>
   <button type="button" className="secondary-button" disabled={index===visible.length-1} onClick={()=>move(p,1)}>{tr("下移","Move down")}</button>
   <button type="button" className="secondary-button" disabled={used} onClick={()=>set({...draft,sections:draft.sections.filter(x=>x.id!==p.id)})}>{used?tr("先解除子项关联","Unlink children first"):tr("删除","Remove")}</button></div>
  </fieldset>;
 })}
 <button type="button" className="secondary-button" disabled={draft.sections.length>=80} onClick={()=>set({...draft,sections:[...draft.sections,{id:crypto.randomUUID(),title:"",kind:tab as Part["kind"],properties:{}}]})}>+ {l(tab)}</button>
 </>}
 <label><input type="checkbox" required/> {tr("确认仅包含机构独立确认的非个人定义，不含受限研究材料。","Only independently confirmed non-personal terms, without restricted research.")}</label>
 {error&&<p role="alert">{error}</p>}<div className={css.row}><button className="primary-button" disabled={busy}>{l("save")}</button><button type="button" className="secondary-button" disabled={busy} onClick={close}>{tr("取消","Cancel")}</button></div>
 </form>;
}

function Comparison({a,b}:{a:Definition;b:Definition}){
 const {l,tr}=useLabels();
 const describe=(v:Definition)=>{
  const values=new Map<string,[string,string]>();
  values.set("title",[l("title"),v.title]);
  for(const k of [...fields,"format"])values.set(k,[l(k),k==="format"?l(v.brief[k]||""):v.brief[k]]);
  v.sections.forEach((s,index)=>{
   const text=Object.keys(s.properties).sort().map(k=>l(k)+" "+l(String(s.properties[k]))).join(" · ");
   values.set(s.id,[l(s.kind),[index+1,s.title,v.sections.find(x=>x.id===s.parent)?.title,...(s.stages??[]).map(a=>[v.sections.find(x=>x.id===a.stage)?.title,a.condition].join(' ')),text].filter(Boolean).join(" · ")]);
  });
  return values;
 };
 const old=describe(a),next=describe(b);
 const changes=[...new Set([...old.keys(),...next.keys()])].filter(k=>old.get(k)?.[1]!==next.get(k)?.[1]);
 return <section className={panel}><h2>{l("compare")} · V{a.version} → V{b.version}</h2>
 {!changes.length&&<p>{tr("内容相同","Identical contents")}</p>}
 {changes.map(k=><div key={k}><b>{(old.get(k)||next.get(k))?.[0]}</b><div className={css.pair}><p>V{a.version} · {old.get(k)?.[1]||"—"}</p><p>V{b.version} · {next.get(k)?.[1]||"—"}</p></div></div>)}</section>;
}
function Details({v}:{v:Definition}){
 const {l,tr}=useLabels();
 const val=(x:unknown)=>typeof x==="boolean"?(x?tr("是","Yes"):tr("否","No")):String(x);
 return <>
 <section className={panel}><div className={css.row}><h2>{display(v)}</h2><span className={css.tag}>{l(v.status)}</span>
 <small>{v.author} · {v.published_at?.slice(0,10)||tr("未发布","Unpublished")}</small></div>
 <div className={css.grid}>{["format",...fields].filter(k=>v.brief[k]).map(k=><div key={k}><small>{l(k)}</small><p>{k==="format"?l(v.brief[k]):v.brief[k]}</p></div>)}</div></section>
 {kinds.map(k=>{
  const rows=v.sections.filter(s=>s.kind===k);
  if(!rows.length)return null;
  return <section key={k} className={panel}><h2>{l(k)} · {rows.length}</h2><div className={css.grid}>
   {rows.map((s,i)=><article className={css.lane} key={s.id}><h3>{i+1}. {s.title}</h3>
    {s.parent&&<small>↳ {v.sections.find(x=>x.id===s.parent)?.title}</small>}
    {s.stages?.map(a=><small key={a.stage}>↳ {v.sections.find(x=>x.id===a.stage)?.title} {a.condition}</small>)}
    {Object.entries(s.properties).map(([key,x])=><div key={key}><small>{l(key)}</small><p>{["durationUnit","measure"].includes(key)?l(val(x)):val(x)}</p></div>)}
   </article>)}</div></section>;
 })}
 {v.events.length>0&&<section className={panel}><h2>{l("events")}</h2>{v.events.map((event,i)=><div key={i}><b>{l(event.action)}</b> · {event.actor} · {event.recorded.slice(0,10)}<p>{event.reason}</p></div>)}</section>}
 </>;
}
export function SpecificationWorkspace({product,focus,compare,page}:{product:string;focus?:string;compare?:string;page:number}){
 const {l,tr,zh}=useLabels(),{busy,error,execute}=useCommand();
 const [data,set]=useState<SpecPage>(),[failed,fail]=useState(false),[op,act]=useState("");
 useEffect(()=>{
  const c=new AbortController();
  apiFetch<SpecPage>(api+"?"+new URLSearchParams({product,page:String(page),...focus?{focus}:{},...compare?{compare}:{}}),{signal:c.signal,cache:"no-store"})
   .then(set).catch(()=>{if(!c.signal.aborted)fail(true);});
  return ()=>c.abort();
 },[product,focus,compare,page]);
 const back=<a className="secondary-button" href={"/products?focus="+product}>{tr("产品详情","Product details")}</a>;
 if(!data)return <section className={panel}>{failed?<p role="alert">{tr("无法读取定义，请核对权限或刷新。","Unavailable. Check access or refresh.")}</p>:<p role="status">{tr("加载中…","Loading…")}</p>}{back}</section>;
 const v=data.selected;
 const actions=data.manage&&v?[
  ...v.status==="DRAFT"&&v.mine?["save","submit"]:[],
  ...v.status==="IN_REVIEW"&&!v.mine?["approve","return"]:[],
  ...v.status==="APPROVED"?["publish"]:[],
  ...v.status==="PUBLISHED"?["retire"]:[],
  ...data.working?.id===v.id?["cancel"]:[]
 ]:[];
 const create=data.manage&&!data.working&&(!data.latest||v?.id===data.latest.id);
 return <div className={"page-stack "+css.workspace}>
 <PageHeader title={(zh?data.product.zh:data.product.en)||data.product.zh||data.product.en} eyebrow={l("design")}
 description={tr("标准服务参考。实际购买范围以合同约定为准。","Standard services. The contract governs purchased scope.")}
 actions={<div className={css.row}>{back}{data.strategy&&<a className="secondary-button" href={"/product-strategy?kind=strategy&focus="+data.strategy}>{tr("获批战略","Approved strategy")}</a>}</div>}/>
 {op==="save"?<Editor product={product} base={v?.status==="DRAFT"||v?.published_at?v:undefined} close={()=>act("")}/>:<>
 <div className={css.pair}>{[data.current,data.working].map((s,i)=><section className={panel} key={i}><small>{i?tr("准备中","In preparation"):tr("当前正式版本","Current release")}</small>
 {s?<a className={css.source} href={link(product,s.id)}>{display(s)} · {l(s.status)}</a>:<b>{tr("暂无","None")}</b>}</section>)}</div>
 {!op?<div className={css.row}>
 {create&&<button className="primary-button" onClick={()=>act("save")}>{data.latest?tr("基于此版本修订","Revise this version"):tr("新建定义","New specification")}</button>}
 {actions.map(a=><button key={a} className={["submit","approve","publish"].includes(a)?"primary-button":"secondary-button"} onClick={()=>act(a)}>{a==="save"?tr("编辑草稿","Edit draft"):l(a)}</button>)}
 {v?.previous_id&&<a href={link(product,v.id)+"&compare="+v.previous_id}>{l("compare")}</a>}
 <a href="#spec-history">{l("history")}</a></div>:v&&<form className={panel} onSubmit={e=>{
  e.preventDefault();void execute({op,product,id:v.id,revision:v.revision,reason:new FormData(e.currentTarget).get("reason")},id=>location.assign(link(product,id)));
 }}>
 <h2>{l(op)} · {display(v)}</h2><label className="field"><span>{tr("操作理由","Reason")}</span><input name="reason" maxLength={300} required/></label>
 {error&&<p role="alert">{error}</p>}
 <div className={css.row}><button className="primary-button" disabled={busy}>{tr("确认","Confirm")}</button><button className="secondary-button" type="button" disabled={busy} onClick={()=>act("")}>{tr("取消","Cancel")}</button></div></form>}
 {data.comparison&&v&&<Comparison a={data.comparison} b={v}/>}
 {v?<Details v={v}/>:<section className={"surface "+css.empty}>{tr("暂无可用服务定义","No available specification")}</section>}
 <section className={panel} id="spec-history"><h2>{l("history")}</h2>
 {data.history.map(s=><div className={css.row} key={s.id}><a href={link(product,s.id)}>{display(s)}</a><span className={css.tag}>{l(s.status)}</span>
 {v&&s.id!==v.id&&<a href={link(product,v.id)+"&compare="+s.id}>{l("compare")}</a>}</div>)}
 <div className={css.row}>{page>1&&<a href={link(product,focus)+"&page="+(page-1)+"#spec-history"}>{tr("上一页","Previous")}</a>}{page}{data.more&&<a href={link(product,focus)+"&page="+(page+1)+"#spec-history"}>{tr("下一页","Next")}</a>}</div></section>
 </>}
 </div>;
}
