import { resolveDataPath } from "./runtimePaths.js";
import path from "node:path";
import fs from "node:fs";
import { encryptSecret, decryptSecret } from "./crypto.js";
import { atomicWrite } from "./documentStorage.js";
import type {
  BotHunterAccountHealthStatus,
  BotHunterMtprotoAccount,
  BotHunterSearchLogEntry,
  BotHunterSettings,
  TrialBotCandidate,
  TrialBotHarvestedResult,
} from "./botHunterTypes.js";
import {
  clampSeenRetryDays,
  computeNextMtprotoAccountHealth,
  DEFAULT_SEEN_RETRY_DAYS,
  isMtprotoAccountHealthy,
  isSeenEntryBlocked,
  MAX_SEARCH_QUERIES_POOL,
  mergeSeenEntry,
  notifyMtprotoAuthDead,
  resolveSeenRetryMs,
  summarizeSeenBots,
} from "./botHunterAutonomy.js";

const dataPath = resolveDataPath();

export const MAX_BOT_HUNTER_ACCOUNTS = 10;

function getStorePath(): string {
  return (
    process.env.BOT_HUNTER_STORE_PATH ??
    path.join(path.dirname(dataPath), "trial_bot_hunter_store.json")
  );
}

export function normalizeBotHunterAccounts(
  rawAccounts: unknown,
  legacy: {
    tg_api_id: number | null;
    tg_api_hash: string;
    tg_session_string: string;
    tg_phone: string;
  },
): BotHunterMtprotoAccount[] {
  if (Array.isArray(rawAccounts)) {
    const usedIds = new Set<string>();
    const out: BotHunterMtprotoAccount[] = [];
    for (let idx = 0; idx < rawAccounts.length && out.length < MAX_BOT_HUNTER_ACCOUNTS; idx++) {
      const it = (rawAccounts[idx] ?? {}) as Record<string, unknown>;
      let id = String(it.id ?? "").trim() || `acc-${idx + 1}`;
      while (usedIds.has(id)) {
        id = `${id}-${idx + 1}`;
      }
      usedIds.add(id);
      const tg_phone = typeof it.tg_phone === "string" ? it.tg_phone.trim() : "";
      const rawLabel = typeof it.label === "string" ? it.label.trim() : "";
      const label = rawLabel || tg_phone || `Аккаунт ${idx + 1}`;
      const rawApiId =
        typeof it.tg_api_id === "number"
          ? it.tg_api_id
          : it.tg_api_id
            ? Number(it.tg_api_id)
            : null;
      const tg_api_id =
        it.tg_api_id === null
          ? null
          : typeof rawApiId === "number" && Number.isFinite(rawApiId) && rawApiId > 0
            ? rawApiId
            : legacy.tg_api_id;
      const tg_api_hash =
        typeof it.tg_api_hash === "string"
          ? it.tg_api_hash.trim()
          : legacy.tg_api_hash;
      const tg_session_string =
        typeof it.tg_session_string === "string" ? it.tg_session_string.trim() : "";
      const enabled = it.enabled !== false;
      const healthRaw = String(it.health_status ?? "").trim();
      const health_status: BotHunterAccountHealthStatus | undefined =
        healthRaw === "ok" || healthRaw === "flood_wait" || healthRaw === "auth_dead"
          ? healthRaw
          : undefined;
      out.push({
        id,
        label,
        tg_api_id,
        tg_api_hash,
        tg_session_string,
        tg_phone,
        enabled,
        ...(health_status ? { health_status } : {}),
        ...(typeof it.flood_wait_until === "string" || it.flood_wait_until === null
          ? { flood_wait_until: it.flood_wait_until }
          : {}),
        ...(typeof it.last_error === "string" || it.last_error === null
          ? { last_error: it.last_error }
          : {}),
        ...(typeof it.last_ok_at === "string" || it.last_ok_at === null
          ? { last_ok_at: it.last_ok_at }
          : {}),
        ...(typeof it.consecutive_failures === "number" && Number.isFinite(it.consecutive_failures)
          ? { consecutive_failures: Math.max(0, Math.floor(it.consecutive_failures)) }
          : {}),
        ...(typeof it.auth_dead_alerted_at === "string" || it.auth_dead_alerted_at === null
          ? { auth_dead_alerted_at: it.auth_dead_alerted_at }
          : {}),
      });
    }
    return out;
  }

  if (legacy.tg_api_id || legacy.tg_api_hash || legacy.tg_session_string || legacy.tg_phone) {
    return [
      {
        id: "acc-1",
        label: legacy.tg_phone || "Аккаунт 1",
        tg_api_id: legacy.tg_api_id,
        tg_api_hash: legacy.tg_api_hash,
        tg_session_string: legacy.tg_session_string,
        tg_phone: legacy.tg_phone,
        enabled: true,
      },
    ];
  }

  return [];
}

