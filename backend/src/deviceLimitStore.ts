import { resolveDataPath } from "./runtimePaths.js";
import fs from "node:fs";
import path from "node:path";
import { storageMode } from "./documentStorage.js";
import {
  defaultDeviceLimitSettings,
  normalizeDeviceLimitSettings,
  type DeviceLimitSettings,
} from "./deviceLimitSettings.js";
import {
  newDeviceLimitEvent,
  normalizeDeviceLimitEvents,
  type DeviceLimitEventRow,
} from "./deviceLimitEvents.js";
import {
  newDeviceSlotPurchase,
  normalizeDeviceSlotPurchases,
  type DeviceSlotPurchaseRow,
} from "./deviceSlotPurchases.js";
import { SplitStore } from "./splitStore.js";

const dataPath = resolveDataPath();

function storePath(): string {
  return process.env.DEVICE_LIMIT_STORE_PATH ?? path.join(path.dirname(dataPath), "device_limit_store.json");
}

type DeviceLimitStoreFile = {
  settings: DeviceLimitSettings;
  purchases: DeviceSlotPurchaseRow[];
  events: DeviceLimitEventRow[];
  recent_sub_hits?: Record<string, RecentSubscriptionDeviceHit>;
};

export type RecentSubscriptionDeviceHit = {
  ip: string;
  ua: string;
  did: string;
  at: string;
};

function emptyFile(): DeviceLimitStoreFile {
  return {
    settings: defaultDeviceLimitSettings(),
    purchases: [],
    events: [],
    recent_sub_hits: {},
  };
}

function parseFile(raw: Record<string, unknown> | null): DeviceLimitStoreFile {
  if (!raw) return emptyFile();
  const parsed = raw as Partial<DeviceLimitStoreFile>;
  return {
    settings: normalizeDeviceLimitSettings(parsed.settings),
    purchases: normalizeDeviceSlotPurchases(parsed.purchases),
    events: normalizeDeviceLimitEvents(parsed.events),
    recent_sub_hits:
      parsed.recent_sub_hits && typeof parsed.recent_sub_hits === "object" ? parsed.recent_sub_hits : {},
  };
}

const split = new SplitStore<DeviceLimitStoreFile>({
  doc: "device_limit_store",
  filePath: storePath,
  parse: parseFile,
});

const isTestEnv = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);
const RECENT_HIT_PERSIST_INTERVAL_MS = 5 * 60_000;
let storeCache: { mtimeMs: number; store: DeviceLimitStoreFile } | null = null;
let deferredFlushTimer: ReturnType<typeof setTimeout> | null = null;
const lastPersistedHitAtByUser = new Map<string, number>();

export function invalidateDeviceLimitStoreCache(): void {
  if (deferredFlushTimer) {
    clearTimeout(deferredFlushTimer);
    deferredFlushTimer = null;
  }
  storeCache = null;
  lastPersistedHitAtByUser.clear();
}

function storeMtime(): number {
  if (storageMode() === "mysql") return 0;
  const p = storePath();
  return fs.existsSync(p) ? fs.statSync(p).mtimeMs : -1;
}

function readFile(): DeviceLimitStoreFile {
  const mtimeMs = storeMtime();
  if (storeCache && storeCache.mtimeMs === mtimeMs) return storeCache.store;
  const store = split.read();
  storeCache = { mtimeMs, store };
  return store;
}

function writeFile(data: DeviceLimitStoreFile): void {
  if (deferredFlushTimer) {
    clearTimeout(deferredFlushTimer);
    deferredFlushTimer = null;
  }
  split.write(data);
  storeCache = { mtimeMs: storeMtime(), store: data };
}

function scheduleDeferredWrite(): void {
  if (deferredFlushTimer) return;
  deferredFlushTimer = setTimeout(() => {
    deferredFlushTimer = null;
    void split.writeAsync(readFile());
  }, 250);
  deferredFlushTimer.unref?.();
}

function mutate(fn: (store: DeviceLimitStoreFile) => void): void {
  const store = readFile();
  fn(store);
  writeFile(store);
}

export function getDeviceLimitSettings(): DeviceLimitSettings {
  return readFile().settings;
}

export function setDeviceLimitSettings(patch: Partial<DeviceLimitSettings>): DeviceLimitSettings {
  let out = getDeviceLimitSettings();
  mutate((store) => {
    store.settings = normalizeDeviceLimitSettings({
      ...store.settings,
      ...patch,
      updated_at: new Date().toISOString(),
    });
    out = store.settings;
  });
  return out;
}

export function appendDeviceLimitEvent(
  input: Omit<DeviceLimitEventRow, "id" | "created_at"> & { id?: string },
): DeviceLimitEventRow {
  const row = newDeviceLimitEvent(input);
  mutate((store) => {
    store.events.unshift(row);
    if (store.events.length > 5000) store.events.length = 5000;
  });
  return row;
}

