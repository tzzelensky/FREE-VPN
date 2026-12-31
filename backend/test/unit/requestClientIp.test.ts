import { describe, expect, it } from "vitest";
import { getRequestClientIp, normalizeClientIp } from "../../src/deviceLimitSubscription.js";

describe("getRequestClientIp", () => {
  it("uses req.ip and ignores spoofed X-Forwarded-For", () => {
    const ip = getRequestClientIp({
      ip: "203.0.113.10",
      headers: {
        "x-forwarded-for": "1.2.3.4, 5.6.7.8",
        "x-real-ip": "9.9.9.9",
      },
      socket: { remoteAddress: "10.0.0.1" },
    });
    expect(ip).toBe("203.0.113.10");
  });

  it("falls back to socket.remoteAddress when req.ip missing", () => {
    const ip = getRequestClientIp({
      headers: { "x-forwarded-for": "1.2.3.4" },
      socket: { remoteAddress: "::ffff:198.51.100.7" },
    });
    expect(ip).toBe("198.51.100.7");
  });

  it("normalizeClientIp strips ipv4-mapped prefix", () => {
    expect(normalizeClientIp("::ffff:127.0.0.1")).toBe("127.0.0.1");
  });
});
