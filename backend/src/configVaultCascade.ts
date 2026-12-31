import crypto from "node:crypto";
import {
  effectiveVaultKeyLatency,
  getConfigVaultSettings,
  isAiKey,
  listConfigVaultKeys,
  saveConfigVaultSettings,
} from "./configVaultDb.js";
import {
  DEFAULT_CASCADE_MAX_TRIALS,
  type ConfigVaultCascadeConfig,
  type ConfigVaultSettings,
  type VlessKeyRow,
} from "./configVaultTypes.js";
import { parseProxyUri } from "./configVaultUri.js";
import {
  listUsers,
  userAllowedOnServers,
  type UserRow,
} from "./db.js";
import { isDeviceLimitActiveForUser } from "./deviceLimitEffective.js";
import {
  installXrayIfMissing,
  shellQuote,
  sshExecOn,
  sshSftpWriteOn,
  type SshConfig,
  type SshLog,
} from "./ssh.js";
import { buildCascadeSshOptions, withCascadeSshRetry } from "./vault/cascadeSsh.js";
import {
  buildCascadeOnlineFallbackCommand,
  listOnlineIpsForUserOnCascadeBridge,
  parseCascadeStatsOutput,
  pullTrafficFromCascadeBridge,
  type CascadeStatsSnapshot,
} from "./vault/cascadeStatsPull.js";
import { parseHostKeyUnconfirmedError } from "./sshHostKey.js";
import { userDeviceTotalLimit } from "./userDeviceSlots.js";

import {
  CASCADE_XRAY_CONFIG_PATH,
  CASCADE_XRAY_CONFIG_TMP_PATH,
  CASCADE_SYSTEMD_SERVICE,
  CASCADE_SYSTEMD_UNIT_PATH,
  CASCADE_VIRTUAL_SERVER_ID,
  CASCADE_OBSERVATORY_PROBE_URL,
  CASCADE_YOUTUBE_CDN_PROBE_URL,
  CASCADE_TELEGRAM_PROBE_URL,
  type CascadeEntryKind,
  type CascadePanelServerEntry,
  type CascadeTrialEntry,
  type CascadeSubscriptionEntry,
  type CascadePoolSelection,
  type CascadeBridgeTarget,
  selectCascadeTrialKeys,
  dedupeKeysByEndpoint,
  resolveCascadeBridgeTarget,
  isCascadeActiveForSubscriptions,
  shouldHideDirectVaultKeysForCascade,
  listCascadePanelServers,
  allocateTrialKeyPorts,
  formatCascadeTrialLabel,
  parseExtraObject,
} from "./vault/cascadeCommon.js";

export {
  CASCADE_XRAY_CONFIG_PATH,
  CASCADE_XRAY_CONFIG_TMP_PATH,
  CASCADE_SYSTEMD_SERVICE,
  CASCADE_SYSTEMD_UNIT_PATH,
  CASCADE_VIRTUAL_SERVER_ID,
  CASCADE_OBSERVATORY_PROBE_URL,
  CASCADE_YOUTUBE_CDN_PROBE_URL,
  CASCADE_TELEGRAM_PROBE_URL,
  type CascadeEntryKind,
  type CascadePanelServerEntry,
  type CascadeTrialEntry,
  type CascadeSubscriptionEntry,
  type CascadePoolSelection,
  type CascadeBridgeTarget,
  selectCascadeTrialKeys,
  dedupeKeysByEndpoint,
  resolveCascadeBridgeTarget,
  isCascadeActiveForSubscriptions,
  shouldHideDirectVaultKeysForCascade,
  listCascadePanelServers,
  allocateTrialKeyPorts,
  formatCascadeTrialLabel,
  parseExtraObject,
};

import {
  buildXrayOutboundFromParsedProxy,
  buildCascadeXrayServerConfig,
  buildCascadeSystemdUnit,
  parseX25519KeyPair,
} from "./vault/cascadeXrayBuilder.js";
import {
  buildCascadeEntriesForUser,
  buildCascadeVlessUri,
  buildCascadedPanelHy2EntryForUser,
  buildCascadedPanelVlessEntryForUser,
  countActiveCascadeEntries,
  listActiveCascadeKinds,
  listCascadeTrialEntries,
} from "./vault/cascadeUserEntries.js";
import {
  parseCascadeYtTgProbeLines,
  probeBridgeCandidatesYouTubeAndTelegram,
  probeBridgePanelServers,
  verifyLiveCascadeYouTubeAndTelegram,
  type CascadeYtTgProbeRow,
} from "./vault/cascadeBridgeProbes.js";

export {
  buildCascadeEntriesForUser,
  buildCascadeVlessUri,
  buildCascadedPanelHy2EntryForUser,
  buildCascadedPanelVlessEntryForUser,
  countActiveCascadeEntries,
  listActiveCascadeKinds,
  listCascadeTrialEntries,
  parseCascadeYtTgProbeLines,
  type CascadeYtTgProbeRow,
};

export {
  buildXrayOutboundFromParsedProxy,
  buildCascadeXrayServerConfig,
  buildCascadeSystemdUnit,
  parseX25519KeyPair,
  buildCascadeSshOptions,
  withCascadeSshRetry,
  buildCascadeOnlineFallbackCommand,
  listOnlineIpsForUserOnCascadeBridge,
  parseCascadeStatsOutput,
  pullTrafficFromCascadeBridge,
  type CascadeStatsSnapshot,
};

export type CascadeLiveSyncState = {
  in_progress: boolean;
  started_at: string | null;
  stage: string;
  step: number;
  total_steps: number;
  logs: string[];
};

const liveSyncState: CascadeLiveSyncState = {
  in_progress: false,
  started_at: null,
  stage: "",
  step: 0,
  total_steps: 5,
  logs: [],
};

export function getCascadeLiveSyncState(): CascadeLiveSyncState {
  return {
    ...liveSyncState,
    logs: [...liveSyncState.logs],
  };
}

function updateLiveSync(step: number, stage: string): void {
  liveSyncState.step = step;
  liveSyncState.stage = stage;
}

