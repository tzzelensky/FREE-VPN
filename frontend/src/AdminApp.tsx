import { Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { lazy, Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { authMe, checkPanelAccessPath } from "./api";
import { adminRouteLoaders, prefetchAdminRouteByKey } from "./adminRouteModules";
import DashboardLayout from "./components/DashboardLayout";
import { ConfigVaultCheckProvider } from "./components/vault/ConfigVaultCheckProvider";
import GlobalAmbientBackdrop from "./components/GlobalAmbientBackdrop";
import { PanelSettingsProvider } from "./panelSettingsContext";
import { PanelUpdatesProvider } from "./panelUpdatesContext";
import { prefetchUsersInBackground } from "./usersPrefetch";
import { clearUsersListCache } from "./usersListCache";
import { clearOnlineStatsSession } from "./onlineStatsSync";
import HomeRedirect from "./components/HomeRedirect";
import { ADMIN_HOME_PATH } from "./homeSearchIndex";
import { usePublicSiteMeta } from "./usePublicSiteMeta";
import "./styles.css";

const HomePage = lazy(adminRouteLoaders.home);
const LoginPage = lazy(adminRouteLoaders.login);
const ServersPage = lazy(adminRouteLoaders.servers);
const UsersPage = lazy(adminRouteLoaders.users);
const StatisticsPage = lazy(adminRouteLoaders.statistics);
const SubscriptionShopPage = lazy(adminRouteLoaders.subscriptionShop);
const CommunicationsPage = lazy(adminRouteLoaders.communications);
const ReferralProgramPage = lazy(adminRouteLoaders.referralProgram);
const PromoCodesPage = lazy(adminRouteLoaders.promoCodes);
const ConfigVaultPage = lazy(adminRouteLoaders.configVault);
const SupportAppealsPage = lazy(adminRouteLoaders.supportAppeals);
const LogsPage = lazy(adminRouteLoaders.logs);
const SystemLogsPage = lazy(() => import("./pages/SystemLogsPage"));
const DeviceLimitPage = lazy(adminRouteLoaders.deviceLimit);
const WebAppPage = lazy(adminRouteLoaders.webapp);

const PANEL_FONTS =
  "https://fonts.googleapis.com/css2?family=DM+Sans:ital,opsz,wght@0,9..40,400;0,9..40,500;0,9..40,600;0,9..40,700;1,9..40,400&family=JetBrains+Mono:wght@400;500&display=swap";

function usePanelFonts() {
  useEffect(() => {
    const id = "panel-google-fonts";
    if (document.getElementById(id)) return;
    const link = document.createElement("link");
    link.id = id;
    link.rel = "stylesheet";
    link.href = PANEL_FONTS;
    link.media = "print";
    link.onload = () => {
      link.media = "all";
    };
    document.head.appendChild(link);
  }, []);
}

import { PanelErrorBoundary } from "./components/PanelErrorBoundary";
import MinimalCircularLoader from "./components/MinimalCircularLoader";

const SESSION_HINT_KEY = "vpn_admin_logged_in";

function readSessionHint(): boolean {
  try {
    return window.sessionStorage.getItem(SESSION_HINT_KEY) === "1";
  } catch {
    return false;
  }
}

function writeSessionHint(value: boolean): void {
  try {
    if (value) window.sessionStorage.setItem(SESSION_HINT_KEY, "1");
    else window.sessionStorage.removeItem(SESSION_HINT_KEY);
  } catch {
    /* ignore */
  }
}

function useSession() {
  const [ready, setReady] = useState(false);
  const [loggedIn, setLoggedInState] = useState(false);

  const setLoggedIn = useCallback((next: boolean) => {
    writeSessionHint(next);
    setLoggedInState(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await authMe();
        if (cancelled) return;
        if (r.ok) {
          setLoggedIn(true);
        } else if (r.transientError && readSessionHint()) {
          // Транзиентная ошибка/таймаут при обновлении страницы не должна выбрасывать на /login;
          // если сессия действительно истекла, следующий запрос с 401 вызовет vpn:unauthorized.
          setLoggedInState(true);
        } else {
          setLoggedIn(false);
        }
      } catch {
        if (!cancelled) setLoggedIn(readSessionHint());
      } finally {
        if (!cancelled) setReady(true);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [setLoggedIn]);

  useEffect(() => {
    const onUnauth = () => setLoggedIn(false);
    window.addEventListener("vpn:unauthorized", onUnauth);
    return () => window.removeEventListener("vpn:unauthorized", onUnauth);
  }, [setLoggedIn]);

  useEffect(() => {
    if (!loggedIn) {
      clearUsersListCache();
      clearOnlineStatsSession();
      return;
    }
    void prefetchUsersInBackground();
  }, [loggedIn]);

  return { ready, loggedIn, setLoggedIn };
}

function AdminShellLayout({
  loggedIn,
  loginPath = "/login",
  onLogout,
}: {
  loggedIn: boolean;
  loginPath?: string;
  onLogout: () => void;
}) {
  if (!loggedIn) {
    return <Navigate to={loginPath} replace />;
  }
  return (
    <ConfigVaultCheckProvider>
      <DashboardLayout onLogout={onLogout} />
    </ConfigVaultCheckProvider>
  );
}

function TabIndexRedirect({ base, defaultTab }: { base: string; defaultTab: string }) {
  const location = useLocation();
  return (
    <Navigate to={{ pathname: `${base}/${defaultTab}`, search: location.search }} replace />
  );
}

function tabbedRoutes(
  base: string,
  defaultTab: string,
  page: ReactNode,
) {
  return (
    <>
      <Route path={base} element={<TabIndexRedirect base={base} defaultTab={defaultTab} />} />
      <Route path={`${base}/:tab`} element={page} />
    </>
  );
}

function PageFallback() {
  return <MinimalCircularLoader fullScreen continueBootProgress />;
}

function SecretAccessPathGate({ loggedIn }: { loggedIn: boolean }) {
  const { secretCandidate } = useParams<{ secretCandidate?: string }>();
  const [status, setStatus] = useState<"checking" | "ok" | "deny">("checking");

  useEffect(() => {
    if (loggedIn) {
      setStatus("ok");
      return;
    }
    const candidate = String(secretCandidate ?? "").trim();
    if (!candidate) {
      setStatus("deny");
      return;
    }
    let cancelled = false;
    void checkPanelAccessPath(candidate).then((ok) => {
      if (cancelled) return;
      if (ok) {
        try {
          window.sessionStorage.setItem("vpn_panel_access_path", candidate);
        } catch {
          /* ignore */
        }
        setStatus("ok");
      } else {
        setStatus("deny");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [loggedIn, secretCandidate]);

  if (loggedIn) return <Navigate to={ADMIN_HOME_PATH} replace />;
  if (status === "checking") return <PageFallback />;
  if (status === "ok") return <Navigate to="/login" replace />;
  return <Navigate to="/" replace />;
}

export default function AdminApp() {
  usePanelFonts();
  const siteMeta = usePublicSiteMeta();
  const hasSecretPath = siteMeta?.hasPanelAccessPath === true;
  const { ready, loggedIn, setLoggedIn } = useSession();

  useEffect(() => {
    // Предзагружаем вероятный первый экран параллельно с authMe(), чтобы не ждать второй чанк последовательно
    if (readSessionHint()) {
      prefetchAdminRouteByKey("home");
    } else {
      prefetchAdminRouteByKey("login");
    }
  }, []);

  useEffect(() => {
    if (!loggedIn) return;
    const id = window.setTimeout(() => {
      prefetchAdminRouteByKey("home");
      prefetchAdminRouteByKey("users");
      prefetchAdminRouteByKey("servers");
    }, 600);
    return () => window.clearTimeout(id);
  }, [loggedIn]);

  if (!ready || (!loggedIn && siteMeta === null)) {
    return <PageFallback />;
  }

  const logout = () => setLoggedIn(false);
  const defaultLoginPath = hasSecretPath ? "/" : "/login";

  return (
    <PanelSettingsProvider enabled={loggedIn}>
      <PanelUpdatesProvider enabled={loggedIn}>
        <GlobalAmbientBackdrop secretLoginPath={null} />
        <PanelErrorBoundary fallbackTitle="Ошибка отображения раздела">
          <Suspense fallback={<PageFallback />}>
            <Routes>
              <Route
                path="/login"
                element={
                  loggedIn ? (
                    <Navigate to={ADMIN_HOME_PATH} replace />
                  ) : (
                    <LoginPage onSuccess={() => setLoggedIn(true)} />
                  )
                }
              />
              {hasSecretPath && !loggedIn ? (
                <Route
                  path="/:secretCandidate"
                  element={<SecretAccessPathGate loggedIn={loggedIn} />}
                />
              ) : null}
              <Route
                element={
                  <AdminShellLayout
                    loggedIn={loggedIn}
                    loginPath={defaultLoginPath}
                    onLogout={logout}
                  />
                }
              >
                <Route path={ADMIN_HOME_PATH} element={<HomePage />} />
                {tabbedRoutes("/servers", "servers", <ServersPage />)}
                {tabbedRoutes("/users", "active", <UsersPage />)}
                {tabbedRoutes("/statistics", "overview", <StatisticsPage />)}
                {tabbedRoutes("/subscription-shop", "settings", <SubscriptionShopPage />)}
                {tabbedRoutes("/communications", "mailings", <CommunicationsPage />)}
                <Route path="/support-appeals" element={<SupportAppealsPage />} />
                {tabbedRoutes("/referral-program", "settings", <ReferralProgramPage />)}
                {tabbedRoutes("/promo-codes", "promos", <PromoCodesPage />)}
                {tabbedRoutes("/config-vault", "keys", <ConfigVaultPage />)}
                <Route path="/logs/system" element={<SystemLogsPage />} />
                {tabbedRoutes("/logs", "error", <LogsPage />)}
                {tabbedRoutes("/device-limit", "settings", <DeviceLimitPage />)}
                <Route path="/webapp" element={<Navigate to="/webapp/banners" replace />} />
                <Route path="/webapp/banners" element={<WebAppPage />} />
                <Route path="/webapp/daily-gift" element={<WebAppPage />} />
                <Route path="/webapp/roulette" element={<Navigate to="/webapp/roulette/roulette" replace />} />
                <Route path="/webapp/roulette/:tab" element={<WebAppPage />} />
              </Route>
              <Route path="/daily-gift" element={<Navigate to="/webapp/daily-gift" replace />} />
              <Route path="/webapp-banners" element={<Navigate to="/webapp/banners" replace />} />
              <Route path="/" element={<HomeRedirect loggedIn={loggedIn} />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </PanelErrorBoundary>
      </PanelUpdatesProvider>
    </PanelSettingsProvider>
  );
}
