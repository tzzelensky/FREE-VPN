import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  notifyUserExpiring,
  renewUserSubscription,
  type UserDto,
} from "../api";
import {
  calendarDaysUntilExpiry,
  isExpirySoon,
  isTrafficSoon,
  remainingTrafficGb,
} from "../dashboardStats";
import {
  formatNotifyExpiryError,
  userExpiryNotifyEligible,
} from "../expiryNotify";
import { usePanelSettings } from "../panelSettingsContext";
import { prefetchUsersInBackground } from "../usersPrefetch";
import { notifyUsersChanged } from "../usersEvents";
import AdminModalBackdrop from "./AdminModalBackdrop";
import { adminT, useAdminI18n } from "../i18n/adminI18n";
import { pluralForm } from "../i18n/translate";
import type { AppLanguage } from "../i18n/types";

export type HomeStatsModalMode = "online" | "warn";

type Props = {
  mode: HomeStatsModalMode;
  users: UserDto[];
  usersVisible: boolean;
  onClose: () => void;
};

function ExpiryNotifyStatusIcon({ status, hint }: { status: "sent" | "waiting" | "error"; hint?: string }) {
  const title = hint || (status === "sent" ? adminT("Доставлено") : status === "waiting" ? adminT("Ожидает отправки") : adminT("Ошибка"));
  if (status === "sent") {
    return (
      <span className="admin-expiry-notify-icon admin-expiry-notify-icon--sent" title={title} aria-label={title}>
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden>
          <circle cx="12" cy="12" r="10" fill="currentColor" opacity="0.18" />
          <path
            d="M8 12.5l2.5 2.5L16 9"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
    );
  }
  if (status === "waiting") {
    return (
      <span className="admin-expiry-notify-icon admin-expiry-notify-icon--wait" title={title} aria-label={title}>
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 7v5l3 2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    );
  }
  return (
    <span className="admin-expiry-notify-icon admin-expiry-notify-icon--err" title={title} aria-label={title}>
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
        <circle cx="12" cy="12" r="9" />
        <path d="M15 9l-6 6M9 9l6 6" strokeLinecap="round" />
      </svg>
    </span>
  );
}

function IconBell() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M10.3 21a1.7 1.7 0 0 0 3.4 0" strokeLinecap="round" />
    </svg>
  );
}

