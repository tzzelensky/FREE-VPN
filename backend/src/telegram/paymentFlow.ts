import { isAiAssistantEnabled } from "./geminiAi.js";
import { triggerOnPaymentSessionStart } from "../triggerMailingsService.js";
import {
applyPromoCodeForUser,findUsersByTelegramChatId,getRoulettePurchaseDiscount,getUser,getSubscriptionShop,getPromoCodeByText,
isOneTimePromoCode,
registerPromoCodeUsage,startPaymentAwaitingProof,type PaymentPlanId,type UserRow
} from "../db.js";
import { editTelegramHtml,sendTelegramHtml } from "./api.js";
import { escHtml,formatDaysRu,subscriptionPublicName } from "./format.js";
import {
backHomeRow,newUserKeyboard
} from "./keyboards.js";
import { inlineBtn } from "./inlineButtonStyles.js";
import { buildPaymentMessage, buildProofPromptHint } from "./paymentMethods.js";
import { sendBotMenuMessage } from "./mainMenuSend.js";
import {
createDeviceSlotPurchaseRecord,
getDeviceLimitSettings
} from "../deviceLimitStore.js";
import { activeDeviceSlots,userDeviceTotalLimit } from "../userDeviceSlots.js";
import {
checkDeviceSlotPurchaseAllowed,
deviceLimitCalcSettingsForUser
} from "../deviceLimitEffective.js";

import {
checkWhitelistPurchaseAllowed,
createPendingWhitelistPurchase,findWhitelistPurchaseTarget,
getWhitelistPurchasePriceRub,
getWhitelistPurchaseSettings,
listWhitelistPurchaseTargets,
logWhitelistPurchaseOpened
} from "../whitelistPurchaseService.js";
import { isWhitelistPurchaseVisible } from "../whitelistVaultDb.js";
import { grantFreeTestSubscription } from "../grantFreeTestSubscription.js";
import {
getTestPlanRuntimeMeta,
isTestSubscriptionEligible,tgUserCanBuyGb,
userCanBuyGbTopup
} from "../testSubscription.js";
import {
formatPurchasePriceUserLines,
getActiveReferralDiscount,resolvePurchasePrice
} from "../purchaseDiscount.js";
import { generateSubscriptionName } from "../subscriptionNaming.js";
import {
cancelPendingSessionsForPromoUser,
logPaymentBotMessage,trackPaymentSessionStart
} from "../paymentSessionLogService.js";
import {
buildComboOffersForClient,
defaultSubscriptionClientName,
getComboOffer,
prepareComboPaymentSideEffects,
resolveComboOfferPricing,
validateComboOfferForPurchase
} from "../comboSubscriptionService.js";

import {
applyConfirmedPaymentSession,
getPlanRuntimeMeta,
getTopUpPlanRuntimeMeta,
planSummary,
topupSummary,type PlanRuntimeMeta,
type TopUpPlanRuntimeMeta
} from "../services/paymentService.js";

export {
  applyConfirmedPaymentSession,
  getPlanRuntimeMeta,
  getTopUpPlanRuntimeMeta,
  type PlanRuntimeMeta,
  type TopUpPlanRuntimeMeta,
};

import {
buildReferralWelcome,
clearPromoContextForChat,
clearPromoPendingCodeForChat,
durationHintText,
durationSwitchRows,
gbTopUpPlansKeyboard,
gbTopUpPlansKeyboardDiscounted,
gbTopUpPlansKeyboardPromo,
getPromoContext,
injectComboOfferKeyboardRows,promoContextByChat,
referralPlanPriceLines,
replyKeyboardForPayer,
resolveLinkedTarget,
roulettePlanPriceLines,
setPromoPendingCodeForChat,
userTargetTitle,
vpnPlansKeyboard,
vpnPlansKeyboardDiscounted,
vpnPlansKeyboardForNew,
vpnPlansKeyboardPromo
} from "./paymentKeyboards.js";

import { onBulkRenewalChosen,sendBulkRenewalPicker as sendBulkRenewalPickerImpl } from "./bulkRenewalFlow.js";

export {
  buildReferralWelcome,
  clearPromoContextForChat,
  clearPromoPendingCodeForChat,
  durationSwitchRows,
  gbTopUpPlansKeyboard,
  gbTopUpPlansKeyboardDiscounted,
  gbTopUpPlansKeyboardPromo,
  getPromoContext,
  onBulkRenewalChosen,
  setPromoPendingCodeForChat,
  vpnPlansKeyboard,
  vpnPlansKeyboardDiscounted,
  vpnPlansKeyboardForNew,
  vpnPlansKeyboardPromo,
};

export async function sendBulkRenewalPicker(
  chatId: number,
  tgUserId: number,
  durationMonths: 1 | 3 | 6 | 12 = 1,
  planId?: PaymentPlanId,
  editMessageId?: number,
): Promise<void> {
  return sendBulkRenewalPickerImpl(chatId, tgUserId, durationMonths, planId, editMessageId, sendVpnPlanPicker);
}

