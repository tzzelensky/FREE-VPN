import { handleVault, jsonHeaders, parseApiError } from "../client";

export type VlessCheckStatusDto = "available" | "unavailable" | "unstable" | "never" | "checking";

export type ConfigVaultSubscriptionModeDto = "all" | "selected";

export type ConfigVaultKeyDto = {
  id: number;
  name: string;
  original_name?: string | null;
  country_code?: string | null;
  auto_removed_from_subs?: boolean;
  gemini_available?: boolean;
  whitelist_only?: boolean;
  raw_uri?: string;
  masked_uri: string;
  active: boolean;
  added_to_subscriptions: boolean;
  is_in_subscriptions?: boolean;
  is_in_whitelist_subscriptions?: boolean;
  in_cascade?: boolean;
  subscription_mode: ConfigVaultSubscriptionModeDto;
  subscription_user_ids?: number[];
  subscription_users_count?: number;
  subscription_label?: string;
  group_id?: number | null;
  group_name?: string | null;
  has_client_json?: boolean;
  last_check_at: string | null;
  last_check_status: VlessCheckStatusDto;
  last_check_latency_ms: number | null;
  last_error: string | null;
  unavailable_since: string | null;
  notify_on_fail: boolean;
  notify_on_expiry?: boolean;
  expiry_notify_date?: string | null;
  expiry_notified_at?: string | null;
  created_at: string;
  updated_at: string;
};

export type ConfigVaultGroupDto = {
  id: number;
  name: string;
  keys_count: number;
  source_url?: string | null;
  last_synced_at?: string | null;
  last_sync_status?: "ok" | "fail" | "no_change" | null;
  last_sync_error?: string | null;
  notify_on_expiry?: boolean;
  cascade_only?: boolean;
  expiry_notify_date?: string | null;
  expiry_notified_at?: string | null;
  sub_upload_bytes?: number | null;
  sub_download_bytes?: number | null;
  sub_total_bytes?: number | null;
  sub_expire_at?: number | null;
  created_at: string;
  updated_at: string;
};

export type ConfigVaultCheckDto = {
  id: number;
  key_id: number;
  checked_at: string;
  attempts_total: number;
  attempts_success: number;
  attempts_failed: number;
  avg_latency_ms: number | null;
  min_latency_ms: number | null;
  max_latency_ms: number | null;
  status: "available" | "unavailable" | "unstable";
  gemini_available?: boolean;
  error_message: string | null;
  triggered_by: "manual" | "auto";
  notification_sent: boolean;
};

export type ConfigVaultViaConfigDto = {
  configured: boolean;
  masked_raw: string;
  check_only_via: boolean;
  try_refresh_subscription: boolean;
  check_servers: boolean;
  /** Полный конфиг — только с GET /via-config. */
  raw?: string;
};

export type ConfigVaultViaCheckRunDto = {
  running: boolean;
  total: number;
  done: number;
  success: number;
  failed: number;
  failed_names: string[];
  keys_total?: number;
  servers_total?: number;
  subscription_refresh?: ConfigVaultSubscriptionRefreshDto | null;
};

export type ConfigVaultCascadeDto = {
  enabled: boolean;
  server_id: number | null;
  host: string;
  ssh_port: number;
  ssh_user: string;
  ssh_password_configured?: boolean;
  ssh_host_key_sha256: string;
  auto_port?: number;
  main_port: number;
  ai_port: number;
  api_port: number;
  sni: string;
  reality_private_key_configured?: boolean;
  reality_public_key: string;
  reality_short_id: string;
  fingerprint: string;
  max_trials: number;
  key_ids: number[];
  auto_entry_enabled?: boolean;
  ai_entry_enabled: boolean;
  hide_direct_vault_keys: boolean;
  cascade_panel_servers?: boolean;
  memory_limit_mb: number;
  auto_label?: string;
  main_label: string;
  ai_label: string;
  last_synced_at: string | null;
  last_sync_status: "ok" | "fail" | null;
  last_sync_error: string | null;
  last_synced_outbounds_count: number;
  last_synced_ai_outbounds_count: number;
  last_synced_users_count: number;
  live_sync?: {
    in_progress: boolean;
    started_at: string | null;
    stage: string;
    step: number;
    total_steps: number;
    logs: string[];
  };
};

