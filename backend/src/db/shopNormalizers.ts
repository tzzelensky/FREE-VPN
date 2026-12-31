import { getDeviceLimitSettings } from "../deviceLimitStore.js";
import {
  SHOP_CUSTOM_PAYMENT_LABEL_MAX,
  SHOP_CUSTOM_PAYMENT_METHODS_MAX,
  SHOP_CUSTOM_PAYMENT_NOTE_MAX,
  type ComboSubscriptionOffer,
  type PdfAutoCheckConfig,
  type PdfReceiptUsageRow,
  type PaymentPlanId,
  type PaymentSessionRow,
  type ReferralProgramConfig,
  type ShopActivityRow,
  type ShopCustomPaymentMethod,
  type ShopPaymentMethodsConfig,
  type ShopStarsConfig,
  type SubscriptionShopConfig,
  type SubscriptionShopPlanRow,
  type SupportAppealsConfig,
  type TestSubscriptionPlanConfig,
  type TopUpShopPlanRow,
} from "./types.js";

export function defaultShopStars(): ShopStarsConfig {
  return { enabled: false, discount_percent: 0, rub_per_star: 2.0 };
}


export function normalizePaymentPhone(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const digits = raw.trim().replace(/\D/g, "").slice(0, 15);
  if (!digits) return "";
  if (digits.length === 10 && digits.startsWith("9")) return `+7${digits}`;
  if (digits.length === 11 && (digits.startsWith("89") || digits.startsWith("79"))) {
    return `+7${digits.slice(1)}`;
  }
  return "";
}

/** Только российский мобильный `+79` + 9 цифр. */
export function isValidPaymentPhone(phone: string): boolean {
  return /^\+79\d{9}$/.test(normalizePaymentPhone(phone));
}


export function defaultShopPaymentMethods(): ShopPaymentMethodsConfig {
  return { enabled: false, sber_url: "", qr_url: "", tbank_enabled: true, sber_enabled: true, qr_enabled: true, custom: [] };
}

export function defaultPdfAutoCheck(): PdfAutoCheckConfig {
  return {
    enabled: false,
    screenshots_enabled: true,
    recipients: [],
    max_age_minutes: 120,
    notify_admin_on_auto_confirm: true,
  };
}

export function normalizePdfAutoCheck(raw: unknown): PdfAutoCheckConfig {
  const base = defaultPdfAutoCheck();
  if (!raw || typeof raw !== "object") return base;
  const o = raw as Record<string, unknown>;
  const recipientsIn = Array.isArray(o.recipients) ? o.recipients : [];
  const seen = new Set<string>();
  const recipients: string[] = [];
  for (const item of recipientsIn) {
    if (recipients.length >= 20) break;
    const s = String(item ?? "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);
    if (!s) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    recipients.push(s);
  }
  const ageRaw = o.max_age_minutes != null ? Math.floor(Number(o.max_age_minutes)) : NaN;
  const max_age_minutes = Number.isFinite(ageRaw)
    ? Math.max(5, Math.min(1440, ageRaw))
    : base.max_age_minutes;
  return {
    enabled: flagOn(o.enabled),
    screenshots_enabled:
      o.screenshots_enabled === undefined ? true : flagNotOff(o.screenshots_enabled),
    recipients,
    max_age_minutes,
    notify_admin_on_auto_confirm:
      o.notify_admin_on_auto_confirm === undefined ? base.notify_admin_on_auto_confirm : flagNotOff(o.notify_admin_on_auto_confirm),
  };
}

export function normalizePdfReceiptUsage(raw: unknown): PdfReceiptUsageRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const tx_key = String(o.tx_key ?? "").trim();
  const tx_id = String(o.tx_id ?? "").trim();
  const file_sha256 = String(o.file_sha256 ?? "").trim().toLowerCase();
  const session_id = String(o.session_id ?? "").trim();
  const bankRaw = String(o.bank ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 40);
  const bank = bankRaw || null;
  const bank_label = String(o.bank_label ?? "").trim().slice(0, 80) || undefined;
  const sourceRaw = String(o.source ?? "").trim().toLowerCase();
  const source = sourceRaw === "screenshot" ? "screenshot" : sourceRaw === "pdf" ? "pdf" : undefined;
  const needs_admin_review = o.needs_admin_review === true ? true : undefined;
  const tg_user_id = Math.floor(Number(o.tg_user_id) || 0);
  const amount_rub = Math.round(Number(o.amount_rub) * 100) / 100;
  if (!tx_key || !tx_id || !bank || !session_id || !Number.isFinite(amount_rub) || amount_rub <= 0) {
    return null;
  }
  return {
    tx_key,
    tx_id,
    bank,
    ...(bank_label ? { bank_label } : {}),
    ...(source ? { source } : {}),
    ...(needs_admin_review ? { needs_admin_review: true } : {}),
    file_sha256,
    session_id,
    tg_user_id: Number.isFinite(tg_user_id) ? tg_user_id : 0,
    amount_rub,
    receipt_at: String(o.receipt_at ?? "").trim(),
    used_at: String(o.used_at ?? new Date().toISOString()),
  };
}


