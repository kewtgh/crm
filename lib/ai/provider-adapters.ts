import { z } from "zod";
import type { AiModel, AiRateCard, ProviderSettings, RouteSettings } from "./contracts";
import { AiTransportError, providerHttp } from "./provider-http";

export type AiUsage = { input: number; output: number; cached: number; cacheWrite: number };
export type ProviderResult = {
  text: string | null; usage: AiUsage | null; failure: string | null;
  dispatch: "RECEIVED" | "NOT_CHARGED" | "UNKNOWN"; fallback: boolean;
};

const count = z.number().int().min(0).max(100_000_000);
const tokenDetails = z.object({ cached_tokens: count.optional(), cache_write_tokens: count.optional() });
const responsesUsage = z.object({ input_tokens: count, output_tokens: count, input_tokens_details: tokenDetails.optional() });
const chatUsage = z.object({ prompt_tokens: count, completion_tokens: count, prompt_tokens_details: tokenDetails.optional() });
const anthropicUsage = z.object({ input_tokens: count, output_tokens: count, cache_read_input_tokens: count.optional(), cache_creation_input_tokens: count.optional() });
const geminiUsage = z.object({ promptTokenCount: count, candidatesTokenCount: count, cachedContentTokenCount: count.optional(), thoughtsTokenCount: count.optional() });

function normalizeUsage(kind: ProviderSettings["kind"], raw: unknown): AiUsage | null {
  switch (kind) {
    case "OPENAI": {
      const value = responsesUsage.safeParse(raw);
      if (!value.success) return null;
      const { input_tokens: input, output_tokens: output, input_tokens_details: detail } = value.data;
      return { input, output, cached: detail?.cached_tokens ?? 0, cacheWrite: detail?.cache_write_tokens ?? 0 };
    }
    case "COMPATIBLE": {
      const value = chatUsage.safeParse(raw);
      if (!value.success) return null;
      const { prompt_tokens: input, completion_tokens: output, prompt_tokens_details: detail } = value.data;
      return { input, output, cached: detail?.cached_tokens ?? 0, cacheWrite: detail?.cache_write_tokens ?? 0 };
    }
    case "ANTHROPIC": {
      const value = anthropicUsage.safeParse(raw);
      if (!value.success) return null;
      const { input_tokens, output_tokens: output, cache_read_input_tokens: cached = 0, cache_creation_input_tokens: cacheWrite = 0 } = value.data;
      return { input: input_tokens + cached + cacheWrite, output, cached, cacheWrite };
    }
    case "GEMINI": {
      const value = geminiUsage.safeParse(raw);
      if (!value.success) return null;
      const { promptTokenCount: input, candidatesTokenCount, cachedContentTokenCount: cached = 0, thoughtsTokenCount = 0 } = value.data;
      return { input, output: candidatesTokenCount + thoughtsTokenCount, cached, cacheWrite: 0 };
    }
  }
}

const content = z.array(z.object({ type: z.string(), text: z.string().optional() }));
const object = z.object({}).passthrough();

function messages(kind: ProviderSettings["kind"], raw: unknown) {
  const payload = object.safeParse(raw);
  if (!payload.success) return { text: null, usage: null };
  const response = payload.data;
  const usage = normalizeUsage(kind, kind === "GEMINI" ? response.usageMetadata : response.usage);
  let text: string | null = null;
  switch (kind) {
    case "OPENAI": {
      const output = z.array(z.object({ type: z.string(), content: content.optional() })).safeParse(response.output);
      if (response.status === "completed" && output.success) {
        const items = output.data.filter((part) => part.type === "message").flatMap((part) => part.content ?? []);
        if (items.every((part) => part.type === "output_text")) text = items.map((part) => part.text).join("");
      }
      break;
    }
    case "ANTHROPIC": {
      const output = content.safeParse(response.content);
      if (response.stop_reason === "end_turn" && output.success && output.data.every((part) => part.type === "text")) {
        text = output.data.map((part) => part.text).join("");
      }
      break;
    }
    case "GEMINI": {
      const output = z.array(z.object({ finishReason: z.literal("STOP"), content: z.object({ parts: z.array(z.object({ text: z.string(), thought: z.boolean().optional() })) }) })).length(1).safeParse(response.candidates);
      if (output.success) text = output.data[0].content.parts.filter((part) => !part.thought).map((part) => part.text).join("");
      break;
    }
    case "COMPATIBLE": {
      const output = z.array(z.object({ finish_reason: z.literal("stop"), message: z.object({ content: z.string(), tool_calls: z.undefined().optional() }) })).length(1).safeParse(response.choices);
      if (output.success) text = output.data[0].message.content;
      break;
    }
  }
  return { text: text || null, usage };
}

function authentication(provider: ProviderSettings, secret: string): Record<string, string> {
  if (provider.kind === "ANTHROPIC") return { "x-api-key": secret, "anthropic-version": "2023-06-01" };
  if (provider.kind === "GEMINI") return { "x-goog-api-key": secret };
  return { authorization: `Bearer ${secret}` };
}

export type ProviderPrompt = { system: string; input: string; schema: Record<string, unknown> };

