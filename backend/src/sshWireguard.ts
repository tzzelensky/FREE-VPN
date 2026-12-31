import crypto from "node:crypto";
import { shellQuote, sshExecCommand, sshSftpWriteOn, withSsh, type SshConfig } from "./ssh.js";
import type { FirewallKind, FirewallOpenResult } from "./sshFirewall.js";
import {
  DEFAULT_WG_ALLOWED_IPS,
  DEFAULT_WG_DNS,
  DEFAULT_WG_INTERFACE,
  DEFAULT_WG_KEEPALIVE,
  DEFAULT_WG_MTU,
  DEFAULT_WG_PORT,
  DEFAULT_WG_SUBNET,
  normalizeRouterDns,
  normalizeRouterMtu,
  normalizeRouterPort,
  normalizeWgInterface,
  parseIpv4Slash24,
} from "./db/routers.js";

export type RouterPreflightResult = {
  os_id: string;
  os_pretty: string;
  ext_iface: string;
  firewall: FirewallKind;
  port_conflict: string | null;
  xray_active_before: boolean;
};

export type WgLivePeerStat = {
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

export type WgLiveStatus = {
  active: boolean;
  iface: string;
  server_public_key: string;
  listen_port: number;
  peers: WgLivePeerStat[];
  raw_error?: string;
};

export type WgCudyFields = {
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

export type WgDeployOptions = {
  iface?: string;
  port?: number;
  subnet?: string;
  dns?: string;
  mtu?: number;
};

export type WgDeployPeerSeed = {
  public_key: string;
  preshared_key?: string;
  client_ip: string;
  keepalive?: number;
  enabled?: boolean;
};

export type WgDeployResult = {
  iface: string;
  port: number;
  subnet: string;
  ext_iface: string;
  server_public_key: string;
  dns: string;
  mtu: number;
  firewall: FirewallOpenResult;
  preflight: RouterPreflightResult;
  xray_active_after: boolean;
};

const EXT_IFACE_RE = /^[a-zA-Z0-9_.:@-]{1,32}$/;

/** Записывает текстовый файл на удалённый VPS через SFTP-сессию. */
export async function sshWriteRemoteFile(cfg: SshConfig, remotePath: string, content: string): Promise<void> {
  await withSsh(cfg, async (conn) => {
    await sshSftpWriteOn(conn, remotePath, Buffer.from(content, "utf8"));
  });
}

/**
 * Генерация пары ключей X25519 в формате WireGuard (raw 32 байта в base64).
 * PKCS8/SPKI DER для X25519 имеет фиксированный заголовок, последние 32 байта — сырой ключ.
 */
export function generateWgKeypair(): { privateKey: string; publicKey: string } {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("x25519");
  const privDer = privateKey.export({ format: "der", type: "pkcs8" });
  const pubDer = publicKey.export({ format: "der", type: "spki" });
  return {
    privateKey: privDer.subarray(privDer.length - 32).toString("base64"),
    publicKey: pubDer.subarray(pubDer.length - 32).toString("base64"),
  };
}

export function generateWgPresharedKey(): string {
  return crypto.randomBytes(32).toString("base64");
}

/** Извлекает внешний сетевой интерфейс из вывода `ip -4 route show default`. */
export function parseDefaultInterface(ipRouteOut: string): string {
  const lines = String(ipRouteOut ?? "").split(/\r?\n/);
  for (const line of lines) {
    const m = /\bdev\s+([^\s]+)/.exec(line);
    if (m && m[1] && EXT_IFACE_RE.test(m[1])) {
      return m[1];
    }
  }
  return "";
}

/**
 * Проверяет вывод `ss -Hlunp` / `ss -Hltnp` на занятость порта `port`.
 * Возвращает описание конфликта или `null`, если порт свободен (или занят разрешённым процессом при редеплое).
 */
export function parseListeningPortConflict(
  ssOut: string,
  port: number,
  allowProcessSubstrings: string[] = [],
): string | null {
  const lines = String(ssOut ?? "").split(/\r?\n/);
  const portSuffixRe = new RegExp(`[:.]${port}(?:\\s|$)`);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const cols = line.split(/\s+/);
    // В `ss -Hlunp` / `ss -Hltnp` локальный адрес обычно в 4-м столбце (index 3 или 4 в зависимости от версии ss)
    const localCols = cols.slice(2, 6);
    if (!localCols.some((c) => portSuffixRe.test(c))) continue;
    const rest = cols.slice(5).join(" ");
    if (
      allowProcessSubstrings.length > 0 &&
      allowProcessSubstrings.some((sub) => sub && rest.toLowerCase().includes(sub.toLowerCase()))
    ) {
      continue;
    }
    const procMatch = /users:\(\("([^"]+)"/.exec(rest);
    const procName = procMatch ? procMatch[1] : rest || "неизвестный процесс";
    return `Порт ${port} уже занят процессом: ${procName}`;
  }
  return null;
}

/**
 * Чистый парсер вывода `wg show <iface> dump`.
 * Формат:
 *   строка 1 (интерфейс): private_key \t public_key \t listen_port \t fwmark
 *   строки 2+ (пиры):     public_key \t preshared_key \t endpoint \t allowed_ips \t latest_handshake \t rx \t tx \t persistent_keepalive
 */
export function parseWgDumpOutput(
  raw: string,
  iface = DEFAULT_WG_INTERFACE,
  nowEpochSec = Math.floor(Date.now() / 1000),
): WgLiveStatus {
  const lines = String(raw ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    return {
      active: false,
      iface,
      server_public_key: "",
      listen_port: 0,
      peers: [],
    };
  }
  const head = lines[0]!.split("\t");
  const serverPublicKey = (head[1] ?? "").trim();
  const listenPort = Math.max(0, Math.floor(Number(head[2]) || 0));
  const peers: WgLivePeerStat[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i]!.split("\t");
    if (cols.length < 8) continue;
    const publicKey = cols[0]!.trim();
    if (!publicKey) continue;
    const psk = cols[1]!.trim();
    const ep = cols[2]!.trim();
    const allowedIps = cols[3]!.trim();
    const latestHandshake = Math.max(0, Math.floor(Number(cols[4]) || 0));
    const rxBytes = Math.max(0, Math.floor(Number(cols[5]) || 0));
    const txBytes = Math.max(0, Math.floor(Number(cols[6]) || 0));
    const kaRaw = cols[7]!.trim();
    const persistentKeepalive = kaRaw === "off" || !kaRaw ? null : Math.max(0, Math.floor(Number(kaRaw) || 0));
    const handshakeAgeSec = latestHandshake > 0 ? Math.max(0, nowEpochSec - latestHandshake) : null;
    const online = handshakeAgeSec != null && handshakeAgeSec <= 180;
    peers.push({
      public_key: publicKey,
      has_preshared_key: Boolean(psk && psk !== "(none)"),
      endpoint: ep && ep !== "(none)" ? ep : null,
      allowed_ips: allowedIps,
      latest_handshake: latestHandshake,
      handshake_age_sec: handshakeAgeSec,
      rx_bytes: rxBytes,
      tx_bytes: txBytes,
      persistent_keepalive: persistentKeepalive,
      online,
    });
  }
  return {
    active: Boolean(serverPublicKey && listenPort > 0),
    iface,
    server_public_key: serverPublicKey,
    listen_port: listenPort,
    peers,
  };
}

