import {
  applyPromoCodeForUser,
  findUsersByTelegramChatId,
  getReferralProgram,
  getRoulettePurchaseDiscount,
  getSubscriptionShop,
  getUser,
  type SubscriptionShopPlanRow,
  type TopUpShopPlanRow,
  type UserRow,
} from "../db.js";
import { buildComboOffersForClient } from "../comboSubscriptionService.js";
import { tgUserCanManageDevices } from "../deviceLimitEffective.js";
import {
  calculatePeriodPrice,
  getActiveReferralDiscount,
  referralDiscountedPrice,
} from "../purchaseDiscount.js";
import { expiryDateText } from "../services/paymentService.js";
import { isTestSubscriptionEligible, tgUserCanBuyGb } from "../testSubscription.js";
import { tgUserCanBuyWhitelist } from "../whitelistPurchaseService.js";
import { escHtml, subscriptionPublicName } from "./format.js";
import { isAiAssistantEnabled } from "./geminiAi.js";
import { inlineBtn, inlineBtnPlain, type StyledInlineButton } from "./inlineButtonStyles.js";
import { mainMenuInline, newUserKeyboard } from "./keyboards.js";
import { isSupportAppealsEnabled } from "./supportAppealsFlow.js";

type PromoContext = {
  target_user_id?: number;
  new_subscription_name?: string;
  flow?: "subscription" | "topup";
  /** Промокод после ввода в чате (для докупки ГБ callback без длинной строки в callback_data). */
  pending_promo_code?: string;
};

export const promoContextByChat = new Map<number, PromoContext>();

export function getPromoContext(chatId: number): PromoContext | undefined {
  return promoContextByChat.get(chatId);
}

export function setPromoPendingCodeForChat(chatId: number, code: string): void {
  const prev = promoContextByChat.get(chatId) ?? {};
  promoContextByChat.set(chatId, { ...prev, pending_promo_code: String(code ?? "").trim() });
}

export function clearPromoContextForChat(chatId: number): void {
  promoContextByChat.delete(chatId);
}

export function clearPromoPendingCodeForChat(chatId: number): void {
  const p = promoContextByChat.get(chatId);
  if (!p?.pending_promo_code) return;
  const { pending_promo_code: _drop, ...rest } = p;
  if (Object.keys(rest).length > 0) promoContextByChat.set(chatId, rest);
  else promoContextByChat.delete(chatId);
}



function topupPickerButtonLabel(p: TopUpShopPlanRow): string {
  let t = `${p.id} — +${p.add_gb} ГБ — ${p.price_rub} ₽`;
  if (t.length > 58) t = `${t.slice(0, 55)}…`;
  return t;
}

function topupPickerButtonLabelWithPrice(p: TopUpShopPlanRow, priceRub: number): string {
  let t = `${p.id} — +${p.add_gb} ГБ — ${priceRub} ₽`;
  if (t.length > 58) t = `${t.slice(0, 55)}…`;
  return t;
}



export function userTargetTitle(u: Pick<UserRow, "id" | "name" | "expiry_time">): string {
  return `${subscriptionPublicName(u)} (до ${expiryDateText(u.expiry_time)})`;
}

export function resolveLinkedTarget(tgUserId: number, targetUserId?: number): UserRow | undefined {
  if (!targetUserId || targetUserId <= 0) return undefined;
  const row = getUser(targetUserId);
  if (!row) return undefined;
  const key = String(tgUserId).trim();
  return String(row.tg_id ?? "").trim() === key ? row : undefined;
}

function planPickerButtonLabelWithPeriod(
  p: SubscriptionShopPlanRow,
  durationMonths: 1 | 3 | 6 | 12 = 1,
  discountPercent = 0,
): string {
  const months = [1, 3, 6, 12].includes(durationMonths) ? durationMonths : 1;
  const days = months === 12 ? Math.max(365, p.days * 12) : p.days * months;
  const gb = p.total_gb <= 0 ? "безлимит" : `${p.total_gb * months} ГБ`;

  const period = calculatePeriodPrice(p.price_rub, months);
  let price = period.periodFinalRub;
  if (discountPercent > 0) {
    price = Math.max(0, Math.floor(price - (price * discountPercent) / 100));
  }

  const discountBadge = months === 6 ? " (−10%)" : months === 12 ? " (−25%)" : "";
  let t = `${p.id} — ${gb} / ${days} дн. — ${price} ₽${discountBadge}`;
  if (t.length > 58) t = `${t.slice(0, 55)}…`;
  return t;
}

