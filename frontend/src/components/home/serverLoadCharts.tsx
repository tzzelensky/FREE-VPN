import type { CSSProperties } from "react";
import { adminT } from "../../i18n/adminI18n";

export function formatTimeShort(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "—";
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

export function formatRateBps(bps: number): string {
  const v = Number.isFinite(bps) && bps > 0 ? bps : 0;
  if (v >= 1024 * 1024 * 1024) return `${(v / (1024 * 1024 * 1024)).toFixed(2)} ${adminT("ГБ/с")}`;
  if (v >= 1024 * 1024) return `${(v / (1024 * 1024)).toFixed(1)} ${adminT("МБ/с")}`;
  if (v >= 1024) return `${(v / 1024).toFixed(1)} ${adminT("КБ/с")}`;
  return `${Math.round(v)} ${adminT("Б/с")}`;
}

export function formatMbCompact(mb: number): string {
  const v = Number.isFinite(mb) && mb > 0 ? mb : 0;
  if (v >= 1024) return `${(v / 1024).toFixed(1)} ${adminT("ГБ")}`;
  return `${Math.round(v)} ${adminT("МБ")}`;
}

export function formatMsCompact(ms: number): string {
  const v = Number.isFinite(ms) && ms > 0 ? ms : 0;
  if (v >= 1000) return `${(v / 1000).toFixed(2)} ${adminT("с")}`;
  if (v >= 10) return `${Math.round(v)} ${adminT("мс")}`;
  return `${v.toFixed(1)} ${adminT("мс")}`;
}

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

function buildTimeTicks(timestamps: number[]): [string, string, string] {
  if (timestamps.length === 0) return ["—", "—", "—"];
  const first = formatTimeShort(timestamps[0]);
  const mid = formatTimeShort(timestamps[Math.floor((timestamps.length - 1) / 2)]);
  const last = formatTimeShort(timestamps[timestamps.length - 1]);
  return [first, mid, last];
}

export function AreaLineChart({
  id,
  values,
  timestamps,
  maxValue,
  strokeVar = "var(--accent)",
  height = 84,
  ariaLabel,
  showTimeAxis = true,
}: {
  id: string;
  values: number[];
  timestamps?: number[];
  maxValue?: number;
  strokeVar?: string;
  height?: number;
  ariaLabel: string;
  showTimeAxis?: boolean;
}) {
  const width = 260;
  const padTop = 6;
  const padBottom = 4;
  const innerH = height - padTop - padBottom;

  const safeValues = values.length > 0 ? values : [0];
  const computedMax = Math.max(
    maxValue ?? 0,
    ...safeValues.map((v) => (Number.isFinite(v) && v > 0 ? v : 0)),
    1,
  );

  const coords = safeValues.map((v, idx) => {
    const x = safeValues.length === 1 ? width : (idx / (safeValues.length - 1)) * width;
    const norm = Math.min(1, Math.max(0, (Number.isFinite(v) ? v : 0) / computedMax));
    const y = padTop + (1 - norm) * innerH;
    return { x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) };
  });

  const linePath =
    coords.length === 1
      ? `M 0 ${coords[0].y} L ${width} ${coords[0].y}`
      : coords.map((pt, i) => `${i === 0 ? "M" : "L"} ${pt.x} ${pt.y}`).join(" ");

  const baselineY = height - padBottom;
  const areaPath =
    coords.length === 1
      ? `M 0 ${coords[0].y} L ${width} ${coords[0].y} L ${width} ${baselineY} L 0 ${baselineY} Z`
      : `${linePath} L ${coords[coords.length - 1].x} ${baselineY} L ${coords[0].x} ${baselineY} Z`;

  const ticks = showTimeAxis && timestamps && timestamps.length > 0 ? buildTimeTicks(timestamps) : null;

  return (
    <div className="srv-load-chart">
      <svg
        className="srv-load-chart__svg"
        style={{ "--srv-chart-h": `${height}px` } as CSSProperties}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={ariaLabel}
      >
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={strokeVar} stopOpacity="0.32" />
            <stop offset="100%" stopColor={strokeVar} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line className="srv-load-chart__grid" x1="0" y1={padTop} x2={width} y2={padTop} />
        <line
          className="srv-load-chart__grid"
          x1="0"
          y1={padTop + innerH / 2}
          x2={width}
          y2={padTop + innerH / 2}
        />
        <line className="srv-load-chart__grid" x1="0" y1={height - padBottom} x2={width} y2={height - padBottom} />
        <path d={areaPath} fill={`url(#${id})`} />
        <path
          d={linePath}
          fill="none"
          stroke={strokeVar}
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      {ticks ? (
        <div className="srv-load-chart__axis" aria-hidden>
          <span>{ticks[0]}</span>
          <span>{ticks[1]}</span>
          <span>{ticks[2]}</span>
        </div>
      ) : null}
    </div>
  );
}