/** Строит конфиг сервера `/etc/wireguard/<iface>.conf` с изолированными NAT/FORWARD правилами (без `iptables -F`). */
export function buildWgServerConfig(params: {
  serverPrivateKey: string;
  subnet: string;
  port: number;
  extIface: string;
  mtu?: number;
  peers?: WgDeployPeerSeed[];
}): string {
  const parsed = parseIpv4Slash24(params.subnet);
  if (!parsed) throw new Error(`Некорректная подсеть WireGuard: ${params.subnet}`);
  if (!EXT_IFACE_RE.test(params.extIface)) {
    throw new Error(`Некорректный внешний сетевой интерфейс: ${params.extIface}`);
  }
  const port = normalizeRouterPort(params.port, DEFAULT_WG_PORT);
  const mtu = normalizeRouterMtu(params.mtu, DEFAULT_WG_MTU);
  const ext = params.extIface;
  const cidr = parsed.cidr;

  // Строго изолированные правила только для интерфейса %i и подсети WireGuard (без flush!).
  // Используем -I FORWARD 1, чтобы правила срабатывали до любых catch-all DROP/REJECT (например, ufw/Docker).
  const postUp = [
    "iptables -C FORWARD -i %i -j ACCEPT 2>/dev/null || iptables -I FORWARD 1 -i %i -j ACCEPT",
    "iptables -C FORWARD -o %i -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT 2>/dev/null || iptables -I FORWARD 1 -o %i -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT",
    `iptables -t nat -C POSTROUTING -s ${cidr} -o ${ext} -j MASQUERADE 2>/dev/null || iptables -t nat -A POSTROUTING -s ${cidr} -o ${ext} -j MASQUERADE`,
  ].join("; ");

  const postDown = [
    "iptables -D FORWARD -i %i -j ACCEPT 2>/dev/null || true",
    "iptables -D FORWARD -o %i -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT 2>/dev/null || true",
    `iptables -t nat -D POSTROUTING -s ${cidr} -o ${ext} -j MASQUERADE 2>/dev/null || true`,
  ].join("; ");

  const lines: string[] = [
    "[Interface]",
    `Address = ${parsed.serverIp}/24`,
    `ListenPort = ${port}`,
    `PrivateKey = ${params.serverPrivateKey.trim()}`,
    `MTU = ${mtu}`,
    `PostUp = ${postUp}`,
    `PostDown = ${postDown}`,
  ];

  for (const peer of params.peers ?? []) {
    if (peer.enabled === false) continue;
    lines.push("");
    lines.push("[Peer]");
    lines.push(`PublicKey = ${peer.public_key.trim()}`);
    if (peer.preshared_key && peer.preshared_key.trim()) {
      lines.push(`PresharedKey = ${peer.preshared_key.trim()}`);
    }
    const ip = peer.client_ip.includes("/") ? peer.client_ip.trim() : `${peer.client_ip.trim()}/32`;
    lines.push(`AllowedIPs = ${ip}`);
  }

  return `${lines.join("\n")}\n`;
}