export function defaultSubscriptionShop(): SubscriptionShopConfig {
  return {
    sales_disabled: false,
    payment_url: "",
    payment_methods: defaultShopPaymentMethods(),
    pdf_auto_check: defaultPdfAutoCheck(),
    plans: [
      { id: 1, title: "Трафик 100 ГБ/мес, 30 дней", total_gb: 100, days: 30, price_rub: 100, device_limit_count: 1 },
      { id: 2, title: "Трафик 250 ГБ/мес, 30 дней", total_gb: 250, days: 30, price_rub: 200, device_limit_count: 2 },
      { id: 3, title: "Трафик безлимит, 30 дней", total_gb: 0, days: 30, price_rub: 300, device_limit_count: 3 },
    ],
    topup_plans: [
      { id: 1, title: "Докупить 25 ГБ", add_gb: 25, price_rub: 25 },
      { id: 2, title: "Докупить 60 ГБ", add_gb: 60, price_rub: 60 },
      { id: 3, title: "Докупить 120 ГБ", add_gb: 120, price_rub: 120 },
    ],
    test_plan: {
      enabled: false,
      title: "Тестовая подписка",
      total_gb: 10,
      days: 3,
      price_rub: 10,
      is_free: false,
      device_limit_count: 1,
    },
    combo_offers: [],
    stars: defaultShopStars(),
    gift_subscription_enabled: false,
    gift_subscription_buyer_bonus_days: 5,
  };
}

export function defaultReferralProgram(): ReferralProgramConfig {
  return {
    enabled: false,
    inviter_reward_gb: 0,
    inviter_reward_days: 7,
    invited_discount_percent: 20,
    invite_copy_text: "Я пользуюсь {brand}, вот тебе скидка {discount} на первую покупку!",
  };
}

export function defaultSupportAppealsConfig(): SupportAppealsConfig {
  return { enabled: false };
}


export function normalizeReferralProgram(raw: unknown): ReferralProgramConfig {
  const base = defaultReferralProgram();
  if (!raw || typeof raw !== "object") return base;
  const o = raw as Record<string, unknown>;
  const legacyKind = String(o.inviter_reward_kind ?? "").trim().toLowerCase();
  const legacyVal = Math.max(1, Math.floor(Number(o.inviter_reward_value) || 1));
  const rewardGb = 0;
  const rewardDays = Math.max(
    0,
    Math.floor(Number(o.inviter_reward_days) || (legacyKind === "days" ? legacyVal : base.inviter_reward_days)),
  );
  const discount = Math.min(100, Math.max(0, Math.floor(Number(o.invited_discount_percent) || 0)));
  const copy = String(o.invite_copy_text ?? "").trim();
  return {
    enabled: o.enabled === true || o.enabled === 1 || o.enabled === "1",
    inviter_reward_gb: rewardGb,
    inviter_reward_days: rewardDays,
    invited_discount_percent: Number.isFinite(discount) ? discount : base.invited_discount_percent,
    invite_copy_text: copy || base.invite_copy_text,
  };
}

export const REFERRAL_FIELD_LABELS: Record<keyof ReferralProgramConfig, string> = {
  enabled: "Реферальная программа",
  inviter_reward_gb: "Награда пригласившему (ГБ)",
  inviter_reward_days: "Награда пригласившему (дни)",
  invited_discount_percent: "Скидка приглашенному",
  invite_copy_text: "Текст приглашения",
};

