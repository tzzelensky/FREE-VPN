import { lazy, Suspense, useEffect, useState } from "react";
import { useLocation } from "react-router-dom";
import MySubLoadingScreen from "./mysub-new/components/MySubLoadingScreen";
import { PanelErrorBoundary } from "./components/PanelErrorBoundary";
import MinimalCircularLoader from "./components/MinimalCircularLoader";
import { prefetchAuthMe } from "./api/auth";
import { prefetchPublicSiteMeta } from "./usePublicSiteMeta";

const MySubApp = lazy(() => import("./MySubApp"));
const AdminApp = lazy(() => import("./AdminApp"));

function RouteLoadingBar() {
  const location = useLocation();
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    const timer = window.setTimeout(() => setLoading(false), 320);
    return () => window.clearTimeout(timer);
  }, [location.pathname, location.search]);

  if (!loading) return null;

  return (
    <div
      role="progressbar"
      aria-label="Загрузка маршрута"
      style={{
        position: "fixed",
        top: 0,
        left: 0,
        right: 0,
        height: "3px",
        zIndex: 999999,
        background: "linear-gradient(90deg, #3b82f6, #60a5fa, #818cf8)",
        boxShadow: "0 0 10px rgba(59, 130, 246, 0.6)",
        animation: "route-progress 0.32s ease-out forwards",
        transformOrigin: "left",
        pointerEvents: "none",
      }}
    />
  );
}

function AdminBootFallback() {
  return <MinimalCircularLoader fullScreen continueBootProgress />;
}

export default function App() {
  const path = useLocation().pathname;
  const isMySub = path.startsWith("/mysub");
  useEffect(() => {
    if (isMySub) return;
    prefetchAuthMe();
    prefetchPublicSiteMeta();
  }, [isMySub]);
  const Shell = isMySub ? MySubApp : AdminApp;
  return (
    <PanelErrorBoundary>
      <RouteLoadingBar />
      <Suspense fallback={isMySub ? <MySubLoadingScreen ready={false} /> : <AdminBootFallback />}>
        <Shell />
      </Suspense>
    </PanelErrorBoundary>
  );
}
