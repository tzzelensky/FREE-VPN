import { getConfigVaultSettings } from "../configVaultDb.js";
import { syncCascadeToBridgeServer } from "../configVaultCascade.js";
import { activateCascadeServer, listCascadeServers } from "./cascadeServers.js";
import type { CascadeServerProfile } from "../configVaultTypes.js";
import { recordSystemLog } from "../systemLogsStore.js";
import { getTelegramAdminIds, getTelegramBotToken } from "../telegram/env.js";
import { sendTelegramHtmlKeep } from "../telegram/api.js";
import { escHtml } from "../telegram/format.js";
import net from "node:net";

export const CASCADE_FAILOVER_THRESHOLD = 3;
export const CASCADE_FAILOVER_COOLDOWN_MS = 60 * 60 * 1000;

let consecutiveBridgeFailures = 0;
let lastFailoverAt = 0;

export function resetCascadeFailoverStateForTest(): void {
  consecutiveBridgeFailures = 0;
  lastFailoverAt = 0;
}

export function getCascadeFailoverState() {
  return {
    consecutiveFailures: consecutiveBridgeFailures,
    lastFailoverAt: lastFailoverAt > 0 ? new Date(lastFailoverAt).toISOString() : null,
  };
}

function defaultTcpProbe(host: string, port: number, timeoutMs = 4000): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const done = (ok: boolean) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(ok);
    };
    socket.setTimeout(timeoutMs);
    socket.once("connect", () => done(true));
    socket.once("timeout", () => done(false));
    socket.once("error", () => done(false));
    socket.connect(port, host);
  });
}

async function notifyAdminsHtml(html: string): Promise<void> {
  if (!getTelegramBotToken()) return;
  for (const chatId of getTelegramAdminIds()) {
    await sendTelegramHtmlKeep(chatId, html).catch(() => undefined);
  }
}

export type CascadeFailoverResult = {
  action:
    | "disabled"
    | "single_server"
    | "healthy"
    | "waiting_threshold"
    | "cooldown"
    | "no_healthy_backup"
    | "switched"
    | "rollback_failed_sync";
  consecutiveFailures: number;
  switchedFromId?: number | null;
  switchedToId?: number | null;
  error?: string;
};

/**
 * Авто-переключение активного РУ-моста на резервный после 3 последовательных сбоев.
 * Требует ≥ 2 сохранённых мостов в cascade_servers и включённого флага cascade_auto_failover_enabled.
 * Имеет cooldown 1 час (защита от «дребезга») и откат при неудачном sync.
 */
