import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { listUsers, type ServerDto, type UserDto } from "../api";
import { countryFlagEmoji } from "../flagEmoji";
import AdminModalBackdrop from "./AdminModalBackdrop";
import Spinner from "./Spinner";
import { usePanelSettings } from "../panelSettingsContext";
import { adminT, getAdminLanguage, useAdminI18n } from "../i18n/adminI18n";
import { dateLocaleForLang } from "../i18n/types";

const BYTES_PER_GB = 1073741824;

type Props = {
  server: ServerDto;
  onClose: () => void;
};

function formatUsedGb(u: UserDto): string {
  const bytes = (Number(u.traffic_up) || 0) + (Number(u.traffic_down) || 0);
  return `${(bytes / BYTES_PER_GB).toFixed(2)} GB`;
}

function formatExpiryDate(expiryMs: number): string {
  if (!(expiryMs > 0)) return adminT("бессрочно");
  return new Date(expiryMs).toLocaleDateString(dateLocaleForLang(getAdminLanguage()), {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function IconChevronRight() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M9 18l6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function ServerClientsModal({ server, onClose }: Props) {
  const { t } = useAdminI18n();
  const nav = useNavigate();
  const { settings } = usePanelSettings();
  const showOnline = settings?.ui?.showOnlineStatus !== false;
  const [users, setUsers] = useState<UserDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  const flag = countryFlagEmoji(server.country_code) || server.country_flag || "🏳️";
  const serverName = (server.name || server.host).trim() || server.host;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    listUsers()
      .then((data) => {
        if (!active) return;
        setUsers(data);
      })
      .catch((err) => {
        if (!active) return;
        setError(String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const serverUsers = useMemo(() => {
    return users.filter((u) => (u.subscription_server_ids ?? []).includes(server.id));
  }, [users, server.id]);

  const filteredUsers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return serverUsers;
    return serverUsers.filter((u) => {
      const matchName = (u.name || "").toLowerCase().includes(q);
      const matchEmail = (u.email || "").toLowerCase().includes(q);
      const matchTg = (u.tg_id || "").toLowerCase().includes(q);
      const matchComment = (u.comment || "").toLowerCase().includes(q);
      return matchName || matchEmail || matchTg || matchComment;
    });
  }, [serverUsers, search]);

  const now = Date.now();

  function openUser(u: UserDto) {
    onClose();
    nav(`/users?user=${u.id}`);
  }

  return (
    <AdminModalBackdrop className="server-clients-modal-backdrop" onClose={onClose}>
      <div
        className="modal card server-clients-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="server-clients-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="server-clients-modal__head">
          <div className="server-clients-modal__head-text">
            <div className="server-clients-modal__eyebrow">
              <span className="server-clients-modal__flag" aria-hidden>{flag}</span>
              <span className="server-clients-modal__server-name">{serverName}</span>
              <span className="server-clients-modal__host">{server.host}</span>
            </div>
            <h3 id="server-clients-modal-title" className="server-clients-modal__title">
              {t("Клиенты в подписке")}
            </h3>
            <p className="server-clients-modal__sub">
              {t("Пользователи, у которых данный сервер добавлен в состав конфигурации подписки")}
            </p>
          </div>
          <div
            className="server-clients-modal__count"
            title={t("Всего клиентов с этим сервером: {count}", { count: serverUsers.length })}
            aria-label={t("Всего: {count}", { count: serverUsers.length })}
          >
            {serverUsers.length}
          </div>
        </div>

        <div className="server-clients-modal__search-wrap">
          <input
            type="search"
            className="server-clients-modal__search"
            placeholder={t("Поиск по имени, Telegram ID, заметке…")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            disabled={loading}
          />
          {search ? (
            <button
              type="button"
              className="ghost server-clients-modal__search-clear"
              onClick={() => setSearch("")}
              title={t("Очистить поиск")}
            >
              ×
            </button>
          ) : null}
        </div>

        <div className="server-clients-modal__body">
          {loading ? (
            <div className="server-clients-modal__loading">
              <Spinner />
              <span>{t("Загрузка списка клиентов…")}</span>
            </div>
          ) : error ? (
            <div className="server-clients-modal__error">
              <p>{t("Не удалось загрузить пользователей:")} {error}</p>
            </div>
          ) : serverUsers.length === 0 ? (
            <div className="server-clients-modal__empty">
              <div className="server-clients-modal__empty-icon" aria-hidden>
                <svg viewBox="0 0 24 24" width="36" height="36" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                  <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
              </div>
              <p className="server-clients-modal__empty-title">{t("У этого сервера пока нет клиентов в подписке")}</p>
              <p className="server-clients-modal__empty-hint">
                {t("Вы можете добавить его клиентам в карточке пользователя или кнопкой «Добавить во все подписки» в меню сервера.")}
              </p>
            </div>
          ) : filteredUsers.length === 0 ? (
            <div className="server-clients-modal__empty">
              <p className="server-clients-modal__empty-title">{t("Ничего не найдено")}</p>
              <p className="server-clients-modal__empty-hint">{t("Попробуйте изменить поисковый запрос")}</p>
            </div>
          ) : (
            <ul className="server-clients-modal__list">
              {filteredUsers.map((u) => {
                const isOnline = Boolean(u.online);
                const isExpired = u.expiry_time > 0 && u.expiry_time < now;
                const isNever = !(u.expiry_time > 0);
                const limitLabel = u.total_gb > 0 ? `${u.total_gb} ${t("ГБ")}` : t("безлимит");

                return (
                  <li key={u.id} className="server-clients-modal__row">
                    <button
                      type="button"
                      className="server-clients-modal__item-btn"
                      onClick={() => openUser(u)}
                      title={t("Открыть карточку пользователя «{name}»", { name: u.name })}
                    >
                      <div className="server-clients-modal__item-left">
                        <div className="server-clients-modal__item-top">
                          <span className="server-clients-modal__user-name">{u.name}</span>
                          {showOnline && isOnline ? (
                            <span className="server-clients-modal__online-pill" title={t("Онлайн")}>
                              <span className="server-clients-modal__pulse-dot" aria-hidden />
                              <span>{t("онлайн")}</span>
                              {u.online_devices > 1 ? (
                                <span className="server-clients-modal__online-devs">({u.online_devices})</span>
                              ) : null}
                            </span>
                          ) : null}
                          {!u.enable ? (
                            <span className="server-clients-modal__status-pill server-clients-modal__status-pill--disabled">
                              {t("выключен")}
                            </span>
                          ) : null}
                        </div>

                        <div className="server-clients-modal__item-meta">
                          {u.tg_id ? (
                            <span className="server-clients-modal__meta-item" title="Telegram ID">
                              TG: {u.tg_id}
                            </span>
                          ) : null}
                          <span
                            className={`server-clients-modal__meta-item server-clients-modal__meta-expiry${
                              isExpired ? " is-expired" : isNever ? " is-never" : ""
                            }`}
                          >
                            {isExpired
                              ? t("Истекла {date}", { date: formatExpiryDate(u.expiry_time) })
                              : isNever
                              ? t("Бессрочно")
                              : t("до {date}", { date: formatExpiryDate(u.expiry_time) })}
                          </span>
                          <span className="server-clients-modal__meta-item server-clients-modal__meta-traffic">
                            {formatUsedGb(u)} / {limitLabel}
                          </span>
                        </div>
                      </div>

                      <div className="server-clients-modal__item-action" aria-hidden>
                        <span className="server-clients-modal__open-hint">{t("Открыть")}</span>
                        <IconChevronRight />
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="server-clients-modal__footer">
          {serverUsers.length > 0 ? (
            <button
              type="button"
              className="ghost server-clients-modal__footer-btn-all"
              onClick={() => {
                onClose();
                nav("/users");
              }}
            >
              {t("Все в Пользователях")}
            </button>
          ) : (
            <span />
          )}
          <button type="button" className="ghost" onClick={onClose}>
            {t("Закрыть")}
          </button>
        </div>
      </div>
    </AdminModalBackdrop>
  );
}
