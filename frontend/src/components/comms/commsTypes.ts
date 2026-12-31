export type BroadcastMode = "global" | "selected" | "segment";

export type MessageButtonId = "pay" | "ref" | "sub" | "buygb" | "webapp" | "whitelist" | "problem";

export type AudienceCard = "global" | "users" | "segment";

export const MESSAGE_BUTTON_OPTIONS: { id: MessageButtonId; label: string; short: string }[] = [
  { id: "pay", label: "Оплата подписки", short: "Оплата" },
  { id: "sub", label: "Подписка", short: "Подписка" },
  { id: "buygb", label: "Докупить ГБ", short: "Купить ГБ" },
  { id: "whitelist", label: "Белые списки", short: "Белые списки" },
  { id: "ref", label: "Пригласи друга", short: "Пригласить" },
  { id: "webapp", label: "Открыть приложение", short: "Приложение" },
  { id: "problem", label: "Сообщить о проблеме", short: "Проблема" },
];

export function buttonLabel(id: MessageButtonId): string {
  return MESSAGE_BUTTON_OPTIONS.find((b) => b.id === id)?.label ?? id;
}

export function isTestSubscriptionSystemSegment(s: { id: string; system_key?: string | null }): boolean {
  return s.system_key === "test_subscriptions" || s.id === "sys_test_subscriptions";
}

export function isWhitelistConnectedSystemSegment(s: { id: string; system_key?: string | null }): boolean {
  return s.system_key === "whitelist_connected" || s.id === "sys_whitelist_connected";
}

export function isFormerClientsSystemSegment(s: { id: string; system_key?: string | null }): boolean {
  return s.system_key === "former_clients" || s.id === "sys_former_clients";
}

export function isAbandonedTestPaymentSystemSegment(s: { id: string; system_key?: string | null }): boolean {
  return s.system_key === "abandoned_test_payment" || s.id === "sys_abandoned_test_payment";
}

export function isMultiSubscriptionsSystemSegment(s: { id: string; system_key?: string | null }): boolean {
  return s.system_key === "multi_subscriptions" || s.id === "sys_multi_subscriptions";
}

export function isOpenedNoPurchaseSystemSegment(s: { id: string; system_key?: string | null }): boolean {
  return s.system_key === "opened_no_purchase" || s.id === "sys_opened_no_purchase";
}

export function isSystemCommunicationSegment(s: { id: string; system_key?: string | null }): boolean {
  return (
    isTestSubscriptionSystemSegment(s) ||
    isWhitelistConnectedSystemSegment(s) ||
    isFormerClientsSystemSegment(s) ||
    isAbandonedTestPaymentSystemSegment(s) ||
    isMultiSubscriptionsSystemSegment(s) ||
    isOpenedNoPurchaseSystemSegment(s)
  );
}
