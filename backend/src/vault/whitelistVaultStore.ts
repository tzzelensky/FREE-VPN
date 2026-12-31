import { resolveDataPath } from "../runtimePaths.js";
import fs from "node:fs";
import path from "node:path";
import type { VlessCheckStatus } from "../configVaultTypes.js";
import { defaultNameFromUri, maskProxyUri, parseProxyUri } from "../configVaultUri.js";
import { storageMode } from "../documentStorage.js";
import { SplitStore } from "../splitStore.js";
import { isValidWhitelistVaultUri } from "../extraVless.js";
import {
  DEFAULT_WHITELIST_VAULT_SETTINGS,
  type WhitelistAssignmentMode,
  type WhitelistKeyCheckRow,
  type WhitelistKeyRow,
  type WhitelistGroupRow,
  type WhitelistSourceType,
  type WhitelistVaultSettings,
  type WhiteListPurchaseRow,
  type WhiteListPurchaseStatus,
} from "../whitelistVaultTypes.js";

const dataFile = resolveDataPath();
const vaultPath =
  process.env.WHITELIST_VAULT_PATH ?? path.join(path.dirname(dataFile), "whitelist_vault.json");

export type VaultFile = {
  next_key_id: number;
  next_group_id: number;
  next_check_id: number;
  next_purchase_id: number;
  keys: WhitelistKeyRow[];
  groups: WhitelistGroupRow[];
  checks: WhitelistKeyCheckRow[];
  purchases: WhiteListPurchaseRow[];
  settings: WhitelistVaultSettings;
};

let vaultCache: { mtimeMs: number; vault: VaultFile } | null = null;

export function resetWhitelistVaultCacheForTests(): void {
  batchDepth = 0;
  batchDirty = false;
  vaultCache = null;
}

function emptyVault(): VaultFile {
  return {
    next_key_id: 1,
    next_group_id: 1,
    next_check_id: 1,
    next_purchase_id: 1,
    keys: [],
    groups: [],
    checks: [],
    purchases: [],
    settings: { ...DEFAULT_WHITELIST_VAULT_SETTINGS },
  };
}

function normalizeAssignmentMode(raw: unknown): WhitelistAssignmentMode {
  const v = String(raw ?? "none").trim().toLowerCase();
  if (v === "all" || v === "selected" || v === "purchasers") return v;
  return "none";
}

export function normalizeUserIds(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const out: number[] = [];
  for (const x of raw) {
    const id = Math.floor(Number(x));
    if (Number.isFinite(id) && id > 0 && !out.includes(id)) out.push(id);
  }
  return out;
}

export function normalizePurchaseSettings(raw: unknown): WhitelistVaultSettings["purchase"] {
  const base = { ...DEFAULT_WHITELIST_VAULT_SETTINGS.purchase };
  if (!raw || typeof raw !== "object") return base;
  const o = raw as Record<string, unknown>;
  const durationRaw = String(o.duration ?? base.duration).trim().toLowerCase();
  const duration =
    durationRaw === "30_days" || durationRaw === "forever" ? durationRaw : ("subscription_end" as const);
  return {
    sale_enabled: o.sale_enabled === true || o.sale_enabled === 1 || o.sale_enabled === "1",
    price_rub: Math.max(0, Math.floor(Number(o.price_rub) || 0)),
    price_stars: (() => {
      const n = Math.floor(Number(o.price_stars));
      return Number.isFinite(n) && n > 0 ? Math.min(1000000, n) : undefined;
    })(),
    duration,
    miniapp_description: String(o.miniapp_description ?? base.miniapp_description).slice(0, 2000),
    bot_description: String(o.bot_description ?? base.bot_description).slice(0, 2000),
    issue_unavailable_keys: o.issue_unavailable_keys === true || o.issue_unavailable_keys === 1,
  };
}

export function normalizeInstructionSettings(raw: unknown): WhitelistVaultSettings["instruction"] {
  const base = { ...DEFAULT_WHITELIST_VAULT_SETTINGS.instruction };
  if (!raw || typeof raw !== "object") return base;
  const o = raw as Record<string, unknown>;
  const photo = o.photo_path != null ? String(o.photo_path).trim() : "";
  return {
    title: String(o.title ?? base.title).slice(0, 200),
    text: String(o.text ?? base.text).slice(0, 8000),
    photo_path: photo || null,
  };
}

