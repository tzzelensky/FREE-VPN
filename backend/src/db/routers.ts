import { randomBytes } from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import { mutate, readStore } from "./store.js";
import type { OvpnClientRow, ServerRow, WgPeerRow } from "./types.js";

export const DEFAULT_WG_INTERFACE = "wg0";
export const DEFAULT_WG_PORT = 51820;
export const DEFAULT_WG_SUBNET = "10.66.66.0/24";
export const DEFAULT_WG_DNS = "1.1.1.1, 8.8.8.8";
export const DEFAULT_WG_MTU = 1420;
export const DEFAULT_WG_ALLOWED_IPS = "0.0.0.0/0";
export const DEFAULT_WG_KEEPALIVE = 25;

/** Официальные IPv4-подсети Telegram для split-tunnel OpenVPN (route-nopull). */
export const ROUTER_TELEGRAM_IPV4_ROUTES: ReadonlyArray<{ cidr: string; network: string; netmask: string }> = [
  { cidr: "91.108.4.0/22", network: "91.108.4.0", netmask: "255.255.252.0" },
  { cidr: "91.108.8.0/22", network: "91.108.8.0", netmask: "255.255.252.0" },
  { cidr: "91.108.12.0/22", network: "91.108.12.0", netmask: "255.255.252.0" },
  { cidr: "91.108.16.0/22", network: "91.108.16.0", netmask: "255.255.252.0" },
  { cidr: "91.108.20.0/22", network: "91.108.20.0", netmask: "255.255.252.0" },
  { cidr: "91.108.56.0/22", network: "91.108.56.0", netmask: "255.255.252.0" },
  { cidr: "91.105.192.0/23", network: "91.105.192.0", netmask: "255.255.254.0" },
  { cidr: "149.154.160.0/20", network: "149.154.160.0", netmask: "255.255.240.0" },
  { cidr: "185.76.151.0/24", network: "185.76.151.0", netmask: "255.255.255.0" },
  { cidr: "95.161.64.0/20", network: "95.161.64.0", netmask: "255.255.240.0" },
];

/**
 * Раздельное туннелирование (Split-tunnel): через WireGuard идут только
 * Telegram, YouTube/Google, Instagram/Meta, Discord/ChatGPT и DNS 1.1.1.1/8.8.8.8.
 * Все остальные адреса (РФ, банки, Госуслуги, локальная сеть) идут напрямую мимо VPN.
 */
export const WG_ALLOWED_IPS_SERVICES_ONLY = [
  // DNS (без подмены провайдером)
  "1.1.1.1/32",
  "8.8.8.8/32",
  // Telegram (официальные IPv4 DC)
  "91.105.192.0/23",
  "91.108.4.0/22",
  "91.108.8.0/22",
  "91.108.12.0/22",
  "91.108.16.0/22",
  "91.108.20.0/22",
  "91.108.56.0/22",
  "149.154.160.0/20",
  "185.76.151.0/24",
  // YouTube / Google / GoogleVideo
  "64.233.160.0/19",
  "74.125.0.0/16",
  "108.177.0.0/17",
  "142.250.0.0/15",
  "172.217.0.0/16",
  "172.253.0.0/16",
  "173.194.0.0/16",
  "209.85.128.0/17",
  "216.58.192.0/19",
  "216.239.32.0/19",
  // Instagram / Meta / WhatsApp
  "31.13.24.0/21",
  "31.13.64.0/18",
  "157.240.0.0/16",
  "163.70.128.0/17",
  "185.60.216.0/22",
  // Discord / ChatGPT / Cloudflare
  "104.16.0.0/13",
  "162.159.128.0/17",
  "172.64.0.0/13",
].join(", ");

/**
 * Весь IPv4 (`0.0.0.0/0`) за вычетом официальных IPv4-подсетей Telegram.
 */
