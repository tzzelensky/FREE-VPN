import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  bulkDeleteInactiveUsers, createUser, deleteUser, loadAutoCommunicationsConfig,
  notifyUserExpired, notifyUserExpiring, patchUser, pushAllUserClients,
  renewUserSubscription, resetUserTraffic, setUserTrafficUsed, userPreview,
  type CreateUserPayload, type DeviceLimitSubscriptionRowDto, type ServerDto, type UserDto,
} from "../api";
import {
  formatNotifyExpiredError, formatNotifyExpiryError, setExpiryDaysBefore,
  userExpiredNotifyEligible, userExpiryBellEligible,
} from "../expiryNotify";
import { ADMIN_MOBILE_SHELL_MEDIA, isAdminMobileShell } from "../adminMobile";
import { usePanelTabParam } from "../lib/panelTabRoute";
import CreateSubscriptionLoader from "../components/CreateSubscriptionLoader";
import PageLoadingState from "../components/PageLoadingState";
import PageSectionHero from "../components/PageSectionHero";
import Spinner from "../components/Spinner";
import UserModal from "../components/UserModal";
import TrafficUsedSlider from "../components/TrafficUsedSlider";
import { UserOnlineBadge } from "../components/UserOnlineBadge";

const WebAppPreviewPanel = lazy(() => import("../components/WebAppPreviewPanel"));
import { usePanelSettings } from "../panelSettingsContext";
import { useAdminI18n } from "../i18n/adminI18n";
import { useModalEscape } from "../hooks/useModalEscape";
import { notifyUsersChanged, USERS_CHANGED_EVENT } from "../usersEvents";
import { readUsersListCache, writeUsersListCache } from "../usersListCache";
import { prefetchUsersInBackground, USERS_CACHE_UPDATED_EVENT } from "../usersPrefetch";
import { ensureOnlineStatsSynced, getOnlineStatsStatus } from "../onlineStatsSync";
import { hideUserId, pruneHiddenUserIds, readHiddenUserIds, unhideUserId } from "../usersHidden";

import {
  DEFAULT_INACTIVE_DELETE_MESSAGE,
  InactiveDeleteModals,
} from "../components/users/InactiveDeleteModals";
import { UsersDesktopTable, UsersMobileList } from "../components/users/UsersDesktopTable";
import {
  PREVIEW_CONCURRENCY,
  PREVIEW_TIMEOUT_MS,
  type SortTri,
  formatUsedGb,
  ruDaysWord,
  trafficPercent,
  sortUsersList,
  formatExpiryDetailText,
  matchesUserSearch,
  IconPencil,
  IconCopy,
  IconTrash,
  IconSync,
  IconBell,
  IconResetTraffic,
  IconEye,
  IconPower,
  IconRenew,
} from "../components/users/usersPageHelpers";

type UserModalState = { kind: "closed" } | { kind: "create" } | { kind: "edit"; userId: number };
const USERS_TABS = ["active", "inactive", "preview"] as const;

