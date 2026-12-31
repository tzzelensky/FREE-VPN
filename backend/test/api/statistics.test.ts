import { createHmac } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import { createUser, updateUserRow } from "../../src/db.js";
import { setPanelBotToken } from "../../src/panelSettings.js";
import { createManualRevenueEntry } from "../../src/paymentSessionLogService.js";
import {
  clearStatisticsStoreForTests,
  recordBotOpen,
  recordWebAppOpen,
} from "../../src/statisticsStore.js";
import { handleTelegramUpdate } from "../../src/telegram/handleUpdate.js";

function buildSignedInitData(botToken: string, user: { id: number; username?: string; first_name?: string; last_name?: string }): string {
  const authDate = Math.floor(Date.now() / 1000);
  const params = new URLSearchParams();
  params.set("auth_date", String(authDate));
  params.set("query_id", "AAHdF6IQAAAAAN0XohDhrOrc");
  params.set("user", JSON.stringify(user));

  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");

  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
  params.set("hash", hash);
  return params.toString();
}

describe("Statistics API & telemetry", () => {
  const app = getTestApp();
  const botToken = "123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11";

  beforeEach(() => {
    resetTestData();
    clearStatisticsStoreForTests();
    setPanelBotToken(botToken);
  });

  it("requires authentication on statistics endpoints", async () => {
    await request(app).get("/api/statistics/overview").expect(401);
    await request(app).get("/api/statistics/visitors").expect(401);
  });

  it("returns empty zeroed overview and empty visitors list initially", async () => {
    const agent = await loginAsAdmin(app);

    const ov = await agent.get("/api/statistics/overview?period=7d").expect(200);
    expect(ov.body.period).toBe("7d");
    expect(ov.body.visits.bot_opens.all).toBe(0);
    expect(ov.body.visits.webapp_opens.all).toBe(0);
    expect(ov.body.visits.total_unique_visitors.all).toBe(0);
    expect(ov.body.revenue.all_rub).toBe(0);
    expect(ov.body.revenue.conversion_pct).toBe(0);

    const vis = await agent.get("/api/statistics/visitors").expect(200);
    expect(vis.body.items).toEqual([]);
    expect(vis.body.total).toBe(0);
  });

  it("collects bot opens from Telegram /start and callback updates and ignores bots", async () => {
    await handleTelegramUpdate({
      update_id: 1,
      message: {
        message_id: 10,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 555001, type: "private" },
        from: { id: 555001, is_bot: false, first_name: "Иван", last_name: "Петров", username: "ivan_p" },
        text: "/start",
      },
    });

    // Rapid callback within 5 min should not double-count bot_opens
    await handleTelegramUpdate({
      update_id: 2,
      callback_query: {
        id: "cb1",
        from: { id: 555001, is_bot: false, first_name: "Иван", last_name: "Петров", username: "ivan_p" },
        data: "home",
        message: { message_id: 11, chat: { id: 555001, type: "private" }, date: Math.floor(Date.now() / 1000) },
      },
    });

    // Explicit second /start should increment bot_opens and bot_starts
    await handleTelegramUpdate({
      update_id: 3,
      message: {
        message_id: 12,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 555001, type: "private" },
        from: { id: 555001, is_bot: false, first_name: "Иван", last_name: "Петров", username: "ivan_p" },
        text: "/start ref_1",
      },
    });

    // Bot user should be ignored
    await handleTelegramUpdate({
      update_id: 4,
      message: {
        message_id: 13,
        date: Math.floor(Date.now() / 1000),
        chat: { id: 999888, type: "private" },
        from: { id: 999888, is_bot: true, first_name: "SomeBot", username: "some_bot" },
        text: "/start",
      },
    });

    const agent = await loginAsAdmin(app);
    const ov = await agent.get("/api/statistics/overview?period=today").expect(200);
    expect(ov.body.visits.bot_opens.today).toBe(2);
    expect(ov.body.visits.bot_unique.today).toBe(1);
    expect(ov.body.visits.total_unique_visitors.all).toBe(1);

    const vis = await agent.get("/api/statistics/visitors").expect(200);
    expect(vis.body.total).toBe(1);
    expect(vis.body.items[0]).toMatchObject({
      tg_id: 555001,
      username: "ivan_p",
      first_name: "Иван",
      last_name: "Петров",
      bot_opens: 2,
      bot_starts: 2,
      webapp_opens: 0,
      channel: "bot",
    });
  });

  it("collects WebApp opens via POST /api/mysub/webapp/profile and tracks both channels", async () => {
    const initData = buildSignedInitData(botToken, {
      id: 777002,
      username: "maria_k",
      first_name: "Мария",
      last_name: "Ким",
    });

    await request(app)
      .post("/api/mysub/webapp/profile")
      .send({ init_data: initData })
      .expect(200);

    // Also open bot
    recordBotOpen({
      tg_id: 777002,
      username: "maria_k",
      first_name: "Мария",
      is_start: true,
    });

    const agent = await loginAsAdmin(app);
    const ov = await agent.get("/api/statistics/overview?period=7d").expect(200);
    expect(ov.body.visits.webapp_opens.d7).toBe(1);
    expect(ov.body.visits.webapp_unique.d7).toBe(1);
    expect(ov.body.visits.bot_opens.d7).toBe(1);
    expect(ov.body.visits.channel_split).toEqual({
      bot_only: 0,
      webapp_only: 0,
      both: 1,
    });

    const vis = await agent.get("/api/statistics/visitors?channel=both").expect(200);
    expect(vis.body.total).toBe(1);
    expect(vis.body.items[0].channel).toBe("both");
    expect(vis.body.items[0].webapp_opens).toBe(1);
    expect(vis.body.items[0].bot_opens).toBe(1);
  });

  it("aggregates revenue, conversion, subscriptions, and supports visitor filtering/sorting", async () => {
    const now = Date.now();
    const uActive = createUser({
      name: "Active Client",
      tg_id: "100001",
      enable: 1,
      expiry_time: now + 10 * 86_400_000,
    });
    const uExpired = createUser({
      name: "Expired Client",
      tg_id: "100002",
      enable: 1,
      expiry_time: now - 86_400_000,
    });
    const uExcluded = createUser({
      name: "Excluded Admin",
      tg_id: "100003",
      enable: 1,
      expiry_time: now + 30 * 86_400_000,
      exclude_from_revenue: 1,
    });
    updateUserRow(uActive.id, { online_snapshot: 1 });

    recordBotOpen({ tg_id: 100001, username: "active_u", first_name: "Алиса", is_start: true, nowMs: now });
    recordWebAppOpen({ tg_id: 100001, username: "active_u", first_name: "Алиса", nowMs: now });
    recordWebAppOpen({ tg_id: 100002, username: "expired_u", first_name: "Борис", nowMs: now });
    recordBotOpen({ tg_id: 100004, username: "guest_u", first_name: "Гость", is_start: true, nowMs: now });

    createManualRevenueEntry({
      user: uActive,
      amount_rub: 500,
      plan_title: "1 месяц",
      completed_at: new Date(now).toISOString(),
    });
    await new Promise((r) => setTimeout(r, 5));
    createManualRevenueEntry({
      user: uActive,
      amount_rub: 300,
      plan_title: "Продление",
      completed_at: new Date(now).toISOString(),
    });
    // Should be excluded because uExcluded.exclude_from_revenue === 1
    expect(
      createManualRevenueEntry({
        user: uExcluded,
        amount_rub: 9999,
        plan_title: "Test",
      }),
    ).toBeNull();

    const agent = await loginAsAdmin(app);
    const ov = await agent.get("/api/statistics/overview?period=7d").expect(200);
    expect(ov.body.revenue.period_rub).toBe(800);
    expect(ov.body.revenue.period_count).toBe(2);
    expect(ov.body.revenue.avg_check_rub).toBe(400);
    expect(ov.body.revenue.paying_users_period).toBe(1);
    expect(ov.body.revenue.conversion_pct).toBe(33.3);
    expect(ov.body.subscriptions.active).toBe(2); // uActive + uExcluded
    expect(ov.body.subscriptions.expired).toBe(1); // uExpired
    expect(ov.body.subscriptions.online_now).toBe(1);

    // Filter by status=active
    const visActive = await agent.get("/api/statistics/visitors?status=active").expect(200);
    expect(visActive.body.total).toBe(1);
    expect(visActive.body.items[0].tg_id).toBe(100001);
    expect(visActive.body.items[0].total_paid_rub).toBe(800);
    expect(visActive.body.items[0].linked_user_id).toBe(uActive.id);

    // Filter by status=none
    const visNone = await agent.get("/api/statistics/visitors?status=none").expect(200);
    expect(visNone.body.total).toBe(1);
    expect(visNone.body.items[0].tg_id).toBe(100004);

    // Search by username
    const visSearch = await agent.get("/api/statistics/visitors?search=@expired_u").expect(200);
    expect(visSearch.body.total).toBe(1);
    expect(visSearch.body.items[0].tg_id).toBe(100002);
    expect(visSearch.body.items[0].subscription_status).toBe("expired");

    // Sort by paid & pagination
    const visPage = await agent.get("/api/statistics/visitors?sort=paid&page=1&limit=2").expect(200);
    expect(visPage.body.total).toBe(3);
    expect(visPage.body.items.length).toBe(2);
    expect(visPage.body.items[0].tg_id).toBe(100001);

    // If a user is later marked exclude_from_revenue=1, visitors list must exclude their payments too
    const uLaterExcluded = createUser({
      name: "Later Excluded",
      tg_id: "100005",
      enable: 1,
      expiry_time: now + 30 * 86_400_000,
    });
    recordBotOpen({ tg_id: 100005, username: "later_excl", first_name: "Тест", is_start: true, nowMs: now });
    createManualRevenueEntry({
      user: uLaterExcluded,
      amount_rub: 1200,
      plan_title: "1 месяц",
      completed_at: new Date(now).toISOString(),
    });
    updateUserRow(uLaterExcluded.id, { exclude_from_revenue: 1 });
    const visExcl = await agent.get("/api/statistics/visitors?search=later_excl").expect(200);
    expect(visExcl.body.total).toBe(1);
    expect(visExcl.body.items[0].total_paid_rub).toBe(0);
    expect(visExcl.body.items[0].payments_count).toBe(0);
  });
});
