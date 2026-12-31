import { describe, expect, it } from "vitest";
import {
  evaluateHostKeyPin,
  formatHostKeyUnconfirmedError,
  normalizeHostKeySha256,
  parseHostKeyUnconfirmedError,
  sha256HexHostKey,
  verifySshHostKeySha256,
} from "../../src/sshHostKey.js";

describe("sshHostKey TOFU / pin", () => {
  const keyA = Buffer.from("host-key-blob-aaaaaaaa");
  const keyB = Buffer.from("host-key-blob-bbbbbbbb");
  const hashA = sha256HexHostKey(keyA);
  const hashB = sha256HexHostKey(keyB);

  it("sha256 is stable hex", () => {
    expect(hashA).toMatch(/^[0-9a-f]{64}$/);
    expect(hashA).toBe(sha256HexHostKey(keyA));
    expect(hashA).not.toBe(hashB);
  });

  it("empty expected pin is unconfirmed (reject before auth)", () => {
    expect(verifySshHostKeySha256(hashA, "")).toBe(false);
    expect(verifySshHostKeySha256(hashA, null)).toBe(false);
    const r = evaluateHostKeyPin(keyA, "");
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toBe("unconfirmed");
      expect(r.sha256).toBe(hashA);
    }
  });

  it("accepts matching pin", () => {
    expect(verifySshHostKeySha256(hashA, hashA)).toBe(true);
    expect(verifySshHostKeySha256(hashA, `SHA256:${hashA}`)).toBe(true);
    const r = evaluateHostKeyPin(keyA, hashA);
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.sha256).toBe(hashA);
  });

  it("rejects mismatch", () => {
    expect(verifySshHostKeySha256(hashA, hashB)).toBe(false);
    const r = evaluateHostKeyPin(keyA, hashB);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("mismatch");
  });

  it("normalize strips colons and prefix", () => {
    expect(normalizeHostKeySha256("SHA256:Ab:Cd")).toBe("abcd");
  });

  it("formats and parses unconfirmed error", () => {
    const msg = formatHostKeyUnconfirmedError(hashA);
    expect(parseHostKeyUnconfirmedError(msg)).toBe(hashA);
    expect(parseHostKeyUnconfirmedError("other")).toBeNull();
  });
});
