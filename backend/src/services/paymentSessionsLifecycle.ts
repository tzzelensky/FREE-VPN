import {
  listPaymentSessions,
  patchPaymentSessionMeta,
  revertConfirmingSessionToStatus,
  type PaymentSessionRow,
} from "../db.js";
import { archiveAndDeletePaymentSession } from "../paymentSessionLogService.js";
import { cancelGiftForPayment } from "../giftSubscriptionService.js";
import { applyConfirmedPaymentSession } from "./paymentActivation.js";
import { getTelegramPaymentNotifyChatIds } from "../telegram/env.js";
import { sendTelegramHtmlKeep } from "../telegram/api.js";
import { escHtml } from "../telegram/format.js";
import { recordSystemLog } from "../systemLogsStore.js";
import { workerRegistry } from "../workerRegistry.js";

export const PAYMENT_LIFECYCLE_TICK_MS = 5 * 60_000;
export const CONFIRMING_STUCK_THRESHOLD_MS = 10 * 60_000;
export const AWAITING_PROOF_TTL_MS = 24 * 60 * 60_000;
export const PENDING_ADMIN_REMINDER_AFTER_MS = 2 * 60 * 60_000;
export const PENDING_ADMIN_REMINDER_COOLDOWN_MS = 12 * 60 * 60_000;
export const MAX_CONFIRMING_AUTO_RETRIES = 3;

let lifecycleTimer: ReturnType<typeof setInterval> | null = null;
let lifecycleRunning = false;

export type PaymentLifecycleResult = {
  checked: number;
  expired_awaiting: number;
  retried_stars: number;
  reverted_confirming: number;
  escalated_confirming: number;
  reminded_pending_admin: number;
};

function parseIsoMs(raw: string | undefined): number {
  if (!raw) return NaN;
  const t = Date.parse(raw);
  return Number.isFinite(t) ? t : NaN;
}

async function notifyAdmins(text: string): Promise<void> {
  const admins = getTelegramPaymentNotifyChatIds();
  if (!admins.length) return;
  for (const chatId of admins) {
    await sendTelegramHtmlKeep(chatId, text).catch(() => undefined);
  }
}

