import { describe, expect, it, vi } from "vitest";
import {
  computeNextMtprotoAccountHealth,
  DAY_MS,
  DEFAULT_SEEN_RETRY_DAYS,
  isMtprotoAccountHealthy,
  isSeenEntryBlocked,
  maybeExpandSearchQueriesWithAi,
  mergeSeenEntry,
  parseFloodWaitSeconds,
  summarizeSeenBots,
} from "../../src/botHunterAutonomy.js";
import type { BotHunterMtprotoAccount } from "../../src/botHunterTypes.js";
import { ACCOUNT_FATAL_ERROR_REGEX } from "../../src/botHunterHelpers.js";
import { workerRegistry } from "../../src/workerRegistry.js";

describe("botHunterAutonomy (TTL 5 дней, защита ok=true, DeepSeek, MTProto health)", () => {
  it("DEFAULT_SEEN_RETRY_DAYS равен 5 дням и сбрасывает и ok, и fail после 120 ч", () => {
    expect(DEFAULT_SEEN_RETRY_DAYS).toBe(5);
    const t0 = Date.parse("2026-12-01T00:00:00.000Z");

    const okEntry = mergeSeenEntry(undefined, true, "acc-1", { nowIso: new Date(t0).toISOString() });
    const failEntry = mergeSeenEntry(undefined, false, "acc-1", { nowIso: new Date(t0).toISOString(), error: "timeout" });

    // Через 4 дня — оба заблокированы
    expect(isSeenEntryBlocked(okEntry, {}, t0 + 4 * DAY_MS)).toBe(true);
    expect(isSeenEntryBlocked(failEntry, {}, t0 + 4 * DAY_MS)).toBe(true);

    // Через 5 дней + 1 мс — оба готовы к повторной проверке
    expect(isSeenEntryBlocked(okEntry, {}, t0 + 5 * DAY_MS + 1)).toBe(false);
    expect(isSeenEntryBlocked(failEntry, {}, t0 + 5 * DAY_MS + 1)).toBe(false);
  });

  it("НЕ перезаписывает ok=true → false при ошибке другого аккаунта", () => {
    const t1 = "2026-12-01T10:00:00.000Z";
    const t2 = "2026-12-02T10:00:00.000Z";
    const first = mergeSeenEntry(undefined, true, "acc-1", { nowIso: t1 });
    const afterFail = mergeSeenEntry(first, false, "acc-2", { nowIso: t2, error: "flood" });

    expect(afterFail.ok).toBe(true);
    expect(afterFail.last_ok_at).toBe(t1);
    expect(afterFail.last_fail_at).toBe(t2);
    expect(afterFail.last_error).toBe("flood");
    expect(afterFail.used_account_ids).toEqual(["acc-1"]);
  });

  it("summarizeSeenBots возвращает корректную статистику по TTL 5 дней", () => {
    const nowMs = Date.parse("2026-12-10T00:00:00.000Z");
    const summary = summarizeSeenBots(
      {
        fresh_ok: { ok: true, last_attempt_at: "2026-12-09T00:00:00.000Z" },
        fresh_fail: { ok: false, last_attempt_at: "2026-12-08T00:00:00.000Z" },
        stale_ok: { ok: true, last_attempt_at: "2026-12-01T00:00:00.000Z" },
      },
      {},
      nowMs,
    );
    expect(summary.total).toBe(3);
    expect(summary.blocked_ok).toBe(1);
    expect(summary.blocked_fail).toBe(1);
    expect(summary.expired_ready).toBe(1);
    expect(summary.ok_retry_days).toBe(5);
    expect(summary.fail_retry_days).toBe(5);
  });

  it("maybeExpandSearchQueriesWithAi добавляет новые запросы и соблюдает cooldown 6 ч", async () => {
    const completionFn = vi.fn(async () => JSON.stringify(["vless reality бесплатный", "vpn бот", "тест подписка vless"]));
    const nowMs = Date.parse("2026-12-10T12:00:00.000Z");

    const res = await maybeExpandSearchQueriesWithAi({
      existingQueries: ["vpn бот"],
      isConfiguredFn: () => true,
      completionFn,
      nowMs,
    });
    expect(res.expanded).toBe(true);
    expect(res.added).toEqual(["vless reality бесплатный", "тест подписка vless"]);
    expect(res.queries).toHaveLength(3);

    // Cooldown 6h блокирует повторный вызов
    const resCooldown = await maybeExpandSearchQueriesWithAi({
      existingQueries: res.queries,
      lastExpansionAt: new Date(nowMs - 3600_000).toISOString(),
      isConfiguredFn: () => true,
      completionFn,
      nowMs,
    });
    expect(resCooldown.expanded).toBe(false);
    expect(resCooldown.reason).toBe("cooldown");
    expect(completionFn).toHaveBeenCalledTimes(1);
  });

  it("MTProto health: FLOOD_WAIT ставит паузу N+60с, AUTH_KEY_UNREGISTERED отключает с 1 алертом", () => {
    const base: BotHunterMtprotoAccount = {
      id: "acc-1",
      label: "Main",
      tg_api_id: 1,
      tg_api_hash: "h",
      tg_session_string: "s",
      tg_phone: "+70000000000",
      enabled: true,
    };
    const nowMs = Date.parse("2026-12-10T12:00:00.000Z");
    expect(parseFloodWaitSeconds("FLOOD_WAIT_120")).toBe(120);

    const fw = computeNextMtprotoAccountHealth(base, { ok: false, error: "FLOOD_WAIT_120" }, nowMs);
    expect(fw.account.health_status).toBe("flood_wait");
    expect(isMtprotoAccountHealthy(fw.account, nowMs + 60_000)).toBe(false);
    expect(isMtprotoAccountHealthy(fw.account, nowMs + 200_000)).toBe(true);

    const dead1 = computeNextMtprotoAccountHealth(base, { ok: false, error: "AUTH_KEY_UNREGISTERED" }, nowMs);
    expect(dead1.account.enabled).toBe(false);
    expect(dead1.account.health_status).toBe("auth_dead");
    expect(dead1.shouldAlertAuthDead).toBe(true);

    const dead2 = computeNextMtprotoAccountHealth(dead1.account, { ok: false, error: "AUTH_KEY_UNREGISTERED" }, nowMs + 1000);
    expect(dead2.shouldAlertAuthDead).toBe(false);
  });

  it("workerRegistry watchdog находит зависшие и циклически падающие воркеры", async () => {
    workerRegistry.reset();
    const nowMs = Date.now();
    workerRegistry.start("paymentSessionsLifecycle");
    const status = workerRegistry.getStatus("paymentSessionsLifecycle")!;
    status.lastRunAt = new Date(nowMs - 20 * 60_000).toISOString();

    workerRegistry.failure("cascadeFailover", new Error("boom 1"));
    workerRegistry.failure("cascadeFailover", new Error("boom 2"));
    workerRegistry.failure("cascadeFailover", new Error("boom 3"));

    const alerts: string[] = [];
    const issues = await workerRegistry.runWatchdogCheck({
      nowMs,
      onAlert: (i) => {
        alerts.push(`${i.workerId}:${i.kind}`);
      },
    });
    expect(issues.length).toBeGreaterThanOrEqual(2);
    expect(alerts).toContain("paymentSessionsLifecycle:stuck");
    expect(alerts).toContain("cascadeFailover:failing");

    // Восстановление должно очищать cooldown-ключи `${id}:stuck` и `${id}:failing`
    workerRegistry.success("cascadeFailover");
    workerRegistry.failure("cascadeFailover", new Error("r1"));
    workerRegistry.failure("cascadeFailover", new Error("r2"));
    workerRegistry.failure("cascadeFailover", new Error("r3"));
    const alertsAfterRecovery: string[] = [];
    await workerRegistry.runWatchdogCheck({
      nowMs: nowMs + 60_000,
      onAlert: (i) => {
        alertsAfterRecovery.push(`${i.workerId}:${i.kind}`);
      },
    });
    expect(alertsAfterRecovery).toContain("cascadeFailover:failing");
  });

  it("ACCOUNT_FATAL_ERROR_REGEX покрывает все форматы FLOOD_WAIT и auth_dead ошибок GramJS", () => {
    expect(ACCOUNT_FATAL_ERROR_REGEX.test("A wait of 180 seconds is required")).toBe(true);
    expect(ACCOUNT_FATAL_ERROR_REGEX.test("FLOOD_WAIT_300")).toBe(true);
    expect(ACCOUNT_FATAL_ERROR_REGEX.test("AUTH_KEY_DUPLICATED")).toBe(true);
    expect(ACCOUNT_FATAL_ERROR_REGEX.test("PHONE_NUMBER_BANNED")).toBe(true);
    expect(ACCOUNT_FATAL_ERROR_REGEX.test("USER_DEACTIVATED_BAN")).toBe(true);
  });
});
