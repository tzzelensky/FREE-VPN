import {
type ConfigVaultCascadeConfig,
type ConfigVaultGroupRow,
type ConfigVaultSettings,
type ConfigVaultSubscriptionMode,
type ConfigVaultViaConfig,
type VlessCheckStatus,
type VlessKeyCheckRow,
type VlessKeyRow
} from "./configVaultTypes.js";
import { encryptSecret } from "./crypto.js";
import { formatKeyNameWithAi } from "./configVaultGeminiChecker.js";
import {
maskProxyUri,
parseProxyUri,setProxyUriRemark
} from "./configVaultUri.js";
import {
ensureKkPanelLabel,
normalizeSubscriptionMode,
normalizeUserIds,
normalizeViaConfig,
viaConfigForApi,
normalizeCascadeConfig,
cascadeConfigForApi,
normalizeSettings,
usersCountLabel,
} from "./vault/configVaultNormalizers.js";
import { mutateVault,mutateVaultDeferred,readVault,type VaultFile } from "./vault/configVaultStore.js";
import {
getGeminiSyncProgress,
startConfigVaultGeminiSync,
syncConfigVaultGeminiTags,
type GeminiSyncProgress,
} from "./vault/configVaultGeminiSync.js";
import {
AUTO_SPEED_DISPLAY_LABEL,
buildAutoSpeedSubscriptionLinkForUser,
buildVaultSubscriptionLinkForKey,
compareVaultKeysBySpeed,
configVaultLinksCountForUser,
configVaultLinksForUser,
configVaultStats,
configVaultSubscriptionLabel,
countAvailableSubscriptionVaultKeys,
effectiveVaultKeyLatency,
filterAndSortConfigVaultKeysForUser,
getCascadeOnlyGroupIds,
getEffectiveSubscriptionVaultKeys,
isAiKey,
isKeyInCascadeOnlyGroup,
isKeyInSubscriptions,
rowFromUri,
sanitizeClientJsonForStorage,
selectFastestVaultKeyForAutoSpeed,
subscriptionUrisFromVault,
subscriptionUsersCount,
subscriptionVaultUrisForUser,
userReceivesConfigVaultKey,
type ConfigVaultSubscriptionLink,
} from "./vault/configVaultSubscriptionLinks.js";

export {
  importConfigVaultKeys,
  importConfigVaultUrisAsPanel,
  vaultKeyForApi,
  importMigratedWhitelistVaultEntries,
} from "./vault/configVaultImports.js";

export {
  ensureKkPanelLabel,
  viaConfigForApi,
  cascadeConfigForApi,
  normalizeSubscriptionMode,
  normalizeUserIds,
  usersCountLabel,
  normalizeViaConfig,
  normalizeCascadeConfig,
  normalizeSettings,
  getGeminiSyncProgress,
  startConfigVaultGeminiSync,
  syncConfigVaultGeminiTags,
  type GeminiSyncProgress,
  AUTO_SPEED_DISPLAY_LABEL,
  buildAutoSpeedSubscriptionLinkForUser,
  buildVaultSubscriptionLinkForKey,
  compareVaultKeysBySpeed,
  configVaultLinksCountForUser,
  configVaultLinksForUser,
  configVaultStats,
  configVaultSubscriptionLabel,
  countAvailableSubscriptionVaultKeys,
  effectiveVaultKeyLatency,
  filterAndSortConfigVaultKeysForUser,
  getCascadeOnlyGroupIds,
  getEffectiveSubscriptionVaultKeys,
  isAiKey,
  isKeyInCascadeOnlyGroup,
  isKeyInSubscriptions,
  rowFromUri,
  sanitizeClientJsonForStorage,
  selectFastestVaultKeyForAutoSpeed,
  subscriptionUrisFromVault,
  subscriptionUsersCount,
  subscriptionVaultUrisForUser,
  userReceivesConfigVaultKey,
  type ConfigVaultSubscriptionLink,
};

export function listConfigVaultKeys(): VlessKeyRow[] {
  return [...readVault().keys].sort((a, b) => b.id - a.id);
}

export function listConfigVaultGroups(): ConfigVaultGroupRow[] {
  return [...readVault().groups].sort((a, b) => a.id - b.id);
}

export function getConfigVaultGroup(id: number): ConfigVaultGroupRow | undefined {
  return readVault().groups.find((g) => g.id === id);
}