export function normalizeSettings(raw: unknown): WhitelistVaultSettings {
  const base = { ...DEFAULT_WHITELIST_VAULT_SETTINGS };
  if (!raw || typeof raw !== "object") return base;
  const o = raw as Record<string, unknown>;
  const interval = Math.floor(Number(o.interval_minutes) || base.interval_minutes);
  const attempts = Math.floor(Number(o.attempts_per_check) || base.attempts_per_check);
  const timeout = Math.floor(Number(o.attempt_timeout_sec) || base.attempt_timeout_sec);
  const cooldown = Math.floor(Number(o.notify_cooldown_minutes) || base.notify_cooldown_minutes);
  const testUrl = String(o.test_url ?? base.test_url).trim() || base.test_url;
  return {
    enabled: o.enabled === true || o.enabled === 1 || o.enabled === "1",
    auto_check_enabled: o.auto_check_enabled === true || o.auto_check_enabled === 1 || o.auto_check_enabled === "1",
    interval_minutes: Math.min(1440, Math.max(1, interval)),
    attempts_per_check: Math.min(10, Math.max(1, attempts)),
    attempt_timeout_sec: Math.min(60, Math.max(3, timeout)),
    test_url: testUrl.slice(0, 500),
    notify_on_unavailable: !(o.notify_on_unavailable === false || o.notify_on_unavailable === 0),
    notify_cooldown_minutes: Math.min(240, Math.max(5, cooldown)),
    last_auto_run_at: o.last_auto_run_at != null ? String(o.last_auto_run_at) : null,
    purchase: normalizePurchaseSettings(o.purchase),
    instruction: normalizeInstructionSettings(o.instruction),
  };
}

export function normalizePurchase(raw: unknown): WhiteListPurchaseRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? "").trim();
  const userId = Math.floor(Number(o.user_id));
  const paymentId = String(o.payment_id ?? "").trim();
  if (!id || !Number.isFinite(userId) || userId <= 0 || !paymentId) return null;
  const stRaw = String(o.status ?? "pending").trim().toLowerCase();
  const status: WhiteListPurchaseStatus =
    stRaw === "paid" || stRaw === "failed" || stRaw === "refunded" ? stRaw : "pending";
  return {
    id,
    user_id: userId,
    user_name: String(o.user_name ?? "").trim() || `#${userId}`,
    tg_id: String(o.tg_id ?? "").trim(),
    payment_id: paymentId,
    amount: Math.max(0, Math.floor(Number(o.amount) || 0)),
    status,
    activated_at: o.activated_at != null ? String(o.activated_at) : null,
    expires_at: o.expires_at != null ? String(o.expires_at) : null,
    instruction_sent: o.instruction_sent === true || o.instruction_sent === 1,
    instruction_error: o.instruction_error != null ? String(o.instruction_error).slice(0, 500) : null,
    activation_error: o.activation_error != null ? String(o.activation_error).slice(0, 500) : null,
    created_at: String(o.created_at ?? new Date().toISOString()),
    updated_at: String(o.updated_at ?? o.created_at ?? new Date().toISOString()),
  };
}

function normalizeGroup(raw: unknown): WhitelistGroupRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = Math.floor(Number(o.id));
  const name = String(o.name ?? "").trim().slice(0, 120);
  if (!Number.isFinite(id) || id <= 0 || !name) return null;
  const checks = Math.floor(Number(o.checks_before_remove) || 3);
  const source_url = typeof o.source_url === "string" && o.source_url.trim() ? o.source_url.trim() : null;
  const last_synced_at = typeof o.last_synced_at === "string" ? o.last_synced_at : null;
  const syncStatusRaw = String(o.last_sync_status ?? "");
  const last_sync_status = ["ok", "fail", "no_change"].includes(syncStatusRaw)
    ? (syncStatusRaw as "ok" | "fail" | "no_change")
    : null;
  const last_sync_error = typeof o.last_sync_error === "string" ? o.last_sync_error : null;
  const notify_on_expiry = Boolean(o.notify_on_expiry);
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
  return {
    id,
    name,
    source_url,
    last_synced_at,
    last_sync_status,
    last_sync_error,
    notify_on_expiry,
    expiry_notify_date,
    expiry_notified_at,
    sub_upload_bytes,
    sub_download_bytes,
    sub_total_bytes,
    sub_expire_at,
    remove_on_unavailable: false,
    checks_before_remove: Math.min(50, Math.max(1, checks)),
    created_at: String(o.created_at ?? new Date().toISOString()),
    updated_at: String(o.updated_at ?? o.created_at ?? new Date().toISOString()),
  };
}

