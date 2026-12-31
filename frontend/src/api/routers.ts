import { handle, jsonHeaders } from "./client";

export type RouterServerDto = {
  id: number;
  name: string;
  host: string;
  country_code: string;
  country_flag: string;
  last_ssh_ok: boolean;
  wg_deployed: boolean;
  wg_interface: string;
  wg_port: number;
  wg_subnet: string;
  wg_ext_iface: string;
  wg_server_public_key: string;
  wg_dns: string;
  wg_mtu: number;
  wg_peers_count: number;
  ovpn_deployed: boolean;
  ovpn_port: number;
  ovpn_subnet: string;
  ovpn_ext_iface: string;
  ovpn_dns: string;
  ovpn_clients_count: number;
};

export type WgRoutingModeDto = "all" | "services" | "bypass_tg" | "custom";

export type WgPeerDto = {
  id: string;
  server_id: number;
  user_id: number | null;
  user_name: string | null;
  name: string;
  client_ip: string;
  public_key: string;
  has_preshared_key: boolean;
  allowed_ips: string;
  routing_mode?: WgRoutingModeDto;
  bypass_telegram?: boolean;
  keepalive: number;
  dns: string;
  mtu: number | null;
  enabled: boolean;
  created_at: string;
  updated_at: string;
};

export type WgCudyFieldsDto = {
  privateKey: string;
  address: string;
  dns: string;
  mtu: number;
  serverPublicKey: string;
  endpoint: string;
  allowedIps: string;
  persistentKeepalive: number;
  presharedKey: string;
};

export type WgPeerConfigDto = {
  ok: boolean;
  filename: string;
  conf: string;
  cudy: WgCudyFieldsDto;
};

export type WgLivePeerStatDto = {
  public_key: string;
  has_preshared_key: boolean;
  endpoint: string | null;
  allowed_ips: string;
  latest_handshake: number;
  handshake_age_sec: number | null;
  rx_bytes: number;
  tx_bytes: number;
  persistent_keepalive: number | null;
  online: boolean;
};

export type WgLiveStatusDto = {
  active: boolean;
  iface: string;
  server_public_key: string;
  listen_port: number;
  peers: WgLivePeerStatDto[];
  raw_error?: string;
};

export type OvpnClientDto = {
  id: string;
  server_id: number;
  user_id: number | null;
  user_name: string | null;
  name: string;
  common_name: string;
  telegram_bypass?: boolean;
  has_config: boolean;
  enabled: boolean;
  created_at: string;
  updated_at: string;
};

export type OvpnLiveClientDto = {
  common_name: string;
  real_address: string;
  virtual_address: string;
  rx_bytes: number;
  tx_bytes: number;
  connected_since: string;
};

export type OvpnLiveStatusDto = {
  active: boolean;
  clients: OvpnLiveClientDto[];
  raw_error?: string;
};

export type RouterFirewallResultDto = {
  kind: string;
  opened: boolean;
  already_open: boolean;
  detail: string;
  manual_command: string | null;
  cloud_security_group_hint: string | null;
};

export async function listRouterServers(): Promise<{ servers: RouterServerDto[] }> {
  const res = await fetch("/api/routers/servers", { credentials: "include" });
  return handle(res);
}

// --- WireGuard ---

