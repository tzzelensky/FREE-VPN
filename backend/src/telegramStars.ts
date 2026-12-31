import {
  claimStarsPaymentSession,
  findPromoCodeUsageBySessionId,
  getPaymentSession,
  getPromoCodeById,
  getSubscriptionShop,
  hasOtherConfirmingSessionForPromoUser,
  isOneTimePromoCode,
  markPaymentSessionStars,
  patchPaymentSessionMeta,
  revertConfirmingSessionToStatus,
  validatePromoCodeForUser,
  type PaymentSessionRow,
  type ShopStarsConfig,
} from "./db.js";
import { recordSystemLog } from "./systemLogsStore.js";
import { escHtml } from "./telegram/format.js";
import { cancelPendingSessionsForPromoUser } from "./paymentSessionLogService.js";
import { getComboOffer } from "./comboSubscriptionService.js";
import { getDeviceLimitSettings } from "./deviceLimitStore.js";
import { getWhitelistPurchaseSettings } from "./whitelistPurchaseService.js";
import {
  answerPreCheckoutQuery,
  createTelegramInvoiceLink,
  sendTelegramInvoice,
  sendTelegramHtmlKeep,
  sendTelegramHtml,
  deleteTelegramMessage,
} from "./telegram/api.js";
import { getTelegramPaymentNotifyChatIds } from "./telegram/env.js";
import { publicBrandName } from "./publicBrand.js";
import { applyConfirmedPaymentSession } from "./telegram/paymentFlow.js";

export type StarsCheckout = {
  /** Итоговая сумма инвойса в звёздах (XTR). */
  stars: number;
  title: string;
  description: string;
};

function starsCfg(): ShopStarsConfig {
  const cfg = getSubscriptionShop().stars;
  return {
    enabled: !!cfg?.enabled,
    discount_percent: Math.min(90, Math.max(0, Math.floor(Number(cfg?.discount_percent) || 0))),
    rub_per_star: Number(cfg?.rub_per_star) > 0 ? Number(cfg.rub_per_star) : 2.0,
  };
}

function percentOff(value: number, percent: number): number {
  if (percent <= 0) return value;
  return (value * (100 - Math.min(100, Math.max(0, percent)))) / 100;
}

/** Скидка из промокода сессии (только percent; rub/gb/days для Stars не применяются). */
function promoPercentForSession(sess: PaymentSessionRow): number {
  const usage = findPromoCodeUsageBySessionId(sess.id);
  if (!usage?.promo_id) return 0;
  const promo = getPromoCodeById(usage.promo_id);
  if (!promo || promo.type !== "percent") return 0;
  return Math.min(100, Math.max(0, Math.floor(Number(promo.discount_percent) || 0)));
}

function comboStarsBase(offerId: string): number | null {
  const offer = getComboOffer(offerId);
  if (!offer) return null;
  const shop = getSubscriptionShop();
  const plan = shop.plans.find((p) => p.id === offer.plan_id);
  const planStars = Math.floor(Number(plan?.price_stars) || 0);
  if (planStars <= 0) return null;
  let total = planStars;
  if (offer.include_white_lists) {
    const wl = Math.floor(Number(getWhitelistPurchaseSettings().price_stars) || 0);
    if (wl <= 0) return null;
    total += wl;
  }
  if (offer.include_topup) {
    const top = shop.topup_plans.find((p) => p.id === offer.topup_plan_id);
    const ts = Math.floor(Number(top?.price_stars) || 0);
    if (ts <= 0) return null;
    total += ts;
  }
  if (offer.include_device_slot) {
    const dev = Math.floor(Number(getDeviceLimitSettings().purchase_price_stars) || 0);
    if (dev <= 0) return null;
    total += dev;
  }
  return total;
}