/**
 * Возвращает список активных и полностью настроенных MTProto-аккаунтов
 * (с учётом общих API ID / API Hash и обратной совместимости с одиночными полями).
 */
export function getActiveBotHunterAccounts(
  settings?: BotHunterSettings,
): BotHunterMtprotoAccount[] {
  const s = settings ?? getBotHunterSettings();
  const accounts = Array.isArray(s.accounts) ? s.accounts : [];
  const fallbackApiId =
    s.tg_api_id ?? accounts.find((a) => Boolean(a.tg_api_id))?.tg_api_id ?? null;
  const fallbackApiHash =
    s.tg_api_hash || accounts.find((a) => Boolean(a.tg_api_hash))?.tg_api_hash || "";

  if (accounts.length > 0) {
    const nowMs = Date.now();
    const active: BotHunterMtprotoAccount[] = [];
    for (const acc of accounts) {
      if (!isMtprotoAccountHealthy(acc, nowMs)) continue;
      const apiId = acc.tg_api_id ?? fallbackApiId;
      const apiHash = (acc.tg_api_hash || fallbackApiHash).trim();
      const session = (acc.tg_session_string || "").trim();
      if (apiId && apiHash && session) {
        active.push({
          ...acc,
          tg_api_id: apiId,
          tg_api_hash: apiHash,
          tg_session_string: session,
        });
      }
    }
    return active;
  }

  if (s.tg_api_id && s.tg_api_hash && s.tg_session_string) {
    return [
      {
        id: "acc-1",
        label: s.tg_phone || "Аккаунт 1",
        tg_api_id: s.tg_api_id,
        tg_api_hash: s.tg_api_hash.trim(),
        tg_session_string: s.tg_session_string.trim(),
        tg_phone: s.tg_phone || "",
        enabled: true,
      },
    ];
  }

  return [];
}

export const DEFAULT_SEARCH_QUERIES = [
  "vpn бот",
  "vpn триал",
  "бесплатный vpn",
  "vpn подписка",
  "vless vpn",
  "vpn для сервера",
];

/**
 * Стартовый список ботов читается из BOT_HUNTER_DEFAULT_BOTS (JSON-массив или список @username через запятую).
 * По умолчанию пусто — админ добавляет ботов вручную или через автопоиск.
 */
export function resolveDefaultTrialBots(): TrialBotCandidate[] {
  const raw = String(process.env.BOT_HUNTER_DEFAULT_BOTS ?? "").trim();
  if (!raw) return [];
  try {
    if (raw.startsWith("[")) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed
          .map((item): TrialBotCandidate | null => {
            if (typeof item === "string") {
              const username = item.trim().replace(/^@/, "");
              return username ? { username, title: username, enabled: true, notes: "" } : null;
            }
            if (item && typeof item === "object") {
              const o = item as Record<string, unknown>;
              const username = String(o.username ?? "").trim().replace(/^@/, "");
              if (!username) return null;
              return {
                username,
                title: String(o.title ?? username).trim() || username,
                enabled: o.enabled !== false,
                notes: String(o.notes ?? "").trim(),
              };
            }
            return null;
          })
          .filter((b): b is TrialBotCandidate => b !== null);
      }
    }
  } catch {
    /* fallback to comma-separated */
  }
  return raw
    .split(/[\s,;]+/)
    .map((s) => s.trim().replace(/^@/, ""))
    .filter(Boolean)
    .map((username) => ({ username, title: username, enabled: true, notes: "" }));
}

export const DEFAULT_TRIAL_BOTS: TrialBotCandidate[] = [];

