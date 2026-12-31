import { describe, expect, it } from "vitest";
import { redactExternalText, redactText, sanitizeMetaValue, serializeSafeMeta } from "../../src/systemLogRedact.js";

describe("systemLogRedact", () => {
  it("redacts sensitive object keys and token patterns", () => {
    const clean = sanitizeMetaValue({
      username: "admin",
      password: "secret-password",
      Authorization: "Bearer super_secret_token_123456",
      nested: {
        apiKey: "dummy-test-api-key",
        initData: "query_id=123",
        safeField: "ok",
      },
      note: "token=123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890",
    }) as Record<string, unknown>;

    expect(clean.username).toBe("admin");
    expect(clean.password).toBe("[REDACTED]");
    expect(clean.Authorization).toBe("[REDACTED]");
    expect((clean.nested as Record<string, unknown>).apiKey).toBe("[REDACTED]");
    expect((clean.nested as Record<string, unknown>).initData).toBe("[REDACTED]");
    expect((clean.nested as Record<string, unknown>).safeField).toBe("ok");
    expect(clean.note).toBe("token=[TG_TOKEN_REDACTED]");
  });

  it("omits base64 data URLs and truncates long strings", () => {
    const dataUrl = `data:image/png;base64,${"A".repeat(400)}`;
    expect(redactText(dataUrl)).toContain("[data-url omitted, mime=image/png");
    expect(redactText("x".repeat(600), 100).length).toBeLessThanOrEqual(101);
  });

  it("caps serialized meta size", () => {
    const huge = { items: Array.from({ length: 30 }, (_, i) => ({ idx: i, text: "a".repeat(480) })) };
    const serialized = serializeSafeMeta(huge);
    expect(serialized).toBeTruthy();
    const parsed = JSON.parse(serialized!) as Record<string, unknown>;
    expect(parsed._truncated).toBe(true);
  });
});

it("removes identifiers before sending messages to external AI", () => {
  const values = ["https://panel.example/sub/test", "test@example.org", "@demo_client", "192.0.2.7",
    "123456789", "+1 202 555 0100", "11111111-2222-4333-8444-555555555555"];
  const clean = redactExternalText("help " + values.join(" | "));
  expect(clean).toContain("help");
  for (const value of values) expect(clean).not.toContain(value);
});
