import { Router } from "express";
import { requireAuth } from "../middleware/requireAuth.js";
import type { BotHunterMtprotoAccount, BotHunterSettings } from "../botHunterTypes.js";
import {
  getActiveBotHunterAccounts,
  getBotHunterSettings,
  getSeenBotsSummary,
  resetSeenBots,
  updateBotHunterSettings,
  getBotHunterResults,
  getBotHunterSearchLogs,
  MAX_BOT_HUNTER_ACCOUNTS,
} from "../botHunterStore.js";
import { clampSeenRetryDays, DEFAULT_SEEN_RETRY_DAYS, MAX_SEARCH_QUERIES_POOL } from "../botHunterAutonomy.js";
import {
  getBotHunterStatus,
  startBotHunterJob,
  cancelBotHunterJob,
  clearBotHunterLogs,
  addHarvestedTrialToConfigVault,
  deleteBotHunterResult,
} from "../botHunterService.js";
import { isMtProtoConfigured } from "../botHunterGramService.js";
import {
  startMtprotoSessionAuth,
  submitMtprotoAuthCode,
  submitMtprotoAuthPassword,
  getMtprotoAuthStatus,
  cancelMtprotoAuth,
  normalizeMtprotoPhone,
} from "../botHunterMtprotoAuth.js";

const router = Router();
router.use(requireAuth);

function serializeSettingsDto(s: BotHunterSettings) {
  const sharedHashSaved = Boolean(
    s.tg_api_hash || (s.accounts ?? []).some((a) => Boolean(a.tg_api_hash)),
  );
  const sharedApiId =
    s.tg_api_id ?? (s.accounts ?? []).find((a) => Boolean(a.tg_api_id))?.tg_api_id ?? null;

  return {
    tg_api_id: s.tg_api_id,
    tg_api_hash_masked: sharedHashSaved ? "••••••••" : "",
    tg_session_configured: Boolean(s.tg_session_string),
    tg_phone: s.tg_phone,
    accounts: (s.accounts ?? []).map((a) => ({
      id: a.id,
      label: a.label,
      tg_api_id: a.tg_api_id ?? sharedApiId,
      tg_api_hash_masked: a.tg_api_hash || sharedHashSaved ? "••••••••" : "",
      tg_session_configured: Boolean(a.tg_session_string),
      tg_phone: a.tg_phone,
      enabled: a.enabled !== false,
      health_status: a.health_status ?? "ok",
      flood_wait_until: a.flood_wait_until ?? null,
      last_error: a.last_error ?? null,
      last_ok_at: a.last_ok_at ?? null,
      consecutive_failures: a.consecutive_failures ?? 0,
    })),
    auto_join_channels: s.auto_join_channels,
    auto_discover_bots: s.auto_discover_bots,
    auto_hunt_on_outage: Boolean(s.auto_hunt_on_outage),
    auto_expand_queries: s.auto_expand_queries !== false,
    last_query_expansion_at: s.last_query_expansion_at ?? null,
    seen_fail_retry_days: clampSeenRetryDays(s.seen_fail_retry_days, DEFAULT_SEEN_RETRY_DAYS),
    seen_ok_retry_days: clampSeenRetryDays(s.seen_ok_retry_days, DEFAULT_SEEN_RETRY_DAYS),
    search_queries: s.search_queries,
    excluded_bots: s.excluded_bots,
    stopping_rule_min_working: s.stopping_rule_min_working,
    max_subscriptions_target: s.max_subscriptions_target,
    parallel_chats_per_account: s.parallel_chats_per_account ?? 1,
    bots: s.bots,
  };
}

/**
 * Текущий статус задачи и последние результаты
 */
router.get("/status", (_req, res) => {
  const status = getBotHunterStatus();
  const history = getBotHunterResults();
  const searchLogs = getBotHunterSearchLogs();
  const activeAccounts = getActiveBotHunterAccounts();
  res.json({
    status,
    recent_results: history,
    search_logs: searchLogs,
    is_mtproto_configured: isMtProtoConfigured(),
    configured_accounts_count: activeAccounts.length,
    total_accounts_count: getBotHunterSettings().accounts.length,
  });
});

/**
 * Очистка журнала логов поиска
 */
router.delete("/logs", (_req, res) => {
  clearBotHunterLogs();
  res.json({ ok: true });
});

/**
 * Запуск фонового поиска
 */
