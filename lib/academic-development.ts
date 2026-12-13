import { z } from "zod";
import { successGoalStatuses, successGoalTypes, successStatuses } from "./student-success-input";

export const assessmentKinds = ["SCHOOL","SUBJECT","GPA","LANGUAGE","STANDARDIZED","ENTRANCE","PERIODIC","OTHER"] as const;
export const resultStates = ["UNKNOWN","PLANNED","ABSENT","REPORTED","CONFIRMED","VOID"] as const;
export const feedbackSources = ["TEACHER","ADVISER","STUDENT","PARENT","SCHOOL","OTHER"] as const;
export const scoreSources = ["EXAM",...feedbackSources] as const;
export const formats = ["NUMBER","GRADE","TEXT"] as const;
export const decimalPattern = "^-?(0|[1-9][0-9]{0,7})([.][0-9]{1,4})?$";
const decimal = z.string().regex(new RegExp(decimalPattern));
const id = z.uuid(), revision = z.number().int().positive().max(2147483647);
const optionalText = z.string().nullable();
const label = (max: number) => z.string().trim().min(1).max(max);
const day = z.iso.date(), moment = z.iso.datetime({ offset: true });
const scoreSchema = z.strictObject({
  label: label(80), format: z.enum(formats), value: label(200).nullable(),
  min: decimal.nullable(), max: decimal.nullable(), levels: z.array(label(40)).max(40),
}).refine(part => {
  if (part.format === "NUMBER") return !part.levels.length && part.min !== null && part.max !== null
    && Number(part.min) < Number(part.max) && (part.value === null || decimal.safeParse(part.value).success
      && Number(part.value) >= Number(part.min) && Number(part.value) <= Number(part.max));
  if (part.min !== null || part.max !== null) return false;
  return part.format === "TEXT" ? !part.levels.length : part.levels.length >= 2 && new Set(part.levels).size === part.levels.length
    && (part.value === null || part.levels.includes(part.value));
});
export type Score = z.infer<typeof scoreSchema>;
const assessmentFields = {
  name: label(120), kind: z.enum(assessmentKinds), edition: label(80), dimension: label(80), scale: label(100),
  state: z.enum(resultStates), scores: z.array(scoreSchema).min(1).max(21),
  placement_id: id.nullable(), enrollment_id: id.nullable(), assessed_on: day, academic_year: label(20).min(4).nullable(), term: label(40).nullable(),
  source: z.enum(scoreSources), evidence: label(200).nullable(), notes: label(1000).nullable(), change_reference: label(200).min(5).nullable(),
};
export const assessmentData = z.strictObject({...assessmentFields, repeat_id:id.nullable(), repeat_revision:revision.nullable()})
  .refine(d => (d.repeat_id === null) === (d.repeat_revision === null))
  .refine(d => new Set(d.scores.map(p=>p.label.toLowerCase())).size === d.scores.length)
  .refine(d => ["REPORTED","CONFIRMED"].includes(d.state) ? d.scores[0]?.value != null : d.scores.every(part=>part.value===null))
  .refine(d => d.state !== "CONFIRMED" || d.evidence && ["SCHOOL","EXAM","TEACHER","OTHER"].includes(d.source));
const identity = {id, studentId:id, requestKey:id};
const assessmentCommand = z.strictObject({...identity,operation:z.literal("assessment"),expectedRevision:revision.nullable(),data:assessmentData})
  .refine(c=>c.expectedRevision === null ? c.data.change_reference===null && c.data.state!=="VOID" : c.data.change_reference!==null && !c.data.repeat_id);
const context = {case_id:id,case_revision:revision,goal_id:id,goal_revision:revision,assessment_id:id,assessment_revision:revision};
const link = z.strictObject({...context,operation:z.literal("link"),target_value:decimal.nullable(),measure_revision:revision.nullable()});
const review = z.strictObject({...context,goal_id:id.nullable(),goal_revision:revision.nullable(),assessment_id:id.nullable(),assessment_revision:revision.nullable(),
  operation:z.enum(["FEEDBACK","REVIEW"]),source:z.enum(feedbackSources),occurred_at:moment,summary:label(2000),next_steps:label(4000).nullable(),
  next_review_on:day.nullable(),task_due_at:moment.nullable(),
}).refine(d=>(d.goal_id===null)===(d.goal_revision===null) && (d.assessment_id===null)===(d.assessment_revision===null)
  && (d.operation==="REVIEW" || d.next_review_on===null));
