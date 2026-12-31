/**
 * Проверка ключей конфиг-хранилища через сторонний клиентский конфиг:
 * локальный Xray (SOCKS на 127.0.0.1) + SOCKS5 CONNECT к host:port ключа.
 * Если панель не достучится до узла via (TCP), поднимает Xray на VIA_EGRESS_SSH_* и
 * пробрасывает SOCKS обратно по SSH.
 */
import { spawn,execSync,type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Client } from "ssh2";
import { listServersOrdered } from "./db.js";
import { evaluateHostKeyPin } from "./sshHostKey.js";
import { shareLinkToHappProfile } from "./happSubscriptionJson.js";
import { parseProxyUri } from "./configVaultUri.js";

import {
resolveSubscriptionRefreshTgChatId,
fetchSubscriptionViaSocks,
probeOutboundConnectViaSocks,
probeTestUrlViaSocks,
tryRefreshVpnPanelSubscription,
tunnelConnectTargetsFromTestUrl,
type ViaConfigSubscriptionRefreshResult,
} from "./configVaultViaProbes.js";

export {
  resolveSubscriptionRefreshTgChatId,
  fetchSubscriptionViaSocks,
  probeOutboundConnectViaSocks,
  probeTestUrlViaSocks,
  tryRefreshVpnPanelSubscription,
  type ViaConfigSubscriptionRefreshResult,
};

/** РФ SOCKS-зонд для проверок (host/port/creds только из env — без боевого IP в коде). */
export function resolveKazanProbeSocks(): {
  host: string;
  port: number;
  user: string;
  pass: string;
} {
  const explicitHost = String(process.env.KAZAN_PROBE_HOST || "").trim();
  const ruServerIp = String(process.env.RU_VPN_SERVER_IP || "").trim();
  const port = Number(process.env.KAZAN_PROBE_PORT || 10855);
  const user = String(process.env.KAZAN_PROBE_USER || "").trim();
  const pass = String(process.env.KAZAN_PROBE_PASS || "").trim();
  // Если KAZAN_PROBE_HOST не задан явно, но есть RU_VPN_SERVER_IP, по умолчанию пробуем
  // локальный SSH-туннель 127.0.0.1:10855 (ssh -D 127.0.0.1:10855 root@<RU_VPN_SERVER_IP>)
  const host = explicitHost || (ruServerIp ? "127.0.0.1" : "");
  return {
    host,
    port: Number.isFinite(port) && port > 0 ? port : 10855,
    user,
    pass,
  };
}

/** @deprecated use resolveKazanProbeSocks().host — kept for call sites that read the name */
export const KAZAN_PROBE_SOCKS_HOST = "";
export const KAZAN_PROBE_SOCKS_PORT = 10855;
export const KAZAN_PROBE_USER = "";
export const KAZAN_PROBE_PASS = "";

export function createKazanProbeTunnel(): ViaConfigTunnel {
  const p = resolveKazanProbeSocks();
  if (!p.host) {
    throw new Error("Kazan probe not configured (set KAZAN_PROBE_HOST or RU_VPN_SERVER_IP)");
  }
  return {
    socksHost: p.host,
    socksPort: p.port,
    auth: p.user ? { user: p.user, pass: p.pass } : undefined,
    stop: async () => {},
  };
}

const LOCAL_XRAY_CANDIDATES = [
  "/opt/homebrew/bin/xray",
  "/usr/local/bin/xray",
  "/usr/bin/xray",
  "/usr/local/sbin/xray",
  "/usr/sbin/xray",
  "/usr/local/x-ui/bin/xray-linux-amd64",
  "/usr/local/x-ui/bin/xray",
];

const LOCAL_HYSTERIA_CANDIDATES = [
  "/opt/homebrew/bin/hysteria",
  "/opt/homebrew/bin/hysteria2",
  "/usr/local/bin/hysteria",
  "/usr/bin/hysteria",
  "/usr/local/bin/hysteria2",
  "/usr/bin/hysteria2",
];

export function findLocalXrayBinary(): string | null {
  for (const p of LOCAL_XRAY_CANDIDATES) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    } catch {
      /* ignore */
    }
  }
  try {
    const which = execSync("which xray 2>/dev/null", { encoding: "utf8" }).trim();
    if (which && fs.existsSync(which) && fs.statSync(which).isFile()) return which;
  } catch {
    /* ignore */
  }
  return null;
}

export function findLocalHysteriaBinary(): string | null {
  for (const p of LOCAL_HYSTERIA_CANDIDATES) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    } catch {
      /* ignore */
    }
  }
  try {
    const which = execSync("which hysteria2 2>/dev/null || which hysteria 2>/dev/null", { encoding: "utf8" }).trim();
    if (which && fs.existsSync(which) && fs.statSync(which).isFile()) return which;
  } catch {
    /* ignore */
  }
  return null;
}

