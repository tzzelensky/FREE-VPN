import { handle, jsonHeaders } from "./client";
import type { UserDto } from "./users";

export type ServerDto = {
  id: number;
  name: string;
  country_code: string;
  /** Флаг-emoji с бэкенда (дублирует country_code). */
  country_flag: string;
  host: string;
  ssh_port: number;
  ssh_user: string;
  ssh_auth_method?: "password" | "key";
  has_ssh_key?: boolean;
  ssh_host_key_pinned?: boolean;
  ssh_host_key_sha256_prefix?: string;
  ssh_host_key_pending_sha256?: string | null;
  vless_port: number;
  vless_uuid: string | null;
  xray_config_path: string | null;
  /** Снимок streamSettings inbound после деплоя — для корректной подписки. */
  sub_network: string;
  sub_security: string;
  sub_type: string;
  sub_host: string;
  sub_path: string;
  sub_sni: string;
  sub_fp: string;
  sub_alpn: string;
  sub_allow_insecure: number;
  sub_reality_pbk: string;
  sub_reality_sid: string;
  sub_reality_spx: string;
  sub_port?: number;
  subscription_settings?: ServerSubscriptionSettingsDto;
  subscription_settings_custom?: boolean;
  vless_deployed: boolean;
  vless_in_subscriptions?: boolean;
  cascade_via_bridge?: boolean;
  hysteria2_deployed?: boolean;
  hysteria2_in_subscriptions?: boolean;
  hysteria2_port?: number;
  hysteria2_sni?: string;
  hysteria2_obfs_enabled?: boolean;
  hysteria2_obfs_password?: string;
  hysteria2_up_mbps?: number;
  hysteria2_down_mbps?: number;
  hysteria2_masquerade_url?: string;
  hysteria2_port_range?: string;
  wg_deployed?: boolean;
  wg_interface?: string;
  wg_port?: number;
  wg_subnet?: string;
  wg_ext_iface?: string;
  wg_server_public_key?: string;
  wg_dns?: string;
  wg_mtu?: number;
  ovpn_deployed?: boolean;
  ovpn_port?: number;
  ovpn_subnet?: string;
  ovpn_ext_iface?: string;
  ovpn_dns?: string;
  experimental_only?: boolean;
  last_ssh_ok: boolean;
  last_error: string | null;
  updated_at: string;
  /** У всех клиентов этот узел в subscription_server_ids. */
  in_all_subscriptions?: boolean;
  subscription_users_total?: number;
  subscription_users_missing?: number;
};

export async function addServerToAllSubscriptions(
  id: number,
): Promise<{ ok: boolean; updated_users: number; server: ServerDto }> {
  const res = await fetch(`/api/servers/${id}/add-to-all-subscriptions`, {
    method: "POST",
    credentials: "include",
  });
  return handle(res);
}

export async function removeServerFromAllSubscriptions(
  id: number,
): Promise<{ ok: boolean; updated_users: number; server: ServerDto }> {
  const res = await fetch(`/api/servers/${id}/remove-from-all-subscriptions`, {
    method: "POST",
    credentials: "include",
  });
  return handle(res);
}

export async function listServers(): Promise<ServerDto[]> {
  const res = await fetch("/api/servers", { credentials: "include" });
  return handle(res);
}

