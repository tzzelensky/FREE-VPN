import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import PanelTabs from "../components/PanelTabs";
import PageLoadingState from "../components/PageLoadingState";
import { usePanelTabParam } from "../lib/panelTabRoute";
import DualListPicker from "../components/DualListPicker";
import { ConfigVaultGroupList } from "../components/vault/ConfigVaultGroupList";
import { ConfigVaultGroupModals } from "../components/vault/ConfigVaultGroupModals";
import { ConfigVaultKeyModal } from "../components/vault/ConfigVaultKeyModals";
import {
  buildConfigVaultStatItems,
  ConfigVaultBulkActions,
  ConfigVaultEmptyState,
  ConfigVaultHero,
  ConfigVaultToolbar,
} from "../components/vault/ConfigVaultToolbar";
import {
  filterAndSortConfigVaultKeys,
  startAutoSpeedProbePoll,
  type ConfigVaultFilterKey,
} from "../components/vault/configVaultCheckHelpers";
import {
  SubscriptionTargetFields,
  WhitelistOnlyToggleCard,
} from "../components/vault/ConfigVaultFormFields";
import { useConfigVaultBulkAndSubActions } from "../hooks/useConfigVaultBulkAndSubActions";
import { useConfigVaultChecks } from "../hooks/useConfigVaultChecks";
import { useConfigVaultGroupHandlers } from "../hooks/useConfigVaultGroupHandlers";
import VaultStatCards from "../components/vault/VaultStatCards";
import VaultSearchFilterBar from "../components/vault/VaultSearchFilterBar";
import VaultLinkImportModal from "../components/vault/VaultLinkImportModal";
import ConfigVaultSettingsModal from "../components/vault/ConfigVaultSettingsModal";
import ConfigVaultCascadeModal from "../components/vault/ConfigVaultCascadeModal";
import BotHunterModal, { useBotHunterRunning } from "../components/vault/BotHunterModal";
import { ConfigVaultCheckHistoryModal } from "../components/vault/ConfigVaultCheckModals";
import {
  ConfigVaultJsonImportModal,
  ConfigVaultSubscriptionTargetsModal,
  ConfigVaultViewKeyModal,
} from "../components/vault/ConfigVaultViewAndImportModals";
import {
  VAULT_STATUS_LABEL,
  parseVaultErr,
  type VaultSortKey,
} from "../lib/vaultUtils";
import { useModalEscape } from "../hooks/useModalEscape";
import { useVaultLinkImport, buildSelectedLinkImportPayload } from "../hooks/useVaultLinkImport";
import {
  checkConfigVaultKey,
  createConfigVaultKey,
  deleteConfigVaultKey,
  fetchConfigVaultKeyRaw,
  importConfigVaultKeys,
  importConfigVaultJson,
  previewConfigVaultFromUrl,
  confirmConfigVaultImportFromUrl,
  checkConfigVaultPreviewKeys,
  getCachedConfigVault,
  listConfigVaultChecks,
  listUsers,
  loadConfigVault,
  patchConfigVaultSettings,
  probeConfigVaultAutoSpeed,
  setConfigVaultSubscriptions,
  syncConfigVaultGeminiTagsApi,
  updateConfigVaultKey,
  type ConfigVaultCheckDto,
  type ConfigVaultKeyDto,
  type ConfigVaultOverviewDto,
  type ConfigVaultSettingsDto,
  type ConfigVaultSubscriptionModeDto,
  type ConfigVaultUrlPreviewItem,
  type UserDto,
} from "../api";
import { usePanelSettings } from "../panelSettingsContext";

const WhitelistTabsEmbedded = lazy(() => import("./WhitelistVaultPage"));
const CONFIG_VAULT_TABS = ["keys", "openflux", "purchase", "instruction", "history"] as const;

const STATUS_LABEL = VAULT_STATUS_LABEL;
const parseErr = parseVaultErr;

type SortKey = VaultSortKey;

