import {z} from "zod";

export const reportTypes=["PROGRESS","ACADEMIC","PATHWAY","ADMISSIONS","SUPPORT","COMPLETION"] as const;
export const chapters=["DEVELOPMENT","LEARNING","SERVICE","PLAN","FAMILY","LIMITS"] as const;
export const responses=["QUESTION","COMMENT","CORRECTION","NEXT_STAGE"] as const;
export const statuses=["DRAFT","IN_REVIEW","APPROVED","PUBLISHED","WITHDRAWN","SUPERSEDED"] as const;
export type ReportType=typeof reportTypes[number];
export type Chapter=typeof chapters[number];
export type Section={key:Chapter;en:string;zh:string};
export const templates:Record<ReportType,Chapter[]>={
 PROGRESS:["DEVELOPMENT","LEARNING","PLAN","FAMILY"],
 ACADEMIC:["LEARNING","DEVELOPMENT","PLAN","LIMITS"],
 PATHWAY:["DEVELOPMENT","PLAN","FAMILY","LIMITS"],
 ADMISSIONS:["DEVELOPMENT","FAMILY","PLAN","LIMITS"],
 SUPPORT:["SERVICE","DEVELOPMENT","FAMILY","PLAN"],
 COMPLETION:["SERVICE","LEARNING","DEVELOPMENT","PLAN","LIMITS"]
};
const text=(limit:number)=>z.string().trim().max(limit).refine(v=>!/[\u0000]|\/portal\/(?:invite|report)|(?:postgres(?:ql)?|data|javascript):|\b(?:sk-|AKIA)[a-z\d_-]{10}/i.test(v));
const lang=z.enum(["zh","en","both"]);
const date=z.iso.date().refine(d=>d>="1900-01-01"&&d<"2200-01-01");
export const scopeSchema=z.strictObject({studentId:z.uuid(),enrollment:z.uuid().nullable(),caseId:z.uuid().nullable(),
 placement:z.uuid().nullable(),from:date,through:date}).refine(s=>s.from<=s.through&&(!s.caseId||s.enrollment)&&!(s.placement&&s.enrollment));
export type ReportScope=z.infer<typeof scopeSchema>;
const core={studentId:z.uuid(),id:z.uuid(),requestKey:z.uuid(),revision:z.int().positive()};
const grant={...core,grantId:z.uuid()};
const share={...core,relationship:z.uuid(),relationshipRevision:z.int().positive(),contactVersion:z.iso.datetime({offset:true}),recipient:z.uuid(),
 basis:z.string().trim().regex(/^[A-Za-z0-9._/-]{3,80}$/),expires:z.iso.datetime()};
const resolution={...grant,feedback:z.uuid()};
const reason=text(400).refine(v=>v.length>=3);
const save=z.strictObject({...core,op:z.literal("save"),revision:z.int().nonnegative(),type:z.enum(reportTypes),
 scope:scopeSchema,language:lang,independent:z.boolean(),caption:text(80),aiDraftKey:z.uuid().optional(),
 selected:z.array(z.strictObject({id:z.uuid(),kind:z.string().regex(/^[A-Z_]+$/),stamp:z.string().length(64)})).min(1).max(20),
 sections:z.array(z.strictObject({key:z.enum(chapters),zh:text(1200),en:text(1200)})).min(1).max(6)});
export const reportCommand=z.discriminatedUnion("op",[
 save,z.strictObject({...core,op:z.enum(["submit","return"])}),
 z.strictObject({...core,op:z.literal("approve"),checked:z.literal(true)}),
 z.strictObject({...core,op:z.literal("correct"),previousId:z.uuid(),reason}),
 z.strictObject({...core,op:z.literal("withdraw"),reason}),
 z.strictObject({...share,op:z.enum(["publish","grant"])}),
 z.strictObject({...grant,op:z.enum(["notify","revoke"])}),
 z.strictObject({...grant,op:z.literal("verify"),method:z.enum(["IN_PERSON","VERIFIED_CALLBACK"]),code:z.string().regex(/^\d{8}$/)}),
 z.strictObject({...resolution,op:z.literal("task"),dueAt:z.iso.datetime()}),
 z.strictObject({...resolution,op:z.literal("consult"),confirmed:z.literal(true)}),
 z.strictObject({...resolution,op:z.literal("resolve")})
]).superRefine((cmd,ctx)=>{
 if(cmd.op==="save"&&(cmd.scope.studentId!==cmd.studentId||new Set(cmd.sections.map(s=>s.key)).size!==cmd.sections.length||
   cmd.sections.some(s=>cmd.language!=="zh"&&!s.en||cmd.language!=="en"&&!s.zh||cmd.language==="zh"&&s.en||cmd.language==="en"&&s.zh)))
   ctx.addIssue({code:"custom",message:"Check language and sections"});
});
export type ReportCommand=z.infer<typeof reportCommand>;
export type Fact={kind:string;series?:string;stageLabel?:string;data:Record<string,string>};
export type Source={kind:string;id:string;stamp:string;stage:string|null;caseId:string|null;href:string;label:string};
export type Candidate=Source&{fact:Fact;series?:string};
export type ReportDocument={template:1;type:ReportType;language:z.infer<typeof lang>;caption:string;from:string;through:string;facts:Fact[];sections:Section[]};
export type ReportIndex={id:string;student_id:string;name:string;version:number;revision:number;status:typeof statuses[number];type:ReportType;
 from:string;through:string;updated_at:string;waiting:number};
export type Grant={id:string;name:string;expires_at:string;revoked_at:string|null;verified_at:string|null;challenge_until:string|null;opened_at:string|null;
 acknowledged_at:string|null;delivery_status:string|null;message_id:string|null;basis:string;method:string|null};
export type ReportDetail=ReportIndex&{enrollment_id:string|null;case_id:string|null;placement_id:string|null;document:ReportDocument;independent:boolean;
 sources:Source[];stale:boolean;previous_id:string|null;next:string|null;ai_assisted:boolean;reason:string|null;withdrawal:string|null;
 author:string;reviewer:string|null;publisher:string|null;reviewed_at:string|null;published_at:string|null;
 grants:Grant[];feedback:{id:string;grant_id:string;body:string;kind:string;created_at:string;handled_at:string|null;inquiry_id:string|null;task_id:string|null}[]};
export type Recipient={id:string;recipient:string;revision:number;contactVersion:string;name:string};
export type ReportList={items:ReportIndex[];total:number;manager:boolean;student?:string;recipients:Recipient[];
 stages:{id:string;label:string;caseId:string|null;placement:boolean}[]};
export type FamilyReading={version:number;document:ReportDocument;published:string;until:string;acknowledged:boolean;responses:number};
const secret=z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const readerInput=z.discriminatedUnion("op",[
 z.strictObject({op:z.literal("pair"),link:secret}),
 z.strictObject({op:z.enum(["open","ack","exit","check"]),session:secret}),
 z.strictObject({op:z.literal("feedback"),session:secret,requestKey:z.uuid(),kind:z.enum(responses),body:text(1500).refine(Boolean)})
]);

export function reportLink(studentId:string,report?:string){
 return "/student-reports?studentId="+studentId+(report?"&report="+report:"");
}
export function emptySections(type:ReportType):Section[]{return templates[type].map(key=>({key,en:"",zh:""}));}
