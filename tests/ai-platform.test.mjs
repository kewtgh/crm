import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { aiCatalog, aiGenerateSchema } from "../lib/ai/contracts.ts";
import { fingerprintAiRequest, sealAiValue, unsealAiValue } from "../lib/ai/credentials.ts";
import { hasSensitiveAiText } from "../lib/ai/gateway.ts";
import { callAiProvider, estimateUsage, reserveEstimate } from "../lib/ai/provider-adapters.ts";
import { AiTransportError, approvedProviderBase } from "../lib/ai/provider-http.ts";

const route = { maxOutputTokens: 200, timeoutSeconds: 4, temperature: null };
const model = { model_key: "fictional-model", settings: { outputMode: "NATIVE_JSON" } };
const prompt = { system: "Use fictional source evidence.", input: '{"data":"Fictional notice"}', schema: { type: "object" } };
const token = "fictional-test-marker";
const text = '{"text":"Fictional result","limitations":[]}';
const samples = [
  { kind: "OPENAI", path: "/responses", header: "authorization", body: { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text }] }], usage: { input_tokens: 50, output_tokens: 20, input_tokens_details: { cached_tokens: 5 } } } },
  { kind: "ANTHROPIC", path: "/messages", header: "x-api-key", body: { stop_reason: "end_turn", content: [{ type: "text", text }], usage: { input_tokens: 45, output_tokens: 20, cache_read_input_tokens: 5 } } },
  { kind: "GEMINI", path: "/models/fictional-model:generateContent", header: "x-goog-api-key", body: { candidates: [{ finishReason: "STOP", content: { parts: [{ text }] } }], usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 16, cachedContentTokenCount: 5, thoughtsTokenCount: 4 } } },
  { kind: "COMPATIBLE", path: "/chat/completions", header: "authorization", body: { choices: [{ finish_reason: "stop", message: { content: text } }], usage: { prompt_tokens: 50, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 5 } } } },
];

for (const entry of samples) {
  test(`${entry.kind} adapter maps native request and usage fields`, async () => {
    const result = await callAiProvider({ kind: entry.kind, timeoutSeconds: 2 }, token, model, route, prompt, async (_, path, headers, timeout, body) => {
      assert.equal(path, entry.path);
      assert.equal(timeout, 2000);
      assert.ok(headers[entry.header].endsWith(token));
      assert.ok(JSON.stringify(body).includes("Fictional notice"));
      assert.ok(JSON.stringify(body).includes("fictional-model") || entry.kind === "GEMINI");
      assert.ok(!JSON.stringify(body).includes(token));
      if (entry.kind === "OPENAI") assert.equal(body.store, false);
      if (entry.kind === "ANTHROPIC") assert.equal(body.output_config.format.type, "json_schema");
      if (entry.kind === "GEMINI") assert.deepEqual(body.generationConfig.responseJsonSchema, prompt.schema);
      if (entry.kind === "COMPATIBLE") assert.equal(body.response_format.type, "json_schema");
      return { status: 200, body: entry.body, retryAfter: false };
    });
    assert.deepEqual(result, { text, usage: { input: 50, output: 20, cached: 5, cacheWrite: 0 }, failure: null, dispatch: "RECEIVED", fallback: false });
  });
}

test("only documented native throttling with recovery indication can trigger fallback", async () => {
  const call = (kind, response) => callAiProvider({ kind, timeoutSeconds: 2 }, token, model, route, prompt, async () => response);
  for (const [status, code, native, fallback, dispatch] of [
    [429, "rate_limit_exceeded", true, true, "NOT_CHARGED"], [429, "insufficient_quota", true, false, "NOT_CHARGED"],
    [429, "rate_limit_exceeded", false, false, "UNKNOWN"], [401, "auth", true, false, "NOT_CHARGED"],
    [500, "failed", true, false, "UNKNOWN"], [302, "redirect", true, false, "UNKNOWN"],
  ]) {
    const result = await call(native ? "OPENAI" : "COMPATIBLE", { status, retryAfter: true, body: { error: { code } } });
    assert.equal(result.dispatch, dispatch);
    assert.equal(result.fallback, fallback);
  }
  const interrupted = await callAiProvider({ kind: "OPENAI", timeoutSeconds: 2 }, token, model, route, prompt, async () => {
    throw new AiTransportError("AI_PROVIDER_TIMEOUT", true);
  });
  assert.equal(interrupted.dispatch, "UNKNOWN");
  assert.equal(interrupted.fallback, false);
});