export async function addServer(body: {
  name?: string;
  country_code?: string;
  host: string;
  ssh_user: string;
  ssh_password?: string;
  ssh_port?: number;
  vless_port?: number;
  ssh_auth_method?: "password" | "key";
  ssh_key?: string;
  /** Optional SHA-256 hex of host key from provider console (skips first-connect confirm). */
  ssh_host_key_sha256?: string;
}): Promise<{ id: number }> {
  const res = await fetch("/api/servers", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handle(res);
}

export type PatchServerPayload = {
  name?: string;
  host?: string;
  country_code?: string;
  experimental_only?: boolean;
  cascade_via_bridge?: boolean;
  ssh_host_key_sha256?: string | null;
  hysteria2_port?: number;
  hysteria2_sni?: string;
  hysteria2_obfs_enabled?: boolean | number;
  hysteria2_obfs_password?: string;
  hysteria2_up_mbps?: number;
  hysteria2_down_mbps?: number;
  hysteria2_masquerade_url?: string;
  hysteria2_port_range?: string;
};

export async function patchServer(
  id: number,
  body: PatchServerPayload,
): Promise<{ server: ServerDto }> {
  const res = await fetch(`/api/servers/${id}`, {
    method: "PATCH",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handle(res);
}

export async function deleteServer(id: number): Promise<void> {
  const res = await fetch(`/api/servers/${id}`, { method: "DELETE", credentials: "include" });
  await handle(res);
}

export type ServerSubscriptionSettingsVlessDto = {
  flow: "" | "xtls-rprx-vision";
  encryption: string;
  auth_mode: "" | "x25519" | "ml-kem-768";
  decrypt_value: string;
  encrypt_value: string;
};

export type ServerSubscriptionSettingsDto = {
  address_mode: "host" | "custom";
  address_override: string;
  vless_port: number;
  remarks: string;
  flow: "" | "xtls-rprx-vision";
  network: "tcp" | "grpc" | "ws" | "xhttp";
  security: "reality" | "tls" | "none";
  encryption: string;
  vless: ServerSubscriptionSettingsVlessDto;
  reality: {
    public_key: string;
    private_key: string;
    server_name: string;
    short_id: string;
    spider_x: string;
    fingerprint: string;
    allow_insecure: boolean;
    show: boolean;
  };
  tcp: { header_type: string };
  grpc: { service_name: string; authority: string; multi_mode: boolean };
  ws: { path: string; host: string };
  xhttp: {
    path: string;
    host: string;
    mode: "auto" | "packet-up" | "stream-up" | "stream-one";
    extra: string;
  };
  mux: {
    enabled: boolean;
    concurrency: number;
    xudp_concurrency: number;
    xudp_proxy_udp443: string;
  };
  dns: {
    query_strategy: "UseIP" | "UseIPv4" | "UseIPv6" | "UseIPv4v6";
    servers: string[];
  };
  sniffing: {
    enabled: boolean;
    dest_override: ("http" | "tls" | "quic")[];
  };
};

export async function loadServerSubscriptionSettings(id: number): Promise<{
  settings: ServerSubscriptionSettingsDto;
  custom: boolean;
  server: ServerDto;
}> {
  const res = await fetch(`/api/servers/${id}/subscription-settings`, { credentials: "include" });
  return handle(res);
}

export async function saveServerSubscriptionSettings(
  id: number,
  settings: ServerSubscriptionSettingsDto,
): Promise<{
  ok: boolean;
  settings: ServerSubscriptionSettingsDto;
  server: ServerDto;
  server_apply?: {
    ok: boolean;
    detail: string;
    applied_port?: number;
    pushed?: string[];
    firewall?: {
      opened: boolean;
      detail: string;
      manual_command?: string | null;
      cloud_security_group_hint?: string | null;
    };
  };
}> {
  const res = await fetch(`/api/servers/${id}/subscription-settings`, {
    method: "PATCH",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ settings }),
  });
  return handle(res);
}

export async function resetServerSubscriptionSettings(id: number): Promise<{
  ok: boolean;
  settings: ServerSubscriptionSettingsDto;
  server: ServerDto;
}> {
  const res = await fetch(`/api/servers/${id}/subscription-settings/reset`, {
    method: "POST",
    credentials: "include",
  });
  return handle(res);
}

export async function syncServerSubscriptionSettings(id: number): Promise<{
  ok: boolean;
  settings: ServerSubscriptionSettingsDto;
  server: ServerDto;
}> {
  const res = await fetch(`/api/servers/${id}/subscription-settings/sync-from-server`, {
    method: "POST",
    credentials: "include",
  });
  return handle(res);
}

export type SubscriptionCheckItemDto = {
  level: "ok" | "warn" | "err";
  text: string;
  field?: string;
};

export async function previewServerSubscriptionSettings(
  id: number,
  settings: ServerSubscriptionSettingsDto,
  opts: { userId?: number; testLabel?: boolean } = {},
): Promise<{
  summary: Record<string, unknown>;
  json: Record<string, unknown>;
  vless_uri: string;
  checklist: SubscriptionCheckItemDto[];
  outcome: string[];
}> {
  const res = await fetch(`/api/servers/${id}/subscription-settings/preview`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ settings, user_id: opts.userId, test_label: opts.testLabel === true }),
  });
  return handle(res);
}

