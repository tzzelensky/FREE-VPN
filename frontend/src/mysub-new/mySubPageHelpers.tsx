import type { MySubNavTabId } from "./types";
import { applyReferralInviteVars } from "../referralInvitePreview";
import { webappT } from "../i18n/webappI18n";

export const MYSUB_THEME_KEY = "mysub_theme";
export type MySubTheme = "dark" | "light";

export function readMySubTheme(): MySubTheme {
  try {
    const s = localStorage.getItem(MYSUB_THEME_KEY);
    if (s === "light" || s === "dark") return s;
  } catch {
    /* ignore */
  }
  const tg = (window as unknown as { Telegram?: { WebApp?: { colorScheme?: string } } }).Telegram?.WebApp;
  if (tg?.colorScheme === "light") return "light";
  return "dark";
}

export function resolveLocalDevInitData(): string {
  if (typeof window === "undefined") return "";
  const host = String(window.location.hostname ?? "").toLowerCase();
  if (host !== "localhost" && host !== "127.0.0.1") return "";
  const query = new URLSearchParams(window.location.search);
  const explicit = String(query.get("dev_tg_id") ?? "").trim();
  if (explicit) return `local-dev:${explicit}`;
  const pathMatch = window.location.pathname.match(/^\/mysub\/(\d+)$/);
  if (pathMatch?.[1]) return `local-dev:${pathMatch[1]}`;
  const envDevId = String(import.meta.env.VITE_LOCAL_DEV_TG_ID ?? "").trim();
  return envDevId ? `local-dev:${envDevId}` : "";
}

export function MySubNavIcon({ tab }: { tab: MySubNavTabId }) {
  if (tab === "home") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 10.5L12 4l8 6.5V20a1 1 0 0 1-1 1h-4.8v-5.5h-4.4V21H5a1 1 0 0 1-1-1z" />
      </svg>
    );
  }
  if (tab === "subscription") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="7.5" width="18" height="11.5" rx="2.4" ry="2.4" />
        <path d="M9 7.5V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.5" />
        <path d="M3 12h18" />
      </svg>
    );
  }
  if (tab === "activities") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3.5 14.2 8l4.8.7-3.5 3.4.8 4.8L12 14.6 7.7 16.9l.8-4.8L5 8.7 9.8 8z" />
        <path d="M5 19.5h14" />
      </svg>
    );
  }
  if (tab === "devices") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="2.5" y="5" width="14" height="10" rx="2" ry="2" />
        <path d="M6 19h7" />
        <rect x="17.5" y="10" width="4.5" height="9" rx="1.4" ry="1.4" />
      </svg>
    );
  }
  if (tab === "more") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="4" y="4" width="6.4" height="6.4" rx="1.8" ry="1.8" />
        <rect x="13.6" y="4" width="6.4" height="6.4" rx="1.8" ry="1.8" />
        <rect x="4" y="13.6" width="6.4" height="6.4" rx="1.8" ry="1.8" />
        <rect x="13.6" y="13.6" width="6.4" height="6.4" rx="1.8" ry="1.8" />
      </svg>
    );
  }
  if (tab === "friends") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="8" cy="8" r="3.2" />
        <circle cx="16.5" cy="9" r="2.7" />
        <path d="M3.7 19.3c0-2.8 2.4-4.9 5.3-4.9s5.3 2.1 5.3 4.9" />
        <path d="M13.2 19.3c.2-2.1 1.9-3.7 4.1-3.7 2.3 0 4.2 1.7 4.2 3.7" />
      </svg>
    );
  }
  if (tab === "game") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="4" y="8" width="16" height="9" rx="2" />
        <path d="M8 12h2.5v2H8zM13.5 12H16v2h-2.5z" fill="currentColor" stroke="none" />
        <path d="M4 14h16" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="8" r="3.4" />
      <path d="M5 20c0-3.2 2.8-5.6 7-5.6s7 2.4 7 5.6" />
    </svg>
  );
}

export function detectInitialMySubTab(): MySubNavTabId {
  if (typeof window === "undefined") return "home";
  try {
    const sp = new URLSearchParams(window.location.search);
    const hash = new URLSearchParams(String(window.location.hash ?? "").replace(/^#/, ""));
    const rawTab = sp.get("tab") || hash.get("tab");
    if (rawTab === "support" || rawTab === "support_chat") return "support";
    if (rawTab === "devices") return "devices";
    const startParam =
      sp.get("tgWebAppStartParam") ||
      hash.get("tgWebAppStartParam") ||
      sp.get("startapp") ||
      hash.get("startapp");
    if (startParam === "support" || startParam === "support_chat") return "support";
    if (startParam === "devices") return "devices";
  } catch {
    /* ignore */
  }
  return "home";
}

export async function fileToDataUrl(file: File): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onerror = () => reject(new Error(webappT("Не удалось прочитать фото")));
    r.onload = () => resolve(String(r.result ?? ""));
    r.readAsDataURL(file);
  });
}

