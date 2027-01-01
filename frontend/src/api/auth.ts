import type { PanelSettings, PanelSettingsResponse } from "../panelSettingsTypes";
import { handle, jsonHeaders } from "./client";

export type AuthMeResult = {
  ok: boolean;
  unauthorized?: boolean;
  transientError?: boolean;
};

async function authMeAttempt(timeoutMs: number): Promise<AuthMeResult> {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch("/api/auth/me", {
      credentials: "include",
      signal: controller?.signal,
    });
    if (res.status === 401) {
      return { ok: false, unauthorized: true };
    }
    if (res.status >= 500) {
      return { ok: false, transientError: true };
    }
    const data = await handle<{ ok?: boolean }>(res);
    return data.ok ? { ok: true } : { ok: false, unauthorized: true };
  } catch {
    return { ok: false, transientError: true };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

let authMeInflight: Promise<AuthMeResult> | null = null;
let authMePrefetched: { at: number; result: AuthMeResult } | null = null;
const AUTH_ME_PREFETCH_TTL_MS = 4_000;

async function runAuthMe(): Promise<AuthMeResult> {
  const first = await authMeAttempt(5000);
  if (!first.transientError) return first;
  await new Promise((r) => setTimeout(r, 300));
  return authMeAttempt(7000);
}

/** Предзагрузка /api/auth/me параллельно со скачиванием чанка AdminApp (убирает водопад на холодном старте). */
export function prefetchAuthMe(): void {
  if (authMeInflight) return;
  if (authMePrefetched && Date.now() - authMePrefetched.at < AUTH_ME_PREFETCH_TTL_MS) return;
  const p = runAuthMe()
    .then((res) => {
      authMePrefetched = { at: Date.now(), result: res };
      return res;
    })
    .finally(() => {
      if (authMeInflight === p) authMeInflight = null;
    });
  authMeInflight = p;
}

export async function authMe(): Promise<AuthMeResult> {
  if (authMePrefetched && Date.now() - authMePrefetched.at < AUTH_ME_PREFETCH_TTL_MS) {
    const cached = authMePrefetched.result;
    authMePrefetched = null;
    return cached;
  }
  if (authMeInflight) {
    const res = await authMeInflight;
    authMePrefetched = null;
    return res;
  }
  const p = runAuthMe().finally(() => {
    if (authMeInflight === p) authMeInflight = null;
  });
  authMeInflight = p;
  return p;
}

export async function checkWebAppAdminGate(initData: string): Promise<{ ok: boolean }> {
  const res = await fetch("/api/auth/webapp-admin-check", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ init_data: initData }),
  });
  return handle(res);
}

export type LoginStepOneResponse = { ok: true } | { ok: false; requires_code: true };

export async function loginWebAppAdmin(initData: string): Promise<LoginStepOneResponse> {
  const res = await fetch("/api/auth/webapp-admin-login", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ init_data: initData }),
  });
  return handle(res);
}

export async function checkPanelAccessPath(path: string): Promise<boolean> {
  try {
    const res = await fetch("/api/public/check-access-path", {
      method: "POST",
      credentials: "include",
      headers: jsonHeaders,
      body: JSON.stringify({ path }),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { ok?: boolean };
    return data.ok === true;
  } catch {
    return false;
  }
}

export const LOGIN_FETCH_TIMEOUT_MS = 15_000;

async function fetchAuthWithTimeout<T>(url: string, body: Record<string, unknown>, timeoutMs = LOGIN_FETCH_TIMEOUT_MS): Promise<T> {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  let timedOut = false;
  const timer = controller
    ? setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs)
    : null;
  try {
    const res = await fetch(url, {
      method: "POST",
      credentials: "include",
      headers: jsonHeaders,
      body: JSON.stringify(body),
      signal: controller?.signal,
    });
    return await handle<T>(res);
  } catch (e) {
    if (timedOut || (e instanceof DOMException && e.name === "AbortError")) {
      throw new Error("login_timeout");
    }
    throw e;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function login(
  username: string,
  password: string,
  accessPath?: string,
): Promise<LoginStepOneResponse> {
  return fetchAuthWithTimeout<LoginStepOneResponse>("/api/auth/login", {
    username,
    password,
    ...(accessPath ? { accessPath } : {}),
  });
}

export async function loginVerifyCode(code: string): Promise<{ ok: boolean }> {
  return fetchAuthWithTimeout<{ ok: boolean }>("/api/auth/login/verify", { code });
}

export async function logout(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST", credentials: "include" });
}

export async function changeAdminPassword(
  oldPassword: string,
  newPassword: string,
): Promise<{ ok: true }> {
  const res = await fetch("/api/auth/change-password", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ oldPassword, newPassword }),
  });
  return handle(res);
}

