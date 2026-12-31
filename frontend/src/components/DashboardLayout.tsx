import { ReactNode, Suspense, useCallback, useEffect, useRef, useState, type SVGProps } from "react";
import { NavLink, Outlet, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { PanelErrorBoundary } from "./PanelErrorBoundary";
import MinimalCircularLoader from "./MinimalCircularLoader";
import { prefetchAdminRouteChunk } from "../adminRouteModules";
import { createUser, listServers, loadSupportAppealsBadge, logout, renewUserSubscription, type CreateUserPayload, type ServerDto, type UserDto } from "../api";
import { ADMIN_MOBILE_SHELL_MEDIA, isAdminMobileShell, isAdminMobileScrollArea } from "../adminMobile";
import {
  IconAppeals,
  IconConfigVault,
  IconDevice,
  IconGame,
  IconHome,
  IconComms,
  IconLogs,
  IconPromo,
  IconReferral,
  IconServers,
  IconShop,
  IconStatistics,
  IconUsers,
} from "../adminNavIcons";
import {
  calendarDaysUntilExpiry,
  computeDashboardStats,
  isExpirySoon,
  isTrafficSoon,
  remainingTrafficGb,
  type DashboardStats,
} from "../dashboardStats";
import { ADMIN_HOME_PATH } from "../homeSearchIndex";
import { findSettingById, SETTINGS_SEARCH_PARAM } from "../panelSettingsSearchCatalog";
import { clearUsersListCache, readUsersListCache } from "../usersListCache";
import { invalidateCache } from "../lib/apiCache";
import { notifyUsersChanged } from "../usersEvents";
import { prefetchUsersInBackground, USERS_CACHE_UPDATED_EVENT } from "../usersPrefetch";
import {
  ensureOnlineStatsSynced,
  getOnlineStatsStatus,
  clearOnlineStatsSession,
  ONLINE_STATS_EVENT,
  type OnlineStatsEventDetail,
} from "../onlineStatsSync";
import { useAnimatedNumber } from "../hooks/useAnimatedNumber";
import AdminThemeToggle from "./AdminThemeToggle";
import AdminSettingsButton from "./AdminSettingsButton";
import HeaderSearch from "./HeaderSearch";
import PanelSettingsModal from "./PanelSettingsModal";
import UserModal from "./UserModal";
import RestorePanelModal from "./RestorePanelModal";
import { useAutoLogout } from "../useAutoLogout";
import AdminPageFooter from "./AdminPageFooter";
import CreateSubscriptionLoader from "./CreateSubscriptionLoader";
import { usePanelSettings } from "../panelSettingsContext";
import type { PanelSectionKey } from "../panelSettingsTypes";
import { useAdminI18n } from "../i18n/adminI18n";
import { pluralForm } from "../i18n/translate";

type NavItem = {
  to: string;
  label: string;
  Icon: (p: SVGProps<SVGSVGElement>) => ReactNode;
  sectionKey?: PanelSectionKey;
  end?: boolean;
};

const HOME_NAV_ITEM: NavItem = {
  to: ADMIN_HOME_PATH,
  label: "Главная",
  Icon: IconHome,
  end: true,
};

function IconLogout(p: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden {...p}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
    </svg>
  );
}

function IconSidebarChevron({ collapsed }: { collapsed: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden>
      {collapsed ? (
        <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <path d="M15 6l-6 6 6 6" strokeLinecap="round" strokeLinejoin="round" />
      )}
    </svg>
  );
}

const SIDEBAR_COLLAPSED_KEY = "vpn-admin-sidebar-collapsed";

function readSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function writeSidebarCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? "1" : "0");
  } catch {
    /* ignore */
  }
}

function ExpiryNotifyStatusIcon({ status, hint }: { status: "sent" | "waiting" | "error"; hint?: string }) {
  const { t } = useAdminI18n();
  const title = hint || (status === "sent" ? t("Доставлено") : status === "waiting" ? t("Ожидает отправки") : t("Ошибка"));
  if (status === "sent") {
    return (
      <span className="admin-expiry-notify-icon admin-expiry-notify-icon--sent" title={title} aria-label={title}>
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
          <circle cx="12" cy="12" r="10" fill="currentColor" opacity="0.18" />
          <path
            d="M8 12.5l2.5 2.5L16 9"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
    );
  }
  if (status === "waiting") {
    return (
      <span className="admin-expiry-notify-icon admin-expiry-notify-icon--wait" title={title} aria-label={title}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    );
  }
  return (
    <span className="admin-expiry-notify-icon admin-expiry-notify-icon--err" title={title} aria-label={title}>
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <circle cx="12" cy="12" r="9" />
        <path d="M15 9l-6 6M9 9l6 6" strokeLinecap="round" />
      </svg>
    </span>
  );
}