export function durationSwitchRows(
  durationMonths: 1 | 3 | 6 | 12 = 1,
  targetSuffix?: string,
  promoCode?: string,
): StyledInlineButton[][] {
  const m = [1, 3, 6, 12].includes(durationMonths) ? durationMonths : 1;
  const sfx = targetSuffix ? `:${targetSuffix}` : "";
  const prefix = promoCode ? "pchoosedurp" : "pchoosedur";
  const mid = promoCode ? `:${promoCode}` : "";

  const b1 = inlineBtnPlain(
    m === 1 ? "• 1 месяц •" : "1 месяц",
    `${prefix}:1${mid}${sfx}`,
  );
  const b3 = inlineBtnPlain(
    m === 3 ? "• 3 месяца •" : "3 месяца",
    `${prefix}:3${mid}${sfx}`,
  );
  const b6 = inlineBtnPlain(
    m === 6 ? "• 6 мес. (−10%) •" : "6 мес. (−10% 🔥)",
    `${prefix}:6${mid}${sfx}`,
  );
  const b12 = inlineBtnPlain(
    m === 12 ? "• 12 мес. (−25%) •" : "12 мес. (−25% 👑)",
    `${prefix}:12${mid}${sfx}`,
  );

  return [
    [b1, b3],
    [b6, b12],
  ];
}

export function vpnPlansKeyboard(targetUserId?: number, durationMonths: 1 | 3 | 6 | 12 = 1) {
  const shop = getSubscriptionShop();
  const months = [1, 3, 6, 12].includes(durationMonths) ? durationMonths : 1;
  const targetSuffix = targetUserId ? String(targetUserId) : "";
  const rows: StyledInlineButton[][] = [
    ...durationSwitchRows(months, targetSuffix),
  ];
  for (const p of shop.plans) {
    const text = planPickerButtonLabelWithPeriod(p, months);
    const callback_data =
      months === 1
        ? (targetUserId ? `pplan:${p.id}:${targetUserId}` : `pplan:${p.id}`)
        : (targetUserId ? `pdur:${p.id}:${months}:${targetUserId}` : `pdur:${p.id}:${months}`);
    rows.push([inlineBtnPlain(text, callback_data)]);
  }
  rows.push([inlineBtn("🎟 Применить промокод", "promoask", "applyPromo")]);
  rows.push([inlineBtn("« Главное меню", "home", "menuHome")]);
  return { inline_keyboard: rows };
}

export function vpnPlansKeyboardDiscounted(
  discountPercent: number,
  opts?: { forNew?: boolean; targetUserId?: number; hidePromo?: boolean; durationMonths?: 1 | 3 | 6 | 12 },
) {
  const shop = getSubscriptionShop();
  const months = [1, 3, 6, 12].includes(Number(opts?.durationMonths))
    ? (Number(opts?.durationMonths) as 1 | 3 | 6 | 12)
    : 1;
  const targetSuffix = opts?.forNew ? "new" : (opts?.targetUserId ? String(opts.targetUserId) : "");
  const rows: StyledInlineButton[][] = [
    ...durationSwitchRows(months, targetSuffix),
  ];
  for (const p of shop.plans) {
    const text = planPickerButtonLabelWithPeriod(p, months, discountPercent);
    const callback_data =
      months === 1
        ? (opts?.forNew
            ? `pplannew:${p.id}`
            : opts?.targetUserId
              ? `pplan:${p.id}:${opts.targetUserId}`
              : `pplan:${p.id}`)
        : (opts?.forNew
            ? `pdur:${p.id}:${months}:new`
            : opts?.targetUserId
              ? `pdur:${p.id}:${months}:${opts.targetUserId}`
              : `pdur:${p.id}:${months}`);
    rows.push([inlineBtnPlain(text, callback_data)]);
  }
  if (!opts?.hidePromo) rows.push([inlineBtn("🎟 Применить промокод", "promoask", "applyPromo")]);
  rows.push([inlineBtn("« Главное меню", "home", "menuHome")]);
  return { inline_keyboard: rows };
}

