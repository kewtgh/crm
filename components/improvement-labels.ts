import {useResearchText} from "./research-labels";
const labels:Record<string,string>={
 needs:"客户需求|Customer needs",board:"产品改进|Improvements",categories:"需求分类|Categories",matrix:"覆盖矩阵|Coverage matrix",
 attention:"依据待复核|Recheck sources",category:"分类|Category",archive:"归档分类|Archive category",need:"登记需求|New need",
 approveNeed:"审核需求|Approve need",withdrawNeed:"撤回需求|Withdraw need",coverage:"评估覆盖|Assess coverage",
 propose:"提出改进|Propose improvement",move:"产品决策|Product decision",task:"创建执行任务|Create task",link:"关联已有任务|Link task",
 unlink:"解除任务关联|Unlink task",review:"效果复核|Review impact",complete:"完成任务|Complete task",
 project:"研究项目|Study",product:"产品|Product",products:"产品列（最多四个）|Product columns (up to four)",cohort:"批次|Cohort",
 parent:"上级分类|Parent category",name:"分类名称|Category name",position:"排序|Position",description:"通用说明|Description",
 title:"名称|Title",problem:"待解决问题|Problem",jobs:"要完成的工作|Jobs to be done",audience:"适用群体|Audience",
 workaround:"当前解决方式|Current approach",limits:"风险与局限|Risks and limitations",reviewOn:"下次复核|Next review",
 purpose:"产品研究用途依据及版本|Product use approval reference",importance:"需求重要性|Importance",
 profiles:"细分与画像|Segments and personas",support:"支持发现|Supporting findings",counter:"相反发现|Contrary findings",
 level:"满足程度|Coverage",basis:"服务依据|Service evidence",gap:"未满足部分|Gap",
 proposal:"改进方案|Proposal",customerValue:"客户价值|Customer value",businessValue:"业务价值|Business value",
 difficulty:"实施难度|Difficulty",priority:"改进优先级|Improvement priority",criteria:"验证目标及标准|Success criteria",
 baseline:"基线依据|Baseline evidence",comparison:"对比口径|Comparison method",scope:"已评估的需求|Assessed needs",
 starts:"验证开始|Observation start",ends:"验证结束|Observation end",conditions:"适用条件|Conditions",
 reason:"理由|Reason",actual:"实际结果|Observed result",verdict:"复核结论|Conclusion",finding:"实施后的新发现|New finding after implementation",
 work:"执行工作|Work",owner:"负责人|Owner",due:"截止时间|Due",MATERIALS:"核对产品服务材料|Check product service materials",
 PILOT:"执行产品服务试点|Run a product service pilot",CHECK:"复核服务交付流程|Review service delivery procedures",
 UNKNOWN:"未知|Unknown",HIGH:"高|High",MEDIUM:"中|Medium",LOW:"低|Low",NORMAL:"普通|Normal",URGENT:"紧急|Urgent",
 UNASSESSED:"未评估|Unassessed",UNMET:"未满足|Unmet",PARTIAL:"部分满足|Partial",FULL:"充分满足|Fully met",NA:"不适用|Not applicable",
 HYPOTHESIS:"假设|Hypothesis",SUPPORTED:"初步支持|Supported",REVIEWED:"已审核|Reviewed",CONFLICT:"存在冲突|Conflicting",
 WITHDRAWN:"已撤回|Withdrawn",PROPOSED:"待评估|Proposed",APPROVED:"已批准|Approved",IMPLEMENTING:"实施中|In progress",VERIFY:"待效果复核|Awaiting review",
 COMPLETED:"已完成|Completed",REJECTED:"已拒绝|Rejected",CANCELLED:"已取消|Cancelled",MET:"达到预期|Met",MISSED:"未达到预期|Missed",
 UNDETERMINED:"无法判断|Undetermined",INSUFFICIENT:"证据不足|Insufficient evidence",PROPOSE:"提出建议|Submitted",
 APPROVE:"批准实施|Approve",DEFER:"暂缓|Defer",RESEARCH:"进一步研究|More research",ADJUST:"调整方案|Request changes",
 REJECT:"拒绝|Reject",START:"开始实施|Start implementation",CANCEL:"取消方案|Cancel plan",SUPERSEDE:"已替代|Superseded",
 REVIEW:"效果复核|Impact review",TODO:"待办|To do",DONE:"已完成|Done",WAITING_APPROVAL:"待审批|Awaiting approval",OVERDUE:"逾期|Overdue",
 SUPPORT:"支持|Support",COUNTER:"反例|Counter",PROFILE:"适用群体|Audience",NEED:"需求|Need",PLAN:"方案|Plan",
 IMPROVEMENT_CATEGORY:"请核对上级分类和未归档的子类。|Check the parent and active subcategories.",
 IMPROVEMENT_INVALID:"请检查必填项、日期及重复引用，移除身份或联系资料。|Check required fields, dates and duplicates. Omit identifying details.",
 IMPROVEMENT_CONFLICT:"版本已变更或关联重复，请刷新核实。|Conflict or duplicate link. Reload to verify.",
 IMPROVEMENT_BASIS:"请核对审核状态、版本、用途和验证期间。|Check approval, versions, purpose and period.",
 IMPROVEMENT_TASK:"请检查任务授权、版本、分派资格及截止时间。|Check task rights, revision, assignment and due time.",
 IMPROVEMENT_STAGE:"请核对当前阶段、独立审批人和日期。|Check stage, independent approver and dates.",
 IMPROVEMENT_DENIED:"权限或依据不可用，请刷新。|Access or source unavailable. Reload.",
};
export const endpoint="/api/product-improvement";
export function href(view:string,params:Record<string,string|undefined>={}){
 const q=new URLSearchParams({view});
 for(const [k,v] of Object.entries(params))if(v)q.set(k,v);
 return "/product-improvement?"+q;
}
export function useImprovementText(){
 const shared=useResearchText();
 return {...shared,label:(key:string)=>labels[key]?.split("|")[shared.en?1:0]??shared.label(key)};
}
