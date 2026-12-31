import { randomUUID } from "node:crypto";
import type {
  BotHunterMtprotoAccount,
  BotHunterOutageReason,
  BotHunterSearchLogEntry,
  BotHunterTaskStatus,
  TrialBotCandidate,
  TrialBotHarvestedResult,
} from "./botHunterTypes.js";
import {
  getActiveBotHunterAccounts,
  getBotHunterSettings,
  loadBotHunterStore,
  saveHarvestedResults,
  shouldSkipSeenBot,
  listRetryableSeenBotUsernames,
  markBotHunterSeen,
  recordMtprotoAccountOutcome,
  updateBotHunterSettings,
} from "./botHunterStore.js";
import { maybeExpandSearchQueriesWithAi } from "./botHunterAutonomy.js";
import { addHarvestedTrialToConfigVault } from "./botHunterVaultActions.js";
import {
  createBotHunterClientPool,
  discoverVpnBotUsernames,
  harvestTrialFromBot,
} from "./botHunterGramService.js";
import { countAvailableSubscriptionVaultKeys } from "./configVaultDb.js";
import {
  ACCOUNT_FATAL_ERROR_REGEX,
  MIN_TRIAL_REMAINING_BYTES,
  computeTrialRemainingBytes,
} from "./botHunterHelpers.js";
import {
  fetchSubscriptionUrisWithFallbacksDetailed,
  outageReasonHuman,
  probeConfigsViaKazan,
  sendHunterStartedNotice,
  sendHunterStoppedNotice,
  sendOutageAutoHuntResultNotice,
  sendTrialResultsToTelegramAdmins,
} from "./botHunterNotificationsAndProbes.js";
import {
  flushAndClearActiveTaskLogs,
  getBotHunterStatus,
  initBotHunterTaskRuntime,
  isBotHunterCancelRequested,
  isBotHunterRunning,
  pushActiveRecentEvent,
  setActiveHarvestedResults,
  setCancelWaitersNotifier,
  upsertActiveTaskLog,
} from "./botHunterTaskState.js";

const TRANSIENT_MTPROTO_ERROR_REGEX =
  /(?:Not connected|CONNECTION_NOT_INITED|Connection closed|ECONNRESET|ETIMEDOUT|EPIPE|socket hang up|TIMEOUT)/i;

export type StartBotHunterJobOpts = {
  customBots?: string[];
  triggeredBy?: "manual" | "auto_outage";
  outageReason?: BotHunterOutageReason;
  autoAddToVault?: boolean;
  stopOnFirstWorking?: boolean;
  targetMinVaultConfigs?: number;
  allowSeenBots?: boolean;
  preferredAccountIdByBot?: Record<string, string>;
  parallelChatsPerAccount?: number;
  onTaskSettled?: (info: {
    triggeredBy: "manual" | "auto_outage";
    outageReason: BotHunterOutageReason | null;
    cancelled?: boolean;
  }) => void;
};

/**
 * Запускает фоновый цикл поиска ботов (с поддержкой параллельной работы с нескольких аккаунтов и чатов)
 */
