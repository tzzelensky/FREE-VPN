import type { ReactNode } from "react";

export default function SettingsCard({
  title,
  sub,
  children,
  collapsible,
  open,
  onToggle,
}: {
  title: string;
  sub?: string;
  children: ReactNode;
  collapsible?: boolean;
  open?: boolean;
  onToggle?: () => void;
}) {
  if (collapsible) {
    return (
      <section
        className={`panel-settings-card grouped-inset ${open ? "is-open" : "is-collapsed"}`}
      >
        <button
          type="button"
          className="panel-settings-card__head panel-settings-card__head--toggle"
          aria-expanded={open}
          onClick={onToggle}
        >
          <span className="panel-settings-card__titles">
            <span className="panel-settings-card__title">{title}</span>
            {sub ? <span className="panel-settings-card__sub">{sub}</span> : null}
          </span>
          <span className={`panel-settings-card__chevron ${open ? "is-open" : ""}`} aria-hidden>
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <polyline points="9 18 15 12 9 6" />
            </svg>
          </span>
        </button>
        {open ? <div className="panel-settings-card__body">{children}</div> : null}
      </section>
    );
  }

  return (
    <section className="panel-settings-card grouped-inset">
      <div className="panel-settings-card__head">
        <span className="panel-settings-card__titles">
          <span className="panel-settings-card__title">{title}</span>
          {sub ? <span className="panel-settings-card__sub">{sub}</span> : null}
        </span>
      </div>
      <div className="panel-settings-card__body">{children}</div>
    </section>
  );
}
