import { findUsersByTelegramChatId, getReferralProgram } from "../../db.js";
import {
  answerInlineQuery,
  resolveTelegramBotUsername,
  type InlineQueryResultArticle,
} from "../api.js";
import { escHtml } from "../format.js";
import { publicBrandName } from "../../publicBrand.js";
import type { TgUser } from "./giftAndRuVpn.js";

export type InlineQueryUpdate = {
  id: string;
  from: TgUser;
  query?: string;
  offset?: string;
};

export async function handleInlineQuery(iq: InlineQueryUpdate): Promise<void> {
  if (!iq?.id || !iq.from?.id) return;
  const refCfg = getReferralProgram();
  const bot = await resolveTelegramBotUsername();
  const results: InlineQueryResultArticle[] = [];

  if (refCfg.enabled && bot) {
    const linked = findUsersByTelegramChatId(iq.from.id);
    const primary = linked[0];
    if (primary) {
      const refLink = `https://t.me/${bot}?start=ref_${primary.id}`;
      const discountNote =
        refCfg.invited_discount_percent > 0
          ? ` со скидкой ${refCfg.invited_discount_percent}%`
          : "";
      results.push({
        type: "article",
        id: `referral_${primary.id}`,
        title: `Пригласить друга в VPN${discountNote}`,
        description: "Отправить персональную реферальную ссылку",
        input_message_content: {
          message_text: `🚀 Попробуй быстрый и стабильный VPN${escHtml(discountNote)}!\nПодключается за минуту прямо в Telegram 👇`,
          parse_mode: "HTML",
          disable_web_page_preview: true,
        },
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "⚡ Открыть VPN-бота",
                url: refLink,
              },
            ],
          ],
        },
      });
    }
  }

  if (results.length === 0 && bot) {
    results.push({
      type: "article",
      id: "open_bot_default",
      title: `Открыть ${publicBrandName("VPN")}`,
      description: "Перейти в бот для подключения VPN",
      input_message_content: {
        message_text: "⚡ Подключай быстрый VPN прямо в Telegram 👇",
        parse_mode: "HTML",
        disable_web_page_preview: true,
      },
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: "Открыть бота",
              url: `https://t.me/${bot}`,
            },
          ],
        ],
      },
    });
  }

  await answerInlineQuery(iq.id, results, { cache_time: 5, is_personal: true });
}