/** Базовая цена в Stars для сессии (без персональных и глобальной скидок). */
function baseStarsForSession(sess: PaymentSessionRow): number | null {
  const shop = getSubscriptionShop();
  switch (sess.kind) {
    case "bulk_subscription_renewal": {
      const plan = shop.plans.find((p) => p.id === sess.plan_id) ?? shop.plans[0];
      const per = Math.floor(Number(plan?.price_stars) || 0);
      if (per <= 0) return null;
      const count = Math.max(1, sess.target_user_ids?.length || 1);
      const months = [1, 3, 6, 12].includes(Number(sess.duration_months))
        ? Number(sess.duration_months)
        : 1;
      let total = per * months * count;
      if (months === 6) total = percentOff(total, 10);
      else if (months === 12) total = percentOff(total, 25);
      return total > 0 ? Math.max(1, Math.ceil(total)) : null;
    }
    case "subscription": {
      const plan = shop.plans.find((p) => p.id === sess.plan_id);
      const per = Math.floor(Number(plan?.price_stars) || 0);
      if (per <= 0) return null;
      const months = [1, 3, 6, 12].includes(Number(sess.duration_months))
        ? Number(sess.duration_months)
        : 1;
      let total = per * months;
      if (months === 6) total = percentOff(total, 10);
      else if (months === 12) total = percentOff(total, 25);
      return total > 0 ? Math.max(1, Math.ceil(total)) : null;
    }
    case "topup": {
      const plan = shop.topup_plans.find((p) => p.id === sess.plan_id);
      const v = Math.floor(Number(plan?.price_stars) || 0);
      return v > 0 ? v : null;
    }
    case "test": {
      if (shop.test_plan.is_free) return null;
      const v = Math.floor(Number(shop.test_plan.price_stars) || 0);
      return v > 0 ? v : null;
    }
    case "device_slot": {
      const v = Math.floor(Number(getDeviceLimitSettings().purchase_price_stars) || 0);
      return v > 0 ? v : null;
    }
    case "white_lists": {
      const v = Math.floor(Number(getWhitelistPurchaseSettings().price_stars) || 0);
      return v > 0 ? v : null;
    }
    case "combo":
      return sess.combo_offer_id ? comboStarsBase(sess.combo_offer_id) : null;
    default:
      return null;
  }
}

function sessionTitle(sess: PaymentSessionRow): string {
  const shop = getSubscriptionShop();
  const months = [1, 3, 6, 12].includes(Number(sess.duration_months))
    ? Number(sess.duration_months)
    : 1;
  const period = months > 1 ? ` · ${months} мес.` : "";
  switch (sess.kind) {
    case "bulk_subscription_renewal": {
      const count = sess.target_user_ids?.length || 0;
      return `Продление всех подписок (${count} шт.)${period}`;
    }
    case "subscription": {
      const plan = shop.plans.find((p) => p.id === sess.plan_id);
      return `${plan?.title ?? "Подписка"}${period}`;
    }
    case "topup": {
      const plan = shop.topup_plans.find((p) => p.id === sess.plan_id);
      return plan?.title ?? "Докупка трафика";
    }
    case "test":
      return shop.test_plan.title || "Тестовая подписка";
    case "device_slot":
      return "Дополнительное устройство";
    case "white_lists":
      return "Белые списки";
    case "combo": {
      const offer = sess.combo_offer_id ? getComboOffer(sess.combo_offer_id) : undefined;
      return offer?.title ?? "Комбо-предложение";
    }
    default:
      return "Покупка VPN";
  }
}

/**
 * Итоговая цена в Stars для платёжной сессии.
 * Порядок: базовая цена → скидка комбо → персональная скидка
 * (промо percent > рулетка > реферал) → глобальная stars.discount_percent.
 * null = Stars отключены; { error } = цена не настроена.
 */
export function resolveStarsCheckoutForSession(
  sess: PaymentSessionRow,
): StarsCheckout | { error: string } | null {
  const cfg = starsCfg();
  if (!cfg.enabled) return null;
  const base = baseStarsForSession(sess);
  if (base == null || base <= 0) {
    return { error: "Для этого тарифа оплата Stars не настроена." };
  }
  let price = base;
  if (sess.kind === "combo" && sess.combo_offer_id) {
    const offer = getComboOffer(sess.combo_offer_id);
    const disc = offer
      ? Math.min(90, Math.max(0, Math.floor(Number(offer.discount_percent) || 0)))
      : 0;
    price = percentOff(price, disc);
  } else {
    const personal =
      promoPercentForSession(sess) ||
      Math.max(0, Math.floor(Number(sess.roulette_discount_percent) || 0)) ||
      Math.max(0, Math.floor(Number(sess.referral_discount_percent) || 0));
    price = percentOff(price, personal);
  }
  price = percentOff(price, cfg.discount_percent);
  const stars = Math.max(1, Math.ceil(price));
  if (!Number.isFinite(stars) || stars <= 0) {
    return { error: "Не удалось рассчитать цену в Stars." };
  }
  const title = `${publicBrandName("VPN")} · ${sessionTitle(sess)}`;
  const bits = [`Оплата ${sessionTitle(sess)} звёздами Telegram`];
  if (sess.is_gift) bits.push("Подарок другу");
  if (cfg.discount_percent > 0) bits.push(`скидка ${cfg.discount_percent}%`);
  return { stars, title, description: bits.join(" · ").slice(0, 255) };
}

