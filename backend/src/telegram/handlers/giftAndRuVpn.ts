import { findUsersByTelegramChatId, resetTelegramClientData } from "../../db.js";
import { resetTriggerStateForChat } from "../../triggerMailingsStore.js";
import { forgetAllBotScreens, sendTelegramHtml, sendTelegramHtmlKeep } from "../api.js";
import { getTelegramWebAppUrl } from "../env.js";
import { escHtml, subscriptionPublicName } from "../format.js";
import { backHomeRow, publicSubscriptionUrl, subscriptionActionsKeyboard } from "../keyboards.js";
import { clearAiChatSession } from "../geminiChatFlow.js";
import { clearPromoContextForChat } from "../paymentFlow.js";
import { clearSupportAppealDraft } from "../supportAppealsFlow.js";
import { pushClientListToAllDeployedServers } from "../../userSync.js";
import {
  generateRuVpnForUser,
  formatRuVpnTelegramMessage,
  buildRuVpnKeyboard,
} from "../../ruVpnService.js";
import { canRequestRuVpn } from "../../ruVpnStore.js";
import { clearRouterVlessAwait } from "./menuHelpers.js";

export type TgUser = { id: number; is_bot?: boolean; username?: string; first_name?: string; last_name?: string };

export async function handleGiftClaimStart(
  chatId: number,
  from: TgUser,
  tokenRaw: string,
  onFallbackWelcome: (chatId: number, from: TgUser) => Promise<void>,
): Promise<void> {
  const {
    applyGiftBuyerBonus,
    claimGiftSubscription,
    formatGiftPeriodLabel,
    giftClaimedBuyerTelegramHtml,
    isGiftSubscriptionEnabled,
  } = await import("../../giftSubscriptionService.js");
  if (!isGiftSubscriptionEnabled()) {
    await sendTelegramHtml(
      chatId,
      "Подарки подписки сейчас недоступны.",
      backHomeRow(),
    );
    return;
  }
  const result = claimGiftSubscription(tokenRaw, from.id);
  if (!result.ok) {
    await sendTelegramHtml(chatId, `😕 ${escHtml(result.message)}`, backHomeRow());
    await onFallbackWelcome(chatId, from);
    return;
  }
  const bonus = applyGiftBuyerBonus(result.gift.id);
  const period = formatGiftPeriodLabel(result.gift.duration_months);
  const gb = result.gift.total_gb > 0 ? `${result.gift.total_gb} ГБ` : "безлимит";
  const subUrl = publicSubscriptionUrl(result.user.sub_token);
  const body =
    `🎁 <b>Подарок активирован!</b>\n\n` +
    `Тариф: <b>${escHtml(result.gift.plan_title)}</b>\n` +
    `${escHtml(period)} · ${escHtml(gb)} · ${result.gift.device_limit_count} устр.\n` +
    `Подписка: <b>${escHtml(subscriptionPublicName(result.user))}</b>\n\n` +
    (subUrl ? `Ссылка:\n<code>${escHtml(subUrl)}</code>` : "Откройте Mini App, чтобы скопировать ссылку.");
  const webApp = getTelegramWebAppUrl();
  // Сначала уведомления в Telegram — sync на ноды может занять долго и сорвать fetch к Bot API.
  await sendTelegramHtml(
    chatId,
    body,
    subscriptionActionsKeyboard(subUrl, [
      ...(webApp ? [[{ text: "Открыть Mini App", web_app: { url: webApp } }]] : []),
      ...backHomeRow().inline_keyboard,
    ]),
  );
  const buyerId = result.gift.buyer_tg_id;
  if (buyerId > 0 && buyerId !== from.id) {
    const buyerHtml = giftClaimedBuyerTelegramHtml(result.gift, bonus);
    let notified = false;
    for (let attempt = 1; attempt <= 3 && !notified; attempt++) {
      try {
        await sendTelegramHtmlKeep(buyerId, buyerHtml);
        notified = true;
      } catch (e) {
        console.error(`[telegram] gift buyer notify after claim (try ${attempt}):`, e);
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, 400 * attempt));
        }
      }
    }
  }
  void pushClientListToAllDeployedServers(undefined, { awaitSecondary: false }).catch((e) => {
    console.error("[telegram] gift claim push failed:", e);
  });
}

