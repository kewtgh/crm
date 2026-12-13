import {z} from "zod";
import {feedbackSources,goal} from "./academic-development";
import {successHealth,successStatuses} from "./student-success-input";

const id=z.uuid(), rev=z.int().positive().max(2147483647), text=z.string(), optional=text.nullable();
const date=z.iso.date(), time=z.iso.datetime({offset:true});
const notes={reason:text.trim().min(1).max(1000),nextSteps:text.trim().min(1).max(2000)};
const evidence={assessmentId:id.optional(),assessmentRevision:rev.optional()};
const goalRef={goalId:id.optional(),goalRevision:rev.optional()};
const task=z.strictObject({title:text.trim().min(1).max(160),ownerId:id,dueAt:time});
const token=text.regex(/^[0-9a-f]{64}$/);
const key=text.regex(/^(TASK|GOAL|INTERVENTION|RISK):[a-f0-9-]{36}$/);
const command=z.discriminatedUnion("kind",[
  z.strictObject({kind:z.literal("EVALUATE"),...notes,...evidence,goalId:id,goalRevision:rev,measureRevision:rev.nullable(),
    previousEvent:id.optional(),effectiveOn:date,conclusion:z.enum(["ACTIVE","ACHIEVED","NOT_ACHIEVED"])}),
  z.strictObject({kind:z.literal("VISIT"),...goalRef,...evidence,source:z.enum(feedbackSources),summary:text.trim().min(1).max(2000),
    occurredAt:time,nextSteps:text.trim().max(2000),task:task.optional(),health:z.enum(successHealth).optional(),
    rationale:notes.reason.optional(),setReview:z.boolean(),reviewOn:date.nullable().optional()}),
  z.strictObject({kind:z.literal("TASK"),task,...goalRef,interventionId:id.optional(),interventionRevision:rev.optional(),
    checkinId:id.optional(),checkinRevision:rev.optional()}),
  z.strictObject({kind:z.literal("TRANSITION"),...notes,token,recipientId:id.optional(),conclusion:z.enum(successStatuses),reviewOn:date.nullable(),
    decisions:z.record(key,z.enum(["KEEP","DEFER"]))}),
  z.strictObject({kind:z.literal("ASSIGN"),...notes,token,recipientId:id,changeCaseOwner:z.boolean(),
    decisions:z.record(key,z.enum(["KEEP","REASSIGN"]))}),
  z.strictObject({kind:z.literal("HANDOVER"),...notes,recipientId:id,destinationId:id.optional(),destinationRevision:rev.optional()}),
  z.strictObject({kind:z.enum(["ACCEPT","WITHDRAW"]),reason:notes.reason,previousEvent:id}),
]).refine(value=>{
  const row:Record<string,unknown>=value;
  return ["goal","assessment","destination","intervention","checkin"].every(prefix=>
    (row[prefix+"Id"]==null)===(row[prefix+"Revision"]==null)) &&
    (value.kind!=="VISIT"||Boolean(value.health)===Boolean(value.rationale)&&value.setReview===(value.reviewOn!==undefined));
});
export const serviceSave=z.strictObject({caseId:id,expectedRevision:rev,requestKey:text.min(8).max(160),command});
export const serviceEvent=z.object({id,case_id:id,case_revision:rev,kind:z.enum(["EVALUATE","ASSIGN","TRANSITION","HANDOVER","ACCEPT","WITHDRAW"]),
  source_en:optional,source_zh:optional,destination_en:optional,destination_zh:optional,actor_id:id,recipient_id:id.nullable(),actor_en:optional,actor_zh:optional,previous_en:optional,previous_zh:optional,recipient_en:optional,recipient_zh:optional,
  effective_on:date,recorded_at:text,goal_title:optional,goal_revision:rev.nullable(),assessment_revision:rev.nullable(),evidence:optional,
  evidence_stale:z.boolean(),reason:text,next_steps:optional,conclusion:optional,previous_event:id.nullable(),response:optional,
  destination_id:id.nullable(),destination_revision:rev.nullable(),
  decisions:z.array(z.object({item_id:id,kind:text,action:text,label:optional,label_zh:optional,revision:rev})).nullable()});
const serviceGoal=z.object({id,revision:rev,title:text,status:text,evaluation:optional,evaluated_on:optional,evaluation_id:id.nullable(),
  evaluated_revision:rev.nullable(),stale:z.boolean().nullable(),academic:goal.nullable()});
export const serviceBrief=z.object({revision:rev,token,goals:z.array(serviceGoal),healthAt:optional,pending:z.array(serviceEvent),
  outcomes:z.array(z.object({id,title:text,result:text,day:date})),lastVisit:z.object({summary:optional,source:optional,next_steps:optional}).nullable(),
  work:z.array(z.object({id,kind:z.enum(["GOAL","RISK","INTERVENTION","TASK"]),revision:rev,label:text,label_zh:text,status:text,
    due:date.nullable(),owner:optional,owner_zh:optional,editable:z.boolean(),goal_id:id.nullable(),intervention_id:id.nullable()}))});
export const serviceInbox=z.object({more:z.boolean().optional(),items:z.array(z.object({id,student_name_en:optional,student_name_zh:optional,cohort_name_en:optional,cohort_name_zh:optional}))});
export const serviceHistory=z.object({items:z.array(serviceEvent)});
export const serviceTargets=z.object({items:z.array(z.object({id,revision:rev,cohort_name_zh:optional,cohort_name_en:optional,
  product_name_zh:optional,product_name_en:optional,status:text,created_at:text,owner_name_zh:optional,owner_name_en:optional}))});
export type ServiceBrief=z.infer<typeof serviceBrief>;
export type ServiceEvent=z.infer<typeof serviceEvent>;
export type ServiceGoal=z.infer<typeof serviceGoal>;
export type ServiceAction={kind:z.infer<typeof command>["kind"];goal?:ServiceGoal;event?:ServiceEvent;
  interventionId?:string;interventionRevision?:number;checkinId?:string;checkinRevision?:number;context?:string};
export function transitions(status:string){
  switch(status){
    case "PLANNING":return ["ACTIVE","PAUSED","COMPLETED","CLOSED"];
    case "ACTIVE":return ["PAUSED","COMPLETED","CLOSED"];
    case "PAUSED":return ["ACTIVE","COMPLETED","CLOSED"];
    case "COMPLETED":return ["ACTIVE","CLOSED"];
    case "CLOSED":return ["ACTIVE"];
    default:return [];
  }
}
