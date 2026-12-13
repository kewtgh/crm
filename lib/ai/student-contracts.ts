import { z } from "zod";

export const studentRoutes = ["student.summary", "student.progress.review", "student.pathway.plan",
  "admission.review", "visa.review", "student.transfer.plan", "student.report.draft"] as const;
export type StudentRoute = typeof studentRoutes[number];
export function isStudentRoute(key: string): key is StudentRoute {
  return studentRoutes.some(route => route === key);
}

// Purpose and recipient are explicit. References point to assessments kept outside the AI logs.
const reference = z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{2,79}$/);
export const studentPermission = z.strictObject({
  enabled: z.boolean(), fields: z.literal("education-v1"),
  routes: z.array(z.enum(studentRoutes)).min(1).max(7).refine(a => new Set(a).size === a.length),
  fallback: z.boolean(), basis: z.enum(["SERVICE","CONSENT","OTHER"]),
  reportApproval: reference.optional(), approval: reference, safeguards: reference, deletion: reference,
  region: z.string().trim().regex(/^[A-Za-z0-9_-]{2,40}$/),
  through: z.iso.date(), retentionDays: z.int().min(0).max(30)
}).refine(p=>!p.routes.includes("student.report.draft")||!!p.reportApproval&&p.reportApproval!==p.approval);
export type StudentPermission = z.infer<typeof studentPermission>;
export type StudentScope = {studentId:string; sourceId?:string};
export const permissionChange = z.strictObject({
  kind:z.literal("permission"), studentId:z.uuid(), providerId:z.uuid(), providerVersion:z.int().positive(),
  version:z.int().nonnegative(), settings:studentPermission
});

const scope = { studentId:z.uuid(), requestKey:z.uuid(), locale:z.enum(["en","zh"]) };
export const studentRequests = [
  z.strictObject({...scope,route:z.literal("student.report.draft"),sourceId:z.uuid()}),
  z.strictObject({...scope,route:z.literal("student.summary")}),
  z.strictObject({...scope,route:z.literal("student.progress.review"),sourceId:z.uuid().optional()}),
  z.strictObject({...scope,route:z.literal("student.pathway.plan")}),
  z.strictObject({...scope,route:z.literal("admission.review"),sourceId:z.uuid()}),
  z.strictObject({...scope,route:z.literal("visa.review"),sourceId:z.uuid()}),
  z.strictObject({...scope,route:z.literal("student.transfer.plan"),sourceId:z.uuid()}),
] as const;

export const studentGuidance = {
  "student.report.draft":"Plan a short family-facing report from the explicitly selected evidence. Prioritize comparable change, distinguish goals from results and propose a practical next step with the family. Do not infer outcomes or make promises.",
  "student.summary":"Prioritize current placements, confirmed attainment evidence, active goals and outstanding work. Preserve parallel stages. Include both education and action evidence when available.",
  "student.progress.review":"Prefer measured gaps, previous comparable changes and evidence revisions. Separate observations, service delivery and outcomes. Suggest a concrete review of the plan. Never assess ability or health.",
  "student.pathway.plan":"Choose two distinct preparation options. Compare consolidating current learning with verifying entry requirements or investigating another intake. External conditions must be verified separately.",
  "admission.review":"Prioritize the selected application, recorded supplementary requests and actual attendance checks. Missing CRM evidence does not establish missing documents or a decision.",
  "visa.review":"Review only this attempt. Distinguish the appointment, a decision, its human confirmation and issuance. Never give immigration advice or promise a result.",
  "student.transfer.plan":"Use the supplied plan, its tentative flag and actual destination entry. Respect independent source and target stages. Never calculate dates or treat an offer as attendance."
} satisfies Record<StudentRoute,string>;

// Workspace prompt versions can select an emphasis, but cannot convey free text.
export function studentPromptOptions(route:StudentRoute) {
  return [studentGuidance[route], studentGuidance[route]+" Prioritize verification before planning.",
    studentGuidance[route]+" Prioritize the next practical step and unresolved questions."] as const;
}

