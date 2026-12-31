import {z} from "zod";
export const statuses=["DRAFT","IN_REVIEW","PREPARING","IN_OPERATION","UNDER_REVIEW","CLOSED","CANCELLED"] as const;
export const checks=["COMMERCIAL","SERVICE","PARTNER","QUALITY","STAFFING"] as const;
export const resources=["PEOPLE","EXPERTISE","LABOR","EXTERNAL","ROOM","EQUIPMENT","OTHER"] as const;
export const results=["MET","PARTIAL","MISSED","INSUFFICIENT","UNKNOWN"] as const;
export const states=["PENDING","PASS","CONDITIONAL","BLOCKED","NA"] as const;
const id=z.uuid(),text=z.string().trim().min(1).max(600),date=z.iso.date(),qty=z.string().regex(/^\d{1,9}(\.\d{1,2})?$/);
const base={requestKey:id,reason:text},record={...base,id,revision:z.int().positive()};
const brief={title:text.max(120),goal:text.optional(),recruitment:text.optional(),requirements:text.optional(),risks:text.optional(),
 starts:date.optional(),ends:date.optional(),review:date.optional()};
const scope={cohort:id.optional(),spec:id.optional()};
const item={...record,op:z.literal("add"),title:text.max(120),section:id.optional(),responsible:id.optional(),requirement:text,due:date.optional()};
export const command=z.union([
 z.strictObject({...base,...brief,...scope,op:z.literal("create"),product:id}),
 z.strictObject({...record,...brief,...scope,op:z.literal("revise")}),
 z.strictObject({...record,...brief,op:z.literal("edit")}),
 z.strictObject({...item,category:z.enum(checks),required:z.boolean()}),
 z.strictObject({...item,category:z.enum(resources),required:z.literal(false),quantity:qty.optional(),unit:text.max(32)}),
 z.strictObject({...record,op:z.literal("link"),item:id.optional(),task:id}),
 z.strictObject({...record,op:z.literal("verify"),item:id,state:z.enum(states)}),
 z.strictObject({...record,op:z.literal("verify"),item:id,confirmed:qty}),
 z.strictObject({...record,op:z.literal("review"),improvement:id.optional(),state:z.enum(results),actual:text,basis:text,variance:text,issues:text,followUp:text,nextReview:date.optional()}),
 z.strictObject({...record,op:z.literal("switch"),priorRevision:z.int().positive()}),
 z.strictObject({...record,op:z.literal("workflow"),template:id.optional(),instance:id.optional()}),
 z.strictObject({...record,op:z.enum(["submit","approve","return","cancel","start","close"])})
]);
export const query=z.strictObject({overview:z.literal("1").optional(),product:id.optional(),cohort:id.optional(),focus:id.optional(),status:z.enum(statuses).optional(),
 picker:z.enum(["product","cohort","task","spec","responsible","template","instance","improvement"]).optional(),q:z.string().max(80).default(""),page:z.coerce.number().int().min(1).max(10000).default(1)});
export type Option={id:string;zh:string;en:string;assigned?:number;status?:string;deadline?:string;target?:number;capacity?:number};
export type Plan={id:string;title:string;product_id:string;cohort_id?:string;spec_id?:string;previous_id?:string;pending_switch?:boolean;prior_revision?:number;successor?:string;mine:boolean;owner:string;
 status:string;revision:number;starts?:string;ends?:string;review_on?:string;goal?:string;requirements?:string;recruitment?:string;risks?:string;
 product:string;cohort?:string;version?:number;spec_status?:string;assigned?:number;pending:number;gaps:number;soon:boolean;review_due:boolean;overlap:boolean};
export type Item={id:string;title:string;category:string;responsible?:string;unit?:string;required:boolean;requirement:string;due?:string;quantity?:string;confirmed?:string;gap?:string;
 section_id?:string;state?:string;reason?:string;actor?:string;recorded?:string};
export type Operations={totals?:Record<string,number>;items:Plan[];more:boolean;sections:{id:string;title:string;kind:string;resources?:string}[];entries:Item[];
 events:{workflow?:string;instance?:string;improvement?:string;project?:string;improvement_title?:string;observation?:{basis:string;from:string;to:string;passed:number;required:number;resources:number;confirmed:number};revision:number;actor:string;action:string;reason:string;state?:string;recorded:string;item_id?:string;confirmed?:string;actual?:string;basis?:string;variance?:string;issues?:string;follow_up?:string;next_review?:string}[];
 tasks:{item_id?:string;id:string;title:string;status:string}[];
 metrics?:{active:number;completed:number;created:number;entered:number;target?:number;capacity?:number;near?:boolean;deadline?:string;status?:string;observed:string;zone:string};
};
