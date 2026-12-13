import { z } from "zod";
import { permissionChange, studentCatalog, studentRequests, studentRoutes, type StudentContext } from "./student-contracts";
import type { Capability } from "../capabilities";
import { calendarReminders } from "../calendar-workspace";
import { recommendedPromptEdition } from "./defaults";

export const aiRouteKeys = [
  "text.translate", "text.rewrite", "contact.summary", "communication.draft", "task.extract", "calendar.extract", ...studentRoutes,
] as const;
export const aiRouteKeySchema = z.enum(aiRouteKeys);
export type AiRouteKey = z.infer<typeof aiRouteKeySchema>;
export const dataClasses = ["PUBLIC", "INTERNAL", "STUDENT"] as const;
export const providerKinds = ["OPENAI", "ANTHROPIC", "GEMINI", "COMPATIBLE"] as const;
export const decisionSchema = z.enum(["ACCEPTED", "EDITED", "REJECTED"]);
export type AiDecision = z.infer<typeof decisionSchema>;

const note = z.string().trim().min(1).max(300);
const notes = z.array(note).max(6);
const draftText = z.string().trim().min(1).max(4000);
const title = z.string().trim().min(1).max(160);
const resultText = z.strictObject({ text: draftText, limitations: notes });
const date = z.iso.date().nullable();

export const aiCatalog = {
  ...studentCatalog,
  "text.translate": {
    module: "TEXT", capability: null,
    instruction: "Translate into the requested language. Preserve meaning, formatting where possible, and anonymized placeholders.",
    output: resultText,
  },
  "text.rewrite": {
    module: "TEXT", capability: null,
    instruction: "Rewrite in the requested language using concise professional wording. Preserve facts and anonymized placeholders.",
    output: resultText,
  },
  "contact.summary": {
    module: "CONTACTS", capability: null,
    instruction: "Summarize only the provided contact fields. Reference only the supplied evidence keys. State what the limited snapshot does not establish.",
    output: z.strictObject({ summary: draftText, evidence: z.array(z.enum(["CONTACT_TYPE", "CONTACT_STATUS"])).min(1).max(2), missingInformation: notes, limitations: notes }),
  },
  "communication.draft": {
    module: "COMMUNICATIONS", capability: "messages.manage",
    instruction: "Draft a professional email from these points. Preserve placeholders and omit or flag unconfirmed content, recipients, dates and commitments.",
    output: z.strictObject({ subject: title, body: draftText, missingInformation: notes }),
  },
  "task.extract": {
    module: "TASKS", capability: "tasks.manage",
    instruction: "Extract independent task drafts with a short title and description. Use the provided local date for explicit relative dates. Use null when no due date is clear. Return empty tasks when there is no action.",
    output: z.strictObject({ tasks: z.array(z.strictObject({ title, description: z.string().trim().max(1000), dueOn: date })).max(6), missingInformation: notes }),
  },
  "calendar.extract": {
    module: "CALENDAR", capability: "calendar.manage",
    instruction: "Extract one appointment. Use the provided local date and timezone. Return a null date, time or reminder when unspecified or ambiguous. Related roles are short unresolved descriptions only. Never supply record IDs, addresses, names or invitees.",
    output: z.strictObject({ title, date, time: z.iso.time({ precision: -1 }).nullable(),
      reminder: z.number().int().refine((value) => calendarReminders.some((option) => option === value)).nullable(),
      relatedRoles: notes, missingInformation: notes }),
  },
} satisfies Record<AiRouteKey, { module: string; capability: Capability | null; instruction: string; output: z.ZodType }>;

export type AiOutputs = { [K in AiRouteKey]: z.infer<(typeof aiCatalog)[K]["output"]> };

const generationFields = { requestKey: z.uuid(), locale: z.enum(["en", "zh"]) };
const textFields = { ...generationFields, text: z.string().trim().min(1).max(3000), sanitized: z.literal(true) };
export const aiGenerateSchema = z.discriminatedUnion("route", [
  ...studentRequests,
  z.strictObject({ route: z.literal("text.translate"), ...textFields }),
  z.strictObject({ route: z.literal("text.rewrite"), ...textFields }),
  z.strictObject({ route: z.literal("contact.summary"), ...generationFields, contactId: z.uuid() }),
  z.strictObject({ route: z.literal("communication.draft"), ...textFields }),
  z.strictObject({ route: z.literal("task.extract"), ...textFields }),
  z.strictObject({ route: z.literal("calendar.extract"), ...textFields }),
]);
export type AiGenerate = z.infer<typeof aiGenerateSchema>;

const usdMicros = z.number().int().min(0).max(1_000_000_000_000);
const name = z.string().trim().min(1).max(100);
const seconds = z.number().int().min(2).max(12);
export const providerSettings = z.strictObject({
  name, kind: z.enum(providerKinds), baseUrl: z.string().trim().max(300), enabled: z.boolean(),
  dataClass: z.enum(dataClasses), policyReference: z.string().trim().max(300),
  timeoutSeconds: seconds, concurrency: z.number().int().min(1).max(20),
  requestsPerMinute: z.number().int().min(1).max(300), monthlyMicros: usdMicros,
}).superRefine((value, ctx) => {
  if ((value.kind === "COMPATIBLE") !== Boolean(value.baseUrl)) ctx.addIssue({ code: "custom", path: ["baseUrl"], message: "AI_ENDPOINT_INVALID" });
  if (value.enabled && !value.policyReference) ctx.addIssue({ code: "custom", path: ["policyReference"], message: "AI_PROVIDER_POLICY_REQUIRED" });
});
export type ProviderSettings = z.infer<typeof providerSettings>;