export function listDeviceLimitEvents(limit = 200): DeviceLimitEventRow[] {
  return readFile().events.slice(0, Math.max(1, Math.min(2000, limit)));
}

export function createDeviceSlotPurchaseRecord(
  input: Omit<DeviceSlotPurchaseRow, "id" | "created_at" | "updated_at" | "activated_at"> & {
    id?: string;
    activated_at?: string;
  },
): DeviceSlotPurchaseRow {
  const row = newDeviceSlotPurchase(input);
  mutate((store) => {
    store.purchases.unshift(row);
  });
  return row;
}

export function updateDeviceSlotPurchase(
  id: string,
  patch: Partial<Pick<DeviceSlotPurchaseRow, "status" | "activated_at" | "updated_at">>,
): DeviceSlotPurchaseRow | undefined {
  let out: DeviceSlotPurchaseRow | undefined;
  mutate((store) => {
    const i = store.purchases.findIndex((p) => p.id === id);
    if (i < 0) return;
    const cur = store.purchases[i]!;
    const next: DeviceSlotPurchaseRow = {
      ...cur,
      ...patch,
      updated_at: patch.updated_at ?? new Date().toISOString(),
    };
    store.purchases[i] = next;
    out = next;
  });
  return out;
}

export function findDeviceSlotPurchaseByPaymentId(paymentId: string): DeviceSlotPurchaseRow | undefined {
  const id = String(paymentId ?? "").trim();
  return readFile().purchases.find((p) => p.payment_id === id);
}

export function listDeviceSlotPurchases(limit = 500): DeviceSlotPurchaseRow[] {
  return readFile().purchases.slice(0, Math.max(1, Math.min(5000, limit)));
}

/** Последний запрос подписки с UA (для имени устройства после миграции). */
export function setRecentSubscriptionDeviceHit(
  userId: number,
  hit: { ip: string; ua: string; did: string },
  opts?: { deferPersist?: boolean },
): void {
  const ua = String(hit.ua ?? "").trim();
  if (!ua) return;
  const ip = String(hit.ip ?? "").trim();
  const did = String(hit.did ?? "").trim();
  const key = String(userId);
  const store = readFile();
  if (!store.recent_sub_hits) store.recent_sub_hits = {};
  const prev = store.recent_sub_hits[key];
  const nowMs = Date.now();
  const prevPersistedMs = lastPersistedHitAtByUser.get(key) ?? (prev ? Date.parse(prev.at || "") : 0);
  const sameIdentity = Boolean(prev && prev.ip === ip && prev.ua === ua && prev.did === did);
  const skipPersist =
    !isTestEnv && sameIdentity && Number.isFinite(prevPersistedMs) && nowMs - prevPersistedMs < RECENT_HIT_PERSIST_INTERVAL_MS;

  store.recent_sub_hits[key] = {
    ip,
    ua,
    did,
    at: new Date(nowMs).toISOString(),
  };

  if (skipPersist) return;
  lastPersistedHitAtByUser.set(key, nowMs);
  if (opts?.deferPersist && !isTestEnv) {
    scheduleDeferredWrite();
    return;
  }
  writeFile(store);
}

export function getRecentSubscriptionDeviceHit(userId: number): RecentSubscriptionDeviceHit | null {
  const hit = readFile().recent_sub_hits?.[String(userId)];
  if (!hit?.ua?.trim()) return null;
  const at = Date.parse(hit.at || "");
  if (!Number.isFinite(at) || Date.now() - at > 30 * 24 * 3600_000) return null;
  return hit;
}

/** Пакетная карта свежих device-хитов за один readFile() вместо N чтений в списке пользователей. */
export function getRecentSubscriptionDeviceHitMap(now = Date.now()): Map<number, RecentSubscriptionDeviceHit> {
  const out = new Map<number, RecentSubscriptionDeviceHit>();
  const hits = readFile().recent_sub_hits;
  if (!hits) return out;
  const cutoff = now - 30 * 24 * 3600_000;
  for (const [k, hit] of Object.entries(hits)) {
    const id = Math.floor(Number(k));
    if (!Number.isFinite(id) || id <= 0) continue;
    if (!hit?.ua?.trim()) continue;
    const at = Date.parse(hit.at || "");
    if (!Number.isFinite(at) || at < cutoff) continue;
    out.set(id, hit);
  }
  return out;
}

export type DeviceLimitOverviewStats = {
  users_with_limit: number;
  total_devices: number;
  active_devices: number;
  users_at_limit: number;
  purchased_extra_slots: number;
  purchase_revenue_rub: number;
};

export function countDeviceLimitBlockedAttempts(): number {
  return readFile().events.filter(
    (e) =>
      e.event_type === "device_limit_reached" ||
      e.event_type === "subscription_blocked_by_device_limit",
  ).length;
}

export { type DeviceLimitSettings, type DeviceLimitEventRow, type DeviceSlotPurchaseRow };
