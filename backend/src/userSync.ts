import { createConcurrencyLimiter } from "./concurrency.js";
import {
  getServer,
  getServerSubscriptionSettings,
  listDeployedServers,
  listUsers,
  updateServer,
  userAllowedOnServers,
  type ServerRow,
} from "./db.js";
import { isDeviceLimitActiveForUser } from "./deviceLimitEffective.js";
import { userDeviceTotalLimit } from "./userDeviceSlots.js";
import {
  alterInboundUsersViaApi,
  VPNPANEL_XRAY_CONFIG_PATH,
  removeClientUuidFromVpnPanel,
  serverToSshConfig,
  syncServerClientUuids,
  type ManagedClientInput,
  type SshLog,
} from "./ssh.js";
import { clearSpeedLimitsOnServer } from "./speedLimitEnforce.js";
import { subscriptionUsesPqClientEncryption } from "./serverSubscriptionSettings.js";

function sshCfg(row: ServerRow) {
  return serverToSshConfig(row);
}

export async function resolveConfigPath(row: ServerRow, log?: SshLog): Promise<string> {
  const path = VPNPANEL_XRAY_CONFIG_PATH;
  if (row.xray_config_path !== path) {
    log?.(`Переключение на отдельный конфиг панели: ${path}`);
    updateServer(row.id, { xray_config_path: path });
  }
  return path;
}

/** Очередь: параллельные push ломали конфиг на сервере (два SSH подряд). */
let pushQueue: Promise<void> = Promise.resolve();
/** Отдельная очередь для фоновых синк-задач (Hy2/Trojan/Cascade) при awaitSecondary=false. */
let secondaryQueue: Promise<void> = Promise.resolve();
/** Последняя успешно синхронизированная сигнатура UUID по server.id. */
const lastSyncedSignatureByServerId = new Map<number, string>();
/** Последняя успешно синхронизированная карта клиентов по server.id (id -> policy). */
const lastSyncedClientMapByServerId = new Map<number, Map<string, ClientPolicySnapshot>>();

type ClientPolicySnapshot = { deviceLimit?: number };

function policySnapshot(raw: ManagedClientInput): ClientPolicySnapshot {
  const deviceLimit = Number(raw.deviceLimit);
  const out: ClientPolicySnapshot = {};
  if (Number.isFinite(deviceLimit) && deviceLimit > 0) out.deviceLimit = Math.floor(deviceLimit);
  return out;
}

function policySnapshotsEqual(a: ClientPolicySnapshot, b: ClientPolicySnapshot): boolean {
  return (a.deviceLimit ?? 0) === (b.deviceLimit ?? 0);
}

function signatureForClients(clients: ManagedClientInput[]): string {
  return [...clients]
    .map((c) => ({
      id: String(c.id ?? "").trim(),
      ...policySnapshot(c),
    }))
    .filter((c) => c.id)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((c) => `${c.id}|${c.deviceLimit ?? 0}`)
    .join(",");
}

function mapFromClients(clients: ManagedClientInput[]): Map<string, ClientPolicySnapshot> {
  const out = new Map<string, ClientPolicySnapshot>();
  for (const raw of clients) {
    const id = String(raw.id ?? "").trim();
    if (!id) continue;
    out.set(id, policySnapshot(raw));
  }
  return out;
}

export function managedClientsForServer(serverUuid: string | null): ManagedClientInput[] {
  const out: ManagedClientInput[] = [];
  const seen = new Set<string>();
  const srv = String(serverUuid ?? "").trim();
  if (srv) {
    out.push({ id: srv });
    seen.add(srv.toLowerCase());
  }
  for (const u of listUsers()) {
    if (!userAllowedOnServers(u)) continue;
    const id = String(u.vless_uuid ?? "").trim();
    if (!id) continue;
    const key = id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      id,
      ...(isDeviceLimitActiveForUser(u) ? { deviceLimit: userDeviceTotalLimit(u) } : {}),
    });
  }
  return out;
}