export function referralFieldDisplay(key: keyof ReferralProgramConfig, value: unknown): string {
  if (key === "enabled") return value === true ? "включена" : "выключена";
  if (key === "invite_copy_text") {
    const s = String(value ?? "").trim();
    return s.length > 60 ? `${s.slice(0, 60)}…` : s || "—";
  }
  if (key === "invited_discount_percent") return `${value}%`;
  if (key === "inviter_reward_gb") return `${value} ГБ`;
  if (key === "inviter_reward_days") return `${value} дн.`;
  return String(value ?? "");
}

function normalizeComboOffers(raw: unknown): ComboSubscriptionOffer[] {
  if (!Array.isArray(raw)) return [];
  const out: ComboSubscriptionOffer[] = [];
  let n = 0;
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const id = String(o.id ?? "").trim() || `combo_${++n}`;
    const planId = Number(o.plan_id) as PaymentPlanId;
    if (planId !== 1 && planId !== 2 && planId !== 3) continue;
    const topupPlanId = Number(o.topup_plan_id ?? 1) as PaymentPlanId;
    const discount = Math.min(50, Math.max(1, Math.floor(Number(o.discount_percent) || 15)));
    out.push({
      id,
      enabled: o.enabled === true || o.enabled === 1 || o.enabled === "1",
      title: String(o.title ?? "Комбо").trim().slice(0, 120) || "Комбо",
      plan_id: planId,
      include_white_lists: o.include_white_lists === true || o.include_white_lists === 1 || o.include_white_lists === "1",
      include_topup: o.include_topup === true || o.include_topup === 1 || o.include_topup === "1",
      topup_plan_id: topupPlanId === 2 || topupPlanId === 3 ? topupPlanId : 1,
      include_device_slot: o.include_device_slot === true || o.include_device_slot === 1 || o.include_device_slot === "1",
      discount_percent: discount,
    });
  }
  return out;
}

export function normalizeSubscriptionShop(raw: unknown): SubscriptionShopConfig {
  const base = defaultSubscriptionShop();
  if (!raw || typeof raw !== "object") return base;
  const o = raw as Record<string, unknown>;
  const sales_disabled = o.sales_disabled === true || o.sales_disabled === 1 || o.sales_disabled === "1";
  const payment_url = String(o.payment_url ?? "").trim();
  const plansIn = Array.isArray(o.plans) ? o.plans : [];
  const topupIn = Array.isArray(o.topup_plans) ? o.topup_plans : [];
  const byId = new Map<PaymentPlanId, SubscriptionShopPlanRow>();
  const topupById = new Map<PaymentPlanId, TopUpShopPlanRow>();
  for (const p of base.plans) byId.set(p.id, { ...p });
  for (const p of base.topup_plans) topupById.set(p.id, { ...p });
  const globalDeviceDefault = Math.max(1, Math.min(50, Math.floor(Number(getDeviceLimitSettings().default_slots) || 1)));
  for (const rawPlan of plansIn) {
    if (!rawPlan || typeof rawPlan !== "object") continue;
    const pl = rawPlan as Record<string, unknown>;
    const id = Number(pl.id) as PaymentPlanId;
    if (id !== 1 && id !== 2 && id !== 3) continue;
    const cur = byId.get(id)!;
    const title = pl.title != null ? String(pl.title).trim() : cur.title;
    const total_gb = pl.total_gb != null ? Math.max(0, Math.floor(Number(pl.total_gb))) : cur.total_gb;
    const days = pl.days != null ? Math.max(1, Math.floor(Number(pl.days))) : cur.days;
    const price_rub = pl.price_rub != null ? Math.max(0, Math.floor(Number(pl.price_rub))) : cur.price_rub;
    const starsRaw = pl.price_stars != null ? Math.floor(Number(pl.price_stars)) : NaN;
    const price_stars = Number.isFinite(starsRaw) && starsRaw > 0 ? Math.min(1000000, starsRaw) : undefined;
    const deviceRaw = pl.device_limit_count != null ? Math.floor(Number(pl.device_limit_count)) : NaN;
    const device_limit_count = Number.isFinite(deviceRaw) && deviceRaw >= 1
      ? Math.min(50, deviceRaw)
      : Math.max(1, Math.floor(Number(cur.device_limit_count) || globalDeviceDefault));
    byId.set(id, {
      id,
      title: title || cur.title,
      total_gb,
      days,
      price_rub: Number.isFinite(price_rub) ? price_rub : cur.price_rub,
      price_stars: price_stars ?? cur.price_stars,
      device_limit_count,
    });
  }
  for (const rawPlan of topupIn) {
    if (!rawPlan || typeof rawPlan !== "object") continue;
    const pl = rawPlan as Record<string, unknown>;
    const id = Number(pl.id) as PaymentPlanId;
    if (id !== 1 && id !== 2 && id !== 3) continue;
    const cur = topupById.get(id)!;
    const title = pl.title != null ? String(pl.title).trim() : cur.title;
    const add_gb = pl.add_gb != null ? Math.max(1, Math.floor(Number(pl.add_gb))) : cur.add_gb;
    const price_rub = pl.price_rub != null ? Math.max(0, Math.floor(Number(pl.price_rub))) : cur.price_rub;
    const starsRaw = pl.price_stars != null ? Math.floor(Number(pl.price_stars)) : NaN;
    const price_stars = Number.isFinite(starsRaw) && starsRaw > 0 ? Math.min(1000000, starsRaw) : undefined;
    topupById.set(id, {
      id,
      title: title || cur.title,
      add_gb: Number.isFinite(add_gb) ? add_gb : cur.add_gb,
      price_rub: Number.isFinite(price_rub) ? price_rub : cur.price_rub,
      price_stars: price_stars ?? cur.price_stars,
    });
  }
  return {
    sales_disabled,
    payment_url,
    payment_methods: normalizeShopPaymentMethods(o.payment_methods),
    pdf_auto_check: normalizePdfAutoCheck(o.pdf_auto_check),
    plans: ([1, 2, 3] as const).map((id) => byId.get(id)!),
    topup_plans: ([1, 2, 3] as const).map((id) => topupById.get(id)!),
    test_plan: normalizeTestSubscriptionPlan(o.test_plan, base.test_plan),
    combo_offers: normalizeComboOffers(o.combo_offers),
    stars: normalizeShopStars(o.stars),
    gift_subscription_enabled:
      o.gift_subscription_enabled === undefined
        ? base.gift_subscription_enabled
        : flagOn(o.gift_subscription_enabled),
    gift_subscription_buyer_bonus_days: (() => {
      if (o.gift_subscription_buyer_bonus_days === undefined) {
        return base.gift_subscription_buyer_bonus_days;
      }
      const n = Math.floor(Number(o.gift_subscription_buyer_bonus_days));
      if (!Number.isFinite(n)) return base.gift_subscription_buyer_bonus_days;
      return Math.max(0, Math.min(365, n));
    })(),
  };
}

