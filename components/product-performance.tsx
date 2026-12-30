"use client";

import { useEffect, useState } from "react";
import { ArrowUpRight, ChartNoAxesCombined, Layers3 } from "lucide-react";
import { metrics, money, pageSize, percent, period, type Metric, type Choice, type PerformanceResult, type Values } from "@/lib/product-performance";
import { useI18n } from "./i18n-provider";
import { PageHeader } from "./workspace-heading";
import { SearchableMultiSelect } from "./searchable-multi-select";
import { DateInput } from "./structured-inputs";
import type { SelectOption } from "./ui";
import styles from "./product-performance.module.css";

type Pair = (cn:string,en:string)=>string;
const root="/products?view=performance";
function href(query:string,changes:Record<string,string|number|null>) {
  const next=new URLSearchParams(query);
  for(const [k,v] of Object.entries(changes)) {
    if(v===null) next.delete(k);
    else next.set(k,String(v));
  }
  return root+"&"+next.toString();
}
function Filters({data,t,group}:{data:PerformanceResult;t:Pair;group:string}) {
  const option=(p:Choice)=>({value:p.id,label:t(p.zh,p.en)||p.en||p.zh||p.code,detail:p.code});
  const [products,setProducts]=useState<SelectOption[]>(()=>data.products.map(option));
  const [cohorts,setCohorts]=useState<SelectOption[]>(()=>data.cohorts.map(option));
  const ids=(items:SelectOption[])=>items.map(x=>x.value).join(",");
  const selection=ids(products);
  const search=(picker:string)=>async(search:string,signal:AbortSignal,page:number)=>{
    const params=new URLSearchParams({picker,search,page:String(page),products:picker==="cohort"?selection:""});
    const res=await fetch("/api/product-performance?"+params,{signal,cache:"no-store"});
    if(!res.ok)throw new Error("UNAVAILABLE");
    const result:{items:Choice[];more:boolean}=await res.json();
    return {items:result.items.map(option),more:result.more};
  };
  const education=data.allowed.includes("education");
  return <form className={`surface phase-filter ${styles.filters}`} method="get" action="/products">
    <input type="hidden" name="view" value="performance"/>
    <input type="hidden" name="products" value={selection}/>
    <input type="hidden" name="cohorts" value={ids(cohorts)}/>
    <SearchableMultiSelect floating label={t("产品 · 留空选全部","Products · All by default")} value={products} max={8}
      search={search("product")} onChange={items=>{setProducts(items);setCohorts([])}}/>
    {education&&<SearchableMultiSelect floating key={selection} label={t("批次 · 留空选全部","Cohorts · All by default")}
      value={cohorts} onChange={setCohorts} search={search("cohort")} max={8}/>}
    {education&&<label className="field"><span>{t("比较维度","Compare by")}</span><select defaultValue={group} name="group">
      <option value="product">{t("产品","Product")}</option><option value="cohort">{t("招生批次","Cohort")}</option>
    </select></label>}
    <label className="field"><span>{t("开始日期","From")}</span><DateInput required name="from" defaultValue={data.from}/></label>
    <label className="field"><span>{t("结束日期","To")}</span><DateInput required name="to" defaultValue={data.to}/></label>
    <label className="field"><span>{t("币种","Currency")}</span><input name="currency" pattern="[A-Z]{3}" required maxLength={3} defaultValue={data.currency} list="performance-currencies"/>
      <datalist id="performance-currencies">{["CNY","USD","EUR","CAD","HKD","GBP","AUD","TWD","JPY","SGD"].map(c=><option key={c}>{c}</option>)}</datalist>
    </label>
    <div className={styles.row}><button type="submit" className="primary-button">{t("应用筛选","Apply")}</button><a className="secondary-button" href={root}>{t("重置","Reset")}</a></div>
  </form>;
}

function recordLink(kind:string,id:string) {
  if(kind==="quote")return "/finance?quote="+id;
  const routes:Record<string,string>={contract:"contracts",opportunity:"opportunities",case:"student-success",enrollment:"enrollments"};
  return "/"+routes[kind]+"?focus="+id;
}

