import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  getStatisticsOverview,
  listStatisticsVisitors,
  type StatisticsOverviewDto,
  type StatisticsVisitorItemDto,
  type StatsPeriod,
} from "../api";
import PageSectionHero from "../components/PageSectionHero";
import PanelTabs from "../components/PanelTabs";
import RevenueReportPanel from "../components/RevenueReportPanel";
import { useAdminI18n } from "../i18n/adminI18n";
import { getCached, setCached } from "../lib/apiCache";
import {
  channelBadgeLabel,
  computeBarHeightPct,
  formatDateTimeRu,
  formatInt,
  formatPercent,
  formatRub,
  formatVisitorDisplayName,
  statsPeriodLabel,
  subStatusBadgeMeta,
} from "../lib/statisticsUtils";

type StatsTab = "overview" | "revenue" | "visitors";

const PERIOD_OPTIONS: Array<{ value: StatsPeriod; label: string }> = [
  { value: "today", label: "Сегодня" },
  { value: "7d", label: "7 дней" },
  { value: "30d", label: "30 дней" },
  { value: "all", label: "Всё время" },
];

export default function StatisticsPage() {
  const { t } = useAdminI18n();
  const { tab } = useParams<{ tab?: string }>();
  const navigate = useNavigate();
  const activeTab: StatsTab = tab === "revenue" || tab === "visitors" ? tab : "overview";

  const [period, setPeriod] = useState<StatsPeriod>("7d");
  const [overview, setOverview] = useState<StatisticsOverviewDto | null>(
    () => getCached<StatisticsOverviewDto>("admin:stats:overview:7d", 60_000) ?? null,
  );
  const [overviewLoading, setOverviewLoading] = useState(
    () => !getCached<StatisticsOverviewDto>("admin:stats:overview:7d", 60_000),
  );
  const [overviewError, setOverviewError] = useState<string | null>(null);

  const [visitors, setVisitors] = useState<StatisticsVisitorItemDto[]>([]);
  const [visitorsTotal, setVisitorsTotal] = useState(0);
  const [visitorsPage, setVisitorsPage] = useState(1);
  const [visitorsLoading, setVisitorsLoading] = useState(false);
  const [visitorsError, setVisitorsError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [channelFilter, setChannelFilter] = useState<"all" | "bot" | "webapp" | "both">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "expired" | "disabled" | "test" | "none">("all");
  const [sortBy, setSortBy] = useState<"last_seen" | "opens" | "paid" | "first_seen">("last_seen");
  const [copiedTgId, setCopiedTgId] = useState<number | null>(null);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(search);
      setVisitorsPage(1);
    }, 250);
    return () => window.clearTimeout(t);
  }, [search]);

  const loadOverview = useCallback(async (p: StatsPeriod) => {
    const cacheKey = `admin:stats:overview:${p}`;
    const cached = getCached<StatisticsOverviewDto>(cacheKey, 60_000);
    if (cached) {
      setOverview(cached);
      setOverviewLoading(false);
    } else {
      setOverviewLoading(true);
    }
    setOverviewError(null);
    try {
      const data = await getStatisticsOverview(p);
      setCached(cacheKey, data);
      setOverview(data);
    } catch (e) {
      if (!cached) {
        setOverviewError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setOverviewLoading(false);
    }
  }, []);

  const loadVisitors = useCallback(async () => {
    setVisitorsLoading(true);
    setVisitorsError(null);
    try {
      const data = await listStatisticsVisitors({
        search: debouncedSearch,
        channel: channelFilter,
        status: statusFilter,
        sort: sortBy,
        page: visitorsPage,
        limit: 30,
      });
      setVisitors(data.items);
      setVisitorsTotal(data.total);
    } catch (e) {
      setVisitorsError(e instanceof Error ? e.message : String(e));
    } finally {
      setVisitorsLoading(false);
    }
  }, [debouncedSearch, channelFilter, statusFilter, sortBy, visitorsPage]);

  useEffect(() => {
    void loadOverview(period);
  }, [loadOverview, period]);

  useEffect(() => {
    if (activeTab === "visitors") {
      void loadVisitors();
    }
  }, [activeTab, loadVisitors]);

  const maxDailyVisit = useMemo(() => {
    if (!overview) return 0;
    let m = 0;
    for (const d of overview.visits.daily) {
      m = Math.max(m, d.bot_opens, d.webapp_opens);
    }
    return m;
  }, [overview]);

  const maxDailyRevenue = useMemo(() => {
    if (!overview) return 0;
    let m = 0;
    for (const d of overview.revenue.daily) {
      m = Math.max(m, d.amount_rub);
    }
    return m;
  }, [overview]);

  const totalVisitorsPages = Math.max(1, Math.ceil(visitorsTotal / 30));

  function handleCopyTgId(tgId: number) {
    try {
      void navigator.clipboard.writeText(String(tgId));
      setCopiedTgId(tgId);
      window.setTimeout(() => {
        setCopiedTgId((cur) => (cur === tgId ? null : cur));
      }, 1500);
    } catch {
      /* ignore clipboard errors */
    }
  }

  function handleRefresh() {
    void loadOverview(period);
    if (activeTab === "visitors") {
      void loadVisitors();
    }
  }

  const channelTotal = overview
    ? overview.visits.channel_split.bot_only +
      overview.visits.channel_split.webapp_only +
      overview.visits.channel_split.both
    : 0;

  return (
    <>
      <PageSectionHero
        title={t("Статистика")}
        helpCards={[
          {
            kicker: t("Телеметрия"),
            title: t("Открытия бота и WebApp"),
            text: t("Сбор уникальных пользователей Telegram (tg_id, @username, имя) при /start, нажатии кнопок бота и входе в Mini App /mysub."),
          },
          {
            kicker: t("Финансы"),
            title: t("Выручка и конверсия"),
            text: t("Подтверждённые оплаты за период, средний чек, разбивка по каналам и тарифам, конверсия из визитов в оплату."),
          },
        ]}
        actions={
          <div className="stats-page__hero-actions">
            <div className="stats-page__period-group" role="group" aria-label={t("Период статистики")}>
              {PERIOD_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={`btn btn-sm${period === opt.value ? " primary" : ""}`}
                  onClick={() => setPeriod(opt.value)}
                >
                  {t(opt.label)}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={handleRefresh}
              disabled={overviewLoading || visitorsLoading}
            >
              {t("Обновить")}
            </button>
          </div>
        }
      />

      <PanelTabs
        tabs={[
          { id: "overview" as const, label: t("Обзор") },
          { id: "revenue" as const, label: t("Выручка и оплаты") },
          {
            id: "visitors" as const,
            label: `${t("Посетители Telegram")}${overview ? ` (${formatInt(overview.visits.total_unique_visitors.all)})` : ""}`,
          },
        ]}
        value={activeTab}
        onChange={(nextTab) => navigate(`/statistics/${nextTab}`)}
      />

      {overviewError ? (
        <div className="stats-page__error" role="alert">
          {t("Не удалось загрузить статистику:")} {overviewError}
        </div>
      ) : null}

      {activeTab === "overview" ? (
        overviewLoading && !overview ? (
          <section className="panel">
            <div className="panel-body">
              <div className="stats-page__loading">{t("Загрузка аналитики…")}</div>
            </div>
          </section>
        ) : overview ? (
          <div className="stats-page__stack">
            <div className="stats-page__kpi-grid">
              <div className="stats-page__kpi-card">
                <div className="stats-page__kpi-label">{t("Открытия бота ({period})", { period: statsPeriodLabel(period).toLowerCase() })}</div>
                <div className="stats-page__kpi-value">{formatInt(overview.visits.bot_opens.period)}</div>
                <div className="stats-page__kpi-meta">
                  {t("Уникальных:")} <strong>{formatInt(overview.visits.bot_unique.period)}</strong> · {t("Сегодня:")}{" "}
                  {formatInt(overview.visits.bot_opens.today)}
                </div>
              </div>

              <div className="stats-page__kpi-card">
                <div className="stats-page__kpi-label">{t("Открытия WebApp ({period})", { period: statsPeriodLabel(period).toLowerCase() })}</div>
                <div className="stats-page__kpi-value">{formatInt(overview.visits.webapp_opens.period)}</div>
                <div className="stats-page__kpi-meta">
                  {t("Уникальных:")} <strong>{formatInt(overview.visits.webapp_unique.period)}</strong> · {t("Сегодня:")}{" "}
                  {formatInt(overview.visits.webapp_opens.today)}
                </div>
              </div>

              <div className="stats-page__kpi-card">
                <div className="stats-page__kpi-label">{t("Уникальных в Telegram")}</div>
                <div className="stats-page__kpi-value">{formatInt(overview.visits.total_unique_visitors.period)}</div>
                <div className="stats-page__kpi-meta">
                  {t("Всего в базе:")} <strong>{formatInt(overview.visits.total_unique_visitors.all)}</strong> · {t("30 дн:")}{" "}
                  {formatInt(overview.visits.total_unique_visitors.d30)}
                </div>
              </div>

              <div className="stats-page__kpi-card">
                <div className="stats-page__kpi-label">{t("Выручка ({period})", { period: statsPeriodLabel(period).toLowerCase() })}</div>
                <div className="stats-page__kpi-value stats-page__kpi-value--ok">
                  {formatRub(overview.revenue.period_rub)}
                </div>
                <div className="stats-page__kpi-meta">
                  {t("Оплат:")} <strong>{formatInt(overview.revenue.period_count)}</strong> · {t("Средний чек:")}{" "}
                  {formatRub(overview.revenue.avg_check_rub)}
                </div>
              </div>

              <div className="stats-page__kpi-card">
                <div className="stats-page__kpi-label">{t("Конверсия в оплату")}</div>
                <div className="stats-page__kpi-value">{formatPercent(overview.revenue.conversion_pct)}</div>
                <div className="stats-page__kpi-meta">
                  {t("Платящих за период:")} <strong>{formatInt(overview.revenue.paying_users_period)}</strong>
                </div>
              </div>

              <div className="stats-page__kpi-card">
                <div className="stats-page__kpi-label">{t("Активные подписки")}</div>
                <div className="stats-page__kpi-value">{formatInt(overview.subscriptions.active)}</div>
                <div className="stats-page__kpi-meta">
                  {t("Онлайн:")} <strong>{formatInt(overview.subscriptions.online_now)}</strong> · {t("Новых:")}{" "}
                  {formatInt(overview.subscriptions.new_in_period)} · {t("Продлений:")}{" "}
                  {formatInt(overview.subscriptions.renewals_in_period)}
                </div>
              </div>
            </div>

            <section className="panel">
              <div className="panel-header">
                <h3 className="panel-title">{t("Динамика открытий бота и WebApp")}</h3>
                <div className="stats-page__legend">
                  <span className="stats-page__legend-item">
                    <span className="stats-page__dot stats-page__dot--bot" /> {t("Бот")}
                  </span>
                  <span className="stats-page__legend-item">
                    <span className="stats-page__dot stats-page__dot--webapp" /> WebApp (/mysub)
                  </span>
                </div>
              </div>
              <div className="panel-body">
                {overview.visits.daily.length === 0 ? (
                  <div className="stats-page__empty">{t("Нет данных об открытиях за выбранный период.")}</div>
                ) : (
                  <div className="stats-page__chart-scroll">
                    <div className="stats-page__bar-chart" role="img" aria-label={t("График открытий по дням")}>
                      {overview.visits.daily.map((d) => {
                        const botH = computeBarHeightPct(d.bot_opens, maxDailyVisit);
                        const webH = computeBarHeightPct(d.webapp_opens, maxDailyVisit);
                        return (
                          <div
                            key={d.date}
                            className="stats-page__bar-col"
                            title={t("{date}: Бот — {botOpens} (уник. {botUnique}), WebApp — {webOpens} (уник. {webUnique})", {
                              date: d.date,
                              botOpens: d.bot_opens,
                              botUnique: d.bot_unique,
                              webOpens: d.webapp_opens,
                              webUnique: d.webapp_unique,
                            })}
                          >
                            <div className="stats-page__bar-pair">
                              <div className="stats-page__bar-track">
                                <div
                                  className="stats-page__bar stats-page__bar--bot"
                                  style={{ height: `${botH}%` }}
                                />
                              </div>
                              <div className="stats-page__bar-track">
                                <div
                                  className="stats-page__bar stats-page__bar--webapp"
                                  style={{ height: `${webH}%` }}
                                />
                              </div>
                            </div>
                            <span className="stats-page__bar-label">{d.label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </section>

            <div className="stats-page__two-col">
              <section className="panel">
                <div className="panel-header">
                  <h3 className="panel-title">{t("Каналы входа аудитории")}</h3>
                  <span className="pill">{formatInt(channelTotal)} {t("чел.")}</span>
                </div>
                <div className="panel-body">
                  {channelTotal === 0 ? (
                    <div className="stats-page__empty">{t("Посетители ещё не зафиксированы.")}</div>
                  ) : (
                    <div className="stats-page__breakdown-list">
                      {[
                        {
                          label: t("Только Telegram-бот"),
                          count: overview.visits.channel_split.bot_only,
                          tone: "accent",
                        },
                        {
                          label: t("Только WebApp (/mysub)"),
                          count: overview.visits.channel_split.webapp_only,
                          tone: "ok",
                        },
                        {
                          label: t("И бот, и WebApp"),
                          count: overview.visits.channel_split.both,
                          tone: "warn",
                        },
                      ].map((row) => {
                        const pct = channelTotal > 0 ? Math.round((row.count / channelTotal) * 100) : 0;
                        return (
                          <div key={row.label} className="stats-page__breakdown-item">
                            <div className="stats-page__breakdown-head">
                              <span>{row.label}</span>
                              <span>
                                <strong>{formatInt(row.count)}</strong> ({pct}%)
                              </span>
                            </div>
                            <div className="stats-page__progress-track">
                              <div
                                className={`stats-page__progress-fill stats-page__progress-fill--${row.tone}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>

              <section className="panel">
                <div className="panel-header">
                  <h3 className="panel-title">{t("Состояние подписок")}</h3>
                  <span className="pill pill-online">{formatInt(overview.subscriptions.total)} {t("клиентов")}</span>
                </div>
                <div className="panel-body">
                  <div className="stats-page__sub-grid">
                    <div className="stats-page__sub-stat">
                      <span className="stats-page__sub-stat-label">{t("Активные")}</span>
                      <span className="stats-page__sub-stat-val is-ok">
                        {formatInt(overview.subscriptions.active)}
                      </span>
                    </div>
                    <div className="stats-page__sub-stat">
                      <span className="stats-page__sub-stat-label">{t("Скоро истекут (≤3 дн.)")}</span>
                      <span className="stats-page__sub-stat-val is-warn">
                        {formatInt(overview.subscriptions.expiring_soon)}
                      </span>
                    </div>
                    <div className="stats-page__sub-stat">
                      <span className="stats-page__sub-stat-label">{t("Истёкшие")}</span>
                      <span className="stats-page__sub-stat-val is-danger">
                        {formatInt(overview.subscriptions.expired)}
                      </span>
                    </div>
                    <div className="stats-page__sub-stat">
                      <span className="stats-page__sub-stat-label">{t("Отключённые")}</span>
                      <span className="stats-page__sub-stat-val">{formatInt(overview.subscriptions.disabled)}</span>
                    </div>
                    <div className="stats-page__sub-stat">
                      <span className="stats-page__sub-stat-label">{t("Тестовые (активные / всего)")}</span>
                      <span className="stats-page__sub-stat-val">
                        {formatInt(overview.subscriptions.test_active)} / {formatInt(overview.subscriptions.test_total)}
                      </span>
                    </div>
                    <div className="stats-page__sub-stat">
                      <span className="stats-page__sub-stat-label">{t("Новые / Продления ({period})", { period: statsPeriodLabel(period).toLowerCase() })}</span>
                      <span className="stats-page__sub-stat-val">
                        {formatInt(overview.subscriptions.new_in_period)} /{" "}
                        {formatInt(overview.subscriptions.renewals_in_period)}
                      </span>
                    </div>
                  </div>
                </div>
              </section>
            </div>
          </div>
        ) : null
      ) : null}

      {activeTab === "revenue" ? (
        overviewLoading && !overview ? (
          <section className="panel">
            <div className="panel-body">
              <div className="stats-page__loading">{t("Загрузка отчёта по выручке…")}</div>
            </div>
          </section>
        ) : overview ? (
          <div className="stats-page__stack">
            <div className="stats-page__kpi-grid">
              <div className="stats-page__kpi-card">
                <div className="stats-page__kpi-label">{t("Выручка сегодня")}</div>
                <div className="stats-page__kpi-value stats-page__kpi-value--ok">
                  {formatRub(overview.revenue.today_rub)}
                </div>
              </div>
              <div className="stats-page__kpi-card">
                <div className="stats-page__kpi-label">{t("За 7 дней")}</div>
                <div className="stats-page__kpi-value">{formatRub(overview.revenue.d7_rub)}</div>
              </div>
              <div className="stats-page__kpi-card">
                <div className="stats-page__kpi-label">{t("За 30 дней")}</div>
                <div className="stats-page__kpi-value">{formatRub(overview.revenue.d30_rub)}</div>
              </div>
              <div className="stats-page__kpi-card">
                <div className="stats-page__kpi-label">{t("За всё время")}</div>
                <div className="stats-page__kpi-value">{formatRub(overview.revenue.all_rub)}</div>
              </div>
              <div className="stats-page__kpi-card">
                <div className="stats-page__kpi-label">{t("Средний чек ({period})", { period: statsPeriodLabel(period).toLowerCase() })}</div>
                <div className="stats-page__kpi-value">{formatRub(overview.revenue.avg_check_rub)}</div>
                <div className="stats-page__kpi-meta">{t("Оплат:")} {formatInt(overview.revenue.period_count)}</div>
              </div>
              <div className="stats-page__kpi-card">
                <div className="stats-page__kpi-label">{t("Конверсия из визита")}</div>
                <div className="stats-page__kpi-value">{formatPercent(overview.revenue.conversion_pct)}</div>
                <div className="stats-page__kpi-meta">
                  {t("Платящих:")} {formatInt(overview.revenue.paying_users_period)} {t("из")}{" "}
                  {formatInt(overview.visits.total_unique_visitors.period)}
                </div>
              </div>
            </div>

            <section className="panel">
              <div className="panel-header">
                <h3 className="panel-title">{t("Динамика поступлений по дням")}</h3>
                <span className="pill">{formatRub(overview.revenue.period_rub)}</span>
              </div>
              <div className="panel-body">
                {overview.revenue.daily.every((d) => d.amount_rub === 0) ? (
                  <div className="stats-page__empty">{t("За выбранный период подтверждённых оплат не было.")}</div>
                ) : (
                  <div className="stats-page__chart-scroll">
                    <div className="stats-page__bar-chart" role="img" aria-label={t("График выручки по дням")}>
                      {overview.revenue.daily.map((d) => {
                        const h = computeBarHeightPct(d.amount_rub, maxDailyRevenue);
                        return (
                          <div
                            key={d.date}
                            className="stats-page__bar-col"
                            title={t("{date}: {amount} ({count} оплат)", { date: d.date, amount: formatRub(d.amount_rub), count: d.count })}
                          >
                            <div className="stats-page__bar-pair stats-page__bar-pair--single">
                              <div className="stats-page__bar-track">
                                <div
                                  className="stats-page__bar stats-page__bar--revenue"
                                  style={{ height: `${h}%` }}
                                />
                              </div>
                            </div>
                            <span className="stats-page__bar-label">{d.label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </section>

            <div className="stats-page__two-col">
              <section className="panel">
                <div className="panel-header">
                  <h3 className="panel-title">{t("Каналы и типы операций")}</h3>
                </div>
                <div className="panel-body">
                  <div className="stats-page__breakdown-list">
                    {[
                      { label: t("Telegram-бот"), data: overview.revenue.by_channel.chat },
                      { label: "WebApp (/mysub)", data: overview.revenue.by_channel.webapp },
                      { label: t("Админ-панель"), data: overview.revenue.by_channel.admin },
                    ].map((ch) => (
                      <div key={ch.label} className="stats-page__kv-row">
                        <span>{ch.label}</span>
                        <span>
                          <strong>{formatRub(ch.data.amount_rub)}</strong> · {formatInt(ch.data.count)} {t("шт.")}
                        </span>
                      </div>
                    ))}
                  </div>

                  {overview.revenue.by_kind.length > 0 ? (
                    <div className="stats-page__subsection">
                      <h4 className="stats-page__subhead">{t("По типам покупок")}</h4>
                      <div className="stats-page__breakdown-list">
                        {overview.revenue.by_kind.map((k) => (
                          <div key={k.kind} className="stats-page__kv-row">
                            <span>{t(k.label)}</span>
                            <span>
                              <strong>{formatRub(k.amount_rub)}</strong> · {formatInt(k.count)} {t("шт.")}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              </section>

              <section className="panel">
                <div className="panel-header">
                  <h3 className="panel-title">{t("Топ тарифов ({period})", { period: statsPeriodLabel(period).toLowerCase() })}</h3>
                </div>
                <div className="panel-body">
                  {overview.revenue.by_plan.length === 0 ? (
                    <div className="stats-page__empty">{t("Нет оплаченных тарифов за выбранный период.")}</div>
                  ) : (
                    <div className="stats-page__breakdown-list">
                      {overview.revenue.by_plan.map((p) => (
                        <div key={p.plan_title} className="stats-page__kv-row">
                          <span className="stats-page__plan-name">{p.plan_title}</span>
                          <span>
                            <strong>{formatRub(p.amount_rub)}</strong> · {formatInt(p.count)} {t("шт.")}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </section>
            </div>

            <RevenueReportPanel onMutate={() => void loadOverview(period)} />
          </div>
        ) : null
      ) : null}

      {activeTab === "visitors" ? (
        <div className="stats-page__stack">
          <section className="panel">
          <div className="panel-header">
            <h3 className="panel-title">{t("Пользователи Telegram, открывавшие бот или WebApp")}</h3>
            <span className="pill">{formatInt(visitorsTotal)} {t("записей")}</span>
          </div>
          <div className="panel-body">
            <div className="stats-page__filters">
              <input
                type="search"
                className="input stats-page__search"
                placeholder={t("Поиск по TG ID, @username, имени или подписке…")}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <select
                className="input stats-page__select"
                value={channelFilter}
                onChange={(e) => {
                  setChannelFilter(e.target.value as typeof channelFilter);
                  setVisitorsPage(1);
                }}
                aria-label={t("Фильтр по каналу")}
              >
                <option value="all">{t("Все каналы")}</option>
                <option value="bot">{t("Только бот")}</option>
                <option value="webapp">{t("Только WebApp")}</option>
                <option value="both">{t("Бот + WebApp")}</option>
              </select>
              <select
                className="input stats-page__select"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as typeof statusFilter);
                  setVisitorsPage(1);
                }}
                aria-label={t("Фильтр по статусу подписки")}
              >
                <option value="all">{t("Любая подписка")}</option>
                <option value="active">{t("Активная подписка")}</option>
                <option value="expired">{t("Истёкшая подписка")}</option>
                <option value="disabled">{t("Отключена")}</option>
                <option value="test">{t("Тестовая")}</option>
                <option value="none">{t("Без подписки")}</option>
              </select>
              <select
                className="input stats-page__select"
                value={sortBy}
                onChange={(e) => {
                  setSortBy(e.target.value as typeof sortBy);
                  setVisitorsPage(1);
                }}
                aria-label={t("Сортировка")}
              >
                <option value="last_seen">{t("Сначала недавние")}</option>
                <option value="opens">{t("По числу открытий")}</option>
                <option value="paid">{t("По сумме оплат")}</option>
                <option value="first_seen">{t("По первому визиту")}</option>
              </select>
            </div>

            {visitorsError ? (
              <div className="stats-page__error" role="alert">
                {t("Не удалось загрузить список посетителей:")} {visitorsError}
              </div>
            ) : null}

            {visitorsLoading && visitors.length === 0 ? (
              <div className="stats-page__loading">{t("Загрузка списка посетителей…")}</div>
            ) : visitors.length === 0 ? (
              <div className="stats-page__empty">
                {t("Посетители по заданным фильтрам не найдены. Данные начнут копиться после открытий бота или WebApp.")}
              </div>
            ) : (
              <>
                <div className="table-wrap stats-page__table-wrap">
                  <table className="stats-page__table">
                    <thead>
                      <tr>
                        <th>{t("Пользователь TG")}</th>
                        <th>{t("Канал")}</th>
                        <th>{t("Открытия")}</th>
                        <th>{t("Подписка")}</th>
                        <th>{t("Оплачено")}</th>
                        <th>{t("Первый / последний визит")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visitors.map((v) => {
                        const subMeta = subStatusBadgeMeta(v.subscription_status);
                        const userPath =
                          v.linked_user_id != null
                            ? `/users/${v.linked_user_enable ? "active" : "inactive"}?user=${v.linked_user_id}`
                            : null;
                        return (
                          <tr key={v.tg_id}>
                            <td>
                              <div className="stats-page__visitor-cell">
                                <span className="stats-page__visitor-name">{formatVisitorDisplayName(v)}</span>
                                <div className="stats-page__visitor-meta">
                                  {v.username ? (
                                    <span className="stats-page__username">@{v.username}</span>
                                  ) : null}
                                  <button
                                    type="button"
                                    className="stats-page__tgid-btn"
                                    onClick={() => handleCopyTgId(v.tg_id)}
                                    title={t("Скопировать TG ID")}
                                  >
                                    {copiedTgId === v.tg_id ? t("✓ Скопировано") : `ID ${v.tg_id}`}
                                  </button>
                                </div>
                              </div>
                            </td>
                            <td>
                              <span
                                className={`pill${
                                  v.channel === "both" ? " pill-online" : v.channel === "webapp" ? " is-warn" : ""
                                }`}
                              >
                                {channelBadgeLabel(v.channel)}
                              </span>
                            </td>
                            <td>
                              <div className="stats-page__opens-cell">
                                <strong>{formatInt(v.total_opens)}</strong>
                                <span className="stats-page__opens-sub">
                                  {t("Бот:")} {formatInt(v.bot_opens)} · WebApp: {formatInt(v.webapp_opens)}
                                </span>
                              </div>
                            </td>
                            <td>
                              <div className="stats-page__sub-cell">
                                <span
                                  className={`pill${
                                    subMeta.tone === "online"
                                      ? " pill-online"
                                      : subMeta.tone === "warn"
                                        ? " is-warn"
                                        : subMeta.tone === "danger"
                                          ? " is-danger"
                                          : " pill-offline"
                                  }`}
                                >
                                  {subMeta.label}
                                </span>
                                {userPath && v.linked_user_name ? (
                                  <Link to={userPath} className="stats-page__user-link">
                                    {v.linked_user_name}
                                    {v.subscriptions_count > 1 ? ` (+${v.subscriptions_count - 1})` : ""}
                                  </Link>
                                ) : null}
                              </div>
                            </td>
                            <td>
                              <div className="stats-page__opens-cell">
                                <strong>{formatRub(v.total_paid_rub)}</strong>
                                {v.payments_count > 0 ? (
                                  <span className="stats-page__opens-sub">{t("{count} оплат", { count: formatInt(v.payments_count) })}</span>
                                ) : null}
                              </div>
                            </td>
                            <td>
                              <div className="stats-page__dates-cell">
                                <span>{formatDateTimeRu(v.last_seen_at)}</span>
                                <span className="stats-page__opens-sub">
                                  {t("Первый:")} {formatDateTimeRu(v.first_seen_at)}
                                </span>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {totalVisitorsPages > 1 ? (
                  <div className="stats-page__pagination">
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={visitorsPage <= 1 || visitorsLoading}
                      onClick={() => setVisitorsPage((p) => Math.max(1, p - 1))}
                    >
                      {t("← Назад")}
                    </button>
                    <span className="stats-page__page-info">
                      {t("Страница {page} из {total}", { page: visitorsPage, total: totalVisitorsPages })}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={visitorsPage >= totalVisitorsPages || visitorsLoading}
                      onClick={() => setVisitorsPage((p) => Math.min(totalVisitorsPages, p + 1))}
                    >
                      {t("Вперёд →")}
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </section>
        </div>
      ) : null}
    </>
  );
}
