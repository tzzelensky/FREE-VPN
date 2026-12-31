import { callDeepseekChatCompletion, isDeepseekApiKeyConfigured } from "./deepseekAi.js";
import type {
  BotHunterAccountHealthStatus,
  BotHunterMtprotoAccount,
  BotHunterSettings,
} from "./botHunterTypes.js";
import type { BotHunterSeenEntry } from "./botHunterStore.js";
import { recordSystemLog } from "./systemLogsStore.js";
import { getTelegramAdminIds, getTelegramBotToken } from "./telegram/env.js";
import { sendTelegramHtmlKeep } from "./telegram/api.js";
import { escHtml } from "./telegram/format.js";

/** Единый TTL автосброса памяти seen_bots по умолчанию (5 дней = 120 часов). */
export const DEFAULT_SEEN_RETRY_DAYS = 5;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_SEARCH_QUERIES_POOL = 40;
export const QUERY_EXPANSION_COOLDOWN_MS = 6 * 60 * 60 * 1000;

export function clampSeenRetryDays(raw: unknown, fallback = DEFAULT_SEEN_RETRY_DAYS): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(1, Math.min(90, Math.floor(n)));
}

export function resolveSeenRetryMs(
  settings?: Partial<Pick<BotHunterSettings, "seen_fail_retry_days" | "seen_ok_retry_days">>,
): { okRetryMs: number; failRetryMs: number; okRetryDays: number; failRetryDays: number } {
  const okRetryDays = clampSeenRetryDays(settings?.seen_ok_retry_days, DEFAULT_SEEN_RETRY_DAYS);
  const failRetryDays = clampSeenRetryDays(settings?.seen_fail_retry_days, DEFAULT_SEEN_RETRY_DAYS);
  return {
    okRetryDays,
    failRetryDays,
    okRetryMs: okRetryDays * DAY_MS,
    failRetryMs: failRetryDays * DAY_MS,
  };
}

/** Определяет, нужно ли пропустить ранее виденного бота с учётом TTL (5 дней по умолчанию). */
export function isSeenEntryBlocked(
  entry: BotHunterSeenEntry | undefined,
  settings?: Partial<Pick<BotHunterSettings, "seen_fail_retry_days" | "seen_ok_retry_days">>,
  nowMs = Date.now(),
): boolean {
  if (!entry) return false;
  const { okRetryMs, failRetryMs } = resolveSeenRetryMs(settings);
  if (entry.ok) {
    const okRef = Date.parse(entry.last_ok_at || entry.last_attempt_at);
    return Number.isFinite(okRef) && nowMs - okRef < okRetryMs;
  }
  const failRef = Date.parse(entry.last_fail_at || entry.last_attempt_at);
  return Number.isFinite(failRef) && nowMs - failRef < failRetryMs;
}

/** Безопасное обновление записи seen_bots: не перезаписываем ok=true → false при ошибке. */
export function mergeSeenEntry(
  prev: BotHunterSeenEntry | undefined,
  ok: boolean,
  accountId?: string,
  opts?: { error?: string; nowIso?: string },
): BotHunterSeenEntry {
  const nowIso = opts?.nowIso ?? new Date().toISOString();
  const usedSet = new Set<string>(Array.isArray(prev?.used_account_ids) ? prev.used_account_ids : []);
  const cleanAccId = String(accountId ?? "").trim();
  if (ok && cleanAccId) usedSet.add(cleanAccId);

  if (ok) {
    return {
      last_attempt_at: nowIso,
      last_ok_at: nowIso,
      ...(prev?.last_fail_at ? { last_fail_at: prev.last_fail_at } : {}),
      ok: true,
      ...(usedSet.size > 0 ? { used_account_ids: [...usedSet] } : {}),
    };
  }

  // Если ранее бот уже успешно выдавал триал — сохраняем ok=true и last_ok_at,
  // фиксируя ошибку отдельно в last_fail_at / last_error.
  const keepOk = Boolean(prev?.ok);
  return {
    last_attempt_at: keepOk ? prev!.last_attempt_at : nowIso,
    ...(prev?.last_ok_at ? { last_ok_at: prev.last_ok_at } : {}),
    last_fail_at: nowIso,
    ...(opts?.error ? { last_error: opts.error.slice(0, 240) } : prev?.last_error ? { last_error: prev.last_error } : {}),
    ok: keepOk,
    ...(usedSet.size > 0 ? { used_account_ids: [...usedSet] } : {}),
  };
}

