import { calendarDaysUntilExpiry } from "./dashboardStats";

let expiryDaysBefore = 3;

export function setExpiryDaysBefore(days: number): void {
  if (Number.isFinite(days) && days >= 1) expiryDaysBefore = Math.floor(days);
}

export function getExpiryDaysBefore(): number {
  return expiryDaysBefore;
}

function hasTelegramChat(u: { tg_id: string }): boolean {
  const chat = Number(String(u.tg_id ?? "").trim());
  return Number.isFinite(chat) && chat > 0;
}

/** Напоминание до окончания: осталось ≤N календарных суток, подписка ещё активна. */
export function userExpiryNotifyEligible(u: { expiry_time: number; tg_id: string }): boolean {
  if (!hasTelegramChat(u)) return false;
  if (!u.expiry_time || u.expiry_time <= 0) return false;
  const now = Date.now();
  if (u.expiry_time <= now) return false;
  const days = calendarDaysUntilExpiry(u.expiry_time, now);
  return days >= 0 && days <= expiryDaysBefore;
}

/** Уведомление об истечении: срок прошёл. */
export function userExpiredNotifyEligible(u: { expiry_time: number; tg_id: string }): boolean {
  if (!hasTelegramChat(u)) return false;
  if (!u.expiry_time || u.expiry_time <= 0) return false;
  return u.expiry_time <= Date.now();
}

export function userExpiryBellEligible(u: { expiry_time: number; tg_id: string }): boolean {
  return userExpiryNotifyEligible(u) || userExpiredNotifyEligible(u);
}

export function formatNotifyExpiryError(raw: string): string {
  if (raw.includes("no_tg")) return "Нет Telegram Chat ID.";
  if (raw.includes("no_expiry")) return "Не задана дата окончания.";
  if (raw.includes("not_expired")) return "Подписка ещё не истекла.";
  if (raw.includes("expired")) return "Подписка уже истекла — используйте уведомление об истечении.";
  if (raw.includes("too_early")) {
    return `Доступно только в последние ${expiryDaysBefore} сут. до окончания.`;
  }
  if (raw.includes("telegram_not_configured")) return "Telegram-бот не настроен на сервере.";
  return raw;
}

export function formatNotifyExpiredError(raw: string): string {
  if (raw.includes("no_tg")) return "Нет Telegram Chat ID.";
  if (raw.includes("no_expiry")) return "Не задана дата окончания.";
  if (raw.includes("not_expired")) return "Подписка ещё не истекла.";
  if (raw.includes("telegram_not_configured")) return "Telegram-бот не настроен на сервере.";
  return raw;
}
