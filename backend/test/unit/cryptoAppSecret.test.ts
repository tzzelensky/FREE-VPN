import { afterEach, describe, expect, it } from "vitest";
import { assertAppSecretConfigured } from "../../src/crypto.js";

describe("assertAppSecretConfigured", () => {
  const prev = { ...process.env };

  afterEach(() => {
    process.env.APP_SECRET = prev.APP_SECRET;
    process.env.NODE_ENV = prev.NODE_ENV;
  });

  it("accepts strong secret", () => {
    process.env.NODE_ENV = "production";
    process.env.APP_SECRET = "a-strong-production-secret-value";
    expect(assertAppSecretConfigured()).toBe("a-strong-production-secret-value");
  });

  it("throws on default secret in production", () => {
    process.env.NODE_ENV = "production";
    process.env.APP_SECRET = "change-me-in-production-32chars!!";
    expect(() => assertAppSecretConfigured()).toThrow(/APP_SECRET/);
  });
});
