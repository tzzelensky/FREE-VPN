import { randomBytes } from "node:crypto";
import { v4 as uuidv4 } from "uuid";
import { getDeviceLimitSettings } from "../deviceLimitStore.js";
import { appendDeviceLimitEvent } from "../deviceLimitStore.js";
import { isDeviceLimitActiveForUser } from "../deviceLimitEffective.js";
import {
activeDeviceSlots,evaluateDeviceLimitAccess,
newDeviceSlot,
normalizeDeviceId,
normalizeDeviceSlots,
reconcileUserDeviceSlots,
userDeviceTotalLimit
} from "../userDeviceSlots.js";
import { defaultRealityFlow,defaultRealitySni,normalizeFlow,randomRealityShortId } from "../realityKeygen.js";
import { normalizeExtraVlessLinks } from "../extraVless.js";
import {
appealsList,
defaultNewSubscriptionServerIds,
deployedIdsFromServerRows,getStoreIndexes,mutate,normalizeUser,
readStore,
subscriptionCountFromIds,
subscriptionIdsFromInput,
coerceExpiryTimeMs,
coerceSubscriptionEntryOrder,
coerceTotalGbField,
DEVICE_TOUCH_PERSIST_INTERVAL_MS,
isDbTestEnv,
lastDeviceTouchPersistAt,
normalizeLastSeenServer,
normalizeOnlineServers,
persistStore,
scheduleDeferredStoreWrite,
writeStore
} from "./store.js";
import type { CreateUserInput,ServerRow,UserDeviceSlot,UserRow } from "./types.js";

export function userHasActiveSubscription(u: UserRow): boolean {
  if (u.enable !== 1) return false;
  if (u.expiry_time > 0 && Date.now() > u.expiry_time) return false;
  return true;
}

/** Подписка и синхронизация UUID на Xray только для «живых» клиентов. */
export function userAllowedOnServers(u: UserRow): boolean {
  if (!userHasActiveSubscription(u)) return false;
  if (u.total_gb > 0) {
    const limitBytes = u.total_gb * 1073741824;
    if (u.traffic_up + u.traffic_down >= limitBytes) return false;
  }
  return true;
}

export function listUsers(): UserRow[] {
  return [...getStoreIndexes().sortedUsers];
}

export function getUser(id: number): UserRow | undefined {
  return getStoreIndexes().userById.get(id);
}

/** Клиенты, у которых в панели указан этот Telegram user id (кому выдали подписку). */
export function findUsersByTelegramChatId(chatId: number | string): UserRow[] {
  const key = String(chatId).trim();
  if (!key) return [];
  const found = getStoreIndexes().usersByTgId.get(key);
  return found ? [...found] : [];
}

/** Telegram @username без «@» — из сессий оплаты, обращений, промокодов. */
export function resolveTelegramUsernameByTgUserId(tgUserId: number): string | null {
  const id = Math.floor(Number(tgUserId));
  if (!Number.isFinite(id) || id <= 0) return null;
  const norm = (raw: string | undefined) => {
    const s = String(raw ?? "").trim().replace(/^@/, "");
    return s || null;
  };
  const store = readStore();
  const sessions = store.payment_sessions ?? [];
  for (let i = sessions.length - 1; i >= 0; i--) {
    const row = sessions[i]!;
    if (row.tg_user_id === id) {
      const un = norm(row.tg_username);
      if (un) return un;
    }
  }
  const appeals = appealsList();
  for (let i = appeals.length - 1; i >= 0; i--) {
    const row = appeals[i]!;
    if (row.tg_user_id === id) {
      const un = norm(row.tg_username);
      if (un) return un;
    }
  }
  const usages = store.promo_code_usages ?? [];
  for (let i = usages.length - 1; i >= 0; i--) {
    const row = usages[i]!;
    if (row.tg_user_id === id) {
      const un = norm(row.tg_username);
      if (un) return un;
    }
  }
  return null;
}

export function getUserBySubToken(token: string): UserRow | undefined {
  const t = token.trim();
  if (!t) return undefined;
  const idx = getStoreIndexes();
  return idx.userBySubTokenExact.get(t) ?? idx.userBySubTokenLower.get(t.toLowerCase());
}

export function findUserByVlessUuid(uuid: string): UserRow | undefined {
  return getStoreIndexes().userByUuid.get(uuid);
}

/** Как x-ui subId: 16 символов [a-z0-9] — длинный hex ломал импорт подписки в части клиентов. */
function randomSubToken(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const buf = randomBytes(16);
  let out = "";
  for (let i = 0; i < 16; i++) {
    out += alphabet[buf[i]! % alphabet.length]!;
  }
  return out;
}

/** Как в x-ui при импорте. */
function subTokenImportOk(s: string): boolean {
  return /^[a-zA-Z0-9_-]{8,64}$/.test(s);
}

/** Старый генератор: randomBytes(24).toString("hex") — клиенты подписки часто не принимают. */
function isLegacyAutoHexSubToken(s: string): boolean {
  return s.length === 48 && /^[0-9a-f]+$/i.test(s);
}

/** Параметры Reality с уже настроенного клиента (тот же inbound на сервере). */
function templateRealityFromPeers(users: UserRow[]): {
  reality_pbk: string;
  reality_fp: string;
  reality_sni: string;
  reality_sid: string;
  reality_spx: string;
  remote_port: number | null;
} | undefined {
  for (const u of users) {
    const pbk = (u.reality_pbk ?? "").trim();
    const sid = (u.reality_sid ?? "").trim();
    if (!pbk || !sid) continue;
    return {
      reality_pbk: pbk,
      reality_fp: (u.reality_fp ?? "").trim() || "chrome",
      reality_sni: (u.reality_sni ?? "").trim() || defaultRealitySni(),
      reality_sid: sid,
      reality_spx: (u.reality_spx ?? "").trim() || "/",
      remote_port: u.remote_port != null && u.remote_port > 0 ? u.remote_port : null,
    };
  }
  return undefined;
}

