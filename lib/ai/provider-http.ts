import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import type { ProviderSettings } from "./contracts";

const officialBase = {
  OPENAI: "https://api.openai.com/v1",
  ANTHROPIC: "https://api.anthropic.com/v1",
  GEMINI: "https://generativelanguage.googleapis.com/v1beta",
} as const;

const nonPublic = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 3],
] as const) nonPublic.addSubnet(network, prefix, "ipv4");

const permittedLocal = new BlockList();
for (const [network, prefix] of [["10.0.0.0", 8], ["127.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16]] as const) {
  permittedLocal.addSubnet(network, prefix, "ipv4");
}

export class AiTransportError extends Error {
  constructor(public readonly code: string, public readonly mayHaveDispatched: boolean) { super(code); }
}

function canonicalBase(base: string) {
  try {
    const url = new URL(base);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash ||
      !/^[\w.-]+$/.test(url.hostname) || !/^\/(?:[A-Za-z0-9_-]+\/?)*$/.test(url.pathname)) throw new Error();
    const normalized = url.href.replace(/\/$/, "");
    if (normalized !== base.replace(/\/$/, "")) throw new Error();
    return normalized;
  } catch {
    throw new AiTransportError("AI_ENDPOINT_INVALID", false);
  }
}

export function approvedProviderBase(provider: Pick<ProviderSettings, "kind" | "baseUrl">) {
  if (provider.kind !== "COMPATIBLE") return { base: officialBase[provider.kind], pinnedLocal: undefined };
  const base = canonicalBase(provider.baseUrl);
  const local = (process.env.LUMINA_AI_LOCAL_ENDPOINTS ?? "").split(",").map((value) => value.trim().split("="));
  const pinnedLocal = local.find(([approved]) => approved === base)?.[1];
  if (pinnedLocal) {
    if (isIP(pinnedLocal) !== 4 || !permittedLocal.check(pinnedLocal, "ipv4")) throw new AiTransportError("AI_ENDPOINT_DENIED", false);
    return { base, pinnedLocal };
  }
  const approved = (process.env.LUMINA_AI_COMPATIBLE_ENDPOINTS ?? "").split(",").map((value) => value.trim());
  if (!approved.includes(base)) throw new AiTransportError("AI_ENDPOINT_DENIED", false);
  return { base, pinnedLocal: undefined };
}

async function resolveAddress(host: string, pinnedLocal: string | undefined, milliseconds: number) {
  if (pinnedLocal) {
    if (isIP(host) && host !== pinnedLocal) throw new AiTransportError("AI_ENDPOINT_DENIED", false);
    return pinnedLocal;
  }
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const answers = await Promise.race([
      lookup(host, { family: 4, all: true }),
      new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error()), milliseconds); }),
    ]);
    if (!answers.length || answers.some(({ address }) => nonPublic.check(address, "ipv4"))) {
      throw new AiTransportError("AI_ENDPOINT_DENIED", false);
    }
    return answers[0].address;
  } catch (error) {
    if (error instanceof AiTransportError) throw error;
    throw new AiTransportError("AI_ENDPOINT_UNAVAILABLE", false);
  } finally {
    clearTimeout(timeout);
  }
}

type ProviderResponse = { status: number; body: unknown; retryAfter: boolean };

export async function providerHttp(provider: ProviderSettings, path: string, headers: Record<string, string>,
  timeoutMs: number, body?: unknown): Promise<ProviderResponse> {
  const { base, pinnedLocal } = approvedProviderBase(provider);
  const url = new URL(base + path);
  const startedAt = performance.now();
  const address = await resolveAddress(url.hostname, pinnedLocal, timeoutMs);
  const remaining = Math.max(1, timeoutMs - (performance.now() - startedAt));
  const bytes = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    let tlsEstablished = false;
    const req = request(url, {
      method: bytes === undefined ? "GET" : "POST", agent: false, family: 4, rejectUnauthorized: true,
      lookup: (_hostname, _options, callback) => callback(null, address, 4),
      headers: { accept: "application/json", ...headers,
        ...(bytes === undefined ? {} : { "content-type": "application/json", "content-length": String(Buffer.byteLength(bytes)) }) },
    }, (response) => {
      const chunks: Buffer[] = [];
      let length = 0;
      response.on("data", (chunk: Buffer) => {
        length += chunk.length;
        if (length > 256 * 1024) {
          req.destroy(new AiTransportError("AI_RESPONSE_TOO_LARGE", true));
          return;
        }
        chunks.push(chunk);
      });
      response.on("error", () => reject(new AiTransportError("AI_PROVIDER_TRANSPORT", true)));
      response.once("end", () => {
        let parsed: unknown = null;
        try { parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { /* Status remains usable. */ }
        resolve({ status: response.statusCode ?? 0, body: parsed, retryAfter: Boolean(response.headers["retry-after"]) });
      });
    });
    const timer = setTimeout(() => req.destroy(new AiTransportError("AI_PROVIDER_TIMEOUT", tlsEstablished)), remaining);
    req.once("socket", (socket) => socket.once("secureConnect", () => { tlsEstablished = true; }));
    req.once("error", (error) => reject(error instanceof AiTransportError ? error : new AiTransportError("AI_PROVIDER_TRANSPORT", tlsEstablished)));
    req.once("close", () => clearTimeout(timer));
    req.end(bytes);
  });
}
