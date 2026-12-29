import { z } from "zod";

// One registry for the wire allow-list, domain gates, visual units and drill labels.
export const metrics = {
  open: ["sales", "当前开放商机", "Open opportunities"],
  openValue: ["sales", "开放商机金额", "Open value", "money"],
  won: ["sales", "期间赢单", "Won", "event"],
  lost: ["sales", "期间失单", "Lost", "event"],
  discovery: ["sales", "需求探索", "Discovery"],
  evaluation: ["sales", "评估", "Evaluation"],
  hesitation: ["sales", "考虑", "Hesitation"],
  payment: ["sales", "付款阶段", "Payment stage"],
  quotes: ["quotes", "当前报价", "Quotes"],
  enrollments: ["education", "报名记录", "Enrollments"],
  students: ["education", "独立学生", "Distinct students"],
  lead: ["education", "线索", "Lead"],
  interested: ["education", "有意向", "Interested"],
  registering: ["education", "报名中", "Registering"],
  active: ["education", "在读服务项目", "Active enrollments"],
  completed: ["education", "已完成", "Completed"],
  withdrawn: ["education", "已退出", "Withdrawn"],
  cancelled: ["education", "已取消", "Cancelled"],
  created: ["education", "新增报名", "New enrollments", "event"],
  activated: ["education", "转为有效", "Activated", "event"],
  finished: ["education", "完成报名项目", "Completions", "event"],
  exits: ["education", "退出", "Withdrawals", "event"],
  cancels: ["education", "取消", "Cancellations", "event"],
  entered: ["education", "已确认实际入学", "Confirmed school entries", "event"],
  contracts: ["finance", "合同数", "Contracts"],
  shared: ["finance", "共享合同", "Shared contracts"],
  contracted: ["finance", "合同金额", "Contract value", "money"],
  receivable: ["finance", "应收计划", "Scheduled", "money"],
  outstanding: ["finance", "未清应收", "Outstanding", "money"],
  overdue: ["finance", "逾期应收", "Overdue", "money"],
  collected: ["finance", "当前净实收", "Net collected", "money"],
  applied: ["finance", "含已应用资金", "Of which applied cash", "money"],
  receipts: ["finance", "期间收款", "Gross receipts", "cash"],
  refunds: ["finance", "期间完成退款", "Paid refunds", "cash"],
  revenue: ["recognition", "已过账收入", "Posted revenue", "cash"],
  primary: ["channel", "主归因报名", "Primary enrollments"],
  assist: ["channel", "辅助归因报名", "Assisted enrollments"],
  partner: ["channel", "机构来源", "Organizations"],
  referral: ["channel", "推荐来源", "Referrals"],
  campaign: ["channel", "推广来源", "Campaigns"],
  event: ["channel", "活动来源", "Events"],
  contact: ["channel", "联系人来源", "Contacts"],
  commission: ["commission", "净计提佣金", "Net commission accruals", "cash"],
  serving: ["education", "在服务个案", "Active cases"],
  closed: ["education", "已完成或关闭个案", "Completed or closed cases"],
  review: ["education", "逾期及七日内复核", "Review due by day seven"],
  goals: ["education", "已评估目标", "Evaluated goals"],
  achieved: ["education", "已达成目标", "Achieved goals"],
  risks: ["education", "开放关注记录", "Open signals"],
  interventions: ["education", "进行中支持措施", "Active interventions"],
  outcomes: ["education", "登记成果", "Recorded outcomes", "event"],
  feedback: ["feedback", "报告反馈", "Report responses", "event"],
  pending: ["feedback", "其中尚待处理", "Still pending", "event"],
} as const;
export type Metric = keyof typeof metrics;
export type Domain = typeof metrics[Metric][0];
export const metricKeys = Object.keys(metrics) as Metric[];
export const money = (key: Metric) => ["money", "cash"].includes(metrics[key][3] ?? "");
export const period = (key: Metric) => ["event", "cash"].includes(metrics[key][3] ?? "");
export const pageSize = 12;
const ids = z.string().max(295).default("").transform(s => s ? s.split(",") : [])
  .pipe(z.array(z.uuid()).max(8)).transform(values => [...new Set(values)]);
const page = z.coerce.number().int().min(1).max(100000).default(1);
export const performanceSchema = z.strictObject({
  products: ids, cohorts: ids, group: z.enum(["product","cohort"]).default("product"),
  currency: z.string().regex(/^[A-Z]{3}$/).default("CNY"),
  from: z.iso.date().optional(), to: z.iso.date().optional(),
  page, detail: z.enum(metricKeys).optional(), detailPage: page,
  picker: z.enum(["product","cohort"]).optional(), search: z.string().trim().max(80).default(""),
}).refine(({from,to}) => !from && !to || Boolean(from && to && from <= to && Date.parse(to)-Date.parse(from) <= 730*86400000));
export type PerformanceFilter = z.infer<typeof performanceSchema>;
export type Choice = {id:string; code:string; zh:string; en:string};
export type Values = Partial<Record<Metric,string>>;
export type PerformanceResult = {
  from:string; to:string; today:string; timezone:string; currency:string;
  products:Choice[]; cohorts:Choice[]; total:number; page:number; cohortScope:boolean;
  allowed:Domain[]; totals:Values; months:{month:string; values:Values}[];
  rows:(Choice & {product:string; capacity:number|null; target:number|null; values:Values})[];
  partners:{zh:string; en:string; primary:number; assist:number}[];
  details:{kind:string; id:string; label:string; en:string; code:string; day:string|null; amount:string}[];
  detailCount:number;
};
export function percent(numerator:string|undefined, denominator:number|null) {
  if (!denominator || denominator < 0) return null;
  return Math.round(Number(numerator ?? 0) * 1000 / denominator) / 10;
}