export type ConfigVaultCascadeStatusDto = {
  enabled: boolean;
  ready_for_subscriptions: boolean;
  active_entries: ("auto" | "main" | "ai" | `srv-${number}` | `key-${number}`)[];
  bridge_host: string | null;
  bridge_source: "server" | "manual" | null;
  bridge_name: string | null;
  pool_mode: "manual" | "auto";
  pool_total: number;
  pool_ai_total: number;
  selected_keys: Array<{
    id: number;
    name: string;
    status: VlessCheckStatusDto;
    latency_ms: number | null;
    gemini_available: boolean;
  }>;
  last_synced_at: string | null;
  last_sync_status: "ok" | "fail" | null;
  last_sync_error: string | null;
  last_synced_outbounds_count: number;
  last_synced_ai_outbounds_count: number;
  last_synced_users_count: number;
  live_sync?: {
    in_progress: boolean;
    started_at: string | null;
    stage: string;
    step: number;
    total_steps: number;
    logs: string[];
  };
};

export type ConfigVaultCascadeSyncResultDto = {
  ok: boolean;
  error?: string;
  host?: string;
  main_port?: number;
  ai_port?: number;
  outbounds_count: number;
  ai_outbounds_count: number;
  users_count: number;
  pool_mode: "manual" | "auto";
  selected_key_ids: number[];
  reality_public_key?: string;
  reality_short_id?: string;
  logs: string[];
  cascade?: ConfigVaultCascadeDto;
  status?: ConfigVaultCascadeStatusDto;
};

export type ConfigVaultSettingsDto = {
  auto_check_enabled: boolean;
  interval_minutes: number;
  attempts_per_check: number;
  attempt_timeout_sec: number;
  test_url: string;
  notify_on_unavailable: boolean;
  notify_on_recovery: boolean;
  notify_cooldown_minutes: number;
  last_auto_run_at: string | null;
  via_config?: ConfigVaultViaConfigDto;
  cascade?: ConfigVaultCascadeDto;
  check_via_ru_server?: boolean;
  ru_server_auto_manage_subs?: boolean;
  ru_server_client_emulation?: "happ" | "incy";
  fastest_mode_enabled?: boolean;
  auto_fastest_enabled?: boolean;
  fastest_limit?: number;
  auto_hunt_below_fastest_limit?: boolean;
  exclude_unavailable_keys?: boolean;
  max_latency_filter_ms?: number | null;
  sync_interval_minutes?: number;
};

export type ConfigVaultSubscriptionRefreshDto = {
  ok: boolean;
  status_code: number | null;
  error: string | null;
  user_found: boolean;
  url: string | null;
  via_tunnel?: boolean;
};

export type ConfigVaultAutoSpeedStatusDto = {
  enabled: boolean;
  key_id: number | null;
  key_name: string | null;
  latency_ms: number | null;
  checked_at: string | null;
  candidate_key_id?: number | null;
  candidate_key_name?: string | null;
  candidate_latency_ms?: number | null;
  probe_source: "kazan_socks5" | "cascade_bridge" | "direct";
};

export type ConfigVaultOverviewDto = {
  stats: {
    total: number;
    in_subscriptions: number;
    whitelist_only?: number;
    available: number;
    unavailable: number;
    unstable: number;
    never: number;
    last_auto_run_at: string | null;
  };
  whitelist_enabled?: boolean;
  telegram_configured: boolean;
  settings: ConfigVaultSettingsDto;
  cascade_status?: ConfigVaultCascadeStatusDto;
  auto_speed_status?: ConfigVaultAutoSpeedStatusDto;
  keys: ConfigVaultKeyDto[];
  groups?: ConfigVaultGroupDto[];
  via_check_run?: ConfigVaultViaCheckRunDto | null;
  check_all_running?: boolean;
  gemini_sync?: { running: boolean; done: number; total: number; updated: number };
};

let cachedConfigVaultOverview: ConfigVaultOverviewDto | null = null;

export function getCachedConfigVault(): ConfigVaultOverviewDto | null {
  return cachedConfigVaultOverview;
}

export async function loadConfigVault(): Promise<ConfigVaultOverviewDto> {
  const res = await fetch("/api/config-vault", { credentials: "include" });
  const data = await handleVault<ConfigVaultOverviewDto>(res);
  cachedConfigVaultOverview = data;
  return data;
}

