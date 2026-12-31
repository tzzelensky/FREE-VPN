import { useEffect, useState, useRef } from "react";
import {
  fetchBotHunterStatus,
  startBotHunterJob,
  stopBotHunterJob,
  deleteBotHunterResult,
  addBotHunterResultToVault,
  fetchBotHunterSettings,
  patchBotHunterSettings,
  clearBotHunterLogs,
  startMtprotoAuth,
  submitMtprotoAuthCode,
  submitMtprotoAuthPassword,
  fetchMtprotoAuthStatus,
  cancelMtprotoAuth,
  type BotHunterAccountDto,
  type BotHunterAccountPatchInput,
  type BotHunterSearchLogEntryDto,
  type BotHunterSettingsDto,
  type BotHunterTaskStatusDto,
  type TrialBotHarvestedResultDto,
} from "../../api";

import { BotHunterSettingsTab, type AccountDraft, type AuthFlow } from "./BotHunterSettingsTab";
import { BotHunterLogsTab } from "./BotHunterLogsTab";
import { BotHunterResultsTable } from "./BotHunterResultsTable";

export { BotHunterResultsTable };

export type BotHunterModalProps = {
  isOpen: boolean;
  onClose: () => void;
  onAddedToVault?: () => void;
};

export function useBotHunterRunning(botHunterOpen: boolean): boolean {
  const [running, setRunning] = useState(false);
  useEffect(() => {
    let active = true;
    const sync = async () => {
      try {
        const res = await fetchBotHunterStatus();
        if (!active) return;
        const st = res.status?.state;
        setRunning(st === "searching" || st === "testing");
      } catch {
        // ignore
      }
    };
    void sync();
    const timer = window.setInterval(sync, running ? 4000 : 15000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [botHunterOpen, running]);
  return running;
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function buildAccountDraftsFromDto(data: BotHunterSettingsDto): AccountDraft[] {
  const list: BotHunterAccountDto[] =
    Array.isArray(data.accounts) && data.accounts.length > 0
      ? data.accounts
      : [
          {
            id: "acc-1",
            label: data.tg_phone || "Аккаунт 1",
            tg_api_id: data.tg_api_id,
            tg_api_hash_masked: data.tg_api_hash_masked,
            tg_session_configured: data.tg_session_configured,
            tg_phone: data.tg_phone || "",
            enabled: true,
          },
        ];

  return list.map((a, idx) => ({
    id: a.id || `acc-${idx + 1}`,
    label: a.label || a.tg_phone || `Аккаунт ${idx + 1}`,
    tg_api_id: a.tg_api_id ?? data.tg_api_id ?? null,
    tg_api_hash_masked: a.tg_api_hash_masked || data.tg_api_hash_masked || "",
    tg_session_configured: Boolean(a.tg_session_configured),
    tg_phone: a.tg_phone || "",
    enabled: a.enabled !== false,
    health_status: a.health_status,
    flood_wait_until: a.flood_wait_until ?? null,
    last_error: a.last_error ?? null,
    apiHashInput: "",
    sessionInput: "",
    clearSession: false,
  }));
}

export default function BotHunterModal({
  isOpen,
  onClose,
  onAddedToVault,
}: BotHunterModalProps) {
  const [activeTab, setActiveTab] = useState<"search" | "settings" | "logs">("search");
  const [loading, setLoading] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [clearingLogs, setClearingLogs] = useState(false);
  const [taskStatus, setTaskStatus] = useState<BotHunterTaskStatusDto | null>(null);
  const [results, setResults] = useState<TrialBotHarvestedResultDto[]>([]);
  const [searchLogs, setSearchLogs] = useState<BotHunterSearchLogEntryDto[]>([]);
  const [isMtProtoConfigured, setIsMtProtoConfigured] = useState(false);
  const [configuredAccountsCount, setConfiguredAccountsCount] = useState(0);
  const [customBotInput, setCustomBotInput] = useState("");
  const [parallelChats, setParallelChats] = useState<number>(() => {
    try {
      if (typeof window !== "undefined" && typeof window.localStorage !== "undefined") {
        const saved = Number(window.localStorage.getItem("bot_hunter_parallel_chats"));
        if (Number.isFinite(saved) && saved >= 1 && saved <= 5) return Math.floor(saved);
      }
    } catch {
      /* ignore */
    }
    return 3;
  });
  const [addingId, setAddingId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; type: "ok" | "err" } | null>(null);

  // Settings form: DTO с сервера + массив черновиков аккаунтов
  const [settingsForm, setSettingsForm] = useState<BotHunterSettingsDto | null>(null);
  const [accountsDraft, setAccountsDraft] = useState<AccountDraft[]>([]);
  const [queriesText, setQueriesText] = useState("");
  const [excludedText, setExcludedText] = useState("");

  const [authFlow, setAuthFlow] = useState<AuthFlow | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [authCode, setAuthCode] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const authCredsRef = useRef<{
    accountId: string;
    apiId: number | null;
    apiHash: string;
    phone: string;
  } | null>(null);

  const pollTimerRef = useRef<number | null>(null);

  // Показываем все найденные подписки в таблице, чтобы у добавленных был явный статус «Добавлено»
  const visibleResults = (list: TrialBotHarvestedResultDto[]) => list;

  const loadStatus = async () => {
    try {
      const data = await fetchBotHunterStatus();
      setTaskStatus(data.status);
      setResults(visibleResults(data.recent_results || []));
      if (Array.isArray(data.search_logs)) {
        setSearchLogs(data.search_logs);
      }
      setIsMtProtoConfigured(data.is_mtproto_configured);
      setConfiguredAccountsCount(
        typeof data.configured_accounts_count === "number"
          ? data.configured_accounts_count
          : data.is_mtproto_configured
            ? 1
            : 0,
      );
    } catch {
      // ignore
    }
  };

  const loadSettings = async () => {
    try {
      const data = await fetchBotHunterSettings();
      let savedLocal: string | null = null;
      try {
        if (typeof window !== "undefined" && typeof window.localStorage !== "undefined") {
          savedLocal = window.localStorage.getItem("bot_hunter_parallel_chats");
        }
      } catch {
        /* ignore */
      }
      const serverVal =
        typeof data.parallel_chats_per_account === "number"
          ? Math.max(1, Math.min(5, Math.floor(data.parallel_chats_per_account)))
          : null;
      const syncedParallel =
        serverVal !== null && serverVal > 1
          ? serverVal
          : savedLocal === "1" && serverVal === 1
            ? 1
            : parallelChats;
      if (serverVal !== null && serverVal > 1) {
        setParallelChats(serverVal);
      }
      setSettingsForm({
        ...data,
        parallel_chats_per_account: syncedParallel,
      });
      setAccountsDraft(buildAccountDraftsFromDto(data));
      setQueriesText((data.search_queries ?? []).join("\n"));
      setExcludedText((data.excluded_bots ?? []).join("\n"));
    } catch {
      // ignore
    }
  };

  const isRunningState =
    taskStatus?.state === "searching" || taskStatus?.state === "testing";

  useEffect(() => {
    if (!isOpen) {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      return;
    }
    loadStatus();
    loadSettings();
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
      return;
    }

    pollTimerRef.current = window.setInterval(async () => {
      try {
        const data = await fetchBotHunterStatus();
        setTaskStatus(data.status);
        if (Array.isArray(data.recent_results)) {
          setResults(visibleResults(data.recent_results));
        } else if (data.status.results && data.status.results.length > 0) {
          setResults(visibleResults(data.status.results));
        }
        if (Array.isArray(data.search_logs)) {
          setSearchLogs(data.search_logs);
        }
        setIsMtProtoConfigured(data.is_mtproto_configured);
        setConfiguredAccountsCount(
          typeof data.configured_accounts_count === "number"
            ? data.configured_accounts_count
            : data.is_mtproto_configured
              ? 1
              : 0,
        );
      } catch {
        // ignore
      }
    }, isRunningState ? 1200 : 2800);

    return () => {
      if (pollTimerRef.current) clearInterval(pollTimerRef.current);
    };
  }, [isOpen, isRunningState]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  // Поллинг шага авторизации Telegram, пока flow активен
  useEffect(() => {
    if (!isOpen || !authFlow) return;
    if (authFlow.step === "done" || authFlow.step === "failed") return;
    const flowId = authFlow.flowId;
    const timer = window.setInterval(async () => {
      try {
        const st = await fetchMtprotoAuthStatus(flowId);
        if (!st.ok) {
          setAuthFlow((prev) =>
            prev && prev.flowId === flowId
              ? { ...prev, step: "failed", lastError: st.error || "Сессия авторизации истекла" }
              : prev,
          );
          return;
        }
        setAuthFlow((prev) =>
          prev && prev.flowId === flowId
            ? {
                ...prev,
                step: st.step ?? prev.step,
                isCodeViaApp: st.is_code_via_app ?? prev.isCodeViaApp,
                passwordHint: st.password_hint ?? prev.passwordHint,
                lastError: st.last_error ?? null,
              }
            : prev,
        );
      } catch {
        // ignore — следующий тик повторит
      }
    }, 2000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, authFlow?.flowId, authFlow?.step]);

  const serializeAccountsPatch = (
    drafts: AccountDraft[],
    overrideAccount?: {
      accountId: string;
      sessionString: string;
      apiId?: number | null;
      apiHash?: string;
      phone?: string;
    },
  ): BotHunterAccountPatchInput[] => {
    return drafts.map((acc, idx) => {
      const isTarget = overrideAccount && acc.id === overrideAccount.accountId;
      const patchItem: BotHunterAccountPatchInput = {
        id: acc.id,
        label: acc.label.trim() || acc.tg_phone.trim() || `Аккаунт ${idx + 1}`,
        tg_api_id: isTarget && overrideAccount.apiId ? overrideAccount.apiId : acc.tg_api_id,
        tg_phone: isTarget && overrideAccount.phone ? overrideAccount.phone : acc.tg_phone.trim(),
        enabled: acc.enabled,
      };
      const hashToUse =
        isTarget && overrideAccount.apiHash
          ? overrideAccount.apiHash
          : acc.apiHashInput.trim();
      if (hashToUse) {
        patchItem.tg_api_hash = hashToUse;
      }
      if (isTarget) {
        patchItem.tg_session_string = overrideAccount.sessionString;
      } else if (acc.sessionInput.trim()) {
        patchItem.tg_session_string = acc.sessionInput.trim();
      } else if (acc.clearSession) {
        patchItem.clear_session = true;
      }
      return patchItem;
    });
  };

  // Если flow дошёл до done — получаем session_string и сохраняем в нужный аккаунт
  useEffect(() => {
    if (!isOpen || !authFlow || authFlow.step !== "done") return;
    const flowId = authFlow.flowId;
    const targetAccountId = authFlow.accountId;
    let cancelled = false;
    (async () => {
      try {
        const st = await fetchMtprotoAuthStatus(flowId);
        if (cancelled || !st.ok || !st.session_string) return;
        const creds = authCredsRef.current;
        const accountsPayload = serializeAccountsPatch(accountsDraft, {
          accountId: targetAccountId,
          sessionString: st.session_string,
          apiId: creds?.apiId,
          apiHash: creds?.apiHash,
          phone: creds?.phone,
        });
        const res = await patchBotHunterSettings({
          accounts: accountsPayload,
        });
        if (cancelled) return;
        if (res.ok) {
          setSettingsForm(res.settings);
          setAccountsDraft(buildAccountDraftsFromDto(res.settings));
          setQueriesText((res.settings.search_queries ?? []).join("\n"));
          setExcludedText((res.settings.excluded_bots ?? []).join("\n"));
          setMessage({
            text: `StringSession получена и сохранена для аккаунта (${creds?.phone || targetAccountId})`,
            type: "ok",
          });
          await loadStatus();
        } else {
          setMessage({ text: "Сессия получена, но не сохранилась", type: "err" });
        }
      } catch (e) {
        if (!cancelled) {
          setMessage({
            text: e instanceof Error ? e.message : "Ошибка сохранения сессии",
            type: "err",
          });
        }
      } finally {
        if (!cancelled) {
          setAuthFlow(null);
          setAuthCode("");
          setAuthPassword("");
          authCredsRef.current = null;
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, authFlow?.step, authFlow?.flowId]);

  if (!isOpen) return null;

  const sharedApiIdFallback =
    accountsDraft.find((a) => Boolean(a.tg_api_id))?.tg_api_id ??
    settingsForm?.tg_api_id ??
    null;
  const sharedHashSaved =
    Boolean(settingsForm?.tg_api_hash_masked) ||
    accountsDraft.some((a) => Boolean(a.tg_api_hash_masked) || Boolean(a.apiHashInput.trim()));
  const sharedApiHashInputFallback =
    accountsDraft.find((a) => Boolean(a.apiHashInput.trim()))?.apiHashInput.trim() || "";

  const updateAccountDraft = (accountId: string, patch: Partial<AccountDraft>) => {
    setAccountsDraft((prev) =>
      prev.map((a) => (a.id === accountId ? { ...a, ...patch } : a)),
    );
  };

  const handleAddAccount = () => {
    setAccountsDraft((prev) => {
      if (prev.length >= 10) return prev;
      const nextNum = prev.length + 1;
      const newId = `acc-${Date.now().toString(36)}-${nextNum}`;
      return [
        ...prev,
        {
          id: newId,
          label: `Аккаунт ${nextNum}`,
          tg_api_id: sharedApiIdFallback,
          tg_api_hash_masked: sharedHashSaved ? "••••••••" : "",
          tg_session_configured: false,
          tg_phone: "",
          enabled: true,
          apiHashInput: "",
          sessionInput: "",
          clearSession: false,
        },
      ];
    });
  };

  const handleRemoveAccount = async (accountId: string) => {
    if (authFlow?.accountId === accountId) {
      await handleAuthCancel();
    }
    setAccountsDraft((prev) => {
      if (prev.length <= 1) {
        return prev.map((a) => ({
          ...a,
          label: "Аккаунт 1",
          tg_phone: "",
          tg_session_configured: false,
          sessionInput: "",
          clearSession: true,
        }));
      }
      return prev.filter((a) => a.id !== accountId);
    });
  };

  const handleAuthStart = async (acc: AccountDraft) => {
    const phone = acc.tg_phone.trim();
    if (!phone) {
      setMessage({ text: "Сначала укажите номер телефона аккаунта", type: "err" });
      return;
    }
    const apiId = acc.tg_api_id ?? sharedApiIdFallback;
    const apiHash = acc.apiHashInput.trim() || sharedApiHashInputFallback;
    authCredsRef.current = {
      accountId: acc.id,
      apiId,
      apiHash,
      phone,
    };
    setAuthBusy(true);
    setAuthCode("");
    setAuthPassword("");
    setMessage(null);
    try {
      const res = await startMtprotoAuth({
        account_id: acc.id,
        api_id: apiId,
        api_hash: apiHash || undefined,
        phone,
      });
      if (res.ok) {
        setAuthFlow({
          flowId: res.flow_id,
          accountId: acc.id,
          step: "starting",
          phone,
          isCodeViaApp: null,
          passwordHint: null,
          lastError: null,
        });
      } else {
        setMessage({ text: res.error || "Не удалось начать авторизацию", type: "err" });
        authCredsRef.current = null;
      }
    } catch (e) {
      setMessage({
        text: e instanceof Error ? e.message : "Ошибка запуска авторизации",
        type: "err",
      });
      authCredsRef.current = null;
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAuthCodeSubmit = async () => {
    if (!authFlow) return;
    setAuthBusy(true);
    try {
      await submitMtprotoAuthCode(authFlow.flowId, authCode);
      setAuthCode("");
      setAuthFlow({ ...authFlow, lastError: null });
    } catch (e) {
      setAuthFlow({
        ...authFlow,
        lastError: e instanceof Error ? e.message : "Ошибка отправки кода",
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAuthPasswordSubmit = async () => {
    if (!authFlow) return;
    setAuthBusy(true);
    try {
      await submitMtprotoAuthPassword(authFlow.flowId, authPassword);
      setAuthPassword("");
      setAuthFlow({ ...authFlow, lastError: null });
    } catch (e) {
      setAuthFlow({
        ...authFlow,
        lastError: e instanceof Error ? e.message : "Ошибка отправки пароля",
      });
    } finally {
      setAuthBusy(false);
    }
  };

  const handleAuthCancel = async () => {
    if (authFlow) {
      try {
        await cancelMtprotoAuth(authFlow.flowId);
      } catch {
        // ignore
      }
    }
    setAuthFlow(null);
    setAuthCode("");
    setAuthPassword("");
    authCredsRef.current = null;
  };

  const isRunning =
    taskStatus?.state === "searching" || taskStatus?.state === "testing";

  const handleStopSearch = async () => {
    try {
      const res = await stopBotHunterJob();
      setTaskStatus(res.task);
      setMessage({
        text: res.cancelled ? "Поиск остановлен" : "Поиск не был запущен",
        type: res.cancelled ? "ok" : "err",
      });
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : "Не удалось остановить поиск", type: "err" });
    }
  };

  const handleStartSearch = async () => {
    setLoading(true);
    setMessage(null);
    try {
      const customBots = customBotInput.trim()
        ? customBotInput
            .split(/[\s,;]+/)
            .map((b) => b.trim().replace(/^@/, ""))
            .filter(Boolean)
        : undefined;

      const res = await startBotHunterJob({
        custom_bots: customBots,
        parallel_chats_per_account: parallelChats,
      });
      if (res.started) {
        setTaskStatus(res.task);
        setMessage({ text: "Поиск запущен! Прогресс виден ниже, результаты придут и в Telegram.", type: "ok" });
        await loadStatus();
      } else {
        setMessage({ text: res.error || "Поиск уже выполняется", type: "err" });
      }
    } catch (e) {
      setMessage({
        text: e instanceof Error ? e.message : "Не удалось запустить поиск",
        type: "err",
      });
    } finally {
      setLoading(false);
    }
  };

  const handleAddToVault = async (resultId: string) => {
    setAddingId(resultId);
    try {
      const res = await addBotHunterResultToVault(resultId);
      if (res.ok) {
        setMessage({
          text: `Подписка добавлена в хранилище: группа #${res.group_id}, конфигов: ${res.added_configs ?? 0}`,
          type: "ok",
        });
        await loadStatus();
        if (onAddedToVault) onAddedToVault();
      } else {
        setMessage({ text: res.error || "Не удалось добавить", type: "err" });
      }
    } catch (e) {
      setMessage({
        text: e instanceof Error ? e.message : "Ошибка добавления",
        type: "err",
      });
    } finally {
      setAddingId(null);
    }
  };
  const handleDeleteResult = async (resultId: string) => {
    try {
      const res = await deleteBotHunterResult(resultId);
      if (res.ok) {
        setMessage({
          text: res.removed_from_vault
            ? "Подписка удалена вместе с группой в хранилище"
            : "Результат удалён",
          type: "ok",
        });
        await loadStatus();
      } else {
        setMessage({ text: res.error || "Не удалось удалить", type: "err" });
      }
    } catch (e) {
      setMessage({ text: e instanceof Error ? e.message : "Не удалось удалить", type: "err" });
    }
  };


  const handleClearLogs = async () => {
    setClearingLogs(true);
    try {
      const res = await clearBotHunterLogs();
      if (res.ok) {
        setSearchLogs([]);
        setTaskStatus((prev) => (prev ? { ...prev, recent_events: [] } : prev));
      }
    } catch (e) {
      setMessage({
        text: e instanceof Error ? e.message : "Не удалось очистить логи",
        type: "err",
      });
    } finally {
      setClearingLogs(false);
    }
  };

  const handleParallelChatsChange = (val: number) => {
    const clamped = Math.max(1, Math.min(5, Math.floor(val) || 1));
    setParallelChats(clamped);
    setSettingsForm((prev) =>
      prev ? { ...prev, parallel_chats_per_account: clamped } : prev,
    );
    try {
      if (typeof window !== "undefined" && typeof window.localStorage !== "undefined") {
        window.localStorage.setItem("bot_hunter_parallel_chats", String(clamped));
      }
    } catch {
      /* ignore */
    }
  };

  const handleSaveSettings = async () => {
    if (!settingsForm) return;
    setSavingSettings(true);
    setMessage(null);
    try {
      const accountsPayload = serializeAccountsPatch(accountsDraft);
      const nextParallel =
        typeof settingsForm.parallel_chats_per_account === "number"
          ? Math.max(1, Math.min(5, settingsForm.parallel_chats_per_account))
          : parallelChats;
      const patch: Parameters<typeof patchBotHunterSettings>[0] = {
        accounts: accountsPayload,
        auto_join_channels: settingsForm.auto_join_channels,
        auto_discover_bots: settingsForm.auto_discover_bots,
        auto_hunt_on_outage: Boolean(settingsForm.auto_hunt_on_outage),
        auto_expand_queries: settingsForm.auto_expand_queries !== false,
        seen_fail_retry_days: settingsForm.seen_fail_retry_days ?? 5,
        seen_ok_retry_days: settingsForm.seen_ok_retry_days ?? 5,
        search_queries: queriesText.split("\n").map((q) => q.trim()).filter(Boolean).slice(0, 40),
        excluded_bots: excludedText.split("\n").map((b) => b.trim().replace(/^@/, "")).filter(Boolean).slice(0, 100),
        stopping_rule_min_working: settingsForm.stopping_rule_min_working,
        max_subscriptions_target: settingsForm.max_subscriptions_target,
        parallel_chats_per_account: nextParallel,
      };

      const res = await patchBotHunterSettings(patch);
      if (res.ok) {
        setSettingsForm(res.settings);
        setAccountsDraft(buildAccountDraftsFromDto(res.settings));
        setQueriesText((res.settings.search_queries ?? []).join("\n"));
        setExcludedText((res.settings.excluded_bots ?? []).join("\n"));
        handleParallelChatsChange(nextParallel);
        setMessage({ text: "Настройки сохранены", type: "ok" });
        await loadStatus();
      }
    } catch (e) {
      setMessage({
        text: e instanceof Error ? e.message : "Ошибка сохранения настроек",
        type: "err",
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const draftReadyCount = accountsDraft.filter(
    (a) =>
      a.enabled &&
      Boolean(a.tg_api_id ?? sharedApiIdFallback) &&
      (Boolean(a.tg_api_hash_masked) || Boolean(a.apiHashInput.trim()) || sharedHashSaved) &&
      ((a.tg_session_configured && !a.clearSession) || Boolean(a.sessionInput.trim())),
  ).length;
  const effectiveReadyCount = Math.max(configuredAccountsCount, draftReadyCount);

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="modal vault-modal vault-hunter-modal" role="dialog" aria-modal="true">
        {/* Header */}
        <div className="modal-head vault-hunter-head">
          <div className="vault-hunter-head__left">
            <span className="vault-hunter-head__icon" aria-hidden="true">
              <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="3" width="12" height="10" rx="2" />
                <path d="M5 7l2 1.5L5 10" />
                <path d="M8.5 10H11" />
              </svg>
            </span>
            <h2 className="vault-hunter-head__title">Автопоиск VPN-ботов с триалом</h2>
            <span className="vault-hunter-head__count">{results.length} найдено</span>
          </div>
          <button type="button" className="modal-close vault-hunter-close" onClick={onClose} aria-label="Закрыть">
            <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </div>

        {/* Tab bar */}
        <div className="vault-hunter-tabs">
          <button
            type="button"
            className={`vault-hunter-tab${activeTab === "search" ? " active" : ""}`}
            onClick={() => setActiveTab("search")}
          >
            Поиск и результаты
          </button>
          <button
            type="button"
            className={`vault-hunter-tab${activeTab === "settings" ? " active" : ""}`}
            onClick={() => setActiveTab("settings")}
          >
            Настройки и аккаунты
            {isMtProtoConfigured ? (
              <span className="vault-hunter-tab-badge vault-hunter-tab-badge--ok">
                {configuredAccountsCount} акк.
              </span>
            ) : (
              <span className="vault-hunter-tab-badge">нужна сессия</span>
            )}
          </button>
          <button
            type="button"
            className={`vault-hunter-tab${activeTab === "logs" ? " active" : ""}`}
            onClick={() => setActiveTab("logs")}
          >
            Логи поиска
            {(searchLogs.length > 0 || isRunning) && (
              <span
                className={`vault-hunter-tab-badge${isRunning ? " vault-hunter-tab-badge--live" : ""}`}
              >
                {isRunning && <span className="vault-hunter-dot" aria-hidden="true" />}
                {searchLogs.length}
              </span>
            )}
          </button>
        </div>

        {message && (
          <div className={`vault-hunter-toast vault-hunter-toast--${message.type}`} role="status">
            <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              {message.type === "ok" ? (
                <path d="M3.5 8.5 6.5 11.5 12.5 4.5" />
              ) : (
                <>
                  <circle cx="8" cy="8" r="6" />
                  <path d="M8 5.2v3.3M8 10.8h.01" />
                </>
              )}
            </svg>
            <span>{message.text}</span>
          </div>
        )}

        <div className="modal-body vault-hunter-modal__body">
          {activeTab === "search" && (
            <>
              {!isMtProtoConfigured && (
                <div className="vault-hunter-alert">
                  <div className="vault-hunter-alert__head">
                    <h4>Требуется сессия Telegram MTProto</h4>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setActiveTab("settings")}
                    >
                      Настроить аккаунты
                    </button>
                  </div>
                  <p>
                    Подключите 1–4 Telegram-аккаунта на вкладке «Настройки и аккаунты», чтобы агент мог запрашивать триалы.
                  </p>
                </div>
              )}

              {/* Single-line Command Bar */}
              <div className={`vault-hunter-command-bar${isRunning ? " is-running" : ""}${taskStatus?.state === "testing" ? " is-testing" : ""}`}>
                <input
                  type="text"
                  className="vault-hunter-command-bar__input"
                  placeholder="Боты через пробел: @bot1 @bot2 (необязательно)"
                  value={customBotInput}
                  onChange={(e) => setCustomBotInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !isRunning && !loading && isMtProtoConfigured) {
                      void handleStartSearch();
                    }
                  }}
                  disabled={isRunning}
                />

                <div className="vault-hunter-command-bar__right">
                  {isRunning ? (
                    <>
                      <span className="vault-hunter-arc-spinner" aria-hidden="true">
                        <svg viewBox="0 0 16 16" width="16" height="16" fill="none">
                          <circle cx="8" cy="8" r="6" stroke="currentColor" strokeOpacity="0.2" strokeWidth="1.5" />
                          <path d="M8 2a6 6 0 0 1 6 6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                        </svg>
                      </span>
                      <span className="vault-hunter-command-bar__meta">
                        {taskStatus?.state === "testing" ? "Проверка РФ" : "Поиск"}
                        {taskStatus?.active_checks && taskStatus.active_checks.length > 0
                          ? ` · ${taskStatus.active_checks.length} чат.`
                          : taskStatus?.current_bots && taskStatus.current_bots.length > 0
                            ? ` · ${taskStatus.current_bots.length} чат.`
                            : ""}
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm danger vault-hunter-cmd-btn"
                        onClick={handleStopSearch}
                      >
                        Стоп
                      </button>
                    </>
                  ) : (
                    <>
                      {isMtProtoConfigured && (
                        <span className="vault-hunter-command-bar__meta">
                          {configuredAccountsCount} акк.
                        </span>
                      )}
                      <select
                        className="vault-hunter-chats-select"
                        aria-label="Параллельных чатов на аккаунт"
                        title="Сколько ботов каждый аккаунт опрашивает параллельно"
                        value={parallelChats}
                        onChange={(e) => handleParallelChatsChange(Number(e.target.value))}
                      >
                        <option value={1}>1 чат/акк</option>
                        <option value={2}>2 чата/акк</option>
                        <option value={3}>3 чата/акк</option>
                        <option value={4}>4 чата/акк</option>
                        <option value={5}>5 чатов/акк</option>
                      </select>
                      <button
                        type="button"
                        className="btn btn-sm primary vault-hunter-cmd-btn"
                        disabled={loading || !isMtProtoConfigured}
                        onClick={handleStartSearch}
                        title={
                          !isMtProtoConfigured
                            ? "Сначала подключите Telegram-аккаунт"
                            : "Запустить поиск"
                        }
                      >
                        {loading ? "Запуск..." : "Запустить"}
                      </button>
                    </>
                  )}
                </div>

                {isRunning && (
                  <div className="vault-hunter-command-bar__progress" aria-hidden="true">
                    <div className="vault-hunter-command-bar__progress-fill" />
                  </div>
                )}
              </div>

              {/* Compact live status strip */}
              {(isRunning ||
                Boolean(taskStatus?.progress_message) ||
                (taskStatus?.recent_events && taskStatus.recent_events.length > 0)) && (
                <div className="vault-hunter-status-strip" role="status" aria-live="polite">
                  <div className="vault-hunter-status-strip__top">
                    <span
                      className={`vault-hunter-status-strip__text${
                        taskStatus?.state === "failed" || taskStatus?.state === "cancelled"
                          ? " is-err"
                          : taskStatus?.state === "completed"
                            ? " is-ok"
                            : ""
                      }`}
                    >
                      {taskStatus?.progress_message || "Готов к запуску"}
                    </span>
                    <div className="vault-hunter-status-strip__right">
                      {!isRunning && taskStatus?.finished_at && (
                        <span className="vault-hunter-status-strip__time">
                          {formatDateTime(taskStatus.finished_at)}
                        </span>
                      )}
                      {searchLogs.length > 0 && (
                        <button
                          type="button"
                          className="vault-hunter-status-strip__logs-link"
                          onClick={() => setActiveTab("logs")}
                        >
                          Все логи ({searchLogs.length})
                        </button>
                      )}
                    </div>
                  </div>

                  {isRunning &&
                    taskStatus?.active_checks &&
                    taskStatus.active_checks.length > 0 && (
                      <div className="vault-hunter-parallel-bots">
                        {taskStatus.active_checks.map((chk, idx) => (
                          <span
                            key={`${chk.bot_username}-${chk.account_id || idx}`}
                            className={`vault-hunter-pill vault-hunter-pill--live${
                              chk.phase === "testing" ? " is-testing" : ""
                            }`}
                            title={chk.stage || ""}
                          >
                            <span className="vault-hunter-dot" aria-hidden="true" />
                            <span>@{chk.bot_username}</span>
                            {chk.account_label && (
                              <span className="vault-hunter-pill__meta">
                                {chk.account_label}
                              </span>
                            )}
                            {chk.stage && (
                              <span className="vault-hunter-pill__stage">
                                · {chk.stage}
                              </span>
                            )}
                          </span>
                        ))}
                      </div>
                    )}

                  {isRunning &&
                    (!taskStatus?.active_checks || taskStatus.active_checks.length === 0) &&
                    taskStatus?.current_bots &&
                    taskStatus.current_bots.length > 0 && (
                      <div className="vault-hunter-parallel-bots">
                        {taskStatus.current_bots.map((bot) => (
                          <span key={bot} className="vault-hunter-pill vault-hunter-pill--live">
                            <span className="vault-hunter-dot" aria-hidden="true" />
                            @{bot}
                          </span>
                        ))}
                      </div>
                    )}

                  {taskStatus?.recent_events && taskStatus.recent_events.length > 0 && (
                    <div className="vault-hunter-live-events">
                      {taskStatus.recent_events.slice(0, 4).map((ev) => (
                        <div
                          key={ev.id}
                          className={`vault-hunter-live-event is-${ev.status}`}
                        >
                          <span className="vault-hunter-live-event__dot" aria-hidden="true" />
                          <span className="vault-hunter-live-event__bot">
                            @{ev.bot_username}
                          </span>
                          {ev.account_label && (
                            <span className="vault-hunter-live-event__acc">
                              ({ev.account_label})
                            </span>
                          )}
                          <span className="vault-hunter-live-event__sep">—</span>
                          <span
                            className="vault-hunter-live-event__reason"
                            title={
                              ev.subscription_url
                                ? `${ev.reason} (${ev.subscription_url})`
                                : ev.reason
                            }
                          >
                            {ev.reason}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Results Table */}
              <BotHunterResultsTable
                results={results}
                addingId={addingId}
                onAddToVault={handleAddToVault}
                onDeleteResult={handleDeleteResult}
              />
            </>
          )}

          {activeTab === "logs" && (
            <BotHunterLogsTab
              logs={searchLogs}
              clearing={clearingLogs}
              onClearLogs={() => void handleClearLogs()}
            />
          )}

          {activeTab === "settings" && settingsForm && (
            <BotHunterSettingsTab
              isMtProtoConfigured={isMtProtoConfigured}
              effectiveReadyCount={effectiveReadyCount}
              accountsDraft={accountsDraft}
              sharedApiIdFallback={sharedApiIdFallback}
              sharedHashSaved={sharedHashSaved}
              sharedApiHashInputFallback={sharedApiHashInputFallback}
              authFlow={authFlow}
              authBusy={authBusy}
              authBusyAccountId={authCredsRef.current?.accountId ?? null}
              authCode={authCode}
              setAuthCode={setAuthCode}
              authPassword={authPassword}
              setAuthPassword={setAuthPassword}
              queriesText={queriesText}
              setQueriesText={setQueriesText}
              excludedText={excludedText}
              setExcludedText={setExcludedText}
              settingsForm={settingsForm}
              setSettingsForm={setSettingsForm}
              savingSettings={savingSettings}
              handleAddAccount={handleAddAccount}
              updateAccountDraft={updateAccountDraft}
              handleRemoveAccount={(id) => void handleRemoveAccount(id)}
              handleAuthStart={(acc) => void handleAuthStart(acc)}
              handleAuthCodeSubmit={() => void handleAuthCodeSubmit()}
              handleAuthPasswordSubmit={() => void handleAuthPasswordSubmit()}
              handleAuthCancel={() => void handleAuthCancel()}
              handleSaveSettings={() => void handleSaveSettings()}
            />
          )}
        </div>

        {/* Footer */}
        <div className="vault-hunter-footer">
          <span>
            Найдено {results.length} ботов · {isRunning ? "Обновление в реальном времени" : "Готов к работе"}
          </span>
          <span className="vault-hunter-footer__esc">
            <kbd className="vault-hunter-kbd">ESC</kbd> закрыть
          </span>
        </div>
      </div>
    </div>
  );
}