function templateRealityFromServers(servers: ServerRow[]): {
  reality_pbk: string;
  reality_fp: string;
  reality_sni: string;
  reality_sid: string;
  reality_spx: string;
  remote_port: number | null;
} | undefined {
  for (const s of servers) {
    if (String(s.sub_security ?? "").trim().toLowerCase() !== "reality") continue;
    const pbk = String(s.sub_reality_pbk ?? "").trim();
    const sid = String(s.sub_reality_sid ?? "").trim();
    const sni = String(s.sub_sni ?? "").trim();
    if (!pbk || !sid || !sni) continue;
    return {
      reality_pbk: pbk,
      reality_fp: String(s.sub_fp ?? "").trim() || "chrome",
      reality_sni: sni,
      reality_sid: sid,
      reality_spx: String(s.sub_reality_spx ?? "").trim() || "/",
      remote_port: Number(s.sub_port) > 0 ? Number(s.sub_port) : Number(s.vless_port) || null,
    };
  }
  return undefined;
}

export function createUser(input: CreateUserInput = {}): UserRow {
  const now = new Date().toISOString();
  let created: UserRow | undefined;
  mutate((store) => {
    const id = store.next_user_id++;
    let sub = (input.sub_token ?? "").trim();
    const dup = store.users.some((u) => u.sub_token === sub);
    if (!sub || !subTokenImportOk(sub) || isLegacyAutoHexSubToken(sub) || dup) {
      do {
        sub = randomSubToken();
      } while (store.users.some((u) => u.sub_token === sub));
    }
    const uuid = (input.vless_uuid ?? "").trim() || uuidv4();
    if (store.users.some((u) => u.vless_uuid === uuid)) {
      throw new Error("Пользователь с таким UUID уже есть.");
    }
    const name = (input.name ?? "").trim() || `user-${id}`;
    let remote_port: number | null =
      input.remote_port != null && Number(input.remote_port) > 0 ? Number(input.remote_port) : null;
    const requestedMode = String(input.connection_profile ?? "").toLowerCase();
    let connection_profile: "legacy" | "reality" = requestedMode === "reality" ? "reality" : "legacy";
    let reality_pbk = (input.reality_pbk ?? "").trim();
    let reality_fp = (input.reality_fp ?? "").trim() || "chrome";
    let reality_sni = (input.reality_sni ?? "").trim() || defaultRealitySni();
    let reality_sid = (input.reality_sid ?? "").trim() || randomRealityShortId();
    let reality_spx = (input.reality_spx ?? "").trim() || "/";
    if (!reality_pbk) {
      const tmpl = templateRealityFromServers(store.servers) ?? templateRealityFromPeers(store.users);
      if (tmpl) {
        reality_pbk = tmpl.reality_pbk;
        reality_fp = tmpl.reality_fp;
        reality_sni = tmpl.reality_sni;
        reality_sid = tmpl.reality_sid;
        reality_spx = tmpl.reality_spx;
        if (tmpl.remote_port != null) remote_port = tmpl.remote_port;
        if (requestedMode !== "legacy") connection_profile = "reality";
      }
    }
    if (connection_profile === "legacy" && (process.env.AUTO_REALITY_FOR_NEW_USERS ?? "0") === "1") {
      if (reality_pbk && reality_sid && reality_sni) connection_profile = "reality";
    }
    const deployedIds = deployedIdsFromServerRows(store.servers);
    const defaultIds = defaultNewSubscriptionServerIds(store.servers);
    const subIds = subscriptionIdsFromInput(input, deployedIds, defaultIds);
    created = normalizeUser({
      id,
      name,
      email: (input.email ?? "").trim() || name,
      vless_uuid: uuid,
      sub_token: sub,
      flow: normalizeFlow(input.flow ?? "") || defaultRealityFlow(),
      total_gb: coerceTotalGbField(input.total_gb),
      expiry_time: coerceExpiryTimeMs(input.expiry_time),
      enable: input.enable === undefined ? 1 : input.enable === 0 ? 0 : 1,
      tg_id: (input.tg_id ?? "").trim(),
      comment: (input.comment ?? "").trim(),
      traffic_up: Number(input.traffic_up) || 0,
      traffic_down: Number(input.traffic_down) || 0,
      remote_port,
      reality_pbk,
      reality_fp,
      reality_sni,
      reality_sid,
      reality_spx,
      subscription_server_ids: subIds,
      subscription_server_count: subscriptionCountFromIds(subIds, deployedIds),
      subscription_entry_order: coerceSubscriptionEntryOrder(input.subscription_entry_order),
      online_snapshot: 0,
      online_devices: 0,
      online_servers: normalizeOnlineServers(input.online_servers),
      last_seen_server: normalizeLastSeenServer(input.last_seen_server),
      last_online_at:
        Number.isFinite(Number(input.last_online_at)) && Number(input.last_online_at) > 0
          ? Math.floor(Number(input.last_online_at))
          : 0,
      device_limit_enabled: (() => {
        const dl = getDeviceLimitSettings();
        if (input.is_test_subscription === 1) return input.device_limit_enabled === 1 ? 1 : 0;
        if (dl.enabled && dl.limit_scope === "all") return 1;
        return input.device_limit_enabled === 1 ? 1 : 0;
      })(),
      device_limit_count: (() => {
        const dl = getDeviceLimitSettings();
        if (input.device_limit_count != null) {
          return Math.max(1, Math.floor(Number(input.device_limit_count) || 1));
        }
        if (input.is_test_subscription !== 1 && dl.enabled && dl.limit_scope === "all") {
          return Math.max(1, Math.floor(Number(dl.default_slots) || 1));
        }
        return 1;
      })(),
      device_extra_slots: Math.max(0, Math.floor(Number(input.device_extra_slots) || 0)),
      device_slots:
        input.device_limit_enabled === 1
          ? normalizeDeviceSlots(input.device_slots).length > 0
            ? normalizeDeviceSlots(input.device_slots)
            : [newDeviceSlot("Устройство 1")]
          : normalizeDeviceSlots(input.device_slots),
      whitelist_happ_enabled: input.whitelist_happ_enabled === 1 ? 1 : 0,
      whitelist_active_until: Math.max(0, Math.floor(Number(input.whitelist_active_until) || 0)),
      whitelist_purchase_id: String(input.whitelist_purchase_id ?? "").trim(),
      stats_synced_at: 0,
      stats_raw_up: -1,
      stats_raw_down: -1,
      hy2_stats_raw_up: -1,
      hy2_stats_raw_down: -1,
      traffic_notify_state: "",
      expiry_notify_state: "",
      expiry_warn_sent_day: "",
      expiry_warn_last_error: "",
      expiry_warn_error_day: "",
      connection_profile,
      dropper_tickets: 0,
      is_test_subscription: input.is_test_subscription === 1 ? 1 : 0,
      exclude_from_revenue: input.exclude_from_revenue === 1 ? 1 : 0,
      extra_vless_links: normalizeExtraVlessLinks(input.extra_vless_links ?? []),
      created_at: now,
      updated_at: now,
    }, deployedIds);
    store.users.push(created);
  });
  return created!;
}

