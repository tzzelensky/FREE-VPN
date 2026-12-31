import {
  applyRouterVlessAndBuildOvpn,
  extractRouterVlessUriResult,
  ROUTER_VLESS_OVPN_PORT,
} from "../../routerVlessOvpnService.js";
import { sendTelegramDocumentBinary, sendTelegramHtml } from "../api.js";
import { escHtml } from "../format.js";
import { clearAiChatSession } from "../geminiChatFlow.js";
import { backHomeRow } from "../keyboards.js";
import { clearPromoContextForChat } from "../paymentFlow.js";
import { clearSupportAppealDraft } from "../supportAppealsFlow.js";
import { isAdminTg } from "./keyboardsAndCards.js";
import {
  clearRouterVlessAwait,
  inlineMenuFor,
  newSubscriptionDraftByChat,
  promoAwaitByChat,
  routerVlessAwaitByChat,
  type TgUser,
} from "./menuHelpers.js";

export function isRouterCommand(text: string): boolean {
  return /^\/router(?:@\w+)?(?=$|\s)/i.test(text.trim());
}

export function extractRouterCommandArg(text: string): string {
  const m = /^\/router(?:@\w+)?(?:\s+([\s\S]*))?$/i.exec(text.trim());
  return (m?.[1] ?? "").trim();
}

function clearConflictingChatStates(chatId: number): void {
  clearAiChatSession(chatId);
  clearSupportAppealDraft(chatId);
  clearPromoContextForChat(chatId);
  newSubscriptionDraftByChat.delete(chatId);
  promoAwaitByChat.delete(chatId);
}

async function processRouterVlessUri(chatId: number, vlessUri: string): Promise<void> {
  await sendTelegramHtml(
    chatId,
    "⏳ <b>Настраиваю шлюз роутера на мосте...</b>\n" +
      "Подставляю VLESS-выход, проверяю <code>xray run -test</code> и связь с Telegram через SOCKS.",
  );

  try {
    const res = await applyRouterVlessAndBuildOvpn(vlessUri);
    const remarkSafe = res.remark ? res.remark.slice(0, 120) : "";
    const captionLines = [
      "🛡 <b>OpenVPN-конфиг для роутера готов</b>",
      "",
      `Мост: <code>${escHtml(res.bridgeHost)}:${ROUTER_VLESS_OVPN_PORT}</code> (UDP)`,
      `Выход VLESS: <code>${escHtml(res.vlessAddress)}:${res.vlessPort}</code>`,
      ...(remarkSafe ? [`Узел: <b>${escHtml(remarkSafe)}</b>`] : []),
      `Проверка Telegram через SOCKS: <b>OK</b> (${res.latencyMs} мс)`,
      "Маршруты: <b>только Telegram IPv4</b> (<code>route-nopull</code>)",
    ];
    await sendTelegramDocumentBinary(chatId, Buffer.from(res.ovpnContent, "utf8"), {
      filename: res.filename,
      mimeType: "application/x-openvpn-profile",
      caption: captionLines.join("\n"),
      parse_mode: "HTML",
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await sendTelegramHtml(
      chatId,
      `❌ <b>Не удалось настроить роутер:</b>\n<code>${escHtml(msg.slice(0, 800))}</code>`,
      backHomeRow(),
    );
  }
}

export async function handleRouterCommand(chatId: number, from: TgUser, text: string): Promise<void> {
  if (!isAdminTg(from.id)) return;
  clearConflictingChatStates(chatId);

  const arg = extractRouterCommandArg(text);
  if (!arg) {
    routerVlessAwaitByChat.set(chatId, { ownerId: from.id });
    await sendTelegramHtml(
      chatId,
      "Отправьте ссылку <code>vless://...</code> следующим сообщением.\n\n" +
        "Я обновлю активный VLESS-выход на RU-мосте (OpenVPN UDP 1194, обход только Telegram), проверю соединение и пришлю готовый <code>.ovpn</code> конфиг.\n\n" +
        "Для отмены отправьте <code>/cancel</code>.",
      backHomeRow(),
    );
    return;
  }

  const argLower = arg.toLowerCase();
  if (/^\/cancel(?:@\w+)?$/i.test(arg) || argLower === "отмена") {
    clearRouterVlessAwait(chatId);
    await sendTelegramHtml(chatId, "Настройка конфига роутера отменена.", inlineMenuFor(from.id));
    return;
  }

  const extracted = extractRouterVlessUriResult(arg);
  if ("error" in extracted) {
    routerVlessAwaitByChat.set(chatId, { ownerId: from.id });
    await sendTelegramHtml(
      chatId,
      `${escHtml(extracted.error)}\nОтправьте корректную ссылку <code>vless://...</code> следующим сообщением или <code>/cancel</code> для отмены.`,
      backHomeRow(),
    );
    return;
  }

  clearRouterVlessAwait(chatId);
  await processRouterVlessUri(chatId, extracted.uri);
}

export async function handleRouterAwaitMessage(chatId: number, from: TgUser, text: string): Promise<boolean> {
  const state = routerVlessAwaitByChat.get(chatId);
  if (!state) return false;

  if (!isAdminTg(from.id) || state.ownerId !== from.id) {
    clearRouterVlessAwait(chatId);
    return false;
  }

  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();
  if (/^\/cancel(?:@\w+)?$/i.test(trimmed) || lower === "отмена") {
    clearRouterVlessAwait(chatId);
    await sendTelegramHtml(chatId, "Настройка конфига роутера отменена.", inlineMenuFor(from.id));
    return true;
  }

  const normalizedHome = lower
    .replace(/[^\p{L}\p{N}\s/]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (
    normalizedHome === "в меню" ||
    normalizedHome === "меню" ||
    normalizedHome === "главное меню" ||
    normalizedHome === "главная" ||
    normalizedHome.startsWith("в меню ")
  ) {
    clearRouterVlessAwait(chatId);
    return false;
  }

  const extracted = extractRouterVlessUriResult(trimmed);
  if ("error" in extracted) {
    await sendTelegramHtml(
      chatId,
      `${escHtml(extracted.error)}\nОтправьте корректную ссылку <code>vless://...</code> или <code>/cancel</code> для отмены.`,
      backHomeRow(),
    );
    return true;
  }

  clearRouterVlessAwait(chatId);
  await processRouterVlessUri(chatId, extracted.uri);
  return true;
}
