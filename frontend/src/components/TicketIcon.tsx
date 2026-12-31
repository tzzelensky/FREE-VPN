import { useId, type SVGProps } from "react";

type Props = SVGProps<SVGSVGElement> & {
  size?: number;
};

/** Рисованный билет вместо эмодзи 🎟️. */
export default function TicketIcon({ size = 22, className = "", ...rest }: Props) {
  const uid = useId().replace(/:/g, "");
  const gradId = `mn-ticket-grad-${uid}`;

  return (
    <svg
      className={`mn-ticket-icon${className ? ` ${className}` : ""}`}
      viewBox="0 0 32 32"
      width={size}
      height={size}
      aria-hidden
      {...rest}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="var(--mn-accent-from, var(--mn-primary-solid, #2563eb))" />
          <stop offset="100%" stopColor="var(--mn-accent-to, var(--mn-primary-solid, #38bdf8))" />
        </linearGradient>
      </defs>
      <path
        d="M4.5 11.2c0-1.5 1.2-2.7 2.7-2.7h17.6c1.5 0 2.7 1.2 2.7 2.7v2.1a2.3 2.3 0 0 0 0 4.6v2.1c0 1.5-1.2 2.7-2.7 2.7H7.2c-1.5 0-2.7-1.2-2.7-2.7v-2.1a2.3 2.3 0 0 0 0-4.6v-2.1Z"
        fill={`url(#${gradId})`}
      />
      <path
        d="M12.2 9.2v13.6"
        fill="none"
        stroke="rgba(255,255,255,0.55)"
        strokeWidth="1.4"
        strokeDasharray="2.2 2.4"
        strokeLinecap="round"
      />
      <circle cx="18.6" cy="14.2" r="1.35" fill="rgba(255,255,255,0.9)" />
      <circle cx="22.4" cy="14.2" r="1.35" fill="rgba(255,255,255,0.55)" />
      <rect x="16.8" y="17.6" width="7.6" height="1.6" rx="0.8" fill="rgba(255,255,255,0.75)" />
      <rect x="16.8" y="20.2" width="5.2" height="1.35" rx="0.7" fill="rgba(255,255,255,0.45)" />
    </svg>
  );
}
