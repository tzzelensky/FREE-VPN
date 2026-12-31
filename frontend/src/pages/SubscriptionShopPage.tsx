import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  loadSubscriptionShopActivity,
  loadSubscriptionShop,
  loadTestSubscriptions,
  loadWhitelistVault,
  recalculateShopStars,
  saveSubscriptionShop,
  type SubscriptionShopActivityEntry,
  type SubscriptionShopDto,
  type SubscriptionShopPlanDto,
  type TestSubscriptionEntryDto,
  type TopUpShopPlanDto,
} from "../api";
import AdminModalBackdrop from "../components/AdminModalBackdrop";
import PanelTabs from "../components/PanelTabs";
import PageLoadingState from "../components/PageLoadingState";
import PageSectionHero from "../components/PageSectionHero";
import PaymentMethodsSettings from "../components/PaymentMethodsSettings";
import PaymentSessionsPanel from "../components/PaymentSessionsPanel";
import PdfAutoCheckSettings from "../components/PdfAutoCheckSettings";
import ShopTestSettingsPanel from "../components/ShopTestSettingsPanel";
import Spinner from "../components/Spinner";
import { tabPath, usePanelTabParam } from "../lib/panelTabRoute";
import { useAdminI18n } from "../i18n/adminI18n";
import { cloneShop, copyText, formatActivityDate, formatPlanGb } from "../lib/subscriptionShopUtils";

const SHOP_TABS = ["settings", "test", "payment-sessions"] as const;

type EditModal = { kind: "plan"; id: number } | { kind: "topup"; id: number } | null;

type JournalModal = "subscriptions" | "topups" | null;

