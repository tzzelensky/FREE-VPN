import type { VlessCheckStatus } from "./configVaultTypes.js";
import { defaultNameFromUri, maskProxyUri, parseProxyUri, setProxyUriRemark, proxyConfigSignature, areProxyConfigsEquivalent } from "./configVaultUri.js";
import { isValidWhitelistVaultUri } from "./extraVless.js";
import {
  type WhitelistAssignmentMode,
  type WhitelistKeyCheckRow,
  type WhitelistKeyRow,
  type WhitelistGroupRow,
  type WhitelistSourceType,
  type WhitelistVaultSettings,
} from "./whitelistVaultTypes.js";
import {
  mutateVault,
  normalizeInstructionSettings,
  normalizePurchaseSettings,
  normalizeSettings,
  normalizeUserIds,
  readVault,
  type VaultFile,
} from "./vault/whitelistVaultStore.js";
import {
  CONFIG_VAULT_WL_KEY_ID_OFFSET,
  assignedUsersCount,
  assignmentLabel,
  clearManualWhitelistGrantIfSubscriptionInactive,
  countSaleWhitelistKeys,
  countUsersWithWhitelistConnected,
  createWhitelistReadSnapshot,
  getWhitelistAccessState,
  getWhitelistAccessStateFromSnapshot,
  grantWhitelistAccessToUser,
  migrateWhitelistVaultToConfigVault,
  resolveAssignmentMode,
  resolveWhitelistExpiryMs,
  revokeWhitelistAccessFromUser,
  subscriptionWhitelistEntriesForUser,
  subscriptionWhitelistNonClientJsonCountForUserFromSnapshot,
  subscriptionWhitelistUrisForUser,
  sweepExpiredManualWhitelistGrants,
  syncWhitelistHappForAssignment,
  userHasActiveWhitelistAccess,
  userHasManualWhitelistGrant,
  userHasPaidWhitelistProduct,
  userHasPaidWhitelistProductFromSnapshot,
  userHasWhitelistClientJsonProfiles,
  userHasWhitelistEntitlement,
  userReceivesWhitelistKey,
  whitelistPeriodRemaining,
  type WhitelistAccessStatus,
  type WhitelistReadSnapshot,
  type WhitelistSubscriptionEntry,
} from "./vault/whitelistAccess.js";
import {
  createWhitelistPurchase,
  getLatestPaidWhitelistPurchase,
  listWhitelistPurchases,
  markWhitelistPurchaseActivated,
  markWhitelistPurchaseInstruction,
  patchWhitelistPurchase,
  resetAllWhitelistPurchases,
} from "./vault/whitelistPurchases.js";

export {
  CONFIG_VAULT_WL_KEY_ID_OFFSET,
  assignedUsersCount,
  assignmentLabel,
  clearManualWhitelistGrantIfSubscriptionInactive,
  countSaleWhitelistKeys,
  countUsersWithWhitelistConnected,
  createWhitelistReadSnapshot,
  getWhitelistAccessState,
  getWhitelistAccessStateFromSnapshot,
  grantWhitelistAccessToUser,
  migrateWhitelistVaultToConfigVault,
  resolveAssignmentMode,
  resolveWhitelistExpiryMs,
  revokeWhitelistAccessFromUser,
  subscriptionWhitelistEntriesForUser,
  subscriptionWhitelistNonClientJsonCountForUserFromSnapshot,
  subscriptionWhitelistUrisForUser,
  sweepExpiredManualWhitelistGrants,
  syncWhitelistHappForAssignment,
  userHasActiveWhitelistAccess,
  userHasManualWhitelistGrant,
  userHasPaidWhitelistProduct,
  userHasPaidWhitelistProductFromSnapshot,
  userHasWhitelistClientJsonProfiles,
  userHasWhitelistEntitlement,
  userReceivesWhitelistKey,
  whitelistPeriodRemaining,
  type WhitelistAccessStatus,
  type WhitelistReadSnapshot,
  type WhitelistSubscriptionEntry,
  createWhitelistPurchase,
  getLatestPaidWhitelistPurchase,
  listWhitelistPurchases,
  markWhitelistPurchaseActivated,
  markWhitelistPurchaseInstruction,
  patchWhitelistPurchase,
  resetAllWhitelistPurchases,
};

export function isWhitelistVaultEnabled(): boolean {
  return readVault().settings.enabled;
}

export function listWhitelistVaultKeys(): WhitelistKeyRow[] {
  return [...readVault().keys].sort((a, b) => b.id - a.id);
}

export function listWhitelistVaultGroups(): WhitelistGroupRow[] {
  return [...readVault().groups].sort((a, b) => a.id - b.id);
}

export function getWhitelistVaultGroup(id: number): WhitelistGroupRow | undefined {
  return readVault().groups.find((g) => g.id === id);
}

function purgeEmptyGroups(v: VaultFile): void {
  const used = new Set(
    v.keys.map((k) => k.group_id).filter((id): id is number => id != null && id > 0),
  );
  v.groups = v.groups.filter((g) => used.has(g.id) || Boolean(g.source_url));
}

