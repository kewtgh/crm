import {z} from "zod";

export const importance=["UNKNOWN","HIGH","MEDIUM","LOW"] as const;
export const levels=["UNASSESSED","UNMET","PARTIAL","FULL","NA"] as const;
export const needStages=["HYPOTHESIS","SUPPORTED","CONFLICT","REVIEWED","WITHDRAWN"] as const;
export const planStages=["PROPOSED","APPROVED","IMPLEMENTING","VERIFY","COMPLETED","REJECTED","CANCELLED"] as const;
export const outcomes=["MET","PARTIAL","MISSED","INSUFFICIENT","UNDETERMINED"] as const;
export const moves:Record<string,string[]>={
 PROPOSED:["APPROVE","REJECT","DEFER","RESEARCH","ADJUST","CANCEL"],
 APPROVED:["START","CANCEL"],IMPLEMENTING:["VERIFY","CANCEL"],VERIFY:["CANCEL"]
};
const id=z.uuid(),day=z.iso.date(),revision=z.int().positive(),key={requestKey:id};
const text=(max=400)=>z.string().trim().min(2).max(max).refine(x=>!/@|https?:|postgres(?:ql)?:|\d{7,}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}|\u0000/i.test(x));
const link={id,revision},replace={id:id.optional(),revision:revision.optional()};
const base={...key,project:id},target={...base,...link},array=z.array(id).max(6).refine(a=>new Set(a).size===a.length);
const purpose=z.string().regex(/^[a-zA-Z0-9_.-]{3,64}$/);
const pair=(v:{id?:string;revision?:number})=>Boolean(v.id)===Boolean(v.revision);
const checked=z.literal(true);
export const improvementCommand=z.union([
 z.strictObject({...key,...replace,op:z.literal("category"),parent:id.optional(),name:text(80),description:text(),position:z.int().min(0).max(9999),checked}).refine(pair),
 z.strictObject({...key,...link,op:z.literal("archive")}),
 z.strictObject({...base,...replace,op:z.literal("need"),title:text(90),category:id,problem:text(),jobs:text(),audience:text(),
  workaround:text(),importance:z.enum(importance),limits:text(),purpose,checked,reviewOn:day.optional(),support:array,counter:array,profiles:array
 }).refine(pair).refine(v=>!v.support.some(k=>v.counter.includes(k))),
 z.strictObject({...target,op:z.enum(["approveNeed","withdrawNeed"]),checked}),
 z.strictObject({...target,op:z.literal("coverage"),product:id,level:z.enum(levels),basis:text(),gap:text(),limits:text()}),
 z.strictObject({...base,...replace,op:z.literal("propose"),product:id,cohort:id.optional(),scope:array,title:text(90),
  problem:text(),proposal:text(),customerValue:text(),businessValue:text(),difficulty:z.enum(importance),criteria:text(),
  baseline:text(),comparison:text(),limits:text(),starts:day,ends:day,independent:z.boolean(),reason:text()
 }).refine(pair).refine(v=>v.scope.length>0&&v.starts<=v.ends&&Date.parse(v.ends)-Date.parse(v.starts)<=729*86400000),
 z.strictObject({...target,op:z.literal("move"),action:z.enum(["APPROVE","DEFER","RESEARCH","ADJUST","REJECT","START","VERIFY","CANCEL"]),
  reason:text(),conditions:text().optional(),reviewOn:day.optional(),priority:z.enum(["LOW","MEDIUM","HIGH"]).optional()
 }).refine(v=>v.action==="APPROVE"?!!v.priority:!v.priority)
   .refine(v=>!["DEFER","RESEARCH","ADJUST"].includes(v.action)||!!v.reviewOn),
 z.strictObject({...target,op:z.literal("task"),work:z.enum(["MATERIALS","PILOT","CHECK"]),owner:id,due:z.iso.datetime({local:true}),
  priority:z.enum(["LOW","NORMAL","HIGH","URGENT"])}),
 z.strictObject({...target,op:z.enum(["link","unlink"]),task:id,taskRevision:revision}),
 z.strictObject({...target,op:z.literal("review"),actual:text(),limits:text(),reason:text(),verdict:z.enum(outcomes),
  finding:id.optional(),purpose:purpose.optional(),checked}).refine(v=>!!v.finding===!!v.purpose)
]);
export const views=["needs","matrix","board","categories","attention"] as const;
export const pickers=["root","category","finding","profile","scope","task","owner","product","cohort","project","followup","responsible"] as const;
export type Picker=typeof pickers[number];
export const improvementQuery=z.strictObject({
 view:z.enum(views).default("needs"),project:id.optional(),product:id.optional(),category:id.optional(),focus:id.optional(),
 source:id.optional(),need:id.optional(),part:z.coerce.number().int().min(1).max(100000).default(1),
 products:z.string().transform(s=>s.split(",")).pipe(z.array(id).min(1).max(4).refine(a=>a.length===new Set(a).size)).optional(),
 grade:z.enum(importance).optional(),stage:z.enum([...planStages,...needStages]).optional(),owner:id.optional(),outcome:z.enum(outcomes).optional(),
 q:z.string().trim().max(90).default(""),page:z.coerce.number().int().min(1).max(100000).default(1),
 history:z.literal("1").optional(),picker:z.enum(pickers).optional()
});
export type ImprovementQuery=z.infer<typeof improvementQuery>;
export type ImprovementCommand=z.infer<typeof improvementCommand>;
export type Option={id:string;zh:string;en:string;detail?:string;revision?:number};
export type Category={id:string;parent_id?:string;parent?:string;name:string;description:string;position:number;revision:number;archived_at?:string};
type Entry={id:string;project_id:string;project:string;member:string;version:number;revision:number;previous_id?:string;title:string;
 owner:string;mine:boolean;problem:string;status:string;limits:string;created_at:string};
export type Coverage={id:string;product_id:string;code:string;zh:string;en:string;version:number;level:string;assessor:string;assessed_at:string;
 retired_at?:string;basis:string;gap:string;limits:string};
export type Need=Entry&{category:string;category_id:string;parent?:string;importance:string;jobs:string;audience:string;workaround:string;
 purpose_ref:string;review_on?:string;retired_at?:string;reviewed_at?:string;reviewer?:string;
 sources:(Option&{version:number;purpose:string;kind:string})[];coverage:Coverage[];linked:number;plans:number;
 prevalence?:{supported:number;total:number;unit:string}};
export type Event={action:string;reason:string;conditions?:string;priority?:string;review_on?:string;actor:string;created_at:string;revision:number};
export type Linked={id:string;revision:number;zh:string;en:string;owner:string;due_at:string;status:string;unlinked_at?:string};
export type Plan=Entry&{code:string;product_id:string;cohort_id?:string;cohort?:string;difficulty:string;proposal:string;customer_value:string;
 business_value:string;priority:string;baseline:string;comparison:string;criteria:string;independent:boolean;starts:string;ends:string;
 scope:(Option&{level:string;need_id:string;version:number})[];decision?:string;review_on?:string;verdict?:string;actual?:string;review_limits?:string;
 finding_id?:string;tasks:Linked[];events:Event[];readings:{baseline:boolean;first_day:string;last_day:string;observed_at:string;quantity:number|null}[];
 live?:number;reviewer?:string;reviewed_at?:string};
export type ImprovementPage={page:number;today:string;manager:boolean;canReview:boolean;project?:Option;products:Option[];
 source?:Option;filters:Record<string,Option>;total:number;needs?:Need[];board?:Plan[];categories?:Category[];
 attention?:{id:string;kind:string;version:number;recorded:string}[];subTotal?:number};
