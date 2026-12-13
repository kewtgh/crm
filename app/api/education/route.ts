import { bilingualSchema } from "@/lib/bilingual-names";
import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, apiRoute, parsePagination, parseUuid, requireApiAal2, requireApiCapability, requireApiRole } from "@/lib/api";
import { mutationIsTrusted } from "@/lib/request-security";
import { academicPlacementFields, placementDatesValid, saveAcademicPlacementSchema } from "@/lib/academic-placement-contract";
import { DatabaseRequestError } from "@/lib/db/gateway";
import { studentLifecyclePage } from "@/lib/student-lifecycle-repository";
import {
  applyProgression,
  addStudentAcademicRecord,
  cancelProgression,
  createHousehold,
  createStudent,
  getHouseholdDetail,
  getProgressionBatchDetail,
  getStudentDetail,
  inspectStudentIdentity,
  listHouseholds,
  listProgressionBatches,
  listProgressionRules,
  listStudents,
  previewProgression,
  removeHouseholdMember,
  removeStudentGuardian,
  reviewStudentIdentity,
  saveHouseholdMember,
  saveProgressionRule,
  saveStudentGuardian,
  updateHousehold,
  saveAcademicPlacement,
  updateProgressionItem,
  updateStudent,
} from "@/lib/v200-repository";

const schema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("reviewStudentIdentity"), studentId: z.uuid(), expectedUpdatedAt: z.iso.datetime({ offset: true }), disposition: z.enum(["REVOKE", "REINSTATE"]), reviewReference: z.string().trim().min(8).max(160) }),
  z.object({ operation: z.literal("createHousehold"), nameZh: z.string().trim().max(120).default(""), nameEn: z.string().trim().max(160).default(""), address: z.string().trim().max(1000).default(""),primaryParentOccupation:z.string().trim().max(160).default(""),secondaryParentOccupation:z.string().trim().max(160).default(""),annualIncomeAmount:z.number().nonnegative().nullable().optional(),incomeCurrency:z.string().regex(/^[A-Z]{3}$/).default("CNY"),preferredContactMethod:z.enum(["EMAIL","PHONE","SMS","WECHAT","WHATSAPP","IN_PERSON"]).default("EMAIL"),preferredLanguage:z.string().trim().max(80).default(""),educationExpectationsMarkdown:z.string().max(10000).default(""),familyBackgroundMarkdown:z.string().max(10000).default("") }),
  z.object({ operation: z.literal("createStudent"), personId: z.uuid().optional(), nameZh:z.string().trim().max(120).optional(),nameEn:z.string().trim().max(160).optional(),requestKey:z.string().min(8).max(160).optional(), householdId: z.uuid().nullable().optional(), studentNumber: z.string().trim().max(60).optional(),birthDate:z.iso.date().nullable().optional(), grade: z.string().trim().min(1).max(40),currentClass:z.string().trim().max(80).default(""), academicYear: z.string().trim().min(4).max(20),personalityMarkdown:z.string().max(10000).default(""),learningExpectationsMarkdown:z.string().max(10000).default(""),strengthsMarkdown:z.string().max(10000).default(""),supportNeedsMarkdown:z.string().max(10000).default(""),interests:z.array(z.string().trim().min(1).max(80)).max(30).default([]),preferredLearningStyle:z.enum(["UNSPECIFIED","VISUAL","AUDITORY","READ_WRITE","KINESTHETIC","MIXED"]).default("UNSPECIFIED") }),
  z.object({ operation: z.literal("updateStudent"), id: z.uuid(), expectedUpdatedAt: z.iso.datetime({offset:true}), householdId: z.uuid().nullable().optional(),studentNumber:z.string().trim().max(60).default(""),birthDate:z.iso.date().nullable().optional(), grade: z.string().trim().min(1).max(40),currentClass:z.string().trim().max(80).default(""), academicYear: z.string().trim().min(4).max(20), status: z.enum(["ACTIVE","ON_LEAVE","ALUMNI","WITHDRAWN","ARCHIVED"]),personalityMarkdown:z.string().max(10000).default(""),learningExpectationsMarkdown:z.string().max(10000).default(""),strengthsMarkdown:z.string().max(10000).default(""),supportNeedsMarkdown:z.string().max(10000).default(""),interests:z.array(z.string().trim().min(1).max(80)).max(30).default([]),preferredLearningStyle:z.enum(["UNSPECIFIED","VISUAL","AUDITORY","READ_WRITE","KINESTHETIC","MIXED"]).default("UNSPECIFIED") }),
  z.object({ operation: z.literal("updateHousehold"), id: z.uuid(), expectedUpdatedAt: z.iso.datetime({offset:true}), nameZh: z.string().trim().max(120).default(""), nameEn: z.string().trim().max(160).default(""), address: z.string().trim().max(1000), status: z.enum(["ACTIVE","INACTIVE","ARCHIVED"]),primaryParentOccupation:z.string().trim().max(160).default(""),secondaryParentOccupation:z.string().trim().max(160).default(""),annualIncomeAmount:z.number().nonnegative().nullable().optional(),incomeCurrency:z.string().regex(/^[A-Z]{3}$/).default("CNY"),preferredContactMethod:z.enum(["EMAIL","PHONE","SMS","WECHAT","WHATSAPP","IN_PERSON"]).default("EMAIL"),preferredLanguage:z.string().trim().max(80).default(""),educationExpectationsMarkdown:z.string().max(10000).default(""),familyBackgroundMarkdown:z.string().max(10000).default("") }),
  z.object({ operation: z.literal("addAcademic"), ...academicPlacementFields }).refine(placementDatesValid, { path: ["validTo"] }),
  saveAcademicPlacementSchema,
  z.object({ operation: z.literal("previewProgression"), fromYear: z.string().trim().min(4).max(20), toYear: z.string().trim().min(4).max(20), requestKey: z.string().trim().min(8).max(160) }),
  z.object({ operation: z.literal("applyProgression"), id: z.uuid(), requestKey: z.string().trim().min(8).max(160) }),
  z.object({ operation: z.literal("updateProgressionItem"), id: z.uuid(), selected: z.boolean(), toGrade: z.string().trim().min(1).max(40), action: z.enum(["ADVANCE","GRADUATE","HOLD"]), reason: z.string().trim().max(500).default("") }),
  z.object({ operation: z.literal("cancelProgression"), id: z.uuid() }),
  z.object({ operation: z.literal("saveProgressionRule"), id: z.uuid().nullable().optional(), fromGrade: z.string().trim().min(1).max(40), toGrade: z.string().trim().min(1).max(40), action: z.enum(["ADVANCE","GRADUATE"]), active: z.boolean().default(true) }),
  z.object({ operation: z.literal("saveHouseholdMember"), householdId: z.uuid(), contactId: z.uuid().optional(), nameZh:z.string().trim().max(120).optional(),nameEn:z.string().trim().max(160).optional(),email:z.union([z.email(),z.literal("")]).optional(),phone:z.string().max(40).optional(),requestKey:z.string().min(8).max(160).optional(), role: z.enum(["PARENT","GUARDIAN","STUDENT","PAYER","OTHER"]), primary: z.boolean().default(false) }),
  z.object({ operation: z.literal("removeHouseholdMember"), id: z.uuid() }),
  z.object({ operation: z.literal("saveStudentGuardian"), studentId: z.uuid(), contactId: z.uuid(), relationship: z.enum(["MOTHER","FATHER","GUARDIAN","RELATIVE","OTHER"]), primary: z.boolean().default(false), emergency: z.boolean().default(false), legalAuthority: z.boolean().default(false) }),
  z.object({ operation: z.literal("removeStudentGuardian"), id: z.uuid() }),
]);

