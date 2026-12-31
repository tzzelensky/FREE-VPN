import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import {
  createUser,
  getPaymentSession,
  getSubscriptionShop,
  markPaymentSessionPendingAdmin,
  setSubscriptionShop,
  startPaymentAwaitingProof,
} from "../../src/db.ts";
import { getUser } from "../../src/db.ts";
import {
  activateGiftAfterPayment,
  applyGiftBuyerBonus,
  attachPendingGiftToSession,
  claimGiftSubscription,
  getGiftBuyerBonusDays,
  isGiftSubscriptionEnabled,
} from "../../src/giftSubscriptionService.ts";
import { listGiftSubscriptions } from "../../src/giftSubscriptionStore.ts";

describe("gift subscription", () => {
  beforeEach(() => {
    resetTestData();
    const shop = getSubscriptionShop();
    setSubscriptionShop({
      ...shop,
      gift_subscription_enabled: true,
      gift_subscription_buyer_bonus_days: 5,
      sales_disabled: false,
    });
  });

  it("enables via shop flag", () => {
    expect(isGiftSubscriptionEnabled()).toBe(true);
    const shop = getSubscriptionShop();
    setSubscriptionShop({ ...shop, gift_subscription_enabled: false });
    expect(isGiftSubscriptionEnabled()).toBe(false);
  });

  it("creates ready gift after payment and claims for friend", () => {
    const buyerTg = 700001;
    const friendTg = 700002;
    const beforeExpiry = Date.now() + 10 * 86400000;
    const buyer = createUser({
      name: "Buyer",
      email: "b@tg.vpn",
      tg_id: String(buyerTg),
      total_gb: 50,
      expiry_time: beforeExpiry,
    });
    const shop = getSubscriptionShop();
    const plan = shop.plans[0];
    expect(plan).toBeTruthy();
    const sessionId = startPaymentAwaitingProof(
      buyerTg,
      buyerTg,
      plan!.id,
      "subscription",
      undefined,
      undefined,
      { username: "buyer" },
      undefined,
      undefined,
      3,
      true,
    );
    const sess = getPaymentSession(sessionId)!;
    attachPendingGiftToSession(sess, 599, { username: "buyer" });
    markPaymentSessionPendingAdmin(sessionId, "webapp");
    const gift = activateGiftAfterPayment(sessionId);
    expect(gift?.status).toBe("ready");
    expect(gift?.duration_months).toBe(3);
    expect(listGiftSubscriptions().length).toBe(1);

    const self = claimGiftSubscription(gift!.token, buyerTg);
    expect(self.ok).toBe(false);
    if (!self.ok) expect(self.error).toBe("self_claim");

    const claimed = claimGiftSubscription(gift!.token, friendTg);
    expect(claimed.ok).toBe(true);
    if (claimed.ok) {
      expect(claimed.user.tg_id).toBe(String(friendTg));
      expect(claimed.gift.status).toBe("claimed");
      expect(claimed.user.name).toContain("Подарок");
    }

    const bonus = applyGiftBuyerBonus(gift!.id);
    expect(bonus.ok).toBe(true);
    if (bonus.ok) {
      expect(bonus.days).toBe(getGiftBuyerBonusDays());
      expect(bonus.user.id).toBe(buyer.id);
      expect(bonus.user.expiry_time).toBeGreaterThan(beforeExpiry);
    }
    expect(applyGiftBuyerBonus(gift!.id).ok).toBe(false);
    expect(getUser(buyer.id)?.expiry_time).toBe(bonus.ok ? bonus.user.expiry_time : beforeExpiry);

    const twice = claimGiftSubscription(gift!.token, 700003);
    expect(twice.ok).toBe(false);
    if (!twice.ok) expect(twice.error).toBe("already_claimed");
  });

  it("GET gift preview is public", async () => {
    const buyerTg = 700010;
    const shop = getSubscriptionShop();
    const plan = shop.plans[0]!;
    const sessionId = startPaymentAwaitingProof(
      buyerTg,
      buyerTg,
      plan.id,
      "subscription",
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      1,
      true,
    );
    const sess = getPaymentSession(sessionId)!;
    const pending = attachPendingGiftToSession(sess, 249);
    markPaymentSessionPendingAdmin(sessionId, "webapp");
    const gift = activateGiftAfterPayment(sessionId)!;
    const res = await request(getTestApp()).get(`/api/mysub/webapp/gift/${gift.token}`);
    expect(res.status).toBe(200);
    expect(res.body.gift.plan_title).toBe(pending.plan_title);
    expect(res.body.gift.status).toBe("ready");
  });
});
