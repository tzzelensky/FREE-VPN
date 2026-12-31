import {
  findUsersByTelegramChatId,
  getPaymentSession,
  getRoulettePurchaseDiscount,
  getSubscriptionShop,
  startPaymentAwaitingProof,
  type PaymentPlanId,
} from "../db.js";
import {
  archiveAndDeletePaymentSession,
  logPaymentBotMessage,
  trackPaymentSessionStart,
} from "../paymentSessionLogService.js";
import {
  calculatePeriodPrice,
  formatPurchasePriceUserLines,
  resolvePurchasePrice,
} from "../purchaseDiscount.js";
import { expiryDateText, getPlanRuntimeMeta, planSummary } from "../services/paymentService.js";
import { sendStarsInvoiceForSession } from "../telegramStars.js";
import { editTelegramHtml, sendTelegramHtml } from "./api.js";
import { escHtml, subscriptionPublicName } from "./format.js";
import { backHomeRow } from "./keyboards.js";
import { sendBotMenuMessage } from "./mainMenuSend.js";
import { buildPaymentMessage } from "./paymentMethods.js";
import { fireAbandonedPurchaseTrigger } from "./paymentFlow.js";

export type TgFromLite = { id: number; username?: string; first_name?: string };

export async function sendBulkRenewalPicker(
  chatId: number,
  tgUserId: number,
  durationMonths: 1 | 3 | 6 | 12 = 1,
  planId?: PaymentPlanId,
  editMessageId?: number,
  onFallbackPlanPicker?: (chatId: number, tgUserId: number) => Promise<void>,
): Promise<void> {
  const linked = findUsersByTelegramChatId(tgUserId);
  if (linked.length <= 1) {
    if (onFallbackPlanPicker) await onFallbackPlanPicker(chatId, tgUserId);
    return;
  }
  const months: 1 | 3 | 6 | 12 = [1, 3, 6, 12].includes(Number(durationMonths))
    ? (Number(durationMonths) as 1 | 3 | 6 | 12)
    : 1;
  const shop = getSubscriptionShop();
  const activePlanId: PaymentPlanId =
    planId && [1, 2, 3].includes(planId)
      ? planId
      : ((shop.plans[0]?.id as PaymentPlanId) ?? 1);
  const plan = shop.plans.find((p) => p.id === activePlanId) ?? shop.plans[0];
  const count = linked.length;
  const baseTotal = (plan?.price_rub ?? 0) * count;
  const periodPricing = calculatePeriodPrice(baseTotal, months);

  const rouletteDisc = getRoulettePurchaseDiscount(tgUserId);
  const roulettePercent = rouletteDisc ? rouletteDisc.discount_percent : 0;
  let finalRub = periodPricing.periodFinalRub;
  if (roulettePercent > 0) {
    finalRub = Math.max(0, Math.floor(finalRub - (finalRub * roulettePercent) / 100));
  }

  const starsPerMonth = Math.floor(Number(plan?.price_stars) || 0);
  let totalStars = starsPerMonth * months * count;
  if (months === 6) totalStars = Math.max(1, Math.round(totalStars * 0.9));
  else if (months === 12) totalStars = Math.max(1, Math.round(totalStars * 0.75));
  if (roulettePercent > 0) {
    totalStars = Math.max(1, Math.floor(totalStars - (totalStars * roulettePercent) / 100));
  }
  const starsCfg = shop.stars;
  if (starsCfg?.enabled && starsCfg.discount_percent > 0) {
    totalStars = Math.max(1, Math.ceil((totalStars * (100 - starsCfg.discount_percent)) / 100));
  }

  const subDays = months === 12 ? Math.max(365, (plan?.days ?? 30) * 12) : (plan?.days ?? 30) * months;
  const monthWord = months === 1 ? "месяц" : months < 5 ? "месяца" : "месяцев";

  const subLines = linked
    .map((u) => `• <b>${escHtml(subscriptionPublicName(u))}</b> (до ${escHtml(expiryDateText(u.expiry_time))})`)
    .join("\n");

  const periodDiscountLine =
    periodPricing.periodDiscountPercent > 0
      ? `Скидка за срок: <b>-${periodPricing.periodDiscountPercent}%</b> (−${periodPricing.periodDiscountRub} ₽)\n`
      : "";
  const rouletteLine =
    roulettePercent > 0
      ? `Автоскидка колеса: <b>-${roulettePercent}%</b>\n`
      : "";

  const html =
    `<b>💳 Продление всех подписок (${count} шт.)</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `<b>Подписки в заказе:</b>\n${subLines}\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n` +
    `Тариф: <b>${escHtml(plan?.title ?? "VPN")}</b> (${plan?.price_rub ?? 0} ₽/мес.)\n` +
    `Срок продления: <b>${months} ${monthWord}</b> (+${subDays} дн. к каждой)\n\n` +
    periodDiscountLine +
    rouletteLine +
    `<b>Итого к оплате:</b> <b>${finalRub} ₽</b>` +
    (starsCfg?.enabled && totalStars > 0 ? `  или  ⭐ <b>${totalStars} ⭐</b>` : "") +
    `\n\nВыберите срок продления и способ оплаты:`;

  const durBtns = ([1, 3, 6, 12] as const).map((m) => {
    const isCur = m === months;
    let label = `${m} мес.`;
    if (m === 6) label = `${m} мес. (-10%)`;
    if (m === 12) label = `${m} мес. (-25%)`;
    return {
      text: isCur ? `• ${label} •` : label,
      callback_data: `pbulk_dur:${m}:${activePlanId}`,
    };
  });

  const kbRows: { text: string; callback_data?: string }[][] = [
    durBtns.slice(0, 2),
    durBtns.slice(2, 4),
  ];

  if (shop.plans.length > 1) {
    kbRows.push(
      shop.plans.map((p) => ({
        text: p.id === activePlanId ? `• ${p.title} •` : p.title,
        callback_data: `pbulk_plan:${p.id}:${months}`,
      })),
    );
  }

  if (starsCfg?.enabled && totalStars > 0) {
    kbRows.push([
      { text: `⭐ Оплатить ${totalStars} ⭐`, callback_data: `pbulk_pay:stars:${activePlanId}:${months}` },
    ]);
  }
  kbRows.push([
    { text: `💳 Оплатить ${finalRub} ₽ (СБП / Карта)`, callback_data: `pbulk_pay:rub:${activePlanId}:${months}` },
  ]);
  kbRows.push([{ text: "« Назад к выбору", callback_data: "pay" }]);

  const kb = { inline_keyboard: kbRows };

  if (editMessageId) {
    const ok = await editTelegramHtml(chatId, editMessageId, html, kb);
    if (ok) return;
  }
  await sendBotMenuMessage(chatId, html, kb, { id: tgUserId }, "subscription_pay");
}

export async function onBulkRenewalChosen(
  chatId: number,
  tgUserId: number,
  planId: PaymentPlanId,
  durationMonths: 1 | 3 | 6 | 12,
  method: "stars" | "rub",
  from?: TgFromLite,
): Promise<void> {
  const linked = findUsersByTelegramChatId(tgUserId);
  if (linked.length === 0) {
    await sendTelegramHtml(chatId, "У вас нет привязанных подписок для продления.", backHomeRow());
    return;
  }
  const months: 1 | 3 | 6 | 12 = [1, 3, 6, 12].includes(Number(durationMonths))
    ? (Number(durationMonths) as 1 | 3 | 6 | 12)
    : 1;
  const meta = getPlanRuntimeMeta(planId);
  const count = linked.length;
  const baseTotal = meta.priceRub * count;
  const priceRes = resolvePurchasePrice({
    tg_user_id: tgUserId,
    original_price_rub: baseTotal,
    duration_months: months,
    plan_id: planId,
    purchase_kind: "subscription",
  });

  const sessionId = startPaymentAwaitingProof(
    chatId,
    tgUserId,
    planId,
    "bulk_subscription_renewal",
    undefined,
    undefined,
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
    false,
    linked.map((u) => u.id),
  );

  fireAbandonedPurchaseTrigger(chatId, tgUserId, sessionId, "subscription");
  trackPaymentSessionStart(sessionId, "chat");

  if (method === "stars") {
    const sess = getPaymentSession(sessionId);
    if (!sess) {
      await sendTelegramHtml(chatId, "Не удалось создать платёжную сессию.", backHomeRow());
      return;
    }
    const inv = await sendStarsInvoiceForSession(sess);
    if (!inv.ok) {
      archiveAndDeletePaymentSession(sessionId, "cancelled");
      await sendTelegramHtml(chatId, inv.error ?? "Не удалось выставить счёт в Stars. Попробуйте оплатить картой или СБП.", backHomeRow());
      return;
    }
    await sendTelegramHtml(
      chatId,
      `⭐ <b>Счёт на ${inv.stars} ⭐ для продления всех подписок (${count} шт.) создан!</b>\n\n` +
      `Оплатите его кнопкой «Pay» в сообщении-счёте ниже. Сразу после оплаты все подписки продлятся автоматически без ожидания проверки чека.`,
    );
    return;
  }

  const durationText = months > 1 ? ` (${months} мес.)` : "";
  const subLines = linked
    .map((u) => `• ${escHtml(subscriptionPublicName(u))}`)
    .join("\n");
  const msg = buildPaymentMessage(
    `<b>Пакетное продление:</b> ${count} подписок${durationText}\n` +
      `<b>Тариф:</b> ${escHtml(planSummary(meta))}\n` +
      `<b>Подписки:</b>\n${subLines}\n\n` +
      formatPurchasePriceUserLines(priceRes, {}),
    `В комментарии к переводу укажите: <code>все подписки</code>\n\n` +
      `После оплаты пришлите в этот чат <b>скриншот или фото подтверждения перевода</b> — администратор проверит чек и сразу продлит все ваши подписки.`,
  );
  logPaymentBotMessage(chatId, msg.html);
  await sendTelegramHtml(chatId, msg.html, msg.reply_markup);
}
