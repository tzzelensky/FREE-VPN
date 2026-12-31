import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getPaymentSession,
  listPaymentSessions,
  resetStoreForTests,
  startPaymentAwaitingProof,
} from "../../src/db.js";
import {
  clearPaymentSessionsReport,
  syncActivePaymentSessionsToLog,
} from "../../src/paymentSessionLogService.js";
import { getPaymentSessionLog } from "../../src/paymentSessionLogStore.js";
import {
  AWAITING_PROOF_TTL_MS,
  CONFIRMING_STUCK_THRESHOLD_MS,
  MAX_CONFIRMING_AUTO_RETRIES,
  PENDING_ADMIN_REMINDER_AFTER_MS,
  runPaymentSessionsLifecycleOnce,
} from "../../src/services/paymentSessionsLifecycle.js";
import {
  claimPaymentSessionForProcessing,
  claimStarsPaymentSession,
  markPaymentSessionPendingAdmin,
  markPaymentSessionStars,
  patchPaymentSessionMeta,
} from "../../src/db/payments.js";

describe("paymentSessionsLifecycle & clearPaymentSessionsReport safety", () => {
  beforeEach(() => {
    resetStoreForTests();
  });

  it("clearPaymentSessionsReport НЕ удаляет живую confirming-сессию", () => {
    const id = startPaymentAwaitingProof(900101, 900101, 1, "subscription");
    const sess = getPaymentSession(id)!;
    expect(markPaymentSessionPendingAdmin(sess.id, "file-1")).toBe(true);
    expect(claimPaymentSessionForProcessing(sess.id)?.status).toBe("confirming");

    syncActivePaymentSessionsToLog();
    expect(getPaymentSessionLog(sess.id)?.status).toBe("pending_admin");

    const cleared = clearPaymentSessionsReport({ status: "pending_admin" });
    expect(cleared.bot_sessions_cancelled).toBe(0);
    // Сессия обязана остаться живой в payment_sessions!
    expect(getPaymentSession(sess.id)?.status).toBe("confirming");
  });

  it("архивирует протухшие awaiting_proof > 24 ч со статусом expired", async () => {
    const id = startPaymentAwaitingProof(900102, 900102, 1, "subscription");
    const sess = getPaymentSession(id)!;
    const nowMs = Date.parse(sess.created_at) + AWAITING_PROOF_TTL_MS + 60_000;
    const res = await runPaymentSessionsLifecycleOnce({ nowMs, sendAlerts: false });
    expect(res.expired_awaiting).toBe(1);
    expect(getPaymentSession(sess.id)).toBeUndefined();
    expect(getPaymentSessionLog(sess.id)?.status).toBe("expired");
    expect(getPaymentSessionLog(sess.id)?.completed_at).toBeTruthy();
  });

  it("откатывает зависшую не-Stars confirming > 10 мин в pending_admin", async () => {
    const id = startPaymentAwaitingProof(900103, 900103, 1, "subscription");
    const sess = getPaymentSession(id)!;
    markPaymentSessionPendingAdmin(sess.id, "file-2");
    const claimed = claimPaymentSessionForProcessing(sess.id)!;
    const nowMs = Date.parse(claimed.confirming_since!) + CONFIRMING_STUCK_THRESHOLD_MS + 5_000;
    const notifyFn = vi.fn(async () => {});

    const res = await runPaymentSessionsLifecycleOnce({ nowMs, notifyFn });
    expect(res.reverted_confirming).toBe(1);
    expect(getPaymentSession(sess.id)?.status).toBe("pending_admin");
    expect(notifyFn).toHaveBeenCalledTimes(1);
  });

  it("Stars confirming: автоповтор до 3 раз, затем эскалация админу", async () => {
    const id = startPaymentAwaitingProof(900104, 900104, 1, "subscription");
    const sess = getPaymentSession(id)!;
    markPaymentSessionStars(sess.id, 100);
    const claimed = claimStarsPaymentSession(sess.id)!;
    const nowMs = Date.parse(claimed.confirming_since!) + CONFIRMING_STUCK_THRESHOLD_MS + 5_000;
    const retryStarsFn = vi.fn(async () => {});

    const res = await runPaymentSessionsLifecycleOnce({ nowMs, retryStarsFn, sendAlerts: false });
    expect(res.retried_stars).toBe(1);
    expect(retryStarsFn).toHaveBeenCalledTimes(1);

    // После MAX_CONFIRMING_AUTO_RETRIES — эскалация без повторного вызова
    patchPaymentSessionMeta(sess.id, { auto_retry_count: MAX_CONFIRMING_AUTO_RETRIES });
    const notifyFn = vi.fn(async () => {});
    const res2 = await runPaymentSessionsLifecycleOnce({ nowMs: nowMs + 60_000, retryStarsFn, notifyFn });
    expect(res2.escalated_confirming).toBe(1);
    expect(retryStarsFn).toHaveBeenCalledTimes(1);
    expect(notifyFn).toHaveBeenCalledTimes(1);

    // Повторный тик через 5 мин НЕ должен снова спамить эскалацией/логами (cooldown 12 ч)
    const res3 = await runPaymentSessionsLifecycleOnce({ nowMs: nowMs + 6 * 60_000, retryStarsFn, notifyFn });
    expect(res3.escalated_confirming).toBe(0);
    expect(notifyFn).toHaveBeenCalledTimes(1);
  });

  it("Stars confirming: соблюдает backoff между повторными попытками", async () => {
    const id = startPaymentAwaitingProof(900106, 900106, 1, "subscription");
    const sess = getPaymentSession(id)!;
    markPaymentSessionStars(sess.id, 100);
    const claimed = claimStarsPaymentSession(sess.id)!;
    const t0 = Date.parse(claimed.confirming_since!) + CONFIRMING_STUCK_THRESHOLD_MS + 1000;
    const retryStarsFn = vi.fn(async () => {
      throw new Error("temp_network");
    });

    await runPaymentSessionsLifecycleOnce({ nowMs: t0, retryStarsFn, sendAlerts: false });
    expect(retryStarsFn).toHaveBeenCalledTimes(1);

    // Через 5 мин (раньше 10 мин backoff) повтор не должен запускаться
    await runPaymentSessionsLifecycleOnce({ nowMs: t0 + 5 * 60_000, retryStarsFn, sendAlerts: false });
    expect(retryStarsFn).toHaveBeenCalledTimes(1);

    // Через 11 мин повтор разрешён
    await runPaymentSessionsLifecycleOnce({ nowMs: t0 + 11 * 60_000, retryStarsFn, sendAlerts: false });
    expect(retryStarsFn).toHaveBeenCalledTimes(2);
  });

  it("напоминает о долгом pending_admin (> 2 ч) не чаще раза в 12 ч", async () => {
    const id = startPaymentAwaitingProof(900105, 900105, 1, "subscription");
    const sess = getPaymentSession(id)!;
    markPaymentSessionPendingAdmin(sess.id, "file-3");
    const live = listPaymentSessions().find((s) => s.id === sess.id)!;
    const baseMs = Date.parse(live.pending_admin_at!) + PENDING_ADMIN_REMINDER_AFTER_MS + 1000;
    const notifyFn = vi.fn(async () => {});

    const r1 = await runPaymentSessionsLifecycleOnce({ nowMs: baseMs, notifyFn });
    expect(r1.reminded_pending_admin).toBe(1);
    expect(notifyFn).toHaveBeenCalledTimes(1);

    // Спустя 1 час — cooldown 12 ч ещё действует
    const r2 = await runPaymentSessionsLifecycleOnce({ nowMs: baseMs + 3_600_000, notifyFn });
    expect(r2.reminded_pending_admin).toBe(0);
    expect(notifyFn).toHaveBeenCalledTimes(1);

    // Спустя 13 часов — повторное напоминание
    const r3 = await runPaymentSessionsLifecycleOnce({ nowMs: baseMs + 13 * 3_600_000, notifyFn });
    expect(r3.reminded_pending_admin).toBe(1);
    expect(notifyFn).toHaveBeenCalledTimes(2);
  });
});
