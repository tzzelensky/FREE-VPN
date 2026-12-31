import {
  claimReferralReward,
  createReferralReward,
  findUsersByTelegramChatId,
  getReferralProgram,
  getReferralReward,
  getUser,
  listAllReferralRewards,
  extendExpiryMs,
  updateUserRow,
  userAllowedOnServers,
  type ReferralRewardRow,
  type UserRow,
} from "./db.js";
import { logCommunicationMessage, stripHtmlPreview } from "./communicationLog.js";
import { sendTelegramHtml } from "./telegram/api.js";
import { escHtml, subscriptionPublicName } from "./telegram/format.js";
import { pushClientListToAllDeployedServers } from "./userSync.js";

export function adminGiftTelegramHtml(user: UserRow, kind: "gb" | "days", amount: number): string {
  const userLabel = subscriptionPublicName(user);
  return kind === "gb"
    ? `🎁 <b>Подарок от администратора!</b>\n\nВам начислено <b>+${amount} ГБ</b> на подписку «${escHtml(userLabel)}».`
    : `🎁 <b>Подарок от администратора!</b>\n\nСрок подписки «${escHtml(userLabel)}» продлён на <b>${amount} дн.</b>`;
}

export function adminGiftTelegramPlain(userLabel: string, kind: "gb" | "days", amount: number): string {
  const name = userLabel.trim() || "подписку";
  return kind === "gb"
    ? `🎁 Подарок от администратора!\n\nВам начислено +${amount} ГБ на подписку «${name}».`
    : `🎁 Подарок от администратора!\n\nСрок подписки «${name}» продлён на ${amount} дн.`;
}

export type OfferReferralRewardResult =
  | { ok: true; reward: ReferralRewardRow; telegram_sent: boolean; created: boolean }
  | { ok: false; error: string };

/**
 * Сразу продлевает подписку пригласившего на настроенные дни и шлёт сообщение.
 * Вызывается после оплаты друга и при ручном подтверждении админом.
 */
export async function offerReferralRewardToInviter(input: {
  inviter_user_id: number;
  invitee_tg_user_id: number;
  invitee_name?: string;
  source_label?: string;
}): Promise<OfferReferralRewardResult> {
  const inviter = getUser(input.inviter_user_id);
  if (!inviter) return { ok: false, error: "inviter_not_found" };

  const inviterChatId = Number(String(inviter.tg_id ?? "").trim());
  if (!Number.isFinite(inviterChatId) || inviterChatId <= 0) {
    return { ok: false, error: "inviter_no_tg" };
  }

  const inviteeTg = Math.floor(input.invitee_tg_user_id);
  const cfg = getReferralProgram();

  const existingPending = listAllReferralRewards().find(
    (r) =>
      r.invitee_tg_user_id === inviteeTg &&
      r.inviter_user_id === inviter.id &&
      r.status === "pending",
  );

  let reward = existingPending;
  let created = false;
  if (!reward) {
    const days = Math.max(0, Math.floor(cfg.inviter_reward_days));
    if (days <= 0) return { ok: false, error: "reward_days_disabled" };
    const linked = findUsersByTelegramChatId(inviteeTg);
    const inviteeName =
      String(input.invitee_name ?? "").trim() ||
      (linked[0] ? subscriptionPublicName(linked[0]) : "") ||
      `Telegram ${inviteeTg}`;
    reward = createReferralReward({
      inviter_user_id: inviter.id,
      invitee_tg_user_id: inviteeTg,
      invitee_name: inviteeName,
      reward_gb: 0,
      reward_days: days,
    });
    created = true;
  }

  const credited = await creditReferralDays(reward, input.source_label ?? "Авто: реферальная награда (дни)");
  if (!credited.ok) return credited;
  const fresh = getReferralReward(reward.id) ?? reward;
  return { ok: true, reward: fresh, telegram_sent: credited.telegram_sent, created };
}

/** Продлевает срок и помечает награду выданной. Повторный вызов ничего не начисляет. */
async function creditReferralDays(
  reward: ReferralRewardRow,
  sourceLabel: string,
): Promise<{ ok: true; telegram_sent: boolean } | { ok: false; error: string }> {
  const days = Math.max(0, Math.floor(reward.reward_days));
  if (days <= 0) return { ok: false, error: "reward_days_disabled" };
  const inviter = getUser(reward.inviter_user_id);
  if (!inviter) return { ok: false, error: "inviter_not_found" };
  const claimed = claimReferralReward(reward.id, "days");
  if (!claimed) return { ok: false, error: "reward_already_claimed" };

  const wasAllowed = userAllowedOnServers(inviter);
  updateUserRow(inviter.id, { expiry_time: extendExpiryMs(inviter.expiry_time, days), enable: 1 });
  if (!wasAllowed) {
    void pushClientListToAllDeployedServers(undefined, { awaitSecondary: false }).catch((e) =>
      console.error("[referral] push after reactivate:", e instanceof Error ? e.message : e),
    );
  }

  const inviteeLabel = claimed.invitee_name.trim() || `Telegram ${claimed.invitee_tg_user_id}`;
  const body = `🎉 <b>${escHtml(inviteeLabel)}</b> присоединился по вашей реферальной ссылке.\n\nСрок вашей подписки продлён на <b>${days} дн.</b>`;
  const chatId = Number(String(inviter.tg_id ?? "").trim());
  let sent = false;
  if (Number.isFinite(chatId) && chatId > 0) {
    try {
      await sendTelegramHtml(chatId, body);
      sent = true;
    } catch (e) {
      console.error("[referral] reward notify:", e);
    }
  }
  logCommunicationMessage({
    automatic: true,
    source_label: sourceLabel,
    text: stripHtmlPreview(body),
    has_photo: false,
    recipients: [{ user_id: inviter.id, user_name: inviter.name }],
    sent: sent ? 1 : 0,
    attempted: 1,
    failed: sent ? 0 : 1,
  });
  return { ok: true, telegram_sent: sent };
}

/** Закрывает награды, которые ещё ждут ручного выбора: дни и сообщение, без повторного начисления. */
export async function settlePendingReferralRewards(): Promise<void> {
  const pending = listAllReferralRewards().filter((r) => r.status === "pending");
  for (const reward of pending) {
    const result = await creditReferralDays(reward, "Авто: реферальная награда (дни)");
    if (!result.ok && result.error !== "reward_already_claimed") {
      console.error("[referral] settle pending:", reward.id, result.error);
    }
  }
}