export type BotHunterSeenEntry = {
  last_attempt_at: string;
  last_ok_at?: string;
  last_fail_at?: string;
  last_error?: string;
  ok: boolean;
  used_account_ids?: string[];
};

export type BotHunterStoreData = {
  settings: BotHunterSettings;
  results: TrialBotHarvestedResult[];
  search_logs?: BotHunterSearchLogEntry[];
  last_task_id?: string | null;
  /** Память обработанных ботов: username -> результат последней попытки и использованные TG-аккаунты */
  seen_bots?: Record<string, BotHunterSeenEntry>;
  /** Группы триалов в хранилище, по которым уже выполнена/инициирована ротация на другой аккаунт */
  rotated_vault_group_ids?: number[];
};

function defaultSettings(): BotHunterSettings {
  const tg_api_id = process.env.TG_USER_API_ID ? Number(process.env.TG_USER_API_ID) : null;
  const tg_api_hash = process.env.TG_USER_API_HASH ?? "";
  const tg_session_string = process.env.TG_USER_SESSION ?? "";
  const tg_phone = process.env.TG_USER_PHONE ?? "";
  return {
    tg_api_id,
    tg_api_hash,
    tg_session_string,
    tg_phone,
    accounts: normalizeBotHunterAccounts(undefined, {
      tg_api_id,
      tg_api_hash,
      tg_session_string,
      tg_phone,
    }),
    auto_join_channels: true,
    auto_discover_bots: true,
    auto_hunt_on_outage: false,
    search_queries: [...DEFAULT_SEARCH_QUERIES],
    auto_expand_queries: true,
    last_query_expansion_at: null,
    seen_fail_retry_days: DEFAULT_SEEN_RETRY_DAYS,
    seen_ok_retry_days: DEFAULT_SEEN_RETRY_DAYS,
    excluded_bots: [],
    stopping_rule_min_working: 20,
    max_subscriptions_target: 3,
    parallel_chats_per_account: 1,
    bots: resolveDefaultTrialBots(),
  };
}

let memoryStore: BotHunterStoreData | null = null;

