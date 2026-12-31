"use client";
import {useRef,useState} from "react";
import {apiFetch,ApiClientError} from "@/lib/api-client";
import {VerificationLink} from "./finance-guidance";
import {DateInput} from "./structured-inputs";
import {useUserPreferences} from "./user-preferences-context";
import {useI18n} from "./i18n-provider";

type Instrument={operation:string;instrument:string;approval:string;starts:string;expires:string};
type State={maker:boolean;checker:boolean;requiresWithdrawal:boolean;active:boolean;revision:number;action:string;instrument:string;starts:string;expires:string;
 staff?:{id:string;authority:string;eligible:boolean;name:string}[];history?:(Instrument&{receipt:string;action:string;revision:number})[];
 requests?:(Instrument&{id:string;mine:boolean;assigned:boolean;expected:number})[]};
const request=<T,>(body:object)=>apiFetch<T>("/api/revenue/economic-policy",{method:"POST",cache:"no-store",body:JSON.stringify(body),headers:{"content-type":"application/json"}});
const roles:Record<string,[string,string]>={
 POLICY_OWNER:["成本提案、政策负责人","Cost proposals and policy owner"],POLICY_APPROVER:["独立成本及政策审批","Independent cost and policy reviewer"],
 RECOGNITION_PREPARER:["收入准备","Revenue preparation"],RECOGNITION_REVIEWER:["收入复核","Revenue review"],POSTING_AUTHORITY:["收入确认","Revenue posting"]
};
export function EconomicPolicy({entity,name,actor}:{entity:string;name:string;actor:string}){
 const {localDateTimeToIso}=useUserPreferences();
 const {locale}=useI18n(),en=locale==="en",t=(a:string,b:string)=>en?b:a;
 const [open,toggle]=useState(false),[data,set]=useState<State>(),[error,fail]=useState(""),[busy,wait]=useState(false);
 const [denial,deny]=useState<ApiClientError>();
 const [preview,show]=useState(""),[receipt,ack]=useState(""),[withdraw,change]=useState(false);
 const retry=useRef({key:"",value:""}),pending=useRef(false);
 const load=async()=>{
  try{
   const next=await request<State>({op:"READ",entity});
   deny(undefined);set(next);change(next.requiresWithdrawal);show("");fail("");
  }
  catch(e){set(undefined);deny(e instanceof ApiClientError?e:undefined);fail(e instanceof ApiClientError&&e.code==="MFA_REQUIRED"?
   t("请先验证当前会话。","Verify this session first."):e instanceof ApiClientError&&e.status===403?
   t("当前无有效的主体政策职责，请核对授权。","Check your policy assignment for this entity."):
   t("读取失败，请重试。","Could not load. Retry."));}
 };
 const submit=async(body:object)=>{
  if(!data||pending.current)return;
  const value=JSON.stringify({entity,revision:data.revision,...body});
  if(retry.current.value!==value)retry.current={key:crypto.randomUUID(),value};
  wait(true);pending.current=true;fail("");ack("");
  try{
   const r=await request<{receipt:string;dryRun?:boolean}>({...JSON.parse(value),requestKey:retry.current.key});
   if(r.dryRun)show(JSON.stringify({...JSON.parse(value),op:"SUBMIT"}));
   else{ack(r.receipt);show("");await load();}
  }catch(e){deny(e instanceof ApiClientError?e:undefined);fail(e instanceof ApiClientError&&e.code==="MFA_REQUIRED"?
    t("请先验证当前会话。","Verify this session first."):e instanceof ApiClientError&&[403,400,409].includes(e.status)?
    t("请核对主体职责、版本、审批编号及有效期。","Check authority, revision, references and validity."):
    t("结果未确认，刷新核对或原样重试。","Result uncertain. Refresh or retry unchanged."));}
  finally{pending.current=false;wait(false);}
 };
 const action=(op:string)=>op==="WITHDRAW"?t("撤回","Withdraw"):t("启用","Activate");
 const period=(r:Instrument)=>[r.instrument,r.approval,new Date(r.starts).toLocaleString(locale)+" — "+new Date(r.expires).toLocaleString(locale)].join(" · ");
 return <details className="surface finance-advanced" onToggle={e=>{toggle(e.currentTarget.open);if(e.currentTarget.open)void load()}}>
 <summary>{t("主体职责与佣金归属政策","Entity responsibilities and commission attribution")} · {name}</summary>
 {open&&<><p>{t("仅适用于显式应计及对应冲回。政策允许逐笔提案和独立审批，不更改费率或回填历史。","Explicit accruals and linked reversals only. Enables individual proposals and review. Rates and historical assignments stay unchanged.")}</p>
 <button type="button" className="secondary-button" disabled={busy} onClick={()=>{show("");void load()}}>{t("刷新","Refresh")}</button>
 {error&&<p role="alert">{error} <VerificationLink error={denial}/></p>}{receipt&&<p role="status">{t("操作回执","Receipt")} · {receipt}</p>}
 {data&&<>
 <h3>{data.active?t("已启用","Active"):!data.revision?t("尚未启用","Not enabled"):data.action==="WITHDRAW"?t("已撤回","Withdrawn"):t("未生效，请核对期限和职责","Inactive · check validity and authority")} · V{data.revision}</h3>
 <div className="form-grid">{Object.entries(roles).map(([k,v])=><p key={k}><strong>{v[en?1:0]}</strong><br/>{data.staff?.filter(s=>s.authority===k).map(s=>s.name).join(" · ")||t("未指派","Unassigned")}</p>)}</div>
 {data.requests?.map(r=><section key={r.id} className="detail-section"><b>{t("待审核","Pending")} · {action(r.operation)}</b><p>{period(r)}</p>
 {(r.mine?["CANCEL"]:["APPROVE","DECLINE"]).map(op=><button type="button" className="secondary-button" key={op} disabled={busy} onClick={()=>void submit({op,id:r.id})}>{op==="APPROVE"?t("批准并执行","Approve and apply"):op==="DECLINE"?t("拒绝","Decline"):t("取消申请","Cancel request")}</button>)}</section>)}
 <p>{t("政策负责人发起，另一位政策审批人独立确认。双方须有本主体当前职责，至少一位为超级管理员。","The policy owner proposes and a different policy approver confirms. Both need current entity assignments and at least one must be a super administrator.")}</p>
 {data.maker&&!data.staff?.some(s=>s.authority==="POLICY_APPROVER"&&s.eligible)&&<p role="status">{t("请先在收入配置核对独立审批人。","Check the independent approver in Revenue configuration first.")}</p>}
 {data.maker&&withdraw&&<p>{t("撤回经独立批准后立即生效。更换政策须先撤回旧版本或等待其到期。","Withdrawal takes effect on approval. Withdraw the current version or wait for expiry before replacing it.")}</p>}
 {data.maker&&!data.requests?.some(x=>x.mine)&&<form className="form-grid" key={data.revision} onChange={()=>show("")} onSubmit={e=>{
  e.preventDefault();const values=Object.fromEntries(new FormData(e.currentTarget));
  const body={...values,starts:localDateTimeToIso(String(values.starts)),expires:localDateTimeToIso(String(values.expires))};
  const op=preview===JSON.stringify({entity,revision:data.revision,...body,op:"SUBMIT"})?"SUBMIT":"PREVIEW";
  void submit({...body,op});
 }}>
 <label className="field">{t("拟执行操作","Proposed action")}<select name="operation" value={withdraw?"WITHDRAW":"ACTIVATE"} onChange={e=>change(e.target.value==="WITHDRAW")}><option value="ACTIVATE" disabled={data.requiresWithdrawal}>{action("ACTIVATE")}</option><option value="WITHDRAW" disabled={data.action!=="ACTIVATE"}>{action("WITHDRAW")}</option></select></label>
 <label className="field">{t("政策编号","Instrument ID")}<input key={String(withdraw)} name="instrument" required readOnly={withdraw} defaultValue={withdraw?data.instrument:""} maxLength={128}/></label>
 <label className="field">{t("机构批准依据编号","Approval reference")}<input name="approval" required maxLength={128}/></label>
 <label className="field">{t("独立审批人","Independent reviewer")}<select required name="reviewer" defaultValue=""><option value="">—</option>{data.staff?.filter(s=>s.authority==="POLICY_APPROVER"&&s.id!==actor&&s.eligible).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
 <label className="field">{t("开始 · 本地时间","From · local time")}<DateInput type="datetime-local" defaultValue="" required name="starts"/></label>
 <label className="field">{t("结束 · 本地时间","Until · local time")}<DateInput type="datetime-local" defaultValue="" required name="expires"/></label>
 <label><input required type="checkbox"/> {t("确认适用主体","Confirm reporting entity")} · {name}</label>
 <button className="primary-button" disabled={busy}>{preview?t("预演成功，提交独立审核","Preview validated · submit for review"):t("预演配置","Preview")}</button>
 </form>}
 {data.history?.map(h=><details key={h.revision}><summary>V{h.revision} · {action(h.action)} · {period(h)}</summary><small>{t("操作回执","Receipt")} · {h.receipt}</small></details>)}
 </>}</>}
 </details>;
}
