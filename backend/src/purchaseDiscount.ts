import {
  applyPromoCodeForUser,
  findUsersByTelegramChatId,
  getReferralInviteByTgUser,
  getReferralProgram,
  getRoulettePurchaseDiscount,
  getUser,
  hasPendingSessionWithDiscount,
  type UserRow,
} from "./db.js";
import { escHtml, subscriptionPublicName } from "./telegram/format.js";

export type PurchasePriceResolution = {
  original_price_rub: number;
  final_price_rub: number;
  discount_percent: number;
  promo_calc?: ReturnType<typeof applyPromoCodeForUser>;
  referral_discount_percent: number;
  referral_inviter_user_id?: number;
  roulette_discount?: { percent: number; spin_id: number };
  duration_months?: 1 | 3 | 6 | 12;
  period_discount_percent?: number;
  period_discount_rub?: number;
  base_period_rub?: number;
};

export function calculatePeriodPrice(
  basePriceRub: number,
  durationMonths?: number,
): {
  months: 1 | 3 | 6 | 12;
  baseTotalRub: number;
  periodDiscountPercent: number;
  periodDiscountRub: number;
  periodFinalRub: number;
} {
  const months = [1, 3, 6, 12].includes(Number(durationMonths))
    ? (Number(durationMonths) as 1 | 3 | 6 | 12)
    : 1;
  const base = Math.max(0, Math.floor(Number(basePriceRub) || 0));
  const baseTotalRub = base * months;
  let periodDiscountPercent = 0;
  let periodDiscountRub = 0;
  if (months === 6) {
    periodDiscountPercent = 10;
    periodDiscountRub = Math.round(baseTotalRub * 0.10);
  } else if (months === 12) {
    periodDiscountPercent = 25;
    periodDiscountRub = Math.round(baseTotalRub * 0.25);
  }
  const periodFinalRub = Math.max(0, baseTotalRub - periodDiscountRub);
  return {
    months,
    baseTotalRub,
    periodDiscountPercent,
    periodDiscountRub,
    periodFinalRub,
  };
}

function percentOff(priceRub: number, percent: number): number {
  return Math.max(0, Math.floor(priceRub - (priceRub * percent) / 100));
}

export type ActiveReferralDiscount = {
  percent: number;
  inviter: UserRow;
  inviter_label: string;
};

export function referralInviterLabel(inviter: UserRow): string {
  const name = String(inviter.name ?? "").trim();
  return name.startsWith("@") ? name : subscriptionPublicName(inviter);
}

function hasPaidSubscriptionForReferral(tgUserId: number): boolean {
  return findUsersByTelegramChatId(tgUserId).some(
    (u) => u.is_test_subscription !== 1 && !/^Тестовая подписка:/i.test(String(u.comment ?? "").trim()),
  );
}

/** Скидка по приглашению действует, пока гость без платных подписок не оплатил первую покупку. */
export function getActiveReferralDiscount(tgUserId: number): ActiveReferralDiscount | null {
  const cfg = getReferralProgram();
  if (!cfg.enabled || cfg.invited_discount_percent <= 0) return null;
  if (hasPaidSubscriptionForReferral(tgUserId)) return null;
  if (hasPendingSessionWithDiscount(tgUserId, "referral")) return null;
  const invite = getReferralInviteByTgUser(tgUserId);
  if (!invite) return null;
  const inviter = getUser(invite.inviter_user_id);
  if (!inviter) return null;
  return { percent: cfg.invited_discount_percent, inviter, inviter_label: referralInviterLabel(inviter) };
}

export function referralDiscountedPrice(priceRub: number, percent: number): number {
  return percentOff(priceRub, percent);
}

