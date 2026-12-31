import { describe, expect, it } from "vitest";
import {
  hashAdminPasswordSync,
  timingSafeStringEqual,
  verifyAdminPassword,
} from "../../src/adminCredentials.js";

describe("adminCredentials", () => {
  it("hashes and verifies password", async () => {
    const hash = hashAdminPasswordSync("correct-horse-battery");
    expect(hash.startsWith("$2")).toBe(true);
    expect(await verifyAdminPassword("correct-horse-battery", hash)).toBe(true);
    expect(await verifyAdminPassword("wrong", hash)).toBe(false);
  });

  it("timingSafeStringEqual", () => {
    expect(timingSafeStringEqual("abc", "abc")).toBe(true);
    expect(timingSafeStringEqual("abc", "abd")).toBe(false);
    expect(timingSafeStringEqual("ab", "abc")).toBe(false);
  });
});