async function get(request: Request) {
  await requireApiCapability("education.view");
  const url = new URL(request.url);
  const resource = url.searchParams.get("resource") ?? "students";
  const id = url.searchParams.get("id");
  if (resource === "studentIdentityReview") {
    await requireApiRole("SUPER_ADMIN");
    await requireApiAal2();
    const contactId = url.searchParams.get("contactId");
    if (Boolean(contactId) === Boolean(id)) throw new ApiError("INVALID_INPUT", 400);
    const item = await inspectStudentIdentity(contactId ? parseUuid(contactId, "contactId") : null, id ? parseUuid(id, "id") : null);
    return NextResponse.json({ item });
  }
  if (resource === "studentDetail") {
    const item = await getStudentDetail(parseUuid(id ?? "", "id"));
    if (!item) throw new ApiError("STUDENT_NOT_FOUND", 404);
    return NextResponse.json({ item });
  }
  if (resource === "studentTimeline" || resource === "studentFollowups") {
    const { page } = parsePagination(url.searchParams, 12);
    const result = await studentLifecyclePage(parseUuid(id ?? "", "id"), page, resource === "studentTimeline");
    if (!result) throw new ApiError("STUDENT_NOT_FOUND", 404);
    return NextResponse.json(result);
  }
  if (resource === "householdDetail") {
    const item = await getHouseholdDetail(parseUuid(id ?? "", "id"));
    if (!item) throw new ApiError("HOUSEHOLD_NOT_FOUND", 404);
    return NextResponse.json({ item });
  }
  if (resource === "progressionDetail") {
    await requireApiCapability("progression.manage");
    const item = await getProgressionBatchDetail(parseUuid(id ?? "", "id"));
    if (!item) throw new ApiError("PROGRESSION_NOT_FOUND", 404);
    return NextResponse.json(item);
  }
  if (resource === "progressionRules") {
    await requireApiCapability("progression.manage");
    return NextResponse.json({ items: await listProgressionRules() });
  }
  const page = parsePagination(url.searchParams, 20);
  const options = { ...page, query: url.searchParams.get("q") ?? "", status: url.searchParams.get("status") ?? "all" };
  if (resource === "students") {
    const parsed = z.object({grade:z.string().max(40),academicYear:z.string().max(20)}).safeParse({grade:url.searchParams.get("grade")??"",academicYear:url.searchParams.get("academicYear")??""});
    if(!parsed.success) throw new ApiError("INVALID_EDUCATION_FILTER",400);
    return NextResponse.json(await listStudents({...options,...parsed.data}));
  }
  if (resource === "households") return NextResponse.json(await listHouseholds(options));
  if (resource === "progression") {
    await requireApiCapability("progression.manage");
    return NextResponse.json(await listProgressionBatches(page));
  }
  throw new ApiError("UNKNOWN_EDUCATION_RESOURCE", 404);
}

