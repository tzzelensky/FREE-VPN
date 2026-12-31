import { useMemo, useState } from "react";
import type { SystemLogsHistogramBucketDto } from "../../api";
import { useAdminI18n } from "../../i18n/adminI18n";

type Props = {
  buckets: SystemLogsHistogramBucketDto[];
  bucketMs: number;
  totalInRange: number;
  storageMode: "mysql" | "memory";
  retentionDays: number;
  onSelectBucket: (fromIso: string, toIso: string) => void;
};

function fmtAxisTime(iso: string, bucketMs: number, locale: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  if (bucketMs >= 24 * 60 * 60_000) {
    return d.toLocaleDateString(locale, { day: "2-digit", month: "2-digit" });
  }
  return d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
}

export function SystemLogsHistogram({
  buckets,
  bucketMs,
  totalInRange,
  storageMode,
  retentionDays,
  onSelectBucket,
}: Props) {
  const { t, lang } = useAdminI18n();
  const locale = lang === "en" ? "en-US" : lang === "de" ? "de-DE" : "ru-RU";
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const maxTotal = useMemo(() => {
    let m = 1;
    for (const b of buckets) {
      const s = b.info + b.warn + b.error;
      if (s > m) m = s;
    }
    return m;
  }, [buckets]);

  const width = 900;
  const height = 104;
  const padY = 6;
  const chartH = height - padY * 2;
  const count = Math.max(1, buckets.length);
  const step = width / count;
  const barW = Math.max(3, Math.min(22, step * 0.76));

  const hovered = hoverIdx != null ? buckets[hoverIdx] : null;
  const firstTs = buckets[0]?.ts;
  const lastTs = buckets[buckets.length - 1]?.ts;

  return (
    <section className="elk-card" aria-label={t("Гистограмма событий")}>
      <div className="elk-hist-head">
        <div className="elk-hist-stats">
          <span className="elk-hist-total">
            {totalInRange.toLocaleString(locale)} {t("событий")}
          </span>
          <span className="elk-hist-meta">
            {hovered
              ? `${fmtAxisTime(hovered.ts, bucketMs, locale)} · info: ${hovered.info}, warn: ${hovered.warn}, error: ${hovered.error}`
              : `${storageMode === "mysql" ? "MariaDB" : "RAM"} · ${t("хранение")} ${retentionDays} ${t("дн.")}`}
          </span>
        </div>
        <div className="elk-hist-legend">
          <span className="elk-legend-item">
            <span className="elk-legend-swatch elk-legend-swatch--info" />
            info
          </span>
          <span className="elk-legend-item">
            <span className="elk-legend-swatch elk-legend-swatch--warn" />
            warn
          </span>
          <span className="elk-legend-item">
            <span className="elk-legend-swatch elk-legend-swatch--error" />
            error
          </span>
        </div>
      </div>

      <div className="elk-hist-chart-wrap">
        <svg
          className="elk-hist-svg"
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={t("График интенсивности системных логов")}
        >
          <line x1={0} y1={height - padY} x2={width} y2={height - padY} stroke="var(--border)" strokeWidth="1" />
          <line x1={0} y1={padY + chartH / 2} x2={width} y2={padY + chartH / 2} stroke="var(--border)" strokeDasharray="3 3" strokeWidth="0.8" />
          {buckets.map((b, i) => {
            const xCenter = i * step + step / 2;
            const xBar = xCenter - barW / 2;
            const infoH = (b.info / maxTotal) * chartH;
            const warnH = (b.warn / maxTotal) * chartH;
            const errH = (b.error / maxTotal) * chartH;
            let yCursor = height - padY;
            const yInfo = yCursor - infoH;
            yCursor = yInfo;
            const yWarn = yCursor - warnH;
            yCursor = yWarn;
            const yErr = yCursor - errH;
            const fromMs = Date.parse(b.ts);
            const toIso = Number.isFinite(fromMs) ? new Date(fromMs + bucketMs).toISOString() : b.ts;
            return (
              <g
                key={b.ts}
                className="elk-hist-bar"
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(null)}
                onClick={() => onSelectBucket(b.ts, toIso)}
              >
                <title>
                  {`${fmtAxisTime(b.ts, bucketMs, locale)} — info: ${b.info}, warn: ${b.warn}, error: ${b.error}`}
                </title>
                <rect className="elk-hist-bg" x={i * step} y={0} width={step} height={height} fill="transparent" />
                {infoH > 0 ? (
                  <rect x={xBar} y={yInfo} width={barW} height={Math.max(1.5, infoH)} rx="1.5" fill="var(--accent)" />
                ) : null}
                {warnH > 0 ? (
                  <rect x={xBar} y={yWarn} width={barW} height={Math.max(1.5, warnH)} rx="1.5" fill="var(--warn)" />
                ) : null}
                {errH > 0 ? (
                  <rect x={xBar} y={yErr} width={barW} height={Math.max(1.5, errH)} rx="1.5" fill="var(--danger)" />
                ) : null}
              </g>
            );
          })}
        </svg>
        <div className="elk-hist-axis">
          <span>{firstTs ? fmtAxisTime(firstTs, bucketMs, locale) : "—"}</span>
          <span>{lastTs ? fmtAxisTime(lastTs, bucketMs, locale) : "—"}</span>
        </div>
      </div>
    </section>
  );
}
