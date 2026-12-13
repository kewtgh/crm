"use client";
import {useEffect,useRef,useState} from "react";
import {responses,type FamilyReading} from "@/lib/student-reports";
import {useI18n} from "./i18n-provider";
import {PageHeader} from "./workspace-heading";
import {label,ReportPaper} from "./report-paper";

async function reader<T>(body:object){
 const result=await fetch("/api/portal/report",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body),
   credentials:"omit",referrerPolicy:"no-referrer",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(12000)});
 if(!result.ok)throw new Error("Unavailable");
 return result.json() as Promise<T>;
}
export function FamilyReport(){
 const {locale}=useI18n();
 const [en,english]=useState(locale==="en");
 const say=(zh:string,eng:string)=>en?eng:zh;
 const link=useRef(""),pending=useRef<{requestKey:string;body:string;kind:string}|null>(null);
 const [device,setDevice]=useState<{session:string;code:string}>();
 const [record,setRecord]=useState<FamilyReading>();
 const [notice,message]=useState(""),[busy,working]=useState(false),[closed,end]=useState(false);
 const active=useRef(true);
 function close(){
  active.current=false;link.current="";pending.current=null;setRecord(undefined);setDevice(undefined);end(true);message("");
 }
 useEffect(()=>{
  if(location.hash){
   link.current=location.hash.slice(1);
   history.replaceState(history.state,"",location.pathname);
  }
  const leave=()=>{document.querySelector(".report-reader")?.setAttribute("hidden","");close();};
  addEventListener("pagehide",leave);
  return ()=>removeEventListener("pagehide",leave);
 },[]);
 useEffect(()=>{
  if(!record||!device)return;
  let valid=true;
  const check=()=>{void reader({op:"check",session:device.session}).catch(()=>{if(valid)close();});};
  const timer=setInterval(check,30000);
  const expiry=setTimeout(close,Math.max(0,Date.parse(record.until)-Date.now()));
  addEventListener("focus",check);
  return ()=>{valid=false;clearTimeout(expiry);clearInterval(timer);removeEventListener("focus",check);};
 },[record,device]);
 async function act(op:"pair"|"open"|"ack"|"feedback"|"exit"|"print"){
  if(busy||closed)return;
  working(true);message("");
  try{
   if(op==="pair"){
    const pair=await reader<{session:string;code:string}>({op,link:link.current});
    if(active.current){link.current="";setDevice(pair);}
   }else if(op==="exit"){
    const session=device?.session;close();await reader({op,session});
   }else if(op==="print"){
    await reader({op:"check",session:device?.session});if(active.current)window.print();
   }else{
    const result=await reader<FamilyReading&{pending?:boolean}>({op,session:device?.session,...(op==="feedback"?pending.current:{})});
    if(!active.current)return;
    if(result.pending)message(say("等待工作人员核验，请稍后再试。","Please wait for staff verification and try again."));
    else{
     setRecord(result);
     if(op==="feedback"){pending.current=null;message(say("反馈已收到，工作人员将进行核对。","Feedback received for staff review."));}
    }
   }
  }catch{
   if(op==="feedback"||op==="ack")message(say("未能确认结果，可重试相同提交。","Result unconfirmed. Retry the same submission."));
   else close();
  }finally{working(false);}
 }
 return <main className="report-reader report-flow" lang={en?"en":"zh-CN"}>
  <PageHeader title={say("家庭门户","Family portal")} actions={<>
   <button className="text-button" onClick={()=>english(!en)}>{en?"中文":"English"}</button>
   {device&&<button className="secondary-button" disabled={busy} onClick={()=>void act("exit")}>{say("退出","Exit")}</button>}</>}/>
  {closed?<section className="surface"><h2>{say("本次访问已结束","Access ended")}</h2>
   <p>{say("如需再次查看，请联系顾问核实授权并领取新链接。","Contact your adviser to verify access and request a new link.")}</p></section>:
  !record?<section className="surface report-flow">
   <h2>{say("查阅学生报告","Read a student report")}</h2>
   <p>{say("仅限指定接收人。请使用私人设备，勿转发链接。关闭页面后需重新获取授权。","For the named recipient only. Use a private device and keep this link private. Closing this page ends access.")}</p>
   {!device?<button className="primary-button" disabled={busy} onClick={()=>void act("pair")}>{say("获取设备验证码","Get device code")}</button>:<>
     <p>{say("向当面核验身份或通过已登记号码回拨的顾问提供以下验证码。五分钟内有效。","Share this code only with your adviser in person or during a verified callback to your registered number. It expires in five minutes.")}</p>
     <output className="report-code">{device.code}</output>
     <button className="primary-button" disabled={busy} onClick={()=>void act("open")}>{say("核验后打开报告","Open after verification")}</button>
    </>}
  </section>:<>
   <ReportPaper value={record.document} version={record.version} status="PUBLISHED" published={record.published}/>
   <section className="surface report-flow">
    <div className="report-bar"><button className="primary-button" disabled={busy||record.acknowledged} onClick={()=>void act("ack")}>
     {record.acknowledged?say("已确认阅读","Reading confirmed"):say("确认已阅读","Confirm reading")}</button>
     <button className="secondary-button" disabled={busy} onClick={()=>void act("print")}>{say("打印","Print")}</button></div>
    <h2>{say("与顾问沟通","Contact your adviser")}</h2>
    <form className="report-flow" key={record.responses} onSubmit={e=>{
      e.preventDefault();const f=new FormData(e.currentTarget);const kind=String(f.get("kind")),body=String(f.get("body")).trim();
      if(!body)return;
      if(pending.current?.body!==body||pending.current.kind!==kind)pending.current={body,kind,requestKey:crypto.randomUUID()};
      void act("feedback");
     }}>
     <label className="field"><span>{say("类型","Type")}</span><select name="kind">{responses.map(k=><option value={k} key={k}>{label(k,en)}</option>)}</select></label>
     <label className="field"><span>{say("留言（请勿填写证件或健康资料）","Message (omit identity documents and health details)")}</span>
       <textarea rows={4} maxLength={1500} name="body" required/></label>
     <div className="report-bar"><button className="secondary-button" disabled={busy||record.responses>=10}>{say("提交反馈","Submit feedback")}</button>
      <small>{say("已提交","Submitted")} {record.responses} / 10</small></div>
    </form>
   </section>
  </>}
  {notice&&<p role="status">{notice}</p>}
 </main>;
}
