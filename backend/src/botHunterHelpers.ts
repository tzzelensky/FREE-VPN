import { getBotHunterResults } from "./botHunterStore.js";

export const ACCOUNT_FATAL_ERROR_REGEX =
  /(?:AUTH_KEY_UNREGISTERED|AUTH_KEY_INVALID|AUTH_KEY_DUPLICATED|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED_BAN|USER_DEACTIVATED|PHONE_NUMBER_BANNED|FLOOD_WAIT[_\s]*\d+|A wait of \d+ seconds is required)/i;

export const OUTAGE_AUTO_HUNT_COOLDOWN_MS = 30 * 60 * 1000;
export const MIN_TRIAL_REMAINING_BYTES = 50 * 1024 * 1024 * 1024; // 50 GB
export const TRIAL_LOW_TRAFFIC_THRESHOLD_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB
export const TRIAL_EXPIRING_SOON_WINDOW_MS = 2 * 60 * 60 * 1000; // 2 hours

/**
 * Возвращает оставшийся трафик в байтах, если задан конечный положительный лимит;
 * null — если лимит не указан или безлимитный.
 */
export function computeTrialRemainingBytes(info: {
  sub_total_bytes?: number | null;
  sub_upload_bytes?: number | null;
  sub_download_bytes?: number | null;
}): number | null {
  const total = info.sub_total_bytes;
  if (total == null || !Number.isFinite(total)) return null;
  if (total <= 0 || total >= 9_000_000_000_000_000) return null;
  const up = Number.isFinite(info.sub_upload_bytes) ? Math.max(0, info.sub_upload_bytes!) : 0;
  const down = Number.isFinite(info.sub_download_bytes) ? Math.max(0, info.sub_download_bytes!) : 0;
  return Math.max(0, total - (up + down));
}

export function isTrialVaultGroup(groupId: number, groupName?: string | null): boolean {
  const results = getBotHunterResults();
  if (results.some((r) => r.added_to_vault && r.vault_group_id === groupId)) {
    return true;
  }
  return Boolean(groupName && /^Тест @/i.test(groupName.trim()));
}

/** Проверяет, истекает ли (в пределах 2 ч) или уже истёк срок добавленной триальной группы */
export function isTrialGroupExpiring(
  group: {
    sub_expire_at?: number | null;
    expiry_notify_date?: string | null;
  },
  nowTs = Date.now(),
): boolean {
  if (group.sub_expire_at != null && Number.isFinite(group.sub_expire_at)) {
    return group.sub_expire_at <= nowTs + TRIAL_EXPIRING_SOON_WINDOW_MS;
  }
  if (group.expiry_notify_date) {
    const todayYmd = new Date(nowTs).toISOString().slice(0, 10);
    return group.expiry_notify_date.slice(0, 10) <= todayYmd;
  }
  return false;
}

/** Находит метаданные бота по добавленной в хранилище триальной группе */
export function findAddedTrialResultByGroupId(
  groupId: number,
  groupName?: string | null,
): { bot_username: string; account_id?: string } | null {
  const results = getBotHunterResults();
  const match = results.find((r) => r.added_to_vault && r.vault_group_id === groupId);
  if (match) {
    return { bot_username: match.bot_username, account_id: match.account_id };
  }
  const m = groupName ? groupName.trim().match(/^Тест\s+@([A-Za-z0-9_]+)/i) : null;
  if (m && m[1]) {
    return { bot_username: m[1] };
  }
  return null;
}
