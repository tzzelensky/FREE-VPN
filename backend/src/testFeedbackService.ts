import { getUser, listUsers, type UserRow } from "./db.js";
import { logCommunicationMessage, recipientFromChatId, stripHtmlPreview } from "./communicationLog.js";
import { isSubscriptionExpired } from "./subscriptionAccess.js";
import {
  findTestFeedbackEventByUserExpiry,
  getTestFeedbackEvent,
  getTestFeedbackSettings,
  listAllTestFeedbackEvents,
  newTestFeedbackEventId,
  patchTestFeedbackEvent,
  upsertTestFeedbackEvent,
} from "./testFeedbackStore.js";
import { answerCallbackQuery, editTelegramReplyMarkup, sendTelegramHtml } from "./telegram/api.js";
import { getTelegramBotToken, getTelegramWebAppUrl } from "./telegram/env.js";
import { inlineBtn } from "./telegram/inlineButtonStyles.js";

type CallbackQuery = {
  id: string;
  message?: { message_id?: number; chat: { id: number } };
};

export function testFeedbackRatingKeyboard(eventId: string) {
  const id = String(eventId).trim();
  const row = [1, 2, 3, 4, 5].map((n) => ({
    text: String(n),
    callback_data: `tfb:${id}:rate:${n}`,
  }));
  return { inline_keyboard: [row] };
}

export function parseTestFeedbackRateCallback(
  data: string,
): { eventId: string; rating: number } | null {
  const m = /^tfb:([a-f0-9]+):rate:([1-5])$/i.exec(String(data ?? "").trim());
  if (!m) return null;
  return { eventId: m[1]!, rating: Number(m[2]) };
}

function followUpKeyboard(settings: ReturnType<typeof getTestFeedbackSettings>) {
  const row: Array<Record<string, unknown>> = [];
  if (settings.button_buy) {
    row.push(inlineBtn("Купить подписку", "pay", "menuPay"));
  }
  const appUrl = getTelegramWebAppUrl().trim();
  if (settings.button_open_app && appUrl) {
    row.push({ text: "Открыть приложение", web_app: { url: appUrl } });
  }
  if (row.length === 0) return undefined;
  return { inline_keyboard: [row] };
}