const CUSTOM_PAYMENT_ID_RE = /^c[a-z0-9]{2,23}$/;

function paymentUrlStr(v: unknown): string {
  return typeof v === "string" ? v.trim().slice(0, 2048) : "";
}

function flagOn(v: unknown): boolean {
  return v === true || v === 1 || v === "1";
}

function flagNotOff(v: unknown): boolean {
  return !(v === false || v === 0 || v === "0");
}

function normalizeCustomPaymentMethods(raw: unknown): ShopCustomPaymentMethod[] {
  if (!Array.isArray(raw)) return [];
  const out: ShopCustomPaymentMethod[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= SHOP_CUSTOM_PAYMENT_METHODS_MAX) break;
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const label = typeof o.label === "string" ? o.label.replace(/\s+/g, " ").trim().slice(0, SHOP_CUSTOM_PAYMENT_LABEL_MAX) : "";
    const url = paymentUrlStr(o.url);
    const phone = normalizePaymentPhone(o.phone);
    if (!label && !url && !phone) continue;
    let id = typeof o.id === "string" ? o.id.trim().toLowerCase() : "";
    if (!CUSTOM_PAYMENT_ID_RE.test(id) || seen.has(id)) {
      do {
        id = `c${Math.random().toString(36).slice(2, 10)}`;
      } while (seen.has(id));
    }
    seen.add(id);
    const kind = o.kind === "qr" || o.kind === "phone" ? o.kind : "link";
    out.push({
      id,
      label: label || "Другой способ",
      kind,
      url,
      phone,
      note: typeof o.note === "string" ? o.note.replace(/\s+/g, " ").trim().slice(0, SHOP_CUSTOM_PAYMENT_NOTE_MAX) : "",
      bank_apps_enabled: kind === "phone" && flagOn(o.bank_apps_enabled),
      enabled: flagNotOff(o.enabled),
    });
  }
  return out;
}

