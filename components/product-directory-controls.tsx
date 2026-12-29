"use client";

import {useCallback,useEffect,useRef,useState} from "react";
import type {Directory} from "@/lib/product-directory";
import type {ProductRecord,ProductPurchaser} from "@/lib/product-repository";
import {apiFetch} from "@/lib/api-client";
import {SearchableSelect} from "./ui";
import {useI18n} from "./i18n-provider";

export type WindowState=Record<string,number>;

// Only the catalogue route supplies a server window. Embedded editors can still
// be given their own complete product set.
export function useDirectory(initial:Directory|undefined, search:string,status:string,page:number,size:number,board:boolean){
  const [data,setData]=useState(initial);
  const [failure,setFailure]=useState(false);
  const [windows,setWindows]=useState<WindowState>({});
  const [currency,setCurrency]=useState("");
  const params=new URLSearchParams({search,status,page:String(page),size:String(size),board:board?"1":"0"});
  if(currency)params.set("currency",currency);
  for(const [k,n] of Object.entries(windows))params.set(k,String(n));
  const key=params.toString();
  const [loaded,setLoaded]=useState(key);
  const version=useRef(0);
  const refresh=useCallback(async(signal?:AbortSignal)=>{
    const generation=++version.current;
    try{
      const result=await apiFetch<Directory>("/api/product-directory?"+key,{signal});
      if(generation!==version.current||signal?.aborted)return;
      setData(result);setLoaded(key);setFailure(false);
    }catch(error){
      if(generation===version.current&&!signal?.aborted){setFailure(true);throw error}
    }
  },[key]);
  useEffect(()=>{
    if(!initial||key===loaded&&!failure)return;
    const controller=new AbortController();
    const timer=window.setTimeout(()=>void refresh(controller.signal).catch(()=>{}),220);
    return ()=>{controller.abort();window.clearTimeout(timer)};
  },[initial,key,loaded,refresh,failure]);
  return {data,refresh,failure,loading:!!initial&&key!==loaded,windows,
    reset:()=>setWindows({}),
    move:(lane:string,n:number)=>setWindows(x=>({...x,[lane]:n})),
    changeCurrency:(s:string)=>{setCurrency(s);setWindows(x=>({...x,leaders:1}))}};
}

export function ProductPicker({value,activeOnly,onChange}:{value:string;activeOnly?:boolean;onChange:(p:ProductRecord|null)=>void}){
  const {locale,t}=useI18n();
  const [search,setSearch]=useState("");
  const [page,setPage]=useState(1);
  const [result,setResult]=useState<{key:string;data?:Directory}>();
  const key=new URLSearchParams({search,page:String(page),status:activeOnly?"ACTIVE":"ALL"}).toString();
  const current=result?.key===key?result:undefined;
  useEffect(()=>{
    const controller=new AbortController();
    const timer=window.setTimeout(async()=>{
      try{
        const data=await apiFetch<Directory>("/api/product-directory?"+key,{signal:controller.signal});
        if(!controller.signal.aborted)setResult({key,data});
      }catch{if(!controller.signal.aborted)setResult({key})}
    },200);
    return ()=>{controller.abort();window.clearTimeout(timer)};
  },[key]);
  const items=current?.data?.items??[];
  return <SearchableSelect label={t("products.product")} options={items.map(x=>({value:x.id,label:(locale==="en"?x.nameEn:x.nameZh)||x.nameZh||x.nameEn||x.code,detail:x.code}))}
    value={value} loading={!current} required={activeOnly}
    onSearch={s=>{setSearch(s);setPage(1)}} onChange={id=>onChange(items.find(x=>x.id===id)??null)}
    resultsFooter={<div>
      {current&&!current.data&&<span role="alert">{t("products.loadFailed")}</span>}
      {page>1&&<button type="button" onClick={()=>setPage(page-1)}>{t("common.previousPage")}</button>}
      {page*10<(current?.data?.total??0)&&<button type="button" onClick={()=>setPage(page+1)}>{t("common.nextPage")}</button>}
    </div>}/>;
}

export function Buyers({product,money}:{product:ProductRecord;money:(n:number,c:string)=>string}){
  const {locale,t}=useI18n();
  const [page,setPage]=useState(1);
  const [result,setResult]=useState<{key:string;items:ProductPurchaser[];total:number}|null>();
  const key="/api/product-directory?buyers="+product.id+"&page="+page;
  const deferred=product.purchaserCount!==undefined;
  useEffect(()=>{
    if(!deferred)return;
    const controller=new AbortController();
    apiFetch<{items:ProductPurchaser[];total:number}>(key,{signal:controller.signal})
      .then(data=>{if(!controller.signal.aborted)setResult({key,...data})})
      .catch(()=>{if(!controller.signal.aborted)setResult(null)});
    return ()=>controller.abort();
  },[key,deferred]);
  if(deferred&&result===null)return <p role="alert">{t("products.loadFailed")}</p>;
  if(deferred&&result?.key!==key)return <p role="status">{t("common.loading")}</p>;
  const buyers=result?.items??product.purchasers;
  return <section className="detail-section"><h3>{t("products.purchasers")} <small>{result?.total??buyers.length}</small></h3>
    <div className="detail-record-list">{buyers.map(buyer=><article key={buyer.contractId}>
      <div><b>{(locale==="en"?buyer.nameEn:buyer.nameZh)||buyer.nameZh||buyer.nameEn}</b>
        <small>{buyer.contractNumber} · {t(`contracts.status.${buyer.contractStatus.toLowerCase()==="pending_approval"?"pending":buyer.contractStatus.toLowerCase()}`)}</small></div>
      <div><strong>{money(buyer.confirmedSpend,buyer.currency)}</strong><small>{t("contracts.relationshipLevel",{level:buyer.relationshipLevel})}</small></div>
    </article>)}</div>
    {!buyers.length&&<p className="detail-empty">{t("products.noPurchasers")}</p>}
    {page>1&&<button className="secondary-button" type="button" onClick={()=>setPage(page-1)}>{t("common.previousPage")}</button>}
    {page*12<(result?.total??0)&&<button className="secondary-button" type="button" onClick={()=>setPage(page+1)}>{t("common.nextPage")}</button>}
  </section>;
}
