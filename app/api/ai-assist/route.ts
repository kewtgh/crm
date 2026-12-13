import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, apiRoute } from "@/lib/api";
import { aiGenerateSchema, decisionSchema } from "@/lib/ai/contracts";
import { cancelAiDraft, fetchAiDrafts, latestStudentDraft, generateAiDraft, listAvailableAiRoutes, reviewAiDraft } from "@/lib/ai/gateway";
import { studentRoutes } from "@/lib/ai/student-contracts";
import { readAiJson, requireAiApiActor } from "@/lib/ai/http";
import { getCurrentUser } from "@/lib/auth";
import { mutationIsTrusted } from "@/lib/request-security";
import { loadUserSettings } from "@/lib/settings-repository";
import { dateKeyFor } from "@/lib/timezone";

const operationSchema = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("cancel"), requestKey: z.uuid() }),
  z.strictObject({ operation: z.literal("review"), requestKey: z.uuid(), decision: decisionSchema, decisionKey: z.uuid(), output: z.unknown().optional() }),
]);

async function get(request: Request) {
  const actor = await requireAiApiActor("ai.use");
  const query = new URL(request.url).searchParams;
  if(query.get("view")==="latest"){
    const input=z.strictObject({view:z.literal("latest"),route:z.enum(studentRoutes),studentId:z.uuid(),sourceId:z.uuid().optional()}).safeParse(Object.fromEntries(query));
    if(!input.success)throw new ApiError("AI_INVALID_INPUT",400);
    return NextResponse.json({draft:await latestStudentDraft(actor,input.data.route,input.data)});
  }
  if (query.get("view") === "available") {
    const student=z.uuid().optional().safeParse(query.get("studentId")??undefined);
    if(!student.success)throw new ApiError("AI_INVALID_INPUT",400);
    return NextResponse.json({routes:await listAvailableAiRoutes(actor,student.data)});
  }
  const key = z.uuid().optional().safeParse(query.get("requestKey") ?? undefined);
  if (!key.success) throw new ApiError("AI_INVALID_INPUT", 400);
  return NextResponse.json({ drafts: await fetchAiDrafts(actor, key.data) });
}

async function post(request: Request) {
  if (!mutationIsTrusted(request)) throw new ApiError("UNTRUSTED_ORIGIN", 403);
  const actor = await requireAiApiActor("ai.use");
  const parsed = aiGenerateSchema.safeParse(await readAiJson(request));
  if (!parsed.success) throw new ApiError("AI_INVALID_INPUT", 400);
  const input = parsed.data;
  const localTime = input.route === "task.extract" || input.route === "calendar.extract";
  const user = localTime ? await getCurrentUser() : null;
  const preferences = user ? await loadUserSettings(user) : null;
  const context = preferences ? { date: dateKeyFor(new Date(), preferences.timezone), timezone: preferences.timezone } : undefined;
  const draft = await generateAiDraft(actor, input, context);
  return NextResponse.json({ draft }, { status: draft.state === "PENDING" || draft.state === "RUNNING" ? 202 : 200 });
}

async function patch(request: Request) {
  if (!mutationIsTrusted(request)) throw new ApiError("UNTRUSTED_ORIGIN", 403);
  const actor = await requireAiApiActor("ai.use");
  const parsed = operationSchema.safeParse(await readAiJson(request));
  if (!parsed.success) throw new ApiError("AI_INVALID_INPUT", 400);
  const command = parsed.data;
  if (command.operation === "cancel") return NextResponse.json({ draft: await cancelAiDraft(actor, command.requestKey) });
  const reviewActor = await requireAiApiActor("ai.drafts.review");
  const { decision, decisionKey, output } = command;
  return NextResponse.json({ draft: await reviewAiDraft(reviewActor, command.requestKey, { decision, decisionKey, ...(output === undefined ? {} : { output }) }) });
}

export const GET = apiRoute(get, "AI_LOAD_FAILED");
export const POST = apiRoute(post, "AI_RUN_FAILED");
export const PATCH = apiRoute(patch, "AI_REVIEW_FAILED");
