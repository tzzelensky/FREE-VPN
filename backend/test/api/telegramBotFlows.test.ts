import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetTestData } from "../helpers/app.js";
import {
  createPromoCode,
  createUser,
  findUsersByTelegramChatId,
  getReferralInviteByTgUser,
  getReferralProgram,
  getSubscriptionShop,
  getUser,
  setReferralProgram,
  setSubscriptionShop,
  startPaymentAwaitingProof,
  getPaymentSession,
} from "../../src/db.js";
import {
  getAutoCommunicationsConfig,
  setAutoCommunicationsConfig,
} from "../../src/autoCommunicationsStore.js";
import { handleTelegramUpdate } from "../../src/telegram/handleUpdate.js";
import * as tgApi from "../../src/telegram/api.js";
import { attachPendingGiftToSession, activateGiftAfterPayment } from "../../src/giftSubscriptionService.js";
import {
  clearAiChatSession,
  exitAiChat,
  hasAiChatSession,
  onAiChatMessage,
  startAiChat,
} from "../../src/telegram/geminiChatFlow.js";
import * as geminiAi from "../../src/telegram/geminiAi.js";
import { handleInlineQuery } from "../../src/telegram/handlers/inlineQueryHandler.js";
import {
  handleSurveyFeedbackText,
  handleSurveyRateCallback,
  parseSurveyRateCallback,
} from "../../src/surveyTelegram.js";
import { createOrUpdateSurvey } from "../../src/surveyService.js";
import { listSurveyResponses, markSurveySending } from "../../src/surveyDb.js";
import {
  parseTriggerClickCallback,
  triggerOnGuestStart,
  triggerOnPaymentSessionStart,
  triggerOnPaymentSuccess,
} from "../../src/triggerMailingsService.js";
import { getTriggerMailingsConfig } from "../../src/triggerMailingsStore.js";
import {
  expiryAutoNotifyBootTimestamp,
  runAutoExpiredNotificationsOnce,
  runAutoExpiryWarnNotificationsOnce,
} from "../../src/telegram/expiryNotify.js";
import { runAutoTrafficNotificationsOnce } from "../../src/telegram/trafficNotify.js";
import { runDailyGiftNotificationsOnce } from "../../src/telegram/dailyGiftNotify.js";
import { mutateDailyGiftStore } from "../../src/dailyGiftStore.js";
import * as dailyGiftService from "../../src/dailyGiftService.js";
import { getGiftDayKey, setDailyGiftReminder } from "../../src/dailyGiftService.js";
import { addScheduledMailing, listScheduledMailings } from "../../src/scheduledMailingsStore.js";
import { runScheduledMailingsOnce } from "../../src/scheduledMailingsService.js";
import {
  msUntilNextMidnight,
  runXrayLogsAutoCleanOnce,
  runXrayLogsHourlyTrimOnce,
} from "../../src/xrayLogsAutoClean.js";
import { getPanelSettings, resetPanelSettings, savePanelSettings } from "../../src/panelSettings.js";