export async function sendVpnPlanPicker(
  chatId: number,
  tgUserId: number,
  targetUserId?: number,
  newSubscriptionName?: string,
  isNew?: boolean,
  durationMonths: 1 | 3 | 6 | 12 = 1,
  editMessageId?: number,
): Promise<void> {
  const months = [1, 3, 6, 12].includes(durationMonths) ? durationMonths : 1;
  const linked = findUsersByTelegramChatId(tgUserId);
  const effectiveTargetId =
    targetUserId && targetUserId > 0
      ? targetUserId
      : !isNew && !newSubscriptionName && linked.length === 1
        ? linked[0]!.id
        : undefined;

  promoContextByChat.set(chatId, {
    ...(effectiveTargetId ? { target_user_id: effectiveTargetId } : {}),
    ...(newSubscriptionName && String(newSubscriptionName).trim()
      ? { new_subscription_name: String(newSubscriptionName).trim() }
      : {}),
    flow: "subscription",
  });

  const deliver = async (html: string, kb: unknown) => {
    if (editMessageId) {
      const ok = await editTelegramHtml(chatId, editMessageId, html, kb);
      if (ok) return;
    }
    await sendBotMenuMessage(chatId, html, kb, { id: tgUserId }, "subscription_pay");
  };

  const shop = getSubscriptionShop();
  if (linked.length === 0 && shop.sales_disabled) {
    await deliver(
      "<b>Новые подписки временно недоступны.</b>\n\nОформление для новых клиентов отключено в настройках. После того как администратор привяжет ваш Telegram к аккаунту в панели, здесь можно будет продлить подписку.",
      newUserKeyboard(true, isTestSubscriptionEligible(tgUserId), isAiAssistantEnabled()),
    );
    return;
  }
  const newName = String(newSubscriptionName ?? "").trim();
  const target = resolveLinkedTarget(tgUserId, effectiveTargetId);
  const rouletteDisc = getRoulettePurchaseDiscount(tgUserId);
  const refDisc = !target && !rouletteDisc ? getActiveReferralDiscount(tgUserId) : null;
  const isCreatingNew = Boolean(newName || isNew || (!target && linked.length === 0));
  const durHint = durationHintText(months);

  if (isCreatingNew) {
    const newPrefix = newName ? `<b>Новая подписка:</b> ${escHtml(newName)}\n\n` : `<b>Новая подписка</b>\n\n`;
    if (rouletteDisc) {
      const priceLines = roulettePlanPriceLines(rouletteDisc.discount_percent, months);
      const kb = vpnPlansKeyboardDiscounted(rouletteDisc.discount_percent, { forNew: true, durationMonths: months });
      const comboHint = injectComboOfferKeyboardRows(kb, tgUserId, { forNew: true });
      await deliver(
        `${newPrefix}<b>Применена автоскидка ${rouletteDisc.discount_percent}%</b>\n\n${durHint}${priceLines}${comboHint ?? ""}`,
        kb,
      );
      return;
    }
    const kbNew = vpnPlansKeyboardForNew(months);
    const comboHintNew = injectComboOfferKeyboardRows(kbNew, tgUserId, { forNew: true });
    await deliver(`${newPrefix}${durHint}Тарифы магазина:${comboHintNew ?? ""}`, kbNew);
    return;
  }
  const prefix = target
    ? `<b>Продление подписки:</b> ${escHtml(userTargetTitle(target))}\n\n`
    : "<b>Выберите нужную подписку</b>\n\n";
  if (refDisc) {
    const kbRef = vpnPlansKeyboardDiscounted(refDisc.percent, { hidePromo: true, targetUserId: target?.id, durationMonths: months });
    const comboHintRef = injectComboOfferKeyboardRows(kbRef, tgUserId);
    await deliver(
      `${prefix}<b>Скидка ${refDisc.percent}% по приглашению от ${escHtml(refDisc.inviter_label)}</b> — действует до оплаты.\n\n` +
        `${durHint}${referralPlanPriceLines(refDisc.percent, months)}${comboHintRef ?? ""}`,
      kbRef,
    );
    return;
  }
  if (rouletteDisc) {
    const priceLines = roulettePlanPriceLines(rouletteDisc.discount_percent, months);
    const kbRoulette = vpnPlansKeyboardDiscounted(rouletteDisc.discount_percent, { targetUserId: target?.id, durationMonths: months });
    const comboHintRoulette = injectComboOfferKeyboardRows(kbRoulette, tgUserId, { targetUserId: target?.id });
    await deliver(
      `${prefix}<b>Применена автоскидка ${rouletteDisc.discount_percent}%</b>\n\n${durHint}${priceLines}${comboHintRoulette ?? ""}`,
      kbRoulette,
    );
    return;
  }
  const kbDefault = vpnPlansKeyboard(target?.id, months);
  const comboHintDefault = injectComboOfferKeyboardRows(kbDefault, tgUserId, { targetUserId: target?.id });
  await deliver(`${prefix}${durHint}Тарифы магазина:${comboHintDefault ?? ""}`, kbDefault);
}

