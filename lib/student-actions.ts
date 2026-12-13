import {z} from "zod";

export const origins=["APPLICATION","MILESTONE","VISA","MATRICULATION","TRANSFER","ASSESSMENT","REVIEW","CASE","GOAL","RISK","INTERVENTION","HANDOVER","PROGRESSION","TASK"] as const;
export const workKinds=["APPLICATION_DEADLINE","APPLICATION_RESULT","MATERIALS","VISA_REVIEW","VISA_CHANGED","VISA_DOCUMENTS","VISA_FOLLOW_UP","VISA_APPOINTMENT","VISA_EXPIRY","ENTRY_FOLLOW_UP","ENTRY_CONFIRM","TRANSFER_FOLLOW_UP","TRANSFER_PREP","TRANSFER_ENTRY","ASSESSMENT","SUPPORT_REVIEW","HANDOVER","GOAL","GOAL_REVIEW","EVIDENCE","INTERVENTION","EFFECT","SUPPORT_ISSUE","PROGRESSION","REVIEW_EVIDENCE","VISIT_TASK","TASK"] as const;
export const scopes=["mine","team","all"] as const;
export const periods=["any","today","overdue","week","month","undated"] as const;
export const needs=["any","confirm","handover","unassigned"] as const;
const id=z.uuid(), text=z.string(), opt=text.nullable(), count=z.int().nonnegative(), rev=z.int().positive();
const date=z.iso.date().nullable(), time=z.iso.datetime({offset:true}).nullable();
export const actionFilters=z.strictObject({
  scope:z.enum(scopes).default("all"),when:z.enum(periods).default("any"),need:z.enum(needs).default("any"),
  student:id.optional(),school:id.optional(),owner:id.optional(),product:id.optional(),cohort:id.optional(),
  origins:text.max(250).refine(value=>value.split(",").every(x=>z.enum(origins).safeParse(x).success)).optional(),
  page:z.coerce.number().int().positive().max(100000).default(1),
  detail:text.max(180).optional(),taskPage:z.coerce.number().int().positive().max(100000).optional(),
});
export const actionTask=z.strictObject({
  subject:id,origin:z.enum(["APPLICATION","MILESTONE","ASSESSMENT","CASE"]),source:id,expectedRevision:rev,cycle:text.min(1).max(64),
  task:z.strictObject({title:text.trim().min(1).max(160),ownerId:id,dueAt:z.iso.datetime({offset:true})}),
  requestKey:text.min(8).max(160),
});
const task=z.object({
  id,revision:rev,title_zh:text,title_en:text,status:text,due_at:time,priority:text,editable:z.boolean(),
  owner_id:id.nullable(),owner_zh:opt,owner_en:opt,unavailable:z.boolean(),reminder:z.boolean(),unread:z.boolean(),
});
const action=z.object({
  action_id:text,origin:z.enum(origins),source_id:id,work_kind:z.enum(workKinds),cycle:text,
  student_id:id,student_zh:opt,student_en:opt,student_number:opt,
  owner_id:id.nullable(),owner_name_zh:opt,owner_name_en:opt,owner_missing:z.boolean(),
  enrollment_id:id.nullable(),application_id:id.nullable(),case_id:id.nullable(),case_revision:rev.nullable(),
  case_owner_zh:opt,case_owner_en:opt,case_status:opt,
  name_zh:opt,name_en:opt,cohort_zh:opt,cohort_en:opt,caption:opt,
  revision:rev.nullable(),state:text,due_on:date,due_at:time,event_on:date,
  confirmation:z.boolean(),overdue:z.boolean(),unassigned:z.boolean(),can_create:z.boolean(),urgent:z.boolean(),
  task_count:count,open_count:count,tasks:z.array(task),
});
export const actionPage=z.object({
  page:rev,pageSize:rev,total:count,today:z.iso.date(),timezone:text,students:count,
  tasks:count,openTasks:count,overdue:count,unassigned:count,dueToday:count,items:z.array(action),
});
export type StudentAction=z.infer<typeof action>;
export type ActionTask=z.infer<typeof task>;

export function studentActionHref(row:Pick<StudentAction,"origin"|"source_id"|"student_id"|"enrollment_id"|"case_id">){
  const {source_id:id,origin}=row;
  switch(origin){
    case "APPLICATION":return "/applications?focus="+id;
    case "MILESTONE":return "/enrollments?focus="+row.enrollment_id+"&tab=admissions&milestoneId="+id;
    case "VISA":case "MATRICULATION":case "TRANSFER":return "/students?focus="+row.student_id+"&view=tracking&trackingId="+id;
    case "REVIEW":return "/students?focus="+row.student_id+"&view=academic&feedbackId="+id;
    case "ASSESSMENT":return "/students?focus="+row.student_id+"&view=academic&assessmentId="+id;
    case "PROGRESSION":return "/students?focus="+row.student_id+"&view=academic";
    case "TASK":return "/tasks/"+id;
    default:return "/student-success?focus="+row.case_id+"&work="+origin+"&item="+id;
  }
}