const STARS_PAYLOAD_RE = /^stars:([\w-]+):(\d+)$/;

/** Создать ссылку на инвойс Stars (для нативной оплаты через WebApp.openInvoice). */
export async function createStarsInvoiceLinkForSession(sess: PaymentSessionRow): Promise<{
  ok: boolean;
  invoiceUrl?: string;
  stars?: number;
  error?: string;
}> {
  const checkout = resolveStarsCheckoutForSession(sess);
  if (!checkout) return { ok: false, error: "Оплата Stars отключена." };
  if ("error" in checkout) return { ok: false, error: checkout.error };
  const payload = `stars:${sess.id}:${checkout.stars}`;
  const created = await createTelegramInvoiceLink({
    title: checkout.title,
    description: checkout.description,
    payload,
    currency: "XTR",
    prices: [{ label: checkout.title.slice(0, 32), amount: checkout.stars }],
  });
  if (!created.ok || !created.url) {
    console.warn("[telegramStars] createInvoiceLink failed:", created.description);
    return { ok: false, error: created.description ?? "Не удалось создать ссылку на счёт." };
  }
  markPaymentSessionStars(sess.id, checkout.stars);
  return { ok: true, invoiceUrl: created.url, stars: checkout.stars };
}

/** Отправить инвойс Stars по созданной сессии. */
export async function sendStarsInvoiceForSession(sess: PaymentSessionRow): Promise<{
  ok: boolean;
  stars?: number;
  error?: string;
}> {
  const checkout = resolveStarsCheckoutForSession(sess);
  if (!checkout) return { ok: false, error: "Оплата Stars отключена." };
  if ("error" in checkout) return { ok: false, error: checkout.error };
  const payload = `stars:${sess.id}:${checkout.stars}`;
  const sent = await sendTelegramInvoice(sess.tg_chat_id, {
    title: checkout.title,
    description: checkout.description,
    payload,
    currency: "XTR",
    prices: [{ label: checkout.title.slice(0, 32), amount: checkout.stars }],
  });
  if (!sent.ok) {
    console.error("[telegramStars] sendInvoice failed:", sent.description);
    return { ok: false, error: "Не удалось создать счёт. Попробуйте позже." };
  }
  markPaymentSessionStars(sess.id, checkout.stars);
  return { ok: true, stars: checkout.stars };
}

/** pre_checkout_query: подтверждаем только валидный незаклейменный Stars-инвойс. */
type StarsUpdate = {
  pre_checkout_query?: {
    id?: string;
    from?: { id?: number };
    invoice_payload?: string;
    currency?: string;
    total_amount?: number;
  };
  message?: {
    chat?: { id?: number };
    from?: { id?: number };
    successful_payment?: {
      invoice_payload?: string;
      total_amount?: number;
      currency?: string;
    };
  };
};