function purgeEmptyGroups(v: VaultFile): void {
  const used = new Set(
    v.keys.map((k) => k.group_id).filter((id): id is number => id != null && id > 0),
  );
  v.groups = v.groups.filter((g) => used.has(g.id) || Boolean(g.source_url));
}

export function getConfigVaultKey(id: number): VlessKeyRow | undefined {
  return readVault().keys.find((k) => k.id === id);
}

export function getConfigVaultSettings(): ConfigVaultSettings {
  return readVault().settings;
}

export type CascadeConfigPatch = Partial<ConfigVaultCascadeConfig> & {
  /** Открытый SSH-пароль для шифрования (необязательно; если не передан — сохраняется старый). */
  ssh_password?: string;
  /** Явно очистить сохранённый SSH-пароль. */
  clear_ssh_password?: boolean;
};

export function saveConfigVaultSettings(
  patch: Partial<Omit<ConfigVaultSettings, "via_config" | "cascade">> & {
    via_config?: Partial<ConfigVaultViaConfig>;
    cascade?: CascadeConfigPatch;
  },
): ConfigVaultSettings {
  let out = getConfigVaultSettings();
  mutateVault((v) => {
    const prev = v.settings;
    let nextVia = prev.via_config;
    if (patch.via_config !== undefined) {
      const merged: Record<string, unknown> = { ...prev.via_config };
      if (patch.via_config.raw !== undefined) merged.raw = patch.via_config.raw;
      if (patch.via_config.check_only_via !== undefined) merged.check_only_via = patch.via_config.check_only_via;
      if (patch.via_config.try_refresh_subscription !== undefined) {
        merged.try_refresh_subscription = patch.via_config.try_refresh_subscription;
      }
      if (patch.via_config.subscription_refresh_tg_id !== undefined) {
        merged.subscription_refresh_tg_id = patch.via_config.subscription_refresh_tg_id;
      }
      if (patch.via_config.check_servers !== undefined) {
        merged.check_servers = patch.via_config.check_servers;
      }
      nextVia = normalizeViaConfig(merged);
    }
    let nextCascade = prev.cascade;
    if (patch.cascade !== undefined) {
      const cp = patch.cascade;
      const merged: Record<string, unknown> = { ...prev.cascade };
      const copyFields: Array<keyof ConfigVaultCascadeConfig> = [
        "enabled",
        "server_id",
        "host",
        "ssh_port",
        "ssh_user",
        "ssh_host_key_sha256",
        "auto_port",
        "main_port",
        "ai_port",
        "api_port",
        "sni",
        "reality_public_key",
        "reality_short_id",
        "fingerprint",
        "max_trials",
        "key_ids",
        "auto_entry_enabled",
        "ai_entry_enabled",
        "hide_direct_vault_keys",
        "cascade_panel_servers",
        "memory_limit_mb",
        "auto_label",
        "main_label",
        "ai_label",
        "last_synced_at",
        "last_sync_status",
        "last_sync_error",
        "last_synced_outbounds_count",
        "last_synced_ai_outbounds_count",
        "last_synced_users_count",
        "last_synced_trial_keys",
      ];
      for (const f of copyFields) {
        if (cp[f] !== undefined) merged[f] = cp[f];
      }
      if (cp.reality_private_key !== undefined && String(cp.reality_private_key).trim() !== "") {
        merged.reality_private_key = String(cp.reality_private_key).trim();
      }
      if (cp.ssh_password_enc !== undefined) {
        merged.ssh_password_enc = cp.ssh_password_enc;
      } else if (cp.clear_ssh_password) {
        merged.ssh_password_enc = "";
      } else if (typeof cp.ssh_password === "string" && cp.ssh_password.trim() !== "") {
        merged.ssh_password_enc = encryptSecret(cp.ssh_password);
      }
      nextCascade = normalizeCascadeConfig(merged);
    }
    const { via_config: _ignoredVia, cascade: _ignoredCascade, ...rawRest } =
      patch as Partial<ConfigVaultSettings>;
    const cleanRest = Object.fromEntries(
      Object.entries(rawRest).filter(([, val]) => val !== undefined),
    ) as Partial<ConfigVaultSettings>;
    v.settings = normalizeSettings({ ...prev, ...cleanRest, via_config: nextVia, cascade: nextCascade });
    out = v.settings;
  });
  return out;
}