export async function createConfigVaultKey(body: {
  name: string;
  raw_uri: string;
  active?: boolean;
  notify_on_fail?: boolean;
  whitelist_only?: boolean;
  subscription_mode?: ConfigVaultSubscriptionModeDto;
  subscription_user_ids?: number[];
  notify_on_expiry?: boolean;
  expiry_notify_date?: string | null;
}): Promise<{ key: ConfigVaultKeyDto }> {
  const res = await fetch("/api/config-vault", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handleVault(res);
}

export async function updateConfigVaultKey(
  id: number,
  body: Partial<{
    name: string;
    raw_uri: string;
    active: boolean;
    notify_on_fail: boolean;
    whitelist_only: boolean;
    added_to_subscriptions: boolean;
    subscription_mode: ConfigVaultSubscriptionModeDto;
    subscription_user_ids: number[];
    notify_on_expiry: boolean;
    expiry_notify_date: string | null;
    expiry_notified_at: string | null;
  }>,
): Promise<{ key: ConfigVaultKeyDto }> {
  const res = await fetch(`/api/config-vault/${id}`, {
    method: "PATCH",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handleVault(res);
}

export async function deleteConfigVaultKey(id: number): Promise<void> {
  const res = await fetch(`/api/config-vault/${id}`, { method: "DELETE", credentials: "include" });
  await handleVault(res);
}

export async function setConfigVaultSubscriptions(id: number, added: boolean): Promise<{ key: ConfigVaultKeyDto }> {
  const res = await fetch(`/api/config-vault/${id}/subscriptions`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ added }),
  });
  return handleVault(res);
}

export async function setConfigVaultSubscriptionTargets(
  id: number,
  subscription_mode: ConfigVaultSubscriptionModeDto,
  subscription_user_ids?: number[],
): Promise<{ key: ConfigVaultKeyDto }> {
  const res = await fetch(`/api/config-vault/${id}/subscription-targets`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ subscription_mode, subscription_user_ids }),
  });
  return handleVault(res);
}

