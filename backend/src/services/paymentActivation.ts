import { triggerOnPaymentSuccess } from "../triggerMailingsService.js";
import {
  activateDeviceSlotPurchaseForUser,
  addUserToTestSubscriptionSegment,
  appendShopActivity,
  applyPromoBonusesToUser,
  clearTestSubscriptionFlags,
  consumeRoulettePurchaseDiscount,
  consumeReferralInviteByTgUser,
  createUser,
  findPromoCodeUsageBySessionId,
  findUsersByTelegramChatId,
  getGameTicketsPerPurchase,
  getPromoCodeById,
  getSubscriptionShop,
  getUser,
  getWebAppActiveGame,
  grantDropperTicketsForPurchaseChat,
  isOneTimePromoCode,
  markPromoCodeUsageAppliedBySessionId,
  paidExtendExpiryMs,
  releaseTestSubscriptionSlot,
  snapExpiryTimeToNoonLocal,
  tryClaimTestSubscriptionSlot,
  updateUserRow,
  userAllowedOnServers,
  type PaymentPlanId,
  type PaymentSessionRow,
  type UserRow,
} from "../db.js";
import { logCommunicationMessage, recipientFromChatId, stripHtmlPreview } from "../communicationLog.js";
import { offerReferralRewardToInviter } from "../referralRewardOffer.js";
import {
  adminPaymentConfirmFeedback,
  finalizeAdminPaymentReceipt,
  type AdminPaymentReceiptMessage,
} from "../adminPaymentReceipt.js";
import { pushClientListToAllDeployedServers } from "../userSync.js";
import { applyUserTrafficUsedBytesWithSnapshot, fetchTrafficBaselineSnapshot } from "../trafficReset.js";
import { answerCallbackQuery, deleteTelegramMessage, sendTelegramHtml } from "../telegram/api.js";
import { notifyDropperTicketsAfterPurchase } from "../telegram/dropperTickets.js";
import { escHtml, escUrlForCode, subscriptionPublicName } from "../telegram/format.js";
import { backHomeRow, publicSubscriptionUrl, subscriptionActionsKeyboard } from "../telegram/keyboards.js";
import { getTelegramPaymentNotifyChatIds } from "../telegram/env.js";
import {
  findDeviceSlotPurchaseByPaymentId,
  updateDeviceSlotPurchase,
} from "../deviceLimitStore.js";
import { activeDeviceSlots, userDeviceTotalLimit } from "../userDeviceSlots.js";
import { deviceLimitCalcSettingsForUser } from "../deviceLimitEffective.js";
import {
  activateWhitelistPurchaseAfterPayment,
  getWhitelistPurchasePriceRub,
  sendWhitelistInstructionToChat,
} from "../whitelistPurchaseService.js";
import { markWhitelistPurchaseInstruction } from "../whitelistVaultDb.js";
import { getTestPlanRuntimeMeta, isTestSubscriptionEligible } from "../testSubscription.js";
import { generateSubscriptionName } from "../subscriptionNaming.js";
import {
  archiveAndDeletePaymentSession,
  cancelPendingSessionsForPromoUser,
  logPaymentBotMessage,
} from "../paymentSessionLogService.js";
import {
  activateComboPaymentSession,
  defaultSubscriptionClientName,
  getComboOffer,
} from "../comboSubscriptionService.js";

const DAY_MS = 86_400_000;

export type PlanRuntimeMeta = {
  title: string;
  total_gb: number;
  days: number;
  priceRub: number;
  device_limit_count: number;
};

export type TopUpPlanRuntimeMeta = {
  title: string;
  add_gb: number;
  priceRub: number;
};

export function getPlanRuntimeMeta(planId: PaymentPlanId): PlanRuntimeMeta {
  const row = getSubscriptionShop().plans.find((p) => p.id === planId);
  if (!row) {
    return { title: "Тариф", total_gb: 0, days: 30, priceRub: 0, device_limit_count: 1 };
  }
  return {
    title: row.title,
    total_gb: row.total_gb,
    days: row.days,
    priceRub: row.price_rub,
    device_limit_count: Math.max(1, Math.min(50, Math.floor(Number(row.device_limit_count) || 1))),
  };
}

export function getTopUpPlanRuntimeMeta(planId: PaymentPlanId): TopUpPlanRuntimeMeta {
  const row = getSubscriptionShop().topup_plans.find((p) => p.id === planId);
  if (!row) {
    return { title: "Докупка", add_gb: 0, priceRub: 0 };
  }
  return {
    title: row.title,
    add_gb: row.add_gb,
    priceRub: row.price_rub,
  };
}

export function planSummary(meta: Pick<PlanRuntimeMeta, "total_gb" | "days">): string {
  const gb = meta.total_gb > 0 ? `${meta.total_gb} ГБ` : "безлимит";
  return `${gb} / ${meta.days} дн.`;
}

export function topupSummary(meta: Pick<TopUpPlanRuntimeMeta, "add_gb">): string {
  return `+${meta.add_gb} ГБ`;
}

