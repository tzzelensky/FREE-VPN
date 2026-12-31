import { shellQuote, sshExecCommand, type SshConfig } from "./ssh.js";
import type { FirewallOpenResult } from "./sshFirewall.js";
import {
  DEFAULT_OVPN_DNS,
  DEFAULT_OVPN_PORT,
  DEFAULT_OVPN_SUBNET,
  ROUTER_TELEGRAM_IPV4_ROUTES,
  normalizeRouterDns,
  normalizeRouterPort,
  parseIpv4Slash24,
} from "./db/routers.js";
import { openRouterFirewallPort, preflightRouterServer, sshWriteRemoteFile, type RouterPreflightResult } from "./sshWireguard.js";

export const OVPN_SERVICE_NAME =
  String(process.env.OVPN_SERVICE_NAME ?? "").trim() || "panel-tcp";
export const OVPN_PKI_DIR =
  String(process.env.OVPN_PKI_DIR ?? "").trim() || "/etc/openvpn/panel-pki";
export const OVPN_SERVER_CONF = `/etc/openvpn/server/${OVPN_SERVICE_NAME}.conf`;
export const OVPN_STATUS_FILE = `/run/openvpn-server/status-${OVPN_SERVICE_NAME}.log`;
export const OVPN_TUN_DEV =
  String(process.env.OVPN_TUN_DEV ?? "").trim() || "tun-panel";
export const OVPN_CA_CN =
  String(process.env.OVPN_CA_CN ?? "").trim() || "VPN-Router-CA";
export const OVPN_SYSCTL_CONF =
  String(process.env.OVPN_SYSCTL_CONF ?? "").trim() || "/etc/sysctl.d/99-panel-ovpn.conf";

export type OvpnDeployOptions = {
  port?: number;
  subnet?: string;
  dns?: string;
};

export type OvpnDeployResult = {
  port: number;
  subnet: string;
  ext_iface: string;
  dns: string;
  firewall: FirewallOpenResult;
  preflight: RouterPreflightResult;
  xray_active_after: boolean;
};

export type OvpnLiveClient = {
  common_name: string;
  real_address: string;
  virtual_address: string;
  rx_bytes: number;
  tx_bytes: number;
  connected_since: string;
};

export type OvpnLiveStatus = {
  active: boolean;
  clients: OvpnLiveClient[];
  raw_error?: string;
};

const CN_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,62}$/;
const EXT_IFACE_RE = /^[a-zA-Z0-9_.:@-]{1,32}$/;

/** Строит серверный конфиг `/etc/openvpn/server/panel-tcp.conf` (TCP + AES-128-GCM + tls-crypt). */
export function buildOvpnServerConfig(params: {
  port: number;
  subnet: string;
  dns: string;
}): string {
  const port = normalizeRouterPort(params.port, DEFAULT_OVPN_PORT);
  const parsed = parseIpv4Slash24(params.subnet);
  if (!parsed) throw new Error(`Некорректная подсеть OpenVPN (ожидается X.Y.Z.0/24): ${params.subnet}`);
  const dnsList = normalizeRouterDns(params.dns, DEFAULT_OVPN_DNS)
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

  const lines: string[] = [
    `port ${port}`,
    "proto tcp-server",
    `dev ${OVPN_TUN_DEV}`,
    "dev-type tun",
    `ca ${OVPN_PKI_DIR}/pki/ca.crt`,
    `cert ${OVPN_PKI_DIR}/pki/issued/server.crt`,
    `key ${OVPN_PKI_DIR}/pki/private/server.key`,
    "dh none",
    "ecdh-curve prime256v1",
    `tls-crypt ${OVPN_PKI_DIR}/ta.key`,
    `crl-verify ${OVPN_PKI_DIR}/pki/crl.pem`,
    `server ${parsed.prefix}.0 255.255.255.0`,
    "topology subnet",
    'push "redirect-gateway def1 bypass-dhcp"',
    ...dnsList.map((ip) => `push "dhcp-option DNS ${ip}"`),
    "cipher AES-128-GCM",
    "data-ciphers AES-128-GCM:AES-256-GCM",
    "auth SHA256",
    "tls-version-min 1.2",
    "tcp-nodelay",
    "txqueuelen 1000",
    "keepalive 10 60",
    "persist-key",
    "persist-tun",
    `status ${OVPN_STATUS_FILE} 10`,
    "status-version 2",
    "verb 3",
  ];
  return `${lines.join("\n")}\n`;
}