export function updateUserRow(
  id: number,
  patch: Partial<CreateUserInput>,
  opts?: { deferPersist?: boolean },
): UserRow | undefined {
  const store = readStore();
  let out: UserRow | undefined;
  {
    const i = store.users.findIndex((u) => u.id === id);
    if (i === -1) return undefined;
    const cur = store.users[i];
    const deployedIds = deployedIdsFromServerRows(store.servers);
    const subIds =
      patch.subscription_server_ids !== undefined
        ? subscriptionIdsFromInput({ subscription_server_ids: patch.subscription_server_ids }, deployedIds)
        : patch.subscription_server_count !== undefined
          ? subscriptionIdsFromInput({ subscription_server_count: patch.subscription_server_count }, deployedIds)
          : cur.subscription_server_ids;
    const nextExpiry =
      patch.expiry_time !== undefined ? coerceExpiryTimeMs(patch.expiry_time) : cur.expiry_time;
    /** После авто-disable по истечении снова включаем доступ при продлении срока (любой путь: панель/бот/комбо). */
    let nextEnable = patch.enable !== undefined ? (patch.enable === 0 ? 0 : 1) : cur.enable;
    if (
      patch.enable === undefined &&
      patch.expiry_time !== undefined &&
      nextExpiry > Date.now() &&
      cur.enable === 0 &&
      cur.expiry_time > 0 &&
      cur.expiry_time <= Date.now()
    ) {
      nextEnable = 1;
    }
    const merged: UserRow = normalizeUser({
      ...cur,
      name: patch.name !== undefined ? String(patch.name).trim() || cur.name : cur.name,
      email: patch.email !== undefined ? String(patch.email).trim() || cur.email : cur.email,
      flow:
        patch.flow !== undefined
          ? normalizeFlow(String(patch.flow)) || defaultRealityFlow()
          : normalizeFlow(cur.flow),
      total_gb: patch.total_gb !== undefined ? coerceTotalGbField(patch.total_gb) : cur.total_gb,
      expiry_time: nextExpiry,
      enable: nextEnable,
      tg_id: patch.tg_id !== undefined ? String(patch.tg_id).trim() : cur.tg_id,
      comment: patch.comment !== undefined ? String(patch.comment).trim() : cur.comment,
      traffic_up: patch.traffic_up !== undefined ? Number(patch.traffic_up) : cur.traffic_up,
      traffic_down: patch.traffic_down !== undefined ? Number(patch.traffic_down) : cur.traffic_down,
      remote_port:
        patch.remote_port !== undefined
          ? patch.remote_port != null && patch.remote_port > 0
            ? patch.remote_port
            : null
          : cur.remote_port,
      reality_pbk: patch.reality_pbk !== undefined ? String(patch.reality_pbk).trim() : cur.reality_pbk,
      reality_fp: patch.reality_fp !== undefined ? String(patch.reality_fp).trim() || "chrome" : cur.reality_fp,
      reality_sni:
        patch.reality_sni !== undefined
          ? String(patch.reality_sni).trim() || defaultRealitySni()
          : cur.reality_sni,
      reality_sid: patch.reality_sid !== undefined ? String(patch.reality_sid).trim() : cur.reality_sid,
      reality_spx: patch.reality_spx !== undefined ? String(patch.reality_spx).trim() || "/" : cur.reality_spx,
      subscription_server_ids: subIds,
      subscription_server_count: subscriptionCountFromIds(subIds, deployedIds),
      subscription_entry_order:
        patch.subscription_entry_order !== undefined
          ? coerceSubscriptionEntryOrder(patch.subscription_entry_order)
          : cur.subscription_entry_order,
      device_limit_enabled:
        patch.device_limit_enabled !== undefined
          ? patch.device_limit_enabled === 1
            ? 1
            : 0
          : cur.device_limit_enabled,
      device_limit_count:
        patch.device_limit_count !== undefined
          ? Math.max(1, Math.floor(Number(patch.device_limit_count) || 1))
          : cur.device_limit_count,
      device_extra_slots:
        patch.device_extra_slots !== undefined
          ? Math.max(0, Math.floor(Number(patch.device_extra_slots) || 0))
          : cur.device_extra_slots,
      device_slots: (() => {
        const nextEnabled =
          patch.device_limit_enabled !== undefined
            ? patch.device_limit_enabled === 1
            : cur.device_limit_enabled === 1;
        let slots =
          patch.device_slots !== undefined ? normalizeDeviceSlots(patch.device_slots) : normalizeDeviceSlots(cur.device_slots);
        if (!nextEnabled) slots = [];
        return slots;
      })(),
      whitelist_happ_enabled:
        patch.whitelist_happ_enabled !== undefined
          ? patch.whitelist_happ_enabled === 1
            ? 1
            : 0
          : cur.whitelist_happ_enabled,
      whitelist_active_until:
        patch.whitelist_active_until !== undefined
          ? Math.max(0, Math.floor(Number(patch.whitelist_active_until) || 0))
          : cur.whitelist_active_until,
      whitelist_purchase_id:
        patch.whitelist_purchase_id !== undefined
          ? String(patch.whitelist_purchase_id ?? "").trim()
          : cur.whitelist_purchase_id,
      online_snapshot:
        patch.online_snapshot !== undefined
          ? patch.online_snapshot === 1
            ? 1
            : 0
          : cur.online_snapshot,
      online_devices:
        patch.online_devices !== undefined
          ? Math.max(0, Math.floor(Number(patch.online_devices) || 0))
          : cur.online_devices,
      online_servers:
        patch.online_servers !== undefined
          ? normalizeOnlineServers(patch.online_servers)
          : cur.online_servers,
      last_seen_server:
        patch.last_seen_server !== undefined
          ? normalizeLastSeenServer(patch.last_seen_server)
          : cur.last_seen_server,
      last_online_at:
        patch.last_online_at !== undefined
          ? Number.isFinite(Number(patch.last_online_at))
            ? Math.max(0, Math.floor(Number(patch.last_online_at)))
            : cur.last_online_at
          : cur.last_online_at,
      stats_synced_at:
        patch.stats_synced_at !== undefined
          ? Number.isFinite(Number(patch.stats_synced_at))
            ? Math.max(0, Math.floor(Number(patch.stats_synced_at)))
            : cur.stats_synced_at
          : cur.stats_synced_at,
      stats_raw_up:
        patch.stats_raw_up !== undefined
          ? Number.isFinite(Number(patch.stats_raw_up))
            ? Math.max(-1, Math.floor(Number(patch.stats_raw_up)))
            : cur.stats_raw_up
          : cur.stats_raw_up,
      stats_raw_down:
        patch.stats_raw_down !== undefined
          ? Number.isFinite(Number(patch.stats_raw_down))
            ? Math.max(-1, Math.floor(Number(patch.stats_raw_down)))
            : cur.stats_raw_down
          : cur.stats_raw_down,
      hy2_stats_raw_up:
        patch.hy2_stats_raw_up !== undefined
          ? Number.isFinite(Number(patch.hy2_stats_raw_up))
            ? Math.max(-1, Math.floor(Number(patch.hy2_stats_raw_up)))
            : cur.hy2_stats_raw_up
          : cur.hy2_stats_raw_up,
      hy2_stats_raw_down:
        patch.hy2_stats_raw_down !== undefined
          ? Number.isFinite(Number(patch.hy2_stats_raw_down))
            ? Math.max(-1, Math.floor(Number(patch.hy2_stats_raw_down)))
            : cur.hy2_stats_raw_down
          : cur.hy2_stats_raw_down,
      traffic_notify_state:
        patch.traffic_notify_state !== undefined
          ? patch.traffic_notify_state === "low30" || patch.traffic_notify_state === "empty"
            ? patch.traffic_notify_state
            : ""
          : cur.traffic_notify_state,
      expiry_notify_state:
        patch.expiry_notify_state !== undefined
          ? patch.expiry_notify_state === "warn" || patch.expiry_notify_state === "expired"
            ? patch.expiry_notify_state
            : ""
          : cur.expiry_notify_state,
      expiry_warn_sent_day:
        patch.expiry_warn_sent_day !== undefined
          ? String(patch.expiry_warn_sent_day ?? "").trim().slice(0, 10)
          : cur.expiry_warn_sent_day,
      expiry_warn_last_error:
        patch.expiry_warn_last_error !== undefined
          ? String(patch.expiry_warn_last_error ?? "").trim().slice(0, 200)
          : cur.expiry_warn_last_error,
      expiry_warn_error_day:
        patch.expiry_warn_error_day !== undefined
          ? String(patch.expiry_warn_error_day ?? "").trim().slice(0, 10)
          : cur.expiry_warn_error_day,
      connection_profile:
        patch.connection_profile !== undefined
          ? String(patch.connection_profile).toLowerCase() === "reality"
            ? "reality"
            : "legacy"
          : cur.connection_profile,
      is_test_subscription:
        patch.is_test_subscription !== undefined
          ? patch.is_test_subscription === 1
            ? 1
            : 0
          : cur.is_test_subscription,
      exclude_from_revenue:
        patch.exclude_from_revenue !== undefined
          ? patch.exclude_from_revenue === 1
            ? 1
            : 0
          : cur.exclude_from_revenue,
      extra_vless_links:
        patch.extra_vless_links !== undefined
          ? normalizeExtraVlessLinks(patch.extra_vless_links)
          : cur.extra_vless_links,
      updated_at: new Date().toISOString(),
    }, deployedIds);
    store.users[i] = merged;
    out = merged;
  }
  if (out) persistStore(store, opts?.deferPersist);
  return out;
}