export default function ConfigVaultPage() {
  const { confirmDangerous, maskSecret } = usePanelSettings();
  const { tab: pageTab, setTab: setPageTab } = usePanelTabParam("/config-vault", CONFIG_VAULT_TABS);
  const [data, setData] = useState<ConfigVaultOverviewDto | null>(() => getCachedConfigVault());
  const [loading, setLoading] = useState(() => !getCachedConfigVault());
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ConfigVaultFilterKey>("all");
  const [sortBy, setSortBy] = useState<SortKey>("new");

  const [addOpen, setAddOpen] = useState(false);
  const [jsonImportOpen, setJsonImportOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [cascadeOpen, setCascadeOpen] = useState(false);
  const [botHunterOpen, setBotHunterOpen] = useState(false);
  const botHunterRunning = useBotHunterRunning(botHunterOpen);


  const [viewKey, setViewKey] = useState<ConfigVaultKeyDto | null>(null);
  const [viewFullUri, setViewFullUri] = useState(false);
  const [viewRawUri, setViewRawUri] = useState<string | null>(null);
  const [viewTab, setViewTab] = useState<"overview" | "json">("overview");
  const [viewProfileJson, setViewProfileJson] = useState<Record<string, unknown> | null>(null);
  const [viewJsonLoading, setViewJsonLoading] = useState(false);
  const viewKeyIdRef = useRef<number | null>(null);
  const editKeyIdRef = useRef<number | null>(null);
  const historyKeyIdRef = useRef<number | null>(null);

  const [editKey, setEditKey] = useState<ConfigVaultKeyDto | null>(null);
  const [historyKey, setHistoryKey] = useState<ConfigVaultKeyDto | null>(null);
  const [history, setHistory] = useState<ConfigVaultCheckDto[]>([]);
  const [historyFilter, setHistoryFilter] = useState<{ status: string; triggered: string }>({
    status: "",
    triggered: "",
  });

  const [formName, setFormName] = useState("");
  const [formUri, setFormUri] = useState("");
  const [formActive, setFormActive] = useState(true);
  const [formNotify, setFormNotify] = useState(true);
  const [formWhitelistOnly, setFormWhitelistOnly] = useState(false);
  const [formNotifyOnExpiry, setFormNotifyOnExpiry] = useState(false);
  const [formExpiryNotifyDate, setFormExpiryNotifyDate] = useState("");
  const [jsonText, setJsonText] = useState("");
  const [settingsForm, setSettingsForm] = useState<ConfigVaultSettingsDto | null>(null);
  const [panelProbing, setPanelProbing] = useState(false);

  const [users, setUsers] = useState<UserDto[]>([]);
  const [formSubscriptionMode, setFormSubscriptionMode] = useState<ConfigVaultSubscriptionModeDto>("all");
  const [formSubscriptionUserIds, setFormSubscriptionUserIds] = useState<number[]>([]);
  const [selectedKeyIds, setSelectedKeyIds] = useState<number[]>([]);

  const showToast = useCallback((type: "ok" | "err", text: string) => {
    setToast({ type, text });
    window.setTimeout(() => setToast(null), 4500);
  }, []);

  const reload = useCallback(async () => {
    try {
      const r = await loadConfigVault();
      setData(r);
      return r;
    } finally {
      setLoading(false);
    }
  }, []);

  const runBusy = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
      setBusy(true);
      try {
        return await fn();
      } catch (e) {
        showToast("err", parseErr(e));
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [showToast],
  );

  const clearKeySelection = useCallback(() => {
    setSelectedKeyIds([]);
  }, []);

  const { checkRunning, runBulkVaultCheck, geminiSync } = useConfigVaultChecks({
    data,
    setData,
    reload,
    showToast,
  });

  const {
    syncingGroupId,
    setGroupMergeOpen,
    setAddToGroupOpen,
    setEditGroup,
    renamingGroupId,
    renameDraft,
    setRenameDraft,
    renameInputRef,
    expandedGroupIds,
    handleSyncGroup,
    toggleGroupCollapsed,
    startInlineRename,
    cancelInlineRename,
    saveInlineRename,
    openGroupEdit,
    handleDissolveGroup,
    handleDeleteGroupWithKeys,
    handleToggleGroupSubs,
    groupModalProps,
  } = useConfigVaultGroupHandlers({
    selectedKeyIds,
    clearKeySelection,
    setData,
    reload,
    runBusy,
    showToast,
    confirmDangerous,
  });
  const { groupMergeOpen, setGroupMergeName, addToGroupOpen, editGroup } = groupModalProps;

  const {
    linkImportOpen,
    setLinkImportOpen,
    linkImportStep,
    setLinkImportStep,
    linkImportUrl,
    setLinkImportUrl,
    linkImportText,
    setLinkImportText,
    linkImportCreateGroup,
    setLinkImportCreateGroup,
    linkImportGroupName,
    setLinkImportGroupName,
    linkImportNotifyOnExpiry,
    setLinkImportNotifyOnExpiry,
    linkImportExpiryNotifyDate,
    setLinkImportExpiryNotifyDate,
    linkImportWhitelistOnly,
    setLinkImportWhitelistOnly,
    linkImportUserInfo,
    linkImportItems,
    setLinkImportItems,
    linkImportSelected,
    setLinkImportSelected,
    linkImportCheckResults,
    setLinkImportCheckResults,
    linkImportChecking,
    linkImportError,
    setLinkImportError,
    resetLinkImport,
    openLinkImport,
    handleLinkImportPreview,
    toggleLinkImportItem,
    selectAllLinkImport,
    handleCheckPreviewKazan,
    handleLinkItemNameChange,
  } = useVaultLinkImport({
    defaultGroupName: "Импорт подписки",
    hostGroupPrefix: "Подписка",
    previewFn: previewConfigVaultFromUrl,
    checkPreviewFn: checkConfigVaultPreviewKeys,
    showToast,
  });

  const keys = useMemo(
    () => filterAndSortConfigVaultKeys(data?.keys ?? [], search, filter, sortBy),
    [data?.keys, search, filter, sortBy],
  );

  const {
    usersPickerOpen,
    setUsersPickerOpen,
    usersPickerTitle,
    setUsersPickerPurpose,
    assignKey,
    setAssignKey,
    subscriptionTargetsOpen,
    setSubscriptionTargetsOpen,
    bulkRenameOpen,
    setBulkRenameOpen,
    bulkRemark,
    setBulkRemark,
    configVaultUserPickerItems,
    selectAllVaultKeys,
    allVaultSelected,
    toggleKeySelected,
    handleBulkDelete,
    handleBulkSetWhitelistOnly,
    handleDeleteAllKeys,
    openSubscriptionUsersPicker,
    openSubscriptionTargets,
    handleSaveSubscriptionTargets,
    handleSubscriptionUsersPickerSave,
    handleBulkRename,
  } = useConfigVaultBulkAndSubActions({
    data,
    keys,
    users,
    selectedKeyIds,
    setSelectedKeyIds,
    clearKeySelection,
    viewKey,
    setViewKey,
    formSubscriptionMode,
    setFormSubscriptionMode,
    formSubscriptionUserIds,
    setFormSubscriptionUserIds,
    reload,
    runBusy,
    showToast,
    confirmDangerous,
  });

  useModalEscape(() => {
    if (usersPickerOpen || subscriptionTargetsOpen) return;
    if (historyKey) {
      setHistoryKey(null);
      return;
    }
    if (settingsOpen) {
      setSettingsOpen(false);
      return;
    }
    if (jsonImportOpen) {
      setJsonImportOpen(false);
      return;
    }
    if (linkImportOpen) {
      if (linkImportStep === "loading") return;
      setLinkImportOpen(false);
      return;
    }
    if (viewKey) {
      setViewKey(null);
      return;
    }
    if (editKey) {
      setEditKey(null);
      return;
    }
    if (addOpen) {
      setAddOpen(false);
      return;
    }
    if (groupMergeOpen) {
      setGroupMergeOpen(false);
      return;
    }
    if (addToGroupOpen) {
      setAddToGroupOpen(false);
      return;
    }
    if (editGroup) {
      setEditGroup(null);
      return;
    }
    if (bulkRenameOpen) setBulkRenameOpen(false);
  }, Boolean(
    historyKey ||
      settingsOpen ||
      jsonImportOpen ||
      linkImportOpen ||
      viewKey ||
      editKey ||
      addOpen ||
      groupMergeOpen ||
      addToGroupOpen ||
      editGroup ||
      bulkRenameOpen,
  ));



  const usersLoadedRef = useRef(false);
  useEffect(() => {
    void reload().catch((e) => showToast("err", parseErr(e)));
  }, [reload, showToast]);

  useEffect(() => {
    if (!usersPickerOpen || usersLoadedRef.current) return;
    usersLoadedRef.current = true;
    void listUsers()
      .then(setUsers)
      .catch(() => {
        usersLoadedRef.current = false;
        setUsers([]);
      });
  }, [usersPickerOpen]);

  useEffect(() => {
    if (!panelProbing) return;
    return startAutoSpeedProbePoll({
      load: loadConfigVault,
      onUpdate: setData,
      onFinish: (completed) => {
        setPanelProbing(false);
        if (completed) showToast("ok", "Замер скорости с РУ-сервера завершён");
      },
    });
  }, [panelProbing, showToast]);

  const vaultGroups = useMemo(() => {
    const allGroups = data?.groups ?? [];
    const byGroupId = new Map<number, ConfigVaultKeyDto[]>();
    for (const k of keys) {
      if (k.group_id == null) continue;
      let arr = byGroupId.get(k.group_id);
      if (!arr) {
        arr = [];
        byGroupId.set(k.group_id, arr);
      }
      arr.push(k);
    }
    return allGroups
      .map((g) => ({
        group: g,
        keys: byGroupId.get(g.id) ?? [],
      }))
      .filter((x) => x.keys.length > 0);
  }, [data?.groups, keys]);

  const ungroupedKeys = useMemo(() => keys.filter((k) => k.group_id == null), [keys]);

  async function openView(k: ConfigVaultKeyDto) {
    viewKeyIdRef.current = k.id;
    setViewKey(k);
    setViewFullUri(false);
    setViewRawUri(k.raw_uri ?? null);
    setViewTab("overview");
    setViewProfileJson(null);
    setViewJsonLoading(true);
    const keyId = k.id;
    try {
      const r = await fetchConfigVaultKeyRaw(keyId);
      if (viewKeyIdRef.current !== keyId) return;
      if (r?.key.raw_uri) setViewRawUri(r.key.raw_uri);
      setViewProfileJson(r?.profile_json ?? null);
    } catch (e) {
      if (viewKeyIdRef.current === keyId) showToast("err", parseErr(e));
    } finally {
      if (viewKeyIdRef.current === keyId) setViewJsonLoading(false);
    }
  }

  async function openEdit(k: ConfigVaultKeyDto, prefilledUri?: string | null) {
    editKeyIdRef.current = k.id;
    setEditKey(k);
    setFormName(k.name);
    setFormActive(k.active);
    setFormNotify(k.notify_on_fail);
    setFormWhitelistOnly(Boolean(k.whitelist_only));
    setFormNotifyOnExpiry(Boolean(k.notify_on_expiry));
    setFormExpiryNotifyDate(k.expiry_notify_date || "");
    setFormSubscriptionMode(k.subscription_mode ?? "all");
    setFormSubscriptionUserIds(k.subscription_user_ids ?? []);
    const uri = (prefilledUri ?? k.raw_uri ?? "").trim();
    if (uri) {
      setFormUri(uri);
      return;
    }
    setFormUri("");
    const keyId = k.id;
    const r = await runBusy(() => fetchConfigVaultKeyRaw(keyId));
    if (editKeyIdRef.current !== keyId) return;
    if (r?.key.raw_uri) setFormUri(r.key.raw_uri);
  }

  async function openHistory(k: ConfigVaultKeyDto) {
    historyKeyIdRef.current = k.id;
    setHistoryKey(k);
    setHistoryFilter({ status: "", triggered: "" });
    const keyId = k.id;
    const r = await runBusy(() => listConfigVaultChecks(keyId, { limit: 50 }));
    if (historyKeyIdRef.current !== keyId) return;
    if (r) setHistory(r.checks);
  }

  async function reloadHistory() {
    if (!historyKey) return;
    const r = await runBusy(() =>
      listConfigVaultChecks(historyKey.id, {
        limit: 50,
        status: historyFilter.status || undefined,
        triggered_by: historyFilter.triggered || undefined,
      }),
    );
    if (r) setHistory(r.checks);
  }

  async function handleCreate() {
    await runBusy(async () => {
      // Если в поле вставлено несколько ссылок — импорт списком
      const uriLines = formUri
        .split(/\r?\n+/)
        .map((l) => l.trim())
        .filter((l) => /^(?:vless|trojan|hysteria2?|hy2):\/\//i.test(l));
      if (uriLines.length > 1) {
        const r = await importConfigVaultKeys({
          text: uriLines.join("\n"),
          name_prefix: formName.trim() || undefined,
          active: formActive,
          notify_on_fail: formNotify,
          whitelist_only: formWhitelistOnly,
        });
        setData((d) => (d ? { ...d, keys: r.keys } : d));
        await reload();
        setAddOpen(false);
        setFormName("");
        setFormUri("");
        setFormWhitelistOnly(false);
        showToast(
          "ok",
          `Импорт: добавлено ${r.added}, дублей ${r.skipped_duplicates}, ошибок ${r.errors.length}`,
        );
        return;
      }
      await createConfigVaultKey({
        name: formName,
        raw_uri: formUri,
        active: formActive,
        notify_on_fail: formNotify,
        whitelist_only: formWhitelistOnly,
        subscription_mode: formSubscriptionMode,
        subscription_user_ids: formSubscriptionMode === "selected" ? formSubscriptionUserIds : [],
        notify_on_expiry: formNotifyOnExpiry,
        expiry_notify_date: formNotifyOnExpiry ? (formExpiryNotifyDate.trim() || null) : null,
      });
      await reload();
      setAddOpen(false);
      setFormName("");
      setFormUri("");
      setFormWhitelistOnly(false);
      setFormSubscriptionMode("all");
      setFormSubscriptionUserIds([]);
      showToast("ok", "Ключ добавлен");
    });
  }

  async function handleToggleLinkWhitelistOnly(overrideItems?: ConfigVaultUrlPreviewItem[]) {
    setLinkImportWhitelistOnly(true);
    await handleLinkImportConfirm(overrideItems, true);
  }

  async function handleLinkImportConfirm(
    overrideItems?: ConfigVaultUrlPreviewItem[],
    forceWhitelistOnly?: boolean,
  ) {
    const sourceItems = overrideItems && overrideItems.length > 0 ? overrideItems : linkImportItems;
    const payload = buildSelectedLinkImportPayload(sourceItems, linkImportSelected);
    if (!payload) {
      setLinkImportError("Выберите хотя бы один конфиг");
      return;
    }
    const { uris, names, selectedItems } = payload;
    const effectiveWhitelistOnly = forceWhitelistOnly !== undefined ? forceWhitelistOnly : linkImportWhitelistOnly;
    await runBusy(async () => {
      const r = await confirmConfigVaultImportFromUrl({
        uris,
        names,
        items: selectedItems.map((x) => ({
          uri: x.uri,
          name: x.display_name,
          display_name: x.display_name,
          original_name: x.original_name,
        })),
        active: formActive,
        notify_on_fail: formNotify,
        whitelist_only: effectiveWhitelistOnly,
        create_group: linkImportCreateGroup,
        group_name: linkImportCreateGroup ? (linkImportGroupName.trim() || undefined) : undefined,
        source_url: linkImportCreateGroup ? (linkImportUrl.trim() || undefined) : undefined,
        notify_on_expiry: linkImportNotifyOnExpiry,
        expiry_notify_date: linkImportNotifyOnExpiry ? (linkImportExpiryNotifyDate.trim() || undefined) : undefined,
        sub_upload_bytes: linkImportUserInfo?.upload ?? undefined,
        sub_download_bytes: linkImportUserInfo?.download ?? undefined,
        sub_total_bytes: linkImportUserInfo?.total ?? undefined,
        sub_expire_at: linkImportUserInfo?.expire ?? undefined,
      });
      setData((d) => (d ? { ...d, keys: r.keys, groups: r.groups ?? d.groups } : d));
      await reload();
      setLinkImportOpen(false);
      resetLinkImport();
      if (r.group_deleted) {
        showToast("err", "Лимит трафика подписки исчерпан: подписка и ключи удалены из хранилища");
      } else {
        showToast(
          "ok",
          `Импорт${effectiveWhitelistOnly ? " (Только для БС)" : ""}: добавлено ${r.added}, дублей ${r.skipped_duplicates}${
            r.errors.length ? `, ошибок ${r.errors.length}` : ""
          }${r.group ? ` (группа «${r.group.name}»)` : ""}`,
        );
      }
    });
  }

  async function handleJsonImport() {
    await runBusy(async () => {
      const r = await importConfigVaultJson({
        json: jsonText,
        name: formName || undefined,
        active: formActive,
        notify_on_fail: formNotify,
        whitelist_only: formWhitelistOnly,
      });
      await reload();
      setJsonImportOpen(false);
      setJsonText("");
      setFormName("");
      setFormWhitelistOnly(false);
      showToast(
        "ok",
        `Импорт: добавлено ${r.added}${r.updated ? `, обновлено ${r.updated}` : ""}, дублей ${r.skipped_duplicates}, ошибок ${r.errors.length}`,
      );
    });
  }

  async function handleSaveEdit() {
    if (!editKey) return;
    if (editKey.added_to_subscriptions) {
      const ok = confirmDangerous(
        "Этот ключ уже добавлен в подписки. Изменения будут применены и к подпискам. Продолжить?",
      );
      if (!ok) return;
    }
    await runBusy(async () => {
      await updateConfigVaultKey(editKey.id, {
        name: formName,
        raw_uri: formUri,
        active: formActive,
        notify_on_fail: formNotify,
        whitelist_only: formWhitelistOnly,
        subscription_mode: formSubscriptionMode,
        subscription_user_ids: formSubscriptionMode === "selected" ? formSubscriptionUserIds : [],
        notify_on_expiry: formNotifyOnExpiry,
        expiry_notify_date: formNotifyOnExpiry ? (formExpiryNotifyDate.trim() || null) : null,
      });
      await reload();
      setEditKey(null);
      showToast("ok", "Ключ обновлен");
    });
  }

  async function handleDelete(k: ConfigVaultKeyDto) {
    const msg = k.added_to_subscriptions
      ? "Этот ключ добавлен в подписки. При удалении он также будет удален из подписок. Продолжить?"
      : `Удалить ключ «${k.name}»?`;
    if (!confirmDangerous(msg)) return;
    await runBusy(async () => {
      await deleteConfigVaultKey(k.id);
      await reload();
      if (viewKey?.id === k.id) setViewKey(null);
      showToast("ok", "Ключ удален");
    });
  }

  async function toggleWhitelistOnly(k: ConfigVaultKeyDto) {
    const next = !k.whitelist_only;
    await runBusy(async () => {
      await updateConfigVaultKey(k.id, { whitelist_only: next });
      await reload();
      showToast(
        "ok",
        next ? `«${k.name}» теперь только для БС` : `«${k.name}» теперь обычный конфиг`,
      );
    });
  }

  async function toggleSubs(k: ConfigVaultKeyDto, added: boolean) {
    await runBusy(async () => {
      await setConfigVaultSubscriptions(k.id, added);
      await reload();
      showToast("ok", added ? "Ключ добавлен в подписки" : "Ключ убран из подписок");
    });
  }

  async function checkOne(k: ConfigVaultKeyDto) {
    await runBusy(async () => {
      const r = await checkConfigVaultKey(k.id);
      await reload();
      if (viewKey?.id === k.id) setViewKey(r.key);
      showToast("ok", `Проверка: ${STATUS_LABEL[r.key.last_check_status] ?? r.key.last_check_status}`);
    });
  }

  async function copyUri(uri: string): Promise<boolean> {
    if (!confirmDangerous("Ссылка содержит рабочий ключ доступа. Не передавайте ее посторонним.")) return false;
    try {
      await navigator.clipboard.writeText(uri);
      return true;
    } catch {
      showToast("err", "Не удалось скопировать");
      return false;
    }
  }

  function revealFull() {
    if (!confirmDangerous("Ссылка содержит рабочий ключ доступа. Не показывайте ее посторонним.")) return;
    setViewFullUri(true);
  }

  const stats = data?.stats;

  function renderWhitelistOnlyToggleCard(inputIdPrefix: string) {
    return (
      <WhitelistOnlyToggleCard
        inputIdPrefix={inputIdPrefix}
        value={formWhitelistOnly}
        onChange={setFormWhitelistOnly}
      />
    );
  }

  function renderSubscriptionTargetFields() {
    return (
      <SubscriptionTargetFields
        mode={formSubscriptionMode}
        userIds={formSubscriptionUserIds}
        onModeChange={setFormSubscriptionMode}
        onClearUsers={() => setFormSubscriptionUserIds([])}
        onOpenPicker={() =>
          openSubscriptionUsersPicker("Выбор подписок", "form", formSubscriptionUserIds)
        }
      />
    );
  }

  const statItems = useMemo(() => buildConfigVaultStatItems(stats, setFilter), [stats]);

  return (
    <>
      <div className="vault-page">
        <ConfigVaultHero
          whitelistOnlyCount={stats?.whitelist_only ?? 0}
          whitelistEnabled={data?.whitelist_enabled}
          telegramConfigured={data ? data.telegram_configured : undefined}
          toast={toast}
          onEnableWhitelist={() => setPageTab("purchase")}
        />

        <PanelTabs
          tabs={[
            { id: "keys", label: "Конфиги" },
            { id: "openflux", label: "OpenFlux туннели" },
            { id: "purchase", label: "Продажа и доступ БС" },
            { id: "instruction", label: "Инструкция БС" },
            { id: "history", label: "История покупок БС" },
          ]}
          value={pageTab}
          onChange={(t) => setPageTab(t)}
        />

        {pageTab !== "keys" ? (
          <Suspense fallback={<PageLoadingState />}>
            <WhitelistTabsEmbedded
              embeddedTab={pageTab}
              onToastExternal={showToast}
              onWhitelistEnabledChange={(enabled) =>
                setData((d) => (d ? { ...d, whitelist_enabled: enabled } : d))
              }
            />
          </Suspense>
        ) : (
          <>
        {/* Stat Cards */}
        <VaultStatCards items={statItems} />

        {/* Action Toolbar */}
        <ConfigVaultToolbar
          busy={busy}
          checkRunning={checkRunning}
          botHunterRunning={botHunterRunning}
          geminiSync={geminiSync}
          cascadeStatus={data?.cascade_status}
          onOpenAdd={() => {
            setFormName("");
            setFormUri("");
            setFormActive(true);
            setFormNotify(true);
            setFormWhitelistOnly(false);
            setFormSubscriptionMode("all");
            setFormSubscriptionUserIds([]);
            setAddOpen(true);
          }}
          onOpenLinkImport={openLinkImport}
          onOpenBotHunter={() => setBotHunterOpen(true)}
          onOpenJsonImport={() => {
            setFormName("");
            setFormActive(true);
            setFormNotify(true);
            setFormWhitelistOnly(false);
            setJsonImportOpen(true);
          }}
          onSyncGemini={() =>
            void runBusy(async () => {
              await syncConfigVaultGeminiTagsApi();
              await reload();
            })
          }
          onCheckAll={runBulkVaultCheck}
          onOpenCascade={() => setCascadeOpen(true)}
          onOpenSettings={() => {
            setSettingsForm(data?.settings ?? null);
            setSettingsOpen(true);
          }}
        />

        {/* Search and Filters */}
        <VaultSearchFilterBar
          search={search}
          onSearchChange={setSearch}
          searchPlaceholder="Поиск по названию или части ключа…"
          filter={filter}
          onFilterChange={setFilter}
          filterOptions={[
            { id: "all", label: "Все ключи", count: data?.keys.length },
            { id: "whitelist_only", label: "🛡 Только для БС", count: stats?.whitelist_only },
            { id: "normal", label: "Обычные", count: Math.max(0, (data?.keys.length ?? 0) - (stats?.whitelist_only ?? 0)) },
            { id: "in_subs", label: "В подписках", count: stats?.in_subscriptions },
            { id: "not_in_subs", label: "Не в подписках" },
            { id: "available", label: "Доступные", count: stats?.available },
            { id: "unavailable", label: "Недоступные", count: stats?.unavailable },
            { id: "unstable", label: "Нестабильные", count: stats?.unstable },
            { id: "never", label: "Не проверялись", count: stats?.never },
          ]}
          sortBy={sortBy}
          onSortChange={setSortBy}
          sortOptions={[
            { id: "new", label: "Сначала новые" },
            { id: "old", label: "Сначала старые" },
            { id: "status", label: "По статусу" },
            { id: "last_check", label: "По дате проверки" },
          ]}
          totalCount={keys.length}
          onSelectAll={selectAllVaultKeys}
          allSelected={allVaultSelected}
        />

        {/* Bulk Action Dock */}
        <ConfigVaultBulkActions
          selectedCount={selectedKeyIds.length}
          totalKeysCount={data?.keys?.length ?? 0}
          groupsCount={data?.groups?.length ?? 0}
          busy={busy}
          onClear={clearKeySelection}
          onBulkWhitelistOnly={(wl) => void handleBulkSetWhitelistOnly(wl)}
          onOpenAddToGroup={() => setAddToGroupOpen(true)}
          onOpenGroupMerge={() => {
            setGroupMergeName("");
            setGroupMergeOpen(true);
          }}
          onOpenBulkRename={() => {
            setBulkRemark("");
            setBulkRenameOpen(true);
          }}
          onOpenAssignBulk={() =>
            openSubscriptionUsersPicker(`Назначить подпискам (${selectedKeyIds.length})`, "assign-bulk", [])
          }
          onBulkDelete={() => void handleBulkDelete()}
          onDeleteAll={() => void handleDeleteAllKeys()}
        />

        {/* List Content */}
        {loading ? (
          <PageLoadingState />
        ) : keys.length === 0 ? (
          <ConfigVaultEmptyState
            hasFilter={Boolean(search || filter !== "all")}
            onAdd={() => setAddOpen(true)}
            onLinkImport={openLinkImport}
          />
        ) : (
          <ConfigVaultGroupList
            vaultGroups={vaultGroups}
            ungroupedKeys={ungroupedKeys}
            expandedGroupIds={expandedGroupIds}
            renamingGroupId={renamingGroupId}
            renameDraft={renameDraft}
            renameInputRef={renameInputRef}
            syncingGroupId={syncingGroupId}
            busy={busy}
            selectedKeyIds={selectedKeyIds}
            maskSecret={maskSecret}
            onToggleGroupCollapsed={toggleGroupCollapsed}
            onSetRenameDraft={setRenameDraft}
            onCancelInlineRename={cancelInlineRename}
            onSaveInlineRename={(groupId) => void saveInlineRename(groupId)}
            onSyncGroup={(groupId) => void handleSyncGroup(groupId)}
            onToggleGroupSubs={(group, added) => void handleToggleGroupSubs(group, added)}
            onBulkSetWhitelistOnly={(wl, ids) => void handleBulkSetWhitelistOnly(wl, ids)}
            onStartInlineRename={startInlineRename}
            onOpenGroupEdit={openGroupEdit}
            onDissolveGroup={(group) => void handleDissolveGroup(group)}
            onDeleteGroupWithKeys={(group) => void handleDeleteGroupWithKeys(group)}
            onToggleKeySelect={toggleKeySelected}
            onCopyUri={copyUri}
            onShowToast={showToast}
            onToggleKeyWhitelistOnly={(item) => void toggleWhitelistOnly(item)}
            onCheckOne={(item) => void checkOne(item)}
            onToggleKeySubs={(item, next) => void toggleSubs(item, next)}
            onOpenSubscriptionTargets={(item) => void openSubscriptionTargets(item)}
            onOpenView={(item) => void openView(item)}
            onOpenEdit={(item) => void openEdit(item)}
            onOpenHistory={(item) => void openHistory(item)}
            onDeleteKey={(item) => void handleDelete(item)}
          />
        )}

        <ConfigVaultGroupModals
          busy={busy}
          selectedCount={selectedKeyIds.length}
          groups={data?.groups ?? []}
          bulkRenameOpen={bulkRenameOpen}
          bulkRemark={bulkRemark}
          setBulkRemark={setBulkRemark}
          onCloseBulkRename={() => setBulkRenameOpen(false)}
          onBulkRename={() => void handleBulkRename()}
          {...groupModalProps}
        />

        <ConfigVaultKeyModal
          mode="add"
          open={addOpen}
          busy={busy}
          formName={formName}
          setFormName={setFormName}
          formUri={formUri}
          setFormUri={setFormUri}
          formActive={formActive}
          setFormActive={setFormActive}
          formNotify={formNotify}
          setFormNotify={setFormNotify}
          formNotifyOnExpiry={formNotifyOnExpiry}
          setFormNotifyOnExpiry={setFormNotifyOnExpiry}
          formExpiryNotifyDate={formExpiryNotifyDate}
          setFormExpiryNotifyDate={setFormExpiryNotifyDate}
          renderWhitelistOnlyToggleCard={renderWhitelistOnlyToggleCard}
          renderSubscriptionTargetFields={renderSubscriptionTargetFields}
          onClose={() => setAddOpen(false)}
          onSubmit={() => void handleCreate()}
        />

        <ConfigVaultKeyModal
          mode="edit"
          open={Boolean(editKey)}
          busy={busy}
          formName={formName}
          setFormName={setFormName}
          formUri={formUri}
          setFormUri={setFormUri}
          formActive={formActive}
          setFormActive={setFormActive}
          formNotify={formNotify}
          setFormNotify={setFormNotify}
          formNotifyOnExpiry={formNotifyOnExpiry}
          setFormNotifyOnExpiry={setFormNotifyOnExpiry}
          formExpiryNotifyDate={formExpiryNotifyDate}
          setFormExpiryNotifyDate={setFormExpiryNotifyDate}
          renderWhitelistOnlyToggleCard={renderWhitelistOnlyToggleCard}
          renderSubscriptionTargetFields={renderSubscriptionTargetFields}
          onClose={() => setEditKey(null)}
          onSubmit={() => void handleSaveEdit()}
        />

        {/* Modal: Subscription Targets */}
        <ConfigVaultSubscriptionTargetsModal
          open={subscriptionTargetsOpen}
          assignKey={assignKey}
          busy={busy}
          renderSubscriptionTargetFields={renderSubscriptionTargetFields}
          onClose={() => {
            setSubscriptionTargetsOpen(false);
            setAssignKey(null);
          }}
          onSave={() => void handleSaveSubscriptionTargets()}
        />

        {/* Modal: View Key */}
        <ConfigVaultViewKeyModal
          viewKey={viewKey}
          viewTab={viewTab}
          setViewTab={setViewTab}
          viewFullUri={viewFullUri}
          viewRawUri={viewRawUri}
          viewProfileJson={viewProfileJson}
          viewJsonLoading={viewJsonLoading}
          busy={busy}
          onClose={() => setViewKey(null)}
          onRevealFull={revealFull}
          onCopyUri={copyUri}
          onShowToast={showToast}
          onCheckOne={(k) => void checkOne(k)}
          onToggleSubs={(k, next) => void toggleSubs(k, next)}
          onOpenSubscriptionTargets={(k) => void openSubscriptionTargets(k)}
          onOpenEdit={(k, raw) => void openEdit(k, raw)}
          onDelete={(k) => void handleDelete(k)}
        />

        {/* Modal: Import JSON */}
        <ConfigVaultJsonImportModal
          open={jsonImportOpen}
          formName={formName}
          setFormName={setFormName}
          jsonText={jsonText}
          setJsonText={setJsonText}
          busy={busy}
          renderWhitelistOnlyToggleCard={renderWhitelistOnlyToggleCard}
          onClose={() => setJsonImportOpen(false)}
          onImport={() => void handleJsonImport()}
        />

        {/* Modal: Import List */}
        {/* Modal: Link Import (2-Step Wizard) */}
        <VaultLinkImportModal
          isOpen={linkImportOpen}
          onClose={() => {
            setLinkImportOpen(false);
            resetLinkImport();
          }}
          step={linkImportStep}
          url={linkImportUrl}
          onUrlChange={(url) => {
            setLinkImportUrl(url);
            if (linkImportError) setLinkImportError(null);
          }}
          text={linkImportText}
          onTextChange={(text) => {
            setLinkImportText(text);
            if (linkImportError) setLinkImportError(null);
          }}
          createGroup={linkImportCreateGroup}
          onCreateGroupChange={setLinkImportCreateGroup}
          groupName={linkImportGroupName}
          onGroupNameChange={setLinkImportGroupName}
          notifyOnExpiry={linkImportNotifyOnExpiry}
          onNotifyOnExpiryChange={setLinkImportNotifyOnExpiry}
          expiryNotifyDate={linkImportExpiryNotifyDate}
          onExpiryNotifyDateChange={setLinkImportExpiryNotifyDate}
          whitelistOnly={linkImportWhitelistOnly}
          onWhitelistOnlyChange={setLinkImportWhitelistOnly}
          userInfo={linkImportUserInfo}
          items={linkImportItems}
          selected={linkImportSelected}
          onToggleItem={toggleLinkImportItem}
          onSelectAll={selectAllLinkImport}
          onDeselectAll={() => setLinkImportSelected(new Set())}
          checkResults={linkImportCheckResults}
          checking={linkImportChecking}
          onCheckKazan={handleCheckPreviewKazan}
          onTransferToWhitelist={handleToggleLinkWhitelistOnly}
          onConfirm={handleLinkImportConfirm}
          onSubmitUrl={handleLinkImportPreview}
          error={linkImportError}
          busy={busy}
          onResetToUrl={() => {
            setLinkImportStep("url");
            setLinkImportItems([]);
            setLinkImportSelected(new Set());
            setLinkImportCheckResults({});
            setLinkImportError(null);
          }}
          onUpdateItemName={handleLinkItemNameChange}
        />

        {/* Modal: Auto Check Settings */}
        {settingsOpen && (settingsForm || data?.settings) && (
          <ConfigVaultSettingsModal
            isOpen={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            settings={settingsForm ?? data!.settings}
            autoSpeedStatus={data?.auto_speed_status ?? null}
            panelProbing={panelProbing}
            busy={busy}
            onProbeAutoSpeed={async () => {
              await runBusy(async () => {
                const res = await probeConfigVaultAutoSpeed();
                if (res) setData(res);
                if (res?.started || res?.already_running) {
                  setPanelProbing(true);
                  showToast("ok", res.already_running ? "Замер скорости с РУ-сервера уже выполняется…" : "Замер скорости с РУ-сервера запущен");
                } else {
                  await reload();
                  showToast("ok", "Замер скорости с РУ-сервера завершён");
                }
              });
            }}
            onSave={async (updated) => {
              await runBusy(async () => {
                const { via_config: _via, cascade: _cascade, last_auto_run_at: _last, ...rest } = updated;
                await patchConfigVaultSettings(rest);
                await reload();
                setSettingsOpen(false);
                showToast("ok", "Настройки автопроверки сохранены");
              });
            }}
          />
        )}

        {/* Modal: Smart Auto-Cascade (Refined Minimal Data-Dense) */}
        {cascadeOpen && data?.settings && (
          <ConfigVaultCascadeModal
            isOpen={cascadeOpen}
            onClose={() => setCascadeOpen(false)}
            cascade={data.settings.cascade}
            keys={data.keys ?? []}
            cascadeStatus={data.cascade_status ?? null}
            busy={busy}
            onCascadeSynced={reload}
            onSave={async (cascadePatch, opts) => {
              await runBusy(async () => {
                await patchConfigVaultSettings({ cascade: cascadePatch });
                await reload();
                if (!opts?.keepOpen) {
                  setCascadeOpen(false);
                  showToast("ok", "Настройки каскада сохранены");
                }
              });
            }}
          />
        )}

        {/* Modal: Bot Hunter (Auto-Search TG Bots with Trials) */}
        {botHunterOpen && (
          <BotHunterModal
            isOpen={botHunterOpen}
            onClose={() => setBotHunterOpen(false)}
            onAddedToVault={() => reload()}
          />
        )}



        {/* Modal: Check History */}
        <ConfigVaultCheckHistoryModal
          historyKey={historyKey}
          history={history}
          historyFilter={historyFilter}
          setHistoryFilter={setHistoryFilter}
          onReload={() => void reloadHistory()}
          onClose={() => setHistoryKey(null)}
        />

        <DualListPicker
          open={usersPickerOpen}
          title={usersPickerTitle}
          leftLabel="Доступные подписки"
          rightLabel="Выбрано"
          items={configVaultUserPickerItems}
          selectedIds={formSubscriptionUserIds}
          onClose={() => {
            setUsersPickerOpen(false);
            setUsersPickerPurpose(null);
          }}
          onSave={(ids) => void handleSubscriptionUsersPickerSave(ids)}
        />
          </>
        )}
      </div>
    </>
  );
}