export function expiryDateText(expiryMs: number): string {
  if (!expiryMs) return "без срока";
  return new Date(expiryMs).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" });
}

/** Общее ядро активации подтверждённой оплаты (админ-чек или Telegram Stars).
 *  opts.callbackQueryId — answerCallbackQuery для админ-кнопки; без него тихо.
 *  opts.adminMessage — сообщение админа с кнопками для финализации. */
export async function applyConfirmedPaymentSession(
  sess: PaymentSessionRow,
  sessionId: string,
  opts?: {
    callbackQueryId?: string;
    adminMessage?: AdminPaymentReceiptMessage;
    formingMessageId?: number;
  },
): Promise<void> {
  const cbId = opts?.callbackQueryId;
  const answerCb = (_a: unknown, b?: { text?: string; show_alert?: boolean }) =>
    cbId ? answerCallbackQuery(cbId, b) : Promise.resolve();

  const isTopUp = sess.kind === "topup";
  const isTest = sess.kind === "test";
  const isWhiteLists = sess.kind === "white_lists";
  const isDeviceSlot = sess.kind === "device_slot";
  const isCombo = sess.kind === "combo";
  const isBulk =
    sess.kind === "bulk_subscription_renewal" ||
    (Array.isArray(sess.target_user_ids) && sess.target_user_ids.length > 0);

  // Статус формирования для клиента (при долгом начислении / пуше серверов)
  let activeFormingMessageId: number | undefined = opts?.formingMessageId;
  if (!activeFormingMessageId && sess.tg_chat_id) {
    try {
      activeFormingMessageId = await sendTelegramHtml(
        sess.tg_chat_id,
        isBulk
          ? "⏳ <b>Оплата получена!</b>\nПродлеваем все ваши подписки, пожалуйста, подождите..."
          : "⏳ <b>Оплата получена!</b>\nФормируем вашу подписку, пожалуйста, подождите...",
      );
    } catch {
      // silent
    }
  }

  const cleanupFormingMessage = async (chatId?: number) => {
    const target = chatId ?? sess.tg_chat_id;
    if (activeFormingMessageId && target) {
      await deleteTelegramMessage(target, activeFormingMessageId).catch(() => undefined);
      activeFormingMessageId = undefined;
    }
  };

  if (sess.is_gift && sess.kind === "subscription") {
    const {
      activateGiftAfterPayment,
      giftReadyBuyerTelegramHtml,
      giftReadyShareUrl,
    } = await import("../giftSubscriptionService.js");
    const giftPromoUsage = findPromoCodeUsageBySessionId(sessionId);
    const giftBonusGb = Math.max(0, Math.floor(Number(giftPromoUsage?.bonus_gb) || 0));
    const giftBonusDays = Math.max(0, Math.floor(Number(giftPromoUsage?.bonus_days) || 0));
    const gift = activateGiftAfterPayment(sessionId, {
      bonusGb: giftBonusGb,
      bonusDays: giftBonusDays,
    });
    if (!gift) {
      await answerCb(null, {
        text: "Подарок не найден для этой оплаты.",
        show_alert: true,
      });
      await cleanupFormingMessage();
      archiveAndDeletePaymentSession(sessionId, "cancelled");
      return;
    }
    if ((sess.roulette_discount_percent ?? 0) > 0) {
      consumeRoulettePurchaseDiscount(sess.tg_user_id, sess.roulette_discount_spin_id);
    }
    markPromoCodeUsageAppliedBySessionId(sessionId);
    if (giftPromoUsage?.promo_id) {
      const promo = getPromoCodeById(giftPromoUsage.promo_id);
      if (promo && isOneTimePromoCode(promo)) {
        cancelPendingSessionsForPromoUser(promo.id, sess.tg_user_id, sessionId);
      }
    }
    const notifyChatId = sess.tg_chat_id;
    const clientBody = giftReadyBuyerTelegramHtml(gift);
    logPaymentBotMessage(notifyChatId, clientBody);
    let clientNotified = false;
    try {
      const shareUrl = giftReadyShareUrl(gift);
      await cleanupFormingMessage(notifyChatId);
      await sendTelegramHtml(
        notifyChatId,
        clientBody,
        shareUrl
          ? {
              inline_keyboard: [
                [{ text: "Отправить другу", url: shareUrl }],
                ...backHomeRow().inline_keyboard,
              ],
            }
          : backHomeRow(),
      );
      clientNotified = true;
    } catch (e) {
      console.error("[telegram] gift buyer notify failed:", e);
    }
    appendShopActivity({
      kind: "subscription",
      user_id: 0,
      user_name: `Подарок · ${clientDisplayNameFromSession(sess)}`,
      plan_id: sess.plan_id,
      plan_title: `🎁 ${gift.plan_title}`,
      total_gb: gift.total_gb,
      days: gift.days,
      duration_months: gift.duration_months,
    });
    await answerCb(null, {
      text: clientNotified ? "Подарок подтверждён, ссылка отправлена покупателю." : "Подарок готов, но уведомление не доставлено.",
      show_alert: true,
    });
    archiveAndDeletePaymentSession(sessionId, "confirmed");
    await finalizeAdminPaymentReceipt(
      opts?.adminMessage,
      "confirmed",
      clientNotified ? undefined : "подарок готов, уведомление покупателю не доставлено",
    );
    return;
  }
  if (isCombo) {
    const result = await activateComboPaymentSession(sess);
    if (!result.ok) {
      await answerCb(null, {
        text: result.error ?? "Не удалось применить комбо",
        show_alert: true,
      });
      await cleanupFormingMessage();
      archiveAndDeletePaymentSession(sessionId, "cancelled");
      return;
    }
    const primary = result.primary;
    if (!primary) {
      await answerCb(null, { text: "Подписка не найдена.", show_alert: true });
      await cleanupFormingMessage();
      archiveAndDeletePaymentSession(sessionId, "cancelled");
      return;
    }
    const offer = getComboOffer(String(sess.combo_offer_id ?? "").trim());
    const subMeta = getPlanRuntimeMeta(sess.plan_id);
    const trafficNote = subMeta.total_gb > 0 ? `${subMeta.total_gb} ГБ/мес` : "безлимит по трафику";
    const subUrl = publicSubscriptionUrl(primary.sub_token);
    const subCode = escUrlForCode(subUrl);
    const addonBlock =
      result.addonLines && result.addonLines.length > 0
        ? `\n\n<b>Также подключено:</b>\n${result.addonLines.map((l) => `• ${escHtml(l)}`).join("\n")}`
        : "";
    const refreshHint =
      result.addonLines && result.addonLines.length > 0
        ? `Обновите подписку в приложении (🔄), чтобы применились: ${result.addonLines.join(", ")}.`
        : "Обновите подписку в приложении (🔄).";
    const body = result.autoCreated
      ? `<b>✅ Комбо-подписка активирована!</b>\n\n` +
        `${escHtml(offer?.title ?? "Комбо")}\n` +
        `Тариф: ${escHtml(planSummary(subMeta))}\n` +
        `Лимит трафика: <b>${escHtml(trafficNote)}</b>\n` +
        `Срок: <b>${subMeta.days}</b> суток.${addonBlock}\n\n` +
        `<b>Ссылка на подписку:</b>\n\n<code>${subCode}</code>\n\n` +
        `${refreshHint}`
      : `<b>✅ Комбо-оплата подтверждена!</b>\n\n` +
        `${escHtml(offer?.title ?? "Комбо")}\n` +
        `Подписка: «${escHtml(subscriptionPublicName(primary))}»\n` +
        `Тариф: ${escHtml(planSummary(subMeta))}\n` +
        `Срок: до <b>${escHtml(expiryDateText(primary.expiry_time))}</b>.${addonBlock}\n\n` +
        `${refreshHint}`;
    if (result.addonLines?.includes("Белые списки")) {
      try {
        await sendWhitelistInstructionToChat(sess.tg_chat_id);
      } catch (e) {
        console.error("[telegram] combo whitelist instruction:", e);
      }
    }
    await answerCb(null, {
      text: adminPaymentConfirmFeedback({
        kind: "combo",
        autoCreated: Boolean(result.autoCreated),
        isTopUp: false,
        isTest: false,
        sentWithSubscriptionLink: Boolean(result.autoCreated),
      }),
      show_alert: true,
    });
    logPaymentBotMessage(sess.tg_chat_id, body);
    archiveAndDeletePaymentSession(sessionId, "confirmed");
    await finalizeAdminPaymentReceipt(opts?.adminMessage, "confirmed");
    await cleanupFormingMessage(sess.tg_chat_id);
    await sendTelegramHtml(
      sess.tg_chat_id,
      body,
      result.autoCreated ? subscriptionActionsKeyboard(subUrl, backHomeRow().inline_keyboard, { includeCopy: true }) : backHomeRow(),
    );
    const perPurchase = Math.max(0, Math.floor(getGameTicketsPerPurchase() || 0));
    const activeGame = getWebAppActiveGame();
    if (activeGame !== "none" && perPurchase > 0) {
      const grantedPool = grantDropperTicketsForPurchaseChat(sess.tg_chat_id, perPurchase, primary.id);
      if (grantedPool > 0) {
        try {
          await notifyDropperTicketsAfterPurchase(sess.tg_chat_id, perPurchase);
        } catch {
          // silent
        }
      }
    }
    return;
  }
  if (isDeviceSlot) {
    const target = sess.target_user_id ? getUser(sess.target_user_id) : undefined;
    if (!target) {
      await answerCb(null, { text: "Подписка не найдена.", show_alert: true });
      await cleanupFormingMessage();
      archiveAndDeletePaymentSession(sessionId, "cancelled");
      return;
    }
    const purchase = findDeviceSlotPurchaseByPaymentId(sessionId);
    activateDeviceSlotPurchaseForUser(target.id, purchase?.slots_count ?? 1, sessionId);
    if (purchase) {
      updateDeviceSlotPurchase(purchase.id, {
        status: "paid",
        activated_at: new Date().toISOString(),
      });
    }
    const fresh = getUser(target.id) ?? target;
    const used = activeDeviceSlots(fresh.device_slots ?? []).length;
    const limit = userDeviceTotalLimit(fresh, deviceLimitCalcSettingsForUser(fresh));
    appendShopActivity({
      kind: "device_slot",
      user_id: fresh.id,
      user_name: fresh.name,
      plan_id: 1,
      plan_title: "Доп. место для устройства",
    });
    await answerCb(null, {
      text: adminPaymentConfirmFeedback({
        kind: "device_slot",
        autoCreated: false,
        isTopUp: false,
        isTest: false,
        sentWithSubscriptionLink: false,
      }),
      show_alert: true,
    });
    const deviceBody =
      `<b>✅ Дополнительное устройство подключено</b>\n\n` +
      `Вы купили ещё 1 место для подписки «${escHtml(subscriptionPublicName(fresh))}».\n\n` +
      `Теперь доступно устройств: <b>${used}/${limit}</b>.\n\n` +
      `Чтобы подключить новое устройство, откройте приложение и скопируйте ссылку доступа для нового устройства.`;
    logPaymentBotMessage(sess.tg_chat_id, deviceBody);
    archiveAndDeletePaymentSession(sessionId, "confirmed");
    await finalizeAdminPaymentReceipt(opts?.adminMessage, "confirmed");
    await cleanupFormingMessage(sess.tg_chat_id);
    await sendTelegramHtml(sess.tg_chat_id, deviceBody, backHomeRow());
    return;
  }
  if (isWhiteLists) {
    const target = sess.target_user_id ? getUser(sess.target_user_id) : undefined;
    if (!target) {
      await answerCb(null, { text: "Подписка не найдена.", show_alert: true });
      await cleanupFormingMessage();
      archiveAndDeletePaymentSession(sessionId, "cancelled");
      return;
    }
    const amount = getWhitelistPurchasePriceRub();
    const notifyChatId =
      Math.floor(Number(String(target.tg_id ?? "").trim())) || sess.tg_chat_id || sess.tg_user_id;
    const result = await activateWhitelistPurchaseAfterPayment({
      user: target,
      payment_id: sessionId,
      amount,
      tg_chat_id: notifyChatId,
      notify_user: false,
    });
    if (!result.ok) {
      await answerCb(null, {
        text: result.error ?? "Не удалось подключить белые списки",
        show_alert: true,
      });
      await cleanupFormingMessage();
      archiveAndDeletePaymentSession(sessionId, "cancelled");
      return;
    }
    appendShopActivity({
      kind: "white_lists",
      user_id: target.id,
      user_name: target.name,
      plan_id: 1,
      plan_title: "Покупка белых списков",
    });

    const clientBody =
      `✅ <b>Оплата подтверждена — белые списки подключены!</b>\n\n` +
      `Подписка: «${escHtml(subscriptionPublicName(target))}».\n\n` +
      `Дополнительные ключи добавлены в вашу подписку.\n` +
      `Обновите подписку в приложении (🔄), чтобы они появились.`;
    logPaymentBotMessage(notifyChatId, clientBody);
    let clientNotified = false;
    try {
      await cleanupFormingMessage(notifyChatId);
      await sendTelegramHtml(notifyChatId, clientBody, backHomeRow());
      clientNotified = true;
      if (result.purchase?.id) {
        markWhitelistPurchaseInstruction(result.purchase.id, true, null);
      }
    } catch (e) {
      const err = e instanceof Error ? e.message : String(e);
      console.error("[telegram] whitelist client notify failed:", err, "chat=", notifyChatId);
      if (result.purchase?.id) {
        markWhitelistPurchaseInstruction(result.purchase.id, false, err);
      }
    }
    try {
      await sendWhitelistInstructionToChat(notifyChatId);
    } catch (e) {
      console.error(
        "[telegram] whitelist instruction after confirm:",
        e instanceof Error ? e.message : e,
      );
    }

    await answerCb(null, {
      text: clientNotified
        ? adminPaymentConfirmFeedback({
            kind: "white_lists",
            autoCreated: false,
            isTopUp: false,
            isTest: false,
            sentWithSubscriptionLink: false,
          })
        : "Белые списки подключены, но сообщение клиенту не доставлено.",
      show_alert: true,
    });
    archiveAndDeletePaymentSession(sessionId, "confirmed");
    await finalizeAdminPaymentReceipt(
      opts?.adminMessage,
      "confirmed",
      clientNotified ? undefined : "подключено, уведомление клиенту не доставлено",
    );
    return;
  }
  const subMeta = isTest ? getTestPlanRuntimeMeta() : getPlanRuntimeMeta(sess.plan_id);
  const topupMeta = getTopUpPlanRuntimeMeta(sess.plan_id);
  let linked = findUsersByTelegramChatId(sess.tg_chat_id);
  if (isTest) {
    if (!isTestSubscriptionEligible(sess.tg_user_id)) {
      await answerCb(null, {
        text: "Тестовая подписка недоступна для этого пользователя.",
        show_alert: true,
      });
      await cleanupFormingMessage();
      archiveAndDeletePaymentSession(sessionId, "cancelled");
      return;
    }
    if (!tryClaimTestSubscriptionSlot(sess.tg_user_id)) {
      await answerCb(null, {
        text: "Тестовая подписка недоступна для этого пользователя.",
        show_alert: true,
      });
      await cleanupFormingMessage();
      archiveAndDeletePaymentSession(sessionId, "cancelled");
      return;
    }
  }
  let autoCreated = false;
  let autoCreatedUser: UserRow | undefined;
  const durationMonths = sess.duration_months && [1, 3, 6, 12].includes(sess.duration_months) ? sess.duration_months : 1;
  const effectiveDays = isTest ? subMeta.days : (durationMonths === 12 ? Math.max(365, subMeta.days * 12) : subMeta.days * durationMonths);
  const effectiveTotalGb = isTest || subMeta.total_gb <= 0 ? subMeta.total_gb : subMeta.total_gb * durationMonths;

  if (!isTopUp && (linked.length === 0 || String(sess.new_subscription_name ?? "").trim() || isTest)) {
    const tgKey = String(sess.tg_chat_id).trim();
    const expiryMs = snapExpiryTimeToNoonLocal(Date.now() + effectiveDays * DAY_MS);
    const existingNames = linked.map((u) => u.name);
    const fallbackName = generateSubscriptionName({
      tariff: subMeta.title,
      existingNames,
    });
    const displayName = isTest
      ? generateSubscriptionName({ tariff: "Тестовый", existingNames })
      : String(sess.new_subscription_name ?? "").trim() || fallbackName;
    try {
      autoCreatedUser = createUser({
        name: displayName,
        email: `${sess.tg_chat_id}@tg.vpn`,
        tg_id: tgKey,
        total_gb: effectiveTotalGb,
        expiry_time: expiryMs,
        enable: 1,
        is_test_subscription: isTest ? 1 : 0,
        device_limit_count: Math.max(
          1,
          Math.min(50, Math.floor(Number(subMeta.device_limit_count) || 1)),
        ),
        comment: isTest
          ? `Тестовая подписка: ${planSummary(subMeta)}`
          : durationMonths > 1
            ? `Оплата в боте, тариф #${sess.plan_id} (${durationMonths} мес.): ${planSummary(subMeta)}`
            : `Оплата в боте, тариф #${sess.plan_id}: ${planSummary(subMeta)}`,
      });
      autoCreated = true;
      linked = autoCreatedUser ? [autoCreatedUser] : findUsersByTelegramChatId(sess.tg_chat_id);
    } catch (e) {
      console.error("[telegram] createUser after payment:", e);
      if (isTest) releaseTestSubscriptionSlot(sess.tg_user_id);
      await answerCb(null, {
        text: e instanceof Error ? e.message : "Не удалось создать клиента",
        show_alert: true,
      });
      await cleanupFormingMessage();
      archiveAndDeletePaymentSession(sessionId, "cancelled");
      return;
    }
  }
  if (isTopUp && linked.length === 0) {
    await answerCb(null, {
      text: "Нет привязанной подписки для начисления.",
      show_alert: true,
    });
    await cleanupFormingMessage();
    archiveAndDeletePaymentSession(sessionId, "cancelled");
    return;
  }
  const explicitTarget = sess.target_user_id ? linked.find((u) => u.id === sess.target_user_id) : undefined;
  if (!isBulk && sess.target_user_id && !explicitTarget && linked.length > 0) {
    await answerCb(null, {
      text: "Выбранная подписка не найдена или уже отвязана.",
      show_alert: true,
    });
    await cleanupFormingMessage();
    archiveAndDeletePaymentSession(sessionId, "cancelled");
    return;
  }
  let targets: UserRow[];
  if (isBulk) {
    const targetIds =
      sess.target_user_ids && sess.target_user_ids.length > 0
        ? sess.target_user_ids
        : linked.map((u) => u.id);
    const matched = linked.filter((u) => targetIds.includes(u.id));
    targets =
      matched.length > 0
        ? matched
        : targetIds.map((id) => getUser(id)).filter((u): u is UserRow => u != null);
    if (targets.length === 0) {
      await answerCb(null, {
        text: "Подписки для продления не найдены.",
        show_alert: true,
      });
      await cleanupFormingMessage();
      archiveAndDeletePaymentSession(sessionId, "cancelled");
      return;
    }
  } else {
    targets = isTopUp
      ? explicitTarget
        ? [explicitTarget]
        : linked
      : explicitTarget
        ? [explicitTarget]
        : autoCreatedUser
          ? [autoCreatedUser]
          : linked;
  }

  if (!isTopUp && sess.referral_inviter_user_id && (sess.referral_discount_percent ?? 0) > 0 && !isTest) {
    try {
      const offer = await offerReferralRewardToInviter({
        inviter_user_id: sess.referral_inviter_user_id,
        invitee_tg_user_id: sess.tg_user_id,
        invitee_name: clientDisplayNameFromSession(sess),
        source_label: "Авто: реферальная награда (дни)",
      });
      if (offer.ok) consumeReferralInviteByTgUser(sess.tg_user_id);
    } catch {
      // silent — invite не сжигаем при ошибке offer
    }
  }

  if (!isTest && (sess.roulette_discount_percent ?? 0) > 0) {
    consumeRoulettePurchaseDiscount(sess.tg_user_id, sess.roulette_discount_spin_id);
  }

  if (isTest && autoCreated) {
    if (autoCreatedUser) addUserToTestSubscriptionSegment(autoCreatedUser.id);
  }

  const hadAnyNewOrReactivated = autoCreated || targets.some((row) => !userAllowedOnServers(row));
  const affected: UserRow[] = [];
  const skippedUnlimited: UserRow[] = [];
  if (isTopUp) {
    for (const row of targets) {
      if (row.total_gb <= 0) {
        skippedUnlimited.push(row);
        continue;
      }
      const next = updateUserRow(row.id, { total_gb: row.total_gb + topupMeta.add_gb });
      if (next) affected.push(next);
    }
  } else if (!autoCreated) {
    const unsetExpiryAlerts: { userId: number; name: string; days: number }[] = [];
    const baselineSnapshot = targets.length > 0 ? await fetchTrafficBaselineSnapshot() : undefined;
    for (const row of targets) {
      const { expiry: newExpiry, startedFromUnset } = paidExtendExpiryMs(row.expiry_time, effectiveDays);
      if (startedFromUnset) {
        unsetExpiryAlerts.push({
          userId: row.id,
          name: subscriptionPublicName(row),
          days: effectiveDays,
        });
        console.warn(
          `[telegram] payment confirm: user #${row.id} had expiry_time<=0; paid ${effectiveDays}d counted from now (session=${sessionId})`,
        );
      }
      const patch: {
        total_gb: number;
        expiry_time: number;
        enable: number;
        device_limit_count: number;
        comment?: string;
      } = {
        total_gb: effectiveTotalGb,
        expiry_time: newExpiry,
        enable: 1,
        device_limit_count: Math.max(
          1,
          Math.min(50, Math.floor(Number(subMeta.device_limit_count) || 1)),
        ),
      };
      if (
        !isTest &&
        (row.is_test_subscription === 1 || /^Тестовая подписка:/i.test(String(row.comment ?? "").trim()))
      ) {
        patch.comment = durationMonths > 1
          ? `Оплата в боте, тариф #${sess.plan_id} (${durationMonths} мес.): ${planSummary(subMeta)}`
          : `Оплата в боте, тариф #${sess.plan_id}: ${planSummary(subMeta)}`;
      }
      const patched = updateUserRow(row.id, patch);
      if (!patched) continue;
      try {
        const next = baselineSnapshot
          ? applyUserTrafficUsedBytesWithSnapshot(patched, 0, baselineSnapshot)
          : patched;
        if (next) affected.push(next);
      } catch (e) {
        console.error("[telegram] reset traffic after payment confirm:", e);
        affected.push(patched);
      }
    }
    if (unsetExpiryAlerts.length > 0) {
      const alertBody =
        `<b>⚠️ Оплата при нулевом сроке</b>\n` +
        `Сессия <code>${escHtml(sessionId)}</code>: у подписки не был задан срок (expiry=0). ` +
        `Клиент оплатил <b>${effectiveDays}</b> дн. — срок отсчитан от сейчас.\n` +
        unsetExpiryAlerts
          .map((a) => `• #${a.userId} ${escHtml(a.name)}`)
          .join("\n");
      for (const adminId of getTelegramPaymentNotifyChatIds()) {
        try {
          await sendTelegramHtml(adminId, alertBody);
        } catch (e) {
          console.error("[telegram] notify admin unset-expiry:", e);
        }
      }
    }
  } else if (autoCreatedUser) {
    affected.push(autoCreatedUser);
  }

  // Явно помечаем reserved→applied до архивации сессии (дублируется в archiveAndDelete на confirmed).
  markPromoCodeUsageAppliedBySessionId(sessionId);
  const promoUsage = findPromoCodeUsageBySessionId(sessionId);
  if (promoUsage?.promo_id) {
    const promo = getPromoCodeById(promoUsage.promo_id);
    if (promo && isOneTimePromoCode(promo)) {
      cancelPendingSessionsForPromoUser(promo.id, sess.tg_user_id, sessionId);
    }
  }
  const promoBonusGb = Math.max(0, Math.floor(Number(promoUsage?.bonus_gb) || 0));
  const promoBonusDays = Math.max(0, Math.floor(Number(promoUsage?.bonus_days) || 0));
  if ((promoBonusGb > 0 || promoBonusDays > 0) && affected.length > 0) {
    const gifted: UserRow[] = [];
    for (const row of affected) {
      const next = applyPromoBonusesToUser(row.id, promoBonusGb, promoBonusDays);
      if (next) gifted.push(next);
    }
    if (gifted.length > 0) {
      affected.splice(0, affected.length, ...gifted);
    }
  }

  if (!isTopUp && !isTest && affected.length > 0) {
    clearTestSubscriptionFlags(affected.map((u) => u.id));
  }

  for (const row of affected) {
    if (isTopUp) {
      appendShopActivity({
        kind: "topup",
        user_id: row.id,
        user_name: row.name,
        plan_id: sess.plan_id,
        plan_title: topupMeta.title,
        add_gb: topupMeta.add_gb,
      });
    } else if (isTest) {
      appendShopActivity({
        kind: "test",
        user_id: row.id,
        user_name: row.name,
        plan_id: sess.plan_id,
        plan_title: subMeta.title,
        total_gb: subMeta.total_gb,
        days: subMeta.days,
      });
    } else {
      appendShopActivity({
        kind: "subscription",
        user_id: row.id,
        user_name: row.name,
        plan_id: sess.plan_id,
        plan_title: durationMonths > 1 ? `${subMeta.title} (${durationMonths} мес.)` : subMeta.title,
        total_gb: effectiveTotalGb,
        days: effectiveDays,
        duration_months: durationMonths,
      });
    }
  }

  const confirmFeedback = adminPaymentConfirmFeedback({
    kind: sess.kind,
    autoCreated,
    isTopUp,
    isTest,
    sentWithSubscriptionLink: autoCreated && !isTopUp,
  });
  await answerCb(null, {
    text: confirmFeedback,
    show_alert: true,
  });
  // Сразу убираем кнопки и пишем статус — до долгого push на серверы.
  await finalizeAdminPaymentReceipt(opts?.adminMessage, "confirmed", confirmFeedback);
  if (hadAnyNewOrReactivated) {
    try {
      await pushClientListToAllDeployedServers(undefined, { awaitSecondary: false });
    } catch (e) {
      console.error("[telegram] push after payment confirm:", e);
    }
  } else {
    void pushClientListToAllDeployedServers(undefined, { awaitSecondary: false }).catch((e) => {
      console.error("[telegram] push after payment confirm:", e);
    });
  }
  const trafficNote = subMeta.total_gb > 0 ? `${subMeta.total_gb} ГБ/мес` : "безлимит по трафику";
  const promoGiftNote =
    promoBonusGb > 0 || promoBonusDays > 0
      ? `\n<b>Бонус промокода:</b> ${[
          promoBonusGb > 0 ? `+${promoBonusGb} ГБ` : "",
          promoBonusDays > 0 ? `+${promoBonusDays} дн.` : "",
        ]
          .filter(Boolean)
          .join(" · ")}\n`
      : "";
  const primary = affected[0] ?? linked[0];
  if (!primary) {
    console.error("[telegram] payment confirm: no primary user after apply, session=", sessionId);
    archiveAndDeletePaymentSession(sessionId, "confirmed");
    await cleanupFormingMessage();
    return;
  }
  const subUrl = publicSubscriptionUrl(primary.sub_token);
  const subCode = escUrlForCode(subUrl);
  const affectedList =
    affected.length > 0
      ? affected.map((u) => `• ${escHtml(subscriptionPublicName(u))} — до <b>${escHtml(expiryDateText(u.expiry_time))}</b>`).join("\n")
      : "";
  const topupList =
    affected.length > 0
      ? affected
          .map((u) => `• ${escHtml(subscriptionPublicName(u))} — новый лимит <b>${u.total_gb > 0 ? `${u.total_gb} ГБ` : "∞"}</b>`)
          .join("\n")
      : "";
  const skippedUnlimitedText =
    skippedUnlimited.length > 0
      ? `\n\nНе изменены (безлимит): ${skippedUnlimited.map((u) => subscriptionPublicName(u)).join(", ")}.`
      : "";
  const body = isTopUp
    ? `<b>Оплата подтверждена.</b>\n\n` +
      `Начислено: <b>+${topupMeta.add_gb} ГБ</b>\n` +
      `Пакет: ${escHtml(topupSummary(topupMeta))}\n` +
      promoGiftNote +
      `\n` +
      (topupList ? `<b>Подписки, к которым применена докупка:</b>\n${topupList}` : "Начисление не применено.") +
      `${skippedUnlimitedText}\n\n` +
      `Актуальные данные — в разделе «Статистика по подписке».`
    : autoCreated && isTest
    ? `<b>Тестовая подписка активирована.</b>\n\n` +
      `Тариф: ${escHtml(subMeta.title)} — ${escHtml(planSummary(subMeta))}\n` +
      `Лимит трафика: <b>${escHtml(trafficNote)}</b>\n` +
      `Срок: <b>${subMeta.days}</b> суток с момента активации (до полудня дня окончания).\n\n` +
      `<b>Ссылка на подписку (добавьте в клиент):</b>\n\n<code>${subCode}</code>\n\n` +
      `Позже её можно скопировать в меню «Подписка». Статистика — в «Статистика по подписке».`
    : autoCreated
    ? `<b>Оплата подтверждена — доступ открыт.</b>\n\n` +
      `Тариф: ${escHtml(planSummary(subMeta))}${durationMonths > 1 ? ` (${durationMonths} мес.)` : ""}\n` +
      `Лимит трафика: <b>${escHtml(trafficNote)}</b>\n` +
      `Срок: <b>${effectiveDays}</b> суток с момента активации (до полудня дня окончания).\n` +
      promoGiftNote +
      `\n` +
      `<b>Ссылка на подписку (добавьте в клиент):</b>\n\n<code>${subCode}</code>\n\n` +
      `Позже её можно скопировать в меню «Подписка». Статистика — в «Статистика по подписке».`
    : isBulk
    ? `<b>✅ Все ваши подписки успешно продлены!</b>\n\n` +
      `Тариф: ${escHtml(planSummary(subMeta))}${durationMonths > 1 ? ` (${durationMonths} мес.)` : ""}\n` +
      `Лимит трафика: <b>${escHtml(trafficNote)}</b>\n` +
      (subMeta.total_gb > 0 ? `Использованный трафик <b>обнулён</b>.\n` : "") +
      `Срок: <b>+${effectiveDays}</b> суток к каждой подписке.\n` +
      promoGiftNote +
      (affectedList ? `\n<b>Обновлённые подписки (${affected.length} шт.):</b>\n${affectedList}\n\n` : "\n") +
      `Актуальные дата и трафик — в разделе «Статистика по подписке».`
    : `<b>Оплата подтверждена.</b>\n\n` +
      `Тариф: ${escHtml(planSummary(subMeta))}${durationMonths > 1 ? ` (${durationMonths} мес.)` : ""}\n` +
      `Лимит трафика: <b>${escHtml(trafficNote)}</b>\n` +
      (subMeta.total_gb > 0 ? `Использованный трафик <b>обнулён</b>.\n` : "") +
      `Срок: <b>${effectiveDays}</b> суток с момента активации (до полудня дня окончания).\n` +
      promoGiftNote +
      (affectedList ? `\n<b>Обновлённые подписки:</b>\n${affectedList}\n` : "") +
      `Актуальные дата и трафик — в разделе «Статистика по подписке».`;
  logPaymentBotMessage(sess.tg_chat_id, body);
  archiveAndDeletePaymentSession(sessionId, "confirmed");
  await cleanupFormingMessage(sess.tg_chat_id);
  await sendTelegramHtml(
    sess.tg_chat_id,
    body,
    autoCreated ? subscriptionActionsKeyboard(subUrl, backHomeRow().inline_keyboard, { includeCopy: true }) : backHomeRow(),
  );

  const perPurchase = Math.max(0, Math.floor(getGameTicketsPerPurchase() || 0));
  const activeGame = getWebAppActiveGame();
  if (activeGame !== "none" && perPurchase > 0 && !isTest) {
    const grantTarget =
      sess.target_user_id && sess.target_user_id > 0
        ? sess.target_user_id
        : autoCreatedUser?.id ?? (linked.length === 1 ? linked[0]?.id : affected[0]?.id);
    const grantedPool = grantDropperTicketsForPurchaseChat(sess.tg_chat_id, perPurchase, grantTarget);
    if (grantedPool > 0) {
      try {
        await notifyDropperTicketsAfterPurchase(sess.tg_chat_id, perPurchase);
      } catch (e) {
        console.error("[telegram] dropper tickets notify:", e);
      }
    }
  }

  const targetUser =
    sess.target_user_id != null && sess.target_user_id > 0 ? getUser(sess.target_user_id) : findUsersByTelegramChatId(sess.tg_chat_id)[0];
  const rec = targetUser
    ? { user_id: targetUser.id, user_name: targetUser.name }
    : recipientFromChatId(sess.tg_chat_id);
  if (rec) {
    logCommunicationMessage({
      automatic: true,
      source_label: "Авто: оплата подтверждена",
      text: stripHtmlPreview(body),
      has_photo: false,
      recipients: [rec],
      sent: 1,
      attempted: 1,
      failed: 0,
    });
  }

  if (!isWhiteLists && !isDeviceSlot) {
    const shop = getSubscriptionShop();
    let amountRub = 0;
    if (isTopUp) {
      amountRub = shop.topup_plans.find((p) => p.id === sess.plan_id)?.price_rub ?? 0;
    } else {
      amountRub = shop.plans.find((p) => p.id === sess.plan_id)?.price_rub ?? 0;
    }
    triggerOnPaymentSuccess({
      tg_chat_id: sess.tg_chat_id,
      tg_user_id: sess.tg_user_id,
      user_id: primary?.id,
      is_renewal: !autoCreated && !isTopUp && !isTest,
      expiry_ms: primary?.expiry_time,
      amount_rub: amountRub,
    });
  }
}


function clientDisplayNameFromSession(sess: PaymentSessionRow): string {
  return defaultSubscriptionClientName({
    tg_username: sess.tg_username,
    tg_first_name: sess.tg_first_name,
  });
}
