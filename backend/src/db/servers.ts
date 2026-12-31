import {
  deployedIdsFromServerRows,
  getStoreIndexes,
  listDeployedServers,
  mutate,
  normalizeServer,
  normalizeUser,
  readStore,
  subscriptionCountFromIds,
} from "./store.js";
import { listUsers } from "./users.js";
import type { ServerRow, ServerSubscriptionCoverage, UserRow } from "./types.js";

export function getServerSubscriptionCoverage(serverId: number): ServerSubscriptionCoverage {
  const server = getServer(serverId);
  if (!server || server.vless_deployed !== 1 || server.vless_uuid == null) {
    return { in_all_subscriptions: true, users_total: 0, users_missing: 0 };
  }
  const users = listUsers().filter((u) => u.is_test_subscription !== 1);
  let missing = 0;
  for (const u of users) {
    const ids = u.subscription_server_ids ?? [];
    if (!ids.includes(serverId)) missing += 1;
  }
  return {
    in_all_subscriptions: missing === 0,
    users_total: users.length,
    users_missing: missing,
  };
}

/** Пакетный расчёт покрытия подписок для всех развёрнутых серверов за один проход O(S + U). */
export function getServerSubscriptionCoverageMap(
  servers: ServerRow[],
  users: UserRow[] = listUsers(),
): Map<number, ServerSubscriptionCoverage> {
  const nonTestUsers = users.filter((u) => u.is_test_subscription !== 1);
  const total = nonTestUsers.length;
  const deployedIds = new Set<number>();
  const presentCount = new Map<number, number>();
  for (const s of servers) {
    if (s.vless_deployed === 1 && s.vless_uuid != null) {
      deployedIds.add(s.id);
      presentCount.set(s.id, 0);
    }
  }
  for (const u of nonTestUsers) {
    const ids = u.subscription_server_ids;
    if (!ids || ids.length === 0) continue;
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i]!;
      if (deployedIds.has(id)) {
        presentCount.set(id, (presentCount.get(id) ?? 0) + 1);
      }
    }
  }
  const out = new Map<number, ServerSubscriptionCoverage>();
  for (const s of servers) {
    if (!deployedIds.has(s.id)) {
      out.set(s.id, { in_all_subscriptions: true, users_total: 0, users_missing: 0 });
      continue;
    }
    const missing = Math.max(0, total - (presentCount.get(s.id) ?? 0));
    out.set(s.id, {
      in_all_subscriptions: missing === 0,
      users_total: total,
      users_missing: missing,
    });
  }
  return out;
}

/** Добавить развёрнутый сервер в subscription_server_ids у всех клиентов (кроме тестовых). */
export function addServerToAllSubscriptions(serverId: number): { updated_users: number } {
  const server = getServer(serverId);
  if (!server) throw new Error("server_not_found");
  if (server.vless_deployed !== 1 || server.vless_uuid == null) {
    throw new Error("server_not_deployed");
  }
  const deployedIds = deployedIdsFromServerRows(readStore().servers);
  if (!deployedIds.includes(serverId)) {
    throw new Error("server_not_deployed");
  }

  let updated = 0;
  mutate((store) => {
    const srvIdx = store.servers.findIndex((s) => s.id === serverId);
    if (srvIdx >= 0) {
      store.servers[srvIdx] = normalizeServer({
        ...store.servers[srvIdx]!,
        exclude_from_new_subscriptions: 0,
      });
    }
    const allDeployed = deployedIdsFromServerRows(store.servers);
    for (let i = 0; i < store.users.length; i++) {
      const u = store.users[i]!;
      if (u.is_test_subscription === 1) continue;
      const cur = u.subscription_server_ids ?? [];
      if (cur.includes(serverId)) continue;
      const set = new Set(cur);
      set.add(serverId);
      const nextIds = allDeployed.filter((id) => set.has(id));
      store.users[i] = normalizeUser(
        {
          ...u,
          subscription_server_ids: nextIds,
          subscription_server_count: subscriptionCountFromIds(nextIds, allDeployed),
          updated_at: new Date().toISOString(),
        },
        allDeployed,
      );
      updated += 1;
    }
  });
  return { updated_users: updated };
}

