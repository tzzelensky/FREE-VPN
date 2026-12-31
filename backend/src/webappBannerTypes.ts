import { randomBytes } from "node:crypto";

export const WEBAPP_BANNER_MAX = 5;
/** Рекомендуемый размер PNG для слота как у ежедневного подарка (~82px CSS @2x). */
export const WEBAPP_BANNER_SIZE = { width: 720, height: 168 } as const;

/** Куда ведёт баннер при нажатии. */
export type WebappBannerActionType = "none" | "url" | "open";

/**
 * Внутренние цели Mini App.
 * `gift_subscription` — магазин в режиме «подарок другу».
 * `activities` — вкладка ежедневного подарка / игр.
 */
export const WEBAPP_BANNER_OPEN_TARGETS = [
  "subscription",
  "gift_subscription",
  "topup",
  "white_lists",
  "devices",
  "friends",
  "support",
  "game",
  "activities",
  "profile",
  "more",
] as const;

export type WebappBannerOpenTarget = (typeof WEBAPP_BANNER_OPEN_TARGETS)[number];

export const WEBAPP_BANNER_OPEN_TARGET_LABELS: Record<WebappBannerOpenTarget, string> = {
  subscription: "Магазин — купить себе",
  gift_subscription: "Магазин — подарок другу",
  topup: "Докупить ГБ",
  white_lists: "Белые списки",
  devices: "Устройства",
  friends: "Друзья / рефералка",
  support: "Поддержка",
  game: "Рулетка / игра",
  activities: "Активности (подарок дня)",
  profile: "Профиль",
  more: "Другое",
};

export type WebappBannerRow = {
  id: string;
  enabled: boolean;
  sort_order: number;
  image_path: string;
  /** none | url | open */
  action_type: WebappBannerActionType;
  /**
   * Для `url` — https-ссылка; для `open` — id цели из WEBAPP_BANNER_OPEN_TARGETS;
   * для `none` — null.
   */
  action_value: string | null;
  created_at: string;
  updated_at: string;
};

export type WebappBannerStoreFile = {
  banners: WebappBannerRow[];
  interval_sec?: number;
};

export type WebappBannerPublicDto = {
  id: string;
  image_url: string;
  action_type: WebappBannerActionType;
  action_value: string | null;
};

export function newWebappBannerId(): string {
  return randomBytes(8).toString("hex");
}

export function normalizeWebappBannerUrl(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.toString().slice(0, 2048);
  } catch {
    return null;
  }
}

export function normalizeWebappBannerOpenTarget(raw: unknown): WebappBannerOpenTarget | null {
  const s = String(raw ?? "").trim();
  if (s === "support_chat") return "support";
  return (WEBAPP_BANNER_OPEN_TARGETS as readonly string[]).includes(s)
    ? (s as WebappBannerOpenTarget)
    : null;
}

export function normalizeWebappBannerAction(
  actionTypeRaw: unknown,
  actionValueRaw: unknown,
  /** legacy field from older rows */
  linkUrlRaw?: unknown,
): { action_type: WebappBannerActionType; action_value: string | null } {
  const typeRaw = String(actionTypeRaw ?? "").trim().toLowerCase();
  let action_type: WebappBannerActionType =
    typeRaw === "url" || typeRaw === "open" || typeRaw === "none" ? typeRaw : "none";

  // Миграция: был только link_url
  if ((!actionTypeRaw || action_type === "none") && linkUrlRaw != null && String(linkUrlRaw).trim()) {
    action_type = "url";
    actionValueRaw = linkUrlRaw;
  }

  if (action_type === "url") {
    return { action_type: "url", action_value: normalizeWebappBannerUrl(actionValueRaw ?? linkUrlRaw) };
  }
  if (action_type === "open") {
    const target = normalizeWebappBannerOpenTarget(actionValueRaw);
    return { action_type: target ? "open" : "none", action_value: target };
  }
  return { action_type: "none", action_value: null };
}

export function normalizeWebappBanner(raw: unknown): WebappBannerRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? "").trim();
  const image_path = String(o.image_path ?? "").trim().replace(/\\/g, "/");
  if (!id || !image_path || image_path.includes("..")) return null;
  const now = new Date().toISOString();
  const action = normalizeWebappBannerAction(o.action_type, o.action_value, o.link_url);
  return {
    id,
    enabled: o.enabled === true || o.enabled === 1 || o.enabled === "1",
    sort_order: Math.max(0, Math.floor(Number(o.sort_order) || 0)),
    image_path,
    action_type: action.action_type,
    action_value: action.action_value,
    created_at: String(o.created_at ?? now),
    updated_at: String(o.updated_at ?? now),
  };
}