/** Пересчитывает blocked у устройств после изменения лимита. */
export function reconcileAllUsersDeviceSlots(): number {
  let changed = 0;
  mutate((store) => {
    const deployedIds = deployedIdsFromServerRows(store.servers);
    for (let i = 0; i < store.users.length; i++) {
      const cur = store.users[i]!;
      if (!isDeviceLimitActiveForUser(cur)) continue;
      const reconciled = reconcileUserDeviceSlots(cur);
      const prev = JSON.stringify(cur.device_slots ?? []);
      const next = JSON.stringify(reconciled);
      if (prev === next) continue;
      store.users[i] = normalizeUser(
        { ...cur, device_slots: reconciled, updated_at: new Date().toISOString() },
        deployedIds,
      );
      changed++;
    }
  });
  return changed;
}

/** Пересчитывает blocked у одной подписки и сохраняет. */
export function refreshUserDeviceSlotsReconcile(userId: number): UserRow | undefined {
  let out: UserRow | undefined;
  mutate((store) => {
    const i = store.users.findIndex((u) => u.id === userId);
    if (i === -1) return;
    const cur = store.users[i]!;
    if (!isDeviceLimitActiveForUser(cur)) {
      out = cur;
      return;
    }
    const reconciled = reconcileUserDeviceSlots(cur);
    const deployedIds = deployedIdsFromServerRows(store.servers);
    const next = normalizeUser(
      { ...cur, device_slots: reconciled, updated_at: new Date().toISOString() },
      deployedIds,
    );
    store.users[i] = next;
    out = next;
  });
  return out;
}

