import {
  findUsersByTelegramChatId,
  getReferralProgram,
  getSubscriptionShop,
} from "../../db.js";
import {
  checkDeviceSlotPurchaseAllowed,
  deviceLimitCalcSettingsForUser,
  isDeviceLimitActiveForUser,
  tgUserCanManageDevices,
} from "../../deviceLimitEffective.js";
import { getDeviceLimitSettings } from "../../deviceLimitStore.js";
import { activeDeviceSlots, userDeviceTotalLimit } from "../../userDeviceSlots.js";
import { getTelegramWebAppTabUrl } from "../env.js";
import { subscriptionPublicName } from "../format.js";
import { inlineBtn } from "../inlineButtonStyles.js";
import { sendTelegramHtml } from "../api.js";
import { isTestSubscriptionEligible, tgUserCanBuyGb } from "../../testSubscription.js";
import { isWelcomeSeriesTriggerActive, triggerOnGuestStart } from "../../triggerMailingsService.js";
import { tgUserCanBuyWhitelist } from "../../whitelistPurchaseService.js";
import {
  answerCallbackQuery,
  deleteTelegramMessage,
  editTelegramReplyMarkup,
  forgetBotScreenMessage,
  getLastBotMessageId,
  type TelegramScreenRef,
} from "../api.js";
import { escHtml } from "../format.js";
import { isAiAssistantEnabled } from "../geminiAi.js";
import { clearAiChatSession } from "../geminiChatFlow.js";
import { mainMenuInline } from "../keyboards.js";
import { guestMenuMarkup, linkedMenuMarkup, sendBotMenuMessage } from "../mainMenuSend.js";
import { buildReferralWelcome } from "../paymentFlow.js";
import { isSupportAppealsEnabled } from "../supportAppealsFlow.js";
import { isAdminTg } from "./keyboardsAndCards.js";

export type TgUser = { id: number; is_bot?: boolean; username?: string; first_name?: string; last_name?: string };

export type TgDocument = {
  file_id: string;
  file_unique_id?: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
};

export type Message = {
  message_id: number;
  chat: { id: number; type?: string };
  from?: TgUser;
  text?: string;
  caption?: string;
  photo?: { file_id: string }[];
  document?: TgDocument;
};

export type CallbackQuery = {
  id: string;
  from: TgUser;
  message?: {
    chat: { id: number };
    message_id: number;
    message_thread_id?: number;
    text?: string;
    caption?: string;
    photo?: { file_id: string }[];
    document?: unknown;
  };
  data?: string;
};

export const newSubscriptionDraftByChat = new Map<number, { ownerId: number; name?: string }>();
export const promoAwaitByChat = new Map<number, { ownerId: number }>();
export const routerVlessAwaitByChat = new Map<number, { ownerId: number }>();

export function clearRouterVlessAwait(chatId: number): void {
  routerVlessAwaitByChat.delete(chatId);
}

export function resolveCallbackScreen(q: CallbackQuery, raw?: unknown): TelegramScreenRef | undefined {
  const m = q.message;
  if (m && typeof m.message_id === "number") {
    return { messageId: m.message_id, threadId: m.message_thread_id };
  }
  if (raw && typeof raw === "object" && raw !== null && "callback_query" in raw) {
    const cq = (raw as { callback_query?: { message?: { message_id?: number; message_thread_id?: number } } })
      .callback_query;
    const msg = cq?.message;
    if (msg && typeof msg.message_id === "number") {
      return { messageId: msg.message_id, threadId: msg.message_thread_id };
    }
  }
  return undefined;
}

/** Удаляет сообщение бота, с которого нажали inline-кнопку (главное меню → следующий экран). */
export async function dismissCallbackScreen(q: CallbackQuery, raw?: unknown): Promise<void> {
  const chatId = q.message?.chat.id;
  const screen = resolveCallbackScreen(q, raw);
  if (chatId == null || screen?.messageId == null) return;
  const ok = await deleteTelegramMessage(chatId, screen.messageId, screen.threadId);
  if (ok) forgetBotScreenMessage(chatId, screen.messageId);
}

/** Удаляет последний экран бота (для текстовых команд меню). */
export async function dismissLastBotScreen(chatId: number): Promise<void> {
  const mid = getLastBotMessageId(chatId);
  if (mid == null) return;
  const ok = await deleteTelegramMessage(chatId, mid);
  if (ok) forgetBotScreenMessage(chatId, mid);
}

export async function answerAndDismiss(q: CallbackQuery, raw?: unknown): Promise<void> {
  if (q.message?.chat.id != null) clearRouterVlessAwait(q.message.chat.id);
  await answerCallbackQuery(q.id);
  await dismissCallbackScreen(q, raw);
}

export function displayName(from: TgUser): string {
  return from.username ? `@${from.username}` : from.first_name || "друг";
}

export function linkedUsers(fromId: number) {
  return findUsersByTelegramChatId(fromId);
}

export function menuFlags(fromId: number) {
  return {
    referral: getReferralProgram().enabled,
    support: isSupportAppealsEnabled(),
    admin: isAdminTg(fromId),
    buyGb: tgUserCanBuyGb(fromId),
    buyDevice: tgUserCanManageDevices(fromId),
    whitelist: tgUserCanBuyWhitelist(fromId),
    askAi: isAiAssistantEnabled(),
  };
}

export function inlineMenuFor(fromId: number) {
  const f = menuFlags(fromId);
  return mainMenuInline(
    f.admin,
    f.referral,
    f.support,
    f.buyGb,
    f.whitelist,
    f.buyDevice,
    false,
    f.askAi,
  );
}

