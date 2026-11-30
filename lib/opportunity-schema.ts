import { z } from "zod";
import { bilingualSchema } from "./bilingual-names";
import { hasSingleSalesSubject, salesSubjectFields, salesSubjectTypes } from "./sales-subject";

export const opportunityStages = [
  "DISCOVERY",
  "EVALUATION",
  "HESITATION",
  "PAYMENT",
  "WON",
  "LOST",
] as const;

export type OpportunityStage = (typeof opportunityStages)[number];

export const activeOpportunityStages = opportunityStages.slice(0, 4) as [
  "DISCOVERY",
  "EVALUATION",
  "HESITATION",
  "PAYMENT",
];

export const opportunityStageProbability: Record<OpportunityStage, number> = {
  DISCOVERY: 20,
  EVALUATION: 40,
  HESITATION: 60,
  PAYMENT: 85,
  WON: 100,
  LOST: 0,
};

const nextActionFields = {
  expectedCloseDate: z.string().date(),
  nextActionZh: z.string().trim().min(1).max(300),
  nextActionEn: z.string().trim().min(1).max(300),
};

export const createOpportunitySchema = bilingualSchema(z.object({
  subjectType: z.enum(salesSubjectTypes),
  organizationId: z.string().uuid().nullable().optional(),
  householdId: z.string().uuid().nullable().optional(),
  buyerContactId: z.uuid().nullable().optional(),
  productId: z.string().uuid().nullable().optional(),
  cohortId:z.uuid().nullable().optional(),
  titleZh: z.string().trim().max(160).default(""),
  titleEn: z.string().trim().max(180).default(""),
  stage: z.enum(activeOpportunityStages),
  amount: z.number().nonnegative(),
  currency: z.string().regex(/^[A-Z]{3}$/),
  probability: z.number().int().min(0).max(100),
  ...nextActionFields,
}).superRefine((value, context) => {
  if(value.cohortId&&!value.productId)context.addIssue({code:"custom",message:"COMMERCIAL_COHORT_MISMATCH",path:["cohortId"]});
  if (!hasSingleSalesSubject(value.subjectType,value)) {
    context.addIssue({ code: "custom", message: `${value.subjectType}_SUBJECT_REQUIRED`, path: [salesSubjectFields[value.subjectType]] });
  }
}));

export const transitionOpportunitySchema = z.object({
  commercialContext:z.object({productId:z.uuid().nullable(),cohortId:z.uuid().nullable()}).strict().refine(value=>!value.cohortId||!!value.productId).optional(),
  expectedRevision:z.number().int().positive().optional(),requestKey:z.string().min(8).max(160).optional(),
  stage: z.enum(opportunityStages),
  probability: z.number().int().min(0).max(100),
  expectedCloseDate: z.string().date().nullable().optional(),
  nextActionZh: z.string().trim().max(300).default(""),
  nextActionEn: z.string().trim().max(300).default(""),
  reason: z.string().trim().max(500).optional(),
  evidence: z.string().trim().max(1000).optional(),
}).superRefine((value, context) => {
  if(value.commercialContext&&(!value.expectedRevision||!value.requestKey))context.addIssue({code:"custom",message:"COMMERCIAL_INPUT_INVALID",path:["expectedRevision"]});
  if (
    value.stage !== "WON"
    && value.stage !== "LOST"
    && (!value.expectedCloseDate || !value.nextActionZh || !value.nextActionEn)
  ) {
    context.addIssue({
      code: "custom",
      message: "NEXT_ACTION_REQUIRED",
      path: ["nextActionZh"],
    });
  }
  if (value.stage === "WON" && !value.evidence && !value.commercialContext) {
    context.addIssue({
      code: "custom",
      message: "WON_EVIDENCE_REQUIRED",
      path: ["evidence"],
    });
  }
  if (value.stage === "LOST" && !value.reason && !value.commercialContext) {
    context.addIssue({
      code: "custom",
      message: "LOST_REASON_REQUIRED",
      path: ["reason"],
    });
  }
});

export type CreateOpportunityInput = z.infer<typeof createOpportunitySchema>;
export type TransitionOpportunityInput = z.infer<typeof transitionOpportunitySchema>;
