import { createHmac } from "node:crypto";
import fs from "node:fs";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { createApp } from "../../src/createApp.js";
import { getPanelSettings, resetPanelSettings, savePanelSettings } from "../../src/panelSettings.js";
import { sendTelegramMessage } from "../../src/telegram/api.js";
import { migrateAdminPasswordToHash, resolveEnvFilePath } from "../../src/adminCredentials.js";
import { resetLogin2faAttemptLimiters } from "../../src/login2faAttempts.js";
import * as handleUpdateModule from "../../src/telegram/handleUpdate.js";

const TEST_BOT_TOKEN = "987654321:TEST_AUTH_BOT_TOKEN";
const TEST_ADMIN_TG_ID = 900100200;

function signWebAppInitData(user: { id: number; first_name?: string; username?: string }, botToken = TEST_BOT_TOKEN): string {
  const params: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify(user),
  };
  const keys = Object.keys(params).sort();
  const dataCheckString = keys.map((k) => `${k}=${params[k]}`).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = createHmac("sha256", secret).update(dataCheckString).digest("hex");
  return new URLSearchParams({ ...params, hash }).toString();
}

describe("Auth security, 2FA, WebApp admin login, change-password, webhook & public endpoints", () => {
  const origEnv = {
    LOGIN_2FA_DISABLED: process.env.LOGIN_2FA_DISABLED,
    TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
    TELEGRAM_ADMIN_IDS: process.env.TELEGRAM_ADMIN_IDS,
    TELEGRAM_WEBHOOK_SECRET: process.env.TELEGRAM_WEBHOOK_SECRET,
    TELEGRAM_POLLING: process.env.TELEGRAM_POLLING,
    ADMIN_USER: process.env.ADMIN_USER,
    ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
    ADMIN_PASSWORD_HASH: process.env.ADMIN_PASSWORD_HASH,
    RATE_LIMIT_2FA_MAX: process.env.RATE_LIMIT_2FA_MAX,
  };

  beforeEach(() => {
    resetTestData();
    resetLogin2faAttemptLimiters();
    vi.mocked(sendTelegramMessage).mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    for (const [k, v] of Object.entries(origEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    migrateAdminPasswordToHash();
    resetPanelSettings();
    resetLogin2faAttemptLimiters();
  });

  it("supports accessPath directly in /api/auth/login body and rejects missing/wrong accessPath", async () => {
    const cur = getPanelSettings();
    savePanelSettings({
      ...cur,
      security: { ...cur.security, panelAccessPath: "secret-door-42" },
    });
    const app = getTestApp();

    const noPath = await request(app)
      .post("/api/auth/login")
      .send({ username: "testadmin", password: "test-password-123" });
    expect(noPath.status).toBe(403);
    expect(noPath.body.error).toBe("invalid_access_path");

    const wrongPath = await request(app)
      .post("/api/auth/login")
      .send({ username: "testadmin", password: "test-password-123", accessPath: "wrong-door" });
    expect(wrongPath.status).toBe(403);

    const okRes = await request(app)
      .post("/api/auth/login")
      .send({ username: "testadmin", password: "test-password-123", accessPath: "/secret-door-42/" });
    expect(okRes.status).toBe(200);
    expect(okRes.body.ok).toBe(true);
  });

  it("runs 2FA end-to-end: sends code to Telegram, decrements attempts_left, enforces TTL, blocks 429, and regenerates session", async () => {
    process.env.LOGIN_2FA_DISABLED = "0";
    process.env.TELEGRAM_BOT_TOKEN = TEST_BOT_TOKEN;
    process.env.TELEGRAM_ADMIN_IDS = String(TEST_ADMIN_TG_ID);
    const cur = getPanelSettings();
    savePanelSettings({
      ...cur,
      telegram: { ...cur.telegram, login2faEnabled: true, botToken: TEST_BOT_TOKEN, adminIds: [TEST_ADMIN_TG_ID] },
    });

    const app = getTestApp();
    const agent = request.agent(app);

    // 1. Login starts 2FA and sends 6-digit code
    const loginRes = await agent
      .post("/api/auth/login")
      .send({ username: "testadmin", password: "test-password-123" });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body).toEqual({ ok: false, requires_code: true });
    expect(sendTelegramMessage).toHaveBeenCalledTimes(1);
    const sentText = String(vi.mocked(sendTelegramMessage).mock.calls[0]?.[1] ?? "");
    const codeMatch = /\b(\d{6})\b/.exec(sentText);
    expect(codeMatch).toBeTruthy();
    const validCode = codeMatch![1]!;

    // Not authenticated before verify
    const meBefore = await agent.get("/api/auth/me");
    expect(meBefore.body.ok).toBe(false);
    const cookieBefore = loginRes.headers["set-cookie"]?.[0] ?? "";

    // 2. Wrong code decrements attempts_left
    const wrong1 = await agent.post("/api/auth/login/verify").send({ code: "000000" });
    expect(wrong1.status).toBe(401);
    expect(wrong1.body.error).toBe("2fa_code_invalid");
    expect(wrong1.body.attempts_left).toBe(4);

    // 3. Valid code completes login and regenerates session cookie
    const okVerify = await agent.post("/api/auth/login/verify").send({ code: validCode });
    expect(okVerify.status).toBe(200);
    expect(okVerify.body.ok).toBe(true);
    const cookieAfter = okVerify.headers["set-cookie"]?.[0] ?? "";
    expect(cookieAfter).toBeTruthy();
    expect(cookieAfter).not.toBe(cookieBefore);

    const meAfter = await agent.get("/api/auth/me");
    expect(meAfter.body.ok).toBe(true);

    // 4. TTL expiration (5 minutes)
    const expAgent = request.agent(app);
    const now = Date.now();
    const dateNowSpy = vi.spyOn(Date, "now").mockReturnValue(now);
    const expLogin = await expAgent
      .post("/api/auth/login")
      .send({ username: "testadmin", password: "test-password-123" });
    expect(expLogin.body.requires_code).toBe(true);
    dateNowSpy.mockReturnValue(now + 5 * 60_000 + 1000);
    const expVerify = await expAgent.post("/api/auth/login/verify").send({ code: "123456" });
    expect(expVerify.status).toBe(401);
    expect(expVerify.body.error).toBe("2fa_code_expired");
    dateNowSpy.mockRestore();

    // 5. Exhaust IP attempts -> 429 too_many_2fa_attempts
    resetLogin2faAttemptLimiters();
    process.env.RATE_LIMIT_2FA_MAX = "3";
    const blockAgent = request.agent(app);
    const bl1 = await blockAgent
      .post("/api/auth/login")
      .send({ username: "testadmin", password: "test-password-123" });
    expect(bl1.body.requires_code).toBe(true);
    for (let attempt = 0; attempt < 3; attempt++) {
      await blockAgent.post("/api/auth/login/verify").send({ code: "999999" });
    }
    const blocked = await request(app)
      .post("/api/auth/login")
      .send({ username: "testadmin", password: "test-password-123" });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toBe("too_many_2fa_attempts");
  });

  it("handles POST /api/auth/webapp-admin-check and /api/auth/webapp-admin-login", async () => {
    process.env.TELEGRAM_BOT_TOKEN = TEST_BOT_TOKEN;
    process.env.TELEGRAM_ADMIN_IDS = String(TEST_ADMIN_TG_ID);
    const cur = getPanelSettings();
    savePanelSettings({
      ...cur,
      telegram: {
        ...cur.telegram,
        botToken: TEST_BOT_TOKEN,
        adminIds: [TEST_ADMIN_TG_ID],
        webAppAdminPanelEnabled: true,
      },
    });
    const app = getTestApp();

    const adminInit = signWebAppInitData({ id: TEST_ADMIN_TG_ID, first_name: "Admin" });
    const nonAdminInit = signWebAppInitData({ id: 111222333, first_name: "Stranger" });

    expect((await request(app).post("/api/auth/webapp-admin-check").send({ init_data: nonAdminInit })).body).toEqual({
      ok: false,
    });
    expect((await request(app).post("/api/auth/webapp-admin-login").send({ init_data: nonAdminInit })).status).toBe(403);

    expect((await request(app).post("/api/auth/webapp-admin-check").send({ init_data: adminInit })).body).toEqual({
      ok: true,
    });

    const agent = request.agent(app);
    const loginRes = await agent.post("/api/auth/webapp-admin-login").send({ init_data: adminInit });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.ok).toBe(true);
    expect((await agent.get("/api/auth/me")).body.ok).toBe(true);

    // Disabled panel or disabled webAppAdminPanel blocks check/login
    savePanelSettings({
      ...getPanelSettings(),
      telegram: { ...getPanelSettings().telegram, webAppAdminPanelEnabled: false },
    });
    expect((await request(app).post("/api/auth/webapp-admin-check").send({ init_data: adminInit })).body).toEqual({
      ok: false,
    });
  });

  it("changes password, writes ADMIN_PASSWORD_HASH to .env, and clears active sessions via store.clear", async () => {
    const app = getTestApp();
    const admin1 = request.agent(app);
    const admin2 = request.agent(app);

    expect(
      (await admin1.post("/api/auth/login").send({ username: "testadmin", password: "test-password-123" })).status,
    ).toBe(200);
    expect(
      (await admin2.post("/api/auth/login").send({ username: "testadmin", password: "test-password-123" })).status,
    ).toBe(200);
    expect((await admin2.get("/api/auth/me")).body.ok).toBe(true);

    // Validation errors
    expect(
      (await admin1.post("/api/auth/change-password").send({ oldPassword: "wrong", newPassword: "new-strong-password" }))
        .status,
    ).toBe(401);
    expect(
      (await admin1.post("/api/auth/change-password").send({ oldPassword: "test-password-123", newPassword: "short" }))
        .status,
    ).toBe(400);
    expect(
      (
        await admin1
          .post("/api/auth/change-password")
          .send({ oldPassword: "test-password-123", newPassword: "test-password-123" })
      ).status,
    ).toBe(400);
    expect(
      (
        await admin1
          .post("/api/auth/change-password")
          .send({ oldPassword: "test-password-123", newPassword: "bad\npassword123" })
      ).status,
    ).toBe(400);

    // Valid password change
    const changeRes = await admin1
      .post("/api/auth/change-password")
      .send({ oldPassword: "test-password-123", newPassword: "new-strong-password-456" });
    expect(changeRes.status).toBe(200);
    expect(changeRes.body.ok).toBe(true);

    // Hash written to isolated temp .env, plaintext removed
    const envRaw = fs.readFileSync(resolveEnvFilePath(), "utf8");
    expect(envRaw).toContain("ADMIN_PASSWORD_HASH=$2");
    expect(envRaw).not.toMatch(/^ADMIN_PASSWORD=/m);

    // Both sessions were invalidated
    expect((await admin1.get("/api/auth/me")).body.ok).toBe(false);
    expect((await admin2.get("/api/auth/me")).body.ok).toBe(false);

    // Old password rejected, new password accepted
    expect(
      (await request(app).post("/api/auth/login").send({ username: "testadmin", password: "test-password-123" })).status,
    ).toBe(401);
    const reLogin = request.agent(app);
    expect(
      (await reLogin.post("/api/auth/login").send({ username: "testadmin", password: "new-strong-password-456" }))
        .status,
    ).toBe(200);

    // Restore original test password for subsequent tests in the same worker
    const restoreRes = await reLogin
      .post("/api/auth/change-password")
      .send({ oldPassword: "new-strong-password-456", newPassword: "test-password-123" });
    expect(restoreRes.status).toBe(200);
  });

  it("enforces Telegram webhook secret header/path, 404 when disabled, and 200 even if handleTelegramUpdate throws", async () => {
    // 1. Disabled webhook (default in test setup) -> 404
    const disabledApp = createApp();
    expect((await request(disabledApp).post("/api/telegram/webhook").send({ update_id: 1 })).status).toBe(404);
    expect((await request(disabledApp).post("/api/telegram/webhook/any-secret").send({ update_id: 1 })).status).toBe(404);

    // 2. Enabled webhook
    process.env.TELEGRAM_BOT_TOKEN = TEST_BOT_TOKEN;
    process.env.TELEGRAM_WEBHOOK_SECRET = "super-secret-hook-99";
    process.env.TELEGRAM_POLLING = "0";
    const enabledApp = createApp();

    // Missing or wrong secret -> 404
    expect((await request(enabledApp).post("/api/telegram/webhook").send({ update_id: 1 })).status).toBe(404);
    expect(
      (
        await request(enabledApp)
          .post("/api/telegram/webhook")
          .set("X-Telegram-Bot-Api-Secret-Token", "wrong")
          .send({ update_id: 1 })
      ).status,
    ).toBe(404);
    expect((await request(enabledApp).post("/api/telegram/webhook/wrong").send({ update_id: 1 })).status).toBe(404);

    // Valid header secret -> 200
    const spy = vi.spyOn(handleUpdateModule, "handleTelegramUpdate").mockResolvedValueOnce(undefined);
    const okHeader = await request(enabledApp)
      .post("/api/telegram/webhook")
      .set("X-Telegram-Bot-Api-Secret-Token", "super-secret-hook-99")
      .send({ update_id: 42 });
    expect(okHeader.status).toBe(200);
    expect(spy).toHaveBeenCalledWith({ update_id: 42 });

    // Valid path secret -> 200
    spy.mockResolvedValueOnce(undefined);
    const okPath = await request(enabledApp)
      .post("/api/telegram/webhook/super-secret-hook-99")
      .send({ update_id: 43 });
    expect(okPath.status).toBe(200);
    expect(spy).toHaveBeenCalledWith({ update_id: 43 });

    // Throwing handler still responds 200 so Telegram doesn't retry 24h
    spy.mockRejectedValueOnce(new Error("boom_inside_handler"));
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const throwRes = await request(enabledApp)
      .post("/api/telegram/webhook")
      .set("X-Telegram-Bot-Api-Secret-Token", "super-secret-hook-99")
      .send({ update_id: 44 });
    expect(throwRes.status).toBe(200);
    errSpy.mockRestore();
  });

  it("tests public endpoints POST /api/public/shop-review and POST /api/public/verify-code", async () => {
    const app = getTestApp();

    // shop-review fails when keyword is not configured or mismatched
    const cur = getPanelSettings();
    savePanelSettings({ ...cur, panel: { ...cur.panel, shopReviewKeyword: "" } });
    expect((await request(app).post("/api/public/shop-review").send({ text: "anything" })).status).toBe(400);

    savePanelSettings({ ...cur, panel: { ...cur.panel, shopReviewKeyword: "кодовое-слово" } });
    expect((await request(app).post("/api/public/shop-review").send({ text: "другое" })).status).toBe(400);

    const okReview = await request(app).post("/api/public/shop-review").send({ text: "  кодовое-слово  " });
    expect(okReview.status).toBe(200);
    expect(okReview.body).toEqual({ ok: true });

    // verify-code always returns 401
    const verifyRes = await request(app).post("/api/public/verify-code").send({ code: "123456" });
    expect(verifyRes.status).toBe(401);
    expect(verifyRes.body.ok).toBe(false);
    expect(typeof verifyRes.body.error).toBe("string");
  });
});
