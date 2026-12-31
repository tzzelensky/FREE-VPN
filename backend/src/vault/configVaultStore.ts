import { resolveDataPath } from "../runtimePaths.js";
import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_CASCADE_CONFIG,
  DEFAULT_CONFIG_VAULT_SETTINGS,
  DEFAULT_VIA_CONFIG,
  type ConfigVaultGroupRow,
  type ConfigVaultSettings,
  type VlessCheckStatus,
  type VlessKeyCheckRow,
  type VlessKeyRow,
} from "../configVaultTypes.js";
import { storageMode } from "../documentStorage.js";
import { SplitStore } from "../splitStore.js";
import {
  defaultNameFromUri,
  maskProxyUri,
  parseProxyUri,
} from "../configVaultUri.js";
import { isValidConfigVaultUri } from "../extraVless.js";

const dataFile = resolveDataPath();
const vaultPath = process.env.CONFIG_VAULT_PATH ?? path.join(path.dirname(dataFile), "config_vault.json");

/** In-memory cache: config_vault.json ~1–2MB, re-parse on every helper was killing list APIs. */
let vaultCache: { mtimeMs: number; vault: VaultFile } | null = null;
let vaultRevision = 0;

export function getVaultRevision(): number {
  return vaultRevision;
}

export function resetConfigVaultCacheForTests(): void {
  cancelDeferredFlush();
  batchDepth = 0;
  batchDirty = false;
  vaultCache = null;
  vaultRevision += 1;
}

import {
  normalizeSubscriptionMode,
  normalizeUserIds,
  normalizeViaConfig,
  viaConfigForApi,
  ensureKkPanelLabel,
  normalizeCascadeConfig,
  cascadeConfigForApi,
  normalizeSettings,
} from "./configVaultNormalizers.js";

export {
  normalizeViaConfig,
  viaConfigForApi,
  ensureKkPanelLabel,
  normalizeCascadeConfig,
  cascadeConfigForApi,
};

export type VaultFile = {
  next_key_id: number;
  next_group_id: number;
  next_check_id: number;
  keys: VlessKeyRow[];
  groups: ConfigVaultGroupRow[];
  checks: VlessKeyCheckRow[];
  settings: ConfigVaultSettings;
};

function emptyVault(): VaultFile {
  return {
    next_key_id: 1,
    next_group_id: 1,
    next_check_id: 1,
    keys: [],
    groups: [],
    checks: [],
    settings: {
      ...DEFAULT_CONFIG_VAULT_SETTINGS,
      via_config: { ...DEFAULT_VIA_CONFIG },
      cascade: { ...DEFAULT_CASCADE_CONFIG, key_ids: [] },
    },
  };
}


function normalizeGroup(raw: unknown): ConfigVaultGroupRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = Math.floor(Number(o.id));
  if (!Number.isFinite(id) || id <= 0) return null;
  const name = String(o.name ?? "").trim().slice(0, 120);
  if (!name) return null;
  const source_url = typeof o.source_url === "string" && o.source_url.trim() ? o.source_url.trim() : null;
  const last_synced_at = typeof o.last_synced_at === "string" ? o.last_synced_at : null;
  const syncStatusRaw = String(o.last_sync_status ?? "");
  const last_sync_status = ["ok", "fail", "no_change"].includes(syncStatusRaw)
    ? (syncStatusRaw as "ok" | "fail" | "no_change")
    : null;
  const last_sync_error = typeof o.last_sync_error === "string" ? o.last_sync_error : null;
  const notify_on_expiry = Boolean(o.notify_on_expiry);
  const cascade_only = Boolean(o.cascade_only);
  const expiry_notify_date = typeof o.expiry_notify_date === "string" && o.expiry_notify_date.trim() ? o.expiry_notify_date.trim() : null;
  const expiry_notified_at = typeof o.expiry_notified_at === "string" && o.expiry_notified_at.trim() ? o.expiry_notified_at.trim() : null;
  const sub_upload_bytes =
    o.sub_upload_bytes != null && Number.isFinite(Number(o.sub_upload_bytes))
      ? Math.max(0, Math.floor(Number(o.sub_upload_bytes)))
      : null;
  const sub_download_bytes =
    o.sub_download_bytes != null && Number.isFinite(Number(o.sub_download_bytes))
      ? Math.max(0, Math.floor(Number(o.sub_download_bytes)))
      : null;
  const sub_total_bytes =
    o.sub_total_bytes != null && Number.isFinite(Number(o.sub_total_bytes))
      ? Math.max(0, Math.floor(Number(o.sub_total_bytes)))
      : null;
  const sub_expire_at =
    o.sub_expire_at != null && Number.isFinite(Number(o.sub_expire_at))
      ? Math.max(0, Math.floor(Number(o.sub_expire_at)))
      : null;
  const consecutive_sync_failures =
    o.consecutive_sync_failures != null && Number.isFinite(Number(o.consecutive_sync_failures))
      ? Math.max(0, Math.floor(Number(o.consecutive_sync_failures)))
      : 0;
  const first_sync_fail_at =
    typeof o.first_sync_fail_at === "string" && o.first_sync_fail_at.trim()
      ? o.first_sync_fail_at.trim()
      : null;
  const archived_at =
    typeof o.archived_at === "string" && o.archived_at.trim() ? o.archived_at.trim() : null;
  return {
    id,
    name,
    source_url,
    last_synced_at,
    last_sync_status,
    last_sync_error,
    notify_on_expiry,
    cascade_only,
    expiry_notify_date,
    expiry_notified_at,
    sub_upload_bytes,
    sub_download_bytes,
    sub_total_bytes,
    sub_expire_at,
    consecutive_sync_failures,
    first_sync_fail_at,
    archived_at,
    created_at: String(o.created_at ?? new Date().toISOString()),
    updated_at: String(o.updated_at ?? o.created_at ?? new Date().toISOString()),
  };
}