const OVPN_TELEGRAM_BYPASS_LINES: string[] = [
  "connect-retry 2 10",
  "tcp-nodelay",
  "sndbuf 0",
  "rcvbuf 0",
  "keepalive 10 60",
  "# only Telegram goes through the tunnel",
  "route-nopull",
  ...ROUTER_TELEGRAM_IPV4_ROUTES.map((r) => `route ${r.network} ${r.netmask}`),
];

const OVPN_TELEGRAM_BYPASS_LINE_SET = new Set(OVPN_TELEGRAM_BYPASS_LINES);

/**
 * Строит самодостаточный inline `.ovpn` файл (с встроенными `<ca>`, `<cert>`, `<key>`, `<tls-crypt>`),
 * совместимый с прямым импортом в стоковую прошивку роутеров Cudy / Keenetic / ASUS / MikroTik.
 */
export function buildInlineOvpnClientConfig(params: {
  serverHost: string;
  serverPort: number;
  caCert: string;
  clientCert: string;
  clientKey: string;
  tlsCryptKey: string;
  telegramBypass?: boolean;
}): string {
  const host = params.serverHost.trim();
  const port = normalizeRouterPort(params.serverPort, DEFAULT_OVPN_PORT);
  if (!host) throw new Error("Пустой адрес сервера для .ovpn");
  const ca = params.caCert.trim();
  const cert = params.clientCert.trim();
  const key = params.clientKey.trim();
  const ta = params.tlsCryptKey.trim();
  if (!ca || !cert || !key || !ta) {
    throw new Error("Отсутствуют сертификаты или ключ tls-crypt для сборки .ovpn");
  }

  return [
    "client",
    "dev tun",
    "proto tcp-client",
    `remote ${host} ${port}`,
    "resolv-retry infinite",
    "nobind",
    "persist-key",
    "persist-tun",
    "remote-cert-tls server",
    "cipher AES-128-GCM",
    "data-ciphers AES-128-GCM:AES-256-GCM",
    "auth SHA256",
    "tls-version-min 1.2",
    "verb 3",
    ...(params.telegramBypass ? OVPN_TELEGRAM_BYPASS_LINES : []),
    "<ca>",
    ca,
    "</ca>",
    "<cert>",
    cert,
    "</cert>",
    "<key>",
    key,
    "</key>",
    "<tls-crypt>",
    ta,
    "</tls-crypt>",
    "",
  ].join("\n");
}

/** Добавляет или убирает директивы обхода Telegram (route-nopull + подсети Telegram) в готовом `.ovpn`. */
export function applyOvpnTelegramBypass(ovpn: string, enabled: boolean): string {
  const caIdx = ovpn.indexOf("<ca>");
  const head = caIdx >= 0 ? ovpn.slice(0, caIdx) : ovpn;
  const tail = caIdx >= 0 ? ovpn.slice(caIdx) : "";
  const cleanedHeadLines = head
    .split(/\r?\n/)
    .filter((line) => !OVPN_TELEGRAM_BYPASS_LINE_SET.has(line.trim()))
    .filter((line, idx, arr) => !(idx === arr.length - 1 && line === ""));
  const nextLines = enabled ? [...cleanedHeadLines, ...OVPN_TELEGRAM_BYPASS_LINES] : cleanedHeadLines;
  const nextHead = `${nextLines.join("\n")}\n`;
  return tail ? `${nextHead}${tail}` : nextHead;
}

/** Обновляет строку `remote <host> <port>` в сохранённом `.ovpn`, если порт или хост сервера изменились при редеплое. */
export function patchOvpnRemote(ovpn: string, serverHost: string, serverPort: number): string {
  const host = serverHost.trim();
  const port = normalizeRouterPort(serverPort, DEFAULT_OVPN_PORT);
  if (!host) return ovpn;
  if (/^remote\s+\S+\s+\d+/m.test(ovpn)) {
    return ovpn.replace(/^remote\s+\S+\s+\d+/m, `remote ${host} ${port}`);
  }
  return ovpn;
}

