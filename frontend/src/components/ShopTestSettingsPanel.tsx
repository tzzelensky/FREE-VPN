import { useCallback, useEffect, useMemo, useState } from "react";
import {
  backfillTestFeedbackSurveys,
  deleteTestSubscription,
  loadSubscriptionShop,
  loadTestFeedbackEvents,
  loadTestFeedbackSettings,
  loadTestSubscriptions,
  resetTestSubscriptionsEligibility,
  saveSubscriptionShop,
  saveTestFeedbackSettings,
  type SubscriptionShopDto,
  type TestFeedbackEventDto,
  type TestFeedbackSettingsDto,
  type TestSubscriptionEntryDto,
} from "../api";
import { cloneShop, copyText, formatActivityDate, formatPlanGb } from "../lib/subscriptionShopUtils";
import { adminT, useAdminI18n } from "../i18n/adminI18n";
import AdminModalBackdrop from "./AdminModalBackdrop";
import PageLoadingState from "./PageLoadingState";
import SettingsToggleRow from "./SettingsToggleRow";
import Spinner from "./Spinner";

const PAGE_SIZE = 25;

const DEFAULT_TEST_FEEDBACK: TestFeedbackSettingsDto = {
  enabled: false,
  survey_text: "<b>Оцените работу VPN</b>\n\nДля нас это важно. Поставьте оценку от 1 до 5.",
  follow_up_scores: [4, 5],
  follow_up_delay_minutes: 10,
  follow_up_text:
    "Спасибо за оценку!\n\nЕсли VPN вам подошёл — оформите полную подписку, чтобы продолжить пользоваться без ограничений.",
  button_buy: true,
  button_open_app: true,
};

function testSubStatus(e: TestSubscriptionEntryDto, lang: string): {
  key: "active" | "expired" | "disabled";
  label: string;
  hint: string;
} {
  const locale = lang === "en" ? "en-US" : lang === "de" ? "de-DE" : "ru-RU";
  const expiry = Number(e.expiry_time) || 0;
  const enable = e.enable === undefined ? 1 : e.enable === 1 ? 1 : 0;
  const expired = expiry > 0 && expiry <= Date.now();
  const active = e.active ?? (enable === 1 && !expired);
  const key = e.status ?? (active ? "active" : enable !== 1 ? "disabled" : "expired");
  if (key === "active") {
    const until =
      expiry > 0
        ? `${adminT("до")} ${new Date(expiry).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" })}`
        : adminT("без срока");
    return { key, label: adminT("Активна"), hint: until };
  }
  if (key === "disabled") {
    return { key, label: adminT("Выключена"), hint: adminT("доступ отключён") };
  }
  const until =
    expiry > 0
      ? `${adminT("истекла")} ${new Date(expiry).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" })}`
      : adminT("срок истёк");
  return { key: "expired", label: adminT("Истекла"), hint: until };
}

type RatingFilter = "all" | "rated" | "unrated";

type Props = {
  onFlash?: (msg: { type: "ok" | "err"; text: string } | null) => void;
};