export function getWhitelistAutoRemoveSettings(
  _key: WhitelistKeyRow,
  _group?: WhitelistGroupRow | null,
): { remove_on_unavailable: boolean; checks_before_remove: number } {
  // Белые списки всегда остаются в подписке (никогда не убираются при недоступности)
  return {
    remove_on_unavailable: false,
    checks_before_remove: 3,
  };
}

function keyHasSubscriptionPresence(key: WhitelistKeyRow): boolean {
  return key.include_in_sale || key.assignment_mode !== "none";
}

export function processWhitelistAutoSubscriptionAfterCheck(
  keyId: number,
  checkStatus: "available" | "unavailable" | "unstable",
): { action: "none" | "removed" | "restored"; checks_count: number; key: WhitelistKeyRow } {
  let key!: WhitelistKeyRow;
  let action: "none" | "removed" | "restored" = "none";
  let checks_count = 0;
  mutateVault((v) => {
    const idx = v.keys.findIndex((k) => k.id === keyId);
    if (idx < 0) throw new Error("Ключ не найден");
    const cur = v.keys[idx]!;
    const now = new Date().toISOString();

    if (checkStatus === "unavailable") {
      const nextChecks = cur.consecutive_unavailable_checks + 1;
      checks_count = nextChecks;
      // БС всегда остается в подписке, убирать при недоступности отключено
      v.keys[idx] = {
        ...cur,
        consecutive_unavailable_checks: nextChecks,
        include_in_sale: true,
        remove_on_unavailable: false,
        removed_from_subscriptions: false,
        removed_manually: false,
        subscription_restore_snapshot: null,
        updated_at: now,
      };
    } else {
      v.keys[idx] = {
        ...cur,
        consecutive_unavailable_checks: 0,
        include_in_sale: true,
        remove_on_unavailable: false,
        removed_from_subscriptions: false,
        removed_manually: false,
        subscription_restore_snapshot: null,
        updated_at: now,
      };
    }
    key = v.keys[idx]!;
  });
  return { action, checks_count, key };
}

export function manuallyRemoveWhitelistKeyFromSubscriptions(id: number): WhitelistKeyRow {
  let updated!: WhitelistKeyRow;
  mutateVault((v) => {
    const idx = v.keys.findIndex((k) => k.id === id);
    if (idx < 0) throw new Error("Ключ не найден");
    const cur = v.keys[idx]!;
    if (!keyHasSubscriptionPresence(cur)) {
      throw new Error("Ключ не выдаётся в подписках (не в продаже и не назначен)");
    }
    if (cur.removed_from_subscriptions) throw new Error("Ключ уже убран из подписок");
    const now = new Date().toISOString();
    updated = {
      ...cur,
      removed_from_subscriptions: true,
      removed_manually: true,
      removed_at: now,
      subscription_restore_snapshot: {
        include_in_sale: cur.include_in_sale,
        assignment_mode: cur.assignment_mode,
        assigned_user_ids: [...cur.assigned_user_ids],
      },
      updated_at: now,
    };
    v.keys[idx] = updated;
  });
  return updated!;
}

export function manuallyRestoreWhitelistKeyToSubscriptions(id: number): WhitelistKeyRow {
  let updated!: WhitelistKeyRow;
  mutateVault((v) => {
    const idx = v.keys.findIndex((k) => k.id === id);
    if (idx < 0) throw new Error("Ключ не найден");
    const cur = v.keys[idx]!;
    if (!cur.removed_from_subscriptions) throw new Error("Ключ не был убран из подписок");
    const now = new Date().toISOString();
    updated = {
      ...cur,
      removed_from_subscriptions: false,
      removed_manually: false,
      removed_at: null,
      subscription_restore_snapshot: null,
      consecutive_unavailable_checks: 0,
      updated_at: now,
    };
    v.keys[idx] = updated;
  });
  return updated!;
}

export function assignKeysToWhitelistVaultGroup(groupId: number, keyIds: number[]): WhitelistGroupRow {
  const unique = [...new Set(keyIds.map((x) => Math.floor(Number(x))).filter((n) => n > 0))];
  if (unique.length < 1) throw new Error("Выберите ключ");
  let group!: WhitelistGroupRow;
  mutateVault((v) => {
    const g = v.groups.find((x) => x.id === groupId);
    if (!g) throw new Error("Группа не найдена");
    group = g;
    for (const id of unique) {
      if (!v.keys.some((k) => k.id === id)) throw new Error(`Ключ #${id} не найден`);
    }
    const now = new Date().toISOString();
    for (const keyId of unique) {
      const idx = v.keys.findIndex((k) => k.id === keyId);
      const cur = v.keys[idx]!;
      v.keys[idx] = { ...cur, group_id: groupId, updated_at: now };
    }
    purgeEmptyGroups(v);
  });
  return group!;
}