export async function checkServerSubscriptionSettings(
  id: number,
  settings: ServerSubscriptionSettingsDto,
): Promise<{
  ok: boolean;
  checklist: SubscriptionCheckItemDto[];
  outcome: string[];
  validation_errors: { field: string; message: string }[];
}> {
  const res = await fetch(`/api/servers/${id}/subscription-settings/check`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ settings }),
  });
  return handle(res);
}

export async function fetchSubscriptionSettingGenerators(): Promise<{
  short_id: string;
  spider_x: string;
  public_key: string;
  private_key: string;
}> {
  const res = await fetch("/api/servers/subscription-settings/generators", { credentials: "include" });
  return handle(res);
}

export async function fetchVlessAuthGenerator(
  serverId: number,
  mode: "x25519" | "ml-kem-768",
): Promise<{
  auth_mode: "x25519" | "ml-kem-768";
  encrypt_value: string;
  decrypt_value: string;
  encryption: string;
}> {
  const res = await fetch(`/api/servers/${serverId}/subscription-settings/generators/vless-auth`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ mode }),
  });
  return handle(res);
}

export type RealityCandidateDto = {
  ip: string;
  origin: string;
  tls: string;
  alpn: string;
  curve: string;
  cert_length: string;
  domain: string;
  issuer: string;
  geo: string;
  flags: string[];
  usable: boolean;
  score: number;
};

export type RealityVerifyResultDto = {
  ip: string;
  domain: string;
  checked_at: string;
  tls13: boolean;
  h2: boolean;
  group: string;
  cert_valid: boolean;
  http_code: number | null;
  redirect: string;
  redirect_foreign: boolean;
  latency_ms: number | null;
  dns_ips: string[];
  dns_matches: boolean;
  ok: boolean;
  problems: string[];
  warnings: string[];
  score: number;
};

export type RealityScanJobDto = {
  id: string;
  source: "node" | "csv";
  cidr: string;
  node_ip: string;
  pid: number | null;
  status: "running" | "done" | "failed" | "cancelled";
  progress: number;
  total: number;
  started_at: string;
  finished_at: string | null;
  error: string | null;
  log_tail: string;
};

export type RealityScanDto = {
  job: RealityScanJobDto | null;
  candidates: RealityCandidateDto[];
  verified: Record<string, RealityVerifyResultDto>;
  previous_sni: string | null;
  applied_sni: string | null;
  applied_at: string | null;
  current_sni: string;
  security: string;
  vless_deployed: boolean;
  cooldown_until: string | null;
  poll_error?: string | null;
};

export type RealityApplyResponse = {
  server_apply: { ok: boolean; detail: string };
  result?: RealityVerifyResultDto;
  scan: RealityScanDto;
  settings: ServerSubscriptionSettingsDto | null;
};

export async function getRealityScan(serverId: number): Promise<RealityScanDto> {
  const res = await fetch(`/api/servers/${serverId}/reality-scan`, { credentials: "include" });
  return handle(res);
}

export async function startRealityScan(
  serverId: number,
  opts: { threads: number; timeout_sec: number },
): Promise<RealityScanDto> {
  const res = await fetch(`/api/servers/${serverId}/reality-scan`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(opts),
  });
  return handle(res);
}

export async function cancelRealityScan(serverId: number): Promise<RealityScanDto> {
  const res = await fetch(`/api/servers/${serverId}/reality-scan`, { method: "DELETE", credentials: "include" });
  return handle(res);
}

export async function uploadRealityScanCsv(serverId: number, csv: string): Promise<RealityScanDto> {
  const res = await fetch(`/api/servers/${serverId}/reality-scan/upload`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ csv }),
  });
  return handle(res);
}

export async function verifyRealityCandidate(
  serverId: number,
  ip: string,
  domain: string,
): Promise<{ result: RealityVerifyResultDto; scan: RealityScanDto }> {
  const res = await fetch(`/api/servers/${serverId}/reality-scan/verify`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ ip, domain }),
  });
  return handle(res);
}