function Dashboard({data,t,query}:{data:PerformanceResult;t:Pair;query:string}){
  const params=new URLSearchParams(query);
  const byCohort=params.get("group")==="cohort";
  const detail=params.get("detail") as Metric|null;
  const detailPage=Number(params.get("detailPage")??1);
  const {totals,currency,allowed}=data;
  const visible=(key:Metric)=>allowed.includes(metrics[key][0]);
  const [trend,setTrend]=useState<Metric>(visible("created")?"created":visible("won")?"won":"receipts");
  const label=(k:Metric)=>t(metrics[k][1],metrics[k][2]);
  const amount=(n:string)=>n.replace(/\B(?=(\d{3})+(?!\d))/g,",");
  const value=(key:Metric,values:Values=totals,monthly=false)=>{
    if(!visible(key))return t("受限","Restricted");
    if(values[key]!=null)return amount(values[key]);
    if(money(key)){
      if(["revenue","commission","openValue","receivable","outstanding","overdue"].includes(key))return "—";
      if((monthly?totals:values).contracted==null)return "—";
    }
    return "0";
  };
  const pct=(v:number|null)=>v===null?"—":v+"%";
  const wonRate=(v:Values)=>pct(percent(v.won,Number(v.won??0)+Number(v.lost??0)));
  const periodLabel=data.from+" – "+data.to;
  const snapshot=t("当前","Current")+" · "+data.today;
  const chartKeys=(["created","activated","finished","entered","won","lost","receipts","refunds","outcomes","feedback"] as Metric[]).filter(visible);
  const max=Math.max(1,...data.months.map(m=>Number(m.values[trend]??0)));
  const drill=(key:Metric)=>href(query,{detail:key,detailPage:null});
  const tile=(key:Metric)=><a key={key} className={`surface ${styles.tile}`} href={drill(key)}>
    <span>{label(key)} <ArrowUpRight size={15} aria-hidden/></span>
    <strong>{value(key)}</strong><small>{period(key)?t("期间","Period"):t("当前","Current")}{money(key)?" · "+currency:""}</small></a>;
  const bars=(keys:Metric[])=>{
    const peak=Math.max(1,...keys.map(key=>Number(totals[key]??0)));
    return keys.map(key=><a key={key} className={styles.bar} href={drill(key)}>
      <span>{label(key)}</span><span aria-hidden className={styles.track}><i style={{width:100*Number(totals[key]??0)/peak+"%"}}/></span>
      <b>{value(key)}</b></a>);
  };
  const group=(title:string,caption:string,keys:Metric[])=><section className={`surface ${styles.panel}`}>
    <h2>{title}</h2><p>{caption}</p>
    <div className={styles.inventory}>{keys.map(k=>{
      const line=<><span>{label(k)}<small>{period(k)?t("期间","Period"):t("当前","Current")}{money(k)?" · "+currency:""}</small></span>
        <strong>{value(k)}</strong></>;
      return visible(k)?<a key={k} href={drill(k)}>{line}</a>:<div key={k}>{line}</div>;
    })}</div>
  </section>;
  const pages=(current:number,total:number,key:string)=><div className={styles.row}>
    <span>{t("共","Total")} {total} · {current} / {Math.max(1,Math.ceil(total/pageSize))}</span>
    {current>1&&<a className="secondary-button" href={href(query,{[key]:current-1})}>{t("上一页","Previous")}</a>}
    {current*pageSize<total&&<a className="secondary-button" href={href(query,{[key]:current+1})}>{t("下一页","Next")}</a>}
  </div>;
  const columns:Metric[]=["open","won","lost","students","active","entered","contracted","collected","receipts","refunds","serving","outcomes"];
  const comparison=columns.filter(visible);
  return <>
    <Filters data={data} t={t} group={byCohort?"cohort":"product"}/>
    <div className={styles.note}>
      <b>{periodLabel} · {data.timezone} · {currency}</b>　{t("仅当前授权记录。期间含首尾两日，当前值不随期间回溯。币种限定金额及合同。— 表示缺少依据或不可分配。","Authorized records only. Inclusive dates apply to events. Snapshots are current. Currency filters money and contracts. — indicates insufficient or unallocated data.")}
      {data.cohortScope&&<p>{t("批次口径仅含明确关联。共享合同计数，金额未分配。","Explicit cohort links only. Shared contracts are counted with no allocation of money.")}</p>}
    </div>
    {detail&&<section className={`surface ${styles.panel}`}>
      <div className={styles.row}><h2>{label(detail)} · {value(detail)} {money(detail)&&currency}</h2>
        <a href={href(query,{detail:null,detailPage:null})}>{t("关闭明细","Close details")}</a></div>
      <p>{period(detail)?periodLabel:snapshot} · {t("按统计单位列出来源，独立学生每人显示一条关联报名。","Sources by unit. Each distinct student links to one enrollment.")}</p>
      {data.details.map((r,i)=><a key={r.id+"-"+i} className={styles.source} href={recordLink(r.kind,r.id)}>
        <span>{r.code} · {t(r.label,r.en)||r.label||r.en} <ArrowUpRight size={14} aria-hidden/></span>
        <span>{r.day} {money(detail)&&amount(r.amount)+" "+currency}</span></a>)}
      {pages(detailPage,data.detailCount,"detailPage")}
    </section>}
    <div className={styles.tiles}>{(["open","won","created","collected","serving","outcomes"] as Metric[]).filter(visible).map(tile)}</div>
    {chartKeys.length>0&&<section className={`surface ${styles.panel}`}>
      <div className={styles.row}><h2>{t("月度趋势","Monthly trend")}</h2>
        <select aria-label={t("趋势指标","Trend metric")} value={trend} onChange={event=>setTrend(event.target.value as Metric)}>
          {chartKeys.map(key=><option value={key} key={key}>{label(key)}</option>)}</select></div>
      <p>{periodLabel} · {label(trend)} · {money(trend)?currency:t("条记录","records")} · {t("首尾月按所选日期截取，状态变更每月按报名去重。","Partial months follow the selection. Transitions count once per enrollment per month.")}</p>
      <div className={styles.scroll} tabIndex={0}><div className={styles.chart}>{data.months.map(m=>
        <div key={m.month}><strong>{value(trend,m.values,true)}</strong>
          <span aria-hidden style={{height:104*Number(m.values[trend]??0)/max+"px"}}/><small>{m.month}</small></div>)}</div></div>
    </section>}
    <section className={`surface ${styles.panel}`}>
      <h2>{byCohort?t("批次对照","Cohort comparison"):t("产品对照","Product comparison")}</h2>
      <p>{t("点击行名称单独分析。金额按币种，赢单率按期间赢单 ÷（赢单 + 失单）。","Select a name to isolate its metrics. Win rate uses period wins ÷ (wins + losses).")} {byCohort&&t("招生进度按有效与已完成报名合计，容量按当前有效报名。","Recruitment counts active and completed enrollments. Capacity uses active only.")}</p>
      {!data.total&&<p role="status">{t("所选范围没有可见记录。","No visible records in this scope.")}</p>}
      <div className={styles.scroll} tabIndex={0}><table><thead><tr>
        <th>{byCohort?t("批次","Cohort"):t("产品","Product")}</th>
        {byCohort&&<><th>{t("招生目标","Recruitment target")}</th><th>{t("容量使用","Capacity used")}</th></>}
        {comparison.map(k=><th key={k}>{label(k)}<small>{period(k)?periodLabel:snapshot} {money(k)&&currency}</small></th>)}
        {visible("won")&&<th>{t("赢单率","Win rate")}</th>}
      </tr></thead><tbody>{data.rows.map(row=>{
        const active=Number(row.values.active??0);
        const target=percent(String(active+Number(row.values.completed??0)),row.target);
        const scope:Record<string,string|null>=byCohort?{cohorts:row.id}:{products:row.id,cohorts:data.cohortScope?data.cohorts.filter(c=>("product_id" in c)&&c.product_id===row.id).map(c=>c.id).join(","):null};
        const isolate={...scope,page:null,detailPage:null,detail:null};
        return <tr key={row.id}><th scope="row">
          <a href={href(query,isolate)}>{t(row.zh,row.en)||row.en||row.zh||row.code}</a><small>{row.product}{byCohort?" · "+row.code:""}</small>
          {!byCohort&&<small><a href={"/products?focus="+row.id}>{t("产品详情","Product details")} ↗</a></small>}
        </th>{byCohort&&<><td>{pct(target)} / {row.target??t("未知","Unknown")}
          {target!=null&&<progress aria-label={t("招生进度","Target progress")} value={Math.min(100,target)} max={100}/>}</td>
          <td>{pct(percent(row.values.active,row.capacity))} / {row.capacity??t("未知","Unknown")}</td></>}
        {comparison.map(k=><td key={k}><a href={href(query,{...isolate,detail:k})}>{value(k,row.values)}</a></td>)}
        {visible("won")&&<td>{wonRate(row.values)}</td>}</tr>;
      })}</tbody></table></div>{pages(data.page,data.total,"page")}
    </section>

    <div className={styles.panels}>
      {visible("open")&&<section className={`surface ${styles.panel}`}>
        <h2>{t("开放商机阶段","Open opportunities by stage")}</h2>
        <p>{snapshot} · {t("按商机计数","Opportunities")}</p>
        {bars(["discovery","evaluation","hesitation","payment"])}
      </section>}
      {visible("enrollments")&&<section className={`surface ${styles.panel}`}>
        <h2>{t("报名状态","Enrollment status")}</h2><p>{snapshot} · {t("按报名计数","Enrollments")}</p>
        {bars(["lead","interested","registering","active","completed","withdrawn","cancelled"])}
      </section>}
      {group(t("销售表现","Sales"),t("未建立可靠产品关联的咨询不计入。按商机关单日期，期间赢单率 ","Unattributed inquiries excluded. By opportunity close date, win rate ")+(visible("won")?wonRate(totals):"—"),["open","openValue","won","lost","quotes"])}
      {group(t("招生与实际入学","Recruitment & school entry"),t("报名创建日、状态变更日与实际入学日分别计算。","Creation, status changes and confirmed attendance use their respective dates."),["students","enrollments","created","activated","finished","exits","cancels","entered"])}
      {group(t("合同及资金","Contracts & cash"),t("合同财务快照包含已应用资金。收款与退款分别按实收日、退款日。已过账收入仅展示单一获授权主体的账期事实。","Snapshot includes applied cash. Receipts and refunds use separate dates. Posted facts require one authorized reporting entity."),["contracts","shared","contracted","receivable","outstanding","overdue","collected","applied","receipts","refunds","revenue"])}
      {group(t("服务与反馈","Service & feedback"),t("成果按发生日，反馈按提交日。当前已达成 ÷ 已评估目标 ","Outcomes by occurrence, responses by submission. Achieved ÷ evaluated goals ")+(visible("goals")?pct(percent(totals.achieved,Number(totals.goals??0))):"—"),["serving","closed","review","goals","achieved","risks","interventions","outcomes","feedback","pending"])}
      {group(t("渠道贡献","Channel contribution"),t("主、辅归因分别按报名去重。佣金仅含明确关联报名的净计提。","Each attribution type counts distinct enrollments. Accruals require an explicit enrollment."),["primary","assist","commission"])}
      {visible("primary")&&<section className={`surface ${styles.panel}`}>
        <h2>{t("主归因来源","Primary sources")}</h2><p>{snapshot} · {t("报名","Enrollments")}</p>
        {bars(["partner","event","campaign","referral","contact"])}
        {data.partners.length>0&&<><h3>{t("合作机构前十 · 主 / 辅","Top ten partners · Primary / assisted")}</h3>
          {data.partners.map((b,i)=><p className={styles.row} key={i}><span>{t(b.zh,b.en)||b.en||b.zh}</span><strong>{b.primary} / {b.assist}</strong></p>)}</>}
      </section>}
    </div>
  </>;
}