export function vpnPlansKeyboardForNew(durationMonths: 1 | 3 | 6 | 12 = 1) {
  const shop = getSubscriptionShop();
  const months = [1, 3, 6, 12].includes(durationMonths) ? durationMonths : 1;
  const rows: StyledInlineButton[][] = [
    ...durationSwitchRows(months, "new"),
  ];
  for (const p of shop.plans) {
    const text = planPickerButtonLabelWithPeriod(p, months);
    const callback_data = months === 1 ? `pplannew:${p.id}` : `pdur:${p.id}:${months}:new`;
    rows.push([inlineBtnPlain(text, callback_data)]);
  }
  rows.push([inlineBtn("🎟 Применить промокод", "promoask", "applyPromo")]);
  rows.push([inlineBtn("« Главное меню", "home", "menuHome")]);
  return { inline_keyboard: rows };
}

type InlineKb = { inline_keyboard: StyledInlineButton[][] };

export function injectComboOfferKeyboardRows(
  kb: InlineKb,
  tgUserId: number,
  opts?: { targetUserId?: number; forNew?: boolean },
): string | undefined {
  const linked = findUsersByTelegramChatId(tgUserId);
  const offers = buildComboOffersForClient(tgUserId, linked, {
    target_user_id: opts?.targetUserId,
    for_new: opts?.forNew,
  }).filter((o) => o.eligible);
  if (offers.length === 0) return undefined;
  const comboRows = offers.map((o) => {
    const bindId =
      opts?.targetUserId ??
      o.preferred_subscription_id ??
      (linked.length === 1 ? linked[0]!.id : undefined);
    const cb = opts?.forNew
      ? `pcombo:${o.id}:new`
      : bindId
        ? `pcombo:${o.id}:${bindId}`
        : `pcombo:${o.id}`;
    const label = `🎁 ${o.title} — ${o.final_rub} ₽ (−${o.discount_percent}%)`;
    const text = label.length > 64 ? `${label.slice(0, 61)}…` : label;
    return [inlineBtn(text, cb, "comboOffer")];
  });
  const homeIdx = kb.inline_keyboard.findIndex((r) => r[0]?.callback_data === "home");
  const insertAt = homeIdx >= 0 ? homeIdx : kb.inline_keyboard.length;
  kb.inline_keyboard.splice(insertAt, 0, ...comboRows);
  const maxDisc = Math.max(...offers.map((o) => o.discount_percent));
  const hintLines = offers
    .map((o) => o.for_subscription_hint)
    .filter((h): h is string => Boolean(h));
  const uniqueHints = [...new Set(hintLines)];
  const hintsBlock = uniqueHints.length > 0 ? `\n${uniqueHints.map((h) => `• ${escHtml(h)}`).join("\n")}` : "";
  return `\n\n<b>Спец-предложения:</b> комбо-пакеты со скидкой <b>${maxDisc}%</b>.${hintsBlock}`;
}

