export type PromoCodeSource = "admin" | "daily_gift" | "campaign";
export const PROMO_ALLOWED_DURATIONS = [1, 3, 6, 12] as const;
export type PromoDurationMonths = (typeof PROMO_ALLOWED_DURATIONS)[number];

export function normalizePromoDurationMonths(raw: unknown): PromoDurationMonths[] {
  if (!Array.isArray(raw)) return [];
  const allowed = new Set<number>(PROMO_ALLOWED_DURATIONS);
  return [...new Set(raw.map((x) => Math.floor(Number(x))).filter((x) => allowed.has(x)))].sort(
    (a, b) => a - b,
  ) as PromoDurationMonths[];
}

export type PromoCodeRow = {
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
  apply_duration_months?: PromoDurationMonths[];
  admin_note?: string;
  active: boolean;
  valid_until: string;
  bound_tg_user_id?: number;
  source?: PromoCodeSource;
  source_ref?: string;
  created_at: string;
  updated_at: string;
};

export type PromoCodeUsageRow = {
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
  status?: "applied" | "error" | "reserved" | "released";
  error?: string;
  error_message?: string;
  created_at?: string;
  updated_at?: string;
};

export function normalizePromoCodeText(input: string): string {
  return String(input ?? "")
    .trim()
    .replace(/\s+/g, "")
    .toLocaleUpperCase("ru-RU");
}

export function normalizePromoCode(raw: unknown): PromoCodeRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? "").trim();
  const code = normalizePromoCodeText(String(o.code ?? ""));
  if (!id || !code) return null;
  const typeRaw = String(o.type ?? "percent").trim().toLowerCase();
  const discount_percent = Math.min(100, Math.max(0, Math.floor(Number(o.discount_percent) || 0)));
  const discount_rub = Math.max(0, Math.floor(Number(o.discount_rub) || 0));
  const gift_gb = Math.max(0, Math.floor(Number(o.gift_gb) || 0));
  const gift_days = Math.max(0, Math.floor(Number(o.gift_days) || 0));

  let type: PromoCodeRow["type"] =
    typeRaw === "rub" || typeRaw === "gb" || typeRaw === "days" || typeRaw === "percent"
      ? (typeRaw as PromoCodeRow["type"])
      : "percent";
  if (typeRaw === "combo") {
    if (discount_percent > 0) type = "percent";
    else if (discount_rub > 0) type = "rub";
    else if (gift_gb > 0) type = "gb";
    else if (gift_days > 0) type = "days";
    else type = "percent";
  }
  const max_uses_total_raw = Math.floor(Number(o.max_uses_total));
  const max_uses_per_user_raw = Math.floor(Number(o.max_uses_per_user));
  const applyPlanIdsIn = Array.isArray(o.apply_plan_ids) ? o.apply_plan_ids : [];
  const applyPlanIds = [...new Set(applyPlanIdsIn.map((x) => Math.floor(Number(x))).filter((x) => Number.isFinite(x) && x > 0))];
  const applyDurationMonths = normalizePromoDurationMonths(o.apply_duration_months);
  return {
    id,
    name: String(o.name ?? "").trim() || code,
    code,
    type,
    discount_percent,
    discount_rub,
    gift_gb,
    gift_days,
    one_time_per_user: o.one_time_per_user === true || o.one_time_per_user === 1 || o.one_time_per_user === "1",
    ...(Number.isFinite(max_uses_total_raw) && max_uses_total_raw >= 1 ? { max_uses_total: max_uses_total_raw } : {}),
    max_uses_per_user: Number.isFinite(max_uses_per_user_raw) && max_uses_per_user_raw >= 1 ? max_uses_per_user_raw : 1,
    first_purchase_only: o.first_purchase_only === true || o.first_purchase_only === 1 || o.first_purchase_only === "1",
    new_users_only: o.new_users_only === true || o.new_users_only === 1 || o.new_users_only === "1",
    without_subscriptions_only:
      o.without_subscriptions_only === true || o.without_subscriptions_only === 1 || o.without_subscriptions_only === "1",
    ...(applyPlanIds.length > 0 ? { apply_plan_ids: applyPlanIds } : {}),
    ...(applyDurationMonths.length > 0 ? { apply_duration_months: applyDurationMonths } : {}),
    ...(String(o.admin_note ?? "").trim() ? { admin_note: String(o.admin_note ?? "").trim().slice(0, 500) } : {}),
    ...(Number.isFinite(Number(o.bound_tg_user_id)) && Number(o.bound_tg_user_id) > 0
      ? { bound_tg_user_id: Math.floor(Number(o.bound_tg_user_id)) }
      : {}),
    ...(String(o.source ?? "").trim() === "daily_gift" ||
    String(o.source ?? "").trim() === "campaign" ||
    String(o.source ?? "").trim() === "admin"
      ? { source: String(o.source).trim() as PromoCodeSource }
      : {}),
    ...(String(o.source_ref ?? "").trim() ? { source_ref: String(o.source_ref).trim().slice(0, 120) } : {}),
    active: !(o.active === false || o.active === 0 || o.active === "0"),
    valid_until: String(o.valid_until ?? "").trim(),
    created_at: String(o.created_at ?? new Date().toISOString()),
    updated_at: String(o.updated_at ?? o.created_at ?? new Date().toISOString()),
  };
}

export function normalizePromoCodeUsage(raw: unknown): PromoCodeUsageRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? "").trim();
  const promo_id = String(o.promo_id ?? "").trim();
  const promo_code = normalizePromoCodeText(String(o.promo_code ?? ""));
  const tg_user_id = Number(o.tg_user_id);
  if (!id || !promo_id || !promo_code || !Number.isFinite(tg_user_id) || tg_user_id <= 0) return null;
  return {
    id,
    promo_id,
    promo_code,
    tg_user_id: Math.floor(tg_user_id),
    tg_username: String(o.tg_username ?? "").trim() || undefined,
    tg_first_name: String(o.tg_first_name ?? "").trim() || undefined,
    user_name: String(o.user_name ?? "").trim() || undefined,
    phone: String(o.phone ?? "").trim() || undefined,
    applied_at: String(o.applied_at ?? new Date().toISOString()),
    session_id: String(o.session_id ?? "").trim() || undefined,
    plan_id: Number.isFinite(Number(o.plan_id)) && Number(o.plan_id) > 0 ? Math.floor(Number(o.plan_id)) : undefined,
    plan_title: String(o.plan_title ?? "").trim() || undefined,
    original_price_rub: Number.isFinite(Number(o.original_price_rub)) ? Math.max(0, Math.floor(Number(o.original_price_rub))) : undefined,
    final_price_rub: Number.isFinite(Number(o.final_price_rub)) ? Math.max(0, Math.floor(Number(o.final_price_rub))) : undefined,
    discount_rub: Number.isFinite(Number(o.discount_rub)) ? Math.max(0, Math.floor(Number(o.discount_rub))) : undefined,
    bonus_gb: Number.isFinite(Number(o.bonus_gb)) ? Math.max(0, Math.floor(Number(o.bonus_gb))) : undefined,
    bonus_days: Number.isFinite(Number(o.bonus_days)) ? Math.max(0, Math.floor(Number(o.bonus_days))) : undefined,
    status:
      String(o.status ?? "").trim() === "error"
        ? "error"
        : String(o.status ?? "").trim() === "reserved"
          ? "reserved"
          : "applied",
    error: String(o.error ?? "").trim() || undefined,
  };
}