router.post("/start", (req, res) => {
  try {
    if (!isMtProtoConfigured()) {
      res.status(400).json({
        started: false,
        error:
          "MTProto не настроена. Заполните API ID, API Hash и StringSession на вкладке «Настройки».",
      });
      return;
    }
    const body = req.body as {
      custom_bots?: unknown;
      parallel_chats_per_account?: unknown;
    } | undefined;
    const customBots = Array.isArray(body?.custom_bots)
      ? body.custom_bots.map((x) => String(x ?? "").trim()).filter(Boolean)
      : undefined;
    const rawParallel = Number(body?.parallel_chats_per_account);
    const parallelChatsPerAccount =
      Number.isFinite(rawParallel) && rawParallel >= 1
        ? Math.max(1, Math.min(5, Math.floor(rawParallel)))
        : undefined;

    const result = startBotHunterJob({ customBots, parallelChatsPerAccount });
    res.json(result);
  } catch (e) {
    res.status(500).json({
      started: false,
      error: e instanceof Error ? e.message : String(e),
    });
  }
});

/**
 * Остановка фонового поиска
 */
router.post("/stop", (_req, res) => {
  const result = cancelBotHunterJob();
  res.json(result);
});

/**
 * Добавление найденного результата в хранилище конфигов
 */
router.post("/add-to-vault", (req, res) => {
  try {
    const body = req.body as { result_id?: unknown } | undefined;
    const resultId = String(body?.result_id ?? "").trim();
    if (!resultId) {
      res.status(400).json({ ok: false, error: "Параметр result_id обязателен" });
      return;
    }

    const outcome = addHarvestedTrialToConfigVault(resultId);
    if (!outcome.ok) {
      res.status(400).json(outcome);
      return;
    }
    res.json(outcome);
  } catch (e) {
    res.status(500).json({
      ok: false,
      error: e instanceof Error ? e.message : String(e),
    });
  }
});

/**
 * Удаление найденной тестовой подписки (и её группы в хранилище, если добавлена)
 */
router.delete("/results/:id", (req, res) => {
  const outcome = deleteBotHunterResult(String(req.params.id ?? ""));
  if (!outcome.ok) {
    res.status(404).json(outcome);
    return;
  }
  res.json(outcome);
});

/**
 * Получение настроек бота-хантера
 */
router.get("/settings", (_req, res) => {
  const s = getBotHunterSettings();
  res.json(serializeSettingsDto(s));
});

/**
 * Обновление настроек бота-хантера
 */