/** Строит клиентский `.conf` WireGuard и структурированные поля для ручного ввода в роутер Cudy/Keenetic/MikroTik. */
export function buildWgClientConfig(params: {
  privateKey: string;
  clientIp: string;
  dns: string;
  mtu: number;
  serverPublicKey: string;
  serverHost: string;
  serverPort: number;
  allowedIps?: string;
  persistentKeepalive?: number;
  presharedKey?: string;
}): { conf: string; cudy: WgCudyFields } {
  const address = params.clientIp.includes("/") ? params.clientIp.trim() : `${params.clientIp.trim()}/32`;
  const dns = normalizeRouterDns(params.dns, DEFAULT_WG_DNS);
  const mtu = normalizeRouterMtu(params.mtu, DEFAULT_WG_MTU);
  const allowedIps = String(params.allowedIps ?? "").trim() || DEFAULT_WG_ALLOWED_IPS;
  const persistentKeepalive =
    Number.isFinite(params.persistentKeepalive) && (params.persistentKeepalive ?? 0) >= 0
      ? Math.floor(params.persistentKeepalive!)
      : DEFAULT_WG_KEEPALIVE;
  const presharedKey = String(params.presharedKey ?? "").trim();
  const endpoint = `${params.serverHost.trim()}:${normalizeRouterPort(params.serverPort, DEFAULT_WG_PORT)}`;

  const confLines: string[] = [
    "[Interface]",
    `PrivateKey = ${params.privateKey.trim()}`,
    `Address = ${address}`,
    `DNS = ${dns}`,
    `MTU = ${mtu}`,
    "",
    "[Peer]",
    `PublicKey = ${params.serverPublicKey.trim()}`,
  ];
  if (presharedKey) {
    confLines.push(`PresharedKey = ${presharedKey}`);
  }
  confLines.push(`Endpoint = ${endpoint}`);
  confLines.push(`AllowedIPs = ${allowedIps}`);
  if (persistentKeepalive > 0) {
    confLines.push(`PersistentKeepalive = ${persistentKeepalive}`);
  }

  return {
    conf: `${confLines.join("\n")}\n`,
    cudy: {
      privateKey: params.privateKey.trim(),
      address,
      dns,
      mtu,
      serverPublicKey: params.serverPublicKey.trim(),
      endpoint,
      allowedIps,
      persistentKeepalive,
      presharedKey,
    },
  };
}

