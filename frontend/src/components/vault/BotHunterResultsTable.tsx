import type { TrialBotHarvestedResultDto } from "../../api";
import VaultCopyBtn from "./VaultCopyBtn";
import { formatVaultGb, formatVaultSubscriptionTraffic } from "../../lib/vaultUtils";

export function BotHunterResultsTable({
  results,
  addingId,
  onAddToVault,
  onDeleteResult,
}: {
  results: TrialBotHarvestedResultDto[];
  addingId: string | null;
  onAddToVault: (resultId: string) => void;
  onDeleteResult: (resultId: string) => void;
}) {
  if (results.length === 0) {
    return (
      <div className="vault-hunter-empty">
        Пока пусто. Нажмите «Запустить» — агент опросит ботов параллельно со всех активных аккаунтов и отберёт триалы с трафиком более 50 ГБ.
      </div>
    );
  }
  return (
    <div className="vault-hunter-table">
      <div className="vault-hunter-table__head">
        <span>БОТ</span>
        <span>ТРИАЛ / ТРАФИК</span>
        <span>СТАТУС</span>
        <span>АККАУНТ</span>
        <span>ССЫЛКА</span>
        <span className="is-right">ДЕЙСТВИЯ</span>
      </div>
      <div className="vault-hunter-table__body">
        {results.map((r) => {
          const traffic = formatVaultSubscriptionTraffic(r);
          const trafficText = traffic
            ? traffic.isUnlimited
              ? "Безлимит"
              : traffic.remainingBytes != null
                ? formatVaultGb(traffic.remainingBytes)
                : traffic.label
            : null;
          return (
            <div
              key={r.id}
              className={`vault-hunter-row${r.added_to_vault ? " is-added" : ""}`}
            >
              <div className="vault-hunter-row__bot" title={`@${r.bot_username}`}>
                @{r.bot_username}
              </div>

              <div
                className="vault-hunter-row__trial"
                title={traffic?.tooltip ?? r.trial_duration_human}
              >
                <span>{r.trial_duration_human}</span>
                {trafficText && (
                  <span className="vault-hunter-row__traffic"> · {trafficText}</span>
                )}
              </div>

              <div className="vault-hunter-row__status">
                <span
                  className={`vault-hunter-status-dot${
                    r.working_configs > 0 ? " is-ok" : " is-warn"
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {r.working_configs}/{r.total_configs}
                  {r.avg_latency_ms ? ` · ${r.avg_latency_ms} ms` : ""}
                </span>
              </div>

              <div className="vault-hunter-row__account" title={r.account_label || ""}>
                {r.account_label || "—"}
              </div>

              <div className="vault-hunter-row__url">
                <code className="vault-hunter-url" title={r.subscription_url}>
                  {r.subscription_url}
                </code>
                <VaultCopyBtn
                  onCopy={() => navigator.clipboard.writeText(r.subscription_url)}
                  label=""
                  title="Скопировать ссылку"
                />
              </div>

              <div className="vault-hunter-row__actions">
                <button
                  type="button"
                  className={`btn btn-sm ${r.added_to_vault ? "vault-hunter-added-btn" : "primary"}`}
                  disabled={r.added_to_vault || addingId === r.id}
                  onClick={() => onAddToVault(r.id)}
                >
                  {r.added_to_vault
                    ? "Добавлено"
                    : addingId === r.id
                      ? "..."
                      : "Добавить"}
                </button>
                <button
                  type="button"
                  className="btn btn-sm vault-hunter-icon-btn"
                  title="Удалить результат"
                  aria-label={`Удалить @${r.bot_username}`}
                  onClick={() => onDeleteResult(r.id)}
                >
                  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M2.5 4.5h11" />
                    <path d="M6 2.5h4" />
                    <path d="M4.5 4.5l.6 8.5a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.5" />
                    <path d="M6.8 7.5v4M9.2 7.5v4" />
                  </svg>
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
