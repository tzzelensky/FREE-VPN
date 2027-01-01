import { mountManagedPanel } from "./managedPanel.js";
import express, { type Express } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import session from "express-session";
import sessionFileStore from "session-file-store";
import helmet from "helmet";
import { randomBytes } from "node:crypto";
import { gzip } from "node:zlib";
import fs from "node:fs";
import { assertAppSecretConfigured } from "./crypto.js";
import { SESSION_COOKIE_NAME } from "./sessionCookie.js";
import { migrateAdminPasswordToHash, timingSafeStringEqual } from "./adminCredentials.js";
import { createRateLimiter } from "./rateLimiter.js";
import authRouter from "./routes/auth.js";
import serversRouter from "./routes/servers.js";
import routersRouter from "./routes/routers.js";
import usersRouter from "./routes/users.js";
import communicationsRouter from "./routes/communications.js";
import subscriptionShopRouter from "./routes/subscriptionShop.js";
import referralProgramRouter from "./routes/referralProgram.js";
import promoCodesRouter from "./routes/promoCodes.js";
import purchaseDiscountsRouter from "./routes/purchaseDiscounts.js";
import configVaultRouter from "./routes/configVault.js";
import cascadeServersRouter from "./routes/cascadeServers.js";
import botHunterRouter from "./routes/botHunter.js";
import whitelistVaultRouter from "./routes/whitelistVault.js";
import rouletteGameRouter from "./routes/rouletteGame.js";
import supportAppealsRouter from "./routes/supportAppeals.js";
import mySubRouter from "./routes/mySub.js";
import subscriptionRouter from "./routes/subscription.js";
import deviceLimitRouter from "./routes/deviceLimit.js";
import testFeedbackRouter from "./routes/testFeedback.js";
import dailyGiftRouter from "./routes/dailyGift.js";
import webappBannersRouter from "./routes/webappBanners.js";
import openfluxRouter from "./routes/openflux.js";
import telegramRouter from "./routes/telegram.js";
import { buildSubscriptionDecoyHtml } from "./subscriptionLanding.js";
import { getPanelSettings } from "./panelSettings.js";
import { normalizePanelWebAppAccent } from "./panelSettingsTypes.js";
import settingsRouter from "./routes/settings.js";
import systemLogsRouter from "./routes/systemLogs.js";
import statisticsRouter from "./routes/statistics.js";
import panelUpdatesRouter from "./routes/panelUpdates.js";
import panelHttpsRouter from "./routes/panelHttps.js";
import { isTelegramWebhookEnabled } from "./telegram/env.js";
import { requireAuth } from "./middleware/requireAuth.js";
import { dataDir, storageMode } from "./documentStorage.js";
import { workerRegistry } from "./workerRegistry.js";
import { getServerLoadSnapshot, serverLoadMiddleware } from "./serverLoadMetrics.js";
import { systemLogMiddleware } from "./systemLogMiddleware.js";
import { recordSystemLog } from "./systemLogsStore.js";
import { checkPanelRknStatus } from "./rknCheckService.js";
import {
  getSystemAvailabilitySnapshot,
  sendTestAvailabilityAlert,
  triggerManualAvailabilityCheck,
} from "./systemAvailabilityMonitor.js";
import { testHooksEnabled } from "./testHooks.js";
import testHooksRouter from "./routes/testHooks.js";
import path from "node:path";

/** Статический Allure-отчёт автотестов (публикует tests/run.sh). */
function qaReportDir(): string {
  return process.env.QA_REPORT_DIR || path.join(path.dirname(dataDir()), "qa-report");
}

export type CreateAppOptions = {
  /** Override frontend origin(s) for CORS. */
  frontendOrigin?: string;
};

function expandFrontendOrigins(origin: string, isProd: boolean): string[] {
  const o = String(origin ?? "")
    .trim()
    .replace(/\/$/, "");
  if (!o) return [];
  const out = new Set<string>([o]);
  if (!isProd) {
    if (o.startsWith("https://")) out.add(`http://${o.slice("https://".length)}`);
    if (o.startsWith("http://")) out.add(`https://${o.slice("http://".length)}`);
  }
  return [...out];
}

/**
 * Build the Express app without listen() and without background loops.
 * Callers must init DB/stores before createApp (or rely on index.ts bootstrap).
 */
