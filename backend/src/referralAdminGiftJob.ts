import { appendReferralAdminGift, extendExpiryMs, getUser, updateUserRow, type UserRow } from "./db.js";
import { logCommunicationMessage, stripHtmlPreview } from "./communicationLog.js";
import { adminGiftTelegramHtml } from "./referralRewardOffer.js";
import { sendTelegramHtml } from "./telegram/api.js";
import { pushClientListToAllDeployedServers } from "./userSync.js";

const INFLIGHT_MS = 8000;
const inflightByUser = new Map<number, number>();

export type AdminGiftJobInput = {
  user_id: number;
  kind: "gb" | "days";
  amount: number;
  admin_comment?: string;
};

export function tryBeginAdminGiftJob(userId: number): boolean {
  const id = Math.floor(userId);
  if (id <= 0) return false;
  const now = Date.now();
  const prev = inflightByUser.get(id) ?? 0;
  if (now - prev < INFLIGHT_MS) return false;
  inflightByUser.set(id, now);
  return true;
}

function endAdminGiftJob(userId: number): void {
  inflightByUser.delete(Math.floor(userId));
}

function applyAdminGift(user: UserRow, kind: "gb" | "days", amount: number): boolean {
  if (kind === "gb") {
    if (user.total_gb <= 0) return false;
    updateUserRow(user.id, { total_gb: user.total_gb + amount });
    return true;
  }
  updateUserRow(user.id, { expiry_time: extendExpiryMs(user.expiry_time, amount) });
  return true;
}

export function runAdminGiftJob(input: AdminGiftJobInput): void {
  runAdminGiftJobs([input]);
}

export function runAdminGiftJobs(inputs: AdminGiftJobInput[]): void {
  if (inputs.length === 0) return;
  void (async () => {
    const jobs = inputs.map((x) => ({
      userId: Math.floor(x.user_id),
      kind: x.kind,
      amount: Math.max(1, Math.floor(Number(x.amount) || 1)),
      admin_comment: x.admin_comment,
    }));
    try {
      const applied: UserRow[] = [];
      for (const job of jobs) {
        const user = getUser(job.userId);
        if (!user) continue;
        const tgKey = String(user.tg_id ?? "").trim();
        const tgChatId = Number(tgKey);
        if (!tgKey || !Number.isFinite(tgChatId) || tgChatId <= 0) continue;
        if (job.kind === "gb" && user.total_gb <= 0) continue;
        if (!applyAdminGift(user, job.kind, job.amount)) continue;
        applied.push(user);
      }

      if (applied.length > 0) {
        try {
          await pushClientListToAllDeployedServers(undefined, { awaitSecondary: false });
        } catch (e) {
          console.error("[referral] push after admin gift:", e);
        }
      }

      for (const job of jobs) {
        const fresh = getUser(job.userId);
        if (!fresh) continue;
        if (!applied.some((u) => u.id === fresh.id)) continue;

        const tgChatId = Number(String(fresh.tg_id ?? "").trim());
        if (!Number.isFinite(tgChatId) || tgChatId <= 0) continue;

        const giftBody = adminGiftTelegramHtml(fresh, job.kind, job.amount);
        const giftPlain = stripHtmlPreview(giftBody);
        let messageSent = false;
        try {
          await sendTelegramHtml(tgChatId, giftBody);
          messageSent = true;
        } catch (e) {
          console.error("[referral] admin gift notify:", e);
        }

        appendReferralAdminGift({
          user_id: fresh.id,
          user_name: fresh.name,
          kind: job.kind,
          amount: job.amount,
          granted_by: "Администратор",
          admin_comment: job.admin_comment,
          telegram_sent: messageSent,
          telegram_text: giftPlain,
        });

        logCommunicationMessage({
          automatic: true,
          source_label: "Админ: подарок",
          text: giftPlain,
          has_photo: false,
          recipients: [{ user_id: fresh.id, user_name: fresh.name }],
          sent: messageSent ? 1 : 0,
          attempted: 1,
          failed: messageSent ? 0 : 1,
        });
      }
    } finally {
      for (const job of jobs) endAdminGiftJob(job.userId);
    }
  })();
}
