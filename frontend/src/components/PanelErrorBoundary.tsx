import { Component, type ErrorInfo, type ReactNode } from "react";
import { adminT } from "../i18n/adminI18n";

type Props = {
  children: ReactNode;
  fallbackTitle?: string;
};

type State = {
  hasError: boolean;
  error: Error | null;
  isChunkLoadError: boolean;
};

const CHUNK_RETRY_KEY = "panel_panel_chunk_retry_ts";

export class PanelErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null, isChunkLoadError: false };
  }

  static getDerivedStateFromError(error: Error): State {
    const msg = String(error?.message || error || "");
    const isChunk =
      msg.includes("Failed to fetch dynamically imported module") ||
      msg.includes("Loading chunk") ||
      msg.includes("dynamically imported module") ||
      msg.includes("Importing a module script failed") ||
      error.name === "ChunkLoadError";

    return { hasError: true, error, isChunkLoadError: isChunk };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("[PanelErrorBoundary] Caught error:", error, errorInfo);

    // If it is a chunk load error after a deploy, attempt automatic single-time reload
    const isChunk =
      String(error?.message || "").includes("Failed to fetch dynamically imported module") ||
      error.name === "ChunkLoadError";

    if (isChunk && typeof window !== "undefined") {
      try {
        const lastRetry = Number(sessionStorage.getItem(CHUNK_RETRY_KEY) || 0);
        const now = Date.now();
        // If we haven't retried in the last 15 seconds, reload once
        if (now - lastRetry > 15000) {
          sessionStorage.setItem(CHUNK_RETRY_KEY, String(now));
          window.location.reload();
          return;
        }
      } catch {
        /* ignore storage errors */
      }
    }
  }

  handleReload = () => {
    if (typeof window !== "undefined") {
      try {
        sessionStorage.removeItem(CHUNK_RETRY_KEY);
      } catch {
        /* ignore */
      }
      window.location.reload();
    }
  };

  handleGoLogin = () => {
    if (typeof window !== "undefined") {
      window.location.href = "/login";
    }
  };

  render() {
    if (this.state.hasError) {
      const { isChunkLoadError, error } = this.state;
      return (
        <div
          style={{
            minHeight: "100vh",
            display: "grid",
            placeItems: "center",
            padding: "1.5rem",
            background: "var(--bg, #0c0f14)",
            color: "var(--text, #e2e8f0)",
            fontFamily: "system-ui, -apple-system, sans-serif",
            textAlign: "center",
            boxSizing: "border-box",
          }}
        >
          <div
            style={{
              maxWidth: "460px",
              padding: "2rem",
              borderRadius: "16px",
              background: "var(--surface, #181b22)",
              border: "1px solid var(--border, rgba(255, 255, 255, 0.12))",
              boxShadow: "0 12px 32px rgba(0, 0, 0, 0.35)",
            }}
          >
            <div style={{ fontSize: "2.5rem", marginBottom: "0.85rem" }}>
              {isChunkLoadError ? "⚡" : "⚠️"}
            </div>
            <h2 style={{ margin: "0 0 0.5rem", fontSize: "1.25rem", fontWeight: 700 }}>
              {isChunkLoadError
                ? adminT("Панель обновилась")
                : this.props.fallbackTitle ? adminT(this.props.fallbackTitle) : adminT("Ошибка загрузки панели")}
            </h2>
            <p
              style={{
                margin: "0 0 1.5rem",
                color: "var(--muted, #94a3b8)",
                fontSize: "0.9rem",
                lineHeight: 1.5,
              }}
            >
              {isChunkLoadError
                ? adminT("Выпущена новая версия компонентов интерфейса. Требуется перезагрузить страницу, чтобы применить обновления.")
                : error?.message || adminT("Произошла непредвиденная ошибка при отображении раздела.")}
            </p>
            <div style={{ display: "flex", gap: "0.75rem", justifyContent: "center", flexWrap: "wrap" }}>
              <button
                type="button"
                onClick={this.handleReload}
                style={{
                  padding: "0.65rem 1.25rem",
                  borderRadius: "10px",
                  background: "var(--accent, #3b82f6)",
                  color: "#ffffff",
                  border: "none",
                  fontWeight: 600,
                  fontSize: "0.9rem",
                  cursor: "pointer",
                }}
              >
                {adminT("🔄 Обновить страницу")}
              </button>
              <button
                type="button"
                onClick={this.handleGoLogin}
                style={{
                  padding: "0.65rem 1.25rem",
                  borderRadius: "10px",
                  background: "transparent",
                  color: "var(--text, #e2e8f0)",
                  border: "1px solid var(--border, rgba(255, 255, 255, 0.2))",
                  fontWeight: 500,
                  fontSize: "0.9rem",
                  cursor: "pointer",
                }}
              >
                {adminT("На страницу входа")}
              </button>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
