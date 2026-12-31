import { Client } from "ssh2";
import { createHash } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { decryptSecret } from "../crypto.js";
import { testHooksEnabled } from "../testHooks.js";
import type { ServerRow } from "../db.js";
import { setPendingHostKey } from "../pendingHostKeys.js";
import {
  evaluateHostKeyPin,
  formatHostKeyUnconfirmedError,
  normalizeHostKeySha256,
  parseHostKeyUnconfirmedError,
} from "../sshHostKey.js";

export type SshConfig = {
  host: string;
  port: number;
  username: string;
  passwordEnc?: string;
  privateKeyEnc?: string;
  privateKey?: string | Buffer;
  passphrase?: string;
  authMethod?: "password" | "key";
  /** Таймаут handshake SSH (мс). Для опроса stats лучше 5–8 с, иначе мёртвый узел блокирует sync на 20 с. */
  readyTimeoutMs?: number;
  /** Pinned SHA-256 (hex) of SSH host public key; empty = reject until admin confirms pending fingerprint. */
  hostKeySha256?: string;
  /** When set, unconfirmed host key is stashed in pendingHostKeys for UI confirm. */
  serverId?: number;
};

export type SshLog = (message: string) => void;

export type Socks5ProxyConfig = {
  host: string;
  port: number;
  user?: string;
  pass?: string;
};

export type SshSocks5FallbackOptions = {
  proxy: Socks5ProxyConfig;
  /** Целевые хосты через SOCKS5 (по умолчанию для loopback-прокси ["127.0.0.1", cfg.host], иначе [cfg.host]). */
  targetHosts?: string[];
  /** Таймаут SOCKS5-туннеля и SSH handshake (мс). */
  timeoutMs?: number;
};

export type SshCallOptions = {
  /** Разрешить повторное использование SSH-соединения из пула (по умолчанию true). */
  reuse?: boolean;
  /** Fallback через SOCKS5-туннель при сетевом сбое прямого подключения. */
  socks5Fallback?: SshSocks5FallbackOptions | null;
  /** Не помечать узел в кэше недоступности при сбое. */
  skipUnreachableMark?: boolean;
  /** Количество повторных попыток при транзиентном сетевом сбое (по умолчанию 0). */
  directRetries?: number;
};

export type Socks5TunnelConnectParams = {
  proxyHost: string;
  proxyPort: number;
  destHost: string;
  destPort: number;
  timeoutMs?: number;
  user?: string;
  pass?: string;
};

/** Читает параметры SOCKS5-зонда/туннеля (`KAZAN_PROBE_HOST`, `KAZAN_PROBE_PORT`, опционально user/pass). */
export function resolveKazanSocksProxy(): Socks5ProxyConfig | null {
  const host = (process.env.KAZAN_PROBE_HOST ?? "").trim();
  const port = Number(process.env.KAZAN_PROBE_PORT ?? 0);
  if (!host || !Number.isFinite(port) || port <= 0 || port > 65535) return null;
  const user = (process.env.KAZAN_PROBE_USER ?? "").trim() || undefined;
  const pass = (process.env.KAZAN_PROBE_PASS ?? "").trim() || undefined;
  return { host, port: Math.floor(port), user, pass };
}

export function getDefaultSshKey(): string | null {
  try {
    const home = os.homedir();
    const candidates = [
      path.join(home, ".ssh", "id_ed25519"),
      path.join(home, ".ssh", "id_rsa"),
      path.join(home, ".ssh", "id_ecdsa"),
      path.join(home, ".ssh", "id_dsa"),
    ];
    for (const p of candidates) {
      if (fs.existsSync(p)) {
        const content = fs.readFileSync(p, "utf-8");
        if (content && content.trim()) return content.trim();
      }
    }
  } catch {
    /* ignore read failure */
  }
  return null;
}

export function serverToSshConfig(row: ServerRow): SshConfig {
  return {
    host: row.host,
    port: row.ssh_port,
    username: row.ssh_user,
    passwordEnc: row.ssh_password_enc ?? "",
    privateKeyEnc: row.ssh_key_enc,
    authMethod: row.ssh_auth_method,
    hostKeySha256: row.ssh_host_key_sha256 ?? "",
    serverId: row.id,
  };
}

const DEFAULT_SSH_READY_TIMEOUT_MS = 20_000;
const unreachableUntilByHost = new Map<string, number>();

function sshHostKey(host: string, port: number): string {
  return `${host}:${port}`;
}

/** Кэш «узел недоступен» — чтобы sync-stats не ждал таймаут на каждом запросе. */
export function isSshHostCachedUnreachable(host: string, port: number): boolean {
  return Date.now() < (unreachableUntilByHost.get(sshHostKey(host, port)) ?? 0);
}

