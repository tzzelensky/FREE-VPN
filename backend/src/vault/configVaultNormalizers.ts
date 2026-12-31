import {
  CASCADE_BRIDGE_FIELDS,
  DEFAULT_CASCADE_CONFIG,
  DEFAULT_CONFIG_VAULT_SETTINGS,
  DEFAULT_VIA_CONFIG,
  type CascadeBridgeFields,
  type CascadeServerProfile,
  type ConfigVaultCascadeConfig,
  type ConfigVaultSettings,
  type ConfigVaultSubscriptionMode,
  type ConfigVaultViaConfig,
} from "../configVaultTypes.js";
import { maskProxyUri } from "../configVaultUri.js";
import { publicBrandName } from "../publicBrand.js";

export function normalizeSubscriptionMode(raw: unknown): ConfigVaultSubscriptionMode {
  const v = String(raw ?? "all").trim().toLowerCase();
  return v === "selected" ? "selected" : "all";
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

export function usersCountLabel(n: number): string {
  if (n === 0) return "0 подписок";
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} подписка`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return `${n} подписки`;
  return `${n} подписок`;
}

export function normalizeViaConfig(raw: unknown): ConfigVaultViaConfig {
  const base = { ...DEFAULT_VIA_CONFIG };
  if (!raw || typeof raw !== "object") return base;
  const o = raw as Record<string, unknown>;
  const rawTgId = o.subscription_refresh_tg_id;
  const parsedTgId =
    rawTgId === null || rawTgId === "" || rawTgId === undefined
      ? null
      : Math.floor(Number(rawTgId));
  return {
    raw: String(o.raw ?? "").trim().slice(0, 200_000),
    check_only_via: o.check_only_via === true || o.check_only_via === 1 || o.check_only_via === "1",
    try_refresh_subscription:
      o.try_refresh_subscription === true ||
      o.try_refresh_subscription === 1 ||
      o.try_refresh_subscription === "1",
    subscription_refresh_tg_id:
      parsedTgId !== null && Number.isFinite(parsedTgId) && parsedTgId > 0 ? parsedTgId : null,
    check_servers: o.check_servers === true || o.check_servers === 1 || o.check_servers === "1",
  };
}

function maskViaConfigRaw(raw: string): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  if (/^(vless|trojan|hysteria2?|hy2):\/\//i.test(s)) return maskProxyUri(s);
  if (s.length <= 48) return "••••";
  return `${s.slice(0, 24)}…${s.slice(-12)}`;
}

/** Публичное представление via_config без полного raw. */
export function viaConfigForApi(via: ConfigVaultViaConfig, includeRaw = false): Record<string, unknown> {
  const configured = Boolean(String(via.raw ?? "").trim());
  return {
    configured,
    masked_raw: configured ? maskViaConfigRaw(via.raw) : "",
    check_only_via: via.check_only_via === true,
    try_refresh_subscription: via.try_refresh_subscription === true,
    subscription_refresh_tg_id: via.subscription_refresh_tg_id ?? null,
    check_servers: via.check_servers === true,
    ...(includeRaw ? { raw: via.raw } : {}),
  };
}

/** Гарантирует префикс KK- перед именем бренда в названии каскадного узла. */
export function ensureKkPanelLabel(raw: string, fallback: string): string {
  const trimmed = String(raw ?? "").trim().slice(0, 120);
  if (!trimmed) return fallback;
  if (/\bKK-/i.test(trimmed)) return trimmed;
  const brand = publicBrandName("");
  if (brand) {
    const start = trimmed.toLowerCase().indexOf(brand.toLowerCase());
    if (start >= 0) return (trimmed.slice(0, start) + "KK-" + trimmed.slice(start)).slice(0, 120);
  }
  if (/\bVPN\b/i.test(trimmed)) {
    return trimmed.replace(/(?:[\w]+-)?VPN\b/i, (label) => "KK-" + label).slice(0, 120);
  }
  return trimmed;
}

export function normalizeCascadeConfig(raw: unknown): ConfigVaultCascadeConfig {
  const base: ConfigVaultCascadeConfig = {
    ...DEFAULT_CASCADE_CONFIG,
    key_ids: [...DEFAULT_CASCADE_CONFIG.key_ids],
  };
  if (!raw || typeof raw !== "object") return base;
  const o = raw as Record<string, unknown>;
  const clampPort = (v: unknown, def: number) => {
    const n = Math.floor(Number(v));
    return Number.isFinite(n) && n >= 1 && n <= 65535 ? n : def;
  };
  const serverIdRaw = o.server_id != null && o.server_id !== "" ? Math.floor(Number(o.server_id)) : null;
  const server_id = serverIdRaw != null && Number.isFinite(serverIdRaw) && serverIdRaw > 0 ? serverIdRaw : null;
  const key_ids = normalizeUserIds(o.key_ids);
  const maxTrialsRaw = Math.floor(Number(o.max_trials));
  const max_trials =
    Number.isFinite(maxTrialsRaw) && maxTrialsRaw >= 1
      ? Math.min(50, maxTrialsRaw)
      : base.max_trials;
  const memRaw = Math.floor(Number(o.memory_limit_mb));
  const memory_limit_mb =
    Number.isFinite(memRaw) && memRaw >= 64
      ? Math.min(4096, memRaw)
      : base.memory_limit_mb;
  const syncStatusRaw = String(o.last_sync_status ?? "");
  const last_sync_status = syncStatusRaw === "ok" || syncStatusRaw === "fail" ? syncStatusRaw : null;
  return {
    enabled: o.enabled === true || o.enabled === 1 || o.enabled === "1",
    server_id,
    host: String(o.host ?? "").trim().slice(0, 255),
    ssh_port: clampPort(o.ssh_port, base.ssh_port),
    ssh_user: String(o.ssh_user ?? base.ssh_user).trim().slice(0, 64) || base.ssh_user,
    ssh_password_enc: String(o.ssh_password_enc ?? "").trim(),
    ssh_host_key_sha256: String(o.ssh_host_key_sha256 ?? "").trim().slice(0, 128),
    auto_port: clampPort(o.auto_port, base.auto_port ?? 8442),
    main_port: clampPort(o.main_port, base.main_port),
    ai_port: clampPort(o.ai_port, base.ai_port),
    api_port: clampPort(o.api_port, base.api_port),
    sni: String(o.sni ?? base.sni).trim().slice(0, 255) || base.sni,
    reality_private_key: String(o.reality_private_key ?? "").trim().slice(0, 256),
    reality_public_key: String(o.reality_public_key ?? "").trim().slice(0, 256),
    reality_short_id: String(o.reality_short_id ?? "")
      .trim()
      .replace(/[^0-9a-fA-F]/g, "")
      .slice(0, 16),
    fingerprint: String(o.fingerprint ?? base.fingerprint).trim().slice(0, 32) || base.fingerprint,
    max_trials,
    key_ids,
    auto_entry_enabled:
      o.auto_entry_enabled !== undefined
        ? !(o.auto_entry_enabled === false || o.auto_entry_enabled === 0 || o.auto_entry_enabled === "0")
        : base.auto_entry_enabled !== false,
    ai_entry_enabled:
      o.ai_entry_enabled !== undefined
        ? !(o.ai_entry_enabled === false || o.ai_entry_enabled === 0 || o.ai_entry_enabled === "0")
        : base.ai_entry_enabled,
    hide_direct_vault_keys:
      o.hide_direct_vault_keys !== undefined
        ? !(o.hide_direct_vault_keys === false || o.hide_direct_vault_keys === 0 || o.hide_direct_vault_keys === "0")
        : base.hide_direct_vault_keys,
    cascade_panel_servers:
      o.cascade_panel_servers !== undefined
        ? !(o.cascade_panel_servers === false || o.cascade_panel_servers === 0 || o.cascade_panel_servers === "0")
        : base.cascade_panel_servers,
    memory_limit_mb,
    auto_label: String(o.auto_label ?? "").trim().slice(0, 120) || (base.auto_label ?? "🇪🇺 ⚡ KK-Auto"),
    main_label: ensureKkPanelLabel(String(o.main_label ?? ""), base.main_label),
    ai_label: ensureKkPanelLabel(String(o.ai_label ?? ""), base.ai_label),
    last_synced_at: o.last_synced_at != null ? String(o.last_synced_at) : null,
    last_sync_status,
    last_sync_error: o.last_sync_error != null ? String(o.last_sync_error).slice(0, 1000) : null,
    last_synced_outbounds_count: Math.max(0, Math.floor(Number(o.last_synced_outbounds_count) || 0)),
    last_synced_ai_outbounds_count: Math.max(0, Math.floor(Number(o.last_synced_ai_outbounds_count) || 0)),
    last_synced_users_count: Math.max(0, Math.floor(Number(o.last_synced_users_count) || 0)),
    ...(Array.isArray(o.last_synced_trial_keys)
      ? {
          last_synced_trial_keys: o.last_synced_trial_keys
            .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
            .map((x) => ({
              id: Math.floor(Number(x.id) || 0),
              port: Math.floor(Number(x.port) || 0),
              label: String(x.label ?? "").trim().slice(0, 120),
              country_code: x.country_code ? String(x.country_code).trim().slice(0, 8) : null,
              is_ai: Boolean(x.is_ai),
            }))
            .filter((x) => x.id > 0 && x.port >= 1 && x.port <= 65535 && Boolean(x.label)),
        }
      : {}),
  };
}

/** Параметры моста из полного cascade-конфига (для сохранения в профиль каскадного сервера). */
export function pickCascadeBridgeFields(cascade: ConfigVaultCascadeConfig): CascadeBridgeFields {
  const out: Record<string, unknown> = {};
  for (const f of CASCADE_BRIDGE_FIELDS) {
    if (cascade[f] !== undefined) out[f] = cascade[f];
  }
  return out as CascadeBridgeFields;
}

export function normalizeCascadeServerProfile(raw: unknown): CascadeServerProfile | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = Math.floor(Number(o.id));
  if (!Number.isFinite(id) || id <= 0) return null;
  const bridge = pickCascadeBridgeFields(normalizeCascadeConfig(o));
  const now = new Date().toISOString();
  const info = o.last_check_info && typeof o.last_check_info === "object"
    ? (o.last_check_info as Record<string, unknown>)
    : null;
  const numOrNull = (v: unknown) => (v == null || !Number.isFinite(Number(v)) ? null : Math.floor(Number(v)));
  return {
    ...bridge,
    id,
    name: String(o.name ?? "").trim().slice(0, 80) || bridge.host || `Мост #${id}`,
    note: String(o.note ?? "").trim().slice(0, 500),
    created_at: o.created_at ? String(o.created_at) : now,
    updated_at: o.updated_at ? String(o.updated_at) : now,
    last_check_at: o.last_check_at ? String(o.last_check_at) : null,
    last_check_ok: o.last_check_ok == null ? null : Boolean(o.last_check_ok),
    last_check_error: o.last_check_error ? String(o.last_check_error).slice(0, 500) : null,
    last_check_latency_ms: numOrNull(o.last_check_latency_ms),
    last_check_info: info
      ? {
          hostname: String(info.hostname ?? "").slice(0, 120),
          uptime: String(info.uptime ?? "").slice(0, 120),
          xray_active: Boolean(info.xray_active),
          mem_total_mb: numOrNull(info.mem_total_mb),
          mem_available_mb: numOrNull(info.mem_available_mb),
        }
      : null,
  };
}

