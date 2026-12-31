import { describe, expect, it } from "vitest";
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
} from "./statisticsUtils";
import { PANEL_NAV_SECTIONS, sectionKeyForPath } from "../panelNavUtils";
import { searchHomeIndex } from "../homeSearchIndex";

describe("statisticsUtils", () => {
  it("formats currency, integers, percents, and period labels in Russian", () => {
    expect(formatRub(1250)).toContain("₽");
    expect(formatInt(0)).toBe("0");
    expect(formatPercent(12.34)).toContain("%");
    expect(statsPeriodLabel("today")).toBe("Сегодня");
    expect(statsPeriodLabel("7d")).toBe("За 7 дней");
    expect(statsPeriodLabel("30d")).toBe("За 30 дней");
    expect(statsPeriodLabel("all")).toBe("За всё время");
  });

  it("formats visitor display name with fallback chain", () => {
    expect(formatVisitorDisplayName({ tg_id: 1, first_name: "Анна", last_name: "Иванова", username: "anna" })).toBe(
      "Анна Иванова",
    );
    expect(formatVisitorDisplayName({ tg_id: 2, username: "@bob" })).toBe("@bob");
    expect(formatVisitorDisplayName({ tg_id: 3 })).toBe("ID 3");
  });

  it("computes bar height percentage safely for zero and positive values", () => {
    expect(computeBarHeightPct(0, 10)).toBe(0);
    expect(computeBarHeightPct(5, 0)).toBe(0);
    expect(computeBarHeightPct(1, 1000)).toBe(4);
    expect(computeBarHeightPct(50, 100)).toBe(50);
    expect(computeBarHeightPct(150, 100)).toBe(100);
  });

  it("maps channel and subscription status badges", () => {
    expect(channelBadgeLabel("bot")).toBe("Бот");
    expect(channelBadgeLabel("webapp")).toBe("WebApp");
    expect(channelBadgeLabel("both")).toBe("Бот + WebApp");
    expect(subStatusBadgeMeta("active")).toEqual({ label: "Активна", tone: "online" });
    expect(subStatusBadgeMeta("expired")).toEqual({ label: "Истекла", tone: "warn" });
    expect(subStatusBadgeMeta("none")).toEqual({ label: "Нет подписки", tone: "offline" });
  });

  it("handles invalid dates gracefully", () => {
    expect(formatDateTimeRu(null)).toBe("—");
    expect(formatDateTimeRu("not-a-date")).toBe("—");
    expect(formatDateTimeRu("2026-01-15T10:20:00.000Z")).not.toBe("—");
  });
});

describe("Statistics navigation & search registration", () => {
  it("registers statistics as 6th section in PANEL_NAV_SECTIONS and resolves paths", () => {
    expect(PANEL_NAV_SECTIONS[5]?.key).toBe("statistics");
    expect(PANEL_NAV_SECTIONS[5]?.label).toBe("Статистика");
    expect(sectionKeyForPath("/statistics")).toBe("statistics");
    expect(sectionKeyForPath("/statistics/visitors")).toBe("statistics");
  });

  it("finds statistics in global home search", () => {
    const hits = searchHomeIndex({
      query: "статистика",
      visibleKeys: new Set(["servers", "users", "statistics"]),
      users: [],
      servers: [],
    });
    expect(hits.some((h) => h.sectionKey === "statistics")).toBe(true);
  });
});