export function BarHistogramChart({
  values,
  timestamps,
  fillVar = "var(--accent)",
  height = 84,
  ariaLabel,
}: {
  values: number[];
  timestamps?: number[];
  fillVar?: string;
  height?: number;
  ariaLabel: string;
}) {
  const width = 260;
  const padTop = 6;
  const padBottom = 4;
  const innerH = height - padTop - padBottom;
  const safeValues = values.length > 0 ? values : [0];
  const maxVal = Math.max(...safeValues.map((v) => (Number.isFinite(v) && v > 0 ? v : 0)), 1);
  const slotW = width / Math.max(safeValues.length, 1);
  const barW = Math.max(2, Math.min(10, slotW * 0.68));
  const ticks = timestamps && timestamps.length > 0 ? buildTimeTicks(timestamps) : null;

  return (
    <div className="srv-load-chart">
      <svg
        className="srv-load-chart__svg"
        style={{ "--srv-chart-h": `${height}px` } as CSSProperties}
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={ariaLabel}
      >
        <line className="srv-load-chart__grid" x1="0" y1={padTop} x2={width} y2={padTop} />
        <line className="srv-load-chart__grid" x1="0" y1={padTop + innerH / 2} x2={width} y2={padTop + innerH / 2} />
        <line className="srv-load-chart__grid" x1="0" y1={height - padBottom} x2={width} y2={height - padBottom} />
        {safeValues.map((raw, idx) => {
          const val = Number.isFinite(raw) && raw > 0 ? raw : 0;
          const barH = Math.max(val > 0 ? 3 : 1.5, (val / maxVal) * innerH);
          const x = idx * slotW + (slotW - barW) / 2;
          const y = height - padBottom - barH;
          return (
            <rect
              key={idx}
              x={Number(x.toFixed(2))}
              y={Number(y.toFixed(2))}
              width={Number(barW.toFixed(2))}
              height={Number(barH.toFixed(2))}
              rx="1.5"
              fill={fillVar}
              fillOpacity={val > 0 ? "0.78" : "0.22"}
            />
          );
        })}
      </svg>
      {ticks ? (
        <div className="srv-load-chart__axis" aria-hidden>
          <span>{ticks[0]}</span>
          <span>{ticks[1]}</span>
          <span>{ticks[2]}</span>
        </div>
      ) : null}
    </div>
  );
}

export function RingGauge({
  percent,
  size = 86,
  strokeWidth = 8,
  colorVar = "var(--accent)",
  label,
  ariaLabel,
}: {
  percent: number;
  size?: number;
  strokeWidth?: number;
  colorVar?: string;
  label?: string;
  ariaLabel: string;
}) {
  const pct = clampPct(percent);
  const r = (size - strokeWidth) / 2;
  const cx = size / 2;
  const cy = size / 2;
  const circumference = 2 * Math.PI * r;
  const dashOffset = circumference * (1 - pct / 100);

  return (
    <div className="srv-load-ring" style={{ width: size, height: size } as CSSProperties}>
      <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={ariaLabel}>
        <circle
          className="srv-load-ring__track"
          cx={cx}
          cy={cy}
          r={r}
          fill="none"
          strokeWidth={strokeWidth}
        />
        <circle
          className="srv-load-ring__value"
          cx={cx}
          cy={cy}
          r={r}
          fill="none"
          stroke={colorVar}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={circumference.toFixed(2)}
          strokeDashoffset={dashOffset.toFixed(2)}
          transform={`rotate(-90 ${cx} ${cy})`}
        />
      </svg>
      <span className="srv-load-ring__label">{label ?? `${Math.round(pct)}%`}</span>
    </div>
  );
}

