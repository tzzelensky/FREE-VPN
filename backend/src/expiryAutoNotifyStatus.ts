import { getAutoCommunicationsConfig } from "./autoCommunicationsStore.js";
import { expiryAutoNotifyBootTimestamp } from "./telegram/expiryNotify.js";
import { isSubscriptionExpiryTriggerActive } from "./triggerMailingsService.js";
import { getCampaignById, getTriggerMailingsStore } from "./triggerMailingsStore.js";
import { calendarDaysUntilExpiry, localHmInTz, localYmdInTz, projectTimezone } from "./projectTime.js";
import type { UserRow } from "./db.js";

export type ExpiryAutoNotifyStatus = "sent" | "waiting" | "error";

export type ExpiryAutoNotifyPrecomputed = {
  cfg: ReturnType<typeof getAutoCommunicationsConfig>["expiry"];
  triggerActive: boolean;
  triggerSentUserIds: Set<number>;
  triggerSentChatIds: Set<number>;
  triggerDaysBefore: Set<number>;
  tz: string;
  todayKey: string;
  nowMinutes: number;
  bootTs: number;
};

function computeTriggerExpiryMeta(tz: string, todayKey: string): {
  triggerActive: boolean;
  triggerSentUserIds: Set<number>;
  triggerSentChatIds: Set<number>;
  triggerDaysBefore: Set<number>;
} {
  const triggerActive = isSubscriptionExpiryTriggerActive();
  const triggerSentUserIds = new Set<number>();
  const triggerSentChatIds = new Set<number>();
  const triggerDaysBefore = new Set<number>();
  if (!triggerActive) {
    return { triggerActive, triggerSentUserIds, triggerSentChatIds, triggerDaysBefore };
  }
  const camp = getCampaignById("subscription_expiry");
  for (const s of camp?.steps ?? []) {
    if (s.enabled && s.schedule_kind === "days_before_expiry") {
      triggerDaysBefore.add(Number(s.schedule_value));
    }
  }
  const store = getTriggerMailingsStore();
  for (const l of store.sent_log) {
    if (l.campaign_id !== "subscription_expiry") continue;
    const ms = Date.parse(l.sent_at);
    if (!Number.isFinite(ms) || localYmdInTz(ms, tz) !== todayKey) continue;
    if (l.user_id != null) triggerSentUserIds.add(l.user_id);
    if (l.tg_chat_id) triggerSentChatIds.add(l.tg_chat_id);
  }
  return { triggerActive, triggerSentUserIds, triggerSentChatIds, triggerDaysBefore };
}

export function createExpiryAutoNotifyPrecomputed(now = Date.now()): ExpiryAutoNotifyPrecomputed {
  const cfg = getAutoCommunicationsConfig().expiry;
  const tz = projectTimezone();
  const todayKey = localYmdInTz(now, tz);
  const hm = localHmInTz(now, tz);
  const meta = computeTriggerExpiryMeta(tz, todayKey);
  return {
    cfg,
    ...meta,
    tz,
    todayKey,
    nowMinutes: hm.hour * 60 + hm.minute,
    bootTs: expiryAutoNotifyBootTimestamp(),
  };
}

function targetChatId(u: UserRow): number | null {
  const chat = Number(String(u.tg_id ?? "").trim());
  if (!Number.isFinite(chat) || chat <= 0) return null;
  return chat;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function expiryAutoNotifyStatusForUser(
  u: UserRow,
  now = Date.now(),
  precomputed?: ExpiryAutoNotifyPrecomputed,
): { status: ExpiryAutoNotifyStatus | null; hint: string } {
  const cfg = precomputed?.cfg ?? getAutoCommunicationsConfig().expiry;
  const tz = precomputed?.tz ?? projectTimezone();
  const todayKey = precomputed?.todayKey ?? localYmdInTz(now, tz);
  const meta = precomputed ?? { ...computeTriggerExpiryMeta(tz, todayKey) };
  const triggerActive = meta.triggerActive;
  if ((!cfg.enabled && !triggerActive) || u.enable === 0) return { status: null, hint: "" };
  if (!u.expiry_time || u.expiry_time <= 0) return { status: null, hint: "" };

  if (u.expiry_time <= now) {
    if (u.expiry_notify_state === "expired") {
      return { status: "sent", hint: "Уведомление об истечении отправлено" };
    }
    if (!targetChatId(u)) return { status: "error", hint: "Нет Telegram Chat ID" };
    if (u.expiry_time <= (precomputed?.bootTs ?? expiryAutoNotifyBootTimestamp())) {
      return { status: null, hint: "" };
    }
    return { status: "waiting", hint: "Отправка в течение минуты после истечения" };
  }

  const daysLeft = calendarDaysUntilExpiry(u.expiry_time, now, tz);
  if (daysLeft > cfg.days_before) return { status: null, hint: "" };

  const chatId = targetChatId(u);
  if (!chatId) return { status: "error", hint: "Нет Telegram Chat ID" };

  if (
    u.expiry_warn_sent_day === todayKey ||
    (triggerActive && (meta.triggerSentUserIds.has(u.id) || meta.triggerSentChatIds.has(chatId)))
  ) {
    return { status: "sent", hint: "Напоминание отправлено сегодня" };
  }

  if (u.expiry_warn_error_day === todayKey && u.expiry_warn_last_error) {
    return { status: "error", hint: u.expiry_warn_last_error };
  }

  if (triggerActive) {
    if (!meta.triggerDaysBefore.has(daysLeft)) {
      return { status: null, hint: "" };
    }
    return { status: "waiting", hint: "Отправляется триггерной рассылкой" };
  }

  const slotMinutes = cfg.notify_hour * 60 + cfg.notify_minute;
  const nowMinutes = precomputed
    ? precomputed.nowMinutes
    : (() => {
        const hm = localHmInTz(now, tz);
        return hm.hour * 60 + hm.minute;
      })();
  if (nowMinutes > slotMinutes) {
    return { status: "error", hint: "Не доставлено сегодня" };
  }

  return { status: "waiting", hint: `Отправка в ${pad2(cfg.notify_hour)}:${pad2(cfg.notify_minute)}` };
}
