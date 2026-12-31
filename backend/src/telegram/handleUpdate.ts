import {
  applyPromoCodeForUser,
  getReferralProgram,
  getUser,
  getSubscriptionShop,
  setReferralInvite,
} from "../db.js";
import { onStarsPreCheckout, onStarsSuccessfulPayment } from "../telegramStars.js";
import {
  clearAiChatSession,
  hasAiChatSession,
  onAiChatMessage,
  startAiChat,
} from "./geminiChatFlow.js";
import { getPanelSettings } from "../panelSettings.js";

import {
  sendTelegramHtml,
  sendTelegramHtmlKeep,
} from "./api.js";
import { escHtml } from "./format.js";
import {
  backHomeRow,
  mainMenuInline,
  pickSubscriptionKeyboard,
} from "./keyboards.js";
import { sendBotMenuMessage } from "./mainMenuSend.js";
import { DAILY_GIFT_REMINDER_BODY, dailyGiftReminderKeyboard } from "./dailyGiftNotify.js";
import {
  onPaymentProofDocument,
  onPaymentProofPhoto,
  onPaymentProofText,
  sendGbTopUpPlanPicker,
  getPromoContext,
  gbTopUpPlansKeyboardPromo,
  sendTestSubscriptionIntro,
  sendVpnPlanPicker,
  sendVpnPlanPickerPromo,
  sendWhitelistPurchaseMenu,
  setPromoPendingCodeForChat,
} from "./paymentFlow.js";
import { sendDevicesHubMenu } from "./handlers/menuHelpers.js";
import { userCanBuyGbTopup } from "../testSubscription.js";
import { sendWhitelistInstructionToChat } from "../whitelistPurchaseService.js";
import { recordUserActivity } from "../triggerMailingsService.js";
import { recordBotOpen } from "../statisticsStore.js";
import {
  clearSupportAppealDraft,
  hasAppealDraft,
  onSupportAppealDraftMessage,
  startSupportAppealCompose,
} from "./supportAppealsFlow.js";
import { handleSurveyFeedbackText } from "../surveyTelegram.js";
import {
  handleAdminWidgetQuery,
  sendAdminMonitorWidget,
  type WidgetQueryUpdate,
} from "./widgetMonitor.js";
import {
  handleSubscriptionWidgetQuery,
  isSubscriptionWidgetQuery,
  sendSubscriptionWidget,
} from "./subscriptionWidget.js";

import {
  clearRouterVlessAwait,
  dismissLastBotScreen,
  goHomeMenu,
  inlineMenuFor,
  linkedUsers,
  menuFlags,
  newSubscriptionDraftByChat,
  promoAwaitByChat,
  sendReferralWelcome,
  sendWelcome,
  type CallbackQuery,
  type Message,
} from "./handlers/menuHelpers.js";
import { handleCallback } from "./handlers/callbackHandler.js";

type Update = {
  update_id: number;
  message?: Message & {
    successful_payment?: {
      invoice_payload?: string;
      total_amount?: number;
      currency?: string;
    };
  };
  callback_query?: CallbackQuery;
  inline_query?: InlineQueryUpdate;
  widget_query?: WidgetQueryUpdate;
  shared_widget_query?: WidgetQueryUpdate;
  pre_checkout_query?: {
    id?: string;
    from?: { id?: number };
    invoice_payload?: string;
    currency?: string;
    total_amount?: number;
  };
};

import {
  isAdminTg,
  paymentTargetKeyboard,
  paySubscriptionPickerKeyboard,
  cancelNewSubscriptionNameInline,
  referralMenuInline,
} from "./handlers/keyboardsAndCards.js";
import {
  handleGiftClaimStart,
  onAdminClearClientSession,
  parseStartArg,
  isRuVpnStartArg,
  isRuVpnCommand,
  handleRuVpnRequest,
} from "./handlers/giftAndRuVpn.js";
import {
  handleInlineQuery,
  type InlineQueryUpdate,
} from "./handlers/inlineQueryHandler.js";
import {
  handleRouterAwaitMessage,
  handleRouterCommand,
  isRouterCommand,
} from "./handlers/routerOvpn.js";

export { parseStartArg, isRuVpnStartArg, isRuVpnCommand, handleRuVpnRequest, isRouterCommand };