async function isXrayActiveOnServer(cfg: SshConfig): Promise<boolean> {
  const r = await sshExecCommand(
    cfg,
    "(systemctl is-active --quiet xray 2>/dev/null || systemctl is-active --quiet vpnpanel-xray 2>/dev/null || pgrep -x xray >/dev/null 2>&1) && echo active || echo inactive",
  );
  return r.stdout.trim() === "active";
}

/**
 * Безопасное определение АКТИВНОГО firewall на VPS.
 * В отличие от experimentFirewall.detectFirewallKind, НЕ считает неактивный ufw активным,
 * чтобы никогда не выполнять `ufw --force enable` и не заблокировать SSH / VLESS / Xray / Nginx.
 */
export async function detectActiveFirewallKind(cfg: SshConfig): Promise<FirewallKind> {
  const ufwStatus = await sshExecCommand(cfg, "command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | head -n 1 || true");
  if (/status:\s*active/i.test(ufwStatus.stdout)) return "ufw";

  const fw = await sshExecCommand(cfg, "command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state 2>/dev/null || true");
  if (/running/i.test(fw.stdout)) return "firewalld";

  const ipt = await sshExecCommand(cfg, "command -v iptables >/dev/null 2>&1 && iptables -L INPUT -n 2>/dev/null | head -n 1 || true");
  if (ipt.stdout.trim().length > 2) return "iptables";

  const nftInet = await sshExecCommand(cfg, "command -v nft >/dev/null 2>&1 && nft list table inet filter 2>/dev/null | head -n 1 || true");
  if (nftInet.stdout.trim().length > 2) return "nftables";

  return "none";
}

/**
 * Безопасно открывает ТОЛЬКО один порт (`port/proto`) в активном firewall.
 * Никогда не включает неактивный `ufw` и никогда не делает `iptables -F`.
 */
