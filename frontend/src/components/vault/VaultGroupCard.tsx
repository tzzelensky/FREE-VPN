import type { ReactNode } from "react";
import { pluralRu } from "../../lib/vaultUtils";

export type VaultGroupCardProps = {
  id: number;
  name: string;
  /** When set, replaces the default title strong element (e.g. inline rename). */
  titleNode?: ReactNode;
  collapsed: boolean;
  onToggleCollapse: () => void;
  count: number;
  countLabel?: string;
  metaExtra?: ReactNode;
  actions: ReactNode;
  children: ReactNode;
};

export default function VaultGroupCard({
  id,
  name,
  titleNode,
  collapsed,
  onToggleCollapse,
  count,
  countLabel,
  metaExtra,
  actions,
  children,
}: VaultGroupCardProps) {
  const badgeText = countLabel
    ? `${count} ${countLabel}`
    : `${count} ${pluralRu(count, "конфиг", "конфига", "конфигов")}`;

  return (
    <section data-group-id={id} className={`vault-group ${collapsed ? "vault-group--collapsed" : "vault-group--expanded"}`}>
      <header className="vault-group-head" onClick={onToggleCollapse}>
        <div className="vault-group-head-top">
          <div className="vault-group-identity">
            <div className="vault-group-icon" aria-hidden>
              <svg viewBox="0 0 20 20" width="16" height="16" fill="currentColor">
                <path d="M2 4.75C2 3.78 2.78 3 3.75 3h3.5c.6 0 1.16.24 1.57.65l1.08 1.1c.2.2.48.32.78.32h5.57c.97 0 1.75.78 1.75 1.75v8.5c0 .97-.78 1.75-1.75 1.75H3.75C2.78 17.07 2 16.29 2 15.32v-10.57z" />
              </svg>
            </div>

            <div className="vault-group-title-wrap">
              {titleNode ?? <strong className="vault-group-title">{name}</strong>}
            </div>
          </div>

          <div
            className="vault-group-head-actions"
            onClick={(e) => e.stopPropagation()}
          >
            {actions}
          </div>

          <button
            type="button"
            className={`vault-group-toggle${collapsed ? "" : " is-expanded"}`}
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Развернуть группу" : "Свернуть группу"}
            onClick={(e) => {
              e.stopPropagation();
              onToggleCollapse();
            }}
            title={collapsed ? "Развернуть группу" : "Свернуть группу"}
          >
            <svg
              viewBox="0 0 20 20"
              width="16"
              height="16"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.1"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="vault-group-toggle-svg"
              aria-hidden
            >
              <path d="M5.5 7.75 10 12.25 14.5 7.75" />
            </svg>
          </button>
        </div>

        <div className="vault-group-head-meta">
          <span className="vault-badge vault-badge--group">{badgeText}</span>
          {metaExtra}
        </div>
      </header>

      {!collapsed && <div className="vault-group-body">{children}</div>}
    </section>
  );
}
