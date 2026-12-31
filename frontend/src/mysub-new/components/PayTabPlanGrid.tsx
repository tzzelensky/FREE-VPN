import { calculatePeriodPricing, formatPeriodChinTitle, type SubscriptionDurationMonths } from "../../lib/periodPricing";
import type { MySubWebAppController } from "../types";
import Card from "./Card";
import { PlanArt, formatPlanMeta, formatTopUpMeta, planArtKind, priceCardProps } from "./PayTabWidgets";
import SubscriptionPeriodChain from "./SubscriptionPeriodChain";
import TariffCard from "./TariffCard";
import { useWebAppI18n } from "../../i18n/webappI18n";

export function PayTabPlanGrid(props: {
  data: MySubWebAppController["data"];
  plansTitle: string;
  payProduct: MySubWebAppController["payProduct"];
  switchPayProduct: MySubWebAppController["switchPayProduct"];
  payIsTest: boolean;
  setPayIsTest: (v: boolean) => void;
  payDurationMonths: SubscriptionDurationMonths;
  setPayDurationMonths: (m: SubscriptionDurationMonths) => void;
  payPlanId: number;
  setPayPlanId: (id: number) => void;
  deviceBuyDev?: { enabled?: boolean } | null;
  deviceBuyLimit: number;
  priceBase: number;
  selectedComboOffer: MySubWebAppController["selectedComboOffer"];
  wlOwned: boolean;
  activeDiscountPercent: number;
  autoDiscountPercent: number;
  discountedPriceForPlan: (rub: number) => number;
  rubDiscountLabel?: number;
  testPlanAvailable: boolean;
  visibleSubscriptionsCount: number;
  visiblePlans: MySubWebAppController["data"]["plans"];
  promoApplied: MySubWebAppController["promoApplied"];
  planDevicesFor: (p: { device_limit_count?: number } | null | undefined) => number | null;
}) {
  const {
    data,
    plansTitle,
    payProduct,
    switchPayProduct,
    payIsTest,
    setPayIsTest,
    payDurationMonths,
    setPayDurationMonths,
    payPlanId,
    setPayPlanId,
    deviceBuyDev,
    deviceBuyLimit,
    priceBase,
    selectedComboOffer,
    wlOwned,
    activeDiscountPercent,
    autoDiscountPercent,
    discountedPriceForPlan,
    rubDiscountLabel,
    testPlanAvailable,
    visibleSubscriptionsCount,
    visiblePlans,
    promoApplied,
    planDevicesFor,
  } = props;
  const { t } = useWebAppI18n();

  return (
    <Card className="mn-pay-plans">
      {payProduct === "subscription" ? null : (
        <h3 className="mn-card-title">{plansTitle}</h3>
      )}

      {payProduct === "subscription" && !payIsTest ? (
        <div className="mn-period-block">
          <div className="mn-period-block__header">
            <h3 className="mn-card-title">{t("Срок подписки")}</h3>
          </div>
          <SubscriptionPeriodChain value={payDurationMonths} onChange={setPayDurationMonths} />
          <div className={`mn-period-chin mn-period-chin--${payDurationMonths}m`} key={payDurationMonths}>
            <div className="mn-period-chin__top">
              <span className="mn-period-chin__title">{t(formatPeriodChinTitle(payDurationMonths))}</span>
              {payDurationMonths === 6 ? (
                <span className="mn-period-chin__discount-tag">
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor">
                    <path d="M12 2.5c-.6 2.2-2.2 4-3.5 5.7C7 10.2 6 12 6 14.2a6 6 0 0 0 12 0c0-3.2-1.9-5.9-4.3-8.4-.7-.8-1.2-2-1.7-3.3zm0 15.5c-1.7 0-3-1.3-3-3 0-1.2.7-2.3 1.7-2.8.2.9.8 1.6 1.7 2v3.8z" />
                  </svg>
                  {t("Скидка 10%")}
                </span>
              ) : payDurationMonths === 12 ? (
                <span className="mn-period-chin__discount-tag mn-period-chin__discount-tag--gold">
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor">
                    <path d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm14 3c0 .55-.45 1-1 1H6c-.55 0-1-.45-1-1v-1h14v1z" />
                  </svg>
                  {t("Скидка 25%")}
                </span>
              ) : null}
            </div>
            <p className="mn-period-chin__text">
              {payDurationMonths === 1
                ? t("Выбран 1 месяц подписки, ниже цены на тариф")
                : payDurationMonths === 3
                  ? t("Выбрано 3 месяца подписки по стандартной стоимости, ниже цены на тариф")
                  : payDurationMonths === 6
                    ? t("Выбрано 6 месяцев, для данного тарифа вам будет доп. скидка 10%")
                    : t("Выбрано 12 месяцев, для данного тарифа вам будет максимальная скидка 25%")}
            </p>
          </div>
        </div>
      ) : null}

      {payProduct === "device_slot" ? (
        <div className="mn-tariff-grid">
          <TariffCard
            title={t("Дополнительное место")}
            meta={
              deviceBuyDev?.enabled
                ? t("Лимит {from} → {to} устройств", { from: deviceBuyLimit, to: deviceBuyLimit + 1 })
                : t("Ещё одно устройство для подписки")
            }
            art={
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <rect x="5" y="3" width="14" height="18" rx="2.5" />
                <path d="M9 18h6" />
                <path d="M12 8v5M9.5 10.5H14.5" />
              </svg>
            }
            price={`${priceBase} ₽`}
            selected
            onSelect={() => {}}
          />
        </div>
      ) : payProduct === "combo" ? (
        selectedComboOffer ? (
          <div className="mn-combo-summary">
            <p className="mn-combo-summary__title">{selectedComboOffer.title}</p>
            <p className="mn-muted">
              {selectedComboOffer.plan_title}
              {selectedComboOffer.addon_labels.length > 0
                ? ` + ${selectedComboOffer.addon_labels.join(" + ")}`
                : ""}
            </p>
            <p className="mn-combo-summary__price">
              <s>{selectedComboOffer.original_rub} ₽</s> <strong>{selectedComboOffer.final_rub} ₽</strong>
              <span className="mn-combo-card__disc">−{selectedComboOffer.discount_percent}%</span>
            </p>
          </div>
        ) : (
          <p className="mn-muted">{t("Выберите комбо-предложение в блоке выше.")}</p>
        )
      ) : payProduct === "white_lists" ? (
        wlOwned ? null : (
          <div className="mn-tariff-grid">
            <TariffCard
              title={t("Белые списки")}
              meta={t("Дополнение к подписке")}
              art={<PlanArt kind="list" />}
              price={`${data.whitelist?.price_rub ?? 0} ₽`}
              selected
              onSelect={() => {}}
            />
          </div>
        )
      ) : payProduct === "topup" ? (
        <div className="mn-tariff-grid">
          {(data.topup_plans ?? []).map((p, i) => (
            <TariffCard
              key={p.id}
              title={p.title.trim() || t("Пакет {id}", { id: p.id })}
              art={<PlanArt kind={i % 2 === 0 ? "gb" : "shield"} />}
              meta={formatTopUpMeta(p)}
              {...priceCardProps(p.price_rub, activeDiscountPercent, discountedPriceForPlan, rubDiscountLabel)}
              selected={payPlanId === p.id}
              onSelect={() => setPayPlanId(p.id)}
            />
          ))}
        </div>
      ) : (
        <div className="mn-tariff-grid">
          {testPlanAvailable && visibleSubscriptionsCount === 0 && data.test_plan ? (
            <TariffCard
              title={data.test_plan.title.trim() || t("Тестовая подписка")}
              art={<PlanArt kind="shield" />}
              meta={formatPlanMeta(data.test_plan, planDevicesFor(data.test_plan))}
              price={data.test_plan.is_free ? t("Бесплатно") : `${data.test_plan.price_rub} ₽`}
              selected={payIsTest}
              onSelect={() => {
                switchPayProduct("subscription");
                setPayIsTest(true);
              }}
            />
          ) : null}
          {visiblePlans.map((p, i) => {
            const period = calculatePeriodPricing(p.price_rub, payDurationMonths);
            const effDays =
              payDurationMonths === 12 ? Math.max(365, p.days * 12) : p.days * payDurationMonths;
            const effGb = p.total_gb > 0 ? p.total_gb * payDurationMonths : 0;
            const effMeta = formatPlanMeta({ total_gb: effGb, days: effDays }, planDevicesFor(p));

            let finalCardPrice = period.periodFinalRub;
            if (promoApplied) {
              finalCardPrice = discountedPriceForPlan(period.periodFinalRub);
            } else if (autoDiscountPercent > 0) {
              finalCardPrice = Math.max(
                0,
                Math.floor(period.periodFinalRub - (period.periodFinalRub * autoDiscountPercent) / 100),
              );
            }

            const hasDiscount = finalCardPrice < period.baseTotalRub;
            const cardOldPrice = hasDiscount ? `${period.baseTotalRub} ₽` : undefined;
            const cardDiscountPercent = hasDiscount
              ? Math.round(((period.baseTotalRub - finalCardPrice) / period.baseTotalRub) * 100)
              : undefined;

            return (
              <TariffCard
                key={p.id}
                title={p.title.trim() || t("Тариф {id}", { id: p.id })}
                art={<PlanArt kind={planArtKind(i)} />}
                meta={effMeta}
                price={`${finalCardPrice} ₽`}
                oldPrice={cardOldPrice}
                discountPercent={cardDiscountPercent}
                selected={!payIsTest && payPlanId === p.id}
                popular={i === 1}
                onSelect={() => {
                  setPayIsTest(false);
                  switchPayProduct("subscription");
                  setPayPlanId(p.id);
                }}
              />
            );
          })}
        </div>
      )}
    </Card>
  );
}