export function normalizeCascadeServers(raw: unknown): CascadeServerProfile[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const out: CascadeServerProfile[] = [];
  for (const item of raw) {
    const p = normalizeCascadeServerProfile(item);
    if (!p || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(p);
  }
  return out;
}

/** Публичное представление cascade без секретов (ssh_password_enc / reality_private_key). */
export function cascadeConfigForApi(cascade: ConfigVaultCascadeConfig): Record<string, unknown> {
  const { ssh_password_enc, reality_private_key, ...rest } = cascade;
  return {
    ...rest,
    ssh_password_configured: Boolean(ssh_password_enc),
    reality_private_key_configured: Boolean(reality_private_key),
  };
}

export function normalizeSettings(raw: unknown): ConfigVaultSettings {
  const base = {
    ...DEFAULT_CONFIG_VAULT_SETTINGS,
    via_config: { ...DEFAULT_VIA_CONFIG },
    cascade: { ...DEFAULT_CASCADE_CONFIG, key_ids: [] },
  };
  if (!raw || typeof raw !== "object") return base;
  const o = raw as Record<string, unknown>;
  const interval = Math.floor(Number(o.interval_minutes) || base.interval_minutes);
  const attempts = Math.floor(Number(o.attempts_per_check) || base.attempts_per_check);
  const timeout = Math.floor(Number(o.attempt_timeout_sec) || base.attempt_timeout_sec);
  const cooldown = Math.floor(Number(o.notify_cooldown_minutes) || base.notify_cooldown_minutes);
  const testUrl = String(o.test_url ?? base.test_url).trim() || base.test_url;
  return {
    auto_check_enabled: o.auto_check_enabled === true || o.auto_check_enabled === 1 || o.auto_check_enabled === "1",
    interval_minutes: Math.min(1440, Math.max(1, interval)),
    attempts_per_check: Math.min(10, Math.max(1, attempts)),
    attempt_timeout_sec: Math.min(60, Math.max(3, timeout)),
    test_url: testUrl.slice(0, 500),
    notify_on_unavailable: !(o.notify_on_unavailable === false || o.notify_on_unavailable === 0),
    notify_on_recovery: !(o.notify_on_recovery === false || o.notify_on_recovery === 0),
    notify_cooldown_minutes: Math.min(240, Math.max(5, cooldown)),
    last_auto_run_at: o.last_auto_run_at != null ? String(o.last_auto_run_at) : null,
    via_config: normalizeViaConfig(o.via_config ?? base.via_config),
    cascade: normalizeCascadeConfig(o.cascade ?? base.cascade),
    cascade_servers: normalizeCascadeServers(o.cascade_servers),
    cascade_active_server_id: (() => {
      const servers = normalizeCascadeServers(o.cascade_servers);
      const id = Math.floor(Number(o.cascade_active_server_id));
      return Number.isFinite(id) && servers.some((p) => p.id === id) ? id : null;
    })(),
    cascade_auto_failover_enabled:
      o.cascade_auto_failover_enabled !== undefined
        ? o.cascade_auto_failover_enabled === true ||
          o.cascade_auto_failover_enabled === 1 ||
          o.cascade_auto_failover_enabled === "1"
        : false,
    check_via_ru_server: o.check_via_ru_server === true || o.check_via_ru_server === 1 || o.check_via_ru_server === "1",
    ru_server_auto_manage_subs: o.ru_server_auto_manage_subs !== false && o.ru_server_auto_manage_subs !== 0 && o.ru_server_auto_manage_subs !== "0",
    ru_server_client_emulation:
      String(o.ru_server_client_emulation ?? base.ru_server_client_emulation ?? "happ").trim().toLowerCase() === "incy"
        ? "incy"
        : "happ",
    fastest_mode_enabled:
      o.fastest_mode_enabled !== undefined
        ? o.fastest_mode_enabled === true || o.fastest_mode_enabled === 1 || o.fastest_mode_enabled === "1"
        : base.fastest_mode_enabled,
    auto_fastest_enabled:
      o.auto_fastest_enabled !== undefined
        ? o.auto_fastest_enabled === true ||
          o.auto_fastest_enabled === 1 ||
          o.auto_fastest_enabled === "1"
        : base.auto_fastest_enabled,
    fastest_limit:
      o.fastest_limit !== undefined
        ? Math.max(0, Math.min(1000, Math.floor(Number(o.fastest_limit) || 0)))
        : base.fastest_limit,
    auto_hunt_below_fastest_limit:
      o.auto_hunt_below_fastest_limit !== undefined
        ? o.auto_hunt_below_fastest_limit === true ||
          o.auto_hunt_below_fastest_limit === 1 ||
          o.auto_hunt_below_fastest_limit === "1"
        : base.auto_hunt_below_fastest_limit,
    exclude_unavailable_keys:
      o.exclude_unavailable_keys !== undefined
        ? !(o.exclude_unavailable_keys === false || o.exclude_unavailable_keys === 0 || o.exclude_unavailable_keys === "0")
        : base.exclude_unavailable_keys,
    max_latency_filter_ms:
      o.max_latency_filter_ms !== undefined
        ? o.max_latency_filter_ms != null &&
          Number.isFinite(Number(o.max_latency_filter_ms)) &&
          Number(o.max_latency_filter_ms) > 0
          ? Math.min(60000, Math.max(10, Math.floor(Number(o.max_latency_filter_ms))))
          : null
        : base.max_latency_filter_ms,
    sync_interval_minutes: Math.min(
      10080,
      Math.max(1, Math.floor(Number(o.sync_interval_minutes) || base.sync_interval_minutes || 120)),
    ),
  };
}