export function summarizeSeenBots(
  seenMap: Record<string, BotHunterSeenEntry> | undefined,
  settings?: Partial<Pick<BotHunterSettings, "seen_fail_retry_days" | "seen_ok_retry_days">>,
  nowMs = Date.now(),
) {
  const map = seenMap ?? {};
  const { okRetryDays, failRetryDays } = resolveSeenRetryMs(settings);
  const items = Object.entries(map)
    .map(([username, entry]) => {
      const blocked = isSeenEntryBlocked(entry, settings, nowMs);
      const refIso = entry.ok ? entry.last_ok_at || entry.last_attempt_at : entry.last_fail_at || entry.last_attempt_at;
      const ttlMs = (entry.ok ? okRetryDays : failRetryDays) * DAY_MS;
      const refMs = Date.parse(refIso);
      const expiresAt = Number.isFinite(refMs) ? new Date(refMs + ttlMs).toISOString() : null;
      return {
        username,
        ok: Boolean(entry.ok),
        last_attempt_at: entry.last_attempt_at,
        last_ok_at: entry.last_ok_at ?? null,
        last_fail_at: entry.last_fail_at ?? null,
        last_error: entry.last_error ?? null,
        used_account_ids: entry.used_account_ids ?? [],
        blocked,
        retry_after: expiresAt,
      };
    })
    .sort((a, b) => Date.parse(b.last_attempt_at) - Date.parse(a.last_attempt_at));
  return {
    total: items.length,
    blocked_ok: items.filter((i) => i.ok && i.blocked).length,
    blocked_fail: items.filter((i) => !i.ok && i.blocked).length,
    expired_ready: items.filter((i) => !i.blocked).length,
    ok_retry_days: okRetryDays,
    fail_retry_days: failRetryDays,
    items,
  };
}

export function parseFloodWaitSeconds(errorText: string): number | null {
  const s = String(errorText ?? "");
  const m =
    /FLOOD_WAIT[_\s]*(\d+)/i.exec(s) ||
    /A wait of (\d+) seconds is required/i.exec(s);
  if (!m) return null;
  const sec = Number(m[1]);
  return Number.isFinite(sec) && sec > 0 ? Math.min(sec, 86_400) : null;
}

export function isAuthDeadError(errorText: string): boolean {
  return /(?:AUTH_KEY_UNREGISTERED|AUTH_KEY_INVALID|AUTH_KEY_DUPLICATED|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED_BAN|USER_DEACTIVATED|PHONE_NUMBER_BANNED)/i.test(
    String(errorText ?? ""),
  );
}

export function isMtprotoAccountHealthy(acc: BotHunterMtprotoAccount, nowMs = Date.now()): boolean {
  if (acc.enabled === false) return false;
  if (acc.health_status === "auth_dead") return false;
  if (acc.flood_wait_until) {
    const until = Date.parse(acc.flood_wait_until);
    if (Number.isFinite(until) && until > nowMs) return false;
  }
  return true;
}

export type MtprotoAccountMutationOutcome = {
  account: BotHunterMtprotoAccount;
  statusChangedTo?: BotHunterAccountHealthStatus;
  shouldAlertAuthDead: boolean;
  floodWaitSeconds?: number;
};

/** Чистая функция обновления health-полей MTProto-аккаунта (удобна для unit-тестов). */
export function computeNextMtprotoAccountHealth(
  acc: BotHunterMtprotoAccount,
  outcome: { ok: true } | { ok: false; error: string },
  nowMs = Date.now(),
): MtprotoAccountMutationOutcome {
  const nowIso = new Date(nowMs).toISOString();
  if (outcome.ok) {
    return {
      account: {
        ...acc,
        health_status: "ok",
        flood_wait_until: null,
        last_error: null,
        last_ok_at: nowIso,
        consecutive_failures: 0,
      },
      shouldAlertAuthDead: false,
    };
  }

  const errText = String(outcome.error ?? "").slice(0, 300);
  const nextFailures = (Number(acc.consecutive_failures) || 0) + 1;

  if (isAuthDeadError(errText)) {
    const alreadyAlerted = Boolean(acc.auth_dead_alerted_at);
    return {
      account: {
        ...acc,
        enabled: false,
        health_status: "auth_dead",
        last_error: errText,
        consecutive_failures: nextFailures,
        auth_dead_alerted_at: acc.auth_dead_alerted_at || nowIso,
      },
      statusChangedTo: "auth_dead",
      shouldAlertAuthDead: !alreadyAlerted,
    };
  }

  const floodSec = parseFloodWaitSeconds(errText);
  if (floodSec !== null) {
    const untilIso = new Date(nowMs + (floodSec + 60) * 1000).toISOString();
    return {
      account: {
        ...acc,
        health_status: "flood_wait",
        flood_wait_until: untilIso,
        last_error: errText,
        consecutive_failures: nextFailures,
      },
      statusChangedTo: "flood_wait",
      shouldAlertAuthDead: false,
      floodWaitSeconds: floodSec,
    };
  }

  return {
    account: {
      ...acc,
      last_error: errText,
      consecutive_failures: nextFailures,
    },
    shouldAlertAuthDead: false,
  };
}