// Model ranks and combines grounded interpretations. Numbers, statuses, dates, labels and links
// are rendered locally. The output language contains no free-form factual or executable slot.
export const reasons = ["CONTEXT","GAP","MEASURED","CHANGED","TREND","FOLLOW_UP","IN_PROGRESS","RECHECK","VERIFY_ENTRY","TENTATIVE","CONFIRM_VISA","CHECK_EXPIRY","MATERIALS","OBSERVATION","EFFECT","PLAN"] as const;
export const steps = ["VERIFY","PRACTICE","REVIEW","SUPPORT","PREPARE","COMPARE","CHECK_DOCUMENTS","CHECK_APPOINTMENT","CHECK_DECISION","CHECK_DESTINATION","USE_TASK"] as const;
export type Reason = typeof reasons[number];
export type Step = typeof steps[number];
const key = z.string().regex(/^E[1-9][0-9]?$/);
const core = {
  findings:z.array(z.strictObject({key,reason:z.enum(reasons)})).min(1).max(5),
  steps:z.array(z.strictObject({key,step:z.enum(steps)})).min(1).max(4),
};
function define<const Q extends readonly [string,...string[]]>(route:StudentRoute, questions:Q) {
  return {module:"STUDENTS",capability:"education.view",
    instruction:studentGuidance[route]+" Return ranked findings and next steps using each key's exact allowed reasons and steps. Reference the primary key. No duplicate keys within a list. Choose verification questions, never assertions. Use only field values in the response schema.",
    output:z.strictObject({...core, questions:z.array(z.enum(questions)).min(1).max(3)})} as const;
}
const plan = define("student.pathway.plan",["ENTRY_RULES","INTAKE","TARGET"]);
export const studentCatalog = {
  "student.report.draft":define("student.report.draft",["REVIEW_DATE","TARGET","NEXT_STAGE"]),
  "student.summary":define("student.summary",["TARGET","REVIEW_DATE","NEXT_STAGE"]),
  "student.progress.review":define("student.progress.review",["COMPARABLE","FEEDBACK","TARGET","REVIEW_DATE"]),
  "student.pathway.plan":{...plan,output:plan.output.extend({options:z.array(z.enum(["CONSOLIDATE","ENTRY_CHECK","LATER_INTAKE"])).min(2).max(3)})},
  "admission.review":define("admission.review",["MATERIAL_LIST","DECISION","ATTENDANCE"]),
  "visa.review":define("visa.review",["APPOINTMENT","DECISION","ISSUANCE"]),
  "student.transfer.plan":define("student.transfer.plan",["DESTINATION","ATTENDANCE","INTAKE"]),
};
export type StudentAnalysis = z.infer<(typeof studentCatalog)[StudentRoute]["output"]>;
export type EducationFact = {
  key:string; kind:string; stage?:string; data:Record<string,string|number|boolean>; reasons:Reason[]; steps:Step[];
};
export type StudentEvidence = EducationFact & {href:string; caseId?:string; taskId?:string};
export type AiTaskTarget = Pick<import("../student-actions").StudentAction,"origin"|"student_id"|"source_id"|"case_id"|"revision"|"case_revision"|"cycle"|"work_kind">;
export type StudentContext = {studentId:string; evidence:StudentEvidence[]; partial:boolean; existingWork:boolean;
  cases:{id:string;key:string;openTasks:number}[]; tasks:AiTaskTarget[]};
export type StudentSuggestion = {key:string; index:number; title:string; plan:string};

export function validAnalysis(value:StudentAnalysis,facts:EducationFact[]) {
  const distinct = (items:string[]) => new Set(items).size===items.length;
  const lookup=(key:string)=>facts.find(f=>f.key===key);
  return value.findings.some(f=>f.key===facts[0]?.key) &&
    distinct(value.findings.map(f=>f.key)) && distinct(value.steps.map(f=>f.key)) &&
    distinct(value.questions) && (!("options" in value)||distinct(value.options)) &&
    value.findings.every(f=>lookup(f.key)?.reasons.includes(f.reason)) &&
    value.steps.every(s=>lookup(s.key)?.steps.includes(s.step));
}
