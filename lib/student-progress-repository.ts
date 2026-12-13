import { databaseJson, databaseRequest } from "./db/gateway";
import { progressOptionPageSchema, type ProgressHistory, type ProgressInput, type ProgressOption, type ProgressOptionInput, type ProgressPage, type ProgressReviewRow, type ProgressRow, type TransferPolicy, type TransferPolicyInput, type progressQuerySchema } from "./student-progress-contract";
import type { z } from "zod";

type Filters = z.infer<typeof progressQuerySchema>;
const pageSize = 20;

async function pageOf<T>(table: string, params: URLSearchParams, page: number, size = pageSize, dateOnly = false): Promise<ProgressPage<T>> {
  const response = await databaseRequest("/db/table/" + table + "?" + params, {
    dateOnly,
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
  if (input.live&&input.kind==="MATRICULATION") params.set("status","not.in.(CANCELLED,NO_SHOW)");
  if (input.applicationId) params.set("application_id","eq."+input.applicationId);
  if (input.enrollmentId) params.set("enrollment_id","eq."+input.enrollmentId);
  if (input.milestoneId) {
    params.set("kind","eq.VISA");
    params.append("or","("+["submission_id","appointment_id","result_id"].map(key=>key+".eq."+input.milestoneId).join(",")+")");
  }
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
  const page = await pageOf<ProgressRow & {business_dates: Partial<ProgressRow>}>(input.studentId ? "student_journey_records" : "student_progress_records", params, input.page);
  return {...page,items:page.items.map(({business_dates,...row})=>({...row,...business_dates}))};
}

export type ProgressEnrollment = ProgressReviewRow & { can_edit: boolean; owner_id: string; id: string };
export type NamedTransferPolicy = TransferPolicy & { product_name_zh: string; product_name_en: string; cohort_name_zh: string | null; cohort_name_en: string | null };

export function listProgressEnrollments(studentId: string, page: number) {
  return pageOf<ProgressEnrollment>("student_progress_enrollment_options",
    new URLSearchParams({student_id:"eq."+studentId,order:"updated_at.desc,id.asc"}),page,50);
}

export async function listProgressOptions(input: ProgressOptionInput) {
  const { optionKind, studentId, enrollmentId, applicationId, sourceId, page } = input;
  const size = 20;
  const params = new URLSearchParams({ student_id: `eq.${studentId}`, order: "updated_at.desc,id.asc" });
  const term = input.query?.replace(/[\\*,()%_]/g, " ").trim();
  const search = (columns: string[]) => {
    if (term) params.append("or", `(${columns.map(column => `${column}.ilike.*${term}*`).join(",")})`);
  };
  const empty = { page, pageSize: size, total: 0, items: [] };
  const option = (id: string, enrollment: string): ProgressOption => ({
    id, enrollmentId: enrollment, ownerId: null, nameZh: null, nameEn: null, context: null, contextZh: null, contextEn: null,
    date: null, status: null, sequence: null,
  });
  if (optionKind === "ENROLLMENT") {
    params.set("can_edit", "eq.true");
    search(["product_name_zh", "product_name_en", "cohort_name_zh", "cohort_name_en"]);
    const result = await pageOf<ProgressEnrollment>("student_progress_enrollment_options", params, page, size);
    return progressOptionPageSchema.parse({ ...result, items: result.items.map(item => ({ ...option(item.id, item.id), ownerId: item.owner_id,
      nameZh: item.product_name_zh, nameEn: item.product_name_en, contextZh: item.cohort_name_zh, contextEn: item.cohort_name_en })) });
  }
  if (optionKind === "APPLICATION") {
    if (enrollmentId) params.set("enrollment_id", `eq.${enrollmentId}`);
    search(["target_name_zh", "target_name_en", "cohort_name_zh","cohort_name_en", "external_application_id", "product_name_zh", "product_name_en"]);
    params.set("select", "id,revision,enrollment_id,cohort_name_zh,cohort_name_en,target_name_zh,target_name_en,external_application_id,deadline_on,status");
    const result = await pageOf<{
      id: string; enrollment_id: string; revision:number; cohort_name_en:string; cohort_name_zh:string; target_name_zh: string | null; target_name_en: string | null;
      external_application_id: string | null; deadline_on: string | null; status: string;
    }>("student_application_records", params, page, size, true);
    return progressOptionPageSchema.parse({ ...result, items: result.items.map(item => ({ ...option(item.id, item.enrollment_id),
      revision:item.revision,contextZh:item.cohort_name_zh,contextEn:item.cohort_name_en,nameZh: item.target_name_zh, nameEn: item.target_name_en, context: item.external_application_id, date: item.deadline_on, status: item.status })) });
  }
  if (optionKind === "ENTRY_SOURCE" || optionKind === "ENTRY_DESTINATION") {
    params.set("kind", "eq.MATRICULATION");
    if (optionKind === "ENTRY_SOURCE") {
      params.set("can_edit", "eq.true");
      params.set("status", "not.in.(CANCELLED,NO_SHOW)");
    } else {
      params.set("status", "eq.CONFIRMED");
      if (!sourceId) return empty;
      const source = (await databaseJson<Pick<ProgressRow,"school_id"|"actual_on">[]>("/db/table/student_progress_records?"+new URLSearchParams({
        student_id:"eq."+studentId,id:"eq."+sourceId,kind:"eq.MATRICULATION",status:"eq.CONFIRMED",select:"school_id,actual_on",
      }),{dateOnly:true}))[0];
      if (!source?.school_id || !source.actual_on) return empty;
      params.set("id", "neq."+sourceId);
      params.set("school_id","neq."+source.school_id);
      params.set("actual_on","gte."+source.actual_on);
      if (applicationId) params.set("application_id", `eq.${applicationId}`);
    }
    search(["school_name_zh", "school_name_en", "program", "cohort_name_zh", "cohort_name_en"]);
    params.set("select", "id,revision,enrollment_id,owner_id,school_name_zh,school_name_en,program,cohort_name_zh,cohort_name_en,actual_on,planned_on");
    const result = await pageOf<ProgressRow>("student_progress_records", params, page, size, true);
    return progressOptionPageSchema.parse({ ...result, items: result.items.map(item => ({ ...option(item.id, item.enrollment_id),
      revision:item.revision,ownerId: item.owner_id, nameZh: item.school_name_zh, nameEn: item.school_name_en, context: item.program,
      contextZh: item.cohort_name_zh, contextEn: item.cohort_name_en, date: item.actual_on ?? item.planned_on })) });
  }
  if (!enrollmentId) return empty;
  const validEnrollment = await databaseJson<{ id: string }[]>(`/db/table/student_progress_enrollment_options?${new URLSearchParams({
    select: "id", id: `eq.${enrollmentId}`, student_id: `eq.${studentId}`, can_edit: "eq.true", limit: "1",
  })}`);
  if (!validEnrollment.length) return empty;
  params.delete("student_id");
  params.set("enrollment_id", `eq.${enrollmentId}`);
  params.set("application_id", applicationId ? `eq.${applicationId}` : "is.null");
  if(input.attemptId) params.append("or","(attempt_id.is.null,attempt_id.eq."+input.attemptId+")");
  else params.set("attempt_id","is.null");
  params.set("milestone_type", `eq.${optionKind}`);
  params.set("order", "sequence.asc,id.asc");
  if (term && /^\d{1,6}$/.test(term)) params.set("sequence", `eq.${Number(term)}`);
  else if (term) search(["external_reference"]);
  params.set("select", "id,revision,enrollment_id,sequence,status,scheduled_at,completed_at,external_reference");
  const result = await pageOf<{
    id: string; enrollment_id: string; revision:number; external_reference:string|null; sequence: number; status: string; scheduled_at: string | null; completed_at: string | null;
  }>("student_visa_options", params, page, size);
  return progressOptionPageSchema.parse({ ...result, items: result.items.map(item => ({ ...option(item.id, item.enrollment_id),
    revision:item.revision,context:item.external_reference,sequence: item.sequence, status: item.status, date: (item.completed_at ?? item.scheduled_at)?.slice(0, 10) ?? null })) });
}
export function listProgressHistory(recordId: string, page: number) {
  return pageOf<ProgressHistory>("student_journey_history",
    new URLSearchParams({tracking_id:"eq."+recordId,order:"revision.desc"}),page);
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
      data:{...input.data,journey:input.journey},confirm:input.confirm,start_transfer:input.startTransfer}),
  });
}
export function saveTransferPolicy(input: TransferPolicyInput) {
  return databaseJson<TransferPolicy>("/db/rpc/save_student_transfer_policy", {
    method:"POST",body: JSON.stringify({record_id:input.id,expected_revision:input.expectedRevision,data:input.data}),
  });
}
