import { z } from "zod";
import { NextResponse } from "next/server";
import { ApiError, apiRoute } from "@/lib/api";
import { executeAiAdminCommand, loadAiAdmin, readStudentPermission } from "@/lib/ai/admin";
import { aiAdminCommand } from "@/lib/ai/contracts";
import { readAiJson, requireAiApiActor } from "@/lib/ai/http";
import { mutationIsTrusted } from "@/lib/request-security";

async function get(request:Request) {
  const params=new URL(request.url).searchParams;
  if(params.has("student")){
    const match=z.strictObject({student:z.uuid(),provider:z.uuid()}).safeParse(Object.fromEntries(params));
    if(!match.success)throw new ApiError("AI_INVALID_INPUT",400);
    return NextResponse.json(await readStudentPermission(await requireAiApiActor("ai.policies.manage"),match.data.student,match.data.provider));
  }
  return NextResponse.json(await loadAiAdmin(await requireAiApiActor("ai.usage.view")));
}

async function post(request: Request) {
  if (!mutationIsTrusted(request)) throw new ApiError("UNTRUSTED_ORIGIN", 403);
  const actor = await requireAiApiActor("ai.manage");
  const parsed = aiAdminCommand.safeParse(await readAiJson(request));
  if (!parsed.success) throw new ApiError("AI_INVALID_INPUT", 400, "AI_INVALID_INPUT", { field: parsed.error.issues[0]?.path.join(".") ?? "form" });
  return NextResponse.json(await executeAiAdminCommand(actor, parsed.data));
}

export const GET = apiRoute(get, "AI_ADMIN_LOAD_FAILED");
export const POST = apiRoute(post, "AI_ADMIN_SAVE_FAILED");