export function createWhitelistVaultGroup(
  name: string,
  keyIds: number[],
  sourceUrl?: string | null,
  allowEmpty = false,
  notifyOnExpiry?: boolean,
  expiryNotifyDate?: string | null,
  subUploadBytes?: number | null,
  subDownloadBytes?: number | null,
  subTotalBytes?: number | null,
  subExpireAt?: number | null,
): WhitelistGroupRow {
  const trimmed = name.trim().slice(0, 120);
  if (!trimmed) throw new Error("Укажите название группы");
  const unique = [...new Set(keyIds.map((x) => Math.floor(Number(x))).filter((n) => n > 0))];
  const urlTrimmed = typeof sourceUrl === "string" && sourceUrl.trim() ? sourceUrl.trim() : null;
  if (!urlTrimmed && !allowEmpty && unique.length < 1) throw new Error("Выберите хотя бы один ключ для группы");
  let created!: WhitelistGroupRow;
  mutateVault((v) => {
    for (const id of unique) {
      if (!v.keys.some((k) => k.id === id)) throw new Error(`Ключ #${id} не найден`);
    }
    const id = v.next_group_id++;
    const now = new Date().toISOString();
    created = {
      id,
      name: trimmed,
      source_url: urlTrimmed,
      last_synced_at: urlTrimmed ? now : null,
      last_sync_status: urlTrimmed ? "ok" : null,
      last_sync_error: null,
      notify_on_expiry: Boolean(notifyOnExpiry),
      expiry_notify_date: expiryNotifyDate ? expiryNotifyDate.trim() : null,
      expiry_notified_at: null,
      sub_upload_bytes: subUploadBytes !== undefined ? subUploadBytes : null,
      sub_download_bytes: subDownloadBytes !== undefined ? subDownloadBytes : null,
      sub_total_bytes: subTotalBytes !== undefined ? subTotalBytes : null,
      sub_expire_at: subExpireAt !== undefined ? subExpireAt : null,
      remove_on_unavailable: false,
      checks_before_remove: 3,
      created_at: now,
      updated_at: now,
    };
    v.groups.push(created);
    for (const keyId of unique) {
      const idx = v.keys.findIndex((k) => k.id === keyId);
      const cur = v.keys[idx]!;
      v.keys[idx] = { ...cur, group_id: id, updated_at: now };
    }
    if (!allowEmpty) {
      purgeEmptyGroups(v);
    }
  });
  return created!;
}

export function updateWhitelistVaultGroup(
  id: number,
  patch: {
    name?: string;
    source_url?: string | null;
    last_synced_at?: string | null;
    last_sync_status?: "ok" | "fail" | "no_change" | null;
    last_sync_error?: string | null;
    remove_on_unavailable?: boolean;
    checks_before_remove?: number;
    notify_on_expiry?: boolean | null;
    expiry_notify_date?: string | null;
    expiry_notified_at?: string | null;
    sub_upload_bytes?: number | null;
    sub_download_bytes?: number | null;
    sub_total_bytes?: number | null;
    sub_expire_at?: number | null;
  },
): WhitelistGroupRow {
  let updated!: WhitelistGroupRow;
  mutateVault((v) => {
    const idx = v.groups.findIndex((g) => g.id === id);
    if (idx < 0) throw new Error("Группа не найдена");
    const cur = v.groups[idx]!;
    const checks =
      patch.checks_before_remove !== undefined
        ? Math.min(50, Math.max(1, Math.floor(Number(patch.checks_before_remove) || 3)))
        : cur.checks_before_remove;
    updated = {
      ...cur,
      name: patch.name != null ? patch.name.trim().slice(0, 120) || cur.name : cur.name,
      source_url: patch.source_url !== undefined ? patch.source_url : cur.source_url,
      last_synced_at: patch.last_synced_at !== undefined ? patch.last_synced_at : cur.last_synced_at,
      last_sync_status: patch.last_sync_status !== undefined ? patch.last_sync_status : cur.last_sync_status,
      last_sync_error: patch.last_sync_error !== undefined ? patch.last_sync_error : cur.last_sync_error,
      notify_on_expiry:
        patch.notify_on_expiry !== undefined ? Boolean(patch.notify_on_expiry) : cur.notify_on_expiry,
      expiry_notify_date:
        patch.expiry_notify_date !== undefined
          ? patch.expiry_notify_date
            ? String(patch.expiry_notify_date).trim()
            : null
          : cur.expiry_notify_date,
      expiry_notified_at:
        patch.expiry_notified_at !== undefined ? patch.expiry_notified_at : cur.expiry_notified_at,
      sub_upload_bytes:
        patch.sub_upload_bytes !== undefined ? patch.sub_upload_bytes : cur.sub_upload_bytes,
      sub_download_bytes:
        patch.sub_download_bytes !== undefined ? patch.sub_download_bytes : cur.sub_download_bytes,
      sub_total_bytes:
        patch.sub_total_bytes !== undefined ? patch.sub_total_bytes : cur.sub_total_bytes,
      sub_expire_at:
        patch.sub_expire_at !== undefined ? patch.sub_expire_at : cur.sub_expire_at,
      remove_on_unavailable: false,
      checks_before_remove: checks,
      updated_at: new Date().toISOString(),
    };
    v.groups[idx] = updated;
  });
  return updated!;
}