/** Убрать развёрнутый сервер из subscription_server_ids у всех клиентов (кроме тестовых) и исключить из новых подписок. */
export function removeServerFromAllSubscriptions(serverId: number): { updated_users: number } {
  const server = getServer(serverId);
  if (!server) throw new Error("server_not_found");
  if (server.vless_deployed !== 1 || server.vless_uuid == null) {
    throw new Error("server_not_deployed");
  }
  const deployedIds = deployedIdsFromServerRows(readStore().servers);
  if (!deployedIds.includes(serverId)) {
    throw new Error("server_not_deployed");
  }

  let updated = 0;
  mutate((store) => {
    const srvIdx = store.servers.findIndex((s) => s.id === serverId);
    if (srvIdx >= 0) {
      store.servers[srvIdx] = normalizeServer({
        ...store.servers[srvIdx]!,
        exclude_from_new_subscriptions: 1,
      });
    }
    const allDeployed = deployedIdsFromServerRows(store.servers);
    for (let i = 0; i < store.users.length; i++) {
      const u = store.users[i]!;
      if (u.is_test_subscription === 1) continue;
      const cur = u.subscription_server_ids ?? [];
      if (!cur.includes(serverId)) continue;
      const nextIds = cur.filter((id) => id !== serverId);
      store.users[i] = normalizeUser(
        {
          ...u,
          subscription_server_ids: nextIds,
          subscription_server_count: subscriptionCountFromIds(nextIds, allDeployed),
          updated_at: new Date().toISOString(),
        },
        allDeployed,
      );
      updated += 1;
    }
  });
  return { updated_users: updated };
}

/** Узлы в подписке по списку subscription_server_ids (порядок из списка). */
export function serversForUserSubscription(user: UserRow): ServerRow[] {
  const byId = getStoreIndexes().deployedServerById;
  const ids = user.subscription_server_ids ?? [];
  if (ids.length === 0) return [];
  const out: ServerRow[] = [];
  for (let i = 0; i < ids.length; i++) {
    const r = byId.get(ids[i]!);
    if (r) out.push(r);
  }
  return out;
}

/**
 * Как в 3x-ui: один Reality-inbound — pbk/sni/sid общие. Подписка подставляет их из карточки
 * пользователя в sub_* сервера, если SSH так и не вытащил ключ из JSON.
 */
export function backfillDeployedServerRealityFromUser(user: UserRow): void {
  const pbk = (user.reality_pbk ?? "").trim();
  const sid = (user.reality_sid ?? "").trim();
  const sni = (user.reality_sni ?? "").trim();
  const fp = (user.reality_fp ?? "").trim();
  const spx = (user.reality_spx ?? "").trim();
  if (!pbk && !sid && !sni && !fp) return;

  for (const r of serversForUserSubscription(user)) {
    if (String(r.sub_security ?? "").trim().toLowerCase() !== "reality") continue;
    const patch: Partial<ServerRow> = {};
    if (pbk && !String(r.sub_reality_pbk ?? "").trim()) patch.sub_reality_pbk = pbk;
    if (sid && !String(r.sub_reality_sid ?? "").trim()) patch.sub_reality_sid = sid;
    if (sni && !String(r.sub_sni ?? "").trim()) patch.sub_sni = sni;
    if (fp && !String(r.sub_fp ?? "").trim()) patch.sub_fp = fp;
    if (spx && spx !== "/" && !String(r.sub_reality_spx ?? "").trim()) patch.sub_reality_spx = spx;
    if (Object.keys(patch).length > 0) updateServer(r.id, patch);
  }
}

export function getServer(id: number): ServerRow | undefined {
  return getStoreIndexes().serverById.get(id);
}

export function createServer(row: Omit<ServerRow, "id" | "updated_at">): number {
  let newId = 0;
  mutate((store) => {
    newId = store.next_server_id++;
    store.servers.push(
      normalizeServer({
        ...row,
        id: newId,
        updated_at: new Date().toISOString(),
      } as ServerRow),
    );
  });
  return newId;
}

export function deleteServer(id: number): void {
  mutate((store) => {
    store.servers = store.servers.filter((s) => s.id !== id);
    if (Array.isArray(store.wg_peers)) {
      store.wg_peers = store.wg_peers.filter((p) => p.server_id !== id);
    }
    if (Array.isArray(store.ovpn_clients)) {
      store.ovpn_clients = store.ovpn_clients.filter((c) => c.server_id !== id);
    }
  });
}

export function updateServer(id: number, patch: Partial<ServerRow>): void {
  mutate((store) => {
    const i = store.servers.findIndex((s) => s.id === id);
    if (i === -1) return;
    store.servers[i] = normalizeServer({
      ...store.servers[i],
      ...patch,
      id,
      updated_at: new Date().toISOString(),
    } as ServerRow);
  });
}

/** Активная подписка: включена и не истёк срок (expiry_time=0 — без срока). Без проверки лимита трафика. */
