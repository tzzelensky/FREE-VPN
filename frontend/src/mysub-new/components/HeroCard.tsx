import type { ReactNode } from "react";

type Props = {
  caption: string;
  title: ReactNode;
  badges?: Array<string | null | undefined>;
  compact?: boolean;
  className?: string;
  action?: ReactNode;
  children?: ReactNode;
};

function ShieldMark() {
  return (
    <svg className="mn-hero__mark" viewBox="0 0 120 130" aria-hidden="true">
      <path
        d="M60 6 109 24v44c0 31-20 50-49 60-29-10-49-29-49-60V24z"
        fill="none"
        stroke="currentColor"
        strokeWidth="9"
        strokeLinejoin="round"
      />
      <path d="M64 36 44 74h14l-4 26 24-40H64l6-24z" fill="currentColor" />
    </svg>
  );
}

export default function HeroCard({ caption, title, badges, compact, className, action, children }: Props) {
  const visibleBadges = (badges ?? []).filter((b): b is string => Boolean(b && b.trim()));
  return (
    <section className={`mn-hero${compact ? " mn-hero--compact" : ""}${className ? ` ${className}` : ""}`}>
      <ShieldMark />
      <div className="mn-hero__body">
        <span className="mn-hero__caption">{caption}</span>
        <div className="mn-hero__title-row">
          <h2 className="mn-hero__title">{title}</h2>
          {action ? <div className="mn-hero__action">{action}</div> : null}
        </div>
        {visibleBadges.length > 0 ? (
          <div className="mn-hero__badges">
            {visibleBadges.map((b) => (
              <span key={b} className="mn-hero__badge">
                {b}
              </span>
            ))}
          </div>
        ) : null}
        {children}
      </div>
    </section>
  );
}