const allocatedPorts = new Set<number>();

function pickFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const addr = s.address();
      const port = addr && typeof addr === "object" ? addr.port : 0;
      s.close((err) => {
        if (err) reject(err);
        else if (!port) reject(new Error("Не удалось выделить порт"));
        else if (allocatedPorts.has(port)) {
          resolve(pickFreePort());
        } else {
          allocatedPorts.add(port);
          setTimeout(() => allocatedPorts.delete(port), 30_000).unref?.();
          resolve(port);
        }
      });
    });
    s.on("error", reject);
  });
}

function waitForTcp(host: string, port: number, timeoutMs: number): Promise<void> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tryOnce = () => {
      const socket = net.connect({ host, port });
      socket.once("connect", () => {
        socket.destroy();
        resolve();
      });
      socket.once("error", () => {
        socket.destroy();
        if (Date.now() - started > timeoutMs) reject(new Error("Xray SOCKS не поднялся вовремя"));
        else setTimeout(tryOnce, 200);
      });
    };
    tryOnce();
  });
}

function tcpConnectOnce(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const timer = setTimeout(() => {
      socket.destroy();
      resolve(false);
    }, timeoutMs);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => {
      clearTimeout(timer);
      socket.destroy();
      resolve(false);
    });
  });
}

/** Host:port исходящего узла стороннего конфига (для preflight / egress). */
export function extractViaDialTarget(raw: string): { host: string; port: number } | null {
  const line = firstLineUri(raw);
  if (/^(vless|trojan|hysteria2?|hy2):\/\//i.test(line)) {
    const p = parseProxyUri(line);
    if (!p?.address) return null;
    return { host: p.address, port: p.port };
  }
  try {
    const parsed = JSON.parse(String(raw ?? "").trim()) as unknown;
    const profiles = Array.isArray(parsed) ? parsed : [parsed];
    for (const profile of profiles) {
      if (!profile || typeof profile !== "object") continue;
      const outs = (profile as Record<string, unknown>).outbounds;
      if (!Array.isArray(outs)) continue;
      for (const o of outs) {
        if (!o || typeof o !== "object") continue;
        const row = o as Record<string, unknown>;
        const proto = String(row.protocol ?? "").toLowerCase();
        if (!proto || proto === "freedom" || proto === "blackhole" || proto === "dns" || proto === "socks" || proto === "http") {
          continue;
        }
        const settings = row.settings && typeof row.settings === "object" ? (row.settings as Record<string, unknown>) : null;
        if (!settings) continue;
        const vnext = Array.isArray(settings.vnext) ? (settings.vnext[0] as Record<string, unknown> | undefined) : undefined;
        if (vnext?.address) {
          const port = Math.floor(Number(vnext.port) || 443);
          return { host: String(vnext.address).trim(), port };
        }
        const servers = Array.isArray(settings.servers) ? (settings.servers[0] as Record<string, unknown> | undefined) : undefined;
        if (servers?.address) {
          const port = Math.floor(Number(servers.port) || 443);
          return { host: String(servers.address).trim(), port };
        }
        if (settings.address) {
          const port = Math.floor(Number(settings.port) || 443);
          return { host: String(settings.address).trim(), port };
        }
      }
    }
  } catch {
    /* ignore */
  }
  return null;
}

type ViaEgressSsh = {
  host: string;
  port: number;
  username: string;
  password: string;
  hostKeySha256: string;
};

function readViaEgressSsh(): ViaEgressSsh | null {
  const host = String(process.env.VIA_EGRESS_SSH_HOST ?? "").trim();
  const password = String(process.env.VIA_EGRESS_SSH_PASSWORD ?? "").trim();
  if (!host || !password) return null;
  const username = String(process.env.VIA_EGRESS_SSH_USER ?? "root").trim() || "root";
  const port = Math.floor(Number(process.env.VIA_EGRESS_SSH_PORT) || 22);
  const envPin = String(process.env.VIA_EGRESS_SSH_HOST_KEY_SHA256 ?? "").trim();
  const dbPin = envPin
    ? envPin
    : String(listServersOrdered().find((s) => s.host.trim() === host)?.ssh_host_key_sha256 ?? "").trim();
  return { host, port: port >= 1 && port <= 65535 ? port : 22, username, password, hostKeySha256: dbPin };
}