/** После истечения тестовой подписки — один опрос на (user_id, expiry_time). */
export async function maybeSendTestFeedbackSurvey(
  user: UserRow,
  opts?: { ignoreEnabled?: boolean; sourceLabel?: string },
): Promise<"sent" | "skipped" | "error" | "disabled"> {
  const settings = getTestFeedbackSettings();
  if (!settings.enabled && !opts?.ignoreEnabled) return "disabled";
  if (user.is_test_subscription !== 1) return "skipped";
  const tg = String(user.tg_id ?? "").trim();
  if (!tg || !/^-?\d+$/.test(tg)) return "skipped";
  if (!getTelegramBotToken()) return "error";

  const expiry = Math.max(0, Math.floor(Number(user.expiry_time) || 0));
  if (expiry <= 0) return "skipped";

  const existing = findTestFeedbackEventByUserExpiry(user.id, expiry);
  if (existing?.survey_sent_at && existing.survey_send_ok) return "skipped";

  const eventId = existing?.id || newTestFeedbackEventId();
  const chatId = Number(tg);
  const body = settings.survey_text;
  let ok = false;
  try {
    await sendTelegramHtml(chatId, body, testFeedbackRatingKeyboard(eventId));
    ok = true;
    const rec = recipientFromChatId(chatId);
    logCommunicationMessage({
      automatic: true,
      source_label: opts?.sourceLabel || "Тест: опрос после окончания",
      text: stripHtmlPreview(body),
      has_photo: false,
      recipients: rec ? [rec] : [{ user_id: user.id, user_name: user.name }],
      sent: 1,
      attempted: 1,
      failed: 0,
    });
  } catch (e) {
    console.error(
      "[test-feedback] survey send failed",
      user.id,
      e instanceof Error ? e.message : e,
    );
  }

  upsertTestFeedbackEvent({
    id: eventId,
    user_id: user.id,
    tg_id: tg,
    user_name: user.name,
    expiry_time: expiry,
    survey_sent_at: new Date().toISOString(),
    survey_send_ok: ok,
    rating: existing?.rating ?? null,
    rated_at: existing?.rated_at ?? null,
    follow_up_sent_at: existing?.follow_up_sent_at ?? null,
    follow_up_send_ok: existing?.follow_up_send_ok ?? false,
  });
  return ok ? "sent" : "error";
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Разовая рассылка уже истёкшим тестовым (миграция). */
export async function backfillTestFeedbackSurveys(): Promise<{
  candidates: number;
  sent: number;
  skipped: number;
  errors: number;
  disabled: boolean;
}> {
  const settings = getTestFeedbackSettings();
  if (!settings.enabled) {
    return { candidates: 0, sent: 0, skipped: 0, errors: 0, disabled: true };
  }
  const now = Date.now();
  const candidates = listUsers().filter((u) => {
    if (u.is_test_subscription !== 1) return false;
    if (!isSubscriptionExpired(u, now)) return false;
    const tg = String(u.tg_id ?? "").trim();
    return Boolean(tg && /^-?\d+$/.test(tg));
  });

  let sent = 0;
  let skipped = 0;
  let errors = 0;
  for (const u of candidates) {
    const r = await maybeSendTestFeedbackSurvey(u, {
      sourceLabel: "Тест: опрос (миграция истёкшим)",
    });
    if (r === "sent") sent += 1;
    else if (r === "error") errors += 1;
    else skipped += 1;
    await sleep(80);
  }
  return { candidates: candidates.length, sent, skipped, errors, disabled: false };
}

export async function handleTestFeedbackRateCallback(
  q: CallbackQuery,
  eventId: string,
  rating: number,
): Promise<boolean> {
  const chatId = q.message?.chat.id;
  if (chatId == null) {
    await answerCallbackQuery(q.id, { text: "Нет чата", show_alert: true });
    return true;
  }
  const event = getTestFeedbackEvent(eventId);
  if (!event) {
    await answerCallbackQuery(q.id, { text: "Опрос не найден", show_alert: true });
    return true;
  }
  if (String(event.tg_id) !== String(chatId)) {
    await answerCallbackQuery(q.id, { text: "Этот опрос вам не назначен", show_alert: true });
    return true;
  }
  if (rating < 1 || rating > 5) {
    await answerCallbackQuery(q.id, { text: "Некорректная оценка", show_alert: true });
    return true;
  }
  if (event.rating != null && event.rating >= 1) {
    await answerCallbackQuery(q.id, { text: "Вы уже ответили.", show_alert: true });
    return true;
  }

  const settings = getTestFeedbackSettings();
  patchTestFeedbackEvent(eventId, {
    rating,
    rated_at: new Date().toISOString(),
  });

  try {
    if (q.message?.message_id != null) {
      await editTelegramReplyMarkup(chatId, q.message.message_id, { inline_keyboard: [] });
    }
  } catch {
    // ignore
  }

  const wantFollowUp = settings.follow_up_scores.includes(rating) && !event.follow_up_sent_at;
  if (wantFollowUp) {
    let followOk = false;
    try {
      await sendTelegramHtml(chatId, settings.follow_up_text, followUpKeyboard(settings));
      followOk = true;
      const rec = recipientFromChatId(chatId);
      logCommunicationMessage({
        automatic: true,
        source_label: "Тест: сообщение после оценки",
        text: stripHtmlPreview(settings.follow_up_text),
        has_photo: false,
        recipients: rec ? [rec] : [{ user_id: event.user_id, user_name: event.user_name }],
        sent: 1,
        attempted: 1,
        failed: 0,
      });
    } catch (e) {
      console.error(
        "[test-feedback] follow-up send failed",
        eventId,
        e instanceof Error ? e.message : e,
      );
    }
    patchTestFeedbackEvent(eventId, {
      follow_up_sent_at: new Date().toISOString(),
      follow_up_send_ok: followOk,
    });
    await answerCallbackQuery(q.id, { text: "Спасибо за оценку!" });
  } else {
    await answerCallbackQuery(q.id, { text: "Спасибо за оценку!" });
    try {
      await sendTelegramHtml(chatId, "Спасибо! Ваша оценка принята.");
    } catch {
      // ignore
    }
  }
  return true;
}

/** Для newlyExpired из expiry tick. */
export async function processTestFeedbackForExpiredUsers(users: UserRow[]): Promise<void> {
  for (const u of users) {
    if (u.is_test_subscription !== 1) continue;
    try {
      await maybeSendTestFeedbackSurvey(u);
    } catch (e) {
      console.error("[test-feedback] process user", u.id, e instanceof Error ? e.message : e);
    }
  }
}

/**
 * Автоматическая отправка follow-up через `follow_up_delay_minutes` (по умолчанию 10 мин)
 * после окончания тестовой подписки, если follow-up ещё не ушёл (например, за оценку)
 * и клиент за это время не оформил/не продлил подписку.
 */
export async function processPendingTestFeedbackFollowUps(
  nowMs = Date.now(),
): Promise<{ sent: number; skipped: number; errors: number }> {
  const settings = getTestFeedbackSettings();
  if (!settings.enabled || settings.follow_up_delay_minutes <= 0) {
    return { sent: 0, skipped: 0, errors: 0 };
  }
  if (!getTelegramBotToken()) {
    return { sent: 0, skipped: 0, errors: 0 };
  }

  const delayMs = settings.follow_up_delay_minutes * 60_000;
  // Не догоняем старые события прошлых дней при выкатке обновления.
  const maxAgeMs = delayMs + 2 * 3600_000;

  let sent = 0;
  let skipped = 0;
  let errors = 0;

  for (const ev of listAllTestFeedbackEvents()) {
    if (ev.follow_up_sent_at) continue;
    if (!ev.expiry_time || ev.expiry_time <= 0) continue;
    if (nowMs < ev.expiry_time + delayMs) continue;
    if (nowMs > ev.expiry_time + maxAgeMs) continue;

    const user = getUser(ev.user_id);
    if (!user || user.is_test_subscription !== 1 || !isSubscriptionExpired(user, nowMs)) {
      skipped += 1;
      continue;
    }

    const tg = String(ev.tg_id || user.tg_id || "").trim();
    if (!tg || !/^-?\d+$/.test(tg)) {
      skipped += 1;
      continue;
    }

    const chatId = Number(tg);
    let followOk = false;
    try {
      await sendTelegramHtml(chatId, settings.follow_up_text, followUpKeyboard(settings));
      followOk = true;
      const rec = recipientFromChatId(chatId);
      logCommunicationMessage({
        automatic: true,
        source_label: `Тест: follow-up через ${settings.follow_up_delay_minutes} мин`,
        text: stripHtmlPreview(settings.follow_up_text),
        has_photo: false,
        recipients: rec ? [rec] : [{ user_id: ev.user_id, user_name: ev.user_name }],
        sent: 1,
        attempted: 1,
        failed: 0,
      });
    } catch (e) {
      console.error(
        "[test-feedback] delayed follow-up send failed",
        ev.id,
        e instanceof Error ? e.message : e,
      );
    }

    patchTestFeedbackEvent(ev.id, {
      follow_up_sent_at: new Date(nowMs).toISOString(),
      follow_up_send_ok: followOk,
    });
    if (followOk) sent += 1;
    else errors += 1;
  }

  return { sent, skipped, errors };
}
