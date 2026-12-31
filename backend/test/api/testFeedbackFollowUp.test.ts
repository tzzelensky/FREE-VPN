import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetTestData } from "../helpers/app.js";
import { createUser, updateUserRow } from "../../src/db.ts";
import {
  getTestFeedbackEvent,
  setTestFeedbackSettings,
  upsertTestFeedbackEvent,
} from "../../src/testFeedbackStore.ts";
import { processPendingTestFeedbackFollowUps } from "../../src/testFeedbackService.ts";

const sendTelegramHtmlMock = vi.fn(async () => ({ message_id: 1 }));

vi.mock("../../src/telegram/api.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/telegram/api.ts")>();
  return {
    ...actual,
    sendTelegramHtml: (...args: unknown[]) => sendTelegramHtmlMock(...(args as [])),
  };
});

vi.mock("../../src/telegram/env.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/telegram/env.ts")>();
  return {
    ...actual,
    getTelegramBotToken: () => "test-bot-token",
    getTelegramWebAppUrl: () => "https://example.test/mysub",
  };
});

describe("Test feedback delayed follow-up (10 min after test expiry)", () => {
  beforeEach(() => {
    resetTestData();
    sendTelegramHtmlMock.mockClear();
  });

  it("sends follow-up 10 minutes after test subscription expiry once and skips early/paid/stale users", async () => {
    const baseExpiry = 1_750_000_000_000;
    const settings = setTestFeedbackSettings({
      enabled: true,
      follow_up_delay_minutes: 10,
      follow_up_text: "<b>Тест закончился!</b> Оформите подписку.",
    });
    expect(settings.follow_up_delay_minutes).toBe(10);

    // 1. Обычный истёкший тестовый клиент
    const uExpired = createUser({
      name: "TestUser",
      tg_id: "555111222",
      expiry_time: baseExpiry,
      is_test_subscription: 1,
    });
    const evExpired = upsertTestFeedbackEvent({
      user_id: uExpired.id,
      tg_id: "555111222",
      user_name: uExpired.name,
      expiry_time: baseExpiry,
      survey_sent_at: new Date(baseExpiry + 1000).toISOString(),
      survey_send_ok: true,
      rating: null,
      rated_at: null,
      follow_up_sent_at: null,
      follow_up_send_ok: false,
    });

    // 2. Клиент, который уже купил обычную подписку за эти 10 минут
    const uPaid = createUser({
      name: "PaidUser",
      tg_id: "555333444",
      expiry_time: baseExpiry + 30 * 86400_000,
      is_test_subscription: 0,
    });
    upsertTestFeedbackEvent({
      user_id: uPaid.id,
      tg_id: "555333444",
      user_name: uPaid.name,
      expiry_time: baseExpiry,
      survey_sent_at: new Date(baseExpiry + 1000).toISOString(),
      survey_send_ok: true,
      rating: null,
      rated_at: null,
      follow_up_sent_at: null,
      follow_up_send_ok: false,
    });

    // 3. Слишком старое событие (сутки назад) — не должно догоняться задним числом
    const uStale = createUser({
      name: "StaleUser",
      tg_id: "555666777",
      expiry_time: baseExpiry - 24 * 3600_000,
      is_test_subscription: 1,
    });
    upsertTestFeedbackEvent({
      user_id: uStale.id,
      tg_id: "555666777",
      user_name: uStale.name,
      expiry_time: baseExpiry - 24 * 3600_000,
      survey_sent_at: new Date(baseExpiry - 24 * 3600_000).toISOString(),
      survey_send_ok: true,
      rating: null,
      rated_at: null,
      follow_up_sent_at: null,
      follow_up_send_ok: false,
    });

    // Через 9 минут — ещё рано
    const rEarly = await processPendingTestFeedbackFollowUps(baseExpiry + 9 * 60_000);
    expect(rEarly.sent).toBe(0);
    expect(sendTelegramHtmlMock).not.toHaveBeenCalled();

    // Через 10 минут — отправляем ровно 1 раз истёкшему тестовому
    const rDue = await processPendingTestFeedbackFollowUps(baseExpiry + 10 * 60_000);
    expect(rDue.sent).toBe(1);
    expect(rDue.skipped).toBe(1); // uPaid пропущен
    expect(sendTelegramHtmlMock).toHaveBeenCalledTimes(1);
    expect(sendTelegramHtmlMock).toHaveBeenCalledWith(
      555111222,
      "<b>Тест закончился!</b> Оформите подписку.",
      expect.objectContaining({ inline_keyboard: expect.any(Array) }),
    );
    const updatedEv = getTestFeedbackEvent(evExpired.id);
    expect(updatedEv?.follow_up_send_ok).toBe(true);
    expect(updatedEv?.follow_up_sent_at).toBeTruthy();

    // Повторный тик через 11 минут — дедуп, не шлёт повторно
    sendTelegramHtmlMock.mockClear();
    const rSecond = await processPendingTestFeedbackFollowUps(baseExpiry + 11 * 60_000);
    expect(rSecond.sent).toBe(0);
    expect(sendTelegramHtmlMock).not.toHaveBeenCalled();

    // Убедимся, что updateUserRow остаётся валидным для продления
    updateUserRow(uExpired.id, { is_test_subscription: 0 });
  });
});
