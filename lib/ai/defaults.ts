import { studentGuidance } from "./student-contracts";
import type { AiRouteKey, PolicySettings, ProviderSettings, RouteSettings } from "./contracts";

// Published built-in editions are stable. Add a new edition when changing their content.
export const recommendedPromptEdition = "crm-v1" as const;

export const recommendedGuidance: Record<AiRouteKey, string> = {
  ...studentGuidance,
  "text.translate": "Translate into the requested language while preserving headings, lists, and anonymized placeholders. Keep numbers, dates, and commitments unchanged. Use natural CRM terminology and mention material ambiguities in limitations.",
  "text.rewrite": "Use concise, courteous business language in the requested language. Keep the original intent, degree of certainty, and placeholders. Remove repetition and flag unclear points without adding facts or commitments.",
  "contact.summary": "Summarize the recorded contact category and follow-up status in one short paragraph. Cite only the provided evidence keys. List missing context as unknown without inferring intent, eligibility, relationships, or next steps.",
  "communication.draft": "Draft a short subject and a courteous email in the requested language. State the purpose early and use only the supplied facts and next steps. Omit unconfirmed commitments and list questions for review separately.",
  "task.extract": "Create one draft per explicit action and merge duplicates. Start titles with a verb and keep descriptions grounded in the source. Use the supplied local date to resolve explicit relative dates. Leave unclear dates empty and list questions separately.",
  "calendar.extract": "Extract the principal appointment. Use the supplied local date and timezone, use supported reminder intervals, and leave ambiguous fields empty. List attendee roles for manual matching and flag conflicting dates or multiple appointments.",
};

export const defaultProviderSettings = {
  kind: "OPENAI", enabled: false, dataClass: "PUBLIC", timeoutSeconds: 8, concurrency: 2,
  requestsPerMinute: 10, monthlyMicros: 0,
} satisfies Partial<ProviderSettings>;

export const defaultAiPolicy = {
  enabled: false, monthlyMicros: 0, userMonthlyMicros: 0, moduleMonthlyMicros: 0, userDailyAttempts: 20,
} satisfies PolicySettings;

export const defaultAiRoute = {
  enabled: false, promptVersion: 0, builtInPrompt: recommendedPromptEdition, dataClass: "INTERNAL",
  maxInputBytes: 8000, maxOutputTokens: 1024, maxAttempts: 1, timeoutSeconds: 8, maxCostMicros: 0,
} satisfies Partial<RouteSettings>;
