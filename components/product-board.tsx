import type {ProductRecord} from "@/lib/product-repository";
import {useI18n} from "./i18n-provider";
import {useState} from "react";

export function ProductBoard({items,open,money}:{items:ProductRecord[];open:(p:ProductRecord)=>void;money:(n:number,c:string)=>string}){
  const {locale,t}=useI18n();
  const zh=locale==="zh-CN";
  const [limits,setLimits]=useState<Record<string,number>>({});
  const more=(key:string,total:number)=>total>(limits[key]??24)?<button type="button" className="secondary-button" onClick={()=>setLimits(prev=>({...prev,[key]:(prev[key]??24)+24}))}>{zh?"显示更多":"Show more"} · {total-(limits[key]??24)}</button>:null;
  const [selected,setSelected]=useState("");
  const units=[...new Set(items.flatMap(p=>Object.keys(p.metrics)))].sort();
  const currency=units.includes(selected)?selected:units[0];
  const name=(p:ProductRecord)=>(zh?p.nameZh:p.nameEn)||p.nameZh||p.nameEn||p.code;
  const leaders=items.filter(p=>p.metrics[currency]).sort((a,b)=>b.metrics[currency].revenue-a.metrics[currency].revenue);
  const max=leaders[0]?.metrics[currency].revenue||1;
  return <div style={{padding:16,display:"grid",gap:20,minWidth:0}}>
    <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(min(100%,260px),1fr))",gap:16}}>
      {(["DRAFT","ACTIVE","PAUSED"] as const).map(status=>{
        const group=items.filter(p=>p.lifecycleStatus===status);
        return <section key={status} style={{minWidth:0}}>
          <h3>{t("products.lifecycle."+status.toLowerCase())} · {group.length}</h3>
          <div style={{display:"grid",gap:10,maxHeight:480,overflow:"auto",padding:4}}>
            {group.slice(0,limits[status]??24).map(p=><article key={p.id} className="surface" style={{padding:14,overflowWrap:"anywhere"}}>
              <small>{p.code}</small>
              <h4><button type="button" className="secondary-button" style={{whiteSpace:"normal",height:"auto",maxWidth:"100%"}} onClick={()=>open(p)}>{name(p)}</button></h4>
              <p style={{display:"-webkit-box",WebkitBoxOrient:"vertical",WebkitLineClamp:2,overflow:"hidden"}}>{(zh?p.descriptionZhMarkdown:p.descriptionEnMarkdown)||p.descriptionZhMarkdown||p.descriptionEnMarkdown}</p>
              <strong>{p.prices.map(x=>money(x.amount,x.currency)).join(" · ")||(zh?"暂无可见价格":"No visible price")}</strong> · {t(p.billing)}
            </article>)}{more(status,group.length)}
          </div>
        </section>;
      })}
    </div>
    <section>
      <h3>{zh?"产品净实收对比":"Net collections by product"}</h3>
      <p>{zh?"当前筛选范围 · 全期间可见已确认收款扣除退款 · 按币种比较，最长条代表最高金额。购买方按产品去重。":"Filtered products · All visible confirmed payments less refunds. Bars scale to the currency maximum. Buyers are distinct per product."}</p>
      {units.length>0&&<label className="compact-select">{zh?"币种":"Currency"} <select value={currency} onChange={e=>setSelected(e.target.value)}>{units.map(u=><option key={u}>{u}</option>)}</select></label>}
      <p>{zh?"无该币种可见数据":"Without visible data in this currency"} · {items.length-leaders.length}</p>
      {leaders.slice(0,limits.metrics??24).map(p=>{
        const m=p.metrics[currency];
        return <div key={p.id} style={{marginBlock:14}}>
          <button type="button" className="secondary-button" style={{whiteSpace:"normal",height:"auto",overflowWrap:"anywhere",maxWidth:"100%"}} onClick={()=>open(p)}>{name(p)} · {p.code}</button> {money(m.revenue,currency)} · {m.customers} {zh?"个购买方":"buyers"}
          <div aria-hidden="true" style={{height:8,marginTop:6,borderRadius:5,background:"color-mix(in srgb,currentColor 9%,transparent)"}}><div style={{background:"var(--primary,#0f8279)",height:"100%",borderRadius:5,width:(100*m.revenue/max)+"%"}}/></div>
        </div>;
      })}{more("metrics",leaders.length)}
    </section>
  </div>;
}
