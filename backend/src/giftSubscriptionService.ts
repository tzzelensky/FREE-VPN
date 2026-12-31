import {
  createUser,
  extendExpiryMs,
  findUsersByTelegramChatId,
  getSubscriptionShop,
  getUser,
  snapExpiryTimeToNoonLocal,
  updateUserRow,
  type PaymentPlanId,
  type PaymentSessionRow,
  type UserRow,
} from "./db.js";
import {
  createPendingGift,
  getGiftById,
  getGiftByPaymentSessionId,
  getGiftByToken,
  markGiftBuyerBonusApplied,
  markGiftCancelled,
  markGiftClaimed,
  markGiftReady,
} from "./giftSubscriptionStore.js";
import type { GiftSubscriptionRow } from "./giftSubscriptionTypes.js";
import { calculatePeriodPrice } from "./purchaseDiscount.js";
import { publicBrandName } from "./publicBrand.js";
import { generateSubscriptionName } from "./subscriptionNaming.js";
import { getCachedBotUsername } from "./telegram/api.js";
import { escHtml, subscriptionPublicName } from "./telegram/format.js";

const DAY_MS = 86_400_000;

/** Дефолт, если в магазине не задано. */
export const GIFT_BUYER_BONUS_DAYS_DEFAULT = 5;

/** Сколько дней бонуса дарителю (настройка магазина, 0 = выкл). */
export function getGiftBuyerBonusDays(): number {
  const n = Math.floor(Number(getSubscriptionShop().gift_subscription_buyer_bonus_days));
  if (!Number.isFinite(n)) return GIFT_BUYER_BONUS_DAYS_DEFAULT;
  return Math.max(0, Math.min(365, n));
}

/** @deprecated используйте getGiftBuyerBonusDays() */
export const GIFT_BUYER_BONUS_DAYS = GIFT_BUYER_BONUS_DAYS_DEFAULT;

function planRuntimeMeta(planId: PaymentPlanId) {
  const row = getSubscriptionShop().plans.find((p) => p.id === planId);
  if (!row) {
    return { title: "Тариф", total_gb: 0, days: 30, price_rub: 0, device_limit_count: 1 };
  }
  return {
    title: row.title,
    total_gb: row.total_gb,
    days: row.days,
    price_rub: row.price_rub,
    device_limit_count: Math.max(1, Math.min(50, Math.floor(Number(row.device_limit_count) || 1))),
  };
}

export function isGiftSubscriptionEnabled(): boolean {
  return getSubscriptionShop().gift_subscription_enabled === true;
}

export function giftClaimLink(token: string): string {
  const bot = getCachedBotUsername();
  const t = String(token ?? "").trim().toLowerCase();
  if (!bot || !t) return "";
  return `https://t.me/${bot}?start=gift_${t}`;
}

export function giftPublicDto(g: GiftSubscriptionRow) {
  return {
    id: g.id,
    token: g.token,
    status: g.status,
    plan_title: g.plan_title,
    duration_months: g.duration_months,
    total_gb: g.total_gb,
    days: g.days,
    device_limit_count: g.device_limit_count,
    price_rub: g.price_rub,
    claim_link: giftClaimLink(g.token),
    expires_at: g.expires_at,
    ready_at: g.ready_at,
    claimed_at: g.claimed_at,
    buyer_bonus_days: getGiftBuyerBonusDays(),
    buyer_bonus_applied: Boolean(g.buyer_bonus_applied_at),
  };
}

export function giftReadyShareText(gift: GiftSubscriptionRow): string {
  const period = formatGiftPeriodLabel(gift.duration_months);
  return `🎁 Тебе подарок — подписка ${publicBrandName("VPN")} (${gift.plan_title}, ${period})! Открой ссылку и активируй.`;
}

/** Текст в чат дарителю, когда подарок готов (дубль WebApp). */
export function giftReadyBuyerTelegramHtml(gift: GiftSubscriptionRow): string {
  const link = giftClaimLink(gift.token);
  const period = formatGiftPeriodLabel(gift.duration_months);
  const gb = gift.total_gb > 0 ? `${gift.total_gb} ГБ` : "безлимит";
  const bonusDays = getGiftBuyerBonusDays();
  const bonusLine =
    bonusDays > 0
      ? `\n\n✨ Когда друг активирует подарок, вам начислим <b>+${bonusDays} дней</b> к своей подписке.`
      : "";
  return (
    `🎁 <b>Подарок готов!</b>\n\n` +
    `Тариф: <b>${escHtml(gift.plan_title)}</b>\n` +
    `${escHtml(period)} · ${escHtml(gb)} · ${gift.device_limit_count} устр.\n\n` +
    `Отправьте ссылку другу — он откроет бота и активирует подписку:\n` +
    (link ? `<code>${escHtml(link)}</code>` : `<code>gift_${escHtml(gift.token)}</code>`) +
    bonusLine
  );
}