function sshConnect(cfg: ViaEgressSsh): Promise<Client> {
  return new Promise((resolve, reject) => {
    const conn = new Client();
    let hostKeyError: string | null = null;
    conn
      .on("ready", () => resolve(conn))
      .on("error", (err) => {
        if (hostKeyError) {
          reject(new Error(hostKeyError));
          return;
        }
        reject(err);
      })
      .connect({
        host: cfg.host,
        port: cfg.port,
        username: cfg.username,
        password: cfg.password,
        readyTimeout: 20_000,
        tryKeyboard: false,
        algorithms: undefined,
        hostVerifier: (key: Buffer) => {
          const result = evaluateHostKeyPin(key, cfg.hostKeySha256);
          if (result.ok) return true;
          hostKeyError =
            result.reason === "unconfirmed"
              ? `SSH host key для ${cfg.host} не закреплён (VIA_EGRESS_SSH_HOST_KEY_SHA256=${result.sha256})`
              : `SSH host key mismatch для ${cfg.host}: получен ${result.sha256}`;
          return false;
        },
      });
  });
}

function sshExec(conn: Client, cmd: string, timeoutMs = 60_000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`SSH exec timeout: ${cmd.slice(0, 80)}`)), timeoutMs);
    conn.exec(cmd, (err, stream) => {
      if (err) {
        clearTimeout(timer);
        reject(err);
        return;
      }
      let stdout = "";
      let stderr = "";
      stream.on("data", (d: Buffer) => {
        stdout += String(d);
        if (stdout.length > 8000) stdout = stdout.slice(-8000);
      });
      stream.stderr?.on("data", (d: Buffer) => {
        stderr += String(d);
        if (stderr.length > 8000) stderr = stderr.slice(-8000);
      });
      stream.on("close", (code: number | null) => {
        clearTimeout(timer);
        resolve({ code: code ?? 1, stdout, stderr });
      });
    });
  });
}

function sshSftpWrite(conn: Client, remotePath: string, data: Buffer): Promise<void> {
  return new Promise((resolve, reject) => {
    conn.sftp((err, sftp) => {
      if (err) return reject(err);
      const ws = sftp.createWriteStream(remotePath);
      ws.on("error", reject);
      ws.on("close", () => resolve());
      ws.end(data);
    });
  });
}

function sshSftpPutFile(conn: Client, localPath: string, remotePath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    conn.sftp((err, sftp) => {
      if (err) return reject(err);
      sftp.fastPut(localPath, remotePath, (e) => (e ? reject(e) : resolve()));
    });
  });
}

/** Локальный TCP → SSH forwardOut → remoteHost:remotePort (прозрачный пайп к remote SOCKS). */
function startLocalForwardToRemote(
  conn: Client,
  remoteHost: string,
  remotePort: number,
  localPort: number,
): Promise<net.Server> {
  return new Promise((resolve, reject) => {
    const server = net.createServer((client) => {
      conn.forwardOut("127.0.0.1", 0, remoteHost, remotePort, (err, stream) => {
        if (err || !stream) {
          client.destroy();
          return;
        }
        client.pipe(stream);
        stream.pipe(client);
        client.on("error", () => {
          try {
            stream.destroy();
          } catch {
            /* ignore */
          }
        });
        stream.on("error", () => {
          try {
            client.destroy();
          } catch {
            /* ignore */
          }
        });
      });
    });
    server.once("error", reject);
    server.listen(localPort, "127.0.0.1", () => resolve(server));
  });
}

async function ensureRemoteXrayBinary(conn: Client, localXray: string): Promise<string> {
  const remote = "/usr/local/bin/xray";
  const check = await sshExec(conn, `test -x ${remote} && ${remote} version >/dev/null 2>&1 && echo OK || echo MISS`);
  if (check.stdout.includes("OK")) return remote;
  await sshExec(conn, "mkdir -p /usr/local/bin");
  await sshSftpPutFile(conn, localXray, remote);
  await sshExec(conn, `chmod +x ${remote}`);
  return remote;
}

function unreachableViaError(target: { host: string; port: number }, hasEgress: boolean): Error {
  const base =
    `Панель не достучалась до via-узла ${target.host}:${target.port} (TCP timeout). ` +
    `Ссылка может быть рабочей с телефона/РФ, но с IP панели исходящий доступ закрыт.`;
  if (hasEgress) {
    return new Error(`${base} Эгресс SSH (VIA_EGRESS_SSH_*) задан, но поднять туннель не удалось.`);
  }
  return new Error(
    `${base} Откройте ${target.host}:${target.port} для IP панели или задайте VIA_EGRESS_SSH_HOST/USER/PASSWORD ` +
      `(HTTP-фронт, с которого до via есть маршрут).`,
  );
}

function socksInbound(port: number): Record<string, unknown> {
  return {
    listen: "127.0.0.1",
    port,
    protocol: "socks",
    settings: { auth: "noauth", udp: true },
    sniffing: { destOverride: ["http", "tls", "quic"], enabled: true, routeOnly: false },
    tag: "socks",
  };
}