export function startBotHunterJob(
  opts?: StartBotHunterJobOpts,
): { started: boolean; task: BotHunterTaskStatus } {
  if (isBotHunterRunning()) {
    return { started: false, task: getBotHunterStatus() };
  }

  const taskId = randomUUID();
  const settings = getBotHunterSettings();
  const activeAccounts = getActiveBotHunterAccounts(settings);
  const now = new Date().toISOString();
  const triggeredBy = opts?.triggeredBy ?? "manual";
  const outageReason = opts?.outageReason ?? null;
  const autoAddToVault = Boolean(opts?.autoAddToVault);
  const stopOnFirstWorking = Boolean(opts?.stopOnFirstWorking);
  const targetConfigs =
    typeof opts?.targetMinVaultConfigs === "number" && opts.targetMinVaultConfigs > 0
      ? Math.floor(opts.targetMinVaultConfigs)
      : 0;
  const requestedChats =
    opts?.parallelChatsPerAccount ?? settings.parallel_chats_per_account ?? 1;
  const chatsPerAccount =
    triggeredBy === "auto_outage" || stopOnFirstWorking || opts?.preferredAccountIdByBot
      ? 1
      : Math.max(1, Math.min(5, Math.floor(Number(requestedChats) || 1)));

  const initialAvailable = countAvailableSubscriptionVaultKeys().available;
  const initialTask: BotHunterTaskStatus = {
    id: taskId,
    state: "searching",
    progress_message:
      triggeredBy === "auto_outage"
        ? `Аварийный автопоиск (${outageReasonHuman(outageReason)}) — инициализация...`
        : "Инициализация поиска...",
    current_bots: [],
    active_checks: [],
    recent_events: [],
    active_accounts: activeAccounts.length || 1,
    parallel_chats_per_account: chatsPerAccount,
    available_at_start: initialAvailable,
    available_now: initialAvailable,
    ...(targetConfigs > 0 ? { target_min_configs: targetConfigs } : {}),
    triggered_by: triggeredBy,
    outage_reason: outageReason,
    started_at: now,
    finished_at: null,
    results: [],
  };

  const abortController = initBotHunterTaskRuntime(initialTask);
  const signal = abortController.signal;
  const currentTask = getBotHunterStatus();

  const notifySettled = (cancelled = false) => {
    try {
      opts?.onTaskSettled?.({ triggeredBy, outageReason, cancelled });
    } catch {
      /* ignore */
    }
  };

  void sendHunterStartedNotice(taskId, { triggeredBy, outageReason });

  // Run in background without blocking the caller
  void (async () => {
    const clientPool = createBotHunterClientPool();
    try {
      const candidates: TrialBotCandidate[] = [];

      // Пользовательские боты имеют наивысший приоритет
      if (Array.isArray(opts?.customBots) && opts.customBots.length > 0) {
        for (const b of opts.customBots) {
          const clean = b.trim().replace(/^@/, "");
          if (clean) {
            candidates.push({ username: clean, title: `@${clean}`, enabled: true });
          }
        }
      }

      // Автопоиск: глобальный поиск Telegram находит VPN-ботов (переиспользует clientPool)
      if (settings.auto_discover_bots && !opts?.preferredAccountIdByBot && !isBotHunterCancelRequested()) {
        const accBadge = activeAccounts.length > 1 ? ` (${activeAccounts.length} акк.)` : "";
        currentTask.progress_message = `Ищем VPN-ботов в Telegram (глобальный поиск${accBadge})...`;
        try {
          const discovery = await discoverVpnBotUsernames({
            queries: settings.search_queries,
            accounts: activeAccounts,
            signal,
            getClient: clientPool.getClient,
          });
          let added = 0;
          for (const username of discovery.usernames) {
            if (candidates.some((c) => c.username.toLowerCase() === username)) continue;
            candidates.push({
              username,
              title: `@${username}`,
              enabled: true,
              notes: "Найден автопоиском Telegram",
            });
            added++;
          }
          console.log(
            `[botHunter] discovery: accounts=${activeAccounts.length || 1} found=${discovery.usernames.length} added=${added} err=${discovery.error ?? "-"}`,
          );
          if (added > 0) {
            currentTask.progress_message = `Автопоиск нашёл ${added} новых ботов, проверяем...`;
          } else if (discovery.error) {
            currentTask.progress_message = `Автопоиск недоступен (${discovery.error}), проверяем список...`;
          }
        } catch (e) {
          console.warn("[botHunter] auto-discovery failed:", e);
        }
      }

      // Если пользовательские боты не переданы и (автопоиск ничего не добавил ИЛИ ищем до лимита конфигов) — добавляем включённых ботов из настроек
      if ((candidates.length === 0 || targetConfigs > 0) && (!opts?.customBots || opts.customBots.length === 0)) {
        for (const b of settings.bots ?? []) {
          if (b.enabled === false) continue;
          const clean = b.username.trim().replace(/^@/, "");
          if (clean && !candidates.some((c) => c.username.toLowerCase() === clean.toLowerCase())) {
            candidates.push({ ...b, username: clean });
          }
        }
      }

      // Чёрный список: исключаем ботов, которые не нужно проверять
      const excluded = new Set(
        (settings.excluded_bots ?? []).map((b) => b.toLowerCase()),
      );
      const excludedCandidates = candidates.filter((c) => excluded.has(c.username.toLowerCase()));
      const queue = candidates.filter((c) => !excluded.has(c.username.toLowerCase()));
      const skippedExcluded = excludedCandidates.length;
      if (skippedExcluded > 0) {
        currentTask.progress_message = `Пропущено по чёрному списку: ${skippedExcluded}`;
        const ts = new Date().toISOString();
        for (const c of excludedCandidates.slice(0, 20)) {
          const reason = "В чёрном списке (excluded_bots)";
          upsertActiveTaskLog(
            {
              id: randomUUID(),
              task_id: taskId,
              bot_username: c.username,
              account_label: "Фильтр",
              status: "skipped",
              reason,
              started_at: ts,
              updated_at: ts,
              finished_at: ts,
            },
            true,
          );
          pushActiveRecentEvent({
            id: randomUUID(),
            bot_username: c.username,
            account_label: "Фильтр",
            status: "skipped",
            reason,
            timestamp: ts,
          });
        }
      }

      const harvested: TrialBotHarvestedResult[] = [];
      setActiveHarvestedResults(harvested);

      // Память ботов: TTL автосброса для ok и fail (по умолчанию 5 дней).
      const unseenQueue = opts?.allowSeenBots
        ? queue
        : queue.filter((c) => !shouldSkipSeenBot(c.username));
      if (
        unseenQueue.length < 3 &&
        settings.auto_discover_bots &&
        settings.auto_expand_queries !== false &&
        !opts?.preferredAccountIdByBot &&
        !isBotHunterCancelRequested()
      ) {
        try {
          const exp = await maybeExpandSearchQueriesWithAi({
            existingQueries: settings.search_queries,
            lastExpansionAt: settings.last_query_expansion_at,
            autoExpandEnabled: settings.auto_expand_queries,
          });
          if (exp.expanded && exp.added.length > 0) {
            updateBotHunterSettings({
              search_queries: exp.queries,
              last_query_expansion_at: new Date().toISOString(),
            });
            console.log(`[botHunter] DeepSeek расширил search_queries (+${exp.added.length}): ${exp.added.join(", ")}`);
          }
        } catch (expErr) {
          console.warn("[botHunter] query expansion skipped:", expErr instanceof Error ? expErr.message : expErr);
        }
      }
      let effectiveQueue = unseenQueue;
      let retriedSeen = 0;
      if (targetConfigs > 0 && queue.length > unseenQueue.length) {
        const unseenLower = new Set(unseenQueue.map((c) => c.username.toLowerCase()));
        const retryNames = new Set(
          listRetryableSeenBotUsernames(
            queue.filter((c) => !unseenLower.has(c.username.toLowerCase())).map((c) => c.username),
            20,
          ),
        );
        const retryCandidates = queue.filter((c) => retryNames.has(c.username.toLowerCase()));
        if (retryCandidates.length > 0) {
          effectiveQueue = [...unseenQueue, ...retryCandidates];
          retriedSeen = retryCandidates.length;
        }
      } else if (unseenQueue.length === 0 && queue.length > 0) {
        const retryNames = new Set(
          listRetryableSeenBotUsernames(queue.map((c) => c.username), 10),
        );
        effectiveQueue = queue.filter((c) => retryNames.has(c.username.toLowerCase()));
        retriedSeen = effectiveQueue.length;
        if (retriedSeen > 0) {
          currentTask.progress_message =
            `Все найденные боты проверялись недавно — повторная попытка по ${retriedSeen} из них...`;
        }
      }
      const skippedSeen = queue.length - effectiveQueue.length;
      if (skippedSeen > 0) {
        const effectiveSet = new Set(effectiveQueue.map((c) => c.username.toLowerCase()));
        const seenMap = loadBotHunterStore().seen_bots ?? {};
        const skippedCandidates = queue.filter((c) => !effectiveSet.has(c.username.toLowerCase()));
        const ts = new Date().toISOString();
        const maxLogSeen = opts?.customBots?.length ? skippedCandidates.length : 15;
        let pushedRecent = 0;
        for (const c of skippedCandidates.slice(0, maxLogSeen)) {
          const seenInfo = seenMap[c.username.toLowerCase()];
          const reason = seenInfo?.ok
            ? "Пропущен: триал уже был получен ранее"
            : "Пропущен: недавно проверялся без триала (повтор через 48ч)";
          upsertActiveTaskLog(
            {
              id: randomUUID(),
              task_id: taskId,
              bot_username: c.username,
              account_label: "Память",
              status: "skipped",
              reason,
              started_at: ts,
              updated_at: ts,
              finished_at: ts,
            },
            true,
          );
          if (opts?.customBots?.length || (effectiveQueue.length === 0 && pushedRecent < 4)) {
            pushedRecent++;
            pushActiveRecentEvent({
              id: randomUUID(),
              bot_username: c.username,
              account_label: "Память",
              status: "skipped",
              reason,
              timestamp: ts,
            });
          }
        }
      }
      console.log(
        `[botHunter] queue=${queue.length} unseen=${unseenQueue.length} effective=${effectiveQueue.length} skippedSeen=${skippedSeen} accounts=${activeAccounts.length || 1} chatsPerAccount=${chatsPerAccount}`,
      );

      if (isBotHunterCancelRequested()) {
        if (harvested.length > 0) {
          saveHarvestedResults(harvested);
        }
        currentTask.state = "cancelled";
        currentTask.current_bot = undefined;
        currentTask.current_bots = [];
        currentTask.active_checks = [];
        currentTask.finished_at = new Date().toISOString();
        currentTask.progress_message = "Поиск остановлен пользователем";
        notifySettled(true);
        void sendHunterStoppedNotice("user");
        return;
      }

      const workerAccounts: Array<BotHunterMtprotoAccount | undefined> =
        activeAccounts.length > 0 ? activeAccounts : [undefined];
      const waveSlots: Array<{ slotIdx: number; account: BotHunterMtprotoAccount | undefined }> = [];
      let nextSlotIdx = 0;
      for (let wave = 0; wave < chatsPerAccount; wave++) {
        for (const acc of workerAccounts) {
          waveSlots.push({ slotIdx: nextSlotIdx++, account: acc });
        }
      }
      const activeSlots = opts?.preferredAccountIdByBot
        ? workerAccounts.map((acc, idx) => ({ slotIdx: idx, account: acc }))
        : waveSlots.slice(0, Math.min(waveSlots.length, Math.max(1, effectiveQueue.length)));

      const consumedIndices = new Set<number>();
      let nextIndex = 0;
      let startedCount = 0;
      const takeNextCandidateForAccount = (
        acc: BotHunterMtprotoAccount | undefined,
      ): TrialBotCandidate | undefined => {
        const prefMap = opts?.preferredAccountIdByBot;
        if (!prefMap) {
          if (nextIndex >= effectiveQueue.length) return undefined;
          startedCount++;
          return effectiveQueue[nextIndex++];
        }
        for (let i = 0; i < effectiveQueue.length; i++) {
          if (consumedIndices.has(i)) continue;
          const cand = effectiveQueue[i]!;
          const targetAccId = prefMap[cand.username.toLowerCase()];
          if (!targetAccId || acc?.id === targetAccId) {
            consumedIndices.add(i);
            startedCount++;
            return cand;
          }
        }
        return undefined;
      };
      const retryQueue: TrialBotCandidate[] = [];
      const requeuedBots = new Set<string>();
      const deadAccountIds = new Set<string>();
      const activeWorkers = new Map<
        number,
        {
          bot: string;
          accountId?: string;
          accountLabel: string;
          phase: "searching" | "testing";
          stage?: string;
        }
      >();
      const countHealthyAccounts = (): number =>
        workerAccounts.filter((a) => !a?.id || !deadAccountIds.has(a.id)).length;

      let pauseDepth = 0;
      let pauseWaiters: Array<() => void> = [];
      const acquireVerificationPause = () => {
        pauseDepth++;
      };
      const wakeAllPauseWaiters = () => {
        if (pauseWaiters.length > 0) {
          const waiters = pauseWaiters;
          pauseWaiters = [];
          for (const resolve of waiters) resolve();
        }
      };
      const releaseVerificationPause = () => {
        pauseDepth = Math.max(0, pauseDepth - 1);
        if (pauseDepth === 0 || shouldStop()) {
          wakeAllPauseWaiters();
        }
      };
      const waitIfVerificationPaused = async (): Promise<void> => {
        while (pauseDepth > 0 && !shouldStop()) {
          await new Promise<void>((resolve) => {
            pauseWaiters.push(resolve);
          });
        }
      };
      setCancelWaitersNotifier(wakeAllPauseWaiters);

      let addedConfigsInRun = 0;

      const totalWorkingHarvested = (): number =>
        harvested.reduce((sum, h) => sum + (h.working_configs || 0), 0);

      const currentVaultAvailable = (): number =>
        countAvailableSubscriptionVaultKeys().available;

      const shouldStop = (): boolean => {
        if (isBotHunterCancelRequested()) return true;
        if (targetConfigs > 0) {
          return currentVaultAvailable() >= targetConfigs;
        }
        if (stopOnFirstWorking && harvested.length >= 1 && totalWorkingHarvested() > 0) {
          return true;
        }
        const minWorking = settings.stopping_rule_min_working;
        const maxSubs = settings.max_subscriptions_target;
        const totalWorking = totalWorkingHarvested();

        if (maxSubs > 0 && harvested.length >= maxSubs) {
          return true;
        }
        if (minWorking > 0 && totalWorking >= minWorking) {
          return true;
        }
        return false;
      };

      const updateProgress = () => {
        const entries = [...activeWorkers.values()];
        currentTask.current_bots = [...new Set(entries.map((e) => e.bot))];
        currentTask.current_bot = entries[0]?.bot;
        currentTask.active_checks = entries.map((e) => ({
          bot_username: e.bot,
          ...(e.accountId ? { account_id: e.accountId } : {}),
          account_label: e.accountLabel || "Аккаунт",
          phase: e.phase,
          stage: e.stage,
        }));
        if (entries.length === 0) return;
        const testingEntry = entries.find((e) => e.phase === "testing");
        currentTask.state = testingEntry ? "testing" : "searching";
        const workingSoFar = totalWorkingHarvested();
        const targetHint =
          targetConfigs > 0
            ? ` · доступно: ${currentVaultAvailable()}/${targetConfigs}`
            : stopOnFirstWorking
              ? " · аварийный поиск до первой рабочей подписки"
              : [
                  settings.max_subscriptions_target > 0
                    ? `подписок: ${harvested.length}/${settings.max_subscriptions_target}`
                    : "",
                  settings.stopping_rule_min_working > 0
                    ? `узлов: ${workingSoFar}/${settings.stopping_rule_min_working}`
                    : "",
                ]
                  .filter(Boolean)
                  .map((s, i) => (i === 0 ? ` · ${s}` : s))
                  .join(", ");
        const accCount = countHealthyAccounts();
        if (testingEntry && entries.length > 1) {
          currentTask.progress_message = `Найден триал у @${testingEntry.bot}${testingEntry.accountLabel ? ` (${testingEntry.accountLabel})` : ""} — проверяем серверы...${targetHint}`;
        } else if (entries.length <= 1) {
          const e = entries[0]!;
          currentTask.progress_message =
            e.phase === "testing"
              ? `Проверка серверов @${e.bot} через РФ-зонд...${targetHint}`
              : `Запрос пробного периода у @${e.bot} (${Math.min(startedCount, effectiveQueue.length)}/${effectiveQueue.length})...${targetHint}`;
        } else {
          const listStr = entries
            .slice(0, 4)
            .map((e) => `@${e.bot}${e.accountLabel ? ` (${e.accountLabel})` : ""}`)
            .join(", ");
          const moreStr = entries.length > 4 ? ` + ещё ${entries.length - 4}` : "";
          currentTask.progress_message = `Параллельно в ${entries.length} чатах (${accCount} акк.): ${listStr}${moreStr} [${Math.min(startedCount, effectiveQueue.length)}/${effectiveQueue.length}]${targetHint}...`;
        }
      };

      const processCandidateWithAccount = async (
        workerIdx: number,
        account: BotHunterMtprotoAccount | undefined,
        candidate: TrialBotCandidate,
      ): Promise<"ok" | "fail" | "account_fatal"> => {
        const accountLabel = account?.label || account?.tg_phone || "Аккаунт 1";
        const logId = randomUUID();
        const startedAt = new Date().toISOString();
        const logEntry: BotHunterSearchLogEntry = {
          id: logId,
          task_id: taskId,
          bot_username: candidate.username,
          ...(account?.id ? { account_id: account.id } : {}),
          account_label: accountLabel,
          status: "searching",
          reason: "Отправка /start и запрос триала...",
          subscription_url: null,
          started_at: startedAt,
          updated_at: startedAt,
          finished_at: null,
        };
        upsertActiveTaskLog(logEntry);

        const finishLog = (
          status: "success" | "skipped" | "error",
          reason: string,
          extra?: Partial<BotHunterSearchLogEntry>,
        ) => {
          const ts = new Date().toISOString();
          const updated: BotHunterSearchLogEntry = {
            ...logEntry,
            ...extra,
            status,
            reason,
            updated_at: ts,
            finished_at: ts,
          };
          Object.assign(logEntry, updated);
          upsertActiveTaskLog(updated, true);
          pushActiveRecentEvent({
            id: randomUUID(),
            bot_username: candidate.username,
            account_label: accountLabel,
            status,
            reason,
            subscription_url: updated.subscription_url ?? null,
            timestamp: ts,
          });
        };

        activeWorkers.set(workerIdx, {
          bot: candidate.username,
          accountId: account?.id,
          accountLabel,
          phase: "searching",
          stage: "Подключение",
        });
        updateProgress();

        const runHarvestAttempt = async () => {
          const sharedClient = await clientPool.getClient(account);
          return await harvestTrialFromBot(candidate.username, {
            autoJoin: settings.auto_join_channels,
            account,
            client: sharedClient,
            signal,
            onStage: (stage) => {
              const w = activeWorkers.get(workerIdx);
              if (w) {
                w.stage = stage;
              }
              logEntry.reason = stage;
              logEntry.updated_at = new Date().toISOString();
              upsertActiveTaskLog({ ...logEntry });
              updateProgress();
            },
          });
        };

        let botRes: Awaited<ReturnType<typeof harvestTrialFromBot>>;
        try {
          botRes = await runHarvestAttempt();
          if (
            !botRes.ok &&
            !signal.aborted &&
            botRes.error &&
            !ACCOUNT_FATAL_ERROR_REGEX.test(botRes.error) &&
            TRANSIENT_MTPROTO_ERROR_REGEX.test(botRes.error)
          ) {
            await clientPool.invalidateClient(account);
            botRes = await runHarvestAttempt();
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          if (
            !signal.aborted &&
            !ACCOUNT_FATAL_ERROR_REGEX.test(msg) &&
            TRANSIENT_MTPROTO_ERROR_REGEX.test(msg)
          ) {
            try {
              await clientPool.invalidateClient(account);
              botRes = await runHarvestAttempt();
            } catch (retryErr) {
              const retryMsg = retryErr instanceof Error ? retryErr.message : String(retryErr);
              botRes = {
                ok: false,
                bot_username: candidate.username,
                error: `Ошибка MTProto: ${retryMsg}`,
              };
            }
          } else {
            botRes = {
              ok: false,
              bot_username: candidate.username,
              error: `Ошибка MTProto: ${msg}`,
            };
          }
        }

        if (shouldStop()) {
          finishLog("skipped", "Остановлено: цель поиска достигнута или отменена", {
            subscription_url: botRes.subscription_url ?? null,
          });
          return "fail";
        }

        if (!botRes.ok || !botRes.subscription_url) {
          if (botRes.error && ACCOUNT_FATAL_ERROR_REGEX.test(botRes.error)) {
            await recordMtprotoAccountOutcome(account?.id, { ok: false, error: botRes.error }).catch(() => undefined);
            finishLog(
              "error",
              `Ошибка аккаунта (${botRes.error}) — передано другому аккаунту`,
            );
            return "account_fatal";
          }
          const skipReason = botRes.error || "Бот не выдал ссылку на подписку";
          console.log(
            `[botHunter] @${candidate.username}: harvest failed (${skipReason})`,
          );
          finishLog("skipped", skipReason);
          markBotHunterSeen(candidate.username, false, account?.id, { error: skipReason });
          return "fail";
        }

        const candidateUrls = [
          botRes.subscription_url,
          ...(Array.isArray(botRes.subscription_urls) ? botRes.subscription_urls : []),
        ].filter(Boolean);

        if (shouldStop()) {
          finishLog("skipped", "Остановлено: цель поиска достигнута или отменена", {
            subscription_url: botRes.subscription_url,
          });
          return "fail";
        }

        acquireVerificationPause();
        try {
          activeWorkers.set(workerIdx, {
            bot: candidate.username,
            accountId: account?.id,
            accountLabel,
            phase: "testing",
            stage: "Загрузка и проверка серверов РФ",
          });
          logEntry.status = "testing";
          logEntry.subscription_url = botRes.subscription_url;
          logEntry.reason = "Скачивание подписки и проверка серверов РФ...";
          logEntry.updated_at = new Date().toISOString();
          upsertActiveTaskLog({ ...logEntry });
          updateProgress();

          const resolved = await fetchSubscriptionUrisWithFallbacksDetailed(candidateUrls);
          if (!resolved.ok || resolved.uris.length === 0) {
            const failReason = !resolved.ok
              ? resolved.errorReason
              : "В ответе по ссылке не найдено рабочих конфигов";
            console.log(
              `[botHunter] @${candidate.username}: failed to fetch/parse uris from ${candidateUrls.length} url(s) (${candidateUrls[0]}): ${failReason}`,
            );
            finishLog("skipped", failReason, {
              subscription_url: candidateUrls[0] ?? null,
            });
            markBotHunterSeen(candidate.username, false);
            return "fail";
          }

          const { uris, userInfo: subUserInfo, usedUrl } = resolved;
          if (shouldStop()) {
            finishLog("skipped", "Остановлено: цель поиска достигнута или отменена", {
              subscription_url: usedUrl,
            });
            return "fail";
          }

          const effectiveTotalBytes = subUserInfo?.total ?? botRes.traffic_bytes ?? null;
          const remainingBytes = computeTrialRemainingBytes({
            sub_total_bytes: effectiveTotalBytes,
            sub_upload_bytes: subUserInfo?.upload ?? null,
            sub_download_bytes: subUserInfo?.download ?? null,
          });
          const remainingGb =
            remainingBytes !== null ? Number((remainingBytes / 1073741824).toFixed(2)) : null;
          if (remainingBytes !== null && remainingBytes <= MIN_TRIAL_REMAINING_BYTES) {
            const reason = `Мало трафика: ${(remainingBytes / 1073741824).toFixed(1)} ГБ (минимум > 50 ГБ)`;
            console.log(
              `[botHunter] @${candidate.username}: skipped — remaining traffic ${(remainingBytes / 1073741824).toFixed(2)} GB <= 50 GB`,
            );
            finishLog("skipped", reason, {
              subscription_url: usedUrl,
              remaining_gb: remainingGb,
            });
            markBotHunterSeen(candidate.username, false);
            return "fail";
          }

          const probeResults = await probeConfigsViaKazan(uris, { signal });
          if (shouldStop()) {
            finishLog("skipped", "Остановлено: цель поиска достигнута или отменена", {
              subscription_url: usedUrl,
            });
            return "fail";
          }

          if (probeResults.workingUris.length === 0) {
            const reason = `0/${uris.length} серверов доступны из РФ`;
            console.log(
              `[botHunter] @${candidate.username}: 0/${uris.length} configs reachable from RU (${usedUrl})`,
            );
            finishLog("skipped", reason, {
              subscription_url: usedUrl,
              working_configs: 0,
              total_configs: uris.length,
              remaining_gb: remainingGb,
            });
            markBotHunterSeen(candidate.username, false);
            return "fail";
          }

          console.log(
            `[botHunter] @${candidate.username}: SUCCESS ${probeResults.workingUris.length}/${uris.length} RU configs (${usedUrl})`,
          );

          if (shouldStop() || (stopOnFirstWorking && harvested.length >= 1)) {
            finishLog("skipped", "Остановлено: лимит триалов уже достигнут", {
              subscription_url: usedUrl,
              working_configs: probeResults.workingUris.length,
              total_configs: probeResults.totalConfigs,
            });
            return "fail";
          }

          const parsedExpiryMs = botRes.expiry_date_str ? Date.parse(botRes.expiry_date_str) : NaN;
          const effectiveExpireAt =
            subUserInfo?.expire ??
            (Number.isFinite(parsedExpiryMs) ? parsedExpiryMs : null);

          const harvestedItem: TrialBotHarvestedResult = {
            id: randomUUID(),
            bot_username: candidate.username,
            subscription_url: usedUrl,
            expiry_date_str: botRes.expiry_date_str ?? null,
            trial_duration_human: botRes.trial_duration_human || "3 дня",
            sub_upload_bytes: subUserInfo?.upload ?? null,
            sub_download_bytes: subUserInfo?.download ?? null,
            sub_total_bytes: effectiveTotalBytes,
            sub_expire_at: effectiveExpireAt,
            total_configs: probeResults.totalConfigs,
            working_configs: probeResults.workingUris.length,
            avg_latency_ms: probeResults.avgLatencyMs,
            working_uris: probeResults.workingUris,
            raw_message_excerpt: (botRes.raw_message || "").slice(0, 300),
            created_at: new Date().toISOString(),
            added_to_vault: false,
            ...(account?.id ? { account_id: account.id } : {}),
            ...(accountLabel ? { account_label: accountLabel } : {}),
          };

          harvested.push(harvestedItem);
          markBotHunterSeen(candidate.username, true, account?.id);
          void recordMtprotoAccountOutcome(account?.id, { ok: true }).catch(() => undefined);
          currentTask.results = [...harvested];
          saveHarvestedResults([harvestedItem]);

          const latencyNote = probeResults.avgLatencyMs ? ` · ${probeResults.avgLatencyMs} ms` : "";
          const trafficNote =
            remainingGb !== null ? ` · ${remainingGb} ГБ` : effectiveTotalBytes === 0 ? " · Безлимит" : "";
          finishLog(
            "success",
            `Получен триал: ${probeResults.workingUris.length}/${probeResults.totalConfigs} серверов РФ${latencyNote}${trafficNote}`,
            {
              subscription_url: usedUrl,
              working_configs: probeResults.workingUris.length,
              total_configs: probeResults.totalConfigs,
              trial_duration_human: harvestedItem.trial_duration_human,
              remaining_gb: remainingGb,
            },
          );

          if (autoAddToVault && (targetConfigs > 0 || stopOnFirstWorking)) {
            const addOutcome = addHarvestedTrialToConfigVault(harvestedItem.id);
            if (addOutcome.ok) {
              harvestedItem.added_to_vault = true;
              harvestedItem.vault_group_id = addOutcome.group_id ?? null;
              addedConfigsInRun += addOutcome.added_configs ?? harvestedItem.working_configs;
              currentTask.results = [...harvested];
            }
          }
          if (shouldStop()) {
            wakeAllPauseWaiters();
          }
          return "ok";
        } catch (verifyErr) {
          const msg = verifyErr instanceof Error ? verifyErr.message : String(verifyErr);
          finishLog("error", `Ошибка проверки подписки: ${msg}`, {
            subscription_url: botRes.subscription_url ?? null,
          });
          markBotHunterSeen(candidate.username, false);
          return "fail";
        } finally {
          releaseVerificationPause();
        }
      };

      const runWorker = async (workerIdx: number, account: BotHunterMtprotoAccount | undefined) => {
        try {
          while (!shouldStop()) {
            if (account?.id && deadAccountIds.has(account.id)) break;
            await waitIfVerificationPaused();
            if (shouldStop() || (account?.id && deadAccountIds.has(account.id))) break;

            const fromRetry = retryQueue.shift();
            let candidate: TrialBotCandidate | undefined = fromRetry;
            if (!candidate) {
              candidate = takeNextCandidateForAccount(account);
            }
            if (!candidate) break;

            const outcome = await processCandidateWithAccount(workerIdx, account, candidate);
            activeWorkers.delete(workerIdx);
            updateProgress();

            if (outcome === "account_fatal") {
              if (account?.id) deadAccountIds.add(account.id);
              const lower = candidate.username.toLowerCase();
              const hasOtherHealthyAccount = workerAccounts.some(
                (a) => a && a.id !== account?.id && !deadAccountIds.has(a.id),
              );
              const aliveCount = countHealthyAccounts();
              currentTask.active_accounts = Math.max(1, aliveCount);
              if ((aliveCount > 0 || hasOtherHealthyAccount) && !requeuedBots.has(lower)) {
                requeuedBots.add(lower);
                retryQueue.push(candidate);
                console.warn(
                  `[botHunter] account "${account?.label ?? workerIdx}" hit session/flood error on @${candidate.username}, handing off to healthy accounts`,
                );
                break;
              } else {
                markBotHunterSeen(candidate.username, false);
                break;
              }
            }
          }
        } finally {
          activeWorkers.delete(workerIdx);
          updateProgress();
        }
      };

      if (effectiveQueue.length > 0) {
        await Promise.all(
          activeSlots.map((slot) => runWorker(slot.slotIdx, slot.account)),
        );

        const healthyAccounts = workerAccounts.filter(
          (a): a is BotHunterMtprotoAccount => Boolean(a && !deadAccountIds.has(a.id)),
        );
        const hasRemainingQueue = opts?.preferredAccountIdByBot
          ? consumedIndices.size < effectiveQueue.length
          : nextIndex < effectiveQueue.length;
        if (
          !shouldStop() &&
          healthyAccounts.length > 0 &&
          (retryQueue.length > 0 || hasRemainingQueue)
        ) {
          let fallbackIdx = 0;
          while (!shouldStop()) {
            const acc = healthyAccounts[fallbackIdx % healthyAccounts.length]!;
            fallbackIdx++;
            const candidate =
              retryQueue.shift() ?? takeNextCandidateForAccount(acc);
            if (!candidate) break;
            const outcome = await processCandidateWithAccount(0, acc, candidate);
            activeWorkers.delete(0);
            updateProgress();
            if (outcome === "account_fatal") {
              deadAccountIds.add(acc.id);
              const idxToRemove = healthyAccounts.findIndex((a) => a.id === acc.id);
              if (idxToRemove >= 0) healthyAccounts.splice(idxToRemove, 1);
              const lower = candidate.username.toLowerCase();
              if (healthyAccounts.length > 0 && !requeuedBots.has(lower)) {
                requeuedBots.add(lower);
                retryQueue.push(candidate);
              } else {
                markBotHunterSeen(candidate.username, false);
              }
              if (healthyAccounts.length === 0) break;
            }
          }
        }
      }

      if (isBotHunterCancelRequested()) {
        if (harvested.length > 0) {
          saveHarvestedResults(harvested);
        }
        currentTask.state = "cancelled";
        currentTask.current_bot = undefined;
        currentTask.current_bots = [];
        currentTask.active_checks = [];
        currentTask.finished_at = new Date().toISOString();
        currentTask.progress_message = "Поиск остановлен пользователем";
        notifySettled(true);
        void sendHunterStoppedNotice("user");
        return;
      }

      const accInfo = workerAccounts.length > 1 ? ` (аккаунтов: ${workerAccounts.length})` : "";
      let finalMessage =
        `Поиск завершён${accInfo}. Найдено подписок: ${harvested.length}` +
        (skippedSeen > 0 ? ` (ранее проверенных пропущено: ${skippedSeen})` : "");

      saveHarvestedResults(harvested);

      let outageNoticePayload: {
        outageReason?: BotHunterOutageReason | null;
        item: TrialBotHarvestedResult | null;
        groupId?: number;
        addedConfigs?: number;
        belowLimitSummary?: {
          available: number;
          availableAtStart?: number;
          target: number;
          addedConfigsTotal: number;
          addedBots: string[];
        };
      } | null = null;
      let sendStandardReport = !autoAddToVault;

      const finalAvail = currentVaultAvailable();
      currentTask.available_now = finalAvail;

      if (autoAddToVault && targetConfigs > 0) {
        const currentAvail = finalAvail;
        const addedItems = harvested.filter((h) => h.added_to_vault);
        const addedBots = addedItems.map((h) => h.bot_username);
        if (addedItems.length > 0) {
          finalMessage =
            `Автопоиск по лимиту: добавлено триалов ${addedItems.length} ` +
            `(${addedBots.map((b) => `@${b}`).join(", ")}), было: ${initialAvailable}/${targetConfigs} → сейчас: ${currentAvail}/${targetConfigs}`;
        } else {
          finalMessage =
            `Автопоиск по лимиту завершён: рабочие триалы не найдены ` +
            `(было: ${initialAvailable}/${targetConfigs} → сейчас: ${currentAvail}/${targetConfigs})` +
            (skippedSeen > 0 ? ` (пропущено проверенных: ${skippedSeen})` : "");
        }
        outageNoticePayload = {
          outageReason,
          item: addedItems[0] ?? null,
          belowLimitSummary: {
            available: currentAvail,
            availableAtStart: initialAvailable,
            target: targetConfigs,
            addedConfigsTotal: addedConfigsInRun,
            addedBots,
          },
        };
      } else if (autoAddToVault) {
        const firstWorking = harvested.find((h) => h.working_configs > 0) ?? null;
        if (firstWorking && firstWorking.added_to_vault) {
          finalMessage =
            `Аварийный автопоиск: @${firstWorking.bot_username} добавлен в подписки ` +
            `(группа #${firstWorking.vault_group_id ?? "?"}, узлов: ${firstWorking.working_configs})`;
          outageNoticePayload = {
            outageReason,
            item: firstWorking,
            groupId: firstWorking.vault_group_id ?? undefined,
            addedConfigs: firstWorking.working_configs,
          };
        } else if (firstWorking) {
          const addOutcome = addHarvestedTrialToConfigVault(firstWorking.id);
          if (addOutcome.ok) {
            firstWorking.added_to_vault = true;
            firstWorking.vault_group_id = addOutcome.group_id ?? null;
            currentTask.results = [...harvested];
            finalMessage =
              `Аварийный автопоиск: @${firstWorking.bot_username} добавлен в подписки ` +
              `(группа #${addOutcome.group_id ?? "?"}, узлов: ${addOutcome.added_configs ?? firstWorking.working_configs})`;
            outageNoticePayload = {
              outageReason,
              item: firstWorking,
              groupId: addOutcome.group_id,
              addedConfigs: addOutcome.added_configs,
            };
          } else {
            console.error(
              `[botHunter] outage auto-add failed for @${firstWorking.bot_username}: ${addOutcome.error}`,
            );
            finalMessage = `Аварийный автопоиск: подписка @${firstWorking.bot_username} найдена, но не добавлена (${addOutcome.error ?? "ошибка"})`;
            sendStandardReport = true;
          }
        } else {
          finalMessage =
            `Аварийный автопоиск завершён: рабочая подписка не найдена` +
            (skippedSeen > 0 ? ` (ранее проверенных пропущено: ${skippedSeen})` : "");
          outageNoticePayload = {
            outageReason,
            item: null,
          };
        }
      }

      notifySettled();
      currentTask.current_bot = undefined;
      currentTask.current_bots = [];
      currentTask.active_checks = [];
      currentTask.progress_message = finalMessage;
      currentTask.state = "completed";
      currentTask.finished_at = new Date().toISOString();

      if (outageNoticePayload) {
        await sendOutageAutoHuntResultNotice(outageNoticePayload);
      } else if (sendStandardReport) {
        await sendTrialResultsToTelegramAdmins(harvested, taskId);
      }
    } catch (err) {
      console.error("[botHunter] Task failed:", err);
      currentTask.current_bot = undefined;
      currentTask.current_bots = [];
      currentTask.active_checks = [];
      currentTask.state = "failed";
      currentTask.finished_at = new Date().toISOString();
      currentTask.error = err instanceof Error ? err.message : String(err);
      currentTask.progress_message = `Ошибка поиска: ${currentTask.error}`;
      notifySettled();
    } finally {
      await clientPool.closeAll().catch(() => {});
      flushAndClearActiveTaskLogs();
    }
  })();

  return { started: true, task: currentTask };
}
