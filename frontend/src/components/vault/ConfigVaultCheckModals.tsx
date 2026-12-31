import { useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { createPortal, flushSync } from "react-dom";
import type { ConfigVaultCheckDto, ConfigVaultKeyDto, VlessCheckStatusDto } from "../../api";
import { VAULT_STATUS_LABEL, formatVaultDt } from "../../lib/vaultUtils";
import AdminModalBackdrop from "../AdminModalBackdrop";
import { countryFlagEmoji } from "../../flagEmoji";
import { CheckMarkIcon, CheckPulseIcon, DismissXIcon, HistoryClockIcon } from "./VaultIcons";
import type { CheckRunState } from "./configVaultCheckHelpers";

type HistoryModalProps = {
  historyKey: ConfigVaultKeyDto | null;
  history: ConfigVaultCheckDto[];
  historyFilter: { status: string; triggered: string };
  setHistoryFilter: Dispatch<SetStateAction<{ status: string; triggered: string }>>;
  onReload: () => void;
  onClose: () => void;
};

export function ConfigVaultCheckHistoryModal({
  historyKey,
  history,
  historyFilter,
  setHistoryFilter,
  onReload,
  onClose,
}: HistoryModalProps) {
  if (!historyKey) return null;
  return (
    <div className="modal-backdrop">
      <div className="modal vault-modal">
        <div className="modal-head">
          <h2>История: {historyKey.name}</h2>
          <button type="button" className="modal-close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="modal-body">
          <div className="vault-filters">
            <select
              className="input"
              value={historyFilter.status}
              onChange={(e) => setHistoryFilter((f) => ({ ...f, status: e.target.value }))}
            >
              <option value="">Все статусы</option>
              <option value="available">Доступен</option>
              <option value="unavailable">Недоступен</option>
              <option value="unstable">Нестабильно</option>
            </select>
            <select
              className="input"
              value={historyFilter.triggered}
              onChange={(e) => setHistoryFilter((f) => ({ ...f, triggered: e.target.value }))}
            >
              <option value="">Все</option>
              <option value="manual">Ручная</option>
              <option value="auto">Авто</option>
            </select>
            <button type="button" className="btn btn-sm" onClick={onReload}>
              Применить
            </button>
          </div>
          <div className="vault-history-table">
            {history.length === 0 ? (
              <p className="vault-hint" style={{ padding: "1.5rem", textAlign: "center" }}>
                Нет записей проверок
              </p>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Время</th>
                    <th>Статус</th>
                    <th>Успех</th>
                    <th>Задержка</th>
                    <th>Источник</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((c) => (
                    <tr key={c.id}>
                      <td>{formatVaultDt(c.checked_at)}</td>
                      <td>{VAULT_STATUS_LABEL[c.status as VlessCheckStatusDto] ?? c.status}</td>
                      <td>
                        {c.attempts_success}/{c.attempts_total}
                      </td>
                      <td>{c.avg_latency_ms ?? "—"}</td>
                      <td>{c.triggered_by === "auto" ? "Авто" : "Ручная"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            Закрыть
          </button>
        </div>
      </div>
    </div>
  );
}

function CheckMeter({ run, compact = false }: { run: CheckRunState; compact?: boolean }) {
  const ratio = run.total > 0 ? Math.min(1, run.done / run.total) : 0;
  const percent = Math.round(ratio * 100);
  return (
    <span
      className={`vault-check-meter${compact ? " is-compact" : ""}`}
      role="progressbar"
      aria-hidden={compact}
      aria-label="Проверено ключей"
      aria-valuenow={percent}
      aria-valuetext={`${run.done} из ${run.total}`}
    >
      <svg viewBox="0 0 160 160" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="vault-check-gradient" x1="100%" y1="0%" x2="0%" y2="30%">
            <stop stopColor="var(--accent)" />
            <stop offset="1" stopColor="var(--vault-mint)" />
          </linearGradient>
        </defs>
        {!compact && (
          <circle cx="80" cy="80" r="76" stroke="var(--muted)" strokeOpacity=".4"
            strokeWidth="4" pathLength="60" strokeDasharray=".18 .82" />
        )}
        <g transform="rotate(-90 80 80)" strokeWidth={compact ? 12 : 10}>
          <circle cx="80" cy="80" r="64" stroke="var(--border)" />
          <circle
            className="vault-check-meter__arc"
            cx="80" cy="80" r="64" pathLength="100"
            stroke="url(#vault-check-gradient)" strokeLinecap="round"
            strokeDasharray="100" strokeDashoffset={100 * (1 - ratio)}
          />
        </g>
        {!compact && run.phase === "running" && (
          <circle className="vault-check-meter__tip" cx="80" cy="16" r="3" fill="var(--primary-btn-text)"
            style={{ transform: `rotate(${ratio * 360}deg)` }} />
        )}
      </svg>
      <strong>{percent}<span>%</span></strong>
      {!compact && <span className="vault-check-meter__count">{run.done} из {run.total}</span>}
    </span>
  );
}

function CheckFailure({ item, expanded, onToggle }: {
  item: CheckRunState["failures"][number];
  expanded: boolean;
  onToggle: () => void;
}) {
  const prefix = item.name.match(/^\p{Regional_Indicator}{2}/u)?.[0];
  const flag = prefix || countryFlagEmoji(item.country_code ?? "");
  const name = prefix ? item.name.slice(prefix.length).trim() : item.name;
  const unstable = item.last_check_status === "unstable";
  const row = (
    <>
      <span className="vault-check-failure__flag">{flag || <CheckPulseIcon size={18} />}</span>
      <span className="vault-check-failure__name">{name || "Ключ"}</span>
      <span className="vault-check-failure__id">#{item.id}</span>
      <span className={`vault-check-failure__state${unstable ? " is-unstable" : ""}`}>
        {unstable ? "Нестабилен" : "Недоступен"}
      </span>
    </>
  );

  return (
    <li className="vault-check-failure">
      {item.last_error ? (
        <>
          <button type="button" className="vault-check-failure__row" aria-expanded={expanded} onClick={onToggle}>
            {row}
          </button>
          {expanded && <p>{item.last_error}</p>}
        </>
      ) : (
        <div className="vault-check-failure__row">{row}</div>
      )}
    </li>
  );
}

type CheckRunModalProps = {
  checkRun: CheckRunState;
  minimized: boolean;
  setMinimized: (value: boolean) => void;
  onClose: () => void;
};

export function ConfigVaultCheckRunModal({ checkRun, minimized, setMinimized, onClose }: CheckRunModalProps) {
  const dialog = useRef<HTMLDivElement>(null);
  const dock = useRef<HTMLButtonElement>(null);
  const failureList = useRef<HTMLUListElement>(null);
  const scrollTop = useRef(0);
  const [expandedKey, setExpandedKey] = useState<number | null>(null);
  const running = checkRun.phase === "running";
  const failed = checkRun.phase === "error";
  const failureCount = checkRun.failures.length;
  const status = failed ? "Ошибка проверки" : running ? checkRun.title : "Проверка завершена";

  useLayoutEffect(() => {
    if (minimized) {
      dock.current?.focus({ preventScroll: true });
      return;
    }
    dialog.current?.focus({ preventScroll: true });
    if (failureList.current) failureList.current.scrollTop = scrollTop.current;
    const shell = document.querySelector<HTMLElement>(".admin-shell");
    if (!shell || shell.inert) return;
    shell.inert = true;
    return () => {
      shell.inert = false;
    };
  }, [minimized]);

  function toggleWindow() {
    if (failureList.current) scrollTop.current = failureList.current.scrollTop;
    if (!document.startViewTransition || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setMinimized(!minimized);
      return;
    }
    document.startViewTransition(() => flushSync(() => setMinimized(!minimized)));
  }

  if (minimized) {
    return createPortal(
      <button
        ref={dock}
        type="button"
        className={`vault-check-dock is-${checkRun.phase}`}
        onClick={toggleWindow}
        title="Развернуть проверку ключей"
        aria-haspopup="dialog"
        aria-label={`Развернуть проверку ключей. ${status}. Проверено ${checkRun.done} из ${checkRun.total}. Успешно ${checkRun.success}, с ошибками ${failureCount}.`}
      >
        <CheckMeter run={checkRun} compact />
        <span className="vault-check-dock__content">
          <strong role="status">{status}</strong>
          <span className="vault-check-dock__counts">
            {checkRun.done} из {checkRun.total}
            <span className="vault-check-dock__ok"><CheckMarkIcon />{checkRun.success}</span>
            <span className="vault-check-dock__bad"><DismissXIcon />{failureCount}</span>
          </span>
        </span>
        <span className="vault-check-dock__expand" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M4 10V4h6M4 4l6.5 6.5M20 14v6h-6m6 0-6.5-6.5" />
          </svg>
        </span>
      </button>,
      document.body,
    );
  }

  return (
    <AdminModalBackdrop className="vault-check-run-backdrop" onClose={running ? toggleWindow : onClose}>
      <div
        ref={dialog}
        tabIndex={-1}
        className={`modal vault-check-run-modal is-${checkRun.phase}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="vault-check-run-title"
      >
        <header className="vault-check-run__head">
          <span className="vault-check-run__icon" aria-hidden="true">
            {running ? <CheckPulseIcon size={23} /> : failed ? <DismissXIcon size={22} /> : <CheckMarkIcon size={22} />}
          </span>
          <div className="vault-check-run__heading">
            <h2 id="vault-check-run-title">{checkRun.title}</h2>
            <span className="vault-check-run__status" role="status">{running ? "В процессе" : status}</span>
          </div>
          <button
            type="button"
            className="vault-check-run__minimize"
            onClick={toggleWindow}
            title={running ? "Свернуть и продолжить проверку в фоне" : "Свернуть проверку ключей"}
            aria-label="Свернуть проверку ключей"
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 4l10 10M6 14h8V6M4 20h16" />
            </svg>
            <span>Свернуть</span>
          </button>
          {!running && (
            <button type="button" className="modal-close" onClick={onClose} aria-label="Закрыть">
              <DismissXIcon size={17} />
            </button>
          )}
        </header>
        <div className="modal-body vault-check-run__body">
          <div className="vault-check-run__overview">
            <CheckMeter run={checkRun} />
            <dl className="vault-check-run__metrics">
              <div className="is-ok">
                <dt><CheckMarkIcon size={17} />Успешно</dt>
                <dd>{checkRun.success}</dd>
              </div>
              <div className="is-bad">
                <dt><DismissXIcon size={17} />С ошибками</dt>
                <dd>{failureCount}</dd>
              </div>
              <div>
                <dt><HistoryClockIcon size={17} />Осталось</dt>
                <dd>{checkRun.remaining}</dd>
              </div>
            </dl>
          </div>
          {failed && <div role="alert" className="vault-check-run__error">{checkRun.error}</div>}
          {checkRun.alreadyRunning && (
            <p className="vault-hint">Проверка уже шла. Счётчики учитывают результаты с момента подключения.</p>
          )}
          {(checkRun.keysTotal != null || checkRun.serversTotal != null) && (
            <p className="vault-hint" style={{ margin: "0" }}>
              {[
                checkRun.keysTotal != null ? `конфигов: ${checkRun.keysTotal}` : null,
                checkRun.serversTotal != null && checkRun.serversTotal > 0
                  ? `серверов панели: ${checkRun.serversTotal}`
                  : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          )}
          {checkRun.subscriptionRefresh && (
            <div className={`vault-check-run__sub-refresh ${checkRun.subscriptionRefresh.ok ? "is-ok" : "is-bad"}`}>
              <span className="vault-check-run__sub-refresh-label">Обновление подписки</span>
              <span className="vault-check-run__sub-refresh-value">
                {checkRun.subscriptionRefresh.ok
                  ? `OK · HTTP ${checkRun.subscriptionRefresh.status_code ?? "—"}` +
                    (checkRun.subscriptionRefresh.via_tunnel === false ? "" : " · через туннель")
                  : checkRun.subscriptionRefresh.error ?? "ошибка"}
              </span>
            </div>
          )}

          {failureCount > 0 ? (
            <section className="vault-check-run__failures" aria-labelledby="vault-failures-title">
              <h3 id="vault-failures-title">Сбои проверки <span>{failureCount}</span></h3>
              <ul ref={failureList} tabIndex={0} aria-labelledby="vault-failures-title">
                {checkRun.failures.map((item) => (
                  <CheckFailure
                    key={item.id}
                    item={item}
                    expanded={expandedKey === item.id}
                    onToggle={() => setExpandedKey(expandedKey === item.id ? null : item.id)}
                  />
                ))}
              </ul>
            </section>
          ) : !failed && (
            <p className="vault-check-run__empty">
              {checkRun.total === 0 ? "Нет активных ключей" : running ? "Пока без сбоев" : "Сбоев не обнаружено"}
            </p>
          )}
        </div>
        <footer className="vault-check-run__footer">
          {running ? (
            <>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <path d="M12 11v5m0-9v.25" />
              </svg>
              При сворачивании проверка продолжится в фоне
            </>
          ) : (
            <button type="button" className="primary" onClick={onClose}>Закрыть</button>
          )}
        </footer>
      </div>
    </AdminModalBackdrop>
  );
}