export function markSshHostUnreachable(host: string, port: number, ttlMs = 90_000): void {
  unreachableUntilByHost.set(sshHostKey(host, port), Date.now() + Math.max(5_000, ttlMs));
}

export function clearSshHostUnreachable(host: string, port: number): void {
  unreachableUntilByHost.delete(sshHostKey(host, port));
}

function isSshConnectFailure(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  return /timed out|timeout|ETIMEDOUT|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|EHOSTDOWN|ENETDOWN|ECONNRESET|ECONNABORTED|ENOTFOUND|All configured authentication methods failed|Connection lost|Connection closed|connect E/i.test(
    msg,
  );
}

const DEFAULT_SSH_EXEC_TIMEOUT_MS = 120_000;

export function exec(
  conn: Client,
  cmd: string,
  timeoutMs = DEFAULT_SSH_EXEC_TIMEOUT_MS,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  const attempt = (): Promise<{ code: number | null; stdout: string; stderr: string }> =>
    new Promise((resolve, reject) => {
      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      const done = (fn: () => void) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        fn();
      };
      conn.exec(cmd, (err, stream) => {
        if (err) {
          done(() => reject(err));
          return;
        }
        if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
          timer = setTimeout(() => {
            done(() => {
              try {
                stream.close();
                stream.destroy();
              } catch {}
              reject(new Error(`SSH exec timeout after ${timeoutMs}ms`));
            });
          }, timeoutMs);
          timer.unref?.();
        }
        let stdout = "";
        let stderr = "";
        stream
          .on("close", (code: number | null) => done(() => resolve({ code, stdout, stderr })))
          .on("error", (streamErr: Error) => done(() => reject(streamErr)))
          .on("data", (d: Buffer) => {
            stdout += d.toString();
          })
          .stderr.on("data", (d: Buffer) => {
            stderr += d.toString();
          });
      });
    });

  return attempt().catch(async (err) => {
    const msg = err instanceof Error ? err.message : String(err);
    if (/Channel open failure/i.test(msg)) {
      await new Promise((r) => setTimeout(r, 400));
      return attempt();
    }
    throw err;
  });
}

type SshPoolEntry = {
  key: string;
  client: Client;
  inUse: number;
  lastUsedAt: number;
  idleTimer?: NodeJS.Timeout;
  isDead: boolean;
};

const sshPool = new Map<string, SshPoolEntry>();
const sshPoolConnecting = new Map<string, Promise<SshPoolEntry>>();
const POOL_IDLE_TIMEOUT_MS = 30_000;

export function closeAllSshPoolConnections(): void {
  for (const entry of sshPool.values()) {
    if (entry.idleTimer) clearTimeout(entry.idleTimer);
    try {
      entry.client.end();
    } catch {
      /* ignore */
    }
  }
  sshPool.clear();
}

export function evictSshPoolHost(host: string, port?: number): void {
  const prefix = port ? `${host}:${port}:` : `${host}:`;
  for (const [k, entry] of sshPool.entries()) {
    if (!k.startsWith(prefix)) continue;
    if (entry.idleTimer) clearTimeout(entry.idleTimer);
    try {
      entry.client.end();
    } catch {
      /* ignore */
    }
    sshPool.delete(k);
  }
}

function poolKey(cfg: SshConfig): string {
  const credHash = createHash("sha256")
    .update(
      [
        cfg.authMethod ?? "",
        cfg.passwordEnc ?? "",
        cfg.privateKeyEnc ?? "",
        typeof cfg.privateKey === "string"
          ? cfg.privateKey
          : Buffer.isBuffer(cfg.privateKey)
            ? cfg.privateKey.toString("base64")
            : "",
        cfg.passphrase ?? "",
        cfg.hostKeySha256 ?? "",
      ].join("\0"),
    )
    .digest("hex")
    .slice(0, 16);
  return `${cfg.host}:${cfg.port}:${cfg.username}:${credHash}`;
}

class SshHostKeyRejectedError extends Error {
  readonly reason: "unconfirmed" | "mismatch" | "invalid";
  constructor(message: string, reason: "unconfirmed" | "mismatch" | "invalid") {
    super(message);
    this.name = "SshHostKeyRejectedError";
    this.reason = reason;
  }
}

function isAuthRejectedError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /All configured authentication methods failed/i.test(msg);
}

function isTransientTransportError(err: unknown): boolean {
  if (err instanceof SshHostKeyRejectedError || isAuthRejectedError(err)) return false;
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  if (parseHostKeyUnconfirmedError(msg)) return false;
  if (/Invalid username|Cannot parse privateKey|privateKey value does not contain/i.test(msg)) return false;
  return /timed out|timeout|ETIMEDOUT|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|EHOSTDOWN|ENETDOWN|ECONNRESET|ECONNABORTED|EPIPE|ENOTFOUND|EAI_AGAIN|Connection lost|Connection closed|SOCKS5|connect E|handshake/i.test(
    msg,
  );
}

