import { logCommunicationMessage, recipientFromChatId, stripHtmlPreview } from "../communicationLog.js";
import { sendTelegramHtml } from "./api.js";
import { getTelegramWebAppUrl } from "./env.js";
import { getWebAppActiveGame } from "../db.js";

function ticketsWord(n: number): string {
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return "билет";
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return "билета";
  return "билетов";
}

/** Уведомление о начислении билетов (покупка или ручная выдача в админке). */
export async function notifyDropperTicketsAfterPurchase(
  chatId: number,
  ticketsAdded: number,
  opts?: { adminGrant?: boolean },
): Promise<void> {
  if (ticketsAdded <= 0) return;
  const activeGame = getWebAppActiveGame();
  if (activeGame === "none" && !opts?.adminGrant) return;
  const url = getTelegramWebAppUrl().trim();
  const reply_markup = url
    ? {
        inline_keyboard: [[{ text: "Открыть приложение", web_app: { url } }]],
      }
    : undefined;
  const word = ticketsWord(ticketsAdded);
  const body =
    `<b>+${ticketsAdded} ${word} на рулетку!</b>\n\n` +
    `Откройте Mini App и крутите рулетку — 1 билет = 1 прокрут.`;
  await sendTelegramHtml(chatId, body, reply_markup);
  const rec = recipientFromChatId(chatId);
  if (rec) {
    logCommunicationMessage({
      automatic: true,
      source_label: opts?.adminGrant ? "Авто: выдача билетов (админ)" : "Авто: билеты рулетки",
      text: stripHtmlPreview(body),
      has_photo: false,
      recipients: [rec],
      sent: 1,
      attempted: 1,
      failed: 0,
    });
  }
}