export type CascadeSyncResult = {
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
};

let cascadeSyncQueue: Promise<void> = Promise.resolve();
let lastSyncedCascadeSignature = "";
let lastSyncedCascadeInfraSignature = "";
let lastAutoCascadeSyncAt = 0;
export const AUTO_CASCADE_SYNC_COOLDOWN_MS = 45 * 60_000;
export const AUTO_CASCADE_EMERGENCY_COOLDOWN_MS = 5 * 60_000;
export const AUTO_CASCADE_INFRA_COOLDOWN_MS = 2 * 60_000;

/** Вычисляет сигнатуру инфраструктуры и пользователей (без триальных ключей). */
export function computeCascadeInfraSignature(
  settings: ConfigVaultSettings = getConfigVaultSettings(),
  users: UserRow[] = listUsers(),
): string {
  const c = settings.cascade;
  const panelServers = listCascadePanelServers(c);
  const activeUuids = users
    .filter((u) => userAllowedOnServers(u) && Boolean(u.vless_uuid?.trim()))
    .map((u) => `${u.vless_uuid.trim()}:${isDeviceLimitActiveForUser(u) ? userDeviceTotalLimit(u) : 0}`)
    .sort()
    .join(",");
  const target = resolveCascadeBridgeTarget(c);
  return JSON.stringify({
    host: target?.host ?? "",
    auto_port: c.auto_port ?? 8442,
    main_port: c.main_port,
    ai_port: c.ai_port,
    api_port: c.api_port,
    sni: c.sni,
    pbk: c.reality_public_key,
    sid: c.reality_short_id,
    auto: c.auto_entry_enabled !== false,
    ai: c.ai_entry_enabled,
    panel: c.cascade_panel_servers !== false,
    panelServers: panelServers.map((p) => `${p.server.id}:${p.port}:${p.hy2Port ?? 0}:${p.server.host}`).sort(),
    mem: c.memory_limit_mb,
    users: activeUuids,
  });
}

/** Решает, нужно ли запускать фоновую синхронизацию каскада (чтобы не рвать активные сессии каждые 5–15 минут). */
export function shouldAutoSyncCascade(opts: {
  settings: ConfigVaultSettings;
  keys: VlessKeyRow[];
  users: UserRow[];
  nowMs?: number;
  lastAutoSyncAtMs?: number;
  lastInfraSig?: string;
  lastFullSig?: string;
}): { shouldSync: boolean; reason: string } {
  const now = opts.nowMs ?? Date.now();
  const c = opts.settings.cascade;
  const persistedLastAt =
    c.last_sync_status === "ok" && c.last_synced_at ? Date.parse(c.last_synced_at) : 0;
  const effectiveLastAt =
    opts.lastAutoSyncAtMs && opts.lastAutoSyncAtMs > 0
      ? opts.lastAutoSyncAtMs
      : Number.isFinite(persistedLastAt) && persistedLastAt > 0
        ? persistedLastAt
        : 0;

  const fullSig = computeCascadeSyncSignature(opts.settings, opts.keys, opts.users);
  if (opts.lastFullSig && opts.lastFullSig === fullSig) {
    return { shouldSync: false, reason: "signature_unchanged" };
  }

  const infraSig = computeCascadeInfraSignature(opts.settings, opts.users);
  const infraChanged = Boolean(opts.lastInfraSig && opts.lastInfraSig !== infraSig);
  const elapsed = effectiveLastAt > 0 ? Math.max(0, now - effectiveLastAt) : Number.POSITIVE_INFINITY;

  if (infraChanged) {
    if (elapsed < AUTO_CASCADE_INFRA_COOLDOWN_MS) {
      return { shouldSync: false, reason: "infra_cooldown" };
    }
    return { shouldSync: true, reason: "infra_or_users_changed" };
  }

  // Проверяем здоровье уже работающего на мосту пула триалов:
  // если >= 50% (и минимум 4 ключа) всё ещё available — не рвём соединения ради мелкой перестановки.
  const syncedTrials = Array.isArray(c.last_synced_trial_keys) ? c.last_synced_trial_keys : [];
  if (syncedTrials.length > 0) {
    const byId = new Map(opts.keys.map((k) => [k.id, k]));
    let aliveCount = 0;
    for (const st of syncedTrials) {
      const k = byId.get(st.id);
      if (k && k.active && k.last_check_status === "available") {
        aliveCount += 1;
      }
    }
    const minAlive = Math.min(3, syncedTrials.length);
    const poolHealthy = aliveCount >= minAlive && aliveCount / syncedTrials.length >= 0.3;
    if (!poolHealthy) {
      if (elapsed < AUTO_CASCADE_EMERGENCY_COOLDOWN_MS) {
        return { shouldSync: false, reason: "emergency_cooldown" };
      }
      return { shouldSync: true, reason: "deployed_pool_degraded" };
    }
  }

  if (elapsed < AUTO_CASCADE_SYNC_COOLDOWN_MS) {
    return { shouldSync: false, reason: "pool_healthy_cooldown" };
  }
  return { shouldSync: true, reason: "periodic_refresh" };
}