export const WG_ALLOWED_IPS_BYPASS_TELEGRAM =
  "0.0.0.0/2, 64.0.0.0/4, 80.0.0.0/5, 88.0.0.0/7, 90.0.0.0/8, 91.0.0.0/10, 91.64.0.0/11, 91.96.0.0/13, 91.104.0.0/16, 91.105.0.0/17, 91.105.128.0/18, 91.105.194.0/23, 91.105.196.0/22, 91.105.200.0/21, 91.105.208.0/20, 91.105.224.0/19, 91.106.0.0/15, 91.108.0.0/22, 91.108.24.0/21, 91.108.32.0/20, 91.108.48.0/21, 91.108.60.0/22, 91.108.64.0/18, 91.108.128.0/17, 91.109.0.0/16, 91.110.0.0/15, 91.112.0.0/12, 91.128.0.0/9, 92.0.0.0/6, 96.0.0.0/3, 128.0.0.0/4, 144.0.0.0/6, 148.0.0.0/8, 149.0.0.0/9, 149.128.0.0/12, 149.144.0.0/13, 149.152.0.0/15, 149.154.0.0/17, 149.154.128.0/19, 149.154.176.0/20, 149.154.192.0/18, 149.155.0.0/16, 149.156.0.0/14, 149.160.0.0/11, 149.192.0.0/10, 150.0.0.0/7, 152.0.0.0/5, 160.0.0.0/4, 176.0.0.0/5, 184.0.0.0/8, 185.0.0.0/10, 185.64.0.0/13, 185.72.0.0/14, 185.76.0.0/17, 185.76.128.0/20, 185.76.144.0/22, 185.76.148.0/23, 185.76.150.0/24, 185.76.152.0/21, 185.76.160.0/19, 185.76.192.0/18, 185.77.0.0/16, 185.78.0.0/15, 185.80.0.0/12, 185.96.0.0/11, 185.128.0.0/9, 186.0.0.0/7, 188.0.0.0/6, 192.0.0.0/2";

export type WgRoutingMode = "all" | "services" | "bypass_tg" | "custom";

export function detectWgRoutingMode(allowedIps: string): WgRoutingMode {
  const s = String(allowedIps ?? "").trim();
  if (!s || s === DEFAULT_WG_ALLOWED_IPS) return "all";
  if (s === WG_ALLOWED_IPS_SERVICES_ONLY) return "services";
  if (s === WG_ALLOWED_IPS_BYPASS_TELEGRAM) return "bypass_tg";
  return "custom";
}

export const DEFAULT_OVPN_PORT = 1194;
export const DEFAULT_OVPN_SUBNET = "10.67.67.0/24";
export const DEFAULT_OVPN_DNS = "1.1.1.1, 8.8.8.8";

const IFACE_RE = /^[a-zA-Z][a-zA-Z0-9_-]{0,14}$/;
const IPV4_SLASH24_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.0\/24$/;
const IPV4_HOST_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?:\/32)?$/;

export function normalizeWgInterface(raw: unknown): string {
  const s = String(raw ?? "").trim();
  return IFACE_RE.test(s) ? s : DEFAULT_WG_INTERFACE;
}

export function normalizeRouterPort(raw: unknown, fallback: number): number {
  const n = Math.floor(Number(raw) || 0);
  return n >= 1 && n <= 65535 ? n : fallback;
}

export function normalizeRouterMtu(raw: unknown, fallback = DEFAULT_WG_MTU): number {
  const n = Math.floor(Number(raw) || 0);
  return n >= 1200 && n <= 1500 ? n : fallback;
}

export function parseIpv4Slash24(raw: unknown): { prefix: string; cidr: string; serverIp: string } | null {
  const s = String(raw ?? "").trim();
  const m = IPV4_SLASH24_RE.exec(s);
  if (!m) return null;
  const octets = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) return null;
  // Запрещаем loopback и multicast, требуем приватную/маршрутизируемую подсеть
  if (octets[0] === 0 || octets[0] === 127 || octets[0] >= 224) return null;
  const prefix = `${octets[0]}.${octets[1]}.${octets[2]}`;
  return {
    prefix,
    cidr: `${prefix}.0/24`,
    serverIp: `${prefix}.1`,
  };
}

export function normalizeRouterSubnet(raw: unknown, fallback: string): string {
  const parsed = parseIpv4Slash24(raw);
  return parsed ? parsed.cidr : fallback;
}

