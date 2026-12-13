import { z } from "zod";
import { transferOriginSchema, type TransferOrigin } from "./application-input";

export const progressKinds = ["VISA", "MATRICULATION", "TRANSFER"] as const;
export const visaStatuses = ["UNKNOWN", "PREPARING", "SUBMITTED", "AWAITING_APPOINTMENT", "UNDER_REVIEW", "MORE_DOCUMENTS", "CANCELLED"] as const;
export const entryStatuses = ["PENDING", "OFFER_ACCEPTED", "PREPARING", "AWAITING_ARRIVAL", "ARRIVED", "REGISTERED", "CONFIRMED", "DEFERRED", "NO_SHOW", "CANCELLED"] as const;
export const transferStatuses = ["NOT_STARTED", "PLANNING", "TARGET_CONFIRMED", "ARRANGING", "AWAITING_ENTRY", "DEFERRED", "CANCELLED", "NOT_REQUIRED"] as const;
export const progressFilters = ["ALL", "VISA_PENDING", "VISA_REVIEW", "VISA_ATTENTION", "ENTRY_UPCOMING", "ENTRY_UNCONFIRMED", "TRANSFER_UPCOMING", "TRANSFER_APPLICATIONS", "TRANSFER_OVERDUE", "TRANSFER_REVIEW"] as const;
export const defaultTransferOffsets = [180, 90, 30, 0] as const;

const uuid = z.uuid();
const date = z.iso.date().nullable();
const text = (max: number) => z.string().trim().max(max).nullable();
export const transferOffsetsSchema = z.array(z.number().int().min(0).max(730)).length(4)
  .refine(values => values.every((value, index) => index === 0 || value < values[index - 1]!));

const common = {
  enrollment_id: uuid,
  application_id: uuid.nullable(),
  owner_id: uuid,
  follow_up_on: date,
  note: text(1000),
};
const school = {organization_id: uuid.nullable(), program: text(160)};
const confirmation = {confirmation_reference: text(200)};
const visa = z.strictObject({
  ...common, ...confirmation, kind: z.literal("VISA"), status: z.enum(visaStatuses),
  visa_requirement: z.enum(["UNKNOWN", "REQUIRED", "NOT_REQUIRED"]), country: text(80), visa_type: text(100),
  submission_id: uuid.nullable(), appointment_id: uuid.nullable(), result_id: uuid.nullable(),
  issued_on: date, valid_from: date, valid_until: date, lead_days: z.number().int().min(0).max(365),
});
const entry = z.strictObject({
  ...common, ...school, ...confirmation, kind: z.literal("MATRICULATION"), status: z.enum(entryStatuses),
  planned_on: date, actual_on: date,
});
const transfer = z.strictObject({
  ...common, ...school, kind: z.literal("TRANSFER"), status: z.enum(transferStatuses),
  source_id: uuid, destination_id: uuid.nullable(), country: text(80),
  planned_on: date, actual_on: date, departure_on: date,
  study_months: z.number().int().min(1).max(120), reminder_days: transferOffsetsSchema,
});
export const journeySchema = z.strictObject({
  studentId: uuid, fromApplication: z.boolean(), transferOrigin: transferOriginSchema.optional(),
  applicationRevision: z.number().int().positive().nullable(),
  sourceRevision: z.number().int().positive().nullable(), destinationRevision: z.number().int().positive().nullable(),
  policyId: uuid.nullable(), policyRevision: z.number().int().positive().nullable(),
  placementId: uuid.nullable(), placementRevision: z.number().int().positive().nullable(),
  submissionRevision: z.number().int().positive().nullable(), appointmentRevision: z.number().int().positive().nullable(),
  resultRevision: z.number().int().positive().nullable(),
});
export const progressSaveSchema = z.strictObject({
  operation: z.literal("progress"), journey: journeySchema.optional(), id: uuid, expectedRevision: z.number().int().positive().nullable(),
  requestKey: z.string().min(8).max(160), confirm: z.boolean(), startTransfer: z.boolean(),
  data: z.discriminatedUnion("kind", [visa, entry, transfer]),
}).refine(({data,journey})=>!journey||(
  Boolean(data.application_id)===Boolean(journey.applicationRevision)
  && (!journey.fromApplication||Boolean(data.application_id))
  && (!journey.transferOrigin||(data.kind==="MATRICULATION"&&journey.fromApplication&&journey.transferOrigin.studentId===journey.studentId))
  && (data.kind!=="TRANSFER"||journey.sourceRevision!==null&&Boolean(data.destination_id)===Boolean(journey.destinationRevision))
  && (data.kind!=="VISA"||Boolean(data.submission_id)===Boolean(journey.submissionRevision)
    &&Boolean(data.appointment_id)===Boolean(journey.appointmentRevision)&&Boolean(data.result_id)===Boolean(journey.resultRevision))
));
export const transferPolicySaveSchema = z.strictObject({
  operation: z.literal("policy"), id: uuid, expectedRevision: z.number().int().positive().nullable(),
  data: z.strictObject({
    product_id: uuid, cohort_id: uuid.nullable(), enabled: z.boolean(),
    study_months: z.number().int().min(1).max(120), reminder_days: transferOffsetsSchema,
  }),
});
export const progressQuerySchema = z.object({
  studentId: uuid.optional(), recordId: uuid.optional(), applicationId: uuid.optional(), milestoneId: uuid.optional(), enrollmentId: uuid.optional(), kind: z.enum(progressKinds).optional(),
  filter: z.enum(progressFilters).default("ALL"), query: z.string().max(80).optional(),
  ownerId: uuid.optional(), cohortId: uuid.optional(), productId: uuid.optional(), schoolId: uuid.optional(),
  from: z.iso.date().optional(), to: z.iso.date().optional(),
  live:z.literal("1").optional(),
  sort: z.enum(["followUp", "updated"]).default("followUp"),
  page: z.coerce.number().int().min(1).max(100000).default(1),
}).refine(value => !(value.from && value.to && value.from > value.to));
export type ProgressFilter = typeof progressFilters[number];
export type ProgressKind = typeof progressKinds[number];
export type ProgressInput = z.infer<typeof progressSaveSchema>;
export type TransferPolicyInput = z.infer<typeof transferPolicySaveSchema>;

