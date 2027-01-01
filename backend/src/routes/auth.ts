import { markPanelLogin } from "../managedPanel.js";
import { Router, type Request } from "express";
import { randomInt, timingSafeEqual } from "node:crypto";
import { SESSION_COOKIE_NAME } from "../sessionCookie.js";
import { getEffectiveTelegramAdminIds, getPanelBotToken, getPanelSettings } from "../panelSettings.js";
import { sendTelegramMessage } from "../telegram/api.js";
import { parseTgId, verifyTelegramWebAppInitData } from "../telegram/webAppInitData.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { createRateLimiter } from "../rateLimiter.js";
import {
  hashAdminPassword,
  migrateAdminPasswordToHash,
  removeEnvKey,
  resolveAdminIdentity,
  resolveEnvFilePath,
  timingSafeStringEqual,
  upsertEnvKey,
  verifyAdminLogin,
  verifyAdminPassword,
} from "../adminCredentials.js";
import {
  clearFailed2faAttempts,
  is2faIpBlocked,
  LOGIN_2FA_IP_MAX,
  recordFailed2faAttempt,
} from "../login2faAttempts.js";

const router = Router();
const LOGIN_2FA_TTL_MS = 5 * 60_000;
const LOGIN_2FA_MAX_ATTEMPTS = 5;

function isLogin2faDisabledByEnv(): boolean {
  const v = (process.env.LOGIN_2FA_DISABLED ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes";
}

function isLogin2faEnabled(): boolean {
  if (isLogin2faDisabledByEnv()) return false;
  if (getPanelSettings().telegram.login2faEnabled !== true) return false;
  if (!getPanelBotToken()) return false;
  if (getEffectiveTelegramAdminIds().length === 0) return false;
  return true;
}

function completeLogin(req: Request): Promise<void> {
  return new Promise((resolve) => {
    const accessVerified = req.session.panel_access_verified === true;
    if (typeof req.session.regenerate === "function") {
      req.session.regenerate((err) => {
        if (err) {
          console.warn("[auth] session.regenerate failed:", err);
        }
        req.session.pending_login_2fa = undefined;
        if (accessVerified) req.session.panel_access_verified = true;
        req.session.user = { ok: true };
        markPanelLogin(req);
        resolve();
      });
    } else {
      req.session.pending_login_2fa = undefined;
      if (accessVerified) req.session.panel_access_verified = true;
      req.session.user = { ok: true };
      markPanelLogin(req);
      resolve();
    }
  });
}

function build2faCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, "0");
}

function timingSafeCodeEqual(a: string, b: string): boolean {
  const aa = Buffer.from(String(a).trim(), "utf8");
  const bb = Buffer.from(String(b).trim(), "utf8");
  if (aa.length !== bb.length) {
    const pad = Buffer.alloc(Math.max(aa.length, bb.length, 1));
    timingSafeEqual(pad, pad);
    return false;
  }
  return timingSafeEqual(aa, bb);
}

function resolveLogin2faChatId(): number {
  const id = getEffectiveTelegramAdminIds()[0];
  if (!id) throw new Error("no_telegram_admin_id");
  return id;
}

async function sendLoginCodeToAdmin(code: string, username: string): Promise<void> {
  const body =
    `Код входа в панель:\n` +
    `${code}\n\n` +
    `Логин: ${username}\n` +
    `Срок действия: 5 минут`;
  // Ограничиваем таймаут и число попыток, чтобы недоступный Telegram не подвешивал /api/auth/login на 45+ секунд
  await sendTelegramMessage(resolveLogin2faChatId(), body, { timeoutMs: 7_000, maxAttempts: 1 });
}

const isTestEnv = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);
const authMaxAttempts = Number(process.env.RATE_LIMIT_LOGIN_MAX) || (isTestEnv ? 1000 : 10);

export const authRateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: authMaxAttempts,
  message: "Слишком много попыток входа. Попробуйте через 1 минуту.",
});

/** Ensure hash migration ran (idempotent). Exported for createApp/index bootstrap. */
export { migrateAdminPasswordToHash };

