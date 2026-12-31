import { describe, expect, it } from "vitest";
import { formatTimeAgo } from "./timeAgo";

describe("formatTimeAgo", () => {
  const base = 1_700_000_000_000;

  it("handles empty or invalid inputs", () => {
    expect(formatTimeAgo(undefined)).toBe("");
    expect(formatTimeAgo(null)).toBe("");
    expect(formatTimeAgo(0)).toBe("");
    expect(formatTimeAgo("not-a-date")).toBe("");
  });

  it("formats recent seconds", () => {
    expect(formatTimeAgo(base - 3_000, base)).toBe("только что");
    expect(formatTimeAgo(base - 15_000, base)).toBe("15 сек. назад");
    expect(formatTimeAgo(base - 59_000, base)).toBe("59 сек. назад");
  });

  it("formats minutes and hours", () => {
    expect(formatTimeAgo(base - 65_000, base)).toBe("1 мин. назад");
    expect(formatTimeAgo(base - 10 * 60 * 1000, base)).toBe("10 мин. назад");
    expect(formatTimeAgo(base - 2 * 3600 * 1000, base)).toBe("2 ч. назад");
  });

  it("formats days and older dates", () => {
    expect(formatTimeAgo(base - 24 * 3600 * 1000, base)).toBe("вчера");
    expect(formatTimeAgo(base - 3 * 24 * 3600 * 1000, base)).toBe("3 дн. назад");
    const old = new Date(2023, 0, 15).getTime();
    expect(formatTimeAgo(old, base)).toMatch(/15\.01\.2023/);
  });

  it("handles clock skew gracefully", () => {
    expect(formatTimeAgo(base + 5_000, base)).toBe("только что");
  });
});
