import { isServiceLabel } from "../publicBrand.js";
import type {
  ConfigVaultGroupRow,
  ConfigVaultSettings,
  ConfigVaultSubscriptionMode,
  VlessCheckStatus,
  VlessKeyRow,
} from "../configVaultTypes.js";
import {
  areProxyConfigsEquivalent,
  defaultNameFromUri,
  brandedVpnNameFromOriginal,
  maskProxyUri,
  parseProxyUri,
  proxyConfigSignature,
  setProxyUriRemark,
} from "../configVaultUri.js";
import { isValidConfigVaultUri } from "../extraVless.js";
import { mutateVault, readVault } from "./configVaultStore.js";
import {
  configVaultSubscriptionLabel,
  isKeyInSubscriptions,
  rowFromUri,
  subscriptionUsersCount,
} from "./configVaultSubscriptionLinks.js";

export function importConfigVaultKeys(
  lines: string[],
  opts: { name_prefix?: string; active?: boolean; notify_on_fail?: boolean; whitelist_only?: boolean },
): { added: number; skipped_duplicates: number; errors: string[] } {
  const prefix = String(opts.name_prefix ?? "").trim();
  const isWl = opts.whitelist_only === true;
  let added = 0;
  let skipped_duplicates = 0;
  const errors: string[] = [];
  mutateVault((v) => {
    const seen = new Set(v.keys.map((k) => k.raw_uri.trim().toLowerCase()));
    let n = 0;
    for (const line of lines) {
      const uri = line.trim();
      if (!uri) continue;
      n += 1;
      if (!isValidConfigVaultUri(uri)) {
        errors.push(`Строка ${n}: некорректная ссылка (vless://, trojan://, hysteria2://)`);
        continue;
      }
      const parsed = parseProxyUri(uri);
      if (!parsed) {
        errors.push(`Строка ${n}: не удалось разобрать ссылку`);
        continue;
      }
      const key = uri.toLowerCase();
      if (seen.has(key)) {
        skipped_duplicates += 1;
        continue;
      }
      seen.add(key);
      const id = v.next_key_id++;
      const name = prefix
        ? `${prefix} ${n}`.slice(0, 120)
        : defaultNameFromUri(uri, `Ключ ${id}`);
      const original = (parsed.remark?.trim() || defaultNameFromUri(uri, `Ключ ${id}`)).slice(0, 120);
      v.keys.push(
        rowFromUri(id, name, uri, {
          active: opts.active,
          notify_on_fail: opts.notify_on_fail,
          original_name: original !== name ? original : null,
          added_to_subscriptions: isWl,
          auto_removed_from_subs: !isWl,
          whitelist_only: isWl,
        }),
      );
      added += 1;
    }
  });
  return { added, skipped_duplicates, errors };
}