export async function compressImage(file: File): Promise<{ base64: string; mime: string; name: string }> {
  if (!file.type.startsWith("image/")) {
    return {
      base64: await fileToDataUrl(file),
      mime: file.type || "application/octet-stream",
      name: file.name || "file.bin",
    };
  }
  try {
    const imageBitmap = await createImageBitmap(file);
    const maxSide = 1280;
    const scale = Math.min(1, maxSide / Math.max(imageBitmap.width, imageBitmap.height));
    const w = Math.max(1, Math.round(imageBitmap.width * scale));
    const h = Math.max(1, Math.round(imageBitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error(webappT("Не удалось обработать фото."));
    ctx.drawImage(imageBitmap, 0, 0, w, h);
    imageBitmap.close();
    const base64 = canvas.toDataURL("image/jpeg", 0.72);
    return { base64, mime: "image/jpeg", name: "proof.jpg" };
  } catch {
    // Fallback для HEIC / неподдерживаемых браузером форматов
    return {
      base64: await fileToDataUrl(file),
      mime: file.type || "image/jpeg",
      name: file.name || "proof.jpg",
    };
  }
}

export function formatPromoDurationLabel(months: number): string {
  if (months === 12) return webappT("1 год");
  if (months === 6) return webappT("6 месяцев");
  if (months === 3) return webappT("3 месяца");
  return webappT("1 месяц");
}

export function formatPromoDurationNotAllowed(durations: number[]): string {
  const sorted = [...new Set(durations.filter((x) => [1, 3, 6, 12].includes(x)))].sort((a, b) => a - b);
  if (sorted.length === 0) {
    return webappT("Промокод действует только на более длительный срок подписки. Выберите больший срок — и скидка сработает!");
  }
  const labels = sorted.map(formatPromoDurationLabel);
  const listText =
    labels.length === 1
      ? labels[0]
      : `${labels.slice(0, -1).join(", ")} ${webappT("или")} ${labels[labels.length - 1]}`;
  return webappT("Промокод действует только на срок {durations}. Выберите подходящий срок побольше — и скидка сработает!", {
    durations: listText,
  });
}

export function formatPromoApplyError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (m.includes("promo_already_used") || m.includes("promo_user_limit_reached")) {
    return webappT("Этот промокод уже был использован вами.");
  }
  if (m.includes("promo_limit_reached")) {
    return webappT("Общий лимит использования этого промокода исчерпан.");
  }
  if (m.includes("promo_not_found")) return webappT("Промокод не найден.");
  if (m.includes("promo_inactive")) return webappT("Этот промокод сейчас неактивен.");
  if (m.includes("promo_expired")) return webappT("Срок действия этого промокода истек.");
  if (m.includes("promo_plan_not_allowed")) {
    return webappT("Промокод нельзя применить к выбранному тарифу.");
  }
  if (m.includes("promo_duration_not_allowed")) {
    try {
      const jsonStart = m.indexOf("{");
      if (jsonStart >= 0) {
        const parsed = JSON.parse(m.slice(jsonStart)) as { allowed_durations?: number[] };
        const durs = Array.isArray(parsed.allowed_durations)
          ? parsed.allowed_durations.filter((x) => [1, 3, 6, 12].includes(x)).sort((a, b) => a - b)
          : [];
        if (durs.length > 0) {
          return formatPromoDurationNotAllowed(durs);
        }
      }
    } catch {
      /* fallback below */
    }
    return webappT("Промокод действует только на более длительный срок подписки. Выберите больший срок — и скидка сработает!");
  }
  if (m.includes("promo_new_users_only") || m.includes("promo_without_subscriptions")) {
    return webappT("Промокод только для новых пользователей.");
  }
  return webappT("Не удалось применить промокод.");
}

export function openTelegramReferralShare(referral: {
  invite_link: string;
  invited_discount_percent?: number | null;
  brand_name?: string | null;
  invite_copy_text?: string | null;
}): void {
  const discountPct = Math.max(0, Math.floor(Number(referral.invited_discount_percent) || 20));
  const brand = referral.brand_name || webappT("Клиент");
  const text = applyReferralInviteVars(
    referral.invite_copy_text || webappT("Я пользуюсь {brand}, вот тебе скидка {discount} на первую покупку!"),
    {
      ref_link: referral.invite_link,
      discount: `${discountPct}%`,
      brand,
    },
  );
  const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(referral.invite_link)}&text=${encodeURIComponent(text)}`;
  const tgWebApp = (
    window as unknown as { Telegram?: { WebApp?: { openTelegramLink?: (url: string) => void } } }
  ).Telegram?.WebApp;
  if (tgWebApp?.openTelegramLink) tgWebApp.openTelegramLink(shareUrl);
  else window.open(shareUrl, "_blank", "noopener,noreferrer");
}
