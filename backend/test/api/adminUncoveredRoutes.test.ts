import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin, type AuthedAgent } from "../helpers/auth.js";
import { createUser, getUser } from "../../src/db.js";
import { claimDailyGift, getGiftDayKey } from "../../src/dailyGiftService.js";
import { mutateDailyGiftStore } from "../../src/dailyGiftStore.js";
import * as geminiAi from "../../src/telegram/geminiAi.js";
import { getPanelSettings, resetPanelSettings, savePanelSettings, setPanelUsersDayminusApiKey } from "../../src/panelSettings.js";
import { sendTelegramHtml } from "../../src/telegram/api.js";

// Valid 1x1 PNG bytes
const VALID_PNG_BASE64 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("Admin API routes coverage (dailyGift, deviceLimit, surveys, webappBanners, users, communications, panelHttps, panelUpdates)", () => {
  let agent: AuthedAgent;
  const origToken = process.env.TELEGRAM_BOT_TOKEN;
  const origAppRoot = process.env.APP_ROOT;

  beforeEach(async () => {
    resetTestData();
    process.env.TELEGRAM_BOT_TOKEN = "555666777:TEST_ADMIN_ROUTES_TOKEN";
    vi.mocked(sendTelegramHtml).mockClear();
    agent = await loginAsAdmin(getTestApp());
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetPanelSettings();
    if (origToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = origToken;
    if (origAppRoot === undefined) delete process.env.APP_ROOT;
    else process.env.APP_ROOT = origAppRoot;
  });

  it("covers all dailyGift admin endpoints (config, prizes CRUD, schedules, queue, report, reset-user-claim, send-reminder)", async () => {
    const u = createUser({
      name: "DailyAdminUser",
      tg_id: "610001",
      total_gb: 20,
      expiry_time: Date.now() + 20 * 86400_000,
    });

    const get0 = await agent.get("/api/daily-gift");
    expect(get0.status).toBe(200);

    const cfgRes = await agent.put("/api/daily-gift/config").send({
      enabled: true,
      selection_mode: "scheduled",
      reset_hour: 9,
      reset_minute: 0,
    });
    expect(cfgRes.status).toBe(200);
    expect(cfgRes.body.enabled).toBe(true);

    const createPrize = await agent.post("/api/daily-gift/prizes").send({
      title: "+2 дня",
      type: "days",
      value: "2",
      description: "Тест",
      weight: 10,
      active: true,
    });
    expect(createPrize.status).toBe(200);
    const prizeId = createPrize.body.id as string;

    const updatePrize = await agent.put(`/api/daily-gift/prizes/${prizeId}`).send({
      title: "+3 дня",
      type: "days",
      value: "3",
      description: "Обновлено",
      weight: 20,
      active: true,
    });
    expect(updatePrize.status).toBe(200);
    expect(updatePrize.body.value).toBe("3");

    const listPrizes = await agent.get("/api/daily-gift/prizes");
    expect(listPrizes.status).toBe(200);
    expect(listPrizes.body.prizes.some((p: { id: string }) => p.id === prizeId)).toBe(true);

    const todayKey = getGiftDayKey();
    const schedAdd = await agent.post("/api/daily-gift/schedules").send({
      day_key: todayKey,
      prize_id: prizeId,
    });
    expect(schedAdd.status).toBe(200);

    const queueRes = await agent.put("/api/daily-gift/queue").send({
      prize_ids: [prizeId],
      queue_index: 0,
    });
    expect(queueRes.status).toBe(200);

    // Perform a claim then check report and reset-user-claim
    const claim = await claimDailyGift(610001, u.id);
    expect(claim.ok).toBe(true);

    const reportRes = await agent.get("/api/daily-gift/report");
    expect(reportRes.status).toBe(200);
    expect(reportRes.body.claims.length).toBeGreaterThanOrEqual(1);

    const resetClaim = await agent.post("/api/daily-gift/reset-user-claim").send({
      tg_user_id: 610001,
      day_key: todayKey,
    });
    expect(resetClaim.status).toBe(200);
    expect(resetClaim.body.ok).toBe(true);

    const remindRes = await agent.post("/api/daily-gift/send-reminder").send({
      tg_user_ids: [610001],
    });
    expect(remindRes.status).toBe(200);
    expect(remindRes.body.total).toBe(1);

    const schedDel = await agent.delete(`/api/daily-gift/schedules/${todayKey}`);
    expect(schedDel.status).toBe(200);

    const delPrize = await agent.delete(`/api/daily-gift/prizes/${prizeId}`);
    expect(delPrize.status).toBe(200);
    mutateDailyGiftStore((s) => {
      s.claims = [];
      s.schedules = [];
    });
  });

  it("covers deviceLimit admin endpoints (settings, limit, limit-all, devices CRUD, add-slots, limit-total, reset-devices, purchases, events, diagnose)", async () => {
    const u = createUser({
      name: "DevAdminUser",
      tg_id: "610002",
      total_gb: 50,
      expiry_time: Date.now() + 20 * 86400_000,
    });

    expect((await agent.get("/api/device-limit")).status).toBe(200);
    expect(
      (await agent.put("/api/device-limit/settings").send({ enabled: true, limit_scope: "selected", default_slots: 2 }))
        .status,
    ).toBe(200);

    expect(
      (await agent.put(`/api/device-limit/subscriptions/${u.id}/limit`).send({ enabled: true })).status,
    ).toBe(200);

    expect((await agent.put("/api/device-limit/subscriptions/limit-all").send({ enabled: true })).status).toBe(
      200,
    );

    expect((await agent.get("/api/device-limit/subscriptions")).status).toBe(200);
    expect((await agent.get(`/api/device-limit/subscriptions/${u.id}/devices`)).status).toBe(200);

    const addDev = await agent.post(`/api/device-limit/subscriptions/${u.id}/devices`).send({ name: "Laptop" });
    expect(addDev.status).toBe(201);
    const devId = addDev.body.slot?.id ?? addDev.body.device?.id ?? addDev.body.devices?.slots?.[0]?.id;
    expect(devId).toBeTruthy();

    expect(
      (await agent.patch(`/api/device-limit/subscriptions/${u.id}/devices/${devId}/rename`).send({ name: "Work Mac" }))
        .status,
    ).toBe(200);

    expect((await agent.post(`/api/device-limit/subscriptions/${u.id}/add-slots`).send({ count: 1 })).status).toBe(200);
    expect((await agent.put(`/api/device-limit/subscriptions/${u.id}/limit-total`).send({ total: 5 })).status).toBe(200);

    expect((await agent.delete(`/api/device-limit/subscriptions/${u.id}/devices/${devId}`)).status).toBe(200);
    expect((await agent.post(`/api/device-limit/subscriptions/${u.id}/reset-devices`)).status).toBe(200);
    expect((await agent.post("/api/device-limit/reset-initial").send({ user_id: 999999 })).status).toBe(404);
    expect((await agent.post("/api/device-limit/reset-initial").send({ user_id: u.id, clear_devices: true })).status).toBe(200);

    expect((await agent.get("/api/device-limit/purchases")).status).toBe(200);
    expect((await agent.get("/api/device-limit/events")).status).toBe(200);
    expect((await agent.post("/api/device-limit/diagnose/connections-scan")).status).toBe(200);
  });

  it("covers surveys lifecycle (create draft, get, send, archive, export.csv, delete draft)", async () => {
    const u = createUser({
      name: "SurveyUser",
      tg_id: "610003",
      total_gb: 20,
      expiry_time: Date.now() + 20 * 86400_000,
    });

    const draftRes = await agent.post("/api/communications/surveys").send({
      title: "Опрос качества",
      message_text: "Как вам скорость VPN?",
      allow_feedback: true,
      mode: "single",
      user_id: u.id,
      send: false,
    });
    expect(draftRes.status).toBe(200);
    const surveyId = draftRes.body.survey.id as number;

    expect((await agent.get("/api/communications/surveys")).status).toBe(200);
    expect((await agent.get(`/api/communications/surveys/${surveyId}`)).status).toBe(200);

    const csvRes = await agent.get(`/api/communications/surveys/${surveyId}/export.csv`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers["content-type"]).toContain("text/csv");

    const sendRes = await agent.post(`/api/communications/surveys/${surveyId}/send`);
    expect(sendRes.status).toBe(200);

    const archiveRes = await agent.post(`/api/communications/surveys/${surveyId}/archive`);
    expect(archiveRes.status).toBe(200);

    // Create another draft and delete it
    const draft2 = await agent.post("/api/communications/surveys").send({
      title: "Черновик на удаление",
      message_text: "Текст",
      mode: "single",
      user_id: u.id,
      send: false,
    });
    expect(draft2.status).toBe(200);
    expect((await agent.delete(`/api/communications/surveys/${draft2.body.survey.id}`)).status).toBe(200);
  });

  it("covers webappBanners upload, magic-bytes rejection, path-traversal protection, update, reorder, delete", async () => {
    // Reject non-image magic bytes (even if labeled image/png)
    const fakePng = `data:image/png;base64,${Buffer.from("not-a-real-png-header").toString("base64")}`;
    const badUpload = await agent.post("/api/webapp-banners/upload").send({ image_base64: fakePng });
    expect(badUpload.status).toBe(400);

    // Reject path traversal on public /image/:file
    expect((await agent.get("/api/webapp-banners/image/..%2F..%2Fpackage.json")).status).toBe(404);
    expect((await agent.get("/api/webapp-banners/image/nonexistent.png")).status).toBe(404);

    // Valid PNG upload
    const up = await agent.post("/api/webapp-banners/upload").send({
      image_base64: VALID_PNG_BASE64,
      action_type: "open_tab",
      action_value: "subscription",
      enabled: true,
    });
    expect(up.status).toBe(200);
    const bannerId = up.body.id as string;
    const fileName = String(up.body.image_path ?? "").split("/").pop() ?? "";
    expect(fileName).toBeTruthy();

    // Serve uploaded image publicly
    const imgRes = await agent.get(`/api/webapp-banners/image/${fileName}`);
    expect(imgRes.status).toBe(200);
    expect(imgRes.headers["content-type"]).toContain("image/");

    // Update & bulk reorder/interval
    expect((await agent.put(`/api/webapp-banners/${bannerId}`).send({ enabled: false })).status).toBe(200);
    expect((await agent.put("/api/webapp-banners").send({ interval_sec: 7, order: [bannerId] })).status).toBe(200);
    expect((await agent.get("/api/webapp-banners")).body.interval_sec).toBe(7);

    // Delete
    expect((await agent.delete(`/api/webapp-banners/${bannerId}`)).status).toBe(200);
  });

  it("covers users admin operations (dayminus, reset-traffic, set-traffic, notify-expiry, notify-expired, preview)", async () => {
    const u = createUser({
      name: "OpUser",
      tg_id: "610004",
      total_gb: 50,
      traffic_up: 1024 * 1024 * 100,
      traffic_down: 1024 * 1024 * 400,
      expiry_time: Date.now() + 10 * 86400_000,
    });

    const lowDaysUser = createUser({
      name: "LowDaysUser",
      tg_id: "610099",
      total_gb: 50,
      expiry_time: Date.now() + 2 * 86400_000,
    });
    setPanelUsersDayminusApiKey("secret-dayminus-key-1");

    // Unauthorized without bearer key
    expect((await agent.post("/api/users/dayminus")).status).toBe(401);

    const expBefore = u.expiry_time;
    const lowBefore = lowDaysUser.expiry_time;
    const dmRes = await agent
      .post("/api/users/dayminus")
      .set("Authorization", "Bearer secret-dayminus-key-1");
    expect(dmRes.status).toBe(200);
    expect(getUser(u.id)!.expiry_time).toBeLessThan(expBefore);
    // <= 3 days left must be skipped
    expect(getUser(lowDaysUser.id)!.expiry_time).toBe(lowBefore);

    // set-traffic requires security.manualTrafficAdjust
    expect((await agent.post(`/api/users/${u.id}/set-traffic`).send({ used_gb: 12.5 })).status).toBe(403);
    const curPs = getPanelSettings();
    savePanelSettings({ ...curPs, security: { ...curPs.security, manualTrafficAdjust: true } });

    const setTr = await agent.post(`/api/users/${u.id}/set-traffic`).send({ used_gb: 12.5 });
    expect(setTr.status).toBe(200);
    const afterSet = getUser(u.id)!;
    expect(afterSet.traffic_up + afterSet.traffic_down).toBeGreaterThan(10 * 1073741824);

    const resetTr = await agent.post(`/api/users/${u.id}/reset-traffic`);
    expect(resetTr.status).toBe(200);
    const afterReset = getUser(u.id)!;
    expect(afterReset.traffic_up + afterReset.traffic_down).toBe(0);

    const previewRes = await agent.get(`/api/users/${u.id}/preview`);
    expect(previewRes.status).toBe(200);

    // notify-expiry works for user expiring soon (lowDaysUser has 2 days left)
    const notifExpiry = await agent.post(`/api/users/${lowDaysUser.id}/notify-expiry`);
    expect(notifExpiry.status).toBe(200);

    const expiredUser = createUser({
      name: "ExpiredNotifUser",
      tg_id: "610100",
      total_gb: 20,
      expiry_time: Date.now() - 86400_000,
    });
    const notifExpired = await agent.post(`/api/users/${expiredUser.id}/notify-expired`);
    expect(notifExpired.status).toBe(200);
  });

  it("covers communications segments, refresh-test-subscriptions, auto-broadcasts/run-expiry, and improve-text", async () => {
    const testUser = createUser({
      name: "TestSegUser",
      tg_id: "610005",
      is_test_subscription: 1,
      expiry_time: Date.now() + 2 * 86400_000,
    });

    const segRes = await agent.post("/api/communications/segments").send({
      name: "VIP-сегмент",
      user_ids: [testUser.id],
    });
    expect(segRes.status).toBe(201);
    const segId = segRes.body.segment?.id ?? segRes.body.id;
    expect(segId).toBeTruthy();

    expect((await agent.patch(`/api/communications/segments/${segId}`).send({ name: "VIP-2" })).status).toBe(200);
    expect((await agent.get(`/api/communications/segments/${segId}/users`)).status).toBe(200);

    // Refresh test subscriptions segment (built-in system segment: sys_test_subscriptions / system_key=test_subscriptions)
    const listSegs = await agent.get("/api/communications/segments");
    expect(listSegs.status).toBe(200);
    const segs = Array.isArray(listSegs.body) ? listSegs.body : (listSegs.body.segments ?? []);
    const testSeg = segs.find(
      (s: { id?: string; system_key?: string }) =>
        s.system_key === "test_subscriptions" || s.id === "sys_test_subscriptions",
    );
    expect(testSeg).toBeDefined();
    const refreshRes = await agent.post(`/api/communications/segments/${testSeg.id}/refresh-test-subscriptions`);
    expect(refreshRes.status).toBe(200);
    expect(Array.isArray(refreshRes.body.user_ids)).toBe(true);
    expect(refreshRes.body.user_ids).toContain(testUser.id);

    expect((await agent.delete(`/api/communications/segments/${segId}`)).status).toBe(200);

    // Auto-broadcasts GET/PUT & run-expiry
    expect((await agent.get("/api/communications/auto-broadcasts")).status).toBe(200);
    expect((await agent.put("/api/communications/auto-broadcasts").send({ expiryEnabled: true })).status).toBe(200);
    const runExp = await agent.post("/api/communications/auto-broadcasts/run-expiry");
    expect(runExp.status).toBe(200);

    // improve-text: 503 when Gemini not configured, 200 when mocked
    const noKey = await agent.post("/api/communications/improve-text").send({ text: "Привет всем" });
    expect(noKey.status).toBe(503);

    vi.spyOn(geminiAi, "isGeminiConfigured").mockReturnValue(true);
    vi.spyOn(geminiAi, "generateGeminiText").mockResolvedValue("Привет, друзья! Новое обновление.");
    const okImprove = await agent.post("/api/communications/improve-text").send({ text: "Привет всем" });
    expect(okImprove.status).toBe(200);
    expect(okImprove.body.improved).toContain("обновление");

    // image-prompt: 400 when empty, 503 when unconfigured, 200 JSON and plain-text fallback
    const emptyImg = await agent.post("/api/communications/image-prompt").send({ text: "   " });
    expect(emptyImg.status).toBe(400);

    vi.spyOn(geminiAi, "isGeminiConfigured").mockReturnValueOnce(false);
    const noKeyImg = await agent.post("/api/communications/image-prompt").send({ text: "Скидка 20%" });
    expect(noKeyImg.status).toBe(503);

    vi.spyOn(geminiAi, "generateGeminiText").mockResolvedValueOnce(
      '{"prompt":"Minimalist dark obsidian 3D glowing blue VPN shield with festive glass ribbons, no text --ar 16:9","aspectRatio":"16:9","tip":"Тёмный минималистичный 3D-рендер для Telegram."}',
    );
    const okImgJson = await agent.post("/api/communications/image-prompt").send({
      title: "Новогодняя акция -20%",
      markText: "НГ26",
      text: "<b>Промокод НГ26</b> — скидка 20%!",
    });
    expect(okImgJson.status).toBe(200);
    expect(okImgJson.body.ok).toBe(true);
    expect(okImgJson.body.prompt).toContain("VPN shield");
    expect(okImgJson.body.aspectRatio).toBe("16:9");
    expect(okImgJson.body.tip).toContain("3D-рендер");

    vi.spyOn(geminiAi, "generateGeminiText").mockResolvedValueOnce('"Sleek dark VPN banner render, no text"');
    const okImgPlain = await agent.post("/api/communications/image-prompt").send({ text: "Быстрый VPN" });
    expect(okImgPlain.status).toBe(200);
    expect(okImgPlain.body.prompt).toBe("Sleek dark VPN banner render, no text");
    expect(okImgPlain.body.aspectRatio).toBe("16:9");
  });

  it("covers panelHttps status/validation and panelUpdates check", async () => {
    const statusRes = await agent.get("/api/settings/https/status").set("Host", "panel.example.com");
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.ok).toBe(true);

    // IP literal rejected with 400 domain_is_ip
    const ipErr = await agent.post("/api/settings/https/enable").send({ domain: "198.51.100.10" });
    expect(ipErr.status).toBe(400);
    expect(ipErr.body.error).toBe("domain_is_ip");

    // Invalid domain rejected
    const badDom = await agent.post("/api/settings/https/enable").send({ domain: "not a domain!!" });
    expect(badDom.status).toBe(400);

    // panelUpdates check without touching remote git origin (isolated non-git APP_ROOT)
    const noGitRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vpn-panel-upd-nogit-"));
    try {
      process.env.APP_ROOT = noGitRoot;
      const updRes = await agent.get("/api/settings/updates/check").query({ force: "1" });
      expect(updRes.status).toBe(200);
      expect(updRes.body.ok).toBe(true);
      expect(updRes.body.gitAvailable).toBe(false);
      expect(updRes.body.updateAvailable).toBe(false);

      // POST /apply is explicitly blocked in test/Vitest environment
      const applyRes = await agent.post("/api/settings/updates/apply");
      expect(applyRes.status).toBe(400);
      expect(applyRes.body.error).toBe("disabled_in_test");
    } finally {
      fs.rmSync(noGitRoot, { recursive: true, force: true });
    }
  });
});