export function deleteWhitelistVaultGroup(
  id: number,
  opts?: { deleteKeys?: boolean } | boolean,
): { deleted_keys: number } {
  let deleted_keys = 0;
  mutateVault((v) => {
    if (!v.groups.some((g) => g.id === id)) throw new Error("Группа не найдена");
    const shouldDeleteKeys = typeof opts === "boolean" ? opts : Boolean(opts?.deleteKeys);
    const now = new Date().toISOString();
    if (shouldDeleteKeys) {
      const keyIds = new Set(v.keys.filter((k) => k.group_id === id).map((k) => k.id));
      deleted_keys = keyIds.size;
      v.keys = v.keys.filter((k) => !keyIds.has(k.id));
      v.checks = v.checks.filter((c) => !keyIds.has(c.key_id));
    } else {
      for (const k of v.keys) {
        if (k.group_id === id) {
          k.group_id = null;
          k.updated_at = now;
        }
      }
    }
    v.groups = v.groups.filter((g) => g.id !== id);
  });
  return { deleted_keys };
}

export function deleteWhitelistVaultGroupWithKeys(id: number): { deleted_keys: number } {
  return deleteWhitelistVaultGroup(id, true);
}

export function whitelistGroupForApi(g: WhitelistGroupRow, keys: WhitelistKeyRow[]): Record<string, unknown> {
  const groupKeys = keys.filter((k) => k.group_id === g.id);
  return {
    ...g,
    keys_count: groupKeys.length,
    removed_count: groupKeys.filter((k) => k.removed_from_subscriptions).length,
    unavailable_count: groupKeys.filter((k) => k.last_check_status === "unavailable").length,
  };
}

export function getWhitelistVaultKey(id: number): WhitelistKeyRow | undefined {
  return readVault().keys.find((k) => k.id === id);
}

export function getWhitelistVaultSettings(): WhitelistVaultSettings {
  return readVault().settings;
}

export function saveWhitelistVaultSettings(
  patch: Partial<Omit<WhitelistVaultSettings, "purchase" | "instruction">> & {
    purchase?: Partial<WhitelistVaultSettings["purchase"]>;
    instruction?: Partial<WhitelistVaultSettings["instruction"]>;
  },
): WhitelistVaultSettings {
  let out = getWhitelistVaultSettings();
  mutateVault((v) => {
    const merged = { ...v.settings, ...patch };
    if (patch.purchase) merged.purchase = { ...v.settings.purchase, ...patch.purchase };
    if (patch.instruction) merged.instruction = { ...v.settings.instruction, ...patch.instruction };
    v.settings = normalizeSettings(merged);
    if (!v.settings.enabled) {
      v.settings.auto_check_enabled = false;
      v.settings.purchase.sale_enabled = false;
    }
    out = v.settings;
  });
  return out;
}

export function saveWhitelistPurchaseSettings(
  patch: Partial<WhitelistVaultSettings["purchase"]>,
): WhitelistVaultSettings["purchase"] {
  let out = getWhitelistVaultSettings().purchase;
  mutateVault((v) => {
    v.settings.purchase = normalizePurchaseSettings({ ...v.settings.purchase, ...patch });
    if (!v.settings.enabled) v.settings.purchase.sale_enabled = false;
    out = v.settings.purchase;
  });
  return out;
}

export function saveWhitelistInstructionSettings(
  patch: Partial<WhitelistVaultSettings["instruction"]>,
): WhitelistVaultSettings["instruction"] {
  let out = getWhitelistVaultSettings().instruction;
  mutateVault((v) => {
    v.settings.instruction = normalizeInstructionSettings({ ...v.settings.instruction, ...patch });
    out = v.settings.instruction;
  });
  return out;
}

export function isWhitelistPurchaseVisible(): boolean {
  const s = getWhitelistVaultSettings();
  if (!s.enabled || !s.purchase.sale_enabled) return false;
  if (s.purchase.price_rub <= 0) return false;
  return countSaleWhitelistKeys() > 0;
}


export function whitelistVaultStats(): {
  total: number;
  available: number;
  unavailable: number;
  unstable: number;
  never: number;
  assigned_users: number;
  last_auto_run_at: string | null;
  enabled: boolean;
} {
  const keys = listWhitelistVaultKeys();
  const settings = getWhitelistVaultSettings();
  return {
    total: keys.length,
    available: keys.filter((k) => k.last_check_status === "available").length,
    unavailable: keys.filter((k) => k.last_check_status === "unavailable").length,
    unstable: keys.filter((k) => k.last_check_status === "unstable").length,
    never: keys.filter((k) => k.last_check_status === "never").length,
    assigned_users: countUsersWithWhitelistConnected(),
    last_auto_run_at: settings.last_auto_run_at,
    enabled: settings.enabled,
  };
}