function measureDeviceSlotsTouchDiff(
  userId: number,
  prevSlots: UserDeviceSlot[],
  nextSlots: UserDeviceSlot[],
  nowMs: number,
): { materiallyChanged: boolean; structuralChanged: boolean; maxPersistedAgeMs: number; touchedSlotKeys: string[] } {
  const prevById = new Map(prevSlots.map((s) => [s.id, s]));
  let structuralChanged = prevSlots.length !== nextSlots.length;
  let materiallyChanged = structuralChanged;
  let maxPersistedAgeMs = 0;
  const touchedSlotKeys: string[] = [];

  for (let idx = 0; idx < nextSlots.length; idx++) {
    const n = nextSlots[idx]!;
    const p = prevById.get(n.id);
    if (!p) {
      structuralChanged = true;
      materiallyChanged = true;
      touchedSlotKeys.push(`${userId}:${n.id}`);
      continue;
    }
    if (
      prevSlots[idx]?.id !== n.id ||
      p.active !== n.active ||
      p.blocked !== n.blocked ||
      (p.deleted_at || "") !== (n.deleted_at || "")
    ) {
      structuralChanged = true;
      materiallyChanged = true;
    } else if (
      p.last_ip !== n.last_ip ||
      p.user_agent !== n.user_agent ||
      p.device_name !== n.device_name ||
      p.device_type !== n.device_type ||
      p.label !== n.label
    ) {
      materiallyChanged = true;
    }
    if (p.last_seen_at !== n.last_seen_at || materiallyChanged) {
      const slotKey = `${userId}:${n.id}`;
      touchedSlotKeys.push(slotKey);
      const prevPersisted = lastDeviceTouchPersistAt.get(slotKey) ?? Date.parse(p.last_seen_at || "");
      const age = Number.isFinite(prevPersisted) ? Math.max(0, nowMs - prevPersisted) : DEVICE_TOUCH_PERSIST_INTERVAL_MS;
      if (age > maxPersistedAgeMs) maxPersistedAgeMs = age;
    }
  }
  return { materiallyChanged, structuralChanged, maxPersistedAgeMs, touchedSlotKeys };
}