function IconRenew() {
  return (
    <svg
      className="admin-renew-sub-btn__icon"
      viewBox="0 0 24 24"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M21 12a9 9 0 1 1-2.6-6.3" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

function formatSoonHint(u: UserDto, now: number, lang: AppLanguage, dateLocale: string): string {
  const parts: string[] = [];
  if (isExpirySoon(u, now) && u.expiry_time > now) {
    const days = Math.max(0, calendarDaysUntilExpiry(u.expiry_time, now));
    if (days <= 0) {
      parts.push(adminT("сегодня"));
    } else {
      parts.push(
        `${days} ${pluralForm(lang, days, {
          ru: ["день", "дня", "дней"],
          en: ["day", "days"],
          de: ["Tag", "Tage"],
        })}`,
      );
    }
  }
  const gb = remainingTrafficGb(u);
  if (isTrafficSoon(u) && gb != null) {
    parts.push(`${gb.toLocaleString(dateLocale, { maximumFractionDigits: 2 })} ${adminT("ГБ")}`);
  }
  return parts.join(" · ") || adminT("скоро истекает");
}

function notifyDisabledReason(u: UserDto): string | null {
  const chat = Number(String(u.tg_id ?? "").trim());
  if (!Number.isFinite(chat) || chat <= 0) return adminT("Нет Telegram Chat ID");
  if (!u.expiry_time || u.expiry_time <= 0) return adminT("Не задана дата окончания");
  if (u.expiry_time <= Date.now()) return adminT("Подписка уже истекла");
  if (!userExpiryNotifyEligible(u)) return adminT("Напоминание доступно только в последние дни до окончания");
  return null;
}

export default function HomeStatsListModal({ mode, users, usersVisible, onClose }: Props) {
  const { t, lang, dateLocale } = useAdminI18n();
  const nav = useNavigate();
  const panel = usePanelSettings();
  const now = Date.now();
  const [busyRenewId, setBusyRenewId] = useState<number | null>(null);
  const [busyNotifyId, setBusyNotifyId] = useState<number | null>(null);
  const [flash, setFlash] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const list = useMemo(() => {
    const t = Date.now();
    if (mode === "online") {
      return users.filter((u) => u.online).sort((a, b) => a.name.localeCompare(b.name, dateLocale));
    }
    return users
      .filter((u) => u.enable && (isExpirySoon(u, t) || isTrafficSoon(u)))
      .sort((a, b) => a.name.localeCompare(b.name, dateLocale));
  }, [mode, users, dateLocale]);

  const title = mode === "online" ? t("Сейчас онлайн") : t("Скоро истекают");
  const subtitle =
    mode === "online"
      ? t("Клиенты с активным подключением по последней синхронизации.")
      : t("Подписка ≤ 3 суток или остаток трафика ≤ 30 ГБ.");
  const empty =
    mode === "online" ? t("Сейчас никого нет онлайн.") : t("Таких подписок сейчас нет.");

  const openUser = (u: UserDto) => {
    if (!usersVisible) return;
    onClose();
    nav(`/users/active?user=${u.id}`);
  };

  const onRenew = async (u: UserDto) => {
    const trafficNote =
      u.total_gb > 0
        ? t("Использованный трафик будет обнулён.")
        : t("Трафик безлимитный — сброс трафика не нужен.");
    const ok = panel.confirmDangerous(
      `${t("Продлить «{name}» на 30 дней?", { name: u.name })}\n\n${t("Новый срок стартует сейчас (не +30 к текущему).")}\n${trafficNote}`,
    );
    if (!ok) return;
    setBusyRenewId(u.id);
    setFlash(null);
    try {
      const r = await renewUserSubscription(u.id);
      await prefetchUsersInBackground({ force: true });
      notifyUsersChanged();
      const until = r.user.expiry_time
        ? new Date(r.user.expiry_time).toLocaleDateString(dateLocale, {
            day: "2-digit",
            month: "2-digit",
            year: "numeric",
          })
        : "—";
      const tgNote = r.telegram_notified
        ? ` ${t("Клиенту отправлено уведомление.")}`
        : r.telegram_error
          ? ` Telegram: ${r.telegram_error}`
          : "";
      setFlash({
        type: "ok",
        text: `${r.traffic_reset ? t("«{name}» продлена до {until}, трафик обнулён.", { name: u.name, until }) : t("«{name}» продлена до {until}.", { name: u.name, until })}${tgNote}`,
      });
    } catch (e) {
      setFlash({ type: "err", text: String(e) });
    } finally {
      setBusyRenewId(null);
    }
  };

  const onNotify = async (u: UserDto) => {
    if (!userExpiryNotifyEligible(u)) return;
    setBusyNotifyId(u.id);
    setFlash(null);
    try {
      await notifyUserExpiring(u.id);
      setFlash({ type: "ok", text: t("Telegram: напоминание «{name}» отправлено.", { name: u.name }) });
    } catch (e) {
      setFlash({ type: "err", text: formatNotifyExpiryError(String(e)) });
    } finally {
      setBusyNotifyId(null);
    }
  };

  const actionBusy = busyRenewId != null || busyNotifyId != null;

  return (
    <AdminModalBackdrop className="home-stats-modal-backdrop" onClose={actionBusy ? undefined : onClose}>
      <div
        className={`modal card home-stats-modal home-stats-modal--${mode}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="home-stats-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="home-stats-modal__head">
          <div className="home-stats-modal__head-text">
            <div className="home-stats-modal__eyebrow">
              {mode === "online" ? (
                <>
                  <span className="home-stats-modal__pulse" aria-hidden />
                  {t("Онлайн")}
                </>
              ) : (
                <>
                  <span className="home-stats-modal__warn-dot" aria-hidden />
                  {t("Внимание")}
                </>
              )}
            </div>
            <h3 id="home-stats-modal-title">{title}</h3>
            <p className="home-stats-modal__sub">{subtitle}</p>
          </div>
          <div className="home-stats-modal__count" aria-label={t("Всего: {n}", { n: list.length })}>
            {list.length}
          </div>
        </div>

        <div className="home-stats-modal__body">
          {list.length === 0 ? (
            <p className="home-stats-modal__empty">{empty}</p>
          ) : (
            <ul className="home-stats-modal__list">
              {list.map((u, i) => {
                const canNotify = userExpiryNotifyEligible(u);
                const notifyWhy = mode === "warn" ? notifyDisabledReason(u) : null;
                return (
                  <li
                    key={u.id}
                    className={`home-stats-modal__row${mode === "warn" ? " home-stats-modal__row--actions" : ""}`}
                    style={{ ["--row-i" as string]: i }}
                  >
                    <button
                      type="button"
                      className="home-stats-modal__identity"
                      disabled={!usersVisible}
                      onClick={() => openUser(u)}
                      title={usersVisible ? t("Открыть «{name}»", { name: u.name }) : undefined}
                    >
                      {mode === "online" ? (
                        <span className="home-stats-modal__pulse home-stats-modal__pulse--row" aria-hidden />
                      ) : null}
                      <span className="home-stats-modal__identity-text">
                        <span className="home-stats-modal__name">{u.name}</span>
                        {mode === "warn" ? (
                          <span className="home-stats-modal__meta">
                            {u.expiry_auto_notify_status && isExpirySoon(u, now) ? (
                              <ExpiryNotifyStatusIcon
                                status={u.expiry_auto_notify_status}
                                hint={u.expiry_auto_notify_hint}
                              />
                            ) : null}
                            {formatSoonHint(u, now, lang, dateLocale)}
                          </span>
                        ) : null}
                      </span>
                    </button>

                    {mode === "warn" ? (
                      <div className="home-stats-modal__actions">
                        <button
                          type="button"
                          className={`home-stats-modal__notify${busyNotifyId === u.id ? " is-busy" : ""}`}
                          disabled={actionBusy || !canNotify}
                          title={
                            canNotify
                              ? t("Отправить в Telegram напоминание, что подписка заканчивается")
                              : (notifyWhy ?? t("Уведомление недоступно"))
                          }
                          aria-label={t("Уведомить «{name}» о скором окончании", { name: u.name })}
                          onClick={() => void onNotify(u)}
                        >
                          <IconBell />
                        </button>
                        <button
                          type="button"
                          className={`admin-renew-sub-btn${busyRenewId === u.id ? " is-busy" : ""}`}
                          disabled={actionBusy}
                          title={t("Продлить подписку на 30 дней")}
                          aria-label={t("Продлить подписку «{name}» на 30 дней", { name: u.name })}
                          onClick={() => void onRenew(u)}
                        >
                          <IconRenew />
                          <span className="admin-renew-sub-btn__label">+30</span>
                        </button>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {flash ? (
          <div className={`home-stats-modal__flash home-stats-modal__flash--${flash.type}`} role="status">
            {flash.text}
          </div>
        ) : null}

        <div className="home-stats-modal__footer">
          {usersVisible && list.length > 0 ? (
            <button
              type="button"
              className="ghost"
              onClick={() => {
                onClose();
                nav("/users/active");
              }}
            >
              {t("Все в Пользователях")}
            </button>
          ) : (
            <span />
          )}
          <button type="button" className="ghost" disabled={actionBusy} onClick={onClose}>
            {t("Закрыть")}
          </button>
        </div>
      </div>
    </AdminModalBackdrop>
  );
}