export type PanelUpdateCheckDto = {
  managed?: boolean;
  ok: boolean;
  gitAvailable: boolean;
  updateAvailable: boolean;
  localSha: string | null;
  remoteSha: string | null;
  behindCount: number;
  branch: string | null;
  currentVersion: string;
  message?: string;
  error?: string;
};

export async function checkPanelUpdates(opts?: { force?: boolean }): Promise<PanelUpdateCheckDto> {
  const qs = opts?.force ? "?force=1" : "";
  const res = await fetch(`/api/settings/updates/check${qs}`, { credentials: "include" });
  return handle(res);
}

export async function applyPanelUpdates(): Promise<{
  ok: true;
  behindApplied: number;
  currentVersion: string;
  message: string;
  restarting?: boolean;
}> {
  const res = await fetch("/api/settings/updates/apply", {
    method: "POST",
    credentials: "include",
  });
  return handle(res);
}

export function isPanelUpdateRestartError(error: unknown): boolean {
  const s = String(error ?? "").toLowerCase();
  return (
    s.includes("504") ||
    s.includes("502") ||
    s.includes("503") ||
    s.includes("gateway time-out") ||
    s.includes("gateway timeout") ||
    s.includes("failed to fetch") ||
    s.includes("networkerror") ||
    s.includes("load failed") ||
    s.includes("<html>")
  );
}

export async function waitForPanelHealth(opts?: {
  timeoutMs?: number;
  intervalMs?: number;
}): Promise<boolean> {
  const timeoutMs = opts?.timeoutMs ?? 15 * 60_000;
  const intervalMs = opts?.intervalMs ?? 2500;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      if (res.ok) {
        const body = (await res.json()) as { ok?: boolean };
        if (body.ok) return true;
      }
    } catch {
      /* сервер ещё перезапускается */
    }
    await new Promise((resolve) => window.setTimeout(resolve, intervalMs));
  }
  return false;
}

export type PanelHttpsStatusDto = {
  ok: boolean;
  domain: string | null;
  httpsEnabled: boolean;
  certExists: boolean;
  envHttps: boolean;
  requestHttps: boolean;
  canEnable: boolean;
  httpsUrl: string | null;
  httpUrl: string | null;
  message: string;
};

export async function fetchPanelHttpsStatus(): Promise<PanelHttpsStatusDto> {
  const res = await fetch("/api/settings/https/status", { credentials: "include" });
  return handle(res);
}

export async function enablePanelHttps(domain?: string): Promise<{
  ok: true;
  domain: string;
  httpsUrl: string;
  message: string;
  restarting?: boolean;
  log?: string;
}> {
  const res = await fetch("/api/settings/https/enable", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(domain ? { domain } : {}),
  });
  return handle(res);
}


export type PanelSettingsPatchPayload = {
  settings?: Partial<PanelSettings>;
  botToken?: string;
  geminiApiKey?: string;
  clearGeminiApiKey?: boolean;
  deepseekApiKey?: string;
  clearDeepseekApiKey?: boolean;
  usersDayminusApiKey?: string;
  clearUsersDayminusApiKey?: boolean;
  happWhitelistCryptLine?: string;
  clearHappWhitelistCryptLine?: boolean;
};

export async function fetchPanelSettings(): Promise<PanelSettingsResponse> {
  const res = await fetch("/api/settings", { credentials: "include" });
  return handle(res);
}

export async function fetchPanelTelegramBotToken(): Promise<{ botToken: string }> {
  const res = await fetch("/api/settings/telegram-bot-token", { credentials: "include" });
  return handle(res);
}

export async function fetchPanelDeepseekApiKey(): Promise<{ deepseekApiKey: string }> {
  const res = await fetch("/api/settings/deepseek-api-key", { credentials: "include" });
  return handle(res);
}

