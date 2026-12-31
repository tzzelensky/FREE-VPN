import { randomBytes } from "node:crypto";
import {
  mutate,
  normalizeSubscriptionShop,
  readStore,
} from "./store.js";
import type {
  PaymentPlanId,
  PaymentSessionRow,
  PdfReceiptUsageRow,
  ShopActivityRow,
  SubscriptionShopConfig,
} from "./types.js";

export function getPaymentSession(id: string): PaymentSessionRow | undefined {
  return readStore().payment_sessions.find((s) => s.id === id);
}

export function listPaymentSessions(): PaymentSessionRow[] {
  return readStore().payment_sessions.slice();
}

export function findAwaitingProofSessionByChat(tg_chat_id: number): PaymentSessionRow | undefined {
  return readStore().payment_sessions.find(
    (s) => s.tg_chat_id === tg_chat_id && s.status === "awaiting_proof",
  );
}

export function findPendingAdminSessionByChat(tg_chat_id: number): PaymentSessionRow | undefined {
  return readStore().payment_sessions.find(
    (s) => s.tg_chat_id === tg_chat_id && s.status === "pending_admin",
  );
}

/** Новая заявка: сбрасываем только незавершённый awaiting_proof этого чата.
 *  pending_admin оставляем — клиент может оплатить несколько подписок подряд. */
export function startPaymentAwaitingProof(
  tg_chat_id: number,
  tg_user_id: number,
  plan_id: PaymentPlanId,
  kind: "subscription" | "topup" | "test" | "white_lists" | "device_slot" | "combo" | "bulk_subscription_renewal" = "subscription",
  target_user_id?: number,
  new_subscription_name?: string,
  tgProfile?: { username?: string; first_name?: string },
  referralMeta?: {
    inviter_user_id?: number;
    discount_percent?: number;
    roulette_discount_percent?: number;
    roulette_discount_spin_id?: number;
  },
  combo_offer_id?: string,
  duration_months?: 1 | 3 | 6 | 12,
  is_gift?: boolean,
  target_user_ids?: number[],
): string {
  const id = randomBytes(8).toString("hex");
  const un = (tgProfile?.username ?? "").trim().replace(/^@/, "");
  const fn = (tgProfile?.first_name ?? "").trim();
  mutate((store) => {
    const prev = store.payment_sessions ?? [];
    const dropped = prev.filter((s) => s.tg_chat_id === tg_chat_id && s.status === "awaiting_proof");
    const droppedIds = new Set(dropped.map((s) => s.id));
    if (droppedIds.size > 0) {
      // Orphan reserved промо не должны блокировать лимиты после сброса awaiting_proof.
      store.promo_code_usages = (store.promo_code_usages ?? []).filter((r) => {
        if (!r.session_id || !droppedIds.has(r.session_id)) return true;
        if (r.status === "applied") return true;
        return false;
      });
    }
    store.payment_sessions = prev.filter(
      (s) => !(s.tg_chat_id === tg_chat_id && s.status === "awaiting_proof"),
    );
    const validTargetIds = Array.isArray(target_user_ids)
      ? target_user_ids
          .map((x) => Math.floor(Number(x)))
          .filter((x) => Number.isFinite(x) && x > 0)
      : undefined;
    store.payment_sessions.push({
      id,
      tg_chat_id,
      tg_user_id,
      ...(target_user_id && target_user_id > 0 ? { target_user_id: Math.floor(target_user_id) } : {}),
      ...(validTargetIds && validTargetIds.length > 0 ? { target_user_ids: validTargetIds } : {}),
      ...(new_subscription_name && String(new_subscription_name).trim()
        ? { new_subscription_name: String(new_subscription_name).trim().slice(0, 25) }
        : {}),
      kind,
      plan_id,
      ...(combo_offer_id && String(combo_offer_id).trim() ? { combo_offer_id: String(combo_offer_id).trim() } : {}),
      created_at: new Date().toISOString(),
      status: "awaiting_proof",
      ...(un ? { tg_username: un } : {}),
      ...(fn ? { tg_first_name: fn } : {}),
      ...(referralMeta?.inviter_user_id && referralMeta.inviter_user_id > 0
        ? { referral_inviter_user_id: Math.floor(referralMeta.inviter_user_id) }
        : {}),
      ...(Number.isFinite(Number(referralMeta?.discount_percent))
        ? { referral_discount_percent: Math.max(0, Math.floor(Number(referralMeta?.discount_percent))) }
        : {}),
      ...(Number.isFinite(Number(referralMeta?.roulette_discount_percent)) &&
      Number(referralMeta?.roulette_discount_percent) > 0
        ? { roulette_discount_percent: Math.floor(Number(referralMeta?.roulette_discount_percent)) }
        : {}),
      ...(Number.isFinite(Number(referralMeta?.roulette_discount_spin_id)) &&
      Number(referralMeta?.roulette_discount_spin_id) > 0
        ? { roulette_discount_spin_id: Math.floor(Number(referralMeta?.roulette_discount_spin_id)) }
        : {}),
      ...(duration_months && [1, 3, 6, 12].includes(duration_months) ? { duration_months } : {}),
      ...(is_gift ? { is_gift: true } : {}),
    });
  });
  return id;
}