export default function ShopTestSettingsPanel({ onFlash }: Props) {
  const { t, lang } = useAdminI18n();
  const [shop, setShop] = useState<SubscriptionShopDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [testSubs, setTestSubs] = useState<TestSubscriptionEntryDto[]>([]);
  const [journalOpen, setJournalOpen] = useState(false);
  const [journalQuery, setJournalQuery] = useState("");
  const [journalMsg, setJournalMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [testDeleteBusyId, setTestDeleteBusyId] = useState(0);
  const [testResetBusy, setTestResetBusy] = useState(false);
  const [feedback, setFeedback] = useState<TestFeedbackSettingsDto>(DEFAULT_TEST_FEEDBACK);
  const [feedbackSaving, setFeedbackSaving] = useState(false);
  const [backfillBusy, setBackfillBusy] = useState(false);

  const [events, setEvents] = useState<TestFeedbackEventDto[]>([]);
  const [eventsTotal, setEventsTotal] = useState(0);
  const [eventsPage, setEventsPage] = useState(1);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [reportQuery, setReportQuery] = useState("");
  const [reportQueryDebounced, setReportQueryDebounced] = useState("");
  const [ratingFilter, setRatingFilter] = useState<RatingFilter>("all");

  const flash = useCallback(
    (msg: { type: "ok" | "err"; text: string } | null) => {
      onFlash?.(msg);
    },
    [onFlash],
  );

  const refreshBase = useCallback(async () => {
    setLoading(true);
    flash(null);
    try {
      const [s, t, fb] = await Promise.all([
        loadSubscriptionShop(),
        loadTestSubscriptions(),
        loadTestFeedbackSettings(),
      ]);
      setShop(cloneShop(s));
      setTestSubs(t.entries ?? []);
      setFeedback({ ...DEFAULT_TEST_FEEDBACK, ...fb.settings });
    } catch (e) {
      flash({ type: "err", text: String(e) });
    } finally {
      setLoading(false);
    }
  }, [flash]);

  const refreshEvents = useCallback(async () => {
    setEventsLoading(true);
    try {
      const page = Math.max(1, eventsPage);
      const offset = (page - 1) * PAGE_SIZE;
      const r = await loadTestFeedbackEvents({
        limit: PAGE_SIZE,
        offset,
        q: reportQueryDebounced,
        rating: ratingFilter,
      });
      setEvents(r.events);
      setEventsTotal(r.total);
      const maxPage = Math.max(1, Math.ceil(r.total / PAGE_SIZE) || 1);
      if (page > maxPage) setEventsPage(maxPage);
    } catch (e) {
      flash({ type: "err", text: String(e) });
    } finally {
      setEventsLoading(false);
    }
  }, [eventsPage, reportQueryDebounced, ratingFilter, flash]);

  useEffect(() => {
    void refreshBase();
  }, [refreshBase]);

  useEffect(() => {
    const t = window.setTimeout(() => setReportQueryDebounced(reportQuery.trim()), 280);
    return () => window.clearTimeout(t);
  }, [reportQuery]);

  useEffect(() => {
    setEventsPage(1);
  }, [reportQueryDebounced, ratingFilter]);

  useEffect(() => {
    void refreshEvents();
  }, [refreshEvents]);

  const activeTests = useMemo(
    () => testSubs.filter((e) => testSubStatus(e, lang).key === "active").length,
    [testSubs, lang],
  );

  const totalPages = Math.max(1, Math.ceil(eventsTotal / PAGE_SIZE) || 1);
  const safePage = Math.min(eventsPage, totalPages);
  const rangeFrom = eventsTotal === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1;
  const rangeTo = Math.min(safePage * PAGE_SIZE, eventsTotal);

  const filteredJournal = useMemo(() => {
    const q = journalQuery.trim().toLowerCase();
    if (!q) return testSubs;
    return testSubs.filter(
      (e) =>
        e.line.toLowerCase().includes(q) ||
        e.name.toLowerCase().includes(q) ||
        String(e.tg_id).includes(q),
    );
  }, [journalQuery, testSubs]);

  async function onSaveShop() {
    if (!shop) return;
    setSaving(true);
    flash(null);
    try {
      const s = await saveSubscriptionShop(shop);
      setShop(cloneShop(s));
      flash({ type: "ok", text: t("Тестовая подписка сохранена.") });
      setEditOpen(false);
    } catch (e) {
      flash({ type: "err", text: String(e) });
    } finally {
      setSaving(false);
    }
  }

  async function onSaveFeedback() {
    setFeedbackSaving(true);
    flash(null);
    try {
      const r = await saveTestFeedbackSettings(feedback);
      setFeedback({ ...DEFAULT_TEST_FEEDBACK, ...r.settings });
      flash({ type: "ok", text: t("Настройки опроса сохранены.") });
    } catch (e) {
      flash({ type: "err", text: String(e) });
    } finally {
      setFeedbackSaving(false);
    }
  }

  async function onResetTestSubscriptions() {
    if (
      !window.confirm(
        t("Сбросить право на тестовую подписку?\n\nСнова смогут оформить тест те, у кого сейчас нет подписки и не было подписки за последний месяц. У кого подписка активна или была недавно — флаг «уже брали тест» сохранится."),
      )
    ) {
      return;
    }
    setTestResetBusy(true);
    flash(null);
    try {
      const r = await resetTestSubscriptionsEligibility();
      flash({
        type: "ok",
        text: r.message ?? t("Сброшено {cleared} из {before}, осталось заблокированных: {after}.", { cleared: r.cleared, before: r.before, after: r.after }),
      });
    } catch (e) {
      flash({ type: "err", text: String(e) });
    } finally {
      setTestResetBusy(false);
    }
  }

  async function onDeleteTestSubscription(userId: number) {
    if (!window.confirm(t("Удалить тестовую подписку этого пользователя? Доступ к VPN будет отключён."))) return;
    setTestDeleteBusyId(userId);
    setJournalMsg(null);
    try {
      await deleteTestSubscription(userId);
      setTestSubs((prev) => prev.filter((e) => e.id !== userId));
      setJournalMsg({ type: "ok", text: t("Тестовая подписка удалена.") });
    } catch (e) {
      setJournalMsg({ type: "err", text: String(e) });
    } finally {
      setTestDeleteBusyId(0);
    }
  }

  async function onBackfill() {
    if (!window.confirm(t("Разослать опрос уже истёкшим тестовым подпискам (без дублей)?"))) return;
    setBackfillBusy(true);
    flash(null);
    try {
      const r = await backfillTestFeedbackSurveys();
      flash({
        type: "ok",
        text: t("Backfill: кандидатов {candidates}, отправлено {sent}, пропущено {skipped}, ошибок {errors}.", {
          candidates: r.candidates,
          sent: r.sent,
          skipped: r.skipped,
          errors: r.errors,
        }),
      });
      void refreshEvents();
    } catch (e) {
      flash({ type: "err", text: String(e) });
    } finally {
      setBackfillBusy(false);
    }
  }

  if (loading || !shop) {
    return (
      <section className="panel">
        <PageLoadingState />
      </section>
    );
  }

  const tp = shop.test_plan;

  return (
    <div className="shop-redesign shop-test-page">
      <section className="shop-redesign-summary shop-redesign-card shop-test-hero" style={{ animationDelay: "0ms" }}>
        <div className="shop-redesign-summary__top">
          <div>
            <h2 className="shop-redesign-heading">{t("Тестовая подписка")}</h2>
            <p className="shop-redesign-sub">
              {t("Одноразово для новых без подписки. Статус:")}{" "}
              <span className={`shop-redesign-pill ${tp.enabled ? "is-on" : "is-off"}`}>
                {tp.enabled ? (tp.is_free ? t("бесплатно") : t("платно")) : t("выкл")}
              </span>
            </p>
          </div>
          <div className="shop-redesign-summary__stats">
            <div className="shop-redesign-stat">
              <span className="shop-redesign-stat__n">{activeTests}</span>
              <span className="shop-redesign-stat__l">{t("активных")}</span>
            </div>
            <div className="shop-redesign-stat">
              <span className="shop-redesign-stat__n">{testSubs.length}</span>
              <span className="shop-redesign-stat__l">{t("в журнале")}</span>
            </div>
            <div className="shop-redesign-stat">
              <span className="shop-redesign-stat__n">{eventsTotal}</span>
              <span className="shop-redesign-stat__l">{t("в отчёте опроса")}</span>
            </div>
          </div>
        </div>

        <button
          type="button"
          className="shop-redesign-card shop-redesign-test-card shop-test-plan-card"
          style={{ animationDelay: "60ms" }}
          onClick={() => setEditOpen(true)}
        >
          <div className="shop-redesign-test-card__head">
            <strong>{tp.title.trim() || t("Тестовая подписка")}</strong>
            <span className={`shop-redesign-pill ${tp.enabled ? "is-on" : "is-off"}`}>
              {tp.enabled ? t("вкл") : t("выкл")}
            </span>
          </div>
          <div className="shop-plan-card-chips">
            <span className="shop-plan-chip">{formatPlanGb(tp.total_gb)}</span>
            <span className="shop-plan-chip">{tp.days} {t("дн.")}</span>
            <span className="shop-plan-chip">
              {Math.max(1, Math.floor(Number(tp.device_limit_count) || 1))} {t("устр.")}
            </span>
            <span className="shop-plan-chip shop-plan-chip--accent">
              {tp.is_free ? t("Бесплатно") : `${tp.price_rub} ₽`}
            </span>
          </div>
          <span className="shop-redesign-test-card__hint">{t("Нажмите, чтобы изменить параметры")}</span>
        </button>

        <div className="shop-test-toolbar">
          <button type="button" className="ghost shop-redesign-journal-btn" onClick={() => setJournalOpen(true)}>
            {t("Журнал тестовых")}
            <span className="shop-redesign-journal-btn__n">{testSubs.length}</span>
          </button>
          <button
            type="button"
            className="ghost"
            disabled={testResetBusy || loading}
            onClick={() => void onResetTestSubscriptions()}
          >
            {testResetBusy ? (
              <>
                <Spinner /> {t("Сброс…")}
              </>
            ) : (
              t("Сбросить eligibility")
            )}
          </button>
          <button type="button" className="ghost" disabled={loading} onClick={() => void refreshBase()}>
            {t("Обновить")}
          </button>
        </div>
        <p className="field-hint shop-test-reset-hint">
          {t("Сброс снова разрешит тест тем, у кого нет подписки сейчас и не было за последний месяц.")}
        </p>
      </section>

      <section className="shop-redesign-section shop-test-survey" id="shop-test-feedback-event">
        <h2 className="shop-redesign-heading">{t("Опрос после тестовой")}</h2>
        <p className="shop-redesign-sub">{t("После истечения теста — оценка 1–5 и follow-up при выбранных оценках.")}</p>

        <div className="shop-redesign-card shop-feedback-card" style={{ animationDelay: "120ms" }}>
          <SettingsToggleRow
            label={t("Ивент: опрос после окончания теста")}
            hint={t("Срабатывает один раз на каждое окончание тестовой подписки.")}
            on={feedback.enabled}
            onToggle={() => setFeedback((f) => ({ ...f, enabled: !f.enabled }))}
          />
          <div className="form-field">
            <label>{t("Текст опроса (HTML)")}</label>
            <textarea
              rows={4}
              value={feedback.survey_text}
              onChange={(e) => setFeedback((f) => ({ ...f, survey_text: e.target.value }))}
            />
          </div>
          <div className="form-field">
            <label>{t("Оценки для follow-up")}</label>
            <div className="shop-feedback-scores">
              {[1, 2, 3, 4, 5].map((n) => {
                const on = feedback.follow_up_scores.includes(n);
                return (
                  <button
                    key={n}
                    type="button"
                    className={`shop-feedback-score${on ? " is-on" : ""}`}
                    onClick={() =>
                      setFeedback((f) => {
                        const set = new Set(f.follow_up_scores);
                        if (set.has(n)) set.delete(n);
                        else set.add(n);
                        return { ...f, follow_up_scores: [...set].sort((a, b) => a - b) };
                      })
                    }
                  >
                    {n}
                  </button>
                );
              })}
            </div>
            <p className="field-hint">{t("При этих оценках отправим второе сообщение.")}</p>
          </div>
          <div className="form-field">
            <label>{t("Автоотправка follow-up после окончания теста (минут)")}</label>
            <input
              type="number"
              min={0}
              max={10080}
              value={feedback.follow_up_delay_minutes ?? 10}
              onChange={(e) =>
                setFeedback((f) => ({
                  ...f,
                  follow_up_delay_minutes: Math.max(0, Math.min(10080, Math.floor(Number(e.target.value) || 0))),
                }))
              }
            />
            <p className="field-hint">
              {t("Через сколько минут после окончания тестовой подписки автоматически отправить follow-up (если ещё не отправлено за оценку и клиент не купил подписку). 0 — только после оценки.")}
            </p>
          </div>
          <div className="form-field">
            <label>{t("Текст follow-up (HTML)")}</label>
            <textarea
              rows={4}
              value={feedback.follow_up_text}
              onChange={(e) => setFeedback((f) => ({ ...f, follow_up_text: e.target.value }))}
            />
          </div>
          <SettingsToggleRow
            label={t("Кнопка «Купить подписку»")}
            hint={t("В follow-up: callback оплаты в боте.")}
            on={feedback.button_buy}
            onToggle={() => setFeedback((f) => ({ ...f, button_buy: !f.button_buy }))}
          />
          <SettingsToggleRow
            label={t("Кнопка «Открыть приложение»")}
            hint={t("В follow-up: кнопка WebApp Mini App.")}
            on={feedback.button_open_app}
            onToggle={() => setFeedback((f) => ({ ...f, button_open_app: !f.button_open_app }))}
          />
          <div className="shop-feedback-actions">
            <button
              type="button"
              className="primary"
              disabled={feedbackSaving || loading}
              onClick={() => void onSaveFeedback()}
            >
              {feedbackSaving ? (
                <>
                  <Spinner /> {t("Сохранение…")}
                </>
              ) : (
                t("Сохранить опрос")
              )}
            </button>
            <button
              type="button"
              className="ghost"
              disabled={backfillBusy || !feedback.enabled}
              onClick={() => void onBackfill()}
            >
              {backfillBusy ? (
                <>
                  <Spinner /> Backfill…
                </>
              ) : (
                t("Разослать истёкшим")
              )}
            </button>
          </div>
        </div>
      </section>

      <section className="shop-redesign-section shop-test-report">
        <div className="shop-test-report__head">
          <div>
            <h2 className="shop-redesign-heading">{t("Отчёт по опросу")}</h2>
            <p className="shop-redesign-sub">
              {eventsTotal === 0
                ? t("Пока нет отправленных опросов.")
                : t("Показаны {from}–{to} из {total}", { from: rangeFrom, to: rangeTo, total: eventsTotal })}
            </p>
          </div>
          <button
            type="button"
            className="ghost"
            disabled={eventsLoading}
            onClick={() => void refreshEvents()}
          >
            {eventsLoading ? (
              <>
                <Spinner /> …
              </>
            ) : (
              t("Обновить отчёт")
            )}
          </button>
        </div>

        <div className="shop-test-report__filters">
          <div className="form-field shop-test-report__search">
            <label>{t("Поиск")}</label>
            <input
              value={reportQuery}
              onChange={(e) => setReportQuery(e.target.value)}
              placeholder={t("Имя, tg id, #id…")}
              autoComplete="off"
            />
          </div>
          <div className="shop-test-report__rating-filters" role="group" aria-label={t("Фильтр оценки")}>
            {(
              [
                { id: "all", label: t("Все") },
                { id: "rated", label: t("С оценкой") },
                { id: "unrated", label: t("Без оценки") },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                className={`shop-test-filter-chip${ratingFilter === f.id ? " is-on" : ""}`}
                aria-pressed={ratingFilter === f.id}
                onClick={() => setRatingFilter(f.id)}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="shop-test-report-list" aria-busy={eventsLoading}>
          {events.length === 0 ? (
            <p className="sub shop-feedback-empty">{t("Ничего не найдено.")}</p>
          ) : (
            events.map((e, i) => (
              <article
                key={e.id}
                className="shop-test-report-row shop-redesign-card"
                style={{ animationDelay: `${40 + i * 28}ms` }}
              >
                <div className="shop-test-report-row__user">
                  <strong>{e.user_name || "—"}</strong>
                  <span className="field-hint shop-feedback-cell-hint">
                    #{e.user_id}
                    {e.tg_id ? ` · ${e.tg_id}` : ""}
                  </span>
                </div>
                <div className="shop-test-report-row__cols">
                  <div className="shop-test-report-col">
                    <span className="shop-test-report-col__label">{t("Опрос")}</span>
                    <span className="shop-test-report-col__value">
                      {e.survey_sent_at ? formatActivityDate(e.survey_sent_at) : "—"}
                    </span>
                    <span
                      className={`shop-redesign-pill ${
                        e.survey_send_ok ? "is-on" : e.survey_sent_at ? "is-off" : "is-off"
                      }`}
                    >
                      {e.survey_send_ok ? t("отправлено") : e.survey_sent_at ? t("ошибка") : t("нет")}
                    </span>
                  </div>
                  <div className="shop-test-report-col">
                    <span className="shop-test-report-col__label">{t("Оценка")}</span>
                    <span className="shop-test-report-col__value shop-test-report-col__rating">
                      {e.rating != null ? e.rating : "—"}
                    </span>
                    {e.rated_at ? (
                      <span className="field-hint shop-feedback-cell-hint">{formatActivityDate(e.rated_at)}</span>
                    ) : null}
                  </div>
                  <div className="shop-test-report-col">
                    <span className="shop-test-report-col__label">Follow-up</span>
                    <span className="shop-test-report-col__value">
                      {e.follow_up_sent_at ? formatActivityDate(e.follow_up_sent_at) : "—"}
                    </span>
                    <span className="field-hint shop-feedback-cell-hint">
                      {e.follow_up_send_ok
                        ? t("отправлено")
                        : e.follow_up_sent_at
                          ? t("ошибка")
                          : e.rating != null
                            ? t("не слали")
                            : "—"}
                    </span>
                  </div>
                </div>
              </article>
            ))
          )}
        </div>

        {eventsTotal > 0 ? (
          <div className="shop-test-report-pagination" aria-label={t("Страницы отчёта")}>
            <button
              type="button"
              className="ghost"
              disabled={safePage <= 1 || eventsLoading}
              onClick={() => setEventsPage((p) => Math.max(1, p - 1))}
            >
              {t("Назад")}
            </button>
            <span className="shop-test-report-pagination__info">
              {t("Страница {page} из {total}", { page: safePage, total: totalPages })}
              <span className="shop-test-report-pagination__count">
                {" "}
                ({rangeFrom}–{rangeTo} {t("из")} {eventsTotal})
              </span>
            </span>
            <button
              type="button"
              className="ghost"
              disabled={safePage >= totalPages || eventsLoading}
              onClick={() => setEventsPage((p) => Math.min(totalPages, p + 1))}
            >
              {t("Вперёд")}
            </button>
          </div>
        ) : null}
      </section>

      {editOpen ? (
        <AdminModalBackdrop onClose={() => setEditOpen(false)}>
          <div
            className="modal shop-redesign-modal"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h2>{t("Тестовая подписка")}</h2>
              <button type="button" className="ghost" onClick={() => setEditOpen(false)}>
                {t("Закрыть")}
              </button>
            </div>
            <div className="modal-body">
              <div className="user-form-grid">
                <div className="form-field form-field-span-2 shop-toggle-row">
                  <div>
                    <label>{t("Включить тестовую подписку")}</label>
                    <p className="field-hint" style={{ marginTop: "0.25rem" }}>
                      {t("Выключено — кнопки теста не показываются.")}
                    </p>
                  </div>
                  <button
                    type="button"
                    className={`toggle ${tp.enabled ? "on" : ""}`}
                    aria-pressed={tp.enabled}
                    onClick={() =>
                      setShop({
                        ...shop,
                        test_plan: { ...tp, enabled: !tp.enabled },
                      })
                    }
                  />
                </div>
                <div className="form-field form-field-span-2 shop-toggle-row">
                  <div>
                    <label>{t("Сделать бесплатным")}</label>
                    <p className="field-hint" style={{ marginTop: "0.25rem" }}>
                      {t("Без оплаты: мгновенная выдача в боте и WebApp, ссылка в чат, уведомление админу.")}
                    </p>
                  </div>
                  <button
                    type="button"
                    className={`toggle ${tp.is_free ? "on" : ""}`}
                    aria-pressed={tp.is_free === true}
                    onClick={() =>
                      setShop({
                        ...shop,
                        test_plan: { ...tp, is_free: !tp.is_free },
                      })
                    }
                  />
                </div>
                <div className="form-field form-field-span-2">
                  <label>{t("Название")}</label>
                  <input
                    value={tp.title}
                    onChange={(e) =>
                      setShop({ ...shop, test_plan: { ...tp, title: e.target.value } })
                    }
                  />
                </div>
                <div className="form-field">
                  <label>{t("ГБ (0 = безлимит)")}</label>
                  <input
                    inputMode="numeric"
                    value={tp.total_gb}
                    onChange={(e) =>
                      setShop({
                        ...shop,
                        test_plan: {
                          ...tp,
                          total_gb: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                        },
                      })
                    }
                  />
                </div>
                <div className="form-field">
                  <label>{t("Дней")}</label>
                  <input
                    inputMode="numeric"
                    value={tp.days}
                    onChange={(e) =>
                      setShop({
                        ...shop,
                        test_plan: {
                          ...tp,
                          days: Math.max(1, Math.floor(Number(e.target.value) || 1)),
                        },
                      })
                    }
                  />
                </div>
                <div className="form-field">
                  <label>{t("Цена, ₽")} {tp.is_free ? t("(не используется)") : ""}</label>
                  <input
                    inputMode="numeric"
                    value={tp.price_rub}
                    disabled={tp.is_free === true}
                    onChange={(e) =>
                      setShop({
                        ...shop,
                        test_plan: {
                          ...tp,
                          price_rub: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                        },
                      })
                    }
                  />
                </div>
                <div className="form-field">
                  <label>{t("Цена в ⭐")} {tp.is_free ? t("(не используется)") : ""}</label>
                  <input
                    inputMode="numeric"
                    value={tp.price_stars ?? 0}
                    disabled={tp.is_free === true}
                    onChange={(e) =>
                      setShop({
                        ...shop,
                        test_plan: {
                          ...tp,
                          price_stars: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                        },
                      })
                    }
                  />
                  <p className="field-hint" style={{ marginTop: "0.25rem" }}>
                    {t("0 — тест недоступен для оплаты Stars.")}
                  </p>
                </div>
                <div className="form-field">
                  <label>{t("Устройств")}</label>
                  <input
                    inputMode="numeric"
                    value={Math.max(1, Math.floor(Number(tp.device_limit_count) || 1))}
                    onChange={(e) =>
                      setShop({
                        ...shop,
                        test_plan: {
                          ...tp,
                          device_limit_count: Math.max(
                            1,
                            Math.min(50, Math.floor(Number(e.target.value) || 1)),
                          ),
                        },
                      })
                    }
                  />
                </div>
              </div>
            </div>
            <div className="modal-foot shop-redesign-modal-foot">
              <button type="button" className="ghost" onClick={() => setEditOpen(false)}>
                {t("Готово")}
              </button>
              <button type="button" className="primary" disabled={saving} onClick={() => void onSaveShop()}>
                {saving ? (
                  <>
                    <Spinner /> {t("Сохранение…")}
                  </>
                ) : (
                  t("Сохранить")
                )}
              </button>
            </div>
          </div>
        </AdminModalBackdrop>
      ) : null}

      {journalOpen ? (
        <AdminModalBackdrop
          onClose={() => {
            setJournalOpen(false);
            setJournalMsg(null);
          }}
        >
          <div
            className="modal shop-redesign-modal shop-redesign-journal-modal"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h2>{t("Тестовые подписки")}</h2>
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  setJournalOpen(false);
                  setJournalMsg(null);
                }}
              >
                {t("Закрыть")}
              </button>
            </div>
            <div className="modal-body">
              <div className="form-field">
                <label>{t("Поиск")}</label>
                <input
                  value={journalQuery}
                  onChange={(e) => setJournalQuery(e.target.value)}
                  placeholder={t("Имя, строка, tg id…")}
                  autoComplete="off"
                />
              </div>
              {journalMsg ? (
                <div className={`flash ${journalMsg.type === "ok" ? "ok" : "err"}`} role="status">
                  {journalMsg.text}
                </div>
              ) : null}
              <div className="shop-redesign-journal-list" role="log">
                {filteredJournal.length === 0 ? (
                  <p className="sub">{t("Нет записей.")}</p>
                ) : (
                  filteredJournal.map((e) => {
                    const st = testSubStatus(e, lang);
                    return (
                      <div key={e.id} className={`shop-redesign-journal-row shop-test-sub-row--${st.key}`}>
                        <div className="shop-redesign-journal-row__main">
                          <button
                            type="button"
                            className="shop-redesign-journal-copy"
                            title={t("Копировать")}
                            onClick={() =>
                              void copyText(e.line).then(
                                (ok) => ok && setJournalMsg({ type: "ok", text: t("Скопировано.") }),
                              )
                            }
                          >
                            {e.line}
                          </button>
                          <div className="shop-test-sub-meta">
                            <span className={`shop-test-sub-status shop-test-sub-status--${st.key}`}>
                              {st.label}
                            </span>
                            <span className="ref-ios-date">
                              {st.hint}
                              {e.created_at ? ` · ${formatActivityDate(e.created_at)}` : ""}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          className="ghost shop-test-sub-delete"
                          title={t("Удалить")}
                          disabled={testDeleteBusyId === e.id}
                          onClick={() => void onDeleteTestSubscription(e.id)}
                        >
                          🗑
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </AdminModalBackdrop>
      ) : null}
    </div>
  );
}