export function loadBotHunterStore(): BotHunterStoreData {
  if (memoryStore) return memoryStore;
  const p = getStorePath();
  try {
    if (fs.existsSync(p)) {
      const raw = JSON.parse(fs.readFileSync(p, "utf-8"));
      const s = raw.settings || {};
      const def = defaultSettings();
      const legacyCreds = {
        tg_api_id: typeof s.tg_api_id === "number" ? s.tg_api_id : def.tg_api_id,
        tg_api_hash: typeof s.tg_api_hash === "string" ? s.tg_api_hash : def.tg_api_hash,
        tg_session_string:
          typeof s.tg_session_string === "string" ? s.tg_session_string : def.tg_session_string,
        tg_phone: typeof s.tg_phone === "string" ? s.tg_phone : def.tg_phone,
      };
      const accounts = normalizeBotHunterAccounts(s.accounts, legacyCreds);
      const primary =
        accounts.find((a) => a.enabled && a.tg_session_string) ??
        accounts.find((a) => a.tg_session_string) ??
        accounts[0];
      memoryStore = {
        settings: {
          tg_api_id: legacyCreds.tg_api_id ?? primary?.tg_api_id ?? null,
          tg_api_hash: legacyCreds.tg_api_hash || primary?.tg_api_hash || "",
          tg_session_string:
            legacyCreds.tg_session_string || primary?.tg_session_string || "",
          tg_phone: legacyCreds.tg_phone || primary?.tg_phone || "",
          accounts,
          auto_join_channels:
            typeof s.auto_join_channels === "boolean"
              ? s.auto_join_channels
              : def.auto_join_channels,
          auto_discover_bots:
            typeof s.auto_discover_bots === "boolean"
              ? s.auto_discover_bots
              : def.auto_discover_bots,
          auto_hunt_on_outage:
            typeof s.auto_hunt_on_outage === "boolean"
              ? s.auto_hunt_on_outage
              : def.auto_hunt_on_outage,
          search_queries:
            Array.isArray(s.search_queries) && s.search_queries.length > 0
              ? s.search_queries
                  .map((q: unknown) => String(q ?? "").trim())
                  .filter(Boolean)
                  .slice(0, MAX_SEARCH_QUERIES_POOL)
              : def.search_queries,
          auto_expand_queries:
            typeof s.auto_expand_queries === "boolean"
              ? s.auto_expand_queries
              : true,
          last_query_expansion_at:
            typeof s.last_query_expansion_at === "string" ? s.last_query_expansion_at : null,
          seen_fail_retry_days: clampSeenRetryDays(s.seen_fail_retry_days, DEFAULT_SEEN_RETRY_DAYS),
          seen_ok_retry_days: clampSeenRetryDays(s.seen_ok_retry_days, DEFAULT_SEEN_RETRY_DAYS),
          excluded_bots: Array.isArray(s.excluded_bots)
            ? s.excluded_bots
                .map((b: unknown) => String(b ?? "").trim().replace(/^@/, "").toLowerCase())
                .filter(Boolean)
                .slice(0, 100)
            : [],
          stopping_rule_min_working:
            typeof s.stopping_rule_min_working === "number"
              ? s.stopping_rule_min_working
              : def.stopping_rule_min_working,
          max_subscriptions_target:
            typeof s.max_subscriptions_target === "number"
              ? s.max_subscriptions_target
              : def.max_subscriptions_target,
          parallel_chats_per_account:
            typeof s.parallel_chats_per_account === "number" &&
            Number.isFinite(s.parallel_chats_per_account)
              ? Math.max(1, Math.min(5, Math.floor(s.parallel_chats_per_account)))
              : def.parallel_chats_per_account,
          bots: Array.isArray(s.bots) && s.bots.length > 0 ? s.bots : def.bots,
        },
        results: Array.isArray(raw.results) ? raw.results : [],
        search_logs: Array.isArray(raw.search_logs)
          ? raw.search_logs.slice(0, 250).map((entry: BotHunterSearchLogEntry) => {
              if (entry && (entry.status === "searching" || entry.status === "testing")) {
                return {
                  ...entry,
                  status: "error" as const,
                  reason: "Прервано (перезапуск сервера)",
                  finished_at: entry.finished_at || entry.updated_at || new Date().toISOString(),
                };
              }
              return entry;
            })
          : [],
        last_task_id: raw.last_task_id ?? null,
        seen_bots:
          raw.seen_bots && typeof raw.seen_bots === "object"
            ? (raw.seen_bots as Record<string, BotHunterSeenEntry>)
            : {},
        rotated_vault_group_ids: Array.isArray(raw.rotated_vault_group_ids)
          ? raw.rotated_vault_group_ids.filter((n: unknown): n is number => typeof n === "number" && Number.isFinite(n))
          : [],
      };
      memoryStore.settings = decryptBotHunterSecrets(memoryStore.settings);
      return memoryStore;
    }
  } catch (e) {
    console.error("[botHunterStore] Failed to load store, backing up corrupt file:", e);
    try {
      if (fs.existsSync(p)) fs.copyFileSync(p, `${p}.corrupt.${Date.now()}`);
    } catch {
      /* ignore backup error */
    }
  }
  memoryStore = {
    settings: defaultSettings(),
    results: [],
    search_logs: [],
    last_task_id: null,
    seen_bots: {},
    rotated_vault_group_ids: [],
  };
  return memoryStore;
}

const SECRET_PREFIX = "enc:";

function encryptField(val: string | undefined): string {
  const s = String(val ?? "").trim();
  if (!s) return "";
  if (s.startsWith(SECRET_PREFIX)) return s;
  try {
    return SECRET_PREFIX + encryptSecret(s);
  } catch {
    return s;
  }
}

function decryptField(val: string | undefined): string {
  const s = String(val ?? "").trim();
  if (!s) return "";
  if (!s.startsWith(SECRET_PREFIX)) return s;
  try {
    return decryptSecret(s.slice(SECRET_PREFIX.length));
  } catch {
    return "";
  }
}

function encryptBotHunterSecrets(s: BotHunterSettings): BotHunterSettings {
  return {
    ...s,
    tg_api_hash: encryptField(s.tg_api_hash),
    tg_session_string: encryptField(s.tg_session_string),
    accounts: Array.isArray(s.accounts)
      ? s.accounts.map((a) => ({
          ...a,
          tg_api_hash: encryptField(a.tg_api_hash),
          tg_session_string: encryptField(a.tg_session_string),
        }))
      : s.accounts,
  };
}

