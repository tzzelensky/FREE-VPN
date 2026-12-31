import { randomBytes } from "node:crypto";
import { normalizePromoCodeText, normalizePromoDurationMonths } from "../stores/promoStore.js";
import { listPaymentSessionLogs } from "../paymentSessionLogStore.js";
import { findUsersByTelegramChatId, getUser, updateUserRow } from "./users.js";
import {
  extendExpiryMs,
  mutate,
  readStore,
} from "./store.js";
import type { PaymentSessionRow, PromoCodeRow, PromoCodeSource, PromoCodeUsageRow, UserRow } from "./types.js";

export function listPromoCodes(): PromoCodeRow[] {
  const rows = readStore().promo_codes ?? [];
  return [...rows].sort((a, b) => {
    const ta = Date.parse(a.created_at);
    const tb = Date.parse(b.created_at);
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });
}

export function getPromoCodeByText(code: string): PromoCodeRow | undefined {
  const key = normalizePromoCodeText(code);
  if (!key) return undefined;
  return listPromoCodes().find((p) => p.code === key);
}

export function getPromoCodeById(id: string): PromoCodeRow | undefined {
  const key = String(id ?? "").trim();
  if (!key) return undefined;
  return listPromoCodes().find((p) => p.id === key);
}

export function findPromoCodeUsageBySessionId(sessionId: string): PromoCodeUsageRow | undefined {
  const sid = String(sessionId ?? "").trim();
  if (!sid) return undefined;
  return (readStore().promo_code_usages ?? []).find((r) => r.session_id === sid);
}

export function releasePromoCodeUsageBySessionId(sessionId: string): boolean {
  const sid = String(sessionId ?? "").trim();
  if (!sid) return false;
  let removed = false;
  mutate((store) => {
    const rows = store.promo_code_usages ?? [];
    const next = rows.filter((r) => {
      if (r.session_id !== sid) return true;
      if (r.status === "applied") return true; // уже подтверждённый usage не откатываем
      removed = true;
      return false;
    });
    store.promo_code_usages = next;
  });
  return removed;
}

export function markPromoCodeUsageAppliedBySessionId(sessionId: string): void {
  const sid = String(sessionId ?? "").trim();
  if (!sid) return;
  mutate((store) => {
    const rows = store.promo_code_usages ?? [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      if (row.session_id === sid && row.status !== "error") {
        rows[i] = { ...row, status: "applied" };
      }
    }
  });
}

/** Проверяет, является ли промокод одноразовым для пользователя (по флагу или лимиту). */
export function isOneTimePromoCode(promo: PromoCodeRow): boolean {
  return (
    promo.one_time_per_user === true ||
    promo.first_purchase_only === true ||
    promo.new_users_only === true ||
    (Number.isFinite(promo.max_uses_per_user) && promo.max_uses_per_user! <= 1) ||
    (Number.isFinite(promo.max_uses_total) && promo.max_uses_total! <= 1)
  );
}

/**
 * Проверяет, есть ли у пользователя другая сессия с этим промокодом,
 * которая прямо сейчас находится в статусе confirming (уже оплачена/активируется).
 */
export function hasOtherConfirmingSessionForPromoUser(
  promoId: string,
  tgUserId: number,
  excludeSessionId?: string,
): boolean {
  const uid = Math.floor(Number(tgUserId));
  const pid = String(promoId ?? "").trim();
  if (!pid || !Number.isFinite(uid) || uid <= 0) return false;
  const sessions = readStore().payment_sessions ?? [];
  const usages = readStore().promo_code_usages ?? [];
  return usages.some((u) => {
    if (u.promo_id !== pid || u.tg_user_id !== uid) return false;
    if (excludeSessionId && u.session_id === excludeSessionId) return false;
    const sess = sessions.find((s) => s.id === u.session_id);
    return sess && sess.status === "confirming";
  });
}

/**
 * Находит сессии в статусе awaiting_proof / pending_admin для данного пользователя,
 * где зарезервирован указанный promo_id.
 */