router.patch("/settings", (req, res) => {
  try {
    const b = req.body as Record<string, unknown>;
    const current = getBotHunterSettings();
    const patch: Record<string, unknown> = {};

    if (b.tg_api_id !== undefined) {
      patch.tg_api_id = b.tg_api_id ? Number(b.tg_api_id) : null;
    }
    if (typeof b.tg_api_hash === "string" && b.tg_api_hash.trim() && !b.tg_api_hash.includes("••••")) {
      patch.tg_api_hash = b.tg_api_hash.trim();
    }
    if (typeof b.tg_session_string === "string" && b.tg_session_string.trim()) {
      patch.tg_session_string = b.tg_session_string.trim();
    }
    if (typeof b.tg_phone === "string") {
      patch.tg_phone = b.tg_phone.trim();
    }

    if (Array.isArray(b.accounts)) {
      const rawAccounts = b.accounts.slice(0, MAX_BOT_HUNTER_ACCOUNTS) as Array<Record<string, unknown>>;

      // Общие API ID и API Hash (для аккаунтов, где они не заданы отдельно)
      let sharedApiId: number | null =
        (typeof patch.tg_api_id === "number" ? patch.tg_api_id : null) ??
        current.tg_api_id ??
        current.accounts.find((a) => Boolean(a.tg_api_id))?.tg_api_id ??
        null;
      for (const it of rawAccounts) {
        const candidateId = it?.tg_api_id ? Number(it.tg_api_id) : null;
        if (candidateId && Number.isFinite(candidateId) && candidateId > 0) {
          sharedApiId = sharedApiId ?? candidateId;
        }
      }

      let sharedApiHash: string =
        (typeof patch.tg_api_hash === "string" ? patch.tg_api_hash : "") ||
        current.tg_api_hash ||
        current.accounts.find((a) => Boolean(a.tg_api_hash))?.tg_api_hash ||
        "";
      for (const it of rawAccounts) {
        if (
          typeof it?.tg_api_hash === "string" &&
          it.tg_api_hash.trim() &&
          !it.tg_api_hash.includes("••••")
        ) {
          if (!sharedApiHash) sharedApiHash = it.tg_api_hash.trim();
        }
      }

      const mergedAccounts: BotHunterMtprotoAccount[] = rawAccounts.map((it, idx) => {
        const rawId = String(it?.id ?? "").trim() || `acc-${idx + 1}`;
        const existing = current.accounts.find((a) => a.id === rawId);
        const clearSession = it?.clear_session === true;
        const explicitEmptyApiId = it?.tg_api_id === null || it?.tg_api_id === "";
        const parsedApiId =
          it?.tg_api_id !== undefined && !explicitEmptyApiId
            ? Number(it.tg_api_id)
            : explicitEmptyApiId
              ? clearSession && rawAccounts.length === 1
                ? null
                : sharedApiId
              : existing?.tg_api_id ?? sharedApiId;
        const tg_api_id =
          typeof parsedApiId === "number" && Number.isFinite(parsedApiId) && parsedApiId > 0
            ? parsedApiId
            : explicitEmptyApiId && clearSession && rawAccounts.length === 1
              ? null
              : sharedApiId;

        const incomingHash =
          typeof it?.tg_api_hash === "string" &&
          it.tg_api_hash.trim() &&
          !it.tg_api_hash.includes("••••")
            ? it.tg_api_hash.trim()
            : "";
        const tg_api_hash =
          clearSession && rawAccounts.length === 1 && !incomingHash && explicitEmptyApiId
            ? ""
            : incomingHash || existing?.tg_api_hash || sharedApiHash;

        const incomingSession =
          typeof it?.tg_session_string === "string" && it.tg_session_string.trim()
            ? it.tg_session_string.trim()
            : "";
        const tg_session_string = clearSession
          ? ""
          : incomingSession || existing?.tg_session_string || "";

        const tg_phone =
          typeof it?.tg_phone === "string"
            ? it.tg_phone.trim()
            : existing?.tg_phone ?? "";
        const rawLabel = typeof it?.label === "string" ? it.label.trim() : "";
        const label = rawLabel || existing?.label || tg_phone || `Аккаунт ${idx + 1}`;
        const enabled = it?.enabled !== false;

        const sessionReset = clearSession || Boolean(incomingSession);
        return {
          id: rawId,
          label,
          tg_api_id,
          tg_api_hash,
          tg_session_string,
          tg_phone,
          enabled,
          ...(sessionReset
            ? {
                health_status: "ok" as const,
                flood_wait_until: null,
                last_error: null,
                consecutive_failures: 0,
                auth_dead_alerted_at: null,
              }
            : existing
              ? {
                  ...(existing.health_status ? { health_status: existing.health_status } : {}),
                  ...(existing.flood_wait_until !== undefined ? { flood_wait_until: existing.flood_wait_until } : {}),
                  ...(existing.last_error !== undefined ? { last_error: existing.last_error } : {}),
                  ...(existing.last_ok_at !== undefined ? { last_ok_at: existing.last_ok_at } : {}),
                  ...(existing.consecutive_failures !== undefined ? { consecutive_failures: existing.consecutive_failures } : {}),
                  ...(existing.auth_dead_alerted_at !== undefined ? { auth_dead_alerted_at: existing.auth_dead_alerted_at } : {}),
                }
              : {}),
        };
      });

      patch.accounts = mergedAccounts;
    }

    if (typeof b.auto_join_channels === "boolean") {
      patch.auto_join_channels = b.auto_join_channels;
    }
    if (typeof b.auto_discover_bots === "boolean") {
      patch.auto_discover_bots = b.auto_discover_bots;
    }
    if (typeof b.auto_hunt_on_outage === "boolean") {
      patch.auto_hunt_on_outage = b.auto_hunt_on_outage;
    }
    if (typeof b.auto_expand_queries === "boolean") {
      patch.auto_expand_queries = b.auto_expand_queries;
    }
    if (b.seen_fail_retry_days !== undefined) {
      patch.seen_fail_retry_days = clampSeenRetryDays(b.seen_fail_retry_days, DEFAULT_SEEN_RETRY_DAYS);
    }
    if (b.seen_ok_retry_days !== undefined) {
      patch.seen_ok_retry_days = clampSeenRetryDays(b.seen_ok_retry_days, DEFAULT_SEEN_RETRY_DAYS);
    }
    if (Array.isArray(b.search_queries)) {
      patch.search_queries = b.search_queries
        .map((q: unknown) => String(q ?? "").trim())
        .filter(Boolean)
        .slice(0, MAX_SEARCH_QUERIES_POOL);
    }
    if (Array.isArray(b.excluded_bots)) {
      patch.excluded_bots = b.excluded_bots
        .map((b: unknown) => String(b ?? "").trim().replace(/^@/, "").toLowerCase())
        .filter(Boolean)
        .slice(0, 100);
    }
    if (typeof b.stopping_rule_min_working === "number") {
      patch.stopping_rule_min_working = Math.max(1, Math.min(100, b.stopping_rule_min_working));
    }
    if (typeof b.max_subscriptions_target === "number") {
      patch.max_subscriptions_target = Math.max(1, Math.min(10, b.max_subscriptions_target));
    }
    if (typeof b.parallel_chats_per_account === "number") {
      patch.parallel_chats_per_account = Math.max(
        1,
        Math.min(5, Math.floor(b.parallel_chats_per_account)),
      );
    }
    if (Array.isArray(b.bots)) {
      patch.bots = b.bots
        .map((it: any) => ({
          username: String(it?.username ?? "").trim().replace(/^@/, ""),
          title: String(it?.title ?? "").trim() || String(it?.username ?? "").trim(),
          enabled: it?.enabled !== false,
          notes: it?.notes ? String(it.notes).trim() : undefined,
        }))
        .filter((it: any) => Boolean(it.username));
    }

    const updated = updateBotHunterSettings(patch as any);
    res.json({
      ok: true,
      settings: serializeSettingsDto(updated),
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

/*
 * Пошаговая авторизация Telegram-аккаунта → StringSession (GramJS).
 * State machine на сервере, в памяти процесса.
 */
function resolveMtprotoCreds(body: Record<string, unknown>): {
  apiId: number | null;
  apiHash: string;
  phone: string;
} {
  const settings = getBotHunterSettings();
  const accountId = typeof body.account_id === "string" ? body.account_id.trim() : "";
  const account = accountId
    ? (settings.accounts ?? []).find((a) => a.id === accountId)
    : undefined;
  const fallbackApiId =
    account?.tg_api_id ??
    settings.tg_api_id ??
    (settings.accounts ?? []).find((a) => Boolean(a.tg_api_id))?.tg_api_id ??
    null;
  const fallbackApiHash =
    account?.tg_api_hash ||
    settings.tg_api_hash ||
    (settings.accounts ?? []).find((a) => Boolean(a.tg_api_hash))?.tg_api_hash ||
    "";

  const apiIdRaw = body.api_id;
  const apiId =
    apiIdRaw !== undefined && apiIdRaw !== null && apiIdRaw !== ""
      ? Number(apiIdRaw)
      : fallbackApiId;
  const apiHash =
    typeof body.api_hash === "string" &&
    body.api_hash.trim() &&
    !body.api_hash.includes("••••")
      ? body.api_hash.trim()
      : fallbackApiHash;
  const phoneRaw =
    typeof body.phone === "string" && body.phone.trim()
      ? body.phone.trim()
      : account?.tg_phone || settings.tg_phone;
  return { apiId, apiHash, phone: normalizeMtprotoPhone(phoneRaw) };
}

router.post("/mtproto/auth/start", async (req, res) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const { apiId, apiHash, phone } = resolveMtprotoCreds(b);
    const result = await startMtprotoSessionAuth({
      apiId: apiId ?? 0,
      apiHash,
      phone,
    });
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/mtproto/auth/code", (req, res) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const flowId = String(b.flow_id ?? "").trim();
    const code = String(b.code ?? "");
    if (!flowId) {
      res.status(400).json({ ok: false, error: "flow_id обязателен" });
      return;
    }
    const result = submitMtprotoAuthCode(flowId, code);
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/mtproto/auth/password", (req, res) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const flowId = String(b.flow_id ?? "").trim();
    const password = String(b.password ?? "");
    if (!flowId) {
      res.status(400).json({ ok: false, error: "flow_id обязателен" });
      return;
    }
    const result = submitMtprotoAuthPassword(flowId, password);
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
});

router.get("/mtproto/auth/status", (req, res) => {
  try {
    const flowId = String(req.query.flow_id ?? "").trim();
    if (!flowId) {
      res.status(400).json({ ok: false, error: "flow_id обязателен" });
      return;
    }
    const status = getMtprotoAuthStatus(flowId);
    if (!status.ok) {
      res.status(404).json(status);
      return;
    }
    res.json(status);
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/mtproto/auth/cancel", async (req, res) => {
  try {
    const b = (req.body ?? {}) as Record<string, unknown>;
    const flowId = String(b.flow_id ?? "").trim();
    if (flowId) {
      await cancelMtprotoAuth(flowId);
    }
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
});

/**
 * Память проверенных ботов (seen_bots) с TTL автосброса (по умолчанию 5 дней).
 */
router.get("/seen", (_req, res) => {
  res.json(getSeenBotsSummary());
});

/**
 * Сброс памяти проверенных ботов (всех или выбранных usernames).
 */
router.post("/seen/reset", (req, res) => {
  const b = (req.body ?? {}) as { usernames?: unknown };
  const usernames = Array.isArray(b.usernames)
    ? b.usernames.map((x) => String(x ?? "").trim()).filter(Boolean)
    : undefined;
  const result = resetSeenBots(usernames);
  res.json({ ok: true, ...result });
});

export default router;