export async function testDeepseekConnection(payload: {
  apiKey?: string;
  model?: string;
  baseUrl?: string;
}): Promise<{ ok: boolean; model?: string; latencyMs?: number; error?: string }> {
  const res = await fetch("/api/settings/test-deepseek", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export type AiLogEntryDto = {
  id: string;
  ts: number;
  chatId: number;
  tgUserId: number;
  username?: string;
  prompt: string;
  reply?: string;
  ok: boolean;
  error?: string;
  model: string;
  latencyMs: number;
};

export async function fetchAiLogs(limit = 200): Promise<{ entries: AiLogEntryDto[] }> {
  const res = await fetch(`/api/settings/ai-logs?limit=${limit}`, { credentials: "include" });
  return handle(res);
}

export async function clearAiLogs(): Promise<{ ok: boolean; cleared: number }> {
  const res = await fetch("/api/settings/ai-logs", { method: "DELETE", credentials: "include" });
  return handle(res);
}

export async function patchPanelSettings(payload: PanelSettingsPatchPayload): Promise<PanelSettingsResponse> {
  const res = await fetch("/api/settings", {
    method: "PATCH",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export async function uploadPanelAvatar(photo_base64: string, photo_mime: string): Promise<PanelSettingsResponse> {
  const res = await fetch("/api/settings/avatar", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ photo_base64, photo_mime }),
  });
  return handle(res);
}

export async function deletePanelAvatar(): Promise<PanelSettingsResponse> {
  const res = await fetch("/api/settings/avatar", { method: "DELETE", credentials: "include" });
  return handle(res);
}

export async function requestPanelDisableCode(password: string): Promise<{ ok: boolean; expires_in_seconds: number }> {
  const res = await fetch("/api/settings/panel-disable/request-code", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ password }),
  });
  return handle(res);
}

export async function confirmPanelDisable(code: string): Promise<{ ok: boolean; panelDisabled: boolean }> {
  const res = await fetch("/api/settings/panel-disable/confirm", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ code }),
  });
  return handle(res);
}

export async function restorePanelDisable(password: string): Promise<{ ok: boolean; panelDisabled: boolean }> {
  const res = await fetch("/api/settings/panel-disable/restore", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ password }),
  });
  return handle(res);
}

export async function resetPanelSettings(): Promise<PanelSettingsResponse> {
  const res = await fetch("/api/settings/reset", { method: "POST", credentials: "include" });
  return handle(res);
}

export async function importPanelSettings(settings: PanelSettings): Promise<PanelSettingsResponse> {
  const res = await fetch("/api/settings/import", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ settings }),
  });
  return handle(res);
}

export async function testTelegramBot(botToken?: string): Promise<{ ok: boolean; username?: string; name?: string; message?: string; error?: string }> {
  const res = await fetch("/api/settings/telegram/test-bot", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(botToken ? { botToken } : {}),
  });
  return handle(res);
}

export async function testTelegramAdminMessage(): Promise<{ ok: boolean; error?: string }> {
  const res = await fetch("/api/settings/telegram/test-message", {
    method: "POST",
    credentials: "include",
  });
  return handle(res);
}

export async function fetchPanelSystemInfo(): Promise<Record<string, unknown>> {
  const res = await fetch("/api/settings/system", { credentials: "include" });
  return handle(res);
}

export function panelSettingsExportUrl(): string {
  return "/api/settings/export";
}


export type WorkerStatusDto = {
  id: string;
  name: string;
  description?: string;
  intervalMs?: number;
  status: "idle" | "running" | "error" | "stopped";
  lastRunAt: string | null;
  lastSuccessAt: string | null;
  lastErrorAt: string | null;
  lastError: string | null;
  consecutiveFailures: number;
  runCount: number;
  successCount: number;
  failureCount: number;
  lastDurationMs: number | null;
};

export type DetailedHealthDto = {
  ok: boolean;
  uptime: number;
  timestamp: string;
  process: {
    nodeVersion: string;
    pid: number;
    memoryUsage: {
      rssMb: number;
      heapTotalMb: number;
      heapUsedMb: number;
    };
  };
  summary: {
    total: number;
    healthy: number;
    failing: number;
    running: number;
    allHealthy: boolean;
  };
  workers: WorkerStatusDto[];
  storage: {
    mode: string;
  };
};

export async function fetchDetailedHealth(): Promise<DetailedHealthDto> {
  const res = await fetch("/api/health/detailed", { credentials: "include" });
  return handle(res);
}

