import { useId } from "react";

type Props = {
  golden?: boolean;
  className?: string;
};

/** Рисованная коробочка подарка для карточки ежедневного подарка. */
export default function GiftBoxIcon({ golden = false, className = "" }: Props) {
  const uid = useId().replace(/:/g, "");
  const bodyId = `mn-gift-body-${uid}`;
  const lidId = `mn-gift-lid-${uid}`;
  const ribbonId = `mn-gift-ribbon-${uid}`;

  const box = golden ? "#f59e0b" : "#ef4444";
  const boxDark = golden ? "#d97706" : "#dc2626";
  const lid = golden ? "#fbbf24" : "#f87171";
  const ribbon = golden ? "#fff7ed" : "#fde047";
  const ribbonDeep = golden ? "#fef3c7" : "#facc15";
  const bow = golden ? "#fffbeb" : "#fef08a";

  return (
    <svg
      className={`mn-gift-box-icon${golden ? " mn-gift-box-icon--golden" : ""}${className ? ` ${className}` : ""}`}
      viewBox="0 0 64 64"
      width="40"
      height="40"
      aria-hidden
    >
      <defs>
        <linearGradient id={bodyId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={lid} />
          <stop offset="100%" stopColor={box} />
        </linearGradient>
        <linearGradient id={lidId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={lid} />
          <stop offset="100%" stopColor={boxDark} />
        </linearGradient>
        <linearGradient id={ribbonId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={bow} />
          <stop offset="100%" stopColor={ribbonDeep} />
        </linearGradient>
      </defs>

      <ellipse cx="32" cy="58" rx="16" ry="3.2" fill="rgba(15,23,42,0.18)" />

      <rect x="11" y="28" width="42" height="26" rx="5" fill={`url(#${bodyId})`} />
      <rect x="11" y="28" width="42" height="6" fill="rgba(255,255,255,0.18)" />

      <rect x="8" y="20" width="48" height="11" rx="4" fill={`url(#${lidId})`} />
      <rect x="8" y="20" width="48" height="4" rx="2" fill="rgba(255,255,255,0.22)" />

      <rect x="28" y="20" width="8" height="34" rx="2" fill={`url(#${ribbonId})`} />
      <rect x="8" y="23.5" width="48" height="5" rx="1.5" fill={`url(#${ribbonId})`} />

      <ellipse cx="22" cy="14" rx="9" ry="6" fill={bow} transform="rotate(-18 22 14)" />
      <ellipse cx="42" cy="14" rx="9" ry="6" fill={ribbon} transform="rotate(18 42 14)" />
      <circle cx="32" cy="15" r="4.2" fill={ribbonDeep} />
      <circle cx="32" cy="15" r="2.2" fill={bow} />
      <circle cx="30.5" cy="13.5" r="0.9" fill="rgba(255,255,255,0.75)" />
    </svg>
  );
}