export async function openRouterFirewallPort(
  cfg: SshConfig,
  port: number,
  proto: "tcp" | "udp",
): Promise<FirewallOpenResult> {
  const safePort = normalizeRouterPort(port, proto === "udp" ? DEFAULT_WG_PORT : 1194);
  const cloudHint = `Если порт закрыт в панели хостинга / Security Group, откройте ${proto.toUpperCase()} ${safePort} вручную.`;
  const kind = await detectActiveFirewallKind(cfg);

  if (kind === "ufw") {
    const check = await sshExecCommand(cfg, `ufw status 2>/dev/null | grep -E '(^|[[:space:]])${safePort}/${proto}([[:space:]]|$)' || true`);
    if (/ALLOW/i.test(check.stdout)) {
      return {
        kind: "ufw",
        opened: true,
        already_open: true,
        detail: `Порт ${safePort}/${proto} уже разрешён в активном ufw.`,
        manual_command: `ufw allow ${safePort}/${proto}`,
        cloud_security_group_hint: cloudHint,
      };
    }
    const r = await sshExecCommand(cfg, `ufw allow ${safePort}/${proto} 2>&1`);
    const ok = (r.code ?? 1) === 0 || /skipping|already|added/i.test(r.stdout);
    return {
      kind: "ufw",
      opened: ok,
      already_open: false,
      detail: ok ? `Правило ufw allow ${safePort}/${proto} добавлено.` : `Ошибка ufw: ${(r.stderr || r.stdout).slice(0, 200)}`,
      manual_command: `ufw allow ${safePort}/${proto}`,
      cloud_security_group_hint: cloudHint,
    };
  }

  if (kind === "firewalld") {
    const check = await sshExecCommand(cfg, `firewall-cmd --list-ports 2>/dev/null | grep -w '${safePort}/${proto}' && echo yes || true`);
    if (check.stdout.includes("yes")) {
      return {
        kind: "firewalld",
        opened: true,
        already_open: true,
        detail: `Порт ${safePort}/${proto} уже разрешён в firewalld.`,
        manual_command: `firewall-cmd --permanent --add-port=${safePort}/${proto} && firewall-cmd --reload`,
        cloud_security_group_hint: cloudHint,
      };
    }
    const r = await sshExecCommand(
      cfg,
      `firewall-cmd --permanent --add-port=${safePort}/${proto} 2>&1 && firewall-cmd --reload 2>&1`,
    );
    const ok = (r.code ?? 1) === 0 || /already_enabled|success/i.test(r.stdout);
    return {
      kind: "firewalld",
      opened: ok,
      already_open: false,
      detail: ok ? `Порт ${safePort}/${proto} открыт в firewalld.` : `Ошибка firewalld: ${(r.stderr || r.stdout).slice(0, 200)}`,
      manual_command: `firewall-cmd --permanent --add-port=${safePort}/${proto} && firewall-cmd --reload`,
      cloud_security_group_hint: cloudHint,
    };
  }

  if (kind === "iptables") {
    const head = await sshExecCommand(cfg, "iptables -L INPUT -n 2>/dev/null | head -n 1 || true");
    if (/policy ACCEPT/i.test(head.stdout)) {
      return {
        kind: "iptables",
        opened: true,
        already_open: true,
        detail: `ufw/firewalld не активны, iptables INPUT policy ACCEPT — порт ${safePort}/${proto} доступен на хосте.`,
        manual_command: `iptables -I INPUT -p ${proto} --dport ${safePort} -j ACCEPT`,
        cloud_security_group_hint: cloudHint,
      };
    }
    const cmd = `iptables -C INPUT -p ${proto} --dport ${safePort} -j ACCEPT 2>/dev/null || iptables -I INPUT 1 -p ${proto} --dport ${safePort} -j ACCEPT`;
    const r = await sshExecCommand(cfg, `${cmd} 2>&1`);
    const ok = (r.code ?? 1) === 0;
    return {
      kind: "iptables",
      opened: ok,
      already_open: false,
      detail: ok ? `Правило iptables для ${safePort}/${proto} добавлено.` : `Ошибка iptables: ${(r.stderr || r.stdout).slice(0, 200)}`,
      manual_command: `iptables -I INPUT 1 -p ${proto} --dport ${safePort} -j ACCEPT`,
      cloud_security_group_hint: cloudHint,
    };
  }

  if (kind === "nftables") {
    const r = await sshExecCommand(cfg, `nft add rule inet filter input ${proto} dport ${safePort} accept 2>&1`);
    const ok = (r.code ?? 1) === 0;
    return {
      kind: "nftables",
      opened: ok,
      already_open: false,
      detail: ok ? `Правило nftables для ${safePort}/${proto} добавлено.` : `Ошибка nftables: ${(r.stderr || r.stdout).slice(0, 200)}`,
      manual_command: `nft add rule inet filter input ${proto} dport ${safePort} accept`,
      cloud_security_group_hint: cloudHint,
    };
  }

  return {
    kind: "none",
    opened: true,
    already_open: true,
    detail: `Активный локальный firewall не обнаружен — порт ${safePort}/${proto} не блокируется на хосте.`,
    manual_command: null,
    cloud_security_group_hint: cloudHint,
  };
}