export function createConfigVaultKey(input: {
  name: string;
  raw_uri: string;
  active?: boolean;
  notify_on_fail?: boolean;
  added_to_subscriptions?: boolean;
  subscription_mode?: ConfigVaultSubscriptionMode;
  subscription_user_ids?: number[];
  client_json?: string | null;
  notify_on_expiry?: boolean;
  expiry_notify_date?: string | null;
  whitelist_only?: boolean;
}): VlessKeyRow {
  const uri = input.raw_uri.trim();
  const existing = listConfigVaultKeys().map((k) => k.raw_uri);
  if (existing.some((x) => x.trim().toLowerCase() === uri.toLowerCase())) {
    throw new Error("Такой ключ уже есть в хранилище");
  }
  const parsed = parseProxyUri(uri);
  if (!parsed) throw new Error("Некорректная ссылка");
  let created!: VlessKeyRow;
  mutateVault((v) => {
    const id = v.next_key_id++;
    const isWl = input.whitelist_only === true;
    const addedToSubs =
      input.added_to_subscriptions !== undefined ? input.added_to_subscriptions : isWl;
    created = rowFromUri(id, input.name, uri, {
      active: input.active,
      notify_on_fail: input.notify_on_fail,
      added_to_subscriptions: addedToSubs,
      subscription_mode: input.subscription_mode,
      subscription_user_ids: input.subscription_user_ids,
      client_json: input.client_json,
      notify_on_expiry: input.notify_on_expiry,
      expiry_notify_date: input.expiry_notify_date,
      whitelist_only: isWl,
    });
    v.keys.push(created);
  });
  return created!;
}

/** Создать или обновить client_json у существующего ключа с тем же URI. */
export function upsertConfigVaultKeyFromJsonImport(input: {
  name: string;
  raw_uri: string;
  active?: boolean;
  notify_on_fail?: boolean;
  client_json?: string | null;
  whitelist_only?: boolean;
}): { key: VlessKeyRow; created: boolean } {
  const uri = input.raw_uri.trim();
  const existing = listConfigVaultKeys().find((k) => k.raw_uri.trim().toLowerCase() === uri.toLowerCase());
  if (!existing) {
    return {
      key: createConfigVaultKey(input),
      created: true,
    };
  }
  const client_json =
    typeof input.client_json === "string" && input.client_json.trim()
      ? sanitizeClientJsonForStorage(input.client_json.trim())
      : existing.client_json;
  let updated!: VlessKeyRow;
  mutateVault((v) => {
    const idx = v.keys.findIndex((k) => k.id === existing.id);
    if (idx < 0) throw new Error("Ключ не найден");
    const cur = v.keys[idx]!;
    const nextWl = input.whitelist_only !== undefined ? input.whitelist_only === true : Boolean(cur.whitelist_only);
    updated = {
      ...cur,
      name: input.name.trim().slice(0, 120) || cur.name,
      active: input.active !== undefined ? input.active !== false : cur.active,
      notify_on_fail: input.notify_on_fail !== undefined ? input.notify_on_fail !== false : cur.notify_on_fail,
      whitelist_only: nextWl,
      added_to_subscriptions: nextWl && !cur.added_to_subscriptions ? true : cur.added_to_subscriptions,
      auto_removed_from_subs: nextWl && !cur.added_to_subscriptions ? false : cur.auto_removed_from_subs,
      client_json,
      updated_at: new Date().toISOString(),
    };
    v.keys[idx] = updated;
  });
  return { key: updated!, created: false };
}