export function normalizeShopStars(raw: unknown): ShopStarsConfig {
  const base = defaultShopStars();
  if (!raw || typeof raw !== "object") return base;
  const o = raw as Record<string, unknown>;
  const enabled = o.enabled === true || o.enabled === 1 || o.enabled === "1";
  const d = Math.floor(Number(o.discount_percent));
  const discount_percent = Number.isFinite(d) ? Math.max(0, Math.min(90, d)) : base.discount_percent;
  const r = Number(o.rub_per_star);
  const rub_per_star = Number.isFinite(r) && r > 0 ? Math.round(r * 100) / 100 : (base.rub_per_star ?? 2.0);
  return {
    enabled,
    discount_percent,
    rub_per_star,
  };
}

export function normalizeShopPaymentMethods(raw: unknown): ShopPaymentMethodsConfig {
  if (!raw || typeof raw !== "object") return defaultShopPaymentMethods();
  const o = raw as Record<string, unknown>;
  return {
    enabled: flagOn(o.enabled),
    sber_url: paymentUrlStr(o.sber_url),
    qr_url: paymentUrlStr(o.qr_url),
    tbank_enabled: flagNotOff(o.tbank_enabled),
    sber_enabled: flagNotOff(o.sber_enabled),
    qr_enabled: flagNotOff(o.qr_enabled),
    custom: normalizeCustomPaymentMethods(o.custom),
  };
}

function normalizeTestSubscriptionPlan(raw: unknown, fallback: TestSubscriptionPlanConfig): TestSubscriptionPlanConfig {
  if (!raw || typeof raw !== "object") return { ...fallback };
  const o = raw as Record<string, unknown>;
  const enabled = o.enabled === true || o.enabled === 1 || o.enabled === "1";
  const title = o.title != null ? String(o.title).trim() : fallback.title;
  const total_gb =
    o.total_gb != null ? Math.max(0, Math.floor(Number(o.total_gb))) : fallback.total_gb;
  const days = o.days != null ? Math.max(1, Math.floor(Number(o.days))) : fallback.days;
  const price_rub =
    o.price_rub != null ? Math.max(0, Math.floor(Number(o.price_rub))) : fallback.price_rub;
  const starsRaw = o.price_stars != null ? Math.floor(Number(o.price_stars)) : NaN;
  const price_stars = Number.isFinite(starsRaw) && starsRaw > 0 ? Math.min(1000000, starsRaw) : undefined;
  const is_free = o.is_free === true || o.is_free === 1 || o.is_free === "1";
  const deviceRaw = o.device_limit_count != null ? Math.floor(Number(o.device_limit_count)) : NaN;
  const device_limit_count =
    Number.isFinite(deviceRaw) && deviceRaw >= 1
      ? Math.min(50, deviceRaw)
      : Math.max(1, Math.floor(Number(fallback.device_limit_count) || 1));
  return {
    enabled,
    title: title || fallback.title,
    total_gb: Number.isFinite(total_gb) ? total_gb : fallback.total_gb,
    days: Number.isFinite(days) ? days : fallback.days,
    price_rub: Number.isFinite(price_rub) ? price_rub : fallback.price_rub,
    price_stars: price_stars ?? fallback.price_stars,
    is_free,
    device_limit_count,
  };
}

