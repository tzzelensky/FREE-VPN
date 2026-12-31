import { generateSubscriptionName } from "./subscriptionNaming.js";
import { touchUserActivity } from "./triggerMailingsStore.js";
import {
  addUserToTestSubscriptionSegment,
  appendShopActivity,
  createUser,
  findUsersByTelegramChatId,
  getSubscriptionShop,
  releaseTestSubscriptionSlot,
  snapExpiryTimeToNoonLocal,
  tryClaimTestSubscriptionSlot,
  type UserRow,
} from "./db.js";
import { sendTelegramHtml } from "./telegram/api.js";
import { getTelegramAdminIds, getTelegramBotToken } from "./telegram/env.js";
import { escHtml, escUrlForCode } from "./telegram/format.js";
import { publicSubscriptionUrl } from "./telegram/keyboards.js";
import { getTestPlanRuntimeMeta, isTestSubscriptionEligible } from "./testSubscription.js";
import { pushClientListToAllDeployedServers } from "./userSync.js";

const DAY_MS = 86_400_000;


function planSummaryLine(meta: { total_gb: number; days: number }): string {
  const gb = meta.total_gb > 0 ? `${meta.total_gb} ГБ` : "безлимит";
  return `${gb} / ${meta.days} дн.`;
}

async function notifyAdminsHtml(body: string): Promise<void> {
  if (!getTelegramBotToken()) {
    console.warn("[grant-free-test] Telegram bot token не настроен");
    return;
  }
  const ids = getTelegramAdminIds();
  if (ids.length === 0) {
    console.warn("[grant-free-test] Telegram admin IDs не настроены");
    return;
  }
  for (const chatId of ids) {
    try {
      await sendTelegramHtml(chatId, body);
    } catch (e) {
      console.error(
        "[grant-free-test] admin notify failed:",
        e instanceof Error ? e.message : e,
        "chatId=",
        chatId,
      );
    }
  }
}

export type GrantFreeTestResult =
  | { ok: true; user: UserRow; subscription_url: string }
  | { ok: false; error: string; code?: string };

export async function grantFreeTestSubscription(opts: {
  chatId: number;
  tgUserId: number;
  username?: string;
  firstName?: string;
  /** Писать клиенту в Telegram ссылку на подписку (по умолчанию true). */
  notifyClient?: boolean;
}): Promise<GrantFreeTestResult> {
  const shop = getSubscriptionShop();
  if (!shop.test_plan.is_free) {
    return { ok: false, error: "Тестовая подписка не бесплатная.", code: "not_free" };
  }
  if (!isTestSubscriptionEligible(opts.tgUserId)) {
    return { ok: false, error: "Тестовая подписка недоступна.", code: "not_eligible" };
  }
  if (!tryClaimTestSubscriptionSlot(opts.tgUserId)) {
    return { ok: false, error: "Тестовая подписка недоступна.", code: "not_eligible" };
  }

  const meta = getTestPlanRuntimeMeta();
  if (opts.username) {
    touchUserActivity(opts.chatId, opts.username);
  }
  const linked = findUsersByTelegramChatId(opts.chatId);
  const displayName = generateSubscriptionName({
    tariff: meta.title || "Тестовый",
    existingNames: linked.map((u) => u.name),
  });
  const expiryMs = snapExpiryTimeToNoonLocal(Date.now() + meta.days * DAY_MS);

  let user: UserRow;
  try {
    user = createUser({
      name: displayName,
      email: `${opts.chatId}@tg.vpn`,
      tg_id: String(opts.chatId).trim(),
      total_gb: meta.total_gb,
      expiry_time: expiryMs,
      enable: 1,
      is_test_subscription: 1,
      device_limit_count: Math.max(1, Math.min(50, Math.floor(Number(meta.device_limit_count) || 1))),
      comment: `Тестовая подписка: ${planSummaryLine(meta)}`,
    });
  } catch (e) {
    releaseTestSubscriptionSlot(opts.tgUserId);
    return {
      ok: false,
      error: e instanceof Error ? e.message : "Не удалось создать клиента",
      code: "create_failed",
    };
  }

  addUserToTestSubscriptionSegment(user.id);
  appendShopActivity({
    kind: "test",
    user_id: user.id,
    user_name: user.name,
    plan_id: 1,
    plan_title: meta.title,
    total_gb: meta.total_gb,
    days: meta.days,
  });

  try {
    await pushClientListToAllDeployedServers(undefined, { awaitSecondary: false });
  } catch (e) {
    console.error("[grant-free-test] push failed:", e);
  }

  const subscription_url = publicSubscriptionUrl(user.sub_token);

  if (opts.notifyClient !== false) {
    const trafficNote = meta.total_gb > 0 ? `${meta.total_gb} ГБ/мес` : "безлимит по трафику";
    const subCode = escUrlForCode(subscription_url);
    const body =
      `<b>Тестовая подписка активирована.</b>\n\n` +
      `Тариф: ${escHtml(meta.title)} — ${escHtml(planSummaryLine(meta))}\n` +
      `Лимит трафика: <b>${escHtml(trafficNote)}</b>\n` +
      `Срок: <b>${meta.days}</b> суток с момента активации (до полудня дня окончания).\n\n` +
      `<b>Ссылка на подписку (добавьте в клиент):</b>\n\n<code>${subCode}</code>\n\n` +
      `Позже её можно скопировать в меню «Подписка». Статистика — в «Статистика по подписке».`;
    try {
      await sendTelegramHtml(opts.chatId, body);
    } catch (e) {
      console.error("[grant-free-test] client notify failed:", e);
    }
  }

  const who = opts.username
    ? `@${escHtml(String(opts.username).replace(/^@/, ""))}`
    : opts.firstName
      ? escHtml(opts.firstName)
      : `id <code>${opts.tgUserId}</code>`;
  const gbLabel = meta.total_gb > 0 ? `${meta.total_gb} ГБ` : "безлимит";
  const adminBody =
    `<b>Тестовая подписка</b>\n\n` +
    `Пользователь ${who} оформил тестовую подписку на <b>${meta.days}</b> дн. и <b>${escHtml(gbLabel)}</b>.\n` +
    `Клиент: <b>${escHtml(user.name)}</b> (#${user.id}), tg <code>${opts.tgUserId}</code>`;
  void notifyAdminsHtml(adminBody);

  return { ok: true, user, subscription_url };
}
