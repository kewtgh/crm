"use client";
import Link from "next/link";
import type {ApiClientError} from "@/lib/api-client";
import {useI18n} from "./i18n-provider";

export function VerificationLink({error}:{error?:ApiClientError}){
 const {locale}=useI18n();
 if(error?.code!=="MFA_REQUIRED")return null;
 const setup=error.details?.verification==="setup";
 return <Link className="secondary-button" href={setup?"/mfa-setup":"/mfa-challenge"} target="_blank" rel="noopener">
  {locale==="en"?(setup?"Set up MFA":"Verify identity"):(setup?"设置双因素认证":"验证身份")}
 </Link>;
}

export function FinanceGuidance({failure,root}:{failure:ApiClientError;root:string}){
 const {locale,t}=useI18n(),en=locale==="en";
 const tr=(zh:string,english:string)=>en?english:zh;
 const verify=failure.code==="MFA_REQUIRED",configure=failure.details?.configuration===true;
 const reason=verify?failure.details?.verification:configure?failure.details?.reason:null;
 const cost=root==="/product-costs";
 function description(){
  switch(reason){
   case "setup":return tr("当前账号尚未绑定双因素认证。请先绑定验证器，再返回此页重试。","Set up an authenticator for this account, then return here and retry.");
   case "challenge":return tr("账号已绑定验证器。当前会话仍需完成双因素验证（AAL2）。","MFA is enrolled. Verify this session to reach AAL2.");
   case "EMPTY":return tr("尚未配置报告主体。请在收入配置中保存主体草稿，提交并经另一位管理员独立批准后启用。","No reporting entity is configured. Save a draft in Revenue configuration, submit it and have another administrator approve activation.");
   case "DRAFT":return tr("报告主体仍为草稿。请由指定的政策负责人提交配置审核。","The reporting entity is a draft. Its designated policy owner must submit it for review.");
   case "IN_REVIEW":return tr("报告主体正在审核。请由指定的独立政策审批人核对并批准启用。","The reporting entity is under review. Its independent policy approver must review and activate it.");
   case "TIMEZONE":return tr("请核对报告主体与工作区的业务时区是否一致。","Check the reporting entity and workspace business timezones.");
   case "SELECTION":return tr("所选范围不可用或授权已失效。请重新选择有权访问的报告主体。","The selected scope is unavailable or access has expired. Reselect an authorized reporting entity.");
   case "UNASSIGNED":return cost?
    tr("当前没有可用于成本管理的主体职责。请核对已启用主体的政策负责人或独立审批人指派及有效期。","No current cost authority. Check the policy owner or approver assignment and its dates for an active entity."):
    tr("当前没有可用于分析的主体职责。请核对已启用主体的政策或收入确认职责及有效期。","No current analysis authority. Check policy or recognition assignments and their dates for an active entity.");
   default:return tr("当前身份无权访问此范围，请核对岗位权限和业务指派。","This scope is not accessible. Check your role and assignments.");
  }
 }
 return <section className="surface finance-guidance" role="status" data-reason={typeof reason==="string"?reason:"restricted"}>
  <h2>{tr(verify?"需要验证当前身份":"需要可用的报告主体",verify?"Verify this session":"Reporting entity access required")}</h2>
  <p>{description()}</p>
  <div><VerificationLink error={failure}/>
   {configure&&<Link className="primary-button" href="/finance/revenue">{tr("前往收入配置","Open Revenue configuration")}</Link>}
   {reason==="SELECTION"&&<a className="secondary-button" href={root}>{tr("重新选择","Reselect")}</a>}
   <button type="button" className="secondary-button" onClick={()=>location.reload()}>{t("common.retry")}</button>
  </div>
 </section>;
}