/** Preflight-проверка VPS перед установкой WireGuard или OpenVPN TCP. */
export async function preflightRouterServer(
  cfg: SshConfig,
  proto: "udp" | "tcp",
  port: number,
  allowProcessSubstrings: string[] = [],
  wgOwnIface?: string,
): Promise<RouterPreflightResult> {
  const [osRes, routeRes, ssRes, firewall, xrayActive, wgPortRes] = await Promise.all([
    sshExecCommand(cfg, "cat /etc/os-release 2>/dev/null || true"),
    sshExecCommand(cfg, "ip -4 route show default 2>/dev/null || true"),
    sshExecCommand(cfg, proto === "udp" ? "ss -Hlunp 2>/dev/null || true" : "ss -Hltnp 2>/dev/null || true"),
    detectActiveFirewallKind(cfg),
    isXrayActiveOnServer(cfg),
    proto === "udp" && wgOwnIface
      ? sshExecCommand(cfg, `wg show ${shellQuote(wgOwnIface)} listen-port 2>/dev/null || true`)
      : Promise.resolve({ stdout: "", stderr: "", code: 0 }),
  ]);

  const idMatch = /^ID=["']?([^"'\n]+)["']?/m.exec(osRes.stdout);
  const prettyMatch = /^PRETTY_NAME=["']?([^"'\n]+)["']?/m.exec(osRes.stdout);
  const extIface = parseDefaultInterface(routeRes.stdout);
  // Ядерный сокет WireGuard не имеет users:(...) в `ss -Hlunp`; если порт занят нашим же интерфейсом wgIface — это не конфликт.
  const ownWgPort = Math.floor(Number(wgPortRes.stdout.trim()) || 0);
  const conflict =
    ownWgPort > 0 && ownWgPort === port
      ? null
      : parseListeningPortConflict(ssRes.stdout, port, allowProcessSubstrings);

  return {
    os_id: (idMatch?.[1] ?? "unknown").trim().toLowerCase(),
    os_pretty: (prettyMatch?.[1] ?? "Linux").trim(),
    ext_iface: extIface,
    firewall,
    port_conflict: conflict,
    xray_active_before: xrayActive,
  };
}