/** Вычисляет сигнатуру текущего состояния каскада (пул + серверы панели + пользователи + настройки), чтобы пропускать лишние рестарты. */
export function computeCascadeSyncSignature(
  settings: ConfigVaultSettings = getConfigVaultSettings(),
  keys: VlessKeyRow[] = listConfigVaultKeys(),
  users: UserRow[] = listUsers(),
): string {
  const c = settings.cascade;
  const pool = selectCascadeTrialKeys(keys, settings);
  const panelServers = listCascadePanelServers(c);
  const activeUuids = users
    .filter((u) => userAllowedOnServers(u) && Boolean(u.vless_uuid?.trim()))
    .map((u) => `${u.vless_uuid.trim()}:${isDeviceLimitActiveForUser(u) ? userDeviceTotalLimit(u) : 0}`)
    .sort()
    .join(",");
  const target = resolveCascadeBridgeTarget(c);
  return JSON.stringify({
    host: target?.host ?? "",
    auto_port: c.auto_port ?? 8442,
    main_port: c.main_port,
    ai_port: c.ai_port,
    api_port: c.api_port,
    sni: c.sni,
    pbk: c.reality_public_key,
    sid: c.reality_short_id,
    auto: c.auto_entry_enabled !== false,
    ai: c.ai_entry_enabled,
    panel: c.cascade_panel_servers !== false,
    panelServers: panelServers.map((p) => `${p.server.id}:${p.port}:${p.hy2Port ?? 0}:${p.server.host}`).sort(),
    mem: c.memory_limit_mb,
    mainIds: pool.mainKeys
      .map((k) => {
        const uriHash = crypto.createHash("sha256").update(k.raw_uri.trim()).digest("hex").slice(0, 16);
        return `${k.id}:${uriHash}`;
      })
      .sort(),
    aiIds: pool.aiKeys.map((k) => k.id).sort((a, b) => a - b),
    users: activeUuids,
  });
}

export function buildCascadeBackupAndPromoteCmd(
  configPath = CASCADE_XRAY_CONFIG_PATH,
  tmpPath = CASCADE_XRAY_CONFIG_TMP_PATH,
): string {
  const bakPath = `${configPath}.bak`;
  const promotePath = `${configPath}.promote`;
  return [
    "set -e",
    `/usr/local/bin/xray run -test -config ${tmpPath}`,
    `([ -f ${configPath} ] && cp -a ${configPath} ${bakPath} || true)`,
    `cp -a ${tmpPath} ${promotePath}`,
    `chmod 600 ${promotePath}`,
    `mv -f ${promotePath} ${configPath}`,
  ].join(" && ");
}

export function buildCascadeBbrCmd(): string {
  return "(printf 'net.core.default_qdisc=fq\\nnet.ipv4.tcp_congestion_control=bbr\\nnet.ipv4.tcp_tw_reuse=1\\nnet.ipv4.tcp_slow_start_after_idle=0\\nnet.ipv4.tcp_mtu_probing=1\\nnet.ipv4.tcp_fastopen=3\\nnet.core.somaxconn=4096\\nnet.core.rmem_max=4194304\\nnet.core.wmem_max=4194304\\nnet.ipv4.tcp_rmem=4096 87380 4194304\\nnet.ipv4.tcp_wmem=4096 65536 4194304\\n' > /etc/sysctl.d/99-vpnpanel-cascade.conf && sysctl -p /etc/sysctl.d/99-vpnpanel-cascade.conf >/dev/null 2>&1 || true) && (grep -q '^precedence ::ffff:0:0/96  100' /etc/gai.conf 2>/dev/null || echo 'precedence ::ffff:0:0/96  100' >> /etc/gai.conf)";
}

export type CascadeInboundClientDiff = {
  tag: string;
  removedEmails: string[];
  addedClients: Record<string, unknown>[];
};

function stripInboundClients(ib: Record<string, unknown>): Record<string, unknown> {
  const settings =
    ib.settings && typeof ib.settings === "object" && !Array.isArray(ib.settings)
      ? { ...(ib.settings as Record<string, unknown>) }
      : undefined;
  if (settings && "clients" in settings) {
    delete settings.clients;
  }
  return { ...ib, ...(settings !== undefined ? { settings } : {}) };
}

/**
 * Возвращает diff клиентов по VLESS inbound, если изменились ТОЛЬКО `inbounds[].settings.clients`.
 * Если изменилось что-то ещё (порты, reality, outbounds, routing, observatory, policy, dns) — возвращает null.
 */
export function extractCascadeVlessClientDiff(
  prevCfg: Record<string, unknown>,
  nextCfg: Record<string, unknown>,
): CascadeInboundClientDiff[] | null {
  if (
    JSON.stringify(prevCfg.outbounds) !== JSON.stringify(nextCfg.outbounds) ||
    JSON.stringify(prevCfg.routing) !== JSON.stringify(nextCfg.routing) ||
    JSON.stringify(prevCfg.observatory) !== JSON.stringify(nextCfg.observatory) ||
    JSON.stringify(prevCfg.policy) !== JSON.stringify(nextCfg.policy) ||
    JSON.stringify(prevCfg.dns) !== JSON.stringify(nextCfg.dns)
  ) {
    return null;
  }
  if (!Array.isArray(prevCfg.inbounds) || !Array.isArray(nextCfg.inbounds)) return null;
  if (prevCfg.inbounds.length !== nextCfg.inbounds.length) return null;

  const diffs: CascadeInboundClientDiff[] = [];
  for (let i = 0; i < prevCfg.inbounds.length; i += 1) {
    const prevIb = prevCfg.inbounds[i] as Record<string, unknown>;
    const nextIb = nextCfg.inbounds[i] as Record<string, unknown>;
    if (!prevIb || !nextIb || typeof prevIb !== "object" || typeof nextIb !== "object") return null;
    if (JSON.stringify(stripInboundClients(prevIb)) !== JSON.stringify(stripInboundClients(nextIb))) {
      return null;
    }
    const proto = String(nextIb.protocol ?? "").toLowerCase();
    const prevSettings = prevIb.settings as Record<string, unknown> | undefined;
    const nextSettings = nextIb.settings as Record<string, unknown> | undefined;
    const prevClients = Array.isArray(prevSettings?.clients)
      ? (prevSettings!.clients as Record<string, unknown>[])
      : [];
    const nextClients = Array.isArray(nextSettings?.clients)
      ? (nextSettings!.clients as Record<string, unknown>[])
      : [];
    if (JSON.stringify(prevClients) === JSON.stringify(nextClients)) continue;
    if (proto !== "vless") return null;
    const tag = String(nextIb.tag ?? "").trim();
    if (!tag) return null;

    const clientKey = (c: Record<string, unknown>) =>
      String(c.email ?? c.id ?? "").trim().toLowerCase();
    const prevMap = new Map<string, Record<string, unknown>>();
    for (const c of prevClients) {
      const k = clientKey(c);
      if (k) prevMap.set(k, c);
    }
    const nextMap = new Map<string, Record<string, unknown>>();
    for (const c of nextClients) {
      const k = clientKey(c);
      if (k) nextMap.set(k, c);
    }
    const removedEmails: string[] = [];
    const addedClients: Record<string, unknown>[] = [];
    for (const [k, oldC] of prevMap) {
      const newC = nextMap.get(k);
      if (!newC || JSON.stringify(oldC) !== JSON.stringify(newC)) {
        const em = String(oldC.email ?? oldC.id ?? "").trim();
        if (em) removedEmails.push(em);
      }
    }
    for (const [k, newC] of nextMap) {
      const oldC = prevMap.get(k);
      if (!oldC || JSON.stringify(oldC) !== JSON.stringify(newC)) {
        addedClients.push(newC);
      }
    }
    if (removedEmails.length > 0 || addedClients.length > 0) {
      diffs.push({ tag, removedEmails, addedClients });
    }
  }
  return diffs;
}

