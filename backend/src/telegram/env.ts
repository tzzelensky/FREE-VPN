import { resolveMiniAppUrl } from "./miniAppUrl.js";
import { getEffectiveTelegramAdminIds, getPanelBotToken } from "../panelSettings.js";

/**
 * Токен: panel_secrets.json (настройки панели) или TELEGRAM_BOT_TOKEN в .env.
 */
export function getTelegramBotToken(): string {
  return getPanelBotToken();
}

/** Числовые Telegram user id админов: настройки панели или .env. */
export function getTelegramAdminIds(): number[] {
  return getEffectiveTelegramAdminIds();
}

/** Куда слать чеки на оплату: Admin ID из настроек панели или TELEGRAM_ADMIN_IDS. Без фолбэка на чужой ID. */
export function getTelegramPaymentNotifyChatIds(): number[] {
  return getTelegramAdminIds();
}

/** Базовый URL Bot API без завершающего «/» (в тестах указывает на фейковый сервер). */
export function telegramApiBase(): string {
  return (process.env.TELEGRAM_API_BASE ?? "").trim().replace(/\/+$/, "") || "https://api.telegram.org";
}

/** HTTPS URL мини-приложения (как в @BotFather). Для кнопки «Открыть приложение» в рассылках. */
export function getTelegramWebAppUrl(): string {
  return resolveMiniAppUrl();
}

/** HTTPS URL мини-приложения с переходом на нужную вкладку (например, `devices`). */
export function getTelegramWebAppTabUrl(tab: string): string {
  const base = getTelegramWebAppUrl();
  if (!base) return "";
  try {
    const url = new URL(base);
    url.searchParams.set("tab", tab);
    return url.toString();
  } catch {
    const sep = base.includes("?") ? "&" : "?";
    return `${base}${sep}tab=${encodeURIComponent(tab)}`;
  }
}

/** Секретный сегмент URL вебхука (случайная строка). */
export function getTelegramWebhookSecret(): string {
  return (process.env.TELEGRAM_WEBHOOK_SECRET ?? "").trim();
}

function envFlag(name: string): boolean {
  const v = (process.env[name] ?? "").trim().toLowerCase();
  return v === "1" || v === "true" || v === "yes" || v === "on";
}

export function explicitTelegramPolling(): boolean {
  return envFlag("TELEGRAM_POLLING") || envFlag("TELEGRAM_USE_POLLING");
}

export function isTelegramLongPollingEnabled(): boolean {
  if (process.env.TELEGRAM_POLLING?.trim() || process.env.TELEGRAM_USE_POLLING?.trim()) {
    return explicitTelegramPolling();
  }
  return Boolean(process.env.FREE_VPN_RUNTIME && !getTelegramWebhookSecret());
}

/** Вебхук: токен + секрет и не включён режим polling. */
export function isTelegramWebhookEnabled(): boolean {
  return Boolean(
    getTelegramBotToken() && getTelegramWebhookSecret() && !isTelegramLongPollingEnabled(),
  );
}