/** Чистый парсер `status-version 2` OpenVPN. */
export function parseOvpnStatusV2(raw: string): OvpnLiveClient[] {
  const lines = String(raw ?? "").split(/\r?\n/);
  const clients: OvpnLiveClient[] = [];
  for (const line of lines) {
    if (!line.startsWith("CLIENT_LIST,")) continue;
    const cols = line.split(",");
    // CLIENT_LIST,CommonName,RealAddress,VirtualAddress,VirtualIPv6Address,BytesReceived,BytesSent,ConnectedSince,ConnectedSinceT,...
    if (cols.length < 8) continue;
    const commonName = (cols[1] ?? "").trim();
    if (!commonName || commonName === "UNDEF") continue;
    clients.push({
      common_name: commonName,
      real_address: (cols[2] ?? "").trim(),
      virtual_address: (cols[3] ?? "").trim(),
      rx_bytes: Math.max(0, Math.floor(Number(cols[5]) || 0)),
      tx_bytes: Math.max(0, Math.floor(Number(cols[6]) || 0)),
      connected_since: (cols[7] ?? "").trim(),
    });
  }
  return clients;
}

function buildOvpnNatScript(subnetCidr: string, extIface: string): string {
  if (!EXT_IFACE_RE.test(extIface)) {
    throw new Error(`Некорректный внешний интерфейс: ${extIface}`);
  }
  return [
    "#!/usr/bin/env bash",
    "set -u",
    'ACTION="${1:-up}"',
    'if [ "$ACTION" = "up" ]; then',
    `  iptables -C FORWARD -i ${OVPN_TUN_DEV} -j ACCEPT 2>/dev/null || iptables -I FORWARD 1 -i ${OVPN_TUN_DEV} -j ACCEPT`,
    `  iptables -C FORWARD -o ${OVPN_TUN_DEV} -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT 2>/dev/null || iptables -I FORWARD 1 -o ${OVPN_TUN_DEV} -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT`,
    `  iptables -t mangle -C FORWARD -i ${OVPN_TUN_DEV} -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu 2>/dev/null || iptables -t mangle -I FORWARD 1 -i ${OVPN_TUN_DEV} -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu`,
    `  iptables -t mangle -C FORWARD -o ${OVPN_TUN_DEV} -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu 2>/dev/null || iptables -t mangle -I FORWARD 1 -o ${OVPN_TUN_DEV} -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu`,
    `  iptables -t nat -C POSTROUTING -s ${subnetCidr} -o ${extIface} -j MASQUERADE 2>/dev/null || iptables -t nat -A POSTROUTING -s ${subnetCidr} -o ${extIface} -j MASQUERADE`,
    "else",
    `  iptables -D FORWARD -i ${OVPN_TUN_DEV} -j ACCEPT 2>/dev/null || true`,
    `  iptables -D FORWARD -o ${OVPN_TUN_DEV} -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT 2>/dev/null || true`,
    `  iptables -t mangle -D FORWARD -i ${OVPN_TUN_DEV} -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu 2>/dev/null || true`,
    `  iptables -t mangle -D FORWARD -o ${OVPN_TUN_DEV} -p tcp --tcp-flags SYN,RST SYN -j TCPMSS --clamp-mss-to-pmtu 2>/dev/null || true`,
    `  iptables -t nat -D POSTROUTING -s ${subnetCidr} -o ${extIface} -j MASQUERADE 2>/dev/null || true`,
    "fi",
    "exit 0",
    "",
  ].join("\n");
}

/** Валидный POSIX sh-скрипт инициализации изолированного PKI (ECDSA) и ключа tls-crypt. */
export function buildOvpnPkiInitCommand(): string {
  return [
    "set -e",
    `mkdir -p ${shellQuote(OVPN_PKI_DIR)} /etc/openvpn/server /run/openvpn-server`,
    `chmod 700 ${shellQuote(OVPN_PKI_DIR)}`,
    'EASYRSA_BIN=$(command -v easyrsa 2>/dev/null || ls /usr/share/easy-rsa/easyrsa /usr/share/easy-rsa/3*/easyrsa 2>/dev/null | head -n1 || true)',
    'if [ -z "$EASYRSA_BIN" ]; then echo "easyrsa binary not found" >&2; exit 1; fi',
    `cd ${shellQuote(OVPN_PKI_DIR)}`,
    `if [ ! -f "${OVPN_PKI_DIR}/pki/issued/server.crt" ]; then`,
    `  EASYRSA_BATCH=1 EASYRSA_ALGO=ec EASYRSA_CURVE=prime256v1 EASYRSA_REQ_CN=${shellQuote(OVPN_CA_CN)} "$EASYRSA_BIN" init-pki`,
    `  EASYRSA_BATCH=1 EASYRSA_ALGO=ec EASYRSA_CURVE=prime256v1 EASYRSA_REQ_CN=${shellQuote(OVPN_CA_CN)} "$EASYRSA_BIN" build-ca nopass`,
    '  EASYRSA_BATCH=1 EASYRSA_ALGO=ec EASYRSA_CURVE=prime256v1 "$EASYRSA_BIN" build-server-full server nopass',
    '  EASYRSA_BATCH=1 EASYRSA_CRL_DAYS=3650 "$EASYRSA_BIN" gen-crl',
    "fi",
    `if [ ! -f "${OVPN_PKI_DIR}/pki/crl.pem" ]; then`,
    '  EASYRSA_BATCH=1 EASYRSA_CRL_DAYS=3650 "$EASYRSA_BIN" gen-crl',
    "fi",
    `if [ ! -s "${OVPN_PKI_DIR}/ta.key" ]; then`,
    `  openvpn --genkey secret "${OVPN_PKI_DIR}/ta.key" 2>/dev/null || openvpn --genkey --secret "${OVPN_PKI_DIR}/ta.key"`,
    "fi",
    `chmod 600 "${OVPN_PKI_DIR}/ta.key"`,
  ].join("\n");
}

