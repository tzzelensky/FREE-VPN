import {
  getPaymentSession,
  getPromoCodeByText,
  getSubscriptionShop,
  isOneTimePromoCode,
  registerPromoCodeUsage,
  startPaymentAwaitingProof,
  deletePaymentSession,
  userHasActiveSubscription,
  type UserRow,
} from "../db.js";
import { isDeviceLimitActiveForUser } from "../deviceLimitEffective.js";
import { createDeviceSlotPurchaseRecord, getDeviceLimitSettings } from "../deviceLimitStore.js";
import {
  attachPendingGiftToSession,
  isGiftSubscriptionEnabled,
} from "../giftSubscriptionService.js";
import {
  archiveAndDeletePaymentSession,
  cancelPendingSessionsForPromoUser,
} from "../paymentSessionLogService.js";
import { resolvePurchasePrice } from "../purchaseDiscount.js";
import { generateSubscriptionName } from "../subscriptionNaming.js";
import { isTestSubscriptionEligible } from "../testSubscription.js";
import {
  buildComboOffersForClient,
  getComboOffer,
  prepareComboPaymentSideEffects,
  validateComboOfferForPurchase,
} from "../comboSubscriptionService.js";
import {
  checkWhitelistPurchaseAllowed,
  createPendingWhitelistPurchase,
  findActiveSubscriptionForTg,
  getWhitelistPurchasePriceRub,
  logWhitelistPurchaseOpened,
} from "../whitelistPurchaseService.js";

export {
  applyConfirmedPaymentSession,
  getPlanRuntimeMeta,
  getTopUpPlanRuntimeMeta,
  planSummary,
  topupSummary,
  expiryDateText,
  type PlanRuntimeMeta,
  type TopUpPlanRuntimeMeta,
} from "./paymentActivation.js";

export type WebappPayKind =
  | "subscription"
  | "topup"
  | "test"
  | "white_lists"
  | "device_slot"
  | "combo"
  | "bulk_subscription_renewal";

export function parseWebappPayKind(raw: unknown): WebappPayKind {
  const s = String(raw ?? "subscription").trim().toLowerCase();
  if (s === "topup") return "topup";
  if (s === "test") return "test";
  if (s === "white_lists") return "white_lists";
  if (s === "device_slot") return "device_slot";
  if (s === "combo") return "combo";
  if (s === "bulk_subscription_renewal") return "bulk_subscription_renewal";
  return "subscription";
}

export function mapPromoErrorToHttp(err: unknown): { status: number; error: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg === "promo_not_found") return { status: 404, error: msg };
  if (msg === "promo_already_used" || msg === "promo_user_limit_reached") {
    return { status: 409, error: msg };
  }
  return { status: 400, error: msg };
}

export type WebappPaymentSessionParams = {
  tgId: number;
  tgProfile: { username?: string; first_name?: string };
  linked: UserRow[];
  target: UserRow | null;
  userId: number;
  planId: number;
  payKind: WebappPayKind;
  comboOfferId: string;
  newSubscriptionName: string;
  promoCode: string;
  isGift: boolean;
  rawUserIds: number[];
  rawDurationMonths: number;
  mode: "proof" | "stars";
};

export type WebappPaymentSessionResult =
  | {
      ok: true;
      sessionId: string;
      promoConsumed: boolean;
      isGift: boolean;
      isBulk: boolean;
    }
  | {
      ok: false;
      status: number;
      error: string;
      message?: string;
    };

