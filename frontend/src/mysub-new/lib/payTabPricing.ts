import type { MySubProfileDto } from "../../api";
import type { MySubWebAppController } from "../types";

export type StarsPricingEstimate = {
  starsCfg: NonNullable<MySubProfileDto["stars"]> | null;
  starsGlobalPct: number;
  starsBaseRaw: number;
  starsEstimate: number;
};

function starsOff(v: number, pct: number): number {
  return pct > 0 ? (v * (100 - Math.min(100, Math.max(0, pct)))) / 100 : v;
}

/** Оценка цены в Telegram Stars на клиенте (сервер остаётся источником истины). */
export function estimatePayTabStarsPricing(params: {
  data: MySubProfileDto;
  payProduct: MySubWebAppController["payProduct"];
  payIsTest: boolean;
  payDurationMonths: 1 | 3 | 6 | 12;
  selectedPlan: MySubWebAppController["selectedPlan"];
  selectedTopUpPlan: MySubWebAppController["selectedTopUpPlan"];
  selectedComboOffer: MySubWebAppController["selectedComboOffer"];
  payTargetSub: MySubWebAppController["payTargetSub"];
  promoApplied: MySubWebAppController["promoApplied"];
  isBulkActive: boolean;
  selectedBulkCount: number;
  periodFinalRub: number;
  priceBase: number;
}): StarsPricingEstimate {
  const {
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
    periodFinalRub,
    priceBase,
  } = params;

  const starsCfg = data.stars?.enabled === true ? data.stars : null;
  const starsGlobalPct = Math.max(0, Math.floor(Number(starsCfg?.discount_percent) || 0));
  const starsRate = Math.max(0.1, Number(starsCfg?.rub_per_star) || 2.0);

  const starsBaseRaw = (() => {
    if (!starsCfg) return 0;
    const per = (n?: number) => Math.max(0, Math.floor(Number(n) || 0));
    if (payProduct === "combo") {
      if (!selectedComboOffer) return 0;
      const plan = data.plans.find((p) => p.id === selectedComboOffer.plan_id);
      const planStars = per(plan?.price_stars) || Math.ceil((plan?.price_rub ?? 0) / starsRate);
      let total = planStars;
      if (selectedComboOffer.include_white_lists) {
        total += per(data.whitelist?.price_stars) || Math.ceil((data.whitelist?.price_rub ?? 0) / starsRate);
      }
      if (selectedComboOffer.include_topup) {
        const top = data.topup_plans?.find((t) => t.id === selectedComboOffer.topup_plan_id);
        total += per(top?.price_stars) || Math.ceil((top?.price_rub ?? 0) / starsRate);
      }
      if (selectedComboOffer.include_device_slot) {
        total += per(data.device_limit?.purchase_price_stars) || Math.ceil((data.device_limit?.purchase_price_rub ?? 0) / starsRate);
      }
      const disc = Math.min(90, Math.max(0, Math.floor(Number(selectedComboOffer.discount_percent) || 0)));
      return Math.max(1, Math.ceil(starsOff(total, disc)));
    }
    if (payIsTest) {
      const v = per(data.test_plan?.price_stars);
      return v > 0 ? v : Math.ceil((data.test_plan?.price_rub ?? 0) / starsRate);
    }
    if (payProduct === "topup") {
      const v = per(selectedTopUpPlan?.price_stars);
      return v > 0 ? v : Math.ceil((selectedTopUpPlan?.price_rub ?? 0) / starsRate);
    }
    if (payProduct === "device_slot") {
      const v = per(payTargetSub?.devices?.purchase_price_stars ?? data.device_limit?.purchase_price_stars);
      return v > 0 ? v : Math.ceil(priceBase / starsRate);
    }
    if (payProduct === "white_lists") {
      const v = per(data.whitelist?.price_stars);
      return v > 0 ? v : Math.ceil((data.whitelist?.price_rub ?? 0) / starsRate);
    }
    const p = per(selectedPlan?.price_stars);
    if (!p) {
      return Math.ceil((isBulkActive ? periodFinalRub * Math.max(1, selectedBulkCount) : periodFinalRub) / starsRate);
    }
    const m = payDurationMonths;
    let total = p * m * (isBulkActive ? Math.max(1, selectedBulkCount) : 1);
    if (m === 6) total = starsOff(total, 10);
    else if (m === 12) total = starsOff(total, 25);
    return Math.max(1, Math.ceil(total));
  })();

  const starsPersonalPct =
    payProduct === "combo" || payIsTest || payProduct === "white_lists" || payProduct === "device_slot"
      ? 0
      : promoApplied?.type === "percent" && promoApplied.discount_percent > 0
        ? promoApplied.discount_percent
        : (data.roulette_purchase_discount?.discount_percent ??
          data.referral_purchase_discount?.discount_percent ??
          0);

  const starsEstimate =
    starsBaseRaw > 0 ? Math.max(1, Math.ceil(starsOff(starsOff(starsBaseRaw, starsPersonalPct), starsGlobalPct))) : 0;

  return {
    starsCfg,
    starsGlobalPct,
    starsBaseRaw,
    starsEstimate,
  };
}
