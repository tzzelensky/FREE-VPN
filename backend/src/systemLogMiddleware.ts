import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { sanitizeMetaValue } from "./systemLogRedact.js";
import {
  recordSystemLog,
  type SystemLogActorType,
  type SystemLogCategory,
  type SystemLogLevel,
} from "./systemLogsStore.js";

const SKIP_PATHS = [
  "/api/health",
  "/api/system-logs",
  "/api/qa/report",
];

function classifyCategory(reqPath: string): SystemLogCategory {
  if (reqPath.startsWith("/api/auth")) return "auth";
  if (reqPath.startsWith("/api/users") || reqPath.startsWith("/api/device-limit")) return "users";
  if (
    reqPath.startsWith("/api/subscription-shop") ||
    reqPath.startsWith("/api/promo-codes") ||
    reqPath.startsWith("/api/purchase-discounts") ||
    reqPath.startsWith("/api/referral-program") ||
    reqPath.startsWith("/api/mysub/webapp/payment") ||
    reqPath.startsWith("/api/mysub/webapp/stars")
  ) {
    return "payments";
  }
  if (reqPath.startsWith("/api/routers")) return "routers";
  if (reqPath.startsWith("/api/servers")) return "servers";
  if (
    reqPath.startsWith("/api/config-vault") ||
    reqPath.startsWith("/api/whitelist-vault") ||
    reqPath.startsWith("/api/openflux")
  ) {
    return "vault";
  }
  if (
    reqPath.startsWith("/api/telegram") ||
    reqPath.startsWith("/api/mysub") ||
    reqPath.startsWith("/api/daily-gift") ||
    reqPath.startsWith("/api/roulette-game") ||
    reqPath.startsWith("/api/webapp-banners")
  ) {
    return "bot";
  }
  if (
    reqPath.startsWith("/api/communications") ||
    reqPath.startsWith("/api/support-appeals") ||
    reqPath.startsWith("/api/test-feedback")
  ) {
    return "comms";
  }
  if (reqPath.startsWith("/api/settings")) return "settings";
  return "system";
}

function shouldSkipPath(reqPath: string): boolean {
  return SKIP_PATHS.some((prefix) => reqPath === prefix || reqPath.startsWith(`${prefix}/`));
}

function buildAction(method: string, reqPath: string): string {
  const normalized = reqPath
    .replace(/^\/api\//, "")
    .replace(/\/\d+(?=\/|$)/g, "/:id")
    .replace(/\/[0-9a-f]{12,}(?=\/|$)/gi, "/:id");
  const seg = normalized.split("/").filter(Boolean).slice(0, 3).join(".");
  return `${method.toLowerCase()}.${seg || "root"}`.slice(0, 64);
}

function extractBodySummary(req: Request): Record<string, unknown> | undefined {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) return undefined;
  const keys = Object.keys(req.body as Record<string, unknown>);
  if (keys.length === 0) return undefined;
  return {
    body_keys: keys.slice(0, 25),
    ...(keys.length > 25 ? { body_keys_more: keys.length - 25 } : {}),
  };
}

export function systemLogMiddleware(req: Request, res: Response, next: NextFunction): void {
  const reqPath = (req.originalUrl || req.path || "").split("?")[0] || "/";
  if (!reqPath.startsWith("/api/") || shouldSkipPath(reqPath)) {
    next();
    return;
  }

  const incomingReqId = typeof req.headers["x-request-id"] === "string" ? req.headers["x-request-id"].trim() : "";
  const requestId = incomingReqId && incomingReqId.length <= 64 ? incomingReqId : randomUUID().slice(0, 12);
  res.setHeader("X-Request-Id", requestId);

  const startedAt = Date.now();
  res.on("finish", () => {
    const method = String(req.method || "GET").toUpperCase();
    const status = res.statusCode || 200;
    const isMutation = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
    const isError = status >= 400;
    if (!isMutation && !isError) return;

    const durationMs = Math.max(0, Date.now() - startedAt);
    const level: SystemLogLevel = status >= 500 ? "error" : status >= 400 ? "warn" : "info";
    const category = classifyCategory(reqPath);
    const isAdmin = Boolean(req.session?.user?.ok);
    const actorType: SystemLogActorType = isAdmin ? "admin" : "anonymous";
    const queryObj = req.query && typeof req.query === "object" && Object.keys(req.query).length > 0 ? sanitizeMetaValue(req.query) : undefined;
    const bodySummary = isMutation ? extractBodySummary(req) : undefined;

    recordSystemLog({
      level,
      category,
      source: "api",
      action: buildAction(method, reqPath),
      actorType,
      actorId: isAdmin ? "admin" : null,
      method,
      path: reqPath,
      statusCode: status,
      durationMs,
      ip: req.ip || null,
      requestId,
      message: `${method} ${reqPath} → ${status} (${durationMs} мс)`,
      meta: {
        ...(queryObj ? { query: queryObj } : {}),
        ...(bodySummary ?? {}),
        user_agent: typeof req.headers["user-agent"] === "string" ? req.headers["user-agent"].slice(0, 160) : undefined,
      },
    });
  });

  next();
}