function normalizeKey(raw: unknown): VlessKeyRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = Math.floor(Number(o.id));
  const raw_uri = String(o.raw_uri ?? "").trim();
  if (!Number.isFinite(id) || id <= 0 || !isValidConfigVaultUri(raw_uri)) return null;
  const parsed = parseProxyUri(raw_uri);
  if (!parsed) return null;
  const statusRaw = String(o.last_check_status ?? "never").trim().toLowerCase();
  const last_check_status: VlessCheckStatus =
    statusRaw === "available" ||
    statusRaw === "unavailable" ||
    statusRaw === "unstable" ||
    statusRaw === "checking"
      ? statusRaw
      : "never";
  const notifiedRaw = o.last_notified_status != null ? String(o.last_notified_status).trim().toLowerCase() : "";
  const last_notified_status: VlessCheckStatus | null =
    notifiedRaw === "available" || notifiedRaw === "unavailable" || notifiedRaw === "unstable"
      ? notifiedRaw
      : null;
  const subscription_mode = normalizeSubscriptionMode(o.subscription_mode);
  const subscription_user_ids = normalizeUserIds(o.subscription_user_ids);
  const groupIdRaw = o.group_id != null ? Math.floor(Number(o.group_id)) : null;
  const group_id = groupIdRaw != null && Number.isFinite(groupIdRaw) && groupIdRaw > 0 ? groupIdRaw : null;
  const client_json =
    typeof o.client_json === "string" && o.client_json.trim() ? o.client_json.trim() : null;
  const name = String(o.name ?? "").trim().slice(0, 120) || defaultNameFromUri(raw_uri);
  let original_name = o.original_name != null ? String(o.original_name).trim().slice(0, 120) || null : null;
  if (!original_name && parsed?.remark) {
    const remark = parsed.remark.trim().slice(0, 120);
    if (remark && remark !== name) {
      original_name = remark;
    }
  }
  const country_code =
    o.country_code != null && String(o.country_code).trim()
      ? String(o.country_code).trim().toUpperCase().slice(0, 2)
      : null;
  return {
    id,
    name,
    original_name,
    country_code,
    auto_removed_from_subs:
      o.auto_removed_from_subs === true || o.auto_removed_from_subs === 1 || o.auto_removed_from_subs === "1",
    gemini_available:
      o.gemini_available === true || o.gemini_available === 1 || o.gemini_available === "1",
    whitelist_only:
      o.whitelist_only === true || o.whitelist_only === 1 || o.whitelist_only === "1",
    raw_uri,
    masked_uri: String(o.masked_uri ?? "").trim() || maskProxyUri(raw_uri),
    active: !(o.active === false || o.active === 0 || o.active === "0"),
    added_to_subscriptions:
      o.added_to_subscriptions === true || o.added_to_subscriptions === 1 || o.added_to_subscriptions === "1",
    subscription_mode,
    subscription_user_ids: subscription_mode === "selected" ? subscription_user_ids : [],
    last_check_at: o.last_check_at != null ? String(o.last_check_at) : null,
    last_check_status,
    last_check_latency_ms: Number.isFinite(Number(o.last_check_latency_ms))
      ? Math.max(0, Math.floor(Number(o.last_check_latency_ms)))
      : null,
    last_error: o.last_error != null ? String(o.last_error).slice(0, 500) : null,
    unavailable_since: o.unavailable_since != null ? String(o.unavailable_since) : null,
    notify_on_fail: !(o.notify_on_fail === false || o.notify_on_fail === 0 || o.notify_on_fail === "0"),
    last_notified_status,
    last_notify_at: o.last_notify_at != null ? String(o.last_notify_at) : null,
    group_id,
    client_json,
    parsed_address: parsed.address,
    parsed_port: parsed.port,
    parsed_uuid: parsed.uuid,
    parsed_network: parsed.network,
    parsed_security: parsed.security,
    parsed_flow: parsed.flow,
    parsed_sni: parsed.sni,
    parsed_fingerprint: parsed.fingerprint,
    parsed_public_key: parsed.publicKey,
    parsed_short_id: parsed.shortId,
    created_at: String(o.created_at ?? new Date().toISOString()),
    updated_at: String(o.updated_at ?? o.created_at ?? new Date().toISOString()),
  };
}