function ensureProxyOutboundTag(profile: Record<string, unknown>): void {
  const outbounds = Array.isArray(profile.outbounds) ? (profile.outbounds as Record<string, unknown>[]) : [];
  const hasProxy = outbounds.some((o) => String(o.tag ?? "") === "proxy");
  if (!hasProxy && outbounds.length > 0) {
    const first = outbounds[0];
    const proto = String(first.protocol ?? "");
    if (proto && proto !== "freedom" && proto !== "blackhole" && proto !== "dns") {
      first.tag = "proxy";
    }
  }
}

/**
 * Happ-профили часто шлют «лишнее» в direct (geoip:private и т.п.).
 * Для проверки через сторонний конфиг весь SOCKS должен идти только в proxy.
 */
function forceSocksInboundToProxy(profile: Record<string, unknown>): void {
  ensureProxyOutboundTag(profile);
  const outbounds = Array.isArray(profile.outbounds) ? (profile.outbounds as Record<string, unknown>[]) : [];
  const hasProxy = outbounds.some((o) => String(o.tag ?? "") === "proxy");
  if (!hasProxy) {
    throw new Error("В стороннем конфиге нет proxy-outbound (vless/trojan/…)");
  }
  profile.routing = {
    domainStrategy: "AsIs",
    rules: [{ type: "field", inboundTag: ["socks"], outboundTag: "proxy" }],
  };
}

/**
 * URI → Happ-профиль; JSON → as-is с переписанным SOCKS inbound.
 */
export function buildViaConfigXrayJson(raw: string, socksPort: number): Record<string, unknown> {
  const text = String(raw ?? "").trim();
  if (!text) throw new Error("Сторонний конфиг пуст");

  let profile: Record<string, unknown> | null = null;
  if (/^(vless|trojan|hysteria2?|hy2):\/\//i.test(text)) {
    profile = shareLinkToHappProfile(text.split(/\r?\n/)[0]!.trim());
    if (!profile) throw new Error("Не удалось разобрать ссылку стороннего конфига");
  } else {
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error("Сторонний конфиг: ожидается vless/trojan/hysteria2 или JSON");
    }
    if (Array.isArray(parsed)) {
      const first = parsed.find((x) => x && typeof x === "object") as Record<string, unknown> | undefined;
      if (!first) throw new Error("JSON-массив пуст");
      profile = { ...first };
    } else if (parsed && typeof parsed === "object") {
      profile = { ...(parsed as Record<string, unknown>) };
    } else {
      throw new Error("Некорректный JSON стороннего конфига");
    }
  }

  forceSocksInboundToProxy(profile);
  profile.inbounds = [socksInbound(socksPort)];
  // Happ с macOS пишет access в sandbox-путь — на сервере Xray из-за этого не стартует.
  if (profile.log && typeof profile.log === "object" && !Array.isArray(profile.log)) {
    const log = { ...(profile.log as Record<string, unknown>) };
    delete log.access;
    delete log.error;
    if (!log.loglevel) log.loglevel = "warning";
    profile.log = log;
  } else {
    profile.log = { loglevel: "warning" };
  }
  return profile;
}

/**
 * SOCKS-апстрим для цепочки подтверждения ключа (казанский зонд / via-туннель):
 * весь VLESS/Reality-хендшейк идёт через него, а не с панели — проверка максимально
 * близка к тому, что видит пользователь из РФ.
 */
export type ChainSocksTarget = { host: string; port: number; user?: string; pass?: string };

const CHAIN_SOCKS_TAG = "chain-socks";

export function kazanChainSocksTarget(): ChainSocksTarget {
  const p = resolveKazanProbeSocks();
  return { host: p.host, port: p.port, user: p.user || undefined, pass: p.pass || undefined };
}

/**
 * Направляет proxy-аутбаунд профиля через SOCKS-апстрим (Xray sockopt.dialerProxy).
 * Возвращает false, если цепочка не поддерживается (hysteria2 — UDP, через SOCKS5 не гонится).
 */
export function applyChainSocksToProfile(
  profile: Record<string, unknown>,
  chain: ChainSocksTarget,
): boolean {
  const outbounds = Array.isArray(profile.outbounds) ? profile.outbounds : [];
  const proxy = outbounds.find(
    (o): o is Record<string, unknown> =>
      Boolean(o) && typeof o === "object" && (o as Record<string, unknown>).tag === "proxy",
  );
  if (!proxy) return false;
  const proto = String(proxy.protocol ?? "").toLowerCase();
  if (proto === "hysteria" || proto === "hysteria2") return false;
  const stream =
    proxy.streamSettings && typeof proxy.streamSettings === "object" && !Array.isArray(proxy.streamSettings)
      ? { ...(proxy.streamSettings as Record<string, unknown>) }
      : {};
  const sockopt =
    stream.sockopt && typeof stream.sockopt === "object" && !Array.isArray(stream.sockopt)
      ? { ...(stream.sockopt as Record<string, unknown>) }
      : {};
  sockopt.dialerProxy = CHAIN_SOCKS_TAG;
  stream.sockopt = sockopt;
  proxy.streamSettings = stream;

  const server: Record<string, unknown> = { address: chain.host, port: chain.port };
  if (chain.user) server.users = [{ user: chain.user, pass: chain.pass ?? "" }];
  profile.outbounds = [
    ...outbounds,
    { protocol: "socks", settings: { servers: [server] }, tag: CHAIN_SOCKS_TAG },
  ];
  return true;
}

