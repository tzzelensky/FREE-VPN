import {
  deleteUser,
  findAwaitingProofSessionByChat,
  getReferralProgram,
  getUser,
  type PaymentPlanId,
} from "../../db.js";
import { checkDeviceSlotPurchaseAllowed, isDeviceLimitActiveForUser } from "../../deviceLimitEffective.js";
import { getPanelSettings } from "../../panelSettings.js";
import { applyReferralInviteVars } from "../../referralInviteText.js";
import { sendStarsInvoiceForSession } from "../../telegramStars.js";
import { userCanBuyGbTopup } from "../../testSubscription.js";
import {
  handleTestFeedbackRateCallback,
  parseTestFeedbackRateCallback,
} from "../../testFeedbackService.js";
import {
  handleSurveyRateCallback,
  handleSurveySkipFeedbackCallback,
  parseSurveyRateCallback,
  parseSurveySkipFeedbackCallback,
} from "../../surveyTelegram.js";
import { parseTriggerClickCallback, recordTriggerButtonClick, recordUserActivity } from "../../triggerMailingsService.js";
import { removeUserUuidFromAllServers } from "../../userSync.js";
import { checkWhitelistPurchaseAllowed } from "../../whitelistPurchaseService.js";
import {
  answerCallbackQuery,
  getLastBotMessageId,
  resolveTelegramBotUsername,
  sendTelegramHtml,
  sendTelegramHtmlKeep,
} from "../api.js";
import { DAILY_GIFT_REMINDER_BODY, dailyGiftReminderKeyboard } from "../dailyGiftNotify.js";
import { escHtml, subscriptionPublicName } from "../format.js";
import { clearAiChatSession, startAiChat } from "../geminiChatFlow.js";
import {
  backHomeRow,
  pickSubscriptionKeyboard,
} from "../keyboards.js";
import { sendBotMenuMessage } from "../mainMenuSend.js";
import {
  getPromoContext,
  onAdminPaymentConfirm,
  onAdminPaymentReject,
  onBulkRenewalChosen,
  onComboChosen,
  onDeviceSlotPurchaseStart,
  onGbTopUpPlanChosen,
  onReferralRewardChosen,
  onTestSubscriptionGet,
  onVpnPlanChosen,
  onWhitelistPurchaseStart,
  sendBulkRenewalPicker,
  sendGbTopUpPlanPicker,
  sendTestSubscriptionIntro,
  sendVpnPlanPicker,
  sendVpnPlanPickerPromo,
  sendWhitelistInstructionMenu,
  sendWhitelistPurchaseMenu,
  sendWhitelistPurchaseMenuForTarget,
} from "../paymentFlow.js";
import {
  PAYMENT_STARS_CALLBACK,
  parsePaymentPhoneCallback,
  parsePaymentQrCallback,
  sendPaymentPhone,
  sendPaymentQr,
} from "../paymentMethods.js";
import { sendSubscriptionWidget } from "../subscriptionWidget.js";
import {
  cancelSupportAppealCompose,
  clearSupportAppealDraft,
  startSupportAppealCompose,
  submitSupportAppealFromDraft,
} from "../supportAppealsFlow.js";
import { handleRuVpnRequest } from "./giftAndRuVpn.js";
import {
  isAdminTg,
  payDeleteConfirmKeyboard,
  payDeletePickerKeyboard,
  paySubscriptionPickerKeyboard,
  paymentTargetKeyboard,
  referralMenuInline,
} from "./keyboardsAndCards.js";
import {
  answerAndDismiss,
  clearRouterVlessAwait,
  dismissCallbackScreen,
  goHomeMenu,
  sendDevicesHubMenu,
  inlineMenuFor,
  linkedUsers,
  newSubscriptionDraftByChat,
  promoAwaitByChat,
  resolveCallbackScreen,
  type CallbackQuery,
} from "./menuHelpers.js";

