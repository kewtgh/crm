import { z } from "zod";

export const academicPlacementStatuses = ["PLANNED", "CURRENT", "COMPLETED", "ON_LEAVE", "WITHDRAWN", "TRANSFERRED", "GRADUATED", "CANCELLED"] as const;
const closureStatuses = new Set<string>(["ON_LEAVE", "WITHDRAWN", "TRANSFERRED", "GRADUATED"]);
export const placementNeedsEndDate = (status: string) => closureStatuses.has(status);

export const academicPlacementFields = {
  studentId: z.uuid(), schoolId: z.uuid().nullable().optional(), curriculum: z.string().trim().min(1).max(120),
  grade: z.string().trim().min(1).max(40), academicYear: z.string().trim().min(4).max(20),
  validFrom: z.iso.date(), validTo: z.iso.date().nullable().optional(), status: z.enum(academicPlacementStatuses),
};

export function placementDatesValid(input: { validFrom: string; validTo?: string | null; status: string }) {
  return input.validTo ? input.validTo >= input.validFrom : !placementNeedsEndDate(input.status);
}

export const saveAcademicPlacementSchema = z.object({ operation: z.literal("saveAcademicPlacement"), ...academicPlacementFields,
  id: z.uuid(), expectedRevision: z.number().int().min(1).max(2147483647).nullable(), requestKey: z.string().min(8).max(120),
  changeReference: z.string().trim().min(5).max(300).nullable(),
}).refine(placementDatesValid, { path: ["validTo"] })
  .refine(input => (input.expectedRevision === null) === (input.changeReference === null), { path: ["changeReference"] });

export type SaveAcademicPlacement = z.infer<typeof saveAcademicPlacementSchema>;
