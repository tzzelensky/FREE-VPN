import {
  findUsersByTelegramChatId,
  getSubscriptionShop,
  hasUsedTestSubscription,
  listShopActivity,
  listUsers,
  resetTestSubscriptionUsedFlags,
  userHasActiveSubscription,
} from "./db.js";
import { listPaymentSessionLogs } from "./paymentSessionLogStore.js";

export type TestPlanRuntimeMeta = {
  title: string;
  total_gb: number;
  days: number;
  priceRub: number;
  isFree: boolean;
  device_limit_count: number;
};

const MONTH_MS = 30 * 86_400_000;

export function getTestPlanRuntimeMeta(): TestPlanRuntimeMeta {
  const tp = getSubscriptionShop().test_plan;
  return {
    title: tp.title.trim() || "Тестовая подписка",
    total_gb: tp.total_gb,
    days: tp.days,
    priceRub: tp.price_rub,
    isFree: tp.is_free === true,
    device_limit_count: Math.max(1, Math.min(50, Math.floor(Number(tp.device_limit_count) || 1))),
  };
}

export { hasUsedTestSubscription, markTestSubscriptionUsed } from "./db.js";

/** Есть хотя бы одна активная подписка (вкл. и не истекла). */
export function tgHasActiveSubscription(tgUserId: number): boolean {
  return findUsersByTelegramChatId(tgUserId).some(userHasActiveSubscription);
}

/**
 * Подписка сейчас или в последние 30 дней:
 * активная / создана / истекла в окне / shop activity / confirmed оплата.
 */
export function tgHadSubscriptionInLastMonth(tgUserId: number, now = Date.now()): boolean {
  const tg = Math.floor(Number(tgUserId));
  if (!Number.isFinite(tg) || tg <= 0) return false;
  const since = now - MONTH_MS;
  const linked = findUsersByTelegramChatId(tg);
  if (linked.some(userHasActiveSubscription)) return true;

  for (const u of linked) {
    const created = Date.parse(String(u.created_at ?? ""));
    if (Number.isFinite(created) && created >= since) return true;
    if (u.expiry_time > 0 && u.expiry_time >= since) return true;
  }

  const userIds = new Set(linked.map((u) => u.id));
  for (const a of listShopActivity()) {
    if (a.kind !== "subscription" && a.kind !== "test" && a.kind !== "combo") continue;
    if (!userIds.has(a.user_id)) continue;
    const t = Date.parse(a.created_at);
    if (Number.isFinite(t) && t >= since) return true;
  }

  for (const s of listPaymentSessionLogs({ limit: 5000 })) {
    const chat = Math.floor(Number(s.tg_chat_id) || 0);
    const user = Math.floor(Number(s.tg_user_id) || 0);
    if (chat !== tg && user !== tg) continue;
    if (s.status !== "confirmed") continue;
    if (s.kind !== "subscription" && s.kind !== "test" && s.kind !== "combo") continue;
    const t = Date.parse(s.completed_at || s.updated_at || s.created_at);
    if (Number.isFinite(t) && t >= since) return true;
  }

  return false;
}

/**
 * Сбросить флаги «тест использован» для тех, у кого сейчас нет подписки
 * и не было за последний месяц. Они снова смогут оформить тест.
 */
export function resetAbandonedTestSubscriptionEligibility(): {
  before: number;
  after: number;
  cleared: number;
  kept: number;
} {
  const candidates = new Set<number>();
  for (const u of listUsers()) {
    const tg = Math.floor(Number(String(u.tg_id ?? "").trim()));
    if (tg > 0) candidates.add(tg);
  }
  for (const s of listPaymentSessionLogs({ limit: 5000 })) {
    const chat = Math.floor(Number(s.tg_chat_id) || 0);
    const user = Math.floor(Number(s.tg_user_id) || 0);
    if (chat > 0) candidates.add(chat);
    if (user > 0) candidates.add(user);
  }

  const keep: number[] = [];
  for (const tg of candidates) {
    if (tgHadSubscriptionInLastMonth(tg)) keep.push(tg);
  }

  const result = resetTestSubscriptionUsedFlags(keep);
  return { ...result, kept: result.after };
}

/** Новый клиент без активной подписки, тест включён и ещё не использован (или сброшен). */
export function isTestSubscriptionEligible(tgUserId: number): boolean {
  const shop = getSubscriptionShop();
  if (shop.sales_disabled) return false;
  if (!shop.test_plan.enabled) return false;
  if (tgHasActiveSubscription(tgUserId)) return false;
  if (hasUsedTestSubscription(tgUserId)) return false;
  return true;
}

/** Оплата новой подписки / теста (без привязки в панели). */
export function isNewUserPaymentAllowed(tgUserId: number): boolean {
  if (findUsersByTelegramChatId(tgUserId).length > 0) return true;
  return !getSubscriptionShop().sales_disabled;
}

/** Докупка ГБ: не тестовая подписка и не безлимит (total_gb > 0). */
export function userCanBuyGbTopup(user: { is_test_subscription?: number; total_gb?: number }): boolean {
  return user.is_test_subscription !== 1 && (Number(user.total_gb) || 0) > 0;
}

/** Докупка ГБ доступна, если есть хотя бы одна подходящая подписка. */
export function tgUserCanBuyGb(tgUserId: number): boolean {
  const linked = findUsersByTelegramChatId(tgUserId);
  if (linked.length === 0) return false;
  return linked.some(userCanBuyGbTopup);
}