export async function applyRealitySni(
  serverId: number,
  body: { domain: string; ip?: string; force?: boolean },
): Promise<RealityApplyResponse> {
  const res = await fetch(`/api/servers/${serverId}/reality-scan/apply`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handle(res);
}

export async function rollbackRealitySni(serverId: number): Promise<RealityApplyResponse> {
  const res = await fetch(`/api/servers/${serverId}/reality-scan/rollback`, {
    method: "POST",
    credentials: "include",
  });
  return handle(res);
}

export const SUBSCRIPTION_FLOWS = ["", "xtls-rprx-vision"] as const;

export const SUBSCRIPTION_FINGERPRINTS = [
  "chrome",
  "firefox",
  "safari",
  "ios",
  "android",
  "edge",
  "360",
  "qq",
  "random",
  "randomized",
  "randomizednoalpn",
  "opera",
  "okhttp",
  "webview",
  "unsafe",
] as const;

export const SUBSCRIPTION_SNI_PRESETS = [
  "www.oracle.com",
  "www.microsoft.com",
  "www.apple.com",
  "www.nvidia.com",
  "www.cloudflare.com",
  "gateway.icloud.com",
  "dl.google.com",
  "www.samsung.com",
  "www.amazon.com",
  "custom",
] as const;

export const SUBSCRIPTION_XHTTP_MODES = ["auto", "packet-up", "stream-up", "stream-one"] as const;

export type NdjsonEvent =
  | { type: "log"; msg: string; t?: number }
  | {
      type: "done";
      ok?: boolean;
      detail?: string;
      uuid?: string;
      configPath?: string;
      user?: UserDto;
      hints?: {
        sub_network: string;
        sub_security: string;
        sub_type: string;
        sub_host: string;
        sub_path: string;
        sub_sni: string;
        sub_fp: string;
        sub_alpn: string;
        sub_allow_insecure: number;
        sub_reality_pbk: string;
        sub_reality_sid: string;
        sub_reality_spx: string;
      };
    }
  | { type: "error"; message: string };

async function postNdjsonStream(
  url: string,
  onEvent: (ev: NdjsonEvent) => void,
  init?: RequestInit,
): Promise<void> {
  const res = await fetch(url, {
    credentials: "include",
    ...init,
    method: init?.method ?? "POST",
    headers: { Accept: "application/x-ndjson", ...init?.headers },
  });
  if (!res.ok || !res.body) {
    const t = await res.text();
    throw new Error(t || res.statusText);
  }
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  while (true) {
    const { done, value } = await reader.read();
    buf += dec.decode(value ?? new Uint8Array(), { stream: !done });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      const ev = JSON.parse(line) as NdjsonEvent;
      onEvent(ev);
    }
    if (done) break;
  }
}

export async function testServerStream(id: number, onEvent: (ev: NdjsonEvent) => void): Promise<void> {
  await postNdjsonStream(`/api/servers/${id}/test?stream=1`, onEvent, { method: "POST" });
}

export async function confirmServerHostKey(id: number, sha256?: string): Promise<ServerDto> {
  const res = await fetch(`/api/servers/${id}/confirm-host-key`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(sha256 ? { sha256 } : {}),
  });
  const data = (await res.json().catch(() => ({}))) as { server?: ServerDto; error?: string; message?: string };
  if (!res.ok) throw new Error(data.message || data.error || `confirm_host_key_${res.status}`);
  if (!data.server) throw new Error("confirm_host_key_no_server");
  return data.server;
}

