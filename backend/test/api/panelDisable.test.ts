import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import { getPanelSettings, savePanelSettings, setPanelBotToken } from "../../src/panelSettings.js";
import { sendTelegramHtml, deleteTelegramMessage } from "../../src/telegram/api.js";
import { handleTelegramUpdate } from "../../src/telegram/handleUpdate.js";

describe("Panel Disable / Lockdown mode", () => {
  const app = getTestApp();
  const adminPass = process.env.ADMIN_PASSWORD ?? "test-password-123";

  beforeEach(() => {
    resetTestData();
    vi.clearAllMocks();
    process.env.ADMIN_PASSWORD = "test-password-123";
    const settings = getPanelSettings();
    savePanelSettings({
      ...settings,
      security: {
        ...settings.security,
        panelAccessPath: "demo42",
        panelDisabled: false,
      },
      telegram: {
        ...settings.telegram,
        adminIds: [999000111],
      },
    });
    setPanelBotToken("123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11");
  });

  it("requires authentication for all panel-disable endpoints", async () => {
    await request(app).post("/api/settings/panel-disable/request-code").send({ password: adminPass }).expect(401);
    await request(app).post("/api/settings/panel-disable/confirm").send({ code: "1234" }).expect(401);
    await request(app).post("/api/settings/panel-disable/restore").send({ password: adminPass }).expect(401);
  });

  it("request-code validates password, panelAccessPath and telegram admin", async () => {
    const agent = await loginAsAdmin(app);

    // 1. Invalid password
    const resBadPass = await agent
      .post("/api/settings/panel-disable/request-code")
      .send({ password: "wrong-password" })
      .expect(401);
    expect(resBadPass.body.error).toBe("invalid_password");

    // 2. Missing panelAccessPath
    const s = getPanelSettings();
    savePanelSettings({ ...s, security: { ...s.security, panelAccessPath: "" } });
    const resNoPath = await agent
      .post("/api/settings/panel-disable/request-code")
      .send({ password: adminPass })
      .expect(400);
    expect(resNoPath.body.error).toBe("no_panel_access_path");

    // Restore panelAccessPath
    savePanelSettings({ ...s, security: { ...s.security, panelAccessPath: "demo42" } });

    // 3. Missing bot token
    setPanelBotToken(null);
    delete process.env.TELEGRAM_BOT_TOKEN;
    const resNoToken = await agent
      .post("/api/settings/panel-disable/request-code")
      .send({ password: adminPass })
      .expect(400);
    expect(resNoToken.body.error).toBe("no_telegram_admin");

    // Restore bot token
    setPanelBotToken("123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11");

    // 4. Successful request
    const resOk = await agent
      .post("/api/settings/panel-disable/request-code")
      .send({ password: adminPass })
      .expect(200);
    expect(resOk.body.ok).toBe(true);
    expect(resOk.body.expires_in_seconds).toBe(30);

    expect(sendTelegramHtml).toHaveBeenCalledTimes(1);
    const [chatId, text] = (vi.mocked(sendTelegramHtml)).mock.calls[0];
    expect(chatId).toBe(999000111);
    expect(text).toContain("Запрос на ОТКЛЮЧЕНИЕ панели VPN");
    expect(text).toContain("Это сообщение автоматически удалится через 30 секунд");
  });

  it("confirm validates session, code and expiry, then enables lockdown mode", async () => {
    const agent = await loginAsAdmin(app);

    // Confirm without request-code
    const resNoPending = await agent
      .post("/api/settings/panel-disable/confirm")
      .send({ code: "1234" })
      .expect(400);
    expect(resNoPending.body.error).toBe("no_pending_disable");

    // Request code
    await agent
      .post("/api/settings/panel-disable/request-code")
      .send({ password: adminPass })
      .expect(200);

    // Extract code from sendTelegramHtml mock
    const [, sentText] = (vi.mocked(sendTelegramHtml)).mock.calls[0];
    const match = sentText.match(/<code>(\d{4})<\/code>/);
    expect(match).toBeTruthy();
    const correctCode = match![1];

    // Invalid code attempt
    const resWrong = await agent
      .post("/api/settings/panel-disable/confirm")
      .send({ code: "0000" })
      .expect(400);
    expect(resWrong.body.error).toBe("code_invalid");
    expect(resWrong.body.attempts_left).toBe(2);

    // Successful confirm with correct code
    const resOk = await agent
      .post("/api/settings/panel-disable/confirm")
      .send({ code: correctCode })
      .expect(200);
    expect(resOk.body.ok).toBe(true);
    expect(resOk.body.panelDisabled).toBe(true);

    // Verify settings persisted
    expect(getPanelSettings().security.panelDisabled).toBe(true);

    // Verify Telegram OTP message deleted immediately upon successful confirmation
    expect(deleteTelegramMessage).toHaveBeenCalledWith(999000111, 12345);

    // Verify Telegram notification sent
    expect(sendTelegramHtml).toHaveBeenCalledTimes(2);
    const [, notifyText] = (vi.mocked(sendTelegramHtml)).mock.calls[1];
    expect(notifyText).toContain("Панель VPN переведена в режим изоляции");
    expect(notifyText).toContain("/demo42");
  });

  it("code expires after 30 seconds and telegram message is deleted", async () => {
    vi.useFakeTimers();
    try {
      const agent = await loginAsAdmin(app);
      await agent
        .post("/api/settings/panel-disable/request-code")
        .send({ password: adminPass })
        .expect(200);

      const [, sentText] = (vi.mocked(sendTelegramHtml)).mock.calls[0];
      const match = sentText.match(/<code>(\d{4})<\/code>/);
      const code = match![1];

      expect(deleteTelegramMessage).not.toHaveBeenCalled();

      // Advance time by 30 seconds
      vi.advanceTimersByTime(30_000);
      expect(deleteTelegramMessage).toHaveBeenCalledWith(999000111, 12345);

      // Advance 1s more to exceed expiration timestamp
      vi.advanceTimersByTime(1_000);

      const resExpired = await agent
        .post("/api/settings/panel-disable/confirm")
        .send({ code })
        .expect(400);
      expect(resExpired.body.error).toBe("code_expired");
    } finally {
      vi.useRealTimers();
    }
  });

  it("when panelDisabled: bot is silent and WebApp returns 503 panel_disabled", async () => {
    const s = getPanelSettings();
    savePanelSettings({
      ...s,
      security: {
        ...s.security,
        panelDisabled: true,
      },
    });

    // 1. Site meta returns panelDisabled: true and does not leak secret panelAccessPath
    const metaRes = await request(app).get("/api/public/site-meta").expect(200);
    expect(metaRes.body.panelDisabled).toBe(true);
    expect(metaRes.body.hasPanelAccessPath).toBe(true);
    expect(metaRes.body.panelAccessPath).toBeUndefined();

    // 2. Telegram bot update is ignored completely
    vi.mocked(sendTelegramHtml).mockClear();
    await handleTelegramUpdate({
      update_id: 1,
      message: {
        message_id: 10,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 777000, type: "private" },
        from: { id: 777000, is_bot: false, first_name: "User" },
        text: "/start",
      },
    });
    expect(sendTelegramHtml).not.toHaveBeenCalled();

    // 3. WebApp API returns 503
    const mySubRes = await request(app).get("/api/mysub/sbp-banks").expect(503);
    expect(mySubRes.body.error).toBe("panel_disabled");
  });

  it("restore restores normal operation by password", async () => {
    const agent = await loginAsAdmin(app);

    // Disable panel first
    const s = getPanelSettings();
    savePanelSettings({
      ...s,
      security: {
        ...s.security,
        panelDisabled: true,
      },
    });

    // Restore with bad password
    const resBadPass = await agent
      .post("/api/settings/panel-disable/restore")
      .send({ password: "wrong" })
      .expect(401);
    expect(resBadPass.body.error).toBe("invalid_password");

    // Restore with correct password
    const resOk = await agent
      .post("/api/settings/panel-disable/restore")
      .send({ password: adminPass })
      .expect(200);
    expect(resOk.body.ok).toBe(true);
    expect(resOk.body.panelDisabled).toBe(false);

    expect(getPanelSettings().security.panelDisabled).toBe(false);

    // Site meta now reports panelDisabled: false
    const metaRes = await request(app).get("/api/public/site-meta").expect(200);
    expect(metaRes.body.panelDisabled).toBe(false);

    // WebApp is accessible again
    const mySubRes = await request(app).get("/api/mysub/sbp-banks").expect(200);
    expect(mySubRes.status).toBe(200);
  });

  it("prevents clearing panelAccessPath while panelDisabled is true", async () => {
    const agent = await loginAsAdmin(app);
    const s = getPanelSettings();
    savePanelSettings({
      ...s,
      security: {
        ...s.security,
        panelDisabled: true,
      },
    });

    const res = await agent
      .patch("/api/settings")
      .send({ settings: { security: { panelAccessPath: "" } } })
      .expect(400);
    expect(res.body.error).toBe("cannot_clear_panel_access_path_while_disabled");
  });

  it("rejects request-code and confirm when panel is already disabled", async () => {
    const agent = await loginAsAdmin(app);
    const s = getPanelSettings();
    savePanelSettings({
      ...s,
      security: {
        ...s.security,
        panelDisabled: true,
      },
    });

    const resReq = await agent
      .post("/api/settings/panel-disable/request-code")
      .send({ password: adminPass })
      .expect(400);
    expect(resReq.body.error).toBe("already_disabled");

    const resConf = await agent
      .post("/api/settings/panel-disable/confirm")
      .send({ code: "1234" })
      .expect(400);
    expect(resConf.body.error).toBe("no_pending_disable");
  });

  afterAll(() => {
    const s = getPanelSettings();
    savePanelSettings({
      ...s,
      security: {
        ...s.security,
        panelDisabled: false,
        panelAccessPath: "",
      },
    });
  });
});
