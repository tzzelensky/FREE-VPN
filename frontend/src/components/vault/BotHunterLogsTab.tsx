import { useMemo, useState } from "react";
import type { BotHunterLogStatusDto, BotHunterSearchLogEntryDto } from "../../api";
import VaultCopyBtn from "./VaultCopyBtn";

export type BotHunterLogsTabProps = {
  logs: BotHunterSearchLogEntryDto[];
  clearing?: boolean;
  onClearLogs: () => void;
};

type LogFilter = "all" | "success" | "skipped" | "active";

function formatLogTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function statusLabel(status: BotHunterLogStatusDto): string {
  switch (status) {
    case "searching":
      return "Диалог";
    case "testing":
      return "Проверка РФ";
    case "success":
      return "Триал";
    case "skipped":
      return "Скип";
    case "error":
      return "Ошибка";
  }
}

export function BotHunterLogsTab({
  logs,
  clearing = false,
  onClearLogs,
}: BotHunterLogsTabProps) {
  const [filter, setFilter] = useState<LogFilter>("all");
  const [query, setQuery] = useState("");

  const counts = useMemo(() => {
    let success = 0;
    let skipped = 0;
    let active = 0;
    for (const l of logs) {
      if (l.status === "success") success++;
      else if (l.status === "skipped" || l.status === "error") skipped++;
      else active++;
    }
    return { all: logs.length, success, skipped, active };
  }, [logs]);

  const effectiveFilter: LogFilter =
    filter === "active" && counts.active === 0 ? "all" : filter;

  const filteredLogs = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^@/, "");
    return logs.filter((l) => {
      if (effectiveFilter === "success" && l.status !== "success") return false;
      if (effectiveFilter === "skipped" && l.status !== "skipped" && l.status !== "error") return false;
      if (effectiveFilter === "active" && l.status !== "searching" && l.status !== "testing") return false;
      if (!q) return true;
      return (
        l.bot_username.toLowerCase().includes(q) ||
        l.account_label.toLowerCase().includes(q) ||
        l.reason.toLowerCase().includes(q) ||
        (l.subscription_url ? l.subscription_url.toLowerCase().includes(q) : false)
      );
    });
  }, [logs, effectiveFilter, query]);

  return (
    <div className="vault-hunter-logs">
      <div className="vault-hunter-logs__toolbar">
        <div className="vault-hunter-logs__filters" role="group" aria-label="Фильтр логов">
          <button
            type="button"
            className={`vault-hunter-filter-btn${effectiveFilter === "all" ? " active" : ""}`}
            onClick={() => setFilter("all")}
          >
            Все <span className="vault-hunter-filter-btn__count">{counts.all}</span>
          </button>
          <button
            type="button"
            className={`vault-hunter-filter-btn${effectiveFilter === "success" ? " active" : ""}`}
            onClick={() => setFilter("success")}
          >
            Триалы <span className="vault-hunter-filter-btn__count">{counts.success}</span>
          </button>
          <button
            type="button"
            className={`vault-hunter-filter-btn${effectiveFilter === "skipped" ? " active" : ""}`}
            onClick={() => setFilter("skipped")}
          >
            Скипы <span className="vault-hunter-filter-btn__count">{counts.skipped}</span>
          </button>
          {counts.active > 0 && (
            <button
              type="button"
              className={`vault-hunter-filter-btn${effectiveFilter === "active" ? " active" : ""}`}
              onClick={() => setFilter("active")}
            >
              В работе <span className="vault-hunter-filter-btn__count">{counts.active}</span>
            </button>
          )}
        </div>

        <div className="vault-hunter-logs__actions">
          <input
            type="text"
            className="input vault-hunter-logs__search"
            placeholder="Поиск по @боту, аккаунту, причине..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            type="button"
            className="btn btn-sm"
            disabled={clearing || logs.length === 0}
            onClick={onClearLogs}
          >
            {clearing ? "..." : "Очистить"}
          </button>
        </div>
      </div>

      {filteredLogs.length === 0 ? (
        <div className="vault-hunter-empty">
          {logs.length === 0
            ? "Логов пока нет. Запустите поиск — здесь в реальном времени появится история обращений каждого аккаунта ко всем ботам, полученные ссылки и причины пропусков."
            : "По выбранному фильтру записей не найдено."}
        </div>
      ) : (
        <div className="vault-hunter-table vault-hunter-logs-table">
          <div className="vault-hunter-logs-table__head">
            <span>ВРЕМЯ</span>
            <span>АККАУНТ</span>
            <span>БОТ</span>
            <span>СТАТУС</span>
            <span>ПРИЧИНА / РЕЗУЛЬТАТ</span>
            <span>ССЫЛКА</span>
          </div>
          <div className="vault-hunter-table__body">
            {filteredLogs.map((entry) => {
              const isInProgress =
                entry.status === "searching" || entry.status === "testing";
              return (
                <div
                  key={entry.id}
                  className={`vault-hunter-logs-row is-${entry.status}`}
                >
                  <div className="vault-hunter-logs-row__time" title={entry.updated_at}>
                    {formatLogTime(entry.finished_at || entry.updated_at || entry.started_at)}
                  </div>

                  <div className="vault-hunter-logs-row__account" title={entry.account_label}>
                    {entry.account_label || "—"}
                  </div>

                  <div className="vault-hunter-logs-row__bot" title={`@${entry.bot_username}`}>
                    @{entry.bot_username}
                  </div>

                  <div className="vault-hunter-logs-row__status">
                    <span className={`vault-hunter-log-badge is-${entry.status}`}>
                      {isInProgress && (
                        <span className="vault-hunter-dot" aria-hidden="true" />
                      )}
                      {statusLabel(entry.status)}
                    </span>
                  </div>

                  <div className="vault-hunter-logs-row__reason" title={entry.reason}>
                    {entry.reason}
                  </div>

                  <div className="vault-hunter-logs-row__url">
                    {entry.subscription_url ? (
                      <>
                        <code
                          className="vault-hunter-url"
                          title={entry.subscription_url}
                        >
                          {entry.subscription_url}
                        </code>
                        <VaultCopyBtn
                          onCopy={() =>
                            navigator.clipboard.writeText(entry.subscription_url || "")
                          }
                          label=""
                          title="Скопировать ссылку"
                        />
                      </>
                    ) : (
                      <span className="vault-hunter-logs-row__nourl">—</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
