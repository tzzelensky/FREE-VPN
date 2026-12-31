export default function VaultLatencyBadge({ ms }: { ms: number | null | undefined }) {
  if (ms == null) return null;
  const tone = ms < 150 ? "ok" : ms < 350 ? "warn" : "bad";
  return (
    <span
      className={`vault-latency-pill vault-latency-pill--${tone}`}
      title={`Задержка: ${ms} мс`}
    >
      <svg
        viewBox="0 0 16 16"
        width="11"
        height="11"
        fill="currentColor"
        aria-hidden
      >
        <rect x="2" y="10" width="2.5" height="4" rx="0.5" />
        <rect
          x="6.5"
          y={ms < 350 ? "6" : "10"}
          width="2.5"
          height={ms < 350 ? "8" : "4"}
          rx="0.5"
          opacity={ms >= 350 ? 0.35 : 1}
        />
        <rect
          x="11"
          y={ms < 150 ? "2" : "10"}
          width="2.5"
          height={ms < 150 ? "12" : "4"}
          rx="0.5"
          opacity={ms >= 150 ? 0.35 : 1}
        />
      </svg>
      <span>{ms} мс</span>
    </span>
  );
}
