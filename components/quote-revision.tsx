"use client";
import {useState,useEffect,useRef} from "react";
import {AccessibleDrawer,InlineMessage} from "./ui";
import {useI18n} from "./i18n-provider";
import {apiFetch,ApiClientError} from "@/lib/api-client";
import type {QuoteRecord} from "@/lib/phase2-repository";

type History={items:{version:number;total:string;quantity:string|null;note:string|null}[];more:boolean};
export function QuoteRevision({quote,onClose,onSaved}:{quote:QuoteRecord;onClose:()=>void;onSaved:()=>void}){
 const [page,setPage]=useState(1),[history,setHistory]=useState<History>(),[error,fail]=useState(""),[pending,setPending]=useState(false);
 const sending=useRef(false),retry=useRef<{content:string;requestKey:string}|null>(null);
 const en=useI18n().locale==="en",t=(a:string,b:string)=>en?b:a;
 useEffect(()=>{
  const c=new AbortController();
  apiFetch<History>("/api/quote-revisions?id="+quote.id+"&page="+page,{signal:c.signal,cache:"no-store"})
   .then(h=>{if(!c.signal.aborted)setHistory(h)}).catch(()=>{if(!c.signal.aborted)fail(en?"Reload to check access.":"请刷新并核对权限。")});
  return ()=>c.abort();
 },[quote.id,page,en]);
 async function save(form:HTMLFormElement){
  if(sending.current)return;
  const fields={id:quote.id,revision:quote.revision,...Object.fromEntries(new FormData(form))},content=JSON.stringify(fields);
  if(retry.current?.content!==content)retry.current={content,requestKey:crypto.randomUUID()};
  setPending(true);sending.current=true;fail("");
  try{
   await apiFetch("/api/quote-revisions",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({...fields,requestKey:retry.current.requestKey})});
   onSaved();
  }catch(e){
   fail(e instanceof ApiClientError&&e.status<500?t("请核对金额、报价状态与最新版本。","Check amounts, status and current version."):t("结果未知，请保持内容不变重试。","Outcome unknown. Retry without changes."));
  }finally{setPending(false);sending.current=false}
 }
 const canEdit=page===1&&["DRAFT","REJECTED"].includes(quote.status);
 return <AccessibleDrawer pending={pending} onClose={onClose} guardChanges title={t("报价版本","Quote versions")} eyebrow={quote.number}>
 {error&&<InlineMessage type="error">{error}</InlineMessage>}
 {history?.items.map(v=><p key={v.version}><b>V{v.version} · {v.total} {quote.currency}</b> {v.quantity&&" · "+v.quantity+t(" 包"," packages")} {v.note}</p>)}
 {page>1&&<button className="secondary-button" onClick={()=>setPage(page-1)}>{t("上一页","Previous")}</button>}
 {history?.more&&<button className="secondary-button" onClick={()=>setPage(page+1)}>{t("下一页","Next")}</button>}
 {canEdit&&!!history?.items.length&&<form className="detail-section" onSubmit={e=>{e.preventDefault();void save(e.currentTarget)}}>
 <h3>{t("修订为","Revise to")} V{quote.version+1}</h3>
 <p>{t("小计是全部数量的折前总额。保存后须重新确认服务定义，折扣由另一人审核。","Enter the total before discount for all units. Reconfirm the specification. Discounts require independent approval.")}</p>
 <div className="form-grid">
 <label className="field">{t("小计","Subtotal")} · {quote.currency}<input name="subtotal" inputMode="decimal" required defaultValue={quote.subtotal}/></label>
 <label className="field">{t("折扣金额","Discount amount")} · {quote.currency}<input name="discount" inputMode="decimal" required defaultValue={quote.discount}/></label>
 <label className="field">{t("服务包数量","Packages")}<input type="number" min="1" max="99999" name="quantity" readOnly={!!quote.bundleId} required defaultValue={history.items.find(v=>v.version===quote.version)?.quantity||1}/></label>
 </div>
 <label className="field">中文条款<textarea name="zh" maxLength={2000} defaultValue={quote.termsZh}/></label>
 <label className="field">English terms<textarea name="en" maxLength={2000} defaultValue={quote.termsEn}/></label>
 <label className="field">{t("修订理由","Change reason")}<input name="reason" required maxLength={500}/></label>
 <button disabled={pending} className="primary-button">{t("保存新版本","Save new version")}</button></form>}
 </AccessibleDrawer>;
}
