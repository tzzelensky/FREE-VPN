import { execFile } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import { listDeployedServers } from "./db.js";
import { getConfigVaultSettings } from "./configVaultDb.js";
import { resolveCascadeBridgeTarget } from "./vault/cascadeCommon.js";
import { getTelegramAdminIds, getTelegramBotToken } from "./telegram/env.js";
import { escHtml } from "./telegram/format.js";
import { sendTelegramHtml } from "./telegram/api.js";
import { publicBrandName } from "./publicBrand.js";
import { resolveKazanSocksProxy } from "./ssh.js";
import { workerRegistry } from "./workerRegistry.js";

export type AvailabilityCheckCategory = "public_panel" | "cascade_bridge" | "vpn_server" | "system";
export type AvailabilityCheckStatus = "ok" | "degraded" | "down";

export type AvailabilityCheckItem = {
  id: string;
  name: string;
  category: AvailabilityCheckCategory;
  target: string;
  status: AvailabilityCheckStatus;
  latencyMs: number | null;
  error: string | null;
  consecutiveFailures: number;
  lastCheckedAt: string;
  lastOkAt: string | null;
  downSince: string | null;
};

export type AvailabilityEvent = {
  id: string;
  at: string;
  checkId: string;
  checkName: string;
  kind: "down" | "recovered";
  detail: string;
  alertSent: boolean;
};

export type SystemAvailabilitySnapshot = {
  overall: AvailabilityCheckStatus;
  checkedAt: string | null;
  intervalSec: number;
  alertsConfigured: boolean;
  adminRecipientsCount: number;
  checks: AvailabilityCheckItem[];
  recentEvents: AvailabilityEvent[];
};

type ProbeResult = { ok: boolean; latencyMs: number | null; error?: string };

type TrackedState = {
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  lastOkAt: string | null;
  downSince: string | null;
  alertedDown: boolean;
  lastAlertAtMs: number;
};

const CHECK_INTERVAL_MS = 60_000;
const FAILURE_THRESHOLD = 4;
const RECOVERY_THRESHOLD = 2;
const ALERT_COOLDOWN_MS = 60 * 60_000;
const MAX_RECENT_EVENTS = 25;

const stateByCheckId = new Map<string, TrackedState>();
let lastSnapshot: SystemAvailabilitySnapshot = {
  overall: "ok",
  checkedAt: null,
  intervalSec: Math.round(CHECK_INTERVAL_MS / 1000),
  alertsConfigured: false,
  adminRecipientsCount: 0,
  checks: [],
  recentEvents: [],
};
const recentEvents: AvailabilityEvent[] = [];
let loopTimer: ReturnType<typeof setInterval> | null = null;
let checkInFlight: Promise<SystemAvailabilitySnapshot> | null = null;