const STATIC_NAV_ITEMS: NavItem[] = [
  HOME_NAV_ITEM,
  { to: "/servers", label: "Сервера", Icon: IconServers, sectionKey: "servers" },
  { to: "/config-vault", label: "Сторонние Конфиги", Icon: IconConfigVault, sectionKey: "config_vault" },
  { to: "/users", label: "Пользователи", Icon: IconUsers, sectionKey: "users" },
  { to: "/statistics", label: "Статистика", Icon: IconStatistics, sectionKey: "statistics" },
  { to: "/communications", label: "Коммуникации", Icon: IconComms, sectionKey: "communications" },
  { to: "/subscription-shop", label: "Подписки", Icon: IconShop, sectionKey: "subscription_shop" },
  { to: "/support-appeals", label: "Обращения", Icon: IconAppeals, sectionKey: "support_appeals" },
  { to: "/referral-program", label: "Реферальная программа", Icon: IconReferral, sectionKey: "referral_program" },
  { to: "/promo-codes", label: "Промоакции", Icon: IconPromo, sectionKey: "promo_codes" },
  { to: "/device-limit", label: "Устройства", Icon: IconDevice, sectionKey: "device_limit" },
  { to: "/webapp", label: "Web-приложение", Icon: IconGame, sectionKey: "webapp" },
  { to: "/logs", label: "Логи", Icon: IconLogs, sectionKey: "logs" },
];

function SidebarNav({
  items,
  onNavigate,
  collapsed,
  appealsNewCount = 0,
}: {
  items: NavItem[];
  onNavigate?: () => void;
  collapsed?: boolean;
  appealsNewCount?: number;
}) {
  const { t } = useAdminI18n();
  return (
    <nav className="admin-sidebar-nav">
      {items.map(({ to, label, Icon, end, sectionKey }) => {
        const showAppealsDot = sectionKey === "support_appeals" && appealsNewCount > 0;
        const translatedLabel = t(label);
        return (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) => (isActive ? "admin-sidebar-link active" : "admin-sidebar-link")}
            onClick={onNavigate}
            onMouseEnter={() => prefetchAdminRouteChunk(to)}
            onFocus={() => prefetchAdminRouteChunk(to)}
            title={collapsed ? undefined : translatedLabel}
            data-label={translatedLabel}
          >
            <span className={`admin-sidebar-link-icon${showAppealsDot ? " has-notify-dot" : ""}`}>
              <Icon />
              {showAppealsDot ? (
                <span className="admin-nav-notify-dot" aria-label={t("Новых обращений: {count}", { count: appealsNewCount })} />
              ) : null}
            </span>
            <span className="admin-sidebar-link-label">{translatedLabel}</span>
          </NavLink>
        );
      })}
    </nav>
  );
}

function resolveSectionLabel(pathname: string, items: NavItem[]): string {
  const path = pathname.replace(/\/+$/, "") || "/";
  let best: NavItem | null = null;
  for (const item of items) {
    const base = item.to.replace(/\/+$/, "") || "/";
    if (path === base || path.startsWith(`${base}/`)) {
      if (!best || base.length > best.to.length) best = item;
    }
  }
  return best?.label ?? "Панель";
}

function MetricValue({ value, loading }: { value: number | null | undefined; loading: boolean }) {
  const animated = useAnimatedNumber(loading && value == null ? null : (value ?? 0));
  if (loading && value == null) return <span className="admin-metric__value admin-metric__value--skeleton">—</span>;
  return <span className="admin-metric__value">{animated ?? 0}</span>;
}

function AdminContentFallback() {
  return <MinimalCircularLoader size={56} />;
}

