import {z} from "zod";

export const methods=["INTERVIEW","SURVEY","OBSERVATION","FEEDBACK","SALES","MIXED"] as const;
export const stages=["DRAFT","PLANNED","IN_PROGRESS","IN_REVIEW","COMPLETED","CANCELLED"] as const;
export const transitions:Record<typeof stages[number],string[]>={
  DRAFT:["PLANNED","IN_PROGRESS","CANCELLED"],PLANNED:["IN_PROGRESS","CANCELLED"],
  IN_PROGRESS:["IN_REVIEW","CANCELLED"],IN_REVIEW:["IN_PROGRESS","COMPLETED","CANCELLED"],COMPLETED:[],CANCELLED:[]
};
export const units=["PERSON","HOUSEHOLD","STUDENT","ORGANIZATION"] as const;
export const kinds=["CONTACT","HOUSEHOLD","STUDENT","ORGANIZATION","ANONYMOUS"] as const;
export const participation=["BUYER","DECISION_MAKER","USER","BENEFICIARY","REPRESENTATIVE"] as const;
export const materials=["INTERVIEW","SURVEY","OBSERVATION","NOTE","FEEDBACK","ACTIVITY"] as const;
export const documentKinds=["FINDING","SEGMENT","PERSONA"] as const;
export const roles=["RESEARCHER","REVIEWER","VIEWER"] as const;
export const verdicts=["REVIEWED","INSUFFICIENT","CONFLICT"] as const;
export const bases=["CONSENT","APPROVED_PROTOCOL","ANONYMOUS"] as const;
const date=z.iso.date(), id=z.uuid(), ref=z.string().trim().regex(/^[a-zA-Z0-9_.-]{3,64}$/);
const text=(n=400)=>z.string().trim().min(2).max(n).refine(v=>!/(?:@|https?:|postgres(?:ql)?:|\d{7,}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}|\u0000)/i.test(v));
const links=z.array(id).max(12).refine(a=>a.length===new Set(a).size);
const common={requestKey:id,project:id,revision:z.int().positive()};
const doc={...common,op:z.literal("document"),id:id.optional(),title:text(90),narrative:text(800),
 audience:text(),limits:text(),hypothesis:text().optional(),nextReview:date.optional()};
const cites={support:links,counter:links};
export const researchCommand=z.union([
 z.strictObject({op:z.literal("create"),requestKey:id,name:text(90),question:text(),objective:text(),audience:text(),
   method:z.enum(methods),unit:z.enum(units),starts:date,ends:date,expected:z.int().min(1).max(1000000).optional(),products:links})
   .refine(x=>x.starts<=x.ends),
 z.strictObject({...common,op:z.literal("member"),id,role:z.enum([...roles,"REMOVE"])}),
 z.strictObject({...common,op:z.literal("status"),status:z.enum(stages),closure:text().optional()}),
 z.strictObject({...common,op:z.literal("participant"),kind:z.enum(kinds),id:id.optional(),respondent:id.optional(),
   guardian:id.optional(),guardianRef:ref.optional(),assentRef:ref.optional(),adult:z.boolean(),
   participation:z.enum(participation),recruitment:text(100),basis:z.enum(bases),scope:text(),protocol:ref,
   authorized:date,validUntil:date,retainUntil:date,reuse:z.boolean(),recontact:z.boolean(),status:z.enum(["JOINED","INVITED"])
 }).refine(x=>x.authorized<=x.validUntil&&x.validUntil<=x.retainUntil&&
    (x.kind==="ANONYMOUS" ? !x.respondent&&!x.recontact&&!x.reuse&&x.basis==="ANONYMOUS":!!x.respondent&&x.basis!=="ANONYMOUS")&&
    (!!x.id===(x.kind!=="CONTACT"&&x.kind!=="ANONYMOUS"))&&
    (x.guardian?x.kind==="STUDENT"&&!!x.guardianRef&&!!x.assentRef&&!x.adult:x.adult&&!x.guardianRef&&!x.assentRef)),
 z.strictObject({...common,op:z.enum(["join","withdraw","retire","invalidate"]),id}),
 z.strictObject({...common,op:z.literal("evidence"),participant:id,method:z.enum(methods),summary:text(800),
   kind:z.enum(materials),id:id.optional(),fingerprint:z.string().regex(/^[a-f0-9]{64}$/).optional(),observed:date.optional()
 }).refine(x=>["ACTIVITY","FEEDBACK"].includes(x.kind)?!!x.id&&!!x.fingerprint&&!x.observed:!x.id&&!x.fingerprint&&!!x.observed),
 z.strictObject({...doc,...cites,kind:z.literal("FINDING"),question:text()}),
 z.strictObject({...doc,...cites,kind:z.literal("SEGMENT"),stage:text(),customerRole:text(),goals:text(),needs:text(),
    decisions:text(),inclusion:text(),exclusion:text()}),
 z.strictObject({...doc,kind:z.literal("PERSONA"),segment:id,findings:links,goals:text(),jobs:text(),pain:text(),
    decisions:text(),barriers:text(),expectations:text()}),
 z.strictObject({...common,op:z.literal("review"),id,verdict:z.enum(verdicts),checked:z.literal(true)})
]).refine(x=>!("support" in x)||!x.support.some(k=>x.counter.includes(k)));

