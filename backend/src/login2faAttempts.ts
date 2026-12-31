import { getRequestClientIp } from "./deviceLimitSubscription.js";
import type { Request } from "express";

const isTestEnv = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);

/** Hard limit on wrong 2FA codes per IP+account (survives re-login / new session). */
export const LOGIN_2FA_IP_WINDOW_MS = 15 * 60_000;

export function login2faIpMax(): number {
  const fromEnv = Number(process.env.RATE_LIMIT_2FA_MAX);
  if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv;
  return isTestEnv ? 1000 : 10;
}

/** Snapshot of default max (env may override via login2faIpMax). */
export const LOGIN_2FA_IP_MAX = login2faIpMax();

type Bucket = { timestamps: number[] };
const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 10_000;

function sweepExpiredBuckets(now: number): void {
  if (buckets.size < MAX_BUCKETS) return;
  for (const [k, b] of buckets) {
    if (prune(b.timestamps, now).length === 0) buckets.delete(k);
  }
  while (buckets.size >= MAX_BUCKETS) {
    const oldest = buckets.keys().next().value;
    if (oldest === undefined) break;
    buckets.delete(oldest);
  }
}

function prune(ts: number[], now: number): number[] {
  const cutoff = now - LOGIN_2FA_IP_WINDOW_MS;
  return ts.filter((t) => t > cutoff);
}

export function twoFaAttemptKey(req: Request, username?: string): string {
  const ip = getRequestClientIp(req) || "unknown";
  const user =
    String(username ?? req.session?.pending_login_2fa?.username ?? "")
      .trim()
      .toLowerCase() || "unknown";
  return `2fa:${ip}:${user}`;
}

export function getFailed2faCount(req: Request, username?: string): number {
  const key = twoFaAttemptKey(req, username);
  const now = Date.now();
  const active = prune(buckets.get(key)?.timestamps ?? [], now);
  if (active.length === 0) buckets.delete(key);
  else buckets.set(key, { timestamps: active });
  return active.length;
}

export function is2faIpBlocked(req: Request, username?: string): boolean {
  return getFailed2faCount(req, username) >= login2faIpMax();
}

/** Record a failed verify; returns whether further attempts are allowed. */
export function recordFailed2faAttempt(
  req: Request,
  username?: string,
): { allowed: boolean; attemptsUsed: number; retryAfterSec: number } {
  const key = twoFaAttemptKey(req, username);
  const now = Date.now();
  sweepExpiredBuckets(now);
  const active = prune(buckets.get(key)?.timestamps ?? [], now);
  active.push(now);
  buckets.set(key, { timestamps: active });
  const max = login2faIpMax();
  const allowed = active.length < max;
  const oldest = active[0] ?? now;
  const retryAfterSec = Math.max(1, Math.ceil((oldest + LOGIN_2FA_IP_WINDOW_MS - now) / 1000));
  return { allowed, attemptsUsed: active.length, retryAfterSec };
}

export function clearFailed2faAttempts(req: Request, username?: string): void {
  buckets.delete(twoFaAttemptKey(req, username));
}

export function resetLogin2faAttemptLimiters(): void {
  buckets.clear();
}