export default function DashboardLayout({
  children,
  onLogout,
}: {
  children?: ReactNode;
  onLogout: () => void;
}) {
  const { t, lang, dateLocale } = useAdminI18n();
  const nav = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const panel = usePanelSettings();
  const settingsFocusId = searchParams.get(SETTINGS_SEARCH_PARAM);
  const settingsFocusValid = Boolean(findSettingById(settingsFocusId));
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerDragX, setDrawerDragX] = useState<number | null>(null);
  const [drawerWidth, setDrawerWidth] = useState(296);
  const [mobileShell, setMobileShell] = useState(() => isAdminMobileShell());
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [statsUsers, setStatsUsers] = useState<UserDto[]>(() => readUsersListCache()?.users ?? []);
  const [statsLoading, setStatsLoading] = useState(true);
  const [onlineLoading, setOnlineLoading] = useState(() => getOnlineStatsStatus() !== "ready");
  const [statsPanelOpen, setStatsPanelOpen] = useState<null | "online" | "warn">(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [deployedServers, setDeployedServers] = useState<ServerDto[]>([]);
  const [createServersLoading, setCreateServersLoading] = useState(false);
  const [createFlash, setCreateFlash] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [creatingClient, setCreatingClient] = useState(false);
  const [renewingUserId, setRenewingUserId] = useState<number | null>(null);
  const [appealsNewCount, setAppealsNewCount] = useState(0);
  const [restoreModalOpen, setRestoreModalOpen] = useState(false);
  const shellRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const statsBarRef = useRef<HTMLDivElement>(null);
  const statsPopoverListRef = useRef<HTMLDivElement>(null);
  const drawerOpenRef = useRef(drawerOpen);
  drawerOpenRef.current = drawerOpen;

  useEffect(() => {
    if (settingsFocusValid) setSettingsOpen(true);
  }, [settingsFocusValid, settingsFocusId]);

  const clearSettingsSearchParam = useCallback(() => {
    if (!searchParams.has(SETTINGS_SEARCH_PARAM)) return;
    const next = new URLSearchParams(searchParams);
    next.delete(SETTINGS_SEARCH_PARAM);
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  const closeSettingsModal = useCallback(() => {
    setSettingsOpen(false);
    clearSettingsSearchParam();
  }, [clearSettingsSearchParam]);

  const refreshStats = useCallback(async () => {
    const cached = readUsersListCache();
    if (cached?.users?.length) {
      setStatsUsers(cached.users);
      setStats(computeDashboardStats(cached.users));
      setStatsLoading(false);
    } else {
      setStatsLoading(true);
    }
    try {
      const data = await prefetchUsersInBackground({ force: !cached?.users?.length });
      setStatsUsers(data.users);
      setStats(computeDashboardStats(data.users));
    } catch {
      if (!cached?.users?.length) {
        setStatsUsers([]);
        setStats(null);
      }
    } finally {
      setStatsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (statsPanelOpen == null) return;
    const close = () => setStatsPanelOpen(null);
    const onDocDown = (e: PointerEvent) => {
      const el = statsBarRef.current;
      if (el && e.target instanceof Node && el.contains(e.target)) return;
      close();
    };
    const onScroll = (e: Event) => {
      const target = e.target;
      if (target instanceof Element && target.closest(".admin-stats-popover")) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("pointerdown", onDocDown);
    document.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", onDocDown);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", close);
    };
  }, [statsPanelOpen]);

  useEffect(() => {
    void refreshStats();
    void ensureOnlineStatsSynced({ deferMs: 1500 });
  }, [refreshStats]);

  useEffect(() => {
    const onCache = (e: Event) => {
      const detail = (e as CustomEvent<{ users: UserDto[] }>).detail;
      if (!detail?.users) return;
      setStatsUsers(detail.users);
      setStats(computeDashboardStats(detail.users));
      setStatsLoading(false);
    };
    window.addEventListener(USERS_CACHE_UPDATED_EVENT, onCache);
    return () => window.removeEventListener(USERS_CACHE_UPDATED_EVENT, onCache);
  }, []);

  useEffect(() => {
    const onOnline = (e: Event) => {
      const detail = (e as CustomEvent<OnlineStatsEventDetail>).detail;
      if (!detail) return;
      if (detail.status === "loading") {
        setOnlineLoading(true);
        return;
      }
      if (detail.status === "ready") {
        if (detail.users) {
          setStatsUsers(detail.users);
          setStats(computeDashboardStats(detail.users));
          setStatsLoading(false);
        }
        setOnlineLoading(false);
      }
    };
    window.addEventListener(ONLINE_STATS_EVENT, onOnline);
    return () => window.removeEventListener(ONLINE_STATS_EVENT, onOnline);
  }, []);

  useEffect(() => {
    setMobileShell(isAdminMobileShell());
    const mq = window.matchMedia(ADMIN_MOBILE_SHELL_MEDIA);
    const onMq = () => setMobileShell(isAdminMobileShell());
    mq.addEventListener("change", onMq);
    return () => mq.removeEventListener("change", onMq);
  }, []);

  useEffect(() => {
    setDrawerOpen(false);
    setDrawerDragX(null);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileShell || !drawerOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDrawerOpen(false);
        setDrawerDragX(null);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [mobileShell, drawerOpen]);

  useEffect(() => {
    if (!mobileShell) return;
    const measure = () => {
      if (drawerRef.current) setDrawerWidth(drawerRef.current.offsetWidth);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [mobileShell]);

  useEffect(() => {
    if (!mobileShell) return;
    document.documentElement.classList.add("admin-mobile-app");
    return () => document.documentElement.classList.remove("admin-mobile-app");
  }, [mobileShell]);

  /** Меню следует за пальцем: вправо открывает, влево закрывает (можно остановить на полпути). */
  useEffect(() => {
    if (!mobileShell) return;
    const el = shellRef.current;
    if (!el) return;

    const COMMIT_RATIO = 0.38;
    const CANCEL_VERTICAL_PX = 72;
    let startX = 0;
    let startY = 0;
    let startOffset = 0;
    let drawerW = drawerWidth;
    let dragging = false;
    let decided = false;
    let scrollAreaTouch = false;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1) return;
      scrollAreaTouch = isAdminMobileScrollArea(e.target);
      if (scrollAreaTouch) return;
      const t = e.touches[0];
      if (drawerOpenRef.current) {
        const el = e.target;
        if (!(el instanceof Element) || !el.closest(".admin-drawer-backdrop, .admin-drawer")) return;
      }
      if (drawerRef.current) drawerW = drawerRef.current.offsetWidth;
      startX = t.clientX;
      startY = t.clientY;
      startOffset = drawerOpenRef.current ? drawerW : 0;
      dragging = true;
      decided = false;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (scrollAreaTouch || !dragging || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;

      if (!decided) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        if (Math.abs(dy) > CANCEL_VERTICAL_PX && Math.abs(dy) > Math.abs(dx)) {
          dragging = false;
          return;
        }
        if (Math.abs(dx) <= Math.abs(dy) * 1.1) {
          dragging = false;
          return;
        }
        // Не перехватываем свайп влево при закрытом меню и свайп вправо при открытом
        if ((!drawerOpenRef.current && dx <= 0) || (drawerOpenRef.current && dx >= 0)) {
          dragging = false;
          return;
        }
        decided = true;
      }

      const offset = Math.max(0, Math.min(drawerW, startOffset + dx));
      setDrawerDragX(offset);
      if (e.cancelable) e.preventDefault();
    };

    const finish = (clientX: number) => {
      if (!dragging) return;
      dragging = false;
      if (!decided) {
        setDrawerDragX(null);
        return;
      }
      const dx = clientX - startX;
      const offset = Math.max(0, Math.min(drawerW, startOffset + dx));
      setDrawerDragX(null);
      setDrawerOpen(offset > drawerW * COMMIT_RATIO);
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (scrollAreaTouch) {
        scrollAreaTouch = false;
        return;
      }
      const t = e.changedTouches[0];
      if (t) finish(t.clientX);
      else {
        dragging = false;
        setDrawerDragX(null);
      }
    };

    const onTouchCancel = () => {
      scrollAreaTouch = false;
      dragging = false;
      setDrawerDragX(null);
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchCancel, { passive: true });
    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [mobileShell, drawerWidth]);

  async function doLogout(reason?: "idle") {
    setDrawerOpen(false);
    try {
      await logout();
    } catch {
      /* локально выходим даже при сетевой ошибке */
    } finally {
      clearUsersListCache();
      clearOnlineStatsSession();
      invalidateCache();
      onLogout();
      nav("/login", {
        replace: true,
        state: reason === "idle" ? { sessionExpired: true } : undefined,
      });
    }
  }

  useAutoLogout(panel.settings?.security.autoLogoutMinutes, () => {
    void doLogout("idle");
  });

  async function openCreateClient() {
    setCreateFlash(null);
    setCreateOpen(true);
    const cached = readUsersListCache();
    if (cached?.deployedServers?.length) {
      setDeployedServers(cached.deployedServers);
      return;
    }
    if (deployedServers.length > 0 || createServersLoading) return;
    setCreateServersLoading(true);
    try {
      const data = await prefetchUsersInBackground();
      setDeployedServers(data.deployedServers);
    } catch {
      try {
        const servers = await listServers();
        setDeployedServers(servers.filter((s) => s.vless_deployed));
      } catch {
        setDeployedServers([]);
      }
    } finally {
      setCreateServersLoading(false);
    }
  }

  function onCreateClient(payload: CreateUserPayload) {
    setCreateFlash(null);
    setCreatingClient(true);
    void (async () => {
      try {
        const { user } = await createUser(payload);
        await prefetchUsersInBackground({ force: true });
        notifyUsersChanged();
        setCreateFlash({ type: "ok", text: t("Клиент «{name}» создан.", { name: user.name }) });
      } catch (e) {
        setCreateFlash({ type: "err", text: String(e) });
      } finally {
        setCreatingClient(false);
      }
    })();
  }

  const now = Date.now();
  const onlineUsers = statsUsers.filter((u) => u.online);
  const expiringSoonUsers = statsUsers
    .filter((u) => u.enable && (isExpirySoon(u, now) || isTrafficSoon(u)))
    .sort((a, b) => a.name.localeCompare(b.name, "ru-RU"));
  const warnActive = (stats?.expiringSoonCount ?? 0) > 0;

  useEffect(() => {
    if (statsPanelOpen == null) return;
    const list = statsPopoverListRef.current;
    if (!list) return;
    const syncScrollable = () => {
      const needs = list.scrollHeight > list.clientHeight + 1;
      list.classList.toggle("is-scrollable", needs);
    };
    syncScrollable();
    const raf = requestAnimationFrame(syncScrollable);
    const t = window.setTimeout(syncScrollable, 320);
    window.addEventListener("resize", syncScrollable);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
      window.removeEventListener("resize", syncScrollable);
    };
  }, [statsPanelOpen, onlineUsers.length, expiringSoonUsers.length]);

  function formatSoonHint(u: UserDto): string {
    const parts: string[] = [];
    if (isExpirySoon(u, now) && u.expiry_time > now) {
      const days = Math.max(0, calendarDaysUntilExpiry(u.expiry_time, now));
      const dayWord = pluralForm(lang, days, {
        ru: ["день", "дня", "дней"],
        en: ["day", "days"],
        de: ["Tag", "Tage"],
      });
      parts.push(days <= 0 ? t("сегодня") : `${days} ${dayWord}`);
    }
    const gb = remainingTrafficGb(u);
    if (isTrafficSoon(u) && gb != null) {
      parts.push(`${gb.toLocaleString(dateLocale, { maximumFractionDigits: 2 })} ${t("ГБ")}`);
    }
    return parts.join(" • ") || t("скоро истекает");
  }

  async function onRenewSubscription(u: UserDto) {
    const trafficNote =
      u.total_gb > 0
        ? t("Использованный трафик будет обнулён.")
        : t("Трафик безлимитный — сброс трафика не нужен.");
    const ok = panel.confirmDangerous(
      t("Продлить «{name}» на 30 дней?\n\nНовый срок стартует сейчас (не +30 к текущему).\n{trafficNote}", {
        name: u.name,
        trafficNote,
      }),
    );
    if (!ok) return;
    setRenewingUserId(u.id);
    try {
      const r = await renewUserSubscription(u.id);
      await prefetchUsersInBackground({ force: true });
      notifyUsersChanged();
      await refreshStats();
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
          : "";
      setCreateFlash({
        type: "ok",
        text: `${t("«{name}» продлена до {until}", { name: u.name, until })}${r.traffic_reset ? t(", трафик обнулён") : ""}.${tgNote}`,
      });
    } catch (e) {
      setCreateFlash({ type: "err", text: String(e) });
    } finally {
      setRenewingUserId(null);
    }
  }

  const drawerVisible = drawerOpen || drawerDragX !== null;
  const drawerBackdropOpacity =
    drawerDragX !== null && drawerWidth > 0 ? Math.min(1, drawerDragX / drawerWidth) : drawerOpen ? 1 : 0;
  const drawerInlineTransform =
    drawerDragX !== null ? `translateX(${drawerDragX - drawerWidth}px)` : undefined;

  const visibleNav: NavItem[] = STATIC_NAV_ITEMS;
  const panelTitle = panel.settings?.panel.title ?? t("Панель управления");
  const panelSubtitle = panel.settings?.panel.subtitle ?? "";
  const brandShort = panel.settings?.panel.brandName ?? panelTitle.split(" ")[0] ?? "VPN";
  const sectionLabel = t(resolveSectionLabel(location.pathname, visibleNav));
  const avatarSrc = panel.settings?.panel.avatarPath && panel.avatarUrl ? panel.avatarUrl : null;
  const showOnline = panel.settings?.ui.showOnlineStatus !== false;
  const [avatarBroken, setAvatarBroken] = useState(false);
  useEffect(() => {
    setAvatarBroken(false);
  }, [avatarSrc]);
  useEffect(() => {
    document.title = `${sectionLabel} — ${panelTitle}`;
  }, [sectionLabel, panelTitle]);

  useEffect(() => {
    let cancelled = false;
    const refreshAppealsBadge = async () => {
      try {
        const r = await loadSupportAppealsBadge();
        if (!cancelled) setAppealsNewCount(Math.max(0, Math.floor(Number(r.new_count) || 0)));
      } catch {
        /* ignore badge errors */
      }
    };
    void refreshAppealsBadge();
    const id = window.setInterval(() => void refreshAppealsBadge(), 30_000);
    const onFocus = () => void refreshAppealsBadge();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  const sectionHiddenMsg = (location.state as { sectionHidden?: boolean } | null)?.sectionHidden;

  return (
    <div ref={shellRef} className={`admin-shell ${mobileShell ? "admin-shell--mobile" : ""}`.trim()}>
      {!mobileShell ? (
        <aside
          className={`admin-sidebar${sidebarCollapsed ? " admin-sidebar--collapsed" : ""}`}
          aria-label="Навигация"
        >
          <div className="admin-sidebar-brand">
            {avatarSrc && !avatarBroken ? (
              <img
                src={avatarSrc}
                alt=""
                className="admin-sidebar-logo"
                width={40}
                height={40}
                onError={() => {
                  setAvatarBroken(true);
                  void panel.refresh();
                }}
              />
            ) : (
              <div className="admin-sidebar-logo admin-sidebar-logo--placeholder">{brandShort.slice(0, 2).toUpperCase()}</div>
            )}
            <div className="admin-sidebar-brand-text">
              <span className="admin-sidebar-brand-title">{panelTitle}</span>
              {panelSubtitle ? <span className="admin-sidebar-brand-sub">{panelSubtitle}</span> : null}
            </div>
          </div>
          <SidebarNav items={visibleNav} collapsed={sidebarCollapsed} appealsNewCount={appealsNewCount} />
          <div className="admin-sidebar-footer">
            <AdminThemeToggle variant={sidebarCollapsed ? "icon" : "sidebar"} />
            <AdminSettingsButton
              variant={sidebarCollapsed ? "icon" : "full"}
              onClick={() => setSettingsOpen(true)}
            />
          </div>
          <button
            type="button"
            className="admin-sidebar-collapse-btn"
            aria-expanded={!sidebarCollapsed}
            aria-label={sidebarCollapsed ? t("Развернуть меню") : t("Свернуть меню")}
            title={sidebarCollapsed ? t("Развернуть меню") : t("Свернуть меню")}
            onClick={() => {
              setSidebarCollapsed((prev) => {
                const next = !prev;
                writeSidebarCollapsed(next);
                return next;
              });
            }}
          >
            <IconSidebarChevron collapsed={sidebarCollapsed} />
          </button>
        </aside>
      ) : null}

      <div className="admin-content">
        <header className="admin-topbar">
          {mobileShell ? (
            <button
              type="button"
              className="admin-menu-btn"
              aria-label={t("Открыть меню")}
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen(true)}
            >
              <span className="admin-menu-btn-icon" aria-hidden />
            </button>
          ) : null}

          <div className="admin-topbar-leading">
            <h1 className="admin-topbar-section">{sectionLabel}</h1>
            <div
              ref={statsBarRef}
              className={`admin-metrics ${statsLoading && stats == null ? "admin-metrics--loading" : "admin-metrics--ready"}`.trim()}
              aria-label={t("Сводка по клиентам")}
            >
              <div className="admin-metric admin-metric--total" style={{ ["--metric-i" as string]: 0 }}>
                <span className="admin-metric__label">{t("Клиентов")}</span>
                <MetricValue value={stats?.totalClients} loading={statsLoading} />
              </div>
              {showOnline ? (
                <button
                  type="button"
                  className={`admin-metric admin-metric--online${statsPanelOpen === "online" ? " is-expanded" : ""}`.trim()}
                  style={{ ["--metric-i" as string]: 1 }}
                  aria-expanded={statsPanelOpen === "online"}
                  onClick={() => setStatsPanelOpen((prev) => (prev === "online" ? null : "online"))}
                >
                  <span className="admin-metric__label">
                    <span className="admin-metric__pulse" aria-hidden />
                    {t("Онлайн")}
                  </span>
                  <MetricValue value={onlineLoading ? undefined : stats?.onlineCount} loading={onlineLoading} />
                </button>
              ) : null}
              <button
                type="button"
                className={`admin-metric admin-metric--warn${warnActive ? " is-alert" : ""}${statsPanelOpen === "warn" ? " is-expanded" : ""}`.trim()}
                style={{ ["--metric-i" as string]: showOnline ? 2 : 1 }}
                aria-expanded={statsPanelOpen === "warn"}
                title={t("Подписка ≤ 3 суток или трафик ≤ 30 ГБ")}
                onClick={() => setStatsPanelOpen((prev) => (prev === "warn" ? null : "warn"))}
              >
                <span className="admin-metric__label">{t("Скоро истекает")}</span>
                <MetricValue value={stats?.expiringSoonCount} loading={statsLoading} />
              </button>

              <div
                className={`admin-stats-popover ${statsPanelOpen ? "is-open" : ""}`.trim()}
                aria-hidden={statsPanelOpen == null}
              >
                {showOnline && statsPanelOpen === "online" ? (
                  <>
                    <div className="admin-stats-popover-title">{t("Сейчас онлайн")}</div>
                    <div className="admin-stats-popover-list" ref={statsPopoverListRef}>
                      {onlineUsers.length === 0 ? (
                        <div className="admin-stats-popover-empty">{t("Сейчас никого нет онлайн.")}</div>
                      ) : (
                        onlineUsers.map((u, i) => (
                          <div
                            key={u.id}
                            className="admin-stats-popover-row"
                            style={{ ["--row-i" as string]: i }}
                          >
                            <span className="admin-stats-popover-name">{u.name}</span>
                          </div>
                        ))
                      )}
                    </div>
                  </>
                ) : null}
                {statsPanelOpen === "warn" ? (
                  <>
                    <div className="admin-stats-popover-title">{t("Скоро истекают")}</div>
                    <div className="admin-stats-popover-list" ref={statsPopoverListRef}>
                      {expiringSoonUsers.length === 0 ? (
                        <div className="admin-stats-popover-empty">{t("Таких подписок сейчас нет.")}</div>
                      ) : (
                        expiringSoonUsers.map((u, i) => (
                          <div
                            key={u.id}
                            className="admin-stats-popover-row admin-stats-popover-row--renew"
                            style={{ ["--row-i" as string]: i }}
                          >
                            <div className="admin-stats-popover-main">
                              <span className="admin-stats-popover-name">{u.name}</span>
                              <span className="admin-stats-popover-meta">
                                {u.expiry_auto_notify_status && isExpirySoon(u, now) ? (
                                  <ExpiryNotifyStatusIcon
                                    status={u.expiry_auto_notify_status}
                                    hint={u.expiry_auto_notify_hint}
                                  />
                                ) : null}
                                {formatSoonHint(u)}
                              </span>
                            </div>
                            <button
                              type="button"
                              className={`admin-renew-sub-btn${renewingUserId === u.id ? " is-busy" : ""}`}
                              disabled={renewingUserId != null}
                              title={t("Продлить подписку на 30 дней")}
                              aria-label={t("Продлить подписку «{name}» на 30 дней", { name: u.name })}
                              onClick={(e) => {
                                e.stopPropagation();
                                void onRenewSubscription(u);
                              }}
                            >
                              <svg
                                className="admin-renew-sub-btn__icon"
                                viewBox="0 0 24 24"
                                width="15"
                                height="15"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden
                              >
                                <path d="M21 12a9 9 0 1 1-2.6-6.3" />
                                <path d="M21 3v6h-6" />
                              </svg>
                              <span className="admin-renew-sub-btn__label">+30</span>
                            </button>
                          </div>
                        ))
                      )}
                    </div>
                  </>
                ) : null}
              </div>
            </div>
            <HeaderSearch users={statsUsers} />
            <button
              type="button"
              className="admin-create-client-btn"
              aria-label={t("Новый клиент")}
              title={t("Новый клиент")}
              onClick={() => void openCreateClient()}
            >
              +
            </button>
          </div>

          <button
            type="button"
            className="admin-logout-btn"
            aria-label={t("Выйти")}
            title={t("Выйти")}
            onClick={() => void doLogout()}
          >
            <IconLogout className="admin-logout-btn__ico" />
          </button>
        </header>

        {panel.settings?.security.panelDisabled ? (
          <div className="panel-isolation-banner" role="alert">
            <div className="panel-isolation-banner__content">
              <span className="panel-isolation-beacon" aria-hidden="true" />
              <div className="panel-isolation-banner__text">
                <strong>{t("РЕЖИМ ИЗОЛЯЦИИ:")}</strong> {t("Telegram-бот и WebApp отключены. Доступ только по секретному URL.")}
              </div>
            </div>
            <button
              type="button"
              className="primary panel-isolation-banner__btn"
              onClick={() => setRestoreModalOpen(true)}
            >
              {t("Включить панель")}
            </button>
          </div>
        ) : null}

        {sectionHiddenMsg ? (
          <div className="flash err admin-section-hidden-banner">{t("Раздел скрыт в настройках панели")}</div>
        ) : null}
        {creatingClient ? <CreateSubscriptionLoader /> : null}
        {createFlash && !creatingClient ? (
          <div className={`flash ${createFlash.type === "ok" ? "ok" : "err"}`}>{createFlash.text}</div>
        ) : null}

        <main className="admin-main">
          {children ?? (
            <PanelErrorBoundary fallbackTitle={t("Ошибка отображения раздела")}>
              <Suspense fallback={<AdminContentFallback />}>
                <Outlet />
              </Suspense>
            </PanelErrorBoundary>
          )}
        </main>
        <AdminPageFooter brandName={brandShort} />
      </div>

      <UserModal
        open={createOpen}
        mode="create"
        user={null}
        deployedServers={deployedServers}
        onClose={() => setCreateOpen(false)}
        onCreate={onCreateClient}
        onUpdate={async () => {}}
      />

      <RestorePanelModal
        open={restoreModalOpen}
        onClose={() => setRestoreModalOpen(false)}
        onSuccess={() => {
          void panel.refresh();
          setCreateFlash({
            type: "ok",
            text: t("Панель включена. Telegram-бот и WebApp возобновили работу."),
          });
        }}
      />

      {mobileShell && drawerVisible ? (
        <div
          className={`admin-drawer-backdrop ${drawerDragX !== null ? "admin-drawer-backdrop--dragging" : ""}`.trim()}
          role="presentation"
          style={{ opacity: drawerBackdropOpacity }}
          onClick={() => {
            setDrawerOpen(false);
            setDrawerDragX(null);
          }}
        />
      ) : null}

      {mobileShell ? (
        <aside
          ref={drawerRef}
          className={[
            "admin-drawer",
            drawerDragX === null && drawerOpen ? "admin-drawer--open" : "",
            drawerDragX !== null ? "admin-drawer--dragging" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          style={drawerInlineTransform ? { transform: drawerInlineTransform } : undefined}
          aria-hidden={!drawerVisible}
        >
          <div className="admin-drawer-head">
            <div className="admin-sidebar-brand admin-sidebar-brand--drawer">
              {avatarSrc && !avatarBroken ? (
                <img
                  src={avatarSrc}
                  alt=""
                  className="admin-sidebar-logo"
                  width={36}
                  height={36}
                  onError={() => {
                    setAvatarBroken(true);
                    void panel.refresh();
                  }}
                />
              ) : (
                <div className="admin-sidebar-logo admin-sidebar-logo--placeholder">{brandShort.slice(0, 2).toUpperCase()}</div>
              )}
              <div className="admin-sidebar-brand-text">
                <span className="admin-sidebar-brand-title">{panelTitle}</span>
                {panelSubtitle ? <span className="admin-sidebar-brand-sub">{panelSubtitle}</span> : null}
              </div>
            </div>
            <button type="button" className="ghost admin-drawer-close" aria-label={t("Закрыть меню")} onClick={() => setDrawerOpen(false)}>
              ×
            </button>
          </div>
          <SidebarNav items={visibleNav} onNavigate={() => setDrawerOpen(false)} appealsNewCount={appealsNewCount} />
          <div className="admin-drawer-footer">
            <AdminThemeToggle variant="sidebar" />
            <AdminSettingsButton variant="full" onClick={() => setSettingsOpen(true)} />
            <button type="button" className="primary admin-drawer-logout" onClick={() => void doLogout()}>
              {t("Выйти")}
            </button>
          </div>
        </aside>
      ) : null}

      <PanelSettingsModal
        open={settingsOpen}
        onClose={closeSettingsModal}
        onLogout={onLogout}
        focusSettingId={settingsFocusValid ? settingsFocusId : null}
      />
    </div>
  );
}