export async function sendVpnPlanPickerPromo(
  chatId: number,
  tgUserId: number,
  code: string,
  targetUserId?: number,
  isNew?: boolean,
  durationMonths: 1 | 3 | 6 | 12 = 1,
  editMessageId?: number,
): Promise<void> {
  const months = [1, 3, 6, 12].includes(durationMonths) ? durationMonths : 1;
  const linked = findUsersByTelegramChatId(tgUserId);
  const effectiveTargetId =
    targetUserId && targetUserId > 0
      ? targetUserId
      : !isNew && linked.length === 1
        ? linked[0]!.id
        : undefined;
  const target = resolveLinkedTarget(tgUserId, effectiveTargetId);
  const canonical = String(code ?? "").trim().replace(/\s+/g, "");

  let rewardLine = "";
  let planHint = "";
  try {
    const sample = applyPromoCodeForUser({
      code: canonical,
      tg_user_id: tgUserId,
      original_price_rub: 100,
    });
    const rew: string[] = [];
    if (sample.promo.discount_percent > 0) rew.push(`скидка ${sample.promo.discount_percent}%`);
    if (sample.promo.discount_rub > 0) rew.push(`скидка ${sample.promo.discount_rub} ₽`);
    if (sample.bonus_gb > 0) rew.push(`+${sample.bonus_gb} ГБ`);
    if (sample.bonus_days > 0) rew.push(`+${sample.bonus_days} дн.`);
    rewardLine = rew.length > 0 ? ` (${rew.join(", ")})` : "";
    if (sample.promo.apply_plan_ids?.length) {
      planHint = `\n<i>Действует только на тарифы: ${sample.promo.apply_plan_ids.join(", ")}</i>`;
    }
  } catch {
    // fallback
  }

  const prefix = isNew
    ? `<b>Новая подписка</b>\n\n`
    : target
      ? `<b>Продление подписки:</b> ${escHtml(userTargetTitle(target))}\n\n`
      : "";
  const durHint = durationHintText(months);
  const kb = vpnPlansKeyboardPromo(canonical, tgUserId, effectiveTargetId, months, isNew);
  const text = `${prefix}<b>Промокод применён!</b>${rewardLine}${planHint}\n\n${durHint}Выберите тариф:`;

  if (editMessageId) {
    const ok = await editTelegramHtml(chatId, editMessageId, text, kb);
    if (ok) return;
  }
  await sendBotMenuMessage(chatId, text, kb, { id: tgUserId }, "subscription_pay");
}

export async function sendGbTopUpPlanPicker(chatId: number, tgUserId: number, targetUserId?: number): Promise<void> {
  const linked = findUsersByTelegramChatId(tgUserId);
  if (linked.length === 0) {
    await sendTelegramHtml(
      chatId,
      "<b>Докупка ГБ недоступна.</b>\n\nСначала нужна привязанная подписка в панели. После привязки появится это действие.",
      newUserKeyboard(getSubscriptionShop().sales_disabled, isTestSubscriptionEligible(tgUserId), isAiAssistantEnabled()),
    );
    return;
  }
  if (!tgUserCanBuyGb(tgUserId)) {
    const linked = findUsersByTelegramChatId(tgUserId);
    const nonTest = linked.filter((u) => u.is_test_subscription !== 1);
    const body =
      nonTest.length === 0
        ? "<b>Докупка ГБ недоступна для тестовой подписки.</b>\n\nОформите полный тариф в разделе «Оплата подписки»."
        : nonTest.every((u) => u.total_gb <= 0)
          ? "<b>Докупка ГБ недоступна.</b>\n\nУ вас безлимитный тариф — докупка трафика не требуется."
          : "<b>Докупка ГБ недоступна.</b>";
    await sendTelegramHtml(chatId, body, replyKeyboardForPayer(tgUserId));
    return;
  }
  const target = resolveLinkedTarget(tgUserId, targetUserId);
  if (target && !userCanBuyGbTopup(target)) {
    await sendTelegramHtml(
      chatId,
      "<b>Докупка ГБ недоступна.</b>\n\nУ выбранной подписки безлимитный трафик.",
      replyKeyboardForPayer(tgUserId),
    );
    return;
  }
  if (linked.length > 1 && !target) {
    await sendTelegramHtml(chatId, "<b>Сначала выберите подписку для докупки ГБ.</b>", backHomeRow());
    return;
  }
  const planTargetId = target?.id ?? (linked.length === 1 ? linked[0]!.id : undefined);
  promoContextByChat.set(chatId, {
    ...(planTargetId ? { target_user_id: planTargetId } : {}),
    flow: "topup",
  });
  const prefix = target
    ? `<b>Докупка для подписки:</b> ${escHtml(userTargetTitle(target))}\n\n`
    : "<b>Выберите пакет докупки</b>\n\n";
  const rouletteDisc = getRoulettePurchaseDiscount(tgUserId);
  if (rouletteDisc) {
    const shop = getSubscriptionShop();
    const priceLines = shop.topup_plans
      .map((p) => {
        const discounted = Math.max(
          0,
          Math.floor(p.price_rub - (p.price_rub * rouletteDisc.discount_percent) / 100),
        );
        return `Пакет ${p.id}: <s>${p.price_rub} ₽</s> <b>${discounted} ₽</b>`;
      })
      .join("\n");
    await sendBotMenuMessage(
      chatId,
      `${prefix}<b>Применена автоскидка ${rouletteDisc.discount_percent}%</b>\n\n${priceLines}\n\nГБ добавятся к текущему лимиту после подтверждения оплаты:`,
      gbTopUpPlansKeyboardDiscounted(rouletteDisc.discount_percent, planTargetId),
      { id: tgUserId },
      "buy_gb",
    );
    return;
  }
  await sendBotMenuMessage(
    chatId,
    `${prefix}ГБ добавятся к текущему лимиту после подтверждения оплаты:`,
    gbTopUpPlansKeyboard(planTargetId),
    { id: tgUserId },
    "buy_gb",
  );
}

