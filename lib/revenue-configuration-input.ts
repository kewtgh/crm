import {z} from "zod";
import {COMMON_CURRENCIES} from "./structured-inputs";

export const currencyCodes=[...new Set([...COMMON_CURRENCIES,...Intl.supportedValuesOf("currency")])];
const reference=z.string().trim().min(1).max(200);
const framework=z.union([z.enum(["CAS","CASSBE","IFRS","US_GAAP"]),reference.regex(/^OTHER: \S/u)]);
const common={entity:z.uuid(),requestKey:z.string().min(8).max(120)};
export const revenueDuties=["RECOGNITION_PREPARER","EVIDENCE_VERIFIER","RECOGNITION_REVIEWER","POSTING_AUTHORITY"] as const;
const duty=z.enum(revenueDuties), duties=z.array(duty).max(4).refine(items=>items.length===new Set(items).size);
const profile=z.strictObject({
   legal_name:reference,accounting_framework:framework,business_timezone:reference,
   allowed_currencies:z.array(z.string().refine(value=>currencyCodes.includes(value))).min(1).max(10)
    .refine(codes=>new Set(codes).size===codes.length),
   cutoff_reference:reference,correction_reference:reference,retention_reference:reference,authority_reference:reference
  });
const proposal={revision:z.int().nonnegative(),checker:z.uuid(),reference};
const decision=z.strictObject({revision:z.int().positive(),id:z.uuid(),reference});
export const configurationCommand=z.discriminatedUnion("command",[
 z.strictObject({...common,command:z.literal("CONTROL_PROPOSE"),data:z.discriminatedUnion("kind",[
  z.strictObject({...proposal,kind:z.literal("MODE"),mode:z.enum(["TWO_PERSON","THREE_PERSON"])}),
  z.strictObject({...proposal,kind:z.literal("DUTIES"),ownerDuties:duties,approverDuties:duties,until:z.iso.datetime()})
   .refine(d=>!!(d.ownerDuties.length+d.approverDuties.length),{path:["ownerDuties"]})
 ])}),
 z.strictObject({...common,command:z.enum(["CONTROL_CANCEL","CONTROL_APPROVE","CONTROL_REJECT","STAFF_APPROVE","STAFF_REJECT","STAFF_REVOKE"]),data:decision}),
 z.strictObject({...common,command:z.literal("STAFF_ASSIGN"),data:z.union([
  z.strictObject({username:reference,duty,until:z.iso.datetime(),reference}),
  z.strictObject({username:reference,duty:z.enum(["POLICY_OWNER","POLICY_APPROVER"]),until:z.iso.datetime().nullable(),reference})
 ])}),
 z.strictObject({...common,command:z.enum(["PROFILE_SUBMIT","PROFILE_APPROVE","PROFILE_WITHDRAW","PROFILE_RETURN"]),data:z.strictObject({
  revision:z.number().int().positive(),reference
 })}),
 z.strictObject({...common,command:z.literal("PROFILE_CREATE"),data:z.strictObject({
  owner:z.uuid(),approver:z.uuid(),profile
 }).refine(pair=>pair.owner!==pair.approver,{path:["approver"],message:"distinct"})}),
 z.strictObject({...common,command:z.enum(["CHANGE_APPROVE","CHANGE_REJECT","CHANGE_CANCEL"]),data:decision}),
 z.strictObject({...common,command:z.enum(["PROFILE_EDIT","CHANGE_PROPOSE"]),data:z.strictObject({
  revision:z.int().positive(),profile,sameEntity:z.literal(true),reference
 })}),
 z.strictObject({...common,command:z.literal("PERIOD_EDIT"),data:z.strictObject({
  id:z.uuid(),revision:z.int().positive(),reference,period_key:z.string().trim().min(1).max(80),
  start_on:z.iso.date(),end_on:z.iso.date()
 }).refine(range=>range.start_on<=range.end_on,{path:["end_on"],message:"order"})}),
 z.strictObject({...common,command:z.literal("PERIOD_CREATE"),data:z.strictObject({
  period_key:z.string().trim().min(1).max(80),start_on:z.iso.date(),end_on:z.iso.date()
 }).refine(range=>range.start_on<=range.end_on,{path:["end_on"],message:"order"})})
]);

// Only these paths and reason keys may leave the API. Never relay raw Zod diagnostics.
const paths=new Set(["data.sameEntity","data.mode","data.duty","data.until","data.username","data.checker","data.ownerDuties","data.approverDuties",
 "data.owner","data.approver","data.reference","data.period_key","data.start_on","data.end_on",
 "data.profile.legal_name","data.profile.accounting_framework","data.profile.business_timezone",
 "data.profile.allowed_currencies","data.profile.cutoff_reference","data.profile.correction_reference",
 "data.profile.retention_reference","data.profile.authority_reference","entity"]);
export function configurationIssues(error:z.ZodError) {
 const issues=new Map<string,string>();
 for(const issue of error.issues){
  const path=issue.path.slice(0,3).join(".");
  if(!paths.has(path)||issues.has(path))continue;
  const reason=path==="data.profile.allowed_currencies"?"currency":
   issue.code==="too_big"?"length":issue.message==="distinct"?"distinct":issue.message==="order"?"order":
   path==="data.start_on"||path==="data.end_on"?"date":
   path==="data.profile.accounting_framework"?"framework":"required";
  issues.set(path,reason);
 }
 return [...issues].map(([path,reason])=>({path,reason}));
}
