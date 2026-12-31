import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetTestData } from "../helpers/app.js";
import * as trafficResetModule from "../../src/trafficReset.js";
import {
  createUser,
  findUsersByTelegramChatId,
  getPaymentSession,
  getSubscriptionShop,
  getUser,
  setGameTicketsPerPurchase,
  setSubscriptionShop,
  setWebAppActiveGame,
  startPaymentAwaitingProof,
  sumDropperTicketsForTgUser,
} from "../../src/db.js";
import { attachPendingGiftToSession } from "../../src/giftSubscriptionService.js";
import { getGiftByPaymentSessionId } from "../../src/giftSubscriptionStore.js";
import { applyConfirmedPaymentSession } from "../../src/services/paymentActivation.js";
import {
  createWhitelistVaultKey,
  getWhitelistVaultSettings,
  saveWhitelistPurchaseSettings,
  saveWhitelistVaultSettings,
} from "../../src/whitelistVaultDb.js";
import { sendTelegramHtml } from "../../src/telegram/api.js";

describe("applyConfirmedPaymentSession direct unit/integration tests", () => {
  beforeEach(() => {
    resetTestData();
    vi.mocked(sendTelegramHtml).mockClear();
    const shop = getSubscriptionShop();
    setSubscriptionShop({
      ...shop,
      enabled: true,
      gift_subscription_enabled: true,
      plans: [
        { id: 1, title: "Базовый 50 ГБ", total_gb: 50, days: 30, price_rub: 299, device_limit_count: 2 },
        { id: 2, title: "Безлимит", total_gb: 0, days: 30, price_rub: 499, device_limit_count: 3 },
      ],
      topup_plans: [
        { id: 1, title: "+25 ГБ", add_gb: 25, price_rub: 149 },
      ],
      combo_offers: [
        {
          id: "combo_wl_1",
          enabled: true,
          title: "Комбо + БС",
          plan_id: 1,
          include_white_lists: true,
          include_topup: false,
          include_device_slot: false,
          discount_percent: 15,
          sort_order: 0,
        },
      ],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("activates is_gift payment session and marks gift ready", async () => {
    const sessionId = startPaymentAwaitingProof(
      910001,
      910001,
      1,
      "subscription",
      undefined,
      undefined,
      { username: "gift_buyer", first_name: "Buyer" },
      undefined,
      undefined,
      1,
      true,
    );
    const sess = getPaymentSession(sessionId)!;
    attachPendingGiftToSession(sess, 299, { username: "gift_buyer", first_name: "Buyer" });

    await applyConfirmedPaymentSession(sess, sessionId);

    const gift = getGiftByPaymentSessionId(sessionId);
    expect(gift).toBeDefined();
    expect(gift!.status).toBe("ready");
    expect(sendTelegramHtml).toHaveBeenCalled();
  });

  it("activates combo payment session with whitelist enabled", async () => {
    const wl = getWhitelistVaultSettings();
    saveWhitelistVaultSettings({
      ...wl,
      enabled: true,
    });
    saveWhitelistPurchaseSettings({
      sale_enabled: true,
      price_rub: 199,
    });
    createWhitelistVaultKey({
      raw_uri: "vless://11111111-2222-3333-4444-555555555555@198.51.100.20:443?type=tcp&security=none#WL-Sale-1",
      name: "WL-Sale-1",
      enabled: true,
      assign_to_subscriptions: true,
      for_sale: true,
    });

    const sessionId = startPaymentAwaitingProof(
      910002,
      910002,
      1,
      "combo",
      undefined,
      undefined,
      { username: "combo_buyer", first_name: "Combo" },
      undefined,
      "combo_wl_1",
    );
    const sess = getPaymentSession(sessionId)!;

    await applyConfirmedPaymentSession(sess, sessionId);

    const users = findUsersByTelegramChatId(910002);
    expect(users.length).toBe(1);
    expect(users[0]!.whitelist_happ_enabled).toBe(1);
    expect(users[0]!.whitelist_active_until).toBeGreaterThan(Date.now());
  });

  it("activates topup payment session, adds GB for limited user and skips unlimited user", async () => {
    const user = createUser({
      name: "TopupClient",
      tg_id: "910003",
      total_gb: 50,
      traffic_up: 10 * 1073741824,
      traffic_down: 35 * 1073741824,
      expiry_time: Date.now() + 15 * 86400_000,
    });

    const sessionId = startPaymentAwaitingProof(910003, 910003, 1, "topup", user.id);
    const sess = getPaymentSession(sessionId)!;

    await applyConfirmedPaymentSession(sess, sessionId);

    const updated = getUser(user.id)!;
    expect(updated.total_gb).toBe(75);

    // Unlimited user (total_gb=0) must remain unlimited (0) on topup
    const unlim = createUser({
      name: "TopupUnlimClient",
      tg_id: "910033",
      total_gb: 0,
      expiry_time: Date.now() + 15 * 86400_000,
    });
    const unlimSessId = startPaymentAwaitingProof(910033, 910033, 1, "topup", unlim.id);
    await applyConfirmedPaymentSession(getPaymentSession(unlimSessId)!, unlimSessId);
    expect(getUser(unlim.id)!.total_gb).toBe(0);
  });

  it("renews existing subscription, resets used traffic to 0, and rebases node raw traffic counters", async () => {
    const baseExp = Date.now() + 5 * 86400_000;
    const user = createUser({
      name: "RenewBaselineClient",
      tg_id: "910005",
      total_gb: 50,
      traffic_up: 12 * 1073741824,
      traffic_down: 30 * 1073741824,
      expiry_time: baseExp,
    });
    vi.spyOn(trafficResetModule, "fetchTrafficBaselineSnapshot").mockResolvedValueOnce({
      xrayByUuid: new Map([[user.vless_uuid.toLowerCase(), { up: 55_000, down: 99_000 }]]),
      hy2ByUuid: new Map([[user.vless_uuid.toLowerCase(), { up: 1_200, down: 3_400 }]]),
    });

    const sessionId = startPaymentAwaitingProof(910005, 910005, 1, "subscription", user.id);
    await applyConfirmedPaymentSession(getPaymentSession(sessionId)!, sessionId);

    const renewed = getUser(user.id)!;
    expect(renewed.expiry_time).toBeGreaterThan(baseExp + 25 * 86400_000);
    expect(renewed.traffic_up).toBe(0);
    expect(renewed.traffic_down).toBe(0);
    expect(renewed.stats_raw_up).toBe(55_000);
    expect(renewed.stats_raw_down).toBe(99_000);
    expect(renewed.hy2_stats_raw_up).toBe(1_200);
    expect(renewed.hy2_stats_raw_down).toBe(3_400);
  });

  it("activates standard subscription and grants roulette tickets when game is active", async () => {
    setWebAppActiveGame("roulette");
    setGameTicketsPerPurchase(3);

    const sessionId = startPaymentAwaitingProof(
      910004,
      910004,
      1,
      "subscription",
      undefined,
      undefined,
      { username: "ticket_buyer", first_name: "Tickets" },
      undefined,
      undefined,
      1,
    );
    const sess = getPaymentSession(sessionId)!;

    await applyConfirmedPaymentSession(sess, sessionId);

    const users = findUsersByTelegramChatId(910004);
    expect(users.length).toBe(1);
    expect(users[0]!.total_gb).toBe(50);
    expect(sumDropperTicketsForTgUser(910004)).toBe(3);
  });
});
