export const salesSubjectTypes = ["SCHOOL", "HOUSEHOLD", "CONTACT"] as const;
export type SalesSubjectType = (typeof salesSubjectTypes)[number];

export const salesSubjectRelations = {
  SCHOOL: "ORGANIZATION",
  HOUSEHOLD: "HOUSEHOLD",
  CONTACT: "CONTACT",
} as const;

export const salesSubjectFields = {
  SCHOOL: "organizationId",
  HOUSEHOLD: "householdId",
  CONTACT: "buyerContactId",
} as const;

export function hasSingleSalesSubject(type: SalesSubjectType, data: {
  organizationId?: string | null;
  householdId?: string | null;
  buyerContactId?: string | null;
}) {
  return Boolean(data[salesSubjectFields[type]])
    && [data.organizationId, data.householdId, data.buyerContactId].filter(Boolean).length === 1;
}
