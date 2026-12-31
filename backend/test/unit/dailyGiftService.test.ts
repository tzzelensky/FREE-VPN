import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetTestData } from "../helpers/app.js";
import { createUser, getUser, getRouletteGbPiggy } from "../../src/db.js";
import {
  buildDailyGiftWebAppState,
  claimDailyGift,
  getGiftDayKey,
  logDailyGiftBlockSeen,
  resolvePrizeForDay,
  setDailyGiftReminder,
} from "../../src/dailyGiftService.js";
import { mutateDailyGiftStore, readDailyGiftStore } from "../../src/dailyGiftStore.js";

describe("dailyGiftService unit tests", () => {
  beforeEach(() => {
    resetTestData();
    mutateDailyGiftStore((store) => {
      store.config = {
        ...store.config,
        enabled: true,
        require_active_subscription: false,
        selection_mode: "weighted",
        reset_hour: 9,
        reset_minute: 0,
        queue_prize_ids: [],
        queue_index: 0,
      };
      store.prizes = [];
      store.schedules = [];
      store.day_assignments = [];
      store.claims = [];
      store.reminders = [];
      store.events = [];
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("computes gift day key around reset hour boundary", () => {
    // 08:30 UTC -> previous day; 09:05 UTC -> current day
    const beforeReset = Date.UTC(2026, 4, 15, 8, 30, 0);
    const afterReset = Date.UTC(2026, 4, 15, 9, 5, 0);
    expect(getGiftDayKey(beforeReset, "UTC")).toBe("2026-05-14");
    expect(getGiftDayKey(afterReset, "UTC")).toBe("2026-05-15");
  });

  it("resolves prizes by schedule, queue, and weighted modes", () => {
    const dayKey = "2026-05-15";
    mutateDailyGiftStore((store) => {
      store.prizes = [
        {
          id: "p_days",
          title: "+3 дня",
          type: "days",
          value: "3",
          description: "Три дня",
          weight: 100,
          active: true,
          golden: false,
          max_total_claims: null,
          max_claims_per_user: null,
          claims_count: 0,
          valid_from: null,
          valid_until: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        {
          id: "p_gb",
          title: "+5 ГБ",
          type: "gb",
          value: "5",
          description: "Пять ГБ",
          weight: 1,
          active: true,
          golden: true,
          max_total_claims: null,
          max_claims_per_user: null,
          claims_count: 0,
          valid_from: null,
          valid_until: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ];
    });

    // Scheduled mode returns null if unscheduled, or exact scheduled prize
    mutateDailyGiftStore((store) => {
      store.config.selection_mode = "scheduled";
    });
    expect(resolvePrizeForDay(dayKey)).toBeNull();

    mutateDailyGiftStore((store) => {
      store.schedules = [{ day_key: dayKey, prize_id: "p_gb" }];
    });
    expect(resolvePrizeForDay(dayKey)?.id).toBe("p_gb");

    // Queue mode picks in queue order
    mutateDailyGiftStore((store) => {
      store.schedules = [];
      store.day_assignments = [];
      store.config.selection_mode = "queue";
      store.config.queue_prize_ids = ["p_gb", "p_days"];
      store.config.queue_index = 0;
    });
    expect(resolvePrizeForDay(dayKey)?.id).toBe("p_gb");

    mutateDailyGiftStore((store) => {
      store.config.queue_index = 1;
    });
    expect(resolvePrizeForDay(dayKey)?.id).toBe("p_days");

    // Weighted mode uses deterministic SHA-256(dayKey) weighted selection
    mutateDailyGiftStore((store) => {
      store.schedules = [];
      store.day_assignments = [];
      store.config.selection_mode = "weighted";
    });
    const pick1 = resolvePrizeForDay("2026-05-16");
    const pick1Repeat = resolvePrizeForDay("2026-05-16");
    expect(pick1).toBeTruthy();
    expect(pick1Repeat?.id).toBe(pick1!.id); // deterministic per dayKey

    // With weight 100 vs 1 across 50 day keys, p_days must strongly dominate
    let daysCount = 0;
    for (let d = 1; d <= 50; d++) {
      const k = `2026-06-${String(d).padStart(2, "0")}`;
      if (resolvePrizeForDay(k)?.id === "p_days") daysCount++;
    }
    expect(daysCount).toBeGreaterThan(40);

    // Flip weights so p_gb dominates heavily
    mutateDailyGiftStore((store) => {
      store.prizes[0]!.weight = 1;
      store.prizes[1]!.weight = 10000;
    });
    expect(resolvePrizeForDay("2026-07-01")?.id).toBe("p_gb");
  });

  it("credits days and GB, routes GB to piggy on unlimited sub, and prevents 2nd claim on same day", async () => {
    const tgId = 550011;
    const limited = createUser({
      name: "GiftUserLimited",
      tg_id: String(tgId),
      total_gb: 20,
      expiry_time: Date.now() + 10 * 86400_000,
    });
    const unlimited = createUser({
      name: "GiftUserUnlim",
      tg_id: String(tgId),
      total_gb: 0,
      expiry_time: Date.now() + 10 * 86400_000,
    });

    const todayKey = getGiftDayKey();
    mutateDailyGiftStore((store) => {
      store.config.selection_mode = "scheduled";
      store.prizes = [
        {
          id: "p_days_5",
          title: "+5 дней",
          type: "days",
          value: "5",
          description: "Бонус дней",
          weight: 10,
          active: true,
          golden: false,
          max_total_claims: null,
          max_claims_per_user: null,
          claims_count: 0,
          valid_from: null,
          valid_until: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
        {
          id: "p_gb_7",
          title: "+7 ГБ",
          type: "gb",
          value: "7",
          description: "Бонус ГБ",
          weight: 10,
          active: true,
          golden: false,
          max_total_claims: null,
          max_claims_per_user: null,
          claims_count: 0,
          valid_from: null,
          valid_until: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ];
      store.schedules = [{ day_key: todayKey, prize_id: "p_days_5" }];
    });

    const beforeExp = limited.expiry_time;
    const first = await claimDailyGift(tgId, limited.id, { tgUsername: "gift_u1" });
    expect(first.ok).toBe(true);
    const afterFirstExp = getUser(limited.id)!.expiry_time;
    expect(afterFirstExp).toBeGreaterThanOrEqual(beforeExp + 4.9 * 86400_000);

    // 2nd claim on same day for same subscription is idempotent and does NOT double-credit days
    const dup = await claimDailyGift(tgId, limited.id);
    expect(dup.ok).toBe(true);
    expect(getUser(limited.id)!.expiry_time).toBe(afterFirstExp);
    expect(readDailyGiftStore().claims.filter((c) => c.user_id === limited.id)).toHaveLength(1);

    // Switch today's scheduled prize to GB and claim on unlimited subscription -> piggy bank
    mutateDailyGiftStore((store) => {
      store.day_assignments = [];
      store.schedules = [{ day_key: todayKey, prize_id: "p_gb_7" }];
    });
    const unlimClaim = await claimDailyGift(tgId, unlimited.id);
    expect(unlimClaim.ok).toBe(true);
    expect(getRouletteGbPiggy(unlimited.id)).toBe(7);

    // Claim GB prize on a separate limited-GB user -> increases total_gb directly (20 -> 27)
    const limitedGbUser = createUser({
      name: "GiftUserLimitedGb",
      tg_id: "550099",
      total_gb: 20,
      expiry_time: Date.now() + 10 * 86400_000,
    });
    const limitedGbClaim = await claimDailyGift(550099, limitedGbUser.id);
    expect(limitedGbClaim.ok).toBe(true);
    expect(getUser(limitedGbUser.id)!.total_gb).toBe(27);

    // Reminder and seen events
    setDailyGiftReminder(tgId, true);
    logDailyGiftBlockSeen(tgId);
    const state = buildDailyGiftWebAppState(tgId, limited.id);
    expect(state.reminder_enabled).toBe(true);
    expect(state.opened).toBe(true);
    expect(readDailyGiftStore().events.some((e) => e.tg_user_id === tgId)).toBe(true);
  });
});
