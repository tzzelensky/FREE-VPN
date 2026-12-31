import { useCallback, useEffect, useState } from "react";
import {
  fetchSystemAvailability,
  sendTestSystemAvailabilityAlert,
  triggerSystemAvailabilityCheck,
  type SystemAvailabilityDto,
} from "../../api";
import { formatTimeAgo } from "../../lib/timeAgo";
import { useAdminI18n } from "../../i18n/adminI18n";

export default function SystemAvailabilityCard() {
  const { t } = useAdminI18n();
  const [data, setData] = useState<SystemAvailabilityDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [testingAlert, setTestingAlert] = useState(false);
  const [notice, setNotice] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const snap = await fetchSystemAvailability();
      setData(snap);
    } catch {
      /* ignore initial error */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => {
      void load();
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  async function onManualCheck() {
    setChecking(true);
    setNotice(null);
    try {
      const snap = await triggerSystemAvailabilityCheck();
      setData(snap);
      setNotice({ kind: "ok", text: t("Проверка доступности завершена.") });
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : t("Ошибка проверки") });
    } finally {
      setChecking(false);
    }
  }

  async function onTestAlert() {
    setTestingAlert(true);
    setNotice(null);
    try {
      const res = await sendTestSystemAvailabilityAlert();
      setNotice({
        kind: "ok",
        text: t("Тестовый алерт отправлен в Telegram ({count} адм.).", { count: res.recipients }),
      });
    } catch (e) {
      setNotice({ kind: "err", text: e instanceof Error ? e.message : t("Не удалось отправить алерт") });
    } finally {
      setTestingAlert(false);
    }
  }

  const overall = data?.overall ?? "ok";
  const overallText =
    overall === "ok"
      ? t("Все сервисы доступны")
      : overall === "degraded"
        ? t("Есть предупреждения")
        : t("Есть недоступные сервисы");

  return (
    <section className="panel home-avail" aria-label={t("Мониторинг доступности и алерты")}>
      <div className="home-avail__head">
        <div className="home-avail__title-wrap">
          <h2 className="home-avail__title">{t("Доступность системы и алерты")}</h2>
          <div className="home-avail__badges">
            <span className={`home-avail__pill home-avail__pill--${overall}`}>
              <span className="home-avail__dot" aria-hidden />
              {loading ? t("Загрузка…") : overallText}
            </span>
            {data ? (
              <span className="home-avail__meta">
                {data.alertsConfigured
                  ? t("TG-алерты: вкл ({count} адм.)", { count: data.adminRecipientsCount })
                  : t("TG-алерты не настроены")}
                {data.checkedAt ? ` · ${t("проверка")} ${formatTimeAgo(data.checkedAt)}` : ""}
              </span>
            ) : null}
          </div>
        </div>

        <div className="home-avail__actions">
          <button
            type="button"
            className={`home-avail__icon-btn${checking ? " is-spinning" : ""}`}
            disabled={checking}
            onClick={() => void onManualCheck()}
            title={t("Проверить доступность сейчас")}
            aria-label={t("Проверить доступность сейчас")}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <path d="M21 3v6h-6" />
            </svg>
          </button>
          <button
            type="button"
            className="home-avail__icon-btn"
            disabled={testingAlert || !data?.alertsConfigured}
            title={
              data?.alertsConfigured
                ? t("Отправить тестовый алерт в Telegram")
                : t("Настройте TELEGRAM_BOT_TOKEN и Telegram ID администратора")
            }
            aria-label={t("Отправить тестовый алерт в Telegram")}
            onClick={() => void onTestAlert()}
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
              <path d="M13.73 21a2 2 0 0 1-3.46 0" />
            </svg>
          </button>
        </div>
      </div>

      {notice ? (
        <div className={`home-avail__notice home-avail__notice--${notice.kind}`} role="status">
          {notice.text}
        </div>
      ) : null}

      {data && data.checks.length > 0 ? (
        <div className="home-avail__grid">
          {data.checks.map((c) => (
            <div key={c.id} className={`home-avail__item home-avail__item--${c.status}`}>
              <div className="home-avail__item-top">
                <span className="home-avail__item-name">{c.name}</span>
                <span className={`home-avail__status home-avail__status--${c.status}`}>
                  {c.status === "ok"
                    ? c.latencyMs != null && c.latencyMs > 0
                      ? `${c.latencyMs} ${t("мс")}`
                      : "OK"
                    : c.status === "degraded"
                      ? t("Сбой (1)")
                      : t("Недоступен")}
                </span>
              </div>
              {c.error ? (
                <div className="home-avail__item-err" title={c.error}>
                  {c.error}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : !loading ? (
        <p className="sub" style={{ margin: "0.5rem 0 0" }}>
          {t("Проверки запустятся автоматически через несколько секунд или нажмите «Проверить сейчас».")}
        </p>
      ) : null}

      {data && data.recentEvents.length > 0 ? (
        <div className="home-avail__events">
          <div className="home-avail__events-title">{t("Последние события")}</div>
          <ul className="home-avail__events-list">
            {data.recentEvents.slice(0, 5).map((ev) => (
              <li key={ev.id} className={`home-avail__event home-avail__event--${ev.kind}`}>
                <span className="home-avail__event-badge">
                  {ev.kind === "down" ? t("Сбой") : t("Восстановлено")}
                </span>
                <span className="home-avail__event-name">{ev.checkName}</span>
                <span className="home-avail__event-detail">{ev.detail}</span>
                <span className="home-avail__event-time">{formatTimeAgo(ev.at)}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