/** Проверка лимита устройств по UUID (?did=); при успехе обновляет last_seen у слота. */
export function touchDeviceLimitForUser(
  userId: number,
  deviceId: string,
  opts?: {
    requestIp?: string;
    userAgent?: string;
    deviceName?: string;
    matchedBy?: string;
    globalEnabled?: boolean;
    deferPersist?: boolean;
  },
): { allowed: boolean; user?: UserRow; reason?: string } {
  const store = readStore();
  const i = store.users.findIndex((u) => u.id === userId);
  if (i === -1) return { allowed: true };
  const cur = store.users[i]!;
  if (!isDeviceLimitActiveForUser(cur)) {
    return { allowed: true, user: cur };
  }
  const globalSettings = getDeviceLimitSettings();
  const evalResult = evaluateDeviceLimitAccess(cur, deviceId, {
    requestIp: opts?.requestIp,
    userAgent: opts?.userAgent,
    deviceName: opts?.deviceName,
    defaultSlots: globalSettings.default_slots,
  });
  if (evalResult.eventType) {
    appendDeviceLimitEvent({
      user_id: cur.id,
      subscription_id: cur.id,
      device_id: normalizeDeviceId(deviceId),
      event_type: evalResult.eventType,
      message: evalResult.reason ?? evalResult.eventType,
      metadata_json: JSON.stringify({ matched_by: opts?.matchedBy ?? "unknown" }),
    });
  }
  const deployedIds = deployedIdsFromServerRows(store.servers);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (!evalResult.allowed) {
    const reconciled = reconcileUserDeviceSlots({ ...cur, device_slots: evalResult.slots });
    const blocked = normalizeUser({ ...cur, device_slots: reconciled, updated_at: nowIso }, deployedIds);
    store.users[i] = blocked;
    writeStore(store);
    return { allowed: false, user: blocked, reason: evalResult.reason };
  }
  if (evalResult.reason === "no_device_fingerprint" && !evalResult.eventType) {
    return { allowed: true, user: cur, reason: evalResult.reason };
  }

  const reconciled = reconcileUserDeviceSlots({ ...cur, device_slots: evalResult.slots });
  const rid = normalizeDeviceId(deviceId);
  const hit = reconciled.find((s) => s.id === rid);
  const next = normalizeUser(
    { ...cur, device_slots: reconciled, updated_at: nowIso },
    deployedIds,
  );
  store.users[i] = next;
  if (hit?.blocked === 1) {
    writeStore(store);
    return { allowed: false, user: next, reason: "over_limit" };
  }

  const diff = measureDeviceSlotsTouchDiff(cur.id, cur.device_slots ?? [], reconciled, nowMs);
  if (!isDbTestEnv && !evalResult.eventType) {
    if (!diff.materiallyChanged && diff.maxPersistedAgeMs < DEVICE_TOUCH_PERSIST_INTERVAL_MS) {
      // В памяти last_seen_at уже обновлён; для частых обновлений Happ не дергаем синхронно MariaDB.
      return { allowed: true, user: next };
    }
    if (opts?.deferPersist && !diff.structuralChanged) {
      for (const k of diff.touchedSlotKeys) lastDeviceTouchPersistAt.set(k, nowMs);
      scheduleDeferredStoreWrite();
      return { allowed: true, user: next };
    }
  }
  for (const k of diff.touchedSlotKeys) lastDeviceTouchPersistAt.set(k, nowMs);
  writeStore(store);
  return { allowed: true, user: next };
}

export function addUserDeviceSlot(
  userId: number,
  label?: string,
): { slot?: UserDeviceSlot; user?: UserRow; error?: string } {
  let result: { slot?: UserDeviceSlot; user?: UserRow; error?: string } = { error: "not_found" };
  const globalSettings = getDeviceLimitSettings();
  mutate((store) => {
    const i = store.users.findIndex((u) => u.id === userId);
    if (i === -1) return;
    let cur = store.users[i]!;
    if (!isDeviceLimitActiveForUser(cur)) {
      result = { error: "device_limit_disabled" };
      return;
    }
    const slots = normalizeDeviceSlots(cur.device_slots);
    const active = activeDeviceSlots(slots);
    const calcSettings = { enabled: true as const, default_slots: globalSettings.default_slots };
    const limit = userDeviceTotalLimit(cur, calcSettings);
    if (active.length >= limit) {
      result = { error: "device_limit_full", user: cur };
      return;
    }
    const slot = newDeviceSlot(label?.trim() || `Устройство ${slots.length + 1}`);
    const deployedIds = deployedIdsFromServerRows(store.servers);
    const next = normalizeUser(
      { ...cur, device_slots: [...slots, slot], updated_at: new Date().toISOString() },
      deployedIds,
    );
    store.users[i] = next;
    result = { slot, user: next };
  });
  return result;
}

export function removeUserDeviceSlot(userId: number, deviceId: string): UserRow | undefined {
  let out: UserRow | undefined;
  mutate((store) => {
    const i = store.users.findIndex((u) => u.id === userId);
    if (i === -1) return;
    const cur = store.users[i]!;
    const id = normalizeDeviceId(deviceId);
    const now = new Date().toISOString();
    const slots = normalizeDeviceSlots(cur.device_slots);
    const idx = slots.findIndex((s) => s.id === id);
    if (idx < 0) {
      out = cur;
      return;
    }
    const nextSlots = [...slots];
    nextSlots[idx] = { ...nextSlots[idx]!, active: 0, deleted_at: now };
    appendDeviceLimitEvent({
      user_id: cur.id,
      subscription_id: cur.id,
      device_id: id,
      event_type: "device_removed",
      message: `Устройство удалено: ${nextSlots[idx]!.device_name}`,
      metadata_json: "{}",
    });
    const deployedIds = deployedIdsFromServerRows(store.servers);
    const next = normalizeUser({ ...cur, device_slots: nextSlots, updated_at: now }, deployedIds);
    store.users[i] = next;
    out = next;
  });
  return out;
}

export function renameUserDeviceSlot(userId: number, deviceId: string, name: string): UserRow | undefined {
  let out: UserRow | undefined;
  mutate((store) => {
    const i = store.users.findIndex((u) => u.id === userId);
    if (i === -1) return;
    const cur = store.users[i]!;
    const id = normalizeDeviceId(deviceId);
    const label = String(name ?? "").trim().slice(0, 64);
    if (!label) return;
    const slots = normalizeDeviceSlots(cur.device_slots);
    const idx = slots.findIndex((s) => s.id === id && !s.deleted_at);
    if (idx < 0) return;
    const nextSlots = [...slots];
    nextSlots[idx] = { ...nextSlots[idx]!, label, device_name: label };
    appendDeviceLimitEvent({
      user_id: cur.id,
      subscription_id: cur.id,
      device_id: id,
      event_type: "device_renamed",
      message: `Переименовано: ${label}`,
      metadata_json: "{}",
    });
    const deployedIds = deployedIdsFromServerRows(store.servers);
    const next = normalizeUser({ ...cur, device_slots: nextSlots, updated_at: new Date().toISOString() }, deployedIds);
    store.users[i] = next;
    out = next;
  });
  return out;
}

