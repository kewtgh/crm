import {useI18n} from "./i18n-provider";

const labels:Record<string,string>={
 overview:"概览|Overview",projects:"研究项目|Projects",participants:"参与者|Participants",evidence:"研究证据|Evidence",
 findings:"研究发现|Findings",profiles:"细分与画像|Segments & personas",members:"项目成员|Members",history:"版本历史|Versions",attention:"待复核|Recheck",
 DRAFT:"草稿|Draft",PLANNED:"已计划|Planned",IN_PROGRESS:"研究中|In progress",IN_REVIEW:"审核中|In review",COMPLETED:"已完成|Completed",CANCELLED:"已取消|Cancelled",
 INTERVIEW:"访谈|Interview",SURVEY:"问卷|Survey",OBSERVATION:"观察|Observation",NOTE:"研究笔记|Research note",FEEDBACK:"报告反馈|Report feedback",SALES:"销售分析|Sales analysis",ACTIVITY:"客户跟进|Customer activity",MIXED:"混合研究|Mixed methods",
 OWNER:"负责人|Owner",RESEARCHER:"研究人员|Researcher",REVIEWER:"审核人员|Reviewer",VIEWER:"只读成员|Viewer",REMOVE:"移除成员|Remove member",
 HOUSEHOLD:"家庭|Household",STUDENT:"学生|Student",CONTACT:"联系人|Contact",ORGANIZATION:"机构|Organization",PERSON:"回答者|Respondent",ANONYMOUS:"匿名|Anonymous",
 BUYER:"购买者|Buyer",DECISION_MAKER:"决策者|Decision maker",USER:"使用者|User",BENEFICIARY:"受益人|Beneficiary",REPRESENTATIVE:"机构代表|Representative",
 CONSENT:"研究同意|Research consent",APPROVED_PROTOCOL:"已批准方案|Approved protocol",INVITED:"已招募|Invited",JOINED:"已参与|Joined",
 FINDING:"研究发现|Finding",SEGMENT:"用户细分|Segment",PERSONA:"综合画像|Persona",HYPOTHESIS:"假设 · 未验证|Unverified hypothesis",INITIAL:"初步支持|Initial support",
 REVIEWED:"已审核|Reviewed",INSUFFICIENT:"证据不足|Insufficient evidence",CONFLICT:"存在冲突|Conflicting evidence",VALID:"有效|Valid",STALE:"已失效|Stale",
 create:"新建研究项目|New project",member:"分配成员|Assign member",participant:"登记参与者|Add participant",status:"变更阶段|Change stage",join:"确认参与|Confirm participation",
 withdraw:"撤回授权|Withdraw permission",invalidate:"标记材料无效|Invalidate evidence",retire:"撤回此版本|Retire version",review:"审核版本|Review version",
 name:"项目名称|Project name",question:"研究问题|Research question",objective:"研究目标|Objective",audience:"适用群体与范围|Audience and scope",method:"研究方法|Method",
 unit:"统计单位|Analysis unit",starts:"计划开始|Planned start",ends:"计划结束|Planned end",expected:"预期样本|Sample target",closure:"局限及后续建议|Limitations and next steps",
 participation:"回答者角色|Respondent role",recruitment:"样本来源|Recruitment source",basis:"处理依据|Processing basis",protocol:"授权依据编号及版本|Approval reference and version",
 scope:"批准的研究用途与范围|Approved research purpose and scope",authorized:"授权日期|Authorization date",validUntil:"授权截止日|Authorized through",retainUntil:"保留截止日|Retain through",
 guardianRef:"监护研究授权编号|Guardian research approval reference",assentRef:"本人意愿核验编号|Assent reference",observed:"材料日期|Observed on",summary:"脱敏摘要|Minimized summary",
 title:"标题|Title",narrative:"描述与使用情境|Description and scenario",limits:"局限、反例与例外|Limitations and exceptions",hypothesis:"待验证假设|Open hypothesis",
 nextReview:"下次复核|Review date",stage:"教育阶段|Education stage",customerRole:"客户角色|Customer role",goals:"用户目标|User goals",needs:"服务需求|Service needs",
 decisions:"决策环境及因素|Decision factors",inclusion:"纳入条件|Inclusion criteria",exclusion:"排除条件|Exclusion criteria",jobs:"要完成的工作|Jobs to be done",
 pain:"主要痛点|Pain points",barriers:"购买障碍|Purchase barriers",expectations:"服务期待|Service expectations",
 support:"支持证据|Supporting evidence",counter:"反例|Counterexamples",joined:"已参与|Joined",samples:"独立有效样本|Distinct samples",interviews:"访谈次数|Interviews",
 reviewed:"已审核版本|Reviewed",pending:"未审核或到复核期|Unreviewed or due",stale:"依据失效|Stale sources",
 QUESTION:"提问|Question",COMMENT:"反馈|Comment",CORRECTION:"更正|Correction",NEXT_STAGE:"后续需求|Next steps",
 RESEARCH_CONFLICT:"记录已变更或关联重复，请刷新核对。|Record changed or duplicate link. Refresh to verify.",
 RESEARCH_SUPPORT:"请先核对支持证据并审核引用的细分与发现。|Verify supporting evidence and review the linked segment and findings first.",
 RESEARCH_BASIS:"请核实实际关系、授权期限和未成年人专项依据。|Check relationships, dates and safeguards for minors.",
 RESEARCH_DENIED:"权限或来源已失效，请刷新。|Access or source changed. Refresh to verify.",
 RESEARCH_STAGE:"当前阶段不允许此操作。|This action is unavailable at the current stage.",
 RESEARCH_STALE:"依据已变更，请重新核对。|Evidence changed. Verify the source again.",
 RESEARCH_INVALID:"检查必填项、日期及引用。勿输入联系方式、链接、标识号或重复证据。|Check required fields, dates and references. Omit contact details, links, identifiers and duplicate evidence."
};
export const endpoint="/api/customer-research";
export function useResearchText(){
 const {locale}=useI18n(),en=locale==="en";
 return {en,t:(cn:string,eng:string)=>en?eng:cn,label:(key:string)=>labels[key]?.split("|")[en?1:0]??key};
}
