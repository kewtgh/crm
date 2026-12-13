"use client";
import {useCapability} from "./app-user-context";
import {useState} from "react";
import Link from "next/link";
import {useI18n} from "./i18n-provider";
import {SearchableSelect} from "./ui";
import {DateInput} from "./structured-inputs";
import {label} from "./report-paper";
import type {Write} from "./report-editor";
import type {ReportList,ReportDetail} from "@/lib/student-reports";
import {useUserPreferences} from "./user-preferences-context";

export function Publication({r,list,write}:{r:ReportDetail;list:ReportList;write:Write}){
 const {locale}=useI18n(),en=locale==="en",say=(a:string,b:string)=>en?b:a;
 const canConsult=useCapability("leads.manage");
 const {formatDate}=useUserPreferences();
 const date=(value:string)=>formatDate(value,{includeTime:true});
 const [today]=useState(()=>Date.now());
 const [recipient,choose]=useState("");
 const share=r.status==="APPROVED"||r.status==="PUBLISHED";
 return <>
  {share&&!r.stale&&<section className="surface report-flow">
   <h2>{r.status==="PUBLISHED"?say("添加或重新授权","Add or renew access"):say("指定接收人并发布","Publish to one recipient")}</h2>
   <p>{say("仅限已核实具有监护权限的接收人。重新授权将立即终止该接收人的旧链接及会话。","Verify the recipient’s authority for this report. Reissuing ends their earlier link and session.")}</p>
   {list.recipients.length?<form className="report-flow" onSubmit={e=>{
    e.preventDefault();const f=new FormData(e.currentTarget);
    const selected=list.recipients.find(x=>x.id===recipient);
    if(selected)void write({op:r.status==="APPROVED"?"publish":"grant",recipient:selected.recipient,relationship:selected.id,
      relationshipRevision:selected.revision,contactVersion:selected.contactVersion,basis:f.get("basis"),expires:String(f.get("expires"))+"T23:59:59.000Z"});
   }}>
    <SearchableSelect label={say("授权接收人","Authorized recipient")} value={recipient}
     options={list.recipients.map(x=>({label:x.name,value:x.id}))} onChange={choose} required/>
    <div className="report-columns">
     <label className="field"><span>{say("本报告披露依据编号","Disclosure authorization reference")}</span>
      <input name="basis" minLength={3} maxLength={80} required placeholder="REF-001"/></label>
     <label className="field"><span>{say("截至当日 UTC 23:59（30 天内）","Until 23:59 UTC (within 30 days)")}</span>
      <DateInput name="expires" min={new Date(today).toISOString().slice(0,10)} max={new Date(today+29*86400000).toISOString().slice(0,10)} required/></label>
    </div>
    <label className="check-row"><input type="checkbox" required/>{say("已核对本人身份、当前关系及本版本披露授权。","I verified identity, current relationship and authorization for this version.")}</label>
    <div><button className="primary-button" disabled={!recipient}>{r.status==="APPROVED"?say("发布报告","Publish report"):say("签发新链接","Issue new link")}</button></div>
   </form>:<p>{say("没有符合条件的监护关系。请先核对学生档案。","No eligible guardian relationship. Review the student record first.")}</p>}
  </section>}
  {r.grants.map(g=>{
   const live=r.status==="PUBLISHED"&&!g.revoked_at&&Date.parse(g.expires_at)>today;
   return <section key={g.id} className="surface report-flow">
    <div className="report-bar"><h2>{g.name}</h2><small>{g.basis} · {g.revoked_at?say("已撤销","Revoked"):say("有效至","Expires")} {date(g.revoked_at||g.expires_at)}</small></div>
    <p>{g.message_id?(g.delivery_status?label(g.delivery_status,en):say("通知状态不可用","Notice status restricted")):say("未发通知","No notification")}
     {" · "}{g.opened_at?say("已打开","Opened")+" "+date(g.opened_at):say("未打开","Unopened")}
     {" · "}{g.acknowledged_at?say("已确认阅读","Acknowledged")+" "+date(g.acknowledged_at):say("未确认阅读","No acknowledgement")}</p>
    {g.verified_at?<small>{label(g.method??"",en)} · {date(g.verified_at)}</small>:live&&
     <form className="report-flow" onSubmit={e=>{
      e.preventDefault();const f=new FormData(e.currentTarget);
      void write({op:"verify",grantId:g.id,method:f.get("method"),code:f.get("code")});
     }}>
      <p>{say("必须先当面核验或主动回拨已核实号码。请勿信任来电者提供的新号码。","Check identity in person or call back on an independently verified number. Never use a new number supplied by a caller.")}</p>
      <div className="report-columns">
       <label className="field"><span>{say("身份核验方式","Identity check")}</span><select name="method" required defaultValue="">
        <option value="">—</option>{["IN_PERSON","VERIFIED_CALLBACK"].map(x=><option key={x} value={x}>{label(x,en)}</option>)}</select></label>
       <label className="field"><span>{say("接收人设备验证码","Recipient device code")}</span><input autoComplete="off" name="code" required inputMode="numeric" pattern="[0-9]{8}"/></label>
      </div>
      <div><button className="primary-button">{say("确认身份并授权设备","Confirm identity and device")}</button></div>
     </form>}
    {live&&<div className="report-tools">
     {!g.message_id&&!g.verified_at&&<button className="secondary-button" type="button" onClick={()=>{
      if(confirm(say("仅将服务提醒加入邮件队列。邮件不含报告或链接，继续吗？","Queue a service notice without report content or link?")))void write({op:"notify",grantId:g.id});
     }}>{say("发送服务提醒","Queue service notice")}</button>}
     <button className="text-button" onClick={()=>{if(confirm(say("终止此人的报告访问？","End this recipient’s access?")))void write({op:"revoke",grantId:g.id});}}>
      {say("撤销授权","Revoke access")}</button>
    </div>}
    {r.feedback.filter(f=>f.grant_id===g.id).map(f=><div key={f.id} className="report-response report-flow">
     <strong>{label(f.kind,en)} · {date(f.created_at)}</strong><p>{f.body}</p>
     {f.handled_at?<div>{say("已核对","Reviewed")} · {date(f.handled_at)} {canConsult&&f.inquiry_id&&<Link href={"/leads?focus="+f.inquiry_id}>{say("打开后续咨询线索","Open inquiry lead")}</Link>} {f.task_id&&<Link href={"/tasks/"+f.task_id}>{say("查看跟进任务","Open follow-up task")}</Link>}</div>:
     <form className="report-tools" onSubmit={e=>{
       e.preventDefault();const dueAt=new Date(String(new FormData(e.currentTarget).get("due"))).toISOString();
       void write({op:"task",grantId:g.id,feedback:f.id,dueAt});
     }}>
      <label className="field"><span>{say("任务截止（本机时间）","Task due (device time)")}</span><DateInput type="datetime-local" name="due" required/></label>
      <button className="primary-button">{say("为我创建跟进任务","Create my follow-up task")}</button>
      {canConsult&&f.kind==="NEXT_STAGE"&&r.status==="PUBLISHED"&&!g.revoked_at&&<button type="button" className="secondary-button" onClick={()=>{
       if(confirm(say("已核实这是新的咨询需求，且没有重复线索？将以该接收人建立私有线索，不复制报告和反馈正文，也不发送消息。","Have you verified a new inquiry and checked for existing leads? Create a private lead for this recipient without copying the report or feedback or contacting them.")))
        void write({op:"consult",grantId:g.id,feedback:f.id,confirmed:true});
      }}>{say("确认新咨询并建线索","Confirm inquiry and create lead")}</button>}
      <button className="text-button" type="button" onClick={()=>void write({op:"resolve",grantId:g.id,feedback:f.id})}>{say("已核对，无需任务","Reviewed, no task needed")}</button>
     </form>}
    </div>)}
   </section>;
  })}
 </>;
}
