import {
  getConfigVaultGroup,
  listConfigVaultGroups,
  listConfigVaultKeys,
  updateConfigVaultGroup,
  updateConfigVaultKey,
} from "../configVaultDb.js";
import type { ConfigVaultGroupRow } from "../configVaultTypes.js";
import { recordSystemLog } from "../systemLogsStore.js";
import { getTelegramAdminIds, getTelegramBotToken } from "../telegram/env.js";
import { sendTelegramHtmlKeep } from "../telegram/api.js";
import { escHtml } from "../telegram/format.js";

/** Порог автоархивации групп Config Vault: 72 часа после истечения или хронического fail. */
export const VAULT_ARCHIVE_GRACE_HOURS = 72;
export const VAULT_ARCHIVE_GRACE_MS = VAULT_ARCHIVE_GRACE_HOURS * 60 * 60 * 1000;
const WHITELIST_LOW_ALERT_COOLDOWN_MS = 6 * 60 * 60 * 1000;

let lastWhitelistLowAlertAt = 0;

export function resetVaultLifecycleStateForTest(): void {
  lastWhitelistLowAlertAt = 0;
}

/** Приводит sub_expire_at (секунды или миллисекунды Unix) к миллисекундам. */
export function normalizeSubExpireMs(raw: number | null | undefined): number | null {
  if (raw == null || !Number.isFinite(raw) || raw <= 0) return null;
  return raw < 10_000_000_000 ? raw * 1000 : raw;
}

/** Парсит expiry_notify_date (YYYY-MM-DD или ISO) в миллисекунды (конец указанного дня UTC, если YYYY-MM-DD). */
export function parseExpiryNotifyDateMs(raw: string | null | undefined): number | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const ms = Date.parse(`${s}T23:59:59.000Z`);
    return Number.isFinite(ms) ? ms : null;
  }
  const ms = Date.parse(s);
  return Number.isFinite(ms) ? ms : null;
}

/** Определяет, подлежит ли группа автоархивации по сроку или хроническому сбою синка (72 ч). */
export function evaluateGroupArchiveReason(
  group: ConfigVaultGroupRow,
  nowMs = Date.now(),
  graceMs = VAULT_ARCHIVE_GRACE_MS,
): "sub_expired" | "expiry_date_passed" | "chronic_sync_fail" | null {
  if (group.archived_at) return null;

  const subExpireMs = normalizeSubExpireMs(group.sub_expire_at);
  if (subExpireMs !== null) {
    if (nowMs - subExpireMs >= graceMs) {
      return "sub_expired";
    }
  } else {
    // Используем expiry_notify_date только если автообновляемый sub_expire_at отсутствует,
    // чтобы продлённая группа со старой датой напоминания не попала в автоархив.
    const notifyDateMs = parseExpiryNotifyDateMs(group.expiry_notify_date);
    if (notifyDateMs !== null && nowMs - notifyDateMs >= graceMs) {
      return "expiry_date_passed";
    }
  }

  if (group.last_sync_status === "fail" && group.first_sync_fail_at) {
    const failStartMs = Date.parse(group.first_sync_fail_at);
    if (Number.isFinite(failStartMs) && nowMs - failStartMs >= graceMs) {
      return "chronic_sync_fail";
    }
  }

  return null;
}

/** Обновляет счётчик последовательных сбоев синхронизации группы. */
export function recordGroupSyncResult(groupId: number, ok: boolean, nowMs = Date.now()): void {
  const g = getConfigVaultGroup(groupId);
  if (!g) return;
  if (ok) {
    if ((g.consecutive_sync_failures ?? 0) > 0 || g.first_sync_fail_at) {
      updateConfigVaultGroup(groupId, {
        consecutive_sync_failures: 0,
        first_sync_fail_at: null,
      });
    }
    return;
  }
  const prevFails = Number(g.consecutive_sync_failures) || 0;
  updateConfigVaultGroup(groupId, {
    consecutive_sync_failures: prevFails + 1,
    first_sync_fail_at: g.first_sync_fail_at ?? new Date(nowMs).toISOString(),
  });
}

function archiveReasonRu(reason: "sub_expired" | "expiry_date_passed" | "chronic_sync_fail"): string {
  switch (reason) {
    case "sub_expired":
      return `истёк срок подписки (sub_expire_at) более ${VAULT_ARCHIVE_GRACE_HOURS} ч назад`;
    case "expiry_date_passed":
      return `прошла дата истечения (expiry_notify_date) более ${VAULT_ARCHIVE_GRACE_HOURS} ч назад`;
    case "chronic_sync_fail":
      return `сбой синхронизации подряд более ${VAULT_ARCHIVE_GRACE_HOURS} ч`;
  }
}

async function notifyAdminsHtml(html: string): Promise<void> {
  if (!getTelegramBotToken()) return;
  for (const chatId of getTelegramAdminIds()) {
    await sendTelegramHtmlKeep(chatId, html).catch(() => undefined);
  }
}

