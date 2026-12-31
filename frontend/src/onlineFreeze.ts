import type { UserDto, UserOnlineServerDto } from "./api";

let frozenOnlineByUserId: Record<number, boolean> = {};
let frozenOnlineServersByUserId: Record<number, UserOnlineServerDto[]> = {};
let frozenLastSeenServerByUserId: Record<number, UserOnlineServerDto | null> = {};
let frozenLastOnlineAtByUserId: Record<number, number> = {};
let frozenOnlineDeviceNameByUserId: Record<number, string | null> = {};
let snapshotActive = false;

export function hasFrozenOnlineSnapshot(): boolean {
  return snapshotActive;
}

export function freezeOnlineFromUsers(
  users: Array<
    Pick<UserDto, "id" | "online"> & {
      online_servers?: UserOnlineServerDto[];
      last_seen_server?: UserOnlineServerDto | null;
      last_online_at?: number;
      online_device_name?: string | null;
    }
  >,
): void {
  const next: Record<number, boolean> = {};
  const nextServers: Record<number, UserOnlineServerDto[]> = {};
  const nextLastSeen: Record<number, UserOnlineServerDto | null> = {};
  const nextLastOnlineAt: Record<number, number> = {};
  const nextDeviceName: Record<number, string | null> = {};
  for (const u of users) {
    next[u.id] = Boolean(u.online);
    nextServers[u.id] = Array.isArray(u.online_servers) ? u.online_servers : [];
    nextLastSeen[u.id] = u.last_seen_server ?? null;
    nextLastOnlineAt[u.id] = Number(u.last_online_at) || 0;
    nextDeviceName[u.id] = u.online_device_name ?? null;
  }
  frozenOnlineByUserId = next;
  frozenOnlineServersByUserId = nextServers;
  frozenLastSeenServerByUserId = nextLastSeen;
  frozenLastOnlineAtByUserId = nextLastOnlineAt;
  frozenOnlineDeviceNameByUserId = nextDeviceName;
  snapshotActive = true;
}

export function clearFrozenOnlineSnapshot(): void {
  frozenOnlineByUserId = {};
  frozenOnlineServersByUserId = {};
  frozenLastSeenServerByUserId = {};
  frozenLastOnlineAtByUserId = {};
  frozenOnlineDeviceNameByUserId = {};
  snapshotActive = false;
}

/** Подмешать замороженный онлайн в список пользователей. */
export function applyFrozenOnline<
  T extends {
    id: number;
    online: boolean;
    online_servers?: UserOnlineServerDto[];
    last_seen_server?: UserOnlineServerDto | null;
    last_online_at?: number;
    online_device_name?: string | null;
  },
>(users: T[]): T[] {
  if (!snapshotActive) return users;
  return users.map((u) => {
    if (Object.prototype.hasOwnProperty.call(frozenOnlineByUserId, u.id)) {
      const isOnline = Boolean(frozenOnlineByUserId[u.id]);
      return {
        ...u,
        online: isOnline,
        online_servers: isOnline
          ? (frozenOnlineServersByUserId[u.id] ?? u.online_servers ?? [])
          : [],
        last_seen_server:
          frozenLastSeenServerByUserId[u.id] !== undefined
            ? frozenLastSeenServerByUserId[u.id]
            : (u.last_seen_server ?? null),
        last_online_at:
          frozenLastOnlineAtByUserId[u.id] !== undefined
            ? Math.max(frozenLastOnlineAtByUserId[u.id]!, Number(u.last_online_at) || 0)
            : (u.last_online_at ?? 0),
        online_device_name:
          frozenOnlineDeviceNameByUserId[u.id] !== undefined
            ? frozenOnlineDeviceNameByUserId[u.id]
            : (u.online_device_name ?? null),
      };
    }
    return { ...u, online: false, online_servers: [] };
  });
}