function isSshTimeoutError(err: unknown): boolean {
  const msg = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  return /timed out|timeout|ETIMEDOUT/i.test(msg);
}

const earlyTunnelErrors = new WeakMap<net.Socket, Error>();

function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase();
  return h === "127.0.0.1" || h === "localhost" || h === "::1";
}

function parseIPv6ToBuffer(ip: string): Buffer | null {
  if (!net.isIPv6(ip)) return null;
  let normalized = ip.toLowerCase();
  const zoneIdx = normalized.indexOf("%");
  if (zoneIdx >= 0) normalized = normalized.slice(0, zoneIdx);
  const lastColon = normalized.lastIndexOf(":");
  if (lastColon >= 0 && normalized.slice(lastColon + 1).includes(".")) {
    const v4 = normalized.slice(lastColon + 1);
    if (!net.isIPv4(v4)) return null;
    const octets = v4.split(".").map(Number);
    const hi = ((octets[0]! << 8) | octets[1]!).toString(16);
    const lo = ((octets[2]! << 8) | octets[3]!).toString(16);
    normalized = `${normalized.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const halves = normalized.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter(Boolean) : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0 || (halves.length === 1 && left.length !== 8)) return null;
  const groups = [...left, ...Array<string>(missing).fill("0"), ...right];
  if (groups.length !== 8) return null;
  const out = Buffer.alloc(16);
  for (let i = 0; i < 8; i++) {
    const val = parseInt(groups[i]!, 16);
    if (!Number.isFinite(val) || val < 0 || val > 0xffff) return null;
    out.writeUInt16BE(val, i * 2);
  }
  return out;
}

function socks5ReplyReason(rep: number): string {
  switch (rep) {
    case 0x01:
      return "general SOCKS server failure";
    case 0x02:
      return "connection not allowed by ruleset";
    case 0x03:
      return "Network unreachable";
    case 0x04:
      return "Host unreachable";
    case 0x05:
      return "Connection refused";
    case 0x06:
      return "TTL expired";
    case 0x07:
      return "Command not supported";
    case 0x08:
      return "Address type not supported";
    default:
      return `SOCKS5 error 0x${rep.toString(16)}`;
  }
}

/**
 * Открывает TCP-сокет через SOCKS5 CONNECT (RFC 1928) к `destHost:destPort`.
 * Точно считывает весь заголовок ответа SOCKS5 (включая BND.ADDR/BND.PORT) и возвращает
 * готовый `net.Socket` с сохранением любых последующих байт сервера (например SSH-баннера) через `unshift`.
 */
export function openSocks5TunnelSocket(params: Socks5TunnelConnectParams): Promise<net.Socket> {
  const proxyHost = String(params.proxyHost ?? "").trim();
  const proxyPort = Math.floor(Number(params.proxyPort));
  const destHost = String(params.destHost ?? "")
    .replace(/^\[|\]$/g, "")
    .trim();
  const destPort = Math.floor(Number(params.destPort));
  if (!proxyHost || !Number.isFinite(proxyPort) || proxyPort < 1 || proxyPort > 65535) {
    return Promise.reject(new Error(`Некорректный адрес SOCKS5-прокси: ${proxyHost}:${params.proxyPort}`));
  }
  if (!destHost || !Number.isFinite(destPort) || destPort < 1 || destPort > 65535) {
    return Promise.reject(new Error(`Некорректная цель для SOCKS5-туннеля: ${destHost}:${params.destPort}`));
  }

  const timeoutMs = Math.max(500, Math.floor(Number(params.timeoutMs) || 5_000));
  const hasAuth = Boolean(params.user && params.pass);

  return new Promise<net.Socket>((resolve, reject) => {
    const socket = net.createConnection({ host: proxyHost, port: proxyPort });
    let settled = false;
    let step: "greeting" | "auth" | "connect" = "greeting";
    let buf = Buffer.alloc(0);

    const onConnect = () => {
      try {
        if (hasAuth) {
          socket.write(Buffer.from([0x05, 0x02, 0x00, 0x02]));
        } else {
          socket.write(Buffer.from([0x05, 0x01, 0x00]));
        }
      } catch (e) {
        fail(e instanceof Error ? e.message : String(e));
      }
    };

    const sendConnect = () => {
      step = "connect";
      if (net.isIPv4(destHost)) {
        const octets = destHost.split(".").map(Number);
        const req = Buffer.from([
          0x05,
          0x01,
          0x00,
          0x01,
          octets[0]!,
          octets[1]!,
          octets[2]!,
          octets[3]!,
          (destPort >> 8) & 0xff,
          destPort & 0xff,
        ]);
        socket.write(req);
        return;
      }
      const ipv6 = parseIPv6ToBuffer(destHost);
      if (ipv6) {
        const req = Buffer.alloc(4 + 16 + 2);
        req[0] = 0x05;
        req[1] = 0x01;
        req[2] = 0x00;
        req[3] = 0x04;
        ipv6.copy(req, 4);
        req.writeUInt16BE(destPort, 20);
        socket.write(req);
        return;
      }
      const hostBuf = Buffer.from(destHost, "utf8");
      if (hostBuf.length === 0 || hostBuf.length > 255) {
        fail(`SOCKS5: недопустимая длина имени хоста (${hostBuf.length})`);
        return;
      }
      const req = Buffer.alloc(4 + 1 + hostBuf.length + 2);
      req[0] = 0x05;
      req[1] = 0x01;
      req[2] = 0x00;
      req[3] = 0x03;
      req[4] = hostBuf.length;
      hostBuf.copy(req, 5);
      req.writeUInt16BE(destPort, 5 + hostBuf.length);
      socket.write(req);
    };

    const cleanupListeners = () => {
      socket.off("connect", onConnect);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
      socket.off("end", onEnd);
    };

    const fail = (errMsg: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanupListeners();
      try {
        socket.destroy();
      } catch {
        /* ignore */
      }
      reject(new Error(errMsg));
    };

    const timer = setTimeout(() => {
      fail(`SOCKS5 таймаут (${timeoutMs} мс) через ${proxyHost}:${proxyPort} к ${destHost}:${destPort}`);
    }, timeoutMs);
    if (typeof timer.unref === "function") timer.unref();

    const onError = (err: Error) => {
      fail(`SOCKS5 ошибка (${proxyHost}:${proxyPort}): ${err.message || "socket error"}`);
    };

    const onClose = () => {
      fail(`SOCKS5 соединение закрыто до завершения рукопожатия (${proxyHost}:${proxyPort})`);
    };

    const onEnd = () => {
      fail(`SOCKS5 поток завершён до завершения рукопожатия (${proxyHost}:${proxyPort})`);
    };

    const onData = (chunk: Buffer) => {
      if (settled) return;
      buf = Buffer.concat([buf, chunk]);

      if (step === "greeting") {
        if (buf.length < 2) return;
        const ver = buf[0]!;
        const method = buf[1]!;
        buf = buf.subarray(2);
        if (ver !== 0x05 || method === 0xff) {
          fail(`SOCKS5 рукопожатие отклонено (${proxyHost}:${proxyPort})`);
          return;
        }
        if (method === 0x02) {
          if (!hasAuth) {
            fail(`SOCKS5 требует авторизацию (${proxyHost}:${proxyPort})`);
            return;
          }
          const uBuf = Buffer.from(params.user!, "utf8");
          const pBuf = Buffer.from(params.pass!, "utf8");
          if (uBuf.length > 255 || pBuf.length > 255) {
            fail("SOCKS5 логин или пароль длиннее 255 байт");
            return;
          }
          step = "auth";
          socket.write(Buffer.concat([Buffer.from([0x01, uBuf.length]), uBuf, Buffer.from([pBuf.length]), pBuf]));
          if (buf.length === 0) return;
        } else if (method === 0x00) {
          sendConnect();
          if (buf.length === 0) return;
        } else {
          fail(`SOCKS5 неподдерживаемый метод авторизации 0x${method.toString(16)}`);
          return;
        }
      }

      if (step === "auth") {
        if (buf.length < 2) return;
        const authVer = buf[0]!;
        const status = buf[1]!;
        buf = buf.subarray(2);
        if (authVer !== 0x01 || status !== 0x00) {
          fail(`SOCKS5 ошибка авторизации (код ${status})`);
          return;
        }
        sendConnect();
        if (buf.length === 0) return;
      }

      if (step === "connect") {
        if (buf.length < 4) return;
        const ver = buf[0]!;
        const rep = buf[1]!;
        const atyp = buf[3]!;
        if (ver !== 0x05) {
          fail(`SOCKS5 неверная версия ответа: 0x${ver.toString(16)}`);
          return;
        }
        if (rep !== 0x00) {
          fail(`SOCKS5 CONNECT ${destHost}:${destPort} отклонён: ${socks5ReplyReason(rep)}`);
          return;
        }
        let expectedLen = 0;
        if (atyp === 0x01) {
          expectedLen = 10;
        } else if (atyp === 0x03) {
          if (buf.length < 5) return;
          expectedLen = 4 + 1 + buf[4]! + 2;
        } else if (atyp === 0x04) {
          expectedLen = 22;
        } else {
          fail(`SOCKS5 неизвестный тип адреса ответа 0x${atyp.toString(16)}`);
          return;
        }
        if (buf.length < expectedLen) return;

        const leftover = buf.subarray(expectedLen);
        settled = true;
        clearTimeout(timer);
        socket.pause();
        cleanupListeners();
        const onEarlyError = (err: Error) => {
          earlyTunnelErrors.set(socket, err);
          try {
            socket.destroy();
          } catch {
            /* ignore */
          }
        };
        const onNewListener = (eventName: string | symbol) => {
          if (eventName === "error") {
            socket.off("newListener", onNewListener);
            socket.off("error", onEarlyError);
          }
        };
        socket.on("error", onEarlyError);
        socket.on("newListener", onNewListener);
        socket.once("close", () => {
          socket.off("newListener", onNewListener);
        });
        if (leftover.length > 0) {
          socket.unshift(leftover);
        }
        resolve(socket);
      }
    };

    socket.on("connect", onConnect);
    socket.on("data", onData);
    socket.on("error", onError);
    socket.on("close", onClose);
    socket.on("end", onEnd);
  });
}

type ConnectSshClientOptions = {
  sock?: net.Socket;
  skipUnreachableMark?: boolean;
  viaLabel?: string;
};

async function connectSshClient(cfg: SshConfig, log?: SshLog, opts?: ConnectSshClientOptions): Promise<Client> {
  let password = "";
  if (cfg.passwordEnc) {
    try {
      password = decryptSecret(cfg.passwordEnc);
    } catch {
      password = "";
    }
  }

  let privateKey: string | Buffer | undefined = cfg.privateKey;
  if (!privateKey && cfg.privateKeyEnc) {
    try {
      const dec = decryptSecret(cfg.privateKeyEnc).trim();
      if (dec) privateKey = dec;
    } catch {
      /* ignore */
    }
  }

  if (!privateKey && (!password || cfg.authMethod === "key")) {
    const defKey = getDefaultSshKey();
    if (defKey) privateKey = defKey;
  }

  const conn = new Client();
  const readyTimeout = Math.max(1_000, Math.floor(Number(cfg.readyTimeoutMs) || DEFAULT_SSH_READY_TIMEOUT_MS));
  log?.(`SSH: подключение к ${cfg.host}:${cfg.port}${opts?.viaLabel ? ` (${opts.viaLabel})` : ""}…`);
  const hostKeyState: {
    unconfirmedSha: string;
    rejectReason: "" | "unconfirmed" | "mismatch" | "invalid";
  } = { unconfirmedSha: "", rejectReason: "" };
  try {
    if (opts?.sock) {
      const earlyErr = earlyTunnelErrors.get(opts.sock);
      if (earlyErr) {
        earlyTunnelErrors.delete(opts.sock);
        throw earlyErr;
      }
      if (opts.sock.destroyed || !opts.sock.readable || !opts.sock.writable) {
        throw new Error("SOCKS5 tunnel socket closed before SSH handshake");
      }
    }
    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const doneResolve = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const doneReject = (err: Error) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      conn
        .on("ready", () => {
          log?.("SSH: сессия открыта.");
          clearSshHostUnreachable(cfg.host, cfg.port);
          doneResolve();
        })
        .on("error", (err) => doneReject(err instanceof Error ? err : new Error(String(err))))
        .once("close", () => doneReject(new Error("SSH connection closed before ready")))
        .connect({
          host: cfg.host,
          port: cfg.port,
          ...(opts?.sock ? { sock: opts.sock } : {}),
          username: cfg.username,
          ...(password ? { password } : {}),
          ...(privateKey ? { privateKey } : {}),
          ...(cfg.passphrase ? { passphrase: cfg.passphrase } : {}),
          ...(process.env.SSH_AUTH_SOCK ? { agent: process.env.SSH_AUTH_SOCK } : {}),
          readyTimeout,
          keepaliveInterval: 10_000,
          keepaliveCountMax: 3,
          hostVerifier: (key: Buffer) => {
            const result = evaluateHostKeyPin(key, cfg.hostKeySha256);
            if (result.ok) return true;
            if (result.reason === "unconfirmed") {
              hostKeyState.rejectReason = "unconfirmed";
              hostKeyState.unconfirmedSha = result.sha256;
              if (cfg.serverId && Number.isFinite(cfg.serverId) && cfg.serverId > 0) {
                setPendingHostKey(cfg.serverId, result.sha256);
              }
              log?.(
                `SSH: host key ${result.sha256.slice(0, 16)}… не закреплён — отказ до подтверждения админом (пароль не отправляется)`,
              );
              return false;
            }
            hostKeyState.rejectReason = result.reason;
            log?.(
              result.reason === "mismatch"
                ? `SSH: host key mismatch for ${cfg.host} (expected pin ≠ ${result.sha256.slice(0, 12)}…)`
                : `SSH: invalid host key from ${cfg.host}`,
            );
            return false;
          },
        });
    });
    return conn;
  } catch (e) {
    try {
      conn.destroy();
    } catch {
      /* ignore */
    }
    if (opts?.sock && !opts.sock.destroyed) {
      try {
        opts.sock.destroy();
      } catch {
        /* ignore */
      }
    }
    if (hostKeyState.rejectReason === "unconfirmed" && hostKeyState.unconfirmedSha) {
      throw new SshHostKeyRejectedError(formatHostKeyUnconfirmedError(hostKeyState.unconfirmedSha), "unconfirmed");
    }
    if (hostKeyState.rejectReason === "mismatch" || hostKeyState.rejectReason === "invalid") {
      throw new SshHostKeyRejectedError(
        e instanceof Error ? e.message : `SSH host key ${hostKeyState.rejectReason} for ${cfg.host}:${cfg.port}`,
        hostKeyState.rejectReason,
      );
    }
    if (!opts?.skipUnreachableMark && isSshConnectFailure(e)) {
      markSshHostUnreachable(cfg.host, cfg.port);
    }
    throw e;
  }
}

async function acquireSshConnection(
  cfg: SshConfig,
  log?: SshLog,
): Promise<{ conn: Client; release: (err?: unknown) => void }> {
  const key = poolKey(cfg);

  const makeRelease = (target: SshPoolEntry) => {
    let released = false;
    return (err?: unknown) => {
      if (released) return;
      released = true;
      if (err && (isSshConnectFailure(err) || target.isDead)) {
        target.isDead = true;
        if (target.idleTimer) clearTimeout(target.idleTimer);
        if (sshPool.get(key) === target) sshPool.delete(key);
        try {
          target.client.end();
        } catch {}
        return;
      }
      target.inUse = Math.max(0, target.inUse - 1);
      target.lastUsedAt = Date.now();
      if (target.inUse === 0 && !target.isDead) {
        if (target.idleTimer) clearTimeout(target.idleTimer);
        target.idleTimer = setTimeout(() => {
          if (sshPool.get(key) === target) sshPool.delete(key);
          try {
            target.client.end();
          } catch {}
        }, POOL_IDLE_TIMEOUT_MS);
        if (typeof target.idleTimer.unref === "function") {
          target.idleTimer.unref();
        }
      }
    };
  };

  let entry = sshPool.get(key);
  if (entry && !entry.isDead) {
    if (entry.idleTimer) {
      clearTimeout(entry.idleTimer);
      entry.idleTimer = undefined;
    }
    entry.inUse += 1;
    entry.lastUsedAt = Date.now();
    log?.(`SSH: повторное использование сессии для ${cfg.host}:${cfg.port}`);
    return { conn: entry.client, release: makeRelease(entry) };
  }

  let connecting = sshPoolConnecting.get(key);
  if (!connecting) {
    connecting = connectSshClient(cfg, log)
      .then((conn) => {
        const created: SshPoolEntry = {
          key,
          client: conn,
          inUse: 0,
          lastUsedAt: Date.now(),
          isDead: false,
        };
        const prev = sshPool.get(key);
        if (prev && prev !== created) {
          prev.isDead = true;
          if (prev.idleTimer) clearTimeout(prev.idleTimer);
          try {
            prev.client.end();
          } catch {}
        }
        sshPool.set(key, created);
        const cleanupOnDrop = () => {
          created.isDead = true;
          if (created.idleTimer) clearTimeout(created.idleTimer);
          if (sshPool.get(key) === created) sshPool.delete(key);
        };
        conn.on("close", cleanupOnDrop);
        conn.on("error", cleanupOnDrop);
        return created;
      })
      .finally(() => {
        if (sshPoolConnecting.get(key) === connecting) {
          sshPoolConnecting.delete(key);
        }
      });
    sshPoolConnecting.set(key, connecting);
  }

  entry = await connecting;
  if (entry.idleTimer) {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = undefined;
  }
  entry.inUse += 1;
  entry.lastUsedAt = Date.now();
  return { conn: entry.client, release: makeRelease(entry) };
}

function resolveSocksTargetHosts(cfg: SshConfig, fallback: SshSocks5FallbackOptions): string[] {
  if (fallback.targetHosts && fallback.targetHosts.length > 0) {
    return [...new Set(fallback.targetHosts.map((h) => String(h).trim()).filter(Boolean))];
  }
  const hasPinnedKey = Boolean(normalizeHostKeySha256(cfg.hostKeySha256));
  const candidates =
    isLoopbackHost(fallback.proxy.host) && hasPinnedKey ? ["127.0.0.1", cfg.host] : [cfg.host];
  return [...new Set(candidates.map((h) => String(h).trim()).filter(Boolean))];
}

function isSocksProxyDownError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /SOCKS5 ошибка \(|SOCKS5 таймаут \(|SOCKS5 соединение закрыто|SOCKS5 поток завершён|SOCKS5 рукопожатие отклонено|SOCKS5 требует авторизацию|SOCKS5 ошибка авторизации/i.test(
    msg,
  );
}

async function connectSshNonPooledWithFallback(
  cfg: SshConfig,
  log?: SshLog,
  options?: SshCallOptions,
): Promise<{ conn: Client; sock?: net.Socket }> {
  const socksFallback = options?.socks5Fallback ?? null;
  const skipMark = Boolean(options?.skipUnreachableMark);
  const directRetries = Math.max(0, Math.min(3, Math.floor(Number(options?.directRetries) || 0)));

  let directErr: unknown;
  for (let attempt = 0; attempt <= directRetries; attempt++) {
    try {
      const conn = await connectSshClient(cfg, log, {
        skipUnreachableMark: skipMark || Boolean(socksFallback) || attempt < directRetries,
      });
      return { conn };
    } catch (err) {
      directErr = err;
      if (!isTransientTransportError(err)) {
        throw err;
      }
      if (attempt < directRetries) {
        log?.(`SSH: повтор прямого подключения к ${cfg.host}:${cfg.port}…`);
        await new Promise((r) => setTimeout(r, 350));
      }
    }
  }

  if (!socksFallback) {
    throw directErr;
  }

  const proxy = socksFallback.proxy;
  const targets = resolveSocksTargetHosts(cfg, socksFallback);
  const tunnelTimeoutMs = Math.max(
    1_000,
    Math.floor(Number(socksFallback.timeoutMs) || Number(cfg.readyTimeoutMs) || 8_000),
  );
  const directMsg = directErr instanceof Error ? directErr.message : String(directErr);
  log?.(
    `SSH: прямое подключение к ${cfg.host}:${cfg.port} не удалось (${directMsg}), пробуем SOCKS5 ${proxy.host}:${proxy.port}…`,
  );

  let lastSocksErr: unknown = directErr;
  let abortAllTargets = false;
  for (const destHost of targets) {
    if (abortAllTargets) break;
    for (let sAttempt = 0; sAttempt < 2; sAttempt++) {
      let tunnelSock: net.Socket | undefined;
      let tunnelOpened = false;
      try {
        tunnelSock = await openSocks5TunnelSocket({
          proxyHost: proxy.host,
          proxyPort: proxy.port,
          destHost,
          destPort: cfg.port,
          timeoutMs: tunnelTimeoutMs,
          user: proxy.user,
          pass: proxy.pass,
        });
        tunnelOpened = true;
        const conn = await connectSshClient(
          { ...cfg, readyTimeoutMs: tunnelTimeoutMs },
          log,
          {
            sock: tunnelSock,
            skipUnreachableMark: true,
            viaLabel: `SOCKS5 ${proxy.host}:${proxy.port} -> ${destHost}:${cfg.port}`,
          },
        );
        return { conn, sock: tunnelSock };
      } catch (err) {
        lastSocksErr = err;
        if (tunnelSock && !tunnelSock.destroyed) {
          try {
            tunnelSock.destroy();
          } catch {
            /* ignore */
          }
        }
        if (err instanceof SshHostKeyRejectedError) {
          if (err.reason === "unconfirmed") {
            throw err;
          }
          break;
        }
        if (isAuthRejectedError(err)) {
          throw err;
        }
        if (!tunnelOpened && isSocksProxyDownError(err)) {
          abortAllTargets = true;
          break;
        }
        if (!tunnelOpened || !isTransientTransportError(err) || isSshTimeoutError(err) || sAttempt >= 1) {
          break;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  }

  if (!skipMark && isSshConnectFailure(lastSocksErr)) {
    markSshHostUnreachable(cfg.host, cfg.port);
  }
  const socksMsg = lastSocksErr instanceof Error ? lastSocksErr.message : String(lastSocksErr);
  throw new Error(
    `SSH ${cfg.host}:${cfg.port}: прямое подключение не удалось (${directMsg}); SOCKS5 ${proxy.host}:${proxy.port} (${socksMsg})`,
  );
}

export async function withSsh<T>(
  cfg: SshConfig,
  fn: (conn: Client) => Promise<T>,
  log?: SshLog,
  options?: SshCallOptions,
): Promise<T> {
  if (testHooksEnabled()) throw new Error("SSH отключён в тестовом режиме (PANEL_TEST_HOOKS=1)");

  const shouldReuse =
    options?.reuse !== false &&
    process.env.SSH_CONNECTION_REUSE !== "0" &&
    !options?.socks5Fallback &&
    !(options?.directRetries && options.directRetries > 0) &&
    !options?.skipUnreachableMark;

  if (!shouldReuse) {
    const { conn, sock } = await connectSshNonPooledWithFallback(cfg, log, options);
    let runErr: unknown;
    try {
      return await fn(conn);
    } catch (err) {
      runErr = err;
      throw err;
    } finally {
      try {
        conn.end();
      } catch {
        /* ignore */
      }
      if (sock && !sock.destroyed) {
        if (runErr && isSshConnectFailure(runErr)) {
          try {
            sock.destroy();
          } catch {
            /* ignore */
          }
        } else {
          const destroyTimer = setTimeout(() => {
            try {
              if (!sock.destroyed) sock.destroy();
            } catch {
              /* ignore */
            }
          }, 500);
          if (typeof destroyTimer.unref === "function") destroyTimer.unref();
          sock.once("close", () => clearTimeout(destroyTimer));
        }
      }
      log?.("SSH: сессия закрыта.");
    }
  }

  const { conn, release } = await acquireSshConnection(cfg, log);
  let runErr: unknown;
  try {
    return await fn(conn);
  } catch (err) {
    runErr = err;
    throw err;
  } finally {
    release(runErr);
  }
}

export function sftpReadFile(conn: Client, remotePath: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    conn.sftp((err, sftp) => {
      if (err) {
        reject(err);
        return;
      }
      sftp.readFile(remotePath, (e2, data) => {
        try {
          sftp.end();
        } catch {
          /* ignore */
        }
        if (e2) reject(e2);
        else resolve(data as Buffer);
      });
    });
  });
}

export function sftpWriteFile(conn: Client, remotePath: string, data: Buffer): Promise<void> {
  const attempt = (): Promise<void> =>
    new Promise((resolve, reject) => {
      conn.sftp((err, sftp) => {
        if (err) {
          reject(err);
          return;
        }
        sftp.writeFile(remotePath, data, (e2) => {
          try {
            sftp.end();
          } catch {
            /* ignore */
          }
          if (e2) reject(e2);
          else resolve();
        });
      });
    });

  return attempt().catch(async (err) => {
    const msg = err instanceof Error ? err.message : String(err);
    if (/Channel open failure/i.test(msg)) {
      await new Promise((r) => setTimeout(r, 400));
      return attempt();
    }
    throw err;
  });
}

export function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

export async function testSshConnection(
  cfg: SshConfig,
  log?: SshLog,
): Promise<{ ok: boolean; detail: string; host_key_unconfirmed?: string }> {
  try {
    await withSsh(
      cfg,
      async (conn) => {
        log?.("Проверка: echo VPNPANEL_OK");
        const r = await exec(conn, "echo VPNPANEL_OK");
        if (!r.stdout.includes("VPNPANEL_OK")) {
          throw new Error(`Неожиданный вывод: ${r.stdout.slice(0, 200)}`);
        }
        log?.("Проверка SSH успешна.");
      },
      log,
    );
    return { ok: true, detail: "SSH OK" };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const pending = parseHostKeyUnconfirmedError(msg);
    if (pending) {
      return {
        ok: false,
        detail: `Host key не подтверждён (${pending.slice(0, 12)}…). Подтвердите fingerprint в карточке сервера.`,
        host_key_unconfirmed: pending,
      };
    }
    return { ok: false, detail: msg };
  }
}

/** Exec внутри уже открытой SSH-сессии. */
export function sshExecOn(conn: Client, cmd: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return exec(conn, cmd);
}

/** SFTP read внутри уже открытой SSH-сессии. */
export function sshSftpReadOn(conn: Client, remotePath: string): Promise<Buffer> {
  return sftpReadFile(conn, remotePath);
}

/** SFTP write внутри уже открытой SSH-сессии. */
export function sshSftpWriteOn(conn: Client, remotePath: string, data: Buffer): Promise<void> {
  return sftpWriteFile(conn, remotePath, data);
}

/** SFTP: прочитать удалённый файл (одна SSH-сессия). */
export async function sshReadRemoteFile(cfg: SshConfig, remotePath: string, log?: SshLog): Promise<Buffer> {
  return withSsh(cfg, (conn) => sftpReadFile(conn, remotePath), log);
}

/** Выполнить команду на сервере (одна SSH-сессия). */
export async function sshExecCommand(
  cfg: SshConfig,
  cmd: string,
  log?: SshLog,
  options?: SshCallOptions,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return withSsh(cfg, (conn) => exec(conn, cmd), log, options);
}