export function giftReadyShareUrl(gift: GiftSubscriptionRow): string {
  const link = giftClaimLink(gift.token);
  if (!link) return "";
  return `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(giftReadyShareText(gift))}`;
}

export function giftMetaFromPlan(
  planId: PaymentPlanId,
  durationMonths: 1 | 3 | 6 | 12,
): {
  plan_title: string;
  total_gb: number;
  days: number;
  device_limit_count: number;
  price_rub: number;
} {
  const meta = planRuntimeMeta(planId);
  const months = durationMonths;
  const days = months === 12 ? Math.max(365, meta.days * 12) : meta.days * months;
  const total_gb = meta.total_gb > 0 ? meta.total_gb * months : 0;
  const period = calculatePeriodPrice(meta.price_rub, months);
  return {
    plan_title: meta.title,
    total_gb,
    days,
    device_limit_count: meta.device_limit_count,
    price_rub: period.periodFinalRub,
  };
}

/** Создаёт pending-подарок, привязанный к сессии оплаты. */
export function attachPendingGiftToSession(
  sess: PaymentSessionRow,
  priceRub: number,
  profile?: { username?: string; first_name?: string },
): GiftSubscriptionRow {
  const months =
    sess.duration_months && [1, 3, 6, 12].includes(sess.duration_months) ? sess.duration_months : 1;
  const meta = giftMetaFromPlan(sess.plan_id, months);
  return createPendingGift({
    buyer_tg_id: sess.tg_chat_id,
    buyer_username: profile?.username ?? sess.tg_username,
    buyer_first_name: profile?.first_name ?? sess.tg_first_name,
    plan_id: sess.plan_id,
    plan_title: meta.plan_title,
    duration_months: months,
    total_gb: meta.total_gb,
    days: meta.days,
    device_limit_count: meta.device_limit_count,
    price_rub: Math.max(0, Math.floor(priceRub)),
    payment_session_id: sess.id,
  });
}

export function activateGiftAfterPayment(
  sessionId: string,
  bonuses?: { bonusGb?: number; bonusDays?: number },
): GiftSubscriptionRow | undefined {
  const pending = getGiftByPaymentSessionId(sessionId);
  if (!pending) return undefined;
  return markGiftReady(pending.id, bonuses);
}

export function cancelGiftForPayment(sessionId: string): void {
  const pending = getGiftByPaymentSessionId(sessionId);
  if (pending) markGiftCancelled(pending.id);
}

export type ClaimGiftResult =
  | { ok: true; gift: GiftSubscriptionRow; user: UserRow; created: boolean }
  | { ok: false; error: string; message: string };

/**
 * Активирует подарок на аккаунт получателя.
 * Всегда создаёт отдельную подписку «Подарок …», чтобы не смешивать с личной.
 */
export function claimGiftSubscription(token: string, claimerTgId: number): ClaimGiftResult {
  const tg = Math.floor(Number(claimerTgId));
  if (!Number.isFinite(tg) || tg <= 0) {
    return { ok: false, error: "bad_tg", message: "Некорректный Telegram ID." };
  }
  const gift = getGiftByToken(token);
  if (!gift) {
    return { ok: false, error: "not_found", message: "Подарок не найден." };
  }
  if (gift.status === "claimed") {
    return { ok: false, error: "already_claimed", message: "Этот подарок уже активирован." };
  }
  if (gift.status === "cancelled") {
    return { ok: false, error: "cancelled", message: "Подарок отменён." };
  }
  if (gift.status === "expired" || Date.parse(gift.expires_at) <= Date.now()) {
    return { ok: false, error: "expired", message: "Срок действия подарка истёк." };
  }
  if (gift.status !== "ready") {
    return { ok: false, error: "not_ready", message: "Подарок ещё не готов к активации." };
  }
  if (gift.buyer_tg_id === tg) {
    return { ok: false, error: "self_claim", message: "Нельзя активировать свой же подарок." };
  }

  const linked = findUsersByTelegramChatId(tg);
  const existingNames = linked.map((u) => u.name);
  const displayName = generateSubscriptionName({
    tariff: `Подарок · ${gift.plan_title}`,
    existingNames,
  });
  const expiryMs = snapExpiryTimeToNoonLocal(Date.now() + gift.days * DAY_MS);

  let user: UserRow;
  try {
    user = createUser({
      name: displayName,
      email: `${tg}@tg.vpn`,
      tg_id: String(tg),
      total_gb: gift.total_gb,
      expiry_time: expiryMs,
      enable: 1,
      device_limit_count: gift.device_limit_count,
      comment: `Подарок от tg:${gift.buyer_tg_id}, тариф #${gift.plan_id} (${gift.duration_months} мес.)`,
    });
  } catch (e) {
    return {
      ok: false,
      error: "create_failed",
      message: e instanceof Error ? e.message : "Не удалось создать подписку.",
    };
  }

  const claimed = markGiftClaimed(gift.id, tg, user.id);
  if (!claimed) {
    return { ok: false, error: "race", message: "Подарок уже кто-то активировал." };
  }

  return { ok: true, gift: claimed, user, created: true };
}