export function resolvePurchasePrice(input: {
  tg_user_id: number;
  original_price_rub: number;
  duration_months?: number;
  promo_code?: string;
  target_user_id?: number;
  new_subscription_name?: string;
  allow_referral?: boolean;
  allow_roulette?: boolean;
  plan_id?: number;
  purchase_kind?: "subscription" | "topup";
}): PurchasePriceResolution {
  const period =
    input.purchase_kind === "topup"
      ? {
          months: 1 as const,
          baseTotalRub: Math.max(0, Math.floor(input.original_price_rub)),
          periodDiscountPercent: 0,
          periodDiscountRub: 0,
          periodFinalRub: Math.max(0, Math.floor(input.original_price_rub)),
        }
      : calculatePeriodPrice(input.original_price_rub, input.duration_months);

  const original = period.baseTotalRub;
  const effectiveBase = period.periodFinalRub;
  const cleanPromo = String(input.promo_code ?? "").trim().replace(/\s+/g, "");

  if (cleanPromo) {
    const promoCalc = applyPromoCodeForUser({
      code: cleanPromo,
      tg_user_id: input.tg_user_id,
      original_price_rub: effectiveBase,
      plan_id: input.plan_id,
      duration_months: input.purchase_kind === "topup" ? undefined : period.months,
      purchase_kind: input.purchase_kind,
    });
    const finalPrice = promoCalc.final_price_rub;
    const totalDiscountRub = Math.max(0, original - finalPrice);
    const totalDiscountPercent = original > 0 ? Math.round((totalDiscountRub / original) * 100) : 0;
    return {
      original_price_rub: original,
      final_price_rub: finalPrice,
      discount_percent: totalDiscountPercent,
      promo_calc: promoCalc,
      referral_discount_percent: 0,
      duration_months: period.months,
      period_discount_percent: period.periodDiscountPercent,
      period_discount_rub: period.periodDiscountRub,
      base_period_rub: period.baseTotalRub,
    };
  }

  if (input.allow_roulette !== false && !hasPendingSessionWithDiscount(input.tg_user_id, "roulette")) {
    const roulette = getRoulettePurchaseDiscount(input.tg_user_id);
    if (roulette) {
      const percent = roulette.discount_percent;
      const finalPrice = percentOff(effectiveBase, percent);
      const totalDiscountRub = Math.max(0, original - finalPrice);
      const totalDiscountPercent = original > 0 ? Math.round((totalDiscountRub / original) * 100) : 0;
      return {
        original_price_rub: original,
        final_price_rub: finalPrice,
        discount_percent: totalDiscountPercent,
        referral_discount_percent: 0,
        roulette_discount: { percent, spin_id: roulette.spin_id },
        duration_months: period.months,
        period_discount_percent: period.periodDiscountPercent,
        period_discount_rub: period.periodDiscountRub,
        base_period_rub: period.baseTotalRub,
      };
    }
  }

  const invite =
    input.allow_referral !== false &&
    !hasPaidSubscriptionForReferral(input.tg_user_id) &&
    !hasPendingSessionWithDiscount(input.tg_user_id, "referral")
      ? getReferralInviteByTgUser(input.tg_user_id)
      : undefined;
  const refCfg = getReferralProgram();
  const refPercent = invite && refCfg.enabled ? refCfg.invited_discount_percent : 0;

  if (refPercent > 0) {
    const finalPrice = percentOff(effectiveBase, refPercent);
    const totalDiscountRub = Math.max(0, original - finalPrice);
    const totalDiscountPercent = original > 0 ? Math.round((totalDiscountRub / original) * 100) : 0;
    return {
      original_price_rub: original,
      final_price_rub: finalPrice,
      discount_percent: totalDiscountPercent,
      referral_discount_percent: refPercent,
      referral_inviter_user_id: invite?.inviter_user_id,
      duration_months: period.months,
      period_discount_percent: period.periodDiscountPercent,
      period_discount_rub: period.periodDiscountRub,
      base_period_rub: period.baseTotalRub,
    };
  }

  return {
    original_price_rub: original,
    final_price_rub: effectiveBase,
    discount_percent: period.periodDiscountPercent,
    referral_discount_percent: 0,
    duration_months: period.months,
    period_discount_percent: period.periodDiscountPercent,
    period_discount_rub: period.periodDiscountRub,
    base_period_rub: period.baseTotalRub,
  };
}