export function addAdminDeviceExtraSlots(
  userId: number,
  slotsCount: number,
  comment?: string,
): UserRow | undefined {
  let out: UserRow | undefined;
  mutate((store) => {
    const i = store.users.findIndex((u) => u.id === userId);
    if (i === -1) return;
    const cur = store.users[i]!;
    const add = Math.max(1, Math.floor(Number(slotsCount) || 1));
    const deployedIds = deployedIdsFromServerRows(store.servers);
    const next = normalizeUser(
      {
        ...cur,
        device_extra_slots: Math.max(0, Math.floor(Number(cur.device_extra_slots) || 0)) + add,
        updated_at: new Date().toISOString(),
      },
      deployedIds,
    );
    store.users[i] = next;
    out = next;
    appendDeviceLimitEvent({
      user_id: cur.id,
      subscription_id: cur.id,
      device_id: "",
      event_type: "admin_slot_added",
      message: `Админ добавил ${add} слот(ов)${comment ? `: ${comment}` : ""}`,
      metadata_json: JSON.stringify({ slots: add }),
    });
  });
  return out;
}

/**
 * Задать базовый лимит мест подписки (`device_limit_count`).
 * Докупка (`device_extra_slots`) не меняется — итого = база + докупка.
 */
export function setAdminDeviceLimitTotal(
  userId: number,
  baseSlots: number,
  comment?: string,
): UserRow | undefined {
  let out: UserRow | undefined;
  mutate((store) => {
    const i = store.users.findIndex((u) => u.id === userId);
    if (i === -1) return;
    const cur = store.users[i]!;
    const base = Math.max(1, Math.min(50, Math.floor(Number(baseSlots) || 1)));
    const prevBase = Math.max(1, Math.floor(Number(cur.device_limit_count) || 1));
    const extra = Math.max(0, Math.floor(Number(cur.device_extra_slots) || 0));
    const deployedIds = deployedIdsFromServerRows(store.servers);
    let next = normalizeUser(
      {
        ...cur,
        device_limit_count: base,
        updated_at: new Date().toISOString(),
      },
      deployedIds,
    );
    if (isDeviceLimitActiveForUser(next)) {
      next = normalizeUser(
        { ...next, device_slots: reconcileUserDeviceSlots(next), updated_at: new Date().toISOString() },
        deployedIds,
      );
    }
    store.users[i] = next;
    out = next;
    const total = base + extra;
    appendDeviceLimitEvent({
      user_id: cur.id,
      subscription_id: cur.id,
      device_id: "",
      event_type: "admin_limit_set",
      message:
        `Админ задал базовый лимит ${base} (итого ${total} = база ${base} + докупка ${extra}` +
        (prevBase !== base ? `, было база ${prevBase}` : "") +
        `)${comment ? `: ${comment}` : ""}`,
      metadata_json: JSON.stringify({ base, prev_base: prevBase, extra, total }),
    });
  });
  return out;
}

export function resetUserDeviceSlots(userId: number): UserRow | undefined {
  let out: UserRow | undefined;
  mutate((store) => {
    const i = store.users.findIndex((u) => u.id === userId);
    if (i === -1) return;
    const cur = store.users[i]!;
    const deployedIds = deployedIdsFromServerRows(store.servers);
    const next = normalizeUser({ ...cur, device_slots: [], updated_at: new Date().toISOString() }, deployedIds);
    store.users[i] = next;
    out = next;
  });
  return out;
}

/**
 * Сбросить количество устройств пользователя к начальному значению по тарифу:
 * - device_limit_count выставляется по тарифу (initialLimit)
 * - device_extra_slots сбрасывается в 0
 * - device_slots очищаются (по умолчанию), чтобы пользователю были доступны все слоты по тарифу
 */
export function resetUserDeviceLimitToInitial(
  userId: number,
  initialLimit: number,
  opts?: {
    planTitle?: string;
    clearDevices?: boolean;
    comment?: string;
  },
): UserRow | undefined {
  let out: UserRow | undefined;
  mutate((store) => {
    const i = store.users.findIndex((u) => u.id === userId);
    if (i === -1) return;
    const cur = store.users[i]!;
    const base = Math.max(1, Math.min(50, Math.floor(Number(initialLimit) || 1)));
    const prevBase = Math.max(1, Math.floor(Number(cur.device_limit_count) || 1));
    const prevExtra = Math.max(0, Math.floor(Number(cur.device_extra_slots) || 0));
    const clearDevices = opts?.clearDevices !== false;
    const deployedIds = deployedIdsFromServerRows(store.servers);
    let next = normalizeUser(
      {
        ...cur,
        device_limit_count: base,
        device_extra_slots: 0,
        device_slots: clearDevices ? [] : cur.device_slots,
        updated_at: new Date().toISOString(),
      },
      deployedIds,
    );
    if (!clearDevices && isDeviceLimitActiveForUser(next)) {
      next = normalizeUser(
        { ...next, device_slots: reconcileUserDeviceSlots(next), updated_at: new Date().toISOString() },
        deployedIds,
      );
    }
    store.users[i] = next;
    out = next;
    const planTitle = opts?.planTitle || "тариф";
    appendDeviceLimitEvent({
      user_id: cur.id,
      subscription_id: cur.id,
      device_id: "",
      event_type: "admin_limit_set",
      message:
        `Сброс количества устройств к начальному по тарифу (${planTitle}): лимит ${base}` +
        (prevBase !== base ? `, было базовых ${prevBase}` : "") +
        (prevExtra > 0 ? `, сброшено доп. слотов: ${prevExtra}` : "") +
        (clearDevices ? `, список устройств очищен (доступно ${base} из ${base})` : "") +
        (opts?.comment ? `: ${opts.comment}` : ""),
      metadata_json: JSON.stringify({
        base,
        prev_base: prevBase,
        prev_extra: prevExtra,
        extra: 0,
        total: base,
        clear_devices: clearDevices,
        plan_title: planTitle,
      }),
    });
  });
  return out;
}