router.post("/login", authRateLimiter, async (req, res) => {
  const identity = resolveAdminIdentity();
  if (!identity) {
    res.status(503).json({ error: "admin_credentials_not_configured" });
    return;
  }
  const requiredAccessPath = String(getPanelSettings().security.panelAccessPath ?? "").trim();
  const body = (req.body ?? {}) as { username?: string; password?: string; accessPath?: string };
  if (requiredAccessPath) {
    const providedPath = String(body.accessPath ?? "").trim().replace(/^\/+|\/+$/g, "");
    const pathOk =
      req.session.panel_access_verified === true ||
      (providedPath.length > 0 && timingSafeStringEqual(providedPath, requiredAccessPath));
    if (!pathOk) {
      res.status(403).json({ error: "invalid_access_path" });
      return;
    }
  }
  const { username, password } = body;
  const verified = await verifyAdminLogin(String(username ?? ""), String(password ?? ""));
  if (!verified.ok) {
    req.session.pending_login_2fa = undefined;
    res.status(401).json({ error: "invalid_credentials" });
    return;
  }

  if (!isLogin2faEnabled()) {
    await completeLogin(req);
    res.json({ ok: true });
    return;
  }

  if (is2faIpBlocked(req, verified.user)) {
    res.status(429).json({
      ok: false,
      error: "too_many_2fa_attempts",
      message: "Слишком много неверных кодов 2FA. Попробуйте позже.",
    });
    return;
  }

  const code = build2faCode();
  try {
    await sendLoginCodeToAdmin(code, verified.user);
  } catch (e) {
    res.status(503).json({ error: "2fa_delivery_failed", detail: e instanceof Error ? e.message : String(e) });
    return;
  }
  req.session.user = undefined;
  req.session.pending_login_2fa = {
    username: verified.user,
    code,
    expires_at: Date.now() + LOGIN_2FA_TTL_MS,
    attempts_left: LOGIN_2FA_MAX_ATTEMPTS,
  };
  res.json({ ok: false, requires_code: true });
});

router.post("/login/verify", authRateLimiter, async (req, res) => {
  const { code } = req.body as { code?: string };
  const pending = req.session.pending_login_2fa;
  if (!pending) {
    res.status(400).json({ error: "no_pending_2fa" });
    return;
  }
  if (is2faIpBlocked(req, pending.username)) {
    req.session.pending_login_2fa = undefined;
    res.status(429).json({
      ok: false,
      error: "too_many_2fa_attempts",
      message: "Слишком много неверных кодов 2FA. Попробуйте позже.",
      attempts_left: 0,
    });
    return;
  }
  if (Date.now() > pending.expires_at) {
    req.session.pending_login_2fa = undefined;
    res.status(401).json({ error: "2fa_code_expired" });
    return;
  }
  const got = String(code ?? "").trim();
  if (!timingSafeCodeEqual(got, pending.code)) {
    const ipResult = recordFailed2faAttempt(req, pending.username);
    const attemptsLeft = Math.max(0, Number(pending.attempts_left || 0) - 1);
    if (!ipResult.allowed || attemptsLeft <= 0) {
      req.session.pending_login_2fa = undefined;
      res.status(401).json({
        error: "2fa_code_invalid",
        attempts_left: 0,
        ...(ipResult.allowed ? {} : { retry_after_seconds: ipResult.retryAfterSec }),
      });
      return;
    }
    req.session.pending_login_2fa = { ...pending, attempts_left: attemptsLeft };
    res.status(401).json({
      error: "2fa_code_invalid",
      attempts_left: Math.min(attemptsLeft, Math.max(0, LOGIN_2FA_IP_MAX - ipResult.attemptsUsed)),
    });
    return;
  }
  clearFailed2faAttempts(req, pending.username);
  await completeLogin(req);
  res.json({ ok: true });
});

router.post("/logout", (req, res) => {
  req.session.destroy(() => {
    res.clearCookie(SESSION_COOKIE_NAME);
    res.json({ ok: true });
  });
});

router.get("/me", (req, res) => {
  res.json({ ok: Boolean(req.session.user?.ok) });
});