export async function handleTelegramUpdate(body: unknown): Promise<void> {
  if (getPanelSettings().security.panelDisabled === true) {
    // Режим изоляции: бот полностью отключен, не отвечает на сообщения, клики и команды
    return;
  }

  const u = body as Update;

  if (u.inline_query) {
    await handleInlineQuery(u.inline_query);
    return;
  }

  const wq = u.widget_query || u.shared_widget_query;
  if (wq) {
    if (isSubscriptionWidgetQuery(wq)) {
      await handleSubscriptionWidgetQuery(wq);
      return;
    }
    await handleAdminWidgetQuery(wq);
    return;
  }

  if (u.pre_checkout_query) {
    await onStarsPreCheckout(u);
    return;
  }

  if (u.callback_query) {
    if (u.callback_query.from && !u.callback_query.from.is_bot) {
      try {
        recordBotOpen({
          tg_id: u.callback_query.from.id,
          username: u.callback_query.from.username,
          first_name: u.callback_query.from.first_name,
          last_name: u.callback_query.from.last_name,
          is_start: false,
          source: "callback",
        });
      } catch {
        /* ignore telemetry error */
      }
    }
    await handleCallback(u.callback_query, body);
    return;
  }

  const msg = u.message;
  if (!msg) return;
  // Игнорируем сообщения из групп, супергрупп и каналов, чтобы добавление бота в чат для публикаций не запускало сценарии ЛС.
  if ((msg.chat.type && msg.chat.type !== "private") || msg.chat.id < 0) {
    return;
  }
  if (msg.successful_payment) {
    await onStarsSuccessfulPayment(u);
    return;
  }
  if (!msg.from) {
    console.warn("[telegram] message without from, skipped update_id=", u.update_id);
    return;
  }

  if (!msg.from.is_bot) {
    try {
      const rawText = (msg.text ?? "").trim();
      const isStart = rawText.toLowerCase().startsWith("/start");
      const arg = isStart ? parseStartArg(rawText) : "";
      const source = isStart ? (arg ? `start:${arg.slice(0, 24)}` : "start") : "message";
      recordBotOpen({
        tg_id: msg.from.id,
        username: msg.from.username,
        first_name: msg.from.first_name,
        last_name: msg.from.last_name,
        is_start: isStart,
        source,
      });
    } catch {
      /* ignore telemetry error */
    }
  }

  recordUserActivity(msg.chat.id, msg.from.username);

  const text = (msg.text ?? "").trim();
  const chatId = msg.chat.id;
  const from = msg.from;

  const t = text.toLowerCase();
  if (t === "myid" || t === "/myid") {
    await sendTelegramHtmlKeep(chatId, `<code>${from.id}</code>`);
    return;
  }

  if (t === "/widget" || t === "/testwidget") {
    if (!isAdminTg(from.id)) {
      await sendTelegramHtmlKeep(chatId, "⛔ Тестовые HTML-виджеты пока доступны только администратору.");
      return;
    }
    await sendAdminMonitorWidget(chatId);
    return;
  }

  const clearCmd = /^\/?clear\s+["«“']?\s*(\d{3,20})\s*["»”']?$/i.exec(text);
  if (clearCmd) {
    await onAdminClearClientSession(chatId, Number(clearCmd[1]));
    return;
  }

  if (t === "/help" || t.startsWith("/start")) {
    promoAwaitByChat.delete(chatId);
    newSubscriptionDraftByChat.delete(chatId);
    clearSupportAppealDraft(chatId);
    clearAiChatSession(chatId);
    clearRouterVlessAwait(chatId);
    const rawArg = parseStartArg(text);
    if (isRuVpnStartArg(rawArg)) {
      await handleRuVpnRequest(chatId, from);
      return;
    }
    if (rawArg === "appeal" || rawArg === "support" || rawArg === "problem") {
      await startSupportAppealCompose(chatId, from);
      return;
    }
    const giftStart = /^gift_([a-z0-9]+)$/i.exec(rawArg);
    if (giftStart) {
      await handleGiftClaimStart(chatId, from, giftStart[1]!, sendWelcome);
      return;
    }
    const ref = /^ref_(\d+)$/i.exec(rawArg);
    if (ref) {
      const inviterId = Number(ref[1]);
      const inviter = getUser(inviterId);
      if (inviter && inviter.tg_id && String(inviter.tg_id).trim() !== String(from.id).trim() && linkedUsers(from.id).length === 0) {
        setReferralInvite(from.id, inviterId);
      }
      if (await sendReferralWelcome(chatId, from)) return;
    }
    await sendWelcome(chatId, from);
    return;
  }

  if (t === "/whitelist" || t === "/openflux" || t === "белые списки" || t === "openflux") {
    clearAiChatSession(chatId);
    clearRouterVlessAwait(chatId);
    await sendWhitelistInstructionToChat(chatId);
    return;
  }

  if (
    t === "/plan" ||
    t === "/plans" ||
    t === "/тариф" ||
    t === "/тарифы" ||
    t === "план" ||
    t === "тарифы"
  ) {
    clearAiChatSession(chatId);
    clearRouterVlessAwait(chatId);
    await dismissLastBotScreen(chatId);
    const linked = linkedUsers(from.id);
    if (linked.length > 0) {
      await sendBotMenuMessage(
        chatId,
        "<b>Выберите подписку для оплаты/продления:</b>",
        paySubscriptionPickerKeyboard(linked),
        from,
        "subscription_pay",
      );
      return;
    }
    await sendVpnPlanPicker(chatId, from.id);
    return;
  }

  if (
    t === "/boost" ||
    t === "/буст" ||
    t === "boost" ||
    t === "буст" ||
    t === "/турбо" ||
    t === "турбо"
  ) {
    clearAiChatSession(chatId);
    clearRouterVlessAwait(chatId);
    await dismissLastBotScreen(chatId);
    const gbTargets = linkedUsers(from.id).filter(userCanBuyGbTopup);
    if (gbTargets.length === 0) {
      await sendGbTopUpPlanPicker(chatId, from.id);
      return;
    }
    if (gbTargets.length > 1) {
      await sendBotMenuMessage(
        chatId,
        "<b>Выберите подписку для докупки ГБ:</b>",
        paymentTargetKeyboard(gbTargets, "gb"),
        from,
        "buy_gb",
      );
      return;
    }
    await sendGbTopUpPlanPicker(chatId, from.id, gbTargets[0]!.id);
    return;
  }

  if (isRuVpnCommand(text)) {
    clearRouterVlessAwait(chatId);
    await handleRuVpnRequest(chatId, from);
    return;
  }

  const routerInputText = text || (msg.caption ?? "").trim();
  if (isRouterCommand(routerInputText)) {
    if (!isAdminTg(from.id)) {
      clearRouterVlessAwait(chatId);
      return;
    }
    await handleRouterCommand(chatId, from, routerInputText);
    return;
  }

  if (await handleRouterAwaitMessage(chatId, from, routerInputText)) {
    return;
  }


  const draft = newSubscriptionDraftByChat.get(chatId);
  if (draft && draft.ownerId === from.id) {
    const name = text.trim();
    if (name.toLowerCase() === "отмена" || name.toLowerCase() === "/cancel") {
      newSubscriptionDraftByChat.delete(chatId);
      await sendTelegramHtml(
        chatId,
        "Создание новой подписки отменено.",
        inlineMenuFor(from.id),
      );
      return;
    }
    if (!name) {
      await sendTelegramHtml(
        chatId,
        "Введите название новой подписки (до 25 символов) или нажмите «Отмена».",
        cancelNewSubscriptionNameInline(),
      );
      return;
    }
    if (name.length > 25) {
      await sendTelegramHtml(
        chatId,
        "Слишком длинное название. Максимум <b>25</b> символов.\nПример: <b>Для мамы</b>",
        cancelNewSubscriptionNameInline(),
      );
      return;
    }
    newSubscriptionDraftByChat.set(chatId, { ownerId: from.id, name });
    await sendVpnPlanPicker(chatId, from.id, undefined, name);
    return;
  }

  const promoAwait = promoAwaitByChat.get(chatId);
  if (promoAwait && promoAwait.ownerId === from.id) {
    const promoCodeRaw = String(text).trim().replace(/\s+/g, "");
    const cancel = promoCodeRaw.toLowerCase() === "/cancel" || promoCodeRaw.toLowerCase() === "отмена";
    if (!promoCodeRaw || cancel) {
      promoAwaitByChat.delete(chatId);
      const f = menuFlags(from.id);
      await sendTelegramHtml(
        chatId,
        "Применение промокода отменено.",
        mainMenuInline(f.admin, f.referral, f.support, f.buyGb, f.whitelist, f.buyDevice, false, f.askAi),
      );
      return;
    }
    const ctx = getPromoContext(chatId);
    const shop = getSubscriptionShop();
    const samplePrice =
      ctx?.flow === "topup"
        ? (shop.topup_plans[0]?.price_rub ?? shop.plans[0]?.price_rub ?? 0)
        : (shop.plans[0]?.price_rub ?? 0);
    try {
      const calc = applyPromoCodeForUser({
        code: promoCodeRaw,
        tg_user_id: from.id,
        original_price_rub: samplePrice,
        purchase_kind: ctx?.flow === "topup" ? "topup" : "subscription",
      });
      promoAwaitByChat.delete(chatId);
      const canonical = calc.promo.code;
      const rewardParts: string[] = [];
      if (calc.discount_rub > 0) {
        rewardParts.push(
          calc.promo.type === "rub"
            ? `−${calc.discount_rub} ₽`
            : `−${calc.discount_percent}% (−${calc.discount_rub} ₽)`,
        );
      }
      if (calc.bonus_gb > 0) rewardParts.push(`+${calc.bonus_gb} ГБ`);
      if (calc.bonus_days > 0) rewardParts.push(`+${calc.bonus_days} дн.`);
      const rewardLine =
        rewardParts.length > 0
          ? `\n\n🎁 <b>Вознаграждение:</b> ${rewardParts.map((p) => `<b>${escHtml(p)}</b>`).join(" · ")}`
          : "";
      const planHint =
        (calc.promo.apply_plan_ids?.length ?? 0) > 0
          ? "\n\nПромокод действует только для выбранных тарифов — они показаны ниже."
          : "";
      if (ctx?.flow === "topup") {
        setPromoPendingCodeForChat(chatId, canonical);
        await sendTelegramHtml(
          chatId,
          `<b>Промокод применён!</b>${rewardLine}${planHint}\n\nСтоимость пакетов докупки пересчитана.`,
          gbTopUpPlansKeyboardPromo(chatId, from.id, ctx.target_user_id),
        );
      } else {
        await sendVpnPlanPickerPromo(
          chatId,
          from.id,
          canonical,
          ctx?.target_user_id,
          Boolean(ctx?.new_subscription_name),
        );
      }
      return;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg === "promo_not_found") {
        await sendTelegramHtml(chatId, "Промокод не найден. Проверьте и отправьте ещё раз.", backHomeRow());
        return;
      }
      if (msg === "promo_already_used") {
        await sendTelegramHtml(chatId, "Этот промокод вы уже использовали.", backHomeRow());
        promoAwaitByChat.delete(chatId);
        return;
      }
      if (msg === "promo_inactive") {
        await sendTelegramHtml(chatId, "Этот промокод сейчас неактивен.", backHomeRow());
        promoAwaitByChat.delete(chatId);
        return;
      }
      if (msg === "promo_expired") {
        await sendTelegramHtml(chatId, "Срок действия этого промокода истек.", backHomeRow());
        promoAwaitByChat.delete(chatId);
        return;
      }
      if (msg === "promo_new_users_only" || msg === "promo_without_subscriptions") {
        await sendTelegramHtml(
          chatId,
          "Промокод только для новых пользователей.",
          backHomeRow(),
        );
        promoAwaitByChat.delete(chatId);
        return;
      }
      if (msg === "promo_plan_not_allowed") {
        await sendTelegramHtml(
          chatId,
          "Этот промокод действует только для выбранных тарифов подписки.",
          backHomeRow(),
        );
        promoAwaitByChat.delete(chatId);
        return;
      }
      await sendTelegramHtml(chatId, "Не удалось применить промокод.", backHomeRow());
      return;
    }
  }

  if (hasAppealDraft(chatId)) {
    const handledAppeal = await onSupportAppealDraftMessage(msg);
    if (handledAppeal) return;
  }

  if (hasAiChatSession(chatId) && text) {
    const handledAi = await onAiChatMessage(chatId, from, text);
    if (handledAi) return;
  }

  const normalized = t
    .replace(/[^\p{L}\p{N}\s/]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

  const textOpensScreen =
    normalized === "подписка" ||
    normalized === "статистика по подписке" ||
    normalized === "оплата подписки" ||
    normalized === "купить подписку" ||
    normalized === "оформить тестовую подписку" ||
    normalized === "купить устройство" ||
    normalized === "докупить устройство" ||
    normalized === "докупить гб" ||
    normalized === "plan" ||
    normalized === "/plan" ||
    normalized === "тарифы" ||
    normalized === "boost" ||
    normalized === "/boost" ||
    normalized === "турбо" ||
    normalized === "белые списки" ||
    normalized === "пригласи друга" ||
    normalized === "клиенты" ||
    normalized === "сообщить о проблеме" ||
    normalized === "возникла проблема" ||
    normalized === "возникла проблема?" ||
    normalized === "спросить ai" ||
    normalized === "спросить ии" ||
    normalized === "ai" ||
    normalized === "колесо удачи" ||
    normalized === "рулетка" ||
    normalized === "подарки" ||
    normalized === "подарок" ||
    normalized === "ежедневный подарок";

  if (text && !textOpensScreen) {
    const handledSurveyFb = await handleSurveyFeedbackText(chatId, text);
    if (handledSurveyFb) return;

    const handledPaymentText = await onPaymentProofText(chatId, text);
    if (handledPaymentText) return;
  }

  if (msg.photo?.length) {
    const handled = await onPaymentProofPhoto(msg);
    if (handled) return;
  }

  if (msg.document?.file_id) {
    const handled = await onPaymentProofDocument(msg);
    if (handled) return;
  }
  if (textOpensScreen) {
    await dismissLastBotScreen(chatId);
  }

  if (normalized === "подписка" || normalized === "статистика по подписке") {
    const linked = linkedUsers(from.id);
    if (linked.length === 0) {
      await sendBotMenuMessage(
        chatId,
        "<b>Подписка не привязана.</b>\nПопросите администратора указать ваш <b>Telegram Chat ID</b> в карточке клиента.",
        backHomeRow(),
        from,
        "profile",
      );
      return;
    }
    if (linked.length === 1) {
      const u = linked[0]!;
      await sendSubscriptionWidget(chatId, u, { replyMarkup: backHomeRow(), from });
      return;
    }
    await sendBotMenuMessage(
      chatId,
      "<b>Выберите подписку:</b>",
      pickSubscriptionKeyboard(linked.map((x) => ({ id: x.id, name: x.name }))),
      from,
      "profile",
    );
    return;
  }
  if (normalized === "оплата подписки" || normalized === "купить подписку") {
    const linked = linkedUsers(from.id);
    if (linked.length > 0) {
      await sendBotMenuMessage(chatId, "<b>Выберите подписку для оплаты/продления:</b>", paySubscriptionPickerKeyboard(linked), from, "subscription_pay");
      return;
    }
    await sendVpnPlanPicker(chatId, from.id);
    return;
  }
  if (normalized === "оформить тестовую подписку") {
    await sendTestSubscriptionIntro(chatId, from.id);
    return;
  }
  if (
    normalized === "устройства" ||
    normalized === "купить устройство" ||
    normalized === "докупить устройство"
  ) {
    await sendDevicesHubMenu(chatId, from.id, from);
    return;
  }
  if (normalized === "докупить гб") {
    const gbTargets = linkedUsers(from.id).filter(userCanBuyGbTopup);
    if (gbTargets.length === 0) {
      await sendGbTopUpPlanPicker(chatId, from.id);
      return;
    }
    if (gbTargets.length > 1) {
      await sendBotMenuMessage(chatId, "<b>Выберите подписку для докупки ГБ:</b>", paymentTargetKeyboard(gbTargets, "gb"), from, "buy_gb");
      return;
    }
    await sendGbTopUpPlanPicker(chatId, from.id, gbTargets[0]!.id);
    return;
  }
  if (normalized === "белые списки" || normalized === "белые списки для покупки") {
    await sendWhitelistPurchaseMenu(chatId, from.id);
    return;
  }
  if (normalized === "пригласи друга") {
    const refCfg = getReferralProgram();
    if (!refCfg.enabled) {
      await sendTelegramHtml(chatId, "Реферальная программа сейчас отключена.", backHomeRow());
      return;
    }
    const text =
      `Посоветуй VPN другу и получи награду на выбор!\n` +
      `А друг получит скидку на первую подписку <b>${refCfg.invited_discount_percent}%</b>.`;
    await sendBotMenuMessage(chatId, text, referralMenuInline(), from, "referral");
    return;
  }
  if (
    normalized === "колесо удачи" ||
    normalized === "рулетка" ||
    normalized === "подарки" ||
    normalized === "подарок" ||
    normalized === "ежедневный подарок"
  ) {
    const reply_markup = dailyGiftReminderKeyboard();
    await sendBotMenuMessage(chatId, DAILY_GIFT_REMINDER_BODY, reply_markup, from, "daily_gift");
    return;
  }
  if (
    normalized === "возникла проблема" ||
    normalized === "возникла проблема?" ||
    normalized === "сообщить о проблеме"
  ) {
    await startSupportAppealCompose(chatId, from);
    return;
  }
  if (normalized === "спросить ai" || normalized === "спросить ии" || normalized === "ai") {
    await startAiChat(chatId, from);
    return;
  }
  if (
    normalized === "в меню" ||
    normalized === "меню" ||
    normalized === "главное меню" ||
    normalized === "главная" ||
    normalized.startsWith("в меню ")
  ) {
    await goHomeMenu(chatId, from);
    return;
  }

  // Любой другой текст -> возвращаем панель действий, чтобы бот был "живым" без /start.
  await sendWelcome(chatId, from);
}

