import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchServerLoad, type ServerLoadPointDto, type ServerLoadSnapshotDto } from "../../api";
import {
  AreaLineChart,
  BarHistogramChart,
  DualLineChart,
  formatMbCompact,
  formatMsCompact,
  formatRateBps,
  RingGauge,
  SparklineChart,
  StepLineChart,
} from "./serverLoadCharts";
import { adminT, useAdminI18n } from "../../i18n/adminI18n";

export type ServerLoadWindowKey = "1m" | "5m" | "15m";

const WINDOW_POINTS: Record<ServerLoadWindowKey, number> = {
  "1m": 12,
  "5m": 60,
  "15m": 180,
};

const WINDOW_LABELS: Array<{ key: ServerLoadWindowKey; label: string }> = [
  { key: "1m", label: "1м" },
  { key: "5m", label: "5м" },
  { key: "15m", label: "15м" },
];

const POLL_INTERVAL_MS = 5_000;
const DISK_SEGMENTS = 10;

function toneColorByPct(pct: number): string {
  if (pct >= 90) return "var(--danger)";
  if (pct >= 75) return "var(--warn)";
  return "var(--accent)";
}

function sliceWindow(history: ServerLoadPointDto[], windowKey: ServerLoadWindowKey): ServerLoadPointDto[] {
  const limit = WINDOW_POINTS[windowKey];
  if (history.length <= limit) return history;
  return history.slice(history.length - limit);
}

export type ServerLoadBentoViewProps = {
  data: ServerLoadSnapshotDto | null;
  loading: boolean;
  error: string | null;
  windowKey: ServerLoadWindowKey;
  onWindowChange: (key: ServerLoadWindowKey) => void;
  onRefresh: () => void;
};

export function ServerLoadBentoView({
  data,
  loading,
  error,
  windowKey,
  onWindowChange,
  onRefresh,
}: ServerLoadBentoViewProps) {
  const { t } = useAdminI18n();
  const points = useMemo(
    () => (data ? sliceWindow(data.history, windowKey) : []),
    [data, windowKey],
  );

  const timestamps = useMemo(() => points.map((p) => p.ts), [points]);
  const cpuSeries = useMemo(() => points.map((p) => p.cpuPct), [points]);
  const rpsSeries = useMemo(() => points.map((p) => p.rps), [points]);
  const p95Series = useMemo(() => points.map((p) => p.p95Ms), [points]);
  const lagSeries = useMemo(() => points.map((p) => p.eventLoopLagP99Ms), [points]);
  const errSeries = useMemo(() => points.map((p) => p.errorRatePct), [points]);
  const inFlightSeries = useMemo(() => points.map((p) => Math.max(p.inFlight, p.inFlightPeak)), [points]);
  const rxSeries = useMemo(() => points.map((p) => p.netRxBps), [points]);
  const txSeries = useMemo(() => points.map((p) => p.netTxBps), [points]);

  const statusTone = error ? "err" : data ? "ok" : "muted";
  const statusText = error ? (data ? t("Ошибка обновления") : t("Нет связи")) : data ? t("Онлайн") : t("Загрузка…");

  return (
    <section id="server-load" className="srv-load" aria-label={t("Нагрузка на сервер")}>
      <div className="srv-load__head">
        <div className="srv-load__title-wrap">
          <h2 className="srv-load__title">{t("Нагрузка на сервер")}</h2>
          <span className={`srv-load__status srv-load__status--${statusTone}`}>
            <span className="srv-load__status-dot" aria-hidden />
            {statusText}
          </span>
        </div>

        <div className="srv-load__controls">
          <div className="srv-load__tabs" role="group" aria-label={t("Интервал графиков")}>
            {WINDOW_LABELS.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`srv-load__tab${windowKey === item.key ? " is-active" : ""}`}
                aria-pressed={windowKey === item.key}
                onClick={() => onWindowChange(item.key)}
              >
                {t(item.label)}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="btn btn-sm srv-load__refresh"
            onClick={onRefresh}
            disabled={loading && !data}
            title={t("Обновить метрики нагрузки")}
          >
            {t("Обновить")}
          </button>
        </div>
      </div>

      {error && !data ? (
        <div className="panel srv-load__state srv-load__state--error" role="alert">
          <p className="srv-load__state-text">{t("Не удалось загрузить метрики нагрузки:")} {error}</p>
          <button type="button" className="btn btn-sm" onClick={onRefresh}>
            {t("Повторить")}
          </button>
        </div>
      ) : !data ? (
        <div className="srv-load__grid" aria-busy="true" aria-label={t("Загрузка диаграмм нагрузки")}>
          <div className="panel srv-load__card srv-load__card--hero srv-load__skeleton" />
          <div className="panel srv-load__card srv-load__card--hero srv-load__skeleton" />
          <div className="panel srv-load__card srv-load__card--mid srv-load__skeleton" />
          <div className="panel srv-load__card srv-load__card--mid srv-load__skeleton" />
          <div className="panel srv-load__card srv-load__card--mid srv-load__skeleton" />
          <div className="panel srv-load__card srv-load__card--compact srv-load__skeleton" />
          <div className="panel srv-load__card srv-load__card--compact srv-load__skeleton" />
          <div className="panel srv-load__card srv-load__card--compact srv-load__skeleton" />
        </div>
      ) : (
        <>
          {error ? (
            <div className="panel srv-load__stale-banner" role="alert">
              <span className="srv-load__state-text">
                {t("Показаны последние данные — не удалось обновить:")} {error}
              </span>
              <button type="button" className="btn btn-sm" onClick={onRefresh}>
                {t("Повторить")}
              </button>
            </div>
          ) : null}
          <ServerLoadBentoGrid
            data={data}
            timestamps={timestamps}
            cpuSeries={cpuSeries}
            rpsSeries={rpsSeries}
            p95Series={p95Series}
            lagSeries={lagSeries}
            errSeries={errSeries}
            inFlightSeries={inFlightSeries}
            rxSeries={rxSeries}
            txSeries={txSeries}
          />
        </>
      )}
    </section>
  );
}