export async function onStarsPreCheckout(upd: StarsUpdate): Promise<void> {
  const q = upd.pre_checkout_query;
  if (!q?.id || !q.from?.id || !q.invoice_payload) return;
  const answer = (ok: boolean, err?: string) =>
    answerPreCheckoutQuery(String(q.id), ok, err).catch(() => undefined);
  const m = STARS_PAYLOAD_RE.exec(String(q.invoice_payload));
  if (!m) {
    await answer(false, "Некорректный счёт.");
    return;
  }
  const sessionId = m[1]!;
  const amount = Number(m[2]);
  const sess = getPaymentSession(sessionId);
  if (!sess || sess.tg_user_id !== q.from.id || sess.status !== "awaiting_proof" || sess.provider !== "stars") {
    await answer(false, "Счёт не найден или уже оплачен.");
    return;
  }
  const checkout = resolveStarsCheckoutForSession(sess);
  const expected =
    checkout && !("error" in checkout) ? checkout.stars : Math.floor(Number(sess.stars_amount) || 0);
  const totalAmount = Number(q.total_amount);
  if (
    q.currency !== "XTR" ||
    !Number.isFinite(amount) ||
    !Number.isFinite(totalAmount) ||
    amount !== expected ||
    totalAmount !== expected ||
    expected <= 0
  ) {
    await answer(false, "Сумма изменилась — создайте счёт заново.");
    return;
  }
  const usage = findPromoCodeUsageBySessionId(sess.id);
  if (usage?.promo_id) {
    const promo = getPromoCodeById(usage.promo_id);
    if (!promo) {
      await answer(false, "Промокод не найден.");
      return;
    }
    // Если другая сессия с этим промокодом уже в статусе confirming — блокируем гонку платежей
    if (hasOtherConfirmingSessionForPromoUser(promo.id, q.from.id, sess.id)) {
      await answer(false, "Оплата по этому промокоду уже обрабатывается.");
      return;
    }
    // Если промокод одноразовый — на этапе pre_checkout аннулируем другие ожидающие сессии,
    // чтобы исключить гонку и параллельную оплату нескольких инвойсов.
    if (isOneTimePromoCode(promo)) {
      cancelPendingSessionsForPromoUser(promo.id, sess.tg_user_id, sess.id);
    }
    try {
      validatePromoCodeForUser(promo.code, q.from.id, { excludeSessionId: sess.id });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const userText =
        msg === "promo_already_used"
          ? "Промокод уже был использован."
          : msg === "promo_user_limit_reached"
            ? "Лимит использования промокода исчерпан."
            : msg === "promo_limit_reached"
              ? "Общий лимит промокода исчерпан."
              : msg === "promo_expired"
                ? "Срок действия промокода истек."
                : msg === "promo_inactive"
                  ? "Этот промокод сейчас неактивен."
                  : msg === "promo_first_purchase_only"
                    ? "Промокод действует только на первую покупку."
                    : msg === "promo_new_users_only"
                      ? "Промокод только для новых пользователей."
                      : msg === "promo_without_subscriptions"
                        ? "Промокод только для пользователей без активной подписки."
                        : msg === "promo_not_for_user"
                          ? "Промокод не предназначен для вашего аккаунта."
                          : "Промокод недействителен.";
      await answer(false, userText);
      return;
    }
  }
  await answer(true);
}

