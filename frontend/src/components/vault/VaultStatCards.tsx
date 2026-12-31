import type { ReactNode } from "react";

function formatDt(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("ru-RU", {
      dateStyle: "short",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

export type VaultStatItem = {
  id: string;
  label: string;
  value: ReactNode;
  icon?: ReactNode;
  tone?: "ok" | "bad" | "warn" | "info" | "neutral";
  onClick?: () => void;
  title?: string;
  isSmallText?: boolean;
};

export default function VaultStatCards({ items }: { items: VaultStatItem[] }) {
  return (
    <div className="vault-stats">
      {items.map((it) => {
        const isClickable = typeof it.onClick === "function";
        const toneClass = it.tone ? `vault-stat-card--${it.tone}` : "";
        const clickableClass = isClickable ? "vault-stat-card--clickable" : "";

        const content = (
          <>
            <div className="vault-stat-card__top">
              <span className="vault-stat-label">{it.label}</span>
              {it.icon ? <span className="vault-stat-icon">{it.icon}</span> : null}
            </div>
            <div className="vault-stat-card__bottom">
              {it.isSmallText ? (
                <span className="vault-stat-val vault-stat-sm">{it.value}</span>
              ) : (
                <strong className="vault-stat-val">{it.value}</strong>
              )}
            </div>
          </>
        );

        if (isClickable) {
          return (
            <button
              key={it.id}
              type="button"
              className={`vault-stat-card ${toneClass} ${clickableClass}`}
              onClick={it.onClick}
              title={it.title}
            >
              {content}
            </button>
          );
        }

        return (
          <div
            key={it.id}
            className={`vault-stat-card ${toneClass}`}
            title={it.title}
          >
            {content}
          </div>
        );
      })}
    </div>
  );
}

export { formatDt };