function webAppAdminGate(initData: string): { ok: true; tgId: number } | { ok: false } {
  const settings = getPanelSettings();
  if (settings.security.panelDisabled === true) return { ok: false };
  if (settings.telegram.webAppAdminPanelEnabled === false) return { ok: false };
  const ver = verifyTelegramWebAppInitData(initData);
  if (!ver.ok) return { ok: false };
  const tgId = parseTgId(String(ver.user.id ?? ""));
  if (!tgId) return { ok: false };
  const admins = getEffectiveTelegramAdminIds();
  if (admins.length === 0 || !admins.includes(tgId)) return { ok: false };
  return { ok: true, tgId };
}

router.post("/webapp-admin-check", authRateLimiter, (req, res) => {
  const initData = String((req.body as { init_data?: unknown } | undefined)?.init_data ?? "").trim();
  const gate = webAppAdminGate(initData);
  res.json({ ok: gate.ok });
});

router.post("/webapp-admin-login", authRateLimiter, async (req, res) => {
  const initData = String((req.body as { init_data?: unknown } | undefined)?.init_data ?? "").trim();
  const gate = webAppAdminGate(initData);
  if (!gate.ok) {
    res.status(403).json({ error: "forbidden" });
    return;
  }
  if (!isLogin2faEnabled()) {
    await completeLogin(req);
    res.json({ ok: true });
    return;
  }
  const identity = resolveAdminIdentity();
  const username = identity?.user || "admin";
  if (is2faIpBlocked(req, username)) {
    res.status(429).json({
      ok: false,
      error: "too_many_2fa_attempts",
      message: "Слишком много неверных кодов 2FA. Попробуйте позже.",
    });
    return;
  }
  const code = build2faCode();
  try {
    await sendLoginCodeToAdmin(code, username);
  } catch (e) {
    res.status(503).json({ error: "2fa_delivery_failed", detail: e instanceof Error ? e.message : String(e) });
    return;
  }
  req.session.user = undefined;
  req.session.pending_login_2fa = {
    username,
    code,
    expires_at: Date.now() + LOGIN_2FA_TTL_MS,
    attempts_left: LOGIN_2FA_MAX_ATTEMPTS,
  };
  res.json({ ok: false, requires_code: true });
});

router.post("/change-password", requireAuth, authRateLimiter, async (req, res) => {
  const identity = resolveAdminIdentity();
  if (!identity) {
    res.status(503).json({ error: "admin_credentials_not_configured" });
    return;
  }
  const { oldPassword, newPassword } = req.body as {
    oldPassword?: string;
    newPassword?: string;
  };
  const oldPw = String(oldPassword ?? "");
  const newPw = String(newPassword ?? "");
  if (!oldPw || !(await verifyAdminPassword(oldPw, identity.passwordHash))) {
    res.status(401).json({ error: "invalid_old_password" });
    return;
  }
  if (newPw.length < 8) {
    res.status(400).json({ error: "password_too_short", min: 8 });
    return;
  }
  if (timingSafeStringEqual(newPw, oldPw)) {
    res.status(400).json({ error: "password_unchanged" });
    return;
  }
  if (/[\r\n]/.test(newPw)) {
    res.status(400).json({ error: "password_invalid_chars" });
    return;
  }
  try {
    const envPath = resolveEnvFilePath();
    const hash = await hashAdminPassword(newPw);
    upsertEnvKey(envPath, "ADMIN_PASSWORD_HASH", hash);
    removeEnvKey(envPath, "ADMIN_PASSWORD");
    process.env.ADMIN_PASSWORD_HASH = hash;
    delete process.env.ADMIN_PASSWORD;
  } catch (e) {
    res.status(500).json({
      error: "env_write_failed",
      detail: e instanceof Error ? e.message : String(e),
    });
    return;
  }
  const store = (req as Request & { sessionStore?: { clear?: (cb: () => void) => void } }).sessionStore;
  const finish = () => {
    req.session.destroy(() => {
      res.clearCookie(SESSION_COOKIE_NAME);
      res.json({ ok: true });
    });
  };
  if (typeof store?.clear === "function") {
    store.clear(finish);
  } else {
    finish();
  }
});

export default router;