export async function notifyMtprotoAuthDead(acc: BotHunterMtprotoAccount, errText: string): Promise<void> {
  recordSystemLog({
    level: "error",
    category: "bot",
    source: "worker",
    action: "mtproto_account_auth_dead",
    message: `MTProto-аккаунт «${acc.label}» отключён: требуется повторная авторизация`,
    meta: { account_id: acc.id, label: acc.label, error: errText.slice(0, 240) },
  });
  if (!getTelegramBotToken()) return;
  const admins = getTelegramAdminIds();
  const text =
    `🚨 <b>MTProto-аккаунт отключён</b>\n\n` +
    `Аккаунт: <b>${escHtml(acc.label)}</b> (<code>${escHtml(acc.id)}</code>)\n` +
    `Причина: <code>${escHtml(errText.slice(0, 200))}</code>\n` +
    `Автоматически переведён в <code>enabled: false</code>. Выполните повторный вход в настройках BotHunter.`;
  for (const chatId of admins) {
    await sendTelegramHtmlKeep(chatId, text).catch(() => undefined);
  }
}

export async function maybeExpandSearchQueriesWithAi(params: {
  existingQueries: string[];
  lastExpansionAt?: string | null;
  autoExpandEnabled?: boolean;
  nowMs?: number;
  completionFn?: (p: { system: string; user: string; temperature?: number; maxTokens?: number }) => Promise<string>;
  isConfiguredFn?: () => boolean;
}): Promise<{ expanded: boolean; added: string[]; queries: string[]; reason?: string }> {
  const nowMs = params.nowMs ?? Date.now();
  if (params.autoExpandEnabled === false) {
    return { expanded: false, added: [], queries: params.existingQueries, reason: "disabled" };
  }
  const configured = params.isConfiguredFn ? params.isConfiguredFn() : isDeepseekApiKeyConfigured();
  if (!configured) {
    return { expanded: false, added: [], queries: params.existingQueries, reason: "deepseek_not_configured" };
  }
  if (params.existingQueries.length >= MAX_SEARCH_QUERIES_POOL) {
    return { expanded: false, added: [], queries: params.existingQueries, reason: "pool_full" };
  }
  const lastMs = params.lastExpansionAt ? Date.parse(params.lastExpansionAt) : NaN;
  if (Number.isFinite(lastMs) && nowMs - lastMs < QUERY_EXPANSION_COOLDOWN_MS) {
    return { expanded: false, added: [], queries: params.existingQueries, reason: "cooldown" };
  }

  const callAi = params.completionFn ?? callDeepseekChatCompletion;
  const rawReply = await callAi({
    system:
      "Ты помогаешь искать Telegram-ботов с бесплатным тестом VPN (VLESS/Reality/Hysteria2). " +
      "Верни только JSON-массив из 5–8 коротких поисковых запросов (на русском или английском, по 2–4 слова, без комментариев и markdown).",
    user: `Уже используются запросы: ${params.existingQueries.join(", ")}. Предложи новые запросы для глобального поиска Telegram.`,
    temperature: 0.7,
    maxTokens: 250,
  });

  let candidates: string[] = [];
  const trimmed = rawReply.trim();
  const jsonMatch = /\[[\s\S]*\]/.exec(trimmed);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      if (Array.isArray(parsed)) {
        candidates = parsed.map((x) => String(x ?? "").trim()).filter(Boolean);
      }
    } catch {
      /* fallback below */
    }
  }
  if (candidates.length === 0) {
    candidates = trimmed
      .split(/\r?\n/)
      .map((line) => line.replace(/^[-*\d.)\s"']+/, "").replace(/["',]+$/, "").trim())
      .filter((line) => line.length >= 3 && line.length <= 48);
  }

  const existingLower = new Set(params.existingQueries.map((q) => q.toLowerCase()));
  const added: string[] = [];
  const next = [...params.existingQueries];
  for (const c of candidates) {
    const clean = c.slice(0, 48).trim();
    if (!clean || existingLower.has(clean.toLowerCase())) continue;
    existingLower.add(clean.toLowerCase());
    next.push(clean);
    added.push(clean);
    if (next.length >= MAX_SEARCH_QUERIES_POOL || added.length >= 8) break;
  }

  if (added.length === 0) {
    return { expanded: false, added: [], queries: params.existingQueries, reason: "no_new_queries" };
  }

  return { expanded: true, added, queries: next };
}
