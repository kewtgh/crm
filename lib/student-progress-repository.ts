import { databaseJson, databaseRequest } from "./db/gateway";
import type { ProgressHistory, ProgressInput, ProgressPage, ProgressReviewRow, ProgressRow, TransferPolicy, TransferPolicyInput, progressQuerySchema } from "./student-progress-contract";
import type { z } from "zod";

type Filters = z.infer<typeof progressQuerySchema>;
const pageSize = 20;

async function pageOf<T>(table: string, params: URLSearchParams, page: number, size = pageSize): Promise<ProgressPage<T>> {
  const response = await databaseRequest("/db/table/" + table + "?" + params, {
    headers: { Prefer: "count=exact", Range: ((page - 1) * size) + "-" + (page * size - 1) },
  });
  const items = await response.json() as T[];
  return { items, page, pageSize: size, total: Number(response.headers.get("content-range")?.split("/")[1] ?? items.length) };
}

export async function getProgressPage(input: Filters) {
  const review = input.filter === "TRANSFER_REVIEW";
  const params = new URLSearchParams({
    order: review ? "updated_at.desc,enrollment_id.asc" : input.sort === "updated" ? "updated_at.desc,id.asc" : "overdue.desc,next_on.asc.nullslast,updated_at.desc,id.asc",
  });
  for (const [column, value] of [
    ["student_id", input.studentId], ["owner_id", input.ownerId], ["product_id", input.productId], ["cohort_id", input.cohortId],
    ["school_id", review ? undefined : input.schoolId], ["id", review ? undefined : input.recordId],
  ]) if (value) params.set(column!, "eq." + value);
  const query = input.query?.replace(/[\\*,()%_]/g, " ").trim().slice(0, 80);
  if (query) {
    const fields = ["student_name_zh", "student_name_en", "student_number", "product_name_zh", "product_name_en", "cohort_name_zh", "cohort_name_en"];
    if (!review) fields.push("school_name_zh", "school_name_en");
    params.set("or", "(" + fields.map(field => field + ".ilike.*" + query + "*").join(",") + ")");
  }
  if (review) return pageOf<ProgressReviewRow>("student_transfer_review", params, input.page);
  if (input.kind) params.set("kind", "eq." + input.kind);
  const filters = {
    ALL: {},
    TRANSFER_REVIEW: {},
    VISA_PENDING: { kind: "eq.VISA", progress_status: "in.(UNKNOWN,PREPARING,AWAITING_APPOINTMENT)" },
    VISA_REVIEW: { kind: "eq.VISA", progress_status: "in.(SUBMITTED,UNDER_REVIEW,MORE_DOCUMENTS)" },
    VISA_ATTENTION: { kind: "eq.VISA", visa_attention: "eq.true" },
    ENTRY_UPCOMING: { kind: "eq.MATRICULATION", entry_upcoming: "eq.true" },
    ENTRY_UNCONFIRMED: { kind: "eq.MATRICULATION", progress_status: "not.in.(CONFIRMED,CANCELLED,NO_SHOW)" },
    TRANSFER_UPCOMING: { kind: "eq.TRANSFER", transfer_upcoming: "eq.true" },
    TRANSFER_APPLICATIONS: { kind: "eq.TRANSFER", progress_status: "in.(APPLICATION_PREPARING,APPLICATION_SUBMITTED,AWAITING_OFFER)" },
    TRANSFER_OVERDUE: { kind: "eq.TRANSFER", transfer_overdue: "eq.true" },
  } satisfies Record<Filters["filter"], Record<string, string>>;
  for (const [column, value] of Object.entries(filters[input.filter])) params.set(column, value);
  if (input.from && input.to) params.set("and", "(next_on.gte." + input.from + ",next_on.lte." + input.to + ")");
  else if (input.from) params.set("next_on", "gte." + input.from);
  else if (input.to) params.set("next_on", "lte." + input.to);
  const page = await pageOf<ProgressRow & {business_dates: Partial<ProgressRow>}>("student_progress_records", params, input.page);
  return {...page,items:page.items.map(({business_dates,...row})=>({...row,...business_dates}))};
}

export type ProgressEnrollment = ProgressReviewRow & { can_edit: boolean; owner_id: string; id: string };
export type NamedTransferPolicy = TransferPolicy & { product_name_zh: string; product_name_en: string; cohort_name_zh: string | null; cohort_name_en: string | null };

export function listProgressEnrollments(studentId: string, page: number) {
  return pageOf<ProgressEnrollment>("student_progress_enrollment_options",
    new URLSearchParams({student_id:"eq."+studentId,order:"updated_at.desc,id.asc"}),page,50);
}
export function listProgressHistory(recordId: string, page: number) {
  return pageOf<ProgressHistory>("student_progress_history",
    new URLSearchParams({tracking_id:"eq."+recordId,select:"revision,status,milestone_result,changed_at",order:"revision.desc"}),page);
}
export function getTransferPolicy(enrollmentId: string) {
  return databaseJson<TransferPolicy | null>("/db/rpc/student_transfer_policy", {
    method: "POST", body: JSON.stringify({target_enrollment:enrollmentId}),
  });
}
export function listTransferPolicies(page: number) {
  return pageOf<NamedTransferPolicy>("student_transfer_policy_records",
    new URLSearchParams({order:"product_name_en.asc,cohort_name_en.asc.nullsfirst,id.asc"}),page);
}
export function saveProgress(input: ProgressInput) {
  return databaseJson<{id: string; revision: number}>("/db/rpc/save_student_progress", {
    method:"POST",
    body: JSON.stringify({record_id:input.id,expected_revision:input.expectedRevision,p_request_key:input.requestKey,
      data:input.data,confirm:input.confirm,start_transfer:input.startTransfer}),
  });
}
export function saveTransferPolicy(input: TransferPolicyInput) {
  return databaseJson<TransferPolicy>("/db/rpc/save_student_transfer_policy", {
    method:"POST",body: JSON.stringify({record_id:input.id,expected_revision:input.expectedRevision,data:input.data}),
  });
}
