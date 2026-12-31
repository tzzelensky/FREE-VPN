import {
  escalateSupportAppealToAdmin,
  findUsersByTelegramChatId,
  getSupportAppealsConfig,
  getUser,
  recordSupportAppealAiReply,
  type SupportAppealRow,
} from "./db.js";
import { generateDeepseekSupportReply, isDeepseekApiKeyConfigured } from "./deepseekAi.js";
import { redactExternalText } from "./systemLogRedact.js";
import { notifyAdminsNewSupportAppeal } from "./supportAppealsNotify.js";
import { sendTelegramHtml } from "./telegram/api.js";
import { getTelegramPaymentNotifyChatIds } from "./telegram/env.js";
import { escHtml } from "./telegram/format.js";
import { recordSystemLog } from "./systemLogsStore.js";

const NEEDS_HUMAN_RE =
  /(?:списал|деньг|оплат|чек|возврат|перевод|банк|двойн|украл|взлом|ошибк\w*\s+сервер|500|502|503|жалоб|вернит)/i;

export function buildSafeUserContextForAi(row: SupportAppealRow): string {
  const user =
    row.user_id != null && row.user_id > 0
      ? getUser(row.user_id)
      : findUsersByTelegramChatId(row.tg_user_id)[0];

  const parts: string[] = [];
  if (user) {
    const expired = user.expiry_time > 0 && user.expiry_time <= Date.now();
    const statusStr =
      user.enable === 0
        ? "выключена"
        : expired
          ? "истекла"
          : "активна";
    parts.push("Статус подписки " + statusStr);
  } else {
    parts.push("Подписка не привязана к этому Telegram ID");
  }

  return parts.join("; ");
}

export function appealAiFeedbackKeyboard(appealId: string) {
  return {
    inline_keyboard: [
      [
        { text: "✅ Помогло — закрыть", callback_data: `appeal_ai_ok:${appealId}` },
        { text: "Проблема не решена", callback_data: `appeal_ai_human:${appealId}` },
      ],
    ],
  };
}

export type SupportAppealAiResult = {
  handled: boolean;
  confidence?: "resolved_candidate" | "needs_human";
  replyText?: string;
  reason?: string;
};

/**
 * Первая линия поддержки через DeepSeek.
 * Строго за флагом support_appeals_config.ai_first_line_enabled (по умолчанию false).
 */
