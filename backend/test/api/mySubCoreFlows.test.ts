import { createHmac } from "node:crypto";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import {
  addRouletteGbToPiggy,
  createUser,
  getRouletteTicketShop,
  getSubscriptionShop,
  getUser,
  grantDropperTicketsToUserIds,
  saveRoulettePrizes,
  setRouletteTicketShop,
  setSubscriptionShop,
  setWebAppActiveGame,
} from "../../src/db.js";
import { mutateDailyGiftStore } from "../../src/dailyGiftStore.js";
import { getGiftDayKey } from "../../src/dailyGiftService.js";
import { setDeviceLimitSettings } from "../../src/deviceLimitStore.js";
import { upsertPaymentSessionLog } from "../../src/paymentSessionLogStore.js";
import { sendTelegramHtml } from "../../src/telegram/api.js";

const TEST_BOT_TOKEN = "445566778:TEST_MYSUB_CORE_TOKEN";

function signInitData(tgId: number, username = "client_user"): string {
  const params: Record<string, string> = {
    auth_date: String(Math.floor(Date.now() / 1000)),
    user: JSON.stringify({ id: tgId, first_name: "Client", username }),
  };
  const keys = Object.keys(params).sort();
  const dataCheckString = keys.map((k) => `${k}=${params[k]}`).join("\n");
  const secret = createHmac("sha256", "WebAppData").update(TEST_BOT_TOKEN).digest();
  const hash = createHmac("sha256", secret).update(dataCheckString).digest("hex");
  return new URLSearchParams({ ...params, hash }).toString();
}