export async function bulkRenameConfigVaultKeys(body: {
  ids: number[];
  remark: string;
}): Promise<{ updated: number; errors: string[]; keys: ConfigVaultKeyDto[] }> {
  const res = await fetch("/api/config-vault/bulk/rename", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handleVault(res);
}

export async function bulkAssignConfigVaultKeys(body: {
  ids: number[];
  subscription_mode: ConfigVaultSubscriptionModeDto;
  subscription_user_ids?: number[];
}): Promise<{ updated: number; errors: string[]; keys: ConfigVaultKeyDto[] }> {
  const res = await fetch("/api/config-vault/bulk/assignment", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handleVault(res);
}

export async function bulkDeleteConfigVaultKeys(body: {
  ids: number[];
}): Promise<{ deleted: number; keys: ConfigVaultKeyDto[] }> {
  const res = await fetch("/api/config-vault/bulk/delete", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handleVault(res);
}

export async function bulkSetConfigVaultWhitelistOnly(body: {
  ids: number[];
  whitelist_only: boolean;
}): Promise<{ updated: number; errors: string[]; keys: ConfigVaultKeyDto[] }> {
  const res = await fetch("/api/config-vault/bulk/whitelist", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handleVault(res);
}

export async function createConfigVaultGroup(body: {
  name: string;
  key_ids: number[];
  cascade_only?: boolean;
}): Promise<ConfigVaultOverviewDto & { group: ConfigVaultGroupDto }> {
  const res = await fetch("/api/config-vault/groups", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handleVault(res);
}

export async function assignConfigVaultKeysToGroup(
  groupId: number,
  body: { key_ids: number[] },
): Promise<ConfigVaultOverviewDto & { group: ConfigVaultGroupDto }> {
  const res = await fetch(`/api/config-vault/groups/${groupId}/keys`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handleVault(res);
}

export async function updateConfigVaultGroup(
  id: number,
  body: {
    name?: string;
    source_url?: string | null;
    notify_on_expiry?: boolean;
    cascade_only?: boolean;
    expiry_notify_date?: string | null;
    expiry_notified_at?: string | null;
    sub_upload_bytes?: number | null;
    sub_download_bytes?: number | null;
    sub_total_bytes?: number | null;
    sub_expire_at?: number | null;
  },
): Promise<ConfigVaultOverviewDto & { group: ConfigVaultGroupDto }> {
  const res = await fetch(`/api/config-vault/groups/${id}`, {
    method: "PATCH",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handleVault(res);
}

export async function dissolveConfigVaultGroup(id: number): Promise<ConfigVaultOverviewDto> {
  const res = await fetch(`/api/config-vault/groups/${id}`, {
    method: "DELETE",
    credentials: "include",
  });
  return handleVault(res);
}

export async function deleteConfigVaultGroupWithKeys(
  id: number,
): Promise<ConfigVaultOverviewDto & { deleted_keys: number }> {
  const res = await fetch(`/api/config-vault/groups/${id}/delete-with-keys`, {
    method: "POST",
    credentials: "include",
  });
  return handleVault(res);
}

export async function setConfigVaultGroupSubscriptions(
  groupId: number,
  added: boolean,
): Promise<ConfigVaultOverviewDto & { updated: number }> {
  const res = await fetch(`/api/config-vault/groups/${groupId}/subscriptions`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ added }),
  });
  return handleVault(res);
}

export async function checkConfigVaultKey(id: number): Promise<{ key: ConfigVaultKeyDto; check: ConfigVaultCheckDto }> {
  const res = await fetch(`/api/config-vault/${id}/check`, { method: "POST", credentials: "include" });
  return handleVault(res);
}

export async function checkAllConfigVaultKeys(): Promise<
  ConfigVaultOverviewDto & { checked: number; started?: boolean; already_running?: boolean; total?: number }
> {
  const res = await fetch("/api/config-vault/check-all", { method: "POST", credentials: "include" });
  return handleVault(res);
}

export async function syncConfigVaultGeminiTagsApi(): Promise<
  ConfigVaultOverviewDto & { ok: boolean; started: boolean; already_running: boolean; total: number }
> {
  const res = await fetch("/api/config-vault/sync-gemini", { method: "POST", credentials: "include" });
  return handleVault(res);
}

export async function probeConfigVaultAutoSpeed(): Promise<
  ConfigVaultOverviewDto & { ok: boolean; started: boolean; already_running: boolean }
> {
  const res = await fetch("/api/config-vault/auto-speed/probe", { method: "POST", credentials: "include" });
  return handleVault(res);
}

export async function pollUntilVaultChecksDone(
  fetchKeys: () => Promise<{
    keys: Array<{ last_check_status: string; id?: number; name?: string; last_check_at?: string | null; active?: boolean }>;
    check_all_running?: boolean;
  }>,
  total: number,
  opts?: {
    intervalMs?: number;
    maxWaitMs?: number;
    isDone?: (data: {
      keys: Array<{ last_check_status: string; id?: number; name?: string; last_check_at?: string | null; active?: boolean }>;
      check_all_running?: boolean;
    }) => boolean;
    onTick?: (data: {
      keys: Array<{
        last_check_status: string;
        id?: number;
        name?: string;
        last_check_at?: string | null;
        active?: boolean;
      }>;
      check_all_running?: boolean;
    }) => void;
  },
): Promise<void> {
  const intervalMs = opts?.intervalMs ?? 1500;
  const maxWaitMs = opts?.maxWaitMs ?? Math.max(20000, total * 12000);
  const deadline = Date.now() + maxWaitMs;

  const isCheckFinished = (data: {
    keys: Array<{ last_check_status: string; id?: number; name?: string; last_check_at?: string | null; active?: boolean }>;
    check_all_running?: boolean;
  }) => {
    if (opts?.isDone) return opts.isDone(data);
    if (data.check_all_running === true) return false;
    return !data.keys.some((k) => k.last_check_status === "checking");
  };

  // Небольшая задержка перед первым тиком, чтобы бэкенд успел перевести ключи в checking
  await new Promise((r) => setTimeout(r, Math.min(intervalMs, 800)));
  const initial = await fetchKeys();
  opts?.onTick?.(initial);
  if (isCheckFinished(initial)) return;

  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, intervalMs));
    const r = await fetchKeys();
    opts?.onTick?.(r);
    if (isCheckFinished(r)) return;
  }
}

export async function importConfigVaultKeys(body: {
  text: string;
  name_prefix?: string;
  active?: boolean;
  notify_on_fail?: boolean;
  whitelist_only?: boolean;
}): Promise<{ added: number; skipped_duplicates: number; errors: string[]; keys: ConfigVaultKeyDto[] }> {
  const res = await fetch("/api/config-vault/import", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handleVault(res);
}

export type SubscriptionUserInfoDto = {
  upload?: number;
  download?: number;
  total?: number;
  expire?: number;
};

export type ConfigVaultUrlPreviewItem = {
  id: string;
  uri: string;
  original_name: string;
  display_name: string;
  protocol: string;
  address: string;
  port: number;
  already_exists: boolean;
};

export async function previewConfigVaultFromUrl(body: {
  url?: string;
  text?: string;
}): Promise<{
  items: ConfigVaultUrlPreviewItem[];
  count: number;
  user_info?: SubscriptionUserInfoDto | null;
}> {
  const res = await fetch("/api/config-vault/preview-from-url", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(55_000),
  });
  return handleVault(res);
}

export async function confirmConfigVaultImportFromUrl(body: {
  uris: string[];
  names?: Record<string, string>;
  items?: Array<{ uri: string; name?: string; display_name?: string }>;
  active?: boolean;
  notify_on_fail?: boolean;
  whitelist_only?: boolean;
  create_group?: boolean;
  group_name?: string;
  source_url?: string;
  notify_on_expiry?: boolean;
  expiry_notify_date?: string;
  sub_upload_bytes?: number | null;
  sub_download_bytes?: number | null;
  sub_total_bytes?: number | null;
  sub_expire_at?: number | null;
}): Promise<{
  added: number;
  skipped_duplicates: number;
  errors: string[];
  keys: ConfigVaultKeyDto[];
  group?: ConfigVaultGroupDto | null;
  groups?: ConfigVaultGroupDto[];
  group_deleted?: boolean;
  reason?: string;
}> {
  const res = await fetch("/api/config-vault/import-from-url/confirm", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handleVault(res);
}

export async function checkConfigVaultPreviewKeys(uris: string[]): Promise<{
  results: Record<string, { status: VlessCheckStatusDto; latency_ms: number | null; error?: string | null }>;
}> {
  const res = await fetch("/api/config-vault/check-preview-keys", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ uris }),
  });
  return handleVault(res);
}