export function markPaymentSessionPendingAdmin(sessionId: string, proof_file_id: string): boolean {
  let ok = false;
  mutate((store) => {
    const rows = store.payment_sessions ?? [];
    const i = rows.findIndex((s) => s.id === sessionId && s.status === "awaiting_proof");
    if (i === -1) return;
    const now = new Date().toISOString();
    rows[i] = { ...rows[i]!, status: "pending_admin", proof_file_id, pending_admin_at: now, updated_at: now };
    ok = true;
  });
  return ok;
}

/** Атомарно забирает pending_admin → confirming, чтобы параллельный pok: не начислил дважды. */
export function claimPaymentSessionForProcessing(sessionId: string): PaymentSessionRow | undefined {
  let out: PaymentSessionRow | undefined;
  mutate((store) => {
    const rows = store.payment_sessions ?? [];
    const i = rows.findIndex((s) => s.id === sessionId && s.status === "pending_admin");
    if (i === -1) return;
    const now = new Date().toISOString();
    const next: PaymentSessionRow = { ...rows[i]!, status: "confirming", confirming_since: now, updated_at: now };
    rows[i] = next;
    out = next;
  });
  return out;
}

/** Атомарно забирает awaiting_proof или pending_admin → confirming для ручного подтверждения админом из панели. */
export function claimPaymentSessionForAdminConfirm(
  sessionId: string,
): { session: PaymentSessionRow; previousStatus: "awaiting_proof" | "pending_admin" } | undefined {
  let out: { session: PaymentSessionRow; previousStatus: "awaiting_proof" | "pending_admin" } | undefined;
  mutate((store) => {
    const rows = store.payment_sessions ?? [];
    const i = rows.findIndex(
      (s) => s.id === sessionId && (s.status === "pending_admin" || s.status === "awaiting_proof"),
    );
    if (i === -1) return;
    const prev = rows[i]!;
    const previousStatus = prev.status === "pending_admin" ? "pending_admin" : "awaiting_proof";
    const now = new Date().toISOString();
    const next: PaymentSessionRow = { ...prev, status: "confirming", confirming_since: now, updated_at: now };
    rows[i] = next;
    out = { session: next, previousStatus };
  });
  return out;
}

export function revertConfirmingSessionToStatus(
  sessionId: string,
  previousStatus: "awaiting_proof" | "pending_admin",
  lastError?: string,
): boolean {
  let ok = false;
  mutate((store) => {
    const rows = store.payment_sessions ?? [];
    const i = rows.findIndex((s) => s.id === sessionId && s.status === "confirming");
    if (i === -1) return;
    const now = new Date().toISOString();
    const { confirming_since: _dropConfirming, ...rest } = rows[i]!;
    rows[i] = {
      ...rest,
      status: previousStatus,
      updated_at: now,
      ...(previousStatus === "pending_admin" && !rest.pending_admin_at ? { pending_admin_at: now } : {}),
      ...(lastError !== undefined ? { last_error: String(lastError).slice(0, 500) } : {}),
    };
    ok = true;
  });
  return ok;
}