describe("Telegram bot flows, handlers, and background notification schedulers", () => {
  const origToken = process.env.TELEGRAM_BOT_TOKEN;

  beforeEach(() => {
    resetTestData();
    process.env.TELEGRAM_BOT_TOKEN = "112233445:TEST_BOT_FLOWS_TOKEN";
    vi.mocked(tgApi.sendTelegramHtml).mockClear();
    vi.mocked(tgApi.sendTelegramMessage).mockClear();
    vi.mocked(tgApi.answerCallbackQuery).mockClear();
    const shop = getSubscriptionShop();
    setSubscriptionShop({
      ...shop,
      enabled: true,
      gift_subscription_enabled: true,
      gift_subscription_buyer_bonus_days: 5,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetPanelSettings();
    clearAiChatSession(501010);
    if (origToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = origToken;
  });

  it("handles /start ref_<inviterId> and records referral invite", async () => {
    setReferralProgram({ ...getReferralProgram(), enabled: true, invited_discount_percent: 15 });
    const inviter = createUser({
      name: "RefInviter",
      tg_id: "501001",
      expiry_time: Date.now() + 20 * 86400_000,
    });

    await handleTelegramUpdate({
      update_id: 1001,
      message: {
        message_id: 1,
        chat: { id: 501002, type: "private" },
        from: { id: 501002, first_name: "NewFriend", username: "new_friend" },
        text: `/start ref_${inviter.id}`,
      },
    });

    const invite = getReferralInviteByTgUser(501002);
    expect(invite).toBeDefined();
    expect(invite!.inviter_user_id).toBe(inviter.id);
    expect(tgApi.sendTelegramHtml).toHaveBeenCalled();
  });

  it("handles /start gift_<token> and claims ready gift subscription", async () => {
    const buyer = createUser({
      name: "GiftBuyer",
      tg_id: "501003",
      expiry_time: Date.now() + 10 * 86400_000,
    });
    const sessionId = startPaymentAwaitingProof(501003, 501003, 1, "subscription", undefined, undefined, undefined, undefined, undefined, 1, true);
    const sess = getPaymentSession(sessionId)!;
    attachPendingGiftToSession(sess, 299);
    const gift = activateGiftAfterPayment(sessionId)!;
    expect(gift.status).toBe("ready");

    await handleTelegramUpdate({
      update_id: 1002,
      message: {
        message_id: 2,
        chat: { id: 501004, type: "private" },
        from: { id: 501004, first_name: "Recipient", username: "gift_recip" },
        text: `/start gift_${gift.token}`,
      },
    });

    const recipientSubs = findUsersByTelegramChatId(501004);
    expect(recipientSubs.length).toBe(1);
    // Buyer received bonus days
    expect(getUser(buyer.id)!.expiry_time).toBeGreaterThan(buyer.expiry_time);
  });

  it("handles bot promo code flow (promoask -> valid/invalid promo) and subscription create/delete callbacks (pnew, pdel_menu, pdelq, pdely + IDOR)", async () => {
    createPromoCode({
      name: "Бот 25%",
      code: "BOT25",
      type: "percent",
      discount_percent: 25,
    });

    // 1. Promo code entry via promoask callback + invalid then valid code
    await handleTelegramUpdate({
      update_id: 1010,
      callback_query: {
        id: "cb_promo_ask",
        from: { id: 501006, first_name: "PromoClient" },
        message: { message_id: 11, chat: { id: 501006, type: "private" } },
        data: "promoask",
      },
    });
    expect(tgApi.sendTelegramHtml).toHaveBeenCalledWith(
      501006,
      expect.stringContaining("промокод"),
      expect.anything(),
    );

    vi.mocked(tgApi.sendTelegramHtml).mockClear();
    await handleTelegramUpdate({
      update_id: 1011,
      message: {
        message_id: 12,
        chat: { id: 501006, type: "private" },
        from: { id: 501006, first_name: "PromoClient" },
        text: "NO_SUCH_PROMO",
      },
    });
    expect(tgApi.sendTelegramHtml).toHaveBeenCalledWith(
      501006,
      expect.stringContaining("Промокод не найден"),
      expect.anything(),
    );

    vi.mocked(tgApi.sendTelegramHtml).mockClear();
    vi.mocked(tgApi.sendTelegramHtmlKeep).mockClear();
    vi.mocked(tgApi.sendTelegramPhoto).mockClear();
    vi.mocked(tgApi.sendTelegramPhotoBinary).mockClear();
    await handleTelegramUpdate({
      update_id: 1012,
      message: {
        message_id: 13,
        chat: { id: 501006, type: "private" },
        from: { id: 501006, first_name: "PromoClient" },
        text: "BOT25",
      },
    });
    const sentPayloads = [
      ...vi.mocked(tgApi.sendTelegramHtml).mock.calls.map((c) => String(c[1] ?? "")),
      ...vi.mocked(tgApi.sendTelegramHtmlKeep).mock.calls.map((c) => String(c[1] ?? "")),
      ...vi.mocked(tgApi.sendTelegramPhoto).mock.calls.map((c) => String(c[2] ?? "")),
      ...vi.mocked(tgApi.sendTelegramPhotoBinary).mock.calls.map((c) => String(c[2]?.caption ?? "")),
    ].join("\n");
    expect(sentPayloads).toContain("Промокод применён");
    expect(sentPayloads).toContain("скидка 25%");

    // 2. New subscription flow (pnew) and delete flow (pdel_menu -> pdelq -> pdely + IDOR guard)
    const sub1 = createUser({
      name: "SubOne",
      tg_id: "501005",
      expiry_time: Date.now() + 15 * 86400_000,
    });
    const sub2 = createUser({
      name: "SubTwo",
      tg_id: "501005",
      expiry_time: Date.now() + 15 * 86400_000,
    });

    vi.mocked(tgApi.sendTelegramHtml).mockClear();
    await handleTelegramUpdate({
      update_id: 1013,
      callback_query: {
        id: "cb_pnew",
        from: { id: 501005, first_name: "Owner" },
        message: { message_id: 14, chat: { id: 501005, type: "private" } },
        data: "pnew",
      },
    });
    expect(tgApi.sendTelegramHtml).toHaveBeenCalled();

    // Foreign user cannot delete Owner's subscription (IDOR guard)
    await handleTelegramUpdate({
      update_id: 1014,
      callback_query: {
        id: "cb_del_idor",
        from: { id: 999888, first_name: "Attacker" },
        message: { message_id: 15, chat: { id: 999888, type: "private" } },
        data: `pdely:${sub2.id}`,
      },
    });
    expect(getUser(sub2.id)).toBeDefined();

    // Delete menu + confirm prompt + actual delete by owner
    await handleTelegramUpdate({
      update_id: 1015,
      callback_query: {
        id: "cb_del_menu",
        from: { id: 501005, first_name: "Owner" },
        message: { message_id: 16, chat: { id: 501005, type: "private" } },
        data: "pdel_menu",
      },
    });
    await handleTelegramUpdate({
      update_id: 1016,
      callback_query: {
        id: "cb_del_q",
        from: { id: 501005, first_name: "Owner" },
        message: { message_id: 17, chat: { id: 501005, type: "private" } },
        data: `pdelq:${sub2.id}`,
      },
    });
    await handleTelegramUpdate({
      update_id: 1003,
      callback_query: {
        id: "cb_del_1",
        from: { id: 501005, first_name: "Owner" },
        message: { message_id: 10, chat: { id: 501005, type: "private" } },
        data: `pdely:${sub2.id}`,
      },
    });

    expect(getUser(sub2.id)).toBeUndefined();
    expect(getUser(sub1.id)).toBeDefined();
  });

  it("handles geminiChatFlow session lifecycle (startAiChat, onAiChatMessage, exitAiChat)", async () => {
    const cur = getPanelSettings();
    savePanelSettings({
      ...cur,
      telegram: { ...cur.telegram, aiChatEnabled: true },
    });
    vi.spyOn(geminiAi, "isGeminiConfigured").mockReturnValue(true);
    vi.spyOn(geminiAi, "isAiAssistantEnabled").mockReturnValue(true);
    vi.spyOn(geminiAi, "generateGeminiReply").mockResolvedValue("Вот инструкция для подключения!");

    const from = { id: 501010, first_name: "AiUser" };
    await startAiChat(501010, from);
    expect(hasAiChatSession(501010)).toBe(true);

    const handled = await onAiChatMessage(501010, from, "Как подключить на iOS?");
    expect(handled).toBe(true);
    expect(tgApi.sendTelegramHtml).toHaveBeenCalled();

    await exitAiChat(501010, true);
    expect(hasAiChatSession(501010)).toBe(false);
  });

  it("handles inlineQueryHandler for linked referral user and guest user", async () => {
    setReferralProgram({ ...getReferralProgram(), enabled: true, invited_discount_percent: 10 });
    const answerSpy = vi.spyOn(tgApi, "answerInlineQuery").mockResolvedValue(true);
    vi.spyOn(tgApi, "resolveTelegramBotUsername").mockResolvedValue("test_vpn_bot");

    const linked = createUser({ name: "InlineUser", tg_id: "501020", expiry_time: Date.now() + 10 * 86400_000 });

    await handleInlineQuery({ id: "iq_1", from: { id: 501020, first_name: "Inline" }, query: "" });
    expect(answerSpy).toHaveBeenCalledWith(
      "iq_1",
      expect.arrayContaining([expect.objectContaining({ id: `referral_${linked.id}` })]),
      expect.any(Object),
    );

    await handleInlineQuery({ id: "iq_2", from: { id: 501021, first_name: "Guest" }, query: "" });
    expect(answerSpy).toHaveBeenCalledWith(
      "iq_2",
      expect.arrayContaining([expect.objectContaining({ id: "open_bot_default" })]),
      expect.any(Object),
    );
  });

  it("handles surveyTelegram rating callback and text feedback, plus tm:* trigger clicks", async () => {
    const u = createUser({ name: "SurveyVoter", tg_id: "501030", expiry_time: Date.now() + 10 * 86400_000 });
    const survey = await createOrUpdateSurvey({
      title: "Оценка VPN",
      message_text: "Оцените сервис от 1 до 5",
      allow_feedback: true,
      created_by: "panel",
      mode: "single",
      user_id: u.id,
      user_ids: [],
      segment_id: "",
      photo: null,
      clear_photo: false,
    });
    markSurveySending(survey.id);

    const parsed = parseSurveyRateCallback(`survey:${survey.id}:rate:5`);
    expect(parsed).toEqual({ surveyId: survey.id, rating: 5 });

    const rated = await handleSurveyRateCallback(
      {
        id: "cb_srv_1",
        from: { id: 501030, first_name: "Voter" },
        message: { message_id: 20, chat: { id: 501030, type: "private" } },
        data: `survey:${survey.id}:rate:5`,
      },
      survey.id,
      5,
    );
    expect(rated).toBe(true);

    const fbHandled = await handleSurveyFeedbackText(501030, "Отличная скорость!");
    expect(fbHandled).toBe(true);
    const responses = listSurveyResponses(survey.id);
    expect(responses.length).toBe(1);
    expect(responses[0]!.rating).toBe(5);
    expect(responses[0]!.feedback_text).toBe("Отличная скорость!");

    // Trigger click callback tm|...
    const tmParsed = parseTriggerClickCallback("tm|welcome|step_1|buy");
    expect(tmParsed).toBeTruthy();

    triggerOnGuestStart(501031, 501031, "guest_tr");
    triggerOnPaymentSessionStart({
      tg_chat_id: 501031,
      tg_user_id: 501031,
      session_id: "sess_tr_1",
      plan_title: "Базовый",
    });
    triggerOnPaymentSuccess({
      tg_chat_id: 501031,
      tg_user_id: 501031,
      user_id: u.id,
    });
    expect(getTriggerMailingsConfig().campaigns.length).toBeGreaterThan(0);
  });

  it("enforces anti-duplication in expiryNotify, trafficNotify, dailyGiftNotify, scheduledMailings, and xrayLogsAutoClean", async () => {
    const cur = getPanelSettings();
    savePanelSettings({
      ...cur,
      telegram: {
        ...cur.telegram,
        botToken: "112233445:TEST_BOT_FLOWS_TOKEN",
        expiryNotifyEnabled: true,
        trafficNotifyEnabled: true,
      },
    });

    const autoCfg = getAutoCommunicationsConfig();
    setAutoCommunicationsConfig({
      ...autoCfg,
      expiry: { ...autoCfg.expiry, enabled: true, days_before: 3 },
      traffic: { ...autoCfg.traffic, enabled: true },
    });

    // 1. Expiry warn & expired notifications
    const bootAt = expiryAutoNotifyBootTimestamp();
    const expiringSoon = createUser({
      name: "SoonExp",
      tg_id: "502001",
      total_gb: 50,
      expiry_time: Date.now() + 2 * 86400_000,
    });
    const expiredAfterBoot = createUser({
      name: "JustExp",
      tg_id: "502002",
      total_gb: 50,
      expiry_time: bootAt + 2 * 86400_000,
    });
    expect(expiringSoon.id).toBeGreaterThan(0);
    expect(expiredAfterBoot.id).toBeGreaterThan(0);
    expect(expiredAfterBoot.expiry_time).toBeGreaterThan(bootAt);

    await runAutoExpiryWarnNotificationsOnce({ force: true });
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(expiredAfterBoot.expiry_time + 5_000);
    await runAutoExpiredNotificationsOnce({ force: true });
    const countAfterFirstExpiry = vi.mocked(tgApi.sendTelegramHtml).mock.calls.length;
    expect(countAfterFirstExpiry).toBeGreaterThanOrEqual(2);

    // 2nd run must NOT re-send duplicates
    await runAutoExpiryWarnNotificationsOnce({ force: true });
    await runAutoExpiredNotificationsOnce({ force: true });
    expect(vi.mocked(tgApi.sendTelegramHtml).mock.calls.length).toBe(countAfterFirstExpiry);
    nowSpy.mockRestore();

    // 2. Traffic notify (85% used -> sends once, no duplicate)
    vi.mocked(tgApi.sendTelegramHtml).mockClear();
    createUser({
      name: "HighTraffic",
      tg_id: "502003",
      total_gb: 10,
      traffic_up: 0,
      traffic_down: Math.floor(8.5 * 1073741824),
      expiry_time: Date.now() + 20 * 86400_000,
    });
    await runAutoTrafficNotificationsOnce();
    const trafficCalls1 = vi.mocked(tgApi.sendTelegramHtml).mock.calls.length;
    expect(trafficCalls1).toBe(1);
    await runAutoTrafficNotificationsOnce();
    expect(vi.mocked(tgApi.sendTelegramHtml).mock.calls.length).toBe(1);

    // 3. DailyGift notify (reminded user receives once per day, no duplicate)
    vi.mocked(tgApi.sendTelegramHtml).mockClear();
    const dgUser = createUser({
      name: "DgUser",
      tg_id: "502004",
      total_gb: 10,
      expiry_time: Date.now() + 20 * 86400_000,
    });
    expect(dgUser.id).toBeGreaterThan(0);
    const todayKey = getGiftDayKey();
    mutateDailyGiftStore((store) => {
      store.config = { ...store.config, enabled: true, selection_mode: "scheduled" };
      store.prizes = [
        {
          id: "dgn1",
          title: "+1 день",
          type: "days",
          value: "1",
          description: "Подарок",
          weight: 10,
          active: true,
          golden: false,
          max_total_claims: null,
          max_claims_per_user: null,
          claims_count: 0,
          valid_from: null,
          valid_until: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ];
      store.schedules = [{ day_key: todayKey, prize_id: "dgn1" }];
    });
    setDailyGiftReminder(502004, true);
    const dgWinSpy = vi.spyOn(dailyGiftService, "isDailyGiftNotifyWindow").mockReturnValue(true);
    await runDailyGiftNotificationsOnce();
    const dgCalls1 = vi.mocked(tgApi.sendTelegramHtml).mock.calls.length;
    expect(dgCalls1).toBe(1);
    await runDailyGiftNotificationsOnce();
    expect(vi.mocked(tgApi.sendTelegramHtml).mock.calls.length).toBe(1);
    dgWinSpy.mockRestore();

    // 4. Scheduled mailings service (processes due job once -> status=sent)
    const job = addScheduledMailing(new Date(Date.now() - 5_000).toISOString(), {
      mode: "single",
      user_id: dgUser.id,
      text: "Запланированное сообщение",
    });
    await runScheduledMailingsOnce();
    const sentJob = listScheduledMailings("sent").find((j) => j.id === job.id);
    expect(sentJob?.status).toBe("sent");

    // 5. Xray logs auto-clean helpers
    const now = Date.UTC(2026, 4, 15, 20);
    expect(msUntilNextMidnight(now, "Europe/Moscow")).toBe(3600000);
    expect(msUntilNextMidnight(now, "UTC")).toBe(4 * 3600000);
    expect(msUntilNextMidnight(Date.UTC(2026, 2, 28, 23), "Europe/Berlin")).toBe(23 * 3600000);
    await expect(runXrayLogsAutoCleanOnce()).resolves.toBeUndefined();
    await expect(runXrayLogsHourlyTrimOnce()).resolves.toBeUndefined();
  });
});
