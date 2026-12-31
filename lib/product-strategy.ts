import {z} from "zod";

export const kinds=["strategy","concept","portfolio","roadmap"] as const;
export const fields=["problem","audience","buyer","proposition","vision","jobs","positioning","hypothesis","observations","feasibility","risks","goal","criteria","dependencies"] as const;
export const decisions=["APPROVED","DEFERRED","REWORK","REJECTED"] as const;
export const outcomes=["MET","PARTIAL","MISSED","UNKNOWN"] as const;
export const roles=["CORE","GROWTH","EXPLORE","SUPPORT"] as const;
export const horizons=["NOW","NEXT","LATER"] as const;
export const directions=["INVEST","MAINTAIN","REFINE","REDUCE","EXIT"] as const;
export const states=["DRAFT","SUBMITTED",...decisions,"RETIRED","CONVERTED","SUPERSEDED"] as const;
export type Kind=typeof kinds[number];
const text=z.string().trim().min(1).max(600);
const key=z.uuid(),date=z.iso.date().optional(),ref=key.optional();
const objective=z.strictObject({goal:text,method:text,metric:text.optional(),responsible:ref,starts:z.iso.date(),ends:z.iso.date()});
const base={requestKey:key},target={...base,id:key,revision:z.int().positive()};
const note={...target,reason:text,conditions:text.optional(),review:date};
export const planCommand=z.discriminatedUnion("op",[
 z.strictObject({...base,op:z.literal("save"),id:ref,revision:target.revision.optional(),kind:z.enum(kinds),
  objectives:z.array(objective).max(9).optional(),
  sources:z.array(z.strictObject({need:key,project:key,basis:text.min(3).max(80),judgment:text,expires:z.iso.date(),confirmed:z.literal(true)})).max(5).optional(),
  related:ref,relation:z.enum(["PREREQUISITE","NEXT","COMPLEMENT","ALTERNATIVE","HANDOFF"]).optional(),relationship:text.optional(),
  product:ref,concept:ref,strategy:ref,task:ref,project:ref,need:ref,improvement:ref,confirmed:z.literal(true).optional(),
  basis:text.min(3).max(80).optional(),expires:date,judgment:text.optional(),title:text.max(120),
  ...Object.fromEntries(fields.map(f=>[f,text.optional()])),
  starts:date,ends:date,review:date,role:z.enum(roles).optional(),horizon:z.enum(horizons).optional(),
  direction:z.enum(directions).optional(),priority:z.enum(["HIGH","NORMAL","LOW"])}),
 z.strictObject({...target,op:z.literal("submit")}),
 z.strictObject({...target,op:z.literal("withdraw"),withdrawNeed:ref}),
 z.strictObject({...note,op:z.literal("decide"),action:z.enum(decisions)}),
 z.strictObject({...note,op:z.literal("review"),goalIndex:z.coerce.number().int().min(0).max(9).optional(),action:z.enum(outcomes)}),
 z.strictObject({...note,op:z.literal("retire")}),
 z.strictObject({...target,op:z.literal("convert"),confirm:z.literal(true),product:ref,code:z.string().regex(/^[a-zA-Z0-9-]{2,40}$/).optional(),
  zh:text.max(100).optional(),en:text.max(100).optional(),billing:z.enum(["PROJECT","TERM","MONTH","YEAR","SCHOOL_YEAR","SEASON"]).optional(),
  duration:text.max(80).optional(),durationEn:text.max(80).optional()})
]);
export const planQuery=z.strictObject({kind:z.enum(kinds).default("strategy"),page:z.coerce.number().int().min(1).max(10000).default(1),
 product:ref,focus:ref,q:z.string().trim().max(120).default(""),status:z.enum(states).optional(),from:date,to:date,
 picker:z.enum(["responsible","product","concept","strategy","need","improvement","task"]).optional()});
export type Option={id:string;zh:string;en:string;project?:string};
export type Plan=Partial<Record<typeof fields[number],string>>&{
 id:string;title:string;kind:Kind;version:number;revision:number;owner:string;mine:boolean;status:string;previous_id?:string;successor?:string;
 product_id?:string;converted_id?:string;concept_id?:string;strategy_id?:string;product_zh?:string;product_en?:string;lifecycle?:string;concept_title?:string;
 horizon?:string;portfolio_role?:string;direction?:string;priority:string;starts?:string;ends?:string;review_on?:string;
 linked_task?:string;task_status?:string;source?:{project:string;need?:string;improvement?:string;basis:string;judgment:string;expires:string};
 objectives?:(z.infer<typeof objective>&{delegate?:Option;unavailable?:boolean})[];sources?:NonNullable<Plan['source']>[];
 related_id?:string;relation_kind?:string;relation_note?:string;
 history?:{goal_index?:number;revision:number;action:string;recorded:string;actor:string;reason?:string;conditions?:string;review_on?:string}[];
};
export type PlanPage={items:Plan[];more:boolean};
