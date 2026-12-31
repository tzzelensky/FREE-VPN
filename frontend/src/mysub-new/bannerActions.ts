import { openExternalUrl } from "../lib/openExternalUrl";
import type { MySubWebAppController } from "./types";

export type WebappBannerActionType = "none" | "url" | "open";

export type WebappHomeBanner = {
  id: string;
  image_url: string;
  action_type: WebappBannerActionType;
  action_value: string | null;
};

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

export function bannerHasClickAction(b: Pick<WebappHomeBanner, "action_type" | "action_value">): boolean {
  if (b.action_type === "url") return Boolean(b.action_value);
  if (b.action_type === "open") return Boolean(b.action_value);
  return false;
}

/** Переход по действию баннера внутри Mini App или во внешний URL. */
export function applyWebappBannerAction(
  ctrl: Pick<
    MySubWebAppController,
    | "setTab"
    | "setPayIsGift"
    | "switchPayProduct"
    | "setPayIsTest"
    | "data"
    | "gameVisible"
    | "hasActiveSubscription"
  >,
  banner: Pick<WebappHomeBanner, "action_type" | "action_value">,
): void {
  if (banner.action_type === "url" && banner.action_value) {
    openExternalUrl(banner.action_value);
    return;
  }
  if (banner.action_type !== "open" || !banner.action_value) return;

  const target = banner.action_value as WebappBannerOpenTarget | "support_chat";
  const { setTab, setPayIsGift, switchPayProduct, setPayIsTest, data, gameVisible } = ctrl;

  switch (target) {
    case "subscription":
      setPayIsGift(false);
      setPayIsTest(false);
      switchPayProduct("subscription");
      setTab("subscription");
      break;
    case "gift_subscription":
      setPayIsTest(false);
      switchPayProduct("subscription");
      setPayIsGift(true);
      setTab("subscription");
      break;
    case "topup":
      setPayIsGift(false);
      setPayIsTest(false);
      switchPayProduct("topup");
      setTab("subscription");
      break;
    case "white_lists":
      setPayIsGift(false);
      setPayIsTest(false);
      switchPayProduct("white_lists");
      setTab("subscription");
      break;
    case "devices":
      setTab("devices");
      break;
    case "friends":
      if (data.referral?.enabled) setTab("friends");
      else setTab("more");
      break;
    case "support":
    case "support_chat":
      if (data.support_appeals?.enabled) setTab("support");
      else setTab("more");
      break;
    case "game":
      if (gameVisible) setTab("game");
      else setTab("more");
      break;
    case "activities":
      setTab("home");
      break;
    case "profile":
      setTab("profile");
      break;
    case "more":
      setTab("more");
      break;
    default:
      break;
  }
}