export type TgFromLite = { id: number; username?: string; first_name?: string };

export function fireAbandonedPurchaseTrigger(
  chatId: number,
  tgUserId: number,
  sessionId: string,
  kind: "subscription" | "topup" | "test" | "white_lists" | "device_slot" | "combo",
): void {
  triggerOnPaymentSessionStart({ tg_chat_id: chatId, tg_user_id: tgUserId, session_id: sessionId, kind });
}

export async function onVpnPlanChosen(
  chatId: number,
  tgUserId: number,
  planId: PaymentPlanId,
  targetUserId?: number,
  newSubscriptionName?: string,
  from?: TgFromLite,
  promoCode?: string,
  durationMonths?: 1 | 3 | 6 | 12,
  createNew?: boolean,
): Promise<void> {
  const linked = findUsersByTelegramChatId(tgUserId);
  const shop = getSubscriptionShop();
  if (linked.length === 0 && shop.sales_disabled) {
    await sendTelegramHtml(
      chatId,
      "<b>Покупка недоступна.</b> Продажи новых подписок отключены.",
      newUserKeyboard(true, isTestSubscriptionEligible(tgUserId), isAiAssistantEnabled()),
    );
    return;
  }
  const effectiveTargetId =
    createNew
      ? undefined
      : targetUserId && targetUserId > 0
        ? targetUserId
        : !newSubscriptionName && linked.length === 1
          ? linked[0]!.id
          : undefined;
  const target = resolveLinkedTarget(tgUserId, effectiveTargetId);
  const meta = getPlanRuntimeMeta(planId);
  const months = [1, 3, 6, 12].includes(Number(durationMonths)) ? (Number(durationMonths) as 1 | 3 | 6 | 12) : 1;
  const newName =
    String(newSubscriptionName ?? "").trim() ||
    (!target
      ? generateSubscriptionName({
          tariff: meta.title,
          existingNames: linked.map((u) => u.name),
        })
      : "");
  if (!target && linked.length > 1 && !newSubscriptionName && !targetUserId) {
    // Если у пользователя несколько подписок и он нажал продлить без выбора подписки
    // (но если он выбрал "создать новую" pnew, он попадает сюда с targetUserId=undefined)
  }
  const cleanPromo = String(promoCode ?? "").trim().replace(/\s+/g, "");
  if (cleanPromo) {
    const promo = getPromoCodeByText(cleanPromo);
    if (promo && isOneTimePromoCode(promo)) {
      cancelPendingSessionsForPromoUser(promo.id, tgUserId);
    }
  }
  let priceRes;
  try {
    priceRes = resolvePurchasePrice({
      tg_user_id: tgUserId,
      original_price_rub: meta.priceRub,
      duration_months: months,
      promo_code: cleanPromo || undefined,
      target_user_id: target?.id,
      new_subscription_name: newName || undefined,
      plan_id: planId,
      purchase_kind: "subscription",
    });
    if (cleanPromo && !priceRes.promo_calc) {
      priceRes = resolvePurchasePrice({
        tg_user_id: tgUserId,
        original_price_rub: meta.priceRub,
        duration_months: months,
        target_user_id: target?.id,
        new_subscription_name: newName || undefined,
        plan_id: planId,
        purchase_kind: "subscription",
      });
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg === "promo_plan_not_allowed") {
      await sendTelegramHtml(chatId, "Этот промокод нельзя применить к выбранному тарифу.", backHomeRow());
      return;
    }
    await sendTelegramHtml(chatId, "Не удалось применить промокод к тарифу.", backHomeRow());
    return;
  }
  const sessionId = startPaymentAwaitingProof(
    chatId,
    tgUserId,
    planId,
    "subscription",
    target?.id,
    newName || undefined,
    {
      username: from?.username,
      first_name: from?.first_name,
    },
    {
      inviter_user_id: priceRes.referral_inviter_user_id,
      discount_percent: priceRes.referral_discount_percent,
      roulette_discount_percent: priceRes.roulette_discount?.percent,
      roulette_discount_spin_id: priceRes.roulette_discount?.spin_id,
    },
    undefined,
    months,
  );
  fireAbandonedPurchaseTrigger(chatId, tgUserId, sessionId, "subscription");
  if (priceRes.promo_calc) {
    registerPromoCodeUsage({
      code: priceRes.promo_calc.promo.code,
      tg_user_id: tgUserId,
      tg_username: from?.username,
      tg_first_name: from?.first_name,
      session_id: sessionId,
      plan_id: planId,
      plan_title: meta.title,
      original_price_rub: priceRes.original_price_rub,
      final_price_rub: priceRes.final_price_rub,
      discount_rub: priceRes.promo_calc.discount_rub,
      bonus_gb: priceRes.promo_calc.bonus_gb,
      bonus_days: priceRes.promo_calc.bonus_days,
    });
  }
  trackPaymentSessionStart(sessionId, "chat");
  const durationText = months > 1 ? ` (${months} мес.)` : "";
  const proofHint = buildProofPromptHint({ verb: "подключит или продлит" });
  const msg = buildPaymentMessage(
    `<b>Выбрано:</b> ${escHtml(planSummary(meta))}${durationText}\n` +
      (newName
        ? `<b>Новая подписка:</b> ${escHtml(newName)}\n`
        : target
          ? `<b>Подписка:</b> ${escHtml(userTargetTitle(target))}\n`
          : "") +
      formatPurchasePriceUserLines(priceRes, { promoCode: cleanPromo }),
    `В комментарии к переводу укажите <b>только номер тарифа</b>: <code>1</code>, <code>2</code> или <code>3</code> ` +
      `(как выбрали выше).\n\n` +
      proofHint,
  );
  logPaymentBotMessage(chatId, msg.html);
  await sendTelegramHtml(chatId, msg.html, msg.reply_markup);
}