export function vpnPlansKeyboardPromo(
  code: string,
  tgUserId: number,
  targetUserId?: number,
  durationMonths: 1 | 3 | 6 | 12 = 1,
  isNew?: boolean,
) {
  const promo = String(code ?? "").trim().replace(/\s+/g, "");
  const months = [1, 3, 6, 12].includes(durationMonths) ? durationMonths : 1;
  const targetSuffix = isNew ? "new" : (targetUserId ? String(targetUserId) : "");
  let sample;
  try {
    sample = applyPromoCodeForUser({ code: promo, tg_user_id: tgUserId, original_price_rub: 100 });
  } catch {
    return isNew ? vpnPlansKeyboardForNew(months) : vpnPlansKeyboard(targetUserId, months);
  }
  const shop = getSubscriptionShop();
  const allowed = sample.promo.apply_plan_ids ?? [];
  const plans = allowed.length > 0 ? shop.plans.filter((p) => allowed.includes(p.id)) : shop.plans;
  const rows: StyledInlineButton[][] = [
    ...durationSwitchRows(months, targetSuffix, promo),
  ];
  for (const p of plans.length > 0 ? plans : shop.plans) {
    const period = calculatePeriodPrice(p.price_rub, months);
    let finalPrice = period.periodFinalRub;
    try {
      finalPrice = applyPromoCodeForUser({
        code: promo,
        tg_user_id: tgUserId,
        original_price_rub: period.periodFinalRub,
        plan_id: p.id,
        purchase_kind: "subscription",
      }).final_price_rub;
    } catch {
      finalPrice = period.periodFinalRub;
    }
    const days = months === 12 ? Math.max(365, p.days * 12) : p.days * months;
    const gb = p.total_gb > 0 ? `${p.total_gb * months} ГБ` : "безлимит";
    const bonusBits: string[] = [];
    if (sample.bonus_gb > 0) bonusBits.push(`+${sample.bonus_gb}ГБ`);
    if (sample.bonus_days > 0) bonusBits.push(`+${sample.bonus_days}д`);
    const bonus = bonusBits.length ? ` · ${bonusBits.join(" ")}` : "";
    const discountBadge = months === 6 ? " (−10%)" : months === 12 ? " (−25%)" : "";
    const text = `${p.id} — ${gb} / ${days} дн. — ${finalPrice} ₽${discountBadge}${bonus}`;
    const callback_data =
      months === 1
        ? (isNew
            ? `pplanpromo:${p.id}:${promo}:new`
            : targetUserId
              ? `pplanpromo:${p.id}:${promo}:${targetUserId}`
              : `pplanpromo:${p.id}:${promo}`)
        : (isNew
            ? `pdurpromo:${p.id}:${months}:${promo}:new`
            : targetUserId
              ? `pdurpromo:${p.id}:${months}:${promo}:${targetUserId}`
              : `pdurpromo:${p.id}:${months}:${promo}`);
    rows.push([
      inlineBtnPlain(text.length > 58 ? `${text.slice(0, 55)}…` : text, callback_data),
    ]);
  }
  rows.push([inlineBtn("« Главное меню", "home", "menuHome")]);
  return { inline_keyboard: rows };
}

export function gbTopUpPlansKeyboard(targetUserId?: number) {
  const shop = getSubscriptionShop();
  const rows = shop.topup_plans.map((p) => [
    { text: topupPickerButtonLabel(p), callback_data: targetUserId ? `gplan:${p.id}:${targetUserId}` : `gplan:${p.id}` },
  ]);
  rows.push([inlineBtn("🎟 Применить промокод", "promoask", "applyPromo")]);
  rows.push([inlineBtn("« Главное меню", "home", "menuHome")]);
  return { inline_keyboard: rows };
}

export function gbTopUpPlansKeyboardDiscounted(discountPercent: number, targetUserId?: number) {
  const shop = getSubscriptionShop();
  const rows = shop.topup_plans.map((p) => {
    const newPrice = Math.max(0, Math.floor(p.price_rub - (p.price_rub * discountPercent) / 100));
    return [
      {
        text: topupPickerButtonLabelWithPrice(p, newPrice),
        callback_data: targetUserId ? `gplan:${p.id}:${targetUserId}` : `gplan:${p.id}`,
      },
    ];
  });
  rows.push([inlineBtn("🎟 Применить промокод", "promoask", "applyPromo")]);
  rows.push([inlineBtn("« Главное меню", "home", "menuHome")]);
  return { inline_keyboard: rows };
}

/** Клавиатура докупки со скидкой; промокод хранится в контексте чата (`pending_promo_code`). */
export function gbTopUpPlansKeyboardPromo(chatId: number, tgUserId: number, targetUserId?: number) {
  const code = getPromoContext(chatId)?.pending_promo_code?.trim();
  if (!code) return gbTopUpPlansKeyboard(targetUserId);
  const shop = getSubscriptionShop();
  let sample;
  try {
    const samplePrice = shop.topup_plans[0]?.price_rub ?? shop.plans[0]?.price_rub ?? 100;
    sample = applyPromoCodeForUser({
      code,
      tg_user_id: tgUserId,
      original_price_rub: samplePrice,
      purchase_kind: "topup",
    });
  } catch {
    return gbTopUpPlansKeyboard(targetUserId);
  }
  const rows = shop.topup_plans.map((p) => {
    let finalPrice = p.price_rub;
    try {
      finalPrice = applyPromoCodeForUser({
        code,
        tg_user_id: tgUserId,
        original_price_rub: p.price_rub,
        purchase_kind: "topup",
      }).final_price_rub;
    } catch {
      finalPrice = p.price_rub;
    }
    const bonusBits: string[] = [];
    if (sample.bonus_gb > 0) bonusBits.push(`+${sample.bonus_gb}ГБ`);
    if (sample.bonus_days > 0) bonusBits.push(`+${sample.bonus_days}д`);
    const bonus = bonusBits.length ? ` · ${bonusBits.join(" ")}` : "";
    let t = `${p.id} — +${p.add_gb} ГБ — ${finalPrice} ₽${bonus}`;
    if (t.length > 58) t = `${t.slice(0, 55)}…`;
    return [{ text: t, callback_data: targetUserId ? `gplanpromo:${p.id}:${targetUserId}` : `gplanpromo:${p.id}` }];
  });
  rows.push([inlineBtn("« Главное меню", "home", "menuHome")]);
  return { inline_keyboard: rows };
}