test("billing handles cache, upper-bound reservations, and absent tariffs", () => {
  const rates = { input: 2_000_000, output: 10_000_000, cached: 1_000_000, cacheWrite: 3_000_000 };
  const usage = { input: 50, output: 20, cached: 5, cacheWrite: 3 };
  assert.equal(estimateUsage(usage, rates), 298);
  assert.equal(estimateUsage(usage, { ...rates, cached: null }), null);
  assert.equal(estimateUsage({ ...usage, input: 1 }, rates), null);
  assert.equal(reserveEstimate(150, 40, rates), 850);
});

test("draft contracts reject model-owned IDs and invalid timestamps, prompts require minimization", () => {
  const input = { route: "text.translate", requestKey: randomUUID(), locale: "en", text: "Fictional input" };
  assert.equal(aiGenerateSchema.safeParse(input).success, false);
  assert.equal(aiGenerateSchema.safeParse({ ...input, sanitized: true }).success, true);
  const draft = { title: "Fictional appointment", date: "2030-01-07", time: "14:00", reminder: 1440, relatedRoles: ["school coordinator"], missingInformation: [] };
  assert.equal(aiCatalog["calendar.extract"].output.safeParse(draft).success, true);
  assert.equal(aiCatalog["calendar.extract"].output.safeParse({ ...draft, relatedId: randomUUID() }).success, false);
  assert.equal(aiCatalog["calendar.extract"].output.safeParse({ ...draft, date: "2030-02-31" }).success, false);
  assert.equal(aiCatalog["calendar.extract"].output.safeParse({ ...draft, reminder: 114 }).success, false);
  assert.equal(aiCatalog["contact.summary"].output.safeParse({ summary: "Fictional", evidence: ["SECRET_RECORD"], missingInformation: [], limitations: [] }).success, false);
  assert.equal(hasSensitiveAiText("qa@example.invalid"), true);
  assert.equal(hasSensitiveAiText("密码：示例内容"), true);
  assert.equal(hasSensitiveAiText("Discuss the plan on 2030-01-07"), false);
});

test("ciphertext is context-bound and old key versions remain readable during rotation", (context) => {
  context.mock.method(console, "warn", console.warn);
  const prior = { keys: process.env.LUMINA_AI_KEYS, version: process.env.LUMINA_AI_ACTIVE_KEY };
  try {
    process.env.LUMINA_AI_KEYS = `first:${randomBytes(32).toString("base64")},second:${randomBytes(32).toString("base64")}`;
    process.env.LUMINA_AI_ACTIVE_KEY = "first";
    const envelope = sealAiValue(token, "provider:one");
    const digest = fingerprintAiRequest(prompt);
    process.env.LUMINA_AI_ACTIVE_KEY = "second";
    assert.equal(unsealAiValue(envelope, "provider:one"), token);
    assert.throws(() => unsealAiValue(envelope, "provider:two"));
    assert.equal(fingerprintAiRequest(prompt, digest), digest);
    assert.ok(!envelope.includes(token));
  } finally {
    if (prior.keys === undefined) delete process.env.LUMINA_AI_KEYS; else process.env.LUMINA_AI_KEYS = prior.keys;
    if (prior.version === undefined) delete process.env.LUMINA_AI_ACTIVE_KEY; else process.env.LUMINA_AI_ACTIVE_KEY = prior.version;
  }
});

test("custom provider configuration requires exact and canonical approved HTTPS base", () => {
  const original = process.env.LUMINA_AI_COMPATIBLE_ENDPOINTS;
  try {
    const base = "https://models.example.invalid/v1";
    process.env.LUMINA_AI_COMPATIBLE_ENDPOINTS = base;
    assert.equal(approvedProviderBase({ kind: "COMPATIBLE", baseUrl: base }).base, base);
    for (const denied of ["http://models.example.invalid/v1", `${base}/extra`, `${base}?secret=synthetic`, "https://models.example.invalid/v2/../v1", "https://name@models.example.invalid/v1"]) {
      assert.throws(() => approvedProviderBase({ kind: "COMPATIBLE", baseUrl: denied }), AiTransportError);
    }
  } finally {
    if (original === undefined) delete process.env.LUMINA_AI_COMPATIBLE_ENDPOINTS; else process.env.LUMINA_AI_COMPATIBLE_ENDPOINTS = original;
  }
});
