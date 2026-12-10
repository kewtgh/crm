import { bilingualSchema } from "@/lib/bilingual-names";
import { NextResponse } from "next/server";
import { z } from "zod";
import { checkCrmDuplicate, createCrmRecord, listCrmRows, type PersistentResource } from "@/lib/crm-repository";
import { DatabaseRequestError } from "@/lib/db/gateway";
import { mutationIsTrusted } from "@/lib/request-security";
import { apiRoute, parsePagination, requireApiCapability, requireApiUser } from "@/lib/api";
import { requireReviewedAiDraft } from "@/lib/ai/gateway";
import { requireAiApiActor } from "@/lib/ai/http";

const commercialFilters=z.object({city:z.string().trim().min(1).max(80).optional(),curriculum:z.string().trim().min(1).max(120).optional(),organizationType:z.enum(["SCHOOL","PARTNER","OTHER"]).optional(),organizationId:z.uuid().optional(),contactType:z.enum(["CONTACT","SCHOOL_STAFF","INSTITUTION_HEAD","PARENT","STUDENT","PAYER"]).optional(),commercialTier:z.enum(["S","A","B","C","D","UNKNOWN"]).optional(),keyContact:z.enum(["KEY","MISSING"]).optional(),ownerId:z.uuid().optional(),potentialMin:z.coerce.number().int().min(10).max(100).optional()});
const resources = new Set<PersistentResource>(["schools", "people", "tasks"]);
const baseRecordSchema = z.object({
  operation: z.enum(["check", "create"]).default("create"),
  nameZh: z.string().trim().max(120).default(""),
  nameEn: z.string().trim().max(160).default(""),
  email: z.string().email().optional().or(z.literal("")),
  phone: z.string().trim().max(40).optional(),
  contact: z.string().trim().max(200).optional(),
});
const resourceSchemas={
  schools:baseRecordSchema.extend({
    shortName:z.string().trim().max(80).default(""),
    organizationType:z.enum(["SCHOOL","PARTNER","OTHER"]).default("SCHOOL"),
    city:z.string().trim().min(1).max(80),
    curriculum:z.string().trim().max(120).default(""),
    courseCategories:z.array(z.string().trim().min(1).max(100)).max(40).default([]),affiliationType:z.enum(["INDEPENDENT","EDUCATION_GROUP","GOVERNMENT","UNIVERSITY","RELIGIOUS","OTHER"]).default("INDEPENDENT"),
    parentOrganizationId:z.uuid().nullable().optional(),organizationOverviewMarkdown:z.string().max(10000).default(""),structureOverviewMarkdown:z.string().max(10000).default(""),
    address:z.string().trim().max(1000).optional(),website:z.url().or(z.literal("")).default(""),foundedYear:z.number().int().min(1000).max(9999).nullable().optional(),studentCount:z.number().int().nonnegative().nullable().optional(),facultyCount:z.number().int().nonnegative().nullable().optional(),campusCount:z.number().int().nonnegative().nullable().optional(),
  }),
  people:baseRecordSchema.extend({
    title:z.string().trim().max(120).default(""),
    organizationId:z.uuid().nullable().optional(),
    contactType:z.enum(["CONTACT","PARENT","STUDENT","SCHOOL_STAFF","INSTITUTION_HEAD","PAYER"]).default("CONTACT"),
    contactStatus:z.enum(["NEW","ATTEMPTING","CONNECTED","FOLLOW_UP","DORMANT"]).default("NEW"),
    communicationLevel:z.number().int().min(1).max(4).default(1),
    notesMarkdown:z.string().max(20000).default(""),
    preferredContactMethod:z.enum(["EMAIL","PHONE","SMS","WECHAT","WHATSAPP","IN_PERSON"]).default("EMAIL"),
    preferredLanguage:z.string().trim().max(80).default(""),acquisitionSource:z.string().trim().max(160).default(""),
    decisionRole:z.enum(["UNKNOWN","DECISION_MAKER","INFLUENCER","USER","GATEKEEPER","OTHER"]).default("UNKNOWN"),
    tags:z.array(z.string().trim().min(1).max(60)).max(30).default([]),nextFollowUpAt:z.string().datetime().nullable().optional(),
    ownerId:z.uuid().optional(),
  }).refine(value=>Boolean(value.email||value.phone),{path:["email"],message:"CONTACT_METHOD_REQUIRED"}),
  tasks:baseRecordSchema.extend({
    dueAt:z.string().datetime(),
    priority:z.enum(["LOW","NORMAL","HIGH","URGENT"]),
    ownerId:z.string().uuid().optional(),
    relatedType:z.enum(["ORGANIZATION","CONTACT"]),
    relatedId:z.string().uuid(),
    contact:z.string().trim().min(1).max(200),
    aiDraft:z.strictObject({key:z.uuid(),index:z.number().int().min(0).max(5)}).optional(),
  }),
} satisfies Record<PersistentResource,z.ZodType>;