import {
socks5ConnectSocket,
checkProbeHttpResponse,
emulateClientOverSocket,
parseAlpnProtocols,
shouldSkipRawHttpTlsProbe,
socks5ConnectOnce,
parseIPv6ToBuffer,
resolveHostIp,
tcpConnectDirect,
socks5ConnectWithFallback,
probeVlessEndpointViaSocks,
probeTcpHostPortViaSocks,
} from "./vault/socks5Client.js";

export {
  socks5ConnectSocket,
  checkProbeHttpResponse,
  emulateClientOverSocket,
  parseAlpnProtocols,
  shouldSkipRawHttpTlsProbe,
  socks5ConnectOnce,
  parseIPv6ToBuffer,
  resolveHostIp,
  tcpConnectDirect,
  socks5ConnectWithFallback,
  probeVlessEndpointViaSocks,
  probeTcpHostPortViaSocks,
};

export type ViaConfigTunnel = {
  socksHost: string;
  socksPort: number;
  auth?: { user: string; pass: string } | null;
  stop: () => Promise<void>;
};

function firstLineUri(raw: string): string {
  return String(raw ?? "")
    .trim()
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith("#")) ?? "";
}

export function isHysteriaShareLink(raw: string): boolean {
  return /^(hysteria2|hysteria|hy2):\/\//i.test(firstLineUri(raw));
}

/** FinalMask `fm` query (часто double-encoded) → salamander password. */
function parseHysteriaFmSalamanderPassword(uri: string): string | null {
  try {
    const u = new URL(uri);
    let fmRaw = u.searchParams.get("fm") ?? "";
    if (!fmRaw) return null;
    // %257B… → %7B… → JSON
    for (let i = 0; i < 3; i++) {
      try {
        const once = decodeURIComponent(fmRaw);
        if (once === fmRaw) break;
        fmRaw = once;
      } catch {
        break;
      }
    }
    const fm = JSON.parse(fmRaw) as { udp?: Array<{ type?: string; settings?: { password?: string } }> };
    const udp = Array.isArray(fm?.udp) ? fm.udp : [];
    for (const row of udp) {
      if (String(row?.type ?? "").toLowerCase() !== "salamander") continue;
      const pwd = String(row?.settings?.password ?? "").trim();
      if (pwd) return pwd;
    }
  } catch {
    /* ignore */
  }
  return null;
}

/** Клиентский JSON для /usr/local/bin/hysteria (не Xray). */
export function buildViaHysteriaClientJson(rawUri: string, socksPort: number): Record<string, unknown> {
  const uri = firstLineUri(rawUri);
  const parsed = parseProxyUri(uri);
  if (!parsed) throw new Error("Некорректная hysteria2-ссылка стороннего конфига");
  const sni = parsed.sni || parsed.address;
  const cfg: Record<string, unknown> = {
    server: `${parsed.address}:${parsed.port}`,
    auth: parsed.uuid,
    tls: {
      sni,
      insecure: parsed.allowInsecure === true,
    },
    bandwidth: { up: "100 mbps", down: "100 mbps" },
    socks5: { listen: `127.0.0.1:${socksPort}` },
  };
  const salamander =
    parseHysteriaFmSalamanderPassword(uri) ||
    (String(parsed.obfs ?? "").trim().toLowerCase() === "salamander" && parsed.obfsPassword?.trim()
      ? parsed.obfsPassword.trim()
      : null);
  if (salamander) {
    cfg.obfs = { type: "salamander", salamander: { password: salamander } };
  }
  return cfg;
}

