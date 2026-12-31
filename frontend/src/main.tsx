import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { initAdminTheme } from "./adminTheme";
import { applyLoginAccent } from "./loginTheme";
import { PanelErrorBoundary } from "./components/PanelErrorBoundary";

// Автоматическая перезагрузка при устаревании chunk-хешей после деплоя
if (typeof window !== "undefined") {
  window.addEventListener("vite:preloadError", (event) => {
    console.warn("[vite:preloadError] Chunk failed to preload, reloading page:", event);
    window.location.reload();
  });
}

initAdminTheme();
applyLoginAccent();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PanelErrorBoundary>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </PanelErrorBoundary>
  </StrictMode>,
);