export async function sendTestSubscriptionIntro(chatId: number, tgUserId: number): Promise<void> {
  const shop = getSubscriptionShop();
  const testAvailable = isTestSubscriptionEligible(tgUserId);
  if (!testAvailable) {
    await sendTelegramHtml(
      chatId,
      "<b>Тестовая подписка недоступна.</b>\n\nВозможно, она отключена в настройках, у вас уже есть подписка или вы уже оформляли тест ранее.",
      newUserKeyboard(shop.sales_disabled, false, isAiAssistantEnabled()),
    );
    return;
  }
  const meta = getTestPlanRuntimeMeta();
  const gb = meta.total_gb > 0 ? `${meta.total_gb} ГБ` : "безлимит";
  const daysPhrase = formatDaysRu(meta.days);
  const priceLine = meta.isFree
    ? `Бесплатно и даёт <b>${daysPhrase}</b> доступа к VPN (${gb}) — `
    : `Стоит <b>${meta.priceRub} ₽</b> и даёт <b>${daysPhrase}</b> доступа к VPN (${gb}) — `;
  const cta = meta.isFree
    ? `Нажмите кнопку ниже — подписка активируется сразу, ссылка придёт в этот чат.`
    : `Нажмите кнопку ниже — пришлём инструкцию по оплате.`;
  const text =
    `<b>Тестовая подписка</b>\n\n` +
    priceLine +
    `попробуйте сервис без обязательств и оцените скорость и стабильность подключения.\n\n` +
    cta;
  await sendBotMenuMessage(
    chatId,
    text,
    {
      inline_keyboard: [
        [{ text: meta.isFree ? "Получить бесплатно" : "Получить тестовую подписку", callback_data: "test_get" }],
        [inlineBtn("« Меню", "home", "menuHome")],
      ],
    },
    { id: tgUserId },
    "subscription_pay",
  );
}

export async function onTestSubscriptionGet(
  chatId: number,
  tgUserId: number,
  from?: TgFromLite,
): Promise<void> {
  const shop = getSubscriptionShop();
  if (!isTestSubscriptionEligible(tgUserId)) {
    await sendTelegramHtml(
      chatId,
      "<b>Тестовая подписка недоступна.</b>",
      newUserKeyboard(shop.sales_disabled, false, isAiAssistantEnabled()),
    );
    return;
  }
  const meta = getTestPlanRuntimeMeta();
  if (meta.isFree) {
    const result = await grantFreeTestSubscription({
      chatId,
      tgUserId,
      username: from?.username,
      firstName: from?.first_name,
      notifyClient: true,
    });
    if (!result.ok) {
      await sendTelegramHtml(
        chatId,
        `<b>${escHtml(result.error)}</b>`,
        newUserKeyboard(shop.sales_disabled, false, isAiAssistantEnabled()),
      );
    }
    return;
  }
  const sessionId = startPaymentAwaitingProof(chatId, tgUserId, 1, "test", undefined, undefined, {
    username: from?.username,
    first_name: from?.first_name,
  });
  fireAbandonedPurchaseTrigger(chatId, tgUserId, sessionId, "test");
  trackPaymentSessionStart(sessionId, "chat");
  const msg = buildPaymentMessage(
    `<b>Выбрано:</b> ${escHtml(meta.title)} — ${escHtml(planSummary(meta))}\n` +
      `<b>Сумма к оплате:</b> ${meta.priceRub} ₽\n\n`,
    `В комментарии к переводу укажите слово <b>тест</b>.\n\n` +
      `Промокоды к тестовой подписке не применяются.\n\n` +
      buildProofPromptHint({ verb: "подключит" }),
  );
  logPaymentBotMessage(chatId, msg.html);
  await sendTelegramHtml(chatId, msg.html, msg.reply_markup);
}

