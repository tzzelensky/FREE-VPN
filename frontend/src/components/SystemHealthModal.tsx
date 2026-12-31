import { useCallback, useEffect, useState } from "react";
import { fetchDetailedHealth, type DetailedHealthDto } from "../api";
import AdminModalBackdrop from "./AdminModalBackdrop";
import { adminT, useAdminI18n } from "../i18n/adminI18n";

export function formatSystemUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);

  const parts: string[] = [];
  if (d > 0) parts.push(`${d} ${adminT("д.")}`);
  if (h > 0 || d > 0) parts.push(`${h} ${adminT("ч.")}`);
  if (m > 0 || h > 0 || d > 0) parts.push(`${m} ${adminT("мин.")}`);
  parts.push(`${s} ${adminT("сек.")}`);
  return parts.join(" ");
}

function formatTimeAgo(isoString: string | null): string {
  if (!isoString) return adminT("ещё не запускался");
  const ms = Date.parse(isoString);
  if (!Number.isFinite(ms)) return "—";
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 5) return adminT("только что");
  if (diffSec < 60) return adminT("{n} сек. назад", { n: diffSec });
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return adminT("{n} мин. назад", { n: diffMin });
  const diffH = Math.floor(diffMin / 60);
  return adminT("{n} ч. назад", { n: diffH });
}

function formatInterval(ms?: number): string | null {
  if (!ms || ms <= 0) return null;
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec} ${adminT("с.")}`;
  const min = Math.round(sec / 60);
  return `${min} ${adminT("мин.")}`;
}

export default function SystemHealthModal({
  isOpen,
  onClose,
  initialData = null,
  onDataUpdate,
}: {
  isOpen: boolean;
  onClose: () => void;
  initialData?: DetailedHealthDto | null;
  onDataUpdate?: (data: DetailedHealthDto) => void;
}) {
  const { t } = useAdminI18n();
  const [data, setData] = useState<DetailedHealthDto | null>(initialData);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (initialData) setData(initialData);
  }, [initialData]);

  const loadData = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await fetchDetailedHealth();
      setData(res);
      onDataUpdate?.(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Не удалось загрузить данные"));
    } finally {
      setLoading(false);
    }
  }, [onDataUpdate]);

  useEffect(() => {
    if (!isOpen) return;
    void loadData();
    const interval = window.setInterval(() => {
      void loadData();
    }, 10_000);
    return () => window.clearInterval(interval);
  }, [isOpen, loadData]);

  if (!isOpen) return null;

  const isHealthy = data?.summary.allHealthy ?? true;

  return (
    <AdminModalBackdrop onClose={onClose}>
      <div
        className="modal workers-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="workers-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="workers-modal__head">
          <div className="workers-modal__title-wrap">
            <span
              className={`workers-modal__dot${isHealthy ? " is-ok" : " is-err"}`}
              aria-hidden
            />
            <div>
              <h3 id="workers-modal-title" className="workers-modal__title">
                {t("Фоновые процессы (воркеры)")}
              </h3>
              {data ? (
                <p className="workers-modal__sub">
                  {t("Активны {healthy} из {total}", { healthy: data.summary.healthy, total: data.summary.total })}
                  {data.summary.running > 0 ? ` · ${t("выполняются сейчас: {n}", { n: data.summary.running })}` : ""}
                </p>
              ) : null}
            </div>
          </div>
          <div className="workers-modal__actions">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => void loadData()}
              disabled={loading}
              title={t("Обновить список процессов")}
            >
              {loading ? t("Загрузка…") : t("Обновить")}
            </button>
            <button
              type="button"
              className="modal-close"
              onClick={onClose}
              aria-label={t("Закрыть")}
            >
              ×
            </button>
          </div>
        </div>

        <div className="workers-modal__body">
          <p className="workers-modal__intro">
            {t("Фоновые службы работают по расписанию внутри сервера панели: опрашивают VPN-узлы, собирают трафик, отправляют напоминания клиентам, отключают истёкшие подписки и проверяют целостность данных.")}
          </p>

          {error ? (
            <div className="workers-modal__error" role="alert">
              {t("Ошибка:")} {error}
            </div>
          ) : null}

          {!data && loading ? (
            <div className="workers-modal__empty">{t("Загрузка фоновых процессов…")}</div>
          ) : null}

          {data ? (
            <div className="workers-modal__list">
              {data.workers.map((w) => {
                const isWorkerError = w.status === "error" || w.consecutiveFailures > 0;
                const isRunning = w.status === "running";
                const isStopped = w.status === "stopped";
                const intervalLabel = formatInterval(w.intervalMs);

                return (
                  <article
                    key={w.id}
                    className={`workers-modal__item${isWorkerError ? " is-error" : isRunning ? " is-running" : ""}`}
                  >
                    <div className="workers-modal__item-top">
                      <span className="workers-modal__item-name">{w.name}</span>
                      <span
                        className={`workers-modal__badge${
                          isRunning ? " is-running" : isWorkerError ? " is-error" : isStopped ? " is-stopped" : " is-ok"
                        }`}
                      >
                        {isRunning
                          ? t("выполняется")
                          : isWorkerError
                            ? t("ошибка")
                            : isStopped
                              ? t("остановлен")
                              : t("в ожидании")}
                      </span>
                    </div>

                    {w.description ? (
                      <p className="workers-modal__item-desc">{w.description}</p>
                    ) : null}

                    <div className="workers-modal__item-meta">
                      <span>{t("Запуск:")} {formatTimeAgo(w.lastRunAt)}</span>
                      {w.lastDurationMs != null ? <span>{t("Длительность:")} {w.lastDurationMs} {t("мс")}</span> : null}
                      <span>
                        {t("Тиков:")} {w.runCount} ({t("успехов:")} {w.successCount})
                      </span>
                      {intervalLabel ? <span>{t("Интервал:")} {intervalLabel}</span> : null}
                    </div>

                    {w.lastError ? (
                      <div className="workers-modal__item-error">{w.lastError}</div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>
    </AdminModalBackdrop>
  );
}