/** Валидный POSIX sh-скрипт выпуска клиентского сертификата OpenVPN. */
export function buildOvpnIssueClientCommand(commonName: string): string {
  const cn = commonName.trim();
  if (!CN_RE.test(cn)) {
    throw new Error(`Некорректный Common Name OpenVPN: ${cn}`);
  }
  return [
    "set -e",
    `cd ${shellQuote(OVPN_PKI_DIR)}`,
    'EASYRSA_BIN=$(command -v easyrsa 2>/dev/null || ls /usr/share/easy-rsa/easyrsa /usr/share/easy-rsa/3*/easyrsa 2>/dev/null | head -n1 || true)',
    'if [ -z "$EASYRSA_BIN" ]; then echo "easyrsa binary not found" >&2; exit 1; fi',
    `if [ ! -f "${OVPN_PKI_DIR}/pki/issued/${cn}.crt" ]; then`,
    `  EASYRSA_BATCH=1 EASYRSA_ALGO=ec EASYRSA_CURVE=prime256v1 "$EASYRSA_BIN" build-client-full ${shellQuote(cn)} nopass`,
    "fi",
  ].join("\n");
}

/** Валидный POSIX sh-скрипт отзыва клиентского сертификата и перегенерации CRL. */
export function buildOvpnRevokeClientCommand(commonName: string): string {
  const cn = commonName.trim();
  if (!CN_RE.test(cn)) {
    throw new Error(`Некорректный Common Name OpenVPN: ${cn}`);
  }
  return [
    "set -e",
    `if [ -d ${shellQuote(OVPN_PKI_DIR)} ]; then`,
    `  cd ${shellQuote(OVPN_PKI_DIR)}`,
    '  EASYRSA_BIN=$(command -v easyrsa 2>/dev/null || ls /usr/share/easy-rsa/easyrsa /usr/share/easy-rsa/3*/easyrsa 2>/dev/null | head -n1 || true)',
    `  if [ -n "$EASYRSA_BIN" ] && [ -f "${OVPN_PKI_DIR}/pki/issued/${cn}.crt" ]; then`,
    `    EASYRSA_BATCH=1 "$EASYRSA_BIN" revoke ${shellQuote(cn)}`,
    '    EASYRSA_BATCH=1 EASYRSA_CRL_DAYS=3650 "$EASYRSA_BIN" gen-crl',
    "  fi",
    "fi",
  ].join("\n");
}

function buildOvpnSystemdDropin(): string {
  return [
    "[Service]",
    `ExecStartPost=${OVPN_PKI_DIR}/nat.sh up`,
    `ExecStopPost=${OVPN_PKI_DIR}/nat.sh down`,
    "",
  ].join("\n");
}

async function isXrayActiveOnServer(cfg: SshConfig): Promise<boolean> {
  const r = await sshExecCommand(
    cfg,
    "(systemctl is-active --quiet xray 2>/dev/null || systemctl is-active --quiet vpnpanel-xray 2>/dev/null || pgrep -x xray >/dev/null 2>&1) && echo active || echo inactive",
  );
  return r.stdout.trim() === "active";
}

