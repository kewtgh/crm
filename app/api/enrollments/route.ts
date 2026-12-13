import {getDomainReportFilter} from "@/lib/domain-report-filter";
import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, apiRoute, requireApiCapability } from "@/lib/api";
import {listOpportunities} from "@/lib/sales-repository";
import { databaseJson, DatabaseRequestError } from "@/lib/db/gateway";
import { mutationIsTrusted } from "@/lib/request-security";
import { attributionSaveSchema, enrollmentSaveSchema, enrollmentStatuses, enrollmentLookupTypes } from "@/lib/enrollment-input";
import { getEnrollment, listEnrollments, listEnrollmentAttributions, listEnrollmentStatusHistory, lookupEnrollmentRelations, saveEnrollment, saveEnrollmentAttribution } from "@/lib/enrollment-repository";
import {listContractEnrollmentLinks} from "@/lib/contract-enrollment-repository";

const filters = z.object({page: z.coerce.number().int().min(1).max(100000).default(1), pageSize: z.coerce.number().int().min(1).max(50).default(20), query: z.string().max(80).optional(), studentId: z.uuid().optional(), opportunityId:z.uuid().optional(), inbox:z.literal("1").optional(), cohortId: z.uuid().optional(), ownerId: z.uuid().optional(), status: z.enum(enrollmentStatuses).optional()});
function fail(error: unknown, attribution = false): never {
  if (error instanceof DatabaseRequestError) {
    const code = error.code === "RECORD_CONFLICT" ? attribution ? "ENROLLMENT_PRIMARY_CONFLICT" : "ENROLLMENT_DUPLICATE" : error.code;
    const status = ["ENROLLMENT_HOUSEHOLD_MISMATCH","ENROLLMENT_DUPLICATE", "ENROLLMENT_PRIMARY_CONFLICT", "ENROLLMENT_VERSION_CONFLICT", "ENROLLMENT_REQUEST_CONFLICT", "ENROLLMENT_PARENT_IMMUTABLE", "ENROLLMENT_COHORT_CLOSED"].includes(code) ? 409
      : ["ENROLLMENT_NOT_FOUND", "ENROLLMENT_STUDENT_NOT_FOUND", "ENROLLMENT_COHORT_NOT_FOUND"].includes(code) ? 404
      : ["ENROLLMENT_RECEIVER_FORBIDDEN","ENROLLMENT_UPDATE_FORBIDDEN", "ENROLLMENT_SOURCE_FORBIDDEN", "ENROLLMENT_RELATED_FORBIDDEN"].includes(code) ? 403 : error.status;
    throw new ApiError(code, status);
  }
  throw error;
}
async function get(request: Request) {
  await requireApiCapability("education.view");
  const params = new URL(request.url).searchParams;
  try {
    if(params.get("resource")==="family"){
      const student=z.uuid().safeParse(params.get("studentId"));
      if(!student.success)throw new ApiError("ENROLLMENT_INPUT_INVALID",400);
      const [record]=await databaseJson<{household_id:string|null}[]>("/db/table/students?id=eq."+student.data+"&limit=1");
      if(!record)throw new ApiError("ENROLLMENT_STUDENT_NOT_FOUND",404);
      const [family]=record.household_id?await databaseJson<{id:string;name_en:string;name_zh:string}[]>("/db/table/households?archived_at=is.null&status=neq.ARCHIVED&id=eq."+record.household_id+"&limit=1"):[];
      return NextResponse.json({id:family?.id??null,zh:family?.name_zh??"",en:family?.name_en??""});
    }
    if (params.get("resource") === "options") {
      const input = z.object({type: z.enum([...enrollmentLookupTypes,"STUDENT"]),page:z.coerce.number().int().min(1).max(100000).default(1),
        productId:z.uuid().optional(),open:z.literal("1").optional(), q: z.string().max(80).default("")}).safeParse(Object.fromEntries(params));
      if (!input.success) throw new ApiError("ENROLLMENT_INPUT_INVALID", 400);
      const {type,q,page,productId,open}=input.data;
      if(type==="STUDENT"){
        const rows=await databaseJson<{id:string;student_number:string|null;name_zh:string;name_en:string;household_name_en:string;household_name_zh:string;total_count:string}[]>("/db/rpc/list_students_page",{
          method:"POST",body:JSON.stringify({search_query:q,page_number:page,page_size:20,status_filter:"all"})});
        return NextResponse.json({items:rows.map(r=>({value:r.id,
          labelZh:[r.name_zh||r.name_en,r.student_number,r.household_name_zh].filter(Boolean).join(" · "),
          labelEn:[r.name_en||r.name_zh,r.student_number,r.household_name_en].filter(Boolean).join(" · ")})),
          more:page*20<Number(rows[0]?.total_count??0)});
      }
      const rows=await lookupEnrollmentRelations(type,q,undefined,{page,productId,open:!!open});
      return NextResponse.json({items:rows.slice(0,20),more:rows.length>20});
    }
    if (params.has("id")) {
      const id = z.uuid().safeParse(params.get("id"));
      if (!id.success) throw new ApiError("ENROLLMENT_INPUT_INVALID", 400);
      const item = await getEnrollment(id.data);
      if (!item) throw new ApiError("ENROLLMENT_NOT_FOUND", 404);
      const page = z.coerce.number().int().min(1).max(100000).safeParse(params.get("page") ?? 1);
      if (!page.success) throw new ApiError("ENROLLMENT_INPUT_INVALID", 400);
      if (params.get("resource") === "history") return NextResponse.json({items: await listEnrollmentStatusHistory(id.data, page.data)});
      if(params.get("resource")==="handoffs"){
        await requireApiCapability("education.manage");
        if(!item.can_edit)throw new ApiError("ENROLLMENT_UPDATE_FORBIDDEN",403);
        const query=new URLSearchParams({enrollment_id:"eq."+item.id,order:"sent_at.desc,id.asc",limit:"21",offset:String((page.data-1)*20)});
        const rows=await databaseJson<unknown[]>("/db/table/enrollment_handoff_records?"+query);
        return NextResponse.json({items:rows.slice(0,20),more:rows.length>20});
      }
      if (params.get("resource") === "contracts") {
        await requireApiCapability("contracts.view");
        return NextResponse.json({items:await listContractEnrollmentLinks({enrollmentId:id.data,page:page.data})});
      }
      if (params.get("resource") === "attributions") return NextResponse.json({items: await listEnrollmentAttributions(id.data, page.data)});
      return NextResponse.json({item});
    }
    const parsed = filters.safeParse(Object.fromEntries(params));
    if (!parsed.success) throw new ApiError("ENROLLMENT_INPUT_INVALID", 400);
    if(parsed.data.opportunityId){
      await requireApiCapability("opportunities.view");
      if(!(await listOpportunities({id:parsed.data.opportunityId})).items.length)throw new ApiError("ENROLLMENT_NOT_FOUND",404);
    }
    if(parsed.data.inbox)await requireApiCapability("education.manage");
    if(parsed.data.inbox&&params.has("reportMetric"))throw new ApiError("ENROLLMENT_INPUT_INVALID",400);
    return NextResponse.json(await listEnrollments({...parsed.data,inbox:!!parsed.data.inbox,reportFilter:getDomainReportFilter(Object.fromEntries(params),"/enrollments")}));
  } catch (error) { return fail(error); }
}
async function save(request: Request) {
  if (!mutationIsTrusted(request)) throw new ApiError("UNTRUSTED_ORIGIN", 403);
  await requireApiCapability("education.manage");
  const body = await request.json().catch(() => ({}));
  if(body?.operation==="handoff"&&request.method==="POST"){
    const input=z.strictObject({operation:z.literal("handoff"),enrollment:z.uuid(),expected_revision:z.number().int().positive(),
      purpose_key:z.enum(["ADMISSIONS","SERVICE"]),operation_key:z.enum(["SEND","ACCEPT","WITHDRAW"]),handoff:z.uuid(),request_key:z.uuid()}).safeParse(body);
    if(!input.success)throw new ApiError("ENROLLMENT_INPUT_INVALID",400);
    const {enrollment,expected_revision,purpose_key,operation_key,handoff,request_key}=input.data;
    try{
      return NextResponse.json(await databaseJson("/db/rpc/decide_enrollment_handoff",{method:"POST",body:JSON.stringify({
        enrollment,expected_revision,purpose_key,operation_key,handoff,request_key})}));
    }catch(error){return fail(error);}
  }
  const attribution = body?.operation === "attribution";
  const parsed = attribution ? attributionSaveSchema.safeParse(body.input) : enrollmentSaveSchema.safeParse(body);
  if (!parsed.success) throw new ApiError("ENROLLMENT_INPUT_INVALID", 400, "ENROLLMENT_INPUT_INVALID", {field: parsed.error.issues[0]?.path.join(".")});
  if (request.method === "PATCH" && (attribution || !("expectedRevision" in parsed.data) || parsed.data.expectedRevision === null)) throw new ApiError("ENROLLMENT_INPUT_INVALID", 400);
  try {
    const item = attribution ? await saveEnrollmentAttribution(attributionSaveSchema.parse(body.input)) : await saveEnrollment(enrollmentSaveSchema.parse(body));
    return NextResponse.json({item});
  } catch (error) { return fail(error, attribution); }
}
export const GET = apiRoute(get, "ENROLLMENT_LOAD_FAILED");
export const POST = apiRoute(save, "ENROLLMENT_SAVE_FAILED");
export const PATCH = apiRoute(save, "ENROLLMENT_SAVE_FAILED");