export async function syncConfigVaultGroup(groupId: number): Promise<ConfigVaultOverviewDto & {
  result: { added: number; updated: number; total: number; changed: boolean; group_deleted?: boolean; reason?: string };
}> {
  const res = await fetch(`/api/config-vault/groups/${groupId}/sync`, {
    method: "POST",
    credentials: "include",
  });
  return handleVault(res);
}

export async function importConfigVaultJson(body: {
  json: string;
  name?: string;
  active?: boolean;
  notify_on_fail?: boolean;
  whitelist_only?: boolean;
  import_all?: boolean;
}): Promise<{
  added: number;
  updated?: number;
  skipped_duplicates: number;
  errors: string[];
  keys: ConfigVaultKeyDto[];
  parsed_uris?: string[];
}> {
  const res = await fetch("/api/config-vault/import-json", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handleVault(res);
}

export type ConfigVaultCascadePatchDto = Partial<ConfigVaultCascadeDto> & {
  ssh_password?: string;
  clear_ssh_password?: boolean;
  reality_private_key?: string;
};

export async function patchConfigVaultSettings(
  patch: Partial<Omit<ConfigVaultSettingsDto, "via_config" | "cascade" | "last_auto_run_at">> & {
    via_config?: Partial<{
      raw: string;
      check_only_via: boolean;
      try_refresh_subscription: boolean;
      check_servers: boolean;
    }>;
    cascade?: ConfigVaultCascadePatchDto;
  },
): Promise<ConfigVaultOverviewDto> {
  const res = await fetch("/api/config-vault/settings", {
    method: "PATCH",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(patch),
  });
  return handleVault(res);
}

export async function fetchConfigVaultCascadeStatus(): Promise<{
  cascade: ConfigVaultCascadeDto;
  status: ConfigVaultCascadeStatusDto;
}> {
  const res = await fetch("/api/config-vault/cascade/status", { credentials: "include" });
  return handleVault(res);
}

export async function syncConfigVaultCascade(): Promise<ConfigVaultCascadeSyncResultDto> {
  const res = await fetch("/api/config-vault/cascade/sync", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
  });
  const text = await res.text();
  try {
    return JSON.parse(text) as ConfigVaultCascadeSyncResultDto;
  } catch {
    throw new Error(parseApiError(text));
  }
}

export async function listConfigVaultChecks(
  id: number,
  params?: { status?: string; triggered_by?: string; limit?: number },
): Promise<{ checks: ConfigVaultCheckDto[] }> {
  const q = new URLSearchParams();
  if (params?.status) q.set("status", params.status);
  if (params?.triggered_by) q.set("triggered_by", params.triggered_by);
  if (params?.limit) q.set("limit", String(params.limit));
  const res = await fetch(`/api/config-vault/${id}/checks?${q}`, { credentials: "include" });
  return handleVault(res);
}


