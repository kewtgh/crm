"use client";
import {useCapability} from "./app-user-context";
import {useState} from "react";
import {apiFetch} from "@/lib/api-client";
import type {EnrollmentPage} from "@/lib/enrollment-repository";
import {useRemoteSearch} from "@/hooks/use-remote-search";
import {EnrollmentRelation} from "./enrollment-relation";
import {SearchableSelect,InlineMessage} from "./ui";
import {useI18n} from "./i18n-provider";
export function FinanceEnrollmentFilters({onApply}:{onApply:(filters:Record<string,string>)=>void}) {
 const {t,locale}=useI18n(),[filters,setFilters]=useState<Record<string,string>>({}),[options,setOptions]=useState<Array<{value:string;label:string}>>([]),[failed,setFailed]=useState(false),latest=useRemoteSearch();
 const canStudy=useCapability("education.view");
 const [cursor,setCursor]=useState({page:1,more:false,query:""}),[loading,setLoading]=useState(false);
 const set=(key:string,value:string)=>setFilters(current=>({...current,[key]:value,...(["studentId","cohortId"].includes(key)?{enrollmentId:""}:{})}));
 const search=async(query:string,page=1)=>{
   setOptions([]);setLoading(true);
   const params=new URLSearchParams({query:query.slice(0,80),page:String(page)});
   if(filters.studentId)params.set("studentId",filters.studentId);
   if(filters.cohortId)params.set("cohortId",filters.cohortId);
   const result=await latest(signal=>apiFetch<EnrollmentPage>("/api/enrollments?"+params,{signal}));
   if(!result.current)return;
   setLoading(false);setCursor({page,query,more:"value" in result&&result.value.total>page*result.value.pageSize});
   if("error" in result){setFailed(true);return;}setFailed(false);setOptions(result.value.items.map(item=>({value:item.id,label:`${locale==="en"?item.student_name_en:item.student_name_zh} · ${locale==="en"?item.cohort_name_en:item.cohort_name_zh}`})));};
 return <form className="surface finance-filter-panel" onSubmit={event=>{event.preventDefault();onApply(Object.fromEntries(Object.entries(filters).filter(([,value])=>value)));}} aria-label={t("enrollmentFinance.filters")}><h3>{locale==="en"?"Customer & service filters":"购买方与服务筛选"}</h3><p className="field-help">{locale==="en"?"Purchaser and student are independent. A teacher buying personally is an individual purchaser; when representing an institution, select the institution. Optional student/enrollment filters restrict records to linked enrollments and exclude quotes.":"购买方与学生相互独立：老师个人购买选“个人”，代表机构购买选“机构”。学生／报名为可选服务对象筛选，启用后仅显示关联报名的财务记录，不含报价。"}</p><div className="form-grid three-column"><label className="field"><span>{locale==="en"?"Purchaser type":"购买方类型"}</span><select value={filters.buyerType??""} onChange={e=>setFilters(current=>({...current,buyerType:e.target.value,buyerId:""}))}><option value="">{t("common.all")}</option><option value="ORGANIZATION">{locale==="en"?"Organization / institution":"机构／学校"}</option><option value="HOUSEHOLD">{locale==="en"?"Household":"家庭"}</option><option value="CONTACT">{locale==="en"?"Individual (including teachers)":"个人（含老师）"}</option></select></label>{filters.buyerType&&(canStudy||filters.buyerType!=="HOUSEHOLD")&&<EnrollmentRelation key={filters.buyerType} type={filters.buyerType as "ORGANIZATION"|"HOUSEHOLD"|"CONTACT"} label={locale==="en"?"Purchaser":"购买服务方"} value={filters.buyerId??""} onChange={value=>set("buyerId",value)}/>}
  {canStudy&&<EnrollmentRelation studentPages type="STUDENT" label={t("enrollments.student")} value={filters.studentId??""} onChange={value=>set("studentId",value)}/>}
  <EnrollmentRelation type="PRODUCT" label={t("products.product")} value={filters.productId??""} onChange={value=>set("productId",value)}/>
  {canStudy?<><EnrollmentRelation type="COHORT" label={t("enrollments.cohort")} value={filters.cohortId??""} onChange={value=>set("cohortId",value)}/>
  <div><SearchableSelect label={t("enrollments.title")} options={options} value={filters.enrollmentId??""} loading={loading} onSearch={search} onChange={value=>set("enrollmentId",value)}
    resultsFooter={cursor.page>1||cursor.more?<><button type="button" className="text-button" aria-disabled={loading||cursor.page===1} onClick={()=>!loading&&cursor.page>1&&void search(cursor.query,cursor.page-1)}>{t("common.previousPage")}</button>
      <span aria-live="polite">{cursor.page}</span>
      <button type="button" className="text-button" aria-disabled={loading||!cursor.more} onClick={()=>!loading&&cursor.more&&void search(cursor.query,cursor.page+1)}>{t("common.nextPage")}</button></>:undefined}/>{filters.enrollmentId&&<button type="button" className="text-button" onClick={()=>set("enrollmentId","")}>{t("business.clear")}</button>}</div></>:<p className="field-help">{locale==="en"?"Individual household, student, cohort and enrollment selection requires education access.":"按具体家庭、学生、批次及报名筛选需要教育业务权限。"}</p>}
 </div>{failed&&<InlineMessage type="error">{t("enrollments.loadFailed")}</InlineMessage>}<div className="drawer-actions"><button type="button" className="secondary-button" onClick={()=>{setFilters({});onApply({});}}>{t("business.clear")}</button><button className="primary-button">{t("enrollmentFinance.applyFilters")}</button></div></form>;
}
