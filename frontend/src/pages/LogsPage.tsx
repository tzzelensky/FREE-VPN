import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import PageSectionHero from "../components/PageSectionHero";
import TablePaginationControl from "../components/TablePaginationControl";
import { slicePageRows } from "../lib/paginationHelper";
import {
  clearAiLogs,
  clearServerXrayLogs,
  fetchAiLogs,
  fetchServerXrayLogs,
  listServers,
  patchServerXrayLogLevel,
  type AiLogEntryDto,
  type ServerDto,
  type XrayLogLevel,
  type XrayLogStreamDto,
  type XrayLogsSnapshotDto,
} from "../api";
import { usePanelTabParam } from "../lib/panelTabRoute";
import { adminT, useAdminI18n } from "../i18n/adminI18n";

const LOG_LEVELS: XrayLogLevel[] = ["none", "error", "warning", "info", "debug"];
const TAIL_LINES = 300;
const AUTO_REFRESH_MS = 6000;
const LS_SERVER = "xray_logs_server_id";
const LS_AUTO = "xray_logs_auto_refresh";
const LS_SOURCE = "panel_logs_source";

const LOG_TABS = ["error", "access"] as const;
type LogSource = "ai" | "xray";
type LogStreamKind = (typeof LOG_TABS)[number];

const LOG_HINT_BY_KIND: Record<string, string> = {
  error: "Ошибка Xray ([Error]) — запрос или обработчик завершился сбоем.",
  warning: "Предупреждение ([Warning]) — не фатально, но стоит проверить.",
  failed: "Операция failed — обычно сбой соединения, маршрута или рукопожатия.",
  rejected: "Соединение rejected — клиент или outbound отклонил сессию.",
  timeout: "Таймаут (timeout / i/o timeout) — удалённая сторона не ответила вовремя.",
  handshake: "Проблема handshake — сбой TLS/REALITY на этапе рукопожатия.",
  tls: "Событие TLS — шифрование, сертификат или обрыв TLS-сессии.",
  reality: "Событие REALITY — маскировка/проверка Reality не прошла или логируется.",
  dns: "DNS: не удалось разрешить имя (no such host / NXDOMAIN).",
  refused: "Connection refused — порт закрыт или сервис на цели не слушает.",
  eof: "EOF — удалённая сторона закрыла соединение.",
  accepted: "Accepted — входящее соединение принято (нормальный access).",
  proxy: "Строка proxy/… — трафик ушёл в outbound (нормальный access).",
};

function readLogSource(): LogSource {
  if (typeof localStorage === "undefined") return "ai";
  const v = localStorage.getItem(LS_SOURCE);
  return v === "xray" ? "xray" : "ai";
}

const MASK_RE =
  /(\*{8,}|\[masked\]|(?:\*{4}-){3}\*{4}|\*{8}-\*{4}-\*{4}-\*{4}-\*{12})/g;

function isMaskedPart(part: string): boolean {
  return /(\*{8,}|\[masked\]|(?:\*{4}-){3}\*{4}|\*{8}-\*{4}-\*{4}-\*{4}-\*{12})/.test(part);
}

function hintForKinds(kinds: string[]): string | undefined {
  for (const k of kinds) {
    const h = LOG_HINT_BY_KIND[k];
    if (h) return h;
  }
  return undefined;
}

function IconServer() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <rect x="2" y="3" width="20" height="6" rx="1.5" />
      <rect x="2" y="11" width="20" height="6" rx="1.5" />
      <circle cx="6" cy="6" r="1" fill="currentColor" stroke="none" />
      <circle cx="6" cy="14" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

function IconSliders() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M4 6h16M4 12h10M4 18h6" strokeLinecap="round" />
      <circle cx="16" cy="12" r="2" />
      <circle cx="20" cy="18" r="2" />
      <circle cx="8" cy="6" r="2" />
    </svg>
  );
}

function IconRefresh({ spin }: { spin?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      className={spin ? "xray-icon-spin" : undefined}
      aria-hidden
    >
      <path d="M21 12a9 9 0 1 1-2.64-6.36" strokeLinecap="round" />
      <path d="M21 3v6h-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconCopy() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function IconTrash() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function IconSearch() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3-3" strokeLinecap="round" />
    </svg>
  );
}

