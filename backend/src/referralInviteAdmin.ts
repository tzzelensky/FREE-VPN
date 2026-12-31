import {
  consumeReferralInviteByTgUser,
  deleteReferralInviteByTgUser,
  getReferralInviteByTgUser,
  getUser,
  listAllReferralRewards,
} from "./db.js";
import { offerReferralRewardToInviter } from "./referralRewardOffer.js";

export async function confirmReferralInvitePurchase(tgUserId: number): Promise<
  | { ok: true; telegram_sent: boolean; reward_id: string }
  | { ok: false; error: string }
> {
  const invite = getReferralInviteByTgUser(tgUserId);
  if (!invite) return { ok: false, error: "invite_not_found" };

  const inviter = getUser(invite.inviter_user_id);
  if (!inviter) return { ok: false, error: "inviter_not_found" };

  const alreadyClaimed = listAllReferralRewards().some(
    (r) =>
      r.invitee_tg_user_id === invite.tg_user_id &&
      r.inviter_user_id === invite.inviter_user_id &&
      r.status === "claimed",
  );
  if (alreadyClaimed) return { ok: false, error: "reward_already_claimed" };

  const result = await offerReferralRewardToInviter({
    inviter_user_id: invite.inviter_user_id,
    invitee_tg_user_id: invite.tg_user_id,
    invitee_name: `Telegram ${invite.tg_user_id}`,
    source_label: "Админ: подтверждение реферала",
  });

  if (!result.ok) return { ok: false, error: result.error };

  consumeReferralInviteByTgUser(invite.tg_user_id);
  return { ok: true, telegram_sent: result.telegram_sent, reward_id: result.reward.id };
}

export function rejectReferralInvite(tgUserId: number): { ok: true } | { ok: false; error: string } {
  const invite = getReferralInviteByTgUser(tgUserId);
  if (!invite) return { ok: false, error: "invite_not_found" };
  const removed = deleteReferralInviteByTgUser(tgUserId);
  if (!removed) return { ok: false, error: "invite_not_found" };
  return { ok: true };
}