/** Обновляет вспомогательные метаданные сессии оплаты (ошибка, счётчики ретраев, напоминания). */
export function patchPaymentSessionMeta(
  sessionId: string,
  patch: Partial<
    Pick<
      PaymentSessionRow,
      | "updated_at"
      | "confirming_since"
      | "pending_admin_at"
      | "auto_retry_count"
      | "receipt_retry_count"
      | "last_error"
      | "last_admin_reminder_at"
    >
  >,
): boolean {
  let ok = false;
  mutate((store) => {
    const rows = store.payment_sessions ?? [];
    const i = rows.findIndex((s) => s.id === sessionId);
    if (i === -1) return;
    const now = new Date().toISOString();
    rows[i] = {
      ...rows[i]!,
      ...patch,
      updated_at: patch.updated_at ?? now,
      ...(patch.last_error !== undefined ? { last_error: String(patch.last_error).slice(0, 500) } : {}),
    };
    ok = true;
  });
  return ok;
}

/** Помечает сессию как инвойс Telegram Stars с конкретной суммой. */
export function markPaymentSessionStars(sessionId: string, starsAmount: number): boolean {
  let ok = false;
  mutate((store) => {
    const rows = store.payment_sessions ?? [];
    const i = rows.findIndex((s) => s.id === sessionId && s.status === "awaiting_proof");
    if (i === -1) return;
    rows[i] = {
      ...rows[i]!,
      provider: "stars",
      stars_amount: Math.max(1, Math.floor(Number(starsAmount) || 0)),
    };
    ok = true;
  });
  return ok;
}

/** Атомарно переводит stars-сессию awaiting_proof → confirming (после successful_payment). */
export function claimStarsPaymentSession(sessionId: string): PaymentSessionRow | undefined {
  let out: PaymentSessionRow | undefined;
  mutate((store) => {
    const rows = store.payment_sessions ?? [];
    const i = rows.findIndex(
      (s) => s.id === sessionId && s.status === "awaiting_proof" && s.provider === "stars",
    );
    if (i === -1) return;
    const now = new Date().toISOString();
    const next: PaymentSessionRow = { ...rows[i]!, status: "confirming", confirming_since: now, updated_at: now };
    rows[i] = next;
    out = next;
  });
  return out;
}

export function deletePaymentSession(sessionId: string): void {
  mutate((store) => {
    store.payment_sessions = (store.payment_sessions ?? []).filter((s) => s.id !== sessionId);
  });
}

/** Проверяет, есть ли уже заявка в pending_admin/confirming с одноразовой скидкой рулетки или реферала. */
export function hasPendingSessionWithDiscount(
  tg_user_id: number,
  kind: "roulette" | "referral",
): boolean {
  const uid = Math.floor(Number(tg_user_id));
  if (!Number.isFinite(uid) || uid <= 0) return false;
  return (readStore().payment_sessions ?? []).some((s) => {
    if (s.tg_user_id !== uid) return false;
    if (s.status !== "pending_admin" && s.status !== "confirming") return false;
    return kind === "roulette"
      ? (s.roulette_discount_percent ?? 0) > 0
      : (s.referral_discount_percent ?? 0) > 0;
  });
}

export function appendShopActivity(
  input: Omit<ShopActivityRow, "id" | "created_at"> & { created_at?: string },
): ShopActivityRow {
  const row: ShopActivityRow = {
    id: randomBytes(8).toString("hex"),
    kind:
      input.kind === "topup"
        ? "topup"
        : input.kind === "test"
          ? "test"
          : input.kind === "white_lists"
            ? "white_lists"
            : input.kind === "device_slot"
              ? "device_slot"
              : input.kind === "combo"
                ? "combo"
                : "subscription",
    user_id: Math.max(1, Math.floor(Number(input.user_id) || 1)),
    user_name: String(input.user_name ?? "").trim() || `#${Math.max(1, Math.floor(Number(input.user_id) || 1))}`,
    plan_id: Number(input.plan_id) === 2 ? 2 : Number(input.plan_id) === 3 ? 3 : 1,
    plan_title: String(input.plan_title ?? "").trim() || "План",
    ...(input.total_gb != null ? { total_gb: Math.max(0, Math.floor(Number(input.total_gb) || 0)) } : {}),
    ...(input.days != null ? { days: Math.max(0, Math.floor(Number(input.days) || 0)) } : {}),
    ...(input.add_gb != null ? { add_gb: Math.max(0, Math.floor(Number(input.add_gb) || 0)) } : {}),
    ...(input.duration_months != null ? { duration_months: Math.max(1, Math.floor(Number(input.duration_months) || 1)) } : {}),
    created_at: String(input.created_at ?? new Date().toISOString()),
  };
  mutate((store) => {
    const rows = store.shop_activity_log ?? [];
    // Храним ограниченный хвост, чтобы JSON не разрастался бесконечно.
    const next = [...rows, row];
    store.shop_activity_log = next.slice(-2000);
  });
  return row;
}

