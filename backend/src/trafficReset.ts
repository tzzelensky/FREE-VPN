import { updateUserRow, type UserRow } from "./db.js";
import { pullHysteria2TrafficFromAllServers } from "./hysteria2TrafficPull.js";
import { clearSubscriptionUsageMonotonic } from "./subscriptionMeta.js";
import { pullTrafficFromAllDeployedServers } from "./xrayStatsPull.js";

const BYTES_PER_GB = 1073741824;

export type TrafficBaselineSnapshot = {
  xrayByUuid: Map<string, { up: number; down: number }>;
  hy2ByUuid: Map<string, { up: number; down: number }>;
};

/** Параллельный снимок счётчиков Xray и Hysteria2 со всех узлов без лишнего опроса online-IP. */
export async function fetchTrafficBaselineSnapshot(): Promise<TrafficBaselineSnapshot> {
  const xrayByUuid = new Map<string, { up: number; down: number }>();
  const hy2ByUuid = new Map<string, { up: number; down: number }>();
  const [xrayRes, hy2Res] = await Promise.allSettled([
    pullTrafficFromAllDeployedServers(),
    pullHysteria2TrafficFromAllServers(),
  ]);
  if (xrayRes.status === "fulfilled") {
    for (const [k, v] of xrayRes.value.byUuid) {
      xrayByUuid.set(k.trim().toLowerCase(), {
        up: Math.max(0, Math.floor(Number(v.up) || 0)),
        down: Math.max(0, Math.floor(Number(v.down) || 0)),
      });
    }
  }
  if (hy2Res.status === "fulfilled") {
    for (const [k, v] of hy2Res.value.byUuid) {
      hy2ByUuid.set(k.trim().toLowerCase(), {
        up: Math.max(0, Math.floor(Number(v.up) || 0)),
        down: Math.max(0, Math.floor(Number(v.down) || 0)),
      });
    }
  }
  return { xrayByUuid, hy2ByUuid };
}

function baselinesFromSnapshot(
  user: UserRow,
  snapshot: TrafficBaselineSnapshot,
): { rawUp: number; rawDown: number; hy2Up: number; hy2Down: number } {
  const key = String(user.vless_uuid ?? "").trim().toLowerCase();
  const xrayHit = key ? snapshot.xrayByUuid.get(key) : undefined;
  const hy2Hit = key ? snapshot.hy2ByUuid.get(key) : undefined;

  const rawUp = xrayHit
    ? xrayHit.up
    : Number.isFinite(Number(user.stats_raw_up))
      ? Math.max(0, Math.floor(Number(user.stats_raw_up)))
      : 0;
  const rawDown = xrayHit
    ? xrayHit.down
    : Number.isFinite(Number(user.stats_raw_down))
      ? Math.max(0, Math.floor(Number(user.stats_raw_down)))
      : 0;
  const hy2Up = hy2Hit
    ? hy2Hit.up
    : Number.isFinite(Number(user.hy2_stats_raw_up))
      ? Math.max(0, Math.floor(Number(user.hy2_stats_raw_up)))
      : 0;
  const hy2Down = hy2Hit
    ? hy2Hit.down
    : Number.isFinite(Number(user.hy2_stats_raw_down))
      ? Math.max(0, Math.floor(Number(user.hy2_stats_raw_down)))
      : 0;

  return { rawUp, rawDown, hy2Up, hy2Down };
}

function splitUsedBytes(user: UserRow, usedBytes: number): { up: number; down: number } {
  const total = Math.max(0, Math.floor(usedBytes));
  const prevUp = Math.max(0, Math.floor(Number(user.traffic_up) || 0));
  const prevDown = Math.max(0, Math.floor(Number(user.traffic_down) || 0));
  const prevTotal = prevUp + prevDown;
  if (prevTotal <= 0 || total <= 0) {
    return { up: 0, down: total };
  }
  const up = Math.min(total, Math.round((total * prevUp) / prevTotal));
  return { up, down: total - up };
}

export function applyUserTrafficUsedBytesWithSnapshot(
  user: UserRow,
  usedBytes: number,
  snapshot: TrafficBaselineSnapshot,
): UserRow | undefined {
  const { rawUp, rawDown, hy2Up, hy2Down } = baselinesFromSnapshot(user, snapshot);
  const { up, down } = splitUsedBytes(user, usedBytes);
  const next = updateUserRow(user.id, {
    traffic_up: up,
    traffic_down: down,
    online_snapshot: usedBytes <= 0 ? 0 : user.online_snapshot,
    online_devices: usedBytes <= 0 ? 0 : user.online_devices,
    online_servers: usedBytes <= 0 ? [] : (user.online_servers ?? []),
    stats_synced_at: Date.now(),
    stats_raw_up: rawUp,
    stats_raw_down: rawDown,
    hy2_stats_raw_up: hy2Up,
    hy2_stats_raw_down: hy2Down,
    traffic_notify_state: "",
  });
  if (next) clearSubscriptionUsageMonotonic(next);
  return next;
}

/** Выставить учтённый трафик (байты) и перебазировать counters на узлах — для Happ/клиентов. */
export async function setUserTrafficUsedBytes(
  user: UserRow,
  usedBytes: number,
): Promise<UserRow | undefined> {
  const snapshot = await fetchTrafficBaselineSnapshot();
  return applyUserTrafficUsedBytesWithSnapshot(user, usedBytes, snapshot);
}

/** Обнулить учёт трафика в панели, baseline на узлах — как «Сбросить трафик» в админке. */
export async function resetUserTrafficCounters(user: UserRow): Promise<UserRow | undefined> {
  return setUserTrafficUsedBytes(user, 0);
}

/** Пакетный сброс трафика для нескольких подписок за один параллельный опрос узлов. */
export async function resetTrafficCountersForUsers(users: UserRow[]): Promise<UserRow[]> {
  if (users.length === 0) return [];
  const snapshot = await fetchTrafficBaselineSnapshot();
  const out: UserRow[] = [];
  for (const user of users) {
    const next = applyUserTrafficUsedBytesWithSnapshot(user, 0, snapshot);
    if (next) out.push(next);
  }
  return out;
}

/** used_gb с точностью до сотых → байты. */
export function usedGbToBytes(usedGb: number): number {
  const gb = Math.round(Number(usedGb) * 100) / 100;
  if (!Number.isFinite(gb) || gb < 0) return 0;
  return Math.max(0, Math.round(gb * BYTES_PER_GB));
}