function rowFromUri(
  id: number,
  name: string,
  raw_uri: string,
  opts: {
    active?: boolean;
    include_in_sale?: boolean;
    notify_on_fail?: boolean;
    source_type?: WhitelistSourceType;
    assignment_mode?: WhitelistAssignmentMode;
    assigned_user_ids?: number[];
    client_json?: string | null;
    notify_on_expiry?: boolean;
    expiry_notify_date?: string | null;
    expiry_notified_at?: string | null;
  },
): WhitelistKeyRow {
  const parsed = parseProxyUri(raw_uri)!;
  const now = new Date().toISOString();
  const mode = opts.assignment_mode ?? "none";
  const client_json =
    typeof opts.client_json === "string" && opts.client_json.trim() ? opts.client_json.trim() : null;
  return {
    id,
    name: name.trim().slice(0, 120) || defaultNameFromUri(raw_uri),
    raw_uri,
    masked_uri: maskProxyUri(raw_uri),
    source_type: opts.source_type ?? "manual_vless",
    client_json,
    active: opts.active !== false,
    include_in_sale: true,
    assignment_mode: mode,
    assigned_user_ids: mode === "selected" ? normalizeUserIds(opts.assigned_user_ids) : [],
    last_check_at: null,
    last_check_status: "never",
    last_check_latency_ms: null,
    last_error: null,
    unavailable_since: null,
    notify_on_fail: opts.notify_on_fail !== false,
    group_id: null,
    notify_on_expiry: opts.notify_on_expiry === true,
    expiry_notify_date: opts.expiry_notify_date ? String(opts.expiry_notify_date).trim() : null,
    expiry_notified_at: opts.expiry_notified_at ?? null,
    remove_on_unavailable: false,
    checks_before_remove: 3,
    consecutive_unavailable_checks: 0,
    removed_from_subscriptions: false,
    removed_manually: false,
    removed_at: null,
    subscription_restore_snapshot: null,
    last_notified_status: null,
    last_notify_at: null,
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
    created_at: now,
    updated_at: now,
  };
}

export function createWhitelistVaultKey(input: {
  name: string;
  raw_uri: string;
  active?: boolean;
  include_in_sale?: boolean;
  notify_on_fail?: boolean;
  source_type?: WhitelistSourceType;
  assignment_mode?: WhitelistAssignmentMode;
  assigned_user_ids?: number[];
  client_json?: string | null;
}): WhitelistKeyRow {
  const uri = input.raw_uri.trim();
  const existingKeys = listWhitelistVaultKeys();
  const existing = existingKeys.find((k) => k.raw_uri.trim().toLowerCase() === uri.toLowerCase());
  if (existing) {
    // Повторный JSON-импорт: обновляем полный профиль, чтобы Happ получил routing/xhttp.extra.
    if (input.client_json != null || input.source_type === "json_import") {
      return updateWhitelistVaultKey(existing.id, {
        name: input.name,
        client_json: input.client_json ?? existing.client_json,
        active: input.active,
        include_in_sale: input.include_in_sale,
        notify_on_fail: input.notify_on_fail,
        assignment_mode: input.assignment_mode,
        assigned_user_ids: input.assigned_user_ids,
      });
    }
    throw new Error("Такой ключ уже есть в белых списках");
  }
  if (!parseProxyUri(uri)) throw new Error("Некорректная ссылка (vless:// или hysteria2://)");
  let created!: WhitelistKeyRow;
  mutateVault((v) => {
    const id = v.next_key_id++;
    created = rowFromUri(id, input.name, uri, input);
    v.keys.push(created);
  });
  syncWhitelistHappForAssignment(created!.assignment_mode, created!.assigned_user_ids, []);
  return created!;
}

export function updateWhitelistVaultKey(
  id: number,
  patch: {
    name?: string;
    raw_uri?: string;
    active?: boolean;
    include_in_sale?: boolean;
    notify_on_fail?: boolean;
    assignment_mode?: WhitelistAssignmentMode;
    assigned_user_ids?: number[];
    client_json?: string | null;
    remove_on_unavailable?: boolean;
    checks_before_remove?: number;
    notify_on_expiry?: boolean | null;
    expiry_notify_date?: string | null;
    expiry_notified_at?: string | null;
  },
): WhitelistKeyRow {
  let updated!: WhitelistKeyRow;
  let prevAssignedIds: number[] = [];
  mutateVault((v) => {
    const idx = v.keys.findIndex((k) => k.id === id);
    if (idx < 0) throw new Error("Ключ не найден");
    const cur = v.keys[idx]!;
    const raw_uri = patch.raw_uri != null ? patch.raw_uri.trim() : cur.raw_uri;
    if (patch.raw_uri != null) {
      const dup = v.keys.some((k) => k.id !== id && k.raw_uri.trim().toLowerCase() === raw_uri.toLowerCase());
      if (dup) throw new Error("Такой ключ уже есть в белых списках");
      if (!parseProxyUri(raw_uri)) throw new Error("Некорректная ссылка (vless:// или hysteria2://)");
    }
    const parsed = parseProxyUri(raw_uri)!;
    let mode = patch.assignment_mode ?? cur.assignment_mode;
    let assignedIds =
      mode === "selected" ? normalizeUserIds(patch.assigned_user_ids ?? cur.assigned_user_ids) : [];
    if (patch.assignment_mode !== undefined || patch.assigned_user_ids !== undefined) {
      prevAssignedIds = cur.assignment_mode === "selected" ? [...cur.assigned_user_ids] : [];
      const resolved = resolveAssignmentMode(mode, assignedIds);
      mode = resolved.mode;
      assignedIds = resolved.userIds;
    }
    const client_json =
      patch.client_json !== undefined
        ? typeof patch.client_json === "string" && patch.client_json.trim()
          ? patch.client_json.trim()
          : null
        : cur.client_json;
    updated = {
      ...cur,
      name: patch.name != null ? patch.name.trim().slice(0, 120) || cur.name : cur.name,
      raw_uri,
      masked_uri: maskProxyUri(raw_uri),
      client_json,
      active: patch.active !== undefined ? patch.active !== false : cur.active,
      include_in_sale: true,
      notify_on_fail: patch.notify_on_fail !== undefined ? patch.notify_on_fail !== false : cur.notify_on_fail,
      notify_on_expiry:
        patch.notify_on_expiry !== undefined ? Boolean(patch.notify_on_expiry) : cur.notify_on_expiry,
      expiry_notify_date:
        patch.expiry_notify_date !== undefined
          ? patch.expiry_notify_date
            ? String(patch.expiry_notify_date).trim()
            : null
          : cur.expiry_notify_date,
      expiry_notified_at:
        patch.expiry_notified_at !== undefined ? patch.expiry_notified_at : cur.expiry_notified_at,
      remove_on_unavailable: false,
      checks_before_remove: 3,
      removed_from_subscriptions: false,
      assignment_mode: mode,
      assigned_user_ids: assignedIds,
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
      updated_at: new Date().toISOString(),
    };
    v.keys[idx] = updated;
  });
  if (patch.assignment_mode !== undefined || patch.assigned_user_ids !== undefined) {
    syncWhitelistHappForAssignment(updated!.assignment_mode, updated!.assigned_user_ids, prevAssignedIds);
  }
  return updated!;
}

