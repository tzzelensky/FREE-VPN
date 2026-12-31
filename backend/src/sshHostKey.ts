import crypto from "node:crypto";

/** SHA-256 of an SSH host public key blob → lowercase hex (no colons). */
export function sha256HexHostKey(key: Buffer): string {
  return crypto.createHash("sha256").update(key).digest("hex");
}

export function normalizeHostKeySha256(raw: string | undefined | null): string {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/^sha256:/i, "")
    .replace(/:/g, "");
}

/**
 * Compare observed host key to an expected pin.
 * Empty expected → false (caller must use evaluateHostKeyPin for TOFU pending).
 */
export function verifySshHostKeySha256(
  observedHex: string,
  expectedHex: string | undefined | null,
): boolean {
  const observed = normalizeHostKeySha256(observedHex);
  const expected = normalizeHostKeySha256(expectedHex);
  if (!observed || observed.length !== 64) return false;
  if (!expected) return false;
  return observed === expected;
}

export type HostKeyVerifyResult =
  | { ok: true; sha256: string }
  | { ok: false; sha256: string; reason: "mismatch" | "invalid" | "unconfirmed" };

/**
 * Pin check for SSH host keys.
 * - expected empty → { ok: false, reason: "unconfirmed" } — reject before auth; stash pending in caller
 * - expected set → require exact match
 */
export function evaluateHostKeyPin(
  key: Buffer,
  expectedHex: string | undefined | null,
): HostKeyVerifyResult {
  const sha256 = sha256HexHostKey(key);
  if (!sha256 || sha256.length !== 64) {
    return { ok: false, sha256, reason: "invalid" };
  }
  const expected = normalizeHostKeySha256(expectedHex);
  if (!expected) {
    return { ok: false, sha256, reason: "unconfirmed" };
  }
  if (sha256 !== expected) {
    return { ok: false, sha256, reason: "mismatch" };
  }
  return { ok: true, sha256 };
}

export const HOST_KEY_UNCONFIRMED_PREFIX = "host_key_unconfirmed:";

export function formatHostKeyUnconfirmedError(sha256: string): string {
  const sha = normalizeHostKeySha256(sha256);
  return `${HOST_KEY_UNCONFIRMED_PREFIX}${sha}`;
}

export function parseHostKeyUnconfirmedError(message: string): string | null {
  const m = String(message ?? "");
  if (!m.startsWith(HOST_KEY_UNCONFIRMED_PREFIX)) return null;
  const sha = normalizeHostKeySha256(m.slice(HOST_KEY_UNCONFIRMED_PREFIX.length));
  return sha.length === 64 ? sha : null;
}