export async function onGbTopUpPlanChosen(
  chatId: number,
  tgUserId: number,
  planId: PaymentPlanId,
  targetUserId?: number,
  from?: TgFromLite,
  promoCode?: string,
): Promise<void> {
  const linked = findUsersByTelegramChatId(tgUserId);
  if (linked.length === 0) {
    await sendTelegramHtml(
      chatId,
      "<b>Докупка ГБ недоступна.</b> Нет привязанной подписки.",
      newUserKeyboard(getSubscriptionShop().sales_disabled, isTestSubscriptionEligible(tgUserId), isAiAssistantEnabled()),
    );
    return;
  }
  const target = resolveLinkedTarget(tgUserId, targetUserId) ?? (linked.length === 1 ? linked[0] : undefined);
  if (target?.is_test_subscription === 1) {
    await sendTelegramHtml(
      chatId,
      "<b>Докупка ГБ недоступна для тестовой подписки.</b>\n\nОформите полный тариф в разделе «Оплата подписки».",
      replyKeyboardForPayer(tgUserId),
    );
    return;
  }
  if (target && !userCanBuyGbTopup(target)) {
    await sendTelegramHtml(
      chatId,
      "<b>Докупка ГБ недоступна.</b>\n\nУ выбранной подписки безлимитный трафик.",
      replyKeyboardForPayer(tgUserId),
    );
    return;
  }
  if (linked.length > 1 && !target) {
    await sendTelegramHtml(chatId, "<b>Выберите подписку, к которой нужно докупить ГБ.</b>", backHomeRow());
    return;
  }
  const meta = getTopUpPlanRuntimeMeta(planId);
  const cleanPromo = String(promoCode ?? "").trim();
  if (!cleanPromo) clearPromoPendingCodeForChat(chatId);
  else {
    const promo = getPromoCodeByText(cleanPromo);
    if (promo && isOneTimePromoCode(promo)) {
      cancelPendingSessionsForPromoUser(promo.id, tgUserId);
    }
  }
  let priceRes;
  try {
    priceRes = resolvePurchasePrice({
      tg_user_id: tgUserId,
      original_price_rub: meta.priceRub,
      promo_code: cleanPromo || undefined,
      allow_referral: false,
      purchase_kind: "topup",
    });
    if (cleanPromo && !priceRes.promo_calc) {
      priceRes = resolvePurchasePrice({
        tg_user_id: tgUserId,
        original_price_rub: meta.priceRub,
        allow_referral: false,
        purchase_kind: "topup",
      });
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg === "promo_plan_not_allowed") {
      await sendTelegramHtml(
        chatId,
        "Этот промокод действует только для выбранных тарифов подписки, не для докупки ГБ.",
        backHomeRow(),
      );
      return;
    }
    await sendTelegramHtml(chatId, "Не удалось применить промокод.", backHomeRow());
    return;
  }
  const sessionId = startPaymentAwaitingProof(chatId, tgUserId, planId, "topup", target?.id, undefined, {
    username: from?.username,
    first_name: from?.first_name,
  }, {
    roulette_discount_percent: priceRes.roulette_discount?.percent,
    roulette_discount_spin_id: priceRes.roulette_discount?.spin_id,
  });
  fireAbandonedPurchaseTrigger(chatId, tgUserId, sessionId, "topup");
  if (priceRes.promo_calc) {
    registerPromoCodeUsage({
      code: priceRes.promo_calc.promo.code,
      tg_user_id: tgUserId,
      tg_username: from?.username,
      tg_first_name: from?.first_name,
      session_id: sessionId,
      plan_id: planId,
      plan_title: meta.title,
      original_price_rub: priceRes.original_price_rub,
      final_price_rub: priceRes.final_price_rub,
      discount_rub: priceRes.promo_calc.discount_rub,
      bonus_gb: priceRes.promo_calc.bonus_gb,
      bonus_days: priceRes.promo_calc.bonus_days,
    });
  }
  clearPromoPendingCodeForChat(chatId);
  trackPaymentSessionStart(sessionId, "chat");
  const msg = buildPaymentMessage(
    `<b>Выбрано:</b> ${escHtml(topupSummary(meta))}\n` +
      (target ? `<b>Подписка:</b> ${escHtml(userTargetTitle(target))}\n` : "") +
      `<b>Пополнение:</b> +${meta.add_gb} ГБ\n` +
      formatPurchasePriceUserLines(priceRes, { promoCode: cleanPromo }),
    `В комментарии к переводу укажите <b>номер пакета докупки</b>: <code>1</code>, <code>2</code> или <code>3</code>.\n\n` +
      buildProofPromptHint({ verb: "начислит" }),
  );
  logPaymentBotMessage(chatId, msg.html);
  await sendTelegramHtml(chatId, msg.html, msg.reply_markup);
}

export async function sendWhitelistPurchaseMenu(chatId: number, tgUserId: number): Promise<void> {
  logWhitelistPurchaseOpened("bot", tgUserId);
  if (!isWhitelistPurchaseVisible()) {
    await sendTelegramHtml(chatId, "Белые списки сейчас недоступны.", backHomeRow());
    return;
  }
  const linked = findUsersByTelegramChatId(tgUserId);
  const targets = listWhitelistPurchaseTargets(linked);
  if (targets.length === 0) {
    const fallback = findWhitelistPurchaseTarget(tgUserId, linked);
    if (!fallback) {
      await sendTelegramHtml(
        chatId,
        "Белые списки можно подключить только к активной подписке. Сначала оформите основную подписку.",
        {
          inline_keyboard: [
            [{ text: "Купить подписку", callback_data: "pay" }],
            [{ text: "« В меню", callback_data: "home" }],
          ],
        },
      );
      return;
    }
    const check = checkWhitelistPurchaseAllowed(fallback);
    if (!check.ok) {
      await sendTelegramHtml(chatId, check.message, backHomeRow());
      return;
    }
  }
  if (targets.length > 1) {
    await sendBotMenuMessage(
      chatId,
      "<b>Выберите подписку для белых списков:</b>",
      whitelistPurchaseTargetKeyboard(targets),
      { id: tgUserId },
      "whitelist",
    );
    return;
  }
  await sendWhitelistPurchaseMenuForTarget(chatId, tgUserId, targets[0]!.id);
}