function signAvatar(tgId: number, expSec: number, secret = TEST_BOT_TOKEN): string {
  const payload = `${tgId}.${expSec}`;
  const sig = createHmac("sha256", secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

describe("WebApp mySub core flows", () => {
  const origToken = process.env.TELEGRAM_BOT_TOKEN;

  beforeEach(() => {
    resetTestData();
    process.env.TELEGRAM_BOT_TOKEN = TEST_BOT_TOKEN;
    vi.mocked(sendTelegramHtml).mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (origToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = origToken;
  });

  it("POST /api/mysub/webapp/claim-test grants free test once and rejects repeat claim", async () => {
    const shop = getSubscriptionShop();
    setSubscriptionShop({
      ...shop,
      enabled: true,
      test_plan: {
        ...shop.test_plan,
        enabled: true,
        is_free: true,
        days: 3,
        total_gb: 5,
        price_rub: 0,
      },
    });
    const app = getTestApp();
    const initData = signInitData(701001, "free_tester");

    const first = await request(app).post("/api/mysub/webapp/claim-test").send({ init_data: initData });
    expect(first.status).toBe(200);
    expect(first.body.ok).toBe(true);
    expect(first.body.user_id).toBeGreaterThan(0);

    // Repeat claim must be rejected with 403 not_eligible
    const second = await request(app).post("/api/mysub/webapp/claim-test").send({ init_data: initData });
    expect(second.status).toBe(403);
    expect(second.body.error).toBe("not_eligible");
  });

  it("POST /api/mysub/webapp/daily-gift/claim|reminder|seen enforces ownership and single claim per day", async () => {
    const owner = createUser({
      name: "OwnerSub",
      tg_id: "702001",
      total_gb: 10,
      expiry_time: Date.now() + 10 * 86400_000,
    });
    const other = createUser({
      name: "OtherSub",
      tg_id: "702002",
      total_gb: 10,
      expiry_time: Date.now() + 10 * 86400_000,
    });

    const todayKey = getGiftDayKey();
    mutateDailyGiftStore((store) => {
      store.config = { ...store.config, enabled: true, selection_mode: "scheduled", require_active_subscription: false };
      store.prizes = [
        {
          id: "dg1",
          title: "+2 дня",
          type: "days",
          value: "2",
          description: "Подарок дня",
          weight: 10,
          active: true,
          golden: false,
          max_total_claims: null,
          max_claims_per_user: null,
          claims_count: 0,
          valid_from: null,
          valid_until: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ];
      store.schedules = [{ day_key: todayKey, prize_id: "dg1" }];
      store.day_assignments = [];
      store.claims = [];
    });

    const app = getTestApp();
    const ownerInit = signInitData(702001, "owner");

    // IDOR: cannot claim for another user's subscription
    const idorRes = await request(app)
      .post("/api/mysub/webapp/daily-gift/claim")
      .send({ init_data: ownerInit, user_id: other.id });
    expect(idorRes.status).toBe(403);

    // Valid claim
    const beforeExp = owner.expiry_time;
    const claimRes = await request(app)
      .post("/api/mysub/webapp/daily-gift/claim")
      .send({ init_data: ownerInit, user_id: owner.id });
    expect(claimRes.status).toBe(200);
    expect(claimRes.body.ok).toBe(true);
    const afterFirstExp = getUser(owner.id)!.expiry_time;
    expect(afterFirstExp).toBeGreaterThan(beforeExp);

    // Second claim same day is idempotent (no double-credit)
    const dupRes = await request(app)
      .post("/api/mysub/webapp/daily-gift/claim")
      .send({ init_data: ownerInit, user_id: owner.id });
    expect(dupRes.status).toBe(200);
    expect(getUser(owner.id)!.expiry_time).toBe(afterFirstExp);

    // Reminder toggle & seen
    const remRes = await request(app)
      .post("/api/mysub/webapp/daily-gift/reminder")
      .send({ init_data: ownerInit, enabled: true });
    expect(remRes.status).toBe(200);
    expect(remRes.body.reminder_enabled).toBe(true);
    expect(sendTelegramHtml).toHaveBeenCalled();

    const seenRes = await request(app)
      .post("/api/mysub/webapp/daily-gift/seen")
      .send({ init_data: ownerInit });
    expect(seenRes.status).toBe(200);
    expect(seenRes.body.ok).toBe(true);
  });

  it("POST|PATCH|DELETE /api/mysub/webapp/devices/* enforces IDOR protection and slot limits", async () => {
    setDeviceLimitSettings({ enabled: true, limit_scope: "all", default_slots: 2 });
    const owner = createUser({
      name: "DevOwner",
      tg_id: "703001",
      total_gb: 50,
      expiry_time: Date.now() + 20 * 86400_000,
      device_limit_enabled: 1,
      device_limit_count: 2,
    });
    const victim = createUser({
      name: "DevVictim",
      tg_id: "703002",
      total_gb: 50,
      expiry_time: Date.now() + 20 * 86400_000,
      device_limit_enabled: 1,
      device_limit_count: 2,
    });

    const app = getTestApp();
    const ownerInit = signInitData(703001, "dev_owner");

    // IDOR attempts on victim's user_id must all return 403
    expect(
      (await request(app).post("/api/mysub/webapp/devices/add").send({ init_data: ownerInit, user_id: victim.id, label: "Hack" }))
        .status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .patch("/api/mysub/webapp/devices/rename")
          .send({ init_data: ownerInit, user_id: victim.id, device_id: "d1", name: "Hack" })
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .delete("/api/mysub/webapp/devices/remove")
          .send({ init_data: ownerInit, user_id: victim.id, device_id: "d1" })
      ).status,
    ).toBe(403);

    // Add device up to limit (default_slots=2; 1st slot already created, so 2nd succeeds, 3rd hits 400)
    const add1 = await request(app)
      .post("/api/mysub/webapp/devices/add")
      .send({ init_data: ownerInit, user_id: owner.id, label: "iPhone" });
    expect(add1.status).toBe(200);
    const devId = add1.body.device.id as string;
    expect(devId).toBeTruthy();

    // Rename device
    const ren = await request(app)
      .patch("/api/mysub/webapp/devices/rename")
      .send({ init_data: ownerInit, user_id: owner.id, device_id: devId, name: "MacBook Pro" });
    expect(ren.status).toBe(200);

    // Exceeding limit returns 400
    const overLimit = await request(app)
      .post("/api/mysub/webapp/devices/add")
      .send({ init_data: ownerInit, user_id: owner.id, label: "ExtraDev" });
    expect(overLimit.status).toBe(400);

    // Remove device
    const del = await request(app)
      .delete("/api/mysub/webapp/devices/remove")
      .send({ init_data: ownerInit, user_id: owner.id, device_id: devId });
    expect(del.status).toBe(200);
  });

  it("handles roulette history, exchange-piggy, buy-tickets, and notify", async () => {
    setWebAppActiveGame("roulette");
    const ts = getRouletteTicketShop();
    setRouletteTicketShop({
      ...ts,
      enabled: true,
      days_enabled: true,
      days_per_ticket: 3,
      gb_enabled: true,
      gb_per_ticket: 5,
      min_tickets_per_purchase: 1,
      max_tickets_per_purchase: 10,
    });
    saveRoulettePrizes([
      {
        id: "r1",
        title: "+1 день",
        type: "days",
        value: "1",
        chance_percent: 100,
        active: true,
        color: "#22c55e",
        sort_order: 0,
      },
    ]);
    const unlimUser = createUser({
      name: "RouletteUnlim",
      tg_id: "704001",
      total_gb: 0,
      expiry_time: Date.now() + 30 * 86400_000,
    });
    grantDropperTicketsToUserIds([unlimUser.id], 1);

    const app = getTestApp();
    const initData = signInitData(704001, "r_user");

    // Spin -> then notify + history
    const spinRes = await request(app)
      .post("/api/mysub/webapp/roulette/spin")
      .send({ init_data: initData, user_id: unlimUser.id });
    expect(spinRes.status).toBe(200);
    const spinId = spinRes.body.spin.id as number;

    const notifyRes = await request(app)
      .post("/api/mysub/webapp/roulette/notify")
      .send({ init_data: initData, spin_id: spinId });
    expect(notifyRes.status).toBe(200);

    const histRes = await request(app)
      .post("/api/mysub/webapp/roulette/history")
      .send({ init_data: initData });
    expect(histRes.status).toBe(200);
    expect(histRes.body.ok).toBe(true);
    expect(Array.isArray(histRes.body.history)).toBe(true);
    expect(histRes.body.history.length).toBeGreaterThanOrEqual(1);

    // Exchange piggy: not enough GB -> 409; enough GB -> 200
    const piggyFail = await request(app)
      .post("/api/mysub/webapp/roulette/exchange-piggy")
      .send({ init_data: initData, user_id: unlimUser.id });
    expect(piggyFail.status).toBe(409);

    addRouletteGbToPiggy(unlimUser.id, 50);
    const piggyOk = await request(app)
      .post("/api/mysub/webapp/roulette/exchange-piggy")
      .send({ init_data: initData, user_id: unlimUser.id });
    expect(piggyOk.status).toBe(200);
    expect(piggyOk.body.tickets_remaining).toBeGreaterThanOrEqual(1);

    // Buy tickets using subscription_days
    const buyRes = await request(app)
      .post("/api/mysub/webapp/roulette/buy-tickets")
      .send({ init_data: initData, user_id: unlimUser.id, paymentType: "subscription_days", tickets: 2 });
    expect(buyRes.status).toBe(200);
    expect(buyRes.body.tickets_added).toBe(2);
  });

  it("tests payment-status isolation, avatar HMAC+TTL, and referral-reward stub contract", async () => {
    const app = getTestApp();
    const u1Init = signInitData(705001, "payer1");
    const u2Init = signInitData(705002, "payer2");

    const nowIso = new Date().toISOString();
    upsertPaymentSessionLog({
      id: "sess_status_1",
      tg_user_id: 705001,
      tg_chat_id: 705001,
      tg_username: "payer1",
      tg_first_name: "Payer",
      pay_kind: "subscription",
      channel: "webapp",
      status: "pending_admin",
      amount_rub: 299,
      plan_id: 1,
      plan_title: "Базовый",
      created_at: nowIso,
      updated_at: nowIso,
    });

    // Owner sees their session
    const ownStatus = await request(app)
      .get("/api/mysub/webapp/payment-status")
      .query({ init_data: u1Init, session_id: "sess_status_1" });
    expect(ownStatus.status).toBe(200);
    expect(ownStatus.body.session_id).toBe("sess_status_1");
    expect(ownStatus.body.amount_rub).toBe(299);

    // Another user cannot query owner's session_id
    const foreignStatus = await request(app)
      .get("/api/mysub/webapp/payment-status")
      .query({ init_data: u2Init, session_id: "sess_status_1" });
    expect(foreignStatus.status).toBe(200);
    expect(foreignStatus.body.session_id).toBeNull();

    // Avatar HMAC & TTL
    expect((await request(app).get("/api/mysub/webapp/avatar")).status).toBe(401);
    const expiredToken = signAvatar(705001, Math.floor(Date.now() / 1000) - 60);
    expect((await request(app).get("/api/mysub/webapp/avatar").query({ t: expiredToken })).status).toBe(401);

    const forgedToken = signAvatar(705001, Math.floor(Date.now() / 1000) + 3600, "wrong-secret");
    expect((await request(app).get("/api/mysub/webapp/avatar").query({ t: forgedToken })).status).toBe(401);

    const validToken = signAvatar(705001, Math.floor(Date.now() / 1000) + 3600);
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true, result: { first_name: "Test" } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const validAvatarRes = await request(app).get("/api/mysub/webapp/avatar").query({ t: validToken });
    expect(validAvatarRes.status).toBe(404); // authenticated, no avatar file_id
    fetchSpy.mockRestore();

    // referral-reward stub contract
    const refStub = await request(app)
      .post("/api/mysub/webapp/referral-reward")
      .send({ init_data: u1Init, reward_id: "rw_1", kind: "days" });
    expect(refStub.status).toBe(400);
    expect(refStub.body).toEqual({ error: "reward_granted_automatically" });
  });
});