/** Установка / переустановка OpenVPN TCP (резерв при DPI) с изолированным PKI в `/etc/openvpn/panel-pki`. */
export async function deployOpenvpnTcpOnServer(
  cfg: SshConfig,
  opts: OvpnDeployOptions = {},
): Promise<OvpnDeployResult> {
  const port = normalizeRouterPort(opts.port, DEFAULT_OVPN_PORT);
  const parsedSubnet = parseIpv4Slash24(opts.subnet ?? DEFAULT_OVPN_SUBNET);
  if (!parsedSubnet) {
    throw new Error(`Некорректная подсеть OpenVPN (ожидается формат X.Y.Z.0/24): ${opts.subnet}`);
  }
  const dns = normalizeRouterDns(opts.dns, DEFAULT_OVPN_DNS);

  const preflight = await preflightRouterServer(cfg, "tcp", port, ["openvpn"]);
  if (!preflight.ext_iface) {
    throw new Error("Не удалось определить внешний сетевой интерфейс VPS (ip -4 route show default пуст).");
  }
  if (preflight.port_conflict) {
    throw new Error(`${preflight.port_conflict}. Выберите другой свободный TCP-порт (например 1194, 8443 или 2096).`);
  }

  // 1. Установка openvpn и easy-rsa
  const installCmd = [
    "if ! command -v openvpn >/dev/null 2>&1 || [ ! -d /usr/share/easy-rsa ]; then",
    "  if command -v apt-get >/dev/null 2>&1; then",
    "    DEBIAN_FRONTEND=noninteractive apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openvpn easy-rsa iptables;",
    "  elif command -v dnf >/dev/null 2>&1; then",
    "    dnf install -y -q openvpn easy-rsa iptables;",
    "  elif command -v yum >/dev/null 2>&1; then",
    "    yum install -y -q openvpn easy-rsa iptables;",
    "  else",
    "    echo 'Неподдерживаемый пакетный менеджер' >&2; exit 1;",
    "  fi;",
    "fi",
  ].join(" ");
  const inst = await sshExecCommand(cfg, installCmd);
  if ((inst.code ?? 1) !== 0) {
    throw new Error(`Ошибка установки OpenVPN / Easy-RSA: ${(inst.stderr || inst.stdout).slice(0, 400)}`);
  }

  // 2. IPv4 forwarding + BBR (убирает просадки TCP-in-TCP) через отдельный drop-in
  await sshWriteRemoteFile(
    cfg,
    OVPN_SYSCTL_CONF,
    "net.ipv4.ip_forward=1\nnet.core.default_qdisc=fq\nnet.ipv4.tcp_congestion_control=bbr\n",
  );
  await sshExecCommand(
    cfg,
    `modprobe tcp_bbr >/dev/null 2>&1 || true; sysctl -p ${shellQuote(OVPN_SYSCTL_CONF)} >/dev/null 2>&1 || sysctl --system >/dev/null 2>&1 || true`,
  );

  // 3. Инициализация изолированного PKI (ECDSA — быстро и современно) + tls-crypt ключ
  const pkiRes = await sshExecCommand(cfg, buildOvpnPkiInitCommand());
  if ((pkiRes.code ?? 1) !== 0) {
    throw new Error(`Ошибка инициализации PKI OpenVPN: ${(pkiRes.stderr || pkiRes.stdout).slice(0, 400)}`);
  }

  // 4. Конфиг сервера и изолированный NAT drop-in
  const serverConf = buildOvpnServerConfig({ port, subnet: parsedSubnet.cidr, dns });
  await sshWriteRemoteFile(cfg, OVPN_SERVER_CONF, serverConf);
  await sshWriteRemoteFile(cfg, `${OVPN_PKI_DIR}/nat.sh`, buildOvpnNatScript(parsedSubnet.cidr, preflight.ext_iface));
  await sshExecCommand(cfg, `chmod 700 ${shellQuote(`${OVPN_PKI_DIR}/nat.sh`)}`);

  const dropinDir = `/etc/systemd/system/openvpn-server@${OVPN_SERVICE_NAME}.service.d`;
  await sshExecCommand(cfg, `mkdir -p ${shellQuote(dropinDir)}`);
  await sshWriteRemoteFile(cfg, `${dropinDir}/10-panel-nat.conf`, buildOvpnSystemdDropin());

  // 5. Открываем только TCP/<port> в активном firewall (без ufw --force enable)
  const firewall = await openRouterFirewallPort(cfg, port, "tcp");

  // 6. Запускаем сервис
  const startRes = await sshExecCommand(
    cfg,
    `systemctl daemon-reload && systemctl enable openvpn-server@${OVPN_SERVICE_NAME} && systemctl restart openvpn-server@${OVPN_SERVICE_NAME} 2>&1`,
  );
  if ((startRes.code ?? 1) !== 0) {
    throw new Error(`Не удалось запустить openvpn-server@${OVPN_SERVICE_NAME}: ${(startRes.stderr || startRes.stdout).slice(0, 400)}`);
  }

  const xrayAfter = await isXrayActiveOnServer(cfg);

  return {
    port,
    subnet: parsedSubnet.cidr,
    ext_iface: preflight.ext_iface,
    dns,
    firewall,
    preflight,
    xray_active_after: xrayAfter,
  };
}