/** Установка / переустановка стандартного WireGuard на VPS без влияния на Xray/VLESS/Hysteria2/Nginx. */
export async function deployWireguardOnServer(
  cfg: SshConfig,
  opts: WgDeployOptions = {},
  existingPeers: WgDeployPeerSeed[] = [],
): Promise<WgDeployResult> {
  const iface = normalizeWgInterface(opts.iface ?? DEFAULT_WG_INTERFACE);
  const port = normalizeRouterPort(opts.port, DEFAULT_WG_PORT);
  const parsedSubnet = parseIpv4Slash24(opts.subnet ?? DEFAULT_WG_SUBNET);
  if (!parsedSubnet) {
    throw new Error(`Некорректная подсеть WireGuard (ожидается формат X.Y.Z.0/24): ${opts.subnet}`);
  }
  const dns = normalizeRouterDns(opts.dns, DEFAULT_WG_DNS);
  const mtu = normalizeRouterMtu(opts.mtu, DEFAULT_WG_MTU);

  const preflight = await preflightRouterServer(cfg, "udp", port, ["wireguard", iface], iface);
  if (!preflight.ext_iface) {
    throw new Error("Не удалось определить внешний сетевой интерфейс VPS (ip -4 route show default пуст).");
  }
  if (preflight.port_conflict) {
    throw new Error(`${preflight.port_conflict}. Выберите другой свободный UDP-порт.`);
  }

  // 1. Установка wireguard и wireguard-tools
  const installCmd = [
    "if ! command -v wg >/dev/null 2>&1 || ! command -v wg-quick >/dev/null 2>&1; then",
    "  if command -v apt-get >/dev/null 2>&1; then",
    "    DEBIAN_FRONTEND=noninteractive apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq wireguard wireguard-tools iptables;",
    "  elif command -v dnf >/dev/null 2>&1; then",
    "    dnf install -y -q wireguard-tools iptables;",
    "  elif command -v yum >/dev/null 2>&1; then",
    "    yum install -y -q wireguard-tools iptables;",
    "  else",
    "    echo 'Неподдерживаемый пакетный менеджер' >&2; exit 1;",
    "  fi;",
    "fi",
  ].join(" ");
  const inst = await sshExecCommand(cfg, installCmd);
  if ((inst.code ?? 1) !== 0) {
    throw new Error(`Ошибка установки WireGuard: ${(inst.stderr || inst.stdout).slice(0, 400)}`);
  }

  // 2. Включаем IPv4 forwarding через отдельный drop-in файл
  await sshWriteRemoteFile(cfg, "/etc/sysctl.d/99-panel-wg.conf", "net.ipv4.ip_forward=1\n");
  await sshExecCommand(cfg, "sysctl -p /etc/sysctl.d/99-panel-wg.conf >/dev/null 2>&1 || sysctl --system >/dev/null 2>&1 || true");

  // 3. Ключи сервера (переиспользуем существующий ключ при редеплое, чтобы клиенты не отвалились)
  const keyPath = `/etc/wireguard/${iface}.key`;
  const keyRes = await sshExecCommand(
    cfg,
    `mkdir -p /etc/wireguard && chmod 700 /etc/wireguard && ` +
      `if [ ! -s ${shellQuote(keyPath)} ]; then umask 077 && wg genkey > ${shellQuote(keyPath)}; fi && ` +
      `chmod 600 ${shellQuote(keyPath)} && ` +
      `PRIV=$(cat ${shellQuote(keyPath)}) && PUB=$(printf '%s' "$PRIV" | wg pubkey) && ` +
      `printf '%s\\n%s\\n' "$PRIV" "$PUB"`,
  );
  const keyLines = keyRes.stdout.trim().split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if ((keyRes.code ?? 1) !== 0 || keyLines.length < 2) {
    throw new Error(`Не удалось получить/создать ключи WireGuard: ${(keyRes.stderr || keyRes.stdout).slice(0, 300)}`);
  }
  const serverPrivateKey = keyLines[0]!;
  const serverPublicKey = keyLines[1]!;

  // 4. Записываем /etc/wireguard/<iface>.conf (права 600)
  const confPath = `/etc/wireguard/${iface}.conf`;
  const serverConf = buildWgServerConfig({
    serverPrivateKey,
    subnet: parsedSubnet.cidr,
    port,
    extIface: preflight.ext_iface,
    mtu,
    peers: existingPeers,
  });

  // Останавливаем старый интерфейс перед перезаписью конфига (если уже работал)
  await sshExecCommand(cfg, `systemctl stop wg-quick@${shellQuote(iface)} 2>/dev/null || wg-quick down ${shellQuote(iface)} 2>/dev/null || true`);
  await sshWriteRemoteFile(cfg, confPath, serverConf);
  await sshExecCommand(cfg, `chmod 600 ${shellQuote(confPath)}`);

  // 5. Открываем только UDP/<port> в активном firewall (без ufw --force enable)
  const firewall = await openRouterFirewallPort(cfg, port, "udp");

  // 6. Запускаем и включаем автозапуск
  const startRes = await sshExecCommand(
    cfg,
    `systemctl enable --now wg-quick@${shellQuote(iface)} 2>&1`,
  );
  if ((startRes.code ?? 1) !== 0) {
    throw new Error(`Не удалось запустить wg-quick@${iface}: ${(startRes.stderr || startRes.stdout).slice(0, 400)}`);
  }

  // 7. Проверяем, что Xray не пострадал
  const xrayAfter = await isXrayActiveOnServer(cfg);

  return {
    iface,
    port,
    subnet: parsedSubnet.cidr,
    ext_iface: preflight.ext_iface,
    server_public_key: serverPublicKey,
    dns,
    mtu,
    firewall,
    preflight,
    xray_active_after: xrayAfter,
  };
}