async function post(request: Request) {
  if (!mutationIsTrusted(request)) throw new ApiError("UNTRUSTED_ORIGIN", 403);
  const parsed = bilingualSchema(schema).safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) throw new ApiError("INVALID_EDUCATION_INPUT", 400, "INVALID_EDUCATION_INPUT", { field: String(parsed.error.issues[0]?.path[0] ?? "form") });
  if (parsed.data.operation === "reviewStudentIdentity") {
    await requireApiRole("SUPER_ADMIN");
    await requireApiAal2();
    return NextResponse.json({ item: await reviewStudentIdentity(parsed.data) });
  }
  if (parsed.data.operation === "createHousehold") {
    await requireApiCapability("education.manage");
    return NextResponse.json({ item: await createHousehold(parsed.data) }, { status: 201 });
  }
  if (parsed.data.operation === "createStudent") {
    await requireApiCapability("education.manage");
    return NextResponse.json({ item: await createStudent(parsed.data) }, { status: 201 });
  }
  if (parsed.data.operation === "updateStudent") {
    await requireApiCapability("education.manage");
    return NextResponse.json({ item: await updateStudent(parsed.data) });
  }
  if (parsed.data.operation === "updateHousehold") {
    await requireApiCapability("education.manage");
    return NextResponse.json({ item: await updateHousehold(parsed.data) });
  }
  if (parsed.data.operation === "addAcademic") {
    await requireApiCapability("education.manage");
    return NextResponse.json({ item: await addStudentAcademicRecord(parsed.data) }, { status: 201 });
  }
  if (parsed.data.operation === "saveAcademicPlacement") {
    await requireApiCapability("education.manage");
    try { return NextResponse.json({ item: await saveAcademicPlacement(parsed.data) }); }
    catch (error) {
      if (error instanceof DatabaseRequestError && error.code === "RECORD_CONFLICT") throw new ApiError(error.code, 409);
      if (error instanceof DatabaseRequestError && error.code === "ACADEMIC_PLACEMENT_NOT_FOUND") throw new ApiError(error.code, 404);
      throw error;
    }
  }
  if (parsed.data.operation === "saveHouseholdMember") {
    await requireApiCapability("education.manage");
    return NextResponse.json({ item: await saveHouseholdMember(parsed.data) });
  }
  if (parsed.data.operation === "removeHouseholdMember") {
    await requireApiCapability("education.manage");
    await removeHouseholdMember(parsed.data.id);
    return new NextResponse(null, { status: 204 });
  }
  if (parsed.data.operation === "saveStudentGuardian") {
    await requireApiCapability("education.manage");
    return NextResponse.json({ item: await saveStudentGuardian(parsed.data) });
  }
  if (parsed.data.operation === "removeStudentGuardian") {
    await requireApiCapability("education.manage");
    await removeStudentGuardian(parsed.data.id);
    return new NextResponse(null, { status: 204 });
  }
  await requireApiCapability("progression.manage");
  const item = parsed.data.operation === "previewProgression"
    ? await previewProgression(parsed.data.fromYear, parsed.data.toYear, parsed.data.requestKey)
    : parsed.data.operation === "applyProgression"
      ? await applyProgression(parsed.data.id, parsed.data.requestKey)
      : parsed.data.operation === "updateProgressionItem"
        ? await updateProgressionItem(parsed.data)
        : parsed.data.operation === "cancelProgression"
          ? await cancelProgression(parsed.data.id)
          : await saveProgressionRule(parsed.data);
  return NextResponse.json({ item });
}

export const GET = apiRoute(get, "EDUCATION_LOAD_FAILED");
export const POST = apiRoute(post, "EDUCATION_OPERATION_FAILED");
