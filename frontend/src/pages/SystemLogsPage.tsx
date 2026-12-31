import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import PageSectionHero from "../components/PageSectionHero";
import {
  clearSystemLogs,
  fetchSystemLogs,
  fetchSystemLogsStats,
  type SystemLogEntryDto,
  type SystemLogsQuery,
  type SystemLogsStatsDto,
} from "../api";
import { useAdminI18n } from "../i18n/adminI18n";
import { SystemLogsHistogram } from "../components/logs/SystemLogsHistogram";
import { SystemLogsFacets, type FacetKey } from "../components/logs/SystemLogsFacets";
import { SystemLogsRowDetail } from "../components/logs/SystemLogsRowDetail";
import "../components/logs/systemLogs.css";

const RANGE_OPTIONS = [
  { key: "15m", label: "15 мин", ms: 15 * 60_000 },
  { key: "1h", label: "1 час", ms: 60 * 60_000 },
  { key: "6h", label: "6 часов", ms: 6 * 60 * 60_000 },
  { key: "24h", label: "24 часа", ms: 24 * 60 * 60_000 },
  { key: "7d", label: "7 дней", ms: 7 * 24 * 60 * 60_000 },
  { key: "30d", label: "30 дней", ms: 30 * 24 * 60 * 60_000 },
] as const;

type RangeKey = (typeof RANGE_OPTIONS)[number]["key"];

const PAGE_LIMIT = 50;
const LIVE_REFRESH_MS = 5000;

function formatTs(iso: string, locale: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const date = d.toLocaleDateString(locale, { day: "2-digit", month: "2-digit" });
  const time = d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const ms = String(d.getMilliseconds()).padStart(3, "0");
  return `${date} ${time}.${ms}`;
}

function statusBadgeClass(code: number | null): string {
  if (code == null) return "elk-badge--debug";
  if (code >= 500) return "elk-badge--error";
  if (code >= 400) return "elk-badge--warn";
  if (code >= 200 && code < 300) return "elk-badge--ok";
  return "elk-badge--info";
}

function levelBadgeClass(level: SystemLogEntryDto["level"]): string {
  if (level === "error") return "elk-badge--error";
  if (level === "warn") return "elk-badge--warn";
  if (level === "debug") return "elk-badge--debug";
  return "elk-badge--info";
}

