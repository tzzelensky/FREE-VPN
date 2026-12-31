import { beforeEach, beforeAll, afterAll, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../../src/createApp.js";
import {
  createUser,
  getUser,
  getSubscriptionShop,
  setSubscriptionShop,
  listPaymentSessions,
  createPromoCode,
  listShopActivity,
} from "../../src/db.js";
import { calculatePeriodPrice, resolvePurchasePrice } from "../../src/purchaseDiscount.js";
import { onAdminPaymentConfirm } from "../../src/telegram/paymentFlow.js";

describe("Multi-month subscription pricing & fulfillment", () => {
  const prevBypass = process.env.ALLOW_LOCAL_DEV_WEBAPP;
  const prevAdminIds = process.env.TELEGRAM_ADMIN_IDS;
  beforeAll(() => {
    process.env.ALLOW_LOCAL_DEV_WEBAPP = "1";
    process.env.TELEGRAM_ADMIN_IDS = "111111";
    process.env.TELEGRAM_BOT_TOKEN = "123456:fake_token";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, result: { message_id: 12345 } }),
      })),
    );
  });
  afterAll(() => {
    if (prevBypass !== undefined) process.env.ALLOW_LOCAL_DEV_WEBAPP = prevBypass;
    else delete process.env.ALLOW_LOCAL_DEV_WEBAPP;
    if (prevAdminIds !== undefined) process.env.TELEGRAM_ADMIN_IDS = prevAdminIds;
    else delete process.env.TELEGRAM_ADMIN_IDS;
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    const shop = getSubscriptionShop();
    shop.plans = [
      { id: 1, title: "Базовый", price_rub: 100, days: 30, total_gb: 50, device_limit_count: 2 },
      { id: 2, title: "Стандарт", price_rub: 200, days: 30, total_gb: 100, device_limit_count: 3 },
      { id: 3, title: "Премиум", price_rub: 300, days: 30, total_gb: 0, device_limit_count: 5 },
    ];
    setSubscriptionShop(shop);
  });

  describe("calculatePeriodPrice unit tests", () => {
    it("calculates 1 month correctly (no discount)", () => {
      const res = calculatePeriodPrice(200, 1);
      expect(res.months).toBe(1);
      expect(res.baseTotalRub).toBe(200);
      expect(res.periodDiscountPercent).toBe(0);
      expect(res.periodDiscountRub).toBe(0);
      expect(res.periodFinalRub).toBe(200);
    });

    it("calculates 3 months correctly (no discount, 3x base)", () => {
      const res = calculatePeriodPrice(200, 3);
      expect(res.months).toBe(3);
      expect(res.baseTotalRub).toBe(600);
      expect(res.periodDiscountPercent).toBe(0);
      expect(res.periodDiscountRub).toBe(0);
      expect(res.periodFinalRub).toBe(600);
    });

    it("calculates 6 months correctly (10% discount)", () => {
      const res = calculatePeriodPrice(200, 6);
      expect(res.months).toBe(6);
      expect(res.baseTotalRub).toBe(1200);
      expect(res.periodDiscountPercent).toBe(10);
      expect(res.periodDiscountRub).toBe(120);
      expect(res.periodFinalRub).toBe(1080);
    });

    it("calculates 12 months correctly (25% discount)", () => {
      const res = calculatePeriodPrice(200, 12);
      expect(res.months).toBe(12);
      expect(res.baseTotalRub).toBe(2400);
      expect(res.periodDiscountPercent).toBe(25);
      expect(res.periodDiscountRub).toBe(600);
      expect(res.periodFinalRub).toBe(1800);
    });

    it("defaults invalid months to 1 month", () => {
      const res = calculatePeriodPrice(200, 5);
      expect(res.months).toBe(1);
      expect(res.periodFinalRub).toBe(200);
    });
  });

  describe("resolvePurchasePrice with promo codes & multi-month", () => {
    it("calculates multi-month price without promo code", () => {
      const res6 = resolvePurchasePrice({
        tg_user_id: 123456,
        original_price_rub: 100,
        duration_months: 6,
        purchase_kind: "subscription",
      });
      expect(res6.duration_months).toBe(6);
      expect(res6.base_period_rub).toBe(600);
      expect(res6.period_discount_rub).toBe(60);
      expect(res6.final_price_rub).toBe(540);
      expect(res6.discount_percent).toBe(10);

      const res12 = resolvePurchasePrice({
        tg_user_id: 123456,
        original_price_rub: 100,
        duration_months: 12,
        purchase_kind: "subscription",
      });
      expect(res12.duration_months).toBe(12);
      expect(res12.base_period_rub).toBe(1200);
      expect(res12.period_discount_rub).toBe(300);
      expect(res12.final_price_rub).toBe(900);
      expect(res12.discount_percent).toBe(25);
    });

    it("applies percentage promo code on top of multi-month discount", () => {
      createPromoCode({
        name: "Sale 20",
        code: "SALE20",
        type: "percent",
        discount_percent: 20,
        max_activations: 10,
        active: true,
      });

      // 12 months of 100 ₽ = 1200 ₽ base.
      // 25% period discount => 900 ₽.
      // 20% promo on 900 ₽ => 900 - 180 = 720 ₽.
      const res = resolvePurchasePrice({
        tg_user_id: 999999,
        original_price_rub: 100,
        duration_months: 12,
        promo_code: "SALE20",
        purchase_kind: "subscription",
      });

      expect(res.duration_months).toBe(12);
      expect(res.final_price_rub).toBe(720);
      expect(res.promo_calc).toBeDefined();
      expect(res.promo_calc?.discount_rub).toBe(180);
      expect(res.original_price_rub).toBe(1200);
      expect(res.discount_percent).toBe(40); // (1200 - 720) / 1200 = 480 / 1200 = 40%
    });

    it("applies ruble promo code on top of multi-month discount", () => {
      createPromoCode({
        name: "Minus 100",
        code: "MINUS100",
        type: "rub",
        discount_rub: 100,
        max_activations: 10,
        active: true,
      });

      // 6 months of 200 ₽ = 1200 ₽ base.
      // 10% period discount => 1080 ₽.
      // 100 ₽ ruble promo => 980 ₽.
      const res = resolvePurchasePrice({
        tg_user_id: 888888,
        original_price_rub: 200,
        duration_months: 6,
        promo_code: "MINUS100",
        purchase_kind: "subscription",
      });

      expect(res.duration_months).toBe(6);
      expect(res.final_price_rub).toBe(980);
      expect(res.promo_calc?.discount_rub).toBe(100);
    });

    it("applies gift GB/days promo code with multi-month price unchanged", () => {
      createPromoCode({
        name: "Gift GB",
        code: "GIFTGB",
        type: "gb",
        gift_gb: 25,
        max_activations: 10,
        active: true,
      });

      const res = resolvePurchasePrice({
        tg_user_id: 777777,
        original_price_rub: 100,
        duration_months: 6,
        promo_code: "GIFTGB",
        purchase_kind: "subscription",
      });

      expect(res.duration_months).toBe(6);
      expect(res.final_price_rub).toBe(540);
      expect(res.promo_calc?.bonus_gb).toBe(25);
    });

    it("rejects promo code if restricted to specific plans and user chooses another plan", () => {
      createPromoCode({
        name: "VIP Only",
        code: "VIPONLY",
        type: "percent",
        discount_percent: 50,
        apply_plan_ids: [3],
        max_activations: 10,
        active: true,
      });

      expect(() => {
        resolvePurchasePrice({
          tg_user_id: 666666,
          original_price_rub: 100,
          duration_months: 6,
          plan_id: 1, // Not in apply_plan_ids [3]
          promo_code: "VIPONLY",
          purchase_kind: "subscription",
        });
      }).toThrow("promo_plan_not_allowed");
    });
  });

  describe("Fulfillment on admin confirm", () => {
    it("extends existing subscription by days * months and adds traffic", async () => {
      const now = Date.now();
      const existing = createUser({
        name: "Test Client MultiMonth",
        email: "multimonth@tg.vpn",
        tg_id: "123454321",
        total_gb: 50,
        expiry_time: now + 5 * 86_400_000,
        enable: 1,
      });

      const app = createApp();
      // Start payment proof for 6 months
      const dummyB64 = "data:image/jpeg;base64," + Buffer.from("fake-proof-content").toString("base64");
      const res = await request(app)
        .post("/api/mysub/webapp/payment-proof")
        .set("Content-Type", "application/json")
        .send({
          init_data: "local-dev:123454321",
          user_id: existing.id,
          plan_id: 1, // 30 days, 50 GB
          duration_months: 6,
          pay_kind: "subscription",
          photo_base64: dummyB64,
        });

      expect(res.status).toBe(200);

      // Session was created awaiting proof
      const sessions = listPaymentSessions();
      const sess = sessions.find((s) => s.tg_chat_id === 123454321);
      expect(sess).toBeDefined();
      expect(sess?.duration_months).toBe(6);

      // Set status to pending_admin and confirm
      sess!.status = "pending_admin";
      await onAdminPaymentConfirm("cb_123", 111111, sess!.id, { chat: { id: 111 } });

      const updated = getUser(existing.id);
      expect(updated).toBeDefined();
      // 5 days remaining + 6 * 30 days = ~185 days
      const daysAdded = Math.round((updated!.expiry_time - existing.expiry_time) / 86_400_000);
      expect(daysAdded).toBeGreaterThanOrEqual(179);
      expect(daysAdded).toBeLessThanOrEqual(181);
      // Traffic for 6 months: 50 GB * 6 = 300 GB
      expect(updated!.total_gb).toBe(300);

      // Check shop activity log
      const acts = listShopActivity();
      const lastAct = acts[0];
      expect(lastAct).toBeDefined();
      expect(lastAct?.duration_months).toBe(6);
      expect(lastAct?.days).toBe(180);
      expect(lastAct?.total_gb).toBe(300);
    });
  });

  describe("Telegram bot multi-month keyboards & flows", () => {
    it("vpnPlansKeyboard generates duration buttons and 1-month plans with pplan: callbacks", async () => {
      const { vpnPlansKeyboard } = await import("../../src/telegram/paymentFlow.js");
      const kb = vpnPlansKeyboard(1234, 1);
      const rows = kb.inline_keyboard;
      // First 2 rows are duration switch rows
      expect(rows[0][0].text).toContain("• 1 месяц •");
      expect(rows[0][1].text).toContain("3 месяца");
      expect(rows[1][0].text).toContain("6 мес. (−10% 🔥)");
      expect(rows[1][1].text).toContain("12 мес. (−25% 👑)");

      // Plan rows for 1 month use pplan:${id}:${targetUserId}
      expect(rows[2][0].callback_data).toBe("pplan:1:1234");
      expect(rows[2][0].text).toContain("100 ₽");
    });

    it("vpnPlansKeyboard generates recalculated prices and pdur: callbacks for 6 months", async () => {
      const { vpnPlansKeyboard } = await import("../../src/telegram/paymentFlow.js");
      const kb = vpnPlansKeyboard(1234, 6);
      const rows = kb.inline_keyboard;
      expect(rows[0][0].text).toBe("1 месяц");
      expect(rows[1][0].text).toContain("• 6 мес. (−10%) •");

      // Plan 1: 100 ₽ * 6 - 10% = 540 ₽, 50 GB * 6 = 300 GB, 30 * 6 = 180 days
      expect(rows[2][0].callback_data).toBe("pdur:1:6:1234");
      expect(rows[2][0].text).toContain("540 ₽");
      expect(rows[2][0].text).toContain("300 ГБ");
      expect(rows[2][0].text).toContain("180 дн.");
    });

    it("vpnPlansKeyboardForNew generates :new callbacks for duration switch and plans", async () => {
      const { vpnPlansKeyboardForNew } = await import("../../src/telegram/paymentFlow.js");
      const kb = vpnPlansKeyboardForNew(12);
      const rows = kb.inline_keyboard;
      expect(rows[0][0].callback_data).toBe("pchoosedur:1:new");
      expect(rows[1][1].text).toContain("• 12 мес. (−25%) •");

      // Plan 1: 100 ₽ * 12 - 25% = 900 ₽
      expect(rows[2][0].callback_data).toBe("pdur:1:12:new");
      expect(rows[2][0].text).toContain("900 ₽");
      expect(rows[2][0].text).toContain("365 дн.");
    });

    it("onVpnPlanChosen for user with single subscription defaults to extending their existing subscription", async () => {
      const { onVpnPlanChosen } = await import("../../src/telegram/paymentFlow.js");
      const user = createUser({
        name: "Single Sub User",
        email: "singlesub@tg.vpn",
        tg_id: "777666555",
        total_gb: 50,
        expiry_time: Date.now() + 10 * 86_400_000,
        enable: 1,
      });

      // User calls onVpnPlanChosen WITHOUT specifying targetUserId or newSubscriptionName
      await onVpnPlanChosen(777666555, 777666555, 1, undefined, undefined, undefined, undefined, 6);

      const sessions = listPaymentSessions();
      const sess = sessions.find((s) => s.tg_chat_id === 777666555);
      expect(sess).toBeDefined();
      expect(sess?.target_user_id).toBe(user.id);
      expect(sess?.duration_months).toBe(6);
      expect(sess?.new_subscription_name).toBeUndefined();
    });
  });
});
