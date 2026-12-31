import { useId } from "react";

type Props = {
  /** 0–100, влияет на интенсивность glow и тонкий прогресс-ореол */
  progress?: number;
  complete?: boolean;
  className?: string;
};

/**
 * Mark PANEL (кольца Сатурна), вариант Counter-spin:
 * внешнее CW, среднее медленнее CW, пунктир CCW; ядро пульсирует.
 * Цвета — через --mn-accent-* на родителе; light — класс на экране загрузки.
 */
export default function PanelSaturnLoader({ progress = 0, complete = false, className = "" }: Props) {
  const uid = useId().replace(/:/g, "");
  const outerGrad = `panel-sat-outer-${uid}`;
  const midGrad = `panel-sat-mid-${uid}`;
  const glow = `panel-sat-glow-${uid}`;
  const coreGrad = `panel-sat-core-${uid}`;
  const p = Math.max(0, Math.min(100, progress));

  return (
    <svg
      className={["mn-saturn", complete ? "mn-saturn--complete" : "", className].filter(Boolean).join(" ")}
      viewBox="0 0 200 200"
      aria-hidden
      style={{ ["--mn-saturn-progress" as string]: String(p) }}
    >
      <defs>
        <linearGradient id={outerGrad} x1="0%" y1="50%" x2="100%" y2="50%">
          <stop offset="0%" stopColor="var(--mn-accent-solid, #ff1e4a)" />
          <stop offset="55%" stopColor="var(--mn-accent-from, #ff1e4a)" />
          <stop offset="100%" stopColor="var(--mn-accent-to, #ff5c7a)" />
        </linearGradient>
        <linearGradient id={midGrad} x1="100%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stopColor="var(--mn-accent-to, #ff5c7a)" />
          <stop offset="100%" stopColor="var(--mn-accent-solid, #ff1e4a)" />
        </linearGradient>
        <radialGradient id={coreGrad} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
          <stop offset="45%" stopColor="var(--mn-accent-to, #ff5c7a)" stopOpacity="0.55" />
          <stop offset="100%" stopColor="var(--mn-accent-solid, #ff1e4a)" stopOpacity="0" />
        </radialGradient>
        <filter id={glow} x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="2.8" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* Мягкий ореол прогресса (не отвлекает от mark) */}
      <circle
        className="mn-saturn__progress-track"
        cx="100"
        cy="100"
        r="88"
        fill="none"
        strokeWidth="2.5"
      />
      <circle
        className="mn-saturn__progress-fill"
        cx="100"
        cy="100"
        r="88"
        fill="none"
        stroke={`url(#${outerGrad})`}
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray={`${(2 * Math.PI * 88 * p) / 100} ${2 * Math.PI * 88}`}
        transform="rotate(-90 100 100)"
        filter={`url(#${glow})`}
      />

      {complete ? (
        <circle className="mn-saturn__burst" cx="100" cy="100" r="72" fill="none" stroke="var(--mn-accent-solid, #ff1e4a)" />
      ) : null}

      {/* Ядро + glow */}
      <g className="mn-saturn__core">
        <circle className="mn-saturn__core-halo" cx="100" cy="100" r="28" fill={`url(#${coreGrad})`} />
        <circle className="mn-saturn__core-dot" cx="100" cy="100" r="9" filter={`url(#${glow})`} />
      </g>

      {/*
        Наклон «Сатурна»: сжатие по Y + лёгкий поворот.
        Каждое кольцо крутится в своей группе (counter-spin).
      */}
      <g className="mn-saturn__tilt" transform="translate(100 100) rotate(-32) scale(1 0.42)">
        <g className="mn-saturn__spin mn-saturn__spin--outer">
          <ellipse
            className="mn-saturn__ring mn-saturn__ring--outer"
            cx="0"
            cy="0"
            rx="78"
            ry="78"
            fill="none"
            stroke={`url(#${outerGrad})`}
            strokeWidth="7"
            filter={`url(#${glow})`}
          />
        </g>
        <g className="mn-saturn__spin mn-saturn__spin--mid">
          <ellipse
            className="mn-saturn__ring mn-saturn__ring--mid"
            cx="0"
            cy="0"
            rx="58"
            ry="58"
            fill="none"
            stroke={`url(#${midGrad})`}
            strokeWidth="4.5"
            filter={`url(#${glow})`}
          />
        </g>
        <g className="mn-saturn__spin mn-saturn__spin--dash">
          <ellipse
            className="mn-saturn__ring mn-saturn__ring--dash"
            cx="0"
            cy="0"
            rx="40"
            ry="40"
            fill="none"
            stroke="var(--mn-accent-solid, #ff1e4a)"
            strokeWidth="2.4"
            strokeDasharray="3.2 5.5"
            strokeLinecap="round"
          />
        </g>
      </g>
    </svg>
  );
}
