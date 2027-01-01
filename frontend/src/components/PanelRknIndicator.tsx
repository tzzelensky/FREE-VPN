import { useCallback, useEffect, useRef, useState } from "react";
import { fetchPanelRknCheck, type PanelRknCheckDto, type PanelRknStatus } from "../api";
import { adminT, useAdminI18n } from "../i18n/adminI18n";

function statusTone(status: PanelRknStatus | "loading"): "ok" | "warn" | "danger" | "muted" {
  if (status === "ok") return "ok";
  if (status === "unreachable") return "warn";
  if (status === "blocked") return "danger";
  return "muted";
}

function defaultTooltip(status: PanelRknStatus | "loading", data: PanelRknCheckDto | null): string {
  if (status === "loading") return adminT("Проверяем доступность IP панели через enterno.io/rkn…");
  if (!data) return adminT("Проверка доступности IP панели (РКН)");
  return data.target ? `${data.target} — ${data.summary}` : data.summary;
}

export default function PanelRknIndicator() {
  const { t } = useAdminI18n();
  const rootRef = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<PanelRknCheckDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(false);

  const load = useCallback(async (force = false) => {
    setLoading(true);
    try {
      const res = await fetchPanelRknCheck({ force });
      setData(res);
    } catch (e) {
      setData({
        ok: false,
        target: "",
        status: "unknown",
        blocked: false,
        reachableFromRu: null,
        http404Fallback: false,
        summary: t("Не удалось проверить IP"),
        detail: e instanceof Error ? e.message : t("Ошибка сети"),
        registryVerdict: null,
        reason: null,
        authority: null,
        dateAdded: null,
        httpStatusCode: null,
        responseTimeMs: null,
        regions: [],
        checkedAt: new Date().toISOString(),
        cached: false,
        checkUrl: "https://enterno.io/rkn",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (!expanded) return;
    const onPointerDown = (e: PointerEvent) => {
      if (rootRef.current?.contains(e.target as Node)) return;
      setExpanded(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [expanded]);

  if (data?.error === "disabled") return null;

  const effectiveStatus: PanelRknStatus | "loading" = loading && !data ? "loading" : (data?.status ?? "unknown");
  const tone = statusTone(effectiveStatus);
  const tooltip = defaultTooltip(effectiveStatus, data);

  return (
    <div ref={rootRef} className={`home-rkn-indicator home-rkn-indicator--${tone}${expanded ? " is-open" : ""}`}>
      <div className="home-rkn-indicator__drawer" aria-hidden={!expanded}>
        <div className="home-rkn-indicator__content">
          <div className="home-rkn-indicator__line">
            {data?.target ? <span className="home-rkn-indicator__ip">{data.target}</span> : null}
            <span className="home-rkn-indicator__summary">
              {loading && !data ? t("Проверка через enterno.io/rkn…") : (data?.summary ?? t("Нет данных"))}
            </span>
          </div>
          {data?.detail ? (
            <div className="home-rkn-indicator__meta">
              <span className="home-rkn-indicator__detail">{data.detail}</span>
              <a
                href={data.checkUrl || "https://enterno.io/rkn"}
                target="_blank"
                rel="noreferrer"
                className="home-rkn-indicator__link"
                tabIndex={expanded ? 0 : -1}
                onClick={(e) => e.stopPropagation()}
              >
                enterno.io ↗
              </a>
              <button
                type="button"
                className="home-rkn-indicator__recheck"
                tabIndex={expanded ? 0 : -1}
                disabled={loading}
                onClick={(e) => {
                  e.stopPropagation();
                  void load(true);
                }}
              >
                {loading ? t("Проверка…") : t("↻ Обновить")}
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <button
        type="button"
        className="home-rkn-indicator__trigger"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        aria-label={expanded ? t("Скрыть статус IP панели") : t("Показать статус IP панели: {tooltip}", { tooltip })}
        title={tooltip}
      >
        <span className={`home-rkn-indicator__dot${loading ? " is-pulsing" : ""}`} aria-hidden />
      </button>
    </div>
  );
}