async function clearSpeedLimitsOnRow(row: ServerRow, log?: SshLog): Promise<void> {
  try {
    await clearSpeedLimitsOnServer(sshCfg(row), log);
  } catch (e) {
    log?.(`Снятие лимита скорости на ${row.host}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function syncSingleVlessServer(row: ServerRow, log?: SshLog): Promise<void> {
  const path = await resolveConfigPath(row, log);
  const clients = managedClientsForServer(row.vless_uuid);
  const subscriptionSettings = getServerSubscriptionSettings(row);
  const pqMode = subscriptionUsesPqClientEncryption(subscriptionSettings);
  const sig = signatureForClients(clients);
  const prevSig = lastSyncedSignatureByServerId.get(row.id);
  if (prevSig === sig) {
    log?.(`Синхронизация ${row.host} пропущена: список клиентов не изменился.`);
    return;
  }
  const nextMap = mapFromClients(clients);
  const prevMap = lastSyncedClientMapByServerId.get(row.id);
  if (prevMap && !pqMode) {
    const add: ManagedClientInput[] = [];
    const rem: string[] = [];
    for (const [id, snap] of nextMap) {
      if (!prevMap.has(id)) {
        add.push({ id, ...snap });
      } else if (!policySnapshotsEqual(prevMap.get(id) ?? {}, snap)) {
        rem.push(id);
        add.push({ id, ...snap });
      }
    }
    for (const id of prevMap.keys()) if (!nextMap.has(id)) rem.push(id);
    if (add.length + rem.length > 0 && add.length + rem.length <= 16) {
      const fast = await alterInboundUsersViaApi(
        sshCfg(row),
        { configPath: path, preferredVlessPort: row.vless_port, addClients: add, removeUuids: rem },
        log,
      );
      if (fast.ok) {
        log?.(`Быстрый sync ${row.host}: ${fast.detail}`);
        lastSyncedSignatureByServerId.set(row.id, sig);
        lastSyncedClientMapByServerId.set(row.id, nextMap);
        return;
      }
      log?.(`Быстрый sync недоступен на ${row.host}, fallback на полный sync: ${fast.detail}`);
    }
  }
  log?.(`Синхронизация ${row.host} → ${path} (${clients.length} клиентов), порт ${row.vless_port}…`);
  const r = await syncServerClientUuids(
    sshCfg(row),
    {
      configPath: path,
      vlessPort: row.vless_port,
      clientEntries: clients,
      subscriptionSettings,
      skipFirewall: true,
    },
    log,
  );
  if (!r.ok) {
    log?.(`Ошибка на ${row.host}: ${r.detail}`);
    return;
  }
  if (r.hints) {
    updateServer(row.id, {
      sub_port: r.hints.sub_port || row.vless_port,
      sub_network: r.hints.sub_network,
      sub_security: r.hints.sub_security,
      sub_type: r.hints.sub_type,
      sub_host: r.hints.sub_host,
      sub_path: r.hints.sub_path,
      sub_sni: r.hints.sub_sni,
      sub_fp: r.hints.sub_fp,
      sub_alpn: r.hints.sub_alpn,
      sub_allow_insecure: r.hints.sub_allow_insecure,
      sub_reality_pbk: r.hints.sub_reality_pbk,
      sub_reality_sid: r.hints.sub_reality_sid,
      sub_reality_spx: r.hints.sub_reality_spx,
    });
  }
  lastSyncedSignatureByServerId.set(row.id, sig);
  lastSyncedClientMapByServerId.set(row.id, nextMap);
}

export type PushClientListOptions = {
  /** Ждать завершения Hysteria2 / Trojan / Cascade (по умолчанию true; false — сразу вернуть после VLESS). */
  awaitSecondary?: boolean;
};

/** Обновить inbound на всех развёрнутых серверах по текущим пользователям в БД. */
export async function pushClientListToAllDeployedServers(
  log?: SshLog,
  opts?: PushClientListOptions,
): Promise<void> {
  const run = async () => {
    const servers = listDeployedServers();
    if (servers.length > 0) {
      const limit = createConcurrencyLimiter(8);
      await Promise.allSettled(
        servers.map((row) =>
          limit(async () => {
            try {
              await syncSingleVlessServer(row, log);
            } catch (e) {
              log?.(`Ошибка на ${row.host}: ${e instanceof Error ? e.message : String(e)}`);
            }
          }),
        ),
      );
    }

    const runSecondary = async () => {
      await Promise.allSettled([
        (async () => {
          try {
            const { pushHysteria2ClientsToAllDeployedServers } = await import("./hysteria2Deploy.js");
            await pushHysteria2ClientsToAllDeployedServers(log);
          } catch (e) {
            log?.(`Hysteria2 sync: ${e instanceof Error ? e.message : String(e)}`);
          }
        })(),
        (async () => {
          try {
            const { syncCascadeIfEnabled } = await import("./configVaultCascade.js");
            await syncCascadeIfEnabled(log);
          } catch (e) {
            log?.(`Cascade sync: ${e instanceof Error ? e.message : String(e)}`);
          }
        })(),
      ]);
    };

    const secondaryJob = secondaryQueue.then(() => runSecondary());
    secondaryQueue = secondaryJob.catch(() => {});

    if (opts?.awaitSecondary !== false) {
      await secondaryJob;
    } else {
      void secondaryJob;
    }
  };
  const job = pushQueue.then(() => run());
  pushQueue = job.catch(() => {});
  await job;
}

/** Снять leftover HTB speed-limit на всех развёрнутых узлах. */
export async function clearSpeedLimitsOnAllDeployedServers(log?: SshLog): Promise<void> {
  for (const row of listDeployedServers()) {
    await clearSpeedLimitsOnRow(row, log);
  }
}

async function runRemoveUserUuidFromAllServers(userVlessUuid: string, log?: SshLog): Promise<void> {
  const servers = listDeployedServers();
  if (servers.length > 0) {
    const limit = createConcurrencyLimiter(8);
    await Promise.allSettled(
      servers.map((row) =>
        limit(async () => {
          const path = await resolveConfigPath(row, log);
          const fast = await alterInboundUsersViaApi(
            sshCfg(row),
            { configPath: path, preferredVlessPort: row.vless_port, removeUuids: [userVlessUuid] },
            log,
          );
          if (fast.ok) {
            lastSyncedSignatureByServerId.delete(row.id);
            lastSyncedClientMapByServerId.delete(row.id);
          } else {
            const fresh = getServer(row.id);
            const fallback = fresh?.vless_uuid ?? null;
            log?.(`Удаление UUID пользователя на ${row.host}…`);
            const r = await removeClientUuidFromVpnPanel(
              sshCfg(row),
              {
                configPath: path,
                vlessPort: row.vless_port,
                removeUuid: userVlessUuid,
                fallbackServerUuid: fallback,
              },
              log,
            );
            if (!r.ok) log?.(`Ошибка на ${row.host}: ${r.detail}`);
            else {
              lastSyncedSignatureByServerId.delete(row.id);
              lastSyncedClientMapByServerId.delete(row.id);
            }
          }
          await Promise.allSettled([
            row.hysteria2_deployed === 1
              ? (async () => {
                  try {
                    const { syncHysteria2OnServer } = await import("./hysteria2Deploy.js");
                    await syncHysteria2OnServer(row.id, log);
                  } catch (e) {
                    log?.(`Hysteria2 sync after remove (${row.host}): ${e instanceof Error ? e.message : String(e)}`);
                  }
                })()
              : Promise.resolve(),
          ]);
        }),
      ),
    );
  }
  try {
    const { syncCascadeIfEnabled } = await import("./configVaultCascade.js");
    await syncCascadeIfEnabled(log);
  } catch (e) {
    log?.(`Cascade sync after remove: ${e instanceof Error ? e.message : String(e)}`);
  }
}

export function removeUserUuidFromAllServers(userVlessUuid: string, log?: SshLog): Promise<void> {
  const run = pushQueue.then(() => runRemoveUserUuidFromAllServers(userVlessUuid, log));
  pushQueue = run.catch(() => {});
  return run;
}