export function formatPromoRewardSummaryHtml(calc: {
  discount_rub: number;
  bonus_gb: number;
  bonus_days: number;
  promo: { type: string; code: string };
}): string {
  const parts: string[] = [];
  if (calc.discount_rub > 0) {
    if (calc.promo.type === "rub") parts.push(`скидка <b>${calc.discount_rub} ₽</b>`);
    else parts.push(`скидка <b>${calc.discount_rub} ₽</b>`);
  }
  if (calc.bonus_gb > 0) parts.push(`подарок <b>+${calc.bonus_gb} ГБ</b>`);
  if (calc.bonus_days > 0) parts.push(`подарок <b>+${calc.bonus_days} дн.</b>`);
  if (parts.length === 0) return `Промокод <b>${escHtml(calc.promo.code)}</b> применён.`;
  return `Промокод <b>${escHtml(calc.promo.code)}</b>: ${parts.join(", ")}.`;
}

export function formatPurchasePriceUserLines(
  res: PurchasePriceResolution,
  opts?: { promoCode?: string },
): string {
  if (res.promo_calc) {
    const code = opts?.promoCode?.trim() || res.promo_calc.promo.code;
    const giftBits: string[] = [];
    if (res.promo_calc.bonus_gb > 0) giftBits.push(`+${res.promo_calc.bonus_gb} ГБ`);
    if (res.promo_calc.bonus_days > 0) giftBits.push(`+${res.promo_calc.bonus_days} дн.`);
    const giftLine =
      giftBits.length > 0 ? `<b>Бонус после оплаты:</b> ${giftBits.map((g) => `<b>${escHtml(g)}</b>`).join(" · ")}\n` : "";
    if (res.discount_percent > 0 || res.final_price_rub < res.original_price_rub) {
      return (
        `<b>Скидка применилась!</b> ${formatPromoRewardSummaryHtml(res.promo_calc)}\n` +
        `<b>Сумма к оплате:</b> <s>${res.original_price_rub} ₽</s> <b>${res.final_price_rub} ₽</b>\n` +
        giftLine +
        `\n`
      );
    }
    return (
      `<b>Промокод ${escHtml(code)} применён!</b>\n` +
      giftLine +
      `<b>Сумма к оплате:</b> <b>${res.original_price_rub} ₽</b>\n\n`
    );
  }
  if (res.roulette_discount) {
    return (
      `<b>Применена автоскидка ${res.roulette_discount.percent}%</b>\n` +
      `<b>Сумма к оплате:</b> <s>${res.original_price_rub} ₽</s> <b>${res.final_price_rub} ₽</b>\n\n`
    );
  }
  if (res.referral_discount_percent > 0) {
    return (
      `<b>Сумма к оплате:</b> <s>${res.original_price_rub} ₽</s> <b>${res.final_price_rub} ₽</b> (скидка ${res.referral_discount_percent}%)\n\n`
    );
  }
  return `<b>Сумма к оплате:</b> ${res.original_price_rub} ₽\n\n`;
}

export function formatAdminPaymentAmountLine(
  originalPriceRub: number,
  sess: {
    referral_discount_percent?: number;
    roulette_discount_percent?: number;
  },
): string {
  const roulettePercent = sess.roulette_discount_percent ?? 0;
  const referralPercent = sess.referral_discount_percent ?? 0;
  const percent = roulettePercent > 0 ? roulettePercent : referralPercent;
  if (percent > 0) {
    const final = percentOff(originalPriceRub, percent);
    const label = roulettePercent > 0 ? `автоскидка ${roulettePercent}%` : `скидка ${referralPercent}%`;
    return `Сумма: <s>${originalPriceRub} ₽</s> <b>${final} ₽</b> (${label})\n`;
  }
  return `Сумма: <b>${originalPriceRub} ₽</b>\n`;
}
