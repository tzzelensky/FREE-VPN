import type { ReactNode } from "react";
import { DismissXIcon } from "./VaultIcons";

export default function VaultBulkDock({
  selectedCount,
  onClear,
  children,
}: {
  selectedCount: number;
  onClear: () => void;
  children: ReactNode;
}) {
  if (selectedCount <= 0) return null;

  return (
    <div className="vault-bulk-bar" role="toolbar" aria-label="Массовые действия">
      <div className="vault-bulk-bar__count">
        <span className="vault-bulk-bar__badge">{selectedCount}</span>
        <span>Выбрано элементов</span>
      </div>
      <div className="vault-bulk-bar__actions">{children}</div>
      <button
        type="button"
        className="vault-action-btn vault-action-btn--ghost vault-bulk-bar__clear"
        onClick={onClear}
        title="Снять выбор"
      >
        <DismissXIcon size={13} />
        <span>Снять выбор</span>
      </button>
    </div>
  );
}
