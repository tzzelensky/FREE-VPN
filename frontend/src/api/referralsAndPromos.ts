import { handle, jsonHeaders } from "./client";

export type ReferralProgramDto = {
  enabled: boolean;
  inviter_reward_gb: number;
  inviter_reward_days: number;
  invited_discount_percent: number;
  invite_copy_text: string;
};

export async function loadReferralProgram(): Promise<ReferralProgramDto> {
  const res = await fetch("/api/referral-program", { credentials: "include" });
  return handle(res);
}

export async function saveReferralProgram(body: ReferralProgramDto): Promise<ReferralProgramDto> {
  const res = await fetch("/api/referral-program", {
    method: "PUT",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handle(res);
}

export type ReferralStatsDto = {
  total_invites: number;
  active_invites: number;
  gb_issued: number;
  days_issued: number;
  avg_discount_percent: number | null;
  conversion_percent: number | null;
  manual_gifts_count: number;
};

export type ReferralMetaDto = {
  bot_username: string;
  brand_name: string;
  sample_ref_link: string;
};

export type ReferralEventDto = {
  kind: "invitation" | "reward" | "admin_gift" | "error";
  created_at: string;
  inviter_name?: string;
  invitee_name?: string;
  user_name?: string;
  reward_text?: string;
  status?: string;
  status_note?: string;
  admin_comment?: string;
  granted_by?: string;
  telegram_sent?: boolean | null;
  telegram_text?: string;
  invitee_tg_user_id?: number;
  inviter_user_id?: number;
  legacy?: boolean;
  line?: string;
};

export type ReferralReportRowDto = {
  inviter_name: string;
  invitee_name: string;
  invited_at: string;
  purchased: boolean;
  discount_percent: number;
  inviter_reward: string;
  invitee_reward: string;
  status: string;
  rewarded_at: string | null;
};

export async function loadReferralStats(): Promise<ReferralStatsDto> {
  const res = await fetch("/api/referral-program/stats", { credentials: "include" });
  return handle(res);
}

export async function loadReferralMeta(): Promise<ReferralMetaDto> {
  const res = await fetch("/api/referral-program/meta", { credentials: "include" });
  return handle(res);
}

export async function loadReferralEvents(params?: {
  kind?: string;
  q?: string;
  from?: string;
  to?: string;
}): Promise<{ entries: ReferralEventDto[] }> {
  const qs = new URLSearchParams();
  if (params?.kind) qs.set("kind", params.kind);
  if (params?.q) qs.set("q", params.q);
  if (params?.from) qs.set("from", params.from);
  if (params?.to) qs.set("to", params.to);
  const suffix = qs.toString() ? `?${qs}` : "";
  const res = await fetch(`/api/referral-program/events${suffix}`, { credentials: "include" });
  return handle(res);
}

export async function loadReferralReport(): Promise<{ rows: ReferralReportRowDto[] }> {
  const res = await fetch("/api/referral-program/report", { credentials: "include" });
  return handle(res);
}

export function referralEventsExportUrl(params?: { kind?: string }): string {
  const qs = new URLSearchParams();
  if (params?.kind) qs.set("kind", params.kind);
  const suffix = qs.toString() ? `?${qs}` : "";
  return `/api/referral-program/export/events.csv${suffix}`;
}

export function referralEventsXlsxExportUrl(params?: { kind?: string }): string {
  const qs = new URLSearchParams();
  if (params?.kind) qs.set("kind", params.kind);
  const suffix = qs.toString() ? `?${qs}` : "";
  return `/api/referral-program/export/events.xlsx${suffix}`;
}

export async function grantReferralAdminGift(payload: {
  user_ids: number[];
  kind: "gb" | "days";
  amount: number;
  admin_comment?: string;
}): Promise<{ ok: boolean; queued: number; errors?: { user_id: number; error: string }[] }> {
  const res = await fetch("/api/referral-program/admin-gift", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export async function confirmReferralInvitePurchase(
  tgUserId: number,
): Promise<{ ok: boolean; telegram_sent?: boolean; reward_id?: string }> {
  const res = await fetch(`/api/referral-program/invites/${tgUserId}/confirm-purchase`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({}),
  });
  return handle(res);
}

export async function rejectReferralInvite(tgUserId: number): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/referral-program/invites/${tgUserId}/reject`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({}),
  });
  return handle(res);
}


export type PromoCodeDto = {
  id: string;
  name: string;
  code: string;
  type: "percent" | "rub" | "gb" | "days";
  discount_percent: number;
  discount_rub: number;
  gift_gb: number;
  gift_days: number;
  one_time_per_user: boolean;
  max_uses_total?: number;
  max_uses_per_user: number;
  first_purchase_only: boolean;
  new_users_only: boolean;
  without_subscriptions_only: boolean;
  apply_plan_ids?: number[];
  apply_duration_months?: Array<1 | 3 | 6 | 12>;
  admin_note?: string;
  active: boolean;
  valid_until: string;
  created_at: string;
  updated_at: string;
  usages_count: number;
  total_usages_count?: number;
  status?: "active" | "inactive" | "expired" | "limit_reached";
};

export type PromoCodeUsageDto = {
  id: string;
  promo_id: string;
  promo_code: string;
  tg_user_id: number;
  tg_username?: string;
  tg_first_name?: string;
  user_name?: string;
  phone?: string;
  applied_at: string;
  session_id?: string;
  plan_id?: number;
  plan_title?: string;
  original_price_rub?: number;
  final_price_rub?: number;
  discount_rub?: number;
  bonus_gb?: number;
  bonus_days?: number;
  status?: "applied" | "error";
  error?: string;
};

export async function listPromoCodes(): Promise<{ promos: PromoCodeDto[] }> {
  const res = await fetch("/api/promo-codes", { credentials: "include" });
  return handle(res);
}

export async function createPromoCode(payload: {
  name: string;
  code: string;
  type: "percent" | "rub" | "gb" | "days";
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
  apply_duration_months?: Array<1 | 3 | 6 | 12>;
  admin_note?: string;
  active?: boolean;
  valid_until?: string;
}): Promise<PromoCodeDto> {
  const res = await fetch("/api/promo-codes", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export async function patchPromoCode(
  promoId: string,
  payload: Partial<{
    name: string;
    code: string;
    type: "percent" | "rub" | "gb" | "days";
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
    apply_duration_months: Array<1 | 3 | 6 | 12>;
    admin_note: string;
    active: boolean;
    valid_until: string;
  }>,
): Promise<PromoCodeDto> {
  const res = await fetch(`/api/promo-codes/${encodeURIComponent(promoId)}`, {
    method: "PATCH",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export async function duplicatePromoCode(promoId: string, payload?: { code?: string }): Promise<PromoCodeDto> {
  const res = await fetch(`/api/promo-codes/${encodeURIComponent(promoId)}/duplicate`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(payload ?? {}),
  });
  return handle(res);
}

export async function getPromoCodeReport(
  promoId: string,
): Promise<{
  promo: PromoCodeDto & {
    status: "active" | "inactive" | "expired" | "limit_reached";
    usages_count: number;
    unique_users_count: number;
    sum_discount_rub: number;
    sum_bonus_gb: number;
    sum_bonus_days: number;
  };
  usages: PromoCodeUsageDto[];
}> {
  const res = await fetch(`/api/promo-codes/${encodeURIComponent(promoId)}/report`, { credentials: "include" });
  return handle(res);
}

export function promoCodeReportCsvUrl(promoId: string): string {
  return `/api/promo-codes/${encodeURIComponent(promoId)}/export.csv`;
}

export function promoCodeReportXlsxUrl(promoId: string): string {
  return `/api/promo-codes/${encodeURIComponent(promoId)}/export.xlsx`;
}

export async function deletePromoCode(promoId: string): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/promo-codes/${encodeURIComponent(promoId)}`, {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}

export type PurchaseDiscountSource = "roulette" | "daily_gift" | "admin";

export type PurchaseDiscountRowDto = {
  id: string;
  tg_user_id: number;
  discount_percent: number;
  spin_id: number;
  source: PurchaseDiscountSource;
  source_label?: string;
  created_at: string;
};

export type PurchaseDiscountUserDto = {
  tg_user_id: number;
  user_name?: string;
  queue_count: number;
  next_percent?: number;
  discounts: PurchaseDiscountRowDto[];
};

export async function listPurchaseDiscounts(): Promise<{
  users: PurchaseDiscountUserDto[];
  total_discounts: number;
}> {
  const res = await fetch("/api/purchase-discounts", { credentials: "include" });
  return handle(res);
}

export async function clearPurchaseDiscountsForUser(tgUserId: number): Promise<{ ok: boolean; removed: number }> {
  const res = await fetch(`/api/purchase-discounts/user/${encodeURIComponent(String(tgUserId))}`, {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}

export async function deletePurchaseDiscount(id: string): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/purchase-discounts/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}

export async function previewMySubPromoCode(payload: {
  init_data: string;
  code: string;
  original_price_rub: number;
  plan_id?: number;
  duration_months?: number;
  purchase_kind?: "subscription" | "topup";
}): Promise<{
  promo: {
    code: string;
    type: "percent" | "rub" | "gb" | "days";
    discount_percent: number;
    discount_rub: number;
    gift_gb: number;
    gift_days: number;
    apply_plan_ids?: number[];
    apply_duration_months?: Array<1 | 3 | 6 | 12>;
  };
  final_price_rub: number;
  original_price_rub: number;
  discount_rub: number;
  discount_percent: number;
  bonus_gb: number;
  bonus_days: number;
}> {
  const res = await fetch("/api/mysub/webapp/promo/preview", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