export function normalizeRouterDns(raw: unknown, fallback: string): string {
  const s = String(raw ?? "").trim();
  if (!s) return fallback;
  const parts = s
    .split(/[,\s]+/)
    .map((x) => x.trim())
    .filter((x) => /^(\d{1,3}\.){3}\d{1,3}$/.test(x))
    .filter((ip) => ip.split(".").every((o) => Number(o) >= 0 && Number(o) <= 255));
  if (parts.length === 0) return fallback;
  return [...new Set(parts)].slice(0, 4).join(", ");
}

export function normalizeServerRouterFields(s: ServerRow): Partial<ServerRow> {
  return {
    wg_deployed: s.wg_deployed === 1 ? 1 : 0,
    wg_interface: normalizeWgInterface(s.wg_interface),
    wg_port: normalizeRouterPort(s.wg_port, DEFAULT_WG_PORT),
    wg_subnet: normalizeRouterSubnet(s.wg_subnet, DEFAULT_WG_SUBNET),
    wg_ext_iface: String(s.wg_ext_iface ?? "").trim().slice(0, 32),
    wg_server_public_key: String(s.wg_server_public_key ?? "").trim().slice(0, 128),
    wg_dns: normalizeRouterDns(s.wg_dns, DEFAULT_WG_DNS),
    wg_mtu: normalizeRouterMtu(s.wg_mtu, DEFAULT_WG_MTU),
    ovpn_deployed: s.ovpn_deployed === 1 ? 1 : 0,
    ovpn_port: normalizeRouterPort(s.ovpn_port, DEFAULT_OVPN_PORT),
    ovpn_subnet: normalizeRouterSubnet(s.ovpn_subnet, DEFAULT_OVPN_SUBNET),
    ovpn_ext_iface: String(s.ovpn_ext_iface ?? "").trim().slice(0, 32),
    ovpn_dns: normalizeRouterDns(s.ovpn_dns, DEFAULT_OVPN_DNS),
  };
}

export function normalizeWgPeer(raw: unknown): WgPeerRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? "").trim();
  const serverId = Math.floor(Number(o.server_id) || 0);
  const publicKey = String(o.public_key ?? "").trim();
  const clientIp = String(o.client_ip ?? "").trim();
  if (!id || serverId <= 0 || !publicKey || !clientIp) return null;
  const userIdRaw = o.user_id != null ? Math.floor(Number(o.user_id)) : null;
  const user_id = userIdRaw != null && Number.isFinite(userIdRaw) && userIdRaw > 0 ? userIdRaw : null;
  const mtuRaw = o.mtu != null && o.mtu !== "" ? Math.floor(Number(o.mtu)) : null;
  const mtu = mtuRaw != null && mtuRaw >= 1200 && mtuRaw <= 1500 ? mtuRaw : null;
  const keepaliveRaw = Math.floor(Number(o.keepalive));
  const keepalive = Number.isFinite(keepaliveRaw) && keepaliveRaw >= 0 && keepaliveRaw <= 3600 ? keepaliveRaw : DEFAULT_WG_KEEPALIVE;
  const dnsRaw = String(o.dns ?? "").trim();
  const dns = dnsRaw ? normalizeRouterDns(dnsRaw, "") : "";
  const allowedIps = String(o.allowed_ips ?? "").trim() || DEFAULT_WG_ALLOWED_IPS;
  const now = new Date().toISOString();
  return {
    id,
    server_id: serverId,
    user_id,
    name: String(o.name ?? "Роутер").trim().slice(0, 80) || "Роутер",
    client_ip: clientIp.includes("/") ? clientIp : `${clientIp}/32`,
    public_key: publicKey,
    private_key_enc: String(o.private_key_enc ?? ""),
    preshared_key_enc: String(o.preshared_key_enc ?? ""),
    allowed_ips: allowedIps.slice(0, 2048),
    keepalive,
    dns,
    mtu,
    enabled: o.enabled === 0 || o.enabled === false ? 0 : 1,
    created_at: String(o.created_at ?? now),
    updated_at: String(o.updated_at ?? o.created_at ?? now),
  };
}

