import { resolveDataPath } from "./runtimePaths.js";
import path from "node:path";
import { localYmdInTz, projectTimezone } from "./projectTime.js";
import { SplitStore } from "./splitStore.js";


function storePath(): string {
  if (process.env.STATISTICS_STORE_PATH?.trim()) {
    return process.env.STATISTICS_STORE_PATH.trim();
  }
  const dataPath = resolveDataPath();
  return path.join(path.dirname(dataPath), "statistics_store.json");
}

export type TgVisitorRecord = {
  tg_id: number;
  username: string;
  first_name: string;
  last_name: string;
  bot_opens: number;
  bot_starts: number;
  webapp_opens: number;
  first_seen_at: string;
  last_seen_at: string;
  last_bot_at: string | null;
  last_webapp_at: string | null;
  last_source: string;
};

export type DailyVisitBucket = {
  date: string;
  bot_opens: number;
  webapp_opens: number;
  bot_unique_tg_ids: number[];
  webapp_unique_tg_ids: number[];
};

export type StatisticsStoreFile = {
  visitors: Record<string, TgVisitorRecord>;
  daily: Record<string, DailyVisitBucket>;
};

const BOT_OPEN_DEBOUNCE_MS = 5 * 60 * 1000;
const WEBAPP_OPEN_DEBOUNCE_MS = 30 * 1000;
const MAX_DAILY_BUCKETS = 400;

function emptyFile(): StatisticsStoreFile {
  return { visitors: {}, daily: {} };
}

function normalizeVisitor(raw: unknown): TgVisitorRecord | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const tgId = Math.floor(Number(o.tg_id));
  if (!Number.isFinite(tgId) || tgId <= 0) return null;
  const nowIso = new Date().toISOString();
  return {
    tg_id: tgId,
    username: String(o.username ?? "").trim().replace(/^@+/, "").slice(0, 64),
    first_name: String(o.first_name ?? "").trim().slice(0, 128),
    last_name: String(o.last_name ?? "").trim().slice(0, 128),
    bot_opens: Math.max(0, Math.floor(Number(o.bot_opens) || 0)),
    bot_starts: Math.max(0, Math.floor(Number(o.bot_starts) || 0)),
    webapp_opens: Math.max(0, Math.floor(Number(o.webapp_opens) || 0)),
    first_seen_at: String(o.first_seen_at ?? "").trim() || nowIso,
    last_seen_at: String(o.last_seen_at ?? "").trim() || nowIso,
    last_bot_at: o.last_bot_at ? String(o.last_bot_at).trim() : null,
    last_webapp_at: o.last_webapp_at ? String(o.last_webapp_at).trim() : null,
    last_source: String(o.last_source ?? "").trim().slice(0, 48) || "unknown",
  };
}