export function deleteWhitelistVaultKey(id: number): void {
  mutateVault((v) => {
    v.keys = v.keys.filter((k) => k.id !== id);
    v.checks = v.checks.filter((c) => c.key_id !== id);
    purgeEmptyGroups(v);
  });
}

export function bulkDeleteWhitelistVaultKeys(ids: number[]): { deleted: number } {
  const unique = [...new Set(ids.map((x) => Math.floor(Number(x))).filter((n) => n > 0))];
  if (unique.length === 0) throw new Error("Выберите ключи");
  const idSet = new Set(unique);
  let deleted = 0;
  mutateVault((v) => {
    const before = v.keys.length;
    v.keys = v.keys.filter((k) => !idSet.has(k.id));
    deleted = before - v.keys.length;
    v.checks = v.checks.filter((c) => !idSet.has(c.key_id));
    purgeEmptyGroups(v);
  });
  return { deleted };
}

export function deleteAllWhitelistVaultKeys(): { deleted: number } {
  let deleted = 0;
  mutateVault((v) => {
    deleted = v.keys.length;
    v.keys = [];
    v.checks = [];
  });
  return { deleted };
}

export function setWhitelistVaultKeyAssignment(
  id: number,
  mode: WhitelistAssignmentMode,
  userIds?: number[],
): WhitelistKeyRow {
  return updateWhitelistVaultKey(id, {
    assignment_mode: mode,
    assigned_user_ids: userIds,
  });
}

