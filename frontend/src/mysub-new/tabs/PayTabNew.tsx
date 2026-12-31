import { useEffect, useRef, useState } from "react";
import { subscriptionLabel } from "../../subscriptionLabel";
import Card from "../components/Card";
import GiftBoxIcon from "../components/GiftBoxIcon";
import HeroCard from "../components/HeroCard";
import PrimaryButton from "../components/PrimaryButton";
import ReferralDiscountCard from "../components/ReferralDiscountCard";
import SecondaryButton from "../components/SecondaryButton";
import ConfirmNewSubModal from "../components/ConfirmNewSubModal";
import { calculatePeriodPricing } from "../../lib/periodPricing";
import { estimatePayTabStarsPricing } from "../lib/payTabPricing";
import { getVisibleSubscriptions, isExpiredTestSubscription } from "../subscriptionVisibility";
import type { MySubWebAppController } from "../types";
import { PayTabCheckoutCard } from "../components/PayTabCheckoutCard";
import { PayTabPlanGrid } from "../components/PayTabPlanGrid";
import { PayTabPromoCard } from "../components/PayTabPromoCard";
import { useWebAppI18n } from "../../i18n/webappI18n";
import { pluralForm } from "../../i18n/translate";

import {
  giftPeriodLabel,
  shareGiftLink,
  PaySegment,
  formatUntil,
  type SegOption,
} from "../components/PayTabWidgets";

type Props = { ctrl: MySubWebAppController };