/** successful_payment: идемпотентная активация покупки через общий flow. */
export async function onStarsSuccessfulPayment(upd: StarsUpdate): Promise<void> {
  const msg = upd.message;
  const pay = msg?.successful_payment;
  if (!pay?.invoice_payload || !msg?.chat?.id) return;
  const m = STARS_PAYLOAD_RE.exec(String(pay.invoice_payload));
  if (!m) return;
  const sessionId = m[1]!;
  const claimed = claimStarsPaymentSession(sessionId);
  if (!claimed) return; // дубликат update или чужая/не-stars сессия
  if (pay.currency !== "XTR") {
    console.error("[telegramStars] rejected unexpected currency:", pay.currency, "session", sessionId);
    revertConfirmingSessionToStatus(sessionId, "awaiting_proof", `unexpected_currency:${pay.currency}`);
    recordSystemLog({
      level: "warn",
      category: "payments",
      source: "payment",
      action: "stars_payment_mismatch",
      message: `Stars-платёж отклонён (неверная валюта ${pay.currency}) для сессии ${sessionId}`,
      meta: { session_id: sessionId, currency: pay.currency },
    });
    return;
  }
  const expectedStars = Math.floor(Number(claimed.stars_amount) || 0);
  const paidStars = Number(pay.total_amount);
  if (!Number.isFinite(paidStars) || paidStars <= 0 || (expectedStars > 0 && paidStars !== expectedStars)) {
    console.error("[telegramStars] rejected amount mismatch:", { paidStars, expectedStars, sessionId });
    revertConfirmingSessionToStatus(sessionId, "awaiting_proof", `amount_mismatch:${paidStars}!=${expectedStars}`);
    recordSystemLog({
      level: "warn",
      category: "payments",
      source: "payment",
      action: "stars_payment_mismatch",
      message: `Stars-платёж отклонён (несовпадение суммы ${paidStars} != ${expectedStars}) для сессии ${sessionId}`,
      meta: { session_id: sessionId, paid_stars: paidStars, expected_stars: expectedStars },
    });
    return;
  }
  if (claimed.tg_user_id && (!msg.from?.id || msg.from.id !== claimed.tg_user_id)) {
    console.error("[telegramStars] rejected user mismatch:", { fromId: msg.from?.id ?? null, expected: claimed.tg_user_id, sessionId });
    revertConfirmingSessionToStatus(sessionId, "awaiting_proof", `user_mismatch:${msg.from?.id ?? "null"}`);
    recordSystemLog({
      level: "warn",
      category: "payments",
      source: "payment",
      action: "stars_payment_mismatch",
      message: `Stars-платёж отклонён (несовпадение пользователя) для сессии ${sessionId}`,
      meta: { session_id: sessionId, from_id: msg.from?.id ?? null, expected_user_id: claimed.tg_user_id },
    });
    return;
  }

  // Мгновенное уведомление пользователю: подписка формируется
  let formingMessageId: number | undefined;
  const isBulk =
    claimed.kind === "bulk_subscription_renewal" ||
    (Array.isArray(claimed.target_user_ids) && claimed.target_user_ids.length > 0);
  try {
    formingMessageId = await sendTelegramHtml(
      msg.chat.id,
      isBulk
        ? "⏳ <b>Оплата Stars получена!</b>\nПродлеваем все ваши подписки, пожалуйста, подождите..."
        : "⏳ <b>Оплата Stars получена!</b>\nФормируем вашу подписку, пожалуйста, подождите...",
    );
  } catch (err) {
    console.warn("[telegramStars] failed to send forming message:", err);
  }

  try {
    await applyConfirmedPaymentSession(claimed, sessionId, { formingMessageId });
  } catch (e) {
    const errText = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    console.error("[telegramStars] activation failed for session", sessionId, errText);
    patchPaymentSessionMeta(sessionId, {
      confirming_since: claimed.confirming_since ?? new Date().toISOString(),
      last_error: errText.slice(0, 500),
    });
    recordSystemLog({
      level: "error",
      category: "payments",
      source: "payment",
      action: "stars_activation_failed",
      actorType: "telegram",
      actorId: String(claimed.tg_user_id),
      message: `Stars оплачены (${pay.total_amount} ⭐), но активация сессии ${sessionId} упала`,
      meta: { session_id: sessionId, stars_amount: pay.total_amount, error: errText.slice(0, 400) },
    });
    if (formingMessageId) {
      await deleteTelegramMessage(msg.chat.id, formingMessageId).catch(() => undefined);
    }
    await sendTelegramHtmlKeep(
      msg.chat.id,
      "Оплата получена, но возникла ошибка активации. Мы уже передали задачу администратору.",
    ).catch(() => undefined);
    await notifyStarsActivationFailureToAdmins(claimed, pay.total_amount, errText).catch(() => undefined);
    return;
  }
  await notifyStarsPaymentToAdmins(claimed, pay.total_amount).catch(() => undefined);
}

async function notifyStarsActivationFailureToAdmins(
  sess: PaymentSessionRow,
  starsAmount: number | undefined,
  errText: string,
): Promise<void> {
  const ids = getTelegramPaymentNotifyChatIds();
  if (!ids.length) return;
  const title = sessionTitle(sess);
  const text =
    `🚨 <b>Stars оплачены, но активация упала!</b>\n\n` +
    `Покупка: <b>${escHtml(title)}</b>\n` +
    `Сумма: <b>${Math.floor(Number(starsAmount) || Number(sess.stars_amount) || 0)} ⭐</b>\n` +
    `Telegram ID: <code>${sess.tg_user_id}</code>\n` +
    `Сессия: <code>${escHtml(sess.id)}</code>\n` +
    `Ошибка: <code>${escHtml(errText.slice(0, 300))}</code>`;
  for (const chatId of ids) {
    await sendTelegramHtmlKeep(chatId, text).catch(() => undefined);
  }
}

async function notifyStarsPaymentToAdmins(
  sess: PaymentSessionRow,
  starsAmount: number | undefined,
): Promise<void> {
  const ids = getTelegramPaymentNotifyChatIds();
  if (!ids.length) return;
  const title = sessionTitle(sess);
  const text =
    `⭐ <b>Оплата Stars получена</b>\n\n` +
    `Покупка: <b>${title}</b>\n` +
    `Сумма: <b>${Math.floor(Number(starsAmount) || Number(sess.stars_amount) || 0)} ⭐</b>\n` +
    `Telegram ID: <code>${sess.tg_user_id}</code>\n` +
    `Сессия: <code>${sess.id}</code>`;
  for (const chatId of ids) {
    await sendTelegramHtmlKeep(chatId, text).catch(() => undefined);
  }
}
