import type { SubscriptionShopDto } from "../api";
import { cloneShopPaymentMethods } from "./shopPaymentMethods";

export function cloneShop(s: SubscriptionShopDto): SubscriptionShopDto {
  return {
    sales_disabled: s.sales_disabled,
    payment_url: s.payment_url,
    payment_methods: cloneShopPaymentMethods(s.payment_methods),
    pdf_auto_check: {
      enabled: s.pdf_auto_check?.enabled === true,
      screenshots_enabled: s.pdf_auto_check?.screenshots_enabled !== false,
      recipients: Array.isArray(s.pdf_auto_check?.recipients)
        ? s.pdf_auto_check.recipients.map((x) => String(x)).filter(Boolean)
        : [],
      max_age_minutes: Math.max(5, Math.min(1440, Math.floor(Number(s.pdf_auto_check?.max_age_minutes) || 120))),
      notify_admin_on_auto_confirm: s.pdf_auto_check?.notify_admin_on_auto_confirm !== false,
    },
    stars: {
      enabled: s.stars?.enabled === true,
      discount_percent: Math.min(90, Math.max(0, Math.floor(Number(s.stars?.discount_percent) || 0))),
      rub_per_star: Number(s.stars?.rub_per_star) > 0 ? Number(s.stars?.rub_per_star) : 2.0,
    },
    plans: s.plans.map((p) => ({ ...p, price_stars: Math.max(0, Math.floor(Number(p.price_stars) || 0)) })),
    topup_plans: s.topup_plans.map((p) => ({ ...p, price_stars: Math.max(0, Math.floor(Number(p.price_stars) || 0)) })),
    test_plan: {
      enabled: s.test_plan?.enabled ?? false,
      title: s.test_plan?.title ?? "Тестовая подписка",
      total_gb: s.test_plan?.total_gb ?? 10,
      days: s.test_plan?.days ?? 3,
      price_rub: s.test_plan?.price_rub ?? 10,
      price_stars: Math.max(0, Math.floor(Number(s.test_plan?.price_stars) || 0)),
      is_free: s.test_plan?.is_free === true,
      device_limit_count: Math.max(1, Math.min(50, Math.floor(Number(s.test_plan?.device_limit_count) || 1))),
    },
    combo_offers: (s.combo_offers ?? []).map((o) => ({ ...o })),
    gift_subscription_enabled: s.gift_subscription_enabled === true,
    gift_subscription_buyer_bonus_days: Math.max(
      0,
      Math.min(365, Math.floor(Number(s.gift_subscription_buyer_bonus_days) || 0)),
    ),
  };
}

export function formatPlanGb(gb: number): string {
  return gb > 0 ? `${gb} ГБ` : "безлимит";
}

export function formatActivityDate(iso: string): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" });
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
