import { describe, expect, it, beforeEach } from "vitest";
import { createRateLimiter, resetAllRateLimiters } from "../../src/rateLimiter.js";
import type { Request, Response } from "express";

function mockRequest(ip = "127.0.0.1"): Request {
  return {
    ip,
    headers: {},
    socket: { remoteAddress: ip },
  } as unknown as Request;
}

function mockResponse(): { res: Response; status: number; jsonBody: any; headers: Record<string, string> } {
  const headers: Record<string, string> = {};
  let status = 200;
  let jsonBody: any = null;

  const res = {
    status(code: number) {
      status = code;
      return res;
    },
    json(body: any) {
      jsonBody = body;
      return res;
    },
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = String(value);
      return res;
    },
  } as unknown as Response;

  return { res, get status() { return status; }, get jsonBody() { return jsonBody; }, headers };
}

describe("Rate Limiter unit", () => {
  beforeEach(() => {
    resetAllRateLimiters();
  });

  it("allows requests below the limit", () => {
    const limiter = createRateLimiter({
      windowMs: 5000,
      max: 3,
    });

    let nextCalls = 0;
    const next = () => { nextCalls++; };

    const req = mockRequest("10.0.0.1");
    const { res } = mockResponse();

    limiter(req, res, next);
    limiter(req, res, next);
    limiter(req, res, next);

    expect(nextCalls).toBe(3);
    expect(limiter.getHits("10.0.0.1")).toBe(3);
  });

  it("blocks requests that exceed the limit with 429 and Retry-After", () => {
    const limiter = createRateLimiter({
      windowMs: 5000,
      max: 2,
      message: "Лимит превышен",
    });

    let nextCalls = 0;
    const next = () => { nextCalls++; };

    const req = mockRequest("10.0.0.2");
    const { res: res1 } = mockResponse();
    const { res: res2 } = mockResponse();
    const mockRes3 = mockResponse();

    limiter(req, res1, next);
    limiter(req, res2, next);
    limiter(req, mockRes3.res, next);

    expect(nextCalls).toBe(2);
    expect(mockRes3.status).toBe(429);
    expect(mockRes3.jsonBody?.error).toBe("too_many_requests");
    expect(mockRes3.jsonBody?.message).toBe("Лимит превышен");
    expect(mockRes3.headers["retry-after"]).toBeDefined();
    expect(mockRes3.headers["x-ratelimit-remaining"]).toBe("0");
  });

  it("isolates different IPs", () => {
    const limiter = createRateLimiter({
      windowMs: 5000,
      max: 2,
    });

    let nextCalls = 0;
    const next = () => { nextCalls++; };

    const reqA = mockRequest("10.0.0.3");
    const reqB = mockRequest("10.0.0.4");

    limiter(reqA, mockResponse().res, next);
    limiter(reqA, mockResponse().res, next);
    expect(nextCalls).toBe(2);

    // reqB should still be allowed
    limiter(reqB, mockResponse().res, next);
    expect(nextCalls).toBe(3);
  });

  it("reset clears history", () => {
    const limiter = createRateLimiter({
      windowMs: 5000,
      max: 1,
    });

    let nextCalls = 0;
    const next = () => { nextCalls++; };

    const req = mockRequest("10.0.0.5");
    limiter(req, mockResponse().res, next);
    expect(nextCalls).toBe(1);

    limiter.reset();
    limiter(req, mockResponse().res, next);
    expect(nextCalls).toBe(2);
  });
});