export function createApp(options: CreateAppOptions = {}): Express {
  // Fail fast on weak APP_SECRET in production; migrate plaintext admin password → hash.
  assertAppSecretConfigured();
  migrateAdminPasswordToHash();

  const app = express();
  const isProd = (process.env.NODE_ENV ?? "").trim().toLowerCase() === "production";
  const isTestEnv = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);
  const FRONTEND_ORIGIN = options.frontendOrigin ?? process.env.FRONTEND_ORIGIN ?? "http://localhost:5173";
  const FRONTEND_ORIGINS = new Set([
    ...expandFrontendOrigins(FRONTEND_ORIGIN, isProd),
    ...(isProd ? [] : ["http://localhost:5173", "http://127.0.0.1:5173"]),
  ]);

  const cookieSecureEnv = (process.env.COOKIE_SECURE ?? "").trim().toLowerCase();
  const cookieSecure: boolean | "auto" =
    cookieSecureEnv === "1" || cookieSecureEnv === "true" || cookieSecureEnv === "yes"
      ? true
      : cookieSecureEnv === "0" || cookieSecureEnv === "false" || cookieSecureEnv === "no"
        ? false
        : "auto";

  app.set("trust proxy", process.env.FREE_VPN_RUNTIME ? false : 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        reportOnly: false,
        directives: {
          "default-src": ["'self'"],
          "script-src": ["'self'", "'unsafe-inline'", "https://telegram.org"],
          "script-src-attr": ["'none'"],
          "object-src": ["'none'"],
          "style-src": ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
          "img-src": ["'self'", "data:", "blob:", "https:"],
          "connect-src": ["'self'", "https:", "wss:"],
          "font-src": ["'self'", "data:", "https://fonts.gstatic.com"],
          "frame-ancestors": ["'self'", "https://web.telegram.org", "https://*.telegram.org"],
          "base-uri": ["'self'"],
          "form-action": ["'self'"],
          "upgrade-insecure-requests": null,
        },
      },
      frameguard: false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  app.use(
    cors({
      origin(origin, cb) {
        if (!origin || FRONTEND_ORIGINS.has(origin)) {
          cb(null, true);
          return;
        }
        cb(null, false);
      },
      credentials: true,
    }),
  );
  // Увеличенный лимит JSON (35mb) только для маршрутов с загрузкой медиа/чеков/конфигов; остальным — 1mb.
  const largeJsonParser = express.json({ limit: "35mb" });
  for (const largePrefix of [
    "/api/mysub",
    "/api/webapp-banners",
    "/api/config-vault",
    "/api/subscription-shop",
    ...(testHooksEnabled() ? ["/api/__test__"] : []),
  ]) {
    app.use(largePrefix, largeJsonParser);
  }
  app.use(express.json({ limit: "1mb" }));
  app.use(cookieParser());
  app.use(serverLoadMiddleware());

  // Сжатие JSON/текстовых ответов (>= 1 КБ) без внешних зависимостей: ускоряет отдачу больших списков по WAN.
  app.use((req, res, next) => {
    const accept = String(req.headers["accept-encoding"] ?? "");
    if (!/\bgzip\b/i.test(accept)) {
      next();
      return;
    }
    const origSend = res.send.bind(res);
    res.send = ((body?: unknown) => {
      if (res.headersSent || res.statusCode === 204 || res.statusCode === 304) {
        return origSend(body);
      }
      if (res.getHeader("Content-Encoding")) {
        return origSend(body);
      }
      const ctype = String(res.getHeader("Content-Type") ?? "").toLowerCase();
      if (ctype.includes("x-ndjson") || ctype.includes("text/event-stream")) {
        return origSend(body);
      }
      const buf =
        typeof body === "string"
          ? Buffer.from(body, "utf8")
          : Buffer.isBuffer(body)
            ? body
            : null;
      if (!buf || buf.length < 1024) {
        return origSend(body);
      }
      if (ctype && !/json|text\/|javascript|xml|svg/i.test(ctype)) {
        return origSend(body);
      }
      gzip(buf, { level: 3 }, (err, gz) => {
        if (res.headersSent) return;
        if (err || !gz) {
          origSend(body);
          return;
        }
        res.removeHeader("Content-Length");
        res.setHeader("Content-Encoding", "gzip");
        res.vary("Accept-Encoding");
        origSend(gz);
      });
      return res;
    }) as typeof res.send;
    next();
  });

  const sessionSecretRaw = String(process.env.SESSION_SECRET ?? "").trim();
  const sessionSecretWeak =
    !sessionSecretRaw || sessionSecretRaw === "change-session-secret-in-production";
  if (sessionSecretWeak && process.env.NODE_ENV === "production") {
    throw new Error("SESSION_SECRET must be set to a strong non-default value in production");
  }
  if (sessionSecretWeak) {
    console.warn(
      "[createApp] SESSION_SECRET missing or default; using ephemeral secret (sessions reset on restart)",
    );
  }
  const sessionSecret = sessionSecretWeak ? randomBytes(48).toString("hex") : sessionSecretRaw;

  const FileStore = sessionFileStore(session);
  const sessionsPath =
    process.env.SESSION_STORE_PATH?.trim() ||
    path.join(dataDir(), "sessions");
  try {
    fs.mkdirSync(sessionsPath, { recursive: true, mode: 0o700 });
  } catch {
    /* ignore */
  }

  const rawStore = new FileStore({
    path: sessionsPath,
    ttl: 12 * 60 * 60,
    retries: 0,
    logFn: () => {},
  });

  // In-memory read-through cache for FileStore so /api/* requests avoid disk I/O on every session read/touch.
  const SESSION_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
  const SESSION_DISK_TOUCH_INTERVAL_MS = 5 * 60 * 1000;
  const SESSION_CACHE_MAX = 2000;
  const sessionMemCache = new Map<string, { data: session.SessionData; expiresAt: number }>();
  const lastDiskTouchAt = new Map<string, number>();
  const cacheSetSession = (sid: string, data: session.SessionData) => {
    if (sessionMemCache.size >= SESSION_CACHE_MAX && !sessionMemCache.has(sid)) {
      const oldestKey = sessionMemCache.keys().next().value;
      if (oldestKey !== undefined) {
        sessionMemCache.delete(oldestKey);
        lastDiskTouchAt.delete(oldestKey);
      }
    }
    sessionMemCache.set(sid, {
      data: structuredClone(data),
      expiresAt: Date.now() + SESSION_CACHE_TTL_MS,
    });
  };
  const origGet = rawStore.get.bind(rawStore);
  const origSet = rawStore.set.bind(rawStore);
  const origDestroy = rawStore.destroy.bind(rawStore);
  const origTouch = typeof rawStore.touch === "function" ? rawStore.touch.bind(rawStore) : null;
  const origClear = typeof rawStore.clear === "function" ? rawStore.clear.bind(rawStore) : null;
  rawStore.get = (sid, cb) => {
    const cached = sessionMemCache.get(sid);
    if (cached && cached.expiresAt > Date.now()) {
      cb(null, structuredClone(cached.data));
      return;
    }
    if (cached) {
      sessionMemCache.delete(sid);
      lastDiskTouchAt.delete(sid);
    }
    origGet(sid, (err, data) => {
      if (!err && data) cacheSetSession(sid, data);
      cb(err, data);
    });
  };
  rawStore.set = (sid, sess, cb) => {
    cacheSetSession(sid, sess);
    lastDiskTouchAt.set(sid, Date.now());
    origSet(sid, sess, cb);
  };
  rawStore.destroy = (sid, cb) => {
    sessionMemCache.delete(sid);
    lastDiskTouchAt.delete(sid);
    origDestroy(sid, cb);
  };
  if (origTouch) {
    rawStore.touch = (sid, sess, cb) => {
      cacheSetSession(sid, sess);
      const now = Date.now();
      const last = lastDiskTouchAt.get(sid) ?? 0;
      if (now - last < SESSION_DISK_TOUCH_INTERVAL_MS) {
        cb?.();
        return;
      }
      lastDiskTouchAt.set(sid, now);
      origTouch(sid, sess, cb);
    };
  }
  if (origClear) {
    rawStore.clear = (cb) => {
      sessionMemCache.clear();
      lastDiskTouchAt.clear();
      origClear(cb);
    };
  }

  app.use(
    session({
      name: SESSION_COOKIE_NAME,
      secret: sessionSecret,
      resave: false,
      saveUninitialized: false,
      store: rawStore,
      cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: cookieSecure,
        maxAge: 12 * 60 * 60 * 1000,
      },
    }),
  );

  app.use(systemLogMiddleware);

  app.get("/", (_req, res) => {
    res.type("text/html; charset=utf-8").send(buildSubscriptionDecoyHtml());
  });

  app.get("/api/health", (_req, res) => {
    const summary = workerRegistry.getSummary();
    res.json({
      ok: true,
      workersHealthy: summary.allHealthy,
      uptime: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/api/health/detailed", requireAuth, (_req, res) => {
    const mem = process.memoryUsage();
    res.json({
      ok: true,
      uptime: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      process: {
        nodeVersion: process.version,
        pid: process.pid,
        memoryUsage: {
          rssMb: Math.round((mem.rss / 1024 / 1024) * 10) / 10,
          heapTotalMb: Math.round((mem.heapTotal / 1024 / 1024) * 10) / 10,
          heapUsedMb: Math.round((mem.heapUsed / 1024 / 1024) * 10) / 10,
        },
      },
      summary: workerRegistry.getSummary(),
      workers: workerRegistry.getAll(),
      storage: {
        mode: storageMode(),
      },
    });
  });

  app.get("/api/health/load", requireAuth, (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(getServerLoadSnapshot());
  });

  app.get("/api/health/rkn-check", requireAuth, async (req, res) => {
    const forceRaw = String(req.query.force ?? "").trim().toLowerCase();
    const force = forceRaw === "1" || forceRaw === "true" || forceRaw === "yes";
    const explicitTarget = typeof req.query.target === "string" ? req.query.target : undefined;
    const reqHost = req.get("x-forwarded-host") ?? req.get("host") ?? undefined;
    const result = await checkPanelRknStatus({
      target: explicitTarget,
      reqHost,
      force,
    });
    res.setHeader("Cache-Control", "no-store");
    res.json(result);
  });

  app.get("/api/health/availability", requireAuth, (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.json(getSystemAvailabilitySnapshot());
  });

  app.post("/api/health/availability/check", requireAuth, async (_req, res, next) => {
    try {
      const snap = await triggerManualAvailabilityCheck();
      res.setHeader("Cache-Control", "no-store");
      res.json(snap);
    } catch (e) {
      next(e);
    }
  });

  app.post("/api/health/availability/test-alert", requireAuth, async (_req, res, next) => {
    try {
      const result = await sendTestAvailabilityAlert();
      res.status(result.ok ? 200 : 400).json(result);
    } catch (e) {
      next(e);
    }
  });

  const verifyCodeRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: isTestEnv ? 1000 : 15,
    message: "Слишком много попыток. Попробуйте через минуту.",
  });

  app.post("/api/public/verify-code", verifyCodeRateLimiter, async (req, res) => {
    // Имитация проверки несуществующего кода авторизации
    const delay = Math.floor(650 + Math.random() * 550);
    await new Promise((resolve) => setTimeout(resolve, delay));
    res.status(401).json({
      ok: false,
      error: "Код авторизации недействителен или срок его действия истёк",
      timestamp: new Date().toISOString(),
    });
  });

  const shopReviewRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: isTestEnv ? 1000 : 10,
    message: "Слишком много попыток. Попробуйте через минуту.",
  });

  app.post("/api/public/shop-review", shopReviewRateLimiter, (req, res) => {
    const text = String((req.body as { text?: unknown } | undefined)?.text ?? "").trim();
    const keyword = getPanelSettings().panel.shopReviewKeyword.trim();
    if (!keyword || !timingSafeStringEqual(text, keyword)) {
      res.status(400).json({ ok: false, error: "Отзывы еще не работают" });
      return;
    }
    res.json({ ok: true });
  });

  app.get("/api/public/site-meta", (_req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const settings = getPanelSettings();
    const path = String(settings.security.panelAccessPath ?? "").trim();
    res.json({
      hasPanelAccessPath: Boolean(path),
      panelDisabled: settings.security.panelDisabled === true,
    });
  });

  const accessPathRateLimiter = createRateLimiter({
    windowMs: 60_000,
    max: isTestEnv ? 1000 : 20,
    message: "Слишком много попыток. Попробуйте через минуту.",
  });

  app.post("/api/public/check-access-path", accessPathRateLimiter, (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    const settings = getPanelSettings();
    const secretPath = String(settings.security.panelAccessPath ?? "").trim();
    if (!secretPath) {
      req.session.panel_access_verified = true;
      res.json({ ok: true });
      return;
    }
    const candidate = String((req.body as { path?: unknown } | undefined)?.path ?? "")
      .trim()
      .replace(/^\/+|\/+$/g, "");
    if (!candidate || !timingSafeStringEqual(candidate, secretPath)) {
      res.status(404).json({ ok: false });
      return;
    }
    req.session.panel_access_verified = true;
    res.json({ ok: true });
  });

  app.get("/api/public/webapp-theme", (_req, res) => {
    res.setHeader("Cache-Control", "public, max-age=300");
    const settings = getPanelSettings();
    res.json({
      accent: normalizePanelWebAppAccent(settings.ui?.webAppAccent),
      new_design: true,
      new_year_theme: settings.ui?.webAppNewYearTheme === true,
    });
  });

  app.get("/comfort", (_req, res) => {
    res.type("text/html; charset=utf-8").send(buildSubscriptionDecoyHtml());
  });

  mountManagedPanel(app);
  app.use("/api/auth", authRouter);
  app.use("/api/servers", serversRouter);
  app.use("/api/routers", routersRouter);
  app.use("/api/users", usersRouter);
  app.use("/api/communications", communicationsRouter);
  app.use("/api/settings", settingsRouter);
  app.use("/api/system-logs", systemLogsRouter);
  app.use("/api/statistics", statisticsRouter);
  app.use("/api/settings/updates", panelUpdatesRouter);
  app.use("/api/settings/https", panelHttpsRouter);
  app.use("/api/subscription-shop", subscriptionShopRouter);
  app.use("/api/referral-program", referralProgramRouter);
  app.use("/api/promo-codes", promoCodesRouter);
  app.use("/api/purchase-discounts", purchaseDiscountsRouter);
  app.use("/api/config-vault/bot-hunter", botHunterRouter);
  app.use("/api/config-vault/cascade/servers", cascadeServersRouter);
  app.use("/api/config-vault", configVaultRouter);
  app.use("/api/whitelist-vault", whitelistVaultRouter);
  app.use("/api/openflux", openfluxRouter);
  app.use("/api/roulette-game", rouletteGameRouter);
  app.use("/api/support-appeals", supportAppealsRouter);
  app.use("/api/mysub", mySubRouter);
  app.use("/sub", subscriptionRouter);
  app.use("/goods", subscriptionRouter);
  app.use("/api/sub", subscriptionRouter);
  app.use("/api/subscription", subscriptionRouter);
  app.use("/api/device-limit", deviceLimitRouter);
  app.use("/api/test-feedback", testFeedbackRouter);
  app.use("/api/daily-gift", dailyGiftRouter);
  app.use("/api/webapp-banners", webappBannersRouter);
  if (isTelegramWebhookEnabled()) {
    app.use("/api/telegram", telegramRouter);
  }
  app.use("/api/qa/report", requireAuth, express.static(qaReportDir(), { fallthrough: false }));
  if (testHooksEnabled()) {
    app.use("/api/__test__", testHooksRouter);
  }

  // Global error handler for JSON API routes: ensures clean JSON errors instead of HTML stack traces
  app.use((err: unknown, req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = typeof (err as { status?: unknown })?.status === "number" ? (err as { status: number }).status : 500;
    const message = err instanceof Error ? err.message : String(err);
    recordSystemLog({
      level: "error",
      category: "system",
      source: "api",
      action: "http.unhandled_error",
      actorType: req.session?.user?.ok ? "admin" : "anonymous",
      actorId: req.session?.user?.ok ? "admin" : null,
      method: req.method,
      path: (req.originalUrl || req.path || "").split("?")[0] || "/",
      statusCode: status,
      ip: req.ip || null,
      message: `Необработанная ошибка API (${status}): ${message}`,
      meta: { error_name: err instanceof Error ? err.name : typeof err },
    });
    if (!res.headersSent) {
      res.status(status).json({ ok: false, error: message });
    }
  });

  return app;
}