export type GiftBuyerBonusResult =
  | { ok: true; days: number; user: UserRow; gift: GiftSubscriptionRow }
  | { ok: false; reason: "already" | "no_subscription" | "unlimited" | "missing_gift" | "disabled" };

/** Срок «как вечный» (админ/заглушка на 2100) — бонус дней не имеет смысла. */
const GIFT_BONUS_MAX_REMAINING_MS = 10 * 365 * DAY_MS;

function isGiftBonusEligibleExpiry(expiryMs: number, nowMs = Date.now()): boolean {
  const exp = Number(expiryMs) || 0;
  if (exp <= 0) return false;
  const remaining = exp - nowMs;
  // Истёкшие — ок (продлим от now). Слишком далёкий срок — как безлимит.
  if (remaining > GIFT_BONUS_MAX_REMAINING_MS) return false;
  return true;
}

/** Начисляет дарителю +N дней после активации подарка другом (один раз). */
export function applyGiftBuyerBonus(giftId: string): GiftBuyerBonusResult {
  const gift = getGiftById(giftId);
  if (!gift) return { ok: false, reason: "missing_gift" };
  if (gift.buyer_bonus_applied_at) return { ok: false, reason: "already" };
  const bonusDays = getGiftBuyerBonusDays();
  if (bonusDays <= 0) return { ok: false, reason: "disabled" };

  const linked = findUsersByTelegramChatId(gift.buyer_tg_id);
  const timed = linked
    .filter((u) => isGiftBonusEligibleExpiry(Number(u.expiry_time) || 0))
    .sort((a, b) => Number(b.expiry_time) - Number(a.expiry_time));
  const target = timed[0];
  if (!target) {
    if (linked.length > 0) return { ok: false, reason: "unlimited" };
    return { ok: false, reason: "no_subscription" };
  }

  const wasDisabled = target.enable !== 1;
  const nextExpiry = extendExpiryMs(target.expiry_time, bonusDays);
  const updated = updateUserRow(target.id, { expiry_time: nextExpiry, enable: 1 }) ?? getUser(target.id);
  if (!updated) return { ok: false, reason: "no_subscription" };
  if (wasDisabled) {
    void import("./userSync.js")
      .then((m) => m.pushClientListToAllDeployedServers())
      .catch((e) => console.error("[gift-bonus] push after re-enable:", e instanceof Error ? e.message : e));
  }

  const marked = markGiftBuyerBonusApplied(gift.id, {
    days: bonusDays,
    user_id: updated.id,
  });
  return {
    ok: true,
    days: bonusDays,
    user: updated,
    gift: marked ?? gift,
  };
}

export function giftClaimedBuyerTelegramHtml(
  gift: GiftSubscriptionRow,
  bonus: GiftBuyerBonusResult,
): string {
  const configuredDays = getGiftBuyerBonusDays();
  let body =
    `🎉 <b>Друг активировал ваш подарок!</b>\n\n` +
    `Тариф: <b>${escHtml(gift.plan_title)}</b>\n` +
    `${escHtml(formatGiftPeriodLabel(gift.duration_months))}`;
  if (bonus.ok) {
    body +=
      `\n\n✨ Вам начислено <b>+${bonus.days} дней</b> к подписке ` +
      `<b>${escHtml(subscriptionPublicName(bonus.user))}</b>.`;
  } else if (bonus.reason === "unlimited" && configuredDays > 0) {
    body += `\n\nБонус +${configuredDays} дней не начислен: у вас безлимитный срок.`;
  } else if (bonus.reason === "no_subscription" && configuredDays > 0) {
    body += `\n\nБонус +${configuredDays} дней не начислен: нет подписки со сроком.`;
  }
  return body;
}

export function formatGiftPeriodLabel(months: number): string {
  if (months === 1) return "1 месяц";
  if (months === 3) return "3 месяца";
  if (months === 6) return "6 месяцев";
  if (months === 12) return "12 месяцев";
  return `${months} мес.`;
}
