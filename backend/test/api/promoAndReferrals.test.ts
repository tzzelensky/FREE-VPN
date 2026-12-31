import { beforeEach, describe, expect, it } from "vitest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin, type AuthedAgent } from "../helpers/auth.js";
import {
  createUser,
  grantRoulettePurchaseDiscount,
  registerPromoCodeUsage,
  setReferralInvite,
  getReferralProgram,
  setReferralProgram,
} from "../../src/db.js";

describe("Promo codes restrictions, Referral Program admin API, and Purchase Discounts API", () => {
  let agent: AuthedAgent;

  beforeEach(async () => {
    resetTestData();
    agent = await loginAsAdmin(getTestApp());
  });

  it("enforces promo restrictions (new_users_only, without_subscriptions_only, apply_plan_ids, max_uses_per_user), duplicate, report, CSV & XLSX", async () => {
    const existingSubUser = createUser({
      name: "ExistingClient",
      tg_id: "810001",
      total_gb: 30,
      expiry_time: Date.now() + 20 * 86400_000,
    });
    expect(existingSubUser.id).toBeGreaterThan(0);

    // 1. Create promo restricted to plan_id=2, without_subscriptions_only, max_uses_per_user=1
    const createdRes = await agent.post("/api/promo-codes").send({
      name: "Новичкам 20%",
      code: "NEW20",
      type: "percent",
      discount_percent: 20,
      without_subscriptions_only: true,
      new_users_only: true,
      apply_plan_ids: [2],
      max_uses_per_user: 1,
    });
    expect(createdRes.status).toBe(201);
    const promoId = createdRes.body.id as string;

    // Preview for wrong plan -> 409 promo_plan_not_allowed
    const badPlan = await agent.post("/api/promo-codes/preview").send({
      code: "NEW20",
      tg_user_id: 810999,
      original_price_rub: 500,
      plan_id: 1,
    });
    expect(badPlan.status).toBe(409);
    expect(badPlan.body.error).toBe("promo_plan_not_allowed");

    // Preview for user with existing subscription -> 400/409 rejected
    const hasSub = await agent.post("/api/promo-codes/preview").send({
      code: "NEW20",
      tg_user_id: 810001,
      original_price_rub: 500,
      plan_id: 2,
    });
    expect(hasSub.status).toBeGreaterThanOrEqual(400);

    // Preview for fresh user on plan 2 -> 200 with 20% discount
    const okPreview = await agent.post("/api/promo-codes/preview").send({
      code: "NEW20",
      tg_user_id: 810999,
      original_price_rub: 500,
      plan_id: 2,
    });
    expect(okPreview.status).toBe(200);
    expect(okPreview.body.final_price_rub).toBe(400);
    expect(okPreview.body.discount_rub).toBe(100);

    // Record usage -> next preview hits max_uses_per_user
    registerPromoCodeUsage({
      code: "NEW20",
      tg_user_id: 810999,
      plan_id: 2,
      original_price_rub: 500,
      final_price_rub: 400,
      discount_rub: 100,
      status: "applied",
    });
    const usedAgain = await agent.post("/api/promo-codes/preview").send({
      code: "NEW20",
      tg_user_id: 810999,
      original_price_rub: 500,
      plan_id: 2,
    });
    expect(usedAgain.status).toBeGreaterThanOrEqual(400);

    // Duplicate promo
    const dupRes = await agent.post(`/api/promo-codes/${promoId}/duplicate`).send({ code: "NEW20_B" });
    expect(dupRes.status).toBe(201);
    expect(dupRes.body.code).toBe("NEW20_B");

    // Report + CSV + XLSX
    const reportRes = await agent.get(`/api/promo-codes/${promoId}/report`);
    expect(reportRes.status).toBe(200);
    expect(reportRes.body.promo.usages_count).toBe(1);
    expect(reportRes.body.promo.sum_discount_rub).toBe(100);

    const csvRes = await agent.get(`/api/promo-codes/${promoId}/export.csv`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers["content-type"]).toContain("text/csv");
    expect(csvRes.text).toContain("NEW20");

    const xlsxRes = await agent.get(`/api/promo-codes/${promoId}/export.xlsx`).buffer(true);
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers["content-type"]).toContain("spreadsheetml");
    expect(Number(xlsxRes.headers["content-length"] ?? 0)).toBeGreaterThan(100);
  });

  it("tests referralProgram admin-gift, confirm-purchase, reject, stats, events, and CSV/XLSX exports", async () => {
    const curRef = getReferralProgram();
    setReferralProgram({ ...curRef, enabled: true, reward_days: 7, reward_gb: 10 });

    const inviter = createUser({
      name: "InviterUser",
      tg_id: "820001",
      total_gb: 30,
      expiry_time: Date.now() + 20 * 86400_000,
    });
    const unlimUser = createUser({
      name: "UnlimUser",
      tg_id: "820002",
      total_gb: 0,
      expiry_time: Date.now() + 20 * 86400_000,
    });
    const noTgUser = createUser({
      name: "NoTgUser",
      total_gb: 20,
      expiry_time: Date.now() + 20 * 86400_000,
    });

    // Admin gift validation errors (unlimited GB, no tg_id, unknown user)
    const badGift = await agent.post("/api/referral-program/admin-gift").send({
      user_ids: [unlimUser.id, noTgUser.id, 99999],
      kind: "gb",
      amount: 5,
    });
    expect(badGift.status).toBe(400);
    expect(badGift.body.errors.map((e: { error: string }) => e.error).sort()).toEqual([
      "user_no_tg_id",
      "user_not_found",
      "user_unlimited_gb",
    ]);

    // Valid admin-gift (days)
    const okGift = await agent.post("/api/referral-program/admin-gift").send({
      user_id: inviter.id,
      kind: "days",
      amount: 5,
      admin_comment: "Бонус за лояльность",
    });
    expect(okGift.status).toBe(200);
    expect(okGift.body.ok).toBe(true);
    expect(okGift.body.queued).toBe(1);

    // Record two pending referral invites: confirm one, reject the other
    setReferralInvite(820100, inviter.id);
    setReferralInvite(820101, inviter.id);

    const confirmRes = await agent.post("/api/referral-program/invites/820100/confirm-purchase");
    expect(confirmRes.status).toBe(200);
    expect(confirmRes.body.ok).toBe(true);

    const rejectRes = await agent.post("/api/referral-program/invites/820101/reject");
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.ok).toBe(true);

    // Stats, events, report, exports
    const statsRes = await agent.get("/api/referral-program/stats");
    expect(statsRes.status).toBe(200);

    const eventsRes = await agent.get("/api/referral-program/events");
    expect(eventsRes.status).toBe(200);
    expect(Array.isArray(eventsRes.body.entries)).toBe(true);

    const csvRes = await agent.get("/api/referral-program/export/events.csv");
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers["content-type"]).toContain("text/csv");

    const xlsxRes = await agent.get("/api/referral-program/export/events.xlsx");
    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers["content-type"]).toContain("spreadsheetml");
  });

  it("tests purchaseDiscounts list, delete by id, and delete by tgUserId", async () => {
    const disc1 = grantRoulettePurchaseDiscount(830001, 15, 1, { source_label: "Скидка 15%" });
    grantRoulettePurchaseDiscount(830002, 25, 2, { source_label: "Скидка 25%" });

    const list1 = await agent.get("/api/purchase-discounts");
    expect(list1.status).toBe(200);
    expect(JSON.stringify(list1.body)).toContain("830001");

    const delOne = await agent.delete(`/api/purchase-discounts/${disc1.id}`);
    expect(delOne.status).toBe(200);
    expect(delOne.body.ok).toBe(true);

    const delMiss = await agent.delete("/api/purchase-discounts/nonexistent_id");
    expect(delMiss.status).toBe(404);

    const delUser = await agent.delete("/api/purchase-discounts/user/830002");
    expect(delUser.status).toBe(200);
    expect(delUser.body.removed).toBeGreaterThanOrEqual(1);
  });
});