async function startProcessTunnel(opts: {
  bin: string;
  args: string[];
  dir: string;
  socksPort: number;
  label: string;
  readyMs?: number;
}): Promise<ViaConfigTunnel> {
  let child: ChildProcess | null = null;
  let stderr = "";
  try {
    child = spawn(opts.bin, opts.args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env },
    });
    child.stderr?.on("data", (d) => {
      stderr += String(d);
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    child.stdout?.on("data", (d) => {
      stderr += String(d);
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });

    const proc = child;
    const exitEarly = new Promise<never>((_, reject) => {
      proc.once("exit", (code) => {
        const hint = stderr.trim().slice(0, 400) || `код ${code}`;
        reject(new Error(`${opts.label} завершился: ${hint}`));
      });
      proc.once("error", (e) => reject(e));
    });

    await Promise.race([waitForTcp("127.0.0.1", opts.socksPort, opts.readyMs ?? 20_000), exitEarly]);
  } catch (e) {
    try {
      child?.kill("SIGKILL");
    } catch {
      /* ignore */
    }
    try {
      fs.rmSync(opts.dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    throw e instanceof Error ? e : new Error(String(e));
  }

  const proc = child!;
  return {
    socksHost: "127.0.0.1",
    socksPort: opts.socksPort,
    stop: async () => {
      try {
        proc.kill("SIGTERM");
      } catch {
        /* ignore */
      }
      await new Promise((r) => setTimeout(r, 300));
      try {
        proc.kill("SIGKILL");
      } catch {
        /* ignore */
      }
      try {
        fs.rmSync(opts.dir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    },
  };
}

async function startViaHysteriaTunnelLocal(rawConfig: string): Promise<ViaConfigTunnel> {
  const hyBin = findLocalHysteriaBinary();
  if (!hyBin) {
    throw new Error("На сервере панели отсутствует бинарь hysteria");
  }
  const socksPort = await pickFreePort();
  const config = buildViaHysteriaClientJson(rawConfig, socksPort);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpn-via-hy2-"));
  const configPath = path.join(dir, "client.json");
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2), "utf8");
  return startProcessTunnel({
    bin: hyBin,
    args: ["client", "-c", configPath],
    dir,
    socksPort,
    label: "Hysteria",
    readyMs: 15_000,
  });
}

async function startViaHysteriaTunnel(rawConfig: string): Promise<ViaConfigTunnel> {
  const hyBin = findLocalHysteriaBinary();
  if (!hyBin) {
    return createKazanProbeTunnel();
  }
  const target = extractViaDialTarget(rawConfig);
  if (target) {
    const ok = await tcpConnectOnce(target.host, target.port, 4000);
    if (!ok) {
      return createKazanProbeTunnel();
    }
  }
  return startViaHysteriaTunnelLocal(rawConfig);
}

/** Ядро локального Xray-туннеля из готового профиля (socks-inbound добавляем сами). */
async function startViaXrayProfileTunnelLocal(profile: Record<string, unknown>): Promise<ViaConfigTunnel> {
  const xrayBin = findLocalXrayBinary();
  if (!xrayBin) {
    throw new Error("На сервере панели нет xray-бинаря");
  }
  const socksPort = await pickFreePort();
  const config: Record<string, unknown> = { ...profile };
  config.inbounds = [socksInbound(socksPort)];
  // Happ с macOS пишет access в sandbox-путь — на сервере Xray из-за этого не стартует.
  if (config.log && typeof config.log === "object" && !Array.isArray(config.log)) {
    const log = { ...(config.log as Record<string, unknown>) };
    delete log.access;
    delete log.error;
    if (!log.loglevel) log.loglevel = "warning";
    config.log = log;
  } else {
    config.log = { loglevel: "warning" };
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vpn-via-config-"));
  const configPath = path.join(dir, "config.json");
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2), "utf8");
  return startProcessTunnel({
    bin: xrayBin,
    args: ["run", "-c", configPath],
    dir,
    socksPort,
    label: "Xray",
    readyMs: 15_000,
  });
}

async function startViaXrayTunnelLocal(rawConfig: string): Promise<ViaConfigTunnel> {
  const xrayBin = findLocalXrayBinary();
  if (!xrayBin) {
    return createKazanProbeTunnel();
  }
  const config = buildViaConfigXrayJson(rawConfig, 0);
  return startViaXrayProfileTunnelLocal(config);
}

async function startViaXrayTunnelOnEgress(rawConfig: string, egress: ViaEgressSsh): Promise<ViaConfigTunnel> {
  const localXray = findLocalXrayBinary();
  if (!localXray) {
    throw new Error("На сервере панели нет xray — нужен для копирования на эгресс-хост.");
  }
  const conn = await sshConnect(egress);
  const remoteXray = await ensureRemoteXrayBinary(conn, localXray);
  const remoteSocksPort = 20000 + Math.floor(Math.random() * 20000);
  const remoteDir = `/tmp/vpn-via-egress-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const remoteConfig = `${remoteDir}/config.json`;
  const config = buildViaConfigXrayJson(rawConfig, remoteSocksPort);
  await sshExec(conn, `mkdir -p ${remoteDir}`);
  await sshSftpWrite(conn, remoteConfig, Buffer.from(JSON.stringify(config, null, 2), "utf8"));

  const start = await sshExec(
    conn,
    `pkill -f "${remoteConfig}" >/dev/null 2>&1 || true; ` +
      `setsid ${remoteXray} run -c ${remoteConfig} </dev/null >/tmp/vpn-via-egress.log 2>&1 & ` +
      `echo $!`,
    15_000,
  );
  const pid = String(start.stdout || "").trim().split(/\s+/).pop() || "";
  if (!/^\d+$/.test(pid)) {
    const log = await sshExec(conn, "tail -c 800 /tmp/vpn-via-egress.log 2>/dev/null || true");
    try {
      conn.end();
    } catch {
      /* ignore */
    }
    throw new Error(
      `Не удалось запустить Xray на эгрессе ${egress.host}: ${(log.stdout || start.stderr || start.stdout).trim().slice(0, 400)}`,
    );
  }

  const ready = await sshExec(
    conn,
    `bash -c 'for i in $(seq 1 40); do ` +
      `(echo >/dev/tcp/127.0.0.1/${remoteSocksPort}) >/dev/null 2>&1 && echo READY && exit 0; ` +
      `sleep 0.25; done; echo FAIL; exit 1'`,
    20_000,
  );
  if (!ready.stdout.includes("READY")) {
    const log = await sshExec(conn, "tail -c 800 /tmp/vpn-via-egress.log 2>/dev/null || true");
    await sshExec(conn, `kill ${pid} >/dev/null 2>&1 || true; rm -rf ${remoteDir}`).catch(() => {});
    try {
      conn.end();
    } catch {
      /* ignore */
    }
    throw new Error(
      `Xray на эгрессе ${egress.host} не поднял SOCKS: ${(log.stdout || ready.stderr || ready.stdout).trim().slice(0, 400)}`,
    );
  }

  const localPort = await pickFreePort();
  let forward: net.Server;
  try {
    forward = await startLocalForwardToRemote(conn, "127.0.0.1", remoteSocksPort, localPort);
  } catch (e) {
    await sshExec(conn, `pkill -f "${remoteConfig}" >/dev/null 2>&1 || true; rm -rf ${remoteDir}`).catch(() => {});
    try {
      conn.end();
    } catch {
      /* ignore */
    }
    throw e instanceof Error ? e : new Error(String(e));
  }

  await waitForTcp("127.0.0.1", localPort, 10_000);

  return {
    socksHost: "127.0.0.1",
    socksPort: localPort,
    stop: async () => {
      try {
        forward.close();
      } catch {
        /* ignore */
      }
      try {
        await sshExec(conn, `pkill -f "${remoteConfig}" >/dev/null 2>&1 || true; rm -rf ${remoteDir}`);
      } catch {
        /* ignore */
      }
      try {
        conn.end();
      } catch {
        /* ignore */
      }
    },
  };
}

