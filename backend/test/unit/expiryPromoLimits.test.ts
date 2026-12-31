import { beforeEach, describe, expect, it } from "vitest";
import { resetTestData } from "../helpers/app.js";
import {
  applyPromoBonusesToUser,
  claimPaymentSessionForProcessing,
  createPromoCode,
  createUser,
  extendExpiryMs,
  findPromoCodeUsageBySessionId,
  getUser,
  listPromoCodeUsages,
  markPaymentSessionPendingAdmin,
  paidExtendExpiryMs,
  promoUsageCountsTowardLimit,
  registerPromoCodeUsage,
  snapExpiryTimeToNoonLocal,
  startPaymentAwaitingProof,
  validatePromoCodeForUser,
} from "../../src/db.js";
import { archiveAndDeletePaymentSession } from "../../src/paymentSessionLogService.js";
import { applyRoulettePrize } from "../../src/rouletteGame.js";

describe("extendExpiryMs / unlimited", () => {
  beforeEach(() => {
    resetTestData();
  });

  it("keeps unlimited (0) when granting days", () => {
    expect(extendExpiryMs(0, 7)).toBe(0);
    expect(extendExpiryMs(-1, 30)).toBe(0);
  });

  it("extends finite expiry from max(now, current)", () => {
    const now = Date.UTC(2026, 5, 15, 8, 0, 0);
    const current = Date.UTC(2026, 5, 20, 12, 0, 0);
    const next = extendExpiryMs(current, 5, now);
    expect(next).toBe(Date.UTC(2026, 5, 25, 12, 0, 0));
  });

  it("applyPromoBonusesToUser does not convert unlimited to limited", () => {
    const u = createUser({
      name: "unlim",
      expiry_time: 0,
      total_gb: 50,
      enable: 1,
      tg_id: "900001",
    });
    const after = applyPromoBonusesToUser(u.id, 0, 14);
    expect(after?.expiry_time).toBe(0);
  });

  it("roulette subscription_days leaves unlimited expiry at 0", () => {
    const u = createUser({
      name: "roulette-unlim",
      expiry_time: 0,
      total_gb: 100,
      enable: 1,
      tg_id: "900002",
    });
    const result = applyRoulettePrize(
      900002,
      {
        id: "p1",
        title: "+10 дней",
        type: "subscription_days",
        value: 10,
        chance_percent: 100,
        active: true,
        color: "#000",
        icon: "",
        win_text: "",
        sort_order: 0,
        archived: false,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      1,
      u.id,
    );
    expect(result.status).toBe("success");
    expect(getUser(u.id)?.expiry_time).toBe(0);
  });
});

describe("snapExpiryTimeToNoonLocal UTC", () => {
  it("returns same UTC noon regardless of process TZ", () => {
    const sample = Date.parse("2026-03-10T23:30:00.000Z");
    const prev = process.env.TZ;
    process.env.TZ = "Asia/Tokyo";
    const a = snapExpiryTimeToNoonLocal(sample);
    process.env.TZ = "America/Los_Angeles";
    const b = snapExpiryTimeToNoonLocal(sample);
    if (prev === undefined) delete process.env.TZ;
    else process.env.TZ = prev;
    expect(a).toBe(b);
    expect(a).toBe(Date.UTC(2026, 2, 10, 12, 0, 0, 0));
  });
});

describe("promo usage limits: orphan reserved", () => {
  beforeEach(() => {
    resetTestData();
  });

  it("orphan reserved without live session does not count; applied does", () => {
    const promo = createPromoCode({
      name: "once",
      code: "ONCE1",
      type: "percent",
      discount_percent: 10,
      max_uses_total: 1,
      one_time_per_user: false,
    });
    const orphan = registerPromoCodeUsage({
      code: promo.code,
      tg_user_id: 700001,
      session_id: "dead-session",
      status: "reserved",
    });
    expect(promoUsageCountsTowardLimit(orphan)).toBe(false);
    // orphan must not block
    expect(() => validatePromoCodeForUser("ONCE1", 700002)).not.toThrow();

    registerPromoCodeUsage({
      code: promo.code,
      tg_user_id: 700003,
      status: "applied",
    });
    expect(() => validatePromoCodeForUser("ONCE1", 700004)).toThrow(/promo_limit_reached/);
  });

  it("dropping awaiting_proof releases reserved promo usage", () => {
    createPromoCode({
      name: "slot",
      code: "SLOT1",
      type: "percent",
      discount_percent: 5,
      max_uses_total: 1,
      one_time_per_user: false,
    });
    const sid = startPaymentAwaitingProof(800001, 800001, 1, "subscription");
    registerPromoCodeUsage({
      code: "SLOT1",
      tg_user_id: 800001,
      session_id: sid,
      status: "reserved",
    });
    expect(() => validatePromoCodeForUser("SLOT1", 800099)).toThrow(/promo_limit_reached/);

    // new awaiting_proof for same chat drops old session + reserved
    startPaymentAwaitingProof(800001, 800001, 1, "subscription");
    expect(() => validatePromoCodeForUser("SLOT1", 800099)).not.toThrow();
  });

  it("reserved with live pending_admin session still counts", () => {
    createPromoCode({
      name: "live",
      code: "LIVE1",
      type: "percent",
      discount_percent: 5,
      max_uses_total: 1,
      one_time_per_user: false,
    });
    const sid = startPaymentAwaitingProof(810001, 810001, 1, "subscription");
    registerPromoCodeUsage({
      code: "LIVE1",
      tg_user_id: 810001,
      session_id: sid,
      status: "reserved",
    });
    markPaymentSessionPendingAdmin(sid, "proof-file");
    expect(() => validatePromoCodeForUser("LIVE1", 810099)).toThrow(/promo_limit_reached/);
  });
});

describe("claimPaymentSessionForProcessing idempotency", () => {
  beforeEach(() => {
    resetTestData();
  });

  it("second claim returns undefined", () => {
    const sid = startPaymentAwaitingProof(820001, 820001, 1, "subscription");
    markPaymentSessionPendingAdmin(sid, "proof-file");
    const first = claimPaymentSessionForProcessing(sid);
    const second = claimPaymentSessionForProcessing(sid);
    expect(first?.id).toBe(sid);
    expect(first?.status).toBe("confirming");
    expect(second).toBeUndefined();
  });
});

describe("paidExtendExpiryMs", () => {
  it("counts from now when expiry_time <= 0 (paid path)", () => {
    const now = Date.UTC(2026, 6, 1, 9, 0, 0);
    const r = paidExtendExpiryMs(0, 30, now);
    expect(r.startedFromUnset).toBe(true);
    expect(r.expiry).toBe(Date.UTC(2026, 6, 31, 12, 0, 0));
    expect(r.expiry).toBeGreaterThan(0);
  });

  it("extends finite paid expiry from max(now, current)", () => {
    const now = Date.UTC(2026, 6, 1, 9, 0, 0);
    const current = Date.UTC(2026, 6, 10, 12, 0, 0);
    const r = paidExtendExpiryMs(current, 5, now);
    expect(r.startedFromUnset).toBe(false);
    expect(r.expiry).toBe(Date.UTC(2026, 6, 15, 12, 0, 0));
  });
});

describe("promo reserved → applied after payment confirm", () => {
  beforeEach(() => {
    resetTestData();
  });

  it("full path: reserve, confirm archive, next user hits limit", () => {
    const promo = createPromoCode({
      name: "once-pay",
      code: "ONCEPAY",
      type: "percent",
      discount_percent: 15,
      max_uses_total: 1,
      one_time_per_user: false,
    });
    const sid = startPaymentAwaitingProof(830001, 830001, 1, "subscription");
    registerPromoCodeUsage({
      code: promo.code,
      tg_user_id: 830001,
      session_id: sid,
      status: "reserved",
      bonus_days: 0,
    });
    expect(findPromoCodeUsageBySessionId(sid)?.status).toBe("reserved");
    expect(() => validatePromoCodeForUser("ONCEPAY", 830099)).toThrow(/promo_limit_reached/);

    markPaymentSessionPendingAdmin(sid, "proof");
    claimPaymentSessionForProcessing(sid);
    archiveAndDeletePaymentSession(sid, "confirmed");

    const usages = listPromoCodeUsages(promo.id);
    expect(usages).toHaveLength(1);
    expect(usages[0]?.status).toBe("applied");
    expect(promoUsageCountsTowardLimit(usages[0]!)).toBe(true);
    // сессия удалена, но applied всё ещё блокирует лимит
    expect(() => validatePromoCodeForUser("ONCEPAY", 830099)).toThrow(/promo_limit_reached/);
  });

  it("combo activation marks promo code applied", async () => {
    const promo = createPromoCode({
      name: "combo-promo",
      code: "COMBOPROMO",
      type: "percent",
      discount_percent: 10,
      max_uses_total: 1,
      one_time_per_user: false,
    });
    const sid = "sess_combo_test_1";
    registerPromoCodeUsage({
      code: promo.code,
      tg_user_id: 840001,
      session_id: sid,
      status: "reserved",
      bonus_days: 0,
    });
    expect(findPromoCodeUsageBySessionId(sid)?.status).toBe("reserved");

    const u = createUser({
      name: "combo-user",
      tg_id: "840001",
      total_gb: 0,
      expiry_time: 0,
      enable: 1,
    });

    const { activateComboPaymentSession } = await import("../../src/comboSubscriptionService.js");
    const { getSubscriptionShop, setSubscriptionShop } = await import("../../src/db.js");

    const shop = getSubscriptionShop();
    const offer = {
      id: "combo-test-1",
      enabled: true,
      title: "Тест комбо",
      plan_id: 1 as const,
      include_white_lists: false,
      include_device_slot: false,
      include_topup: true,
      topup_plan_id: 1 as const,
      discount_percent: 15,
    };
    setSubscriptionShop({
      ...shop,
      plans: shop.plans.map((p) => (p.id === 1 ? { ...p, total_gb: 0 } : p)),
      topup_plans: [{ id: 1, title: "+10 ГБ", add_gb: 10, price_rub: 100 }],
      combo_offers: [offer],
    });

    const sess = {
      id: sid,
      payment_type: "combo" as const,
      status: "pending_admin" as const,
      user_id: u.id,
      tg_user_id: 840001,
      tg_chat_id: 840001,
      plan_id: 1 as const,
      amount: 300,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      combo_offer_id: offer.id,
    };

    const res = await activateComboPaymentSession(sess);
    if (!res.ok) console.error("ACTIVATE_COMBO_ERROR:", res.error);
    expect(res.ok).toBe(true);

    // 1. Promo must be marked applied
    expect(findPromoCodeUsageBySessionId(sid)?.status).toBe("applied");

    // 2. Base plan was 0 (unlimited total_gb) -> must NOT be reduced to 10 GB
    const fresh = getUser(u.id);
    expect(fresh?.total_gb).toBe(0);
  });
});
