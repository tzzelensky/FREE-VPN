import { useEffect, useState } from "react";

type Props = {
  fullScreen?: boolean;
  size?: number;
  className?: string;
  /** Унаследовать таймер старта из index.html, чтобы процент не сбрасывался при переходе на React */
  continueBootProgress?: boolean;
  ariaLabel?: string;
};

declare global {
  interface Window {
    __bootProgressStart?: number;
  }
}

function computeProgress(elapsedSec: number): number {
  if (elapsedSec <= 0) return 1;
  // Плавная асимптотика к 99%, чтобы процент рос естественно и никогда не замирал на 0%
  const raw = Math.round(1 + 98 * (1 - Math.exp(-elapsedSec / 2.2)));
  return Math.max(1, Math.min(99, raw));
}

function resolveStartTimestamp(continueBootProgress: boolean): number {
  if (continueBootProgress && typeof window !== "undefined") {
    const bootStart = window.__bootProgressStart;
    if (typeof bootStart === "number" && Number.isFinite(bootStart)) {
      const ageMs = Date.now() - bootStart;
      if (ageMs >= 0 && ageMs < 20_000) return bootStart;
    }
  }
  return Date.now();
}

export default function MinimalCircularLoader({
  fullScreen = false,
  size = fullScreen ? 72 : 56,
  className = "",
  continueBootProgress = fullScreen,
  ariaLabel = "Loading",
}: Props) {
  const [percent, setPercent] = useState<number>(() => {
    if (typeof window === "undefined") return 1;
    const start = resolveStartTimestamp(continueBootProgress);
    return computeProgress((Date.now() - start) / 1000);
  });

  useEffect(() => {
    const start = resolveStartTimestamp(continueBootProgress);
    const update = () => {
      setPercent(computeProgress((Date.now() - start) / 1000));
    };
    update();
    const id = window.setInterval(update, 80);
    return () => window.clearInterval(id);
  }, [continueBootProgress]);

  const strokeWidth = fullScreen ? 2.5 : 2.25;
  const radius = (size - strokeWidth * 2) / 2;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - percent / 100);
  const fontSize = fullScreen ? 13 : 11.5;

  const containerStyle: React.CSSProperties = fullScreen
    ? {
        minHeight: "100vh",
        width: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "var(--bg, #0c0f17)",
        color: "var(--text, #f1f5f9)",
        boxSizing: "border-box",
      }
    : {
        minHeight: "min(38vh, 320px)",
        width: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "2rem 1rem",
        boxSizing: "border-box",
      };

  return (
    <div
      className={className ? `minimal-loader ${className}` : "minimal-loader"}
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-busy="true"
      aria-live="polite"
      style={containerStyle}
    >
      <div
        className="minimal-loader__ring"
        style={{
          position: "relative",
          width: `${size}px`,
          height: `${size}px`,
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          aria-hidden="true"
          style={{ display: "block", transform: "rotate(-90deg)" }}
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="var(--border, rgba(148, 163, 184, 0.16))"
            strokeWidth={strokeWidth}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="var(--accent, #3b82f6)"
            strokeOpacity={0.28}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={`${circumference * 0.22} ${circumference * 0.78}`}
            style={{
              transformOrigin: "center",
              animation: "spin 1.1s linear infinite",
            }}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="var(--accent, #3b82f6)"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            style={{ transition: "stroke-dashoffset 120ms linear" }}
          />
        </svg>
        <span
          className="minimal-loader__percent"
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: `${fontSize}px`,
            fontWeight: 500,
            letterSpacing: "-0.02em",
            fontVariantNumeric: "tabular-nums",
            color: "var(--text, #f1f5f9)",
            userSelect: "none",
          }}
        >
          {percent}%
        </span>
      </div>
    </div>
  );
}
