import { handle, jsonHeaders } from "./client";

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

export type SystemLogEntryDto = {
  id: number;
  createdAt: string;
  level: SystemLogLevel;
  category: SystemLogCategory;
  source: string;
  action: string;
  actorType: string | null;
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

export type SystemLogsQuery = {
  q?: string;
  level?: string;
  category?: string;
  source?: string;
  method?: string;
  status?: string;
  actorId?: string;
  path?: string;
  from?: string;
  to?: string;
  beforeId?: number;
  limit?: number;
};

export type SystemLogsFacetItemDto = {
  value: string;
  count: number;
};

export type SystemLogsHistogramBucketDto = {
  ts: string;
  info: number;
  warn: number;
  error: number;
};

export type SystemLogsStatsDto = {
  ok: true;
  storageMode: "mysql" | "memory";
  totalInRange: number;
  retentionDays: number;
  bucketMs: number;
  histogram: SystemLogsHistogramBucketDto[];
  facets: {
    level: SystemLogsFacetItemDto[];
    category: SystemLogsFacetItemDto[];
    source: SystemLogsFacetItemDto[];
    method: SystemLogsFacetItemDto[];
    statusGroup: SystemLogsFacetItemDto[];
  };
};

export type SystemLogExplainResultDto = {
  ok: true;
  explanation: string;
  model: string;
  explainedAt: string;
  cached: boolean;
};

function buildSystemLogsQueryString(params: SystemLogsQuery): string {
  const qs = new URLSearchParams();
  if (params.q?.trim()) qs.set("q", params.q.trim());
  if (params.level?.trim()) qs.set("level", params.level.trim());
  if (params.category?.trim()) qs.set("category", params.category.trim());
  if (params.source?.trim()) qs.set("source", params.source.trim());
  if (params.method?.trim()) qs.set("method", params.method.trim());
  if (params.status?.trim()) qs.set("status", params.status.trim());
  if (params.actorId?.trim()) qs.set("actor_id", params.actorId.trim());
  if (params.path?.trim()) qs.set("path", params.path.trim());
  if (params.from?.trim()) qs.set("from", params.from.trim());
  if (params.to?.trim()) qs.set("to", params.to.trim());
  if (params.beforeId && params.beforeId > 0) qs.set("before_id", String(params.beforeId));
  if (params.limit && params.limit > 0) qs.set("limit", String(params.limit));
  const raw = qs.toString();
  return raw ? `?${raw}` : "";
}

export async function fetchSystemLogs(
  params: SystemLogsQuery = {},
  signal?: AbortSignal,
): Promise<{ ok: true; items: SystemLogEntryDto[]; nextBeforeId: number | null; storageMode: "mysql" | "memory" }> {
  const res = await fetch(`/api/system-logs${buildSystemLogsQueryString(params)}`, {
    credentials: "include",
    signal,
  });
  return handle(res);
}

export async function fetchSystemLogsStats(
  params: SystemLogsQuery = {},
  signal?: AbortSignal,
): Promise<SystemLogsStatsDto> {
  const res = await fetch(`/api/system-logs/stats${buildSystemLogsQueryString(params)}`, {
    credentials: "include",
    signal,
  });
  return handle(res);
}

export async function explainSystemLogWithAi(
  id: number,
  opts?: { force?: boolean },
): Promise<SystemLogExplainResultDto> {
  const res = await fetch(`/api/system-logs/${id}/explain`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ force: Boolean(opts?.force) }),
  });
  return handle(res);
}

export async function clearSystemLogs(): Promise<{ ok: true; deleted: number }> {
  const res = await fetch("/api/system-logs", {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}
