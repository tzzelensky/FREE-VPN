import { describe, expect, it } from "vitest";
import {
  getVisibleSubscriptions,
  isExpiredTestSubscription,
  type MySubSubscription,
} from "./subscriptionVisibility";

function makeSub(overrides: Partial<MySubSubscription> & { subscription_active?: boolean } = {}): MySubSubscription {
  const { subscription_active = true, ...rest } = overrides;
  return {
    id: 1,
    name: "Sub",
    subscription_url: "https://example.com/sub/1",
    enable: true,
    allowed: subscription_active,
    is_test_subscription: false,
    total_gb: 50,
    traffic_up: 0,
    traffic_down: 0,
    used_text: "0 Б",
    total_text: "50 ГБ",
    expiry_time: Date.now() + 86_400_000,
    stats: {
      subscription_active,
      access_ok: subscription_active,
      unlimited_time: false,
      unlimited_traffic: false,
      remaining_ms: subscription_active ? 86_400_000 : 0,
      remaining_days: subscription_active ? 1 : 0,
      remaining_gb: 50,
      time_progress: subscription_active ? 10 : 0,
      traffic_percent: 0,
      expiry_label: "01 января 2030",
    },
    ...rest,
  };
}

describe("subscriptionVisibility", () => {
  it("treats expired test subscription as hidden", () => {
    const expiredTest = makeSub({
      id: 10,
      is_test_subscription: true,
      enable: true,
      subscription_active: false,
    });
    expect(isExpiredTestSubscription(expiredTest)).toBe(true);
    expect(getVisibleSubscriptions([expiredTest])).toEqual([]);
  });

  it("keeps active test subscription visible", () => {
    const activeTest = makeSub({
      id: 11,
      is_test_subscription: true,
      subscription_active: true,
    });
    expect(isExpiredTestSubscription(activeTest)).toBe(false);
    expect(getVisibleSubscriptions([activeTest]).map((s) => s.id)).toEqual([11]);
  });

  it("keeps expired regular subscription visible", () => {
    const expiredRegular = makeSub({
      id: 12,
      is_test_subscription: false,
      subscription_active: false,
    });
    const legacyRegular = makeSub({
      id: 13,
      is_test_subscription: undefined,
      subscription_active: false,
    });
    expect(isExpiredTestSubscription(expiredRegular)).toBe(false);
    expect(isExpiredTestSubscription(legacyRegular)).toBe(false);
    expect(getVisibleSubscriptions([expiredRegular, legacyRegular]).map((s) => s.id)).toEqual([12, 13]);
  });

  it("filters only expired test subscription from mixed list", () => {
    const expiredTest = makeSub({ id: 1, is_test_subscription: true, subscription_active: false });
    const regular = makeSub({ id: 2, is_test_subscription: false, subscription_active: true });
    const expiredRegular = makeSub({ id: 3, is_test_subscription: false, subscription_active: false });

    expect(getVisibleSubscriptions([expiredTest, regular, expiredRegular]).map((s) => s.id)).toEqual([2, 3]);
  });

  it("handles null, undefined, and empty arrays safely", () => {
    expect(isExpiredTestSubscription(null)).toBe(false);
    expect(isExpiredTestSubscription(undefined)).toBe(false);
    expect(getVisibleSubscriptions(null)).toEqual([]);
    expect(getVisibleSubscriptions(undefined)).toEqual([]);
    expect(getVisibleSubscriptions([])).toEqual([]);
  });
});