export function updateConfigVaultKey(
  id: number,
  patch: {
    name?: string;
    raw_uri?: string;
    active?: boolean;
    notify_on_fail?: boolean;
    subscription_mode?: ConfigVaultSubscriptionMode;
    subscription_user_ids?: number[];
    notify_on_expiry?: boolean | null;
    expiry_notify_date?: string | null;
    expiry_notified_at?: string | null;
    original_name?: string | null;
    country_code?: string | null;
    auto_removed_from_subs?: boolean;
    added_to_subscriptions?: boolean;
    whitelist_only?: boolean;
  },
): VlessKeyRow {
  let updated!: VlessKeyRow;
  mutateVault((v) => {
    const idx = v.keys.findIndex((k) => k.id === id);
    if (idx < 0) throw new Error("Ключ не найден");
    const cur = v.keys[idx]!;
    const raw_uri = patch.raw_uri != null ? patch.raw_uri.trim() : cur.raw_uri;
    if (patch.raw_uri != null) {
      const dup = v.keys.some((k) => k.id !== id && k.raw_uri.trim().toLowerCase() === raw_uri.toLowerCase());
      if (dup) throw new Error("Такой ключ уже есть в хранилище");
      const parsed = parseProxyUri(raw_uri);
      if (!parsed) throw new Error("Некорректная ссылка");
    }
    const nextName = patch.name != null ? patch.name.trim().slice(0, 120) || cur.name : cur.name;
    let nextUri = raw_uri;
    if (patch.name != null && patch.raw_uri == null) {
      const withRemark = setProxyUriRemark(raw_uri, nextName);
      if (withRemark) nextUri = withRemark;
    }
    const parsed = parseProxyUri(nextUri)!;
    let subscription_mode = patch.subscription_mode ?? cur.subscription_mode;
    let subscription_user_ids = cur.subscription_user_ids;
    if (patch.subscription_mode !== undefined || patch.subscription_user_ids !== undefined) {
      subscription_mode = patch.subscription_mode ?? cur.subscription_mode;
      subscription_user_ids =
        subscription_mode === "selected"
          ? normalizeUserIds(patch.subscription_user_ids ?? cur.subscription_user_ids)
          : [];
    }
    const nextWhitelistOnly =
      patch.whitelist_only !== undefined ? Boolean(patch.whitelist_only) : Boolean(cur.whitelist_only);
    const turnedOnWhitelist = patch.whitelist_only === true && !cur.whitelist_only;
    const nextAdded =
      patch.added_to_subscriptions !== undefined
        ? Boolean(patch.added_to_subscriptions)
        : turnedOnWhitelist
          ? true
          : cur.added_to_subscriptions;
    const nextAutoRemoved =
      patch.auto_removed_from_subs !== undefined
        ? Boolean(patch.auto_removed_from_subs)
        : turnedOnWhitelist
          ? false
          : cur.auto_removed_from_subs;
    updated = {
      ...cur,
      name: nextName,
      raw_uri: nextUri,
      masked_uri: maskProxyUri(nextUri),
      original_name:
        patch.original_name !== undefined
          ? patch.original_name
            ? String(patch.original_name).trim().slice(0, 120)
            : null
          : patch.name != null && patch.name.trim() && patch.name.trim() !== cur.name && !cur.original_name
            ? cur.name
            : cur.original_name,
      country_code:
        patch.country_code !== undefined
          ? patch.country_code
            ? String(patch.country_code).trim().toUpperCase().slice(0, 2)
            : null
          : cur.country_code,
      auto_removed_from_subs: nextAutoRemoved,
      added_to_subscriptions: nextAdded,
      whitelist_only: nextWhitelistOnly,
      active: patch.active !== undefined ? patch.active !== false : cur.active,
      notify_on_fail: patch.notify_on_fail !== undefined ? patch.notify_on_fail !== false : cur.notify_on_fail,
      subscription_mode,
      subscription_user_ids,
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
  return updated!;
}

export function deleteConfigVaultKey(id: number): void {
  mutateVault((v) => {
    v.keys = v.keys.filter((k) => k.id !== id);
    v.checks = v.checks.filter((c) => c.key_id !== id);
    purgeEmptyGroups(v);
  });
}

export function bulkDeleteConfigVaultKeys(ids: number[]): { deleted: number } {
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

export function assignKeysToConfigVaultGroup(groupId: number, keyIds: number[]): ConfigVaultGroupRow {
  const unique = [...new Set(keyIds.map((x) => Math.floor(Number(x))).filter((n) => n > 0))];
  if (unique.length < 1) throw new Error("Выберите ключ");
  let group!: ConfigVaultGroupRow;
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

export function createConfigVaultGroup(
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
  cascadeOnly?: boolean,
): ConfigVaultGroupRow {
  const trimmed = name.trim().slice(0, 120);
  if (!trimmed) throw new Error("Укажите название группы");
  const unique = [...new Set(keyIds.map((x) => Math.floor(Number(x))).filter((n) => n > 0))];
  const urlTrimmed = typeof sourceUrl === "string" && sourceUrl.trim() ? sourceUrl.trim() : null;
  if (!urlTrimmed && !allowEmpty && unique.length < 1) throw new Error("Выберите хотя бы один ключ для группы");
  let created!: ConfigVaultGroupRow;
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
      cascade_only: Boolean(cascadeOnly),
      expiry_notify_date: expiryNotifyDate ? expiryNotifyDate.trim() : null,
      expiry_notified_at: null,
      sub_upload_bytes: subUploadBytes !== undefined ? subUploadBytes : null,
      sub_download_bytes: subDownloadBytes !== undefined ? subDownloadBytes : null,
      sub_total_bytes: subTotalBytes !== undefined ? subTotalBytes : null,
      sub_expire_at: subExpireAt !== undefined ? subExpireAt : null,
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

export function updateConfigVaultGroup(
  id: number,
  patch: {
    name?: string;
    source_url?: string | null;
    last_synced_at?: string | null;
    last_sync_status?: "ok" | "fail" | "no_change" | null;
    last_sync_error?: string | null;
    notify_on_expiry?: boolean | null;
    cascade_only?: boolean | null;
    expiry_notify_date?: string | null;
    expiry_notified_at?: string | null;
    sub_upload_bytes?: number | null;
    sub_download_bytes?: number | null;
    sub_total_bytes?: number | null;
    sub_expire_at?: number | null;
    consecutive_sync_failures?: number;
    first_sync_fail_at?: string | null;
    archived_at?: string | null;
  },
): ConfigVaultGroupRow {
  let updated!: ConfigVaultGroupRow;
  mutateVault((v) => {
    const idx = v.groups.findIndex((g) => g.id === id);
    if (idx < 0) throw new Error("Группа не найдена");
    const cur = v.groups[idx]!;
    updated = {
      ...cur,
      name: patch.name != null ? patch.name.trim().slice(0, 120) || cur.name : cur.name,
      source_url: patch.source_url !== undefined ? patch.source_url : cur.source_url,
      last_synced_at: patch.last_synced_at !== undefined ? patch.last_synced_at : cur.last_synced_at,
      last_sync_status: patch.last_sync_status !== undefined ? patch.last_sync_status : cur.last_sync_status,
      last_sync_error: patch.last_sync_error !== undefined ? patch.last_sync_error : cur.last_sync_error,
      notify_on_expiry:
        patch.notify_on_expiry !== undefined ? Boolean(patch.notify_on_expiry) : cur.notify_on_expiry,
      cascade_only:
        patch.cascade_only !== undefined ? Boolean(patch.cascade_only) : Boolean(cur.cascade_only),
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
      consecutive_sync_failures:
        patch.consecutive_sync_failures !== undefined
          ? Math.max(0, Math.floor(Number(patch.consecutive_sync_failures) || 0))
          : cur.consecutive_sync_failures,
      first_sync_fail_at:
        patch.first_sync_fail_at !== undefined ? patch.first_sync_fail_at : cur.first_sync_fail_at,
      archived_at: patch.archived_at !== undefined ? patch.archived_at : cur.archived_at,
      updated_at: new Date().toISOString(),
    };
    v.groups[idx] = updated;
  });
  return updated!;
}

/** Расформировать: ключи остаются, group_id сбрасывается. */
export function dissolveConfigVaultGroup(id: number): void {
  mutateVault((v) => {
    if (!v.groups.some((g) => g.id === id)) throw new Error("Группа не найдена");
    const now = new Date().toISOString();
    for (const k of v.keys) {
      if (k.group_id === id) {
        k.group_id = null;
        k.updated_at = now;
      }
    }
    v.groups = v.groups.filter((g) => g.id !== id);
  });
}

/** Удалить группу вместе со всеми конфигами (и их checks). */
export function deleteConfigVaultGroupWithKeys(id: number): { deleted_keys: number } {
  let deleted_keys = 0;
  mutateVault((v) => {
    if (!v.groups.some((g) => g.id === id)) throw new Error("Группа не найдена");
    const keyIds = new Set(v.keys.filter((k) => k.group_id === id).map((k) => k.id));
    deleted_keys = keyIds.size;
    v.keys = v.keys.filter((k) => !keyIds.has(k.id));
    v.checks = v.checks.filter((c) => !keyIds.has(c.key_id));
    v.groups = v.groups.filter((g) => g.id !== id);
  });
  return { deleted_keys };
}

/** Включить или убрать все конфиги группы из подписок */
export function setConfigVaultGroupInSubscriptions(
  groupId: number,
  added: boolean,
): { updated: number } {
  let updated = 0;
  mutateVault((v) => {
    if (!v.groups.some((g) => g.id === groupId)) throw new Error("Группа не найдена");
    const now = new Date().toISOString();
    for (let i = 0; i < v.keys.length; i++) {
      if (v.keys[i]!.group_id === groupId) {
        v.keys[i] = {
          ...v.keys[i]!,
          added_to_subscriptions: added,
          updated_at: now,
        };
        updated++;
      }
    }
  });
  return { updated };
}

export function configVaultGroupForApi(g: ConfigVaultGroupRow, keys: VlessKeyRow[]): Record<string, unknown> {
  const groupKeys = keys.filter((k) => k.group_id === g.id);
  return {
    ...g,
    cascade_only: Boolean(g.cascade_only),
    keys_count: groupKeys.length,
  };
}

export function setConfigVaultKeyInSubscriptions(id: number, added: boolean): VlessKeyRow {
  let row!: VlessKeyRow;
  mutateVault((v) => {
    const idx = v.keys.findIndex((k) => k.id === id);
    if (idx < 0) throw new Error("Ключ не найден");
    v.keys[idx] = {
      ...v.keys[idx]!,
      added_to_subscriptions: added,
      updated_at: new Date().toISOString(),
    };
    row = v.keys[idx]!;
  });
  return row!;
}

export function setConfigVaultSubscriptionTargets(
  id: number,
  mode: ConfigVaultSubscriptionMode,
  userIds?: number[],
): VlessKeyRow {
  const updated = updateConfigVaultKey(id, {
    subscription_mode: mode,
    subscription_user_ids: userIds,
  });
  return setConfigVaultKeyInSubscriptions(updated.id, true);
}

export function bulkRenameConfigVaultKeys(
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
      const key = getConfigVaultKey(id);
      if (!key) {
        errors.push(`Ключ #${id}: не найден`);
        continue;
      }
      const nextUri = setProxyUriRemark(key.raw_uri, name);
      if (!nextUri) {
        errors.push(`Ключ #${id}: не удалось обновить ссылку`);
        continue;
      }
      updateConfigVaultKey(id, { name, raw_uri: nextUri });
      updated += 1;
    } catch (e) {
      errors.push(`Ключ #${id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { updated, errors };
}

export function bulkAssignConfigVaultKeys(
  ids: number[],
  mode: ConfigVaultSubscriptionMode,
  userIds?: number[],
): { updated: number; errors: string[] } {
  if (mode !== "all" && mode !== "selected") {
    throw new Error("Некорректный режим назначения");
  }
  if (mode === "selected" && (!userIds || userIds.length === 0)) {
    throw new Error("Выберите подписки");
  }
  const unique = [...new Set(ids.map((x) => Math.floor(Number(x))).filter((n) => n > 0))];
  if (unique.length === 0) throw new Error("Выберите ключи");
  let updated = 0;
  const errors: string[] = [];
  for (const id of unique) {
    try {
      if (!getConfigVaultKey(id)) {
        errors.push(`Ключ #${id}: не найден`);
        continue;
      }
      setConfigVaultSubscriptionTargets(id, mode, userIds);
      updated += 1;
    } catch (e) {
      errors.push(`Ключ #${id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { updated, errors };
}

export function bulkSetConfigVaultWhitelistOnly(
  ids: number[],
  whitelistOnly: boolean,
): { updated: number; errors: string[] } {
  const unique = [...new Set(ids.map((x) => Math.floor(Number(x))).filter((n) => n > 0))];
  if (unique.length === 0) throw new Error("Выберите ключи");
  let updated = 0;
  const errors: string[] = [];
  for (const id of unique) {
    try {
      if (!getConfigVaultKey(id)) {
        errors.push(`Ключ #${id}: не найден`);
        continue;
      }
      updateConfigVaultKey(id, { whitelist_only: whitelistOnly });
      updated += 1;
    } catch (e) {
      errors.push(`Ключ #${id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { updated, errors };
}

export function setConfigVaultKeyChecking(id: number): void {
  mutateVaultDeferred((v) => {
    const k = v.keys.find((x) => x.id === id);
    if (!k) return;
    k.last_check_status = "checking";
    k.updated_at = new Date().toISOString();
  });
}

/**
 * Сброс результата проверки (после ротации параметров соединения у провайдера):
 * статус «never» — ключ выпадает из подписок до следующей успешной проверки.
 */
export function resetConfigVaultKeyCheckState(id: number): void {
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

export function applyConfigVaultCheckResult(
  keyId: number,
  result: {
    status: "available" | "unavailable" | "unstable";
    status_before_check?: VlessCheckStatus;
    attempts_total: number;
    attempts_success: number;
    attempts_failed: number;
    avg_latency_ms: number | null;
    min_latency_ms: number | null;
    max_latency_ms: number | null;
    error_message: string | null;
    triggered_by: "manual" | "auto";
    notification_sent: boolean;
    auto_manage_subs?: boolean;
    is_probe_down?: boolean;
    gemini_available?: boolean;
    country_code?: string | null;
  },
): { key: VlessKeyRow; check: VlessKeyCheckRow; prev_status: VlessCheckStatus } {
  let key!: VlessKeyRow;
  let check!: VlessKeyCheckRow;
  let prev_status: VlessCheckStatus = "never";
  mutateVaultDeferred((v) => {
    const idx = v.keys.findIndex((k) => k.id === keyId);
    if (idx < 0) throw new Error("Ключ не найден");
    const cur = v.keys[idx]!;
    const effectivePrev = result.status_before_check ?? cur.last_check_status;
    prev_status = effectivePrev;
    const now = new Date().toISOString();
    const wasUnavailable = effectivePrev === "unavailable";
    const isUnavailable = result.status === "unavailable";

    let added_to_subscriptions = cur.added_to_subscriptions;
    let auto_removed_from_subs = cur.auto_removed_from_subs;
    let last_check_status: VlessCheckStatus = result.status;
    let last_check_latency_ms = result.avg_latency_ms;
    let unavailable_since = isUnavailable
      ? wasUnavailable && cur.unavailable_since
        ? cur.unavailable_since
        : now
      : null;

    const wasAvailableBeforeProbe =
      effectivePrev === "available" ||
      (cur.last_check_status === "checking" && cur.added_to_subscriptions && !cur.auto_removed_from_subs);
    const isUnhealthy = result.status === "unavailable" || result.status === "unstable";
    if (result.is_probe_down && wasAvailableBeforeProbe) {
      // Если временно упал сам РУ-зонд (127.0.0.1:10855), сохраняем статус available у рабочих ключей
      // (даже после промежуточного setConfigVaultKeyChecking -> "checking"), чтобы подписки и пул каскада не обнулялись.
      last_check_status = "available";
      last_check_latency_ms = cur.last_check_latency_ms;
      unavailable_since = null;
    } else if (result.auto_manage_subs) {
      if (isUnhealthy && !result.is_probe_down) {
        added_to_subscriptions = false;
        auto_removed_from_subs = true;
      } else if (result.status === "available") {
        added_to_subscriptions = true;
        auto_removed_from_subs = false;
      }
    }

    const country_code =
      result.country_code !== undefined
        ? result.country_code
        : cur.country_code ?? null;

    let name = cur.name;
    let raw_uri = cur.raw_uri;
    let masked_uri = cur.masked_uri;
    let gemini_available = cur.gemini_available;

    // Не сбрасываем +AI флаг у рабочих ключей, если упал сам РУ-зонд
    if (result.gemini_available !== undefined && !(result.is_probe_down && last_check_status === "available")) {
      gemini_available = Boolean(result.gemini_available);
      const newName = formatKeyNameWithAi(cur.name, gemini_available);
      if (newName !== name) {
        name = newName;
        raw_uri = setProxyUriRemark(raw_uri, name) ?? raw_uri;
        masked_uri = maskProxyUri(raw_uri);
      }
    }

    v.keys[idx] = {
      ...cur,
      name,
      country_code,
      raw_uri,
      masked_uri,
      gemini_available,
      added_to_subscriptions,
      auto_removed_from_subs,
      last_check_at: now,
      last_check_status,
      last_check_latency_ms,
      last_error: result.error_message,
      unavailable_since,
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
      gemini_available,
      country_code,
      error_message: result.error_message,
      triggered_by: result.triggered_by,
      notification_sent: result.notification_sent,
    };
    v.checks.unshift(check);
    if (v.checks.length > 5000) v.checks.length = 5000;
  });
  return { key, check, prev_status };
}

export function updateConfigVaultNotifyState(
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

export function listConfigVaultChecks(keyId: number, limit = 50): VlessKeyCheckRow[] {
  return readVault()
    .checks.filter((c) => c.key_id === keyId)
    .sort((a, b) => (a.checked_at < b.checked_at ? 1 : -1))
    .slice(0, Math.min(100, Math.max(1, limit)));
}

export function purgeConfigVaultChecksOlderThanDays(days: number): number {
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


