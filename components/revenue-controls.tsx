"use client";
import {useEffect,useId,useRef,useState,type FormEvent} from "react";
import {useI18n} from "./i18n-provider";
import {useUserPreferences} from "./user-preferences-context";
import {DateInput} from "./date-input";
import {InlineMessage} from "./ui";
import {VerificationLink} from "./finance-guidance";
import {revenueDuties} from "@/lib/revenue-configuration-input";
import type {useReceiptMutation} from "@/hooks/use-receipt-mutation";
import styles from "./revenue-controls.module.css";

const titles={
 POLICY_OWNER:["政策负责人","Policy owner"],POLICY_APPROVER:["独立政策审批人","Policy approver"],
 EVIDENCE_VERIFIER:["履约核验","Evidence verifier"],RECOGNITION_PREPARER:["收入准备","Preparer"],
 RECOGNITION_REVIEWER:["收入复核","Reviewer"],POSTING_AUTHORITY:["正式过账","Poster"]
};
type Duty=keyof typeof titles;
type Member={
 id:string;person:string;mine:boolean;independent:boolean;revocable:boolean;name:string|null;duty:Duty;
 basis:string;state:string;effective_from:string;effective_to:string|null;revision:number;eligible:boolean;
};
type Mode="TWO_PERSON"|"THREE_PERSON";
type Proposal={
 id:string;kind:"MODE"|"DUTIES";mode:Mode;owner_duties:Duty[];approver_duties:Duty[];
 revision:number;submitted:string;decision:"APPROVE"|"CANCEL"|"REJECT"|null;reason:string;decided_at:string;
 instrument:string;valid_until:string;proposer:string;reviewer:string;mine:boolean;assigned:boolean;valid:boolean;
};
export type Controls={
 version:number;mode:Mode;maker:boolean;checker:boolean;staffed:boolean;staff:Member[];history:Proposal[];
 effective:{since:string;basis:string}|null;
};