function decryptBotHunterSecrets(s: BotHunterSettings): BotHunterSettings {
  return {
    ...s,
    tg_api_hash: decryptField(s.tg_api_hash),
    tg_session_string: decryptField(s.tg_session_string),
    accounts: Array.isArray(s.accounts)
      ? s.accounts.map((a) => ({
          ...a,
          tg_api_hash: decryptField(a.tg_api_hash),
          tg_session_string: decryptField(a.tg_session_string),
        }))
      : s.accounts,
  };
}

export function saveBotHunterStore(patch?: Partial<BotHunterStoreData>): void {
  const store = loadBotHunterStore();
  if (patch) {
    if (patch.settings) {
      store.settings = { ...store.settings, ...patch.settings };
    }
    if (patch.results) {
      store.results = patch.results;
    }
    if (patch.last_task_id !== undefined) {
      store.last_task_id = patch.last_task_id;
    }
  }
  const p = getStorePath();
  try {
    const toPersist: BotHunterStoreData = {
      ...store,
      settings: encryptBotHunterSecrets(store.settings),
    };
    atomicWrite(p, JSON.stringify(toPersist, null, 2));
  } catch (e) {
    console.error("[botHunterStore] Failed to save store:", e);
  }
}

export function getBotHunterSettings(): BotHunterSettings {
  return loadBotHunterStore().settings;
}

export function updateBotHunterSettings(patch: Partial<BotHunterSettings>): BotHunterSettings {
  const store = loadBotHunterStore();
  const next: BotHunterSettings = { ...store.settings, ...patch };

  if (patch.accounts !== undefined) {
    const fallbackLegacy = {
      tg_api_id: next.tg_api_id,
      tg_api_hash: next.tg_api_hash,
      tg_session_string: next.tg_session_string,
      tg_phone: next.tg_phone,
    };
    const accounts = normalizeBotHunterAccounts(patch.accounts, fallbackLegacy);
    next.accounts = accounts;
    const primary =
      accounts.find((a) => a.enabled && a.tg_session_string) ??
      accounts.find((a) => a.tg_session_string) ??
      accounts[0];
    if (primary) {
      if (patch.tg_api_id === undefined) next.tg_api_id = primary.tg_api_id;
      if (patch.tg_api_hash === undefined) {
        next.tg_api_hash = primary.tg_api_hash;
      }
      if (patch.tg_session_string === undefined) {
        next.tg_session_string = primary.tg_session_string;
      }
      if (patch.tg_phone === undefined) next.tg_phone = primary.tg_phone;
    } else if (accounts.length === 0) {
      if (patch.tg_api_id === undefined) next.tg_api_id = null;
      if (patch.tg_api_hash === undefined) next.tg_api_hash = "";
      if (patch.tg_session_string === undefined) next.tg_session_string = "";
      if (patch.tg_phone === undefined) next.tg_phone = "";
    }
  } else if (
    patch.tg_api_id !== undefined ||
    patch.tg_api_hash !== undefined ||
    patch.tg_session_string !== undefined ||
    patch.tg_phone !== undefined
  ) {
    const currentAccounts = Array.isArray(next.accounts) ? [...next.accounts] : [];
    if (currentAccounts.length === 0) {
      next.accounts = normalizeBotHunterAccounts(undefined, {
        tg_api_id: next.tg_api_id,
        tg_api_hash: next.tg_api_hash,
        tg_session_string: next.tg_session_string,
        tg_phone: next.tg_phone,
      });
    } else {
      const first = { ...currentAccounts[0]! };
      if (patch.tg_api_id !== undefined) first.tg_api_id = next.tg_api_id;
      if (patch.tg_api_hash !== undefined) first.tg_api_hash = next.tg_api_hash;
      if (patch.tg_session_string !== undefined) {
        first.tg_session_string = next.tg_session_string;
      }
      if (patch.tg_phone !== undefined) {
        first.tg_phone = next.tg_phone;
        if (!first.label || first.label === "Аккаунт 1" || first.label.startsWith("+")) {
          first.label = next.tg_phone || "Аккаунт 1";
        }
      }
      currentAccounts[0] = first;
      next.accounts = currentAccounts;
    }
  }

  if (patch.parallel_chats_per_account !== undefined) {
    const num = Number(patch.parallel_chats_per_account);
    next.parallel_chats_per_account = Number.isFinite(num)
      ? Math.max(1, Math.min(5, Math.floor(num)))
      : 1;
  }

  store.settings = next;
  saveBotHunterStore();
  return store.settings;
}

