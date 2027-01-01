import { getTelegramWebAppUrl } from "./env.js";
import { subscriptionPublicName } from "./format.js";
import { inlineBtn, inlineBtnPlain, inlineCopyBtn, inlineUrlBtn } from "./inlineButtonStyles.js";
import { resolvePublicBaseUrl } from "../publicUrl.js";

export function publicApiBaseUrl(): string {
  return resolvePublicBaseUrl();
}

export function publicSubscriptionUrl(subToken: string): string {
  const base = publicApiBaseUrl();
  return `${base}/goods/${encodeURIComponent(subToken)}`;
}

export function happOpenBridgeUrl(subscriptionUrl: string): string {
  const base = publicApiBaseUrl();
  return `${base}/api/mysub/happ-open?url=${encodeURIComponent(subscriptionUrl)}`;
}

export function incyOpenBridgeUrl(subscriptionUrl: string): string {
  const base = publicApiBaseUrl();
  return `${base}/api/mysub/incy-open?url=${encodeURIComponent(subscriptionUrl)}`;
}

function isTelegramExternalUrlAllowed(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:") return true;
    if (parsed.protocol !== "http:") return false;
    const host = parsed.hostname.toLowerCase();
    const isLocalHost = host === "localhost" || host === "127.0.0.1" || host === "::1";
    if (!isLocalHost) return true;
    // Telegram Bot API отклоняет localhost в inline url — разрешаем только при замоканном TELEGRAM_API_BASE (тесты)
    const customApiBase = (process.env.TELEGRAM_API_BASE ?? "").trim();
    return Boolean(customApiBase && !customApiBase.startsWith("https://api.telegram.org"));
  } catch {
    return false;
  }
}

export function subscriptionClientButtonsRow(
  subscriptionUrl: string,
): Array<ReturnType<typeof inlineUrlBtn>> {
  const clean = String(subscriptionUrl ?? "").trim();
  if (!clean) return [];
  const happUrl = happOpenBridgeUrl(clean);
  const incyUrl = incyOpenBridgeUrl(clean);
  if (!isTelegramExternalUrlAllowed(happUrl) || !isTelegramExternalUrlAllowed(incyUrl)) {
    return [];
  }
  return [
    inlineUrlBtn("Добавить в Happ", happUrl, "primary"),
    inlineUrlBtn("Добавить в INCY", incyUrl, "success"),
  ];
}

export function subscriptionActionsKeyboard(
  subscriptionUrl: string,
  extraRows: unknown[][] = backHomeRow().inline_keyboard,
  opts?: { includeCopy?: boolean },
) {
  const clean = String(subscriptionUrl ?? "").trim();
  const clientRow = subscriptionClientButtonsRow(clean);
  const rows: unknown[][] = [];
  if (clientRow.length > 0) rows.push(clientRow);
  if (opts?.includeCopy && clean) {
    rows.push([inlineCopyBtn("📋 Скопировать ссылку", clean)]);
  }
  for (const r of extraRows) rows.push(r);
  return { inline_keyboard: rows };
}

function withMiniApp(rows: ReturnType<typeof inlineBtn>[][]) {
  const url = getTelegramWebAppUrl();
  const button = { text: "Открыть приложение", web_app: { url } };
  return { inline_keyboard: url ? [[button], ...rows] : rows };
}

export function mainMenuInline(
  isAdmin = false,
  referralEnabled = false,
  supportAppealsEnabled = false,
  buyGbEnabled = true,
  whitelistEnabled = false,
  buyDeviceEnabled = false,
  _unusedAdminClients = false,
  askAiEnabled = false,
) {
  const rows: Array<ReturnType<typeof inlineBtn> | ReturnType<typeof inlineBtnPlain>>[] = [
    [inlineBtn("Подписка", "sub", "menuSubscription")],
  ];
  const payRow = [inlineBtnPlain("Оплата подписки", "pay")];
  if (buyGbEnabled) payRow.push(inlineBtnPlain("Докупить ГБ", "buygb"));
  rows.push(payRow);
  if (whitelistEnabled) rows.push([inlineBtn("Белые списки", "wlmenu", "buyWhitelist")]);
  if (buyDeviceEnabled) rows.push([inlineBtnPlain("Устройства", "buydevice")]);
  if (askAiEnabled) rows.push([inlineBtn("Спросить AI", "ai_start", "askAi")]);
  if (referralEnabled) rows.push([inlineBtnPlain("Пригласи друга", "ref_menu")]);
  // РУ VPN для браузера — только через deep-link из расширения (?start=ru_vpn), не в меню.
  if (supportAppealsEnabled) {
    rows.push([inlineBtnPlain("Сообщить о проблеме", "appeal_start")]);
  }
  return withMiniApp(rows);
}

/** Напоминание из админки: кнопка «Оплатить» — пока тот же callback, что и в меню (заглушка). */
export const payReminderInline = {
  inline_keyboard: [[inlineBtn("Оплата подписки", "pay", "menuPay")]],
};

export function buyGbReminderInline() {
  return {
    inline_keyboard: [
      [inlineBtn("Докупить ГБ", "buygb", "menuBuyGb")],
      [inlineBtn("« В меню", "home", "menuHome")],
    ],
  };
}

export function pickSubscriptionKeyboard(users: Array<{ id: number; name: string }>) {
  const rows: ReturnType<typeof inlineBtn>[][] = [];
  for (const u of users) {
    const label = subscriptionPublicName(u);
    rows.push([inlineBtn(label.slice(0, 58), `lnk:${u.id}`, "pickSubscription")]);
  }
  rows.push([inlineBtn("« В меню", "home", "menuHome")]);
  return { inline_keyboard: rows };
}

export function backHomeRow() {
  return { inline_keyboard: [[inlineBtn("« В меню", "home", "menuHome")]] };
}

export function paymentRejectedKeyboard(supportAppealsEnabled: boolean) {
  const rows: ReturnType<typeof inlineBtn>[][] = [];
  if (supportAppealsEnabled) {
    rows.push([inlineBtnPlain("Сообщить о проблеме", "appeal_start")]);
  }
  rows.push([inlineBtn("« В меню", "home", "menuHome")]);
  return { inline_keyboard: rows };
}

/** Меню гостя без привязанной подписки: покупка (если продажи включены) и «Меню». */
export function newUserKeyboard(salesDisabled: boolean, testAvailable = false, askAiEnabled = false) {
  const rows: ReturnType<typeof inlineBtn>[][] = [];
  if (!salesDisabled) {
    rows.push([inlineBtn("Купить подписку", "buynew", "createNewSubscription")]);
  }
  if (testAvailable) {
    rows.push([{ text: "Оформить тестовую подписку", callback_data: "test_intro" }]);
  }
  if (askAiEnabled) {
    rows.push([inlineBtn("Спросить AI", "ai_start", "askAi")]);
  }
  rows.push([inlineBtn("« Меню", "home", "menuHome")]);
  return withMiniApp(rows);
}
