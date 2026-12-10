import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

function keyring() {
  const keys = new Map<string, Buffer>();
  for (const entry of (process.env.LUMINA_AI_KEYS ?? "").split(",")) {
    const match = /^([A-Za-z0-9_-]{1,24}):([A-Za-z0-9+/]{43}=)$/.exec(entry.trim());
    if (match) keys.set(match[1], Buffer.from(match[2], "base64"));
  }
  return { keys, active: process.env.LUMINA_AI_ACTIVE_KEY ?? "" };
}

export function aiKeysReady() {
  const { keys, active } = keyring();
  return keys.has(active);
}

function aiKey(id?: string) {
  const { keys, active } = keyring();
  const version = id ?? active;
  const key = keys.get(version);
  if (!key) throw new Error("AI_CRYPTO_KEY_UNAVAILABLE");
  return { version, key };
}

export function sealAiValue(text: string, binding: string) {
  const { version, key } = aiKey();
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(binding));
  const ciphertext = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return [version, nonce.toString("base64url"), cipher.getAuthTag().toString("base64url"), ciphertext.toString("base64url")].join(".");
}

export function unsealAiValue(envelope: string, binding: string) {
  const [version, nonce, tag, ciphertext, ...extra] = envelope.split(".");
  if (!version || !nonce || !tag || !ciphertext || extra.length) throw new Error("AI_ENVELOPE_INVALID");
  const { key } = aiKey(version);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(nonce, "base64url"));
  decipher.setAAD(Buffer.from(binding));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ciphertext, "base64url")), decipher.final()]).toString("utf8");
}

export function fingerprintAiRequest(value: unknown, prior?: string) {
  const { version, key } = aiKey(prior?.split(".")[0]);
  return `${version}.${createHmac("sha256", key).update("ai-request\0").update(JSON.stringify(value)).digest("base64url")}`;
}