export function RevenueControls({controls:c,name,active,entity,mutation,reload,close}:{
 controls:Controls;name:string;active:boolean;entity:string;mutation:ReturnType<typeof useReceiptMutation>;
 reload:()=>Promise<void>;close:()=>void;
}){
 const {locale,t}=useI18n(),en=locale==="en",tr=(zh:string,english:string)=>en?english:zh;
 const {timezone,localDateTimeToIso}=useUserPreferences();
 const [governance,setGovernance]=useState(false);
 const [tab,select]=useState("MODE"),[checker,setChecker]=useState("");
 const [saved,save]=useState(""),[refreshing,refresh]=useState(false);
 const [issue,mark]=useState<{path:string;message:string}>();
 const root=useRef<HTMLElement>(null),prefix=useId();
 const busy=refreshing||mutation.pending||mutation.uncertain;
 const newest=c.history[0],pending=newest&&!newest.decision?newest:null;
 const current=c.staff.filter(m=>m.state==="ACTIVE");
 const entitled=[...new Map(current.filter(m=>m.eligible).map(m=>[m.person,m])).values()];
 const maker=current.find(m=>m.mine&&m.duty==="POLICY_OWNER");
 const approver=entitled.find(m=>m.person===checker);
 const duty=(role:Duty)=>titles[role][en?1:0];
 const mode=(value:Mode)=>value==="TWO_PERSON"?tr("双人控制","Two-person"):tr("三人控制","Three-person");
 const date=(value:string)=>new Date(value).toLocaleString(locale,{timeZone:timezone,dateStyle:"medium",timeStyle:"short"});
 const labels:Record<string,string>={
  ACTIVE:tr("有效","Active"),FUTURE:tr("尚未开始","Scheduled"),EXPIRED:tr("已到期","Expired"),
  INACTIVE:tr("人员不可用","Inactive member"),REVOKED:tr("已撤回","Revoked"),IN_REVIEW:tr("审核中","In review"),
  REJECTED:tr("已拒绝","Rejected"),APPROVE:tr("已批准","Approved"),REJECT:tr("已拒绝","Rejected"),CANCEL:tr("已撤回","Cancelled")
 };
 const words:Record<string,string>={
  MODE:tr("控制模式","Control mode"),DUTIES:tr("共同授权","Joint appointments"),STAFF:tr("单项指派","Individual duty"),
  CONTROL_APPROVE:pending?.kind==="DUTIES"?tr("确认完整方案并授权","Confirm and grant duties"):tr("批准并启用模式","Approve and activate mode"),
  CONTROL_CANCEL:tr("撤回申请","Cancel request"),CONTROL_REJECT:tr("拒绝方案","Reject proposal"),
  CONTROL_PROPOSE:tr("确认方案并提交","Confirm and submit"),STAFF_ASSIGN:tr("提交指派审核","Submit assignment"),
  STAFF_APPROVE:tr("批准指派","Approve assignment"),STAFF_REJECT:tr("拒绝指派","Reject assignment"),STAFF_REVOKE:tr("撤回职责","Revoke duty")
 };
 const failures:Record<string,string>={
  REVENUE_LAST_GOVERNOR:tr("请先完成长期政策负责人和独立审批人交接。","Appoint continuing independent policy signers before revocation."),
  REVENUE_CONTROL_EXPIRY:tr("请选择未来的截止时间。","Choose a future expiry."),
  REVENUE_CONTROL_PAIR:tr("双方职责必须有效，至少一位为超级管理员。","Both signatories need current roles and one must be a super administrator."),
  REVENUE_CONTROL_DUPLICATE:tr("已存在有效或待审的同一职责。请刷新后只选择新增项。","An assignment already exists or is under review. Reload and select only new duties."),
  REVENUE_CONTROL_STAFF:tr("请核对同一工作区的有效管理员账号。","Check the active administrator username in this workspace."),
  REVENUE_VERSION_CONFLICT:tr("申请状态已变化，请刷新后核对。","The request changed. Refresh before continuing."),
  REVENUE_AUTHORITY_REQUIRED:tr("当前主体职责不足或已撤回。","Your entity assignment is missing or revoked."),
  REVENUE_INPUT_INVALID:tr("请检查所选职责、人员和依据。","Check the selected duties, signatories and reference.")
 };
 const message=mutation.failure&&failures[mutation.failure.code]||mutation.error;
 const changed=()=>{mark(undefined);save("");};
 useEffect(()=>{
  if(!issue&&!saved&&!message)return;
  const node=root.current?.querySelector<HTMLElement>('[aria-invalid="true"]')??root.current?.querySelector<HTMLElement>("[data-feedback]");
  node?.focus({preventScroll:true});node?.scrollIntoView({block:"center"});
 },[issue,saved,message]);
 async function execute(command:string,data:Record<string,unknown>){
  if(refreshing||mutation.pending)return;
  changed();
  if(await mutation.send({entity,command,data})){
   refresh(true);await reload();refresh(false);setChecker("");save(words[command]??tr("原请求已确认","Original request confirmed"));
  }
 }
 function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(busy)return;
  const form=new FormData(event.currentTarget);
  const value=(key:string)=>String(form.get(key)??"").trim();
  const command=(event.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
  if(!command)return;
  const reference=value("reference");
  const error=(path:string,message:string)=>mark({path,message});
  if(!reference)return error("reference",tr("请填写非空的制度或决定依据。","Enter a policy or decision reference."));
  if(command!=="CONTROL_PROPOSE"&&command!=="STAFF_ASSIGN"){
   return void execute(command,{id:value("id"),revision:Number(value("revision")),reference});
  }
  const data:Record<string,unknown>={reference};
  if(tab!=="STAFF")Object.assign(data,{revision:newest?.revision??0,checker,kind:tab});
  if(tab==="MODE")data.mode=value("mode");
  else{
   try{data.until=tab==="STAFF"&&governance&&!value("until")?null:localDateTimeToIso(value("until"));}
   catch{return error("until",tr("请核对截止时间和时区。","Check the expiry and timezone."));}
   if(tab==="STAFF")Object.assign(data,{username:value("username"),duty:value("duty")});
   else{
    const ownerDuties=form.getAll("ownerDuties"),approverDuties=form.getAll("approverDuties");
    if(!ownerDuties.length&&!approverDuties.length)return error("ownerDuties",tr("至少选择一项新增职责。","Select at least one new duty."));
    Object.assign(data,{ownerDuties,approverDuties});
   }
  }
  void execute(command,data);
 }
 const issues=mutation.failure?.details?.issues;
 const invalid=(field:string)=>issue?.path===field||(Array.isArray(issues)&&issues.some(i=>i.path==="data."+field));
 const attrs=(field:string)=>invalid(field)?{"aria-invalid":true,"aria-describedby":prefix+"-notice"}:{};
 const ref=<label className="field">{tr("制度或决定依据（最多 200 字）","Policy or decision reference (max 200)")}
  <input name="reference" required maxLength={200} {...attrs("reference")}/></label>;
 const action=(command:string,primary=false)=><button type="submit" value={command} className={primary?"primary-button":"secondary-button"}>{words[command]}</button>;
 const target=(row:Member|Proposal)=><><input type="hidden" name="id" value={row.id}/><input type="hidden" name="revision" value={row.revision}/></>;
 const summary=(r:Proposal)=><div className={styles.proposal}>
  <strong>#{r.revision} · {r.kind==="MODE"?mode(r.mode):words.DUTIES} · {r.instrument}</strong>
  <p>{tr("发起","Proposed")} · {r.proposer||"—"} · {date(r.submitted)}<br/>{tr("独立审批","Independent review")} · {r.reviewer||"—"}</p>
  {r.kind==="DUTIES"&&<>
   <p>{r.proposer||"—"} · {r.owner_duties.map(duty).join(" / ")||tr("不新增","No additions")}<br/>
   {r.reviewer||"—"} · {r.approver_duties.map(duty).join(" / ")||tr("不新增","No additions")}</p>
   <p>{tr("批准时开始，截止","From approval through")} {date(r.valid_until)}</p>
  </>}
  {r.decision&&<p>{labels[r.decision]} · {date(r.decided_at)} · {r.reason}</p>}
 </div>;
 const checklist=(key:string,who?:Member)=><fieldset className={styles.checks}>
  <legend>{who?.name||tr("请先选择审批人","Select the approver")}</legend>
  {revenueDuties.map(role=><label key={role}><input type="checkbox" name={key} value={role} {...attrs(key)}
   disabled={!who||current.some(m=>m.person===who.person&&m.duty===role)}/>{duty(role)}</label>)}
 </fieldset>;
 return <section ref={root} className={"revenue-setup "+styles.panel} data-controls={c.mode} onChange={changed}>
  <div className={styles.heading}>
   <h3>{name}</h3>
   <button type="button" className="secondary-button" disabled={busy} onClick={close}>{tr("返回主体配置","Back to entity")}</button>
  </div>
  <div className="revenue-intro">
   <strong>{active?tr("当前生效","In force"):tr("主体启用前的默认值","Before activation")} · {mode(c.mode)} · V{c.version}</strong>
   {c.effective&&<p>{c.effective.basis} · {date(c.effective.since)}</p>}
   <p>{tr("准备人不能复核或过账。双人控制允许同一人分别复核和过账，须同时具备两项职责。三人控制须由第三人过账。",
    "Preparers cannot review or post. Two-person control allows a designated reviewer to post separately with posting authority. Three-person control requires a separate poster.")}</p>
   <span>{tr("显示时区","Timezone")} · {timezone}</span>
  </div>
  {(message||issue||saved)&&<div id={prefix+"-notice"} data-feedback tabIndex={-1}><InlineMessage type={saved?"success":"error"}>
   {saved?tr("已保存并核对当前状态","Saved and refreshed"):issue?.message||message}
   {!saved&&mutation.failure?.requestId&&<> · {t("common.requestId")} {mutation.failure.requestId}</>}
   <VerificationLink error={mutation.failure}/>
   {mutation.uncertain?<button className="secondary-button" disabled={mutation.pending} onClick={()=>void execute("",{})}>{tr("用原请求重试","Retry original request")}</button>:
    !saved&&!issue&&<button className="secondary-button" disabled={busy} onClick={()=>void reload()}>{tr("刷新","Refresh")}</button>}
  </InlineMessage></div>}
  <fieldset disabled={busy} className={styles.stack} key={String(newest?.revision)+newest?.decision+c.staff.map(x=>x.state+x.id).join()}>
   {pending&&<form className={styles.stack} onSubmit={submit} data-pending={pending.kind}>
    <h3>{tr("待审核 · 尚未生效","Pending · not in force")}</h3>
    {summary(pending)}{target(pending)}
    {!active&&<p>{tr("请先返回主体配置，完成主体启用。","Activate the entity before approving controls.")}</p>}
    {!pending.valid&&<p>{tr("签署职责或有效期已变化，需撤回或拒绝后重新申请。","Signature or expiry changed. Cancel or reject and submit again.")}</p>}
    {(pending.mine&&c.maker||c.checker&&(pending.assigned||!pending.valid))&&<>
     {ref}
     <div className={styles.actions}>
      {pending.mine&&c.maker&&action("CONTROL_CANCEL")}
      {c.checker&&(pending.assigned||!pending.valid)&&action("CONTROL_REJECT")}
      {pending.assigned&&c.checker&&pending.valid&&active&&action("CONTROL_APPROVE",true)}
     </div>
    </>}
   </form>}
   <div>
    <h3>{tr("主体职责","Entity assignments")}</h3>
    <p>{c.staffed?tr("已具备符合模式的准备、复核和过账人选。","Preparation, review and posting can be separated as required."):
      tr("当前缺少职责或独立人员，尚无法完成收入过账。成本审核沿用政策职责。","Missing duties or independent staff prevent posting. Cost review still uses policy roles.")}</p>
    <dl className={styles.roster}>{(Object.keys(titles) as Duty[]).map(role=>{
     const people=current.filter(m=>m.duty===role);
     return <div key={role}><dt>{duty(role)}</dt><dd>{people.length?people.map(m=><span key={m.id}>
      {m.name}{m.mine&&<b> · {tr("本人","You")}</b>}</span>):tr("缺少有效指派","No active assignment")}</dd></div>;
    })}</dl>
   </div>
   <details>
    <summary>{tr("职责有效期、依据及撤回","Dates, appointment references and revocation")}</summary>
    {c.staff.map(person=><article key={person.id} className={styles.row}>
     <strong>{person.name||"—"} · {duty(person.duty)} · {labels[person.state]}</strong>
     <p>{person.basis} · {date(person.effective_from)} — {person.effective_to?date(person.effective_to):tr("长期","Open-ended")}</p>
     {active&&person.duty in titles&&person.state==="ACTIVE"&&person.revocable&&
      <details><summary>{words.STAFF_REVOKE}</summary><form onSubmit={submit}>{target(person)}{ref}{action("STAFF_REVOKE")}</form></details>}
    </article>)}
   </details>
   {c.staff.filter(m=>m.state==="IN_REVIEW").map(m=><form onSubmit={submit} key={m.id} className={styles.stack}>
    <strong>{tr("单项指派待审核","Pending duty")} · {m.name||"—"} · {duty(m.duty)}</strong>
    <p>{m.basis} · {date(m.effective_from)} — {m.effective_to?date(m.effective_to):"—"}</p>
    {c.checker&&m.independent&&m.duty in titles?<>
     {target(m)}{ref}<div className={styles.actions}>{action("STAFF_REJECT")}{action("STAFF_APPROVE",true)}</div>
    </>:<p>{tr("等待另一位非受任人的政策审批人审核。","Requires a policy approver other than the requester and recipient.")}</p>}
   </form>)}
   {!pending&&c.maker&&<>
    <div className={styles.actions}>{(active?["MODE","DUTIES","STAFF"]:["MODE"]).map(key=>
     <button type="button" key={key} className="secondary-button" aria-pressed={tab===key} data-tab={key} onClick={()=>{select(key);setGovernance(false);changed();}}>{words[key]}</button>
    )}</div>
    {!entitled.length&&tab!=="STAFF"?<p>{tr("需要一位独立政策审批人，双方至少一位为超级管理员。","A separate policy approver is required. At least one signer must be a super administrator.")}</p>:
    <form onSubmit={submit} className={styles.stack} key={tab}>
     <p>{tab==="MODE"?tr("模式不授予职责。变更获批后，未过账候选须重新核验和审批。","A mode grants no duties. Once changed, unposted candidates need revalidation and new approval."):
      tab==="DUTIES"?tr("仅勾选新增项。双方确认同一方案，各自授权给对方，批准时一并生效。","Select additions only. Each signer authorizes the other’s duties. All take effect together on approval."):
       tr("审批人不能批准授予自己的职责。交接政策职责须先指派另一位管理员并独立批准，再撤回旧职责。最后一对长期负责人和审批人受保护。","Approvers cannot approve their own appointment. Appoint a successor with independent approval before revoking a policy duty. Keep a continuing pair of independent signers.")}</p>
     {tab!=="STAFF"&&<label className="field">{tr("独立审批人 · 至少一方须为超级管理员","Independent approver · one signer must be a super administrator")}
      <select name="checker" required value={checker} {...attrs("checker")} onChange={e=>setChecker(e.target.value)}>
       <option value="">{tr("选择人员","Choose a person")}</option>{entitled.map(m=><option key={m.person} value={m.person}>{m.name}</option>)}
      </select></label>}
     {tab==="MODE"?<label className="field">{tr("拟采用模式","Proposed mode")}<select name="mode" defaultValue={c.mode}>
      <option value="THREE_PERSON">{mode("THREE_PERSON")}</option><option value="TWO_PERSON">{mode("TWO_PERSON")}</option>
     </select></label>:<>
      {tab==="DUTIES"?<div key={checker} className={styles.grid}>{checklist("ownerDuties",maker)}{checklist("approverDuties",approver)}</div>:<>
       <label className="field">{tr("管理员账号","Administrator username")}<input required maxLength={200} name="username" {...attrs("username")}/></label>
       <label className="field">{tr("新增职责","New duty")}<select name="duty" onChange={e=>setGovernance(e.target.value.startsWith("POLICY_"))} {...attrs("duty")}>{([...revenueDuties,"POLICY_OWNER","POLICY_APPROVER"] as Duty[]).map(k=><option key={k} value={k}>{duty(k)}</option>)}</select></label>
      </>}
      <label className="field">{tr("授权截止","Assignment expiry")} · {timezone} {governance&&tr("留空表示长期","Leave empty for a continuing appointment")}<DateInput required={!governance} type="datetime-local" name="until" {...attrs("until")}/></label>
     </>}
     {ref}<label className={styles.confirm}><input required type="checkbox" name="confirmed"/>{tr("我已核对主体、人员、方案和依据","I verified the entity, people, terms and reference")}</label>
     {action(tab==="STAFF"?"STAFF_ASSIGN":"CONTROL_PROPOSE",true)}
    </form>}
   </>}
   {!pending&&!c.maker&&<p>{tr("仅政策负责人可发起方案。你可以独立审核分配给你的申请。","Only a policy owner may propose. You may review requests assigned to you.")}</p>}
   <details><summary>{tr("近期决定（最近 20 份申请）","Decision history · latest 20 requests")}</summary>
    {c.history.some(r=>r.decision)?c.history.filter(r=>r.decision).map(r=><article key={r.id}>{summary(r)}</article>):<p>{tr("暂无决定","No decisions yet")}</p>}
   </details>
  </fieldset>
 </section>;
}
