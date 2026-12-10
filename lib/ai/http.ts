import { ApiError, requireApiCapability } from "../api";
import { getCurrentSession } from "../auth";
import type { Capability } from "../capabilities";
import type { AiActor } from "./repository";

export async function requireAiApiActor(capability: Capability): Promise<AiActor> {
  await requireApiCapability(capability);
  const session = await getCurrentSession();
  if (!session) throw new ApiError("AUTH_REQUIRED", 401);
  return session;
}

export async function readAiJson(request: Request): Promise<unknown> {
  const limit = 16 * 1024;
  if (!request.body || Number(request.headers.get("content-length")) > limit) throw new ApiError("AI_INVALID_INPUT", 400);
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let value = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) return JSON.parse(value + decoder.decode());
      size += chunk.value.byteLength;
      if (size > limit) throw new ApiError("AI_INVALID_INPUT", 413);
      value += decoder.decode(chunk.value, { stream: true });
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (error instanceof ApiError) throw error;
    throw new ApiError("AI_INVALID_INPUT", 400);
  } finally {
    reader.releaseLock();
  }
}