export default function UsersPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { tab: activeTab, setTab: setActiveTab } = usePanelTabParam("/users", USERS_TABS);
  const { t, dateLocale } = useAdminI18n();
  const panel = usePanelSettings();
  const manualTrafficAdjust = panel.settings?.security.manualTrafficAdjust === true;
  const webAppPreviewEnabled = panel.settings?.ui.webAppPreviewEnabled !== false;
  const showUserTraffic = panel.settings?.ui.showUserTraffic !== false;
  const showOnlineStatus = panel.settings?.ui.showOnlineStatus !== false;
  const [users, setUsers] = useState<UserDto[]>(() => readUsersListCache()?.users ?? []);
  const [pageLoading, setPageLoading] = useState(() => !(readUsersListCache()?.users?.length));
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [modalFlash, setModalFlash] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [inactiveFlash, setInactiveFlash] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [creatingUser, setCreatingUser] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [previews, setPreviews] = useState<Record<number, { count: number }>>(
    () => readUsersListCache()?.previews ?? {},
  );
  const [modal, setModal] = useState<UserModalState>({ kind: "closed" });
  const [deployedServers, setDeployedServers] = useState<ServerDto[]>(
    () => readUsersListCache()?.deployedServers ?? [],
  );
  const [toggleBusyId, setToggleBusyId] = useState<number | null>(null);
  const [deleteBusyId, setDeleteBusyId] = useState<number | null>(null);
  const [copyBusyId, setCopyBusyId] = useState<number | null>(null);
  const [notifyBusyId, setNotifyBusyId] = useState<number | null>(null);
  const [resetBusyId, setResetBusyId] = useState<number | null>(null);
  const [renewBusyId, setRenewBusyId] = useState<number | null>(null);
  const [trafficAdjustBusyId, setTrafficAdjustBusyId] = useState<number | null>(null);
  const [syncBusy, setSyncBusy] = useState(false);
  const [expandedInfoId, setExpandedInfoId] = useState<number | null>(null);
  const [expirySort, setExpirySort] = useState<SortTri>(0);
  const [trafficSort, setTrafficSort] = useState<SortTri>(0);
  const [onlineSort, setOnlineSort] = useState<SortTri>(0);
  const [expiryTipUserId, setExpiryTipUserId] = useState<number | null>(null);
  const [inactiveDeleteOpen, setInactiveDeleteOpen] = useState(false);
  const [inactiveDeleteBusy, setInactiveDeleteBusy] = useState(false);
  const [inactiveSelectedIds, setInactiveSelectedIds] = useState<number[]>([]);
  const [inactiveDeleteSendMessage, setInactiveDeleteSendMessage] = useState(false);
  const [inactiveDeleteMessage, setInactiveDeleteMessage] = useState(DEFAULT_INACTIVE_DELETE_MESSAGE);
  const [inactiveDeleteWarnOpen, setInactiveDeleteWarnOpen] = useState(false);
  const [inactiveDeletePendingIds, setInactiveDeletePendingIds] = useState<number[]>([]);
  useModalEscape(() => {
    if (inactiveDeleteBusy) return;
    if (inactiveDeleteWarnOpen) {
      setInactiveDeleteWarnOpen(false);
      setInactiveDeletePendingIds([]);
      return;
    }
    if (inactiveDeleteOpen) setInactiveDeleteOpen(false);
  }, (inactiveDeleteOpen || inactiveDeleteWarnOpen) && !inactiveDeleteBusy);
  const [mobileShell, setMobileShell] = useState(() => isAdminMobileShell());
  const [statsRefreshing, setStatsRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [hiddenUserIds, setHiddenUserIds] = useState<number[]>(() => readHiddenUserIds());
  const [showHiddenUsers, setShowHiddenUsers] = useState(false);
  const [notifyHints, setNotifyHints] = useState({ daysBefore: 3, lowGb: 30, expiryOn: true, trafficOn: true });
  const previewAbortRef = useRef<AbortController | null>(null);
  const previewTimerRef = useRef<number | null>(null);
  const statsSyncRunningRef = useRef(false);

  const sortedUsers = useMemo(
    () => sortUsersList(users, { onlineSort, showOnlineStatus, expirySort, trafficSort, showUserTraffic }),
    [users, onlineSort, showOnlineStatus, expirySort, trafficSort, showUserTraffic],
  );

  const inactiveUsers = useMemo(
    () => sortedUsers.filter((u) => u.expiry_time > 0 && u.expiry_time <= Date.now()),
    [sortedUsers],
  );
  const activeUsers = useMemo(
    () => sortedUsers.filter((u) => !(u.expiry_time > 0 && u.expiry_time <= Date.now())),
    [sortedUsers],
  );
  const hiddenUserIdSet = useMemo(() => new Set(hiddenUserIds), [hiddenUserIds]);
  const activeUsersListed = useMemo(
    () => (showHiddenUsers ? activeUsers : activeUsers.filter((u) => !hiddenUserIdSet.has(u.id))),
    [activeUsers, showHiddenUsers, hiddenUserIdSet],
  );
  const inactiveUsersListed = useMemo(
    () => (showHiddenUsers ? inactiveUsers : inactiveUsers.filter((u) => !hiddenUserIdSet.has(u.id))),
    [inactiveUsers, showHiddenUsers, hiddenUserIdSet],
  );
  const visibleUsers = activeTab === "inactive" ? inactiveUsersListed : activeUsersListed;
  const onlineCountInVisible = useMemo(() => visibleUsers.filter((u) => Boolean(u.online)).length, [visibleUsers]);
  const filteredUsers = useMemo(
    () => visibleUsers.filter((u) => (!showOnlineStatus || onlineSort !== 2 || u.online) && matchesUserSearch(u, searchQuery)),
    [visibleUsers, searchQuery, showOnlineStatus, onlineSort],
  );
  const inactiveSelectedUsers = useMemo(
    () => inactiveUsers.filter((u) => inactiveSelectedIds.includes(u.id)),
    [inactiveUsers, inactiveSelectedIds],
  );
  const inactiveMissingTgUsers = useMemo(
    () => inactiveSelectedUsers.filter((u) => !String(u.tg_id ?? "").trim()),
    [inactiveSelectedUsers],
  );

  useEffect(() => {
    void loadAutoCommunicationsConfig()
      .then((cfg) => {
        setExpiryDaysBefore(cfg.expiry.days_before);
        setNotifyHints({
          daysBefore: Math.max(1, Math.floor(Number(cfg.expiry.days_before) || 3)),
          lowGb: Math.max(1, Math.floor(Number(cfg.traffic.low_gb_threshold) || 30)),
          expiryOn: cfg.expiry.enabled === true,
          trafficOn: cfg.traffic.enabled === true,
        });
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const id = Math.floor(Number(searchParams.get("user") || 0));
    if (id <= 0) return;
    if (!users.some((u) => u.id === id)) return;
    setModal((cur) => (cur.kind === "edit" && cur.userId === id ? cur : { kind: "edit", userId: id }));
  }, [searchParams, users]);

  const closeUserModal = useCallback(() => {
    setModal({ kind: "closed" });
    setModalFlash(null);
    if (searchParams.has("user")) {
      const next = new URLSearchParams(searchParams);
      next.delete("user");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const openWebAppPreview = useCallback(
    (u: UserDto) => {
      if (!webAppPreviewEnabled) return;
      const tg = Math.floor(Number(String(u.tg_id || "").trim()));
      if (!Number.isFinite(tg) || tg <= 0) {
        setMsg({ type: "err", text: t("У клиента нет Telegram ID") });
        return;
      }
      setModal({ kind: "closed" });
      navigate(`/users/preview?tgId=${tg}`);
    },
    [navigate, webAppPreviewEnabled],
  );

  useEffect(() => {
    if (webAppPreviewEnabled) return;
    if (activeTab === "preview") setActiveTab("active");
  }, [webAppPreviewEnabled, activeTab, setActiveTab]);

  useEffect(() => {
    if (!showUserTraffic) setTrafficSort(0);
  }, [showUserTraffic]);

  useEffect(() => {
    if (expiryTipUserId == null) return;
    const closeTip = () => setExpiryTipUserId(null);
    const onDocDown = (e: MouseEvent) => {
      const el = document.getElementById(`ud-expiry-host-${expiryTipUserId}`);
      if (el && e.target instanceof Node && el.contains(e.target)) return;
      closeTip();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeTip();
    };
    document.addEventListener("mousedown", onDocDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", closeTip);
    window.addEventListener("scroll", closeTip, true);
    return () => {
      document.removeEventListener("mousedown", onDocDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", closeTip);
      window.removeEventListener("scroll", closeTip, true);
    };
  }, [expiryTipUserId]);

  useEffect(() => {
    setMobileShell(isAdminMobileShell());
    const mq = window.matchMedia(ADMIN_MOBILE_SHELL_MEDIA);
    const onMq = () => setMobileShell(isAdminMobileShell());
    mq.addEventListener("change", onMq);
    return () => mq.removeEventListener("change", onMq);
  }, []);

  const tableLocked =
    refreshing ||
    deleteBusyId !== null ||
    notifyBusyId !== null ||
    resetBusyId !== null ||
    renewBusyId !== null ||
    syncBusy ||
    inactiveDeleteBusy;

  function onHideUserToggle(u: UserDto) {
    if (hiddenUserIdSet.has(u.id)) {
      setHiddenUserIds(unhideUserId(u.id));
    } else {
      setHiddenUserIds(hideUserId(u.id));
    }
  }

  function renderHideUserButton(u: UserDto, className?: string) {
    const isHidden = hiddenUserIdSet.has(u.id);
    return (
      <button
        type="button"
        className={`ud-hide-user-btn ${isHidden && showHiddenUsers ? "ud-hide-user-btn--revealed" : ""} ${className ?? ""}`.trim()}
        title={isHidden ? t("Вернуть в список") : t("Скрыть из списка")}
        aria-label={isHidden ? t("Вернуть в список") : t("Скрыть из списка")}
        onClick={() => onHideUserToggle(u)}
      >
        <IconEye />
      </button>
    );
  }

  const applyUsersSnapshot = useCallback((users: UserDto[], deployedServers: ServerDto[]) => {
    setUsers(users);
    setDeployedServers(deployedServers);
  }, []);

  const commitTrafficUsed = useCallback(
    async (u: UserDto, usedGb: number) => {
      setTrafficAdjustBusyId(u.id);
      setMsg(null);
      try {
        const r = await setUserTrafficUsed(u.id, usedGb);
        setUsers((cur) => {
          const next = cur.map((row) => (row.id === r.user.id ? r.user : row));
          writeUsersListCache({
            users: next,
            previews: readUsersListCache()?.previews ?? {},
            deployedServers: readUsersListCache()?.deployedServers ?? deployedServers,
          });
          return next;
        });
        notifyUsersChanged();
      } catch (err) {
        setMsg({ type: "err", text: String(err) });
        throw err;
      } finally {
        setTrafficAdjustBusyId(null);
      }
    },
    [deployedServers],
  );

  function renderTrafficCell(u: UserDto, opts?: { mobile?: boolean }) {
    const pct = trafficPercent(u);
    if (manualTrafficAdjust && u.total_gb > 0) {
      return (
        <TrafficUsedSlider
          user={u}
          className={opts?.mobile ? "users-mobile-traffic-slider" : undefined}
          disabled={trafficAdjustBusyId === u.id || tableLocked}
          onCommit={(gb) => commitTrafficUsed(u, gb)}
        />
      );
    }
    return (
      <>
        <div className={opts?.mobile ? "users-mobile-traffic-value" : "ud-traffic-used"}>{formatUsedGb(u)}</div>
        <div
          className={`ud-traffic-bar-wrap${opts?.mobile ? " users-mobile-traffic-bar" : ""}`}
          title={u.total_gb > 0 ? t("Лимит {gb} GB", { gb: u.total_gb }) : t("Без лимита")}
        >
          <div className="ud-traffic-bar-fill" style={{ width: `${u.total_gb > 0 ? pct : 0}%` }} />
        </div>
        <div className="ud-traffic-cap muted">{u.total_gb > 0 ? `${u.total_gb} GB` : "∞"}</div>
      </>
    );
  }

  const loadUsersSnapshot = useCallback(async () => {
    const data = await prefetchUsersInBackground({ force: true });
    applyUsersSnapshot(data.users, data.deployedServers);
    return { users: data.users, deployedServers: data.deployedServers };
  }, [applyUsersSnapshot]);

  const loadPreviewCounts = useCallback(async (nextUsers: UserDto[], nextDeployedServers: ServerDto[]) => {
    previewAbortRef.current?.abort();
    const ac = new AbortController();
    previewAbortRef.current = ac;
    const prev = readUsersListCache()?.previews ?? {};
    const pv: Record<number, { count: number }> = { ...prev };
    const queue = [...nextUsers];

    async function fetchCount(id: number): Promise<number> {
      if (ac.signal.aborted) return pv[id]?.count ?? 0;
      try {
        const p = await Promise.race([
          userPreview(id),
          new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("timeout")), PREVIEW_TIMEOUT_MS)),
        ]);
        return p.count;
      } catch {
        return pv[id]?.count ?? 0;
      }
    }

    async function worker() {
      while (queue.length > 0 && !ac.signal.aborted) {
        const u = queue.shift();
        if (!u) break;
        const count = await fetchCount(u.id);
        if (ac.signal.aborted) return;
        pv[u.id] = { count };
        setPreviews((cur) => ({ ...cur, [u.id]: { count } }));
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(PREVIEW_CONCURRENCY, Math.max(1, nextUsers.length)) }, () => worker()),
    );
    if (ac.signal.aborted) return;
    const latestCache = readUsersListCache();
    writeUsersListCache({
      users: latestCache?.users ?? nextUsers,
      previews: pv,
      deployedServers: latestCache?.deployedServers ?? nextDeployedServers,
    });
  }, []);

  const schedulePreviewCounts = useCallback(
    (nextUsers: UserDto[], nextDeployedServers: ServerDto[]) => {
      if (previewTimerRef.current != null) window.clearTimeout(previewTimerRef.current);
      previewTimerRef.current = window.setTimeout(() => {
        previewTimerRef.current = null;
        void loadPreviewCounts(nextUsers, nextDeployedServers);
      }, 800);
    },
    [loadPreviewCounts],
  );

  const runBackgroundStatsSync = useCallback(async () => {
    if (statsSyncRunningRef.current) return;
    statsSyncRunningRef.current = true;
    setStatsRefreshing(true);
    try {
      const synced = await ensureOnlineStatsSynced({ force: true });
      applyUsersSnapshot(synced.users, synced.deployedServers);
      schedulePreviewCounts(synced.users, synced.deployedServers);
    } catch {
      /* список уже показан */
    } finally {
      statsSyncRunningRef.current = false;
      setStatsRefreshing(false);
    }
  }, [applyUsersSnapshot, schedulePreviewCounts]);

  const refresh = useCallback(
    async (opts?: { silent?: boolean; skipSync?: boolean }) => {
      if (!opts?.silent) setRefreshing(true);
      try {
        const snapshot = await loadUsersSnapshot();
        schedulePreviewCounts(snapshot.users, snapshot.deployedServers);
        if (!opts?.skipSync) {
          void runBackgroundStatsSync();
        }
      } catch (e) {
        if (!opts?.silent) setMsg({ type: "err", text: String(e) });
        throw e;
      } finally {
        if (!opts?.silent) setRefreshing(false);
      }
    },
    [loadUsersSnapshot, runBackgroundStatsSync, schedulePreviewCounts],
  );

  useEffect(() => {
    const cached = readUsersListCache();
    if (cached?.users?.length) {
      applyUsersSnapshot(cached.users, cached.deployedServers);
      if (Object.keys(cached.previews).length > 0) setPreviews(cached.previews);
    }

    void (async () => {
      try {
        const data = await prefetchUsersInBackground({ force: !cached?.users?.length });
        applyUsersSnapshot(data.users, data.deployedServers);
        schedulePreviewCounts(data.users, data.deployedServers);
        if (getOnlineStatsStatus() !== "ready") {
          void runBackgroundStatsSync();
        }
      } catch (e) {
        setMsg({ type: "err", text: String(e) });
      } finally {
        setPageLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- начальная загрузка один раз
  }, []);

  useEffect(() => {
    const onCache = (e: Event) => {
      const detail = (e as CustomEvent<{ users: UserDto[]; deployedServers: ServerDto[]; previews: Record<number, { count: number }> }>).detail;
      if (!detail?.users) return;
      applyUsersSnapshot(detail.users, detail.deployedServers);
      if (Object.keys(detail.previews ?? {}).length > 0) setPreviews(detail.previews);
    };
    window.addEventListener(USERS_CACHE_UPDATED_EVENT, onCache);
    return () => window.removeEventListener(USERS_CACHE_UPDATED_EVENT, onCache);
  }, [applyUsersSnapshot]);

  useEffect(() => {
    const onUsersChanged = () => {
      void refresh({ silent: true, skipSync: true }).catch((e) => setMsg({ type: "err", text: String(e) }));
    };
    window.addEventListener(USERS_CHANGED_EVENT, onUsersChanged);
    return () => window.removeEventListener(USERS_CHANGED_EVENT, onUsersChanged);
  }, [refresh]);

  useEffect(() => {
    if (users.length === 0) return;
    setHiddenUserIds((cur) => {
      const pruned = pruneHiddenUserIds(users.map((u) => u.id));
      if (pruned.length === cur.length && pruned.every((id, i) => id === cur[i])) return cur;
      return pruned;
    });
  }, [users]);

  useEffect(() => {
    if (hiddenUserIds.length === 0) setShowHiddenUsers(false);
  }, [hiddenUserIds.length]);

  useEffect(() => {
    setInactiveSelectedIds((cur) => cur.filter((id) => inactiveUsers.some((u) => u.id === id)));
  }, [inactiveUsers]);

  useEffect(() => {
    if (!inactiveDeleteOpen) return;
    setInactiveSelectedIds(inactiveUsers.map((u) => u.id));
    // Только при открытии модалки — silent refresh не должен снова выделить всех.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional
  }, [inactiveDeleteOpen]);

  async function onSubmitEdit(id: number, payload: CreateUserPayload) {
    try {
      const { user } = await patchUser(id, payload);
      setUsers((prev) => {
        const next = prev.map((u) => (u.id === user.id ? user : u));
        writeUsersListCache({ users: next, previews, deployedServers });
        return next;
      });
      setMsg({ type: "ok", text: t("Сохранено: «{name}».", { name: user.name }) });
      setModalFlash(null);
    } catch (e) {
      setModalFlash({ type: "err", text: String(e) });
      throw e;
    }
  }

  function onCreateUser(payload: CreateUserPayload) {
    setMsg(null);
    setCreatingUser(true);
    void (async () => {
      try {
        const { user } = await createUser(payload);
        await prefetchUsersInBackground({ force: true });
        notifyUsersChanged();
        setMsg({ type: "ok", text: t("Создан клиент «{name}». Подписка: {url}", { name: user.name, url: user.subscription_url }) });
      } catch (e) {
        setMsg({ type: "err", text: String(e) });
      } finally {
        setCreatingUser(false);
      }
    })();
  }

  async function onPushAll() {
    setSyncBusy(true);
    setMsg(null);
    try {
      await pushAllUserClients();
      setMsg({ type: "ok", text: t("Клиенты отправлены на серверы (синхронизация).") });
      await refresh();
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setSyncBusy(false);
    }
  }

  async function performDeleteInactiveSelected(ids: number[]) {
    const selected = inactiveUsers.filter((u) => ids.includes(u.id));
    if (selected.length === 0) {
      setInactiveFlash({ type: "err", text: t("Выберите хотя бы одну неактивную подписку.") });
      return;
    }

    const rollbackUsers = users;
    const rollbackPreviews = previews;
    const selectedSet = new Set(selected.map((u) => u.id));
    setUsers((cur) => cur.filter((u) => !selectedSet.has(u.id)));
    setPreviews((cur) => {
      const next = { ...cur };
      for (const id of selectedSet) delete next[id];
      return next;
    });
    writeUsersListCache({
      users: rollbackUsers.filter((u) => !selectedSet.has(u.id)),
      previews: Object.fromEntries(Object.entries(rollbackPreviews).filter(([k]) => !selectedSet.has(Number(k)))),
      deployedServers,
    });
    setInactiveDeleteOpen(false);
    setInactiveDeleteWarnOpen(false);
    setInactiveDeletePendingIds([]);
    setInactiveDeleteSendMessage(false);
    setInactiveDeleteMessage(DEFAULT_INACTIVE_DELETE_MESSAGE);
    setInactiveSelectedIds([]);
    setInactiveFlash(null);
    setInactiveDeleteBusy(true);
    setMsg({ type: "ok", text: t("Удаляем {count} неактивных подписок…", { count: selected.length }) });
    try {
      const result = await bulkDeleteInactiveUsers({
        user_ids: selected.map((u) => u.id),
        send_message: inactiveDeleteSendMessage,
        message: inactiveDeleteSendMessage ? inactiveDeleteMessage.trim() : "",
      });
      await refresh();

      const parts = [t("Удалено {deleted} из {attempted} истёкших подписок.", { deleted: result.deleted, attempted: result.attempted })];
      if (inactiveDeleteSendMessage) {
        parts.push(t("Сообщение отправлено: {count}.", { count: result.notified }));
        if (result.notify_failures.length > 0) {
          parts.push(t("Не удалось отправить: {names}.", { names: result.notify_failures.map((x) => x.user_name).join(", ") }));
        }
      }
      if (result.delete_failures.length > 0) {
        parts.push(t("Не удалены: {names}.", { names: result.delete_failures.map((x) => x.user_name).join(", ") }));
      }
      setMsg({ type: result.delete_failures.length > 0 ? "err" : "ok", text: parts.join(" ") });
    } catch (e) {
      setUsers(rollbackUsers);
      setPreviews(rollbackPreviews);
      writeUsersListCache({
        users: rollbackUsers,
        previews: rollbackPreviews,
        deployedServers,
      });
      await refresh().catch(() => undefined);
      setMsg({ type: "err", text: String(e) });
    } finally {
      setInactiveDeleteBusy(false);
    }
  }

  async function onDeleteInactiveSelected() {
    if (inactiveSelectedUsers.length === 0) {
      setInactiveFlash({ type: "err", text: t("Выберите хотя бы одну неактивную подписку.") });
      return;
    }
    if (inactiveDeleteSendMessage && !inactiveDeleteMessage.trim()) {
      setInactiveFlash({ type: "err", text: t("Введите текст сообщения перед удалением.") });
      return;
    }
    if (inactiveDeleteSendMessage && inactiveMissingTgUsers.length > 0) {
      setInactiveDeletePendingIds(inactiveSelectedUsers.map((u) => u.id));
      setInactiveDeleteWarnOpen(true);
      return;
    }
    await performDeleteInactiveSelected(inactiveSelectedUsers.map((u) => u.id));
  }

  function expiryTooltipStyle(userId: number): CSSProperties {
    if (typeof window === "undefined" || typeof document === "undefined") {
      return { position: "fixed", top: 72, left: 12 };
    }
    const host = document.getElementById(`ud-expiry-host-${userId}`);
    if (!host) return { position: "fixed", top: 72, left: 12 };
    const rect = host.getBoundingClientRect();
    const maxWidth = Math.min(320, window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - maxWidth - 12));
    const top = Math.max(12, Math.min(rect.bottom + 8, window.innerHeight - 140));
    return {
      position: "fixed",
      left,
      top,
      maxWidth,
      zIndex: 9999,
    };
  }

  function renderExpiryControl(u: UserDto, ex: { text: string; variant: "ok" | "bad" | "muted" }, className?: string) {
    return (
      <div className={`ud-expiry-wrap ${className ?? ""}`.trim()} id={`ud-expiry-host-${u.id}`}>
        <button
          type="button"
          className={`ud-pill ud-pill-expiry ud-expiry-${ex.variant} ud-expiry-pill-btn`}
          title={t("Нажмите, чтобы показать дату и время окончания")}
          aria-expanded={expiryTipUserId === u.id}
          onClick={(e) => {
            e.stopPropagation();
            setExpiryTipUserId((id) => (id === u.id ? null : u.id));
          }}
        >
          {ex.text}
        </button>
        {expiryTipUserId === u.id ? (
          <div className="ud-expiry-tooltip" role="tooltip" style={expiryTooltipStyle(u.id)}>
            {formatExpiryDetailText(u)}
          </div>
        ) : null}
      </div>
    );
  }

  function toggleUser(u: UserDto) {
    void (async () => {
      setToggleBusyId(u.id);
      setMsg(null);
      try {
        await patchUser(u.id, { enable: !u.enable });
        await refresh();
      } catch (err) {
        setMsg({ type: "err", text: String(err) });
      } finally {
        setToggleBusyId(null);
      }
    })();
  }

  async function onRenewInactive(u: UserDto) {
    const trafficNote =
      u.total_gb > 0
        ? t("Использованный трафик будет обнулён по лимиту тарифа.")
        : t("Трафик безлимитный — сброс не нужен.");
    if (
      !confirm(
        `${t("Продлить «{name}» на 30 дней?", { name: u.name })}\n\n${t("Новый срок от сегодня.")}\n${trafficNote}\n${t("Клиенту уйдёт сообщение в Telegram.")}`,
      )
    ) {
      return;
    }
    setRenewBusyId(u.id);
    setMsg(null);
    const startedAt = Date.now();
    try {
      const r = await renewUserSubscription(u.id);
      // Даём доиграть заливку строки, пока пользователь ещё в «Неактивных».
      const minMs = 1200;
      const left = minMs - (Date.now() - startedAt);
      if (left > 0) await new Promise((resolve) => window.setTimeout(resolve, left));
      await refresh();
      const until = r.user.expiry_time
        ? new Date(r.user.expiry_time).toLocaleDateString(dateLocale, {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
          })
        : "—";
      const tgNote = r.telegram_notified
        ? ` ${t("Клиенту отправлено уведомление.")}`
        : r.telegram_error
          ? ` Telegram: ${r.telegram_error}`
          : String(u.tg_id || "").trim()
            ? ""
            : ` ${t("Telegram не указан — сообщение не отправлено.")}`;
      setMsg({
        type: "ok",
        text: `${r.traffic_reset ? t("«{name}» продлена до {until}, трафик обнулён.", { name: u.name, until }) : t("«{name}» продлена до {until}.", { name: u.name, until })}${tgNote}`,
      });
    } catch (err) {
      setMsg({ type: "err", text: String(err) });
    } finally {
      setRenewBusyId(null);
    }
  }

  function renderRenewInactiveButton(u: UserDto) {
    if (activeTab !== "inactive") return null;
    return (
      <button
        type="button"
        className={`ud-tool ud-tool-success${renewBusyId === u.id ? " is-busy" : ""}`}
        title={t("Продлить на 30 дней и уведомить клиента")}
        aria-label={t("Продлить")}
        disabled={renewBusyId === u.id || tableLocked}
        onClick={() => void onRenewInactive(u)}
      >
        {renewBusyId === u.id ? <Spinner /> : <IconRenew />}
      </button>
    );
  }

  function renderUserToolbar(u: UserDto, opts?: { mobile?: boolean }) {
    const mobile = opts?.mobile === true;
    return (
      <div className="ud-toolbar" role="group" aria-label={t("Действия по клиенту")}>
        {renderRenewInactiveButton(u)}
        <button
          type="button"
          className="ud-tool"
          title={t("Изменить")}
          aria-label={t("Изменить")}
          disabled={tableLocked}
          onClick={() => setModal({ kind: "edit", userId: u.id })}
        >
          <IconPencil />
        </button>
        {webAppPreviewEnabled ? (
          <button
            type="button"
            className="ud-tool"
            title={t("Превью WebApp")}
            aria-label={t("Превью WebApp")}
            disabled={!String(u.tg_id || "").trim()}
            onClick={() => openWebAppPreview(u)}
          >
            <IconEye />
          </button>
        ) : null}
        {mobile ? (
          <button
            type="button"
            className={`ud-tool ${u.enable ? "ud-tool-success" : "ud-tool-danger"}`}
            title={u.enable ? t("Выключить") : t("Включить")}
            aria-label={u.enable ? t("Выключить") : t("Включить")}
            disabled={toggleBusyId === u.id || tableLocked}
            onClick={() => toggleUser(u)}
          >
            {toggleBusyId === u.id ? <Spinner /> : <IconPower />}
          </button>
        ) : null}
        <button
          type="button"
          className="ud-tool"
          title={t("Отправить список UUID клиентов на все развёрнутые серверы")}
          aria-label={t("Отправить UUID на серверы")}
          disabled={syncBusy}
          onClick={() => void onPushAll()}
        >
          <IconSync />
        </button>
        <button
          type="button"
          className="ud-tool"
          title={t("Обнулить трафик")}
          aria-label={t("Обнулить трафик")}
          disabled={resetBusyId === u.id || tableLocked}
          onClick={() => {
            if (!confirm(t("Обнулить трафик у «{name}»?", { name: u.name }))) return;
            void (async () => {
              setResetBusyId(u.id);
              setMsg(null);
              try {
                await resetUserTraffic(u.id);
                setMsg({ type: "ok", text: t("Трафик «{name}» обнулён.", { name: u.name }) });
                await refresh();
              } catch (err) {
                setMsg({ type: "err", text: String(err) });
              } finally {
                setResetBusyId(null);
              }
            })();
          }}
        >
          {resetBusyId === u.id ? <Spinner /> : <IconResetTraffic />}
        </button>
        <button
          type="button"
          className="ud-tool"
          title={t("Копировать URL подписки")}
          aria-label={t("Копировать URL подписки")}
          disabled={copyBusyId === u.id}
          onClick={() => {
            setCopyBusyId(u.id);
            void navigator.clipboard.writeText(u.subscription_url).finally(() => {
              window.setTimeout(() => setCopyBusyId((id) => (id === u.id ? null : id)), 500);
            });
          }}
        >
          <IconCopy />
        </button>
        {userExpiryBellEligible(u) ? (
          <button
            type="button"
            className={`ud-tool${userExpiredNotifyEligible(u) ? " ud-tool-warn" : ""}`}
            title={
              userExpiredNotifyEligible(u)
                ? t("Подписка истекла — отправить в Telegram")
                : t("Напоминание в Telegram (истекает ≤ 3 суток)")
            }
            aria-label={
              userExpiredNotifyEligible(u) ? t("Уведомить об истечении подписки") : t("Напоминание в Telegram")
            }
            disabled={notifyBusyId === u.id || tableLocked}
            onClick={() => {
              void (async () => {
                setNotifyBusyId(u.id);
                setMsg(null);
                const expired = userExpiredNotifyEligible(u);
                try {
                  if (expired) {
                    await notifyUserExpired(u.id);
                    setMsg({ type: "ok", text: t("Telegram: подписка «{name}» истекла.", { name: u.name }) });
                  } else {
                    await notifyUserExpiring(u.id);
                    setMsg({ type: "ok", text: t("Telegram: напоминание «{name}».", { name: u.name }) });
                  }
                } catch (err) {
                  setMsg({
                    type: "err",
                    text: expired ? formatNotifyExpiredError(String(err)) : formatNotifyExpiryError(String(err)),
                  });
                } finally {
                  setNotifyBusyId(null);
                }
              })();
            }}
          >
            {notifyBusyId === u.id ? <Spinner /> : <IconBell />}
          </button>
        ) : null}
        <button
          type="button"
          className="ud-tool ud-tool-danger"
          title={t("Удалить клиента")}
          aria-label={t("Удалить")}
          disabled={tableLocked || deleteBusyId === u.id}
          onClick={async () => {
            if (!confirm(t("Удалить «{name}»?", { name: u.name }))) return;
            setDeleteBusyId(u.id);
            setMsg(null);
            try {
              await deleteUser(u.id);
              await refresh();
            } catch (err) {
              setMsg({ type: "err", text: String(err) });
            } finally {
              setDeleteBusyId(null);
            }
          }}
        >
          {deleteBusyId === u.id ? <Spinner /> : <IconTrash />}
        </button>
      </div>
    );
  }

  const onUserDevicesChanged = useCallback((userId: number, row: DeviceLimitSubscriptionRowDto) => {
    setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, devices_registered: row.devices_used, device_limit_total: row.device_limit ?? u.device_limit_total } : u)));
  }, []);

  function renderUserOnlineStatus(u: UserDto) {
    return <UserOnlineBadge user={u} deployedServers={deployedServers} />;
  }

  return (
    <>
      <PageSectionHero
        title="Пользователи"
        helpCards={[
          {
            kicker: "Раздел",
            title: "Клиенты и подписки",
            text: "Список VPN-клиентов: трафик, срок, онлайн и быстрые действия — без открытия карточки.",
          },
          {
            kicker: "Срок",
            title: notifyHints.expiryOn
              ? t("Пуш за {days} {unit}", { days: notifyHints.daysBefore, unit: ruDaysWord(notifyHints.daysBefore) })
              : "Автопуш выключен",
            text: notifyHints.expiryOn
              ? t("Telegram-напоминание уходит, когда до окончания осталось ≤ {days} дн. Нужен Chat ID.", {
                  days: notifyHints.daysBefore,
                })
              : "Напоминания о сроке сейчас отключены в автокоммуникациях.",
          },
          {
            kicker: "Трафик",
            title: notifyHints.trafficOn ? t("Пуш при ≤ {gb} ГБ", { gb: notifyHints.lowGb }) : "Автопуш выключен",
            text: notifyHints.trafficOn
              ? t("Сначала предупреждение, когда осталось ≤ {gb} ГБ, затем ещё одно при полном исчерпании. Нужен Chat ID.", {
                  gb: notifyHints.lowGb,
                })
              : "Напоминания о трафике сейчас отключены в автокоммуникациях.",
          },
        ]}
        actions={
          <button
            type="button"
            className="primary"
            disabled={refreshing}
            onClick={() => setModal({ kind: "create" })}
          >
            {t("Новый клиент")}
          </button>
        }
      >
        {creatingUser ? <CreateSubscriptionLoader /> : null}
        {msg && !creatingUser && modal.kind === "closed" && !inactiveDeleteOpen ? (
          <div className={`flash ${msg.type === "ok" ? "ok" : "err"}`}>{msg.text}</div>
        ) : null}
      </PageSectionHero>

      <UserModal
        open={modal.kind !== "closed"}
        mode={modal.kind === "edit" ? "edit" : "create"}
        user={modal.kind === "edit" ? users.find((u) => u.id === modal.userId) ?? null : null}
        deployedServers={deployedServers}
        onClose={closeUserModal}
        onOpenWebAppPreview={webAppPreviewEnabled ? openWebAppPreview : undefined}
        flash={modalFlash}
        onCreate={async (p) => {
          await onCreateUser(p);
        }}
        onUpdate={onSubmitEdit}
      />

      <InactiveDeleteModals
        inactiveDeleteOpen={inactiveDeleteOpen}
        inactiveDeleteWarnOpen={inactiveDeleteWarnOpen}
        inactiveDeleteBusy={inactiveDeleteBusy}
        inactiveFlash={inactiveFlash}
        inactiveUsers={inactiveUsers}
        inactiveSelectedIds={inactiveSelectedIds}
        setInactiveSelectedIds={setInactiveSelectedIds}
        inactiveDeleteSendMessage={inactiveDeleteSendMessage}
        setInactiveDeleteSendMessage={setInactiveDeleteSendMessage}
        inactiveDeleteMessage={inactiveDeleteMessage}
        setInactiveDeleteMessage={setInactiveDeleteMessage}
        inactiveMissingTgUsers={inactiveMissingTgUsers}
        inactiveDeletePendingIds={inactiveDeletePendingIds}
        onCloseDeleteModal={() => setInactiveDeleteOpen(false)}
        onDeleteInactiveSelected={() => void onDeleteInactiveSelected()}
        onCloseWarnModal={() => {
          setInactiveDeleteWarnOpen(false);
          setInactiveDeletePendingIds([]);
        }}
        onConfirmWarnDelete={(ids) => void performDeleteInactiveSelected(ids)}
      />

      <section className="panel users-dash-panel">
        <div className="users-dash-top">
          <h1 className="users-dash-title">{t("Список")}</h1>
          <div className="users-dash-actions">
            <div className="users-dash-refresh-col">
              {hiddenUserIds.length > 0 ? (
                <button
                  type="button"
                  className={`ud-show-hidden-btn ${showHiddenUsers ? "active" : ""}`}
                  title={showHiddenUsers ? t("Снова скрыть") : t("Показать скрытых ({count})", { count: hiddenUserIds.length })}
                  aria-label={showHiddenUsers ? t("Снова скрыть") : t("Показать скрытых пользователей")}
                  aria-pressed={showHiddenUsers}
                  onClick={() => setShowHiddenUsers((v) => !v)}
                >
                  <IconEye />
                  <span className="ud-show-hidden-btn__count">{hiddenUserIds.length}</span>
                </button>
              ) : null}
              <button
                type="button"
                className="ghost ud-sync-all"
                disabled={refreshing}
                onClick={() => void refresh().catch(() => undefined)}
                title={t("Обновить список и статистику трафика/онлайн с узлов")}
              >
                {refreshing ? (
                  <>
                    <Spinner /> {t("Обновление…")}
                  </>
                ) : (
                  t("Обновить")
                )}
              </button>
            </div>
            {refreshing ? (
              <span className="section-loading" title={t("Обновление…")}>
                <Spinner /> {t("Обновление…")}
              </span>
            ) : null}
            {!refreshing && statsRefreshing ? (
              <span className="section-loading" title={t("Фоновое обновление данных")}>
                <Spinner /> {t("Обновление данных…")}
              </span>
            ) : null}
          </div>
        </div>
        <div className="users-dash-filters">
          <div className="users-tabs" role="tablist" aria-label={t("Фильтр подписок")}>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "active"}
              className={`users-tab-button ${activeTab === "active" ? "active" : ""}`}
              onClick={() => setActiveTab("active")}
            >
              {t("Активные")}
              <span className="users-tab-count">{activeUsersListed.length}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "inactive"}
              className={`users-tab-button ${activeTab === "inactive" ? "active" : ""}`}
              onClick={() => setActiveTab("inactive")}
            >
              {t("Неактивные")}
              <span className="users-tab-count">{inactiveUsersListed.length}</span>
            </button>
            {webAppPreviewEnabled ? (
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === "preview"}
                className={`users-tab-button ${activeTab === "preview" ? "active" : ""}`}
                onClick={() => setActiveTab("preview")}
              >
                {t("Превью WebApp")}
              </button>
            ) : null}
          </div>
          <div className="users-dash-filters-right">
            {activeTab === "inactive" ? (
              <button
                type="button"
                className="users-inline-danger"
                disabled={inactiveUsersListed.length === 0 || tableLocked}
                onClick={() => {
                  setInactiveFlash(null);
                  if (!inactiveDeleteMessage.trim()) {
                    setInactiveDeleteMessage(DEFAULT_INACTIVE_DELETE_MESSAGE);
                  }
                  setInactiveDeleteOpen(true);
                }}
              >
                {t("Удалить неактивные")}
              </button>
            ) : null}
            {activeTab !== "preview" ? (
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("Поиск по названию или TG ID")}
              className="users-search-input"
              autoComplete="off"
            />
            ) : null}
          </div>
        </div>
        {activeTab === "preview" && webAppPreviewEnabled ? (
          <Suspense fallback={<PageLoadingState />}>
            <WebAppPreviewPanel />
          </Suspense>
        ) : pageLoading && users.length === 0 ? (
          <PageLoadingState />
        ) : filteredUsers.length === 0 ? (
          <p className="sub" style={{ marginBottom: 0 }}>
            {showOnlineStatus && onlineSort === 2 ? (
              <>
                {t("Сейчас никто не онлайн.")}{" "}
                <button type="button" className="btn-link" onClick={() => setOnlineSort(0)}>{t("Показать всех")}</button>
              </>
            ) : searchQuery.trim()
              ? t("Ничего не найдено.")
              : activeTab === "inactive"
                ? t("Нет истёкших подписок.")
                : t("Пока нет активных подписок — нажмите «Новый клиент» или «+» в шапке панели.")}
          </p>
        ) : mobileShell ? (
          <UsersMobileList
            filteredUsers={filteredUsers}
            renewBusyId={renewBusyId}
            hiddenUserIdSet={hiddenUserIdSet}
            showHiddenUsers={showHiddenUsers}
            showOnlineStatus={showOnlineStatus}
            showUserTraffic={showUserTraffic}
            onlineSort={onlineSort}
            setOnlineSort={setOnlineSort}
            onlineCountInVisible={onlineCountInVisible}
            trafficSort={trafficSort}
            setTrafficSort={setTrafficSort}
            expirySort={expirySort}
            setExpirySort={setExpirySort}
            renderHideUserButton={renderHideUserButton}
            renderExpiryControl={renderExpiryControl}
            renderUserOnlineStatus={renderUserOnlineStatus}
            renderTrafficCell={renderTrafficCell}
            renderUserToolbar={renderUserToolbar}
            onUserDevicesChanged={onUserDevicesChanged}
          />
        ) : (
          <UsersDesktopTable
            filteredUsers={filteredUsers}
            showOnlineStatus={showOnlineStatus}
            showUserTraffic={showUserTraffic}
            onlineSort={onlineSort}
            setOnlineSort={setOnlineSort}
            onlineCountInVisible={onlineCountInVisible}
            trafficSort={trafficSort}
            setTrafficSort={setTrafficSort}
            expirySort={expirySort}
            setExpirySort={setExpirySort}
            renewBusyId={renewBusyId}
            hiddenUserIdSet={hiddenUserIdSet}
            showHiddenUsers={showHiddenUsers}
            expandedInfoId={expandedInfoId}
            setExpandedInfoId={setExpandedInfoId}
            tableLocked={tableLocked}
            webAppPreviewEnabled={webAppPreviewEnabled}
            syncBusy={syncBusy}
            resetBusyId={resetBusyId}
            setResetBusyId={setResetBusyId}
            copyBusyId={copyBusyId}
            setCopyBusyId={setCopyBusyId}
            notifyBusyId={notifyBusyId}
            setNotifyBusyId={setNotifyBusyId}
            deleteBusyId={deleteBusyId}
            setDeleteBusyId={setDeleteBusyId}
            toggleBusyId={toggleBusyId}
            setToggleBusyId={setToggleBusyId}
            previews={previews}
            deployedServers={deployedServers}
            setMsg={setMsg}
            refresh={refresh}
            onEditUser={(userId) => setModal({ kind: "edit", userId })}
            openWebAppPreview={openWebAppPreview}
            onPushAll={onPushAll}
            renderRenewInactiveButton={renderRenewInactiveButton}
            renderUserOnlineStatus={renderUserOnlineStatus}
            renderTrafficCell={renderTrafficCell}
            renderExpiryControl={renderExpiryControl}
            renderHideUserButton={renderHideUserButton}
            onUserDevicesChanged={onUserDevicesChanged}
          />
        )}
      </section>
    </>
  );
}