export function createWebappPaymentSession(
  params: WebappPaymentSessionParams,
): WebappPaymentSessionResult {
  const {
    tgId,
    tgProfile,
    linked,
    target,
    userId,
    planId,
    payKind,
    comboOfferId,
    newSubscriptionName,
    promoCode,
    isGift,
    rawUserIds,
    rawDurationMonths,
    mode,
  } = params;

  const shop = getSubscriptionShop();

  if (payKind === "combo") {
    if (promoCode) {
      return {
        ok: false,
        status: 400,
        error: "promo_not_allowed_for_combo",
        message: "Промокоды не применяются к комбо.",
      };
    }
    if (!comboOfferId) {
      return { ok: false, status: 400, error: "combo_offer_required" };
    }
    const offer = getComboOffer(comboOfferId);
    if (!offer) {
      return { ok: false, status: 404, error: "combo_not_found" };
    }
    let comboTarget = target;
    if (!comboTarget && !newSubscriptionName && linked.length > 0) {
      const built = buildComboOffersForClient(tgId, linked).find((o) => o.id === offer.id);
      if (built?.preferred_subscription_id) {
        comboTarget = linked.find((u) => u.id === built.preferred_subscription_id) ?? null;
      } else if (linked.length === 1) {
        comboTarget = linked[0] ?? null;
      }
    }
    const autoComboName = generateSubscriptionName({
      tariff: offer.title,
      existingNames: linked.map((u) => u.name),
    });
    const effectiveComboNewName = newSubscriptionName || autoComboName;
    const check = validateComboOfferForPurchase(offer, {
      tg_user_id: tgId,
      target_user_id: comboTarget?.id,
      new_subscription_name: comboTarget
        ? undefined
        : linked.length === 0 || newSubscriptionName
          ? effectiveComboNewName
          : undefined,
    });
    if (!check.ok) {
      return {
        ok: false,
        status: 403,
        error: "combo_not_available",
        message: check.message ?? "Комбо недоступно",
      };
    }
    const sessionId = startPaymentAwaitingProof(
      tgId,
      tgId,
      offer.plan_id,
      "combo",
      comboTarget?.id,
      !comboTarget && (linked.length === 0 || newSubscriptionName)
        ? effectiveComboNewName
        : undefined,
      tgProfile,
      undefined,
      offer.id,
    );
    prepareComboPaymentSideEffects(offer, sessionId, comboTarget ?? undefined);
    return { ok: true, sessionId, promoConsumed: false, isGift: false, isBulk: false };
  }

  if (payKind === "white_lists") {
    logWhitelistPurchaseOpened("webapp", tgId);
    if (promoCode) {
      return { ok: false, status: 400, error: "promo_not_allowed_for_whitelist" };
    }
    const wlUser = target ?? findActiveSubscriptionForTg(tgId, linked);
    if (!wlUser) {
      return { ok: false, status: 403, error: "no_active_subscription" };
    }
    const check = checkWhitelistPurchaseAllowed(wlUser);
    if (!check.ok) {
      return { ok: false, status: 403, error: check.code, message: check.message };
    }
    const price = getWhitelistPurchasePriceRub();
    const sessionId = startPaymentAwaitingProof(
      tgId,
      tgId,
      1,
      "white_lists",
      wlUser.id,
      undefined,
      tgProfile,
    );
    createPendingWhitelistPurchase({ user: wlUser, payment_id: sessionId, amount: price });
    return { ok: true, sessionId, promoConsumed: false, isGift: false, isBulk: false };
  }

  if (payKind === "device_slot") {
    if (promoCode) {
      return {
        ok: false,
        status: 400,
        error: "promo_not_allowed_for_device_slot",
        message: "Промокоды не применяются к покупке устройств.",
      };
    }
    const dlSettings = getDeviceLimitSettings();
    if (!dlSettings.purchase_enabled) {
      return { ok: false, status: 403, error: "device_purchase_disabled" };
    }
    const subUser = target ?? findActiveSubscriptionForTg(tgId, linked);
    if (!subUser || !userHasActiveSubscription(subUser)) {
      return { ok: false, status: 403, error: "no_active_subscription" };
    }
    if (!isDeviceLimitActiveForUser(subUser)) {
      return { ok: false, status: 403, error: "device_limit_not_enabled" };
    }
    const price = dlSettings.purchase_price_rub;
    const sessionId = startPaymentAwaitingProof(
      tgId,
      tgId,
      1,
      "device_slot",
      subUser.id,
      undefined,
      tgProfile,
    );
    createDeviceSlotPurchaseRecord({
      user_id: subUser.id,
      subscription_id: subUser.id,
      payment_id: sessionId,
      slots_count: 1,
      price_per_slot: price,
      amount_total: price,
      status: "pending",
      expires_at: subUser.expiry_time > 0 ? subUser.expiry_time : 0,
      admin_comment: "",
    });
    return { ok: true, sessionId, promoConsumed: false, isGift: false, isBulk: false };
  }

  if (payKind === "test") {
    if (shop.test_plan.is_free) {
      return {
        ok: false,
        status: 400,
        error: "use_claim_test",
        message:
          mode === "proof"
            ? "Тестовая подписка бесплатная — используйте /webapp/claim-test."
            : "Тестовая подписка бесплатная — используйте claim-test.",
      };
    }
    if (promoCode) {
      return { ok: false, status: 400, error: "promo_not_allowed_for_test" };
    }
    if (!isTestSubscriptionEligible(tgId)) {
      return { ok: false, status: 403, error: "test_not_available" };
    }
    const sessionId = startPaymentAwaitingProof(
      tgId,
      tgId,
      1,
      "test",
      undefined,
      undefined,
      tgProfile,
    );
    return { ok: true, sessionId, promoConsumed: false, isGift: false, isBulk: false };
  }

  const cancelOneTimePendingPromo = () => {
    const cleanPromo = promoCode ? promoCode.trim() : "";
    if (cleanPromo) {
      const promo = getPromoCodeByText(cleanPromo);
      if (promo && isOneTimePromoCode(promo)) {
        cancelPendingSessionsForPromoUser(promo.id, tgId);
      }
    }
  };

  if (payKind === "topup") {
    if (userId <= 0 || !target) {
      return { ok: false, status: 400, error: "topup_target_required" };
    }
    if (target.total_gb <= 0) {
      return {
        ok: false,
        status: 403,
        error: "topup_unlimited",
        message: "Докупка ГБ недоступна для безлимитной подписки.",
      };
    }
    if (target.is_test_subscription === 1) {
      return {
        ok: false,
        status: 403,
        error: "topup_test",
        message: "Докупка ГБ недоступна для тестовой подписки.",
      };
    }
    const top = shop.topup_plans.find((p) => p.id === planId);
    if (!top) {
      return { ok: false, status: 400, error: "bad_plan" };
    }
    cancelOneTimePendingPromo();
    let priceRes;
    try {
      priceRes = resolvePurchasePrice({
        tg_user_id: tgId,
        original_price_rub: top.price_rub,
        promo_code: promoCode || undefined,
        allow_referral: false,
        purchase_kind: "topup",
      });
    } catch (e) {
      const mapped = mapPromoErrorToHttp(e);
      return { ok: false, status: mapped.status, error: mapped.error };
    }
    if (mode === "stars" && priceRes.promo_calc?.promo.type === "rub") {
      return {
        ok: false,
        status: 400,
        error: "promo_rub_not_supported_for_stars",
        message: "Рублёвые промокоды не применяются при оплате Telegram Stars.",
      };
    }
    const sessionId = startPaymentAwaitingProof(
      tgId,
      tgId,
      top.id,
      "topup",
      target.id,
      undefined,
      tgProfile,
      {
        roulette_discount_percent: priceRes.roulette_discount?.percent,
        roulette_discount_spin_id: priceRes.roulette_discount?.spin_id,
      },
    );
    if (priceRes.promo_calc) {
      try {
        registerPromoCodeUsage({
          code: priceRes.promo_calc.promo.code,
          tg_user_id: tgId,
          tg_username: tgProfile.username,
          tg_first_name: tgProfile.first_name,
          session_id: sessionId,
          plan_id: top.id,
          plan_title: top.title,
          original_price_rub: priceRes.original_price_rub,
          final_price_rub: priceRes.final_price_rub,
          discount_rub: priceRes.promo_calc.discount_rub,
          bonus_gb: priceRes.promo_calc.bonus_gb,
          bonus_days: priceRes.promo_calc.bonus_days,
        });
      } catch (err) {
        if (mode === "stars") archiveAndDeletePaymentSession(sessionId, "cancelled");
        else deletePaymentSession(sessionId);
        const msg = err instanceof Error ? err.message : String(err);
        return { ok: false, status: 409, error: msg };
      }
    }
    return {
      ok: true,
      sessionId,
      promoConsumed: Boolean(priceRes.promo_calc),
      isGift: false,
      isBulk: false,
    };
  }

  // subscription or bulk_subscription_renewal
  const plan = shop.plans.find((p) => p.id === planId);
  if (!plan) {
    return { ok: false, status: 400, error: "bad_plan" };
  }
  if (isGift && !isGiftSubscriptionEnabled()) {
    return {
      ok: false,
      status: 403,
      error: "gift_disabled",
      message: "Подарки подписки временно недоступны.",
    };
  }
  if (isGift && shop.sales_disabled) {
    return { ok: false, status: 403, error: "sales_disabled" };
  }

  const durationMonths = [1, 3, 6, 12].includes(rawDurationMonths)
    ? (rawDurationMonths as 1 | 3 | 6 | 12)
    : 1;
  const isBulk = payKind === "bulk_subscription_renewal" || (rawUserIds.length > 0 && !isGift);

  if (isBulk) {
    const targetSubs = linked.filter((u) => rawUserIds.includes(u.id));
    if (targetSubs.length === 0) {
      return {
        ok: false,
        status: 403,
        error: "no_valid_subscriptions",
        message: "Не выбраны подписки для продления",
      };
    }
    cancelOneTimePendingPromo();
    let priceRes;
    try {
      priceRes = resolvePurchasePrice({
        tg_user_id: tgId,
        original_price_rub: plan.price_rub * targetSubs.length,
        duration_months: durationMonths,
        promo_code: promoCode || undefined,
        plan_id: plan.id,
        purchase_kind: "subscription",
        allow_referral: false,
      });
    } catch (e) {
      const mapped = mapPromoErrorToHttp(e);
      return { ok: false, status: mapped.status, error: mapped.error };
    }
    if (mode === "stars" && priceRes.promo_calc?.promo.type === "rub") {
      return {
        ok: false,
        status: 400,
        error: "promo_rub_not_supported_for_stars",
        message: "Рублёвые промокоды не применяются при оплате Telegram Stars.",
      };
    }
    const sessionId = startPaymentAwaitingProof(
      tgId,
      tgId,
      plan.id,
      "bulk_subscription_renewal",
      undefined,
      undefined,
      tgProfile,
      {
        roulette_discount_percent: priceRes.roulette_discount?.percent,
        roulette_discount_spin_id: priceRes.roulette_discount?.spin_id,
      },
      undefined,
      durationMonths,
      false,
      targetSubs.map((u) => u.id),
    );
    if (priceRes.promo_calc) {
      try {
        registerPromoCodeUsage({
          code: priceRes.promo_calc.promo.code,
          tg_user_id: tgId,
          tg_username: tgProfile.username,
          tg_first_name: tgProfile.first_name,
          session_id: sessionId,
          plan_id: plan.id,
          plan_title: plan.title,
          original_price_rub: priceRes.original_price_rub,
          final_price_rub: priceRes.final_price_rub,
          discount_rub: priceRes.promo_calc.discount_rub,
          bonus_gb: priceRes.promo_calc.bonus_gb,
          bonus_days: priceRes.promo_calc.bonus_days,
        });
      } catch (err) {
        deletePaymentSession(sessionId);
        const msg = err instanceof Error ? err.message : String(err);
        return { ok: false, status: 409, error: msg };
      }
    }
    return {
      ok: true,
      sessionId,
      promoConsumed: Boolean(priceRes.promo_calc),
      isGift: false,
      isBulk: true,
    };
  }

  const autoSubName = generateSubscriptionName({
    tariff: plan.title,
    existingNames: linked.map((u) => u.name),
  });
  const effectiveSubNewName = newSubscriptionName || autoSubName;
  cancelOneTimePendingPromo();
  let priceRes;
  try {
    priceRes = resolvePurchasePrice({
      tg_user_id: tgId,
      original_price_rub: plan.price_rub,
      duration_months: durationMonths,
      promo_code: promoCode || undefined,
      target_user_id: isGift ? undefined : target?.id,
      new_subscription_name: isGift ? undefined : target ? undefined : effectiveSubNewName,
      plan_id: plan.id,
      purchase_kind: "subscription",
      allow_referral: !isGift,
    });
  } catch (e) {
    const mapped = mapPromoErrorToHttp(e);
    return { ok: false, status: mapped.status, error: mapped.error };
  }

  if (mode === "stars" && priceRes.promo_calc?.promo.type === "rub") {
    return {
      ok: false,
      status: 400,
      error: "promo_rub_not_supported_for_stars",
      message: "Рублёвые промокоды не применяются при оплате Telegram Stars.",
    };
  }
  const sessionId = startPaymentAwaitingProof(
    tgId,
    tgId,
    plan.id,
    "subscription",
    isGift ? undefined : target?.id,
    isGift ? undefined : target ? undefined : effectiveSubNewName,
    tgProfile,
    isGift
      ? {
          roulette_discount_percent: priceRes.roulette_discount?.percent,
          roulette_discount_spin_id: priceRes.roulette_discount?.spin_id,
        }
      : {
          inviter_user_id: priceRes.referral_inviter_user_id,
          discount_percent: priceRes.referral_discount_percent,
          roulette_discount_percent: priceRes.roulette_discount?.percent,
          roulette_discount_spin_id: priceRes.roulette_discount?.spin_id,
        },
    undefined,
    durationMonths,
    isGift,
  );

  if (isGift) {
    const sess = getPaymentSession(sessionId);
    if (sess) {
      attachPendingGiftToSession(sess, priceRes.final_price_rub, tgProfile);
    }
  }

  if (priceRes.promo_calc) {
    try {
      registerPromoCodeUsage({
        code: priceRes.promo_calc.promo.code,
        tg_user_id: tgId,
        tg_username: tgProfile.username,
        tg_first_name: tgProfile.first_name,
        session_id: sessionId,
        plan_id: plan.id,
        plan_title: plan.title,
        original_price_rub: priceRes.original_price_rub,
        final_price_rub: priceRes.final_price_rub,
        discount_rub: priceRes.promo_calc.discount_rub,
        bonus_gb: priceRes.promo_calc.bonus_gb,
        bonus_days: priceRes.promo_calc.bonus_days,
      });
    } catch (err) {
      if (mode === "stars") archiveAndDeletePaymentSession(sessionId, "cancelled");
      else deletePaymentSession(sessionId);
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, status: 409, error: msg };
    }
  }

  return {
    ok: true,
    sessionId,
    promoConsumed: Boolean(priceRes.promo_calc),
    isGift,
    isBulk: false,
  };
}
