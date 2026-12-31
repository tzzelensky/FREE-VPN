import { useEffect, useMemo, useState } from "react";
import PageLoadingState from "../components/PageLoadingState";
import PageSectionHero from "../components/PageSectionHero";
import PurchaseDiscountsTab from "../components/PurchaseDiscountsTab";
import ExpiryDateTimePicker from "../components/ExpiryDateTimePicker";
import PromoReportModal, { type PromoReportData } from "../components/PromoReportModal";
import {
  createPromoCode,
  duplicatePromoCode,
  deletePromoCode,
  getPromoCodeReport,
  listPromoCodes,
  loadSubscriptionShop,
  patchPromoCode,
  type PromoCodeDto,
  type SubscriptionShopDto,
} from "../api";
import { usePanelTabParam } from "../lib/panelTabRoute";

const PROMO_TABS = ["promos", "discounts"] as const;

function toExpiryIsoFromMs(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const base = new Date(ms);
  const dt = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 23, 59, 59, 999);
  if (!Number.isFinite(dt.getTime())) return "";
  return dt.toISOString();
}

export default function PromoCodesPage() {
  const { tab, setTab } = usePanelTabParam("/promo-codes", PROMO_TABS);
  const [promos, setPromos] = useState<PromoCodeDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [shop, setShop] = useState<SubscriptionShopDto | null>(null);

  // Form states
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [promoType, setPromoType] = useState<PromoCodeDto["type"]>("percent");
  const [discountPercent, setDiscountPercent] = useState(10);
  const [discountRub, setDiscountRub] = useState(100);
  const [giftGb, setGiftGb] = useState(15);
  const [giftDays, setGiftDays] = useState(7);
  const [oneTime, setOneTime] = useState(true);
  const [maxUsesTotal, setMaxUsesTotal] = useState("");
  const [maxUsesPerUser, setMaxUsesPerUser] = useState(1);
  const [firstPurchaseOnly, setFirstPurchaseOnly] = useState(false);
  const [newUsersOnly, setNewUsersOnly] = useState(false);
  const [withoutSubscriptionsOnly, setWithoutSubscriptionsOnly] = useState(false);
  const [applyPlanIds, setApplyPlanIds] = useState<number[]>([]);
  const [applyDurationMonths, setApplyDurationMonths] = useState<Array<1 | 3 | 6 | 12>>([]);
  const [active, setActive] = useState(true);
  const [validUntilMs, setValidUntilMs] = useState(0);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const [editPromoId, setEditPromoId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "inactive" | "expired" | "limit_reached">("all");
  const [typeFilter, setTypeFilter] = useState<"all" | PromoCodeDto["type"]>("all");
  const [sortBy, setSortBy] = useState<"new" | "old" | "uses_desc" | "expiring_soon">("new");

  // Report modal state
  const [report, setReport] = useState<PromoReportData | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  async function reload() {
    try {
      const [data, s] = await Promise.all([listPromoCodes(), loadSubscriptionShop()]);
      setPromos(data.promos);
      setShop(s);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void reload().catch((e) => setMsg({ type: "err", text: String(e) }));
  }, []);

  function clearForm() {
    setEditPromoId(null);
    setName("");
    setCode("");
    setPromoType("percent");
    setDiscountPercent(10);
    setDiscountRub(100);
    setGiftGb(15);
    setGiftDays(7);
    setOneTime(true);
    setMaxUsesTotal("");
    setMaxUsesPerUser(1);
    setFirstPurchaseOnly(false);
    setNewUsersOnly(false);
    setWithoutSubscriptionsOnly(false);
    setApplyPlanIds([]);
    setApplyDurationMonths([]);
    setActive(true);
    setValidUntilMs(0);
    setErrors({});
  }

  function promoStatus(p: PromoCodeDto): "active" | "inactive" | "expired" | "limit_reached" {
    if (p.status) return p.status;
    if (!p.active) return "inactive";
    const now = Date.now();
    if (p.valid_until && Number.isFinite(Date.parse(p.valid_until)) && Date.parse(p.valid_until) < now) return "expired";
    if (p.max_uses_total && (p.usages_count ?? 0) >= p.max_uses_total) return "limit_reached";
    return "active";
  }

  function validateForm(): Record<string, string> {
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = "Название акции не может быть пустым.";
    const normalizedCode = code.trim().toLocaleUpperCase("ru-RU");
    if (!normalizedCode) next.code = "Код промокода обязателен.";
    if (!/^[\p{L}\p{N}_-]{3,40}$/u.test(normalizedCode)) {
      next.code = "Только буквы, цифры, _ и - без пробелов (от 3 до 40 символов).";
    }
    const duplicate = promos.find((p) => p.code === normalizedCode && p.id !== editPromoId);
    if (duplicate) next.code = "Промокод с таким кодом уже зарегистрирован.";
    if (promoType === "percent" && (discountPercent < 1 || discountPercent > 100)) {
      next.discount_percent = "Скидка должна быть от 1% до 100%.";
    }
    if (promoType === "rub" && discountRub <= 0) {
      next.discount_rub = "Сумма скидки в рублях должна быть больше 0.";
    }
    if (promoType === "gb" && giftGb <= 0) {
      next.gift_gb = "Количество бонусных ГБ должно быть больше 0.";
    }
    if (promoType === "days" && giftDays <= 0) {
      next.gift_days = "Количество бонусных дней должно быть больше 0.";
    }
    if (validUntilMs > 0 && validUntilMs < Date.now()) {
      next.valid_until = "Дата окончания не может быть в прошлом.";
    }
    if (maxUsesTotal.trim() && Number(maxUsesTotal) < 1) {
      next.max_uses_total = "Лимит активаций должен быть не менее 1.";
    }
    if (maxUsesPerUser < 1) {
      next.max_uses_per_user = "Максимум на пользователя должен быть не менее 1.";
    }
    return next;
  }

  async function onSubmit() {
    setBusy(true);
    setMsg(null);
    const v = validateForm();
    setErrors(v);
    if (Object.keys(v).length > 0) {
      setBusy(false);
      return;
    }
    try {
      const payload = {
        name: name.trim(),
        code: code.trim().toLocaleUpperCase("ru-RU"),
        type: promoType,
        discount_percent: Math.max(0, Math.min(100, Math.floor(Number(discountPercent) || 0))),
        discount_rub: Math.max(0, Math.floor(Number(discountRub) || 0)),
        gift_gb: Math.max(0, Math.floor(Number(giftGb) || 0)),
        gift_days: Math.max(0, Math.floor(Number(giftDays) || 0)),
        one_time_per_user: oneTime,
        max_uses_total: maxUsesTotal.trim() ? Math.max(1, Math.floor(Number(maxUsesTotal) || 1)) : undefined,
        max_uses_per_user: Math.max(1, Math.floor(Number(maxUsesPerUser) || 1)),
        first_purchase_only: firstPurchaseOnly,
        new_users_only: newUsersOnly,
        without_subscriptions_only: withoutSubscriptionsOnly,
        apply_plan_ids: applyPlanIds,
        apply_duration_months: applyDurationMonths,
        active,
        valid_until: toExpiryIsoFromMs(validUntilMs),
      };
      if (editPromoId) {
        await patchPromoCode(editPromoId, payload);
        setMsg({ type: "ok", text: `Промокод «${payload.code}» успешно обновлён.` });
      } else {
        await createPromoCode(payload);
        setMsg({ type: "ok", text: `Промокод «${payload.code}» успешно создан.` });
      }
      clearForm();
      await reload();
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setBusy(false);
    }
  }

  async function openReport(p: PromoCodeDto) {
    setReportLoading(true);
    try {
      const data = await getPromoCodeReport(p.id);
      setReport(data);
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setReportLoading(false);
    }
  }

  function openEdit(p: PromoCodeDto) {
    setEditPromoId(p.id);
    setName(p.name);
    setCode(p.code);
    setPromoType(
      p.type === "rub" || p.type === "gb" || p.type === "days" || p.type === "percent" ? p.type : "percent",
    );
    setDiscountPercent(p.discount_percent ?? 0);
    setDiscountRub(p.discount_rub ?? 0);
    setGiftGb(p.gift_gb ?? 0);
    setGiftDays(p.gift_days ?? 0);
    setOneTime(p.one_time_per_user);
    setMaxUsesTotal(p.max_uses_total ? String(p.max_uses_total) : "");
    setMaxUsesPerUser(p.max_uses_per_user ?? 1);
    setFirstPurchaseOnly(Boolean(p.first_purchase_only));
    setNewUsersOnly(Boolean(p.new_users_only));
    setWithoutSubscriptionsOnly(Boolean(p.without_subscriptions_only));
    setApplyPlanIds(p.apply_plan_ids ?? []);
    setApplyDurationMonths(p.apply_duration_months ?? []);
    setActive(p.active !== false);
    setValidUntilMs(Number.isFinite(Date.parse(p.valid_until)) ? Date.parse(p.valid_until) : 0);
    setErrors({});
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function onDuplicate(p: PromoCodeDto) {
    const codeNew = window.prompt("Введите код для копии промокода:", `${p.code}_COPY`);
    if (!codeNew) return;
    setBusy(true);
    try {
      await duplicatePromoCode(p.id, { code: codeNew.toLocaleUpperCase("ru-RU") });
      setMsg({ type: "ok", text: `Промокод скопирован с новым кодом «${codeNew.toUpperCase()}».` });
      await reload();
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setBusy(false);
    }
  }

  async function onDeletePromo(p: PromoCodeDto) {
    const used = (p.usages_count ?? 0) > 0;
    const question = used
      ? `Удалить промокод «${p.code}»? У него уже есть ${p.usages_count} применений. Рекомендуется просто выключить его. Удалить окончательно?`
      : `Удалить промокод «${p.code}»?`;
    if (!window.confirm(question)) return;
    setBusy(true);
    setMsg(null);
    try {
      await deletePromoCode(p.id);
      if (editPromoId === p.id) clearForm();
      setMsg({ type: "ok", text: `Промокод «${p.code}» удалён.` });
      await reload();
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(p: PromoCodeDto) {
    setBusy(true);
    try {
      await patchPromoCode(p.id, { active: !p.active });
      setMsg({
        type: "ok",
        text: p.active ? `Промокод «${p.code}» поставлен на паузу.` : `Промокод «${p.code}» активирован.`,
      });
      await reload();
    } catch (e) {
      setMsg({ type: "err", text: String(e) });
    } finally {
      setBusy(false);
    }
  }

  function generateCode() {
    const prefixes = ["SALE", "BOOST", "SPRING", "VIP", "BONUS", "HERO", "PROMO", "LUCKY"];
    const prefix = prefixes[Math.floor(Math.random() * prefixes.length)];
    const num = String(Math.floor(10 + Math.random() * 90));
    setCode(`${prefix}${num}`.toUpperCase());
    setErrors((prev) => ({ ...prev, code: "" }));
  }

  function copyCode(c: string) {
    void navigator.clipboard.writeText(c);
    setCopiedCode(c);
    setTimeout(() => setCopiedCode(null), 2000);
  }

  const filteredPromos = useMemo(() => {
    const q = search.trim().toLowerCase();
    let rows = promos.filter((p) => {
      if (q && !(`${p.name} ${p.code}`.toLowerCase().includes(q))) return false;
      if (statusFilter !== "all" && promoStatus(p) !== statusFilter) return false;
      if (typeFilter !== "all" && p.type !== typeFilter) return false;
      return true;
    });
    rows = [...rows].sort((a, b) => {
      if (sortBy === "old") return Date.parse(a.created_at) - Date.parse(b.created_at);
      if (sortBy === "uses_desc") return (b.usages_count ?? 0) - (a.usages_count ?? 0);
      if (sortBy === "expiring_soon") {
        const ta = a.valid_until ? Date.parse(a.valid_until) : Number.POSITIVE_INFINITY;
        const tb = b.valid_until ? Date.parse(b.valid_until) : Number.POSITIVE_INFINITY;
        return ta - tb;
      }
      return Date.parse(b.created_at) - Date.parse(a.created_at);
    });
    return rows;
  }, [promos, search, statusFilter, typeFilter, sortBy]);

  const discountPreview = useMemo(() => {
    if (!shop) return [];
    return shop.plans
      .filter((p) => applyPlanIds.length === 0 || applyPlanIds.includes(p.id))
      .map((p) => {
        const byPercent = Math.floor((p.price_rub * Math.max(0, discountPercent)) / 100);
        const byRub = Math.max(0, discountRub);
        const discount = promoType === "percent" ? byPercent : promoType === "rub" ? byRub : 0;
        return {
          id: p.id,
          title: `Тариф ${p.total_gb <= 0 ? "Безлимит" : `${p.total_gb} ГБ`} • ${p.days} дн.`,
          oldPrice: p.price_rub,
          newPrice: Math.max(0, p.price_rub - discount),
          discountAmount: discount,
        };
      });
  }, [shop, promoType, discountPercent, discountRub, applyPlanIds]);

  const activePromosCount = promos.filter((p) => promoStatus(p) === "active").length;

  return (
    <>
      <PageSectionHero
        title="Промоакции и скидки"
        helpCards={[
          {
            kicker: "Конструктор",
            title: "Гибкие промокоды",
            text: "Скидки в % или ₽, бесплатные ГБ трафика и бонусные дни доступа к VPN.",
          },
          {
            kicker: "Правила",
            title: "Точный таргетинг",
            text: "Ограничения на 1-ю покупку, только для новичков, лимит активаций и привязка к тарифам.",
          },
          {
            kicker: "Аналитика",
            title: "Отчёты и экспорт",
            text: "Подробная история активаций каждого клиента с выгрузкой в Excel/CSV.",
          },
        ]}
      >
        {msg && tab === "promos" ? (
          <div className={`flash ${msg.type === "ok" ? "ok" : "err"} promo-flash`}>
            <span>{msg.type === "ok" ? "✓" : "⚠️"} {msg.text}</span>
            <button type="button" className="promo-flash-close" onClick={() => setMsg(null)}>✕</button>
          </div>
        ) : null}
      </PageSectionHero>

      <div className="promo-nav-tabs-wrap">
        <div className="survey-segmented promo-page-tabs" role="tablist" aria-label="Раздел промоакций">
          <button
            type="button"
            role="tab"
            className={`survey-segmented-btn${tab === "promos" ? " active" : ""}`}
            aria-selected={tab === "promos"}
            onClick={() => setTab("promos")}
          >
            <span aria-hidden>🏷️</span> Промокоды
            <span className="promo-tab-badge">{promos.length}</span>
          </button>
          <button
            type="button"
            role="tab"
            className={`survey-segmented-btn${tab === "discounts" ? " active" : ""}`}
            aria-selected={tab === "discounts"}
            onClick={() => setTab("discounts")}
          >
            <span aria-hidden>🎟️</span> Очередь скидок
          </button>
        </div>
      </div>

      {tab === "discounts" ? (
        <section className="panel promo-tab-content">
          <PurchaseDiscountsTab />
        </section>
      ) : (
        <section className="panel promo-tab-content">
          <div className="promos-layout-v2">
            {/* LEFT COLUMN: CONSTRUCTOR */}
            <div className="promo-constructor-card">
              <div className="promo-constructor-card__header">
                <div>
                  <h2 className="promo-constructor-title">
                    {editPromoId ? "Редактирование акции" : "Конструктор промоакции"}
                  </h2>
                  <p className="promo-constructor-subtitle">
                    {editPromoId
                      ? `Внесите изменения и нажмите «Сохранить»`
                      : `Настройте условия выгоды, правила аудитории и лимиты`}
                  </p>
                </div>
                <div className="promo-constructor-status-toggle">
                  <span className="promo-toggle-label">{active ? "Акция активна" : "На паузе"}</span>
                  <button
                    type="button"
                    className={`toggle ${active ? "on" : ""}`}
                    aria-pressed={active}
                    onClick={() => setActive((v) => !v)}
                    title={active ? "Выключить акцию" : "Включить акцию"}
                  />
                </div>
              </div>

              {editPromoId ? (
                <div className="promo-edit-notice">
                  <span>✏️ Вы редактируете промокод <b>{code}</b></span>
                  <button type="button" className="ghost promo-cancel-edit-btn" onClick={clearForm}>
                    Отменить и создать новый
                  </button>
                </div>
              ) : null}

              <div className="promo-constructor-form">
                {/* STEP 1: Basic Info */}
                <div className="promo-form-section">
                  <div className="promo-form-section__header">
                    <span className="promo-step-num">1</span>
                    <h3 className="promo-step-title">Основная информация</h3>
                  </div>

                  <div className="promo-form-grid">
                    <div className="form-field">
                      <label>Название акции</label>
                      <input
                        value={name}
                        onChange={(e) => {
                          setName(e.target.value);
                          if (errors.name) setErrors((prev) => ({ ...prev, name: "" }));
                        }}
                        placeholder="Например: Скидка для Telegram-канала"
                        className={errors.name ? "input-error" : ""}
                      />
                      {errors.name ? <p className="field-hint promo-field-error">{errors.name}</p> : null}
                    </div>

                    <div className="form-field">
                      <label>Код промокода (для ввода клиентом)</label>
                      <div className="promo-code-input-wrap">
                        <input
                          value={code}
                          onChange={(e) => {
                            setCode(e.target.value.toLocaleUpperCase("ru-RU").replace(/\s+/g, ""));
                            if (errors.code) setErrors((prev) => ({ ...prev, code: "" }));
                          }}
                          placeholder="SALE25"
                          className={`mono promo-code-input ${errors.code ? "input-error" : ""}`}
                        />
                        <button
                          type="button"
                          className="ghost promo-dice-btn"
                          onClick={generateCode}
                          disabled={busy}
                          title="Сгенерировать красивый код"
                        >
                          <span aria-hidden>🎲</span> Сгенерировать
                        </button>
                      </div>
                      {errors.code ? <p className="field-hint promo-field-error">{errors.code}</p> : null}
                    </div>
                  </div>
                </div>

                {/* STEP 2: Benefit Type & Value */}
                <div className="promo-form-section">
                  <div className="promo-form-section__header">
                    <span className="promo-step-num">2</span>
                    <h3 className="promo-step-title">Тип и размер выгоды</h3>
                  </div>

                  <div className="promo-benefit-tiles" role="radiogroup" aria-label="Тип выгоды">
                    <button
                      type="button"
                      role="radio"
                      aria-checked={promoType === "percent"}
                      className={`promo-tile ${promoType === "percent" ? "promo-tile--active" : ""}`}
                      onClick={() => setPromoType("percent")}
                    >
                      <span className="promo-tile__icon">🏷️</span>
                      <strong className="promo-tile__title">Скидка в %</strong>
                      <span className="promo-tile__desc">Процент от стоимости тарифа</span>
                    </button>

                    <button
                      type="button"
                      role="radio"
                      aria-checked={promoType === "rub"}
                      className={`promo-tile ${promoType === "rub" ? "promo-tile--active" : ""}`}
                      onClick={() => setPromoType("rub")}
                    >
                      <span className="promo-tile__icon">💰</span>
                      <strong className="promo-tile__title">Скидка в ₽</strong>
                      <span className="promo-tile__desc">Фиксированная сумма скидки</span>
                    </button>

                    <button
                      type="button"
                      role="radio"
                      aria-checked={promoType === "gb"}
                      className={`promo-tile ${promoType === "gb" ? "promo-tile--active" : ""}`}
                      onClick={() => setPromoType("gb")}
                    >
                      <span className="promo-tile__icon">⚡</span>
                      <strong className="promo-tile__title">Подарок ГБ</strong>
                      <span className="promo-tile__desc">Бонусный трафик при оплате</span>
                    </button>

                    <button
                      type="button"
                      role="radio"
                      aria-checked={promoType === "days"}
                      className={`promo-tile ${promoType === "days" ? "promo-tile--active" : ""}`}
                      onClick={() => setPromoType("days")}
                    >
                      <span className="promo-tile__icon">📅</span>
                      <strong className="promo-tile__title">Подарок дней</strong>
                      <span className="promo-tile__desc">Продление срока доступа</span>
                    </button>
                  </div>

                  {/* Value Inputs with Quick Chips */}
                  <div className="promo-value-input-box">
                    {promoType === "percent" && (
                      <div className="form-field">
                        <label>Размер скидки (%)</label>
                        <div className="promo-input-with-chips">
                          <input
                            type="number"
                            min="1"
                            max="100"
                            value={discountPercent}
                            onChange={(e) => setDiscountPercent(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                            className={errors.discount_percent ? "input-error" : ""}
                          />
                          <div className="promo-preset-chips">
                            {[10, 15, 20, 25, 30, 50].map((v) => (
                              <button
                                key={v}
                                type="button"
                                className={`ghost promo-chip ${discountPercent === v ? "active" : ""}`}
                                onClick={() => setDiscountPercent(v)}
                              >
                                {v}%
                              </button>
                            ))}
                          </div>
                        </div>
                        {errors.discount_percent ? (
                          <p className="field-hint promo-field-error">{errors.discount_percent}</p>
                        ) : null}
                      </div>
                    )}

                    {promoType === "rub" && (
                      <div className="form-field">
                        <label>Сумма скидки (₽)</label>
                        <div className="promo-input-with-chips">
                          <input
                            type="number"
                            min="1"
                            value={discountRub}
                            onChange={(e) => setDiscountRub(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                            className={errors.discount_rub ? "input-error" : ""}
                          />
                          <div className="promo-preset-chips">
                            {[50, 100, 150, 250, 500].map((v) => (
                              <button
                                key={v}
                                type="button"
                                className={`ghost promo-chip ${discountRub === v ? "active" : ""}`}
                                onClick={() => setDiscountRub(v)}
                              >
                                {v} ₽
                              </button>
                            ))}
                          </div>
                        </div>
                        {errors.discount_rub ? (
                          <p className="field-hint promo-field-error">{errors.discount_rub}</p>
                        ) : null}
                      </div>
                    )}

                    {promoType === "gb" && (
                      <div className="form-field">
                        <label>Бонусный трафик (ГБ)</label>
                        <div className="promo-input-with-chips">
                          <input
                            type="number"
                            min="1"
                            value={giftGb}
                            onChange={(e) => setGiftGb(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                            className={errors.gift_gb ? "input-error" : ""}
                          />
                          <div className="promo-preset-chips">
                            {[5, 10, 15, 25, 50, 100].map((v) => (
                              <button
                                key={v}
                                type="button"
                                className={`ghost promo-chip ${giftGb === v ? "active" : ""}`}
                                onClick={() => setGiftGb(v)}
                              >
                                +{v} ГБ
                              </button>
                            ))}
                          </div>
                        </div>
                        {errors.gift_gb ? <p className="field-hint promo-field-error">{errors.gift_gb}</p> : null}
                      </div>
                    )}

                    {promoType === "days" && (
                      <div className="form-field">
                        <label>Бонусные дни подписки</label>
                        <div className="promo-input-with-chips">
                          <input
                            type="number"
                            min="1"
                            value={giftDays}
                            onChange={(e) => setGiftDays(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
                            className={errors.gift_days ? "input-error" : ""}
                          />
                          <div className="promo-preset-chips">
                            {[3, 7, 14, 30, 60].map((v) => (
                              <button
                                key={v}
                                type="button"
                                className={`ghost promo-chip ${giftDays === v ? "active" : ""}`}
                                onClick={() => setGiftDays(v)}
                              >
                                +{v} дн.
                              </button>
                            ))}
                          </div>
                        </div>
                        {errors.gift_days ? <p className="field-hint promo-field-error">{errors.gift_days}</p> : null}
                      </div>
                    )}
                  </div>
                </div>

                {/* STEP 3: Audience & Rules */}
                <div className="promo-form-section">
                  <div className="promo-form-section__header">
                    <span className="promo-step-num">3</span>
                    <h3 className="promo-step-title">Правила и ограничения</h3>
                  </div>

                  <div className="promo-rules-grid">
                    <div className="promo-rule-card">
                      <div className="promo-rule-card__text">
                        <strong>Один раз на пользователя</strong>
                        <span>Пользователь сможет активировать этот промокод только 1 раз</span>
                      </div>
                      <button
                        type="button"
                        className={`toggle ${oneTime ? "on" : ""}`}
                        aria-pressed={oneTime}
                        onClick={() => setOneTime((v) => !v)}
                      />
                    </div>

                    <div className="promo-rule-card">
                      <div className="promo-rule-card__text">
                        <strong>Только к первой покупке</strong>
                        <span>Скидка применится только если у пользователя ранее не было оплат</span>
                      </div>
                      <button
                        type="button"
                        className={`toggle ${firstPurchaseOnly ? "on" : ""}`}
                        aria-pressed={firstPurchaseOnly}
                        onClick={() => setFirstPurchaseOnly((v) => !v)}
                      />
                    </div>

                    <div className="promo-rule-card">
                      <div className="promo-rule-card__text">
                        <strong>Только к новым пользователям</strong>
                        <span>Для недавно зарегистрированных клиентов бота и приложения</span>
                      </div>
                      <button
                        type="button"
                        className={`toggle ${newUsersOnly ? "on" : ""}`}
                        aria-pressed={newUsersOnly}
                        onClick={() => setNewUsersOnly((v) => !v)}
                      />
                    </div>

                    <div className="promo-rule-card">
                      <div className="promo-rule-card__text">
                        <strong>Только без активных подписок</strong>
                        <span>Нет подписки сейчас и не было за последние 30 дней (реактивация)</span>
                      </div>
                      <button
                        type="button"
                        className={`toggle ${withoutSubscriptionsOnly ? "on" : ""}`}
                        aria-pressed={withoutSubscriptionsOnly}
                        onClick={() => setWithoutSubscriptionsOnly((v) => !v)}
                      />
                    </div>
                  </div>
                </div>

                {/* STEP 4: Limits & Expiry */}
                <div className="promo-form-section">
                  <div className="promo-form-section__header">
                    <span className="promo-step-num">4</span>
                    <h3 className="promo-step-title">Лимиты активаций и срок действия</h3>
                  </div>

                  <div className="promo-form-grid">
                    <div className="form-field">
                      <label>Максимум активаций всего</label>
                      <input
                        value={maxUsesTotal}
                        onChange={(e) => setMaxUsesTotal(e.target.value.replace(/[^\d]/g, ""))}
                        placeholder="Без ограничений (∞)"
                      />
                      <p className="field-hint">Оставьте пустым, если промокод не ограничен по числу людей.</p>
                      {errors.max_uses_total ? (
                        <p className="field-hint promo-field-error">{errors.max_uses_total}</p>
                      ) : null}
                    </div>

                    <div className="form-field">
                      <label>Максимум применений на 1 пользователя</label>
                      <input
                        type="number"
                        min="1"
                        value={maxUsesPerUser}
                        onChange={(e) => setMaxUsesPerUser(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                      />
                      <p className="field-hint">Сколько раз один и тот же клиент может использовать код.</p>
                      {errors.max_uses_per_user ? (
                        <p className="field-hint promo-field-error">{errors.max_uses_per_user}</p>
                      ) : null}
                    </div>

                    <div className="form-field form-field-span-2">
                      <label>Действует до</label>
                      <ExpiryDateTimePicker valueMs={validUntilMs} onChangeMs={setValidUntilMs} disabled={busy} />
                      <div className="promo-date-quick">
                        <button
                          type="button"
                          className="ghost promo-chip"
                          onClick={() => setValidUntilMs(Date.now() + 7 * 86400000)}
                        >
                          +7 дней
                        </button>
                        <button
                          type="button"
                          className="ghost promo-chip"
                          onClick={() => setValidUntilMs(Date.now() + 14 * 86400000)}
                        >
                          +14 дней
                        </button>
                        <button
                          type="button"
                          className="ghost promo-chip"
                          onClick={() => setValidUntilMs(Date.now() + 30 * 86400000)}
                        >
                          +30 дней
                        </button>
                        <button
                          type="button"
                          className="ghost promo-chip"
                          onClick={() => setValidUntilMs(0)}
                        >
                          Бессрочно
                        </button>
                      </div>
                      {errors.valid_until ? (
                        <p className="field-hint promo-field-error">{errors.valid_until}</p>
                      ) : null}
                    </div>
                  </div>
                </div>

                {/* STEP 5: Applicable Plans */}
                <div className="promo-form-section">
                  <div className="promo-form-section__header">
                    <span className="promo-step-num">5</span>
                    <h3 className="promo-step-title">Привязка к тарифам</h3>
                  </div>

                  <p className="field-hint">
                    Выберите тарифы, к которым разрешено применять акцию. Если ни один не выбран — действует на <b>все тарифы</b>.
                  </p>

                  <div className="promo-plan-chips">
                    {(shop?.plans ?? []).map((p) => {
                      const on = applyPlanIds.includes(p.id);
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className={`ghost promo-plan-chip ${on ? "active" : ""}`}
                          onClick={() =>
                            setApplyPlanIds((prev) => (on ? prev.filter((x) => x !== p.id) : [...prev, p.id]))
                          }
                        >
                          <span className="promo-plan-chip__check">{on ? "✓" : "+"}</span>
                          <span>{p.title} ({p.price_rub} ₽)</span>
                        </button>
                      );
                    })}
                  </div>

                  <p className="field-hint" style={{ marginTop: "0.9rem" }}>
                    Выберите сроки подписки, на которые действует промокод. Если ни один не выбран — действует на <b>все сроки</b>.
                  </p>

                  <div className="promo-plan-chips">
                    {([
                      { months: 1 as const, label: "1 месяц" },
                      { months: 3 as const, label: "3 месяца" },
                      { months: 6 as const, label: "6 месяцев" },
                      { months: 12 as const, label: "1 год" },
                    ]).map((opt) => {
                      const on = applyDurationMonths.includes(opt.months);
                      return (
                        <button
                          key={opt.months}
                          type="button"
                          className={`ghost promo-plan-chip ${on ? "active" : ""}`}
                          onClick={() =>
                            setApplyDurationMonths((prev) =>
                              on ? prev.filter((x) => x !== opt.months) : [...prev, opt.months].sort((a, b) => a - b),
                            )
                          }
                        >
                          <span className="promo-plan-chip__check">{on ? "✓" : "+"}</span>
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* LIVE PREVIEW BOX */}
                <div className="promo-live-preview-box">
                  <div className="promo-live-preview-header">
                    <span className="promo-live-preview-badge">✨ Живое превью</span>
                    <h4>Как увидит клиент при оформлении</h4>
                  </div>

                  {promoType === "percent" || promoType === "rub" ? (
                    <div className="promo-preview-cards">
                      {discountPreview.slice(0, 4).map((p) => (
                        <div key={p.id} className="promo-preview-plan-card">
                          <div className="promo-preview-plan-title">{p.title}</div>
                          <div className="promo-preview-plan-prices">
                            <span className="promo-preview-old-price">{p.oldPrice} ₽</span>
                            <span className="promo-preview-arrow">→</span>
                            <span className="promo-preview-new-price">{p.newPrice} ₽</span>
                          </div>
                          {p.discountAmount > 0 && (
                            <div className="promo-preview-badge-save">
                              Выгода −{p.discountAmount} ₽
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : promoType === "gb" ? (
                    <div className="promo-preview-bonus-card">
                      <span className="promo-preview-bonus-icon">⚡</span>
                      <div>
                        <strong>Бонус к любому выбранному тарифу: +{giftGb} ГБ</strong>
                        <p className="field-hint">Трафик будет автоматически добавлен к балансу после оплаты тарифа.</p>
                      </div>
                    </div>
                  ) : (
                    <div className="promo-preview-bonus-card">
                      <span className="promo-preview-bonus-icon">📅</span>
                      <div>
                        <strong>Бонус к любому выбранному тарифу: +{giftDays} дней</strong>
                        <p className="field-hint">Срок действия подписки увеличится автоматически на {giftDays} дней.</p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Form Actions */}
                <div className="promo-form-actions-bar">
                  <button
                    type="button"
                    className="primary promo-submit-btn"
                    disabled={busy}
                    onClick={() => void onSubmit()}
                  >
                    {busy ? "Сохранение..." : editPromoId ? "💾 Сохранить изменения" : "✨ Создать промокод"}
                  </button>
                  <button type="button" className="ghost promo-reset-btn" disabled={busy} onClick={clearForm}>
                    Очистить форму
                  </button>
                </div>
              </div>
            </div>

            {/* RIGHT COLUMN: PROMO CODES LIST */}
            <aside className="promo-feed-card" aria-label="Список промокодов">
              <div className="promo-feed-header">
                <div>
                  <h3 className="promo-feed-title">Список промокодов</h3>
                  <span className="promo-feed-count">
                    {filteredPromos.length} из {promos.length} акций
                  </span>
                </div>
                {activePromosCount > 0 && (
                  <span className="promo-feed-active-chip">🟢 {activePromosCount} активных</span>
                )}
              </div>

              {/* Filters toolbar */}
              <div className="promo-filters-bar">
                <div className="promo-search-wrap">
                  <span className="promo-search-icon" aria-hidden>🔍</span>
                  <input
                    type="search"
                    className="promo-search-input"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Поиск по названию или коду…"
                  />
                  {search && (
                    <button type="button" className="promo-search-clear" onClick={() => setSearch("")}>✕</button>
                  )}
                </div>

                <div className="promo-selects-row">
                  <select
                    className="promo-filter-select"
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
                    title="Фильтр по статусу"
                  >
                    <option value="all">Все статусы</option>
                    <option value="active">🟢 Активные</option>
                    <option value="inactive">⏸️ На паузе</option>
                    <option value="expired">⏰ Истёкшие</option>
                    <option value="limit_reached">🚫 Лимит исчерпан</option>
                  </select>

                  <select
                    className="promo-filter-select"
                    value={typeFilter}
                    onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}
                    title="Фильтр по типу выгоды"
                  >
                    <option value="all">Все типы</option>
                    <option value="percent">🏷️ Скидка %</option>
                    <option value="rub">💰 Скидка ₽</option>
                    <option value="gb">⚡ ГБ</option>
                    <option value="days">📅 Дни</option>
                  </select>

                  <select
                    className="promo-filter-select"
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                    title="Сортировка"
                  >
                    <option value="new">Новые сверху</option>
                    <option value="old">Старые сверху</option>
                    <option value="uses_desc">Популярные</option>
                    <option value="expiring_soon">Скоро истекают</option>
                  </select>
                </div>
              </div>

              {/* List */}
              <div className="promo-cards-feed">
                {loading ? (
                  <PageLoadingState />
                ) : promos.length === 0 ? (
                  <div className="promo-list-empty-state">
                    <span className="promo-empty-icon" aria-hidden>🏷️</span>
                    <h4>Нет созданных промокодов</h4>
                    <p>Заполните форму слева и нажмите «Создать промокод», чтобы запустить акцию.</p>
                  </div>
                ) : filteredPromos.length === 0 ? (
                  <div className="promo-list-empty-state">
                    <span className="promo-empty-icon" aria-hidden>🔍</span>
                    <h4>Ничего не найдено</h4>
                    <p>Попробуйте изменить поисковый запрос или сбросить фильтры.</p>
                  </div>
                ) : (
                  <div className="promo-cards-grid">
                    {filteredPromos.map((p) => {
                      const status = promoStatus(p);
                      const isEditing = editPromoId === p.id;
                      const usages = p.usages_count ?? 0;
                      const maxUses = p.max_uses_total;
                      const percentUsed = maxUses ? Math.min(100, Math.round((usages / maxUses) * 100)) : null;

                      const statusTagLabel =
                        status === "active"
                          ? "Активен"
                          : status === "inactive"
                            ? "На паузе"
                            : status === "expired"
                              ? "Истёк"
                              : "Лимит исчерпан";

                      const statusTagClass =
                        status === "active"
                          ? "promo-status--active"
                          : status === "inactive"
                            ? "promo-status--inactive"
                            : status === "expired"
                              ? "promo-status--expired"
                              : "promo-status--limit";

                      return (
                        <article
                          key={p.id}
                          className={`promo-item-card ${isEditing ? "promo-item-card--editing" : ""}`}
                        >
                          <div className="promo-item-card__top">
                            <div className="promo-item-card__badge-wrap">
                              {p.type === "percent" && (
                                <span className="promo-item-type-badge promo-item-type-badge--percent">
                                  −{p.discount_percent}%
                                </span>
                              )}
                              {p.type === "rub" && (
                                <span className="promo-item-type-badge promo-item-type-badge--rub">
                                  −{p.discount_rub} ₽
                                </span>
                              )}
                              {p.type === "gb" && (
                                <span className="promo-item-type-badge promo-item-type-badge--gb">
                                  +{p.gift_gb} ГБ
                                </span>
                              )}
                              {p.type === "days" && (
                                <span className="promo-item-type-badge promo-item-type-badge--days">
                                  +{p.gift_days} дн.
                                </span>
                              )}
                            </div>

                            <span className={`promo-status-chip ${statusTagClass}`}>{statusTagLabel}</span>
                          </div>

                          <div className="promo-item-card__info">
                            <h4 className="promo-item-name">{p.name}</h4>
                            <div className="promo-item-code-row">
                              <span className="promo-item-code mono">{p.code}</span>
                              <button
                                type="button"
                                className="ghost promo-copy-code-btn"
                                onClick={() => copyCode(p.code)}
                                title="Скопировать промокод"
                              >
                                {copiedCode === p.code ? "✓ Скопировано" : "📋 Скопировать"}
                              </button>
                            </div>
                          </div>

                          {/* Progress bar of usages */}
                          <div className="promo-item-progress-box">
                            <div className="promo-item-progress-meta">
                              <span>Применения:</span>
                              <strong>
                                {usages} {maxUses ? `/ ${maxUses} (${percentUsed}%)` : "(без лимита)"}
                              </strong>
                            </div>
                            {maxUses ? (
                              <div className="promo-progress-track">
                                <div
                                  className={`promo-progress-fill ${
                                    (percentUsed ?? 0) >= 100
                                      ? "promo-progress-fill--full"
                                      : (percentUsed ?? 0) >= 80
                                        ? "promo-progress-fill--warn"
                                        : ""
                                  }`}
                                  style={{ width: `${percentUsed}%` }}
                                />
                              </div>
                            ) : null}
                          </div>

                          {/* Meta tags / rules */}
                          <div className="promo-item-rules-tags">
                            {p.one_time_per_user && <span className="promo-rule-pill">1 раз на клиента</span>}
                            {p.first_purchase_only && <span className="promo-rule-pill">1-я покупка</span>}
                            {p.new_users_only && <span className="promo-rule-pill">Новички</span>}
                            {p.without_subscriptions_only && <span className="promo-rule-pill">Без подписок</span>}
                            {p.valid_until && (
                              <span className="promo-rule-pill promo-rule-pill--date">
                                До {new Date(p.valid_until).toLocaleDateString("ru-RU")}
                              </span>
                            )}
                          </div>

                          {/* Actions */}
                          <div className="promo-item-actions">
                            <button
                              type="button"
                              className="ghost promo-action-btn promo-action-btn--report"
                              disabled={busy}
                              onClick={() => void openReport(p)}
                              title="Подробный отчёт и выгрузка"
                            >
                              <span aria-hidden>📊</span> Отчёт
                            </button>

                            <button
                              type="button"
                              className="ghost promo-action-btn"
                              disabled={busy}
                              onClick={() => openEdit(p)}
                              title="Редактировать параметры акции"
                            >
                              <span aria-hidden>✏️</span> Изменить
                            </button>

                            <button
                              type="button"
                              className="ghost promo-action-btn"
                              disabled={busy}
                              onClick={() => void toggleActive(p)}
                              title={p.active ? "Поставить на паузу" : "Возобновить действие"}
                            >
                              {p.active ? <span aria-hidden>⏸️ Пауза</span> : <span aria-hidden>▶️ Вкл</span>}
                            </button>

                            <button
                              type="button"
                              className="ghost promo-action-btn"
                              disabled={busy}
                              onClick={() => void onDuplicate(p)}
                              title="Сделать копию акции"
                            >
                              <span aria-hidden>📑</span>
                            </button>

                            <button
                              type="button"
                              className="ghost promo-action-btn promo-action-btn--danger"
                              disabled={busy}
                              onClick={() => void onDeletePromo(p)}
                              title="Удалить промокод"
                            >
                              <span aria-hidden>🗑️</span>
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            </aside>
          </div>
        </section>
      )}

      {/* Modal Report */}
      {report || reportLoading ? (
        <PromoReportModal
          data={report}
          loading={reportLoading}
          onClose={() => setReport(null)}
        />
      ) : null}
    </>
  );
}