export async function deployServerWireguard(
  serverId: number,
  body: { iface?: string; port?: number; subnet?: string; dns?: string; mtu?: number },
): Promise<{
  ok: boolean;
  server: RouterServerDto;
  firewall: RouterFirewallResultDto;
  xray_active_after: boolean;
}> {
  const res = await fetch(`/api/routers/${serverId}/wg/deploy`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handle(res);
}

export async function uninstallServerWireguard(
  serverId: number,
  purgePeers = false,
): Promise<{ ok: boolean; server: RouterServerDto }> {
  const qs = purgePeers ? "?purgePeers=1" : "";
  const res = await fetch(`/api/routers/${serverId}/wg${qs}`, {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}

export async function fetchWireguardStatus(
  serverId: number,
): Promise<{ ok: boolean; status: WgLiveStatusDto }> {
  const res = await fetch(`/api/routers/${serverId}/wg/status`, { credentials: "include" });
  return handle(res);
}

export async function listWireguardPeers(
  serverId: number,
): Promise<{ peers: WgPeerDto[] }> {
  const res = await fetch(`/api/routers/${serverId}/wg/peers`, { credentials: "include" });
  return handle(res);
}

export async function createWireguardPeer(
  serverId: number,
  body: {
    name: string;
    user_id?: number | null;
    allowed_ips?: string;
    routing_mode?: "all" | "services" | "bypass_tg";
    bypass_telegram?: boolean;
    keepalive?: number;
    dns?: string;
    mtu?: number | null;
    use_preshared_key?: boolean;
  },
): Promise<{ ok: boolean; peer: WgPeerDto; config: Omit<WgPeerConfigDto, "ok"> }> {
  const res = await fetch(`/api/routers/${serverId}/wg/peers`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handle(res);
}

export async function updateWireguardPeer(
  serverId: number,
  peerId: string,
  body: {
    name?: string;
    user_id?: number | null;
    enabled?: boolean;
    mtu?: number | null;
    dns?: string;
    allowed_ips?: string;
    routing_mode?: "all" | "services" | "bypass_tg";
    bypass_telegram?: boolean;
    keepalive?: number;
  },
): Promise<{ ok: boolean; peer: WgPeerDto }> {
  const res = await fetch(`/api/routers/${serverId}/wg/peers/${encodeURIComponent(peerId)}`, {
    method: "PATCH",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handle(res);
}

export async function deleteWireguardPeer(
  serverId: number,
  peerId: string,
): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/routers/${serverId}/wg/peers/${encodeURIComponent(peerId)}`, {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}

export async function fetchWireguardPeerConfig(
  serverId: number,
  peerId: string,
): Promise<WgPeerConfigDto> {
  const res = await fetch(`/api/routers/${serverId}/wg/peers/${encodeURIComponent(peerId)}/config`, {
    credentials: "include",
  });
  return handle(res);
}

export function getWireguardPeerDownloadUrl(serverId: number, peerId: string): string {
  return `/api/routers/${serverId}/wg/peers/${encodeURIComponent(peerId)}/download`;
}

export function getOpenvpnClientDownloadUrl(serverId: number, clientId: string): string {
  return `/api/routers/${serverId}/ovpn/clients/${encodeURIComponent(clientId)}/download`;
}

// --- OpenVPN TCP ---

export async function deployServerOpenvpnTcp(
  serverId: number,
  body: { port?: number; subnet?: string; dns?: string },
): Promise<{
  ok: boolean;
  server: RouterServerDto;
  firewall: RouterFirewallResultDto;
  xray_active_after: boolean;
}> {
  const res = await fetch(`/api/routers/${serverId}/ovpn/deploy`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handle(res);
}

export async function uninstallServerOpenvpnTcp(
  serverId: number,
): Promise<{ ok: boolean; server: RouterServerDto }> {
  const res = await fetch(`/api/routers/${serverId}/ovpn`, {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}

export async function fetchOpenvpnTcpStatus(
  serverId: number,
): Promise<{ ok: boolean; status: OvpnLiveStatusDto }> {
  const res = await fetch(`/api/routers/${serverId}/ovpn/status`, { credentials: "include" });
  return handle(res);
}

export async function listOpenvpnTcpClients(
  serverId: number,
): Promise<{ clients: OvpnClientDto[] }> {
  const res = await fetch(`/api/routers/${serverId}/ovpn/clients`, { credentials: "include" });
  return handle(res);
}

export async function createOpenvpnTcpClient(
  serverId: number,
  body: { name: string; user_id?: number | null; telegram_bypass?: boolean },
): Promise<{ ok: boolean; client: OvpnClientDto; filename: string; ovpn: string }> {
  const res = await fetch(`/api/routers/${serverId}/ovpn/clients`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handle(res);
}

export async function updateOpenvpnTcpClient(
  serverId: number,
  clientId: string,
  body: { name?: string; telegram_bypass?: boolean },
): Promise<{ ok: boolean; client: OvpnClientDto }> {
  const res = await fetch(`/api/routers/${serverId}/ovpn/clients/${encodeURIComponent(clientId)}`, {
    method: "PATCH",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handle(res);
}

export async function deleteOpenvpnTcpClient(
  serverId: number,
  clientId: string,
): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/routers/${serverId}/ovpn/clients/${encodeURIComponent(clientId)}`, {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}