export function ProductPerformance({query}:{query:string}){
  const {locale}=useI18n();
  const t:Pair=(cn,en)=>locale==="zh-CN"?cn:en;
  const [result,setResult]=useState<PerformanceResult|number>();
  useEffect(()=>{
    const controller=new AbortController();
    fetch("/api/product-performance?"+query,{cache:"no-store",signal:controller.signal})
      .then(async r=>r.ok?await r.json():r.status)
      .then(data=>{if(!controller.signal.aborted)setResult(data)})
      .catch(()=>{if(!controller.signal.aborted)setResult(500)});
    const refresh=(event:PageTransitionEvent)=>{if(event.persisted)window.location.reload()};
    window.addEventListener("pageshow",refresh);
    return ()=>{controller.abort();window.removeEventListener("pageshow",refresh)};
  },[query]);
  return <div className={`page-stack ${styles.workspace}`}>
    <PageHeader eyebrow={t("产品洞察","Product intelligence")} title={t("经营分析","Performance")}
      description={t("按产品或招生批次比较当前业务和期间变化，选择指标查看来源。","Compare current operations and period events. Select a metric to inspect its sources.")}
      actions={<a href="/products" className="secondary-button"><Layers3 size={16}/>{t("产品目录","Catalogue")}</a>}/>
    {result===undefined?<p role="status"><ChartNoAxesCombined size={18}/> {t("正在读取授权数据…","Loading authorized records…")}</p>:
      typeof result==="number"?<div role="alert">{result===400?t("请核对筛选条件，日期跨度不能超过 730 天。","Check the filters and use a date span of at most 730 days."):
        result===403||result===401?t("所选范围不可用或权限已变更。","Scope unavailable or access changed."):t("读取失败，请重试。","Could not load the analysis. Retry.")}
        {" "}<a href={root}>{t("重置筛选","Reset filters")}</a></div>:
      <Dashboard data={result} t={t} query={query}/>}
  </div>;
}
