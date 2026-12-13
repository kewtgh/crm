import { NextResponse } from "next/server";
import { z } from "zod";
import { ApiError, apiRoute, requireApiCapability } from "@/lib/api";
import { mutationIsTrusted } from "@/lib/request-security";
import { DatabaseRequestError } from "@/lib/db/gateway";
import { progressOptionSchema, progressQuerySchema, progressSaveSchema, transferPolicySaveSchema } from "@/lib/student-progress-contract";
import { getProgressPage, getTransferPolicy, listProgressEnrollments, listProgressHistory, listProgressOptions, listTransferPolicies, saveProgress, saveTransferPolicy } from "@/lib/student-progress-repository";

async function get(request: Request) {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  await requireApiCapability("education.view");
  const parsed = progressQuerySchema.safeParse(params);
  if (!parsed.success) throw new ApiError("TRACKING_INPUT_INVALID", 400);
  const {studentId,recordId,page} = parsed.data;
  switch (params.resource) {
    case "options": {
      await requireApiCapability("education.manage");
      const scope = progressOptionSchema.safeParse(params);
      if (!scope.success) throw new ApiError("TRACKING_INPUT_INVALID", 400);
      return NextResponse.json(await listProgressOptions(scope.data));
    }
    case "enrollments":
      if (!studentId) throw new ApiError("TRACKING_INPUT_INVALID", 400);
      return NextResponse.json(await listProgressEnrollments(studentId,page));
    case "history":
      if (!recordId) throw new ApiError("TRACKING_INPUT_INVALID", 400);
      return NextResponse.json(await listProgressHistory(recordId,page));
    case "effectivePolicy": {
      const enrollmentId = z.uuid().safeParse(params.enrollmentId);
      if (!enrollmentId.success) throw new ApiError("TRACKING_INPUT_INVALID", 400);
      return NextResponse.json({item:await getTransferPolicy(enrollmentId.data)});
    }
    case "policies":
      await requireApiCapability("catalog.manage");
      return NextResponse.json(await listTransferPolicies(page));
    default:
      return NextResponse.json(await getProgressPage(parsed.data));
  }
}

async function post(request: Request) {
  if (!mutationIsTrusted(request)) throw new ApiError("UNTRUSTED_ORIGIN", 403);
  const body = await request.json().catch(() => ({}));
  try {
    if (body?.operation === "policy") {
      await requireApiCapability("catalog.manage");
      const input = transferPolicySaveSchema.safeParse(body);
      if (!input.success) throw new ApiError("TRACKING_INPUT_INVALID", 400);
      return NextResponse.json({item:await saveTransferPolicy(input.data)});
    }
    await requireApiCapability("education.manage");
    const input = progressSaveSchema.safeParse(body);
    if (!input.success) throw new ApiError("TRACKING_INPUT_INVALID", 400);
    const receipt=await saveProgress(input.data);
    const item=z.object({id:z.literal(input.data.id),revision:z.literal((input.data.expectedRevision??0)+1)}).parse(receipt);
    return NextResponse.json({item});
  } catch (error) {
    if (!(error instanceof DatabaseRequestError)) throw error;
    if (["TRACKING_TRANSFER_CONFLICT","TRACKING_ENTRY_CONFLICT","TRACKING_REQUEST_CONFLICT","TRACKING_VERSION_CONFLICT","TRACKING_CONTEXT_IMMUTABLE","TRACKING_DESTINATION_IN_USE","RECORD_CONFLICT"].includes(error.code)) throw new ApiError(error.code,409);
    if (error.code === "TRACKING_FORBIDDEN") throw new ApiError(error.code,403);
    if (error.code === "TRACKING_NOT_FOUND") throw new ApiError(error.code,404);
    if (error.code.startsWith("TRACKING_") || error.code === "CONSTRAINT_VIOLATION") throw new ApiError(error.code,400);
    throw error;
  }
}
export const GET = apiRoute(get,"TRACKING_LOAD_FAILED");
export const POST = apiRoute(post,"TRACKING_SAVE_FAILED");