export async function runPaymentSessionsLifecycleOnce(opts?: {
  nowMs?: number;
  sendAlerts?: boolean;
  retryStarsFn?: (sess: PaymentSessionRow, sessionId: string) => Promise<void>;
  notifyFn?: (html: string) => Promise<void>;
}): Promise<PaymentLifecycleResult> {
  const nowMs = opts?.nowMs ?? Date.now();
  const isTestEnv = Boolean(process.env.VITEST || process.env.NODE_ENV === "test");
  const sendAlerts = opts?.sendAlerts ?? !isTestEnv;
  const notify = opts?.notifyFn ?? (sendAlerts ? notifyAdmins : async () => {});
  const retryStars =
    opts?.retryStarsFn ?? ((sess, id) => applyConfirmedPaymentSession(sess, id));

  const sessions = listPaymentSessions();
  const res: PaymentLifecycleResult = {
    checked: sessions.length,
    expired_awaiting: 0,
    retried_stars: 0,
    reverted_confirming: 0,
    escalated_confirming: 0,
    reminded_pending_admin: 0,
  };

  for (const sess of sessions) {
    // 1. Зависшие confirming (> 10 мин)
    if (sess.status === "confirming") {
      const sinceMs =
        parseIsoMs(sess.confirming_since) ||
        parseIsoMs(sess.updated_at) ||
        parseIsoMs(sess.created_at);
      if (!Number.isFinite(sinceMs) || nowMs - sinceMs < CONFIRMING_STUCK_THRESHOLD_MS) {
        continue;
      }
      const retries = Number(sess.auto_retry_count) || 0;
      if (retries >= MAX_CONFIRMING_AUTO_RETRIES) {
        const lastReminder = parseIsoMs(sess.last_admin_reminder_at);
        if (!Number.isFinite(lastReminder) || nowMs - lastReminder >= PENDING_ADMIN_REMINDER_COOLDOWN_MS) {
          res.escalated_confirming++;
          patchPaymentSessionMeta(sess.id, { last_admin_reminder_at: new Date(nowMs).toISOString() });
          recordSystemLog({
            level: "error",
            category: "payments",
            source: "worker",
            action: "confirming_escalated",
            message: `Платёжная сессия ${sess.id} зависла в confirming после ${retries} автопопыток — требуется ручное вмешательство`,
            meta: {
              session_id: sess.id,
              provider: sess.provider ?? "manual",
              kind: sess.kind,
              retries,
              last_error: sess.last_error ?? null,
            },
          });
          await notify(
            `🚨 <b>Платёж завис в подтверждении (требует вмешательства)</b>\n` +
              `Сессия: <code>${escHtml(sess.id)}</code>\n` +
              `Тип: <b>${escHtml(sess.kind)}</b>${sess.provider === "stars" ? " (Stars)" : ""}\n` +
              `Попыток восстановления: <b>${retries}</b>\n` +
              (sess.last_error ? `Ошибка: <code>${escHtml(sess.last_error.slice(0, 200))}</code>` : ""),
          );
        }
        continue;
      }

      // Экспоненциальный backoff для повторных попыток Stars (10м → 20м), чтобы не сжечь все попытки за 10 мин
      if (sess.provider === "stars" && retries > 0) {
        const lastAttemptMs = parseIsoMs(sess.updated_at);
        const backoffMs = CONFIRMING_STUCK_THRESHOLD_MS * Math.pow(2, retries - 1);
        if (Number.isFinite(lastAttemptMs) && nowMs - lastAttemptMs < backoffMs) {
          continue;
        }
      }

      const nextRetry = retries + 1;
      patchPaymentSessionMeta(sess.id, {
        auto_retry_count: nextRetry,
        updated_at: new Date(nowMs).toISOString(),
      });

      if (sess.provider === "stars") {
        try {
          await retryStars(sess, sess.id);
          res.retried_stars++;
          recordSystemLog({
            level: "info",
            category: "payments",
            source: "worker",
            action: "confirming_stars_auto_recovered",
            message: `Зависшая Stars-сессия ${sess.id} успешно доактивирована (попытка ${nextRetry})`,
            meta: { session_id: sess.id, attempt: nextRetry },
          });
        } catch (e) {
          const errText = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
          patchPaymentSessionMeta(sess.id, {
            last_error: errText.slice(0, 500),
            updated_at: new Date(nowMs).toISOString(),
          });
          recordSystemLog({
            level: "error",
            category: "payments",
            source: "worker",
            action: "confirming_stars_retry_failed",
            message: `Автоповтор Stars-сессии ${sess.id} упал (попытка ${nextRetry}/${MAX_CONFIRMING_AUTO_RETRIES})`,
            meta: { session_id: sess.id, attempt: nextRetry, error: errText.slice(0, 300) },
          });
          await notify(
            `⚠️ <b>Зависший Stars-платёж: повтор активации упал</b>\n` +
              `Сессия: <code>${escHtml(sess.id)}</code> (попытка ${nextRetry}/${MAX_CONFIRMING_AUTO_RETRIES})\n` +
              `Ошибка: <code>${escHtml(errText.slice(0, 200))}</code>`,
          );
        }
      } else {
        // Не-Stars confirming: безопасно откатываем в pending_admin, чтобы админ смог подтвердить/отклонить заново
        if (revertConfirmingSessionToStatus(sess.id, "pending_admin", sess.last_error ?? "stuck_confirming_timeout")) {
          res.reverted_confirming++;
          recordSystemLog({
            level: "warn",
            category: "payments",
            source: "worker",
            action: "confirming_auto_reverted",
            message: `Зависшая сессия ${sess.id} возвращена из confirming в pending_admin`,
            meta: { session_id: sess.id, kind: sess.kind, attempt: nextRetry },
          });
          await notify(
            `⚠️ <b>Зависшая заявка возвращена в очередь проверки</b>\n` +
              `Сессия: <code>${escHtml(sess.id)}</code> (<code>confirming → pending_admin</code>)\n` +
              `Проверьте оплату в разделе «Платежи».`,
          );
        }
      }
      continue;
    }

    // 2. Протухшие awaiting_proof (> 24 ч без чека)
    if (sess.status === "awaiting_proof") {
      const createdMs = parseIsoMs(sess.created_at);
      if (Number.isFinite(createdMs) && nowMs - createdMs >= AWAITING_PROOF_TTL_MS) {
        if (sess.is_gift) {
          try {
            cancelGiftForPayment(sess.id);
          } catch (e) {
            console.error("[paymentLifecycle] cancel gift error:", e);
          }
        }
        archiveAndDeletePaymentSession(sess.id, "expired");
        res.expired_awaiting++;
        recordSystemLog({
          level: "info",
          category: "payments",
          source: "worker",
          action: "awaiting_proof_expired",
          message: `Протухшая заявка без чека ${sess.id} автоматически архивирована (expired)`,
          meta: { session_id: sess.id, kind: sess.kind, created_at: sess.created_at },
        });
      }
      continue;
    }

    // 3. Долгие pending_admin (> 2 ч, напоминание не чаще раза в 12 ч)
    if (sess.status === "pending_admin") {
      const pendingMs =
        parseIsoMs(sess.pending_admin_at) ||
        parseIsoMs(sess.updated_at) ||
        parseIsoMs(sess.created_at);
      if (!Number.isFinite(pendingMs) || nowMs - pendingMs < PENDING_ADMIN_REMINDER_AFTER_MS) {
        continue;
      }
      const lastReminder = parseIsoMs(sess.last_admin_reminder_at);
      if (Number.isFinite(lastReminder) && nowMs - lastReminder < PENDING_ADMIN_REMINDER_COOLDOWN_MS) {
        continue;
      }
      patchPaymentSessionMeta(sess.id, { last_admin_reminder_at: new Date(nowMs).toISOString() });
      res.reminded_pending_admin++;
      const waitedHours = Math.max(2, Math.floor((nowMs - pendingMs) / 3_600_000));
      await notify(
        `⏰ <b>Напоминание: заявка ожидает решения админа (${waitedHours} ч)</b>\n` +
          `Сессия: <code>${escHtml(sess.id)}</code>\n` +
          `Тип: <b>${escHtml(sess.kind)}</b> · TG ID: <code>${sess.tg_user_id}</code>`,
      );
    }
  }

  return res;
}

export function startPaymentSessionsLifecycleLoop(): void {
  if (lifecycleTimer) return;
  const tick = () => {
    if (lifecycleRunning) return;
    lifecycleRunning = true;
    void workerRegistry
      .wrapTick("paymentSessionsLifecycle", () => runPaymentSessionsLifecycleOnce())
      .catch((e) =>
        console.error("[paymentLifecycle] tick error:", e instanceof Error ? e.message : e),
      )
      .finally(() => {
        lifecycleRunning = false;
      });
  };
  lifecycleTimer = setInterval(tick, PAYMENT_LIFECYCLE_TICK_MS);
  lifecycleTimer.unref?.();
  console.log("[paymentLifecycle] worker started (every 5 min)");
}

export function stopPaymentSessionsLifecycleLoop(): void {
  if (lifecycleTimer) {
    clearInterval(lifecycleTimer);
    lifecycleTimer = null;
    workerRegistry.markStopped("paymentSessionsLifecycle");
  }
}
