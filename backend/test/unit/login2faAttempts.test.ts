import { beforeEach, describe, expect, it } from "vitest";
import {
  clearFailed2faAttempts,
  is2faIpBlocked,
  login2faIpMax,
  recordFailed2faAttempt,
  resetLogin2faAttemptLimiters,
} from "../../src/login2faAttempts.js";
import type { Request } from "express";

function fakeReq(ip: string, user: string): Request {
  return {
    ip,
    session: { pending_login_2fa: { username: user, code: "000000", expires_at: Date.now() + 60_000, attempts_left: 5 } },
  } as unknown as Request;
}

describe("login2faAttempts IP lockout", () => {
  beforeEach(() => {
    resetLogin2faAttemptLimiters();
    process.env.RATE_LIMIT_2FA_MAX = "5";
  });

  it("blocks after max failures without resetting on new session object", () => {
    const max = login2faIpMax();
    expect(max).toBe(5);
    for (let i = 0; i < max; i++) {
      const r = recordFailed2faAttempt(fakeReq("203.0.113.9", "admin"));
      if (i < max - 1) expect(r.allowed).toBe(true);
    }
    expect(is2faIpBlocked(fakeReq("203.0.113.9", "admin"))).toBe(true);
    // fresh session object, same IP+user — still blocked
    expect(is2faIpBlocked(fakeReq("203.0.113.9", "admin"))).toBe(true);
    clearFailed2faAttempts(fakeReq("203.0.113.9", "admin"));
    expect(is2faIpBlocked(fakeReq("203.0.113.9", "admin"))).toBe(false);
  });
});