function normalizeCheck(raw: unknown): VlessKeyCheckRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = Math.floor(Number(o.id));
  const key_id = Math.floor(Number(o.key_id));
  if (!Number.isFinite(id) || id <= 0 || !Number.isFinite(key_id) || key_id <= 0) return null;
  const st = String(o.status ?? "").trim().toLowerCase();
  if (st !== "available" && st !== "unavailable" && st !== "unstable") return null;
  const trig = String(o.triggered_by ?? "manual").trim().toLowerCase();
  return {
    id,
    key_id,
    checked_at: String(o.checked_at ?? new Date().toISOString()),
    attempts_total: Math.max(1, Math.floor(Number(o.attempts_total) || 5)),
    attempts_success: Math.max(0, Math.floor(Number(o.attempts_success) || 0)),
    attempts_failed: Math.max(0, Math.floor(Number(o.attempts_failed) || 0)),
    avg_latency_ms: Number.isFinite(Number(o.avg_latency_ms)) ? Math.floor(Number(o.avg_latency_ms)) : null,
    min_latency_ms: Number.isFinite(Number(o.min_latency_ms)) ? Math.floor(Number(o.min_latency_ms)) : null,
    max_latency_ms: Number.isFinite(Number(o.max_latency_ms)) ? Math.floor(Number(o.max_latency_ms)) : null,
    status: st,
    gemini_available: o.gemini_available === true || o.gemini_available === 1 || o.gemini_available === "1",
    country_code:
      o.country_code != null && String(o.country_code).trim()
        ? String(o.country_code).trim().toUpperCase().slice(0, 2)
        : null,
    error_message: o.error_message != null ? String(o.error_message).slice(0, 500) : null,
    triggered_by: trig === "auto" ? "auto" : "manual",
    notification_sent: o.notification_sent === true || o.notification_sent === 1 || o.notification_sent === "1",
  };
}

function parseVault(raw: Record<string, unknown> | null): VaultFile {
  if (!raw) return emptyVault();
  const parsed = raw as Partial<VaultFile>;
  const keys = (Array.isArray(parsed.keys) ? parsed.keys : [])
    .map((x) => normalizeKey(x))
    .filter((x): x is VlessKeyRow => x != null);
  const checks = (Array.isArray(parsed.checks) ? parsed.checks : [])
    .map((x) => normalizeCheck(x))
    .filter((x): x is VlessKeyCheckRow => x != null);
  const groups = (Array.isArray(parsed.groups) ? parsed.groups : [])
    .map((x) => normalizeGroup(x))
    .filter((x): x is ConfigVaultGroupRow => x != null);
  const vault: VaultFile = {
    next_key_id: Number(parsed.next_key_id) > 0 ? Number(parsed.next_key_id) : 1,
    next_group_id: Number(parsed.next_group_id) > 0 ? Number(parsed.next_group_id) : 1,
    next_check_id: Number(parsed.next_check_id) > 0 ? Number(parsed.next_check_id) : 1,
    keys,
    groups,
    checks,
    settings: normalizeSettings(parsed.settings),
  };
  const groupIds = new Set(vault.groups.map((g) => g.id));
  for (const k of vault.keys) {
    if (k.group_id != null && !groupIds.has(k.group_id)) k.group_id = null;
  }
  return vault;
}

const split = new SplitStore<VaultFile>({
  doc: "config_vault",
  filePath: () => vaultPath,
  parse: parseVault,
  compact: true,
});

