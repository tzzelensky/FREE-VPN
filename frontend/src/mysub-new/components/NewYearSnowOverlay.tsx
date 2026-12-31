type SnowFlakeSpec = {
  id: number;
  kind: "dot" | "crystal";
  leftPct: number;
  sizePx: number;
  opacity: number;
  durationSec: number;
  delaySec: number;
  driftPx: number;
};

const SNOW_FLAKES: SnowFlakeSpec[] = [
  { id: 1, kind: "dot", leftPct: 6, sizePx: 3, opacity: 0.72, durationSec: 11, delaySec: -2.4, driftPx: 14 },
  { id: 2, kind: "crystal", leftPct: 12, sizePx: 13, opacity: 0.78, durationSec: 15, delaySec: -6.1, driftPx: -18 },
  { id: 3, kind: "dot", leftPct: 18, sizePx: 2.5, opacity: 0.52, durationSec: 9.5, delaySec: -4.2, driftPx: 10 },
  { id: 4, kind: "dot", leftPct: 24, sizePx: 3.5, opacity: 0.8, durationSec: 12.5, delaySec: -8.7, driftPx: -12 },
  { id: 5, kind: "crystal", leftPct: 31, sizePx: 11, opacity: 0.65, durationSec: 17, delaySec: -3.5, driftPx: 16 },
  { id: 6, kind: "dot", leftPct: 37, sizePx: 2, opacity: 0.45, durationSec: 10, delaySec: -1.1, driftPx: -9 },
  { id: 7, kind: "dot", leftPct: 43, sizePx: 3.5, opacity: 0.75, durationSec: 13, delaySec: -9.4, driftPx: 15 },
  { id: 8, kind: "crystal", leftPct: 49, sizePx: 15, opacity: 0.82, durationSec: 16, delaySec: -11.2, driftPx: -14 },
  { id: 9, kind: "dot", leftPct: 55, sizePx: 2.5, opacity: 0.58, durationSec: 10.5, delaySec: -5.3, driftPx: 11 },
  { id: 10, kind: "dot", leftPct: 61, sizePx: 3, opacity: 0.7, durationSec: 14, delaySec: -7.8, driftPx: -16 },
  { id: 11, kind: "crystal", leftPct: 67, sizePx: 12, opacity: 0.72, durationSec: 15.5, delaySec: -2.0, driftPx: 18 },
  { id: 12, kind: "dot", leftPct: 73, sizePx: 2.5, opacity: 0.48, durationSec: 9.8, delaySec: -6.9, driftPx: -10 },
  { id: 13, kind: "dot", leftPct: 79, sizePx: 4, opacity: 0.82, durationSec: 12, delaySec: -3.9, driftPx: 12 },
  { id: 14, kind: "crystal", leftPct: 84, sizePx: 14, opacity: 0.76, durationSec: 16.5, delaySec: -12.5, driftPx: -17 },
  { id: 15, kind: "dot", leftPct: 89, sizePx: 2, opacity: 0.42, durationSec: 11.2, delaySec: -8.1, driftPx: 9 },
  { id: 16, kind: "dot", leftPct: 94, sizePx: 3, opacity: 0.68, durationSec: 13.5, delaySec: -4.7, driftPx: -13 },
  { id: 17, kind: "dot", leftPct: 9, sizePx: 2, opacity: 0.4, durationSec: 14.5, delaySec: -10.3, driftPx: 12 },
  { id: 18, kind: "dot", leftPct: 28, sizePx: 3, opacity: 0.62, durationSec: 11.8, delaySec: -7.1, driftPx: -11 },
  { id: 19, kind: "crystal", leftPct: 40, sizePx: 10, opacity: 0.58, durationSec: 18, delaySec: -14.0, driftPx: 14 },
  { id: 20, kind: "dot", leftPct: 52, sizePx: 2.5, opacity: 0.5, durationSec: 10.2, delaySec: -2.9, driftPx: -8 },
  { id: 21, kind: "crystal", leftPct: 76, sizePx: 11, opacity: 0.64, durationSec: 17.5, delaySec: -9.8, driftPx: 15 },
  { id: 22, kind: "dot", leftPct: 64, sizePx: 3.5, opacity: 0.74, durationSec: 12.8, delaySec: -0.8, driftPx: -14 },
  { id: 23, kind: "dot", leftPct: 87, sizePx: 2.5, opacity: 0.55, durationSec: 10.8, delaySec: -5.6, driftPx: 11 },
  { id: 24, kind: "crystal", leftPct: 20, sizePx: 12, opacity: 0.68, durationSec: 16.2, delaySec: -13.1, driftPx: 13 },
];

type Props = {
  embedInAdmin?: boolean;
  active?: boolean;
};

export default function NewYearSnowOverlay({ embedInAdmin = false, active = true }: Props) {
  if (!active) return null;

  return (
    <div
      className={`mn-ny-snow${embedInAdmin ? " mn-ny-snow--embedded" : ""}`}
      aria-hidden="true"
    >
      {SNOW_FLAKES.map((flake) => (
        <span
          key={flake.id}
          className={`mn-ny-flake mn-ny-flake--${flake.kind}`}
          style={
            {
              left: `${flake.leftPct}%`,
              width: `${flake.sizePx}px`,
              height: `${flake.sizePx}px`,
              "--mn-snow-op": flake.opacity,
              "--mn-snow-dur": `${flake.durationSec}s`,
              "--mn-snow-delay": `${flake.delaySec}s`,
              "--mn-snow-drift": `${flake.driftPx}px`,
            } as React.CSSProperties
          }
        >
          {flake.kind === "crystal" ? (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <path d="M12 2v20M2 12h20M4.93 4.93l14.14 14.14M19.07 4.93L4.93 19.07" />
              <path d="M9.5 4.5L12 7l2.5-2.5M9.5 19.5L12 17l2.5 2.5M4.5 9.5L7 12l-2.5 2.5M19.5 9.5L17 12l2.5 2.5" />
            </svg>
          ) : null}
        </span>
      ))}
    </div>
  );
}