export default function PayTabNew({ ctrl }: Props) {
  const { t, lang } = useWebAppI18n();
  const {
    data,
    payProduct,
    switchPayProduct,
    selectedComboOffer,
    payPlanId,
    setPayPlanId,
    payIsTest,
    setPayIsTest,
    payIsGift,
    setPayIsGift,
    readyGiftShare,
    setReadyGiftShare,
    payPhoto,
    setPayPhoto,
    busyPay,
    payTargetId,
    setPayTargetId,
    payTargetSub: rawPayTargetSub,
    payDurationMonths,
    setPayDurationMonths,
    confirmNewSubModalOpen,
    setConfirmNewSubModalOpen,
    theme,
    selectedPlan,
    selectedTopUpPlan,
    testPlanAvailable,
    salesDisabledForNew,
    submitPaymentProof,
    submitStarsCheckout,
    claimFreeTest,
    bulkPayMode,
    setBulkPayMode,
    selectedBulkSubIds,
    toggleBulkSubId,
    selectAllBulkSubs,
    promoCodeInput,
    setPromoCodeInput,
    promoApplied,
    promoFeedback,
    setPromoFeedback,
    applyPromoCode,
    activeDiscountPercent,
    autoDiscountPercent,
    discountedPriceForPlan,
    setMsg,
    homeSubId,
    setTab,
  } = ctrl;

  const visibleSubscriptions = getVisibleSubscriptions(data.subscriptions);
  const payTargetSub =
    rawPayTargetSub && !isExpiredTestSubscription(rawPayTargetSub)
      ? rawPayTargetSub
      : (visibleSubscriptions.find((s) => s.id === payTargetId) ?? null);

  function restorePayTargetAfterGift() {
    const subs = visibleSubscriptions;
    if (!subs.length) {
      setPayTargetId(0);
      return;
    }
    const preferred =
      (homeSubId > 0 && subs.some((s) => s.id === homeSubId) ? homeSubId : 0) ||
      (payTargetId > 0 && subs.some((s) => s.id === payTargetId) ? payTargetId : 0) ||
      subs[0]!.id;
    setPayTargetId(preferred);
  }

  const [payPhotoPreview, setPayPhotoPreview] = useState<string | null>(null);

  useEffect(() => {
    if (!payPhoto) {
      setPayPhotoPreview(null);
      return;
    }
    const url = URL.createObjectURL(payPhoto);
    setPayPhotoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [payPhoto]);

  const paymentMethods = data.payment_methods && data.payment_methods.length > 0 ? data.payment_methods : null;
  const deviceLimitOn = data.device_limit?.enabled === true;
  const fallbackPlanDevices = deviceLimitOn
    ? Math.max(1, Math.floor(Number(data.device_limit?.default_slots) || 1))
    : null;
  const planDevicesFor = (p: { device_limit_count?: number } | null | undefined) => {
    if (!deviceLimitOn) return null;
    const n = Math.floor(Number(p?.device_limit_count));
    if (Number.isFinite(n) && n >= 1) return Math.min(50, n);
    return fallbackPlanDevices;
  };

  const subPeriodPricing = calculatePeriodPricing(selectedPlan?.price_rub ?? 0, payDurationMonths);
  const giftEnabled = data.gift_subscription_enabled === true;
  const giftMode = giftEnabled && payIsGift && payProduct === "subscription" && !payIsTest;
  const canBulkPay = payProduct === "subscription" && !giftMode && !payIsTest && visibleSubscriptions.length >= 2;
  const isBulkActive = canBulkPay && bulkPayMode;
  const selectedBulkCount = isBulkActive ? selectedBulkSubIds.length : 1;
  const bulkBaseTotalRub = subPeriodPricing.baseTotalRub * Math.max(1, selectedBulkCount);

  const priceBase =
    payProduct === "combo"
      ? selectedComboOffer?.final_rub ?? 0
      : payProduct === "device_slot"
      ? payTargetSub?.devices?.purchase_price_rub ?? data.device_limit?.purchase_price_rub ?? 0
      : payProduct === "white_lists"
      ? data.whitelist?.price_rub ?? 0
      : payProduct === "topup"
        ? selectedTopUpPlan?.price_rub ?? 0
        : payIsTest
          ? data.test_plan?.price_rub ?? 0
          : isBulkActive
            ? subPeriodPricing.periodFinalRub * Math.max(1, selectedBulkCount)
            : subPeriodPricing.periodFinalRub;
  const comboOriginalPrice = selectedComboOffer?.original_rub ?? 0;
  const comboDiscountPercent = selectedComboOffer?.discount_percent ?? 0;
  const finalPrice =
    payProduct === "combo"
      ? priceBase
      : discountedPriceForPlan(priceBase);
  const giftBonusDays = Math.max(0, Math.floor(Number(data.gift_subscription_buyer_bonus_days) || 0));
  const readyGifts = (data.gift_subscriptions ?? []).filter((g) => g.status === "ready");
  const referralDiscount =
    payProduct === "subscription" && !payIsTest && !giftMode && !data.roulette_purchase_discount
      ? data.referral_purchase_discount ?? null
      : null;
  const showPromo =
    !referralDiscount &&
    !payIsTest &&
    !giftMode &&
    payProduct !== "white_lists" &&
    payProduct !== "device_slot" &&
    payProduct !== "combo";
  const giftHeroMeta = selectedPlan
    ? (() => {
        const gb = selectedPlan.total_gb > 0 ? selectedPlan.total_gb * payDurationMonths : 0;
        const gbLabel = gb > 0 ? `${gb} ${t("ГБ")}` : t("безлимит");
        const devices = planDevicesFor(selectedPlan);
        return `${giftPeriodLabel(payDurationMonths)} · ${gbLabel}${devices ? ` · ${devices} ${t("устр.")}` : ""} · ${t("подарок")}`;
      })()
    : t("Выберите тариф ниже");
  const testIsFree = payIsTest && data.test_plan?.is_free === true;
  const topupTargetUnlimited =
    payProduct === "topup" &&
    Boolean(payTargetSub && (payTargetSub.total_gb <= 0 || payTargetSub.stats.unlimited_traffic));
  const promoPlanIds = promoApplied?.apply_plan_ids ?? [];
  const visiblePlans =
    payProduct === "subscription" && promoPlanIds.length > 0
      ? data.plans.filter((p) => promoPlanIds.includes(p.id))
      : data.plans;
  const rubDiscountLabel =
    promoApplied?.type === "rub" && promoApplied.discount_rub > 0 ? promoApplied.discount_rub : undefined;
  const hasLimitedSubs = visibleSubscriptions.some((s) => s.total_gb > 0 && !s.stats.unlimited_traffic);
  const limitedSubs = visibleSubscriptions.filter((s) => s.devices?.enabled);
  const wlTargetBlocked = payProduct === "white_lists" && !payTargetSub?.whitelist?.can_buy;

  const { starsCfg, starsGlobalPct, starsBaseRaw, starsEstimate } = estimatePayTabStarsPricing({
    data,
    payProduct,
    payIsTest,
    payDurationMonths,
    selectedPlan,
    selectedTopUpPlan,
    selectedComboOffer,
    payTargetSub,
    promoApplied,
    isBulkActive,
    selectedBulkCount,
    periodFinalRub: subPeriodPricing.periodFinalRub,
    priceBase,
  });

  const triggerHaptic = (style: "light" | "medium" | "heavy" = "light") => {
    try {
      (window as unknown as { Telegram?: { WebApp?: { HapticFeedback?: { impactOccurred: (s: string) => void } } } })
        ?.Telegram?.WebApp?.HapticFeedback?.impactOccurred?.(style);
    } catch {
      // silent
    }
  };

  const PAY_METHOD_TAB_STORAGE_KEY = "mn_pay_method_tab";
  const [payMethodTab, setPayMethodTabState] = useState<"stars" | "ruble">(() => {
    try {
      const saved = window.localStorage.getItem(PAY_METHOD_TAB_STORAGE_KEY);
      if (saved === "ruble") return "ruble";
      if (saved === "stars" && starsCfg) return "stars";
    } catch {
      /* ignore */
    }
    return starsCfg ? "stars" : "ruble";
  });

  const setPayMethodTab = (next: "stars" | "ruble") => {
    setPayMethodTabState(next);
    try {
      window.localStorage.setItem(PAY_METHOD_TAB_STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  };

  useEffect(() => {
    if (!starsCfg) {
      setPayMethodTabState("ruble");
    } else {
      try {
        const saved = window.localStorage.getItem(PAY_METHOD_TAB_STORAGE_KEY);
        if (saved === "ruble" || saved === "stars") {
          setPayMethodTabState(saved);
          return;
        }
      } catch {
        /* ignore */
      }
      setPayMethodTabState("stars");
    }
  }, [starsCfg?.enabled]);

  const segValue = payProduct === "topup" ? "topup" : payProduct === "white_lists" ? "white_lists" : "subscription";
  const segOptions: SegOption[] = [
    { id: "subscription", label: t("Подписка") },
    { id: "topup", label: t("ГБ"), disabled: !hasLimitedSubs },
  ];
  if (data.whitelist?.visible) {
    segOptions.push({ id: "white_lists", label: t("Белые списки"), disabled: visibleSubscriptions.length === 0 });
  }

  const wlOwned =
    payProduct === "white_lists" &&
    (payTargetSub?.whitelist?.status === "active" ||
      (payTargetSub?.whitelist?.can_buy === false && Boolean(payTargetSub?.whitelist?.active_until)));
  const wlUntil = formatUntil(payTargetSub?.whitelist?.active_until ?? data.whitelist?.active_until);
  const wlDays = payTargetSub?.whitelist?.remaining_days ?? data.whitelist?.remaining_days;
  const plansTitle =
    payProduct === "device_slot"
      ? t("Докупка места")
      : payProduct === "combo"
        ? t("Комбо-пакет")
        : payProduct === "topup"
          ? t("Докупка ГБ")
          : payProduct === "white_lists"
            ? t("Белые списки")
            : t("Тарифы");
  const payOrder = ["subscription", "topup", "white_lists", "combo", "device_slot"];
  const payDirRef = useRef({ product: payProduct, dir: 1 as 1 | -1 });
  if (payDirRef.current.product !== payProduct) {
    const prev = payOrder.indexOf(payDirRef.current.product);
    const next = payOrder.indexOf(payProduct);
    payDirRef.current = { product: payProduct, dir: next >= prev ? 1 : -1 };
  }

  const deviceBuyDev = payTargetSub?.devices;
  const deviceBuyUsed = deviceBuyDev?.used ?? 0;
  const deviceBuyLimit = deviceBuyDev?.limit ?? 0;

  return (
    <>
      {giftEnabled && payProduct === "subscription" ? (
        <Card className={`mn-gift-mode${giftMode ? " mn-gift-mode--on" : ""}`}>
          <div className="mn-gift-mode__toggle" role="tablist" aria-label={t("Кому подписка")}>
            <button
              type="button"
              role="tab"
              aria-selected={!giftMode}
              className={`mn-gift-mode__btn${!giftMode ? " is-active" : ""}`}
              onClick={() => {
                setPayIsGift(false);
                setReadyGiftShare(null);
                restorePayTargetAfterGift();
              }}
            >
              {t("Себе")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={giftMode}
              className={`mn-gift-mode__btn${giftMode ? " is-active" : ""}`}
              onClick={() => {
                setPayIsGift(true);
                setPayIsTest(false);
              }}
            >
              <span className="mn-gift-mode__btn-ico" aria-hidden>
                <GiftBoxIcon className="mn-gift-mode__mini-icon" />
              </span>
              {t("Подарок")}
            </button>
          </div>
          {giftMode ? (
            <div className="mn-gift-hero" key={`gift-hero-${payPlanId}-${payDurationMonths}-${finalPrice}`}>
              <div className="mn-gift-hero__glow" aria-hidden />
              <div className="mn-gift-hero__row">
                <div className="mn-gift-hero__art" aria-hidden>
                  <GiftBoxIcon />
                </div>
                <div className="mn-gift-hero__copy">
                  <span className="mn-gift-hero__eyebrow">{t("Подарок другу")}</span>
                  <strong className="mn-gift-hero__price">{finalPrice} ₽</strong>
                  <p className="mn-gift-hero__meta">{giftHeroMeta}</p>
                </div>
              </div>
              {giftBonusDays > 0 ? (
                <div className="mn-gift-bonus" role="note">
                  <span className="mn-gift-bonus__badge">
                    +{giftBonusDays}{" "}
                    {pluralForm(lang, giftBonusDays, {
                      ru: ["день", "дня", "дней"],
                      en: ["day", "days"],
                      de: ["Tag", "Tage"],
                    })}{" "}
                    {t("вам")}
                  </span>
                  <p className="mn-gift-bonus__text">
                    {t("Дарите подписку другу — а мы подарим")}{" "}
                    <strong>
                      {giftBonusDays}{" "}
                      {pluralForm(lang, giftBonusDays, {
                        ru: ["день", "дня", "дней"],
                        en: ["day", "days"],
                        de: ["Tag", "Tage"],
                      })}
                    </strong>{" "}
                    {t("к вашей подписке, как только друг активирует ссылку в Telegram.")}
                  </p>
                </div>
              ) : null}
              <p className="mn-gift-hero__hint">
                {t("Оплатите как обычную подписку — ссылка для друга придёт в чат бота и останется здесь, пока друг её не активирует.")}
              </p>
            </div>
          ) : null}
        </Card>
      ) : null}

      {(readyGiftShare || readyGifts.length > 0) && giftEnabled ? (
        <Card className="mn-gift-ready">
          <div className="mn-gift-ready__head">
            <h3 className="mn-card-title">{t("Готовые подарки")}</h3>
            <p className="mn-muted">
              {t("Ссылка продублирована в чат бота. Исчезнет из WebApp после активации другом")}
              {giftBonusDays > 0 ? ` — ${t("тогда вам начислят +{days} дн.", { days: giftBonusDays })}` : ""}.
            </p>
          </div>
          <div className="mn-gift-ready__list">
            {(readyGiftShare ? [readyGiftShare, ...readyGifts.filter((g) => g.id !== readyGiftShare.id)] : readyGifts).map(
              (g) => (
                <div
                  key={g.id}
                  className={`mn-gift-ready__card${readyGiftShare?.id === g.id ? " is-fresh" : ""}`}
                >
                  <div className="mn-gift-ready__card-top">
                    <GiftBoxIcon className="mn-gift-ready__ico" />
                    <div>
                      <strong>{g.plan_title}</strong>
                      <p>
                        {giftPeriodLabel(g.duration_months)}
                        {g.total_gb > 0 ? ` · ${g.total_gb} ${t("ГБ")}` : ` · ${t("безлимит")}`}
                      </p>
                    </div>
                  </div>
                  <code className="mn-gift-ready__link">{g.claim_link || `gift_${g.token}`}</code>
                  <div className="mn-gift-ready__actions">
                    <PrimaryButton
                      onClick={() => {
                        shareGiftLink(g, data.brand_name || data.referral?.brand_name);
                        setMsg(t("Откройте чат друга и отправьте подарок"));
                      }}
                    >
                      {t("Отправить в Telegram")}
                    </PrimaryButton>
                    <SecondaryButton
                      onClick={async () => {
                        const link = g.claim_link || `gift_${g.token}`;
                        try {
                          await navigator.clipboard.writeText(link);
                          setMsg(t("Ссылка скопирована"));
                        } catch {
                          setMsg(t("Не удалось скопировать ссылку"));
                        }
                      }}
                    >
                      {t("Копировать")}
                    </SecondaryButton>
                  </div>
                </div>
              ),
            )}
          </div>
        </Card>
      ) : null}

      {payProduct === "device_slot" ? (
        <div className="mn-device-buy">
          <div className="mn-device-buy__nav">
            <button
              type="button"
              className="mn-inner-screen__back"
              onClick={() => {
                switchPayProduct("subscription");
                setTab("devices");
              }}
            >
              {t("← Устройства")}
            </button>
            <button
              type="button"
              className="mn-device-buy__sub-back"
              onClick={() => switchPayProduct("subscription")}
            >
              {t("← К тарифам подписки")}
            </button>
          </div>
          <h2 className="mn-section-title mn-pay-heading">{t("Докупка устройства")}</h2>
          <HeroCard
            caption={t("ваш лимит устройств")}
            title={
              deviceBuyDev?.enabled ? (
                <>
                  {deviceBuyUsed}/{deviceBuyLimit}
                  <span className="mn-device-buy__arrow">→</span>
                  {deviceBuyUsed}/{deviceBuyLimit + 1}
                </>
              ) : (
                "—"
              )
            }
            badges={[`${priceBase} ₽`, t("постоянно")]}
          />
          <p className="mn-device-buy__hint">
            {t("Добавите одно постоянное место к лимиту подписки. После проверки оплаты место появится сразу.")}
          </p>
        </div>
      ) : (
        <>
          <h2 className="mn-section-title mn-pay-heading">{t("Выберите подписку")}</h2>
          <Card className="mn-pay-switch">
            <h3 className="mn-card-title">{t("Что оплачиваете")}</h3>
            <PaySegment
              options={segOptions}
              value={segValue}
              onChange={(id) => switchPayProduct(id as "subscription" | "topup" | "white_lists")}
            />
            {payProduct === "combo" && selectedComboOffer ? (
              <p className="mn-muted" style={{ marginTop: "0.55rem", marginBottom: 0 }}>
                {t("Выбрано комбо: {title}. Нажмите «Тариф», чтобы вернуться к обычным тарифам.", { title: selectedComboOffer.title })}
              </p>
            ) : null}
          </Card>
        </>
      )}

      <div key={payProduct} className="mn-pay-pane" data-dir={payDirRef.current.dir}>
      <div className="mn-pay-pane__col mn-pay-pane__col--main">
      {payProduct === "device_slot" && limitedSubs.length > 0 ? (
        <Card className="mn-pay-target">
          <h3 className="mn-card-title">{t("Подписка")}</h3>
          <p className="mn-muted mn-pay-target__subtext">{t("Выберите подписку, для которой докупить место.")}</p>
          {limitedSubs.length > 1 ? (
            <div className="mn-sub-picker-grid" role="radiogroup" aria-label={t("Выбор подписки для устройств")}>
              {limitedSubs.map((s) => {
                const isSelected = payTargetId === s.id;
                return (
                  <button
                    key={s.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    className={`mn-sub-picker-card${isSelected ? " is-selected" : ""}`}
                    onClick={() => setPayTargetId(s.id)}
                  >
                    <div className="mn-sub-picker-card__head">
                      <span className="mn-sub-picker-card__icon" aria-hidden>
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <rect x="5" y="2" width="14" height="20" rx="2" ry="2" />
                          <line x1="12" y1="18" x2="12.01" y2="18" />
                        </svg>
                      </span>
                      <span className="mn-sub-picker-card__title">{subscriptionLabel(s)}</span>
                      <span className={`mn-sub-picker-card__radio${isSelected ? " is-checked" : ""}`} aria-hidden>
                        {isSelected && <span className="mn-sub-picker-card__radio-dot" />}
                      </span>
                    </div>
                    <div className="mn-sub-picker-card__meta">
                      <span className="mn-sub-picker-card__badge is-active">
                        {s.devices ? t("Устройств: {used}/{limit}", { used: s.devices.used, limit: s.devices.limit }) : t("активна")}
                      </span>
                      {s.allowed ? (
                        <span className="mn-sub-picker-card__traffic">
                          {s.stats.unlimited_traffic ? t("безлимит") : `${s.total_gb} ${t("ГБ")}`}
                        </span>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="mn-single-sub-chip">
              <span className="mn-single-sub-chip__icon" aria-hidden>📱</span>
              <span className="mn-single-sub-chip__name">{subscriptionLabel(limitedSubs[0]!)}</span>
              <span className="mn-single-sub-chip__status is-active">
                {limitedSubs[0]!.devices ? `${limitedSubs[0]!.devices.used}/${limitedSubs[0]!.devices.limit} ${t("устр.")}` : t("активна")}
              </span>
            </div>
          )}
        </Card>
      ) : payProduct === "device_slot" && limitedSubs.length === 0 ? (
        <Card className="mn-pay-target">
          <p className="mn-muted">{t("Нет подписок с ограничением по устройствам.")}</p>
        </Card>
      ) : null}

      {payProduct === "subscription" && !giftMode && visibleSubscriptions.length > 0 ? (
        <Card className="mn-pay-target">
          <div className="mn-pay-target__header">
            <div>
              <h3 className="mn-card-title">
                {isBulkActive ? t("Пакетное продление") : t("Подписка")}
              </h3>
              <p className="mn-muted mn-pay-target__subtext">
                {isBulkActive
                  ? t("Выберите подписки для одновременного продления")
                  : payTargetId === 0
                    ? t("Оформление новой подписки")
                    : visibleSubscriptions.length > 1
                      ? t("Выберите подписку для продления")
                      : t("Продление подписки")}
              </p>
            </div>
            {!isBulkActive ? (
              <button
                type="button"
                className={`mn-add-sub-btn${payTargetId === 0 ? " is-active" : ""}`}
                onClick={() => {
                  if (payTargetId === 0) {
                    setPayTargetId(visibleSubscriptions[0]?.id ?? 0);
                  } else {
                    setConfirmNewSubModalOpen(true);
                  }
                }}
                title={payTargetId === 0 ? t("Отменить оформление новой подписки") : t("Оформить дополнительную подписку")}
                aria-label={payTargetId === 0 ? t("Отменить оформление новой подписки") : t("Оформить дополнительную подписку")}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="12" y1="5" x2="12" y2="19" />
                  <line x1="5" y1="12" x2="19" y2="12" />
                </svg>
              </button>
            ) : null}
          </div>

          {canBulkPay ? (
            <div className="mn-bulk-mode-toggle" role="tablist" aria-label={t("Режим оплаты")}>
              <button
                type="button"
                role="tab"
                aria-selected={bulkPayMode}
                className={`mn-bulk-mode-btn${bulkPayMode ? " is-active" : ""}`}
                onClick={() => {
                  triggerHaptic("light");
                  setBulkPayMode(true);
                }}
              >
                <span className="mn-bulk-mode-btn__icon" aria-hidden>💳</span>
                {t("Все подписки ({count})", { count: visibleSubscriptions.length })}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={!bulkPayMode}
                className={`mn-bulk-mode-btn${!bulkPayMode ? " is-active" : ""}`}
                onClick={() => {
                  triggerHaptic("light");
                  setBulkPayMode(false);
                }}
              >
                <span className="mn-bulk-mode-btn__icon" aria-hidden>👤</span>
                {t("По одной")}
              </button>
            </div>
          ) : null}

          {isBulkActive ? (
            <div className="mn-bulk-subs-container">
              <div className="mn-bulk-subs-header">
                <span className="mn-bulk-subs-counter">
                  {t("Выбрано:")} <strong>{selectedBulkSubIds.length}</strong> {t("из")} {visibleSubscriptions.length}
                </span>
                <button
                  type="button"
                  className="mn-bulk-subs-select-all"
                  onClick={() => {
                    triggerHaptic("light");
                    selectAllBulkSubs();
                  }}
                >
                  {selectedBulkSubIds.length === visibleSubscriptions.length ? t("Снять все") : t("Выбрать все")}
                </button>
              </div>

              <div className="mn-bulk-subs-list" role="group" aria-label={t("Список подписок для продления")}>
                {visibleSubscriptions.map((s) => {
                  const isChecked = selectedBulkSubIds.includes(s.id);
                  const statusText = s.allowed
                    ? s.stats.unlimited_time
                      ? t("без срока")
                      : s.stats.expiry_label
                        ? t("до {date}", { date: s.stats.expiry_label })
                        : t("активна")
                    : t("истекла");
                  return (
                    <button
                      key={s.id}
                      type="button"
                      role="checkbox"
                      aria-checked={isChecked}
                      className={`mn-bulk-sub-item${isChecked ? " is-selected" : ""}`}
                      onClick={() => {
                        triggerHaptic("light");
                        toggleBulkSubId(s.id);
                      }}
                    >
                      <div className={`mn-bulk-checkbox${isChecked ? " is-checked" : ""}`} aria-hidden>
                        {isChecked && (
                          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                            <polyline points="20 6 9 17 4 12" />
                          </svg>
                        )}
                      </div>
                      <div className="mn-bulk-sub-item__info">
                        <div className="mn-bulk-sub-item__head">
                          <span className="mn-bulk-sub-item__title">{subscriptionLabel(s)}</span>
                          <span className={`mn-sub-picker-card__badge${s.allowed ? " is-active" : " is-expired"}`}>
                            {statusText}
                          </span>
                        </div>
                        <div className="mn-bulk-sub-item__meta">
                          {s.total_gb > 0 ? (
                            <span className="mn-bulk-sub-item__traffic">
                              {s.stats.unlimited_traffic ? t("безлимит") : `${s.total_gb} ${t("ГБ")}`}
                            </span>
                          ) : null}
                          {s.devices?.enabled ? (
                            <span className="mn-bulk-sub-item__devices">· {s.devices.limit} {t("устр.")}</span>
                          ) : null}
                          {selectedPlan ? (
                            <span className="mn-bulk-sub-item__price">
                              +{subPeriodPricing.periodFinalRub} ₽
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedBulkSubIds.length === 0 ? (
                <div className="mn-bulk-empty-alert">
                  <span aria-hidden>⚠️</span> {t("Выберите хотя бы одну подписку для продления")}
                </div>
              ) : (
                <div className="mn-bulk-breakdown">
                  <div className="mn-bulk-breakdown__row">
                    <span className="mn-bulk-breakdown__label">{t("Выбрано подписок:")}</span>
                    <span className="mn-bulk-breakdown__value">{t("{count} шт.", { count: selectedBulkSubIds.length })}</span>
                  </div>
                  <div className="mn-bulk-breakdown__row">
                    <span className="mn-bulk-breakdown__label">{t("Период для всех:")}</span>
                    <span className="mn-bulk-breakdown__value">
                      {payDurationMonths === 1
                        ? t("1 месяц")
                        : payDurationMonths === 3
                          ? t("3 месяца")
                          : payDurationMonths === 6
                            ? t("6 месяцев (-10%)")
                            : t("12 месяцев (-25%)")}
                    </span>
                  </div>
                  {subPeriodPricing.hasDiscount ? (
                    <div className="mn-bulk-breakdown__row mn-bulk-breakdown__row--discount">
                      <span className="mn-bulk-breakdown__label">{t("Скидка за период:")}</span>
                      <span className="mn-bulk-breakdown__value">
                        −{subPeriodPricing.periodDiscountPercent}% ({bulkBaseTotalRub - (subPeriodPricing.periodFinalRub * selectedBulkSubIds.length)} ₽)
                      </span>
                    </div>
                  ) : null}
                  <div className="mn-bulk-breakdown__row mn-bulk-breakdown__row--total">
                    <span className="mn-bulk-breakdown__label">{t("Итого к оплате:")}</span>
                    <span className="mn-bulk-breakdown__value">
                      <strong>{finalPrice} ₽</strong>
                      {starsEstimate > 0 ? ` · ${starsEstimate} ⭐` : ""}
                    </span>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <>
              {payTargetId === 0 ? (
                <div className="mn-new-sub-unified-card">
                  <div className="mn-new-sub-unified-card__top">
                    <div className="mn-new-sub-unified-card__main">
                      <div className="mn-new-sub-unified-card__title-row">
                        <span className="mn-new-sub-unified-card__spark" aria-hidden>✨</span>
                        <strong className="mn-new-sub-unified-card__title">{t("Оформление новой подписки")}</strong>
                      </div>
                      <p className="mn-new-sub-unified-card__desc">
                        {t("Будет создана отдельная независимая подписка со своими ключами, лимитом устройств и трафиком.")}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="mn-new-sub-unified-card__close"
                      onClick={() => setPayTargetId(visibleSubscriptions[0]?.id ?? 0)}
                      title={t("Отменить и вернуться к существующей")}
                      aria-label={t("Отменить")}
                    >
                      ×
                    </button>
                  </div>

                  <div className="mn-new-sub-unified-card__bottom">
                    <span className="mn-new-sub-unified-card__tag">
                      {t("Отдельная подписка и ключи")}
                    </span>
                    <button
                      type="button"
                      className="mn-new-sub-unified-card__return"
                      onClick={() => setPayTargetId(visibleSubscriptions[0]?.id ?? 0)}
                    >
                      {t("Вернуться к существующей ({name})", { name: subscriptionLabel(visibleSubscriptions[0]!) })}
                    </button>
                  </div>
                </div>
              ) : null}

              {visibleSubscriptions.length > 1 ? (
                <div className="mn-sub-picker-grid" role="radiogroup" aria-label={t("Выбор подписки для продления")}>
                  {visibleSubscriptions.map((s) => {
                    const isSelected = payTargetId === s.id;
                    const statusText = s.allowed
                      ? s.stats.unlimited_time
                        ? t("без срока")
                        : s.stats.expiry_label
                          ? t("до {date}", { date: s.stats.expiry_label })
                          : t("активна")
                      : t("истекла");
                    return (
                      <button
                        key={s.id}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        className={`mn-sub-picker-card${isSelected ? " is-selected" : ""}`}
                        onClick={() => setPayTargetId(s.id)}
                      >
                        <div className="mn-sub-picker-card__head">
                          <span className="mn-sub-picker-card__icon" aria-hidden>
                            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                            </svg>
                          </span>
                          <span className="mn-sub-picker-card__title">{subscriptionLabel(s)}</span>
                          <span className={`mn-sub-picker-card__radio${isSelected ? " is-checked" : ""}`} aria-hidden>
                            {isSelected && <span className="mn-sub-picker-card__radio-dot" />}
                          </span>
                        </div>
                        <div className="mn-sub-picker-card__meta">
                          <span className={`mn-sub-picker-card__badge${s.allowed ? " is-active" : " is-expired"}`}>
                            {statusText}
                          </span>
                          {s.total_gb > 0 ? (
                            <span className="mn-sub-picker-card__traffic">
                              {s.stats.unlimited_traffic ? t("безлимит") : `${s.total_gb} ${t("ГБ")}`}
                            </span>
                          ) : null}
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="mn-single-sub-chip">
                  <span className="mn-single-sub-chip__icon" aria-hidden>🔑</span>
                  <span className="mn-single-sub-chip__name">{subscriptionLabel(visibleSubscriptions[0]!)}</span>
                  <span className={`mn-single-sub-chip__status${visibleSubscriptions[0]!.allowed ? " is-active" : " is-expired"}`}>
                    {visibleSubscriptions[0]!.allowed
                      ? visibleSubscriptions[0]!.stats.unlimited_time
                        ? t("без срока")
                        : visibleSubscriptions[0]!.stats.expiry_label
                          ? t("активна до {date}", { date: visibleSubscriptions[0]!.stats.expiry_label })
                          : t("активна")
                      : t("истекла")}
                  </span>
                </div>
              )}
            </>
          )}
        </Card>
      ) : null}

      {payProduct === "topup" && visibleSubscriptions.length > 0 ? (
        <Card className="mn-pay-target">
          <h3 className="mn-card-title">{t("Подписка для докупки ГБ")}</h3>
          <p className="mn-muted mn-pay-target__subtext">{t("Выберите подписку, к которой добавить трафик.")}</p>
          {visibleSubscriptions.length > 1 ? (
            <div className="mn-sub-picker-grid" role="radiogroup" aria-label={t("Выбор подписки для докупки ГБ")}>
              {visibleSubscriptions.map((s) => {
                const unlimited = s.total_gb <= 0 || s.stats.unlimited_traffic;
                const isSelected = payTargetId === s.id;
                const remainingGb = s.stats.remaining_gb != null ? `${s.stats.remaining_gb} ${t("ГБ")}` : `${s.total_gb} ${t("ГБ")}`;
                return (
                  <button
                    key={s.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    disabled={unlimited}
                    className={`mn-sub-picker-card${isSelected ? " is-selected" : ""}${unlimited ? " is-disabled" : ""}`}
                    onClick={() => !unlimited && setPayTargetId(s.id)}
                  >
                    <div className="mn-sub-picker-card__head">
                      <span className="mn-sub-picker-card__icon" aria-hidden>
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
                        </svg>
                      </span>
                      <span className="mn-sub-picker-card__title">{subscriptionLabel(s)}</span>
                      <span className={`mn-sub-picker-card__radio${isSelected ? " is-checked" : ""}`} aria-hidden>
                        {isSelected && <span className="mn-sub-picker-card__radio-dot" />}
                      </span>
                    </div>
                    <div className="mn-sub-picker-card__meta">
                      <span className={`mn-sub-picker-card__badge${unlimited ? "" : " is-active"}`}>
                        {unlimited ? t("Безлимит ГБ") : t("Осталось {gb}", { gb: remainingGb })}
                      </span>
                      {!unlimited && (
                        <span className="mn-sub-picker-card__traffic">
                          {t("из {gb} ГБ", { gb: s.total_gb })}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            (() => {
              const s0 = visibleSubscriptions[0]!;
              const unlimited = s0.total_gb <= 0 || s0.stats.unlimited_traffic;
              const remainingGb = s0.stats.remaining_gb != null ? `${s0.stats.remaining_gb} ${t("ГБ")}` : `${s0.total_gb} ${t("ГБ")}`;
              return (
                <div className="mn-single-sub-chip">
                  <span className="mn-single-sub-chip__icon" aria-hidden>📊</span>
                  <span className="mn-single-sub-chip__name">{subscriptionLabel(s0)}</span>
                  <span className={`mn-single-sub-chip__status${unlimited ? "" : " is-active"}`}>
                    {unlimited ? t("Безлимитный трафик") : t("Осталось {rem} из {total} ГБ", { rem: remainingGb, total: s0.total_gb })}
                  </span>
                </div>
              );
            })()
          )}
        </Card>
      ) : null}

      {payProduct === "white_lists" && visibleSubscriptions.length > 0 ? (
        <Card className="mn-pay-target">
          <h3 className="mn-card-title">{t("Подписка для белых списков")}</h3>
          <p className="mn-muted mn-pay-target__subtext">{t("Выберите подписку, к которой подключить белые списки.")}</p>
          {visibleSubscriptions.length > 1 ? (
            <div className="mn-sub-picker-grid" role="radiogroup" aria-label={t("Выбор подписки для белых списков")}>
              {visibleSubscriptions.map((s) => {
                const wl = s.whitelist;
                const wlConnected = wl?.status === "active";
                const isSelected = payTargetId === s.id;
                return (
                  <button
                    key={`wl-${s.id}`}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    className={`mn-sub-picker-card${isSelected ? " is-selected" : ""}`}
                    onClick={() => setPayTargetId(s.id)}
                  >
                    <div className="mn-sub-picker-card__head">
                      <span className="mn-sub-picker-card__icon" aria-hidden>
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                        </svg>
                      </span>
                      <span className="mn-sub-picker-card__title">{subscriptionLabel(s)}</span>
                      <span className={`mn-sub-picker-card__radio${isSelected ? " is-checked" : ""}`} aria-hidden>
                        {isSelected && <span className="mn-sub-picker-card__radio-dot" />}
                      </span>
                    </div>
                    <div className="mn-sub-picker-card__meta">
                      <span className={`mn-sub-picker-card__badge${wlConnected ? " is-active" : ""}`}>
                        {wlConnected ? t("БС подключены") : s.allowed ? t("БС не активны") : t("истекла")}
                      </span>
                      {s.allowed ? (
                        <span className="mn-sub-picker-card__traffic">
                          {s.stats.unlimited_time ? t("без срока") : s.stats.expiry_label ? t("до {date}", { date: s.stats.expiry_label }) : t("активна")}
                        </span>
                      ) : null}
                    </div>
                  </button>
                );
              })}
            </div>
          ) : (
            (() => {
              const s0 = visibleSubscriptions[0]!;
              const wlConnected = s0.whitelist?.status === "active";
              return (
                <div className="mn-single-sub-chip">
                  <span className="mn-single-sub-chip__icon" aria-hidden>🛡️</span>
                  <span className="mn-single-sub-chip__name">{subscriptionLabel(s0)}</span>
                  <span className={`mn-single-sub-chip__status${wlConnected ? " is-active" : ""}`}>
                    {wlConnected ? t("БС уже подключены") : t("Готова к подключению")}
                  </span>
                </div>
              );
            })()
          )}
          {wlOwned ? (
            <div className="mn-wl-owned" style={{ marginTop: "0.75rem" }}>
              <strong>{t("Уже подключено")}</strong>
              <p>{wlUntil ? t("Действует до {date}", { date: wlUntil }) : t("Белые списки активны")}</p>
              {typeof wlDays === "number" && wlDays >= 0 ? <span>{t("ещё {days} дн.", { days: wlDays })}</span> : null}
            </div>
          ) : wlTargetBlocked && payTargetSub?.whitelist?.block_reason ? (
            <p className="mn-muted" style={{ marginTop: "0.5rem" }}>
              {payTargetSub.whitelist.block_reason}
            </p>
          ) : null}
        </Card>
      ) : null}

      {payProduct === "combo" && visibleSubscriptions.length > 0 ? (
        <Card className="mn-pay-target">
          <h3 className="mn-card-title">{t("Подписка для комбо")}</h3>
          {selectedComboOffer?.for_subscription_hint ? (
            <p className="mn-combo-card__hint" style={{ marginBottom: "0.75rem" }}>
              {selectedComboOffer.for_subscription_hint}
            </p>
          ) : (
            <p className="mn-muted mn-pay-target__subtext">{t("Выберите существующую подписку или оформите новую под комбо.")}</p>
          )}

          <div className="mn-sub-picker-grid" role="radiogroup" aria-label={t("Выбор подписки для комбо")}>
            <button
              type="button"
              role="radio"
              aria-checked={payTargetId === 0}
              className={`mn-sub-picker-card mn-sub-picker-card--new-combo${payTargetId === 0 ? " is-selected" : ""}`}
              onClick={() => setPayTargetId(0)}
            >
              <div className="mn-sub-picker-card__head">
                <span className="mn-sub-picker-card__icon" aria-hidden>✨</span>
                <span className="mn-sub-picker-card__title">{t("Оформить новую")}</span>
                <span className={`mn-sub-picker-card__radio${payTargetId === 0 ? " is-checked" : ""}`} aria-hidden>
                  {payTargetId === 0 && <span className="mn-sub-picker-card__radio-dot" />}
                </span>
              </div>
              <div className="mn-sub-picker-card__meta">
                <span className="mn-sub-picker-card__badge is-active">{t("Новая подписка")}</span>
                <span className="mn-sub-picker-card__traffic">{t("отдельный профиль")}</span>
              </div>
            </button>

            {visibleSubscriptions.map((s) => {
              const comboIds = selectedComboOffer?.eligible_subscription_ids;
              const allowed = !comboIds || comboIds.length === 0 || comboIds.includes(s.id);
              const isSelected = payTargetId === s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  disabled={!allowed}
                  className={`mn-sub-picker-card${isSelected ? " is-selected" : ""}${!allowed ? " is-disabled" : ""}`}
                  onClick={() => allowed && setPayTargetId(s.id)}
                >
                  <div className="mn-sub-picker-card__head">
                    <span className="mn-sub-picker-card__icon" aria-hidden>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                      </svg>
                    </span>
                    <span className="mn-sub-picker-card__title">{subscriptionLabel(s)}</span>
                    <span className={`mn-sub-picker-card__radio${isSelected ? " is-checked" : ""}`} aria-hidden>
                      {isSelected && <span className="mn-sub-picker-card__radio-dot" />}
                    </span>
                  </div>
                  <div className="mn-sub-picker-card__meta">
                    <span className={`mn-sub-picker-card__badge${!allowed ? "" : " is-active"}`}>
                      {!allowed ? t("Недоступно для комбо") : s.allowed ? t("активна") : t("истекла")}
                    </span>
                    {allowed && (
                      <span className="mn-sub-picker-card__traffic">
                        {s.stats.unlimited_traffic ? t("безлимит") : `${s.total_gb} ${t("ГБ")}`}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </Card>
      ) : null}

      {payProduct === "white_lists" && wlOwned ? null : (
        <PayTabPlanGrid
          data={data}
          plansTitle={plansTitle}
          payProduct={payProduct}
          switchPayProduct={switchPayProduct}
          payIsTest={payIsTest}
          setPayIsTest={setPayIsTest}
          payDurationMonths={payDurationMonths}
          setPayDurationMonths={setPayDurationMonths}
          payPlanId={payPlanId}
          setPayPlanId={setPayPlanId}
          deviceBuyDev={deviceBuyDev}
          deviceBuyLimit={deviceBuyLimit}
          priceBase={priceBase}
          selectedComboOffer={selectedComboOffer}
          wlOwned={wlOwned}
          activeDiscountPercent={activeDiscountPercent}
          autoDiscountPercent={autoDiscountPercent}
          discountedPriceForPlan={discountedPriceForPlan}
          rubDiscountLabel={rubDiscountLabel}
          testPlanAvailable={testPlanAvailable}
          visibleSubscriptionsCount={visibleSubscriptions.length}
          visiblePlans={visiblePlans}
          promoApplied={promoApplied}
          planDevicesFor={planDevicesFor}
        />
      )}
      </div>

      <div className="mn-pay-pane__col mn-pay-pane__col--aside">
      {referralDiscount ? (
        <ReferralDiscountCard
          percent={referralDiscount.discount_percent}
          inviterName={referralDiscount.inviter_name}
        />
      ) : null}

      {showPromo ? (
        <PayTabPromoCard
          promoCodeInput={promoCodeInput}
          setPromoCodeInput={setPromoCodeInput}
          promoApplied={promoApplied}
          promoFeedback={promoFeedback}
          setPromoFeedback={setPromoFeedback}
          applyPromoCode={applyPromoCode}
          busyPay={busyPay}
          autoDiscountPercent={autoDiscountPercent}
          finalPrice={finalPrice}
        />
      ) : null}

      <PayTabCheckoutCard
        previewMode={ctrl.previewMode === true}
        busyPay={busyPay}
        testIsFree={testIsFree}
        salesDisabledForNew={salesDisabledForNew}
        visibleSubscriptionsCount={visibleSubscriptions.length}
        starsCfg={starsCfg}
        payMethodTab={payMethodTab}
        setPayMethodTab={setPayMethodTab}
        starsGlobalPct={starsGlobalPct}
        starsEstimate={starsEstimate}
        starsBaseRaw={starsBaseRaw}
        finalPrice={finalPrice}
        priceBase={priceBase}
        payProduct={payProduct}
        payIsTest={payIsTest}
        payDurationMonths={payDurationMonths}
        payPlanId={payPlanId}
        payTargetId={payTargetId}
        isBulkActive={isBulkActive}
        selectedBulkSubIdsCount={selectedBulkSubIds.length}
        bulkBaseTotalRub={bulkBaseTotalRub}
        subPeriodPricing={subPeriodPricing}
        comboDiscountPercent={comboDiscountPercent}
        comboOriginalPrice={comboOriginalPrice}
        selectedComboOffer={selectedComboOffer ?? null}
        selectedTopUpPlanTitle={selectedTopUpPlan?.title}
        limitedSubsCount={limitedSubs.length}
        topupTargetUnlimited={topupTargetUnlimited}
        wlTargetBlocked={wlTargetBlocked}
        rubDiscountLabel={rubDiscountLabel}
        activeDiscountPercent={activeDiscountPercent}
        giftMode={giftMode}
        paymentMethods={paymentMethods ?? null}
        paymentUrl={data.payment_url}
        receiptAutoCheckEnabled={data.receipt_auto_check_enabled === true}
        pdfAutoCheckEnabled={data.pdf_auto_check_enabled === true}
        screenshotAutoCheckEnabled={data.screenshot_auto_check_enabled ?? data.receipt_auto_check_enabled === true}
        payPhoto={payPhoto}
        payPhotoPreview={payPhotoPreview}
        setPayPhoto={setPayPhoto}
        triggerHaptic={triggerHaptic}
        onClaimFreeTest={() => void claimFreeTest()}
        onSubmitStarsCheckout={() => void submitStarsCheckout()}
        onSubmitPaymentProof={() => void submitPaymentProof()}
        onCopyUrl={(url) => void ctrl.copySubscription(url)}
        onSwitchToSubscription={() => switchPayProduct("subscription")}
      />
      </div>
      </div>
      <ConfirmNewSubModal
        open={confirmNewSubModalOpen}
        onClose={() => setConfirmNewSubModalOpen(false)}
        onConfirm={() => {
          setPayTargetId(0);
          setPayIsTest(false);
          setConfirmNewSubModalOpen(false);
        }}
        theme={theme}
      />
    </>
  );
}
