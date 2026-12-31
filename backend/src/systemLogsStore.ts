import mysql from "mysql2/promise";
import { storageMode } from "./documentStorage.js";
import { redactText, serializeSafeMeta } from "./systemLogRedact.js";

export type SystemLogLevel = "debug" | "info" | "warn" | "error";

export type SystemLogCategory =
  | "auth"
  | "users"
  | "payments"
  | "servers"
  | "routers"
  | "vault"
  | "bot"
  | "comms"
  | "settings"
  | "system";

export type SystemLogSource = "api" | "bot" | "worker" | "ssh" | "payment" | "system";
export type SystemLogActorType = "admin" | "telegram" | "system" | "anonymous";

export type SystemLogInput = {
  level?: SystemLogLevel;
  category?: SystemLogCategory;
  source?: SystemLogSource;
  action: string;
  actorType?: SystemLogActorType | null;
  actorId?: string | number | null;
  method?: string | null;
  path?: string | null;
  statusCode?: number | null;
  durationMs?: number | null;
  ip?: string | null;
  requestId?: string | null;
  message: string;
  meta?: unknown;
  createdAt?: Date;
};

export type SystemLogRow = {
  id: number;
  createdAt: string;
  level: SystemLogLevel;
  category: SystemLogCategory;
  source: SystemLogSource;
  action: string;
  actorType: SystemLogActorType | null;
  actorId: string | null;
  method: string | null;
  path: string | null;
  statusCode: number | null;
  durationMs: number | null;
  ip: string | null;
  requestId: string | null;
  message: string;
  meta: Record<string, unknown> | unknown[] | null;
  metaRaw: string | null;
  aiExplanation: string | null;
  aiExplanationModel: string | null;
  aiExplainedAt: string | null;
};

export type SystemLogsFilter = {
  q?: string;
  level?: string;
  category?: string;
  source?: string;
  method?: string;
  status?: string;
  actorId?: string;
  pathPrefix?: string;
  from?: string;
  to?: string;
  beforeId?: number;
  limit?: number;
};

export type SystemLogsFacetItem = { value: string; count: number };

export type SystemLogsHistogramBucket = {
  ts: string;
  info: number;
  warn: number;
  error: number;
};

export type SystemLogsStats = {
  storageMode: "mysql" | "memory";
  totalInRange: number;
  retentionDays: number;
  bucketMs: number;
  histogram: SystemLogsHistogramBucket[];
  facets: {
    level: SystemLogsFacetItem[];
    category: SystemLogsFacetItem[];
    source: SystemLogsFacetItem[];
    method: SystemLogsFacetItem[];
    statusGroup: SystemLogsFacetItem[];
  };
};

type QueuedEntry = {
  createdAt: Date;
  level: SystemLogLevel;
  category: SystemLogCategory;
  source: SystemLogSource;
  action: string;
  actorType: SystemLogActorType | null;
  actorId: string | null;
  method: string | null;
  path: string | null;
  statusCode: number | null;
  durationMs: number | null;
  ip: string | null;
  requestId: string | null;
  message: string;
  metaJson: string | null;
};

type ParsedQuery = {
  levels: string[];
  categories: string[];
  sources: string[];
  methods: string[];
  actorIds: string[];
  pathPrefixes: string[];
  statusRules: Array<{ op: "=" | ">=" | "<=" | ">" | "<"; code: number } | { group: number }>;
  freeText: string[];
};

const VALID_LEVELS = new Set<string>(["debug", "info", "warn", "error"]);
const VALID_CATEGORIES = new Set<string>([
  "auth",
  "users",
  "payments",
  "servers",
  "routers",
  "vault",
  "bot",
  "comms",
  "settings",
  "system",
]);
const VALID_SOURCES = new Set<string>(["api", "bot", "worker", "ssh", "payment", "system"]);

const MAX_QUEUE_SIZE = 2000;
const FLUSH_BATCH_SIZE = 100;
const FLUSH_INTERVAL_MS = 1500;
const MEMORY_RING_MAX = 5000;
export const SYSTEM_LOGS_RETENTION_DAYS = Math.max(1, Number(process.env.SYSTEM_LOGS_RETENTION_DAYS) || 30);
export const SYSTEM_LOGS_MAX_ROWS = Math.max(10_000, Number(process.env.SYSTEM_LOGS_MAX_ROWS) || 200_000);
const PRUNE_INTERVAL_MS = 24 * 60 * 60 * 1000;