/** Выпуск клиентского сертификата и сборка inline `.ovpn` для роутера. */
export async function issueOpenvpnClientOnServer(
  cfg: SshConfig,
  params: { serverHost: string; serverPort: number; commonName: string; telegramBypass?: boolean },
): Promise<string> {
  const cn = params.commonName.trim();
  const issueCmd = buildOvpnIssueClientCommand(cn);

  const res = await sshExecCommand(cfg, issueCmd);
  if ((res.code ?? 1) !== 0) {
    throw new Error(`Ошибка выпуска сертификата OpenVPN (${cn}): ${(res.stderr || res.stdout).slice(0, 400)}`);
  }

  const [caRes, certRes, keyRes, taRes] = await Promise.all([
    sshExecCommand(cfg, `cat ${shellQuote(`${OVPN_PKI_DIR}/pki/ca.crt`)}`),
    sshExecCommand(cfg, `sed -n '/-----BEGIN CERTIFICATE-----/,/-----END CERTIFICATE-----/p' ${shellQuote(`${OVPN_PKI_DIR}/pki/issued/${cn}.crt`)}`),
    sshExecCommand(cfg, `cat ${shellQuote(`${OVPN_PKI_DIR}/pki/private/${cn}.key`)}`),
    sshExecCommand(cfg, `cat ${shellQuote(`${OVPN_PKI_DIR}/ta.key`)}`),
  ]);

  return buildInlineOvpnClientConfig({
    serverHost: params.serverHost,
    serverPort: params.serverPort,
    caCert: caRes.stdout,
    clientCert: certRes.stdout,
    clientKey: keyRes.stdout,
    tlsCryptKey: taRes.stdout,
    telegramBypass: params.telegramBypass,
  });
}

/** Отзыв клиентского сертификата и обновление CRL. */
export async function revokeOpenvpnClientOnServer(cfg: SshConfig, commonName: string): Promise<void> {
  const cn = commonName.trim();
  if (!CN_RE.test(cn)) return;
  const res = await sshExecCommand(cfg, buildOvpnRevokeClientCommand(cn));
  if ((res.code ?? 1) !== 0) {
    throw new Error(`Ошибка отзыва сертификата OpenVPN (${cn}): ${(res.stderr || res.stdout).slice(0, 400)}`);
  }
}

/** Живой статус OpenVPN TCP сервера и подключённых клиентов. */
export async function getOpenvpnTcpStatus(cfg: SshConfig): Promise<OvpnLiveStatus> {
  const [svcRes, statusRes] = await Promise.all([
    sshExecCommand(cfg, `systemctl is-active openvpn-server@${OVPN_SERVICE_NAME} 2>&1 || true`),
    sshExecCommand(cfg, `cat ${shellQuote(OVPN_STATUS_FILE)} 2>/dev/null || true`),
  ]);
  const active = svcRes.stdout.trim() === "active";
  return {
    active,
    clients: active ? parseOvpnStatusV2(statusRes.stdout) : [],
    ...(active ? {} : { raw_error: svcRes.stdout.trim() || "Сервис OpenVPN TCP не активен" }),
  };
}

/** Чистое удаление OpenVPN TCP с VPS без влияния на Xray/VLESS/WireGuard/Nginx/SSH. */
export async function uninstallOpenvpnTcpOnServer(cfg: SshConfig): Promise<void> {
  const dropinDir = `/etc/systemd/system/openvpn-server@${OVPN_SERVICE_NAME}.service.d`;
  await sshExecCommand(
    cfg,
    `systemctl disable --now openvpn-server@${OVPN_SERVICE_NAME} 2>/dev/null || true; ` +
      `if [ -x ${shellQuote(`${OVPN_PKI_DIR}/nat.sh`)} ]; then ${shellQuote(`${OVPN_PKI_DIR}/nat.sh`)} down || true; fi; ` +
      `rm -rf ${shellQuote(OVPN_PKI_DIR)} ${shellQuote(dropinDir)} ${shellQuote(OVPN_SERVER_CONF)} ${shellQuote(OVPN_SYSCTL_CONF)}; ` +
      `systemctl daemon-reload 2>/dev/null || true`,
  );
}