export function whitelistPurchaseTargetKeyboard(users: UserRow[]) {
  const rows = users.map((u) => [
    inlineBtn(subscriptionPublicName(u).slice(0, 58), `wlsel:${u.id}`, "pickSubscription"),
  ]);
  rows.push([inlineBtn("« В меню", "home", "menuHome")]);
  return { inline_keyboard: rows };
}

export async function sendWhitelistPurchaseMenuForTarget(
  chatId: number,
  tgUserId: number,
  targetUserId: number,
): Promise<void> {
  const target = getUser(targetUserId);
  if (!target || String(target.tg_id ?? "").trim() !== String(tgUserId).trim()) {
    await sendTelegramHtml(chatId, "Подписка не найдена.", backHomeRow());
    return;
  }
  const check = checkWhitelistPurchaseAllowed(target);
  if (!check.ok) {
    await sendTelegramHtml(chatId, check.message, backHomeRow());
    return;
  }
  const settings = getWhitelistPurchaseSettings();
  const price = getWhitelistPurchasePriceRub();
  const desc = settings.bot_description.trim() || "Дополнительные VLESS-ключи для белого списка.";
  const linked = findUsersByTelegramChatId(tgUserId);
  const canPickOther = listWhitelistPurchaseTargets(linked).length > 1;
  await sendBotMenuMessage(
    chatId,
    `<b>Белые списки</b>\n\n${escHtml(desc)}\n\n` +
      `<b>Подписка:</b> ${escHtml(userTargetTitle(target))}\n` +
      `<b>Стоимость:</b> ${price} ₽\n\n` +
      `После оплаты ключи будут добавлены в вашу подписку. Вам нужно будет обновить подписку в приложении.`,
    {
      inline_keyboard: [
        [inlineBtn("Купить белые списки", `wlbuy:${target.id}`, "buyWhitelist")],
        [{ text: "Инструкция по обновлению", callback_data: "wlinstr" }],
        [
          inlineBtn(
            canPickOther ? "« Назад" : "« В меню",
            canPickOther ? "wlmenu" : "home",
            "menuHome",
          ),
        ],
      ],
    },
    { id: tgUserId },
    "whitelist",
  );
}

export async function onWhitelistPurchaseStart(
  chatId: number,
  tgUserId: number,
  targetUserId: number,
  from?: TgFromLite,
): Promise<void> {
  const target = getUser(targetUserId);
  if (!target || String(target.tg_id ?? "").trim() !== String(tgUserId).trim()) {
    await sendTelegramHtml(chatId, "Подписка не найдена.", backHomeRow());
    return;
  }
  const check = checkWhitelistPurchaseAllowed(target);
  if (!check.ok) {
    await sendTelegramHtml(chatId, check.message, backHomeRow());
    return;
  }
  const price = getWhitelistPurchasePriceRub();
  const sessionId = startPaymentAwaitingProof(chatId, tgUserId, 1, "white_lists", target.id, undefined, {
    username: from?.username,
    first_name: from?.first_name,
  });
  fireAbandonedPurchaseTrigger(chatId, tgUserId, sessionId, "white_lists");
  createPendingWhitelistPurchase({ user: target, payment_id: sessionId, amount: price });
  trackPaymentSessionStart(sessionId, "chat");
  const msg = buildPaymentMessage(
    `<b>Покупка белых списков</b>\n\n` +
      `<b>Подписка:</b> ${escHtml(userTargetTitle(target))}\n` +
      `<b>Сумма к оплате:</b> ${price} ₽\n\n`,
    buildProofPromptHint({ verb: "подключит" }),
  );
  logPaymentBotMessage(chatId, msg.html);
  await sendTelegramHtml(chatId, msg.html, msg.reply_markup);
}