export type JourneyAnchor = {
  enrollmentId: string; label: string; ownerId?: string | null; transferOrigin?: TransferOrigin;
  applicationId?: string; applicationRevision?: number; sourceId?: string; sourceRevision?: number;
};
export type ProgressRow = {
  application_enrollment_id: string | null; application_revision: number | null;
  source_revision: number | null; destination_revision: number | null;
  transfer_id: string | null; success_case_id: string | null;
  placement_id: string | null; placement_revision: number | null; placement_year: string | null; placement_grade: string | null;
  policy_id: string | null; policy_cohort_id: string | null; policy_enabled: boolean | null;
  policy_months: number | null; policy_days: number[] | null;
  id: string; kind: ProgressKind; revision: number; enrollment_id: string; application_id: string | null;
  student_id: string; student_name_en: string; student_name_zh: string; student_number: string | null;
  cohort_id: string; cohort_name_en: string; cohort_name_zh: string; product_id: string; product_name_en: string; product_name_zh: string;
  school_id: string | null; school_name_en: string | null; school_name_zh: string | null; organization_id: string | null;
  owner_id: string; owner_name_en: string | null; owner_name_zh: string | null; can_edit: boolean;
  status: string; progress_status: string; next_on: string | null; open_for_follow_up: boolean; overdue: boolean; upcoming: boolean;
  planned_on: string | null; actual_on: string | null; follow_up_on: string | null; note: string | null;
  application_status: string | null; application_decision: string | null; application_number: string | null; program: string | null; country: string | null;
  visa_type: string | null; visa_requirement: string | null; visa_result: string | null; visa_attention: boolean;
  submission_id: string | null; appointment_id: string | null; result_id: string | null;
  submitted_on: string | null; appointment_on: string | null; issued_on: string | null; valid_from: string | null; valid_until: string | null; lead_days: number | null;
  confirmed_at: string | null; confirmed_by: string | null; confirmed_result_revision: number | null; result_revision: number | null;
  confirmer_name_en: string | null; confirmer_name_zh: string | null; confirmation_reference: string | null;
  flight_confirmed: boolean; arrival_recorded: boolean; orientation_recorded: boolean;
  source_id: string | null; destination_id: string | null; source_school_en: string | null; source_school_zh: string | null; source_program: string | null;
  source_actual_on: string | null; source_planned_on: string | null; destination_actual_on: string | null;
  study_months: number | null; reminder_days: number[] | null; departure_on: string | null;
  expected_transfer_on: string | null; provisional: boolean;
};
export type ProgressReviewRow = Pick<ProgressRow, "student_id" | "enrollment_id" | "student_name_en" | "student_name_zh" | "student_number" | "product_name_en" | "product_name_zh" | "cohort_name_en" | "cohort_name_zh" | "owner_name_en" | "owner_name_zh">;
export type ProgressHistory = { revision: number; status: string; milestone_result: string | null; changed_at: string; target_changed: boolean | null;
  former_zh:string|null; former_en:string|null; former_number:string|null; target_zh:string|null; target_en:string|null; target_number:string|null; appointment_sequence:number|null };
export type TransferPolicy = TransferPolicyInput["data"] & {id: string; revision: number};
export type ProgressPage<T = ProgressRow> = { items: T[]; page: number; pageSize: number; total: number };

export const progressOptionKinds = ["ENROLLMENT", "APPLICATION", "ENTRY_SOURCE", "ENTRY_DESTINATION",
  "VISA_APPLICATION", "VISA_APPOINTMENT", "VISA_RESULT"] as const;
export const progressOptionSchema = z.object({
  optionKind: z.enum(progressOptionKinds), studentId: uuid, enrollmentId: uuid.optional(), applicationId: uuid.optional(),
  sourceId: uuid.optional(), attemptId: uuid.optional(), query: z.string().max(80).optional(), page: z.coerce.number().int().min(1).max(100000).default(1),
});
export type ProgressOptionInput = z.infer<typeof progressOptionSchema>;
export const progressOptionPageSchema = z.object({
  page: z.number().int().positive(), pageSize: z.number().int().positive(), total: z.number().int().nonnegative(),
  items: z.array(z.object({
    id: uuid, enrollmentId: uuid, revision: z.number().int().positive().optional(), ownerId: uuid.nullable(), nameZh: z.string().nullable(), nameEn: z.string().nullable(),
    context: z.string().nullable(), contextZh: z.string().nullable(), contextEn: z.string().nullable(),
    date: z.iso.date().nullable(), status: z.string().nullable(), sequence: z.number().int().nullable(),
  })),
});
export type ProgressOption = z.infer<typeof progressOptionPageSchema>["items"][number];
