import { poolQuery } from "./db/pools";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function loadTurnstileEnabled() {
  const workspaceId = process.env.CRM_WORKSPACE_ID?.trim();
  if (!workspaceId || !uuidPattern.test(workspaceId)) {
    throw new Error("CAPTCHA_WORKSPACE_NOT_CONFIGURED");
  }
  const result = await poolQuery<{ turnstile_enabled: boolean }>(
    "system",
    `select turnstile_enabled
     from public.workspaces
     where id = $1
     limit 1`,
    [workspaceId],
  );
  const value = result.rows[0]?.turnstile_enabled;
  if (typeof value !== "boolean") throw new Error("CAPTCHA_WORKSPACE_NOT_FOUND");
  return value;
}

export type CaptchaProviderConfiguration =
  | { status: "ready"; turnstileEnabled: boolean; turnstileSiteKey: string | null }
  | { status: "unavailable"; code: "CAPTCHA_CONFIGURATION_UNAVAILABLE" };

export async function loadCaptchaProviderConfiguration(
  loader: () => Promise<boolean> = loadTurnstileEnabled,
): Promise<CaptchaProviderConfiguration> {
  try {
    const turnstileEnabled = await loader();
    // The Web container receives this public key at startup. An environment
    // lookup through the runtime object stays out of NEXT_PUBLIC build defines.
    const environment = process.env;
    const turnstileSiteKey = turnstileEnabled
      ? environment.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || null
      : null;
    return { status: "ready", turnstileEnabled, turnstileSiteKey };
  } catch {
    return { status: "unavailable", code: "CAPTCHA_CONFIGURATION_UNAVAILABLE" };
  }
}
