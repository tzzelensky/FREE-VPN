import { describe, expect, it } from "vitest";
import {
  calculatePeriodPricing,
  formatDurationMonthsLabel,
  formatPeriodChinTitle,
  formatPeriodChinHint,
} from "./periodPricing";

describe("periodPricing lib", () => {
  it("calculates 1 month correctly", () => {
    const res = calculatePeriodPricing(200, 1);
    expect(res.months).toBe(1);
    expect(res.baseTotalRub).toBe(200);
    expect(res.periodDiscountPercent).toBe(0);
    expect(res.periodDiscountRub).toBe(0);
    expect(res.periodFinalRub).toBe(200);
    expect(res.pricePerMonthRub).toBe(200);
    expect(res.hasDiscount).toBe(false);
  });

  it("calculates 3 months correctly", () => {
    const res = calculatePeriodPricing(200, 3);
    expect(res.months).toBe(3);
    expect(res.baseTotalRub).toBe(600);
    expect(res.periodDiscountPercent).toBe(0);
    expect(res.periodDiscountRub).toBe(0);
    expect(res.periodFinalRub).toBe(600);
    expect(res.pricePerMonthRub).toBe(200);
    expect(res.hasDiscount).toBe(false);
  });

  it("calculates 6 months with 10% discount", () => {
    const res = calculatePeriodPricing(200, 6);
    expect(res.months).toBe(6);
    expect(res.baseTotalRub).toBe(1200);
    expect(res.periodDiscountPercent).toBe(10);
    expect(res.periodDiscountRub).toBe(120);
    expect(res.periodFinalRub).toBe(1080);
    expect(res.pricePerMonthRub).toBe(180);
    expect(res.hasDiscount).toBe(true);
  });

  it("calculates 12 months with 25% discount", () => {
    const res = calculatePeriodPricing(200, 12);
    expect(res.months).toBe(12);
    expect(res.baseTotalRub).toBe(2400);
    expect(res.periodDiscountPercent).toBe(25);
    expect(res.periodDiscountRub).toBe(600);
    expect(res.periodFinalRub).toBe(1800);
    expect(res.pricePerMonthRub).toBe(150);
    expect(res.hasDiscount).toBe(true);
  });

  it("formats chin titles and hints correctly", () => {
    expect(formatDurationMonthsLabel(1)).toBe("1 месяц");
    expect(formatDurationMonthsLabel(6)).toBe("6 месяцев");
    expect(formatPeriodChinTitle(12)).toBe("Выбрано 12 месяцев подписки");
    expect(formatPeriodChinHint(12)).toContain("25%");
    expect(formatPeriodChinHint(6)).toContain("10%");
  });
});
