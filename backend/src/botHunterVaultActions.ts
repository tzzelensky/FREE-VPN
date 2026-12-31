import type { TrialBotHarvestedResult } from "./botHunterTypes.js";
import {
  forgetBotHunterSeen,
  getBotHunterResultById,
  loadBotHunterStore,
  markResultAddedToVault,
  saveBotHunterStore,
  saveHarvestedResults,
} from "./botHunterStore.js";
import {
  applyConfigVaultCheckResult,
  createConfigVaultGroup,
  deleteConfigVaultGroupWithKeys,
  importConfigVaultUrisAsPanel,
  updateConfigVaultGroup,
} from "./configVaultDb.js";
import { defaultNameFromUri, brandedVpnNameFromOriginal, parseProxyUri } from "./configVaultUri.js";

export type InFlightResultBridge = {
  getTaskResults: () => TrialBotHarvestedResult[];
  markAdded: (resultId: string, groupId: number) => void;
  removeResult: (resultId: string) => void;
};

let inFlightBridge: InFlightResultBridge | null = null;

export function registerBotHunterInFlightVaultBridge(bridge: InFlightResultBridge): void {
  inFlightBridge = bridge;
}

/**
 * Добавляет найденную подписку в Конфиг-хранилище:
 * создает группу, сохраняет ссылку, дату окончания и подключает рабочие конфиги в клиентские подписки.
 */
export function addHarvestedTrialToConfigVault(resultId: string): {
  ok: boolean;
  group_id?: number;
  added_configs?: number;
  error?: string;
} {
  const result =
    getBotHunterResultById(resultId) ||
    inFlightBridge?.getTaskResults().find((r) => r.id === resultId);
  if (!result) {
    return { ok: false, error: "Результат не найден" };
  }

  if (result.added_to_vault && result.vault_group_id) {
    return { ok: true, group_id: result.vault_group_id, added_configs: result.working_uris.length };
  }

  try {
    const groupName = `Тест @${result.bot_username} (${result.trial_duration_human})`;
    const expiryDate =
      (result.expiry_date_str ? result.expiry_date_str.slice(0, 10) : null) ||
      (result.sub_expire_at ? new Date(result.sub_expire_at).toISOString().slice(0, 10) : null);
    const notifyOnExpiry = Boolean(expiryDate);

    // 1. Создаем группу в конфиг-хранилище
    const group = createConfigVaultGroup(
      groupName,
      [],
      result.subscription_url,
      true, // allowEmpty
      notifyOnExpiry,
      expiryDate,
      result.sub_upload_bytes,
      result.sub_download_bytes,
      result.sub_total_bytes,
      result.sub_expire_at,
    );

    // 2. Импортируем рабочие конфиги в хранилище и подключаем их в клиентские подписки.
    // Имена приводим к единому виду «🇪🇺 DEMO-VPN» (флаг — из исходного remark узла).
    const names: Record<string, string> = {};
    for (const u of result.working_uris) {
      const parsed = parseProxyUri(u);
      names[u] = brandedVpnNameFromOriginal(defaultNameFromUri(u, ""), parsed?.address);
    }
    const importRes = importConfigVaultUrisAsPanel(result.working_uris, {
      names,
      group_id: group.id,
      added_to_subscriptions: true,
      active: true,
      notify_on_fail: true,
      notify_on_expiry: notifyOnExpiry,
      expiry_notify_date: expiryDate,
    });

    // Конфиги уже проверены РФ-зондом при автопоиске — помечаем их как available,
    // чтобы они сразу попали в клиентские подписки (фильтр exclude_unavailable_keys пропускает только available).
    const lat = typeof result.avg_latency_ms === "number" ? result.avg_latency_ms : null;
    for (const keyId of importRes.key_ids) {
      try {
        applyConfigVaultCheckResult(keyId, {
          status: "available",
          attempts_total: 1,
          attempts_success: 1,
          attempts_failed: 0,
          avg_latency_ms: lat,
          min_latency_ms: lat,
          max_latency_ms: lat,
          error_message: null,
          triggered_by: "auto",
          notification_sent: false,
          auto_manage_subs: false,
        });
      } catch {
        /* ignore */
      }
    }

    // Отмечаем группу как успешно синхронизированную (мы только что скачали и проверили её)
    try {
      updateConfigVaultGroup(group.id, {
        last_synced_at: new Date().toISOString(),
        last_sync_status: "ok",
        last_sync_error: null,
      });
    } catch {
      /* ignore */
    }

    // 3. Отмечаем в сторе
    saveHarvestedResults([result]);
    markResultAddedToVault(resultId, group.id);

    // 4. Отмечаем в currentTask и activeHarvested
    inFlightBridge?.markAdded(resultId, group.id);

    return {
      ok: true,
      group_id: group.id,
      added_configs: importRes.added,
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: `Ошибка добавления в хранилище: ${msg}` };
  }
}

/**
 * Удаляет найденную тестовую подписку: убирает из результатов,
 * а если она была добавлена в хранилище — удаляет группу с ключами.
 * Бот «забывается» — при следующем поиске его можно проверить снова.
 */
export function deleteBotHunterResult(resultId: string): {
  ok: boolean;
  removed_from_vault?: boolean;
  error?: string;
} {
  const result =
    getBotHunterResultById(resultId) ||
    inFlightBridge?.getTaskResults().find((r) => r.id === resultId);
  if (!result) {
    return { ok: false, error: "Результат не найден" };
  }
  let removedFromVault = false;
  if (result.added_to_vault && result.vault_group_id) {
    try {
      deleteConfigVaultGroupWithKeys(result.vault_group_id);
      removedFromVault = true;
    } catch (e) {
      console.error("[botHunter] failed to delete vault group", result.vault_group_id, e);
    }
  }
  forgetBotHunterSeen(result.bot_username);
  const store = loadBotHunterStore();
  store.results = store.results.filter((r) => r.id !== resultId);
  saveBotHunterStore();

  inFlightBridge?.removeResult(resultId);

  return { ok: true, removed_from_vault: removedFromVault };
}