function normalizeKey(raw: unknown): WhitelistKeyRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = Math.floor(Number(o.id));
  const raw_uri = String(o.raw_uri ?? "").trim();
  if (!Number.isFinite(id) || id <= 0 || !isValidWhitelistVaultUri(raw_uri)) return null;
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
  const src = String(o.source_type ?? "manual_vless").trim().toLowerCase();
  const source_type: WhitelistSourceType = src === "json_import" ? "json_import" : "manual_vless";
  const assignment_mode = normalizeAssignmentMode(o.assignment_mode);
  const assigned_user_ids = normalizeUserIds(o.assigned_user_ids);
  const groupIdRaw = o.group_id != null ? Math.floor(Number(o.group_id)) : null;
  const group_id = groupIdRaw != null && Number.isFinite(groupIdRaw) && groupIdRaw > 0 ? groupIdRaw : null;
  const checksBeforeRemove = Math.floor(Number(o.checks_before_remove) || 3);
  return {
    id,
    name: String(o.name ?? "").trim().slice(0, 120) || defaultNameFromUri(raw_uri),
    raw_uri,
    masked_uri: String(o.masked_uri ?? "").trim() || maskProxyUri(raw_uri),
    source_type,
    client_json:
      typeof o.client_json === "string" && o.client_json.trim()
        ? o.client_json.trim()
        : null,
    active: !(o.active === false || o.active === 0 || o.active === "0"),
    include_in_sale: true,
    assignment_mode,
    assigned_user_ids: assignment_mode === "selected" ? assigned_user_ids : [],
    last_check_at: o.last_check_at != null ? String(o.last_check_at) : null,
    last_check_status,
    last_check_latency_ms: Number.isFinite(Number(o.last_check_latency_ms))
      ? Math.max(0, Math.floor(Number(o.last_check_latency_ms)))
      : null,
    last_error: o.last_error != null ? String(o.last_error).slice(0, 500) : null,
    unavailable_since: o.unavailable_since != null ? String(o.unavailable_since) : null,
    notify_on_fail: !(o.notify_on_fail === false || o.notify_on_fail === 0 || o.notify_on_fail === "0"),
    group_id,
    remove_on_unavailable: false,
    checks_before_remove: Math.min(50, Math.max(1, checksBeforeRemove)),
    consecutive_unavailable_checks: Math.max(0, Math.floor(Number(o.consecutive_unavailable_checks) || 0)),
    removed_from_subscriptions: false,
    removed_manually: false,
    removed_at: null,
    subscription_restore_snapshot: null,
    last_notified_status,
    last_notify_at: o.last_notify_at != null ? String(o.last_notify_at) : null,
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

function normalizeCheck(raw: unknown): WhitelistKeyCheckRow | null {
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
    .filter((x): x is WhitelistKeyRow => x != null);
  const checks = (Array.isArray(parsed.checks) ? parsed.checks : [])
    .map((x) => normalizeCheck(x))
    .filter((x): x is WhitelistKeyCheckRow => x != null);
  const purchases = (Array.isArray(parsed.purchases) ? parsed.purchases : [])
    .map((x) => normalizePurchase(x))
    .filter((x): x is WhiteListPurchaseRow => x != null);
  const groups = (Array.isArray(parsed.groups) ? parsed.groups : [])
    .map((x) => normalizeGroup(x))
    .filter((x): x is WhitelistGroupRow => x != null);
  const vault: VaultFile = {
    next_key_id: Number(parsed.next_key_id) > 0 ? Number(parsed.next_key_id) : 1,
    next_group_id: Number(parsed.next_group_id) > 0 ? Number(parsed.next_group_id) : 1,
    next_check_id: Number(parsed.next_check_id) > 0 ? Number(parsed.next_check_id) : 1,
    next_purchase_id: Number(parsed.next_purchase_id) > 0 ? Number(parsed.next_purchase_id) : 1,
    keys,
    groups,
    checks,
    purchases,
    settings: normalizeSettings(parsed.settings),
  };
  // Ключи без существующей группы — сбрасываем group_id.
  const groupIds = new Set(vault.groups.map((g) => g.id));
  for (const k of vault.keys) {
    if (k.group_id != null && !groupIds.has(k.group_id)) k.group_id = null;
  }
  return vault;
}

const split = new SplitStore<VaultFile>({
  doc: "whitelist_vault",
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
  return vault;
}

export function writeVault(vault: VaultFile): void {
  if (batchDepth > 0) {
    vaultCache = { mtimeMs: vaultCache?.mtimeMs ?? vaultMtime(), vault };
    batchDirty = true;
    return;
  }
  split.write(vault);
  vaultCache = { mtimeMs: vaultMtime(), vault };
}

export function mutateVault(fn: (v: VaultFile) => void): void {
  if (batchDepth > 0) {
    const v = readVault();
    fn(v);
    batchDirty = true;
    return;
  }
  const v = structuredClone(readVault());
  fn(v);
  writeVault(v);
}

/** Склеивает пакет мутаций whitelist_vault (синк подписки) в одну неблокирующую запись. */
export async function runWhitelistVaultBatchAsync<T>(fn: () => T | Promise<T>): Promise<T> {
  batchDepth += 1;
  try {
    return await fn();
  } finally {
    batchDepth -= 1;
    if (batchDepth === 0 && batchDirty) {
      batchDirty = false;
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