export async function syncCascadeToBridgeServer(opts?: {
  force?: boolean;
  log?: SshLog;
}): Promise<CascadeSyncResult> {
  const logs: string[] = [];
  const pushLog = (msg: string) => {
    logs.push(msg);
    if (liveSyncState.in_progress) {
      liveSyncState.logs.push(msg);
      if (liveSyncState.logs.length > 60) liveSyncState.logs.shift();
    }
    opts?.log?.(msg);
  };

  let result!: CascadeSyncResult;

  const job = async () => {
    liveSyncState.in_progress = true;
    liveSyncState.started_at = new Date().toISOString();
    liveSyncState.step = 1;
    liveSyncState.total_steps = 5;
    liveSyncState.stage = "Подготовка и проверка параметров…";
    liveSyncState.logs = [];
    try {
      await runJob();
    } finally {
      liveSyncState.in_progress = false;
    }
  };

  const runJob = async () => {
    const settings = getConfigVaultSettings();
    const cascade = settings.cascade;
    const target = resolveCascadeBridgeTarget(cascade);
    const keys = listConfigVaultKeys();
    const pool = selectCascadeTrialKeys(keys, settings);

    if (!target) {
      const error = "Не задан РУ-сервер-мост (выберите сервер панели или укажите IP/хост вручную).";
      saveConfigVaultSettings({
        cascade: {
          last_synced_at: new Date().toISOString(),
          last_sync_status: "fail",
          last_sync_error: error,
        },
      });
      result = {
        ok: false,
        error,
        outbounds_count: pool.mainKeys.length,
        ai_outbounds_count: pool.aiKeys.length,
        users_count: 0,
        pool_mode: pool.mode,
        selected_key_ids: pool.allSelectedIds,
        logs,
      };
      return;
    }

    const autoEnabled = cascade.auto_entry_enabled !== false;
    const autoPort = cascade.auto_port || 8442;
    const mainPort = cascade.main_port || 8443;
    const aiPort = cascade.ai_port || 8444;
    const apiPort = cascade.api_port || 10089;
    const portConflictError =
      cascade.ai_entry_enabled !== false && mainPort === aiPort
        ? `Конфликт портов каскада: порт основного входа (${mainPort}) совпадает с портом +AI (${aiPort}). Укажите разные порты.`
        : autoEnabled && (autoPort === mainPort || (cascade.ai_entry_enabled !== false && autoPort === aiPort) || autoPort === apiPort)
          ? `Конфликт портов каскада: порт KK-Auto (${autoPort}) совпадает с другим портом каскада. Укажите другой порт.`
          : apiPort === mainPort || (cascade.ai_entry_enabled !== false && apiPort === aiPort)
            ? `Конфликт портов каскада: локальный порт Stats API (${apiPort}) совпадает с портом VLESS-входа. Укажите другой API-порт.`
            : null;
    if (portConflictError) {
      saveConfigVaultSettings({
        cascade: {
          last_synced_at: new Date().toISOString(),
          last_sync_status: "fail",
          last_sync_error: portConflictError,
        },
      });
      result = {
        ok: false,
        error: portConflictError,
        host: target.host,
        main_port: mainPort,
        ai_port: aiPort,
        outbounds_count: pool.mainKeys.length,
        ai_outbounds_count: pool.aiKeys.length,
        users_count: 0,
        pool_mode: pool.mode,
        selected_key_ids: pool.allSelectedIds,
        logs,
      };
      return;
    }

    const users = listUsers();
    const sig = computeCascadeSyncSignature(settings, keys, users);
    if (!opts?.force && lastSyncedCascadeSignature && lastSyncedCascadeSignature === sig) {
      pushLog(`Каскад на ${target.host} уже актуален — пропуск перезапуска.`);
      result = {
        ok: true,
        host: target.host,
        main_port: cascade.main_port,
        ai_port: cascade.ai_port,
        outbounds_count: pool.mainKeys.length,
        ai_outbounds_count: pool.aiKeys.length,
        users_count: users.filter((u) => userAllowedOnServers(u)).length,
        pool_mode: pool.mode,
        selected_key_ids: pool.allSelectedIds,
        reality_public_key: cascade.reality_public_key,
        reality_short_id: cascade.reality_short_id,
        logs,
      };
      return;
    }

    try {
      updateLiveSync(1, `Подключение по SSH к РУ-мосту ${target.host}:${target.sshConfig.port}…`);
      pushLog(`Подключение к РУ-мосту ${target.host}:${target.sshConfig.port}…`);

      let nextPrivateKey = cascade.reality_private_key;
      let nextPublicKey = cascade.reality_public_key;
      let nextShortId = cascade.reality_short_id;

      // 1. Проверяем наличие Xray на мосте; при необходимости ставим.
      let checkXray: { stdout: string; stderr: string; code: number | null };
      try {
        checkXray = await withCascadeSshRetry(
          target.sshConfig,
          async (conn) => sshExecOn(conn, "test -x /usr/local/bin/xray && echo OK || echo MISSING"),
          pushLog,
        );
      } catch (sshErr) {
        const msg = sshErr instanceof Error ? sshErr.message : String(sshErr);
        const pendingFp = parseHostKeyUnconfirmedError(msg);
        if (pendingFp && target.source === "manual") {
          throw new Error(
            `SSH-ключ РУ-моста не подтверждён (SHA-256: ${pendingFp}). Укажите и подтвердите отпечаток в настройках каскада и повторите синхронизацию.`,
          );
        } else if (pendingFp && target.source === "server") {
          throw new Error(
            "SSH-ключ выбранного сервера ещё не подтверждён — подтвердите его в разделе «Серверы» и повторите синхронизацию.",
          );
        } else {
          throw sshErr;
        }
      }
      if (!checkXray.stdout.includes("OK")) {
        updateLiveSync(2, "Установка Xray-core на РУ-мост (может занять 15–30 сек)…");
        pushLog("Xray не найден на РУ-мосте, устанавливаем…");
        const { sshConfig: installCfg, callOptions: installOpts } = buildCascadeSshOptions(target.sshConfig);
        const inst = await installXrayIfMissing(installCfg, pushLog, installOpts);
        if (!inst.ok) {
          throw new Error(`Не удалось установить Xray на РУ-мосте: ${inst.detail}`);
        }
      } else {
        updateLiveSync(2, "Xray-core на РУ-мосте уже установлен");
      }

      if (!nextShortId) {
        nextShortId = crypto.randomBytes(4).toString("hex");
      }

      let built!: ReturnType<typeof buildCascadeXrayServerConfig>;
      let effectiveCascade!: ConfigVaultCascadeConfig;
      let effectiveMainKeys: VlessKeyRow[] = pool.mainKeys;
      let effectiveAiKeys: VlessKeyRow[] = pool.aiKeys;

      // 2-3. В одной SSH-сессии генерируем Reality-ключи, отбираем только ключи с рабочими YouTube+Telegram, деплоим и проверяем живые порты.
      await withCascadeSshRetry(
        target.sshConfig,
        async (conn) => {
          if (!nextPrivateKey || !nextPublicKey) {
            updateLiveSync(3, "Генерация Reality x25519 ключей…");
            pushLog("Генерация Reality x25519 ключей на РУ-мосте…");
            const kg = await sshExecOn(conn, "/usr/local/bin/xray x25519");
            const parsed = parseX25519KeyPair(`${kg.stdout}\n${kg.stderr}`);
            if (!parsed) {
              throw new Error(`Не удалось разобрать вывод xray x25519: ${kg.stdout || kg.stderr}`);
            }
            nextPrivateKey = parsed.privateKey;
            nextPublicKey = parsed.publicKey;
          }

          effectiveCascade = {
            ...cascade,
            reality_private_key: nextPrivateKey,
            reality_public_key: nextPublicKey,
            reality_short_id: nextShortId,
          };

          updateLiveSync(3, "Проверка YouTube и Telegram через кандидатов на РУ-мосте…");
          const maxTrials = Math.max(
            1,
            Math.min(50, Math.floor(Number(effectiveCascade.max_trials) || DEFAULT_CASCADE_MAX_TRIALS)),
          );
          const candidatePool =
            pool.mode === "auto"
              ? selectCascadeTrialKeys(keys, settings, Math.min(32, Math.max(maxTrials + 10, maxTrials)))
              : pool;
          let candidateKeys = candidatePool.mainKeys;
          if (pool.mode === "auto" && candidateKeys.length === 0) {
            const activeFallback = keys.filter(
              (k) => k.active && Boolean(k.raw_uri?.trim() && parseProxyUri(k.raw_uri.trim())),
            );
            if (activeFallback.length > 0) {
              pushLog(
                `В хранилище временно 0 доступных ключей — проверяем напрямую с РУ-моста ${Math.min(25, activeFallback.length)} активных конфигов…`,
              );
              candidateKeys = dedupeKeysByEndpoint(activeFallback, 25);
            }
          }
          const ytTgRes = await probeBridgeCandidatesYouTubeAndTelegram(
            conn,
            candidateKeys,
            maxTrials,
            pushLog,
          );
          const panelTargets = listCascadePanelServers(effectiveCascade);
          const fallbackPanelUser =
            users.find((u) => userAllowedOnServers(u) && Boolean(String(u.vless_uuid ?? "").trim())) ??
            users.find((u) => Boolean(String(u.vless_uuid ?? "").trim())) ??
            null;
          const panelProbe = await probeBridgePanelServers(conn, panelTargets, fallbackPanelUser, pushLog);
          const healthyPanelCount = panelTargets.filter(
            (p) => !panelProbe.unhealthyPanelServerIds.has(p.server.id),
          ).length;

          if (ytTgRes.testedCount > 0) {
            effectiveMainKeys = ytTgRes.verifiedKeys;
            effectiveAiKeys = effectiveMainKeys.filter(isAiKey);
          }

          if (effectiveMainKeys.length === 0 && healthyPanelCount === 0) {
            throw new Error(
              "На РУ-мосте не найдено ни одного рабочего апстрима с доступом к YouTube и Telegram (текущий конфиг Xray на мосте сохранён без перезаписи).",
            );
          }

          built = buildCascadeXrayServerConfig({
            cascade: effectiveCascade,
            mainKeys: effectiveMainKeys,
            aiKeys: effectiveAiKeys,
            users,
            panelServers: panelTargets,
            panelPortOverridesByServerId: panelProbe.panelPortOverridesByServerId,
            panelEndpointOverridesByServerId: panelProbe.panelEndpointOverridesByServerId,
            unhealthyPanelServerIds: panelProbe.unhealthyPanelServerIds,
            enableReserveTrialPorts: true,
            latenciesByKeyId: ytTgRes.latenciesByKeyId,
            probeUrl: CASCADE_OBSERVATORY_PROBE_URL,
          });

          updateLiveSync(4, "Загрузка конфигурации и systemd-сервиса на РУ-мост…");
          pushLog(
            `Деплой конфига каскада: ${built.mainOutboundsCount} триалов (AI: ${built.aiOutboundsCount}), серверов панели: ${built.panelOutboundsCount}, ${built.usersCount} пользователей, порты ${effectiveCascade.main_port}/${effectiveCascade.ai_port}…`,
          );

          const mk = await sshExecOn(conn, "mkdir -p /etc/vpnpanel-cascade-xray");
          if (mk.code !== 0) {
            throw new Error((mk.stderr || mk.stdout || `mkdir exit code ${mk.code}`).trim().slice(0, 600));
          }

          await sshSftpWriteOn(
            conn,
            CASCADE_XRAY_CONFIG_TMP_PATH,
            Buffer.from(JSON.stringify(built.config, null, 2), "utf8"),
          );
          await sshSftpWriteOn(
            conn,
            CASCADE_SYSTEMD_UNIT_PATH,
            Buffer.from(buildCascadeSystemdUnit(effectiveCascade.memory_limit_mb), "utf8"),
          );

          updateLiveSync(5, "Проверка xray -test, BBR, обновление и тест YouTube + Telegram…");
          const bbrCmd = buildCascadeBbrCmd();
          const bakPath = `${CASCADE_XRAY_CONFIG_PATH}.bak`;

          // Если это фоновая синхронизация и сервис уже активен, пробуем hot-reload:
          // - outbounds (ado новых до rmo старых, замена изменённых)
          // - пользователей VLESS (rmu/adu), когда изменились только клиенты
          let hotReloaded = false;
          if (!opts?.force) {
            try {
              const curCheck = await sshExecOn(
                conn,
                `systemctl is-active --quiet ${CASCADE_SYSTEMD_SERVICE} && test -f ${CASCADE_XRAY_CONFIG_PATH} && cat ${CASCADE_XRAY_CONFIG_PATH}`,
              );
              if (curCheck.code === 0 && curCheck.stdout.trim()) {
                const prevCfg = JSON.parse(curCheck.stdout) as Record<string, unknown>;
                const nextCfg = built.config;
                const sameExceptOutbounds =
                  JSON.stringify(prevCfg.inbounds) === JSON.stringify(nextCfg.inbounds) &&
                  JSON.stringify(prevCfg.routing) === JSON.stringify(nextCfg.routing) &&
                  JSON.stringify(prevCfg.observatory) === JSON.stringify(nextCfg.observatory) &&
                  JSON.stringify(prevCfg.policy) === JSON.stringify(nextCfg.policy) &&
                  JSON.stringify(prevCfg.dns) === JSON.stringify(nextCfg.dns);

                const applyOutboundsApi = async (
                  addedNew: Record<string, unknown>[],
                  modifiedObs: Record<string, unknown>[],
                  removedTags: string[],
                  apiAddr: string,
                ): Promise<boolean> => {
                  const addViaApi = async (obs: Record<string, unknown>[]): Promise<boolean> => {
                    if (obs.length === 0) return true;
                    const obB64 = Buffer.from(JSON.stringify({ outbounds: obs }), "utf8").toString("base64");
                    const addScript = [
                      "umask 077",
                      'OBTMP=$(mktemp /tmp/cascade-hot-outbounds-XXXXXX.json)',
                      'trap \'rm -f "$OBTMP"\' EXIT',
                      `printf %s ${shellQuote(obB64)} | base64 -d > "$OBTMP"`,
                      `/usr/local/bin/xray api ado --server=${shellQuote(apiAddr)} "$OBTMP"`,
                    ].join("; ");
                    const addRes = await sshExecOn(conn, `bash -lc ${shellQuote(addScript)}`);
                    return addRes.code === 0;
                  };
                  const rmViaApi = async (tags: string[]): Promise<boolean> => {
                    if (tags.length === 0) return true;
                    const rmCmd = `/usr/local/bin/xray api rmo --server=${shellQuote(apiAddr)} ${tags.map(shellQuote).join(" ")}`;
                    const rmRes = await sshExecOn(conn, rmCmd);
                    return rmRes.code === 0;
                  };
                  // 1. Сначала добавляем новые outbounds (ado до rmo, без окна недоступности)
                  if (!(await addViaApi(addedNew))) return false;
                  // 2. Изменённые теги заменяем (rmo -> ado)
                  for (const ob of modifiedObs) {
                    const tag = String(ob.tag ?? "");
                    if (!tag) continue;
                    if (!(await rmViaApi([tag]))) return false;
                    if (!(await addViaApi([ob]))) return false;
                  }
                  // 3. В конце удаляем устаревшие outbounds
                  if (!(await rmViaApi(removedTags))) return false;
                  return true;
                };

                if (sameExceptOutbounds && Array.isArray(prevCfg.outbounds) && Array.isArray(nextCfg.outbounds)) {
                  const prevMap = new Map<string, Record<string, unknown>>();
                  for (const o of prevCfg.outbounds as Record<string, unknown>[]) {
                    if (o?.tag) prevMap.set(String(o.tag), o);
                  }
                  const nextMap = new Map<string, Record<string, unknown>>();
                  for (const o of nextCfg.outbounds as Record<string, unknown>[]) {
                    if (o?.tag) nextMap.set(String(o.tag), o);
                  }
                  const removedTags: string[] = [];
                  const addedNew: Record<string, unknown>[] = [];
                  const modifiedObs: Record<string, unknown>[] = [];
                  for (const [tag] of prevMap) {
                    if (!nextMap.has(tag)) removedTags.push(tag);
                  }
                  for (const [tag, ob] of nextMap) {
                    const oldOb = prevMap.get(tag);
                    if (!oldOb) {
                      addedNew.push(ob);
                    } else if (JSON.stringify(oldOb) !== JSON.stringify(ob)) {
                      modifiedObs.push(ob);
                    }
                  }

                  const testRes = await sshExecOn(
                    conn,
                    buildCascadeBackupAndPromoteCmd(CASCADE_XRAY_CONFIG_PATH, CASCADE_XRAY_CONFIG_TMP_PATH),
                  );
                  if (testRes.code === 0) {
                    const apiAddr = `127.0.0.1:${apiPort}`;
                    const apiOk = await applyOutboundsApi(addedNew, modifiedObs, removedTags, apiAddr);
                    if (apiOk) {
                      await sshExecOn(conn, bbrCmd).catch(() => {});
                      await sshExecOn(conn, `rm -f ${CASCADE_XRAY_CONFIG_TMP_PATH}`).catch(() => {});
                      hotReloaded = true;
                      pushLog(
                        `Горячее обновление outbounds без перезапуска Xray (add:${addedNew.length}, mod:${modifiedObs.length}, rm:${removedTags.length}) — активные сессии сохранены.`,
                      );
                    } else {
                      await sshExecOn(
                        conn,
                        `[ -f ${bakPath} ] && cp -a ${bakPath} ${CASCADE_XRAY_CONFIG_PATH} && chmod 600 ${CASCADE_XRAY_CONFIG_PATH} || true`,
                      ).catch(() => {});
                    }
                  }
                } else {
                  const clientDiffs = extractCascadeVlessClientDiff(prevCfg, nextCfg);
                  if (clientDiffs && clientDiffs.length > 0) {
                    const testRes = await sshExecOn(
                      conn,
                      buildCascadeBackupAndPromoteCmd(CASCADE_XRAY_CONFIG_PATH, CASCADE_XRAY_CONFIG_TMP_PATH),
                    );
                    if (testRes.code === 0) {
                      const apiAddr = `127.0.0.1:${apiPort}`;
                      let apiOk = true;
                      let totalRm = 0;
                      let totalAdd = 0;
                      for (const diff of clientDiffs) {
                        if (diff.removedEmails.length > 0) {
                          const rmCmd = `/usr/local/bin/xray api rmu --server=${shellQuote(apiAddr)} -tag=${shellQuote(diff.tag)} ${diff.removedEmails.map(shellQuote).join(" ")}`;
                          const rmRes = await sshExecOn(conn, rmCmd);
                          if (rmRes.code !== 0) {
                            apiOk = false;
                            break;
                          }
                          totalRm += diff.removedEmails.length;
                        }
                        if (diff.addedClients.length > 0) {
                          const aduPayload = {
                            inbounds: [
                              {
                                tag: diff.tag,
                                protocol: "vless",
                                settings: {
                                  clients: diff.addedClients,
                                  decryption: "none",
                                },
                              },
                            ],
                          };
                          const aduB64 = Buffer.from(JSON.stringify(aduPayload), "utf8").toString("base64");
                          const aduScript = [
                            "umask 077",
                            'UTMP=$(mktemp /tmp/cascade-hot-users-XXXXXX.json)',
                            'trap \'rm -f "$UTMP"\' EXIT',
                            `printf %s ${shellQuote(aduB64)} | base64 -d > "$UTMP"`,
                            `/usr/local/bin/xray api adu --server=${shellQuote(apiAddr)} "$UTMP"`,
                          ].join("; ");
                          const addRes = await sshExecOn(conn, `bash -lc ${shellQuote(aduScript)}`);
                          if (addRes.code !== 0) {
                            apiOk = false;
                            break;
                          }
                          totalAdd += diff.addedClients.length;
                        }
                      }
                      if (apiOk) {
                        await sshExecOn(conn, bbrCmd).catch(() => {});
                        await sshExecOn(conn, `rm -f ${CASCADE_XRAY_CONFIG_TMP_PATH}`).catch(() => {});
                        hotReloaded = true;
                        pushLog(
                          `Горячее обновление пользователей без перезапуска Xray (rm:${totalRm}, add:${totalAdd}, inbounds:${clientDiffs.length}) — активные сессии сохранены.`,
                        );
                      } else {
                        await sshExecOn(
                          conn,
                          `[ -f ${bakPath} ] && cp -a ${bakPath} ${CASCADE_XRAY_CONFIG_PATH} && chmod 600 ${CASCADE_XRAY_CONFIG_PATH} || true`,
                        ).catch(() => {});
                      }
                    }
                  }
                }
              }
            } catch {
              hotReloaded = false;
            }
          }

          if (!hotReloaded) {
            const script = [
              "set -e",
              `rm -f ${CASCADE_XRAY_CONFIG_PATH}.tmp`,
              `/usr/local/bin/xray run -test -config ${CASCADE_XRAY_CONFIG_TMP_PATH}`,
              `([ -f ${CASCADE_XRAY_CONFIG_PATH} ] && cp -a ${CASCADE_XRAY_CONFIG_PATH} ${bakPath} || true)`,
              `mv ${CASCADE_XRAY_CONFIG_TMP_PATH} ${CASCADE_XRAY_CONFIG_PATH}`,
              `chmod 600 ${CASCADE_XRAY_CONFIG_PATH}`,
              bbrCmd,
              "systemctl daemon-reload",
              `systemctl enable ${CASCADE_SYSTEMD_SERVICE}`,
              `if ! systemctl restart ${CASCADE_SYSTEMD_SERVICE} || ! (sleep 2 && systemctl is-active --quiet ${CASCADE_SYSTEMD_SERVICE}); then journalctl -u ${CASCADE_SYSTEMD_SERVICE} -n 15 --no-pager >&2; if [ -f ${bakPath} ]; then cp -a ${bakPath} ${CASCADE_XRAY_CONFIG_PATH} && chmod 600 ${CASCADE_XRAY_CONFIG_PATH} && systemctl restart ${CASCADE_SYSTEMD_SERVICE} || true; fi; exit 1; fi`,
            ].join(" && ");
            const r = await sshExecOn(conn, script);
            if (r.code !== 0) {
              const rawErr = (r.stderr || r.stdout || `exit code ${r.code}`).trim();
              const portBusyMatch = /listen\s+(?:tcp|udp)\s+[^:\s]+:(\d+):\s*bind:\s*address already in use/i.exec(rawErr);
              if (portBusyMatch?.[1]) {
                throw new Error(
                  `Порт ${portBusyMatch[1]} уже занят другим сервисом на РУ-мосте (bind: address already in use). Измените порты каскада (например, на 9443 / 9444) и повторите синхронизацию.`,
                );
              }
              throw new Error(rawErr.slice(-800));
            }
          }

          // Сразу сохраняем реально задеплоенный на РУ-мост пул и порты в MySQL до финальной пробы,
          // чтобы при сбое последнего шага подписки всё равно выдавали актуальные рабочие порты моста.
          saveConfigVaultSettings({
            cascade: {
              reality_private_key: nextPrivateKey,
              reality_public_key: nextPublicKey,
              reality_short_id: nextShortId,
              last_synced_outbounds_count: built.mainOutboundsCount,
              last_synced_ai_outbounds_count: built.aiOutboundsCount,
              last_synced_users_count: built.usersCount,
              last_synced_trial_keys: built.syncedTrialKeys,
            },
          });

          const sampleUser = users.find((u) => userAllowedOnServers(u) && Boolean(String(u.vless_uuid ?? "").trim()));
          if (sampleUser?.vless_uuid) {
            await verifyLiveCascadeYouTubeAndTelegram(
              conn,
              effectiveCascade,
              sampleUser.vless_uuid.trim(),
              pushLog,
              panelTargets,
            );
          }
        },
        pushLog,
      );

      const saved = saveConfigVaultSettings({
        cascade: {
          reality_private_key: nextPrivateKey,
          reality_public_key: nextPublicKey,
          reality_short_id: nextShortId,
          last_synced_at: new Date().toISOString(),
          last_sync_status: "ok",
          last_sync_error: null,
          last_synced_outbounds_count: built.mainOutboundsCount,
          last_synced_ai_outbounds_count: built.aiOutboundsCount,
          last_synced_users_count: built.usersCount,
          last_synced_trial_keys: built.syncedTrialKeys,
        },
      });
      lastSyncedCascadeSignature = computeCascadeSyncSignature(saved, keys, users);
      lastSyncedCascadeInfraSignature = computeCascadeInfraSignature(saved, users);
      pushLog(`Каскад успешно запущен на ${target.host}:${effectiveCascade.main_port} (AI: ${effectiveCascade.ai_port}).`);

      result = {
        ok: true,
        host: target.host,
        main_port: effectiveCascade.main_port,
        ai_port: effectiveCascade.ai_port,
        outbounds_count: built.mainOutboundsCount,
        ai_outbounds_count: built.aiOutboundsCount,
        users_count: built.usersCount,
        pool_mode: pool.mode,
        selected_key_ids: effectiveMainKeys.map((k) => k.id),
        reality_public_key: nextPublicKey,
        reality_short_id: nextShortId,
        logs,
      };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      pushLog(`Ошибка синхронизации каскада: ${error}`);
      saveConfigVaultSettings({
        cascade: {
          last_synced_at: new Date().toISOString(),
          last_sync_status: "fail",
          last_sync_error: error,
        },
      });
      result = {
        ok: false,
        error,
        host: target.host,
        main_port: cascade.main_port,
        ai_port: cascade.ai_port,
        outbounds_count: pool.mainKeys.length,
        ai_outbounds_count: pool.aiKeys.length,
        users_count: users.filter((u) => userAllowedOnServers(u)).length,
        pool_mode: pool.mode,
        selected_key_ids: pool.allSelectedIds,
        logs,
      };
    }
  };

  const next = cascadeSyncQueue.then(() => job());
  cascadeSyncQueue = next.catch(() => {});
  await next;
  return result;
}