const CREATE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS system_logs (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  created_at DATETIME(3) NOT NULL,
  level VARCHAR(10) NOT NULL DEFAULT 'info',
  category VARCHAR(32) NOT NULL DEFAULT 'system',
  source VARCHAR(32) NOT NULL DEFAULT 'api',
  action VARCHAR(64) NOT NULL,
  actor_type VARCHAR(16) NULL,
  actor_id VARCHAR(64) NULL,
  method VARCHAR(10) NULL,
  path VARCHAR(255) NULL,
  status_code SMALLINT UNSIGNED NULL,
  duration_ms INT UNSIGNED NULL,
  ip VARCHAR(64) NULL,
  request_id VARCHAR(64) NULL,
  message VARCHAR(500) NOT NULL,
  meta_json MEDIUMTEXT NULL,
  ai_explanation TEXT NULL,
  ai_explanation_model VARCHAR(64) NULL,
  ai_explained_at DATETIME(3) NULL,
  KEY idx_system_logs_created (created_at),
  KEY idx_system_logs_cat_created (category, created_at),
  KEY idx_system_logs_level_created (level, created_at),
  KEY idx_system_logs_status_created (status_code, created_at),
  KEY idx_system_logs_actor_created (actor_id, created_at),
  FULLTEXT KEY ft_system_logs_msg (message, path, action)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4`;

let pool: mysql.Pool | null = null;
let tableReadyPromise: Promise<void> | null = null;
let flushTimer: ReturnType<typeof setInterval> | null = null;
let pruneTimer: ReturnType<typeof setInterval> | null = null;
let flushing = false;
const writeQueue: QueuedEntry[] = [];

// In-memory ring buffer for STORAGE_MODE=json (dev / Vitest tests)
let memNextId = 1;
const memRows: SystemLogRow[] = [];

function useMysql(): boolean {
  const mode = storageMode();
  return mode === "mysql" || mode === "dual";
}

function getOrCreatePool(): mysql.Pool | null {
  if (!useMysql()) return null;
  if (pool) return pool;
  const mysqlUser = String(process.env.MYSQL_USER ?? "").trim();
  const mysqlDatabase = String(process.env.MYSQL_DATABASE ?? "").trim();
  if (!mysqlUser || !mysqlDatabase) return null;
  const sslEnabled = ["1", "true", "yes", "on"].includes((process.env.MYSQL_SSL ?? "").trim().toLowerCase());
  const mysqlHost = String(process.env.MYSQL_HOST ?? "").trim() || "127.0.0.1";
  const isLoopbackHost = mysqlHost === "127.0.0.1" || mysqlHost === "localhost" || mysqlHost === "::1";
  const allowPublicKeyRetrieval =
    !sslEnabled &&
    (isLoopbackHost ||
      ["1", "true", "yes", "on"].includes((process.env.MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL ?? "").trim().toLowerCase()));
  pool = mysql.createPool({
    host: mysqlHost,
    port: Number(process.env.MYSQL_PORT) || 3306,
    user: mysqlUser,
    password: process.env.MYSQL_PASSWORD || "",
    database: mysqlDatabase,
    charset: "utf8mb4",
    connectTimeout: 5_000,
    waitForConnections: true,
    connectionLimit: 3,
    enableKeepAlive: true,
    multipleStatements: false,
    ...(allowPublicKeyRetrieval ? { allowPublicKeyRetrieval: true } : {}),
    ...(sslEnabled
      ? { ssl: { rejectUnauthorized: (process.env.MYSQL_SSL_REJECT_UNAUTHORIZED ?? "1").trim() !== "0" } }
      : {}),
  });
  return pool;
}

async function ensureTableReady(): Promise<mysql.Pool | null> {
  const p = getOrCreatePool();
  if (!p) return null;
  if (!tableReadyPromise) {
    tableReadyPromise = p
      .query(CREATE_TABLE_SQL)
      .then(() => undefined)
      .catch((err) => {
        tableReadyPromise = null;
        throw err;
      });
  }
  await tableReadyPromise;
  return p;
}

function normalizeEntry(input: SystemLogInput): QueuedEntry {
  const level: SystemLogLevel = VALID_LEVELS.has(input.level ?? "") ? input.level! : "info";
  const category: SystemLogCategory = VALID_CATEGORIES.has(input.category ?? "") ? input.category! : "system";
  const source: SystemLogSource = VALID_SOURCES.has(input.source ?? "") ? input.source! : "api";
  const action = redactText(input.action, 64).trim() || "event";
  const message = redactText(input.message, 500).trim() || action;
  const actorId = input.actorId != null && String(input.actorId).trim() ? redactText(input.actorId, 64) : null;
  const method = input.method ? String(input.method).toUpperCase().replace(/[^A-Z]/g, "").slice(0, 10) || null : null;
  const reqPath = input.path ? redactText(input.path, 255) : null;
  const statusCode =
    typeof input.statusCode === "number" && Number.isFinite(input.statusCode) && input.statusCode >= 0
      ? Math.min(65535, Math.floor(input.statusCode))
      : null;
  const durationMs =
    typeof input.durationMs === "number" && Number.isFinite(input.durationMs) && input.durationMs >= 0
      ? Math.min(4_294_967_295, Math.round(input.durationMs))
      : null;
  const ip = input.ip ? redactText(input.ip, 64) : null;
  const requestId = input.requestId ? redactText(input.requestId, 64) : null;

  return {
    createdAt: input.createdAt instanceof Date && !Number.isNaN(input.createdAt.getTime()) ? input.createdAt : new Date(),
    level,
    category,
    source,
    action,
    actorType: input.actorType ?? null,
    actorId,
    method,
    path: reqPath,
    statusCode,
    durationMs,
    ip,
    requestId,
    message,
    metaJson: serializeSafeMeta(input.meta),
  };
}

function parseMetaJson(raw: string | null): Record<string, unknown> | unknown[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown> | unknown[]) : null;
  } catch {
    return null;
  }
}

function pushMemoryRow(entry: QueuedEntry): SystemLogRow {
  const row: SystemLogRow = {
    id: memNextId++,
    createdAt: entry.createdAt.toISOString(),
    level: entry.level,
    category: entry.category,
    source: entry.source,
    action: entry.action,
    actorType: entry.actorType,
    actorId: entry.actorId,
    method: entry.method,
    path: entry.path,
    statusCode: entry.statusCode,
    durationMs: entry.durationMs,
    ip: entry.ip,
    requestId: entry.requestId,
    message: entry.message,
    meta: parseMetaJson(entry.metaJson),
    metaRaw: entry.metaJson,
    aiExplanation: null,
    aiExplanationModel: null,
    aiExplainedAt: null,
  };
  memRows.push(row);
  if (memRows.length > MEMORY_RING_MAX) {
    memRows.splice(0, memRows.length - MEMORY_RING_MAX);
  }
  return row;
}

/** Синхронная неблокирующая запись в очередь (<0.1 мс). */
export function recordSystemLog(input: SystemLogInput): void {
  const entry = normalizeEntry(input);
  if (!useMysql()) {
    pushMemoryRow(entry);
    return;
  }
  if (writeQueue.length >= MAX_QUEUE_SIZE) {
    writeQueue.shift();
  }
  writeQueue.push(entry);
  if (writeQueue.length >= FLUSH_BATCH_SIZE && !flushing) {
    void flushSystemLogsAsync();
  }
}

function toMysqlDateTime(d: Date): string {
  return d.toISOString().replace("T", " ").replace("Z", "");
}

function mapMysqlRow(r: mysql.RowDataPacket): SystemLogRow {
  const rawMeta = r.meta_json != null ? String(r.meta_json) : null;
  const created = r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at ?? "");
  const explained =
    r.ai_explained_at instanceof Date
      ? r.ai_explained_at.toISOString()
      : r.ai_explained_at
        ? String(r.ai_explained_at)
        : null;
  return {
    id: Number(r.id),
    createdAt: created,
    level: (VALID_LEVELS.has(String(r.level)) ? String(r.level) : "info") as SystemLogLevel,
    category: (VALID_CATEGORIES.has(String(r.category)) ? String(r.category) : "system") as SystemLogCategory,
    source: (VALID_SOURCES.has(String(r.source)) ? String(r.source) : "api") as SystemLogSource,
    action: String(r.action ?? ""),
    actorType: r.actor_type ? (String(r.actor_type) as SystemLogActorType) : null,
    actorId: r.actor_id != null ? String(r.actor_id) : null,
    method: r.method != null ? String(r.method) : null,
    path: r.path != null ? String(r.path) : null,
    statusCode: r.status_code != null ? Number(r.status_code) : null,
    durationMs: r.duration_ms != null ? Number(r.duration_ms) : null,
    ip: r.ip != null ? String(r.ip) : null,
    requestId: r.request_id != null ? String(r.request_id) : null,
    message: String(r.message ?? ""),
    meta: parseMetaJson(rawMeta),
    metaRaw: rawMeta,
    aiExplanation: r.ai_explanation != null ? String(r.ai_explanation) : null,
    aiExplanationModel: r.ai_explanation_model != null ? String(r.ai_explanation_model) : null,
    aiExplainedAt: explained,
  };
}

export async function flushSystemLogsAsync(): Promise<void> {
  if (!useMysql() || flushing || writeQueue.length === 0) return;
  flushing = true;
  try {
    const p = await ensureTableReady();
    if (!p) return;
    while (writeQueue.length > 0) {
      const batch = writeQueue.splice(0, FLUSH_BATCH_SIZE);
      const placeholders = batch
        .map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .join(", ");
      const values: unknown[] = [];
      for (const e of batch) {
        values.push(
          toMysqlDateTime(e.createdAt),
          e.level,
          e.category,
          e.source,
          e.action,
          e.actorType,
          e.actorId,
          e.method,
          e.path,
          e.statusCode,
          e.durationMs,
          e.ip,
          e.requestId,
          e.message,
          e.metaJson,
        );
      }
      await p.query(
        `INSERT INTO system_logs (
          created_at, level, category, source, action,
          actor_type, actor_id, method, path, status_code,
          duration_ms, ip, request_id, message, meta_json
        ) VALUES ${placeholders}`,
        values,
      );
    }
  } catch (err) {
    console.error("[system-logs] flush failed:", err instanceof Error ? err.message : err);
  } finally {
    flushing = false;
  }
}

export function initSystemLogsStore(): void {
  if (!useMysql()) return;
  void ensureTableReady().catch((err) => {
    console.error("[system-logs] init table failed:", err instanceof Error ? err.message : err);
  });
  if (!flushTimer) {
    flushTimer = setInterval(() => {
      void flushSystemLogsAsync();
    }, FLUSH_INTERVAL_MS);
    flushTimer.unref?.();
  }
}

export function startSystemLogsPruneLoop(): void {
  if (!useMysql() || pruneTimer) return;
  const runPrune = () => {
    void pruneOldSystemLogs().catch((err) => {
      console.error("[system-logs] prune failed:", err instanceof Error ? err.message : err);
    });
  };
  const firstTimer = setTimeout(runPrune, 60_000);
  firstTimer.unref?.();
  pruneTimer = setInterval(runPrune, PRUNE_INTERVAL_MS);
  pruneTimer.unref?.();
}

export async function shutdownSystemLogsAsync(): Promise<void> {
  if (flushTimer) {
    clearInterval(flushTimer);
    flushTimer = null;
  }
  if (pruneTimer) {
    clearInterval(pruneTimer);
    pruneTimer = null;
  }
  await flushSystemLogsAsync();
  if (pool) {
    await pool.end().catch(() => {});
    pool = null;
    tableReadyPromise = null;
  }
}

function parseStatusToken(raw: string): ({ op: "=" | ">=" | "<=" | ">" | "<"; code: number } | { group: number }) | null {
  const s = raw.trim().toLowerCase();
  const groupMatch = /^([1-5])xx$/.exec(s);
  if (groupMatch) return { group: Number(groupMatch[1]) };
  const cmpMatch = /^(>=|<=|>|<|=)?(\d{3})$/.exec(s);
  if (!cmpMatch) return null;
  const op = (cmpMatch[1] || "=") as "=" | ">=" | "<=" | ">" | "<";
  return { op, code: Number(cmpMatch[2]) };
}

/** Разбирает KQL-подобную строку запроса (level:error status:>=400 category:payments "текст"). */
export function parseSystemLogQuery(raw: string | undefined): ParsedQuery {
  const out: ParsedQuery = {
    levels: [],
    categories: [],
    sources: [],
    methods: [],
    actorIds: [],
    pathPrefixes: [],
    statusRules: [],
    freeText: [],
  };
  const text = String(raw ?? "").trim();
  if (!text) return out;
  const tokens = text.match(/"[^"]*"|\S+/g) ?? [];
  for (const tok of tokens) {
    const clean = tok.startsWith('"') && tok.endsWith('"') ? tok.slice(1, -1) : tok;
    const colon = clean.indexOf(":");
    if (colon > 0 && !tok.startsWith('"')) {
      const k = clean.slice(0, colon).toLowerCase();
      const v = clean.slice(colon + 1).trim();
      if (!v) continue;
      if (k === "level" || k === "lvl") {
        out.levels.push(...v.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));
        continue;
      }
      if (k === "category" || k === "cat") {
        out.categories.push(...v.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));
        continue;
      }
      if (k === "source" || k === "src") {
        out.sources.push(...v.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));
        continue;
      }
      if (k === "method") {
        out.methods.push(...v.split(",").map((x) => x.trim().toUpperCase()).filter(Boolean));
        continue;
      }
      if (k === "actor" || k === "actor_id" || k === "user") {
        out.actorIds.push(v);
        continue;
      }
      if (k === "path") {
        out.pathPrefixes.push(v);
        continue;
      }
      if (k === "status" || k === "code") {
        const rule = parseStatusToken(v);
        if (rule) out.statusRules.push(rule);
        continue;
      }
    }
    if (clean.trim()) out.freeText.push(clean.trim());
  }
  return out;
}

function mergeParsedFilter(filter: SystemLogsFilter): {
  parsed: ParsedQuery;
  fromMs: number;
  toMs: number;
} {
  const parsed = parseSystemLogQuery(filter.q);
  if (filter.level) parsed.levels.push(...filter.level.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));
  if (filter.category) {
    parsed.categories.push(...filter.category.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));
  }
  if (filter.source) parsed.sources.push(...filter.source.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean));
  if (filter.method) parsed.methods.push(...filter.method.split(",").map((x) => x.trim().toUpperCase()).filter(Boolean));
  if (filter.actorId) parsed.actorIds.push(filter.actorId.trim());
  if (filter.pathPrefix) parsed.pathPrefixes.push(filter.pathPrefix.trim());
  if (filter.status) {
    for (const part of filter.status.split(",")) {
      const rule = parseStatusToken(part);
      if (rule) parsed.statusRules.push(rule);
    }
  }
  const now = Date.now();
  const parsedTo = filter.to ? Date.parse(filter.to) : NaN;
  const parsedFrom = filter.from ? Date.parse(filter.from) : NaN;
  const toMs = Number.isFinite(parsedTo) ? parsedTo : now;
  const fromMs = Number.isFinite(parsedFrom) ? parsedFrom : toMs - 24 * 60 * 60 * 1000;
  return {
    parsed: {
      levels: [...new Set(parsed.levels)],
      categories: [...new Set(parsed.categories)],
      sources: [...new Set(parsed.sources)],
      methods: [...new Set(parsed.methods)],
      actorIds: [...new Set(parsed.actorIds)],
      pathPrefixes: [...new Set(parsed.pathPrefixes)],
      statusRules: parsed.statusRules,
      freeText: parsed.freeText,
    },
    fromMs: Math.min(fromMs, toMs),
    toMs: Math.max(fromMs, toMs),
  };
}

function chooseBucketMs(rangeMs: number): number {
  if (rangeMs <= 20 * 60_000) return 60_000; // 1m
  if (rangeMs <= 2 * 60 * 60_000) return 5 * 60_000; // 5m
  if (rangeMs <= 12 * 60 * 60_000) return 15 * 60_000; // 15m
  if (rangeMs <= 48 * 60 * 60_000) return 60 * 60_000; // 1h
  if (rangeMs <= 10 * 24 * 60 * 60_000) return 6 * 60 * 60_000; // 6h
  return 24 * 60 * 60_000; // 1d
}

function buildSqlWhere(filter: SystemLogsFilter, includeBeforeId: boolean): {
  whereSql: string;
  params: unknown[];
  fromMs: number;
  toMs: number;
} {
  const { parsed, fromMs, toMs } = mergeParsedFilter(filter);
  const clauses: string[] = ["created_at >= ?", "created_at <= ?"];
  const params: unknown[] = [toMysqlDateTime(new Date(fromMs)), toMysqlDateTime(new Date(toMs))];

  if (includeBeforeId && typeof filter.beforeId === "number" && Number.isFinite(filter.beforeId) && filter.beforeId > 0) {
    clauses.push("id < ?");
    params.push(Math.floor(filter.beforeId));
  }
  if (parsed.levels.length > 0) {
    clauses.push(`level IN (${parsed.levels.map(() => "?").join(",")})`);
    params.push(...parsed.levels);
  }
  if (parsed.categories.length > 0) {
    clauses.push(`category IN (${parsed.categories.map(() => "?").join(",")})`);
    params.push(...parsed.categories);
  }
  if (parsed.sources.length > 0) {
    clauses.push(`source IN (${parsed.sources.map(() => "?").join(",")})`);
    params.push(...parsed.sources);
  }
  if (parsed.methods.length > 0) {
    clauses.push(`method IN (${parsed.methods.map(() => "?").join(",")})`);
    params.push(...parsed.methods);
  }
  if (parsed.actorIds.length > 0) {
    clauses.push(`actor_id IN (${parsed.actorIds.map(() => "?").join(",")})`);
    params.push(...parsed.actorIds);
  }
  for (const pp of parsed.pathPrefixes) {
    clauses.push("path LIKE ?");
    params.push(`${pp.replace(/[%_]/g, "\\$&")}%`);
  }
  if (parsed.statusRules.length > 0) {
    const sub: string[] = [];
    for (const rule of parsed.statusRules) {
      if ("group" in rule) {
        sub.push("(status_code >= ? AND status_code < ?)");
        params.push(rule.group * 100, (rule.group + 1) * 100);
      } else {
        sub.push(`status_code ${rule.op} ?`);
        params.push(rule.code);
      }
    }
    clauses.push(`(${sub.join(" OR ")})`);
  }
  for (const term of parsed.freeText) {
    const escaped = term.replace(/[%_]/g, "\\$&");
    const like = `%${escaped}%`;
    clauses.push("(message LIKE ? OR path LIKE ? OR action LIKE ? OR COALESCE(actor_id,'') LIKE ? OR COALESCE(meta_json,'') LIKE ?)");
    params.push(like, like, like, like, like);
  }

  return { whereSql: clauses.join(" AND "), params, fromMs, toMs };
}

function matchesMemRow(row: SystemLogRow, parsed: ParsedQuery, fromMs: number, toMs: number): boolean {
  const ts = Date.parse(row.createdAt);
  if (Number.isFinite(ts) && (ts < fromMs || ts > toMs)) return false;
  if (parsed.levels.length > 0 && !parsed.levels.includes(row.level)) return false;
  if (parsed.categories.length > 0 && !parsed.categories.includes(row.category)) return false;
  if (parsed.sources.length > 0 && !parsed.sources.includes(row.source)) return false;
  if (parsed.methods.length > 0 && (!row.method || !parsed.methods.includes(row.method))) return false;
  if (parsed.actorIds.length > 0 && (!row.actorId || !parsed.actorIds.includes(row.actorId))) return false;
  for (const pp of parsed.pathPrefixes) {
    if (!row.path || !row.path.startsWith(pp)) return false;
  }
  if (parsed.statusRules.length > 0) {
    if (row.statusCode == null) return false;
    const sc = row.statusCode;
    const anyMatch = parsed.statusRules.some((rule) => {
      if ("group" in rule) return sc >= rule.group * 100 && sc < (rule.group + 1) * 100;
      if (rule.op === "=") return sc === rule.code;
      if (rule.op === ">=") return sc >= rule.code;
      if (rule.op === "<=") return sc <= rule.code;
      if (rule.op === ">") return sc > rule.code;
      return sc < rule.code;
    });
    if (!anyMatch) return false;
  }
  if (parsed.freeText.length > 0) {
    const hay = `${row.message} ${row.path ?? ""} ${row.action} ${row.actorId ?? ""} ${row.metaRaw ?? ""}`.toLowerCase();
    for (const term of parsed.freeText) {
      if (!hay.includes(term.toLowerCase())) return false;
    }
  }
  return true;
}

export async function querySystemLogs(filter: SystemLogsFilter = {}): Promise<{
  items: SystemLogRow[];
  nextBeforeId: number | null;
  storageMode: "mysql" | "memory";
}> {
  const limit = Math.max(1, Math.min(100, Math.floor(Number(filter.limit) || 50)));
  if (useMysql()) {
    await flushSystemLogsAsync();
    const p = await ensureTableReady();
    if (p) {
      const { whereSql, params } = buildSqlWhere(filter, true);
      const [rows] = await p.query<mysql.RowDataPacket[]>(
        `SELECT * FROM system_logs WHERE ${whereSql} ORDER BY id DESC LIMIT ?`,
        [...params, limit + 1],
      );
      const hasMore = rows.length > limit;
      const sliced = hasMore ? rows.slice(0, limit) : rows;
      const items = sliced.map(mapMysqlRow);
      return {
        items,
        nextBeforeId: hasMore && items.length > 0 ? items[items.length - 1]!.id : null,
        storageMode: "mysql",
      };
    }
  }
  const { parsed, fromMs, toMs } = mergeParsedFilter(filter);
  const beforeId =
    typeof filter.beforeId === "number" && Number.isFinite(filter.beforeId) && filter.beforeId > 0
      ? Math.floor(filter.beforeId)
      : null;
  const matched: SystemLogRow[] = [];
  for (let i = memRows.length - 1; i >= 0; i--) {
    const row = memRows[i]!;
    if (beforeId != null && row.id >= beforeId) continue;
    if (!matchesMemRow(row, parsed, fromMs, toMs)) continue;
    matched.push(row);
    if (matched.length > limit) break;
  }
  const hasMore = matched.length > limit;
  const items = hasMore ? matched.slice(0, limit) : matched;
  return {
    items,
    nextBeforeId: hasMore && items.length > 0 ? items[items.length - 1]!.id : null,
    storageMode: "memory",
  };
}

function buildEmptyBuckets(fromMs: number, toMs: number, bucketMs: number): Map<number, SystemLogsHistogramBucket> {
  const map = new Map<number, SystemLogsHistogramBucket>();
  const start = Math.floor(fromMs / bucketMs) * bucketMs;
  const end = Math.floor(toMs / bucketMs) * bucketMs;
  const maxBuckets = 60;
  let count = 0;
  for (let t = start; t <= end && count < maxBuckets; t += bucketMs, count++) {
    map.set(t, { ts: new Date(t).toISOString(), info: 0, warn: 0, error: 0 });
  }
  return map;
}

export async function getSystemLogsStats(filter: SystemLogsFilter = {}): Promise<SystemLogsStats> {
  const { fromMs, toMs } = mergeParsedFilter(filter);
  const bucketMs = chooseBucketMs(Math.max(60_000, toMs - fromMs));
  const bucketSec = Math.max(60, Math.floor(bucketMs / 1000));

  if (useMysql()) {
    await flushSystemLogsAsync();
    const p = await ensureTableReady();
    if (p) {
      const { whereSql, params } = buildSqlWhere(filter, false);
      const [[countRow]] = await p.query<mysql.RowDataPacket[]>(
        `SELECT COUNT(*) AS total FROM system_logs WHERE ${whereSql}`,
        params,
      );
      const [histRows] = await p.query<mysql.RowDataPacket[]>(
        `SELECT FLOOR(UNIX_TIMESTAMP(created_at) / ?) * ? AS bucket_sec,
                SUM(CASE WHEN level = 'error' THEN 1 ELSE 0 END) AS err_cnt,
                SUM(CASE WHEN level = 'warn' THEN 1 ELSE 0 END) AS warn_cnt,
                SUM(CASE WHEN level NOT IN ('error','warn') THEN 1 ELSE 0 END) AS info_cnt
         FROM system_logs
         WHERE ${whereSql}
         GROUP BY bucket_sec
         ORDER BY bucket_sec ASC`,
        [bucketSec, bucketSec, ...params],
      );
      const buckets = buildEmptyBuckets(fromMs, toMs, bucketMs);
      for (const hr of histRows) {
        const ms = Number(hr.bucket_sec) * 1000;
        const b = buckets.get(ms) ?? { ts: new Date(ms).toISOString(), info: 0, warn: 0, error: 0 };
        b.info = Number(hr.info_cnt ?? 0);
        b.warn = Number(hr.warn_cnt ?? 0);
        b.error = Number(hr.err_cnt ?? 0);
        buckets.set(ms, b);
      }

      const fetchFacet = async (col: string, expr = col): Promise<SystemLogsFacetItem[]> => {
        const [rows] = await p.query<mysql.RowDataPacket[]>(
          `SELECT ${expr} AS val, COUNT(*) AS cnt FROM system_logs WHERE ${whereSql} AND ${col} IS NOT NULL GROUP BY val ORDER BY cnt DESC LIMIT 12`,
          params,
        );
        return rows.map((r) => ({ value: String(r.val), count: Number(r.cnt ?? 0) }));
      };

      const [level, category, source, method, statusGroup] = await Promise.all([
        fetchFacet("level"),
        fetchFacet("category"),
        fetchFacet("source"),
        fetchFacet("method"),
        fetchFacet("status_code", "CONCAT(FLOOR(status_code / 100), 'xx')"),
      ]);

      return {
        storageMode: "mysql",
        totalInRange: Number(countRow?.total ?? 0),
        retentionDays: SYSTEM_LOGS_RETENTION_DAYS,
        bucketMs,
        histogram: [...buckets.values()].sort((a, b) => a.ts.localeCompare(b.ts)),
        facets: { level, category, source, method, statusGroup },
      };
    }
  }

  const { parsed } = mergeParsedFilter(filter);
  const buckets = buildEmptyBuckets(fromMs, toMs, bucketMs);
  const counts = {
    level: new Map<string, number>(),
    category: new Map<string, number>(),
    source: new Map<string, number>(),
    method: new Map<string, number>(),
    statusGroup: new Map<string, number>(),
  };
  const inc = (m: Map<string, number>, key: string | null) => {
    if (!key) return;
    m.set(key, (m.get(key) ?? 0) + 1);
  };
  let totalInRange = 0;
  for (const row of memRows) {
    if (!matchesMemRow(row, parsed, fromMs, toMs)) continue;
    totalInRange += 1;
    const ms = Math.floor(Date.parse(row.createdAt) / bucketMs) * bucketMs;
    const b = buckets.get(ms) ?? { ts: new Date(ms).toISOString(), info: 0, warn: 0, error: 0 };
    if (row.level === "error") b.error += 1;
    else if (row.level === "warn") b.warn += 1;
    else b.info += 1;
    buckets.set(ms, b);

    inc(counts.level, row.level);
    inc(counts.category, row.category);
    inc(counts.source, row.source);
    inc(counts.method, row.method);
    inc(counts.statusGroup, row.statusCode != null ? `${Math.floor(row.statusCode / 100)}xx` : null);
  }
  const toArr = (m: Map<string, number>): SystemLogsFacetItem[] =>
    [...m.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([value, count]) => ({ value, count }));

  return {
    storageMode: "memory",
    totalInRange,
    retentionDays: SYSTEM_LOGS_RETENTION_DAYS,
    bucketMs,
    histogram: [...buckets.values()].sort((a, b) => a.ts.localeCompare(b.ts)),
    facets: {
      level: toArr(counts.level),
      category: toArr(counts.category),
      source: toArr(counts.source),
      method: toArr(counts.method),
      statusGroup: toArr(counts.statusGroup),
    },
  };
}

export async function getSystemLogById(id: number): Promise<SystemLogRow | null> {
  const safeId = Math.floor(Number(id) || 0);
  if (safeId <= 0) return null;
  if (useMysql()) {
    await flushSystemLogsAsync();
    const p = await ensureTableReady();
    if (p) {
      const [rows] = await p.query<mysql.RowDataPacket[]>("SELECT * FROM system_logs WHERE id = ? LIMIT 1", [safeId]);
      return rows[0] ? mapMysqlRow(rows[0]) : null;
    }
  }
  return memRows.find((r) => r.id === safeId) ?? null;
}

export async function saveSystemLogAiExplanation(
  id: number,
  explanation: string,
  model: string,
): Promise<{ explainedAt: string }> {
  const safeId = Math.floor(Number(id) || 0);
  const now = new Date();
  const cleanText = String(explanation ?? "").trim().slice(0, 6000);
  const cleanModel = String(model ?? "").trim().slice(0, 64);
  if (useMysql()) {
    const p = await ensureTableReady();
    if (p) {
      await p.query(
        "UPDATE system_logs SET ai_explanation = ?, ai_explanation_model = ?, ai_explained_at = ? WHERE id = ?",
        [cleanText, cleanModel, toMysqlDateTime(now), safeId],
      );
      return { explainedAt: now.toISOString() };
    }
  }
  const row = memRows.find((r) => r.id === safeId);
  if (row) {
    row.aiExplanation = cleanText;
    row.aiExplanationModel = cleanModel;
    row.aiExplainedAt = now.toISOString();
  }
  return { explainedAt: now.toISOString() };
}

export async function pruneOldSystemLogs(
  retentionDays = SYSTEM_LOGS_RETENTION_DAYS,
  maxRows = SYSTEM_LOGS_MAX_ROWS,
): Promise<{ deleted: number }> {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
  if (useMysql()) {
    const p = await ensureTableReady();
    if (!p) return { deleted: 0 };
    let deleted = 0;
    for (let i = 0; i < 20; i++) {
      const [res] = await p.query<mysql.ResultSetHeader>(
        "DELETE FROM system_logs WHERE created_at < ? LIMIT 10000",
        [toMysqlDateTime(cutoff)],
      );
      deleted += res.affectedRows;
      if (res.affectedRows < 10_000) break;
    }
    const [[cnt]] = await p.query<mysql.RowDataPacket[]>("SELECT COUNT(*) AS total FROM system_logs");
    const overflow = Number(cnt?.total ?? 0) - maxRows;
    if (overflow > 0) {
      const [res] = await p.query<mysql.ResultSetHeader>("DELETE FROM system_logs ORDER BY id ASC LIMIT ?", [
        Math.min(overflow, 50_000),
      ]);
      deleted += res.affectedRows;
    }
    return { deleted };
  }
  const cutoffMs = cutoff.getTime();
  const before = memRows.length;
  for (let i = memRows.length - 1; i >= 0; i--) {
    if (Date.parse(memRows[i]!.createdAt) < cutoffMs) {
      memRows.splice(i, 1);
    }
  }
  return { deleted: before - memRows.length };
}

export async function clearSystemLogs(): Promise<{ deleted: number }> {
  writeQueue.length = 0;
  if (useMysql()) {
    const p = await ensureTableReady();
    if (p) {
      const [res] = await p.query<mysql.ResultSetHeader>("DELETE FROM system_logs");
      return { deleted: res.affectedRows };
    }
  }
  const deleted = memRows.length;
  memRows.length = 0;
  return { deleted };
}

/** Только для unit/API-тестов: сбросить in-memory журнал. */
export function resetSystemLogsMemoryForTests(): void {
  memRows.length = 0;
  writeQueue.length = 0;
  memNextId = 1;
}