export const modelSettings = z.strictObject({
  name, enabled: z.boolean(), outputMode: z.enum(["NATIVE_JSON", "PROMPT_JSON", "TEXT"]),
  vision: z.boolean().default(false), supportsTemperature: z.boolean().default(false),
  contextWindow: z.number().int().min(256).max(2_000_000), maxOutput: z.number().int().min(64).max(500_000),
  rateCard: z.strictObject({ input: usdMicros, output: usdMicros, cached: usdMicros.nullable(), cacheWrite: usdMicros.nullable(), effectiveOn: z.iso.date() }),
});
export type ModelSettings = z.infer<typeof modelSettings>;
export type AiRateCard = ModelSettings["rateCard"];

export const routeSettings = z.strictObject({
  enabled: z.boolean(), primaryModel: z.uuid(), fallbackModels: z.array(z.uuid()).max(2),
  promptVersion: z.number().int().min(0), builtInPrompt: z.literal(recommendedPromptEdition).optional(),
  dataClass: z.enum(dataClasses), maxInputBytes: z.number().int().min(500).max(12_000),
  maxOutputTokens: z.number().int().min(64).max(2048), maxAttempts: z.number().int().min(1).max(3),
  timeoutSeconds: seconds, maxCostMicros: usdMicros, temperature: z.number().min(0).max(1).nullable(),
}).refine(({ primaryModel, fallbackModels }) => new Set([primaryModel, ...fallbackModels]).size === 1 + fallbackModels.length)
  .refine(({ promptVersion, builtInPrompt }) => !builtInPrompt || promptVersion === 0, { path: ["promptVersion"] });
export type RouteSettings = z.infer<typeof routeSettings>;

export const policySettings = z.strictObject({
  enabled: z.boolean(), monthlyMicros: usdMicros, userMonthlyMicros: usdMicros, moduleMonthlyMicros: usdMicros,
  userDailyAttempts: z.number().int().min(1).max(500),
});
export type PolicySettings = z.infer<typeof policySettings>;

const version = z.number().int().min(0);
export const aiAdminCommand = z.discriminatedUnion("kind", [
  permissionChange,
  z.strictObject({ kind: z.literal("policy"), version, settings: policySettings }),
  z.strictObject({ kind: z.literal("provider"), id: z.uuid(), version, settings: providerSettings,
    apiKey: z.string().min(1).max(500).regex(/^[\x21-\x7e]+$/).optional() }),
  z.strictObject({ kind: z.literal("discover"), id: z.uuid() }),
  z.strictObject({ kind: z.literal("model"), id: z.uuid(), providerId: z.uuid(),
    modelKey: z.string().trim().min(1).max(200).regex(/^[\w./:-]+$/), version, settings: modelSettings }),
  z.strictObject({ kind: z.literal("prompt"), route: aiRouteKeySchema, version,
    guidance: z.string().trim().min(1).max(2000) }),
  z.strictObject({ kind: z.literal("route"), route: aiRouteKeySchema, version, settings: routeSettings }),
  z.strictObject({ kind: z.literal("reconcile"), attemptId: z.uuid(), confirmedMicros: usdMicros }),
]);
export type AiAdminCommand = z.infer<typeof aiAdminCommand>;

export type Versioned<T> = { settings: T; version: number };
export type AiProvider = Versioned<ProviderSettings> & { id: string; health: "AVAILABLE" | "FAILED" | null; checked_at: string | null; configured: boolean };
export type AiModel = Versioned<ModelSettings> & { id: string; provider_id: string; model_key: string };
export type AiRoute = Versioned<RouteSettings> & { route_key: AiRouteKey };
export type AiPrompt = { route_key: AiRouteKey; version: number; guidance: string };
export type AiActivity = {
  id: string; provider_id: string; model_key: string; attempt_number: number; state: string; cost_micros: number | null;
  reserved_micros: number; usage: { input: number; output: number; cached: number; cacheWrite: number } | null;
  elapsed_ms: number | null; failure: string | null; started_at: string; actor_id: string | null; route_key: AiRouteKey;
  route_version: number; prompt_version: number; module: string; run_state: string; decision: AiDecision | null;
};
export type AiAdminOverview = {
  policy: Versioned<PolicySettings> | null; providers: AiProvider[]; models: AiModel[]; routes: AiRoute[]; prompts: AiPrompt[];
  totals: { estimatedMicros: number; confirmedMicros: number; heldMicros: number; unknownCount: number; attemptCount: number };
  activity: AiActivity[];
  audit: Array<{ id: string; entity: string; entity_key: string; version: number; action: string; actor_id: string | null; created_at: string }>;
  runtimeReady: boolean;
};

export type AiRunState = "PENDING" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELLED";
export type AiDraft = { [K in AiRouteKey]: {
  requestKey: string; route: K; state: AiRunState; decision: AiDecision | null; failure: string | null;
  student?: StudentContext;
  output: AiOutputs[K] | null; contactId: string | null; expiresAt: string; createdAt: string; costUnknown: boolean;
} }[AiRouteKey];
