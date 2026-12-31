import type { MySubProfileDto } from "../api";

export type MySubSubscription = MySubProfileDto["subscriptions"][number];

/**
 * Истёкшая (или отключённая) тестовая подписка скрывается в WebApp,
 * чтобы вместо неё отображалось состояние «Подписки нет».
 */
export function isExpiredTestSubscription(sub: MySubSubscription | null | undefined): boolean {
  if (!sub) return false;
  return sub.is_test_subscription === true && !sub.stats?.subscription_active;
}

export function getVisibleSubscriptions(
  subscriptions: MySubProfileDto["subscriptions"] | null | undefined,
): MySubSubscription[] {
  if (!Array.isArray(subscriptions)) return [];
  return subscriptions.filter((sub) => !isExpiredTestSubscription(sub));
}
