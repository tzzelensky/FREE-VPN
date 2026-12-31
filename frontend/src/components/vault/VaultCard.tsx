import type { ReactNode } from "react";
import type { VlessCheckStatusDto } from "../../api";
import { detectProtocol, formatCardDate } from "../../lib/vaultUtils";
import VaultLatencyBadge from "./VaultLatencyBadge";
import VaultStatusChip from "./VaultStatusChip";
import VaultCopyBtn from "./VaultCopyBtn";

export type VaultCardProps = {
  id: number;
  name: string;
  originalName?: string | null;
  maskedUri: string;
  rawUri?: string | null;
  status: VlessCheckStatusDto;
  latencyMs?: number | null;
  lastCheckAt: string | null;
  active: boolean;
  selected: boolean;
  nested?: boolean;
  protocol?: string;
  consecutiveFails?: number;
  geminiAvailable?: boolean;
  badges?: ReactNode;
  metaExtra?: ReactNode;
  actions: ReactNode;
  onToggleSelect: () => void;
  onCopyUri: () => boolean | void | Promise<boolean | void>;
};

export default function VaultCard({
  id,
  name,
  originalName,
  maskedUri,
  rawUri,
  status,
  latencyMs,
  lastCheckAt,
  active,
  selected,
  nested = false,
  protocol,
  consecutiveFails = 0,
  geminiAvailable,
  badges,
  metaExtra,
  actions,
  onToggleSelect,
  onCopyUri,
}: VaultCardProps) {
  const proto = protocol || detectProtocol(rawUri || maskedUri);
  const protoLower = proto.toLowerCase();

  return (
    <article
      data-key-id={id}
      className={`vault-card vault-row${nested ? " vault-row--nested" : ""}${
        selected ? " vault-card--selected vault-row--selected" : ""
      }${!active ? " vault-card--inactive" : ""}`}
    >
      <div className="vault-card__top">
        <div className="vault-card__identity">
          <div className="vault-pick">
            <label title={`Выбрать ${name}`} className="vault-pick-label">
              <input
                type="checkbox"
                checked={selected}
                onChange={onToggleSelect}
                aria-label={`Выбрать ${name}`}
              />
            </label>
          </div>
          <span className={`vault-proto-badge vault-proto-badge--${protoLower}`}>
            {proto}
          </span>
          <span className="vault-card__title" title={name}>
            {name}
          </span>
          {originalName && originalName !== name && (
            <span
              className="vault-card__old-name"
              title={`Старое название: ${originalName}`}
            >
              ({originalName})
            </span>
          )}
          <span className="vault-card__id" title={`ID конфига: #${id}`}>
            #{id}
          </span>
        </div>

        <div className="vault-card__tags">
          <VaultStatusChip status={status} />
          {geminiAvailable && (
            <span
              className="vault-badge vault-badge--ai"
              title="Google Gemini доступен через этот конфиг (+AI)"
            >
              +AI
            </span>
          )}
          {!active && <span className="vault-badge vault-badge--off">Отключён</span>}
          {consecutiveFails > 0 && (
            <span className="vault-badge vault-badge--warn" title="Подряд сбоев при проверке">
              Сбоев: {consecutiveFails}
            </span>
          )}
          {badges}
        </div>
      </div>

      <div className="vault-uri-capsule">
        <div className="vault-uri-capsule__left">
          <svg viewBox="0 0 20 20" width="13" height="13" fill="currentColor" className="vault-uri-icon" aria-hidden>
            <path
              fillRule="evenodd"
              d="M12.586 4.586a2 2 0 1 1 2.828 2.828l-3 3a2 2 0 0 1-2.828 0 1 1 0 0 0-1.414 1.414 4 4 0 0 0 5.656 0l3-3a4 4 0 0 0-5.656-5.656l-1.5 1.5a1 1 0 1 0 1.414 1.414l1.5-1.5zm-5 5a2 2 0 0 1 2.828 0 1 1 0 1 0 1.414-1.414 4 4 0 0 0-5.656 0l-3 3a4 4 0 1 0 5.656 5.656l1.5-1.5a1 1 0 1 0-1.414-1.414l-1.5 1.5a2 2 0 1 1-2.828-2.828l3-3z"
              clipRule="evenodd"
            />
          </svg>
          <code className="vault-uri" title={maskedUri}>
            {maskedUri}
          </code>
        </div>
        <VaultCopyBtn onCopy={onCopyUri} label="Ключ" />
      </div>

      <div className="vault-card__bottom">
        <div className="vault-card__meta">
          <VaultLatencyBadge ms={latencyMs} />
          <span className="vault-meta-item" title="Время последней проверки">
            <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden>
              <circle cx="8" cy="8" r="6.25" />
              <path d="M8 4.5v3.8l2.5 1.5" />
            </svg>
            <span>{formatCardDate(lastCheckAt)}</span>
          </span>
          {metaExtra}
        </div>

        <div className="vault-card__actions">{actions}</div>
      </div>
    </article>
  );
}
