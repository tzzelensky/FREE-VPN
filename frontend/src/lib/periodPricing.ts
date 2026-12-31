export type SubscriptionDurationMonths = 1 | 3 | 6 | 12;

export interface PeriodPricingResult {
  months: SubscriptionDurationMonths;
  baseTotalRub: number;
  periodDiscountPercent: number;
  periodDiscountRub: number;
  periodFinalRub: number;
  pricePerMonthRub: number;
  hasDiscount: boolean;
}

export function calculatePeriodPricing(
  basePricePerMonth: number,
  durationMonths: number = 1,
): PeriodPricingResult {
  const months: SubscriptionDurationMonths =
    durationMonths === 3 ? 3 : durationMonths === 6 ? 6 : durationMonths === 12 ? 12 : 1;

  const basePrice = Math.max(0, Math.floor(Number(basePricePerMonth) || 0));
  const baseTotalRub = basePrice * months;

  let periodDiscountPercent = 0;
  let periodDiscountRub = 0;

  if (months === 6) {
    periodDiscountPercent = 10;
    periodDiscountRub = Math.round(baseTotalRub * 0.1);
  } else if (months === 12) {
    periodDiscountPercent = 25;
    periodDiscountRub = Math.round(baseTotalRub * 0.25);
  }

  const periodFinalRub = Math.max(0, baseTotalRub - periodDiscountRub);
  const pricePerMonthRub = months > 0 ? Math.round(periodFinalRub / months) : periodFinalRub;

  return {
    months,
    baseTotalRub,
    periodDiscountPercent,
    periodDiscountRub,
    periodFinalRub,
    pricePerMonthRub,
    hasDiscount: periodDiscountPercent > 0,
  };
}

export function formatDurationMonthsLabel(months: SubscriptionDurationMonths): string {
  switch (months) {
    case 1:
      return "1 месяц";
    case 3:
      return "3 месяца";
    case 6:
      return "6 месяцев";
    case 12:
      return "12 месяцев";
    default:
      return `${months} мес.`;
  }
}

export function formatPeriodChinTitle(months: SubscriptionDurationMonths): string {
  switch (months) {
    case 1:
      return "Выбран 1 месяц подписки";
    case 3:
      return "Выбрано 3 месяца подписки";
    case 6:
      return "Выбрано 6 месяцев подписки";
    case 12:
      return "Выбрано 12 месяцев подписки";
    default:
      return `Выбрано ${months} мес.`;
  }
}

export function formatPeriodChinHint(months: SubscriptionDurationMonths): string {
  switch (months) {
    case 1:
      return "Базовая цена тарифа без переплат";
    case 3:
      return "3 месяца доступа по стандартной стоимости";
    case 6:
      return "Для данного тарифа действует дополнительная скидка 10%";
    case 12:
      return "Для данного тарифа действует максимальная скидка 25%";
    default:
      return "";
  }
}