function IconEmpty() {
  return (
    <svg viewBox="0 0 64 64" width="48" height="48" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
      <rect x="12" y="8" width="40" height="48" rx="4" opacity="0.35" />
      <path d="M22 22h20M22 30h14M22 38h18" strokeLinecap="round" opacity="0.5" />
      <circle cx="46" cy="46" r="12" fill="var(--surface)" stroke="currentColor" />
      <path d="M41 46l3 3 6-7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function lineLevelClass(line: string): string {
  if (/\[ERROR\]|\berror\b/i.test(line)) return "xray-log-lvl-error";
  if (/\[WARNING\]|\bwarning\b/i.test(line)) return "xray-log-lvl-warn";
  if (/\[INFO\]|200 OK|\baccepted\b/i.test(line)) return "xray-log-lvl-info";
  return "";
}

function LogLineContent({ line }: { line: string }) {
  const { t } = useAdminI18n();
  const [revealed, setRevealed] = useState<Set<number>>(() => new Set());
  const parts = line.split(MASK_RE);

  if (parts.length === 1) return <>{line || "\u00a0"}</>;

  let maskIdx = 0;
  return (
    <>
      {parts.map((part, i) => {
        if (!part) return null;
        if (isMaskedPart(part)) {
          const idx = maskIdx++;
          const open = revealed.has(idx);
          return (
            <button
              key={i}
              type="button"
              className={`xray-log-secret${open ? " is-revealed" : ""}`}
              title={open ? t("Секрет замаскирован сервером") : t("Нажмите, чтобы показать маску")}
              onClick={() =>
                setRevealed((prev) => {
                  const next = new Set(prev);
                  if (next.has(idx)) next.delete(idx);
                  else next.add(idx);
                  return next;
                })
              }
            >
              {part}
            </button>
          );
        }
        return <span key={i}>{part}</span>;
      })}
    </>
  );
}

function highlightSearch(text: string, query: string): ReactNode {
  if (!query.trim()) return text;
  const q = query.trim();
  const lower = text.toLowerCase();
  const needle = q.toLowerCase();
  const nodes: React.ReactNode[] = [];
  let pos = 0;
  let idx = lower.indexOf(needle, pos);
  while (idx !== -1) {
    if (idx > pos) nodes.push(text.slice(pos, idx));
    nodes.push(
      <mark key={idx} className="xray-log-search-hit">
        {text.slice(idx, idx + q.length)}
      </mark>,
    );
    pos = idx + q.length;
    idx = lower.indexOf(needle, pos);
  }
  if (pos < text.length) nodes.push(text.slice(pos));
  return nodes;
}

function LogSearchControl({
  value,
  onChange,
  inputRef,
  placeholder,
  open,
  onOpenChange,
}: {
  value: string;
  onChange: (v: string) => void;
  inputRef: React.RefObject<HTMLInputElement>;
  placeholder: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useAdminI18n();
  useEffect(() => {
    if (open) {
      const timer = window.setTimeout(() => inputRef.current?.focus(), 180);
      return () => window.clearTimeout(timer);
    }
  }, [open, inputRef]);

  return (
    <div className={`xray-log-search-wrap${open ? " is-open" : ""}`}>
      <button
        type="button"
        className="ghost xray-log-search-toggle"
        aria-label={t("Поиск по логам")}
        aria-expanded={open}
        title={t("Поиск (Ctrl+F)")}
        onClick={() => onOpenChange(!open)}
      >
        <IconSearch />
      </button>
      <div className="xray-log-search-panel" aria-hidden={!open}>
        <input
          ref={inputRef}
          type="search"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          aria-label={placeholder}
          tabIndex={open ? 0 : -1}
          onBlur={() => {
            if (!value.trim()) onOpenChange(false);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              if (value) onChange("");
              else {
                onOpenChange(false);
                (e.target as HTMLInputElement).blur();
              }
            }
          }}
        />
      </div>
    </div>
  );
}

function LogTerminal({
  stream,
  search,
  tailHint,
  maxLines = 50,
  onMaxLinesChange,
}: {
  stream: XrayLogStreamDto;
  search: string;
  tailHint: string;
  maxLines: number;
  onMaxLinesChange: (lines: number) => void;
}) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [customInput, setCustomInput] = useState<string>("");
  const q = search.trim().toLowerCase();

  const matchingLines = useMemo(() => {
    if (!q) return stream.lines.map((line, i) => ({ line, i }));
    return stream.lines
      .map((line, i) => ({ line, i }))
      .filter(({ line }) => line.toLowerCase().includes(q));
  }, [stream.lines, q]);

  // Apply maxLines limit strictly in range 1..50
  const safeMaxLines = Math.max(1, Math.min(50, Number.isFinite(maxLines) ? maxLines : 50));
  const visibleLines = useMemo(() => {
    if (matchingLines.length <= safeMaxLines) return matchingLines;
    return matchingLines.slice(-safeMaxLines);
  }, [matchingLines, safeMaxLines]);

  useEffect(() => {
    const el = bodyRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [visibleLines.length, search]);

  const isEmpty = stream.status === "ok" && stream.lines.length === 0;
  const isFilteredEmpty = stream.status === "ok" && stream.lines.length > 0 && visibleLines.length === 0;

  return (
    <>
      <div ref={bodyRef} className="xray-terminal-body" style={{ maxHeight: "min(55vh, 480px)" }}>
        {stream.status === "ok" && stream.lines.length > 0 ? (
          visibleLines.map(({ line, i }) => {
            const kinds = stream.highlights[i] ?? [];
            const hl = kinds.map((k) => `xray-log-hl-${k}`).join(" ");
            const lvl = lineLevelClass(line);
            const tip = hintForKinds(kinds);
            const cls = ["xray-log-line", hl, lvl].filter(Boolean).join(" ");
            return (
              <div key={i} className={cls} title={tip}>
                <span className="xray-line-num">{i + 1}</span>
                {q ? highlightSearch(line, search) : <LogLineContent line={line} />}
              </div>
            );
          })
        ) : isEmpty ? (
          <div className="xray-log-empty">
            <IconEmpty />
            <p className="xray-log-empty-title">{adminT("Здесь пока ничего нет")}</p>
            <p className="xray-log-empty-sub">{adminT("Логи отсутствуют или файл пуст")}</p>
          </div>
        ) : isFilteredEmpty ? (
          <div className="xray-log-empty">
            <IconSearch />
            <p className="xray-log-empty-title">{adminT("Ничего не найдено")}</p>
            <p className="xray-log-empty-sub">{adminT("Попробуйте другой запрос")}</p>
          </div>
        ) : (
          <div className="xray-log-empty xray-log-empty--muted">
            <p className="xray-log-empty-title">{stream.message ?? stream.status}</p>
          </div>
        )}
      </div>

      <div className="xray-terminal-footer" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "0.5rem" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "0.65rem", flexWrap: "wrap" }}>
          <span>{tailHint}</span>
          <div className="table-pagination-ctrl__size-picker" style={{ marginLeft: "0.35rem" }}>
            <span className="table-pagination-ctrl__size-label">{adminT("Строк:")}</span>
            <div className="xray-line-filter-chips" role="group" aria-label={adminT("Ограничение количества строк")}>
              {[10, 25, 50].map((n) => (
                <button
                  key={n}
                  type="button"
                  className={`xray-line-filter-btn${safeMaxLines === n ? " is-active" : ""}`}
                  onClick={() => onMaxLinesChange(n)}
                >
                  {n}
                </button>
              ))}
            </div>
            <input
              type="number"
              min={1}
              max={50}
              className="table-pagination-ctrl__size-input"
              value={customInput !== "" ? customInput : safeMaxLines}
              title={adminT("Лимит строк от 1 до 50")}
              aria-label={adminT("Лимит строк терминала от 1 до 50")}
              onChange={(e) => {
                const val = e.target.value;
                setCustomInput(val);
                const n = parseInt(val, 10);
                if (Number.isFinite(n) && n >= 1 && n <= 50) {
                  onMaxLinesChange(n);
                }
              }}
              onBlur={() => setCustomInput("")}
            />
          </div>
        </div>

        {stream.path ? (
          <span className="xray-terminal-footer-path" title={stream.path}>
            {stream.path}
          </span>
        ) : null}
      </div>
    </>
  );
}