export default function SubscriptionShopPage() {
  const { t } = useAdminI18n();
  const [shop, setShop] = useState<SubscriptionShopDto | null>(null);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activity, setActivity] = useState<{
    subscriptions: SubscriptionShopActivityEntry[];
    topups: SubscriptionShopActivityEntry[];
  }>({
    subscriptions: [],
    topups: [],
  });
  const [activeTests, setActiveTests] = useState(0);
  const [recalculating, setRecalculating] = useState(false);
  const [wlPurchase, setWlPurchase] = useState<{ price_rub: number; price_stars?: number } | null>(null);
  const [editModal, setEditModal] = useState<EditModal>(null);
  const [journalModal, setJournalModal] = useState<JournalModal>(null);
  const [journalQuery, setJournalQuery] = useState("");
  const [journalMsg, setJournalMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const { tab: mainTab, setTab: setMainTab } = usePanelTabParam("/subscription-shop", SHOP_TABS);

  const refresh = useCallback(async () => {
    setLoading(true);
    setMsg(null);
    try {
      const [s, a, t, wl] = await Promise.all([
        loadSubscriptionShop(),
        loadSubscriptionShopActivity(),
        loadTestSubscriptions(),
        loadWhitelistVault().catch(() => null),
      ]);
      setShop(cloneShop(s));
      if (wl?.settings?.purchase) {
        setWlPurchase({
          price_rub: wl.settings.purchase.price_rub ?? 0,
          price_stars: wl.settings.purchase.price_stars,
        });
      }
      setActivity({
        subscriptions: a.subscriptions ?? [],
        topups: a.topups ?? [],
      });
      const now = Date.now();
      const active = (t.entries ?? []).filter((e: TestSubscriptionEntryDto) => {
        const expiry = Number(e.expiry_time) || 0;
        const enable = e.enable === undefined ? 1 : e.enable === 1 ? 1 : 0;
        const expired = expiry > 0 && expiry <= now;
        return e.active ?? (enable === 1 && !expired);
      }).length;
      setActiveTests(active);
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (mainTab === "settings") void refresh();
  }, [refresh, mainTab]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.location.hash === "#shop-test-feedback-event" || window.location.hash === "#shop-test-subscription-reset") {
      setMainTab("test");
    }
  }, [setMainTab]);

  useEffect(() => {
    setJournalQuery("");
    setJournalMsg(null);
  }, [journalModal]);

  function closeJournalModal() {
    setJournalModal(null);
    setJournalMsg(null);
  }

  function updatePlan(id: number, patch: Partial<SubscriptionShopPlanDto>) {
    setShop((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        plans: prev.plans.map((p) => (p.id === id ? { ...p, ...patch } : p)),
      };
    });
  }

  function updateTopUpPlan(id: number, patch: Partial<TopUpShopPlanDto>) {
    setShop((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        topup_plans: prev.topup_plans.map((p) => (p.id === id ? { ...p, ...patch } : p)),
      };
    });
  }

  async function onSave() {
    if (!shop) return;
    setSaving(true);
    setMsg(null);
    try {
      const s = await saveSubscriptionShop(shop);
      setShop(cloneShop(s));
      setMsg({ type: "ok", text: t("Настройки сохранены.") });
      setEditModal(null);
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setSaving(false);
    }
  }

  const starsRate = Number(shop?.stars?.rub_per_star) > 0 ? Number(shop?.stars?.rub_per_star) : 2.0;
  const starsDiscount = Math.max(0, Math.min(90, Math.floor(Number(shop?.stars?.discount_percent) || 0)));

  const calcBaseStars = (rub: number) => (rub > 0 ? Math.max(1, Math.round(rub / starsRate)) : 0);
  const calcFinalStars = (rub: number) => {
    if (!rub || rub <= 0) return 0;
    const base = rub / starsRate;
    return Math.max(1, Math.round(base * (1 - starsDiscount / 100)));
  };

  async function handleRecalculate() {
    if (!shop) return;
    try {
      setRecalculating(true);
      const res = await recalculateShopStars({
        rub_per_star: starsRate,
        discount_percent: starsDiscount,
      });
      setShop(cloneShop(res.shop));
      if (res.whitelist) {
        setWlPurchase((prev) => ({ price_rub: prev?.price_rub ?? 0, price_stars: res.whitelist.price_stars }));
      }
      setMsg({
        type: "ok",
        text: `${t("✓ Цены в Stars пересчитаны: обновлено {plans} тарифов, {topups} пакетов ГБ", { plans: res.updated_counts.plans, topups: res.updated_counts.topups })}${res.whitelist?.updated ? ` ${t("и Белые списки (БС)")}` : ""}.`,
      });
    } catch (e) {
      setMsg({ type: "err", text: t("Ошибка пересчёта: {err}", { err: e instanceof Error ? e.message : String(e) }) });
    } finally {
      setRecalculating(false);
    }
  }

  function handleResetStars() {
    if (!shop) return;
    setShop({
      ...shop,
      plans: shop.plans.map((p) => ({ ...p, price_stars: 0 })),
      topup_plans: shop.topup_plans.map((p) => ({ ...p, price_stars: 0 })),
      test_plan: { ...shop.test_plan, price_stars: 0 },
    });
    setWlPurchase((prev) => (prev ? { ...prev, price_stars: 0 } : null));
    setMsg({ type: "ok", text: t("Цены в ⭐ сброшены в 0. Нажмите «Сохранить» для применения.") });
  }

  const filteredJournal = useMemo(() => {
    const q = journalQuery.trim().toLowerCase();
    if (journalModal === "subscriptions") {
      const rows = activity.subscriptions;
      if (!q) return rows;
      return rows.filter((e) => e.line.toLowerCase().includes(q));
    }
    if (journalModal === "topups") {
      const rows = activity.topups;
      if (!q) return rows;
      return rows.filter((e) => e.line.toLowerCase().includes(q));
    }
    return [];
  }, [journalModal, journalQuery, activity]);

  const editingPlan =
    shop && editModal?.kind === "plan" ? shop.plans.find((p) => p.id === editModal.id) : null;
  const editingTopup =
    shop && editModal?.kind === "topup" ? shop.topup_plans.find((p) => p.id === editModal.id) : null;

  return (
    <>
      <PageSectionHero
        title={t("Настройка подписок")}
        helpCards={[
          {
            kicker: t("Тарифы"),
            title: t("Планы и цены"),
            text: t("Тарифы, докупки ГБ и ссылка на оплату в Telegram-боте."),
          },
          {
            kicker: t("Тестовая"),
            title: t("Тест и опрос"),
            text: t("Тестовая подписка, сброс eligibility и отчёт по оценкам."),
          },
          {
            kicker: t("Оплата"),
            title: t("Сессии оплаты"),
            text: t("Журнал платёжных сессий и подтверждение чеков."),
          },
        ]}
        actions={
          mainTab === "settings" ? (
            <>
              <button type="button" className="ghost" disabled={loading} onClick={() => void refresh()}>
                {t("Обновить")}
              </button>
              <button type="button" className="primary" disabled={saving || !shop} onClick={() => void onSave()}>
                {saving ? (
                  <>
                    <Spinner /> {t("Сохранение…")}
                  </>
                ) : (
                  t("Сохранить")
                )}
              </button>
            </>
          ) : undefined
        }
      >
        {msg ? <div className={`flash ${msg.type === "ok" ? "ok" : "err"}`}>{msg.text}</div> : null}
      </PageSectionHero>

      <PanelTabs
        tabs={[
          { id: "settings", label: t("Тарифы") },
          { id: "test", label: t("Тестовая") },
          { id: "payment-sessions", label: t("Сессии оплаты") },
        ]}
        value={mainTab}
        onChange={setMainTab}
      />

      {mainTab === "test" ? (
        <ShopTestSettingsPanel onFlash={setMsg} />
      ) : mainTab === "payment-sessions" ? (
        <PaymentSessionsPanel />
      ) : loading || !shop ? (
        <section className="panel">
          <PageLoadingState />
        </section>
      ) : (
        <div className="shop-redesign shop-tariffs-v2">
          <section className="shop-redesign-summary shop-redesign-card shop-summary-v2" style={{ animationDelay: "0ms" }}>
            <div className="shop-redesign-summary__top">
              <div>
                <h2 className="shop-redesign-heading">{t("Сводка")}</h2>
                <p className="shop-redesign-sub">
                  {t("Продажи новым:")}{" "}
                  <span className={`shop-redesign-pill ${shop.sales_disabled ? "is-off" : "is-on"}`}>
                    {shop.sales_disabled ? t("выкл") : t("вкл")}
                  </span>
                  {" · "}
                  {t("Подарок:")}{" "}
                  <span
                    className={`shop-redesign-pill ${shop.gift_subscription_enabled ? "is-on" : "is-off"}`}
                  >
                    {shop.gift_subscription_enabled ? t("вкл") : t("выкл")}
                  </span>
                </p>
              </div>
              <div className="shop-redesign-summary__stats">
                <div className="shop-redesign-stat">
                  <span className="shop-redesign-stat__n">{shop.plans.length}</span>
                  <span className="shop-redesign-stat__l">{t("тарифов")}</span>
                </div>
                <div className="shop-redesign-stat">
                  <span className="shop-redesign-stat__n">{shop.topup_plans.length}</span>
                  <span className="shop-redesign-stat__l">{t("докупок ГБ")}</span>
                </div>
                <div className="shop-redesign-stat">
                  <span className="shop-redesign-stat__n">{activity.subscriptions.length}</span>
                  <span className="shop-redesign-stat__l">{t("в журнале тарифов")}</span>
                </div>
              </div>
            </div>

            <Link to={tabPath("/subscription-shop", "test")} className="shop-test-status-link">
              <span className="shop-test-status-link__label">{t("Тестовая подписка")}</span>
              <span className={`shop-redesign-pill ${shop.test_plan.enabled ? "is-on" : "is-off"}`}>
                {shop.test_plan.enabled
                  ? shop.test_plan.is_free
                    ? t("бесплатно")
                    : t("платно")
                  : t("выкл")}
              </span>
              <span className="shop-test-status-link__meta">
                {t("{count} активных · открыть настройки и отчёт", { count: activeTests })}
              </span>
              <span className="shop-test-status-link__chevron" aria-hidden>
                →
              </span>
            </Link>

            <div className="shop-redesign-summary__form">
              <div className="shop-toggle-row shop-redesign-toggle">
                <div>
                  <label>{t("Отключение продажи новым")}</label>
                  <p className="field-hint" style={{ marginTop: "0.25rem" }}>
                    {t("Новые не могут купить подписку / тест. Продление — только у привязанных.")}
                  </p>
                </div>
                <button
                  type="button"
                  className={`toggle ${shop.sales_disabled ? "on" : ""}`}
                  title={shop.sales_disabled ? t("Продажи новым отключены") : t("Продажи новым включены")}
                  aria-pressed={shop.sales_disabled}
                  onClick={() => setShop({ ...shop, sales_disabled: !shop.sales_disabled })}
                />
              </div>
              <div className="shop-toggle-row shop-redesign-toggle" style={{ marginTop: "0.85rem" }}>
                <div>
                  <label>{t("Подарок подписки другу")}</label>
                  <p className="field-hint" style={{ marginTop: "0.25rem" }}>
                    {t("В WebApp появляется режим «Подарок»: оплата как обычная подписка, ссылка другу в Telegram.")}
                  </p>
                </div>
                <button
                  type="button"
                  className={`toggle ${shop.gift_subscription_enabled ? "on" : ""}`}
                  title={
                    shop.gift_subscription_enabled
                      ? t("Подарки подписки включены")
                      : t("Подарки подписки выключены")
                  }
                  aria-pressed={shop.gift_subscription_enabled === true}
                  onClick={() =>
                    setShop({
                      ...shop,
                      gift_subscription_enabled: !shop.gift_subscription_enabled,
                    })
                  }
                />
              </div>
              {shop.gift_subscription_enabled ? (
                <div className="shop-gift-bonus-row" style={{ marginTop: "0.85rem" }}>
                  <label htmlFor="shop-gift-bonus-days">{t("Бонус дарителю (дней)")}</label>
                  <p className="field-hint" style={{ marginTop: "0.25rem", marginBottom: "0.45rem" }}>
                    {t("Начисляется после активации подарка другом.")} <code>0</code> — {t("без бонуса.")}
                  </p>
                  <input
                    id="shop-gift-bonus-days"
                    type="number"
                    min={0}
                    max={365}
                    step={1}
                    value={shop.gift_subscription_buyer_bonus_days ?? 5}
                    onChange={(e) => {
                      const n = Math.floor(Number(e.target.value));
                      setShop({
                        ...shop,
                        gift_subscription_buyer_bonus_days: Number.isFinite(n)
                          ? Math.max(0, Math.min(365, n))
                          : 0,
                      });
                    }}
                    style={{ maxWidth: "8rem" }}
                  />
                </div>
              ) : null}
            </div>
            <div className="shop-redesign-journals">
              <button
                type="button"
                className="ghost shop-redesign-journal-btn"
                onClick={() => setJournalModal("subscriptions")}
              >
                {t("Журнал тарифов")}
                <span className="shop-redesign-journal-btn__n">{activity.subscriptions.length}</span>
              </button>
              <button
                type="button"
                className="ghost shop-redesign-journal-btn"
                onClick={() => setJournalModal("topups")}
              >
                {t("Журнал докупок")}
                <span className="shop-redesign-journal-btn__n">{activity.topups.length}</span>
              </button>
            </div>
          </section>

          <section className="shop-redesign-card pay-methods-card" style={{ animationDelay: "40ms" }}>
            <div className="pay-methods-card__head">
              <h2 className="shop-redesign-heading">{t("Способы оплаты")}</h2>
              <p className="shop-redesign-sub">{t("Что клиент видит в боте и WebApp перед оплатой.")}</p>
            </div>
            <PaymentMethodsSettings
              value={shop.payment_methods}
              paymentUrl={shop.payment_url}
              onChange={(payment_methods) => setShop((prev) => (prev ? { ...prev, payment_methods } : prev))}
              onPaymentUrlChange={(payment_url) => setShop((prev) => (prev ? { ...prev, payment_url } : prev))}
            />
          </section>

          <PdfAutoCheckSettings
            value={
              shop.pdf_auto_check ?? {
                enabled: false,
                screenshots_enabled: true,
                recipients: [],
                max_age_minutes: 120,
                notify_admin_on_auto_confirm: true,
              }
            }
            paymentMethods={shop.payment_methods}
            onChange={(pdf_auto_check) => setShop((prev) => (prev ? { ...prev, pdf_auto_check } : prev))}
          />

          <section
            className={`shop-redesign-card shop-stars-redesign ${shop.stars?.enabled ? "is-active" : ""}`}
            style={{ animationDelay: "60ms" }}
          >
            <div className="shop-stars-head">
              <div className="shop-stars-head__left">
                <div className="shop-stars-badge-icon" aria-hidden>
                  ⭐
                </div>
                <div className="shop-stars-title-wrap">
                  <h2>
                    Telegram Stars
                    <span className={`pill ${shop.stars?.enabled ? "pill-online" : "pill-offline"}`}>
                      {shop.stars?.enabled ? t("Включено") : t("Выключено")}
                    </span>
                  </h2>
                  <p>
                    {t("Нативная оплата звёздами Telegram (XTR). Пересчитывайте цены по курсу рубля и настраивайте скидки.")}
                  </p>
                </div>
              </div>
              <button
                type="button"
                className={`toggle ${shop.stars?.enabled ? "on" : ""}`}
                title={shop.stars?.enabled ? t("Оплата Stars включена") : t("Оплата Stars выключена")}
                aria-pressed={shop.stars?.enabled === true}
                onClick={() =>
                  setShop({
                    ...shop,
                    stars: {
                      enabled: !(shop.stars?.enabled === true),
                      discount_percent: shop.stars?.discount_percent ?? 0,
                      rub_per_star: shop.stars?.rub_per_star ?? 2.0,
                    },
                  })
                }
              />
            </div>

            {shop.stars?.enabled ? (
              <div className="shop-stars-content">
                <div className="shop-stars-bento-grid">
                  <div className="shop-stars-bento-card">
                    <span className="shop-stars-bento-card__label">{t("🪙 Курс обмена")}</span>
                    <div className="shop-stars-input-row">
                      <span className="shop-stars-unit">1 ⭐ =</span>
                      <input
                        className="shop-stars-input"
                        type="number"
                        min={0.1}
                        max={100}
                        step={0.1}
                        value={shop.stars?.rub_per_star ?? 2.0}
                        onChange={(e) => {
                          const r = parseFloat(e.target.value);
                          setShop({
                            ...shop,
                            stars: {
                              ...shop.stars,
                              enabled: true,
                              discount_percent: shop.stars?.discount_percent ?? 0,
                              rub_per_star: Number.isFinite(r) && r > 0 ? Math.round(r * 100) / 100 : 2.0,
                            },
                          });
                        }}
                      />
                      <span className="shop-stars-unit">₽</span>
                    </div>
                    <div className="shop-stars-quick-chips">
                      {[1.5, 1.8, 2.0, 2.2, 2.5].map((val) => (
                        <button
                          key={val}
                          type="button"
                          className={`shop-stars-chip-btn ${starsRate === val ? "is-active" : ""}`}
                          onClick={() =>
                            setShop({
                              ...shop,
                              stars: {
                                ...shop.stars,
                                enabled: true,
                                discount_percent: shop.stars?.discount_percent ?? 0,
                                rub_per_star: val,
                              },
                            })
                          }
                        >
                          {val} ₽
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="shop-stars-bento-card">
                    <span className="shop-stars-bento-card__label">{t("🎁 Скидка при оплате Stars")}</span>
                    <div className="shop-stars-input-row">
                      <input
                        className="shop-stars-input"
                        type="number"
                        min={0}
                        max={90}
                        step={1}
                        value={shop.stars?.discount_percent ?? 0}
                        onChange={(e) => {
                          const d = Math.floor(Number(e.target.value));
                          setShop({
                            ...shop,
                            stars: {
                              ...shop.stars,
                              enabled: true,
                              rub_per_star: shop.stars?.rub_per_star ?? 2.0,
                              discount_percent: Number.isFinite(d) ? Math.max(0, Math.min(90, d)) : 0,
                            },
                          });
                        }}
                      />
                      <span className="shop-stars-unit">%</span>
                    </div>
                    <div className="shop-stars-quick-chips">
                      {[0, 5, 10, 15, 20].map((val) => (
                        <button
                          key={val}
                          type="button"
                          className={`shop-stars-chip-btn ${starsDiscount === val ? "is-active" : ""}`}
                          onClick={() =>
                            setShop({
                              ...shop,
                              stars: {
                                ...shop.stars,
                                enabled: true,
                                rub_per_star: shop.stars?.rub_per_star ?? 2.0,
                                discount_percent: val,
                              },
                            })
                          }
                        >
                          {val === 0 ? "0%" : `−${val}%`}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="shop-stars-bento-card shop-stars-bento-card--summary">
                    <span className="shop-stars-bento-card__label">{t("💎 Особенности Stars")}</span>
                    <div className="shop-stars-summary-list">
                      <div className="shop-stars-summary-item">
                        <span className="shop-stars-summary-icon" aria-hidden>⭐</span>
                        <div>
                          <strong>{t("Заглавный способ")}</strong>
                          <p>{t("Выбран по умолчанию в Telegram WebApp")}</p>
                        </div>
                      </div>
                      <div className="shop-stars-summary-item">
                        <span className="shop-stars-summary-icon" aria-hidden>⚡</span>
                        <div>
                          <strong>{t("Мгновенная выдача")}</strong>
                          <p>{t("Авто-удаление ожидания и выдача ключей")}</p>
                        </div>
                      </div>
                      <div className="shop-stars-summary-item">
                        <span className="shop-stars-summary-icon" aria-hidden>🧾</span>
                        <div>
                          <strong>{t("Без проверки чеков")}</strong>
                          <p>{t("Telegram подтверждает платёж нативно")}</p>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="shop-stars-matrix-wrap">
                  <div className="shop-stars-matrix-head">
                    <h4>{t("📊 Предпросмотр пересчёта (Подписки, ГБ, БС)")}</h4>
                    <span className="field-hint">
                      {t("Курс:")} 1 ⭐ = {starsRate} ₽ {starsDiscount > 0 ? `· ${t("Скидка {pct}%", { pct: starsDiscount })}` : ""}
                    </span>
                  </div>
                  <table className="shop-stars-matrix-table">
                    <thead>
                      <tr>
                        <th>{t("Продукт")}</th>
                        <th>{t("Цена в ₽")}</th>
                        <th>{t("По курсу ⭐")}</th>
                        <th>{t("Со скидкой ⭐")}</th>
                        <th>{t("Текущая в ⭐")}</th>
                        <th>{t("Статус")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shop.plans.map((p) => {
                        const base = calcBaseStars(p.price_rub);
                        const final = calcFinalStars(p.price_rub);
                        const isSynced = p.price_stars === base;
                        const isOff = !p.price_stars || p.price_stars <= 0;
                        return (
                          <tr key={`p-${p.id}`}>
                            <td>
                              <span className="shop-stars-matrix-type">
                                📦 {p.title || t("Тариф {id}", { id: p.id })}
                              </span>
                            </td>
                            <td>{p.price_rub} ₽</td>
                            <td className="shop-stars-matrix-cur">{base} ⭐</td>
                            <td className="shop-stars-matrix-final">
                              {final} ⭐
                              {starsDiscount > 0 && (
                                <span className="shop-stars-matrix-chip" style={{ marginLeft: "0.4rem" }}>
                                  −{starsDiscount}%
                                </span>
                              )}
                            </td>
                            <td>
                              <span style={{ fontWeight: p.price_stars ? 600 : 400, color: p.price_stars ? "var(--text)" : "var(--muted)" }}>
                                {p.price_stars ? `${p.price_stars} ⭐` : "—"}
                              </span>
                            </td>
                            <td>
                              {isOff ? (
                                <span className="pill pill-offline">{t("Выкл (0 ⭐)")}</span>
                              ) : isSynced ? (
                                <span className="pill pill-online">{t("✓ Актуально")}</span>
                              ) : (
                                <span className="pill pill-warn">{t("⚠️ Изменён вручную")}</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {shop.topup_plans.map((topupItem) => {
                        const base = calcBaseStars(topupItem.price_rub);
                        const final = calcFinalStars(topupItem.price_rub);
                        const isSynced = topupItem.price_stars === base;
                        const isOff = !topupItem.price_stars || topupItem.price_stars <= 0;
                        return (
                          <tr key={`t-${topupItem.id}`}>
                            <td>
                              <span className="shop-stars-matrix-type">
                                ⚡ {topupItem.title || t("Пакет {id}", { id: topupItem.id })} (+{topupItem.add_gb} {t("ГБ")})
                              </span>
                            </td>
                            <td>{topupItem.price_rub} ₽</td>
                            <td className="shop-stars-matrix-cur">{base} ⭐</td>
                            <td className="shop-stars-matrix-final">
                              {final} ⭐
                              {starsDiscount > 0 && (
                                <span className="shop-stars-matrix-chip" style={{ marginLeft: "0.4rem" }}>
                                  −{starsDiscount}%
                                </span>
                              )}
                            </td>
                            <td>
                              <span style={{ fontWeight: topupItem.price_stars ? 600 : 400, color: topupItem.price_stars ? "var(--text)" : "var(--muted)" }}>
                                {topupItem.price_stars ? `${topupItem.price_stars} ⭐` : "—"}
                              </span>
                            </td>
                            <td>
                              {isOff ? (
                                <span className="pill pill-offline">{t("Выкл (0 ⭐)")}</span>
                              ) : isSynced ? (
                                <span className="pill pill-online">{t("✓ Актуально")}</span>
                              ) : (
                                <span className="pill pill-warn">{t("⚠️ Изменён вручную")}</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                      {wlPurchase && wlPurchase.price_rub > 0 ? (
                        <tr key="wl-purchase">
                          <td>
                            <span className="shop-stars-matrix-type">
                              {t("🛡️ Белые списки (БС)")}
                            </span>
                          </td>
                          <td>{wlPurchase.price_rub} ₽</td>
                          <td className="shop-stars-matrix-cur">{calcBaseStars(wlPurchase.price_rub)} ⭐</td>
                          <td className="shop-stars-matrix-final">
                            {calcFinalStars(wlPurchase.price_rub)} ⭐
                            {starsDiscount > 0 && (
                              <span className="shop-stars-matrix-chip" style={{ marginLeft: "0.4rem" }}>
                                −{starsDiscount}%
                              </span>
                            )}
                          </td>
                          <td>
                            <span style={{ fontWeight: wlPurchase.price_stars ? 600 : 400, color: wlPurchase.price_stars ? "var(--text)" : "var(--muted)" }}>
                              {wlPurchase.price_stars ? `${wlPurchase.price_stars} ⭐` : "—"}
                            </span>
                          </td>
                          <td>
                            {!wlPurchase.price_stars || wlPurchase.price_stars <= 0 ? (
                              <span className="pill pill-offline">{t("Выкл (0 ⭐)")}</span>
                            ) : wlPurchase.price_stars === calcBaseStars(wlPurchase.price_rub) ? (
                              <span className="pill pill-online">{t("✓ Актуально")}</span>
                            ) : (
                              <span className="pill pill-warn">{t("⚠️ Изменён вручную")}</span>
                            )}
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>

                <div className="shop-stars-actions-bar">
                  <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="shop-stars-recalc-btn"
                      disabled={recalculating}
                      onClick={() => void handleRecalculate()}
                    >
                      {recalculating ? (
                        <>
                          <Spinner /> {t("Пересчёт…")}
                        </>
                      ) : (
                        <>{t("⚡ Пересчитать все цены в Stars (Подписка, ГБ, БС)")}</>
                      )}
                    </button>
                    <button
                      type="button"
                      className="btn ghost btn-sm"
                      onClick={handleResetStars}
                      title={t("Обнулить цены Stars на карточках")}
                    >
                      {t("Сбросить цены в 0")}
                    </button>
                  </div>
                  <span className="field-hint" style={{ margin: 0 }}>
                    {t("При нажатии кнопки цены обновятся сразу на сервере и в интерфейсе.")}
                  </span>
                </div>
              </div>
            ) : null}
          </section>

          <section className="shop-redesign-section">
            <div className="shop-section-head">
              <div>
                <h2 className="shop-redesign-heading">{t("Тарифы")}</h2>
                <p className="shop-redesign-sub">{t("Кнопки 1–3 в боте. Клик по карточке — редактирование.")}</p>
              </div>
            </div>
            <div className="shop-redesign-grid shop-tariffs-grid">
              {shop.plans.map((p, i) => (
                <button
                  key={p.id}
                  type="button"
                  className="shop-redesign-card shop-redesign-plan-card shop-plan-card-v2"
                  style={{ animationDelay: `${80 + i * 70}ms` }}
                  onClick={() => setEditModal({ kind: "plan", id: p.id })}
                >
                  <div className="shop-plan-card-v2__top">
                    <span className="shop-redesign-plan-card__badge">{t("Слот {id}", { id: p.id })}</span>
                    <span className="shop-plan-card-v2__edit">{t("Изменить")}</span>
                  </div>
                  <strong className="shop-redesign-plan-card__title">
                    {p.title.trim() || t("Тариф {id}", { id: p.id })}
                  </strong>
                  <span className="shop-redesign-plan-card__price">{p.price_rub} ₽</span>
                  <div className="shop-plan-card-chips">
                    <span className="shop-plan-chip">{formatPlanGb(p.total_gb)}</span>
                    <span className="shop-plan-chip">{p.days} {t("дн.")}</span>
                    <span className="shop-plan-chip">
                      {Math.max(1, Math.floor(Number(p.device_limit_count) || 1))} {t("устр.")}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </section>

          <section className="shop-redesign-section">
            <div className="shop-section-head">
              <div>
                <h2 className="shop-redesign-heading">{t("Докупить ГБ")}</h2>
                <p className="shop-redesign-sub">{t("Пакеты для действия «Докупить ГБ» в боте.")}</p>
              </div>
            </div>
            <div className="shop-redesign-grid shop-tariffs-grid">
              {shop.topup_plans.map((p, i) => (
                <button
                  key={p.id}
                  type="button"
                  className="shop-redesign-card shop-redesign-plan-card shop-plan-card-v2 shop-plan-card-v2--topup"
                  style={{ animationDelay: `${200 + i * 70}ms` }}
                  onClick={() => setEditModal({ kind: "topup", id: p.id })}
                >
                  <div className="shop-plan-card-v2__top">
                    <span className="shop-redesign-plan-card__badge">{t("Пакет {id}", { id: p.id })}</span>
                    <span className="shop-plan-card-v2__edit">{t("Изменить")}</span>
                  </div>
                  <strong className="shop-redesign-plan-card__title">
                    {p.title.trim() || t("Докупка {id}", { id: p.id })}
                  </strong>
                  <span className="shop-redesign-plan-card__price">{p.price_rub} ₽</span>
                  <div className="shop-plan-card-chips">
                    <span className="shop-plan-chip shop-plan-chip--accent">+{p.add_gb} {t("ГБ")}</span>
                  </div>
                </button>
              ))}
            </div>
          </section>
        </div>
      )}

      {editModal && shop ? (
        <AdminModalBackdrop onClose={() => setEditModal(null)}>
          <div
            className="modal shop-redesign-modal"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h2>
                {editModal.kind === "plan" ? t("Тариф #{id}", { id: editModal.id }) : t("Докупка #{id}", { id: editModal.id })}
              </h2>
              <button type="button" className="ghost" onClick={() => setEditModal(null)}>
                {t("Закрыть")}
              </button>
            </div>
            <div className="modal-body">
              {editingPlan ? (
                <div className="user-form-grid">
                  <div className="form-field form-field-span-2">
                    <label>{t("Название")}</label>
                    <input
                      value={editingPlan.title}
                      onChange={(e) => updatePlan(editingPlan.id, { title: e.target.value })}
                    />
                  </div>
                  <div className="form-field">
                    <label>{t("ГБ / мес (0 = безлимит)")}</label>
                    <input
                      inputMode="numeric"
                      value={editingPlan.total_gb}
                      onChange={(e) =>
                        updatePlan(editingPlan.id, {
                          total_gb: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                        })
                      }
                    />
                  </div>
                  <div className="form-field">
                    <label>{t("Дней")}</label>
                    <input
                      inputMode="numeric"
                      value={editingPlan.days}
                      onChange={(e) =>
                        updatePlan(editingPlan.id, {
                          days: Math.max(1, Math.floor(Number(e.target.value) || 1)),
                        })
                      }
                    />
                  </div>
                  <div className="form-field">
                    <label>{t("Цена, ₽")}</label>
                    <input
                      inputMode="numeric"
                      value={editingPlan.price_rub}
                      onChange={(e) =>
                        updatePlan(editingPlan.id, {
                          price_rub: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                        })
                      }
                    />
                  </div>
                  <div className="form-field">
                    <label>{t("Цена в ⭐ (за 1 мес.)")}</label>
                    <input
                      inputMode="numeric"
                      value={editingPlan.price_stars ?? 0}
                      onChange={(e) =>
                        updatePlan(editingPlan.id, {
                          price_stars: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                        })
                      }
                    />
                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginTop: "0.35rem", flexWrap: "wrap" }}>
                      <span className="field-hint" style={{ margin: 0 }}>
                        {t("По курсу ({rate} ₽/⭐): {stars} ⭐", { rate: starsRate, stars: calcBaseStars(editingPlan.price_rub) })}
                        {starsDiscount > 0 ? ` (${t("к оплате клиентом со скидкой: {stars} ⭐", { stars: calcFinalStars(editingPlan.price_rub) })})` : ""}
                      </span>
                      <button
                        type="button"
                        className="btn ghost btn-sm"
                        style={{ padding: "0.15rem 0.5rem", fontSize: "0.76rem" }}
                        onClick={() =>
                          updatePlan(editingPlan.id, {
                            price_stars: calcBaseStars(editingPlan.price_rub),
                          })
                        }
                      >
                        {t("Заполнить {stars} ⭐", { stars: calcBaseStars(editingPlan.price_rub) })}
                      </button>
                    </div>
                    <p className="field-hint" style={{ marginTop: "0.25rem" }}>
                      {t("0 — тариф недоступен для оплаты Stars. При 3/6/12 мес. считается от этой цены.")}
                    </p>
                  </div>
                  <div className="form-field">
                    <label>{t("Устройств")}</label>
                    <input
                      inputMode="numeric"
                      value={Math.max(1, Math.floor(Number(editingPlan.device_limit_count) || 1))}
                      onChange={(e) =>
                        updatePlan(editingPlan.id, {
                          device_limit_count: Math.max(1, Math.min(50, Math.floor(Number(e.target.value) || 1))),
                        })
                      }
                    />
                  </div>
                </div>
              ) : null}

              {editingTopup ? (
                <div className="user-form-grid">
                  <div className="form-field form-field-span-2">
                    <label>{t("Название")}</label>
                    <input
                      value={editingTopup.title}
                      onChange={(e) => updateTopUpPlan(editingTopup.id, { title: e.target.value })}
                    />
                  </div>
                  <div className="form-field">
                    <label>{t("Добавить ГБ")}</label>
                    <input
                      inputMode="numeric"
                      value={editingTopup.add_gb}
                      onChange={(e) =>
                        updateTopUpPlan(editingTopup.id, {
                          add_gb: Math.max(1, Math.floor(Number(e.target.value) || 1)),
                        })
                      }
                    />
                  </div>
                  <div className="form-field">
                    <label>{t("Цена, ₽")}</label>
                    <input
                      inputMode="numeric"
                      value={editingTopup.price_rub}
                      onChange={(e) =>
                        updateTopUpPlan(editingTopup.id, {
                          price_rub: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                        })
                      }
                    />
                  </div>
                  <div className="form-field">
                    <label>{t("Цена в ⭐")}</label>
                    <input
                      inputMode="numeric"
                      value={editingTopup.price_stars ?? 0}
                      onChange={(e) =>
                        updateTopUpPlan(editingTopup.id, {
                          price_stars: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                        })
                      }
                    />
                    <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", marginTop: "0.35rem", flexWrap: "wrap" }}>
                      <span className="field-hint" style={{ margin: 0 }}>
                        {t("По курсу ({rate} ₽/⭐): {stars} ⭐", { rate: starsRate, stars: calcBaseStars(editingTopup.price_rub) })}
                        {starsDiscount > 0 ? ` (${t("к оплате клиентом со скидкой: {stars} ⭐", { stars: calcFinalStars(editingTopup.price_rub) })})` : ""}
                      </span>
                      <button
                        type="button"
                        className="btn ghost btn-sm"
                        style={{ padding: "0.15rem 0.5rem", fontSize: "0.76rem" }}
                        onClick={() =>
                          updateTopUpPlan(editingTopup.id, {
                            price_stars: calcBaseStars(editingTopup.price_rub),
                          })
                        }
                      >
                        {t("Заполнить {stars} ⭐", { stars: calcBaseStars(editingTopup.price_rub) })}
                      </button>
                    </div>
                    <p className="field-hint" style={{ marginTop: "0.25rem" }}>
                      {t("0 — пакет недоступен для оплаты Stars.")}
                    </p>
                  </div>
                </div>
              ) : null}
            </div>
            <div className="modal-foot shop-redesign-modal-foot">
              <button type="button" className="ghost" onClick={() => setEditModal(null)}>
                {t("Готово")}
              </button>
              <button type="button" className="primary" disabled={saving} onClick={() => void onSave()}>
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

      {journalModal ? (
        <AdminModalBackdrop onClose={closeJournalModal}>
          <div
            className="modal shop-redesign-modal shop-redesign-journal-modal"
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-head">
              <h2>{journalModal === "subscriptions" ? t("Журнал тарифов") : t("Журнал докупок")}</h2>
              <button type="button" className="ghost" onClick={closeJournalModal}>
                {t("Закрыть")}
              </button>
            </div>
            <div className="modal-body">
              <div className="form-field">
                <label>{t("Поиск")}</label>
                <input
                  value={journalQuery}
                  onChange={(e) => setJournalQuery(e.target.value)}
                  placeholder={t("Имя, строка…")}
                  autoComplete="off"
                />
              </div>
              {journalMsg ? (
                <div className={`flash ${journalMsg.type === "ok" ? "ok" : "err"}`} role="status">
                  {journalMsg.text}
                </div>
              ) : null}
              <div className="shop-redesign-journal-list" role="log">
                {(filteredJournal as SubscriptionShopActivityEntry[]).length === 0 ? (
                  <p className="sub">{t("Нет записей.")}</p>
                ) : (
                  (filteredJournal as SubscriptionShopActivityEntry[]).map((e, idx) => (
                    <div key={`${e.created_at}-${idx}`} className="shop-redesign-journal-row">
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
                      <span className="ref-ios-date">{formatActivityDate(e.created_at)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </AdminModalBackdrop>
      ) : null}
    </>
  );
}