export function normalizeOvpnClient(raw: unknown): OvpnClientRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? "").trim();
  const serverId = Math.floor(Number(o.server_id) || 0);
  const commonName = String(o.common_name ?? "").trim();
  if (!id || serverId <= 0 || !commonName) return null;
  const userIdRaw = o.user_id != null ? Math.floor(Number(o.user_id)) : null;
  const user_id = userIdRaw != null && Number.isFinite(userIdRaw) && userIdRaw > 0 ? userIdRaw : null;
  const now = new Date().toISOString();
  return {
    id,
    server_id: serverId,
    user_id,
    name: String(o.name ?? commonName).trim().slice(0, 80) || commonName,
    common_name: commonName.slice(0, 64),
    config_enc: String(o.config_enc ?? ""),
    telegram_bypass: o.telegram_bypass === 1 || o.telegram_bypass === true ? 1 : 0,
    enabled: o.enabled === 0 || o.enabled === false ? 0 : 1,
    created_at: String(o.created_at ?? now),
    updated_at: String(o.updated_at ?? o.created_at ?? now),
  };
}

/**
 * Выделяет следующий свободный клиентский IP в подсети /24 (.2/32 .. .254/32).
 * .1 всегда зарезервирован за сервером WireGuard.
 */
export function allocateNextWgClientIp(subnet: string, existingIps: string[]): string {
  const parsed = parseIpv4Slash24(subnet);
  if (!parsed) {
    throw new Error(`Некорректная подсеть WireGuard (ожидается X.Y.Z.0/24): ${subnet}`);
  }
  const used = new Set<number>([1]);
  for (const raw of existingIps) {
    const m = IPV4_HOST_RE.exec(String(raw ?? "").trim());
    if (!m) continue;
    const prefix = `${m[1]}.${m[2]}.${m[3]}`;
    if (prefix === parsed.prefix) {
      used.add(Number(m[4]));
    }
  }
  for (let host = 2; host <= 254; host++) {
    if (!used.has(host)) {
      return `${parsed.prefix}.${host}/32`;
    }
  }
  throw new Error(`В подсети ${parsed.cidr} закончились свободные IP-адреса (максимум 253 пира).`);
}