/** Метка изменения файла: при STORAGE_MODE=json документ могли поправить руками. */
function vaultMtime(): number {
  if (storageMode() === "mysql") return 0;
  return fs.existsSync(vaultPath) ? fs.statSync(vaultPath).mtimeMs : -1;
}

let batchDepth = 0;
let batchDirty = false;

export function readVault(): VaultFile {
  const mtimeMs = vaultMtime();
  if (vaultCache && vaultCache.mtimeMs === mtimeMs) return vaultCache.vault;
  const vault = split.read();
  vaultCache = { mtimeMs, vault };
  vaultRevision += 1;
  return vault;
}

export function writeVault(vault: VaultFile): void {
  if (batchDepth > 0) {
    vaultCache = { mtimeMs: vaultCache?.mtimeMs ?? vaultMtime(), vault };
    vaultRevision += 1;
    batchDirty = true;
    return;
  }
  cancelDeferredFlush();
  split.write(vault);
  vaultCache = { mtimeMs: vaultMtime(), vault };
  vaultRevision += 1;
}

export function mutateVault(fn: (v: VaultFile) => void): void {
  if (batchDepth > 0) {
    const v = readVault();
    fn(v);
    vaultRevision += 1;
    batchDirty = true;
    return;
  }
  const v = structuredClone(readVault());
  fn(v);
  writeVault(v);
}

/**
 * Склеивает серию мутаций хранилища (например, синк 20+ ключей подписки) в одну
 * неблокирующую запись без повторного structuredClone и синхронного Atomics.wait на каждый ключ.
 */
export async function runConfigVaultBatchAsync<T>(fn: () => T | Promise<T>): Promise<T> {
  batchDepth += 1;
  try {
    return await fn();
  } finally {
    batchDepth -= 1;
    if (batchDepth === 0 && batchDirty) {
      batchDirty = false;
      cancelDeferredFlush();
      const cached = vaultCache;
      if (cached) {
        await split.writeAsync(cached.vault);
        if (vaultCache === cached) {
          vaultCache = { mtimeMs: vaultMtime(), vault: cached.vault };
        }
      }
    }
  }
}

/** Окно склейки фоновых записей: за 5 с N статусов проверок → одна запись документа. */
const DEFERRED_FLUSH_MS = 5000;
let deferredFlushTimer: ReturnType<typeof setTimeout> | null = null;

function cancelDeferredFlush(): void {
  if (!deferredFlushTimer) return;
  clearTimeout(deferredFlushTimer);
  deferredFlushTimer = null;
}

function flushDeferredVault(): void {
  deferredFlushTimer = null;
  const cached = vaultCache;
  if (!cached) return;
  // В json/dual-режиме writeAsync пишет файл синхронно — mtime берём после вызова.
  const pending = split.writeAsync(cached.vault);
  if (vaultCache === cached) vaultCache = { mtimeMs: vaultMtime(), vault: cached.vault };
  void pending.catch((err) => {
    console.error("[config-vault] deferred write failed:", err instanceof Error ? err.message : err);
  });
}

/** Синхронно сбрасывает отложенную запись config_vault.json при graceful shutdown. */
export function flushDeferredVaultWrite(): void {
  if (!deferredFlushTimer) return;
  cancelDeferredFlush();
  const cached = vaultCache;
  if (!cached) return;
  try {
    split.write(cached.vault);
    if (vaultCache === cached) vaultCache = { mtimeMs: vaultMtime(), vault: cached.vault };
  } catch (err) {
    console.error("[config-vault] flush failed:", err instanceof Error ? err.message : err);
  }
}

/**
 * Для частых служебных обновлений (статусы проверок ключей). В отличие от mutateVault:
 * - правит закешированный документ на месте (без structuredClone всего хранилища);
 * - запись в БД откладывается и склеивается: одна сериализация + writeAsync на окно
 *   DEFERRED_FLUSH_MS вместо синхронной записи 2+ МБ документа на каждый ключ.
 * Раньше это блокировало event loop на секунды, и подписки отвечали с задержкой.
 * Чтения сразу видят новое состояние; синхронная запись (writeVault/mutateVault)
 * включает отложенные изменения (они уже в кеше) и отменяет таймер.
 * При рестарте процесса изменения последнего окна могут потеряться — для статусов это
 * допустимо, следующий тик проверок их восстановит.
 */
export function mutateVaultDeferred(fn: (v: VaultFile) => void): void {
  const v = readVault();
  fn(v);
  vaultRevision += 1;
  if (!deferredFlushTimer) {
    deferredFlushTimer = setTimeout(flushDeferredVault, DEFERRED_FLUSH_MS);
    deferredFlushTimer.unref?.();
  }
}