export async function sendDevicesHubMenu(
  chatId: number,
  fromId: number,
  from?: TgUser,
): Promise<void> {
  const targets = linkedUsers(fromId).filter((u) => isDeviceLimitActiveForUser(u));
  if (targets.length === 0) {
    await sendTelegramHtml(
      chatId,
      "<b>Лимит устройств не включён</b> для ваших подписок.",
      inlineMenuFor(fromId),
    );
    return;
  }

  const dl = getDeviceLimitSettings();
  const lines = targets.map((u) => {
    const calc = deviceLimitCalcSettingsForUser(u);
    const active = activeDeviceSlots(u.device_slots ?? []).length;
    const limit = userDeviceTotalLimit(u, calc);
    return `• <b>${escHtml(subscriptionPublicName(u))}</b>: ${active} / ${limit} устр.`;
  });

  const canBuy = targets.some((u) => checkDeviceSlotPurchaseAllowed(u).ok);
  const devicesUrl = getTelegramWebAppTabUrl("devices");

  const rows: Array<Array<Record<string, unknown>>> = [];
  if (devicesUrl) {
    rows.push([{ text: "📱 Управление устройствами", web_app: { url: devicesUrl } }]);
  }
  if (canBuy) {
    const priceLabel = dl.purchase_price_rub > 0 ? ` (${dl.purchase_price_rub} ₽)` : "";
    rows.push([inlineBtn(`➕ Докупить место${priceLabel}`, "buydevice_buy", "menuBuyDevice")]);
  }
  rows.push([inlineBtn("« В меню", "home", "menuHome")]);

  const hint = devicesUrl
    ? "Откройте управление устройствами в приложении, чтобы посмотреть, переименовать или отключить лишние гаджеты."
    : "Чтобы управлять устройствами, откройте Mini App и перейдите во вкладку «Устройства».";

  await sendBotMenuMessage(
    chatId,
    `📱 <b>Устройства</b>\n\n${lines.join("\n")}\n\n${hint}`,
    { inline_keyboard: rows },
    from ?? { id: fromId },
    "buy_device",
  );
}

export function linkedWelcomeHtml(from: TgUser): string {
  const name = displayName(from);
  return `👋 <b>Привет, ${escHtml(name)}!</b>\n\n👇 <b>Выберите действие:</b>`;
}

export function guestWelcomeHtml(from: TgUser): string {
  const name = displayName(from);
  const sales = getSubscriptionShop().sales_disabled;
  return (
    `👋 <b>Привет, ${escHtml(name)}!</b>\n\n` +
    `<b>У вас ещё нет подписки.</b>\n\n` +
    (sales
      ? "Оформление новых подписок сейчас <b>отключено</b>. Когда администратор привяжет ваш Telegram к аккаунту в панели, здесь появится меню с оплатой продления и ссылкой на VPN."
      : isTestSubscriptionEligible(from.id)
        ? "Нажмите <b>«Купить подписку»</b> или <b>«Оформить тестовую подписку»</b> — оплатите по ссылке и отправьте <b>фото чека</b> в этот чат. После проверки администратор подключит доступ."
        : "Нажмите <b>«Купить подписку»</b> — выберите тариф, оплатите по ссылке и отправьте <b>фото чека</b> в этот чат. После проверки администратор подключит доступ.")
  );
}

export async function sendMainMenuLinked(chatId: number, from: TgUser): Promise<void> {
  const f = menuFlags(from.id);
  await sendBotMenuMessage(chatId, linkedWelcomeHtml(from), linkedMenuMarkup(f), from);
}

/** «В меню» / home: удалить экран с кнопкой и отправить приветствие. */
export async function goHomeMenu(chatId: number, from: TgUser, screen?: TelegramScreenRef): Promise<void> {
  clearAiChatSession(chatId);
  clearRouterVlessAwait(chatId);
  const screenId = screen?.messageId ?? getLastBotMessageId(chatId);
  const threadId = screen?.threadId;

  if (screenId != null) {
    const deleted = await deleteTelegramMessage(chatId, screenId, threadId);
    if (deleted) {
      forgetBotScreenMessage(chatId, screenId);
    } else {
      await editTelegramReplyMarkup(chatId, screenId, { inline_keyboard: [] }, threadId);
    }
  }

  await sendWelcome(chatId, from);
}

export async function sendWelcome(chatId: number, from: TgUser): Promise<void> {
  const linked = linkedUsers(from.id);
  if (linked.length > 0) {
    await sendMainMenuLinked(chatId, from);
    return;
  }
  if (isWelcomeSeriesTriggerActive()) {
    try {
      triggerOnGuestStart(chatId, from.id, from.username);
    } catch (e) {
      console.error("[telegram] welcome series trigger failed:", e instanceof Error ? e.message : e);
    }
  }
  const sales = getSubscriptionShop().sales_disabled;
  await sendBotMenuMessage(
    chatId,
    guestWelcomeHtml(from),
    guestMenuMarkup(sales, isTestSubscriptionEligible(from.id)),
    from,
    "welcome",
  );
}

export async function sendReferralWelcome(chatId: number, from: TgUser): Promise<boolean> {
  if (linkedUsers(from.id).length > 0) return false;
  const offer = buildReferralWelcome(chatId, from.id);
  if (!offer) return false;
  if (isWelcomeSeriesTriggerActive()) {
    try {
      triggerOnGuestStart(chatId, from.id, from.username);
    } catch (e) {
      console.error("[telegram] welcome series trigger failed:", e instanceof Error ? e.message : e);
    }
  }
  await sendBotMenuMessage(chatId, offer.html, offer.replyMarkup, from, "welcome");
  return true;
}

