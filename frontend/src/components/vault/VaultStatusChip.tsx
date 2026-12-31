import type { VlessCheckStatusDto } from "../../api";

const STATUS_LABELS: Record<VlessCheckStatusDto, string> = {
  available: "Доступен",
  unavailable: "Недоступен",
  unstable: "Нестабильно",
  never: "Не проверялся",
  checking: "Проверяется",
};

export default function VaultStatusChip({ status }: { status: VlessCheckStatusDto }) {
  const label = STATUS_LABELS[status] ?? status;
  return (
    <span className={`vault-status-chip vault-status-chip--${status}`}>
      <span className="vault-status-dot" aria-hidden />
      <span>{label}</span>
    </span>
  );
}