export default function SystemLogsPage() {
  const { t, lang } = useAdminI18n();
  const locale = lang === "en" ? "en-US" : lang === "de" ? "de-DE" : "ru-RU";
  const navigate = useNavigate();

  const [queryInput, setQueryInput] = useState("");
  const [appliedQuery, setAppliedQuery] = useState("");
  const [rangeKey, setRangeKey] = useState<RangeKey>("24h");
  const [customWindow, setCustomWindow] = useState<{ from: string; to: string } | null>(null);
  const [facetsFilter, setFacetsFilter] = useState<Record<FacetKey, string>>({
    level: "",
    category: "",
    source: "",
    method: "",
    status: "",
  });

  const [items, setItems] = useState<SystemLogEntryDto[]>([]);
  const [nextBeforeId, setNextBeforeId] = useState<number | null>(null);
  const [stats, setStats] = useState<SystemLogsStatsDto | null>(null);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(() => new Set());
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [live, setLive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const buildFilter = useCallback(
    (beforeId?: number): SystemLogsQuery => {
      const now = Date.now();
      const rangeMs = RANGE_OPTIONS.find((r) => r.key === rangeKey)?.ms ?? 24 * 60 * 60_000;
      const from = customWindow?.from ?? new Date(now - rangeMs).toISOString();
      const to = customWindow?.to ?? new Date(now).toISOString();
      return {
        q: appliedQuery || undefined,
        level: facetsFilter.level || undefined,
        category: facetsFilter.category || undefined,
        source: facetsFilter.source || undefined,
        method: facetsFilter.method || undefined,
        status: facetsFilter.status || undefined,
        from,
        to,
        beforeId,
        limit: PAGE_LIMIT,
      };
    },
    [appliedQuery, customWindow, facetsFilter, rangeKey],
  );

  const loadData = useCallback(
    async (opts?: { silent?: boolean }) => {
      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;
      if (!opts?.silent) setLoading(true);
      setError(null);
      try {
        const filter = buildFilter();
        const [logsRes, statsRes] = await Promise.all([
          fetchSystemLogs(filter, ac.signal),
          fetchSystemLogsStats(filter, ac.signal),
        ]);
        if (ac.signal.aborted) return;
        setItems(logsRes.items);
        setNextBeforeId(logsRes.nextBeforeId);
        setStats(statsRes);
      } catch (e) {
        if ((e as { name?: string })?.name === "AbortError") return;
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!opts?.silent && !ac.signal.aborted) setLoading(false);
      }
    },
    [buildFilter],
  );

  useEffect(() => {
    void loadData();
    return () => abortRef.current?.abort();
  }, [loadData]);

  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => {
      void loadData({ silent: true });
    }, LIVE_REFRESH_MS);
    return () => clearInterval(id);
  }, [live, loadData]);

  async function handleLoadMore() {
    if (!nextBeforeId || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await fetchSystemLogs(buildFilter(nextBeforeId));
      setItems((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...res.items.filter((x) => !seen.has(x.id))];
      });
      setNextBeforeId(res.nextBeforeId);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoadingMore(false);
    }
  }

  function handleToggleFacet(key: FacetKey, value: string) {
    setFacetsFilter((prev) => ({ ...prev, [key]: prev[key] === value ? "" : value }));
  }

  function handleToggleExpand(id: number) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleClearAllFilters() {
    setQueryInput("");
    setAppliedQuery("");
    setCustomWindow(null);
    setFacetsFilter({ level: "", category: "", source: "", method: "", status: "" });
  }

  async function handleClearLogs() {
    if (!window.confirm(t("Очистить весь журнал системных логов? Это действие нельзя отменить."))) return;
    try {
      const res = await clearSystemLogs();
      setNotice(`${t("Журнал очищен. Удалено записей:")} ${res.deleted}`);
      setExpandedIds(new Set());
      void loadData();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  function handleExplanationSaved(id: number, explanation: string, model: string, explainedAt: string) {
    setItems((prev) =>
      prev.map((row) =>
        row.id === id
          ? { ...row, aiExplanation: explanation, aiExplanationModel: model, aiExplainedAt: explainedAt }
          : row,
      ),
    );
  }

  const activeChips: Array<{ key: string; value: string; onRemove: () => void }> = [];
  (Object.entries(facetsFilter) as Array<[FacetKey, string]>).forEach(([k, v]) => {
    if (v) activeChips.push({ key: k, value: v, onRemove: () => handleToggleFacet(k, v) });
  });
  if (customWindow) {
    activeChips.push({
      key: "window",
      value: `${new Date(customWindow.from).toLocaleTimeString(locale)}–${new Date(customWindow.to).toLocaleTimeString(locale)}`,
      onRemove: () => setCustomWindow(null),
    });
  }

  return (
    <div className="xray-logs-page elk-page">
      <PageSectionHero
        title={t("Логи системы")}
        helpCards={[
          {
            kicker: "ELK",
            title: t("KQL-поиск и фильтры"),
            text: t("Поддерживает фильтры level:error, category:payments, status:>=400, method:POST, path:/api/users и обычный текст."),
          },
          {
            kicker: "DeepSeek",
            title: t("Объяснение от ИИ"),
            text: t("Раскройте любую строку и нажмите «Объяснение от ИИ», чтобы получить разбор причины и шаги проверки."),
          },
          {
            kicker: "MariaDB",
            title: t("Лёгкое хранение"),
            text: t("Батч-запись в отдельную таблицу без нагрузки на панель, секреты маскируются автоматически."),
          },
        ]}
      >
        {error ? <div className="banner banner--err">{error}</div> : null}
        {notice ? <div className="banner banner--ok">{notice}</div> : null}
      </PageSectionHero>

      <div className="logs-source-tabs-wrap">
        <div className="survey-segmented logs-source-tabs" role="tablist" aria-label={t("Источник логов")}>
          <button
            type="button"
            role="tab"
            className="survey-segmented-btn"
            aria-selected={false}
            onClick={() => navigate("/logs/error?source=ai")}
          >
            <span aria-hidden>🤖</span> {t("AI-помощник")}
          </button>
          <button
            type="button"
            role="tab"
            className="survey-segmented-btn"
            aria-selected={false}
            onClick={() => navigate("/logs/error?source=xray")}
          >
            <span aria-hidden>🛰</span> Xray
          </button>
          <button
            type="button"
            role="tab"
            className="survey-segmented-btn active"
            aria-selected={true}
            onClick={() => navigate("/logs/system")}
          >
            <span aria-hidden>📊</span> {t("Логи системы")}
          </button>
        </div>
      </div>

      <form
        className="elk-toolbar"
        onSubmit={(e) => {
          e.preventDefault();
          setAppliedQuery(queryInput.trim());
        }}
      >
        <div className="elk-kql-wrap">
          <span className="elk-search-icon" aria-hidden>
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3-3" strokeLinecap="round" />
            </svg>
          </span>
          <input
            type="text"
            className="elk-kql-input"
            value={queryInput}
            onChange={(e) => setQueryInput(e.target.value)}
            placeholder={t("level:error category:payments status:>=400 или текст…")}
            aria-label={t("Поиск и фильтрация логов")}
          />
          {queryInput ? (
            <button
              type="button"
              className="elk-kql-clear"
              aria-label={t("Очистить поиск")}
              onClick={() => {
                setQueryInput("");
                setAppliedQuery("");
              }}
            >
              ×
            </button>
          ) : null}
        </div>

        <div className="elk-toolbar-actions">
          <select
            className="elk-select"
            value={rangeKey}
            aria-label={t("Период времени")}
            onChange={(e) => {
              setRangeKey(e.target.value as RangeKey);
              setCustomWindow(null);
            }}
          >
            {RANGE_OPTIONS.map((r) => (
              <option key={r.key} value={r.key}>
                {t(r.label)}
              </option>
            ))}
          </select>
          <button type="submit" className="btn primary elk-toolbar-btn">
            {t("Найти")}
          </button>
          <button
            type="button"
            className={`elk-live-btn${live ? " is-active" : ""}`}
            onClick={() => setLive((v) => !v)}
            aria-pressed={live}
            title={live ? t("Автообновление включено (каждые 5 с)") : t("Включить автообновление каждые 5 с")}
          >
            <span className="elk-live-dot" aria-hidden />
            Live
          </button>
          <button
            type="button"
            className="elk-icon-btn"
            disabled={loading}
            onClick={() => void loadData()}
            title={t("Обновить")}
            aria-label={t("Обновить")}
          >
            <svg
              viewBox="0 0 24 24"
              width="16"
              height="16"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className={loading ? "elk-spin" : undefined}
              aria-hidden
            >
              <path d="M21 12a9 9 0 1 1-2.64-6.36" strokeLinecap="round" />
              <path d="M21 3v6h-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <button
            type="button"
            className="elk-icon-btn elk-icon-btn--danger"
            onClick={() => void handleClearLogs()}
            title={t("Очистить журнал")}
            aria-label={t("Очистить журнал")}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>
      </form>

      {activeChips.length > 0 ? (
        <div className="elk-chips" aria-label={t("Активные фильтры")}>
          {activeChips.map((chip) => (
            <span key={`${chip.key}:${chip.value}`} className="elk-chip">
              <span className="elk-chip__key">{chip.key}:</span>
              <span>{chip.value}</span>
              <button
                type="button"
                className="elk-chip__remove"
                aria-label={`${t("Удалить фильтр")} ${chip.key}:${chip.value}`}
                onClick={chip.onRemove}
              >
                ×
              </button>
            </span>
          ))}
          <button type="button" className="btn btn-sm ghost" onClick={handleClearAllFilters}>
            {t("Сбросить всё")}
          </button>
        </div>
      ) : null}

      <div className="elk-layout">
        <SystemLogsFacets
          facets={stats?.facets ?? null}
          active={facetsFilter}
          onToggle={handleToggleFacet}
        />

        <div className="elk-main">
          <SystemLogsHistogram
            buckets={stats?.histogram ?? []}
            bucketMs={stats?.bucketMs ?? 3_600_000}
            totalInRange={stats?.totalInRange ?? items.length}
            storageMode={stats?.storageMode ?? "memory"}
            retentionDays={stats?.retentionDays ?? 30}
            onSelectBucket={(from, to) => setCustomWindow({ from, to })}
          />

          <section className="elk-card" aria-label={t("Список событий")}>
            <div className="elk-table-wrap">
              <table className="elk-table">
                <thead>
                  <tr>
                    <th style={{ width: 28 }} aria-label={t("Раскрыть")} />
                    <th>{t("Время")}</th>
                    <th>{t("Уровень")}</th>
                    <th>{t("Категория")}</th>
                    <th>{t("Статус")}</th>
                    <th>{t("Актор")}</th>
                    <th>{t("Событие / описание")}</th>
                    <th style={{ textAlign: "right" }}>{t("мс")}</th>
                  </tr>
                </thead>
                <tbody>
                  {loading && items.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="elk-empty">
                        <p className="elk-empty__title">{t("Загрузка логов…")}</p>
                      </td>
                    </tr>
                  ) : items.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="elk-empty">
                        <p className="elk-empty__title">{t("Событий не найдено")}</p>
                        <p className="elk-empty__sub">
                          {t("Измените фильтр или расширьте диапазон времени.")}
                        </p>
                      </td>
                    </tr>
                  ) : (
                    items.map((row) => {
                      const open = expandedIds.has(row.id);
                      return (
                        <Fragment key={row.id}>
                          <tr
                            className={`elk-row${open ? " is-expanded" : ""}`}
                            onClick={() => handleToggleExpand(row.id)}
                          >
                            <td>
                              <button
                                type="button"
                                className={`elk-chevron${open ? " is-open" : ""}`}
                                aria-expanded={open}
                                aria-label={open ? t("Свернуть запись") : t("Раскрыть запись")}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleToggleExpand(row.id);
                                }}
                              >
                                ›
                              </button>
                            </td>
                            <td className="elk-mono">{formatTs(row.createdAt, locale)}</td>
                            <td>
                              <span className={`elk-badge ${levelBadgeClass(row.level)}`}>{row.level}</span>
                            </td>
                            <td>
                              <span className="elk-badge elk-badge--cat">{row.category}</span>
                            </td>
                            <td>
                              {row.statusCode != null ? (
                                <span className={`elk-badge ${statusBadgeClass(row.statusCode)}`}>
                                  {row.method ? `${row.method} ` : ""}
                                  {row.statusCode}
                                </span>
                              ) : (
                                <span className="elk-mono" style={{ color: "var(--muted)" }}>
                                  {row.source}
                                </span>
                              )}
                            </td>
                            <td className="elk-mono">
                              {row.actorId ?? row.actorType ?? "—"}
                            </td>
                            <td className="elk-msg-cell">{row.message}</td>
                            <td className="elk-mono" style={{ textAlign: "right", color: "var(--muted)" }}>
                              {row.durationMs != null ? row.durationMs : "—"}
                            </td>
                          </tr>
                          {open ? (
                            <tr>
                              <td colSpan={8} className="elk-detail-cell">
                                <SystemLogsRowDetail
                                  entry={row}
                                  onFilter={(k, v) => handleToggleFacet(k, v)}
                                  onExplanationSaved={handleExplanationSaved}
                                />
                              </td>
                            </tr>
                          ) : null}
                        </Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            <div className="elk-footer">
              <span>
                {t("Показано")}: {items.length}
                {stats ? ` / ${stats.totalInRange.toLocaleString(locale)}` : ""}
              </span>
              {nextBeforeId ? (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={loadingMore}
                  onClick={() => void handleLoadMore()}
                >
                  {loadingMore ? t("Загрузка…") : t("Загрузить ещё 50")}
                </button>
              ) : (
                <span>{t("Конец списка")}</span>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