/** Фоновая синхронизация каскада, если он включён (с защитой от частых рестартов и обрывов активных сессий). */
export async function syncCascadeIfEnabled(log?: SshLog): Promise<void> {
  const settings = getConfigVaultSettings();
  if (!settings.cascade?.enabled) return;
  if (!resolveCascadeBridgeTarget(settings.cascade)) return;
  const keys = listConfigVaultKeys();
  const users = listUsers();
  const decision = shouldAutoSyncCascade({
    settings,
    keys,
    users,
    lastAutoSyncAtMs: lastAutoCascadeSyncAt,
    lastInfraSig: lastSyncedCascadeInfraSignature,
    lastFullSig: lastSyncedCascadeSignature,
  });
  if (!decision.shouldSync) {
    return;
  }
  try {
    const res = await syncCascadeToBridgeServer({ force: false, log });
    if (res.ok) lastAutoCascadeSyncAt = Date.now();
  } catch (e) {
    log?.(`Cascade sync error: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Быстрый статус каскада для админки (пул, выбранные ID, готовность, последняя синхронизация). */
export function getCascadeStatusSummary(
  settings: ConfigVaultSettings = getConfigVaultSettings(),
  keys: VlessKeyRow[] = listConfigVaultKeys(),
) {
  const pool = selectCascadeTrialKeys(keys, settings);
  const target = resolveCascadeBridgeTarget(settings.cascade);
  const activeKinds = listActiveCascadeKinds(settings, keys);
  return {
    enabled: settings.cascade.enabled,
    ready_for_subscriptions: isCascadeActiveForSubscriptions(settings),
    active_entries: activeKinds,
    bridge_host: target?.host ?? null,
    bridge_source: target?.source ?? null,
    bridge_name: target?.serverName ?? null,
    pool_mode: pool.mode,
    pool_total: pool.mainKeys.length,
    pool_ai_total: pool.aiKeys.length,
    selected_keys: pool.mainKeys.map((k) => ({
      id: k.id,
      name: k.name,
      status: k.last_check_status,
      latency_ms: effectiveVaultKeyLatency(k),
      gemini_available: Boolean(k.gemini_available || k.name?.includes("+AI")),
    })),
    last_synced_at: settings.cascade.last_synced_at,
    last_sync_status: settings.cascade.last_sync_status,
    last_sync_error: settings.cascade.last_sync_error,
    last_synced_outbounds_count: settings.cascade.last_synced_outbounds_count,
    last_synced_ai_outbounds_count: settings.cascade.last_synced_ai_outbounds_count,
    last_synced_users_count: settings.cascade.last_synced_users_count,
    live_sync: getCascadeLiveSyncState(),
  };
}