export async function confirmAllPendingHostKeys(): Promise<{
  confirmed_ids: number[];
  skipped: { id: number; reason: string }[];
  servers: ServerDto[];
}> {
  const res = await fetch(`/api/servers/confirm-all-pending-host-keys`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  const data = (await res.json().catch(() => ({}))) as {
    confirmed_ids?: number[];
    skipped?: { id: number; reason: string }[];
    servers?: ServerDto[];
    error?: string;
    message?: string;
  };
  if (!res.ok) throw new Error(data.message || data.error || `confirm_all_host_keys_${res.status}`);
  return {
    confirmed_ids: data.confirmed_ids ?? [],
    skipped: data.skipped ?? [],
    servers: data.servers ?? [],
  };
}

export async function clearServerHostKeyPin(id: number): Promise<ServerDto> {
  const res = await fetch(`/api/servers/${id}/clear-host-key-pin`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  const data = (await res.json().catch(() => ({}))) as { server?: ServerDto; error?: string; message?: string };
  if (!res.ok) throw new Error(data.message || data.error || `clear_host_key_${res.status}`);
  if (!data.server) throw new Error("clear_host_key_no_server");
  return data.server;
}

export async function installXrayStream(id: number, onEvent: (ev: NdjsonEvent) => void): Promise<void> {
  await postNdjsonStream(`/api/servers/${id}/install-xray?stream=1`, onEvent, { method: "POST" });
}

export async function deployVlessStream(id: number, onEvent: (ev: NdjsonEvent) => void): Promise<void> {
  await postNdjsonStream(`/api/servers/${id}/deploy-vless?stream=1`, onEvent, { method: "POST" });
}

export type ConnectHysteria2Payload = {
  port?: number;
  sni?: string;
  obfs_enabled?: boolean | number;
  obfs_password?: string;
  up_mbps?: number;
  down_mbps?: number;
  masquerade_url?: string;
  port_range?: string;
  rotatePort?: boolean;
};

export async function connectHysteria2Stream(
  id: number,
  onEvent: (ev: NdjsonEvent) => void,
  payload?: ConnectHysteria2Payload,
): Promise<void> {
  await postNdjsonStream(`/api/servers/${id}/connect-hysteria2?stream=1`, onEvent, {
    method: "POST",
    headers: payload ? jsonHeaders : undefined,
    body: payload ? JSON.stringify(payload) : undefined,
  });
}

export async function setServerHysteria2InSubscriptions(
  id: number,
  enabled: boolean,
): Promise<{ ok: boolean; server: ServerDto | null }> {
  const res = await fetch(`/api/servers/${id}/hysteria2-subscriptions`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ enabled }),
  });
  return handle(res);
}

export async function setServerVlessInSubscriptions(
  id: number,
  enabled: boolean,
): Promise<{ ok: boolean; server: ServerDto | null }> {
  const res = await fetch(`/api/servers/${id}/vless-subscriptions`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ enabled }),
  });
  return handle(res);
}

export type XrayLogLevel = "none" | "error" | "warning" | "info" | "debug";

export type XrayLogStreamDto = {
  path: string | null;
  status: "ok" | "empty" | "not_found" | "no_path" | "too_large" | "permission_denied" | "unreadable";
  lines: string[];
  highlights: string[][];
  message?: string;
};

export type XrayLogsSnapshotDto = {
  server_id: number;
  server_name: string;
  host: string;
  config_path: string;
  log: {
    loglevel: XrayLogLevel;
    accessPath: string | null;
    errorPath: string | null;
    dnsLog: boolean;
  };
  xray_running: boolean;
  access: XrayLogStreamDto;
  error: XrayLogStreamDto;
  hint: string | null;
};

export async function fetchServerXrayLogs(
  serverId: number,
  lines = 300,
  opts?: { stream?: "error" | "access" | "both"; signal?: AbortSignal },
): Promise<XrayLogsSnapshotDto> {
  const stream = opts?.stream ?? "both";
  const qs = new URLSearchParams({ lines: String(lines), stream });
  const res = await fetch(`/api/servers/${serverId}/xray-logs?${qs}`, {
    credentials: "include",
    signal: opts?.signal,
  });
  return handle(res);
}

export async function patchServerXrayLogLevel(
  serverId: number,
  loglevel: XrayLogLevel,
): Promise<XrayLogsSnapshotDto> {
  const res = await fetch(`/api/servers/${serverId}/xray-logs/loglevel`, {
    method: "PATCH",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ loglevel }),
  });
  return handle(res);
}

export async function clearServerXrayLogs(
  serverId: number,
  targets: ("access" | "error")[],
): Promise<{ cleared: string[]; errors: string[]; snapshot: XrayLogsSnapshotDto }> {
  const res = await fetch(`/api/servers/${serverId}/xray-logs/clear`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ targets }),
  });
  return handle(res);
}