export function listShopActivity(): ShopActivityRow[] {
  const rows = readStore().shop_activity_log ?? [];
  return [...rows].sort((a, b) => {
    const ta = Date.parse(a.created_at);
    const tb = Date.parse(b.created_at);
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });
}

export function getSubscriptionShop(): SubscriptionShopConfig {
  return normalizeSubscriptionShop(readStore().subscription_shop);
}

export function setSubscriptionShop(config: SubscriptionShopConfig): void {
  mutate((store) => {
    store.subscription_shop = normalizeSubscriptionShop(config);
  });
}

export function hasUsedTestSubscription(tgUserId: number): boolean {
  const ids = readStore().test_subscription_used_tg_ids ?? [];
  return ids.includes(Math.floor(tgUserId));
}

/** Атомарно помечает тест как использованный. false — уже был claim. */
export function tryClaimTestSubscriptionSlot(tgUserId: number): boolean {
  const id = Math.floor(tgUserId);
  if (!Number.isFinite(id) || id <= 0) return false;
  let claimed = false;
  mutate((store) => {
    const prev = store.test_subscription_used_tg_ids ?? [];
    if (prev.includes(id)) return;
    store.test_subscription_used_tg_ids = [...prev, id];
    claimed = true;
  });
  return claimed;
}

export function releaseTestSubscriptionSlot(tgUserId: number): void {
  const id = Math.floor(tgUserId);
  if (!Number.isFinite(id) || id <= 0) return;
  mutate((store) => {
    store.test_subscription_used_tg_ids = (store.test_subscription_used_tg_ids ?? []).filter((x) => x !== id);
  });
}

export function markTestSubscriptionUsed(tgUserId: number): void {
  tryClaimTestSubscriptionSlot(tgUserId);
}

/** Сброс «тест уже брали»: оставить блок только тем, у кого есть/была подписка за последние 30 дней. */
export function resetTestSubscriptionUsedFlags(
  keepTgIds: Iterable<number>,
): { before: number; after: number; cleared: number } {
  const keep = new Set<number>();
  for (const raw of keepTgIds) {
    const id = Math.floor(Number(raw));
    if (Number.isFinite(id) && id > 0) keep.add(id);
  }
  let before = 0;
  let after = 0;
  mutate((store) => {
    const prev = store.test_subscription_used_tg_ids ?? [];
    before = prev.length;
    const next = prev.filter((id) => keep.has(Math.floor(Number(id)) || 0));
    store.test_subscription_used_tg_ids = next;
    after = next.length;
  });
  return { before, after, cleared: Math.max(0, before - after) };
}

const MAX_PDF_RECEIPT_USAGES = 10_000;

export function listPdfReceiptUsages(limit = 100): PdfReceiptUsageRow[] {
  const rows = readStore().pdf_receipt_usages ?? [];
  return [...rows].reverse().slice(0, Math.max(1, Math.min(1000, limit)));
}

export function findPdfReceiptUsage(opts: { txKey?: string; fileSha256?: string }): PdfReceiptUsageRow | undefined {
  const rows = readStore().pdf_receipt_usages ?? [];
  const txKey = String(opts.txKey ?? "").trim();
  const sha = String(opts.fileSha256 ?? "").trim().toLowerCase();
  return rows.find(
    (u) => (txKey && u.tx_key === txKey) || (sha && u.file_sha256 && u.file_sha256 === sha),
  );
}