export async function maybeHandleSupportAppealWithAi(
  row: SupportAppealRow,
  opts?: {
    aiReplyFn?: (params: {
      userMessage: string;
      customPrompt?: string;
      photoCount?: number;
    }) => Promise<string>;
    isConfiguredFn?: () => boolean;
    notifyAdminsFn?: (r: SupportAppealRow) => Promise<void>;
    sendUserHtmlFn?: (chatId: number, html: string, replyMarkup?: unknown) => Promise<unknown>;
    sendAdminDraftFn?: (chatId: number, html: string) => Promise<unknown>;
  },
): Promise<SupportAppealAiResult> {
  const cfg = getSupportAppealsConfig();
  if (!cfg.ai_first_line_enabled) {
    return { handled: false, reason: "flag_disabled" };
  }

  const configured = opts?.isConfiguredFn ? opts.isConfiguredFn() : isDeepseekApiKeyConfigured();
  if (!configured) {
    return { handled: false, reason: "deepseek_not_configured" };
  }

  const hasPhotos = (row.photo_file_ids?.length ?? 0) + (row.photo_paths?.length ?? 0) > 0;
  const userCtx = buildSafeUserContextForAi(row);
  const callAi = opts?.aiReplyFn ?? generateDeepseekSupportReply;

  let rawReply: string;
  try {
    rawReply = await callAi({
      userMessage: `Обращение (${row.source}): ${redactExternalText(row.text)}\n[Безопасный контекст: ${userCtx}]`,
      customPrompt:
        "Ты первая линия техподдержки сервиса. Ответь пользователю по-русски, кратко и по делу. " +
        "В САМОМ НАЧАЛЕ ответа на первой строке укажи ровно один маркер: [CONFIDENCE:RESOLVED] если уверен, что твой ответ полностью решает типовой вопрос, " +
        "или [CONFIDENCE:HUMAN] если нужен администратор (оплата, возврат, баг сервера, неясный случай).",
      photoCount: (row.photo_file_ids?.length ?? 0) + (row.photo_paths?.length ?? 0),
    });
  } catch (e) {
    recordSystemLog({
      level: "warn",
      category: "bot",
      source: "bot",
      action: "support_ai_l1_error",
      message: `Ошибка L1 AI для обращения ${row.id}`,
      meta: { appeal_id: row.id, error: e instanceof Error ? e.message.slice(0, 240) : String(e) },
    });
    return { handled: false, reason: "ai_error" };
  }

  const markerMatch = /^\s*\[CONFIDENCE:(RESOLVED|HUMAN)\]\s*/i.exec(rawReply);
  const modelConfidence: "resolved_candidate" | "needs_human" =
    markerMatch?.[1]?.toUpperCase() === "RESOLVED" ? "resolved_candidate" : "needs_human";
  const replyText = rawReply.replace(/^\s*\[CONFIDENCE:(RESOLVED|HUMAN)\]\s*/i, "").trim();
  if (!replyText) {
    return { handled: false, reason: "empty_reply" };
  }

  const mustEscalate = hasPhotos || NEEDS_HUMAN_RE.test(row.text) || modelConfidence === "needs_human";
  const confidence: "resolved_candidate" | "needs_human" = mustEscalate ? "needs_human" : "resolved_candidate";

  const updated = recordSupportAppealAiReply(row.id, { replyText, confidence }) ?? row;
  const sendUser = opts?.sendUserHtmlFn ?? sendTelegramHtml;
  const notifyAdmins = opts?.notifyAdminsFn ?? notifyAdminsNewSupportAppeal;
  const sendAdminDraft = opts?.sendAdminDraftFn ?? sendTelegramHtml;

  recordSystemLog({
    level: "info",
    category: "bot",
    source: "bot",
    action: "support_ai_l1_replied",
    message: `L1 AI обработал обращение ${row.id} (${confidence})`,
    meta: { appeal_id: row.id, source: row.source, confidence, has_photos: hasPhotos },
  });

  if (confidence === "resolved_candidate") {
    try {
      await sendUser(
        row.tg_chat_id,
        `🤖 <b>Быстрый ответ помощника поддержки:</b>\n\n${escHtml(replyText)}\n\n` +
          `<i>Этот ответ помог решить ваш вопрос?</i>`,
        appealAiFeedbackKeyboard(row.id),
      );
      return { handled: true, confidence, replyText };
    } catch (sendErr) {
      // Если доставить автоответ пользователю не удалось (например, бот заблокирован) — не теряем тикет!
      const escalated = escalateSupportAppealToAdmin(row.id, row.tg_user_id) ?? updated;
      recordSystemLog({
        level: "warn",
        category: "bot",
        source: "bot",
        action: "support_ai_l1_send_failed",
        message: `Не удалось доставить автоответ L1 AI пользователю по обращению ${row.id}, передано админу`,
        meta: { appeal_id: row.id, error: sendErr instanceof Error ? sendErr.message.slice(0, 240) : String(sendErr) },
      });
      await notifyAdmins(escalated);
      return { handled: true, confidence: "needs_human", replyText, reason: "send_failed_escalated" };
    }
  }

  // needs_human: сразу передаём администратору с готовым черновиком ответа
  await notifyAdmins(updated);
  const admins = getTelegramPaymentNotifyChatIds();
  if (admins.length > 0) {
    const draftMsg =
      `🤖 <b>Черновик ответа L1 AI для обращения</b> <code>${escHtml(row.id)}</code>:\n\n` +
      `${escHtml(replyText.slice(0, 1500))}`;
    for (const chatId of admins) {
      await sendAdminDraft(chatId, draftMsg).catch(() => undefined);
    }
  }
  return { handled: true, confidence: "needs_human", replyText };
}