/** Безопасный уникальный Common Name для сертификата Easy-RSA (только латиница, цифры, _ и -). */
export function makeOvpnCommonName(name: string, existingCns: string[]): string {
  const slug = String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  const existing = new Set(existingCns.map((c) => c.toLowerCase()));
  const base = slug ? `panel-${slug}` : "panel-router";
  for (let i = 0; i < 16; i++) {
    const suffix = randomBytes(3).toString("hex");
    const candidate = `${base}-${suffix}`.slice(0, 48);
    if (!existing.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return `panel-r-${uuidv4().slice(0, 8)}`;
}

// --- Store CRUD: WireGuard Peers ---

export function listWgPeers(serverId?: number): WgPeerRow[] {
  const rows = readStore().wg_peers ?? [];
  const filtered = serverId != null ? rows.filter((p) => p.server_id === serverId) : rows;
  return [...filtered].sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export function getWgPeer(peerId: string): WgPeerRow | undefined {
  return (readStore().wg_peers ?? []).find((p) => p.id === peerId);
}

export function createWgPeerRecord(
  input: Omit<WgPeerRow, "id" | "created_at" | "updated_at"> & { id?: string },
): WgPeerRow {
  const now = new Date().toISOString();
  const row = normalizeWgPeer({
    ...input,
    id: input.id ?? uuidv4(),
    created_at: now,
    updated_at: now,
  });
  if (!row) throw new Error("Некорректные данные WireGuard-пира");
  mutate((store) => {
    if (!Array.isArray(store.wg_peers)) store.wg_peers = [];
    store.wg_peers.push(row);
  });
  return row;
}

export function updateWgPeerRecord(
  peerId: string,
  patch: Partial<Pick<WgPeerRow, "name" | "user_id" | "enabled" | "mtu" | "dns" | "allowed_ips" | "keepalive">>,
): WgPeerRow | undefined {
  let updated: WgPeerRow | undefined;
  mutate((store) => {
    if (!Array.isArray(store.wg_peers)) store.wg_peers = [];
    const idx = store.wg_peers.findIndex((p) => p.id === peerId);
    if (idx < 0) return;
    const prev = store.wg_peers[idx]!;
    const next = normalizeWgPeer({
      ...prev,
      ...patch,
      updated_at: new Date().toISOString(),
    });
    if (!next) return;
    store.wg_peers[idx] = next;
    updated = next;
  });
  return updated;
}

export function deleteWgPeerRecord(peerId: string): boolean {
  let removed = false;
  mutate((store) => {
    if (!Array.isArray(store.wg_peers)) return;
    const before = store.wg_peers.length;
    store.wg_peers = store.wg_peers.filter((p) => p.id !== peerId);
    removed = store.wg_peers.length < before;
  });
  return removed;
}

export function deleteWgPeersForServer(serverId: number): number {
  let count = 0;
  mutate((store) => {
    if (!Array.isArray(store.wg_peers)) return;
    const before = store.wg_peers.length;
    store.wg_peers = store.wg_peers.filter((p) => p.server_id !== serverId);
    count = before - store.wg_peers.length;
  });
  return count;
}

// --- Store CRUD: OpenVPN TCP Clients ---

export function listOvpnClients(serverId?: number): OvpnClientRow[] {
  const rows = readStore().ovpn_clients ?? [];
  const filtered = serverId != null ? rows.filter((c) => c.server_id === serverId) : rows;
  return [...filtered].sort((a, b) => a.created_at.localeCompare(b.created_at));
}

export function getOvpnClient(clientId: string): OvpnClientRow | undefined {
  return (readStore().ovpn_clients ?? []).find((c) => c.id === clientId);
}

export function createOvpnClientRecord(
  input: Omit<OvpnClientRow, "id" | "created_at" | "updated_at"> & { id?: string },
): OvpnClientRow {
  const now = new Date().toISOString();
  const row = normalizeOvpnClient({
    ...input,
    id: input.id ?? uuidv4(),
    created_at: now,
    updated_at: now,
  });
  if (!row) throw new Error("Некорректные данные OpenVPN-клиента");
  mutate((store) => {
    if (!Array.isArray(store.ovpn_clients)) store.ovpn_clients = [];
    store.ovpn_clients.push(row);
  });
  return row;
}

export function updateOvpnClientRecord(
  clientId: string,
  patch: Partial<Pick<OvpnClientRow, "name" | "user_id" | "enabled" | "config_enc" | "telegram_bypass">>,
): OvpnClientRow | undefined {
  let updated: OvpnClientRow | undefined;
  mutate((store) => {
    if (!Array.isArray(store.ovpn_clients)) store.ovpn_clients = [];
    const idx = store.ovpn_clients.findIndex((c) => c.id === clientId);
    if (idx < 0) return;
    const prev = store.ovpn_clients[idx]!;
    const next = normalizeOvpnClient({
      ...prev,
      ...patch,
      updated_at: new Date().toISOString(),
    });
    if (!next) return;
    store.ovpn_clients[idx] = next;
    updated = next;
  });
  return updated;
}

export function deleteOvpnClientRecord(clientId: string): boolean {
  let removed = false;
  mutate((store) => {
    if (!Array.isArray(store.ovpn_clients)) return;
    const before = store.ovpn_clients.length;
    store.ovpn_clients = store.ovpn_clients.filter((c) => c.id !== clientId);
    removed = store.ovpn_clients.length < before;
  });
  return removed;
}

export function deleteOvpnClientsForServer(serverId: number): number {
  let count = 0;
  mutate((store) => {
    if (!Array.isArray(store.ovpn_clients)) return;
    const before = store.ovpn_clients.length;
    store.ovpn_clients = store.ovpn_clients.filter((c) => c.server_id !== serverId);
    count = before - store.ovpn_clients.length;
  });
  return count;
}
