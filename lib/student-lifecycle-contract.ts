import { z } from "zod";

const names = { name_zh: z.string().nullable(), name_en: z.string().nullable() };
const record = { source_id: z.uuid(), ...names };
const page = { page: z.number().int().positive(), pageSize: z.number().int().positive(), total: z.number().int().nonnegative() };

export const studentTimelineSchema = z.object({
  ...page,
  items: z.array(z.object({
    ...record, record_id: z.uuid(), event_on: z.iso.date(), fact_status: z.string().nullable(),
    event_kind: z.enum([
      "PLACEMENT", "PLACEMENT_ENDED", "ENROLLMENT_STARTED", "ENROLLMENT_COMPLETED", "ENROLLMENT_WITHDRAWN",
      "APPLICATION_SUBMITTED", "APPLICATION_DECIDED", "APPLICATION_WITHDRAWN", "VISA_REVIEWED",
      "VISA_ISSUED", "ENTRY_CONFIRMED", "TRANSFER_COMPLETED", "SUPPORT_OUTCOME",
    ]),
  })),
});

export const studentFollowupsSchema = z.object({
  ...page,
  items: z.array(z.object({
    ...record, due_on: z.iso.date().nullable(), owner_name_zh: z.string().nullable(), owner_name_en: z.string().nullable(),
    work_kind: z.enum(["APPLICATION_DEADLINE", "VISA_REVIEW", "VISA_FOLLOWUP", "ENTRY_FOLLOWUP", "TRANSFER_FOLLOWUP", "SUPPORT_REVIEW"]),
  })),
});

export type StudentTimeline = z.infer<typeof studentTimelineSchema>;
export type StudentFollowups = z.infer<typeof studentFollowupsSchema>;
