import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeSupportAppealByUser,
  createSupportAppeal,
  escalateSupportAppealToAdmin,
  getSupportAppeal,
  resetStoreForTests,
  setSupportAppealsConfig,
} from "../../src/db.js";
import { maybeHandleSupportAppealWithAi } from "../../src/supportAppealAutoReply.js";

describe("supportAppealAutoReply (L1 AI за флагом ai_first_line_enabled)", () => {
  beforeEach(() => {
    resetStoreForTests();
  });

  it("при выключенном флаге ai_first_line_enabled=false поведение полностью прежнее", async () => {
    setSupportAppealsConfig({ enabled: true, ai_first_line_enabled: false });
    const row = createSupportAppeal({
      tg_chat_id: 777001,
      tg_user_id: 777001,
      text: "Как обновить подписку в Happ?",
      photo_file_ids: [],
      source: "bot",
    });
    const aiReplyFn = vi.fn(async () => "[CONFIDENCE:RESOLVED] Нажмите Обновить");
    const res = await maybeHandleSupportAppealWithAi(row, {
      aiReplyFn,
      isConfiguredFn: () => true,
    });
    expect(res.handled).toBe(false);
    expect(res.reason).toBe("flag_disabled");
    expect(aiReplyFn).not.toHaveBeenCalled();
    expect(getSupportAppeal(row.id)?.status).toBe("new");
  });

  it("RESOLVED ставит ai_answered и отправляет кнопки обратной связи (bot и webapp)", async () => {
    setSupportAppealsConfig({ enabled: true, ai_first_line_enabled: true });
    for (const source of ["bot", "webapp"] as const) {
      const row = createSupportAppeal({
        tg_chat_id: 777002,
        tg_user_id: 777002,
        text: "Где скопировать ссылку на подписку?",
        photo_file_ids: [],
        source,
      });
      const sendUserHtmlFn = vi.fn(async () => {});
      const notifyAdminsFn = vi.fn(async () => {});

      const res = await maybeHandleSupportAppealWithAi(row, {
        isConfiguredFn: () => true,
        aiReplyFn: async () => "[CONFIDENCE:RESOLVED] Откройте раздел Подписка и нажмите Скопировать.",
        sendUserHtmlFn,
        notifyAdminsFn,
      });
      expect(res.handled).toBe(true);
      expect(res.confidence).toBe("resolved_candidate");
      expect(getSupportAppeal(row.id)?.status).toBe("ai_answered");
      expect(sendUserHtmlFn).toHaveBeenCalledTimes(1);
      expect(notifyAdminsFn).not.toHaveBeenCalled();
      const markup = sendUserHtmlFn.mock.calls[0]?.[2] as { inline_keyboard: Array<Array<{ callback_data: string }>> };
      expect(markup.inline_keyboard[0]?.[0]?.callback_data).toBe(`appeal_ai_ok:${row.id}`);
      expect(markup.inline_keyboard[0]?.[1]?.callback_data).toBe(`appeal_ai_human:${row.id}`);
    }
  });

  it("жалобы на оплату/возврат или вложения принудительно эскалируются человеку", async () => {
    setSupportAppealsConfig({ enabled: true, ai_first_line_enabled: true });
    const row = createSupportAppeal({
      tg_chat_id: 777003,
      tg_user_id: 777003,
      text: "С меня списали деньги дважды, верните оплату",
      photo_file_ids: [],
      source: "bot",
    });
    const notifyAdminsFn = vi.fn(async () => {});
    const sendUserHtmlFn = vi.fn(async () => {});

    const res = await maybeHandleSupportAppealWithAi(row, {
      isConfiguredFn: () => true,
      aiReplyFn: async () => "[CONFIDENCE:RESOLVED] Проверьте историю платежей.",
      notifyAdminsFn,
      sendUserHtmlFn,
    });
    expect(res.handled).toBe(true);
    expect(res.confidence).toBe("needs_human");
    expect(getSupportAppeal(row.id)?.status).toBe("new");
    expect(notifyAdminsFn).toHaveBeenCalledTimes(1);
    expect(sendUserHtmlFn).not.toHaveBeenCalled();
  });

  it("кнопки Помогло/Проблема не решена меняют статус обращения", () => {
    const r1 = createSupportAppeal({
      tg_chat_id: 777004,
      tg_user_id: 777004,
      text: "Вопрос 1",
      photo_file_ids: [],
      source: "bot",
    });
    expect(closeSupportAppealByUser(r1.id, 777004)?.status).toBe("closed");

    const r2 = createSupportAppeal({
      tg_chat_id: 777005,
      tg_user_id: 777005,
      text: "Вопрос 2",
      photo_file_ids: [],
      source: "webapp",
    });
    expect(escalateSupportAppealToAdmin(r2.id, 777005)?.ai_confidence).toBe("needs_human");
    // Повторное нажатие «Проблема не решена» не должно дублировать эскалацию
    expect(escalateSupportAppealToAdmin(r2.id, 777005)).toBeUndefined();
  });

  it("при сбое доставки автоответа пользователю обращение автоматически эскалируется админу", async () => {
    setSupportAppealsConfig({ enabled: true, ai_first_line_enabled: true });
    const row = createSupportAppeal({
      tg_chat_id: 777006,
      tg_user_id: 777006,
      text: "Как включить VPN?",
      photo_file_ids: [],
      source: "webapp",
    });
    const notifyAdminsFn = vi.fn(async () => {});
    const sendUserHtmlFn = vi.fn(async () => {
      throw new Error("Forbidden: bot was blocked by the user");
    });

    const res = await maybeHandleSupportAppealWithAi(row, {
      isConfiguredFn: () => true,
      aiReplyFn: async () => "[CONFIDENCE:RESOLVED] Включите подписку в приложении.",
      sendUserHtmlFn,
      notifyAdminsFn,
    });
    expect(res.confidence).toBe("needs_human");
    expect(res.reason).toBe("send_failed_escalated");
    expect(notifyAdminsFn).toHaveBeenCalledTimes(1);
    expect(getSupportAppeal(row.id)?.status).toBe("new");
    expect(getSupportAppeal(row.id)?.ai_confidence).toBe("needs_human");
  });
});