export function bulkRenameWhitelistVaultKeys(
  ids: number[],
  remark: string,
): { updated: number; errors: string[] } {
  const name = remark.trim().slice(0, 120);
  if (!name) throw new Error("Укажите название");
  const unique = [...new Set(ids.map((x) => Math.floor(Number(x))).filter((n) => n > 0))];
  if (unique.length === 0) throw new Error("Выберите ключи");
  let updated = 0;
  const errors: string[] = [];
  for (const id of unique) {
    try {
      const key = getWhitelistVaultKey(id);
      if (!key) {
        errors.push(`Ключ #${id}: не найден`);
        continue;
      }
      const nextUri = setProxyUriRemark(key.raw_uri, name);
      if (!nextUri) {
        errors.push(`Ключ #${id}: не удалось обновить ссылку`);
        continue;
      }
      updateWhitelistVaultKey(id, { name, raw_uri: nextUri });
      updated += 1;
    } catch (e) {
      errors.push(`Ключ #${id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { updated, errors };
}

export function bulkAssignWhitelistVaultKeys(
  ids: number[],
  mode: WhitelistAssignmentMode,
  userIds?: number[],
): { updated: number; errors: string[] } {
  if (mode !== "none" && mode !== "all" && mode !== "selected" && mode !== "purchasers") {
    throw new Error("Некорректный режим назначения");
  }
  if (mode === "selected" && (!userIds || userIds.length === 0)) {
    throw new Error("Выберите пользователей");
  }
  const unique = [...new Set(ids.map((x) => Math.floor(Number(x))).filter((n) => n > 0))];
  if (unique.length === 0) throw new Error("Выберите ключи");
  let updated = 0;
  const errors: string[] = [];
  for (const id of unique) {
    try {
      if (!getWhitelistVaultKey(id)) {
        errors.push(`Ключ #${id}: не найден`);
        continue;
      }
      setWhitelistVaultKeyAssignment(id, mode, userIds);
      updated += 1;
    } catch (e) {
      errors.push(`Ключ #${id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { updated, errors };
}

export function setWhitelistVaultKeyChecking(id: number): void {
  mutateVault((v) => {
    const k = v.keys.find((x) => x.id === id);
    if (!k) return;
    k.last_check_status = "checking";
    k.updated_at = new Date().toISOString();
  });
}

/** Сброс результата проверки после ротации параметров соединения (см. configVault). */
export function resetWhitelistVaultKeyCheckState(id: number): void {
  mutateVault((v) => {
    const k = v.keys.find((x) => x.id === id);
    if (!k) return;
    k.last_check_at = null;
    k.last_check_status = "never";
    k.last_check_latency_ms = null;
    k.last_error = null;
    k.unavailable_since = null;
    k.updated_at = new Date().toISOString();
  });
}

export function applyWhitelistVaultCheckResult(
  keyId: number,
  result: {
    status: "available" | "unavailable" | "unstable";
    attempts_total: number;
    attempts_success: number;
    attempts_failed: number;
    avg_latency_ms: number | null;
    min_latency_ms: number | null;
    max_latency_ms: number | null;
    error_message: string | null;
    triggered_by: "manual" | "auto";
    notification_sent: boolean;
  },
): { key: WhitelistKeyRow; check: WhitelistKeyCheckRow; prev_status: VlessCheckStatus } {
  let key!: WhitelistKeyRow;
  let check!: WhitelistKeyCheckRow;
  let prev_status: VlessCheckStatus = "never";
  mutateVault((v) => {
    const idx = v.keys.findIndex((k) => k.id === keyId);
    if (idx < 0) throw new Error("Ключ не найден");
    const cur = v.keys[idx]!;
    prev_status = cur.last_check_status;
    const now = new Date().toISOString();
    const isUnavailable = result.status === "unavailable";
    const wasUnavailable = cur.last_check_status === "unavailable";
    v.keys[idx] = {
      ...cur,
      last_check_at: now,
      last_check_status: result.status,
      last_check_latency_ms: result.avg_latency_ms,
      last_error: result.error_message,
      unavailable_since: isUnavailable
        ? wasUnavailable && cur.unavailable_since
          ? cur.unavailable_since
          : now
        : null,
      updated_at: now,
    };
    key = v.keys[idx]!;
    const checkId = v.next_check_id++;
    check = {
      id: checkId,
      key_id: keyId,
      checked_at: now,
      attempts_total: result.attempts_total,
      attempts_success: result.attempts_success,
      attempts_failed: result.attempts_failed,
      avg_latency_ms: result.avg_latency_ms,
      min_latency_ms: result.min_latency_ms,
      max_latency_ms: result.max_latency_ms,
      status: result.status,
      error_message: result.error_message,
      triggered_by: result.triggered_by,
      notification_sent: result.notification_sent,
    };
    v.checks.unshift(check);
    if (v.checks.length > 5000) v.checks.length = 5000;
  });
  return { key, check, prev_status };
}

export function updateWhitelistVaultNotifyState(
  keyId: number,
  patch: { last_notified_status: VlessCheckStatus | null; last_notify_at: string | null },
): void {
  mutateVault((v) => {
    const idx = v.keys.findIndex((k) => k.id === keyId);
    if (idx < 0) return;
    v.keys[idx] = {
      ...v.keys[idx]!,
      last_notified_status: patch.last_notified_status,
      last_notify_at: patch.last_notify_at,
      updated_at: new Date().toISOString(),
    };
  });
}

export function listWhitelistVaultChecks(keyId: number, limit = 50): WhitelistKeyCheckRow[] {
  return readVault()
    .checks.filter((c) => c.key_id === keyId)
    .sort((a, b) => (a.checked_at < b.checked_at ? 1 : -1))
    .slice(0, Math.min(100, Math.max(1, limit)));
}

export function purgeWhitelistVaultChecksOlderThanDays(days: number): number {
  const cutoff = Date.now() - days * 86400000;
  let removed = 0;
  mutateVault((v) => {
    const before = v.checks.length;
    v.checks = v.checks.filter((c) => {
      const t = Date.parse(c.checked_at);
      return Number.isFinite(t) && t >= cutoff;
    });
    removed = before - v.checks.length;
  });
  return removed;
}

function resolveCustomWhitelistKeyName(
  names: Record<string, string> | undefined,
  uri: string,
  line: string,
  parsed: NonNullable<ReturnType<typeof parseProxyUri>>,
): string | undefined {
  if (!names) return undefined;
  for (const k of [uri, line]) {
    if (!k) continue;
    if (names[k]?.trim()) return names[k].trim();
    const noHash = k.includes("#") ? k.slice(0, k.indexOf("#")).trim() : k.trim();
    if (names[noHash]?.trim()) return names[noHash].trim();
    try {
      const dec = decodeURIComponent(k);
      if (names[dec]?.trim()) return names[dec].trim();
      const decNoHash = decodeURIComponent(noHash);
      if (names[decNoHash]?.trim()) return names[decNoHash].trim();
    } catch {}
  }
  const fullSig = proxyConfigSignature(parsed);
  if (names[fullSig]?.trim()) return names[fullSig].trim();
  const proto = (parsed.protocol || "").toLowerCase();
  const sig = `${parsed.address}:${parsed.port}:${parsed.uuid || ""}`.toLowerCase();
  if (names[sig]?.trim()) return names[sig].trim();
  const protoSig = `${proto}:${sig}`;
  if (names[protoSig]?.trim()) return names[protoSig].trim();
  return undefined;
}

export function importWhitelistVaultUris(
  lines: string[],
  opts: {
    name_prefix?: string;
    active?: boolean;
    include_in_sale?: boolean;
    notify_on_fail?: boolean;
    source_type?: WhitelistSourceType;
    assignment_mode?: WhitelistAssignmentMode;
    assigned_user_ids?: number[];
    group_id?: number | null;
    names?: Record<string, string>;
    notify_on_expiry?: boolean;
    expiry_notify_date?: string | null;
  },
): { added: number; skipped_duplicates: number; errors: string[]; key_ids: number[] } {
  const prefix = String(opts.name_prefix ?? "").trim();
  let added = 0;
  let skipped_duplicates = 0;
  const errors: string[] = [];
  const key_ids: number[] = [];
  mutateVault((v) => {
    const seen = new Set(v.keys.map((k) => k.raw_uri.trim().toLowerCase()));
    let n = 0;
    for (const line of lines) {
      const uri = line.trim();
      if (!uri) continue;
      n += 1;
      if (!isValidWhitelistVaultUri(uri)) {
        errors.push(`Строка ${n}: некорректная ссылка (ожидается vless:// или hysteria2://)`);
        continue;
      }
      const parsed = parseProxyUri(uri);
      if (!parsed) {
        errors.push(`Строка ${n}: не удалось разобрать ссылку`);
        continue;
      }
      const customName = resolveCustomWhitelistKeyName(opts.names, uri, line, parsed);
      const name = customName?.trim()
        ? customName.trim().slice(0, 120)
        : prefix
          ? `${prefix} ${n}`.slice(0, 120)
          : defaultNameFromUri(uri, `Белый список`);
      const effectiveUri = setProxyUriRemark(uri, name) ?? uri;
      const key = effectiveUri.toLowerCase();
      const noHash = key.includes("#") ? key.slice(0, key.indexOf("#")) : key;
      const rawNoHash = uri.includes("#") ? uri.slice(0, uri.indexOf("#")).toLowerCase() : uri.toLowerCase();

      // Check if this key already exists in whitelist
      const existingKey = v.keys.find((k) => {
        const kKey = k.raw_uri.trim().toLowerCase();
        const kNoHash = kKey.includes("#") ? kKey.slice(0, kKey.indexOf("#")) : kKey;
        if (kKey === key || kNoHash === noHash || kNoHash === rawNoHash) return true;
        const kParsed = parseProxyUri(k.raw_uri);
        if (kParsed && areProxyConfigsEquivalent(kParsed, parsed)) {
          return true;
        }
        return false;
      });

      if (existingKey) {
        let changed = false;
        if (customName?.trim() && existingKey.name !== name) {
          existingKey.name = name;
          existingKey.raw_uri = effectiveUri;
          existingKey.masked_uri = maskProxyUri(effectiveUri);
          changed = true;
        }
        if (opts.group_id != null && existingKey.group_id !== opts.group_id) {
          existingKey.group_id = opts.group_id;
          changed = true;
        }
        if (opts.notify_on_expiry !== undefined && existingKey.notify_on_expiry !== opts.notify_on_expiry) {
          existingKey.notify_on_expiry = opts.notify_on_expiry;
          existingKey.expiry_notify_date = opts.expiry_notify_date ? String(opts.expiry_notify_date).trim() : null;
          existingKey.expiry_notified_at = null;
          changed = true;
        }
        if (changed) {
          existingKey.updated_at = new Date().toISOString();
        }
        key_ids.push(existingKey.id);
        skipped_duplicates += 1;
        continue;
      }

      if (seen.has(key) || seen.has(noHash)) {
        skipped_duplicates += 1;
        continue;
      }
      seen.add(key);
      seen.add(noHash);
      const id = v.next_key_id++;
      const row = rowFromUri(id, name, effectiveUri, {
        active: opts.active,
        notify_on_fail: opts.notify_on_fail,
        source_type: opts.source_type ?? "manual_vless",
        assignment_mode: opts.assignment_mode,
        assigned_user_ids: opts.assigned_user_ids,
        notify_on_expiry: opts.notify_on_expiry,
        expiry_notify_date: opts.expiry_notify_date,
      });
      if (opts.group_id != null) {
        row.group_id = opts.group_id;
      }
      v.keys.push(row);
      key_ids.push(id);
      added += 1;
    }
  });
  return { added, skipped_duplicates, errors, key_ids };
}

export function whitelistKeyForApi(
  k: WhitelistKeyRow,
  includeRaw = false,
  groupsById?: Map<number, WhitelistGroupRow>,
): Record<string, unknown> {
  const group =
    k.group_id != null
      ? groupsById?.get(k.group_id) ?? getWhitelistVaultGroup(k.group_id)
      : null;
  const autoRemove = getWhitelistAutoRemoveSettings(k, group);
  const base: Record<string, unknown> = {
    ...k,
    assigned_users_count: assignedUsersCount(k),
    assignment_label: assignmentLabel(k),
    group_name: group?.name ?? null,
    effective_remove_on_unavailable: autoRemove.remove_on_unavailable,
    effective_checks_before_remove: autoRemove.checks_before_remove,
  };
  if (!includeRaw) {
    delete base.raw_uri;
    // parsed_uuid оставляем — нужен для поиска ключей БС по UUID из JSON
    delete base.parsed_public_key;
    delete base.parsed_short_id;
    // client_json тяжёлый — в списке не отдаём
    delete base.client_json;
  }
  return base;
}