async function startViaXrayTunnel(rawConfig: string): Promise<ViaConfigTunnel> {
  const xrayBin = findLocalXrayBinary();
  const target = extractViaDialTarget(rawConfig);
  const egress = readViaEgressSsh();
  if (target) {
    const reachable = await tcpConnectOnce(target.host, target.port, 4000);
    if (reachable && xrayBin) {
      try {
        return await startViaXrayTunnelLocal(rawConfig);
      } catch {
        /* fallback to egress or probe */
      }
    }
    if (egress) {
      try {
        return await startViaXrayTunnelOnEgress(rawConfig, egress);
      } catch {
        /* fallback to probe */
      }
    }
    const p = resolveKazanProbeSocks();
    if (p.host) return createKazanProbeTunnel();
    throw unreachableViaError(target, Boolean(egress));
  }
  if (xrayBin) {
    try {
      return await startViaXrayTunnelLocal(rawConfig);
    } catch {
      /* fallback to probe */
    }
  }
  const p = resolveKazanProbeSocks();
  if (p.host) return createKazanProbeTunnel();
  throw new Error("Не удалось запустить туннель: отсутствует xray и не настроен РУ-зонд");
}

export async function startViaConfigTunnel(rawConfig: string): Promise<ViaConfigTunnel> {
  if (isHysteriaShareLink(rawConfig)) {
    return startViaHysteriaTunnel(rawConfig);
  }
  return startViaXrayTunnel(rawConfig);
}

export async function runWithViaConfigTunnel<T>(
  rawConfig: string,
  fn: (tunnel: ViaConfigTunnel) => Promise<T>,
): Promise<T> {
  const tunnel = await startViaConfigTunnel(rawConfig);
  try {
    return await fn(tunnel);
  } finally {
    await tunnel.stop();
  }
}

export const CONFIRM_TUNNEL_MIN_TIMEOUT_MS = 8000;
export const CONFIRM_TUNNEL_MAX_TIMEOUT_MS = 15000;