/**
 * Включает лимит у всех подписок (scope=all).
 * Базу (`device_limit_count`) ставит из default_slots только при первом включении — кастомные базы не перетирает.
 */
export function syncAllUsersDeviceLimitFromGlobal(defaultSlots: number): number {
  let changed = 0;
  mutate((store) => {
    const deployedIds = deployedIdsFromServerRows(store.servers);
    const slots = Math.max(1, Math.floor(Number(defaultSlots) || 1));
    for (let i = 0; i < store.users.length; i++) {
      const cur = store.users[i]!;
      if (cur.is_test_subscription === 1) continue;
      const wasEnabled = cur.device_limit_enabled === 1;
      if (wasEnabled) continue;
      store.users[i] = normalizeUser(
        {
          ...cur,
          device_limit_enabled: 1,
          device_limit_count: Math.max(1, Math.floor(Number(cur.device_limit_count) || slots)),
          updated_at: new Date().toISOString(),
        },
        deployedIds,
      );
      changed++;
    }
  });
  return changed;
}

/** @deprecated use syncAllUsersDeviceLimitFromGlobal */
export function applyGlobalDeviceLimitToAllUsers(defaultSlots: number): number {
  return syncAllUsersDeviceLimitFromGlobal(defaultSlots);
}

/** Включает лимит устройств у подписки; базу из default_slots ставит только при первом включении. */
export function ensureUserDeviceLimitWhenGlobalEnabled(userId: number, defaultSlots: number): UserRow | undefined {
  let out: UserRow | undefined;
  mutate((store) => {
    const i = store.users.findIndex((u) => u.id === userId);
    if (i === -1) return;
    const cur = store.users[i]!;
    if (cur.is_test_subscription === 1) {
      out = cur;
      return;
    }
    if (cur.device_limit_enabled === 1) {
      out = cur;
      return;
    }
    const slots = Math.max(1, Math.floor(Number(defaultSlots) || 1));
    const curCount = Math.floor(Number(cur.device_limit_count) || 0);
    const deployedIds = deployedIdsFromServerRows(store.servers);
    const next = normalizeUser(
      {
        ...cur,
        device_limit_enabled: 1,
        device_limit_count: curCount >= 1 ? curCount : slots,
        updated_at: new Date().toISOString(),
      },
      deployedIds,
    );
    store.users[i] = next;
    out = next;
  });
  return out;
}

export function activateDeviceSlotPurchaseForUser(
  userId: number,
  slotsCount: number,
  paymentId: string,
): UserRow | undefined {
  let out: UserRow | undefined;
  mutate((store) => {
    const i = store.users.findIndex((u) => u.id === userId);
    if (i === -1) return;
    const cur = store.users[i]!;
    const add = Math.max(1, Math.floor(Number(slotsCount) || 1));
    const deployedIds = deployedIdsFromServerRows(store.servers);
    const next = normalizeUser(
      {
        ...cur,
        device_limit_enabled: 1,
        device_extra_slots: Math.max(0, Math.floor(Number(cur.device_extra_slots) || 0)) + add,
        updated_at: new Date().toISOString(),
      },
      deployedIds,
    );
    store.users[i] = next;
    out = next;
    appendDeviceLimitEvent({
      user_id: cur.id,
      subscription_id: cur.id,
      device_id: "",
      event_type: "device_slot_purchase_paid",
      message: `Оплачено +${add} мест, payment=${paymentId}`,
      metadata_json: JSON.stringify({ payment_id: paymentId, slots: add }),
    });
  });
  return out;
}

export { applyUsersTrafficSnapshot, deleteUser } from "./usersTrafficAndMaintenance.js";

export function clientUuidsForServer(serverUuid: string | null): string[] {
  const u = new Set<string>();
  if (serverUuid) u.add(serverUuid);
  for (const row of readStore().users) {
    if (userAllowedOnServers(row)) u.add(row.vless_uuid);
  }
  return [...u];
}

export function repairBrokenSubTokens(): void {
  const store = readStore();
  const used = new Set(store.users.map((u) => u.sub_token));
  let changed = false;
  for (let i = 0; i < store.users.length; i++) {
    if (!isLegacyAutoHexSubToken(store.users[i].sub_token)) continue;
    let sub: string;
    do {
      sub = randomSubToken();
    } while (used.has(sub));
    used.add(sub);
    store.users[i] = normalizeUser({
      ...store.users[i],
      sub_token: sub,
      updated_at: new Date().toISOString(),
    });
    changed = true;
  }
  if (changed) writeStore(store);
}

/** У клиентов без Reality подставить параметры с «эталонного» пользователя (один inbound). */
export function repairUsersRealityFromPeers(): void {
  const store = readStore();
  const tmpl = templateRealityFromPeers(store.users);
  if (!tmpl) return;
  let changed = false;
  for (let i = 0; i < store.users.length; i++) {
    const u = store.users[i];
    if ((u.reality_pbk ?? "").trim()) continue;
    store.users[i] = normalizeUser({
      ...u,
      reality_pbk: tmpl.reality_pbk,
      reality_fp: tmpl.reality_fp,
      reality_sni: tmpl.reality_sni,
      reality_sid: tmpl.reality_sid,
      reality_spx: tmpl.reality_spx,
      remote_port: tmpl.remote_port != null ? tmpl.remote_port : u.remote_port,
      updated_at: new Date().toISOString(),
    });
    changed = true;
  }
  if (changed) writeStore(store);
}

