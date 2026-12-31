import { randomBytes } from "node:crypto";
import type { PaymentPlanId } from "./db.js";

export type GiftSubscriptionStatus = "pending_payment" | "ready" | "claimed" | "cancelled" | "expired";

export type GiftSubscriptionRow = {
  id: string;
  token: string;
  buyer_tg_id: number;
  buyer_username?: string | null;
  buyer_first_name?: string | null;
  plan_id: PaymentPlanId;
  plan_title: string;
  duration_months: 1 | 3 | 6 | 12;
  total_gb: number;
  days: number;
  device_limit_count: number;
  price_rub: number;
  payment_session_id?: string | null;
  status: GiftSubscriptionStatus;
  claimer_tg_id?: number | null;
  claimer_user_id?: number | null;
  created_at: string;
  ready_at?: string | null;
  claimed_at?: string | null;
  /** Бонус дарителю (+N дней) после активации другом. */
  buyer_bonus_days?: number;
  buyer_bonus_applied_at?: string | null;
  buyer_bonus_user_id?: number | null;
  /** ISO: после ready нельзя активировать. */
  expires_at: string;
};

export type GiftSubscriptionStoreFile = {
  gifts: GiftSubscriptionRow[];
};

export const GIFT_CLAIM_TTL_MS = 30 * 86_400_000;

export function newGiftId(): string {
  return randomBytes(8).toString("hex");
}

export function newGiftToken(): string {
  return randomBytes(12).toString("hex");
}

export function normalizeGiftSubscription(raw: unknown): GiftSubscriptionRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? "").trim();
  const token = String(o.token ?? "").trim().toLowerCase();
  const buyer = Math.floor(Number(o.buyer_tg_id));
  const planId = Number(o.plan_id) as PaymentPlanId;
  if (!id || !token || !Number.isFinite(buyer) || buyer <= 0) return null;
  if (![1, 2, 3].includes(planId)) return null;
  const monthsRaw = Number(o.duration_months);
  const duration_months = ([1, 3, 6, 12].includes(monthsRaw) ? monthsRaw : 1) as 1 | 3 | 6 | 12;
  const statusRaw = String(o.status ?? "pending_payment").trim().toLowerCase();
  const status: GiftSubscriptionStatus =
    statusRaw === "ready" ||
    statusRaw === "claimed" ||
    statusRaw === "cancelled" ||
    statusRaw === "expired" ||
    statusRaw === "pending_payment"
      ? (statusRaw as GiftSubscriptionStatus)
      : "pending_payment";
  const created_at = String(o.created_at ?? new Date().toISOString());
  const expires_at = String(o.expires_at ?? new Date(Date.parse(created_at) + GIFT_CLAIM_TTL_MS).toISOString());
  return {
    id,
    token,
    buyer_tg_id: buyer,
    buyer_username: o.buyer_username != null ? String(o.buyer_username).trim().replace(/^@/, "") || null : null,
    buyer_first_name: o.buyer_first_name != null ? String(o.buyer_first_name).trim() || null : null,
    plan_id: planId,
    plan_title: String(o.plan_title ?? "Подписка").trim().slice(0, 80) || "Подписка",
    duration_months,
    total_gb: Math.max(0, Math.floor(Number(o.total_gb) || 0)),
    days: Math.max(1, Math.floor(Number(o.days) || 30)),
    device_limit_count: Math.max(1, Math.min(50, Math.floor(Number(o.device_limit_count) || 1))),
    price_rub: Math.max(0, Math.floor(Number(o.price_rub) || 0)),
    payment_session_id: o.payment_session_id != null ? String(o.payment_session_id).trim() || null : null,
    status,
    claimer_tg_id:
      Number.isFinite(Number(o.claimer_tg_id)) && Number(o.claimer_tg_id) > 0
        ? Math.floor(Number(o.claimer_tg_id))
        : null,
    claimer_user_id:
      Number.isFinite(Number(o.claimer_user_id)) && Number(o.claimer_user_id) > 0
        ? Math.floor(Number(o.claimer_user_id))
        : null,
    created_at,
    ready_at: o.ready_at ? String(o.ready_at) : null,
    claimed_at: o.claimed_at ? String(o.claimed_at) : null,
    buyer_bonus_days: Math.max(0, Math.floor(Number(o.buyer_bonus_days) || 0)) || undefined,
    buyer_bonus_applied_at: o.buyer_bonus_applied_at ? String(o.buyer_bonus_applied_at) : null,
    buyer_bonus_user_id:
      Number.isFinite(Number(o.buyer_bonus_user_id)) && Number(o.buyer_bonus_user_id) > 0
        ? Math.floor(Number(o.buyer_bonus_user_id))
        : null,
    expires_at,
  };
}