let inFlightResultsProvider: (() => TrialBotHarvestedResult[]) | null = null;
let inFlightLogsProvider: (() => BotHunterSearchLogEntry[]) | null = null;

export function registerInFlightResultsProvider(provider: () => TrialBotHarvestedResult[]): void {
  inFlightResultsProvider = provider;
}

export function registerInFlightLogsProvider(provider: () => BotHunterSearchLogEntry[]): void {
  inFlightLogsProvider = provider;
}

const SEARCH_LOGS_MAX = 250;

export function getBotHunterSearchLogs(): BotHunterSearchLogEntry[] {
  const storeLogs = loadBotHunterStore().search_logs ?? [];
  if (!inFlightLogsProvider) return storeLogs;
  try {
    const inFlight = inFlightLogsProvider();
    if (!Array.isArray(inFlight) || inFlight.length === 0) return storeLogs;
    const inFlightMap = new Map(inFlight.map((l) => [l.id, l]));
    const merged: BotHunterSearchLogEntry[] = [...inFlight];
    for (const old of storeLogs) {
      if (!inFlightMap.has(old.id)) {
        merged.push(old);
      }
    }
    return merged.slice(0, SEARCH_LOGS_MAX);
  } catch {
    return storeLogs;
  }
}

export function appendBotHunterSearchLogs(entries: BotHunterSearchLogEntry[]): void {
  if (!entries || entries.length === 0) return;
  const store = loadBotHunterStore();
  const existing = store.search_logs ?? [];
  const incomingMap = new Map<string, BotHunterSearchLogEntry>();
  for (const e of entries) {
    incomingMap.set(e.id, e);
  }
  const merged: BotHunterSearchLogEntry[] = [...entries];
  for (const old of existing) {
    if (!incomingMap.has(old.id)) {
      merged.push(old);
    }
  }
  store.search_logs = merged.slice(0, SEARCH_LOGS_MAX);
  saveBotHunterStore();
}

export function clearBotHunterSearchLogs(): void {
  const store = loadBotHunterStore();
  store.search_logs = [];
  saveBotHunterStore();
}

export function getBotHunterResults(): TrialBotHarvestedResult[] {
  const storeResults = loadBotHunterStore().results;
  if (!inFlightResultsProvider) return storeResults;
  try {
    const inFlight = inFlightResultsProvider();
    if (!Array.isArray(inFlight) || inFlight.length === 0) return storeResults;
    const storeIds = new Set(storeResults.map((r) => r.id));
    const missing = inFlight.filter((r) => !storeIds.has(r.id));
    if (missing.length === 0) return storeResults;
    return [...missing, ...storeResults];
  } catch {
    return storeResults;
  }
}

export function getBotHunterResultById(id: string): TrialBotHarvestedResult | undefined {
  const fromStore = loadBotHunterStore().results.find((r) => r.id === id);
  if (fromStore) return fromStore;
  if (inFlightResultsProvider) {
    try {
      const inFlight = inFlightResultsProvider();
      const match = inFlight.find((r) => r.id === id);
      if (match) return match;
    } catch {
      /* ignore */
    }
  }
  return undefined;
}

export function saveHarvestedResults(newResults: TrialBotHarvestedResult[]): void {
  if (!newResults || newResults.length === 0) return;
  const store = loadBotHunterStore();
  const updatedMap = new Map<string, TrialBotHarvestedResult>();
  for (const r of newResults) {
    updatedMap.set(r.id, r);
  }
  const merged: TrialBotHarvestedResult[] = [];
  for (const r of newResults) {
    merged.push(r);
  }
  for (const r of store.results) {
    if (!updatedMap.has(r.id)) {
      merged.push(r);
    }
  }
  store.results = merged.slice(0, 50);
  saveBotHunterStore();
}