/**
 * Атомарно переводит awaiting_proof → confirming и фиксирует номер транзакции + SHA-256 PDF-чека,
 * чтобы параллельный или повторный чек не мог активировать подписку дважды.
 */
export function claimAwaitingSessionAndPdfTx(input: {
  sessionId: string;
  proofFileId: string;
  txKey: string;
  txId: string;
  bank: string;
  bankLabel?: string;
  source?: "pdf" | "screenshot";
  needsAdminReview?: boolean;
  fileSha256: string;
  tgUserId: number;
  amountRub: number;
  receiptAt: string;
}):
  | { ok: true; session: PaymentSessionRow }
  | { ok: false; reason: "session_not_found" | "duplicate" | "review_rate_limited"; existing?: PdfReceiptUsageRow } {
  let result:
    | { ok: true; session: PaymentSessionRow }
    | { ok: false; reason: "session_not_found" | "duplicate" | "review_rate_limited"; existing?: PdfReceiptUsageRow } = {
    ok: false,
    reason: "session_not_found",
  };
  mutate((store) => {
    const rows = store.payment_sessions ?? [];
    const i = rows.findIndex((s) => s.id === input.sessionId && s.status === "awaiting_proof");
    if (i === -1) {
      result = { ok: false, reason: "session_not_found" };
      return;
    }
    const usages = store.pdf_receipt_usages ?? [];
    const existing = usages.find(
      (u) =>
        u.tx_key === input.txKey ||
        (input.fileSha256 && u.file_sha256 && u.file_sha256 === input.fileSha256),
    );
    if (existing) {
      result = { ok: false, reason: "duplicate", existing };
      return;
    }
    // Защита от replay пересохранённых/обрезанных скриншотов без номера транзакции или даты:
    // не более 1 автоподтверждения с needsAdminReview на пользователя за 24 часа, далее — ручная проверка.
    if (input.needsAdminReview) {
      const cutoffMs = Date.now() - 24 * 60 * 60_000;
      const recentReview = usages.find((u) => {
        if (!u.needs_admin_review || u.tg_user_id !== input.tgUserId) return false;
        const ts = Date.parse(u.used_at);
        return Number.isFinite(ts) && ts >= cutoffMs;
      });
      if (recentReview) {
        result = { ok: false, reason: "review_rate_limited", existing: recentReview };
        return;
      }
    }
    const nextSess: PaymentSessionRow = {
      ...rows[i]!,
      status: "confirming",
      proof_file_id: input.proofFileId,
    };
    rows[i] = nextSess;
    const nextUsage: PdfReceiptUsageRow = {
      tx_key: input.txKey,
      tx_id: input.txId,
      bank: input.bank,
      ...(input.bankLabel ? { bank_label: input.bankLabel } : {}),
      ...(input.source ? { source: input.source } : {}),
      ...(input.needsAdminReview ? { needs_admin_review: true } : {}),
      file_sha256: input.fileSha256,
      session_id: input.sessionId,
      tg_user_id: input.tgUserId,
      amount_rub: input.amountRub,
      receipt_at: input.receiptAt,
      used_at: new Date().toISOString(),
    };
    store.pdf_receipt_usages = [...usages, nextUsage].slice(-MAX_PDF_RECEIPT_USAGES);
    result = { ok: true, session: nextSess };
  });
  return result;
}

export function releasePdfTxClaim(txKey: string, sessionId: string): void {
  mutate((store) => {
    store.pdf_receipt_usages = (store.pdf_receipt_usages ?? []).filter(
      (u) => !(u.tx_key === txKey && u.session_id === sessionId),
    );
  });
}

export function revertConfirmingSessionToAwaiting(sessionId: string): boolean {
  let ok = false;
  mutate((store) => {
    const rows = store.payment_sessions ?? [];
    const i = rows.findIndex((s) => s.id === sessionId && s.status === "confirming");
    if (i === -1) return;
    const { proof_file_id: _dropped, confirming_since: _dropConfirming, ...rest } = rows[i]!;
    rows[i] = { ...rest, status: "awaiting_proof", updated_at: new Date().toISOString() };
    ok = true;
  });
  return ok;
}

