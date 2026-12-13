"use client";

import Link from "next/link";
import {useEffect,useRef,useState} from "react";
import {apiFetch,ApiClientError} from "@/lib/api-client";
import {presentApiError} from "@/lib/api-error-presenter";
import type {EnrollmentRecord} from "@/lib/enrollment-repository";
import {useAppUser} from "./app-user-context";
import {useUserPreferences} from "./user-preferences-context";
import {useI18n} from "./i18n-provider";
import {InlineMessage} from "./ui";

type Purpose="ADMISSIONS"|"SERVICE";
type Handoff={
  id:string;sender_id:string;receiver_id:string;sender_zh:string;sender_en:string;receiver_zh:string;receiver_en:string;
  purpose:Purpose;enrollment_revision:number;sent_at:string;responded_at:string|null;
  status:"PENDING"|"ACCEPTED"|"WITHDRAWN"|"STALE";
};
type Decision={operation_key:"SEND"|"ACCEPT"|"WITHDRAW";purpose_key:Purpose;handoff:string;request_key:string};

export function EnrollmentHandoff({record,refresh}:{record:EnrollmentRecord;refresh:()=>Promise<void>}){
  const {t,locale}=useI18n(),user=useAppUser(),{formatDate}=useUserPreferences();
  const say=(zh:string,en:string)=>locale==="en"?en:zh;
  const purposes={ADMISSIONS:say("招生准备","Admissions preparation"),SERVICE:say("学生服务","Student services")};
  const states={PENDING:say("待接收","Awaiting receipt"),ACCEPTED:say("已接收","Accepted"),WITHDRAWN:say("已撤回","Withdrawn"),STALE:say("原报名已变更","Enrollment changed")};
  const [page,setPage]=useState(1),[version,reload]=useState(0);
  const [result,setResult]=useState<{page:number;version:number;items:Handoff[];more:boolean;failed?:boolean}>();
  const [pending,setPending]=useState(false),[error,setError]=useState(""),[retry,setRetry]=useState<Decision>();
  const busy=useRef(false);
  useEffect(()=>{
    const controller=new AbortController(),signal=controller.signal;
    void apiFetch<{items:Handoff[];more:boolean}>("/api/enrollments?resource=handoffs&id="+record.id+"&page="+page,{signal})
      .then(rows=>{if(!signal.aborted)setResult({...rows,page,version});})
      .catch(()=>{if(!signal.aborted)setResult({items:[],more:false,page,version,failed:true});});
    return ()=>controller.abort();
  },[record.id,page,version]);
  const current=result?.page===page&&result.version===version?result:null;
  const manager=["SUPER_ADMIN","ADMIN","SALES_DIRECTOR","SALES_MANAGER","OPERATIONS_MANAGER"].includes(user.role);
  const send=user.id!==record.owner_id&&(manager||user.id===record.sales_owner_id)&&!["WITHDRAWN","COMPLETED","CANCELLED"].includes(record.status);
  const decide=async(operation_key:Decision["operation_key"],purpose_key:Purpose,handoff?:string)=>{
    if(busy.current)return;
    const request_key=crypto.randomUUID();
    const command=retry??{operation_key,purpose_key,handoff:handoff??request_key,request_key};
    busy.current=true;setPending(true);setError("");
    try{
      await apiFetch("/api/enrollments",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({
        operation:"handoff",enrollment:record.id,expected_revision:record.revision,...command})});
      setRetry(undefined);setPage(1);reload(v=>v+1);
      await refresh().catch(()=>setError(t("enrollments.savedRefreshFailed")));
    }catch(e){
      const uncertain=!(e instanceof ApiClientError)||e.status===0||e.status>=500;
      setRetry(uncertain?command:undefined);
      setError(uncertain?t("enrollments.uncertain"):presentApiError(e,t,"enrollments.saveFailed").message);
      if(!uncertain)reload(v=>v+1);
    }finally{busy.current=false;setPending(false);}
  };
  if(current&&!current.failed&&!current.items.length&&!send&&page===1&&!error)return null;
  return <section className="detail-section" aria-label={say("报名交接","Enrollment handoff")}>
    <div className="surface-heading"><h3>{say("报名交接","Enrollment handoff")}</h3>
      <Link className="text-button" href={"/action-center?view=students&student="+record.student_id}>{say("核对该生待办","Check student actions")}</Link></div>
    <p className="field-help">{say("请核对学生、项目和已有申请或服务。接收仅确认下一步工作，负责人和原任务不变。","Check the student, program and existing applications or services. Receipt confirms the next step and keeps ownership and tasks unchanged.")}</p>
    {error&&<InlineMessage type="error">{error} {retry&&<button type="button" className="text-button" disabled={pending} onClick={()=>void decide(retry.operation_key,retry.purpose_key)}>{t("enrollments.retry")}</button>}</InlineMessage>}
    {!current?<p role="status">{t("common.loading")}</p>:current.failed?<InlineMessage type="error">{t("enrollments.loadFailed")} <button type="button" onClick={()=>reload(v=>v+1)}>{t("common.retry")}</button></InlineMessage>:
      <fieldset disabled={pending||!!retry} className="follow-up-fields">
        {send&&page===1&&<div className="page-actions">{(["ADMISSIONS","SERVICE"] as const).map(purpose=>{
          const sent=current.items.some(h=>h.enrollment_revision===record.revision&&h.purpose===purpose&&["PENDING","ACCEPTED"].includes(h.status));
          return !sent&&<button key={purpose} type="button" className="secondary-button" onClick={()=>void decide("SEND",purpose)}>
            {say("交给报名负责人","Send to owner")} · {purposes[purpose]}</button>;
        })}</div>}
        <div className="detail-record-list">{current.items.map(h=><article key={h.id}>
          <div><b>{purposes[h.purpose]} · {states[h.status]}</b>
            <small>{say(h.sender_zh,h.sender_en)||h.sender_zh||h.sender_en||t("tracking.restricted")} → {say(h.receiver_zh,h.receiver_en)||h.receiver_zh||h.receiver_en||t("tracking.restricted")} · v{h.enrollment_revision}</small>
            <small>{formatDate(h.sent_at,{includeTime:true})}{h.responded_at&&" → "+formatDate(h.responded_at,{includeTime:true})}</small></div>
          {h.status==="PENDING"&&h.enrollment_revision===record.revision&&<div className="detail-actions">
            {user.id===h.receiver_id&&<button type="button" className="primary-button" onClick={()=>void decide("ACCEPT",h.purpose,h.id)}>{say("确认接收","Accept handoff")}</button>}
            {(user.id===h.sender_id||manager)&&<button className="text-button" type="button" onClick={()=>void decide("WITHDRAW",h.purpose,h.id)}>{say("撤回交接","Withdraw handoff")}</button>}
          </div>}
        </article>)}</div>
        {(page>1||current.more)&&<div className="page-actions">
          <button type="button" className="text-button" disabled={page===1} onClick={()=>setPage(page-1)}>{t("common.previousPage")}</button>
          <span>{page}</span><button type="button" className="text-button" disabled={!current.more} onClick={()=>setPage(page+1)}>{t("common.nextPage")}</button></div>}
      </fieldset>}
  </section>;
}