export function markResultAddedToVault(id: string, groupId: number): void {
  const store = loadBotHunterStore();
  const item = store.results.find((r) => r.id === id);
  if (item) {
    item.added_to_vault = true;
    item.vault_group_id = groupId;
    if (item.account_id) {
      const key = item.bot_username.toLowerCase();
      const map = { ...(store.seen_bots ?? {}) };
      const prev = map[key];
      const usedSet = new Set<string>(Array.isArray(prev?.used_account_ids) ? prev.used_account_ids : []);
      usedSet.add(item.account_id);
      map[key] = {
        last_attempt_at: prev?.last_attempt_at ?? new Date().toISOString(),
        ok: prev?.ok ?? true,
        used_account_ids: [...usedSet],
      };
      store.seen_bots = map;
    }
    saveBotHunterStore();
  }
}

export function invalidateBotHunterCache(): void {
  memoryStore = null;
}

const SEEN_BOTS_MAX = 500;

/**
 * Запоминает результат попытки по боту.
 * TTL автосброса для ok=true и ok=false задаётся в настройках (по умолчанию 5 дней).
 * Ошибка одного аккаунта не перезаписывает ok=true → false.
 */
export function markBotHunterSeen(
  username: string,
  ok: boolean,
  accountId?: string,
  opts?: { error?: string },
): void {
  const store = loadBotHunterStore();
  const key = username.toLowerCase();
  const map = { ...(store.seen_bots ?? {}) };
  map[key] = mergeSeenEntry(map[key], ok, accountId, opts);
  // Чистим старые записи, если разрослось
  const keys = Object.keys(map);
  if (keys.length > SEEN_BOTS_MAX) {
    keys
      .sort((a, b) => String(map[a]!.last_attempt_at).localeCompare(String(map[b]!.last_attempt_at)))
      .slice(0, keys.length - SEEN_BOTS_MAX)
      .forEach((k) => delete map[k]);
  }
  store.seen_bots = map;
  saveBotHunterStore();
}

export function getSeenBotsSummary(nowMs = Date.now()) {
  const store = loadBotHunterStore();
  return summarizeSeenBots(store.seen_bots, store.settings, nowMs);
}

export function resetSeenBots(usernames?: string[]): { removed: number; remaining: number } {
  const store = loadBotHunterStore();
  const prevMap = store.seen_bots ?? {};
  const prevCount = Object.keys(prevMap).length;
  if (!Array.isArray(usernames) || usernames.length === 0) {
    store.seen_bots = {};
    saveBotHunterStore();
    return { removed: prevCount, remaining: 0 };
  }
  const map = { ...prevMap };
  let removed = 0;
  for (const raw of usernames) {
    const key = String(raw ?? "").trim().replace(/^@/, "").toLowerCase();
    if (key && key in map) {
      delete map[key];
      removed++;
    }
  }
  store.seen_bots = map;
  saveBotHunterStore();
  return { removed, remaining: Object.keys(map).length };
}

/** Обновляет health-статус MTProto-аккаунта и при auth_dead отключает его с одиночным алертом. */
export async function recordMtprotoAccountOutcome(
  accountId: string | undefined,
  outcome: { ok: true } | { ok: false; error: string },
): Promise<void> {
  if (!accountId) return;
  const store = loadBotHunterStore();
  const accounts = Array.isArray(store.settings.accounts) ? [...store.settings.accounts] : [];
  const idx = accounts.findIndex((a) => a.id === accountId);
  if (idx === -1) return;
  const res = computeNextMtprotoAccountHealth(accounts[idx]!, outcome);
  accounts[idx] = res.account;
  store.settings = { ...store.settings, accounts };
  saveBotHunterStore();
  if (res.shouldAlertAuthDead && !outcome.ok) {
    await notifyMtprotoAuthDead(res.account, outcome.error).catch(() => undefined);
  }
}

