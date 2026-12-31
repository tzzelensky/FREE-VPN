import { useEffect, useMemo, useState } from "react";
import {
  promoCodeReportCsvUrl,
  promoCodeReportXlsxUrl,
  type PromoCodeDto,
  type PromoCodeUsageDto,
} from "../api";
import { useAdminI18n } from "../i18n/adminI18n";

export type PromoReportData = {
  promo: PromoCodeDto & {
    status: "active" | "inactive" | "expired" | "limit_reached";
    usages_count: number;
    unique_users_count: number;
    sum_discount_rub: number;
    sum_bonus_gb: number;
    sum_bonus_days: number;
  };
  usages: PromoCodeUsageDto[];
};

type Props = {
  data: PromoReportData | null;
  loading: boolean;
  onClose: () => void;
};

export default function PromoReportModal({ data, loading, onClose }: Props) {
  const { t, lang } = useAdminI18n();
  const locale = lang === "en" ? "en-US" : lang === "de" ? "de-DE" : "ru-RU";
  const [search, setSearch] = useState("");

  // Close on Escape key
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const filteredUsages = useMemo(() => {
    if (!data?.usages) return [];
    const q = search.trim().toLowerCase();
    if (!q) return data.usages;
    return data.usages.filter((u) => {
      const name = (u.user_name || u.tg_first_name || "").toLowerCase();
      const user = (u.tg_username || "").toLowerCase();
      const phone = (u.phone || "").toLowerCase();
      const plan = (u.plan_title || "").toLowerCase();
      const tgId = String(u.tg_user_id);
      return name.includes(q) || user.includes(q) || phone.includes(q) || plan.includes(q) || tgId.includes(q);
    });
  }, [data, search]);

  if (!data && !loading) return null;

  const promo = data?.promo;
  const statusLabel =
    promo?.status === "active"
      ? t("Активен")
      : promo?.status === "inactive"
        ? t("На паузе")
        : promo?.status === "expired"
          ? t("Истёк")
          : t("Лимит исчерпан");

  const statusClass =
    promo?.status === "active"
      ? "promo-status--active"
      : promo?.status === "inactive"
        ? "promo-status--inactive"
        : promo?.status === "expired"
          ? "promo-status--expired"
          : "promo-status--limit";

  return (
    <div className="promo-modal-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-labelledby="promo-report-title">
      <div className="promo-report-modal" onClick={(e) => e.stopPropagation()}>
        <div className="promo-report-modal__header">
          <div className="promo-report-modal__title-group">
            <h2 id="promo-report-title" className="promo-report-modal__title">
              {promo?.name || t("Отчёт по промокоду")}
            </h2>
            {promo && (
              <div className="promo-report-modal__badges">
                <span className="promo-badge promo-badge--code mono">{promo.code}</span>
                <span className={`promo-status-chip ${statusClass}`}>{statusLabel}</span>
              </div>
            )}
          </div>
          <button type="button" className="promo-modal-close" onClick={onClose} aria-label={t("Закрыть модальное окно")}>
            ✕
          </button>
        </div>

        {loading ? (
          <div className="promo-report-modal__loading">
            <div className="promo-spinner" />
            <p>{t("Загрузка аналитики акции…")}</p>
          </div>
        ) : !promo ? (
          <p className="field-hint">{t("Данные не найдены.")}</p>
        ) : (
          <div className="promo-report-modal__body">
            {/* KPI Cards Grid */}
            <div className="promo-report-kpi-grid">
              <div className="promo-kpi-card">
                <span className="promo-kpi-card__icon" aria-hidden>👥</span>
                <div className="promo-kpi-card__content">
                  <div className="promo-kpi-card__value">
                    {promo.usages_count}
                    {promo.max_uses_total ? (
                      <span className="promo-kpi-card__subvalue"> / {promo.max_uses_total}</span>
                    ) : null}
                  </div>
                  <div className="promo-kpi-card__label">{t("Применений акции")}</div>
                </div>
              </div>

              <div className="promo-kpi-card">
                <span className="promo-kpi-card__icon" aria-hidden>👤</span>
                <div className="promo-kpi-card__content">
                  <div className="promo-kpi-card__value">{promo.unique_users_count}</div>
                  <div className="promo-kpi-card__label">{t("Уникальных клиентов")}</div>
                </div>
              </div>

              <div className="promo-kpi-card">
                <span className="promo-kpi-card__icon" aria-hidden>💰</span>
                <div className="promo-kpi-card__content">
                  <div className="promo-kpi-card__value promo-kpi-card__value--accent">
                    {promo.sum_discount_rub.toLocaleString(locale)} ₽
                  </div>
                  <div className="promo-kpi-card__label">{t("Сэкономлено клиентами")}</div>
                </div>
              </div>

              <div className="promo-kpi-card">
                <span className="promo-kpi-card__icon" aria-hidden>🎁</span>
                <div className="promo-kpi-card__content">
                  <div className="promo-kpi-card__value">
                    {promo.sum_bonus_gb > 0 ? `+${promo.sum_bonus_gb} ${t("ГБ")}` : ""}
                    {promo.sum_bonus_gb > 0 && promo.sum_bonus_days > 0 ? " / " : ""}
                    {promo.sum_bonus_days > 0 ? `+${promo.sum_bonus_days} ${t("дн.")}` : ""}
                    {promo.sum_bonus_gb === 0 && promo.sum_bonus_days === 0 ? "0" : ""}
                  </div>
                  <div className="promo-kpi-card__label">{t("Выдано бонусов")}</div>
                </div>
              </div>
            </div>

            {/* Actions & Search Toolbar */}
            <div className="promo-report-toolbar">
              <div className="promo-report-search-wrap">
                <span className="promo-report-search-icon" aria-hidden>🔍</span>
                <input
                  type="search"
                  className="promo-report-search"
                  placeholder={t("Поиск по имени, @username, TG ID или тарифу…")}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>

              <div className="promo-report-export-btns">
                <button
                  type="button"
                  className="ghost promo-export-btn"
                  onClick={() => window.open(promoCodeReportXlsxUrl(promo.id), "_blank")}
                  title={t("Скачать отчёт в формате Excel")}
                >
                  <span aria-hidden>📊</span> {t("Экспорт XLSX")}
                </button>
                <button
                  type="button"
                  className="ghost promo-export-btn"
                  onClick={() => window.open(promoCodeReportCsvUrl(promo.id), "_blank")}
                  title={t("Скачать отчёт в формате CSV")}
                >
                  <span aria-hidden>📄</span> {t("Экспорт CSV")}
                </button>
              </div>
            </div>

            {/* Usages Table */}
            {data.usages.length === 0 ? (
              <div className="promo-report-empty">
                <span className="promo-report-empty__icon" aria-hidden>🏷️</span>
                <h3>{t("Промокод пока не применялся")}</h3>
                <p>{t("Как только клиенты активируют данный код в боте или веб-приложении, история покупок отобразится здесь.")}</p>
              </div>
            ) : filteredUsages.length === 0 ? (
              <div className="promo-report-empty">
                <p>{t("Ничего не найдено по поисковому запросу «{query}».", { query: search })}</p>
              </div>
            ) : (
              <div className="promo-report-table-wrap">
                <table className="promo-report-table">
                  <thead>
                    <tr>
                      <th>{t("Клиент")}</th>
                      <th>Telegram</th>
                      <th>{t("Дата применения")}</th>
                      <th>{t("Тариф")}</th>
                      <th>{t("Цена со скидкой")}</th>
                      <th>{t("Выгода")}</th>
                      <th>{t("Статус")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredUsages.map((u) => {
                      const clientName = u.user_name || u.tg_first_name || `tg:${u.tg_user_id}`;
                      const isSuccess = (u.status ?? "applied") === "applied";
                      return (
                        <tr key={u.id}>
                          <td>
                            <div className="promo-table-user">
                              <span className="promo-table-user__avatar">
                                {clientName.slice(0, 1).toUpperCase()}
                              </span>
                              <div className="promo-table-user__meta">
                                <span className="promo-table-user__name">{clientName}</span>
                                {u.phone && <span className="promo-table-user__phone">{u.phone}</span>}
                              </div>
                            </div>
                          </td>
                          <td>
                            {u.tg_username ? (
                              <a
                                href={`https://t.me/${u.tg_username}`}
                                target="_blank"
                                rel="noreferrer"
                                className="promo-table-tg-link"
                              >
                                @{u.tg_username}
                              </a>
                            ) : (
                              <span className="mono muted">ID: {u.tg_user_id}</span>
                            )}
                          </td>
                          <td className="promo-table-date">
                            {new Date(u.applied_at).toLocaleString(locale, {
                              day: "2-digit",
                              month: "2-digit",
                              year: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </td>
                          <td>{u.plan_title || "—"}</td>
                          <td>
                            {u.final_price_rub != null ? (
                              <div className="promo-table-price">
                                {u.original_price_rub != null && u.original_price_rub > u.final_price_rub && (
                                  <span className="promo-table-price__old">{u.original_price_rub} ₽</span>
                                )}
                                <span className="promo-table-price__final">{u.final_price_rub} ₽</span>
                              </div>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td>
                            <div className="promo-table-benefit">
                              {u.discount_rub != null && u.discount_rub > 0 && (
                                <span className="promo-benefit-tag promo-benefit-tag--rub">−{u.discount_rub} ₽</span>
                              )}
                              {u.bonus_gb != null && u.bonus_gb > 0 && (
                                <span className="promo-benefit-tag promo-benefit-tag--gb">+{u.bonus_gb} {t("ГБ")}</span>
                              )}
                              {u.bonus_days != null && u.bonus_days > 0 && (
                                <span className="promo-benefit-tag promo-benefit-tag--days">+{u.bonus_days} {t("дн.")}</span>
                              )}
                              {!u.discount_rub && !u.bonus_gb && !u.bonus_days && "—"}
                            </div>
                          </td>
                          <td>
                            {isSuccess ? (
                              <span className="promo-status-tag promo-status-tag--ok">{t("✓ Применён")}</span>
                            ) : (
                              <span className="promo-status-tag promo-status-tag--err" title={u.error || ""}>
                                {t("✕ Ошибка:")} {u.error || t("Сбой")}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