export async function handleCallback(q: CallbackQuery, rawUpdate?: unknown): Promise<void> {
  let data = (q.data ?? "").trim();
  const fromId = q.from.id;

  const pokEarly = /^pok:([0-9a-f]+)$/i.exec(data);
  if (pokEarly) {
    try {
      await onAdminPaymentConfirm(q.id, fromId, pokEarly[1]!.toLowerCase(), q.message);
    } catch (e) {
      console.error("[telegram] pok:", e);
      await answerCallbackQuery(q.id, { text: "Ошибка при подтверждении оплаты.", show_alert: true });
    }
    return;
  }
  const pnxEarly = /^pnx:([0-9a-f]+)$/i.exec(data);
  if (pnxEarly) {
    try {
      await onAdminPaymentReject(q.id, fromId, pnxEarly[1]!.toLowerCase(), q.message);
    } catch (e) {
      console.error("[telegram] pnx:", e);
      await answerCallbackQuery(q.id, { text: "Ошибка при отклонении оплаты.", show_alert: true });
    }
    return;
  }

  const chatId = q.message?.chat.id;
  if (chatId == null) {
    await answerCallbackQuery(q.id, { text: "Нет чата", show_alert: true });
    return;
  }
  const chatType = (q.message?.chat as { type?: string } | undefined)?.type;
  if (chatType && chatType !== "private") {
    await answerCallbackQuery(q.id).catch(() => undefined);
    return;
  }

  recordUserActivity(chatId, q.from.username);

  const tmClick = parseTriggerClickCallback(data);
  if (tmClick) {
    recordTriggerButtonClick(tmClick.campaignId, tmClick.stepId);
    data = tmClick.action;
  }

  const linked = linkedUsers(fromId);

  try {
    if (data === "bht_stop") {
      if (!isAdminTg(fromId)) {
        await answerCallbackQuery(q.id, { text: "Доступ только для администраторов", show_alert: true });
        return;
      }
      const { cancelBotHunterJob } = await import("../../botHunterService.js");
      const res = cancelBotHunterJob();
      await answerCallbackQuery(q.id, {
        text: res.cancelled ? "⏹ Поиск остановлен" : "Поиск не запущен",
      });
      if (res.cancelled) {
        await sendTelegramHtml(chatId, "⏹ <b>Автопоиск VPN-ботов остановлен.</b>");
      }
      return;
    }

    const bhtAdd = /^bht_add:([a-z0-9\-]+)$/i.exec(data);
    if (bhtAdd) {
      if (!isAdminTg(fromId)) {
        await answerCallbackQuery(q.id, { text: "Доступ только для администраторов", show_alert: true });
        return;
      }
      const resultId = bhtAdd[1]!;
      const { addHarvestedTrialToConfigVault } = await import("../../botHunterService.js");
      const { getBotHunterResultById } = await import("../../botHunterStore.js");
      const item = getBotHunterResultById(resultId);
      const res = addHarvestedTrialToConfigVault(resultId);
      if (res.ok) {
        await answerCallbackQuery(q.id, { text: "✅ Подписка добавлена в хранилище!" });
        const botName = item?.bot_username ? `@${item.bot_username}` : "бота";
        await sendTelegramHtml(
          chatId,
          `✅ <b>Подписка от ${botName} успешно добавлена в хранилище!</b>\n\n` +
            `Создана группа #${res.group_id}.\n` +
            `Рабочих конфигов добавлено в подписки клиентов: <b>${res.added_configs ?? 0}</b>.`,
        );
      } else {
        await answerCallbackQuery(q.id, { text: `Ошибка: ${res.error || "не удалось добавить"}`, show_alert: true });
      }
      return;
    }

    const bhtAddAll = /^bht_add_all:([a-z0-9\-]+)$/i.exec(data);
    if (bhtAddAll) {
      if (!isAdminTg(fromId)) {
        await answerCallbackQuery(q.id, { text: "Доступ только для администраторов", show_alert: true });
        return;
      }
      const { addHarvestedTrialToConfigVault } = await import("../../botHunterService.js");
      const { getBotHunterResults } = await import("../../botHunterStore.js");
      const results = getBotHunterResults();
      let addedCount = 0;
      let totalConfigs = 0;
      for (const r of results) {
        if (!r.added_to_vault) {
          const res = addHarvestedTrialToConfigVault(r.id);
          if (res.ok) {
            addedCount++;
            totalConfigs += res.added_configs ?? 0;
          }
        }
      }
      await answerCallbackQuery(q.id, { text: `✅ Добавлено подписок: ${addedCount}` });
      await sendTelegramHtml(
        chatId,
        `✅ <b>Все найденные подписки (${addedCount}) добавлены в хранилище!</b>\n` +
          `Всего подключено рабочих конфигов в подписки клиентов: <b>${totalConfigs}</b>.`,
      );
      return;
    }

    if (data === "get_ru_vpn" || data === "ru_vpn" || data === "ruvpn") {
      clearRouterVlessAwait(chatId);
      await answerCallbackQuery(q.id);
      await handleRuVpnRequest(chatId, q.from);
      return;
    }

    const surveyRate = parseSurveyRateCallback(data);
    if (surveyRate) {
      await handleSurveyRateCallback(q, surveyRate.surveyId, surveyRate.rating);
      return;
    }

    const tfbRate = parseTestFeedbackRateCallback(data);
    if (tfbRate) {
      await handleTestFeedbackRateCallback(q, tfbRate.eventId, tfbRate.rating);
      return;
    }

    const surveySkipFb = parseSurveySkipFeedbackCallback(data);
    if (surveySkipFb) {
      await handleSurveySkipFeedbackCallback(q, surveySkipFb.surveyId);
      return;
    }

    if (data === "home" || data === "menu_home") {
      promoAwaitByChat.delete(chatId);
      newSubscriptionDraftByChat.delete(chatId);
      clearSupportAppealDraft(chatId);
      clearAiChatSession(chatId);
      clearRouterVlessAwait(chatId);
      await answerCallbackQuery(q.id);
      const screen = resolveCallbackScreen(q, rawUpdate);
      console.log("[telegram] home", { chatId, screenId: screen?.messageId, fallback: getLastBotMessageId(chatId) });
      await goHomeMenu(chatId, q.from, screen);
      return;
    }

    if (data === "ai_start") {
      await answerAndDismiss(q, rawUpdate);
      await startAiChat(chatId, q.from);
      return;
    }

    if (data === "ai_exit") {
      await answerCallbackQuery(q.id);
      clearAiChatSession(chatId);
      await goHomeMenu(chatId, q.from, resolveCallbackScreen(q, rawUpdate));
      return;
    }

    if (data === "problem_menu" || data === "appeal_start") {
      clearAiChatSession(chatId);
      await answerAndDismiss(q, rawUpdate);
      await startSupportAppealCompose(chatId, q.from);
      return;
    }

    if (data === "appeal_send") {
      await answerCallbackQuery(q.id, { text: "Отправляем…" });
      await submitSupportAppealFromDraft(chatId, fromId);
      return;
    }

    if (data === "appeal_cancel") {
      await answerAndDismiss(q, rawUpdate);
      await cancelSupportAppealCompose(chatId);
      return;
    }

    if (data.startsWith("appeal_ai_ok:")) {
      const appealId = data.slice("appeal_ai_ok:".length).trim();
      const { closeSupportAppealByUser } = await import("../../db.js");
      const closed = closeSupportAppealByUser(appealId, fromId);
      await answerCallbackQuery(q.id, {
        text: closed ? "Рады помочь! Обращение закрыто." : "Обращение уже закрыто.",
        show_alert: false,
      });
      if (closed) {
        await sendTelegramHtml(chatId, "✅ <b>Обращение закрыто.</b> Если снова появятся вопросы — пишите!");
      }
      return;
    }

    if (data.startsWith("appeal_ai_human:")) {
      const appealId = data.slice("appeal_ai_human:".length).trim();
      const { escalateSupportAppealToAdmin } = await import("../../db.js");
      const escalated = escalateSupportAppealToAdmin(appealId, fromId);
      await answerCallbackQuery(q.id, {
        text: escalated ? "Передано администратору." : "Обращение недоступно.",
        show_alert: false,
      });
      if (escalated) {
        const { notifyAdminsNewSupportAppeal } = await import("../../supportAppealsNotify.js");
        await notifyAdminsNewSupportAppeal(escalated).catch(() => undefined);
        await sendTelegramHtml(
          chatId,
          "👤 <b>Обращение передано администратору.</b> Ответ придёт в этот чат.",
        );
      }
      return;
    }

    if (data === "stats") data = "sub";

    if (data === "pay") {
      clearAiChatSession(chatId);
      await answerAndDismiss(q, rawUpdate);
      if (linked.length > 0) {
        await sendBotMenuMessage(
          chatId,
          "<b>Выберите подписку для оплаты/продления:</b>",
          paySubscriptionPickerKeyboard(linked),
          q.from,
          "subscription_pay",
        );
        return;
      }
      await sendVpnPlanPicker(chatId, fromId);
      return;
    }

    if (data === "buynew") {
      await answerAndDismiss(q, rawUpdate);
      if (linked.length > 0) {
        await sendBotMenuMessage(
          chatId,
          "<b>Выберите подписку для оплаты/продления:</b>",
          paySubscriptionPickerKeyboard(linked),
          q.from,
          "subscription_pay",
        );
        return;
      }
      await sendVpnPlanPicker(chatId, fromId);
      return;
    }

    if (data === "test_intro") {
      await answerAndDismiss(q, rawUpdate);
      await sendTestSubscriptionIntro(chatId, fromId);
      return;
    }

    if (data === "test_get") {
      await answerAndDismiss(q, rawUpdate);
      await onTestSubscriptionGet(chatId, fromId, q.from);
      return;
    }

    const paymentQrMethodId = parsePaymentQrCallback(data);
    if (paymentQrMethodId) {
      await answerCallbackQuery(q.id);
      await sendPaymentQr(chatId, paymentQrMethodId);
      return;
    }
    const paymentPhoneMethodId = parsePaymentPhoneCallback(data);
    if (paymentPhoneMethodId) {
      await answerCallbackQuery(q.id);
      await sendPaymentPhone(chatId, paymentPhoneMethodId);
      return;
    }

    if (data === PAYMENT_STARS_CALLBACK) {
      const sess = findAwaitingProofSessionByChat(chatId);
      if (!sess) {
        await answerCallbackQuery(q.id, { text: "Сначала выберите тариф и способ оплаты.", show_alert: true });
        return;
      }
      const res = await sendStarsInvoiceForSession(sess);
      if (!res.ok) {
        await answerCallbackQuery(q.id, { text: res.error ?? "Не удалось создать счёт.", show_alert: true });
        return;
      }
      await answerCallbackQuery(q.id, { text: `Счёт на ${res.stars} ⭐ отправлен — оплатите его ниже.`, show_alert: false });
      await sendTelegramHtmlKeep(
        chatId,
        `⭐ <b>Счёт на ${res.stars} ⭐ создан</b>\n\nОплатите его кнопкой «Pay» в сообщении-счёте ниже. После оплаты подписка/пакет активируются автоматически.`,
      );
      return;
    }

    if (data === "promoask") {
      await answerAndDismiss(q, rawUpdate);
      promoAwaitByChat.set(chatId, { ownerId: fromId });
      await sendTelegramHtml(
        chatId,
        "Введите текст промокода одним сообщением.\n\nДля отмены отправьте «Отмена».",
        backHomeRow(),
      );
      return;
    }

    if (data === "buydevice") {
      await answerAndDismiss(q, rawUpdate);
      await sendDevicesHubMenu(chatId, fromId, q.from);
      return;
    }

    if (data === "buydevice_buy") {
      await answerAndDismiss(q, rawUpdate);
      const buyTargets = linked.filter((u) => checkDeviceSlotPurchaseAllowed(u).ok);
      if (buyTargets.length === 0) {
        const deviceTargets = linked.filter((u) => isDeviceLimitActiveForUser(u));
        const msg =
          deviceTargets.length > 0
            ? "<b>Докупка устройств сейчас недоступна.</b>"
            : "<b>Лимит устройств не включён</b> для ваших подписок.";
        await sendTelegramHtml(chatId, msg, inlineMenuFor(fromId));
        return;
      }
      if (buyTargets.length > 1) {
        await sendBotMenuMessage(
          chatId,
          "<b>Выберите подписку для покупки места под устройство:</b>",
          paymentTargetKeyboard(buyTargets, "device"),
          q.from,
          "buy_device",
        );
        return;
      }
      await onDeviceSlotPurchaseStart(chatId, fromId, buyTargets[0]!.id, q.from);
      return;
    }

    if (data === "buygb") {
      await answerAndDismiss(q, rawUpdate);
      const gbTargets = linked.filter(userCanBuyGbTopup);
      if (gbTargets.length === 0) {
        await sendGbTopUpPlanPicker(chatId, fromId);
        return;
      }
      if (gbTargets.length > 1) {
        await sendBotMenuMessage(
          chatId,
          "<b>Выберите подписку для докупки ГБ:</b>",
          paymentTargetKeyboard(gbTargets, "gb"),
          q.from,
          "buy_gb",
        );
        return;
      }
      await sendGbTopUpPlanPicker(chatId, fromId, gbTargets[0]!.id);
      return;
    }

    if (data === "wlmenu") {
      clearAiChatSession(chatId);
      await answerAndDismiss(q, rawUpdate);
      await sendWhitelistPurchaseMenu(chatId, fromId);
      return;
    }
    if (data === "wlinstr") {
      await answerAndDismiss(q, rawUpdate);
      await sendWhitelistInstructionMenu(chatId);
      return;
    }
    const wlsel = /^wlsel:(\d+)$/.exec(data);
    if (wlsel) {
      const userId = Number(wlsel[1]);
      const row = getUser(userId);
      const tgKey = String(fromId).trim();
      if (!row || String(row.tg_id ?? "").trim() !== tgKey) {
        await answerCallbackQuery(q.id, { text: "Нет доступа к этой подписке.", show_alert: true });
        return;
      }
      const check = checkWhitelistPurchaseAllowed(row);
      if (!check.ok) {
        await answerCallbackQuery(q.id, { text: check.message, show_alert: true });
        return;
      }
      await answerAndDismiss(q, rawUpdate);
      await sendWhitelistPurchaseMenuForTarget(chatId, fromId, userId);
      return;
    }
    const wlb = /^wlbuy:(\d+)$/.exec(data);
    if (wlb) {
      await answerAndDismiss(q, rawUpdate);
      await onWhitelistPurchaseStart(chatId, fromId, Number(wlb[1]), q.from);
      return;
    }

    if (data === "pbulk_all") {
      await answerAndDismiss(q, rawUpdate);
      await sendBulkRenewalPicker(chatId, fromId, 1, undefined, q.message?.message_id);
      return;
    }

    const pbd = /^pbulk_dur:(1|3|6|12)(?::([123]))?$/.exec(data);
    if (pbd) {
      const dur = Number(pbd[1]) as 1 | 3 | 6 | 12;
      const pid = pbd[2] ? (Number(pbd[2]) as PaymentPlanId) : undefined;
      await answerAndDismiss(q, rawUpdate);
      await sendBulkRenewalPicker(chatId, fromId, dur, pid, q.message?.message_id);
      return;
    }

    const pbp = /^pbulk_plan:([123]):(1|3|6|12)$/.exec(data);
    if (pbp) {
      const pid = Number(pbp[1]) as PaymentPlanId;
      const dur = Number(pbp[2]) as 1 | 3 | 6 | 12;
      await answerAndDismiss(q, rawUpdate);
      await sendBulkRenewalPicker(chatId, fromId, dur, pid, q.message?.message_id);
      return;
    }

    const pbpay = /^pbulk_pay:(stars|rub):([123]):(1|3|6|12)$/.exec(data);
    if (pbpay) {
      const method = pbpay[1] as "stars" | "rub";
      const pid = Number(pbpay[2]) as PaymentPlanId;
      const dur = Number(pbpay[3]) as 1 | 3 | 6 | 12;
      await answerAndDismiss(q, rawUpdate);
      await onBulkRenewalChosen(chatId, fromId, pid, dur, method, q.from);
      return;
    }

    const psel = /^psel:(\d+)$/.exec(data);
    if (psel) {
      const userId = Number(psel[1]);
      const row = getUser(userId);
      const tgKey = String(fromId).trim();
      if (!row || String(row.tg_id ?? "").trim() !== tgKey) {
        await answerCallbackQuery(q.id, { text: "Нет доступа к этой подписке.", show_alert: true });
        return;
      }
      await answerAndDismiss(q, rawUpdate);
      await sendVpnPlanPicker(chatId, fromId, userId);
      return;
    }

    if (data === "pnew") {
      await answerAndDismiss(q, rawUpdate);
      await sendVpnPlanPicker(chatId, fromId, undefined, undefined, true);
      return;
    }

    if (data === "pnew_cancel") {
      await answerAndDismiss(q, rawUpdate);
      await sendTelegramHtml(
        chatId,
        "Создание новой подписки отменено.",
        inlineMenuFor(fromId),
      );
      return;
    }

    if (data === "pdel_menu") {
      await answerAndDismiss(q, rawUpdate);
      if (linked.length === 0) {
        await sendTelegramHtml(chatId, "У вас нет подписок для удаления.", inlineMenuFor(fromId));
        return;
      }
      await sendTelegramHtml(chatId, "<b>Выберите подписку для удаления:</b>", payDeletePickerKeyboard(linked));
      return;
    }

    const pdelq = /^pdelq:(\d+)$/.exec(data);
    if (pdelq) {
      const userId = Number(pdelq[1]);
      const row = getUser(userId);
      const tgKey = String(fromId).trim();
      if (!row || String(row.tg_id ?? "").trim() !== tgKey) {
        await answerCallbackQuery(q.id, { text: "Нет доступа к этой подписке.", show_alert: true });
        return;
      }
      await answerAndDismiss(q, rawUpdate);
      await sendTelegramHtml(
        chatId,
        `Удалить подписку <b>${escHtml(subscriptionPublicName(row))}</b>?`,
        payDeleteConfirmKeyboard(row.id),
      );
      return;
    }

    const pdely = /^pdely:(\d+)$/.exec(data);
    if (pdely) {
      const userId = Number(pdely[1]);
      const row = getUser(userId);
      const tgKey = String(fromId).trim();
      if (!row || String(row.tg_id ?? "").trim() !== tgKey) {
        await answerCallbackQuery(q.id, { text: "Нет доступа к этой подписке.", show_alert: true });
        return;
      }
      const own = linkedUsers(fromId);
      if (own.length <= 1) {
        await answerCallbackQuery(q.id, { text: "Нельзя удалить последнюю подписку.", show_alert: true });
        return;
      }
      try {
        await removeUserUuidFromAllServers(row.vless_uuid);
      } catch (e) {
        console.error("[telegram] self delete remove uuid:", e);
      }
      deleteUser(userId);
      await answerCallbackQuery(q.id, { text: "Подписка удалена." });
      await dismissCallbackScreen(q, rawUpdate);
      await sendTelegramHtml(chatId, "Подписка удалена.", inlineMenuFor(fromId));
      return;
    }

    if (data === "ref_menu") {
      await answerAndDismiss(q, rawUpdate);
      const refCfg = getReferralProgram();
      if (!refCfg.enabled) {
        await sendTelegramHtml(chatId, "Реферальная программа сейчас отключена.", backHomeRow());
        return;
      }
      const text =
        `Посоветуй VPN другу и получи награду на выбор!\n` +
        `А друг получит скидку на первую подписку <b>${refCfg.invited_discount_percent}%</b>.`;
      await sendBotMenuMessage(chatId, text, referralMenuInline(), q.from, "referral");
      return;
    }

    if (data === "ref_send") {
      await answerAndDismiss(q, rawUpdate);
      const linkedUser = linked[0];
      const refCfg = getReferralProgram();
      if (!refCfg.enabled) {
        await sendTelegramHtml(chatId, "Реферальная программа сейчас отключена.", backHomeRow());
        return;
      }
      if (!linkedUser) {
        await sendTelegramHtml(chatId, "Сначала активируйте свою подписку, затем сможете приглашать друзей.", backHomeRow());
        return;
      }
      const botName = await resolveTelegramBotUsername();
      const link = botName ? `https://t.me/${botName}?start=ref_${linkedUser.id}` : `ref_${linkedUser.id}`;
      const brand = getPanelSettings().panel.brandName.trim() || "Сервис";
      const inviteBody = applyReferralInviteVars(refCfg.invite_copy_text, {
        ref_link: link,
        discount: `${refCfg.invited_discount_percent}%`,
        brand,
      });
      await sendBotMenuMessage(chatId, `${escHtml(inviteBody)}\n\n${escHtml(link)}`, backHomeRow(), q.from, "referral");
      return;
    }

    const dsel = /^dsel:(\d+)$/.exec(data);
    if (dsel) {
      const userId = Number(dsel[1]);
      const row = getUser(userId);
      const tgKey = String(fromId).trim();
      if (!row || String(row.tg_id ?? "").trim() !== tgKey) {
        await answerCallbackQuery(q.id, { text: "Нет доступа к этой подписке.", show_alert: true });
        return;
      }
      await answerAndDismiss(q, rawUpdate);
      await onDeviceSlotPurchaseStart(chatId, fromId, userId, q.from);
      return;
    }

    const gsel = /^gsel:(\d+)$/.exec(data);
    if (gsel) {
      const userId = Number(gsel[1]);
      const row = getUser(userId);
      const tgKey = String(fromId).trim();
      if (!row || String(row.tg_id ?? "").trim() !== tgKey) {
        await answerCallbackQuery(q.id, { text: "Нет доступа к этой подписке.", show_alert: true });
        return;
      }
      if (!userCanBuyGbTopup(row)) {
        await answerCallbackQuery(q.id, {
          text: row.total_gb <= 0 ? "Безлимит — докупка ГБ недоступна." : "Докупка ГБ недоступна для этой подписки.",
          show_alert: true,
        });
        return;
      }
      await answerAndDismiss(q, rawUpdate);
      await sendGbTopUpPlanPicker(chatId, fromId, userId);
      return;
    }

    if (data === "sub") {
      clearAiChatSession(chatId);
      await answerAndDismiss(q, rawUpdate);
      if (linked.length === 0) {
        await sendBotMenuMessage(
          chatId,
          "<b>Подписка не привязана.</b>\nПопросите администратора указать ваш <b>Telegram Chat ID</b> (это ваш числовой id) в карточке клиента.",
          backHomeRow(),
          q.from,
          "profile",
        );
        return;
      }
      if (linked.length === 1) {
        const u = linked[0]!;
        await sendSubscriptionWidget(chatId, u, { replyMarkup: backHomeRow(), from: q.from });
        return;
      }
      await sendBotMenuMessage(
        chatId,
        "<b>Выберите подписку:</b>",
        pickSubscriptionKeyboard(linked.map((x) => ({ id: x.id, name: x.name }))),
        q.from,
        "profile",
      );
      return;
    }

    const pcombo = /^pcombo:([^:]+)(?::(\d+|new))?$/.exec(data);
    if (pcombo) {
      const offerId = String(pcombo[1] ?? "").trim();
      const suffix = pcombo[2];
      const isNewFlow = suffix === "new";
      const targetUserId = suffix && suffix !== "new" ? Number(suffix) : undefined;
      await answerAndDismiss(q, rawUpdate);
      await onComboChosen(chatId, fromId, offerId, targetUserId, q.from, isNewFlow);
      return;
    }

    const pcd = /^pchoosedur:(1|3|6|12)(?::(new|\d+))?$/.exec(data);
    if (pcd) {
      const durationMonths = Number(pcd[1]) as 1 | 3 | 6 | 12;
      const isNew = pcd[2] === "new";
      const targetUserId = pcd[2] && pcd[2] !== "new" ? Number(pcd[2]) : undefined;
      const ctx = getPromoContext(chatId);
      await answerAndDismiss(q, rawUpdate);
      await sendVpnPlanPicker(
        chatId,
        fromId,
        targetUserId ?? ctx?.target_user_id,
        ctx?.new_subscription_name,
        isNew,
        durationMonths,
        q.message?.message_id,
      );
      return;
    }

    const pcdp = /^pchoosedurp:(1|3|6|12):([\p{L}\p{N}_-]{3,40})(?::(new|\d+))?$/u.exec(data);
    if (pcdp) {
      const durationMonths = Number(pcdp[1]) as 1 | 3 | 6 | 12;
      const promoCode = String(pcdp[2] ?? "").trim();
      const isNew = pcdp[3] === "new";
      const targetUserId = pcdp[3] && pcdp[3] !== "new" ? Number(pcdp[3]) : undefined;
      const ctx = getPromoContext(chatId);
      await answerAndDismiss(q, rawUpdate);
      await sendVpnPlanPickerPromo(
        chatId,
        fromId,
        promoCode,
        targetUserId ?? ctx?.target_user_id,
        isNew || Boolean(ctx?.new_subscription_name),
        durationMonths,
        q.message?.message_id,
      );
      return;
    }

    const pdur = /^pdur:([123]):(1|3|6|12)(?::(new|\d+))?$/.exec(data);
    if (pdur) {
      const planId = Number(pdur[1]) as PaymentPlanId;
      const durationMonths = Number(pdur[2]) as 1 | 3 | 6 | 12;
      const isNew = pdur[3] === "new";
      const targetUserId = pdur[3] && pdur[3] !== "new" ? Number(pdur[3]) : undefined;
      const ctx = getPromoContext(chatId);
      await answerAndDismiss(q, rawUpdate);
      await onVpnPlanChosen(
        chatId,
        fromId,
        planId,
        targetUserId,
        isNew ? ctx?.new_subscription_name : undefined,
        q.from,
        undefined,
        durationMonths,
        isNew,
      );
      return;
    }

    const pdurp = /^pdurpromo:([123]):(1|3|6|12):([\p{L}\p{N}_-]{3,40})(?::(new|\d+))?$/u.exec(data);
    if (pdurp) {
      const planId = Number(pdurp[1]) as PaymentPlanId;
      const durationMonths = Number(pdurp[2]) as 1 | 3 | 6 | 12;
      const promoCode = String(pdurp[3] ?? "").trim();
      const isNew = pdurp[4] === "new";
      const targetUserId = pdurp[4] && pdurp[4] !== "new" ? Number(pdurp[4]) : undefined;
      const ctx = getPromoContext(chatId);
      await answerAndDismiss(q, rawUpdate);
      await onVpnPlanChosen(
        chatId,
        fromId,
        planId,
        targetUserId,
        isNew ? ctx?.new_subscription_name : undefined,
        q.from,
        promoCode,
        durationMonths,
        isNew,
      );
      return;
    }

    const pp = /^pplan:([123])(?::(\d+))?$/.exec(data);
    if (pp) {
      const planId = Number(pp[1]) as PaymentPlanId;
      const targetUserId = pp[2] ? Number(pp[2]) : undefined;
      await answerAndDismiss(q, rawUpdate);
      await onVpnPlanChosen(chatId, fromId, planId, targetUserId, undefined, q.from);
      return;
    }

    const ppp = /^pplanpromo:([123]):([\p{L}\p{N}_-]{3,40})(?::(new|\d+))?$/u.exec(data);
    if (ppp) {
      const planId = Number(ppp[1]) as PaymentPlanId;
      const promoCode = String(ppp[2] ?? "").trim();
      const isNew = ppp[3] === "new";
      const targetUserId = ppp[3] && ppp[3] !== "new" ? Number(ppp[3]) : undefined;
      const ctx = getPromoContext(chatId);
      await answerAndDismiss(q, rawUpdate);
      await onVpnPlanChosen(
        chatId,
        fromId,
        planId,
        targetUserId,
        isNew ? ctx?.new_subscription_name : undefined,
        q.from,
        promoCode,
        undefined,
        isNew,
      );
      return;
    }

    const ppn = /^pplannew:([123])$/.exec(data);
    if (ppn) {
      const planId = Number(ppn[1]) as PaymentPlanId;
      await answerAndDismiss(q, rawUpdate);
      await onVpnPlanChosen(chatId, fromId, planId, undefined, undefined, q.from, undefined, undefined, true);
      return;
    }

    const gpp = /^gplanpromo:([123])(?::(\d+))?$/.exec(data);
    if (gpp) {
      const planId = Number(gpp[1]) as PaymentPlanId;
      const targetUserId = gpp[2] ? Number(gpp[2]) : undefined;
      const ctx = getPromoContext(chatId);
      const promoCode = ctx?.pending_promo_code;
      await answerAndDismiss(q, rawUpdate);
      await onGbTopUpPlanChosen(chatId, fromId, planId, targetUserId, q.from, promoCode);
      return;
    }

    const gp = /^gplan:([123])(?::(\d+))?$/.exec(data);
    if (gp) {
      const planId = Number(gp[1]) as PaymentPlanId;
      const targetUserId = gp[2] ? Number(gp[2]) : undefined;
      await answerAndDismiss(q, rawUpdate);
      await onGbTopUpPlanChosen(chatId, fromId, planId, targetUserId, q.from);
      return;
    }

    const rr = /^refreward:(gb|days):([0-9a-f]+)$/.exec(data);
    if (rr) {
      await onReferralRewardChosen(q.id, fromId, rr[2]!, rr[1] as "gb" | "days");
      return;
    }

    const m = /^lnk:(\d+)$/.exec(data);
    if (m) {
      const userId = Number(m[1]);
      const row = getUser(userId);
      const tgKey = String(fromId).trim();
      if (!row || String(row.tg_id ?? "").trim() !== tgKey) {
        await answerCallbackQuery(q.id, { text: "Нет доступа к этой подписке.", show_alert: true });
        return;
      }
      await answerAndDismiss(q, rawUpdate);
      await sendSubscriptionWidget(chatId, row, { replyMarkup: backHomeRow(), from: q.from });
      return;
    }

    if (data === "daily_gift" || data === "roulette") {
      await answerAndDismiss(q, rawUpdate);
      const reply_markup = dailyGiftReminderKeyboard();
      await sendBotMenuMessage(chatId, DAILY_GIFT_REMINDER_BODY, reply_markup, q.from, "daily_gift");
      return;
    }

    await answerCallbackQuery(q.id);
  } catch (e) {
    console.error("[telegram] callback:", e);
    await answerCallbackQuery(q.id, { text: "Ошибка обработки", show_alert: true });
  }
}

