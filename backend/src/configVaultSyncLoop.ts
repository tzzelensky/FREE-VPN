import { getConfigVaultSettings, listConfigVaultGroups, listConfigVaultKeys } from "./configVaultDb.js";
import { workerRegistry } from "./workerRegistry.js";
import { listWhitelistVaultGroups } from "./whitelistVaultDb.js";
import {
  checkAndNotifyVaultLinkExpirations,
  handleVaultGroupTrafficExhausted,
  isSubscriptionTrafficExhausted,
  syncConfigVaultGroupFromUrl,
  syncWhitelistVaultGroupFromUrl,
} from "./configVaultSubscriptionImport.js";
import {
  computeTrialRemainingBytes,
  findAddedTrialResultByGroupId,
  isTrialGroupExpiring,
  isTrialVaultGroup,
  TRIAL_LOW_TRAFFIC_THRESHOLD_BYTES,
  triggerBelowLimitAutoHuntIfNeeded,
  triggerExpiringTrialHuntIfNeeded,
  triggerLowTrafficTrialHuntIfNeeded,
  triggerOutageAutoHuntIfEnabled,
} from "./botHunterService.js";
import { syncCascadeIfEnabled } from "./configVaultCascade.js";
import { runConfigVaultCheckUnchecked } from "./configVaultService.js";
import {
  checkWhitelistVaultHealth,
  recordGroupSyncResult,
  runConfigVaultLifecycleSweep,
} from "./vault/configVaultLifecycle.js";
import { runCascadeFailoverTick } from "./vault/cascadeFailover.js";
import { sweepExpiredMtprotoFloodWaits } from "./botHunterStore.js";

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;

/**
 * Если все подписки хранилища перестали обновляться (или исчерпали трафик, не оставив активных ключей) —
 * запускает аварийный автопоиск триалов (если включена настройка auto_hunt_on_outage).
 */
export function maybeTriggerOutageAutoHuntAfterSync(opts: {
  syncFailed?: boolean;
  groupExhausted?: boolean;
}): void {
  if (!opts.syncFailed && !opts.groupExhausted) return;
  const remainingSubGroups = listConfigVaultGroups().filter((g) => Boolean(g.source_url));
  const allSubsFailed =
    remainingSubGroups.length > 0 &&
    remainingSubGroups.every((g) => g.last_sync_status === "fail");
  const allSubsExhaustedWithNoKeys =
    Boolean(opts.groupExhausted) &&
    remainingSubGroups.length === 0 &&
    listConfigVaultKeys().filter((k) => k.active).length === 0;
  if (allSubsFailed || allSubsExhaustedWithNoKeys) {
    triggerOutageAutoHuntIfEnabled("all_subscriptions_sync_failed");
  }
}

export function checkAndTriggerLowTrafficTrialHunt(opts?: {
  exhaustedTrialGroup?: { id: number; name: string };
  skipMtprotoCheck?: boolean;
  cooldownMs?: number;
}) {
  if (
    opts?.exhaustedTrialGroup &&
    isTrialVaultGroup(opts.exhaustedTrialGroup.id, opts.exhaustedTrialGroup.name)
  ) {
    return triggerLowTrafficTrialHuntIfNeeded({
      groupId: opts.exhaustedTrialGroup.id,
      groupName: opts.exhaustedTrialGroup.name,
      remainingBytes: 0,
      skipMtprotoCheck: opts.skipMtprotoCheck,
      cooldownMs: opts.cooldownMs,
    });
  }
  for (const g of listConfigVaultGroups()) {
    if (!isTrialVaultGroup(g.id, g.name)) continue;
    const remaining = computeTrialRemainingBytes(g);
    if (remaining !== null && remaining < TRIAL_LOW_TRAFFIC_THRESHOLD_BYTES) {
      return triggerLowTrafficTrialHuntIfNeeded({
        groupId: g.id,
        groupName: g.name,
        remainingBytes: remaining,
        skipMtprotoCheck: opts?.skipMtprotoCheck,
        cooldownMs: opts?.cooldownMs,
      });
    }
  }
  return null;
}