export function replyKeyboardForPayer(tgUserId: number) {
  const linked = findUsersByTelegramChatId(tgUserId);
  if (linked.length > 0) {
    return mainMenuInline(
      false,
      getReferralProgram().enabled,
      isSupportAppealsEnabled(),
      tgUserCanBuyGb(tgUserId),
      tgUserCanBuyWhitelist(tgUserId),
      tgUserCanManageDevices(tgUserId),
      false,
      isAiAssistantEnabled(),
    );
  }
  return newUserKeyboard(
    getSubscriptionShop().sales_disabled,
    isTestSubscriptionEligible(tgUserId),
    isAiAssistantEnabled(),
  );
}

export function durationHintText(durationMonths: 1 | 3 | 6 | 12): string {
  if (durationMonths === 6) {
    return "🔥 <b>Выбран срок: 6 месяцев</b> (скидка 10% на все тарифы)\n\n";
  }
  if (durationMonths === 12) {
    return "👑 <b>Выбран срок: 12 месяцев</b> (скидка 25% на все тарифы)\n\n";
  }
  if (durationMonths === 3) {
    return "📅 <b>Выбран срок: 3 месяца</b>\n\n";
  }
  return "";
}

export function referralPlanPriceLines(percent: number, durationMonths: 1 | 3 | 6 | 12 = 1): string {
  return getSubscriptionShop()
    .plans.map((p) => {
      const title = p.title.trim() || `Тариф ${p.id}`;
      const period = calculatePeriodPrice(p.price_rub, durationMonths);
      const discPrice = referralDiscountedPrice(period.periodFinalRub, percent);
      return `${escHtml(title)}: <s>${period.baseTotalRub} ₽</s> <b>${discPrice} ₽</b>`;
    })
    .join("\n");
}

export function roulettePlanPriceLines(percent: number, durationMonths: 1 | 3 | 6 | 12 = 1): string {
  return getSubscriptionShop()
    .plans.map((p) => {
      const period = calculatePeriodPrice(p.price_rub, durationMonths);
      const discounted = Math.max(
        0,
        Math.floor(period.periodFinalRub - (period.periodFinalRub * percent) / 100),
      );
      return `Тариф ${p.id}: <s>${period.baseTotalRub} ₽</s> <b>${discounted} ₽</b>`;
    })
    .join("\n");
}

/** Экран после перехода по реф-ссылке: тарифы со скидкой; null — скидки нет или продажи закрыты. */
export function buildReferralWelcome(
  chatId: number,
  tgUserId: number,
): { html: string; replyMarkup: ReturnType<typeof vpnPlansKeyboardDiscounted> } | null {
  if (getSubscriptionShop().sales_disabled) return null;
  if (getRoulettePurchaseDiscount(tgUserId)) return null;
  const disc = getActiveReferralDiscount(tgUserId);
  if (!disc) return null;
  promoContextByChat.set(chatId, { flow: "subscription" });
  const html =
    `<b>Вас пригласил ${escHtml(disc.inviter_label)}</b> — для вас тарифы со скидкой <b>${disc.percent}%</b>\n\n` +
    `${referralPlanPriceLines(disc.percent)}\n\n` +
    `Скидка действует до первой оплаты. Выберите тариф:`;
  return { html, replyMarkup: vpnPlansKeyboardDiscounted(disc.percent, { hidePromo: true }) };
}