function normalizeTgIdList(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const out: number[] = [];
  for (const item of raw) {
    const id = Math.floor(Number(item));
    if (!Number.isFinite(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function normalizeDailyBucket(dateKey: string, raw: unknown): DailyVisitBucket | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return null;
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  return {
    date: dateKey,
    bot_opens: Math.max(0, Math.floor(Number(o.bot_opens) || 0)),
    webapp_opens: Math.max(0, Math.floor(Number(o.webapp_opens) || 0)),
    bot_unique_tg_ids: normalizeTgIdList(o.bot_unique_tg_ids),
    webapp_unique_tg_ids: normalizeTgIdList(o.webapp_unique_tg_ids),
  };
}

function parseFile(raw: Record<string, unknown> | null): StatisticsStoreFile {
  if (!raw) return emptyFile();
  const visitors: Record<string, TgVisitorRecord> = {};
  if (raw.visitors && typeof raw.visitors === "object") {
    for (const [k, v] of Object.entries(raw.visitors as Record<string, unknown>)) {
      const norm = normalizeVisitor(v);
      if (norm) visitors[String(norm.tg_id || k)] = norm;
    }
  }
  const daily: Record<string, DailyVisitBucket> = {};
  if (raw.daily && typeof raw.daily === "object") {
    for (const [k, v] of Object.entries(raw.daily as Record<string, unknown>)) {
      const norm = normalizeDailyBucket(k, v);
      if (norm) daily[k] = norm;
    }
  }
  return { visitors, daily };
}

const split = new SplitStore<StatisticsStoreFile>({
  doc: "statistics_store",
  filePath: () => storePath(),
  parse: (raw) => parseFile(raw),
});

export function initStatisticsStore(): void {
  split.read();
}

export function readStatisticsStore(): StatisticsStoreFile {
  return split.read();
}

function pruneOldDailyBuckets(daily: Record<string, DailyVisitBucket>): void {
  const keys = Object.keys(daily).sort();
  if (keys.length <= MAX_DAILY_BUCKETS) return;
  const toDelete = keys.length - MAX_DAILY_BUCKETS;
  for (let i = 0; i < toDelete; i++) {
    delete daily[keys[i]!];
  }
}

function ensureDailyBucket(store: StatisticsStoreFile, ymd: string): DailyVisitBucket {
  let b = store.daily[ymd];
  if (!b) {
    b = {
      date: ymd,
      bot_opens: 0,
      webapp_opens: 0,
      bot_unique_tg_ids: [],
      webapp_unique_tg_ids: [],
    };
    store.daily[ymd] = b;
    pruneOldDailyBuckets(store.daily);
  }
  return b;
}

function upsertVisitorProfile(
  store: StatisticsStoreFile,
  tgId: number,
  meta: { username?: string; first_name?: string; last_name?: string },
  iso: string,
  source: string,
): TgVisitorRecord {
  const key = String(tgId);
  const cleanUsername = String(meta.username ?? "").trim().replace(/^@+/, "").slice(0, 64);
  const cleanFirst = String(meta.first_name ?? "").trim().slice(0, 128);
  const cleanLast = String(meta.last_name ?? "").trim().slice(0, 128);
  const existing = store.visitors[key];
  if (existing) {
    if (cleanUsername) existing.username = cleanUsername;
    if (cleanFirst) existing.first_name = cleanFirst;
    if (cleanLast) existing.last_name = cleanLast;
    existing.last_seen_at = iso;
    existing.last_source = source;
    return existing;
  }
  const created: TgVisitorRecord = {
    tg_id: tgId,
    username: cleanUsername,
    first_name: cleanFirst,
    last_name: cleanLast,
    bot_opens: 0,
    bot_starts: 0,
    webapp_opens: 0,
    first_seen_at: iso,
    last_seen_at: iso,
    last_bot_at: null,
    last_webapp_at: null,
    last_source: source,
  };
  store.visitors[key] = created;
  return created;
}

export type RecordBotOpenInput = {
  tg_id: number;
  username?: string;
  first_name?: string;
  last_name?: string;
  is_start?: boolean;
  source?: string;
  nowMs?: number;
};

export function recordBotOpen(input: RecordBotOpenInput): void {
  const tgId = Math.floor(Number(input.tg_id));
  if (!Number.isFinite(tgId) || tgId <= 0) return;
  const nowMs = input.nowMs ?? Date.now();
  const iso = new Date(nowMs).toISOString();
  const tz = projectTimezone();
  const ymd = localYmdInTz(nowMs, tz);
  const source = String(input.source ?? (input.is_start ? "start" : "bot")).trim().slice(0, 48) || "bot";

  split.mutate((store) => {
    const visitor = upsertVisitorProfile(store, tgId, input, iso, source);
    const lastBotMs = visitor.last_bot_at ? Date.parse(visitor.last_bot_at) : NaN;
    const countAsOpen =
      input.is_start === true ||
      !Number.isFinite(lastBotMs) ||
      nowMs - lastBotMs >= BOT_OPEN_DEBOUNCE_MS;

    if (countAsOpen) {
      visitor.bot_opens += 1;
    }
    if (input.is_start === true) {
      visitor.bot_starts += 1;
    }
    visitor.last_bot_at = iso;

    const bucket = ensureDailyBucket(store, ymd);
    if (countAsOpen) {
      bucket.bot_opens += 1;
    }
    if (!bucket.bot_unique_tg_ids.includes(tgId)) {
      bucket.bot_unique_tg_ids.push(tgId);
    }
  });
}

export type RecordWebAppOpenInput = {
  tg_id: number;
  username?: string;
  first_name?: string;
  last_name?: string;
  nowMs?: number;
};

export function recordWebAppOpen(input: RecordWebAppOpenInput): void {
  const tgId = Math.floor(Number(input.tg_id));
  if (!Number.isFinite(tgId) || tgId <= 0) return;
  const nowMs = input.nowMs ?? Date.now();
  const iso = new Date(nowMs).toISOString();
  const tz = projectTimezone();
  const ymd = localYmdInTz(nowMs, tz);

  split.mutate((store) => {
    const visitor = upsertVisitorProfile(store, tgId, input, iso, "webapp");
    const lastWebappMs = visitor.last_webapp_at ? Date.parse(visitor.last_webapp_at) : NaN;
    const countAsOpen = !Number.isFinite(lastWebappMs) || nowMs - lastWebappMs >= WEBAPP_OPEN_DEBOUNCE_MS;

    if (countAsOpen) {
      visitor.webapp_opens += 1;
    }
    visitor.last_webapp_at = iso;

    const bucket = ensureDailyBucket(store, ymd);
    if (countAsOpen) {
      bucket.webapp_opens += 1;
    }
    if (!bucket.webapp_unique_tg_ids.includes(tgId)) {
      bucket.webapp_unique_tg_ids.push(tgId);
    }
  });
}

export function clearStatisticsStoreForTests(): void {
  split.write(emptyFile());
}