/**
 * Автоархивация протухших и хронически не обновляющихся групп Config Vault (порог 72 ч):
 * переводит ключи в active=false, убирает из подписок и проставляет archived_at.
 */
export async function runConfigVaultLifecycleSweep(opts?: {
  nowMs?: number;
  graceMs?: number;
  sendAlerts?: boolean;
  notifyFn?: (html: string) => Promise<void>;
}): Promise<{
  archivedGroups: Array<{ id: number; name: string; reason: string; disabledKeys: number }>;
}> {
  const nowMs = opts?.nowMs ?? Date.now();
  const graceMs = opts?.graceMs ?? VAULT_ARCHIVE_GRACE_MS;
  const isTestEnv = Boolean(process.env.VITEST || process.env.NODE_ENV === "test");
  const notify = opts?.notifyFn ?? ((opts?.sendAlerts ?? !isTestEnv) ? notifyAdminsHtml : async () => {});

  const archivedGroups: Array<{ id: number; name: string; reason: string; disabledKeys: number }> = [];
  const allKeys = listConfigVaultKeys();

  for (const g of listConfigVaultGroups()) {
    const reason = evaluateGroupArchiveReason(g, nowMs, graceMs);
    if (!reason) continue;

    const groupKeys = allKeys.filter((k) => k.group_id === g.id);
    let disabledKeys = 0;
    for (const k of groupKeys) {
      if (k.active || k.added_to_subscriptions) {
        updateConfigVaultKey(k.id, { active: false, added_to_subscriptions: false });
        disabledKeys++;
      }
    }

    updateConfigVaultGroup(g.id, { archived_at: new Date(nowMs).toISOString() });
    const reasonText = archiveReasonRu(reason);
    archivedGroups.push({ id: g.id, name: g.name, reason, disabledKeys });

    recordSystemLog({
      level: "warn",
      category: "vault",
      source: "worker",
      action: "vault_group_auto_archived",
      message: `Группа хранилища «${g.name}» (#${g.id}) автоархивирована: ${reasonText}`,
      meta: { group_id: g.id, reason, disabled_keys: disabledKeys },
    });
    await notify(
      `🗄 <b>Группа Config Vault автоархивирована</b>\n\n` +
        `Группа: <b>${escHtml(g.name)}</b> (<code>#${g.id}</code>)\n` +
        `Причина: ${escHtml(reasonText)}\n` +
        `Выключено ключей: <b>${disabledKeys}</b>`,
    );
  }

  return { archivedGroups };
}

/** Мониторинг ключей whitelist_only внутри единого config_vault. */
export async function checkWhitelistVaultHealth(opts?: {
  minLiveKeys?: number;
  nowMs?: number;
  sendAlerts?: boolean;
  notifyFn?: (html: string) => Promise<void>;
}): Promise<{ totalWhitelistKeys: number; liveWhitelistKeys: number; alerted: boolean }> {
  const minLiveKeys = opts?.minLiveKeys ?? 1;
  const nowMs = opts?.nowMs ?? Date.now();
  const isTestEnv = Boolean(process.env.VITEST || process.env.NODE_ENV === "test");
  const notify = opts?.notifyFn ?? ((opts?.sendAlerts ?? !isTestEnv) ? notifyAdminsHtml : async () => {});

  const wlKeys = listConfigVaultKeys().filter((k) => k.whitelist_only);
  if (wlKeys.length === 0) {
    return { totalWhitelistKeys: 0, liveWhitelistKeys: 0, alerted: false };
  }
  const live = wlKeys.filter((k) => k.active && k.last_check_status !== "unavailable").length;
  if (live >= minLiveKeys) {
    return { totalWhitelistKeys: wlKeys.length, liveWhitelistKeys: live, alerted: false };
  }
  if (lastWhitelistLowAlertAt > 0 && nowMs - lastWhitelistLowAlertAt < WHITELIST_LOW_ALERT_COOLDOWN_MS) {
    return { totalWhitelistKeys: wlKeys.length, liveWhitelistKeys: live, alerted: false };
  }

  lastWhitelistLowAlertAt = nowMs;
  recordSystemLog({
    level: "warn",
    category: "vault",
    source: "worker",
    action: "whitelist_keys_low",
    message: `Мало живых ключей Белых списков (whitelist_only): ${live}/${wlKeys.length}`,
    meta: { live, total: wlKeys.length, min_required: minLiveKeys },
  });
  await notify(
    `⚠️ <b>Мало рабочих ключей Белых списков (БС)</b>\n\n` +
      `Живых ключей: <b>${live}</b> из ${wlKeys.length} (минимум: ${minLiveKeys}).\n` +
      `Проверьте раздел Config Vault.`,
  );
  return { totalWhitelistKeys: wlKeys.length, liveWhitelistKeys: live, alerted: true };
}