export const researchQuery=z.strictObject({
 view:z.enum(["overview","projects","participants","evidence","findings","profiles","members","history","attention"]).default("overview"),
 project:id.optional(),page:z.coerce.number().int().positive().max(100000).default(1),q:z.string().trim().max(90).default(""),
 status:z.enum(stages).optional(),method:z.enum(methods).optional(),owner:id.optional(),focus:id.optional(),
 kind:z.enum([...materials,...documentKinds]).optional(),since:date.optional(),until:date.optional(),
 validity:z.enum(["VALID","STALE"]).default("VALID"),sample:id.optional(),
 bucket:z.enum(["joined","reviewed","pending"]).optional(),
 picker:z.enum(["owner","staff","product","participant","evidence","finding","segment","CONTACT","STUDENT","HOUSEHOLD","ORGANIZATION","FEEDBACK","ACTIVITY"]).optional()
}).refine(x=>!x.since||!x.until||x.since<=x.until)
 .refine(x=>!x.bucket||x.view===(x.bucket==="joined"?"participants":"history"));
export type ResearchQuery=z.infer<typeof researchQuery>;
export type Choice={id:string;zh:string;en:string;detail?:string;fingerprint?:string};
export type Project={
 id:string;name:string;question:string;objective:string;audience:string;method:string;unit:string;status:typeof stages[number];
 revision:number;owner:string;role:string;starts:string;ends:string;expected:number|null;closure?:string;products:Choice[]
};
export type Material={id:string;kind:string;summary:string;sample_no:number;observed:string;created_at:string;method:string;
 author:string;scope:string;student_id?:string;report?:string;respondent?:string;activity_id?:string;fingerprint?:string};
export type Participant={id:string;sample_no:number;kind:string;status:string;participation:string;respondent_label?:string;
 subject?:string;authorized:string;valid_until:string;retain_until:string;protocol:string;scope:string;recruitment:string;basis:string;
 recontact:boolean;reuse:boolean;adult_verified:boolean};
export type DocumentRow={id:string;kind:typeof documentKinds[number];title:string;version:number;verdict:string;next_review?:string;
 reviewer?:string;reviewed_at?:string;retired_at?:string;created_at:string;previous_id?:string;author:string;
 citations:(Choice&{counter:boolean})[];sources:(Choice&{kind:string})[];coverage:number|null;
 narrative:string;limits:string;audience:string;hypothesis?:string;question?:string;stage?:string;customer_role?:string;
 goals?:string;needs?:string;decisions?:string;inclusion?:string;exclusion?:string;jobs?:string;pain?:string;barriers?:string;expectations?:string};
export type ResearchResult={
 project?:Project;canCreate:boolean;canReview:boolean;today:string;total:number;page:number;
 projects?:Project[];participants?:Participant[];evidence?:Material[];members?:{id:string;name:string;role:string}[];
 findings?:DocumentRow[];profiles?:DocumentRow[];history?:DocumentRow[];
 attention?:{id:string;kind:string;version:number;created_at:string}[];
 counts?:Record<string,number|null>;
};