export async function onDeviceSlotPurchaseStart(
  chatId: number,
  tgUserId: number,
  targetUserId: number,
  from?: TgFromLite,
): Promise<void> {
  const target = getUser(targetUserId);
  if (!target || String(target.tg_id ?? "").trim() !== String(tgUserId).trim()) {
    await sendTelegramHtml(chatId, "Подписка не найдена.", backHomeRow());
    return;
  }
  const check = checkDeviceSlotPurchaseAllowed(target);
  if (!check.ok) {
    await sendTelegramHtml(chatId, check.message, backHomeRow());
    return;
  }
  const dl = getDeviceLimitSettings();
  const price = dl.purchase_price_rub;
  const sessionId = startPaymentAwaitingProof(chatId, tgUserId, 1, "device_slot", target.id, undefined, {
    username: from?.username,
    first_name: from?.first_name,
  });
  fireAbandonedPurchaseTrigger(chatId, tgUserId, sessionId, "device_slot");
  createDeviceSlotPurchaseRecord({
    user_id: target.id,
    subscription_id: target.id,
    payment_id: sessionId,
    slots_count: 1,
    price_per_slot: price,
    amount_total: price,
    status: "pending",
    expires_at: target.expiry_time > 0 ? target.expiry_time : 0,
    admin_comment: "",
  });
  trackPaymentSessionStart(sessionId, "chat");
  const calc = deviceLimitCalcSettingsForUser(target);
  const active = activeDeviceSlots(target.device_slots ?? []).length;
  const limit = userDeviceTotalLimit(target, calc);
  const msg = buildPaymentMessage(
    `<b>Дополнительное место для устройства</b>\n\n` +
      `<b>Подписка:</b> ${escHtml(userTargetTitle(target))}\n` +
      `<b>Сейчас:</b> ${active}/${limit} устройств\n` +
      `<b>Сумма к оплате:</b> ${price} ₽\n\n`,
    `В комментарии к переводу укажите: <code>device_slot</code>\n\n` +
      buildProofPromptHint({ verb: "подключит" }),
  );
  logPaymentBotMessage(chatId, msg.html);
  await sendBotMenuMessage(chatId, msg.html, msg.reply_markup, from ?? { id: tgUserId }, "buy_device");
}

export async function onComboChosen(
  chatId: number,
  tgUserId: number,
  offerId: string,
  targetUserId?: number,
  from?: TgFromLite,
  isNewFlow?: boolean,
): Promise<void> {
  const offer = getComboOffer(offerId);
  if (!offer) {
    await sendTelegramHtml(chatId, "Комбо-предложение не найдено.", backHomeRow());
    return;
  }
  const ctx = getPromoContext(chatId);
  const linked = findUsersByTelegramChatId(tgUserId);
  const explicitTarget = targetUserId && targetUserId > 0 ? linked.find((u) => u.id === targetUserId) : undefined;
  const ctxTarget = ctx?.target_user_id ? linked.find((u) => u.id === ctx.target_user_id) : undefined;
  let target = explicitTarget ?? ctxTarget;
  const newName = isNewFlow
    ? String(ctx?.new_subscription_name ?? "").trim()
    : "";
  if (!target && !newName && linked.length > 1) {
    const built = buildComboOffersForClient(tgUserId, linked).find((o) => o.id === offer.id);
    if (built?.preferred_subscription_id) {
      target = linked.find((u) => u.id === built.preferred_subscription_id);
    }
  }
  if (!target && !newName && linked.length === 1) {
    target = linked[0];
  }
  const check = validateComboOfferForPurchase(offer, {
    tg_user_id: tgUserId,
    target_user_id: target?.id,
    new_subscription_name:
      newName ||
      (linked.length === 0
        ? defaultSubscriptionClientName({ tg_username: from?.username, tg_first_name: from?.first_name })
        : undefined),
  });
  if (!check.ok) {
    await sendTelegramHtml(chatId, check.message ?? "Комбо-предложение недоступно.", backHomeRow());
    return;
  }
  const pricing = resolveComboOfferPricing(offer);
  const sessionId = startPaymentAwaitingProof(
    chatId,
    tgUserId,
    offer.plan_id,
    "combo",
    target?.id,
    newName || undefined,
    { username: from?.username, first_name: from?.first_name },
    undefined,
    offer.id,
  );
  fireAbandonedPurchaseTrigger(chatId, tgUserId, sessionId, "combo");
  prepareComboPaymentSideEffects(offer, sessionId, target);
  trackPaymentSessionStart(sessionId, "chat");
  const partsLines = pricing.parts.map((p) => `• ${escHtml(p.label)} — ${p.price_rub} ₽`).join("\n");
  const hintOffer = buildComboOffersForClient(tgUserId, linked, {
    target_user_id: target?.id,
    for_new: Boolean(newName) || linked.length === 0,
  }).find((o) => o.id === offer.id);
  const subHint = hintOffer?.for_subscription_hint
    ? `\n<i>${escHtml(hintOffer.for_subscription_hint)}</i>\n`
    : "";
  const msg = buildPaymentMessage(
    `<b>🎁 ${escHtml(offer.title)}</b>\n\n` +
      (newName
        ? `<b>Новая подписка:</b> ${escHtml(newName)}\n`
        : target
          ? `<b>Подписка:</b> ${escHtml(userTargetTitle(target))}\n`
          : "") +
      subHint +
      `${partsLines}\n\n` +
      `<b>Сумма:</b> <s>${pricing.original_rub} ₽</s> <b>${pricing.final_rub} ₽</b> (−${pricing.discount_percent}%)\n\n`,
    `В комментарии к переводу укажите: <code>combo</code>\n\n` +
      `Промокоды к комбо не применяются.\n\n` +
      buildProofPromptHint({ verb: "подключит" }),
  );
  logPaymentBotMessage(chatId, msg.html);
  await sendTelegramHtml(chatId, msg.html, msg.reply_markup);
}

export {
  sendWhitelistInstructionMenu,
  onPaymentProofText,
  onPaymentProofPhoto,
  onPaymentProofDocument,
  onAdminPaymentConfirm,
  onReferralRewardChosen,
  onAdminPaymentReject,
} from "./paymentProofHandlers.js";
export type { AdminPaymentReceiptMessage } from "../adminPaymentReceipt.js";