export function resolveConfirmTunnelTimeoutMs(timeoutMs: number): number {
  const raw = Number.isFinite(timeoutMs) ? timeoutMs : CONFIRM_TUNNEL_MIN_TIMEOUT_MS;
  return Math.max(CONFIRM_TUNNEL_MIN_TIMEOUT_MS, Math.min(CONFIRM_TUNNEL_MAX_TIMEOUT_MS, raw));
}

/**
 * Подтверждает, что share-link реально проксирует трафик: поднимает Xray (или hysteria для HY2)
 * и делает исходящий CONNECT (не HTTP к Google — он часто ломается на живых узлах).
 * Без локального бинаря — skipped:true.
 * При сбое старта процесса с EADDRINUSE — skipped:true (инфрапанель, не «мёртвый» ключ).
 */
export async function confirmProxyViaTunnel(
  rawUri: string,
  testUrl: string,
  timeoutMs = CONFIRM_TUNNEL_MIN_TIMEOUT_MS,
  opts?: { chainSocks?: ChainSocksTarget },
): Promise<{ ok: boolean; latencyMs: number; error: string | null; skipped: boolean }> {
  const uri = String(rawUri ?? "").trim();
  if (!uri) {
    return { ok: false, latencyMs: 0, error: "Пустой URI", skipped: false };
  }
  const isHy2 = isHysteriaShareLink(uri);
  if (isHy2) {
    if (!findLocalHysteriaBinary()) {
      return {
        ok: false,
        latencyMs: 0,
        error: "На сервере панели отсутствует бинарь hysteria для проверки Hysteria2",
        skipped: true,
      };
    }
  } else if (!findLocalXrayBinary()) {
    return { ok: true, latencyMs: 0, error: null, skipped: true };
  }
  const perTry = resolveConfirmTunnelTimeoutMs(timeoutMs);

  // Цепочка: VLESS/Trojan-аутбаунд Xray дозванивается через SOCKS-апстрим (зонд/туннель) —
  // подтверждение видит ключ так же, как пользователь за этим апстримом (РФ).
  // HY2 через SOCKS5 не гонится — остаётся прямой confirm hysteria-клиентом (без TCP pre-check и fallback).
  const chain = opts?.chainSocks;
  let useChain = false;
  if (chain && chain.host && !isHy2) {
    const chainUp = await tcpConnectOnce(chain.host, chain.port, 2500);
    if (chainUp) {
      useChain = true;
    }
  }

  if (useChain && chain) {
    const profile = shareLinkToHappProfile(uri);
    if (!profile) {
      return { ok: false, latencyMs: 0, error: "Не удалось разобрать ссылку для подтверждения", skipped: false };
    }
    if (applyChainSocksToProfile(profile, chain)) {
      const targets = tunnelConnectTargetsFromTestUrl(testUrl);
      try {
        const tunnel = await startViaXrayProfileTunnelLocal(profile);
        try {
          let lastError: string | null = null;
          for (const t of targets) {
            const r = await probeOutboundConnectViaSocks(tunnel, t.host, t.port, perTry);
            if (r.ok) {
              return { ok: true, latencyMs: r.latencyMs, error: null, skipped: false };
            }
            lastError = r.error;
          }
          return {
            ok: false,
            latencyMs: 0,
            error: lastError || "Туннель через цепочку не установил исходящее соединение",
            skipped: false,
          };
        } finally {
          await tunnel.stop();
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        // Занятый порт — не считать ключ мёртвым
        if (/eaddrinuse/i.test(msg)) {
          return { ok: true, latencyMs: 0, error: msg, skipped: true };
        }
        return { ok: false, latencyMs: 0, error: msg, skipped: false };
      }
    }
  }

  try {
    const runDirect = async <T>(fn: (tunnel: ViaConfigTunnel) => Promise<T>): Promise<T> => {
      if (isHy2) {
        const tunnel = await startViaHysteriaTunnelLocal(uri);
        try {
          return await fn(tunnel);
        } finally {
          await tunnel.stop();
        }
      }
      return runWithViaConfigTunnel(uri, fn);
    };
    return await runDirect(async (tunnel) => {
      const targets = tunnelConnectTargetsFromTestUrl(testUrl);
      let lastError: string | null = null;
      for (const t of targets) {
        const r = await probeOutboundConnectViaSocks(tunnel, t.host, t.port, perTry);
        if (r.ok) {
          return { ok: true, latencyMs: r.latencyMs, error: null, skipped: false };
        }
        lastError = r.error;
      }
      return {
        ok: false,
        latencyMs: 0,
        error: lastError || "Туннель не установил исходящее соединение",
        skipped: false,
      };
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // Занятый порт — не считать ключ мёртвым
    if (/eaddrinuse/i.test(msg)) {
      return { ok: true, latencyMs: 0, error: msg, skipped: true };
    }
    return {
      ok: false,
      latencyMs: 0,
      error: msg,
      skipped: false,
    };
  }
}
