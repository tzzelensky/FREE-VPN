import { localYmdInTz } from "./projectTime.js";
import { resolveDataPath } from "./runtimePaths.js";
import path from "node:path";
import fs from "node:fs";
import { atomicWrite } from "./documentStorage.js";

const dataPath = resolveDataPath();

function getStorePath(): string {
  return process.env.RU_VPN_STORE_PATH ?? path.join(path.dirname(dataPath), "ru_vpn_store.json");
}

export type RuVpnGeneratedConfig = {
  uuid: string;
  tg_id: number;
  username?: string;
  created_at: string;
  vless_uri: string;
};

export type RuVpnStoreData = {
  daily_usage: Record<string, { count: number; last_at: string }>;
  configs: RuVpnGeneratedConfig[];
};

function emptyStore(): RuVpnStoreData {
  return {
    daily_usage: {},
    configs: [],
  };
}

let memoryStore: RuVpnStoreData | null = null;

function loadStore(): RuVpnStoreData {
  if (memoryStore) return memoryStore;
  const p = getStorePath();
  try {
    if (fs.existsSync(p)) {
      const raw = JSON.parse(fs.readFileSync(p, "utf-8"));
      memoryStore = {
        daily_usage: raw.daily_usage || {},
        configs: Array.isArray(raw.configs) ? raw.configs : [],
      };
      return memoryStore;
    }
  } catch (e) {
    console.error("[ruVpnStore] Failed to load store, backing up corrupt file:", e);
    try {
      if (fs.existsSync(p)) fs.copyFileSync(p, `${p}.corrupt.${Date.now()}`);
    } catch {
      /* ignore backup error */
    }
  }
  memoryStore = emptyStore();
  return memoryStore;
}

function pruneOldDailyUsage(store: RuVpnStoreData): void {
  const cutoffMs = Date.now() - 7 * 86_400_000;
  for (const [k, v] of Object.entries(store.daily_usage)) {
    const ts = Date.parse(v?.last_at ?? "");
    if (!Number.isFinite(ts) || ts < cutoffMs) {
      delete store.daily_usage[k];
    }
  }
}

function saveStore(): void {
  if (!memoryStore) return;
  pruneOldDailyUsage(memoryStore);
  const p = getStorePath();
  try {
    atomicWrite(p, JSON.stringify(memoryStore, null, 2));
  } catch (e) {
    console.error("[ruVpnStore] Failed to save store:", e);
  }
}

const MAX_CONFIGS_PER_DAY = 5;

export function getRuVpnUsageToday(tgId: number): number {
  const store = loadStore();
  const dayKey = `${tgId}_${localYmdInTz(Date.now())}`;
  return store.daily_usage[dayKey]?.count ?? 0;
}

export function canRequestRuVpn(tgId: number): boolean {
  return getRuVpnUsageToday(tgId) < MAX_CONFIGS_PER_DAY;
}

export function recordRuVpnGeneration(params: {
  tgId: number;
  username?: string;
  uuid: string;
  vlessUri: string;
}): { count: number; remaining: number } {
  const store = loadStore();
  const dayKey = `${params.tgId}_${localYmdInTz(Date.now())}`;
  const current = store.daily_usage[dayKey]?.count ?? 0;
  const newCount = current + 1;

  store.daily_usage[dayKey] = {
    count: newCount,
    last_at: new Date().toISOString(),
  };

  store.configs.unshift({
    uuid: params.uuid,
    tg_id: params.tgId,
    username: params.username,
    created_at: new Date().toISOString(),
    vless_uri: params.vlessUri,
  });

  if (store.configs.length > 500) {
    store.configs = store.configs.slice(0, 500);
  }

  saveStore();

  return {
    count: newCount,
    remaining: Math.max(0, MAX_CONFIGS_PER_DAY - newCount),
  };
}

export function resetRuVpnStoreForTests(): void {
  memoryStore = emptyStore();
  const p = getStorePath();
  try {
    if (fs.existsSync(p)) fs.unlinkSync(p);
  } catch {}
}