function resolveCustomKeyName(
  names: Record<string, string> | undefined,
  raw: string,
  base: string,
  parsed: NonNullable<ReturnType<typeof parseProxyUri>>,
): string | undefined {
  if (!names) return undefined;
  for (const k of [raw, base]) {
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

/** Импорт выбранных URI: сохраняет имя пользователя или «[флаг] DEMO-VPN». */
export function importConfigVaultUrisAsPanel(
  uris: string[],
  opts?: {
    active?: boolean;
    notify_on_fail?: boolean;
    group_id?: number | null;
    names?: Record<string, string>;
    original_names?: Record<string, string>;
    added_to_subscriptions?: boolean;
    auto_removed_from_subs?: boolean;
    subscription_mode?: ConfigVaultSubscriptionMode;
    notify_on_expiry?: boolean;
    expiry_notify_date?: string | null;
    whitelist_only?: boolean;
  },
): { added: number; skipped_duplicates: number; errors: string[]; key_ids: number[] } {
  let added = 0;
  let skipped_duplicates = 0;
  const errors: string[] = [];
  const key_ids: number[] = [];
  mutateVault((v) => {
    const seen = new Set(v.keys.map((k) => k.raw_uri.trim().toLowerCase()));
    const seenNoHash = new Set(
      [...seen].map((u) => (u.includes("#") ? u.slice(0, u.indexOf("#")) : u)),
    );
    let n = 0;
    for (const raw of uris) {
      n += 1;
      const base = String(raw ?? "").trim();
      if (!base) continue;
      const parsed = parseProxyUri(base);
      if (!isValidConfigVaultUri(base) || !parsed) {
        errors.push(`URI ${n}: некорректная ссылка`);
        continue;
      }
      const customName = resolveCustomKeyName(opts?.names, raw, base, parsed);
      const originalCustom = resolveCustomKeyName(opts?.original_names, raw, base, parsed);
      const original = (originalCustom?.trim() || parsed.remark?.trim() || defaultNameFromUri(base, "")).slice(0, 120);
      const name = customName?.trim()
        ? customName.trim().slice(0, 120)
        : parsed.remark && !isServiceLabel(parsed.remark.replace(/^\p{Regional_Indicator}{2}\s*/u, "").trim()) && !/^[\s?？]+/.test(parsed.remark.trim())
          ? parsed.remark.trim().slice(0, 120)
          : brandedVpnNameFromOriginal(defaultNameFromUri(base, ""), parsed.address);
      const uri = setProxyUriRemark(base, name) ?? base;
      const key = uri.toLowerCase();
      const noHash = key.includes("#") ? key.slice(0, key.indexOf("#")) : key;
      const baseNoHash = base.includes("#") ? base.slice(0, base.indexOf("#")).toLowerCase() : base.toLowerCase();

      const existingKey = v.keys.find((k) => {
        const kKey = k.raw_uri.trim().toLowerCase();
        const kNoHash = kKey.includes("#") ? kKey.slice(0, kKey.indexOf("#")) : kKey;
        if (kKey === key || kNoHash === noHash || kNoHash === baseNoHash) return true;
        const kParsed = parseProxyUri(k.raw_uri);
        if (kParsed && areProxyConfigsEquivalent(kParsed, parsed)) {
          return true;
        }
        return false;
      });

      if (existingKey) {
        let changed = false;
        if (!existingKey.original_name && original) {
          existingKey.original_name = original;
          changed = true;
        }
        if (customName?.trim() && existingKey.name !== name) {
          existingKey.name = name;
          existingKey.raw_uri = uri;
          existingKey.masked_uri = maskProxyUri(uri);
          changed = true;
        }
        if (opts?.group_id != null && existingKey.group_id !== opts.group_id) {
          existingKey.group_id = opts.group_id;
          changed = true;
        }
        if (opts?.notify_on_expiry !== undefined && existingKey.notify_on_expiry !== opts.notify_on_expiry) {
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

      if (seen.has(key) || seenNoHash.has(noHash)) {
        skipped_duplicates += 1;
        continue;
      }
      seen.add(key);
      seenNoHash.add(noHash);
      const id = v.next_key_id++;
      const isWl = opts?.whitelist_only === true;
      const isAdded = opts?.added_to_subscriptions !== undefined ? opts.added_to_subscriptions === true : isWl;
      const row = rowFromUri(id, name, uri, {
        active: opts?.active,
        notify_on_fail: opts?.notify_on_fail,
        added_to_subscriptions: isAdded,
        auto_removed_from_subs: opts?.auto_removed_from_subs !== undefined ? opts.auto_removed_from_subs : !isAdded,
        subscription_mode: opts?.subscription_mode,
        notify_on_expiry: opts?.notify_on_expiry,
        expiry_notify_date: opts?.expiry_notify_date,
        original_name: original || null,
        whitelist_only: isWl,
      });
      if (opts?.group_id != null) {
        row.group_id = opts.group_id;
      }
      v.keys.push(row);
      key_ids.push(id);
      added += 1;
    }
  });
  return { added, skipped_duplicates, errors, key_ids };
}

/** Ответ API: без raw_uri по умолчанию. */
export function vaultKeyForApi(
  k: VlessKeyRow,
  includeRaw = false,
  groupsById?: Map<number, ConfigVaultGroupRow>,
  settings?: ConfigVaultSettings,
  effectiveSubKeyIds?: Set<number>,
  cascadeKeyIds?: Set<number>,
): Record<string, unknown> {
  const group =
    k.group_id != null
      ? groupsById?.get(k.group_id) ?? readVault().groups.find((g) => g.id === k.group_id)
      : undefined;
  const isWl = Boolean(k.whitelist_only);
  const inSubs = isKeyInSubscriptions(k, settings, effectiveSubKeyIds);
  const inWlSubs = isWl && Boolean(k.active && k.added_to_subscriptions && !k.auto_removed_from_subs);
  const inCascade = Boolean(cascadeKeyIds?.has(k.id));
  const base: Record<string, unknown> = {
    ...k,
    whitelist_only: isWl,
    is_in_subscriptions: inSubs,
    is_in_whitelist_subscriptions: inWlSubs,
    in_cascade: inCascade,
    gemini_available: Boolean(k.gemini_available),
    group_name: group?.name ?? null,
    has_client_json: Boolean(k.client_json && k.client_json.trim()),
    subscription_users_count: subscriptionUsersCount(k),
    subscription_label: configVaultSubscriptionLabel(k, settings, inSubs),
  };
  delete base.client_json;
  if (!includeRaw) {
    delete base.raw_uri;
    delete base.parsed_uuid;
    delete base.parsed_public_key;
    delete base.parsed_short_id;
  }
  return base;
}

export function importMigratedWhitelistVaultEntries(input: {
  groups: Array<{
    old_id: number;
    name: string;
    source_url?: string | null;
    last_synced_at?: string | null;
    last_sync_status?: "ok" | "fail" | "no_change" | null;
    last_sync_error?: string | null;
    notify_on_expiry?: boolean;
    expiry_notify_date?: string | null;
    expiry_notified_at?: string | null;
    sub_upload_bytes?: number | null;
    sub_download_bytes?: number | null;
    sub_total_bytes?: number | null;
    sub_expire_at?: number | null;
    created_at?: string;
    updated_at?: string;
  }>;
  keys: Array<{
    name: string;
    raw_uri: string;
    client_json?: string | null;
    active: boolean;
    added_to_subscriptions: boolean;
    subscription_mode: ConfigVaultSubscriptionMode;
    subscription_user_ids: number[];
    old_group_id: number | null;
    notify_on_fail: boolean;
    notify_on_expiry?: boolean;
    expiry_notify_date?: string | null;
    expiry_notified_at?: string | null;
    auto_removed_from_subs: boolean;
    last_check_at: string | null;
    last_check_status: VlessCheckStatus;
    last_check_latency_ms: number | null;
    last_error: string | null;
    unavailable_since: string | null;
    created_at?: string;
    updated_at?: string;
  }>;
}): { migratedGroups: number; migratedKeys: number } {
  let migratedGroups = 0;
  let migratedKeys = 0;
  mutateVault((v) => {
    const oldGroupToNewId = new Map<number, number>();
    for (const g of input.groups) {
      const existing = v.groups.find((x) => x.name.trim().toLowerCase() === g.name.trim().toLowerCase());
      if (existing) {
        oldGroupToNewId.set(g.old_id, existing.id);
        continue;
      }
      const id = v.next_group_id++;
      const now = new Date().toISOString();
      v.groups.push({
        id,
        name: g.name.trim().slice(0, 120) || `БС ${id}`,
        source_url: g.source_url ?? null,
        last_synced_at: g.last_synced_at ?? null,
        last_sync_status: g.last_sync_status ?? null,
        last_sync_error: g.last_sync_error ?? null,
        notify_on_expiry: Boolean(g.notify_on_expiry),
        expiry_notify_date: g.expiry_notify_date ?? null,
        expiry_notified_at: g.expiry_notified_at ?? null,
        sub_upload_bytes: g.sub_upload_bytes ?? null,
        sub_download_bytes: g.sub_download_bytes ?? null,
        sub_total_bytes: g.sub_total_bytes ?? null,
        sub_expire_at: g.sub_expire_at ?? null,
        created_at: g.created_at ?? now,
        updated_at: g.updated_at ?? now,
      });
      oldGroupToNewId.set(g.old_id, id);
      migratedGroups += 1;
    }

    const byUri = new Map(v.keys.map((k) => [k.raw_uri.trim().toLowerCase(), k]));
    for (const k of input.keys) {
      const uri = k.raw_uri.trim();
      if (!uri || !isValidConfigVaultUri(uri)) continue;
      const parsed = parseProxyUri(uri);
      if (!parsed) continue;
      const norm = uri.toLowerCase();
      const existing = byUri.get(norm);
      if (existing) {
        if (!existing.whitelist_only) {
          existing.whitelist_only = true;
          existing.added_to_subscriptions = existing.added_to_subscriptions || k.added_to_subscriptions;
          existing.updated_at = new Date().toISOString();
          migratedKeys += 1;
        }
        continue;
      }
      const id = v.next_key_id++;
      const row = rowFromUri(id, k.name, uri, {
        active: k.active,
        notify_on_fail: k.notify_on_fail,
        added_to_subscriptions: k.added_to_subscriptions,
        subscription_mode: k.subscription_mode,
        subscription_user_ids: k.subscription_user_ids,
        client_json: k.client_json ?? null,
        notify_on_expiry: k.notify_on_expiry,
        expiry_notify_date: k.expiry_notify_date,
        expiry_notified_at: k.expiry_notified_at,
        auto_removed_from_subs: k.auto_removed_from_subs,
        whitelist_only: true,
      });
      if (k.old_group_id != null && oldGroupToNewId.has(k.old_group_id)) {
        row.group_id = oldGroupToNewId.get(k.old_group_id)!;
      }
      row.last_check_at = k.last_check_at;
      row.last_check_status = k.last_check_status;
      row.last_check_latency_ms = k.last_check_latency_ms;
      row.last_error = k.last_error;
      row.unavailable_since = k.unavailable_since;
      if (k.created_at) row.created_at = k.created_at;
      if (k.updated_at) row.updated_at = k.updated_at;
      v.keys.push(row);
      byUri.set(norm, row);
      migratedKeys += 1;
    }
  });
  return { migratedGroups, migratedKeys };
}