export function checkAndTriggerExpiringTrialHunt(opts?: {
  skipMtprotoCheck?: boolean;
  cooldownMs?: number;
  nowTs?: number;
}) {
  const nowTs = opts?.nowTs ?? Date.now();
  for (const g of listConfigVaultGroups()) {
    if (!isTrialVaultGroup(g.id, g.name)) continue;
    if (!isTrialGroupExpiring(g, nowTs)) continue;
    const meta = findAddedTrialResultByGroupId(g.id, g.name);
    if (!meta?.bot_username) continue;
    const res = triggerExpiringTrialHuntIfNeeded({
      groupId: g.id,
      groupName: g.name,
      botUsername: meta.bot_username,
      skipMtprotoCheck: opts?.skipMtprotoCheck,
      cooldownMs: opts?.cooldownMs,
    });
    if (res.reason === "started" || res.reason === "already_running" || res.reason === "cooldown") {
      return res;
    }
  }
  return null;
}

export async function runConfigVaultSyncLoopOnce(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const vaultSettings = getConfigVaultSettings();
    const syncIntervalMinutes = Math.min(
      10080,
      Math.max(1, Math.floor(Number(vaultSettings.sync_interval_minutes) || 120)),
    );
    const syncIntervalMs = syncIntervalMinutes * 60 * 1000;

    // 0. Sweep any groups whose traffic limit is already exhausted
    let configGroupsExhausted = 0;
    let exhaustedTrialGroup: { id: number; name: string } | undefined;
    for (const g of listConfigVaultGroups()) {
      if (g.archived_at) continue;
      if (isSubscriptionTrafficExhausted(g)) {
        if (isTrialVaultGroup(g.id, g.name)) {
          exhaustedTrialGroup = { id: g.id, name: g.name };
        }
        const usedBytes = (g.sub_upload_bytes ?? 0) + (g.sub_download_bytes ?? 0);
        await handleVaultGroupTrafficExhausted({
          vault: "config",
          groupId: g.id,
          groupName: g.name,
          sourceUrl: g.source_url,
          usedBytes,
          totalBytes: g.sub_total_bytes!,
        });
        configGroupsExhausted += 1;
      }
    }
    for (const g of listWhitelistVaultGroups()) {
      if (isSubscriptionTrafficExhausted(g)) {
        const usedBytes = (g.sub_upload_bytes ?? 0) + (g.sub_download_bytes ?? 0);
        await handleVaultGroupTrafficExhausted({
          vault: "whitelist",
          groupId: g.id,
          groupName: g.name,
          sourceUrl: g.source_url,
          usedBytes,
          totalBytes: g.sub_total_bytes!,
        });
      }
    }

    // 1. Config Vault groups
    const vaultGroups = listConfigVaultGroups().filter((g) => Boolean(g.source_url) && !g.archived_at);
    let vaultSyncFailed = 0;
    let vaultKeysAddedOrUpdated = false;
    for (const g of vaultGroups) {
      const last = g.last_synced_at ? Date.parse(g.last_synced_at) : 0;
      if (!Number.isFinite(last) || Date.now() - last >= syncIntervalMs) {
        try {
          const res = await syncConfigVaultGroupFromUrl(g.id);
          recordGroupSyncResult(g.id, true);
          if (res.group_deleted && res.reason === "traffic_exhausted") {
            configGroupsExhausted += 1;
            if (isTrialVaultGroup(g.id, g.name)) {
              exhaustedTrialGroup = { id: g.id, name: g.name };
            }
          }
          if (res.added > 0 || res.updated > 0) {
            vaultKeysAddedOrUpdated = true;
          }
          console.log(`[config-vault-sync] group #${g.id} ("${g.name}") synced: +${res.added} updated:${res.updated}`);
        } catch (err) {
          vaultSyncFailed += 1;
          recordGroupSyncResult(g.id, false);
          console.error(`[config-vault-sync] group #${g.id} ("${g.name}") sync error:`, err instanceof Error ? err.message : err);
        }
      }
    }

    maybeTriggerOutageAutoHuntAfterSync({
      syncFailed: vaultSyncFailed > 0,
      groupExhausted: configGroupsExhausted > 0,
    });
    checkAndTriggerLowTrafficTrialHunt({ exhaustedTrialGroup });
    checkAndTriggerExpiringTrialHunt();
    let ranUncheckedCheck = false;
    if (vaultKeysAddedOrUpdated && vaultSettings.auto_check_enabled && !process.env.VITEST) {
      try {
        const checked = await runConfigVaultCheckUnchecked("auto");
        if (checked > 0) {
          ranUncheckedCheck = true;
          console.log(`[config-vault-sync] проверено ${checked} новых/обновлённых ключей сразу после синка`);
        }
      } catch (err) {
        console.error("[config-vault-sync] post-sync check failed:", err instanceof Error ? err.message : err);
      }
    }
    if (!ranUncheckedCheck) {
      triggerBelowLimitAutoHuntIfNeeded();
      void syncCascadeIfEnabled();
    }

    // 2. Whitelist groups
    const wlGroups = listWhitelistVaultGroups().filter((g) => Boolean(g.source_url));
    for (const g of wlGroups) {
      const last = g.last_synced_at ? Date.parse(g.last_synced_at) : 0;
      if (!Number.isFinite(last) || Date.now() - last >= syncIntervalMs) {
        try {
          const res = await syncWhitelistVaultGroupFromUrl(g.id);
          console.log(`[whitelist-sync] group #${g.id} ("${g.name}") synced: +${res.added} updated:${res.updated}`);
        } catch (err) {
          console.error(`[whitelist-sync] group #${g.id} ("${g.name}") sync error:`, err instanceof Error ? err.message : err);
        }
      }
    }

    // 3. Vault link expiration notifications (11:00 AM check)
    try {
      const expiryRes = await checkAndNotifyVaultLinkExpirations();
      if (expiryRes.notifiedCount > 0) {
        console.log(`[vault-expiry] notified admin about ${expiryRes.notifiedCount} expired links:`, expiryRes.items.map((it) => it.name).join(", "));
      }
    } catch (err) {
      console.error("[vault-expiry] check error:", err instanceof Error ? err.message : err);
    }

    // 4. Автоархивация протухших / хронически падающих групп (72 ч) и проверка БС-ключей
    try {
      await runConfigVaultLifecycleSweep();
      await checkWhitelistVaultHealth();
    } catch (err) {
      console.error("[vault-lifecycle] sweep error:", err instanceof Error ? err.message : err);
    }

    // 5. Авто-переключение каскада на резервный РУ-мост и сброс истекших FloodWait у MTProto-аккаунтов
    if (!process.env.VITEST) {
      try {
        await workerRegistry.wrapTick("mtprotoAccountHealth", async () => {
          sweepExpiredMtprotoFloodWaits();
        });
      } catch (err) {
        console.error("[mtproto-health] tick error:", err instanceof Error ? err.message : err);
      }
      try {
        await workerRegistry.wrapTick("cascadeFailover", () => runCascadeFailoverTick());
      } catch (err) {
        console.error("[cascade-failover] tick error:", err instanceof Error ? err.message : err);
      }
    }
  } finally {
    running = false;
  }
}

export function startConfigVaultSyncLoop(): void {
  if (timer) return;
  const tick = () => {
    void workerRegistry
      .wrapTick("configVaultSync", () => runConfigVaultSyncLoopOnce())
      .catch((e) => console.error("[config-vault-sync] tick error:", e instanceof Error ? e.message : e));
  };
  // Check every 60s
  timer = setInterval(tick, 60_000);
  console.log("[config-vault-sync] auto-sync loop started (tick every 60s, interval 2h per group)");
}

export function stopConfigVaultSyncLoop(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
    workerRegistry.markStopped("configVaultSync");
  }
}