export type ServerLoadPointDto = {
  ts: number;
  cpuPct: number;
  procCpuPct: number;
  load1: number;
  ramPct: number;
  rssMb: number;
  heapUsedMb: number;
  rps: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  http2xx: number;
  http3xx: number;
  http4xx: number;
  http5xx: number;
  errorRatePct: number;
  inFlight: number;
  inFlightPeak: number;
  eventLoopLagP99Ms: number;
  eluPct: number;
  netRxBps: number;
  netTxBps: number;
};

export type ServerLoadSnapshotDto = {
  ok: true;
  timestamp: string;
  intervalSec: number;
  uptimeSec: number;
  platform: string;
  netSource: "proc_net_dev" | "http_bytes";
  current: {
    cpu: {
      totalPct: number;
      processPct: number;
      cores: number;
      loadAvg: [number, number, number];
    };
    memory: {
      totalMb: number;
      usedMb: number;
      freeMb: number;
      usedPct: number;
      rssMb: number;
      heapUsedMb: number;
      heapTotalMb: number;
      heapLimitMb: number;
    };
    rps: {
      current: number;
      peak: number;
      totalWindowRequests: number;
    };
    latency: {
      p50Ms: number;
      p95Ms: number;
      p99Ms: number;
      avgMs: number;
      sampleCount: number;
    };
    httpCodes: {
      c2xx: number;
      c3xx: number;
      c4xx: number;
      c5xx: number;
      total: number;
      errorRatePct: number;
      serverErrorRatePct: number;
    };
    connections: {
      inFlight: number;
      peak: number;
    };
    eventLoop: {
      lagP50Ms: number;
      lagP99Ms: number;
      lagMaxMs: number;
      eluPct: number;
    };
    network: {
      rxBps: number;
      txBps: number;
      source: "proc_net_dev" | "http_bytes";
    };
    disk: {
      available: boolean;
      path: string;
      totalGb: number;
      usedGb: number;
      freeGb: number;
      usedPct: number;
    };
  };
  history: ServerLoadPointDto[];
};

export async function fetchServerLoad(signal?: AbortSignal): Promise<ServerLoadSnapshotDto> {
  const res = await fetch("/api/health/load", {
    credentials: "include",
    cache: "no-store",
    signal,
  });
  return handle(res);
}

export type PanelRknStatus = "ok" | "unreachable" | "blocked" | "unknown";

export type PanelRknRegionDto = {
  region: string;
  name: string;
  flag: string;
  isUp: boolean | null;
  statusCode: number | null;
  responseTimeMs: number | null;
  error: string | null;
};

export type PanelRknCheckDto = {
  ok: boolean;
  target: string;
  status: PanelRknStatus;
  blocked: boolean;
  reachableFromRu: boolean | null;
  http404Fallback: boolean;
  summary: string;
  detail: string;
  registryVerdict: string | null;
  reason: string | null;
  authority: string | null;
  dateAdded: string | null;
  httpStatusCode: number | null;
  responseTimeMs: number | null;
  regions: PanelRknRegionDto[];
  checkedAt: string;
  cached: boolean;
  checkUrl: string;
  error?: string;
};

export async function fetchPanelRknCheck(options?: { force?: boolean }): Promise<PanelRknCheckDto> {
  const qs = options?.force ? "?force=1" : "";
  const res = await fetch(`/api/health/rkn-check${qs}`, { credentials: "include" });
  return handle(res);
}

export type AvailabilityCheckItemDto = {
  id: string;
  name: string;
  category: "public_panel" | "cascade_bridge" | "vpn_server" | "system";
  target: string;
  status: "ok" | "degraded" | "down";
  latencyMs: number | null;
  error: string | null;
  consecutiveFailures: number;
  lastCheckedAt: string;
  lastOkAt: string | null;
  downSince: string | null;
};

export type AvailabilityEventDto = {
  id: string;
  at: string;
  checkId: string;
  checkName: string;
  kind: "down" | "recovered";
  detail: string;
  alertSent: boolean;
};

export type SystemAvailabilityDto = {
  overall: "ok" | "degraded" | "down";
  checkedAt: string | null;
  intervalSec: number;
  alertsConfigured: boolean;
  adminRecipientsCount: number;
  checks: AvailabilityCheckItemDto[];
  recentEvents: AvailabilityEventDto[];
};