/** Hot-reload пира без разрыва активных туннелей (`wg set` + `wg-quick save`). */
export async function syncWgPeerHot(
  cfg: SshConfig,
  ifaceRaw: string,
  peer: { public_key: string; preshared_key?: string; client_ip: string; keepalive?: number },
  action: "set" | "remove",
): Promise<void> {
  const iface = normalizeWgInterface(ifaceRaw);
  const pub = peer.public_key.trim();
  if (!pub) throw new Error("Пустой public_key пира");

  if (action === "remove") {
    const r = await sshExecCommand(
      cfg,
      `wg set ${shellQuote(iface)} peer ${shellQuote(pub)} remove 2>&1 && wg-quick save ${shellQuote(iface)} 2>&1`,
    );
    if ((r.code ?? 1) !== 0) {
      throw new Error(`Ошибка удаления пира WireGuard: ${(r.stderr || r.stdout).slice(0, 300)}`);
    }
    return;
  }

  const allowedIp = peer.client_ip.includes("/") ? peer.client_ip.trim() : `${peer.client_ip.trim()}/32`;
  const psk = String(peer.preshared_key ?? "").trim();
  let cmd: string;
  if (psk) {
    const tmp = `/tmp/panel-wg-psk-${crypto.randomBytes(6).toString("hex")}`;
    cmd =
      `umask 077 && printf '%s\\n' ${shellQuote(psk)} > ${shellQuote(tmp)} && ` +
      `wg set ${shellQuote(iface)} peer ${shellQuote(pub)} preshared-key ${shellQuote(tmp)} allowed-ips ${shellQuote(allowedIp)} 2>&1; ` +
      `RC=$?; rm -f ${shellQuote(tmp)}; [ $RC -eq 0 ] && wg-quick save ${shellQuote(iface)} 2>&1`;
  } else {
    cmd = `wg set ${shellQuote(iface)} peer ${shellQuote(pub)} allowed-ips ${shellQuote(allowedIp)} 2>&1 && wg-quick save ${shellQuote(iface)} 2>&1`;
  }
  const r = await sshExecCommand(cfg, cmd);
  if ((r.code ?? 1) !== 0) {
    throw new Error(`Ошибка hot-sync пира WireGuard: ${(r.stderr || r.stdout).slice(0, 300)}`);
  }
}

/** Живой статус WireGuard с VPS (`wg show <iface> dump`). */
export async function getWireguardStatus(cfg: SshConfig, ifaceRaw = DEFAULT_WG_INTERFACE): Promise<WgLiveStatus> {
  const iface = normalizeWgInterface(ifaceRaw);
  const r = await sshExecCommand(cfg, `wg show ${shellQuote(iface)} dump 2>&1`);
  if ((r.code ?? 1) !== 0) {
    return {
      active: false,
      iface,
      server_public_key: "",
      listen_port: 0,
      peers: [],
      raw_error: (r.stderr || r.stdout).trim().slice(0, 300) || `Интерфейс ${iface} не активен`,
    };
  }
  return parseWgDumpOutput(r.stdout, iface);
}

/** Чистое удаление WireGuard с VPS без влияния на Xray/VLESS/Nginx/SSH. */
export async function uninstallWireguardOnServer(cfg: SshConfig, ifaceRaw = DEFAULT_WG_INTERFACE): Promise<void> {
  const iface = normalizeWgInterface(ifaceRaw);
  const confPath = `/etc/wireguard/${iface}.conf`;
  const keyPath = `/etc/wireguard/${iface}.key`;
  await sshExecCommand(
    cfg,
    `systemctl disable --now wg-quick@${shellQuote(iface)} 2>/dev/null || wg-quick down ${shellQuote(iface)} 2>/dev/null || true; ` +
      `rm -f ${shellQuote(confPath)} ${shellQuote(keyPath)} /etc/sysctl.d/99-panel-wg.conf`,
  );
}