function ServerLoadBentoGrid({
  data,
  timestamps,
  cpuSeries,
  rpsSeries,
  p95Series,
  lagSeries,
  errSeries,
  inFlightSeries,
  rxSeries,
  txSeries,
}: {
  data: ServerLoadSnapshotDto;
  timestamps: number[];
  cpuSeries: number[];
  rpsSeries: number[];
  p95Series: number[];
  lagSeries: number[];
  errSeries: number[];
  inFlightSeries: number[];
  rxSeries: number[];
  txSeries: number[];
}) {
  const { t } = useAdminI18n();
  const { cpu, memory, rps, latency, httpCodes, connections, eventLoop, network, disk } = data.current;

  // Latency bar scale (relative to max percentile, min 10ms floor so small values stay legible)
  const latMax = Math.max(latency.p99Ms, latency.p95Ms, latency.p50Ms, 10);
  const p50Pct = Math.min(100, Math.max(latency.p50Ms > 0 ? 4 : 0, (latency.p50Ms / latMax) * 100));
  const p95Pct = Math.min(100, Math.max(latency.p95Ms > 0 ? 6 : 0, (latency.p95Ms / latMax) * 100));
  const p99Pct = Math.min(100, Math.max(latency.p99Ms > 0 ? 8 : 0, (latency.p99Ms / latMax) * 100));

  // Memory segmented bar shares (% of total OS RAM)
  const totalRam = Math.max(memory.totalMb, 1);
  const heapShare = Math.min(100, (memory.heapUsedMb / totalRam) * 100);
  const rssOnlyMb = Math.max(0, memory.rssMb - memory.heapUsedMb);
  const rssShare = Math.min(100 - heapShare, (rssOnlyMb / totalRam) * 100);
  const osOnlyMb = Math.max(0, memory.usedMb - memory.rssMb);
  const osShare = Math.min(100 - heapShare - rssShare, (osOnlyMb / totalRam) * 100);

  // HTTP status code shares
  const codesTotal = httpCodes.total;
  const pct2xx = codesTotal > 0 ? (httpCodes.c2xx / codesTotal) * 100 : 0;
  const pct3xx = codesTotal > 0 ? (httpCodes.c3xx / codesTotal) * 100 : 0;
  const pct4xx = codesTotal > 0 ? (httpCodes.c4xx / codesTotal) * 100 : 0;
  const pct5xx = codesTotal > 0 ? (httpCodes.c5xx / codesTotal) * 100 : 0;

  // Disk segments (10 cells)
  const filledDiskSegments = disk.available ? Math.round((disk.usedPct / 100) * DISK_SEGMENTS) : 0;
  const diskColor = toneColorByPct(disk.usedPct);

  return (
    <div className="srv-load__grid">
      {/* Row 1, Left (6 cols): CPU & RPS */}
      <article className="panel srv-load__card srv-load__card--hero">
        <div className="srv-load__card-head">
          <h3 className="srv-load__card-title">{t("CPU и RPS")}</h3>
          <span className="srv-load__card-meta">
            LA {cpu.loadAvg[0].toFixed(2)} / {cpu.loadAvg[1].toFixed(2)} / {cpu.loadAvg[2].toFixed(2)} · {cpu.cores} {t("яд.")}
          </span>
        </div>
        <div className="srv-load__hero-split">
          <div className="srv-load__hero-pane">
            <div className="srv-load__metric-row">
              <strong className="srv-load__big-num">{Math.round(cpu.totalPct)}%</strong>
              <span className="srv-load__sub-badge">Node {cpu.processPct.toFixed(1)}%</span>
            </div>
            <span className="srv-load__sub-label">{t("Загрузка CPU")}</span>
            <AreaLineChart
              id="srv-load-cpu-grad"
              values={cpuSeries}
              timestamps={timestamps}
              maxValue={100}
              strokeVar={toneColorByPct(cpu.totalPct)}
              ariaLabel={t("График загрузки CPU, сейчас {pct}%", { pct: Math.round(cpu.totalPct) })}
            />
          </div>

          <div className="srv-load__hero-pane">
            <div className="srv-load__metric-row">
              <strong className="srv-load__big-num">
                {rps.current < 10 ? rps.current.toFixed(1) : Math.round(rps.current)}
                <span className="srv-load__unit"> {t("запр/с")}</span>
              </strong>
              <span className="srv-load__sub-badge">{t("Пик")} {rps.peak.toFixed(1)}</span>
            </div>
            <span className="srv-load__sub-label">{t("Пропускная способность (RPS)")}</span>
            <BarHistogramChart
              values={rpsSeries}
              timestamps={timestamps}
              fillVar="var(--accent)"
              ariaLabel={t("Гистограмма RPS, сейчас {rps} запросов в секунду", { rps: rps.current })}
            />
          </div>
        </div>
      </article>

      {/* Row 1, Right (6 cols): Latency */}
      <article className="panel srv-load__card srv-load__card--hero">
        <div className="srv-load__card-head">
          <h3 className="srv-load__card-title">{t("Задержка ответов (Latency)")}</h3>
          <span className="srv-load__card-meta">
            {t("Ср.")} {formatMsCompact(latency.avgMs)} · {latency.sampleCount} {t("запр.")}
          </span>
        </div>
        <div className="srv-load__latency-split">
          <div className="srv-load__lat-bars">
            <div className="srv-load__lat-item">
              <div className="srv-load__lat-row">
                <span className="srv-load__lat-name">p50</span>
                <span className="srv-load__lat-val srv-load__lat-val--ok">{formatMsCompact(latency.p50Ms)}</span>
              </div>
              <div className="srv-load__bar-track">
                <div className="srv-load__bar-fill srv-load__bar-fill--ok" style={{ width: `${p50Pct}%` }} />
              </div>
            </div>

            <div className="srv-load__lat-item">
              <div className="srv-load__lat-row">
                <span className="srv-load__lat-name">p95</span>
                <span className="srv-load__lat-val srv-load__lat-val--accent">{formatMsCompact(latency.p95Ms)}</span>
              </div>
              <div className="srv-load__bar-track">
                <div className="srv-load__bar-fill srv-load__bar-fill--accent" style={{ width: `${p95Pct}%` }} />
              </div>
            </div>

            <div className="srv-load__lat-item">
              <div className="srv-load__lat-row">
                <span className="srv-load__lat-name">p99</span>
                <span className="srv-load__lat-val srv-load__lat-val--warn">{formatMsCompact(latency.p99Ms)}</span>
              </div>
              <div className="srv-load__bar-track">
                <div className="srv-load__bar-fill srv-load__bar-fill--warn" style={{ width: `${p99Pct}%` }} />
              </div>
            </div>
          </div>

          <div className="srv-load__lat-trend">
            <span className="srv-load__sub-label">{t("Тренд p95")}</span>
            <AreaLineChart
              id="srv-load-p95-grad"
              values={p95Series}
              timestamps={timestamps}
              strokeVar="var(--accent)"
              height={92}
              ariaLabel={t("Тренд задержки p95, сейчас {ms}", { ms: formatMsCompact(latency.p95Ms) })}
            />
          </div>
        </div>
      </article>

      {/* Row 2, Left (4 cols): RAM & V8 Heap */}
      <article className="panel srv-load__card srv-load__card--mid">
        <div className="srv-load__card-head">
          <h3 className="srv-load__card-title">{t("Память RAM и V8 Heap")}</h3>
          <span className="srv-load__card-meta">
            {formatMbCompact(memory.usedMb)} / {formatMbCompact(memory.totalMb)}
          </span>
        </div>
        <div className="srv-load__ram-body">
          <RingGauge
            percent={memory.usedPct}
            size={84}
            strokeWidth={8}
            colorVar={toneColorByPct(memory.usedPct)}
            ariaLabel={t("Занято оперативной памяти {pct}%", { pct: Math.round(memory.usedPct) })}
          />
          <div className="srv-load__ram-details">
            <div className="srv-load__seg-bar" aria-label={t("Распределение памяти ОС, RSS и Heap")}>
              <span className="srv-load__seg srv-load__seg--ok" style={{ width: `${osShare}%` }} />
              <span className="srv-load__seg srv-load__seg--accent" style={{ width: `${rssShare}%` }} />
              <span className="srv-load__seg srv-load__seg--warn" style={{ width: `${heapShare}%` }} />
            </div>
            <ul className="srv-load__legend">
              <li>
                <span className="srv-load__dot srv-load__dot--ok" aria-hidden />
                <span>{t("ОС")}</span>
                <strong>{formatMbCompact(osOnlyMb)}</strong>
              </li>
              <li>
                <span className="srv-load__dot srv-load__dot--accent" aria-hidden />
                <span>RSS</span>
                <strong>{formatMbCompact(memory.rssMb)}</strong>
              </li>
              <li>
                <span className="srv-load__dot srv-load__dot--warn" aria-hidden />
                <span>Heap</span>
                <strong>
                  {formatMbCompact(memory.heapUsedMb)} / {formatMbCompact(memory.heapLimitMb)}
                </strong>
              </li>
            </ul>
          </div>
        </div>
      </article>

      {/* Row 2, Center (4 cols): Event Loop */}
      <article className="panel srv-load__card srv-load__card--mid">
        <div className="srv-load__card-head">
          <h3 className="srv-load__card-title">Event Loop ({t("Задержка и ELU")})</h3>
          <span className="srv-load__card-meta">{t("Макс.")} {formatMsCompact(eventLoop.lagMaxMs)}</span>
        </div>
        <div className="srv-load__el-body">
          <div className="srv-load__el-left">
            <div className="srv-load__metric-row">
              <span className="srv-load__sub-label">{t("Задержка p99")}</span>
              <strong className="srv-load__mid-num">{formatMsCompact(eventLoop.lagP99Ms)}</strong>
            </div>
            <AreaLineChart
              id="srv-load-el-grad"
              values={lagSeries}
              strokeVar="var(--accent)"
              height={62}
              showTimeAxis={false}
              ariaLabel={t("График задержки Event Loop p99, сейчас {ms}", { ms: formatMsCompact(eventLoop.lagP99Ms) })}
            />
          </div>
          <div className="srv-load__el-right">
            <span className="srv-load__sub-label">{t("Загрузка ELU")}</span>
            <RingGauge
              percent={eventLoop.eluPct}
              size={72}
              strokeWidth={7}
              colorVar={toneColorByPct(eventLoop.eluPct)}
              ariaLabel={t("Загрузка цикла событий ELU {pct}%", { pct: Math.round(eventLoop.eluPct) })}
            />
          </div>
        </div>
      </article>

      {/* Row 2, Right (4 cols): HTTP Codes & Error Rate */}
      <article className="panel srv-load__card srv-load__card--mid">
        <div className="srv-load__card-head">
          <h3 className="srv-load__card-title">{t("Ошибки и коды (2xx–5xx)")}</h3>
          <span className="srv-load__card-meta">{codesTotal} {t("запр.")}</span>
        </div>
        <div className="srv-load__codes-body">
          <div className="srv-load__stacked-bar" aria-label={t("Распределение кодов ответов HTTP")}>
            {codesTotal === 0 ? (
              <span className="srv-load__stacked-empty" />
            ) : (
              <>
                {pct2xx > 0 ? <span className="srv-load__seg srv-load__seg--ok" style={{ width: `${pct2xx}%` }} /> : null}
                {pct3xx > 0 ? <span className="srv-load__seg srv-load__seg--accent" style={{ width: `${pct3xx}%` }} /> : null}
                {pct4xx > 0 ? <span className="srv-load__seg srv-load__seg--warn" style={{ width: `${pct4xx}%` }} /> : null}
                {pct5xx > 0 ? <span className="srv-load__seg srv-load__seg--danger" style={{ width: `${pct5xx}%` }} /> : null}
              </>
            )}
          </div>

          <div className="srv-load__codes-stats">
            <span className="srv-load__code-stat srv-load__code-stat--ok">
              {pct2xx.toFixed(1)}% 2xx
            </span>
            <span className="srv-load__codes-right">
              {httpCodes.c3xx > 0 ? (
                <span className="srv-load__code-stat srv-load__code-stat--accent">{pct3xx.toFixed(1)}% 3xx</span>
              ) : null}
              <span className="srv-load__code-stat srv-load__code-stat--warn">{pct4xx.toFixed(1)}% 4xx</span>
              <span className="srv-load__code-stat srv-load__code-stat--danger">{pct5xx.toFixed(1)}% 5xx</span>
            </span>
          </div>

          <div className="srv-load__err-spark">
            <div className="srv-load__metric-row">
              <span className="srv-load__sub-label">{t("Доля ошибок")}</span>
              <strong
                className={`srv-load__err-val${httpCodes.errorRatePct > 5 ? " is-danger" : httpCodes.errorRatePct > 1 ? " is-warn" : ""}`}
              >
                {httpCodes.errorRatePct.toFixed(2)}%
              </strong>
            </div>
            <SparklineChart
              values={errSeries}
              strokeVar={httpCodes.serverErrorRatePct > 0 ? "var(--danger)" : "var(--warn)"}
              ariaLabel={t("Спарклайн доли ошибок, сейчас {pct}%", { pct: httpCodes.errorRatePct.toFixed(2) })}
            />
          </div>
        </div>
      </article>

      {/* Row 3, Left (4 cols): Active Connections */}
      <article className="panel srv-load__card srv-load__card--compact">
        <div className="srv-load__card-head">
          <h3 className="srv-load__card-title">{t("Активные соединения")}</h3>
          <span className="srv-load__card-meta">{t("Пик:")} {connections.peak}</span>
        </div>
        <div className="srv-load__compact-split">
          <div className="srv-load__compact-metric">
            <strong className="srv-load__big-num">{connections.inFlight}</strong>
            <span className="srv-load__sub-label">{t("в обработке")}</span>
          </div>
          <div className="srv-load__compact-chart">
            <StepLineChart
              values={inFlightSeries}
              strokeVar="var(--accent)"
              ariaLabel={t("Ступенчатый график активных соединений, сейчас {n}", { n: connections.inFlight })}
            />
          </div>
        </div>
      </article>

      {/* Row 3, Center (4 cols): Network RX / TX */}
      <article className="panel srv-load__card srv-load__card--compact">
        <div className="srv-load__card-head">
          <h3 className="srv-load__card-title">{t("Сетевой трафик RX / TX")}</h3>
          <span className="srv-load__card-meta">
            {network.source === "proc_net_dev" ? t("интерфейсы ОС") : t("HTTP-трафик")}
          </span>
        </div>
        <div className="srv-load__compact-split">
          <div className="srv-load__net-metrics">
            <div className="srv-load__net-item">
              <span className="srv-load__sub-label">
                <span className="srv-load__dot srv-load__dot--accent" aria-hidden /> {t("Вх. (RX)")}
              </span>
              <strong className="srv-load__net-val">{formatRateBps(network.rxBps)}</strong>
            </div>
            <div className="srv-load__net-item">
              <span className="srv-load__sub-label">
                <span className="srv-load__dot srv-load__dot--ok" aria-hidden /> {t("Исх. (TX)")}
              </span>
              <strong className="srv-load__net-val">{formatRateBps(network.txBps)}</strong>
            </div>
          </div>
          <div className="srv-load__compact-chart">
            <DualLineChart
              primaryValues={rxSeries}
              secondaryValues={txSeries}
              primaryStrokeVar="var(--accent)"
              secondaryStrokeVar="var(--ok)"
              ariaLabel={t("График сетевого трафика: входящий {rx}, исходящий {tx}", {
                rx: formatRateBps(network.rxBps),
                tx: formatRateBps(network.txBps),
              })}
            />
          </div>
        </div>
      </article>

      {/* Row 3, Right (4 cols): Disk Storage */}
      <article className="panel srv-load__card srv-load__card--compact">
        <div className="srv-load__card-head">
          <h3 className="srv-load__card-title">{t("Диск (Хранилище)")}</h3>
          <span className="srv-load__card-meta">
            {disk.available ? t("Свободно {gb} ГБ", { gb: disk.freeGb.toFixed(1) }) : t("Недоступно")}
          </span>
        </div>
        <div className="srv-load__disk-body">
          <div className="srv-load__metric-row">
            <strong className="srv-load__mid-num">
              {disk.available ? `${disk.usedGb.toFixed(1)} / ${disk.totalGb.toFixed(1)} ${t("ГБ")}` : "—"}
            </strong>
            <span className="srv-load__sub-badge">{disk.available ? `${disk.usedPct.toFixed(1)}%` : "—"}</span>
          </div>
          <div
            className="srv-load__disk-segments"
            role="img"
            aria-label={
              disk.available
                ? t("Заполнение диска {pct}%: занято {used} из {total} ГБ", {
                    pct: disk.usedPct.toFixed(1),
                    used: disk.usedGb.toFixed(1),
                    total: disk.totalGb.toFixed(1),
                  })
                : t("Данные о диске недоступны")
            }
          >
            {Array.from({ length: DISK_SEGMENTS }, (_, idx) => {
              const active = idx < filledDiskSegments;
              return (
                <span
                  key={idx}
                  className={`srv-load__disk-seg${active ? " is-filled" : ""}`}
                  style={active ? { backgroundColor: diskColor } : undefined}
                />
              );
            })}
          </div>
        </div>
      </article>
    </div>
  );
}