export async function fetchConfigVaultKeyRaw(id: number): Promise<{
  key: ConfigVaultKeyDto;
  parsed: Record<string, unknown> | null;
  profile_json?: Record<string, unknown> | null;
}> {
  const res = await fetch(`/api/config-vault/${id}`, { credentials: "include" });
  return handleVault(res);
}


/* ── Каскадные серверы (РУ-мосты) ───────────────────────────────────────── */

export type CascadeServerDto = {
  id: number;
  name: string;
  note: string;
  is_active: boolean;
  source: "server" | "manual";
  server_id: number | null;
  panel_server_name: string | null;
  panel_server_missing: boolean;
  resolved_host: string | null;
  host: string;
  ssh_port: number;
  ssh_user: string;
  ssh_password_configured: boolean;
  ssh_host_key_sha256: string;
  auto_port?: number;
  main_port: number;
  ai_port: number;
  api_port: number;
  sni: string;
  fingerprint: string;
  memory_limit_mb: number;
  reality_public_key: string;
  reality_short_id: string;
  reality_private_key_configured: boolean;
  created_at: string;
  updated_at: string;
  last_synced_at: string | null;
  last_sync_status: "ok" | "fail" | null;
  last_sync_error: string | null;
  last_synced_outbounds_count: number;
  last_synced_ai_outbounds_count: number;
  last_synced_users_count: number;
  trial_ports_count: number;
  last_check_at: string | null;
  last_check_ok: boolean | null;
  last_check_error: string | null;
  last_check_latency_ms: number | null;
  last_check_info: {
    hostname: string;
    uptime: string;
    xray_active: boolean;
    mem_total_mb: number | null;
    mem_available_mb: number | null;
  } | null;
};

export type CascadeServersPayloadDto = {
  servers: CascadeServerDto[];
  active_id: number | null;
  cascade_enabled: boolean;
  auto_failover_enabled?: boolean;
  status: ConfigVaultCascadeStatusDto;
  panel_servers: Array<{ id: number; name: string; host: string; country_code: string | null }>;
  created_id?: number;
  switched?: boolean;
  previous_id?: number | null;
  sync?: ConfigVaultCascadeSyncResultDto | null;
};

export type CascadeServerInputDto = {
  name?: string;
  note?: string;
  server_id?: number | null;
  host?: string;
  ssh_port?: number;
  ssh_user?: string;
  ssh_password?: string;
  clear_ssh_password?: boolean;
  ssh_host_key_sha256?: string;
  auto_port?: number;
  main_port?: number;
  ai_port?: number;
  api_port?: number;
  sni?: string;
  fingerprint?: string;
  memory_limit_mb?: number;
};

const CASCADE_SERVERS_URL = "/api/config-vault/cascade/servers";

async function cascadeServersRequest(
  path: string,
  method: "GET" | "POST" | "PATCH" | "DELETE",
  body?: unknown,
): Promise<CascadeServersPayloadDto> {
  const res = await fetch(`${CASCADE_SERVERS_URL}${path}`, {
    method,
    credentials: "include",
    headers: jsonHeaders,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error(parseApiError(text));
  }
  // Ошибка синхронизации после переключения приходит с данными — отдаём их вызывающему коду
  if (!res.ok && !(data && typeof data === "object" && "servers" in data)) {
    throw new Error(parseApiError(text));
  }
  return data as CascadeServersPayloadDto;
}

export const listCascadeServers = () => cascadeServersRequest("", "GET");
export const saveCascadeFailoverSetting = (auto_failover_enabled: boolean) =>
  cascadeServersRequest("/settings", "PATCH", { auto_failover_enabled });
export const createCascadeServer = (input: CascadeServerInputDto) => cascadeServersRequest("", "POST", input);
export const updateCascadeServer = (id: number, input: CascadeServerInputDto) =>
  cascadeServersRequest(`/${id}`, "PATCH", input);
export const deleteCascadeServer = (id: number) => cascadeServersRequest(`/${id}`, "DELETE");
export const activateCascadeServer = (id: number) => cascadeServersRequest(`/${id}/activate`, "POST");
export const checkCascadeServer = (id: number) => cascadeServersRequest(`/${id}/check`, "POST");