function resolveResource(value: string) { return resources.has(value as PersistentResource) ? value as PersistentResource : null; }
function failure(error: unknown) {
  if (error instanceof DatabaseRequestError) return NextResponse.json({ code: error.code, message: error.message }, { status: error.status });
  return NextResponse.json({ code: "CRM_OPERATION_FAILED" }, { status: 500 });
}

async function get(request: Request, context: { params: Promise<{ resource: string }> }) {
  await requireApiUser();
  const resource = resolveResource((await context.params).resource);
  if (!resource) return NextResponse.json({ code: "UNKNOWN_RESOURCE" }, { status: 404 });
  const url = new URL(request.url);
  try {
    const {page,pageSize}=parsePagination(url.searchParams,20);
    if (url.searchParams.get("format") === "csv") return NextResponse.json({code:"EXPORT_APPROVAL_REQUIRED"},{status:403});
    const filter=commercialFilters.safeParse(Object.fromEntries(url.searchParams));if(!filter.success)return NextResponse.json({code:"INVALID_INPUT"},{status:400});
    const result = await listCrmRows(resource, { ...filter.data,query: url.searchParams.get("q") ?? "", page, pageSize, status: url.searchParams.get("status") ?? "all", sort: url.searchParams.get("sort") ?? "primary", direction: url.searchParams.get("direction") ?? "asc" });
    return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) { return failure(error); }
}

async function post(request: Request, context: { params: Promise<{ resource: string }> }) {
  if (!mutationIsTrusted(request)) return NextResponse.json({ code: "UNTRUSTED_ORIGIN" }, { status: 403 });
  const resource = resolveResource((await context.params).resource);
  if (!resource) return NextResponse.json({ code: "UNKNOWN_RESOURCE" }, { status: 404 });
  const parsed = bilingualSchema(resourceSchemas[resource]).safeParse(await request.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ code: "INVALID_INPUT", field: String(parsed.error.issues[0]?.path[0] ?? "form") }, { status: 400 });
  const user=await requireApiUser();
  const draft = resource === "tasks" && "aiDraft" in parsed.data ? parsed.data.aiDraft : undefined;
  if (draft && parsed.data.operation === "create") {
    await requireApiCapability("tasks.manage");
    await requireReviewedAiDraft(await requireAiApiActor("ai.drafts.review"), draft.key, "task.extract", draft.index);
    try { return NextResponse.json({ item: await createCrmRecord(resource, parsed.data, user.id, draft) }, { status: 201 }); }
    catch (error) { return failure(error); }
  }
  try {
    const duplicates = await checkCrmDuplicate(resource, parsed.data);
    if (parsed.data.operation === "check") return NextResponse.json({ duplicates });
    if (duplicates.length) return NextResponse.json({ code: "DUPLICATE_FOUND", duplicates }, { status: 409 });
    const item = await createCrmRecord(resource, parsed.data,user.id);
    return NextResponse.json({ item }, { status: 201 });
  } catch (error) { return failure(error); }
}
export const GET=apiRoute(get,"CRM_LOAD_FAILED");
export const POST=apiRoute(post,"CRM_OPERATION_FAILED");
