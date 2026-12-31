import {useI18n} from "./i18n-provider";
import {StatusBadge} from "./ui";
import {UiIcon} from "./ui-icon";
import {revenueLabel} from "@/lib/revenue-workspace-labels";
import type {RevenueWorkspace} from "@/lib/revenue-workspace";
import styles from "./revenue-workspace.module.css";

export type Progress={
 mode:string;version:number;aligned:boolean;staffed:boolean;verifier:boolean;period:boolean;policy:boolean;today:string;
};
export function RevenueStatus({status}:{status:string}){
 const {locale}=useI18n();
 const tone=["ACTIVE","APPROVED","OPEN","ACCEPTED","CURRENT","POSTED"].includes(status)?"green":
   ["IN_REVIEW","READY_FOR_REVIEW","STALE","BLOCKED"].includes(status)?"amber":status==="REJECTED"?"red":"gray";
 return <StatusBadge tone={tone}>{revenueLabel(locale,status)}</StatusBadge>;
}

export function RevenueOverview({data,configure,policies,locked,children,contractId}:{
 data:RevenueWorkspace;configure:()=>void;policies:()=>void;locked:boolean;children?:React.ReactNode;contractId?:string;
}){
 const {locale}=useI18n(),t=(zh:string,en:string)=>locale==="en"?en:zh,l=(key:string)=>revenueLabel(locale,key);
 const p=data.profile??{},status=String(p.status??""),progress=p.progress as Progress|undefined;
 const owner=data.authorities?.includes("POLICY_OWNER"),reviewer=data.authorities?.includes("POLICY_APPROVER");
 const manager=owner||reviewer;
 const guide=()=>{
  if(!data.aal2)return l("aal");
  if(status==="DRAFT")return owner?t("核对会计制度和人员后提交审核。批准启用前无法确认收入。","Verify the framework and signers, then submit for review. Recognition requires activation."):
   t("等待政策负责人提交草稿。主体启用前无法确认收入。","Waiting for the policy owner to submit this draft. Recognition requires activation.");
  if(status==="IN_REVIEW")return reviewer&&p.created_by!==data.actor?t("请独立核对本次配置，批准启用或退回修订。","Review the submitted configuration independently. Activate it or return it for revision."):
    t("正在等待独立审核。需要修改时，请先撤回申请。","Awaiting independent review. Only the submitter can withdraw a pending draft.");
  if(status!=="ACTIVE")return t("仅可查阅授权范围内的历史记录。","Only authorized history is available.");
  if(!progress?.aligned)return t("请核对主体和工作区业务时区。","Check the entity and workspace timezones.");
  const missing=[
   !progress.period&&t("覆盖今天的开放会计期间","open period covering today"),
   !progress.policy&&t("当日适用的收入政策","applicable recognition policy"),
   (!progress.staffed||!progress.verifier)&&t("履约核验与过账职责","verification and posting duties")
  ].filter(Boolean);
  return missing.length?t("尚需核对"+missing.join("、")+"。","Check the "+missing.join(", ")+"."):
   t("当日基础配置已具备。每笔业务仍需核验履约、期间、政策和独立授权。","Basic setup is in place today. Check evidence, period, policy and signers for each transaction.");
 };
 return <section className={styles.context} data-income-context="">
  <div className={styles.identity}>
   <div><span>{l("reporting_entity_id")}</span>
    <div className={styles.actions}><h2>{String(p.legal_name??"—")}</h2><RevenueStatus status={status}/></div>
   </div>
   {data.entities.length>1&&<form action="/finance/revenue">
    {contractId&&<input type="hidden" name="contract" value={contractId}/>}
    <select className={styles.switcher} name="entity" aria-label={t("切换报告主体","Switch reporting entity")}
      defaultValue={data.entity} disabled={locked} onChange={e=>e.currentTarget.form?.requestSubmit()}>
     {data.entities.map(e=><option key={String(e.id)} value={String(e.id)}>{String(e.name)}</option>)}
    </select>
   </form>}
  </div>
  <dl className={styles.attributes}>
   <div><dt>{l('accounting_framework')}</dt><dd>{l(String(p.accounting_framework??"—"))}</dd></div>
   <div><dt>{l('allowed_currencies')}</dt><dd>{(p.allowed_currencies as string[]|undefined)?.join(" · ")||"—"}</dd></div>
   <div><dt>{status==="ACTIVE"?t("生效内控","Effective controls"):t("默认内控","Default controls")}</dt><dd>{progress?l(progress.mode)+(progress.version?" · V"+progress.version:""):"—"}</dd></div>
   <div><dt>{t("核验与过账职责","Verification and posting")}</dt><dd>{!progress?"—":progress.staffed&&progress.verifier?t("已配备","Staffed"):t("尚未配齐","Incomplete")}</dd></div>
  </dl>
  <div className={styles.guidance}>
   <p><UiIcon name="finance" size={16}/>{guide()}</p>
   {!data.aal2?<a className="secondary-button" href="/mfa-challenge">{l('security')}</a>:
    manager&&status!=="RETIRED"&&<button type="button" className="secondary-button" disabled={locked}
     onClick={status==="ACTIVE"&&progress?.period&&!progress.policy?policies:configure}>
     {status==="DRAFT"&&owner?t("检查并提交","Review draft"):status==="IN_REVIEW"&&reviewer?t("审核配置","Review setup"):
      status==="ACTIVE"&&progress?.period&&!progress.policy?t("查看收入政策","View policies"):t("查看配置","View setup")}</button>}
  </div>
  {children}
 </section>;
}