export default function ServerLoadSection() {
  const [data, setData] = useState<ServerLoadSnapshotDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [windowKey, setWindowKey] = useState<ServerLoadWindowKey>("5m");
  const inFlightRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  const loadSnapshot = useCallback(async (force = false) => {
    if (inFlightRef.current && !force) return;
    if (force && abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;
    inFlightRef.current = true;
    setLoading(true);
    try {
      const snap = await fetchServerLoad(controller.signal);
      if (controller.signal.aborted) return;
      setData(snap);
      setError(null);
    } catch (e) {
      if (controller.signal.aborted || (e instanceof DOMException && e.name === "AbortError")) {
        return;
      }
      setError(e instanceof Error ? e.message : adminT("Ошибка загрузки"));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        inFlightRef.current = false;
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadSnapshot(false);
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      void loadSnapshot(false);
    }, POLL_INTERVAL_MS);
    const handleVisibility = () => {
      if (!document.hidden) {
        void loadSnapshot(false);
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibility);
      abortRef.current?.abort();
      abortRef.current = null;
      inFlightRef.current = false;
    };
  }, [loadSnapshot]);

  return (
    <ServerLoadBentoView
      data={data}
      loading={loading}
      error={error}
      windowKey={windowKey}
      onWindowChange={setWindowKey}
      onRefresh={() => void loadSnapshot(true)}
    />
  );
}