/** Сбрасывает истекшие flood_wait статусы MTProto-аккаунтов и возвращает сводку здоровья. */
export function sweepExpiredMtprotoFloodWaits(nowMs = Date.now()): {
  cleared: number;
  healthy: number;
  authDead: number;
} {
  const store = loadBotHunterStore();
  const accounts = Array.isArray(store.settings.accounts) ? [...store.settings.accounts] : [];
  let changed = false;
  let cleared = 0;
  let healthy = 0;
  let authDead = 0;
  for (let i = 0; i < accounts.length; i++) {
    const acc = accounts[i]!;
    if (acc.health_status === "auth_dead") {
      authDead++;
      continue;
    }
    if (acc.health_status === "flood_wait" && acc.flood_wait_until) {
      const untilMs = Date.parse(acc.flood_wait_until);
      if (Number.isFinite(untilMs) && untilMs <= nowMs) {
        accounts[i] = { ...acc, health_status: "ok", flood_wait_until: null, last_error: null };
        changed = true;
        cleared++;
      }
    }
    if (isMtprotoAccountHealthy(accounts[i]!, nowMs)) healthy++;
  }
  if (changed) {
    store.settings = { ...store.settings, accounts };
    saveBotHunterStore();
  }
  return { cleared, healthy, authDead };
}

/**
 * Возвращает список ID Telegram-аккаунтов, которые уже получали триал у данного бота.
 * Учитывает и seen_bots.used_account_ids, и сохранённые результаты results.
 */
export function getBotHunterUsedAccountIds(username: string): string[] {
  const store = loadBotHunterStore();
  const key = username.toLowerCase();
  const used = new Set<string>();
  const seen = store.seen_bots?.[key];
  if (Array.isArray(seen?.used_account_ids)) {
    for (const id of seen.used_account_ids) {
      if (id) used.add(id);
    }
  }
  for (const r of store.results) {
    if (r.bot_username.toLowerCase() === key && r.account_id) {
      used.add(r.account_id);
    }
  }
  return [...used];
}

/** Выбирает первый активный TG-аккаунт, который ещё не получал триал от данного бота */
export function pickNextUnusedAccountForBot(
  username: string,
  accounts: BotHunterMtprotoAccount[],
): BotHunterMtprotoAccount | undefined {
  const used = new Set(getBotHunterUsedAccountIds(username));
  return accounts.find((acc) => !used.has(acc.id));
}

const ROTATED_GROUP_IDS_MAX = 200;

export function isVaultGroupRotated(groupId: number): boolean {
  const list = loadBotHunterStore().rotated_vault_group_ids ?? [];
  return list.includes(groupId);
}

export function markVaultGroupRotated(groupId: number): void {
  const store = loadBotHunterStore();
  const list = [...(store.rotated_vault_group_ids ?? [])];
  if (!list.includes(groupId)) {
    list.push(groupId);
    store.rotated_vault_group_ids = list.slice(-ROTATED_GROUP_IDS_MAX);
    saveBotHunterStore();
  }
}

/** true — бота надо пропустить (уже успешно обработан или недавно падал в пределах TTL, по умолчанию 5 дн.) */
export function shouldSkipSeenBot(username: string): boolean {
  const store = loadBotHunterStore();
  const entry = store.seen_bots?.[username.toLowerCase()];
  return isSeenEntryBlocked(entry, store.settings);
}

/**
 * Боты, которые недавно падали (ok=false в пределах retry-окна) —
 * кандидаты на повторную попытку, если новых ботов нет.
 * Возвращает до limit юзернеймов, старейшие попытки первыми.
 */
export function listRetryableSeenBotUsernames(usernames: string[], limit = 10): string[] {
  const store = loadBotHunterStore();
  const now = Date.now();
  const { failRetryMs } = resolveSeenRetryMs(store.settings);
  const out: Array<{ u: string; t: number }> = [];
  for (const raw of usernames) {
    const u = String(raw).toLowerCase();
    const e = store.seen_bots?.[u];
    if (!e || e.ok) continue;
    const t = Date.parse(e.last_fail_at || e.last_attempt_at);
    if (!Number.isFinite(t)) continue;
    if (now - t < failRetryMs) out.push({ u, t });
  }
  out.sort((a, b) => a.t - b.t);
  return out.slice(0, limit).map((x) => x.u);
}

/** Забывает бота (напр. его подписка умерла и удалена из хранилища — можно попробовать снова) */
export function forgetBotHunterSeen(username: string): void {
  const store = loadBotHunterStore();
  const map = { ...(store.seen_bots ?? {}) };
  delete map[username.toLowerCase()];
  store.seen_bots = map;
  saveBotHunterStore();
}