function mergeStreamSnapshot(
  prev: XrayLogsSnapshotDto | null,
  next: XrayLogsSnapshotDto,
  stream: LogStreamKind | "both",
): XrayLogsSnapshotDto {
  if (!prev || stream === "both") return next;
  return {
    ...next,
    access: stream === "access" ? next.access : prev.access,
    error: stream === "error" ? next.error : prev.error,
  };
}

export default function LogsPage() {
  const { t, lang } = useAdminI18n();
  const locale = lang === "en" ? "en-US" : lang === "de" ? "de-DE" : "ru-RU";
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [source, setSource] = useState<LogSource>(() => {
    const q = searchParams.get("source");
    if (q === "xray" || q === "ai") return q;
    return readLogSource();
  });

  const [servers, setServers] = useState<ServerDto[]>([]);
  const [serverId, setServerId] = useState<number | "">(() => {
    const q = Number(searchParams.get("server"));
    if (Number.isFinite(q) && q > 0) return q;
    const saved = typeof localStorage !== "undefined" ? Number(localStorage.getItem(LS_SERVER)) : NaN;
    return Number.isFinite(saved) && saved > 0 ? saved : "";
  });

  const [snapshot, setSnapshot] = useState<XrayLogsSnapshotDto | null>(null);
  const [aiEntries, setAiEntries] = useState<AiLogEntryDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [levelBusy, setLevelBusy] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(
    () => typeof localStorage !== "undefined" && localStorage.getItem(LS_AUTO) === "1",
  );
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [copyFlash, setCopyFlash] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const { tab: activeTab, setTab: setActiveTab } = usePanelTabParam("/logs", LOG_TABS);
  const [search, setSearch] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const prefetchAbortRef = useRef<AbortController | null>(null);
  const serverIdRef = useRef(serverId);
  serverIdRef.current = serverId;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;

  // AI Logs Pagination state (1..50 rows)
  const [aiPage, setAiPage] = useState(1);
  const [aiPageSize, setAiPageSize] = useState(25);

  // Xray terminal max lines limit (1..50 rows)
  const [xrayMaxLines, setXrayMaxLines] = useState(50);

  useEffect(() => {
    const src = searchParams.get("source");
    const sidRaw = searchParams.get("server");
    let changed = false;
    if (src === "xray" || src === "ai") {
      setSource(src);
      localStorage.setItem(LS_SOURCE, src);
      changed = true;
    }
    if (sidRaw) {
      const sid = Number(sidRaw);
      if (Number.isFinite(sid) && sid > 0) {
        setServerId(sid);
        localStorage.setItem(LS_SERVER, String(sid));
        changed = true;
      }
    }
    if (changed && (src || sidRaw)) {
      const next = new URLSearchParams(searchParams);
      next.delete("source");
      next.delete("server");
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const loadServers = useCallback(async () => {
    const list = await listServers();
    setServers(list);
    const saved = Number(localStorage.getItem(LS_SERVER));
    const pick =
      list.find((s) => s.id === saved)?.id ??
      list.find((s) => s.vless_deployed)?.id ??
      list[0]?.id;
    if (pick) setServerId(pick);
  }, []);

  const loadAiLogs = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setMsg(null);
    try {
      const data = await fetchAiLogs(300);
      setAiEntries(data.entries);
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  const loadLogs = useCallback(
    async (opts?: { silent?: boolean; stream?: LogStreamKind | "both"; prefetchOther?: boolean }) => {
      const sid = serverIdRef.current;
      if (!sid || typeof sid !== "number") return;
      const silent = opts?.silent ?? false;
      const stream = opts?.stream ?? activeTabRef.current;
      const prefetchOther = opts?.prefetchOther ?? stream !== "both";

      abortRef.current?.abort();
      const ac = new AbortController();
      abortRef.current = ac;

      if (!silent) setLoading(true);
      if (!silent) setMsg(null);

      try {
        const data = await fetchServerXrayLogs(sid, TAIL_LINES, { stream, signal: ac.signal });
        if (ac.signal.aborted || serverIdRef.current !== sid) return;
        setSnapshot((prev) => mergeStreamSnapshot(prev, data, stream));

        if (prefetchOther && stream !== "both") {
          const other: LogStreamKind = stream === "error" ? "access" : "error";
          prefetchAbortRef.current?.abort();
          const pac = new AbortController();
          prefetchAbortRef.current = pac;
          void fetchServerXrayLogs(sid, TAIL_LINES, { stream: other, signal: pac.signal })
            .then((otherData) => {
              if (pac.signal.aborted || serverIdRef.current !== sid) return;
              setSnapshot((prev) => mergeStreamSnapshot(prev, otherData, other));
            })
            .catch(() => {});
        }
      } catch (e) {
        if (ac.signal.aborted) return;
        const name = e instanceof Error ? e.name : "";
        if (name === "AbortError") return;
        setMsg({ type: "err", text: String(e) });
      } finally {
        if (!silent && !ac.signal.aborted) setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    localStorage.setItem(LS_SOURCE, source);
  }, [source]);

  useEffect(() => {
    if (source === "xray") {
      loadServers().catch((e) => setMsg({ type: "err", text: String(e) }));
    } else {
      loadAiLogs().catch((e) => setMsg({ type: "err", text: String(e) }));
    }
  }, [source, loadServers, loadAiLogs]);

  useEffect(() => {
    if (source !== "xray") return;
    if (typeof serverId === "number") {
      localStorage.setItem(LS_SERVER, String(serverId));
      setSnapshot(null);
      void loadLogs({ stream: activeTabRef.current, prefetchOther: true });
    }
    return () => {
      abortRef.current?.abort();
      prefetchAbortRef.current?.abort();
    };
  }, [source, serverId, loadLogs]);

  useEffect(() => {
    if (source !== "xray" || typeof serverId !== "number" || !snapshot) return;
    const stream = activeTab === "error" ? snapshot.error : snapshot.access;
    const notFetched = stream.message === "Не запрошен.";
    if (notFetched) {
      void loadLogs({ silent: true, stream: activeTab, prefetchOther: false });
    }
  }, [activeTab, source, serverId, snapshot, loadLogs]);

  useEffect(() => {
    localStorage.setItem(LS_AUTO, autoRefresh ? "1" : "0");
    if (!autoRefresh) return;

    const tick = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      if (source === "ai") {
        loadAiLogs(true).catch(() => {});
        return;
      }
      if (typeof serverIdRef.current !== "number") return;
      void loadLogs({ silent: true, stream: activeTabRef.current, prefetchOther: false });
    };

    const t = window.setInterval(tick, AUTO_REFRESH_MS);
    const onVis = () => {
      if (document.visibilityState === "visible") tick();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [autoRefresh, source, loadLogs, loadAiLogs]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setSearchOpen(true);
        window.setTimeout(() => searchRef.current?.focus(), 180);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  async function onLevelChange(level: XrayLogLevel) {
    if (typeof serverId !== "number") return;
    setLevelBusy(true);
    setMsg(null);
    try {
      const data = await patchServerXrayLogLevel(serverId, level);
      setSnapshot(data);
      setMsg({ type: "ok", text: t("Уровень логирования: {level}. Конфиг сохранён, Xray перезапущен.", { level }) });
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setLevelBusy(false);
    }
  }

  async function onClear() {
    if (source === "ai") {
      if (!window.confirm(t("Очистить журнал AI-диалогов?"))) return;
      setLoading(true);
      setMsg(null);
      try {
        const r = await clearAiLogs();
        setAiEntries([]);
        setMsg({ type: "ok", text: t("Очищено записей AI: {count}", { count: r.cleared }) });
      } catch (e) {
        setMsg({ type: "err", text: String(e) });
      } finally {
        setLoading(false);
      }
      return;
    }
    if (typeof serverId !== "number") return;
    if (!window.confirm(t("Очистить access и error логи на сервере?"))) return;
    setLoading(true);
    setMsg(null);
    try {
      const r = await clearServerXrayLogs(serverId, ["access", "error"]);
      setSnapshot(r.snapshot);
      const parts = [];
      if (r.cleared.length) parts.push(t("очищено: {count}", { count: r.cleared.length }));
      if (r.errors.length) parts.push(t("ошибки: {errors}", { errors: r.errors.join("; ") }));
      setMsg({ type: r.errors.length ? "err" : "ok", text: parts.join(" · ") || t("Готово.") });
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setLoading(false);
    }
  }

  function copyLogs() {
    if (source === "ai") {
      const text = filteredAi
        .map((e) => {
          const who = e.username ? `@${e.username}` : `tg:${e.tgUserId}`;
          const status = e.ok ? "OK" : "ERR";
          return `[${new Date(e.ts).toISOString()}] ${status} ${who} model=${e.model} ${e.latencyMs}ms\n> ${e.prompt}\n< ${e.ok ? e.reply ?? "" : e.error ?? ""}`;
        })
        .join("\n\n");
      void navigator.clipboard.writeText(text || t("(пусто)")).then(
        () => setCopyFlash({ type: "ok", text: t("Логи AI скопированы в буфер обмена.") }),
        () => setCopyFlash({ type: "err", text: t("Не удалось скопировать.") }),
      );
      return;
    }
    if (!snapshot) return;
    const chunks: string[] = [];
    const push = (label: string, stream: XrayLogStreamDto) => {
      chunks.push(`=== ${label} ===`);
      if (stream.status === "ok" && stream.lines.length) {
        chunks.push(stream.lines.join("\n"));
      } else {
        chunks.push(stream.message ?? stream.status);
      }
      chunks.push("");
    };
    push("Error log", snapshot.error);
    push("Access log", snapshot.access);
    const text = chunks.join("\n").trim();
    void navigator.clipboard.writeText(text).then(
      () => setCopyFlash({ type: "ok", text: t("Логи сервера скопированы в буфер обмена.") }),
      () => setCopyFlash({ type: "err", text: t("Не удалось скопировать.") }),
    );
  }

  function copyIndividualAiLog(e: AiLogEntryDto) {
    const who = e.username ? `@${e.username}` : `tg:${e.tgUserId}`;
    const status = e.ok ? "OK" : "ERR";
    const text = `[${new Date(e.ts).toLocaleString(locale)}] ${status} ${who} model=${e.model} ${e.latencyMs}ms\n${t("Запрос:")} ${e.prompt}\n${t("Ответ:")} ${e.ok ? e.reply ?? "" : e.error ?? ""}`;
    void navigator.clipboard.writeText(text).then(
      () => setCopyFlash({ type: "ok", text: t("Диалог скопирован.") }),
      () => setCopyFlash({ type: "err", text: t("Не удалось скопировать.") }),
    );
  }

  const filteredAi = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return aiEntries;
    return aiEntries.filter((e) => {
      const hay = `${e.prompt} ${e.reply ?? ""} ${e.error ?? ""} ${e.username ?? ""} ${e.tgUserId} ${e.model}`.toLowerCase();
      return hay.includes(q);
    });
  }, [aiEntries, search]);

  useEffect(() => {
    setAiPage(1);
  }, [search, aiPageSize]);

  // Paginated AI entries (1..50 rows per page limit!)
  const pagedAiEntries = useMemo(() => {
    return slicePageRows(filteredAi, aiPage, aiPageSize);
  }, [filteredAi, aiPage, aiPageSize]);

  const aiOkCount = useMemo(() => filteredAi.filter((e) => e.ok).length, [filteredAi]);
  const aiErrCount = useMemo(() => filteredAi.filter((e) => !e.ok).length, [filteredAi]);

  const logLevel = snapshot?.log.loglevel ?? "warning";
  const loggingOff = logLevel === "none";
  const activeStream = snapshot
    ? activeTab === "error"
      ? snapshot.error
      : snapshot.access
    : null;
  const tailHint =
    t("Секреты маскируются · наведите на подсвеченную строку — подсказка");

  return (
    <>
      <div className="xray-logs-page">
        <PageSectionHero
          title={t("Логи и аудит")}
          helpCards={[
            {
              kicker: "AI",
              title: t("AI-помощник"),
              text: t("Журнал диалогов пользователей с Gemini в Telegram-боте с ограничением строк 1–50."),
            },
            {
              kicker: "Xray",
              title: "Access / Error",
              text: t("Просмотр access и error логов на VPN-серверах с переключением loglevel."),
            },
            {
              kicker: t("Режимы"),
              title: t("Поиск и экспорт"),
              text: t("Быстрый поиск, автообновление каждые 6 секунд и копирование в буфер."),
            },
          ]}
        >
          {msg ? <div className={`banner banner--${msg.type}`}>{msg.text}</div> : null}
        </PageSectionHero>

        {/* Source Segmented Switcher */}
        <div className="logs-source-tabs-wrap">
          <div className="survey-segmented logs-source-tabs" role="tablist" aria-label={t("Источник логов")}>
            <button
              type="button"
              role="tab"
              className={`survey-segmented-btn${source === "ai" ? " active" : ""}`}
              aria-selected={source === "ai"}
              onClick={() => setSource("ai")}
            >
              <span aria-hidden>🤖</span> {t("AI-помощник")} ({aiEntries.length})
            </button>
            <button
              type="button"
              role="tab"
              className={`survey-segmented-btn${source === "xray" ? " active" : ""}`}
              aria-selected={source === "xray"}
              onClick={() => setSource("xray")}
            >
              <span aria-hidden>🛡️</span> {t("Серверы Xray")} {servers.length > 0 ? `(${servers.length})` : ""}
            </button>
            <button
              type="button"
              role="tab"
              className="survey-segmented-btn"
              aria-selected={false}
              onClick={() => navigate("/logs/system")}
            >
              <span aria-hidden>📊</span> {t("Логи системы")}
            </button>
          </div>
        </div>

        {/* Main Toolbar */}
        <div className="xray-logs-toolbar card">
          <div className="xray-logs-toolbar-main">
            {source === "xray" ? (
              <>
                <label className="xray-select-wrap">
                  <span className="xray-select-icon" aria-hidden>
                    <IconServer />
                  </span>
                  <select
                    className="xray-select"
                    value={serverId}
                    onChange={(e) => setServerId(e.target.value ? Number(e.target.value) : "")}
                    disabled={loading || levelBusy}
                    aria-label={t("Сервер")}
                  >
                    <option value="">{t("— Выберите сервер —")}</option>
                    {servers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name || s.host} ({s.host})
                        {s.vless_deployed ? "" : ` · ${t("не развёрнут")}`}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="xray-select-wrap">
                  <span className="xray-select-icon" aria-hidden>
                    <IconSliders />
                  </span>
                  <select
                    className="xray-select"
                    value={logLevel}
                    onChange={(e) => void onLevelChange(e.target.value as XrayLogLevel)}
                    disabled={!serverId || loading || levelBusy}
                    title={t("Сохраняет конфиг и перезапускает Xray")}
                    aria-label={t("Уровень логирования")}
                  >
                    {LOG_LEVELS.map((l) => (
                      <option key={l} value={l}>
                        {t("Уровень: {level}", { level: l })}
                      </option>
                    ))}
                  </select>
                </label>

                {loggingOff ? (
                  <span className="pill warn xray-logs-badge-warn">{t("Логирование выключено")}</span>
                ) : null}
              </>
            ) : (
              <span className="pill muted">{t("Всего записей AI: {count}", { count: aiEntries.length })}</span>
            )}
          </div>

          <div className="xray-logs-toolbar-actions">
            <div className="xray-logs-refresh-group">
              <button
                type="button"
                className="btn xray-btn-primary"
                onClick={() =>
                  void (source === "ai"
                    ? loadAiLogs()
                    : loadLogs({ stream: activeTab, prefetchOther: true }))
                }
                disabled={loading || (source === "xray" && !serverId)}
              >
                <IconRefresh spin={loading} />
                {loading ? t("Загрузка…") : t("Обновить")}
              </button>
              <div className="xray-auto-switch">
                <button
                  type="button"
                  className={`toggle toggle-sm ${autoRefresh ? "on" : ""}`}
                  aria-pressed={autoRefresh}
                  aria-label={t("Автообновление")}
                  disabled={source === "xray" && !serverId}
                  onClick={() => setAutoRefresh((v) => !v)}
                />
                <span className="xray-auto-switch-label">{t("Авто ({sec} с)", { sec: AUTO_REFRESH_MS / 1000 })}</span>
              </div>
            </div>

            <button
              type="button"
              className="btn btn-secondary xray-btn-icon"
              onClick={copyLogs}
              disabled={source === "ai" ? filteredAi.length === 0 : !snapshot}
            >
              <IconCopy />
              {t("Скопировать")}
            </button>
            <button
              type="button"
              className="btn btn-danger xray-btn-icon"
              onClick={() => void onClear()}
              disabled={loading || (source === "xray" && !serverId)}
            >
              <IconTrash />
              {t("Очистить")}
            </button>
          </div>
          {copyFlash ? (
            <div className={`banner banner--${copyFlash.type}`} role="status" style={{ marginTop: "0.65rem", width: "100%" }}>
              {copyFlash.text}
            </div>
          ) : null}
        </div>

        {/* AI LOGS VIEW (BOUNDED REPORT WITH 1-50 ROWS LIMIT) */}
        {source === "ai" ? (
          <div className="report-table-card">
            <div className="daily-gift-filters-bar" style={{ justifyContent: "space-between" }}>
              <div style={{ flex: 1, maxWidth: "420px" }}>
                <input
                  type="search"
                  placeholder={t("Поиск по тексту запроса, ответу или пользователю…")}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>

              {search ? (
                <button type="button" className="ghost" onClick={() => setSearch("")}>
                  {t("Сбросить поиск")}
                </button>
              ) : null}
            </div>

            <div className="ai-logs-stats-row">
              <span>
                {t("Всего найдено:")} <strong>{filteredAi.length}</strong>
              </span>
              <span>·</span>
              <span style={{ color: "var(--ok)" }}>
                {t("Успешно:")} <strong>{aiOkCount}</strong>
              </span>
              <span>·</span>
              <span style={{ color: "var(--danger)" }}>
                {t("Ошибок:")} <strong>{aiErrCount}</strong>
              </span>
            </div>

            {filteredAi.length === 0 ? (
              <div className="ai-logs-empty" style={{ padding: "3rem 1rem" }}>
                <IconEmpty />
                <p style={{ marginTop: "0.75rem", fontWeight: 600 }}>
                  {loading ? t("Загрузка журнала…") : search.trim() ? t("Ничего не найдено") : t("Пока нет обращений к AI-помощнику")}
                </p>
                <p className="field-hint">
                  {search.trim() ? t("Попробуйте изменить поисковый запрос.") : t("Диалоги бота с клиентами появятся здесь автоматически.")}
                </p>
              </div>
            ) : (
              <>
                <div className="ai-logs-scroll-container">
                  {pagedAiEntries.map((e) => (
                    <article key={e.id} className={`ai-log-card-v2 ${e.ok ? "is-ok" : "is-err"}`}>
                      <header className="ai-log-card-v2__head">
                        <div className="ai-log-card-v2__badges">
                          <span className={`pill ${e.ok ? "ok" : "err"}`}>
                            {e.ok ? "OK" : t("ОШИБКА")}
                          </span>
                          <time dateTime={new Date(e.ts).toISOString()} style={{ color: "var(--muted)", fontSize: "0.82rem" }}>
                            {new Date(e.ts).toLocaleString(locale)}
                          </time>
                          <span className="mono" style={{ fontWeight: 600 }}>
                            {e.username ? `@${e.username}` : `TG ID: ${e.tgUserId}`}
                          </span>
                          <span className="pill muted">{e.model}</span>
                          <span className="pill muted">{e.latencyMs} {t("мс")}</span>
                        </div>

                        <button
                          type="button"
                          className="ai-log-copy-btn"
                          title={t("Скопировать этот диалог")}
                          onClick={() => copyIndividualAiLog(e)}
                        >
                          <IconCopy />
                          {t("Копировать")}
                        </button>
                      </header>

                      <div className="ai-log-card-v2__body">
                        <div className="ai-log-card-v2__prompt">
                          <div className="ai-log-card-v2__prompt-label">{t("Запрос клиента")}</div>
                          <div>{search ? highlightSearch(e.prompt, search) : e.prompt}</div>
                        </div>

                        <div className={`ai-log-card-v2__reply ${e.ok ? "" : "is-err"}`}>
                          <div className="ai-log-card-v2__reply-label">{e.ok ? t("Ответ ассистента") : t("Ошибка Gemini")}</div>
                          <div>
                            {e.ok
                              ? search
                                ? highlightSearch(e.reply || "—", search)
                                : e.reply || "—"
                              : search
                                ? highlightSearch(e.error || "—", search)
                                : e.error || "—"}
                          </div>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>

                <TablePaginationControl
                  page={aiPage}
                  pageSize={aiPageSize}
                  total={filteredAi.length}
                  onPageChange={setAiPage}
                  onPageSizeChange={setAiPageSize}
                  pageSizeOptions={[10, 25, 50]}
                  itemLabel={t("диалогов")}
                />
              </>
            )}
          </div>
        ) : (
          /* XRAY SERVER LOGS VIEW */
          <>
            {snapshot ? (
              <div className="xray-logs-status card">
                <span className="xray-logs-status-name">{snapshot.server_name}</span>
                <span className="xray-logs-status-sep">·</span>
                <span className="mono">{snapshot.host}</span>
                <span className="xray-logs-status-sep">·</span>
                <span>
                  Xray:{" "}
                  {snapshot.xray_running ? (
                    <span className="pill ok">{t("запущен")}</span>
                  ) : (
                    <span className="pill warn">{t("не запущен")}</span>
                  )}
                </span>
                {snapshot.log.dnsLog ? (
                  <>
                    <span className="xray-logs-status-sep">·</span>
                    <span className="pill muted">DNS log</span>
                  </>
                ) : null}
                {snapshot.hint ? (
                  <p className="xray-logs-hint">
                    {snapshot.hint}
                    {loggingOff ? (
                      <span className="pill warn xray-logs-badge-warn--inline">
                        {t("loglevel = none — Xray не пишет логи")}
                      </span>
                    ) : null}
                  </p>
                ) : loggingOff ? (
                  <p className="xray-logs-hint">
                    <span className="pill warn xray-logs-badge-warn--inline">
                      {t("loglevel = none — Xray не пишет логи")}
                    </span>
                  </p>
                ) : null}
              </div>
            ) : null}

            {snapshot && activeStream ? (
              <div className="xray-terminal card">
                <div className="xray-terminal-toolbar">
                  <div className="xray-log-tabs" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      className={`xray-log-tab${activeTab === "error" ? " active" : ""}`}
                      aria-selected={activeTab === "error"}
                      onClick={() => setActiveTab("error")}
                    >
                      Error log
                      <span className="xray-log-tab-count">{snapshot.error.lines.length}</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      className={`xray-log-tab${activeTab === "access" ? " active" : ""}`}
                      aria-selected={activeTab === "access"}
                      onClick={() => setActiveTab("access")}
                    >
                      Access log
                      <span className="xray-log-tab-count">{snapshot.access.lines.length}</span>
                    </button>
                  </div>
                  <div className="xray-terminal-tools">
                    <LogSearchControl
                      value={search}
                      onChange={setSearch}
                      inputRef={searchRef}
                      placeholder={t("Поиск по терминалу…")}
                      open={searchOpen}
                      onOpenChange={setSearchOpen}
                    />
                  </div>
                </div>
                <LogTerminal
                  stream={activeStream}
                  search={search}
                  tailHint={tailHint}
                  maxLines={xrayMaxLines}
                  onMaxLinesChange={setXrayMaxLines}
                />
              </div>
            ) : loading && serverId ? (
              <div className="card xray-logs-placeholder">{t("Загрузка логов сервера…")}</div>
            ) : !loading && serverId ? (
              <div className="card xray-logs-placeholder">{t("Нажмите «Обновить», чтобы загрузить логи.")}</div>
            ) : null}
          </>
        )}
      </div>
    </>
  );
}
