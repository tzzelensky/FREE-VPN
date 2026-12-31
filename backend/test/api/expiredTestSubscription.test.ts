import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createUser, getSubscriptionShop, initDb, setSubscriptionShop, updateUserRow } from "../../src/db.js";
import { isExpiredTestSubscription } from "../../src/routes/mySub.js";
import { getTestApp } from "../helpers/app.js";

describe("expired test subscription visibility in /api/mysub/webapp/profile", () => {
  const prevBypass = process.env.ALLOW_LOCAL_DEV_WEBAPP;
  const prevBotToken = process.env.TELEGRAM_BOT_TOKEN;

  beforeAll(() => {
    initDb();
    process.env.ALLOW_LOCAL_DEV_WEBAPP = "1";
    process.env.TELEGRAM_BOT_TOKEN = "";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        json: async () => ({ ok: false }),
      })),
    );
  });

  afterAll(() => {
    vi.unstubAllGlobals();
    if (prevBypass === undefined) delete process.env.ALLOW_LOCAL_DEV_WEBAPP;
    else process.env.ALLOW_LOCAL_DEV_WEBAPP = prevBypass;
    if (prevBotToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevBotToken;
  });

  it("isExpiredTestSubscription detects only expired or disabled test subscriptions", () => {
    const future = Date.now() + 86_400_000;
    const past = Date.now() - 86_400_000;

    expect(isExpiredTestSubscription({ is_test_subscription: 1, enable: 1, expiry_time: past })).toBe(true);
    expect(isExpiredTestSubscription({ is_test_subscription: 1, enable: 0, expiry_time: future })).toBe(true);
    expect(isExpiredTestSubscription({ is_test_subscription: 1, enable: 1, expiry_time: future })).toBe(false);
    expect(isExpiredTestSubscription({ is_test_subscription: 0, enable: 1, expiry_time: past })).toBe(false);
    expect(isExpiredTestSubscription({ is_test_subscription: 0, enable: 1, expiry_time: future })).toBe(false);
  });

  it("hides expired test subscription and returns empty state in webapp profile", async () => {
    const tgId = 99110011;
    const u = createUser({
      name: "expired_test_user",
      tg_id: String(tgId),
      enable: 1,
      expiry_time: Date.now() - 2 * 86_400_000,
    });
    updateUserRow(u.id, { is_test_subscription: 1 });

    const res = await request(getTestApp())
      .post("/api/mysub/webapp/profile")
      .send({ init_data: `local-dev:${tgId}` })
      .expect(200);

    expect(res.body.subscriptions).toEqual([]);
    expect(res.body.stats_html).toBe("Подписок пока нет.");
  });

  it("hides disabled test subscription in webapp profile", async () => {
    const tgId = 99110022;
    const u = createUser({
      name: "disabled_test_user",
      tg_id: String(tgId),
      enable: 0,
      expiry_time: Date.now() + 86_400_000,
    });
    updateUserRow(u.id, { is_test_subscription: 1 });

    const res = await request(getTestApp())
      .post("/api/mysub/webapp/profile")
      .send({ init_data: `local-dev:${tgId}` })
      .expect(200);

    expect(res.body.subscriptions).toEqual([]);
    expect(res.body.stats_html).toBe("Подписок пока нет.");
  });

  it("keeps active test subscription visible with is_test_subscription flag", async () => {
    const tgId = 99110033;
    const u = createUser({
      name: "active_test_user",
      tg_id: String(tgId),
      enable: 1,
      expiry_time: Date.now() + 86_400_000,
    });
    updateUserRow(u.id, { is_test_subscription: 1 });

    const res = await request(getTestApp())
      .post("/api/mysub/webapp/profile")
      .send({ init_data: `local-dev:${tgId}` })
      .expect(200);

    expect(res.body.subscriptions).toHaveLength(1);
    expect(res.body.subscriptions[0].id).toBe(u.id);
    expect(res.body.subscriptions[0].is_test_subscription).toBe(true);
    expect(res.body.subscriptions[0].stats.subscription_active).toBe(true);
  });

  it("hides expired test subscription while keeping regular (active and expired) subscriptions", async () => {
    const tgId = 99110044;
    const expiredTest = createUser({
      name: "expired_test",
      tg_id: String(tgId),
      enable: 1,
      expiry_time: Date.now() - 2 * 86_400_000,
    });
    updateUserRow(expiredTest.id, { is_test_subscription: 1 });

    const expiredRegular = createUser({
      name: "expired_regular",
      tg_id: String(tgId),
      enable: 1,
      expiry_time: Date.now() - 2 * 86_400_000,
    });
    const activeRegular = createUser({
      name: "active_regular",
      tg_id: String(tgId),
      enable: 1,
      expiry_time: Date.now() + 86_400_000,
    });

    const res = await request(getTestApp())
      .post("/api/mysub/webapp/profile")
      .send({ init_data: `local-dev:${tgId}` })
      .expect(200);

    const ids = (res.body.subscriptions as Array<{ id: number }>).map((s) => s.id);
    expect(ids).toEqual([expiredRegular.id, activeRegular.id]);
    expect(res.body.subscriptions.every((s: { is_test_subscription?: boolean }) => s.is_test_subscription === false)).toBe(true);
  });

  it("treats user with only expired test subscription as having no subscriptions for combo_offers", async () => {
    const prevShop = getSubscriptionShop();
    try {
      setSubscriptionShop({
        ...prevShop,
        combo_offers: [
          {
            id: "combo-expired-test-check",
            enabled: true,
            title: "Combo Test",
            plan_id: prevShop.plans[0]?.id ?? 1,
            include_white_lists: false,
            include_device_slot: true,
            include_topup: false,
            discount_percent: 10,
          },
        ],
      });

      const tgId = 99110055;
      const u = createUser({
        name: "expired_test_combo",
        tg_id: String(tgId),
        enable: 1,
        expiry_time: Date.now() - 86_400_000,
      });
      updateUserRow(u.id, { is_test_subscription: 1 });

      const res = await request(getTestApp())
        .post("/api/mysub/webapp/profile")
        .send({ init_data: `local-dev:${tgId}` })
        .expect(200);

      expect(res.body.subscriptions).toEqual([]);
      expect(res.body.combo_offers).toHaveLength(1);
      expect(res.body.combo_offers[0].eligible_subscription_ids).toEqual([]);
      expect(res.body.combo_offers[0].preferred_subscription_id).toBeNull();
      expect(res.body.combo_offers[0].for_subscription_hint).toBeNull();
    } finally {
      setSubscriptionShop(prevShop);
    }
  });
});