export function StepLineChart({
  values,
  strokeVar = "var(--accent)",
  height = 54,
  ariaLabel,
}: {
  values: number[];
  strokeVar?: string;
  height?: number;
  ariaLabel: string;
}) {
  const width = 180;
  const pad = 5;
  const innerH = height - pad * 2;
  const safeValues = values.length > 0 ? values : [0];
  const maxVal = Math.max(...safeValues.map((v) => (Number.isFinite(v) && v > 0 ? v : 0)), 1);

  let d = "";
  if (safeValues.length === 1) {
    const val = Number.isFinite(safeValues[0]) && safeValues[0] > 0 ? safeValues[0] : 0;
    const y = pad + (1 - val / maxVal) * innerH;
    d = `M 0 ${y.toFixed(2)} L ${width} ${y.toFixed(2)}`;
  } else {
    const stepX = width / (safeValues.length - 1);
    safeValues.forEach((raw, idx) => {
      const val = Number.isFinite(raw) && raw > 0 ? raw : 0;
      const x = idx * stepX;
      const y = pad + (1 - val / maxVal) * innerH;
      if (idx === 0) {
        d += `M ${x.toFixed(2)} ${y.toFixed(2)}`;
      } else {
        d += ` H ${x.toFixed(2)} V ${y.toFixed(2)}`;
      }
    });
  }

  return (
    <svg
      className="srv-load-mini-svg"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={ariaLabel}
    >
      <line className="srv-load-chart__grid" x1="0" y1={height - pad} x2={width} y2={height - pad} />
      <path
        d={d}
        fill="none"
        stroke={strokeVar}
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export function DualLineChart({
  primaryValues,
  secondaryValues,
  primaryStrokeVar = "var(--accent)",
  secondaryStrokeVar = "var(--ok)",
  height = 54,
  ariaLabel,
}: {
  primaryValues: number[];
  secondaryValues: number[];
  primaryStrokeVar?: string;
  secondaryStrokeVar?: string;
  height?: number;
  ariaLabel: string;
}) {
  const width = 180;
  const pad = 5;
  const innerH = height - pad * 2;
  const len = Math.max(primaryValues.length, secondaryValues.length, 1);
  const pVals = primaryValues.length > 0 ? primaryValues : [0];
  const sVals = secondaryValues.length > 0 ? secondaryValues : [0];
  const maxVal = Math.max(
    ...pVals.map((v) => (Number.isFinite(v) && v > 0 ? v : 0)),
    ...sVals.map((v) => (Number.isFinite(v) && v > 0 ? v : 0)),
    1,
  );

  const buildPath = (arr: number[]) => {
    if (arr.length === 1) {
      const val = Number.isFinite(arr[0]) && arr[0] > 0 ? arr[0] : 0;
      const y = pad + (1 - val / maxVal) * innerH;
      return `M 0 ${y.toFixed(2)} L ${width} ${y.toFixed(2)}`;
    }
    return arr
      .map((raw, idx) => {
        const val = Number.isFinite(raw) && raw > 0 ? raw : 0;
        const x = (idx / (len - 1)) * width;
        const y = pad + (1 - val / maxVal) * innerH;
        return `${idx === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`;
      })
      .join(" ");
  };

  return (
    <svg
      className="srv-load-mini-svg"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={ariaLabel}
    >
      <line className="srv-load-chart__grid" x1="0" y1={height - pad} x2={width} y2={height - pad} />
      <path
        d={buildPath(pVals)}
        fill="none"
        stroke={primaryStrokeVar}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      <path
        d={buildPath(sVals)}
        fill="none"
        stroke={secondaryStrokeVar}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export function SparklineChart({
  values,
  strokeVar = "var(--danger)",
  height = 34,
  ariaLabel,
}: {
  values: number[];
  strokeVar?: string;
  height?: number;
  ariaLabel: string;
}) {
  const width = 220;
  const pad = 4;
  const innerH = height - pad * 2;
  const safeValues = values.length > 0 ? values : [0];
  const maxVal = Math.max(...safeValues.map((v) => (Number.isFinite(v) && v > 0 ? v : 0)), 5);

  const singleVal = Number.isFinite(safeValues[0]) && safeValues[0] > 0 ? safeValues[0] : 0;
  const d =
    safeValues.length === 1
      ? `M 0 ${(pad + (1 - singleVal / maxVal) * innerH).toFixed(2)} L ${width} ${(pad + (1 - singleVal / maxVal) * innerH).toFixed(2)}`
      : safeValues
          .map((raw, idx) => {
            const val = Number.isFinite(raw) && raw > 0 ? raw : 0;
            const x = (idx / (safeValues.length - 1)) * width;
            const y = pad + (1 - val / maxVal) * innerH;
            return `${idx === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`;
          })
          .join(" ");

  return (
    <svg
      className="srv-load-spark-svg"
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={ariaLabel}
    >
      <line className="srv-load-chart__grid" x1="0" y1={height - pad} x2={width} y2={height - pad} />
      <path
        d={d}
        fill="none"
        stroke={strokeVar}
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
