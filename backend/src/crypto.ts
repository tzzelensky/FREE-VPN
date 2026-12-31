import crypto from "node:crypto";

const ALGO = "aes-256-gcm";
const IV_LEN = 12;
const WEAK_APP_SECRETS = new Set([
  "",
  "change-me-in-production-32chars!!",
  "change-me-in-production",
]);

function isTestRuntime(): boolean {
  return process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);
}

/**
 * Resolves APP_SECRET. Production refuses weak/missing secrets (same idea as SESSION_SECRET).
 * Tests may rely on setup-env.ts setting APP_SECRET.
 */
export function assertAppSecretConfigured(): string {
  const raw = String(process.env.APP_SECRET ?? "").trim();
  const weak = WEAK_APP_SECRETS.has(raw);
  if (weak && process.env.NODE_ENV === "production") {
    throw new Error("APP_SECRET must be set to a strong non-default value in production");
  }
  if (weak && isTestRuntime()) {
    const fallback = "test-app-secret-for-api-suite";
    process.env.APP_SECRET = fallback;
    return fallback;
  }
  if (weak) {
    throw new Error(
      "APP_SECRET is missing or uses the insecure default. Set a strong APP_SECRET in .env (changing it invalidates stored SSH password ciphertexts).",
    );
  }
  return raw;
}

function getKey(): Buffer {
  const secret = assertAppSecretConfigured();
  return crypto.createHash("sha256").update(secret).digest();
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv(ALGO, getKey(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64");
}

export function decryptSecret(payload: string): string {
  const buf = Buffer.from(payload, "base64");
  const iv = buf.subarray(0, IV_LEN);
  const tag = buf.subarray(IV_LEN, IV_LEN + 16);
  const data = buf.subarray(IV_LEN + 16);
  const decipher = crypto.createDecipheriv(ALGO, getKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}