export function findPendingSessionIdsForPromoUser(
  promoId: string,
  tgUserId: number,
  excludeSessionId?: string,
): string[] {
  const uid = Math.floor(Number(tgUserId));
  const pid = String(promoId ?? "").trim();
  if (!pid || !Number.isFinite(uid) || uid <= 0) return [];
  const sessions = readStore().payment_sessions ?? [];
  const usages = readStore().promo_code_usages ?? [];
  const pendingSessionIds = new Set(
    sessions
      .filter((s) => s.tg_user_id === uid && (s.status === "awaiting_proof" || s.status === "pending_admin"))
      .map((s) => s.id),
  );
  const matched = usages
    .filter(
      (u) =>
        u.promo_id === pid &&
        u.tg_user_id === uid &&
        u.status === "reserved" &&
        Boolean(u.session_id) &&
        pendingSessionIds.has(u.session_id!) &&
        (!excludeSessionId || u.session_id !== excludeSessionId),
    )
    .map((u) => u.session_id!);
  return [...new Set(matched)];
}

export function createPromoCode(input: {
  name: string;
  code: string;
  type?: PromoCodeRow["type"];
  discount_percent: number;
  discount_rub?: number;
  gift_gb?: number;
  gift_days?: number;
  one_time_per_user: boolean;
  max_uses_total?: number;
  max_uses_per_user?: number;
  first_purchase_only?: boolean;
  new_users_only?: boolean;
  without_subscriptions_only?: boolean;
  apply_plan_ids?: number[];
  apply_duration_months?: number[];
  admin_note?: string;
  active?: boolean;
  valid_until?: string;
  bound_tg_user_id?: number;
  source?: PromoCodeSource;
  source_ref?: string;
}): PromoCodeRow {
  const name = String(input.name ?? "").trim();
  const code = normalizePromoCodeText(input.code);
  if (!name) throw new Error("promo_name_required");
  if (!code) throw new Error("promo_code_required");
  if (!/^[\p{L}\p{N}_-]{3,40}$/u.test(code)) throw new Error("promo_code_invalid");
  const typeRaw = String(input.type ?? "percent").trim().toLowerCase();
  const type: PromoCodeRow["type"] =
    typeRaw === "rub" || typeRaw === "gb" || typeRaw === "days" || typeRaw === "percent"
      ? (typeRaw as PromoCodeRow["type"])
      : "percent";
  const discountPercent = Math.min(100, Math.max(0, Math.floor(Number(input.discount_percent) || 0)));
  const discountRub = Math.max(0, Math.floor(Number(input.discount_rub) || 0));
  const giftGb = Math.max(0, Math.floor(Number(input.gift_gb) || 0));
  const giftDays = Math.max(0, Math.floor(Number(input.gift_days) || 0));
  if (type === "percent" && (discountPercent < 1 || discountPercent > 100)) throw new Error("promo_discount_invalid");
  if (type === "rub" && discountRub <= 0) throw new Error("promo_discount_rub_invalid");
  if (type === "gb" && giftGb <= 0) throw new Error("promo_gb_invalid");
  if (type === "days" && giftDays <= 0) throw new Error("promo_days_invalid");
  const maxUsesTotalRaw = Math.floor(Number(input.max_uses_total));
  const maxUsesPerUserRaw = Math.floor(Number(input.max_uses_per_user));
  if (Number.isFinite(maxUsesTotalRaw) && maxUsesTotalRaw > 0 && maxUsesTotalRaw < 1) throw new Error("promo_max_uses_total_invalid");
  const maxUsesPerUser = Number.isFinite(maxUsesPerUserRaw) && maxUsesPerUserRaw >= 1 ? maxUsesPerUserRaw : 1;
  const applyPlanIdsIn = Array.isArray(input.apply_plan_ids) ? input.apply_plan_ids : [];
  const applyPlanIds = [...new Set(applyPlanIdsIn.map((x) => Math.floor(Number(x))).filter((x) => Number.isFinite(x) && x > 0))];
  const applyDurationMonths = normalizePromoDurationMonths(input.apply_duration_months);
  const validUntil = String(input.valid_until ?? "").trim();
  if (validUntil) {
    const expiryMs = Date.parse(validUntil);
    if (!Number.isFinite(expiryMs) || expiryMs < Date.now()) throw new Error("promo_valid_until_past");
  }
  let out: PromoCodeRow | undefined;
  mutate((store) => {
    const rows = store.promo_codes ?? [];
    if (rows.some((r) => r.code === code)) throw new Error("promo_code_exists");
    out = {
      id: randomBytes(8).toString("hex"),
      name,
      code,
      type,
      discount_percent: discountPercent,
      discount_rub: discountRub,
      gift_gb: giftGb,
      gift_days: giftDays,
      one_time_per_user: input.one_time_per_user === true,
      ...(Number.isFinite(maxUsesTotalRaw) && maxUsesTotalRaw >= 1 ? { max_uses_total: maxUsesTotalRaw } : {}),
      max_uses_per_user: maxUsesPerUser,
      first_purchase_only: input.first_purchase_only === true,
      new_users_only: input.new_users_only === true,
      without_subscriptions_only: input.without_subscriptions_only === true,
      ...(applyPlanIds.length > 0 ? { apply_plan_ids: applyPlanIds } : {}),
      ...(applyDurationMonths.length > 0 ? { apply_duration_months: applyDurationMonths } : {}),
      ...(String(input.admin_note ?? "").trim() ? { admin_note: String(input.admin_note ?? "").trim().slice(0, 500) } : {}),
      ...(Number.isFinite(Number(input.bound_tg_user_id)) && Number(input.bound_tg_user_id) > 0
        ? { bound_tg_user_id: Math.floor(Number(input.bound_tg_user_id)) }
        : {}),
      ...(input.source ? { source: input.source } : {}),
      ...(String(input.source_ref ?? "").trim() ? { source_ref: String(input.source_ref).trim().slice(0, 120) } : {}),
      active: input.active !== false,
      valid_until: validUntil,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    store.promo_codes = [out!, ...rows];
  });
  return out!;
}

export function updatePromoCode(
  promoId: string,
  patch: Partial<{
    name: string;
    code: string;
    type: PromoCodeRow["type"];
    discount_percent: number;
    discount_rub: number;
    gift_gb: number;
    gift_days: number;
    one_time_per_user: boolean;
    max_uses_total: number;
    max_uses_per_user: number;
    first_purchase_only: boolean;
    new_users_only: boolean;
    without_subscriptions_only: boolean;
    apply_plan_ids: number[];
    apply_duration_months: number[];
    admin_note: string;
    active: boolean;
    valid_until: string;
  }>,
): PromoCodeRow | undefined {
  const id = String(promoId ?? "").trim();
  if (!id) return undefined;
  let out: PromoCodeRow | undefined;
  mutate((store) => {
    const rows = store.promo_codes ?? [];
    const idx = rows.findIndex((p) => p.id === id);
    if (idx === -1) return;
    const cur = rows[idx]!;
    const nextName = patch.name !== undefined ? String(patch.name).trim() : cur.name;
    const nextCode = patch.code !== undefined ? normalizePromoCodeText(patch.code) : cur.code;
    if (!nextName) throw new Error("promo_name_required");
    if (!nextCode) throw new Error("promo_code_required");
    if (!/^[\p{L}\p{N}_-]{3,40}$/u.test(nextCode)) throw new Error("promo_code_invalid");
    if (rows.some((r, i) => i !== idx && r.code === nextCode)) throw new Error("promo_code_exists");
    const nextTypeRaw = String(patch.type ?? cur.type).trim().toLowerCase();
    const nextType: PromoCodeRow["type"] =
      nextTypeRaw === "rub" || nextTypeRaw === "gb" || nextTypeRaw === "days" || nextTypeRaw === "percent"
        ? (nextTypeRaw as PromoCodeRow["type"])
        : "percent";
    const nextDiscountPercent =
      patch.discount_percent !== undefined ? Math.min(100, Math.max(0, Math.floor(Number(patch.discount_percent) || 0))) : cur.discount_percent;
    const nextDiscountRub =
      patch.discount_rub !== undefined ? Math.max(0, Math.floor(Number(patch.discount_rub) || 0)) : cur.discount_rub;
    const nextGiftGb = patch.gift_gb !== undefined ? Math.max(0, Math.floor(Number(patch.gift_gb) || 0)) : cur.gift_gb;
    const nextGiftDays = patch.gift_days !== undefined ? Math.max(0, Math.floor(Number(patch.gift_days) || 0)) : cur.gift_days;
    if (nextType === "percent" && (nextDiscountPercent < 1 || nextDiscountPercent > 100)) throw new Error("promo_discount_invalid");
    if (nextType === "rub" && nextDiscountRub <= 0) throw new Error("promo_discount_rub_invalid");
    if (nextType === "gb" && nextGiftGb <= 0) throw new Error("promo_gb_invalid");
    if (nextType === "days" && nextGiftDays <= 0) throw new Error("promo_days_invalid");
    const nextMaxUsesTotalRaw =
      patch.max_uses_total !== undefined ? Math.floor(Number(patch.max_uses_total)) : cur.max_uses_total ?? Number.NaN;
    if (patch.max_uses_total !== undefined && Number.isFinite(nextMaxUsesTotalRaw) && nextMaxUsesTotalRaw < 1) {
      throw new Error("promo_max_uses_total_invalid");
    }
    const nextMaxUsesPerUser =
      patch.max_uses_per_user !== undefined
        ? Math.max(1, Math.floor(Number(patch.max_uses_per_user) || 1))
        : Math.max(1, Math.floor(Number(cur.max_uses_per_user) || 1));
    const applyPlanIdsIn = patch.apply_plan_ids !== undefined ? patch.apply_plan_ids : cur.apply_plan_ids ?? [];
    const applyPlanIds = [...new Set(applyPlanIdsIn.map((x: unknown) => Math.floor(Number(x))).filter((x: number) => Number.isFinite(x) && x > 0))];
    const applyDurationMonths = normalizePromoDurationMonths(patch.apply_duration_months !== undefined ? patch.apply_duration_months : cur.apply_duration_months ?? []);
    const nextValidUntil =
      patch.valid_until !== undefined ? String(patch.valid_until ?? "").trim() : String(cur.valid_until ?? "").trim();
    if (nextValidUntil) {
      const expiryMs = Date.parse(nextValidUntil);
      if (!Number.isFinite(expiryMs) || expiryMs < Date.now()) throw new Error("promo_valid_until_past");
    }
    out = {
      id: cur.id,
      name: nextName,
      code: nextCode,
      type: nextType,
      discount_percent: nextDiscountPercent,
      discount_rub: nextDiscountRub,
      gift_gb: nextGiftGb,
      gift_days: nextGiftDays,
      one_time_per_user: patch.one_time_per_user !== undefined ? patch.one_time_per_user === true : cur.one_time_per_user,
      ...(Number.isFinite(nextMaxUsesTotalRaw) && nextMaxUsesTotalRaw >= 1 ? { max_uses_total: nextMaxUsesTotalRaw } : {}),
      max_uses_per_user: nextMaxUsesPerUser,
      first_purchase_only: patch.first_purchase_only !== undefined ? patch.first_purchase_only === true : cur.first_purchase_only,
      new_users_only: patch.new_users_only !== undefined ? patch.new_users_only === true : cur.new_users_only,
      without_subscriptions_only:
        patch.without_subscriptions_only !== undefined
          ? patch.without_subscriptions_only === true
          : cur.without_subscriptions_only === true,
      ...(applyPlanIds.length > 0 ? { apply_plan_ids: applyPlanIds } : {}),
      ...(applyDurationMonths.length > 0 ? { apply_duration_months: applyDurationMonths } : {}),
      ...(patch.admin_note !== undefined
        ? (String(patch.admin_note ?? "").trim() ? { admin_note: String(patch.admin_note ?? "").trim().slice(0, 500) } : {})
        : cur.admin_note
          ? { admin_note: cur.admin_note }
          : {}),
      ...(cur.bound_tg_user_id != null && cur.bound_tg_user_id > 0 ? { bound_tg_user_id: cur.bound_tg_user_id } : {}),
      ...(cur.source ? { source: cur.source } : {}),
      ...(cur.source_ref ? { source_ref: cur.source_ref } : {}),
      active: patch.active !== undefined ? patch.active === true : cur.active,
      valid_until: nextValidUntil,
      created_at: cur.created_at,
      updated_at: new Date().toISOString(),
    };
    rows[idx] = out!;
    store.promo_codes = rows;
  });
  return out;
}

export function deletePromoCode(promoId: string): boolean {
  const id = String(promoId ?? "").trim();
  if (!id) return false;
  let removed = false;
  mutate((store) => {
    const before = (store.promo_codes ?? []).length;
    store.promo_codes = (store.promo_codes ?? []).filter((p) => p.id !== id);
    store.promo_code_usages = (store.promo_code_usages ?? []).filter((u) => u.promo_id !== id);
    removed = (store.promo_codes ?? []).length !== before;
  });
  return removed;
}

export function listPromoCodeUsages(promoId: string): PromoCodeUsageRow[] {
  const rows = readStore().promo_code_usages ?? [];
  return rows
    .filter((r) => r.promo_id === promoId)
    .sort((a, b) => {
      const ta = Date.parse(a.applied_at);
      const tb = Date.parse(b.applied_at);
      return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
    });
}

/** TTL «живого» reserved без сессии (мс). */
const PROMO_RESERVED_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Usage учитывается в лимитах только если applied либо reserved привязан к живой
 * payment-сессии (awaiting_proof / pending_admin / confirming). Orphan reserved — нет.
 */
export function promoUsageCountsTowardLimit(
  row: PromoCodeUsageRow,
  sessions?: PaymentSessionRow[],
  nowMs = Date.now(),
): boolean {
  const status = String(row.status ?? "");
  if (status === "applied") return true;
  if (status !== "reserved") return false;
  const sid = String(row.session_id ?? "").trim();
  const sessList = sessions ?? readStore().payment_sessions ?? [];
  if (sid) {
    const sess = sessList.find((s) => s.id === sid);
    if (sess && (sess.status === "awaiting_proof" || sess.status === "pending_admin" || sess.status === "confirming")) {
      return true;
    }
    return false;
  }
  const created = Date.parse(String(row.applied_at || row.created_at || ""));
  if (Number.isFinite(created) && nowMs - created < PROMO_RESERVED_TTL_MS) return true;
  return false;
}

export function countPromoUsagesTowardLimit(promoId: string): number {
  const sessions = readStore().payment_sessions ?? [];
  return (readStore().promo_code_usages ?? []).filter(
    (r) => r.promo_id === promoId && promoUsageCountsTowardLimit(r, sessions),
  ).length;
}

export function hasPromoCodeUsageByUser(
  promoId: string,
  tgUserId: number,
  excludeSessionId?: string,
): boolean {
  const uid = Math.floor(Number(tgUserId));
  const pid = String(promoId ?? "").trim();
  if (!pid || !Number.isFinite(uid) || uid <= 0) return false;
  const sessions = readStore().payment_sessions ?? [];
  return (readStore().promo_code_usages ?? []).some((r) => {
    if (r.promo_id !== pid || r.tg_user_id !== uid) return false;
    if (excludeSessionId && r.session_id === excludeSessionId) return false;
    if (r.status === "applied") return true;
    if (r.status === "reserved" && r.session_id) {
      const sess = sessions.find((s) => s.id === r.session_id);
      if (sess && sess.status === "confirming") return true;
    }
    return false;
  });
}

export function validatePromoCodeForUser(
  code: string,
  tgUserId: number,
  options?: { excludeSessionId?: string },
): PromoCodeRow {
  const promo = getPromoCodeByText(code);
  if (!promo) throw new Error("promo_not_found");
  if (promo.active === false) throw new Error("promo_inactive");
  if (promo.valid_until) {
    const expiryMs = Date.parse(promo.valid_until);
    if (Number.isFinite(expiryMs) && Date.now() > expiryMs) throw new Error("promo_expired");
  }
  const uid = Math.floor(Number(tgUserId));
  if (!Number.isFinite(uid) || uid <= 0) throw new Error("promo_bad_user");
  const excludeId = options?.excludeSessionId;
  const sessions = readStore().payment_sessions ?? [];
  const userUsages = (readStore().promo_code_usages ?? []).filter(
    (r) =>
      r.promo_id === promo.id &&
      r.tg_user_id === uid &&
      (!excludeId || r.session_id !== excludeId) &&
      promoUsageCountsTowardLimit(r, sessions),
  );
  const allUsages = (readStore().promo_code_usages ?? []).filter(
    (r) =>
      r.promo_id === promo.id &&
      (!excludeId || r.session_id !== excludeId) &&
      promoUsageCountsTowardLimit(r, sessions),
  );
  if (promo.one_time_per_user && hasPromoCodeUsageByUser(promo.id, uid, excludeId)) {
    throw new Error("promo_already_used");
  }
  if (promo.max_uses_total && allUsages.length >= promo.max_uses_total) throw new Error("promo_limit_reached");
  if (userUsages.length >= Math.max(1, Math.floor(Number(promo.max_uses_per_user) || 1))) throw new Error("promo_user_limit_reached");
  if (promo.first_purchase_only && uid > 0) {
    const hadPromoPurchases = (readStore().promo_code_usages ?? []).some(
      (r) => r.tg_user_id === uid && r.status === "applied" && (!excludeId || r.session_id !== excludeId),
    );
    const hadPaidLogs = listPaymentSessionLogs({ status: "confirmed", limit: 2000 }).some(
      (l) => l.tg_user_id === uid && l.kind !== "test" && (!excludeId || l.id !== excludeId),
    );
    const hadNonTestSub = findUsersByTelegramChatId(uid).some(
      (u) => u.is_test_subscription !== 1 && !/^Тестовая подписка:/i.test(String(u.comment ?? "").trim()),
    );
    if (hadPromoPurchases || hadPaidLogs || hadNonTestSub) throw new Error("promo_first_purchase_only");
  }
  if (promo.new_users_only && uid > 0) {
    const hadNonTestSubscription = findUsersByTelegramChatId(uid).some((u) => u.is_test_subscription !== 1);
    if (hadNonTestSubscription) throw new Error("promo_new_users_only");
  }
  if (promo.without_subscriptions_only && uid > 0) {
    const now = Date.now();
    const windowMs = 30 * 86400000;
    const blocked = findUsersByTelegramChatId(uid)
      .filter((u) => u.is_test_subscription !== 1)
      .some((u) => {
        const expiry = Number(u.expiry_time) || 0;
        const activeNow = u.enable === 1 && (expiry <= 0 || expiry > now);
        if (activeNow) return true;
        if (expiry <= 0) return true; // unlimited / без срока — считаем «есть подписка»
        if (expiry > now - windowMs) return true; // истекла или действует в окне 30 дней
        return false;
      });
    if (blocked) throw new Error("promo_without_subscriptions");
  }
  if (promo.bound_tg_user_id != null && promo.bound_tg_user_id > 0 && promo.bound_tg_user_id !== uid) {
    throw new Error("promo_not_for_user");
  }
  return promo;
}

export function registerPromoCodeUsage(input: {
  code: string;
  tg_user_id: number;
  tg_username?: string;
  tg_first_name?: string;
  session_id?: string;
  user_name?: string;
  phone?: string;
  plan_id?: number;
  plan_title?: string;
  original_price_rub?: number;
  final_price_rub?: number;
  discount_rub?: number;
  bonus_gb?: number;
  bonus_days?: number;
  status?: "applied" | "error" | "reserved";
  error?: string;
}): PromoCodeUsageRow {
  const promo = validatePromoCodeForUser(input.code, input.tg_user_id);
  const uid = Math.floor(Number(input.tg_user_id));
  let out: PromoCodeUsageRow | undefined;
  const status: PromoCodeUsageRow["status"] =
    input.status === "error" ? "error" : input.status === "applied" ? "applied" : "reserved";
  mutate((store) => {
    const rows = store.promo_code_usages ?? [];
    out = {
      id: randomBytes(8).toString("hex"),
      promo_id: promo.id,
      promo_code: promo.code,
      tg_user_id: uid,
      tg_username: String(input.tg_username ?? "").trim() || undefined,
      tg_first_name: String(input.tg_first_name ?? "").trim() || undefined,
      user_name: String(input.user_name ?? "").trim() || undefined,
      phone: String(input.phone ?? "").trim() || undefined,
      applied_at: new Date().toISOString(),
      session_id: String(input.session_id ?? "").trim() || undefined,
      plan_id: Number.isFinite(Number(input.plan_id)) && Number(input.plan_id) > 0 ? Math.floor(Number(input.plan_id)) : undefined,
      plan_title: String(input.plan_title ?? "").trim() || undefined,
      original_price_rub:
        Number.isFinite(Number(input.original_price_rub)) ? Math.max(0, Math.floor(Number(input.original_price_rub))) : undefined,
      final_price_rub: Number.isFinite(Number(input.final_price_rub)) ? Math.max(0, Math.floor(Number(input.final_price_rub))) : undefined,
      discount_rub: Number.isFinite(Number(input.discount_rub)) ? Math.max(0, Math.floor(Number(input.discount_rub))) : undefined,
      bonus_gb: Number.isFinite(Number(input.bonus_gb)) ? Math.max(0, Math.floor(Number(input.bonus_gb))) : undefined,
      bonus_days: Number.isFinite(Number(input.bonus_days)) ? Math.max(0, Math.floor(Number(input.bonus_days))) : undefined,
      status,
      error: String(input.error ?? "").trim() || undefined,
    };
    rows.push(out!);
    store.promo_code_usages = rows.slice(-20_000);
  });
  return out!;
}

export function applyPromoCodeForUser(input: {
  code: string;
  tg_user_id: number;
  original_price_rub: number;
  plan_id?: number;
  duration_months?: number;
  /** When apply_plan_ids or apply_duration_months is set, topup purchases are rejected (filter is for subscription tariffs). */
  purchase_kind?: "subscription" | "topup";
}): {
  promo: PromoCodeRow;
  final_price_rub: number;
  original_price_rub: number;
  discount_rub: number;
  discount_percent: number;
  bonus_gb: number;
  bonus_days: number;
} {
  const promo = validatePromoCodeForUser(input.code, input.tg_user_id);
  const original = Math.max(0, Math.floor(Number(input.original_price_rub) || 0));
  const restrictedPlans = promo.apply_plan_ids ?? [];
  if (restrictedPlans.length > 0) {
    if (input.purchase_kind === "topup") throw new Error("promo_plan_not_allowed");
    if (input.plan_id != null && input.plan_id > 0 && !restrictedPlans.includes(input.plan_id)) {
      throw new Error("promo_plan_not_allowed");
    }
  }
  const restrictedDurations = promo.apply_duration_months ?? [];
  if (restrictedDurations.length > 0) {
    if (input.purchase_kind === "topup") throw new Error("promo_duration_not_allowed");
    if (input.duration_months != null) {
      const dur = Math.floor(Number(input.duration_months));
      if ([1, 3, 6, 12].includes(dur) && !restrictedDurations.includes(dur as 1 | 3 | 6 | 12)) {
        throw new Error("promo_duration_not_allowed");
      }
    }
  }
  const discountByPercent = Math.max(0, Math.floor((original * promo.discount_percent) / 100));
  const discountByRub = promo.discount_rub;
  const rawDiscount =
    promo.type === "percent" ? discountByPercent : promo.type === "rub" ? discountByRub : 0;
  const final = Math.max(0, original - rawDiscount);
  const discountRub = Math.max(0, original - final);
  const bonusGb = promo.type === "gb" ? promo.gift_gb : 0;
  const bonusDays = promo.type === "days" ? promo.gift_days : 0;
  return {
    promo,
    original_price_rub: original,
    final_price_rub: final,
    discount_rub: discountRub,
    discount_percent: original > 0 ? Math.round((discountRub / original) * 100) : 0,
    bonus_gb: bonusGb,
    bonus_days: bonusDays,
  };
}

/** Credit gift GB/days from a promo onto a user after payment confirm. */
export function applyPromoBonusesToUser(
  userId: number,
  bonusGb: number,
  bonusDays: number,
): UserRow | undefined {
  const uid = Math.floor(Number(userId));
  const gb = Math.max(0, Math.floor(Number(bonusGb) || 0));
  const days = Math.max(0, Math.floor(Number(bonusDays) || 0));
  if (!Number.isFinite(uid) || uid <= 0 || (gb <= 0 && days <= 0)) return getUser(uid);
  const user = getUser(uid);
  if (!user) return undefined;
  const patch: { total_gb?: number; expiry_time?: number } = {};
  if (gb > 0 && user.total_gb > 0) {
    patch.total_gb = user.total_gb + gb;
  }
  if (days > 0) {
    patch.expiry_time = extendExpiryMs(Number(user.expiry_time) || 0, days);
  }
  if (patch.total_gb === undefined && patch.expiry_time === undefined) return user;
  return updateUserRow(uid, patch);
}