/** «clear <tg id>» — бот забывает клиента без подписки, для бота он снова новый. */
export async function onAdminClearClientSession(
  adminChatId: number,
  tgId: number,
  clearChatMaps?: (tgId: number) => void,
): Promise<void> {
  if (!Number.isSafeInteger(tgId) || tgId <= 0) {
    await sendTelegramHtmlKeep(adminChatId, "Неверный ID.");
    return;
  }
  const linked = findUsersByTelegramChatId(tgId);
  if (linked.length > 0) {
    const names = linked.map((u) => escHtml(subscriptionPublicName(u))).join(", ");
    await sendTelegramHtmlKeep(
      adminChatId,
      `Сеанс не очищен: у <code>${tgId}</code> есть подписка (${names}). Сначала удалите её в панели.`,
    );
    return;
  }

  resetTelegramClientData(tgId);
  resetTriggerStateForChat(tgId);
  clearAiChatSession(tgId);
  clearRouterVlessAwait(tgId);
  clearSupportAppealDraft(tgId);
  clearPromoContextForChat(tgId);
  clearChatMaps?.(tgId);
  forgetAllBotScreens(tgId);

  await sendTelegramHtmlKeep(adminChatId, "Ваш сеанс очищен");
}

export function parseStartArg(text: string): string {
  const trimmed = text.trim();
  const m = /^\/start(?:@\w+)?(?:[\s=?]+(.+))?$/i.exec(trimmed);
  let arg = (m?.[1] ?? "").trim();
  if (arg.startsWith("?start=")) {
    arg = arg.slice(7).trim();
  } else if (arg.startsWith("start=")) {
    arg = arg.slice(6).trim();
  }
  // Strip trailing query params, fragments, or quotes if present
  arg = arg.split(/[?&#\s]/)[0]?.trim() ?? "";
  return arg;
}

export function isRuVpnStartArg(arg: string): boolean {
  const normalized = arg.trim().toLowerCase().replace(/[-\s]/g, "_");
  return (
    normalized === "ru_vpn" ||
    normalized === "ruvpn" ||
    normalized === "ext_ru_vpn" ||
    normalized === "ext-ru-vpn" ||
    normalized === "ru" ||
    normalized === "russia" ||
    normalized === "rossiya" ||
    normalized === "russian_vpn" ||
    normalized === "russian" ||
    normalized.startsWith("ru_vpn") ||
    normalized.startsWith("ruvpn")
  );
}

export function isRuVpnCommand(text: string): boolean {
  const t = text.trim().toLowerCase();
  const cleaned = t.replace(/^[/!.]/, "").replace(/@\w+/, "").trim();
  const normalized = cleaned.replace(/[-\s_]+/g, " ");

  if (
    normalized === "ruvpn" ||
    normalized === "ru vpn" ||
    normalized === "рувпн" ||
    normalized === "ру впн" ||
    normalized === "россия впн" ||
    normalized === "россия vpn" ||
    normalized === "русский впн" ||
    normalized === "русский vpn" ||
    normalized === "российский впн" ||
    normalized === "российский vpn" ||
    normalized === "vpn ru" ||
    normalized === "впн ру" ||
    normalized === "впн россия" ||
    normalized === "🇷🇺 ru vpn" ||
    normalized === "🇷🇺 ру впн" ||
    normalized === "🇷🇺 ruvpn" ||
    normalized === "🇷🇺 рувпн" ||
    normalized === "🇷🇺 российский vpn" ||
    normalized === "🇷🇺 российский впн"
  ) {
    return true;
  }

  // Also check t.me links or start parameters pasted into chat
  if (t.includes("t.me/") && (t.includes("start=ru_vpn") || t.includes("start=ruvpn") || t.includes("start=ext_ru_vpn"))) {
    return true;
  }
  if (
    t === "start ru_vpn" ||
    t === "start ruvpn" ||
    t === "?start=ru_vpn" ||
    t === "start=ru_vpn" ||
    t === "?start=ruvpn" ||
    t === "start=ruvpn"
  ) {
    return true;
  }

  return false;
}

export async function handleRuVpnRequest(chatId: number, from: TgUser): Promise<void> {
  clearAiChatSession(chatId);
  if (!canRequestRuVpn(from.id)) {
    const res = await generateRuVpnForUser(from.id, from.username);
    const msg = formatRuVpnTelegramMessage(res);
    const keyboard = buildRuVpnKeyboard(res);
    await sendTelegramHtml(chatId, msg, keyboard);
    return;
  }

  await sendTelegramHtml(
    chatId,
    "⏳ <b>Формирую ваш персональный ключ...</b>\nПожалуйста, подождите несколько секунд.",
  );
  try {
    const res = await generateRuVpnForUser(from.id, from.username);
    const msg = formatRuVpnTelegramMessage(res);
    const keyboard = buildRuVpnKeyboard(res);
    await sendTelegramHtml(chatId, msg, keyboard);
  } catch (err) {
    console.error("[telegram] Error in handleRuVpnRequest:", err);
    await sendTelegramHtml(
      chatId,
      "❌ Произошла ошибка при формировании ключа. Пожалуйста, попробуйте чуть позже.",
      { inline_keyboard: [[{ text: "« Главное меню", callback_data: "home" }]] },
    );
  }
}