export async function runCascadeFailoverTick(opts?: {
  nowMs?: number;
  enabledOverride?: boolean;
  serversOverride?: { servers: CascadeServerProfile[]; active_id: number | null };
  probeFn?: (host: string, port: number) => Promise<boolean>;
  activateFn?: (id: number) => { previous_id: number | null };
  syncFn?: () => Promise<{ ok: boolean; error?: string | null }>;
  notifyFn?: (html: string) => Promise<void>;
  sendAlerts?: boolean;
}): Promise<CascadeFailoverResult> {
  const nowMs = opts?.nowMs ?? Date.now();
  const settings = getConfigVaultSettings();
  const enabled = opts?.enabledOverride ?? Boolean(settings.cascade?.enabled && settings.cascade_auto_failover_enabled);
  if (!enabled) {
    return { action: "disabled", consecutiveFailures: consecutiveBridgeFailures };
  }

  const { servers, active_id } = opts?.serversOverride ?? listCascadeServers();
  if (servers.length < 2) {
    return { action: "single_server", consecutiveFailures: consecutiveBridgeFailures };
  }

  const active = servers.find((s) => s.id === active_id) ?? servers[0]!;
  const probe = opts?.probeFn ?? defaultTcpProbe;
  const activePort = active.auto_port || active.main_port || 8442;
  const activeHost = String(active.host ?? "").trim();

  const isHealthy = activeHost ? await probe(activeHost, activePort) : false;
  if (isHealthy) {
    consecutiveBridgeFailures = 0;
    return { action: "healthy", consecutiveFailures: 0 };
  }

  consecutiveBridgeFailures += 1;
  if (consecutiveBridgeFailures < CASCADE_FAILOVER_THRESHOLD) {
    return { action: "waiting_threshold", consecutiveFailures: consecutiveBridgeFailures };
  }

  if (lastFailoverAt > 0 && nowMs - lastFailoverAt < CASCADE_FAILOVER_COOLDOWN_MS) {
    return { action: "cooldown", consecutiveFailures: consecutiveBridgeFailures };
  }

  const isTestEnv = Boolean(process.env.VITEST || process.env.NODE_ENV === "test");
  const notify = opts?.notifyFn ?? ((opts?.sendAlerts ?? !isTestEnv) ? notifyAdminsHtml : async () => {});
  const activate = opts?.activateFn ?? activateCascadeServer;
  const sync = opts?.syncFn ?? (() => syncCascadeToBridgeServer({ force: true }));

  const backups = servers.filter((s) => s.id !== active.id && String(s.host ?? "").trim());
  let chosen: CascadeServerProfile | null = null;
  for (const b of backups) {
    const port = b.auto_port || b.main_port || 8442;
    if (await probe(String(b.host).trim(), port)) {
      chosen = b;
      break;
    }
  }

  if (!chosen) {
    recordSystemLog({
      level: "error",
      category: "vault",
      source: "worker",
      action: "cascade_failover_no_backup",
      message: `Активный РУ-мост «${active.name}» недоступен (${consecutiveBridgeFailures} подряд), но резервные мосты тоже не отвечают`,
      meta: { active_id: active.id, checked_backups: backups.map((b) => b.id) },
    });
    return { action: "no_healthy_backup", consecutiveFailures: consecutiveBridgeFailures };
  }

  const { previous_id } = activate(chosen.id);
  let syncRes: { ok: boolean; error?: string | null };
  try {
    syncRes = await sync();
  } catch (e) {
    syncRes = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  if (!syncRes.ok) {
    // Откатываемся на прежний мост и ставим cooldown, чтобы не дёргать сломанный резерв каждую минуту
    if (previous_id != null) {
      activate(previous_id);
    }
    lastFailoverAt = nowMs;
    consecutiveBridgeFailures = 0;
    recordSystemLog({
      level: "error",
      category: "vault",
      source: "worker",
      action: "cascade_failover_rollback",
      message: `Не удалось синхронизировать резервный РУ-мост «${chosen.name}», выполнен откат на #${previous_id ?? "?"}`,
      meta: { from_id: previous_id, to_id: chosen.id, error: syncRes.error ?? null },
    });
    await notify(
      `🚨 <b>Авто-переключение каскада: откат</b>\n` +
        `Попытка перейти с <b>${escHtml(active.name)}</b> на <b>${escHtml(chosen.name)}</b> завершилась ошибкой синка:\n` +
        `<code>${escHtml(String(syncRes.error ?? "unknown").slice(0, 200))}</code>\n` +
        `Повторная попытка — не раньше чем через 1 час.`,
    );
    return {
      action: "rollback_failed_sync",
      consecutiveFailures: 0,
      switchedFromId: previous_id,
      switchedToId: chosen.id,
      error: syncRes.error ?? "sync_failed",
    };
  }

  lastFailoverAt = nowMs;
  consecutiveBridgeFailures = 0;
  recordSystemLog({
    level: "warn",
    category: "vault",
    source: "worker",
    action: "cascade_failover_switched",
    message: `Выполнено авто-переключение РУ-моста: «${active.name}» → «${chosen.name}»`,
    meta: { from_id: previous_id, to_id: chosen.id },
  });
  await notify(
    `🔄 <b>Каскад переключён на резервный РУ-мост</b>\n\n` +
      `Было: <b>${escHtml(active.name)}</b>\n` +
      `Стало: <b>${escHtml(chosen.name)}</b> (<code>${escHtml(chosen.host)}</code>)\n` +
      `Cooldown: 1 час.`,
  );
  return {
    action: "switched",
    consecutiveFailures: 0,
    switchedFromId: previous_id,
    switchedToId: chosen.id,
  };
}
