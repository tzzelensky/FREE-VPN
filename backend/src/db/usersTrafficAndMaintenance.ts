import {
  mutate,
  normalizeOnlineServers,
  normalizeUser,
  persistStore,
  readStore,
} from "./store.js";
import type { UserOnlineServer, UserRow } from "./types.js";

/** Обновить трафик и снимок «онлайн» из агрегата по UUID (только для пользователей из списка). */
export function applyUsersTrafficSnapshot(
  rows: Array<{
    vless_uuid: string;
    traffic_up: number;
    traffic_down: number;
    online?: boolean;
    online_count?: number;
    online_servers?: UserOnlineServer[];
  }>,
  syncedAtMs: number,
  opts?: { source?: "xray" | "hysteria2"; deferPersist?: boolean },
): number {
  const source = opts?.source === "hysteria2" ? "hysteria2" : "xray";
  let n = 0;
  const store = readStore();
  {
    for (let i = 0; i < store.users.length; i++) {
      const u = store.users[i]!;
      const hit = rows.find((r) => r.vless_uuid === u.vless_uuid);
      if (!hit) continue;
      const candUp = Number.isFinite(Number(hit.traffic_up)) ? Math.max(0, Math.floor(Number(hit.traffic_up))) : 0;
      const candDown = Number.isFinite(Number(hit.traffic_down))
        ? Math.max(0, Math.floor(Number(hit.traffic_down)))
        : 0;
      const onlineCount = Number.isFinite(Number(hit.online_count))
        ? Math.max(0, Math.floor(Number(hit.online_count)))
        : hit.online
          ? 1
          : 0;
      const hitOnlineServers = normalizeOnlineServers(hit.online_servers);
      const existingOnlineServers = normalizeOnlineServers(u.online_servers);
      const nextOnlineServers =
        source === "xray"
          ? onlineCount > 0
            ? hitOnlineServers
            : []
          : onlineCount > 0
            ? [
                ...existingOnlineServers,
                ...hitOnlineServers.filter(
                  (hs) => !existingOnlineServers.some((es) => es.id === hs.id && es.protocol === hs.protocol),
                ),
              ]
            : existingOnlineServers;
      let nextLastSeenServer = u.last_seen_server ?? null;
      if (onlineCount > 0 && hitOnlineServers.length > 0) {
        nextLastSeenServer = hitOnlineServers[0];
      }
      const nextLastOnlineAt =
        onlineCount > 0
          ? Math.max(Number(u.last_online_at) || 0, syncedAtMs, Number(nextLastSeenServer?.last_seen) || 0)
          : Math.max(Number(u.last_online_at) || 0, Number(nextLastSeenServer?.last_seen) || 0);
      const prevRawUp =
        source === "hysteria2"
          ? Number.isFinite(Number(u.hy2_stats_raw_up))
            ? Number(u.hy2_stats_raw_up)
            : -1
          : Number.isFinite(Number(u.stats_raw_up))
            ? Number(u.stats_raw_up)
            : -1;
      const prevRawDown =
        source === "hysteria2"
          ? Number.isFinite(Number(u.hy2_stats_raw_down))
            ? Number(u.hy2_stats_raw_down)
            : -1
          : Number.isFinite(Number(u.stats_raw_down))
            ? Number(u.stats_raw_down)
            : -1;
      const hasRawBaseline = prevRawUp >= 0 && prevRawDown >= 0;
      let up = u.traffic_up;
      let down = u.traffic_down;
      if (!hasRawBaseline) {
        up = Math.max(0, Math.floor(Number(u.traffic_up) || 0) + candUp);
        down = Math.max(0, Math.floor(Number(u.traffic_down) || 0) + candDown);
      } else {
        const addUp = candUp >= prevRawUp ? candUp - prevRawUp : candUp;
        const addDown = candDown >= prevRawDown ? candDown - prevRawDown : candDown;
        up = Math.max(0, Math.floor(Number(u.traffic_up) || 0) + Math.max(0, addUp));
        down = Math.max(0, Math.floor(Number(u.traffic_down) || 0) + Math.max(0, addDown));
      }
      store.users[i] = normalizeUser({
        ...u,
        traffic_up: up,
        traffic_down: down,
        ...(source === "xray"
          ? {
              online_snapshot: onlineCount > 0 ? 1 : 0,
              online_devices: onlineCount,
              online_servers: nextOnlineServers,
              last_seen_server: nextLastSeenServer,
              last_online_at: nextLastOnlineAt,
              stats_raw_up: candUp,
              stats_raw_down: candDown,
            }
          : {
              ...(onlineCount > 0
                ? {
                    online_snapshot: 1,
                    online_devices: (u.online_snapshot === 1 ? Math.max(0, Number(u.online_devices) || 0) : 0) + onlineCount,
                    online_servers: nextOnlineServers,
                    last_seen_server: nextLastSeenServer,
                    last_online_at: nextLastOnlineAt,
                  }
                : {}),
              hy2_stats_raw_up: candUp,
              hy2_stats_raw_down: candDown,
            }),
        stats_synced_at: syncedAtMs,
        updated_at: new Date().toISOString(),
      });
      n++;
    }
  }
  if (n > 0) persistStore(store, opts?.deferPersist);
  return n;
}

export function deleteUser(id: number): UserRow | undefined {
  let removed: UserRow | undefined;
  mutate((store) => {
    const i = store.users.findIndex((u) => u.id === id);
    if (i === -1) return;
    removed = store.users[i];
    store.users.splice(i, 1);
  });
  return removed;
}
