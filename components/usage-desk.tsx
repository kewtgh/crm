"use client";
import {useEffect,useRef,useState} from "react";
import {useRouter,useSearchParams} from "next/navigation";
import {apiFetch,ApiClientError} from "@/lib/api-client";
import {useI18n} from "./i18n-provider";
import {PageHeader} from "./workspace-heading";
import {DateInput} from "./date-input";
import css from "./research.module.css";

type Entry={id:string;revision:number;title:string;status:string;quantity:string;unit:string;occurred:string};
type Usage={duty:string;options:{duty:string;caption:string}[];entries:Entry[];more:boolean};
const root="/product-operations",api="/api/product-operations?view=usage";
export function UsageDesk(){
 const search=useSearchParams().toString();
 return <Desk key={search} search={search}/>;
}
function Desk({search}:{search:string}){
 const router=useRouter();
 const {locale,t}=useI18n(),tr=(a:string,b:string)=>locale==="zh-CN"?a:b;
 const [data,set]=useState<Usage>(),[error,fail]=useState(""),[busy,wait]=useState(false);
 const last=useRef({content:"",requestKey:"",busy:false});
 const params=new URLSearchParams(search),page=Number(params.get("page")||1);
 const unit:Record<string,string>={HOUR:tr("小时","Hours"),DAY:tr("天","Days"),PIECE:tr("件","Pieces"),SESSION:tr("服务次数","Sessions"),PERSON_VISIT:tr("人次","Visits")};
 const status:Record<string,string>={DRAFT:tr("草稿","Draft"),PENDING:tr("待核验","Pending"),VERIFIED:tr("已核验","Verified"),VOID:tr("已撤销","Void")};
 useEffect(()=>{
  const controller=new AbortController();
  apiFetch<Usage>(api+"&"+search,{signal:controller.signal,cache:"no-store"}).then(set).catch(()=>{
   if(!controller.signal.aborted)fail(locale==="zh-CN"?"请核对当前指派或重新加载。":"Check your assignment or reload.");
  });
  return ()=>controller.abort();
 },[search,locale]);
 const link=(n:number)=>root+"?duty="+data?.duty+"&page="+n;
 async function send(fields:Record<string,unknown>){
  if(!data||last.current.busy)return;
  const content=JSON.stringify(fields);
  if(content!==last.current.content)last.current={content,requestKey:crypto.randomUUID(),busy:false};
  last.current.busy=true;wait(true);fail("");
  try{
   await apiFetch(api,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...fields,duty:data.duty,requestKey:last.current.requestKey})});
   window.location.replace(link(1));
  }catch(e){
   fail(e instanceof ApiClientError&&e.status<500?tr("请核对指派、凭据编号、日期和数量。","Check assignment, source reference, date and quantity."):tr("结果未知，保持原内容重试。","Outcome unknown. Retry unchanged."));
   last.current.busy=false;wait(false);
  }
 }
 return <div className={css.grid} style={{gridTemplateColumns:"minmax(0,1fr)"}}>
 <PageHeader title={t("ia.productOperations")} description={tr("登记本人负责的实际消耗，提交独立核验。请勿填写个人资料及薪酬。","Record actual consumption for independent verification. Exclude personal and payroll details.")}/>
 {error&&<p role="alert">{error} <a href={root}>{tr("返回","Return")}</a></p>}
 {data?<><form className={"surface "+css.panel} onSubmit={e=>{e.preventDefault();void send({op:"create",...Object.fromEntries(new FormData(e.currentTarget))});}}>
 <h2>{tr("登记实际消耗","Record consumption")}</h2>
 <label className="field"><span>{tr("运营计划及主体","Plan and reporting entity")}</span>
 <select value={data.duty} disabled={busy} onChange={e=>router.push(root+"?duty="+e.target.value)}>{data.options.map(d=><option value={d.duty} key={d.duty}>{d.caption.split(" · ").filter((part,i,parts)=>i>=3||part!==parts[i-1]).join(" · ")}</option>)}</select></label>
 <div className={css.grid}>{[["title",tr("资源名称","Resource")],["quantity",tr("实际数量","Quantity")],["document",tr("消耗凭据编号","Source reference")],["basis",tr("核验依据","Evidence")]].map(([name,label])=>
 <label className="field" key={name}><span>{label}</span><input name={name} inputMode={name==="quantity"?"decimal":undefined} required maxLength={80}/></label>)}
 <label className="field"><span>{tr("计量单位","Unit")}</span><select name="unit">{Object.entries(unit).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label>
 <label className="field"><span>{tr("实际发生日","Date incurred")}</span><DateInput name="occurred" required/></label></div>
 <button disabled={busy} className="primary-button">{tr("保存草稿","Save draft")}</button></form>
 <section className={"surface "+css.panel}><h2>{tr("我的登记","My records")}</h2>
 {!data.entries.length&&<p>{tr("尚无登记","No entries")}</p>}
 {data.entries.map(r=><div className={css.row} key={r.id}><b>{r.title}</b> {r.occurred} · {r.quantity} {unit[r.unit]} · {status[r.status]}
 {r.status==="DRAFT"&&<button disabled={busy} className="secondary-button" onClick={()=>send({op:"submit",id:r.id,revision:r.revision})}>{tr("提交核验","Submit for verification")}</button>}</div>)}
 {page>1&&<a href={link(page-1)}>{tr("上一页","Previous")}</a>} {data.more&&<a href={link(page+1)}>{tr("下一页","Next")}</a>}</section></>:!error&&<p role="status">{tr("加载中","Loading")}</p>}
 </div>;
}