export function normalizePaymentSession(raw: unknown): PaymentSessionRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? "").trim();
  const plan = Number(o.plan_id);
  if (!id || ![1, 2, 3].includes(plan)) return null;
  const chat = Number(o.tg_chat_id);
  const usr = Number(o.tg_user_id);
  if (!Number.isFinite(chat) || !Number.isFinite(usr)) return null;
  const st =
    o.status === "pending_admin"
      ? "pending_admin"
      : o.status === "confirming"
        ? "confirming"
        : "awaiting_proof";
  const kindRaw = String(o.kind ?? "subscription").trim().toLowerCase();
  const kind =
    kindRaw === "topup"
      ? "topup"
      : kindRaw === "test"
        ? "test"
        : kindRaw === "white_lists"
          ? "white_lists"
          : kindRaw === "device_slot"
            ? "device_slot"
            : kindRaw === "combo"
              ? "combo"
              : kindRaw === "bulk_subscription_renewal"
                ? "bulk_subscription_renewal"
                : "subscription";
  return {
    id,
    tg_chat_id: chat,
    tg_user_id: usr,
    target_user_id:
      Number.isFinite(Number(o.target_user_id)) && Number(o.target_user_id) > 0
        ? Math.floor(Number(o.target_user_id))
        : undefined,
    target_user_ids: Array.isArray(o.target_user_ids)
      ? o.target_user_ids
          .map((x) => Math.floor(Number(x)))
          .filter((x) => Number.isFinite(x) && x > 0)
      : undefined,
    new_subscription_name:
      typeof o.new_subscription_name === "string" && o.new_subscription_name.trim()
        ? o.new_subscription_name.trim().slice(0, 25)
        : undefined,
    kind,
    plan_id: plan as PaymentPlanId,
    combo_offer_id: o.combo_offer_id != null ? String(o.combo_offer_id).trim() || undefined : undefined,
    created_at: String(o.created_at ?? new Date().toISOString()),
    status: st,
    proof_file_id: o.proof_file_id != null ? String(o.proof_file_id) : undefined,
    tg_username: o.tg_username != null ? String(o.tg_username).trim() : undefined,
    tg_first_name: o.tg_first_name != null ? String(o.tg_first_name).trim() : undefined,
    referral_inviter_user_id:
      Number.isFinite(Number(o.referral_inviter_user_id)) && Number(o.referral_inviter_user_id) > 0
        ? Math.floor(Number(o.referral_inviter_user_id))
        : undefined,
    referral_discount_percent:
      Number.isFinite(Number(o.referral_discount_percent)) && Number(o.referral_discount_percent) >= 0
        ? Math.floor(Number(o.referral_discount_percent))
        : undefined,
    roulette_discount_percent:
      Number.isFinite(Number(o.roulette_discount_percent)) && Number(o.roulette_discount_percent) > 0
        ? Math.floor(Number(o.roulette_discount_percent))
        : undefined,
    roulette_discount_spin_id:
      Number.isFinite(Number(o.roulette_discount_spin_id)) && Number(o.roulette_discount_spin_id) > 0
        ? Math.floor(Number(o.roulette_discount_spin_id))
        : undefined,
    duration_months:
      [1, 3, 6, 12].includes(Number(o.duration_months))
        ? (Number(o.duration_months) as 1 | 3 | 6 | 12)
        : undefined,
    is_gift: o.is_gift === true || o.is_gift === 1 || o.is_gift === "1",
    provider: o.provider === "stars" ? "stars" : undefined,
    stars_amount:
      Number.isFinite(Number(o.stars_amount)) && Number(o.stars_amount) > 0
        ? Math.floor(Number(o.stars_amount))
        : undefined,
  };
}

export function normalizeShopActivity(raw: unknown): ShopActivityRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? "").trim();
  const userId = Number(o.user_id);
  const planId = Number(o.plan_id);
  const kindRaw = String(o.kind ?? "subscription").trim().toLowerCase();
  const kind =
    kindRaw === "topup"
      ? "topup"
      : kindRaw === "test"
        ? "test"
        : kindRaw === "white_lists"
          ? "white_lists"
        : kindRaw === "device_slot"
          ? "device_slot"
          : kindRaw === "combo"
            ? "combo"
            : kindRaw === "subscription"
              ? "subscription"
              : "";
  if (!id || !Number.isFinite(userId) || userId <= 0 || ![1, 2, 3].includes(planId) || !kind) return null;
  const row: ShopActivityRow = {
    id,
    kind,
    user_id: Math.floor(userId),
    user_name: String(o.user_name ?? "").trim() || `#${Math.floor(userId)}`,
    plan_id: planId as PaymentPlanId,
    plan_title: String(o.plan_title ?? "").trim() || `План #${planId}`,
    created_at: String(o.created_at ?? new Date().toISOString()),
  };
  if (Number.isFinite(Number(o.total_gb))) row.total_gb = Math.max(0, Math.floor(Number(o.total_gb)));
  if (Number.isFinite(Number(o.days))) row.days = Math.max(0, Math.floor(Number(o.days)));
  if (Number.isFinite(Number(o.add_gb))) row.add_gb = Math.max(0, Math.floor(Number(o.add_gb)));
  if (Number.isFinite(Number(o.duration_months))) row.duration_months = Math.max(1, Math.floor(Number(o.duration_months)));
  return row;
}