export const academicCommand = z.discriminatedUnion("operation",[assessmentCommand,
  z.strictObject({...identity,operation:z.literal("review"),data:z.union([link,review])})]);
export const academicQuery = z.strictObject({
  studentId:id,resource:z.enum(["summary","assessments","history","trends","goals","feedback","cases","options"]),
  recordId:id.optional(),series:z.string().regex(/^[0-9a-f]{64}$/).optional(),page:z.coerce.number().int().min(1).max(100000).default(1),
  kind:z.enum(assessmentKinds).optional(),placement:id.optional(),year:label(20).optional(),from:day.optional(),to:day.optional(),
  enrollment:id.optional(),q:z.string().max(80).optional(),
}).refine(q=>(!q.from||!q.to||q.from<=q.to) && (q.resource!=="history"||q.recordId) && (q.resource!=="trends"||q.series)
  && (q.resource!=="options"||q.enrollment));
const pageShape = {page:revision,pageSize:revision,total:z.number().int().nonnegative()};
const pageOf = <T extends z.ZodType>(row:T)=>z.object({...pageShape,items:z.array(row)});
const cohort = {cohort_name_zh:optionalText,cohort_name_en:optionalText};
const owner = {owner_id:id.nullable(),owner_name_zh:optionalText,owner_name_en:optionalText};
const assessment = z.object({...assessmentFields,...cohort,id,revision,comparison_key:z.string(),recorder_zh:optionalText,recorder_en:optionalText,
  recorded_at:z.string(),confirmed_at:optionalText,can_edit:z.boolean()});
export const goal = z.object({...cohort,...owner,id,revision,title:z.string(),description:optionalText,status:z.enum(successGoalStatuses),
  goal_type:z.enum(successGoalTypes),target_on:day.nullable(),achieved_at:optionalText,case_id:id,case_revision:revision,case_status:z.enum(successStatuses),
  enrollment_id:id,case_owner_id:id.nullable(),case_owner_zh:optionalText,case_owner_en:optionalText,
  next_review_on:day.nullable(),can_edit:z.boolean(),measure_revision:revision.nullable(),target_value:optionalText,
  name:optionalText,dimension:optionalText,scale:optionalText,edition:optionalText,baseline_on:day.nullable(),baseline_value:optionalText,
  stale:z.boolean(),latest_on:day.nullable(),actual:optionalText,gap:optionalText,outcomes:z.coerce.number().int().nonnegative()});
const feedback = z.object({id,case_id:id,occurred_at:z.string(),summary:optionalText,next_steps:optionalText,conducted_name_zh:optionalText,conducted_name_en:optionalText,
  source:z.enum(feedbackSources).nullable(),review_kind:z.enum(["FEEDBACK","REVIEW"]).nullable(),goal_title:optionalText,
  assessment:optionalText,assessed_on:day.nullable(),assessment_revision:revision.nullable(),stale:z.boolean(),task_id:id.nullable(),task_status:optionalText});
const caseRow = z.object({...cohort,...owner,id,revision,status:z.enum(successStatuses),enrollment_id:id,next_review_on:day.nullable(),can_edit:z.boolean()});
const preview = assessment.pick({name:true,dimension:true,scale:true,edition:true,assessed_on:true,state:true,scores:true});
export const summarySchema = z.object({recent:preview.nullable(),language:preview.nullable(),planned:preview.nullable(),
  active:z.number().int().nonnegative(),review:day.nullable()});
export const assessmentPage = pageOf(assessment);
export const goalPage = pageOf(goal);
export const feedbackPage = pageOf(feedback);
export const casePage = pageOf(caseRow);
export const optionPage = pageOf(assessment.pick({id:true,revision:true,name:true,kind:true,edition:true,dimension:true,scale:true,assessed_on:true,state:true,scores:true}));
export const trendPage = pageOf(z.object({assessed_on:day,sittings:z.coerce.number().int().positive(),actual:optionalText,change:optionalText}));
export type AcademicSummary = z.infer<typeof summarySchema>;
export type Assessment = z.infer<typeof assessment>;
export type AcademicGoal = z.infer<typeof goal>;
export type AcademicCase = z.infer<typeof caseRow>;
export type AssessmentOption = z.infer<typeof optionPage>["items"][number];