export async function fetchSystemAvailability(): Promise<SystemAvailabilityDto> {
  const res = await fetch("/api/health/availability", { credentials: "include" });
  return handle(res);
}

export async function triggerSystemAvailabilityCheck(): Promise<SystemAvailabilityDto> {
  const res = await fetch("/api/health/availability/check", {
    method: "POST",
    credentials: "include",
  });
  return handle(res);
}

export async function sendTestSystemAvailabilityAlert(): Promise<{ ok: boolean; recipients: number; error?: string }> {
  const res = await fetch("/api/health/availability/test-alert", {
    method: "POST",
    credentials: "include",
  });
  return handle(res);
}


export type StatsPeriod = "today" | "7d" | "30d" | "all";

export type StatsWindowCounts = {
  today: number;
  d7: number;
  d30: number;
  all: number;
  period: number;
};

export type StatisticsDailyVisit = {
  date: string;
  label: string;
  bot_opens: number;
  bot_unique: number;
  webapp_opens: number;
  webapp_unique: number;
};

export type StatisticsDailyRevenue = {
  date: string;
  label: string;
  amount_rub: number;
  count: number;
};

export type StatisticsOverviewDto = {
  period: StatsPeriod;
  timezone: string;
  generated_at: string;
  visits: {
    bot_opens: StatsWindowCounts;
    bot_unique: StatsWindowCounts;
    webapp_opens: StatsWindowCounts;
    webapp_unique: StatsWindowCounts;
    total_unique_visitors: StatsWindowCounts;
    channel_split: {
      bot_only: number;
      webapp_only: number;
      both: number;
    };
    daily: StatisticsDailyVisit[];
  };
  revenue: {
    today_rub: number;
    d7_rub: number;
    d30_rub: number;
    all_rub: number;
    period_rub: number;
    period_count: number;
    avg_check_rub: number;
    paying_users_period: number;
    conversion_pct: number;
    by_channel: {
      chat: { amount_rub: number; count: number };
      webapp: { amount_rub: number; count: number };
      admin: { amount_rub: number; count: number };
    };
    by_kind: Array<{ kind: string; label: string; amount_rub: number; count: number }>;
    by_plan: Array<{ plan_title: string; amount_rub: number; count: number }>;
    daily: StatisticsDailyRevenue[];
  };
  subscriptions: {
    total: number;
    active: number;
    expired: number;
    disabled: number;
    online_now: number;
    expiring_soon: number;
    test_total: number;
    test_active: number;
    new_in_period: number;
    renewals_in_period: number;
  };
};

export type StatisticsVisitorItemDto = {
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
  channel: "bot" | "webapp" | "both";
  total_opens: number;
  linked_user_id: number | null;
  linked_user_name: string | null;
  linked_user_enable: boolean;
  subscriptions_count: number;
  subscription_status: "active" | "expired" | "disabled" | "test" | "none";
  total_paid_rub: number;
  payments_count: number;
};

export type StatisticsVisitorsResponseDto = {
  items: StatisticsVisitorItemDto[];
  total: number;
  page: number;
  limit: number;
};

export async function getStatisticsOverview(period: StatsPeriod = "7d"): Promise<StatisticsOverviewDto> {
  const qs = new URLSearchParams({ period });
  const res = await fetch(`/api/statistics/overview?${qs.toString()}`, {
    credentials: "include",
  });
  return handle(res);
}

export async function listStatisticsVisitors(opts?: {
  search?: string;
  channel?: "all" | "bot" | "webapp" | "both";
  status?: "all" | "active" | "expired" | "disabled" | "test" | "none";
  sort?: "last_seen" | "opens" | "paid" | "first_seen";
  page?: number;
  limit?: number;
}): Promise<StatisticsVisitorsResponseDto> {
  const qs = new URLSearchParams();
  if (opts?.search) qs.set("search", opts.search);
  if (opts?.channel && opts.channel !== "all") qs.set("channel", opts.channel);
  if (opts?.status && opts.status !== "all") qs.set("status", opts.status);
  if (opts?.sort) qs.set("sort", opts.sort);
  if (opts?.page) qs.set("page", String(opts.page));
  if (opts?.limit) qs.set("limit", String(opts.limit));
  const res = await fetch(`/api/statistics/visitors?${qs.toString()}`, {
    credentials: "include",
  });
  return handle(res);
}