function generation(provider: ProviderSettings, model: AiModel, route: RouteSettings, prompt: ProviderPrompt) {
  const native = model.settings.outputMode === "NATIVE_JSON";
  const modelKey = model.model_key;
  const temperature = route.temperature === null ? {} : { temperature: route.temperature };
  const { system, input, schema } = prompt;
  const instructions = native ? system : `${system}\nReturn one JSON object matching ${JSON.stringify(schema)}`;
  const format = { type: "json_schema", name: "crm_draft", strict: true, schema };
  switch (provider.kind) {
    case "OPENAI": return { path: "/responses", body: {
      model: modelKey, instructions, input, store: false, max_output_tokens: route.maxOutputTokens,
      ...temperature, ...(native ? { text: { format } } : {}),
    } };
    case "ANTHROPIC": return { path: "/messages", body: {
      model: modelKey, system: instructions, messages: [{ role: "user", content: input }], max_tokens: route.maxOutputTokens,
      ...temperature, ...(native ? { output_config: { format: { type: "json_schema", schema } } } : {}),
    } };
    case "GEMINI": return { path: `/models/${encodeURIComponent(modelKey)}:generateContent`, body: {
      systemInstruction: { parts: [{ text: instructions }] }, contents: [{ role: "user", parts: [{ text: input }] }],
      generationConfig: { maxOutputTokens: route.maxOutputTokens, candidateCount: 1, ...temperature,
        ...(native ? { responseMimeType: "application/json", responseJsonSchema: schema } : {}) },
    } };
    case "COMPATIBLE": return { path: "/chat/completions", body: {
      model: modelKey, messages: [{ role: "system", content: instructions }, { role: "user", content: input }],
      max_tokens: route.maxOutputTokens, ...temperature,
      ...(native ? { response_format: { type: "json_schema", json_schema: { name: format.name, strict: true, schema } } } : {}),
    } };
  }
}

export async function callAiProvider(provider: ProviderSettings, secret: string, model: AiModel,
  route: RouteSettings, prompt: ProviderPrompt, transport: typeof providerHttp = providerHttp): Promise<ProviderResult> {
  try {
    const { path, body } = generation(provider, model, route, prompt);
    const response = await transport(provider, path, authentication(provider, secret), 1000 * Math.min(provider.timeoutSeconds, route.timeoutSeconds), body);
    if (response.status >= 200 && response.status < 300) {
      const output = messages(provider.kind, response.body);
      return { ...output, failure: output.text ? null : "AI_PROVIDER_INCOMPLETE", dispatch: "RECEIVED", fallback: false };
    }
    const native = provider.kind !== "COMPATIBLE";
    const throttled = response.status === 429;
    const authFailed = [401, 403].includes(response.status);
    const rejected = [400, 404, 422].includes(response.status);
    const problem = z.object({ error: z.object({ code: z.string().optional() }).optional() }).safeParse(response.body);
    const quotaExhausted = problem.success && problem.data.error?.code === "insufficient_quota";
    return { text: null, usage: null, dispatch: native && (throttled || authFailed || rejected) ? "NOT_CHARGED" : "UNKNOWN",
      failure: authFailed ? "AI_PROVIDER_AUTH" : quotaExhausted ? "AI_PROVIDER_QUOTA" : throttled ? "AI_PROVIDER_THROTTLED" : rejected ? "AI_PROVIDER_REJECTED" : "AI_PROVIDER_UNAVAILABLE",
      fallback: native && throttled && !quotaExhausted && response.retryAfter };
  } catch (error) {
    return { text: null, usage: null, failure: error instanceof AiTransportError ? error.code : "AI_PROVIDER_TRANSPORT",
      dispatch: error instanceof AiTransportError && !error.mayHaveDispatched ? "NOT_CHARGED" : "UNKNOWN", fallback: false };
  }
}

export async function discoverAiModels(provider: ProviderSettings, secret: string) {
  const path = provider.kind === "GEMINI" ? "/models?pageSize=100" : provider.kind === "ANTHROPIC" ? "/models?limit=100" : "/models";
  const response = await providerHttp(provider, path, authentication(provider, secret), provider.timeoutSeconds * 1000);
  if (response.status < 200 || response.status >= 300) throw new AiTransportError("AI_DISCOVERY_FAILED", false);
  const responseObject = object.parse(response.body);
  const ids = z.array(z.record(z.string(), z.unknown())).parse(provider.kind === "GEMINI" ? responseObject.models : responseObject.data);
  const usable = ids.flatMap((entry) => {
    const id = provider.kind === "GEMINI" && typeof entry.name === "string" ? entry.name.replace(/^models\//, "") : entry.id;
    return typeof id === "string" && /^[\w./:-]{1,200}$/.test(id) ? [id] : [];
  });
  return { ids: [...new Set(usable)].slice(0, 100), more: usable.length > 100 || responseObject.has_more === true || Boolean(responseObject.nextPageToken) };
}

function roundedMicros(lineItems: Array<[number, number]>) {
  const million = BigInt(1_000_000);
  const total = lineItems.reduce((sum, [tokens, rate]) => sum + BigInt(tokens) * BigInt(rate), BigInt(0));
  return Number((total + million - BigInt(1)) / million);
}

export function estimateUsage(usage: AiUsage, rates: AiRateCard) {
  if (usage.input < usage.cached + usage.cacheWrite || (usage.cached > 0 && rates.cached === null) || (usage.cacheWrite > 0 && rates.cacheWrite === null)) return null;
  return roundedMicros([[usage.input - usage.cached - usage.cacheWrite, rates.input], [usage.cached, rates.cached ?? 0],
    [usage.cacheWrite, rates.cacheWrite ?? 0], [usage.output, rates.output]]);
}

export function reserveEstimate(inputBound: number, maxOutput: number, rates: AiRateCard) {
  return roundedMicros([[inputBound, Math.max(rates.input, rates.cached ?? 0, rates.cacheWrite ?? 0)], [maxOutput, rates.output]]);
}