function formatDurationRu(ms: number): string {
  const sec = Math.max(1, Math.round(ms / 1000));
  if (sec < 60) return `${sec} сек.`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} мин.`;
  const hrs = Math.floor(min / 60);
  const remMin = min % 60;
  return remMin > 0 ? `${hrs} ч. ${remMin} мин.` : `${hrs} ч.`;
}

function resolvePublicHealthUrl(): string | null {
  const raw =
    (process.env.PUBLIC_API_URL ?? "").trim() ||
    (process.env.FRONTEND_ORIGIN ?? "").trim().split(",")[0]?.trim() ||
    "";
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    if (u.hostname === "localhost" || u.hostname === "127.0.0.1" || u.hostname === "::1") return null;
    return `${u.origin}/api/health`;
  } catch {
    return null;
  }
}

function probeHttpViaSocks5(
  url: string,
  proxy: { host: string; port: number; user?: string; pass?: string },
  timeoutMs: number,
): Promise<ProbeResult> {
  const t0 = Date.now();
  const maxTimeSec = Math.max(3, Math.ceil(timeoutMs / 1000));
  return new Promise((resolve) => {
    const args = [
      "-sS",
      "--max-time",
      String(maxTimeSec),
      "--proto",
      "=http,https",
      "--socks5-hostname",
      `${proxy.host}:${proxy.port}`,
      ...(proxy.user && proxy.pass ? ["--config", "-"] : []),
      "-o",
      "/dev/null",
      "-w",
      "%{http_code}",
      "--",
      url,
    ];
    const child = execFile("curl", args, { timeout: timeoutMs + 2_000, maxBuffer: 64 * 1024 }, (err, stdout, stderr) => {
      const latencyMs = Date.now() - t0;
      const code = Number(String(stdout ?? "").trim());
      if (!err && Number.isFinite(code) && code >= 200 && code < 300) {
        resolve({ ok: true, latencyMs });
        return;
      }
      if (Number.isFinite(code) && code >= 300) {
        resolve({ ok: false, latencyMs, error: `HTTP ${code}` });
        return;
      }
      const errText = String(stderr || (err instanceof Error ? err.message : "") || "Ошибка подключения").trim();
      resolve({ ok: false, latencyMs, error: errText.slice(0, 140) });
    });
    if (proxy.user && proxy.pass && child.stdin) {
      const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      child.stdin.end(`proxy-user = "${esc(`${proxy.user}:${proxy.pass}`)}"\n`);
    }
  });
}

async function probeHttpHealth(url: string, timeoutMs = 15_000): Promise<ProbeResult> {
  const socks = resolveKazanSocksProxy();
  if (socks) {
    const first = await probeHttpViaSocks5(url, socks, timeoutMs);
    if (first.ok) return first;
    return probeHttpViaSocks5(url, socks, timeoutMs);
  }
  const t0 = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: "GET", signal: ac.signal, redirect: "manual" });
    const latencyMs = Date.now() - t0;
    if (res.status >= 200 && res.status < 300) {
      return { ok: true, latencyMs };
    }
    return { ok: false, latencyMs, error: `HTTP ${res.status}` };
  } catch (e) {
    const latencyMs = Date.now() - t0;
    const msg = e instanceof Error ? (e.name === "AbortError" ? `Таймаут (${timeoutMs} мс)` : e.message) : String(e);
    return { ok: false, latencyMs, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

async function probeTcpViaSocks5(
  targetHost: string,
  targetPort: number,
  proxy: { host: string; port: number; user?: string; pass?: string },
  timeoutMs = 10_000,
): Promise<ProbeResult> {
  const t0 = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    const done = (res: ProbeResult) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };
    const sock = net.createConnection({ host: proxy.host, port: proxy.port });
    const timer = setTimeout(() => {
      sock.destroy();
      done({ ok: false, latencyMs: Date.now() - t0, error: `Таймаут SOCKS5 (${timeoutMs} мс)` });
    }, timeoutMs);

    let stage: "greeting" | "auth" | "connect" = "greeting";
    let buf = Buffer.alloc(0);

    const sendConnect = () => {
      stage = "connect";
      const hostBuf = Buffer.from(targetHost, "utf8");
      const req = Buffer.alloc(4 + 1 + hostBuf.length + 2);
      req[0] = 0x05;
      req[1] = 0x01; // CONNECT
      req[2] = 0x00;
      req[3] = 0x03; // DOMAINNAME
      req[4] = hostBuf.length;
      hostBuf.copy(req, 5);
      req.writeUInt16BE(targetPort, 5 + hostBuf.length);
      sock.write(req);
    };

    sock.once("connect", () => {
      if (proxy.user && proxy.pass) {
        sock.write(Buffer.from([0x05, 0x02, 0x00, 0x02]));
      } else {
        sock.write(Buffer.from([0x05, 0x01, 0x00]));
      }
    });

    sock.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (stage === "greeting" && buf.length >= 2) {
        const ver = buf[0];
        const method = buf[1];
        buf = buf.subarray(2);
        if (ver !== 0x05 || method === 0xff) {
          clearTimeout(timer);
          sock.destroy();
          done({ ok: false, latencyMs: Date.now() - t0, error: "SOCKS5 auth rejected" });
          return;
        }
        if (method === 0x02 && proxy.user && proxy.pass) {
          stage = "auth";
          const u = Buffer.from(proxy.user, "utf8");
          const p = Buffer.from(proxy.pass, "utf8");
          sock.write(Buffer.concat([Buffer.from([0x01, u.length]), u, Buffer.from([p.length]), p]));
        } else {
          sendConnect();
        }
      }
      if (stage === "auth" && buf.length >= 2) {
        const status = buf[1];
        buf = buf.subarray(2);
        if (status !== 0x00) {
          clearTimeout(timer);
          sock.destroy();
          done({ ok: false, latencyMs: Date.now() - t0, error: "SOCKS5 auth failed" });
          return;
        }
        sendConnect();
      }
      if (stage === "connect" && buf.length >= 2) {
        const rep = buf[1];
        clearTimeout(timer);
        sock.destroy();
        if (rep === 0x00) {
          done({ ok: true, latencyMs: Date.now() - t0 });
        } else {
          const reason =
            rep === 0x05
              ? "Connection refused"
              : rep === 0x04
                ? "Host unreachable"
                : rep === 0x03
                  ? "Network unreachable"
                  : `SOCKS5 error 0x${rep.toString(16)}`;
          done({ ok: false, latencyMs: Date.now() - t0, error: reason });
        }
      }
    });

    sock.once("error", (err) => {
      clearTimeout(timer);
      sock.destroy();
      done({ ok: false, latencyMs: Date.now() - t0, error: err.message || "SOCKS5 error" });
    });

    sock.once("close", () => {
      clearTimeout(timer);
      done({ ok: false, latencyMs: Date.now() - t0, error: "SOCKS5 connection closed" });
    });
  });
}

async function probeTcpPort(host: string, port: number, timeoutMs = 10_000): Promise<ProbeResult> {
  const t0 = Date.now();
  return new Promise((resolve) => {
    let settled = false;
    const done = (res: ProbeResult) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };
    const sock = net.createConnection({ host, port });
    const timer = setTimeout(() => {
      sock.destroy();
      done({ ok: false, latencyMs: Date.now() - t0, error: `Таймаут TCP (${timeoutMs} мс)` });
    }, timeoutMs);
    sock.once("connect", () => {
      clearTimeout(timer);
      sock.destroy();
      done({ ok: true, latencyMs: Date.now() - t0 });
    });
    sock.once("error", (err) => {
      clearTimeout(timer);
      sock.destroy();
      done({ ok: false, latencyMs: Date.now() - t0, error: err.message || "TCP error" });
    });
  });
}

async function sendAvailabilityAlertToAdmins(html: string): Promise<boolean> {
  if (!getTelegramBotToken()) return false;
  const ids = getTelegramAdminIds();
  if (ids.length === 0) return false;
  let sentAny = false;
  for (const chatId of ids) {
    try {
      await sendTelegramHtml(chatId, html);
      sentAny = true;
    } catch (e) {
      console.error("[availability] failed to send Telegram alert:", e instanceof Error ? e.message : e);
    }
  }
  return sentAny;
}

function pushEvent(ev: AvailabilityEvent): void {
  recentEvents.unshift(ev);
  if (recentEvents.length > MAX_RECENT_EVENTS) {
    recentEvents.length = MAX_RECENT_EVENTS;
  }
}

export type ProbeOverrides = {
  httpProbe?: (url: string) => Promise<ProbeResult>;
  tcpProbe?: (host: string, port: number) => Promise<ProbeResult>;
  notify?: (html: string) => Promise<boolean>;
  nowMs?: () => number;
};

/**
 * Возвращает реально доступную RAM в байтах.
 * На Linux `os.freemem()` читает `MemFree` без учёта page cache/buffers,
 * поэтому на здоровом сервере часто показывает 40–60 МБ. Читаем `MemAvailable` из `/proc/meminfo`.
 */
function getAvailableMemoryBytes(): number {
  if (process.platform === "linux") {
    try {
      const content = fs.readFileSync("/proc/meminfo", "utf8");
      const availMatch = content.match(/^MemAvailable:\s+(\d+)\s+kB/m);
      if (availMatch) {
        return Number(availMatch[1]) * 1024;
      }
      const freeMatch = content.match(/^MemFree:\s+(\d+)\s+kB/m);
      const buffersMatch = content.match(/^Buffers:\s+(\d+)\s+kB/m);
      const cachedMatch = content.match(/^Cached:\s+(\d+)\s+kB/m);
      const reclaimMatch = content.match(/^SReclaimable:\s+(\d+)\s+kB/m);
      if (freeMatch) {
        const kb =
          Number(freeMatch[1]) +
          (buffersMatch ? Number(buffersMatch[1]) : 0) +
          (cachedMatch ? Number(cachedMatch[1]) : 0) +
          (reclaimMatch ? Number(reclaimMatch[1]) : 0);
        return kb * 1024;
      }
    } catch {
      // fallback на os.freemem()
    }
  }
  return os.freemem();
}

async function probeTcpWithRetry(
  tcpProbe: (host: string, port: number) => Promise<ProbeResult>,
  host: string,
  port: number,
): Promise<ProbeResult> {
  const first = await tcpProbe(host, port);
  if (first.ok) return first;
  await new Promise((r) => setTimeout(r, 1500));
  return tcpProbe(host, port);
}

/** Выполняет один цикл проверок доступности и отправляет Telegram-алерты при сбоях/восстановлении. */
export async function runSystemAvailabilityCheckOnce(
  opts?: { sendAlerts?: boolean; overrides?: ProbeOverrides },
): Promise<SystemAvailabilitySnapshot> {
  const isTestEnv = Boolean(process.env.VITEST || process.env.NODE_ENV === "test");
  const sendAlerts = opts?.sendAlerts ?? !isTestEnv;
  const httpProbe = opts?.overrides?.httpProbe ?? probeHttpHealth;
  const tcpProbe = opts?.overrides?.tcpProbe ?? probeTcpPort;
  const notify = opts?.overrides?.notify ?? sendAvailabilityAlertToAdmins;
  const nowMs = opts?.overrides?.nowMs ? opts.overrides.nowMs() : Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const tasks: Array<{
    id: string;
    name: string;
    category: AvailabilityCheckCategory;
    target: string;
    alertable: boolean;
    run: () => Promise<ProbeResult>;
  }> = [];

  const publicUrl = resolvePublicHealthUrl();
  if (publicUrl) {
    tasks.push({
      id: "public_panel_https",
      name: "Панель и WebApp",
      category: "public_panel",
      target: publicUrl,
      alertable: true,
      run: () => httpProbe(publicUrl),
    });
  }

  const vaultSettings = getConfigVaultSettings();
  if (vaultSettings.cascade?.enabled) {
    const target = resolveCascadeBridgeTarget(vaultSettings.cascade);
    if (target?.host) {
      const socks = resolveKazanSocksProxy();
      const bridgeTcp =
        !opts?.overrides?.tcpProbe && socks
          ? (h: string, p: number) => probeTcpViaSocks5(h, p, socks)
          : tcpProbe;
      const vpnPort =
        vaultSettings.cascade.auto_entry_enabled !== false
          ? vaultSettings.cascade.auto_port || 8442
          : vaultSettings.cascade.main_port || 8443;
      tasks.push({
        id: "cascade_bridge_vpn",
        name: "РУ-мост (VPN)",
        category: "cascade_bridge",
        target: `${target.host}:${vpnPort}`,
        alertable: true,
        run: () => probeTcpWithRetry(bridgeTcp, target.host, vpnPort),
      });
      tasks.push({
        id: "cascade_bridge_ssh",
        name: "РУ-мост (SSH)",
        category: "cascade_bridge",
        target: `${target.host}:${target.sshConfig.port}`,
        alertable: false,
        run: () => probeTcpWithRetry(bridgeTcp, target.host, target.sshConfig.port),
      });
    }
  }

  for (const srv of listDeployedServers()) {
    const host = String(srv.host ?? "").trim();
    if (!host) continue;
    const port = Number(srv.sub_port) > 0 ? Number(srv.sub_port) : Number(srv.vless_port) > 0 ? Number(srv.vless_port) : 443;
    tasks.push({
      id: `vpn_server_${srv.id}`,
      name: `Сервер: ${srv.name || host}`,
      category: "vpn_server",
      target: `${host}:${port}`,
      alertable: true,
      run: () => probeTcpWithRetry(tcpProbe, host, port),
    });
  }

  // Локальная проверка фоновых воркеров и памяти Node/OS
  tasks.push({
    id: "system_workers_and_memory",
    name: "Воркеры и память",
    category: "system",
    target: "local",
    alertable: true,
    run: async () => {
      const failingWorkers = workerRegistry
        .getAll()
        .filter((w) => w.id !== "systemAvailability" && w.consecutiveFailures >= 3);
      const totalMem = os.totalmem();
      const availMem = getAvailableMemoryBytes();
      const availPct = totalMem > 0 ? (availMem / totalMem) * 100 : 100;
      const issues: string[] = [];
      if (failingWorkers.length > 0) {
        issues.push(`сбой воркеров: ${failingWorkers.map((w) => w.name).join(", ")}`);
      }
      if (availPct < 5 && availMem < 64 * 1024 * 1024) {
        issues.push(`критически мало RAM (${Math.round(availMem / (1024 * 1024))} МБ доступно)`);
      }
      if (issues.length > 0) {
        return { ok: false, latencyMs: null, error: issues.join("; ") };
      }
      return { ok: true, latencyMs: null };
    },
  });

  const results = await Promise.all(
    tasks.map(async (t) => {
      const res = await t.run().catch((e) => ({
        ok: false,
        latencyMs: null,
        error: e instanceof Error ? e.message : String(e),
      }));
      return { task: t, res };
    }),
  );

  const checks: AvailabilityCheckItem[] = [];
  const activeIds = new Set<string>();

  for (const { task, res } of results) {
    activeIds.add(task.id);
    const prev: TrackedState = stateByCheckId.get(task.id) ?? {
      consecutiveFailures: 0,
      consecutiveSuccesses: 0,
      lastOkAt: null,
      downSince: null,
      alertedDown: false,
      lastAlertAtMs: 0,
    };

    let status: AvailabilityCheckStatus = "ok";
    if (res.ok) {
      prev.consecutiveFailures = 0;
      prev.consecutiveSuccesses += 1;
      prev.lastOkAt = nowIso;
      if (prev.alertedDown && prev.consecutiveSuccesses >= RECOVERY_THRESHOLD) {
        const downMs = prev.downSince ? Math.max(0, nowMs - Date.parse(prev.downSince)) : 0;
        const durationText = downMs > 0 ? ` (простой: ${formatDurationRu(downMs)})` : "";
        let alertSent = false;
        if (sendAlerts && task.alertable) {
          alertSent = await notify(
            `🟢 <b>Восстановлено: ${escHtml(task.name)}</b>\n` +
              `Узел снова доступен${escHtml(durationText)}.\n` +
              (res.latencyMs != null ? `Отклик: <code>${res.latencyMs} мс</code>` : ""),
          );
        }
        pushEvent({
          id: `${nowMs}-${task.id}-ok`,
          at: nowIso,
          checkId: task.id,
          checkName: task.name,
          kind: "recovered",
          detail: `Восстановлено${durationText}`,
          alertSent,
        });
        prev.downSince = null;
        prev.alertedDown = false;
        prev.lastAlertAtMs = 0;
      } else if (!prev.alertedDown) {
        prev.downSince = null;
      }
      status = "ok";
    } else {
      prev.consecutiveSuccesses = 0;
      prev.consecutiveFailures += 1;
      if (!prev.downSince) prev.downSince = nowIso;
      status = prev.consecutiveFailures >= FAILURE_THRESHOLD ? "down" : "degraded";
      const errText = res.error || "Недоступно";

      const shouldAlert =
        task.alertable &&
        status === "down" &&
        (!prev.alertedDown || nowMs - prev.lastAlertAtMs >= ALERT_COOLDOWN_MS);
      if (shouldAlert) {
        const isReminder = prev.alertedDown;
        let alertSent = false;
        if (sendAlerts) {
          const header = isReminder
            ? `🟠 <b>Повторный алерт: ${escHtml(task.name)}</b>`
            : `🔴 <b>Алерт доступности: ${escHtml(task.name)}</b>`;
          alertSent = await notify(
            `${header}\n` +
              `Причина: <code>${escHtml(errText)}</code>\n` +
              `Подряд ошибок: <b>${prev.consecutiveFailures}</b>`,
          );
        }
        prev.alertedDown = true;
        prev.lastAlertAtMs = nowMs;
        pushEvent({
          id: `${nowMs}-${task.id}-down`,
          at: nowIso,
          checkId: task.id,
          checkName: task.name,
          kind: "down",
          detail: errText,
          alertSent,
        });
      }
    }

    stateByCheckId.set(task.id, prev);
    checks.push({
      id: task.id,
      name: task.name,
      category: task.category,
      target: task.target,
      status,
      latencyMs: res.latencyMs,
      error: res.ok ? null : (res.error ?? "Недоступно"),
      consecutiveFailures: prev.consecutiveFailures,
      lastCheckedAt: nowIso,
      lastOkAt: prev.lastOkAt,
      downSince: prev.downSince,
    });
  }

  for (const key of stateByCheckId.keys()) {
    if (!activeIds.has(key)) stateByCheckId.delete(key);
  }

  const overall: AvailabilityCheckStatus = checks.some((c) => c.status === "down")
    ? "down"
    : checks.some((c) => c.status === "degraded")
      ? "degraded"
      : "ok";

  const adminIds = getTelegramAdminIds();
  lastSnapshot = {
    overall,
    checkedAt: nowIso,
    intervalSec: Math.round(CHECK_INTERVAL_MS / 1000),
    alertsConfigured: Boolean(getTelegramBotToken()) && adminIds.length > 0,
    adminRecipientsCount: adminIds.length,
    checks,
    recentEvents: [...recentEvents],
  };
  return lastSnapshot;
}

export function getSystemAvailabilitySnapshot(): SystemAvailabilitySnapshot {
  const adminIds = getTelegramAdminIds();
  return {
    ...lastSnapshot,
    alertsConfigured: Boolean(getTelegramBotToken()) && adminIds.length > 0,
    adminRecipientsCount: adminIds.length,
    recentEvents: [...recentEvents],
  };
}

export async function triggerManualAvailabilityCheck(): Promise<SystemAvailabilitySnapshot> {
  if (!checkInFlight) {
    checkInFlight = runSystemAvailabilityCheckOnce().finally(() => {
      checkInFlight = null;
    });
  }
  return checkInFlight;
}

export async function sendTestAvailabilityAlert(): Promise<{ ok: boolean; recipients: number; error?: string }> {
  if (!getTelegramBotToken()) {
    return { ok: false, recipients: 0, error: "Токен Telegram-бота не настроен." };
  }
  const ids = getTelegramAdminIds();
  if (ids.length === 0) {
    return { ok: false, recipients: 0, error: "Не указаны Telegram ID администраторов." };
  }
  const snap = getSystemAvailabilitySnapshot();
  const statusLabel =
    snap.overall === "ok"
      ? "🟢 Все сервисы доступны"
      : snap.overall === "degraded"
        ? "🟡 Есть предупреждения"
        : "🔴 Есть недоступные сервисы";
  const sent = await sendAvailabilityAlertToAdmins(
    `🔔 <b>Тестовый алерт мониторинга ${escHtml(publicBrandName("VPN"))}</b>\n` +
      `Статус системы: ${statusLabel}\n` +
      `Проверено узлов: <b>${snap.checks.length}</b>`,
  );
  return sent
    ? { ok: true, recipients: ids.length }
    : { ok: false, recipients: ids.length, error: "Не удалось доставить сообщение в Telegram." };
}

export function resetSystemAvailabilityMonitorForTests(): void {
  stateByCheckId.clear();
  recentEvents.length = 0;
  lastSnapshot = {
    overall: "ok",
    checkedAt: null,
    intervalSec: Math.round(CHECK_INTERVAL_MS / 1000),
    alertsConfigured: false,
    adminRecipientsCount: 0,
    checks: [],
    recentEvents: [],
  };
}

export function startSystemAvailabilityMonitorLoop(): void {
  if (loopTimer) return;
  const tick = async () => {
    if (checkInFlight) return;
    await workerRegistry.wrapTick("systemAvailability", async () => {
      checkInFlight = runSystemAvailabilityCheckOnce({ sendAlerts: true }).finally(() => {
        checkInFlight = null;
      });
      await checkInFlight;
    });
  };
  // Первый прогон через 15 секунд после старта, затем каждые 60 секунд
  setTimeout(() => {
    void tick().catch(() => undefined);
  }, 15_000).unref();
  loopTimer = setInterval(() => {
    void tick().catch(() => undefined);
  }, CHECK_INTERVAL_MS);
  loopTimer.unref();
}
