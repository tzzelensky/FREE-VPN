import { createHmac,timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { createRateLimiter } from "../rateLimiter.js";
import { detectImageMagicMime, MAX_APPEAL_PHOTO_BYTES } from "../supportAppealFiles.js";
import {
applyPromoCodeForUser,
findUsersByTelegramChatId,
getGameTicketsPerPurchase,
getReferralProgram,
getSubscriptionShop,
getWebAppActiveGame,
createSupportAppeal,
getSupportAppeal,
getSupportAppealsConfig,
patchSupportAppealPhotoPaths,getPromoCodeByText,
isOneTimePromoCode,listReferralRewardsForInviterUsers,sumDropperTicketsForTgUser,getRouletteGbPiggy,
getRoulettePurchaseDiscount,
countRoulettePurchaseDiscounts,ROULETTE_GB_PIGGY_EXCHANGE_THRESHOLD,userAllowedOnServers,
userHasActiveSubscription,type UserRow
} from "../db.js";
import { formatStatsHtml,fmtBytes } from "../telegram/format.js";
import { getRoulettePublicConfig } from "../rouletteGame.js";
import { getRouletteTicketShopPublicForUser } from "../rouletteTicketShop.js";
import { getTelegramBotToken,getTelegramPaymentNotifyChatIds,telegramApiBase } from "../telegram/env.js";
import {
parseTgId,
verifyTelegramWebAppInitData
} from "../telegram/webAppInitData.js";
import {
giftPublicDto,isGiftSubscriptionEnabled
} from "../giftSubscriptionService.js";
import { listReadyGiftsForBuyer } from "../giftSubscriptionStore.js";
import { getWebappBannerIntervalSec,listEnabledWebappBanners } from "../webappBannerStore.js";
import { resolveClientPaymentMethods,resolveClientPaymentUrl } from "../paymentUrl.js";
import { isScreenshotsAutoCheckActive } from "../telegram/paymentMethods.js";
import { resolveTelegramBotUsername, sendTelegramHtml, sendTelegramPhotoBinary } from "../telegram/api.js";
import { publicBrandName } from "../publicBrand.js";
import { resolvePublicBaseUrl } from "../publicUrl.js";
import {
cancelPendingSessionsForPromoUser
} from "../paymentSessionLogService.js";
import { escHtml } from "../telegram/format.js";
import { saveAppealUserPhoto } from "../supportAppealFiles.js";
import { notifyAdminsNewSupportAppeal } from "../supportAppealsNotify.js";
import { grantFreeTestSubscription } from "../grantFreeTestSubscription.js";
import { isTestSubscriptionEligible } from "../testSubscription.js";
import { getActiveReferralDiscount } from "../purchaseDiscount.js";
import {
buildWhitelistOfferForMiniApp,
buildWhitelistStateForSubscription
} from "../whitelistPurchaseService.js";
import {
buildComboOffersForClient
} from "../comboSubscriptionService.js";
import { getWhitelistVaultSettings } from "../whitelistVaultDb.js";
import { primarySubscriptionUrl } from "../subscriptionUrl.js";
import { deviceLimitSettingsForWebApp,subscriptionDeviceInfoForWebApp } from "../deviceLimitWebApp.js";
import { getPanelSettings } from "../panelSettings.js";
import { normalizePanelWebAppAccent } from "../panelSettingsTypes.js";
import {
buildDailyGiftWebAppState,
claimDailyGift,
logDailyGiftBlockSeen,
setDailyGiftReminder,
} from "../dailyGiftService.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { recordWebAppOpen } from "../statisticsStore.js";
import { defaultUserSettings,getUserSettings,updateUserSettings } from "../userSettingsStore.js";
import type { UserSettingsPatch } from "../userSettingsTypes.js";

import { assertAppSecretConfigured } from "../crypto.js";
import { registerMySubRouletteRoutes } from "./mySub/rouletteRoutes.js";
import { registerMySubDevicesAndProxiesRoutes } from "./mySub/devicesAndProxiesRoutes.js";
import { parseDataUrl } from "../lib/dataUrl.js";
import { registerMySubPaymentAndGiftRoutes } from "./mySub/paymentAndGiftRoutes.js";

const router = Router();

router.use((_req, res, next) => {
  if (getPanelSettings().security.panelDisabled === true) {
    res.status(503).json({
      error: "panel_disabled",
      message: "Сервис временно недоступен. Проводятся технические работы.",
    });
    return;
  }
  next();
});

registerMySubRouletteRoutes(router);
registerMySubDevicesAndProxiesRoutes(router);

type TgChatResult = {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo?: { small_file_id?: string; big_file_id?: string };
};

type TgFileResult = { file_path?: string };
type TgUserProfilePhotos = {
  total_count?: number;
  photos?: Array<Array<{ file_id?: string; width?: number; height?: number }>>;
};
type ClaimReferralBody = {
  init_data?: unknown;
  reward_id?: unknown;
  kind?: unknown;
};

const AVATAR_TOKEN_TTL_SEC = 7 * 24 * 60 * 60;

function avatarSigningSecret(): string {
  return getTelegramBotToken() || assertAppSecretConfigured();
}

function signAvatarToken(tgId: number, expSec: number): string {
  const payload = `${tgId}.${expSec}`;
  const sig = createHmac("sha256", avatarSigningSecret()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verifyAvatarToken(token: string): number | null {
  const parts = String(token ?? "").trim().split(".");
  if (parts.length !== 3) return null;
  const [tgRaw, expRaw, sig] = parts;
  const tgId = parseTgId(tgRaw ?? "");
  const expSec = Number(expRaw);
  if (!tgId || !Number.isFinite(expSec) || expSec <= 0) return null;
  if (Math.floor(Date.now() / 1000) > expSec) return null;
  const payload = `${tgId}.${Math.floor(expSec)}`;
  const expected = createHmac("sha256", avatarSigningSecret()).update(payload).digest("base64url");
  const a = Buffer.from(sig ?? "");
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return tgId;
}

function buildAvatarUrl(tgId: number, cacheTag: string): string {
  const expSec = Math.floor(Date.now() / 1000) + AVATAR_TOKEN_TTL_SEC;
  const t = signAvatarToken(tgId, expSec);
  const v = encodeURIComponent(cacheTag || "1");
  return `/api/mysub/webapp/avatar?t=${encodeURIComponent(t)}&v=${v}`;
}

function subscriptionProfileStats(u: UserRow) {
  const now = Date.now();
  const active = userHasActiveSubscription(u);
  const allowed = userAllowedOnServers(u);
  const unlimitedTime = u.expiry_time <= 0;
  const unlimitedTraffic = u.total_gb <= 0;
  let remaining_ms: number | null = null;
  let remaining_days: number | null = null;
  if (u.expiry_time > 0) {
    remaining_ms = Math.max(0, u.expiry_time - now);
    remaining_days = remaining_ms > 0 ? Math.max(1, Math.ceil(remaining_ms / 86400000)) : 0;
  }
  let traffic_percent: number | null = null;
  let remaining_gb: number | null = null;
  if (u.total_gb > 0) {
    const limit = u.total_gb * 1073741824;
    const used = u.traffic_up + u.traffic_down;
    traffic_percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
    remaining_gb = Math.max(0, Math.round((u.total_gb - used / (1024 * 1024 * 1024)) * 100) / 100);
  }
  const time_progress =
    unlimitedTime || remaining_ms == null
      ? null
      : remaining_ms <= 0
        ? 0
        : Math.min(100, Math.round((remaining_ms / (30 * 86400000)) * 100));
  return {
    subscription_active: active,
    access_ok: allowed,
    unlimited_time: unlimitedTime,
    unlimited_traffic: unlimitedTraffic,
    remaining_ms,
    remaining_days,
    remaining_gb,
    time_progress,
    traffic_percent,
    expiry_label:
      u.expiry_time > 0
        ? new Date(u.expiry_time).toLocaleDateString("ru-RU", {
            day: "2-digit",
            month: "long",
            year: "numeric",
          })
        : null,
  };
}

async function tgCall<T>(method: string, body: Record<string, unknown>): Promise<T | null> {
  const token = getTelegramBotToken();
  if (!token) return null;
  try {
    const res = await fetch(`${telegramApiBase()}/bot${token}/${method}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: AbortSignal.timeout(6000),
      body: JSON.stringify(body),
    });
    const data = (await res.json()) as { ok: boolean; result?: T };
    return data.ok ? (data.result ?? null) : null;
  } catch {
    return null;
  }
}

const chatProfileCache = new Map<number, { profile: { displayName: string; bigFileId: string | null }; expiresAt: number }>();

async function resolveUserProfilePhotosFileId(tgId: number): Promise<string | null> {
  const photos = await tgCall<TgUserProfilePhotos>("getUserProfilePhotos", { user_id: tgId, limit: 1 });
  const sizes = photos?.photos?.[0];
  if (!sizes?.length) return null;
  const largest = sizes[sizes.length - 1];
  return String(largest?.file_id ?? "").trim() || null;
}

async function resolveChatProfile(tgId: number): Promise<{ displayName: string; bigFileId: string | null }> {
  const cached = chatProfileCache.get(tgId);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.profile;
  }
  const chat = await tgCall<TgChatResult>("getChat", { chat_id: tgId });
  if (!chat) {
    const photoId = await resolveUserProfilePhotosFileId(tgId);
    const fallback = { displayName: "Пользователь", bigFileId: photoId };
    // Не кешируем «пустой» профиль надолго — краткий сбой Bot API не должен на час убирать аватар.
    chatProfileCache.set(tgId, { profile: fallback, expiresAt: Date.now() + (photoId ? 10 * 60_000 : 30_000) });
    return fallback;
  }
  const full = `${String(chat.first_name ?? "").trim()} ${String(chat.last_name ?? "").trim()}`.trim();
  const displayName = full || (chat.username ? `@${chat.username}` : "Пользователь");
  let bigFileId = String(chat.photo?.big_file_id ?? "").trim() || null;
  if (!bigFileId) {
    bigFileId = await resolveUserProfilePhotosFileId(tgId);
  }
  const profile = { displayName, bigFileId };
  chatProfileCache.set(tgId, { profile, expiresAt: Date.now() + 10 * 60_000 });
  return profile;
}

async function fetchPhotoBytesByFileId(fileId: string): Promise<{ bytes: Buffer; mime: string } | null> {
  const token = getTelegramBotToken();
  if (!token) return null;
  const fileInfo = await tgCall<TgFileResult>("getFile", { file_id: fileId });
  const filePath = String(fileInfo?.file_path ?? "").trim();
  if (!filePath) return null;
  const url = `${telegramApiBase()}/file/bot${token}/${filePath}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fileRes = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!fileRes.ok) {
        if (attempt === 0) continue;
        return null;
      }
      const ab = await fileRes.arrayBuffer();
      const ct = String(fileRes.headers.get("content-type") ?? "").toLowerCase();
      const mime = ct.includes("png") ? "image/png" : ct.includes("webp") ? "image/webp" : "image/jpeg";
      return { bytes: Buffer.from(ab), mime };
    } catch {
      if (attempt === 0) continue;
      return null;
    }
  }
  return null;
}

/** Публичный список банков СБП (НСПК c2bmembers) для кнопки «Открыть приложение банка». */
router.get("/sbp-banks", async (_req, res) => {
  try {
    const { listSbpBanks } = await import("../sbpBanksStore.js");
    const { banks, stale } = await listSbpBanks();
    res.setHeader("Cache-Control", "public, max-age=300");
    res.json({ banks, stale });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

/** https-мост для открытия приложения банка из Telegram WebApp (openLink не принимает bankXXX://). */
router.get("/sbp-open", async (req, res) => {
  const [{ findSbpBank }, { renderSbpOpenPage, sanitizeSbpAmount, sanitizeSbpPhone }] = await Promise.all([
    import("../sbpBanksStore.js"),
    import("../sbpOpenPage.js"),
  ]);
  let bank = null;
  try {
    bank = await findSbpBank(String(req.query.bank ?? ""));
  } catch {
    bank = null;
  }
  res.status(bank ? 200 : 404);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res
    .type("html")
    .send(
      renderSbpOpenPage(bank, sanitizeSbpPhone(req.query.phone), {
        notFound: String(req.query.nf ?? "") === "1",
        amount: sanitizeSbpAmount(req.query.amount),
      }),
    );
});

function sanitizeBridgeSubUrl(raw: unknown): string {
  const s = String(raw ?? "").trim();
  if (!s || s.length > 2048) return "";
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    return u.toString();
  } catch {
    return "";
  }
}

/** https-мост для импорта подписки в приложение Happ из Telegram WebApp (через openExternalUrl). */
router.get("/happ-open", async (req, res) => {
  const { renderAppOpenBridgePage } = await import("../appOpenBridgePage.js");
  const url = sanitizeBridgeSubUrl(req.query.url);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.type("html").send(renderAppOpenBridgePage("happ", url));
});

/** https-мост для импорта подписки в приложение INCY из Telegram WebApp (через openExternalUrl). */
router.get("/incy-open", async (req, res) => {
  const { renderAppOpenBridgePage } = await import("../appOpenBridgePage.js");
  const url = sanitizeBridgeSubUrl(req.query.url);
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.type("html").send(renderAppOpenBridgePage("incy", url));
});

/** Подписанный стрим аватара — без data: URL в JSON профиля (Telegram WebView их часто ломает). */
router.get("/webapp/avatar", async (req, res) => {
  const tgId = verifyAvatarToken(String(req.query.t ?? ""));
  if (!tgId) {
    res.status(401).send("avatar_auth_required");
    return;
  }
  try {
    const chat = await resolveChatProfile(tgId);
    if (!chat.bigFileId) {
      res.status(404).send("no_avatar");
      return;
    }
    const photo = await fetchPhotoBytesByFileId(chat.bigFileId);
    if (!photo) {
      res.status(502).send("avatar_fetch_failed");
      return;
    }
    res.setHeader("Content-Type", photo.mime);
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.send(photo.bytes);
  } catch (e) {
    console.error("[mysub] webapp avatar:", e instanceof Error ? e.message : e);
    res.status(500).send("avatar_failed");
  }
});

const PROFILE_CACHE_TTL_MS = 20_000;
const profileDtoCache = new Map<number, { expiresAt: number; dto: Record<string, unknown> }>();

function getCachedProfileDto(tgId: number): Record<string, unknown> | null {
  const hit = profileDtoCache.get(tgId);
  if (!hit) return null;
  if (Date.now() >= hit.expiresAt) {
    profileDtoCache.delete(tgId);
    return null;
  }
  return hit.dto;
}

function setCachedProfileDto(tgId: number, dto: Record<string, unknown>): void {
  profileDtoCache.set(tgId, { expiresAt: Date.now() + PROFILE_CACHE_TTL_MS, dto });
}

function invalidateProfileDtoCache(tgId: number): void {
  profileDtoCache.delete(tgId);
}

export function isExpiredTestSubscription(
  u: Pick<UserRow, "is_test_subscription" | "enable" | "expiry_time">,
): boolean {
  return u.is_test_subscription === 1 && !userHasActiveSubscription(u as UserRow);
}

async function buildMySubWebAppProfileDto(
  tgId: number,
  opts?: { displayNameHint?: string },
): Promise<Record<string, unknown>> {
  const linked = findUsersByTelegramChatId(tgId);
  const visibleLinked = linked.filter((u) => !isExpiredTestSubscription(u));
  const chat = await resolveChatProfile(tgId);
  const displayName =
    String(opts?.displayNameHint ?? "").trim() ||
    chat.displayName ||
    visibleLinked[0]?.name ||
    linked[0]?.name ||
    "Пользователь";
  const avatarUrl = chat.bigFileId ? buildAvatarUrl(tgId, chat.bigFileId.slice(-12)) : null;
  // Read-only: без mutate слотов на каждый open (правки — на touch/admin/sync).
  const subscriptions = visibleLinked.map((u) => {
    return {
      id: u.id,
      name: u.name,
      subscription_url: primarySubscriptionUrl(u),
      enable: u.enable === 1,
      allowed: userAllowedOnServers(u),
      is_test_subscription: u.is_test_subscription === 1,
      total_gb: u.total_gb,
      traffic_up: u.traffic_up,
      traffic_down: u.traffic_down,
      used_text: fmtBytes(u.traffic_up + u.traffic_down),
      total_text: u.total_gb > 0 ? fmtBytes(u.total_gb * 1073741824) : "∞",
      expiry_time: u.expiry_time,
      stats: subscriptionProfileStats(u),
      tickets: u.dropper_tickets,
      devices: subscriptionDeviceInfoForWebApp(u),
      whitelist: buildWhitelistStateForSubscription(u),
      gb_piggy:
        u.total_gb <= 0
          ? {
              accumulated_gb: getRouletteGbPiggy(u.id),
              exchange_threshold: ROULETTE_GB_PIGGY_EXCHANGE_THRESHOLD,
              can_exchange: getRouletteGbPiggy(u.id) >= ROULETTE_GB_PIGGY_EXCHANGE_THRESHOLD,
            }
          : null,
    };
  });
  const referralCfg = getReferralProgram();
  const inviterIds = linked.map((u) => u.id);
  const rewardRows = listReferralRewardsForInviterUsers(inviterIds).sort((a, b) => {
    const ta = Date.parse(a.created_at || "");
    const tb = Date.parse(b.created_at || "");
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });
  const botName = await resolveTelegramBotUsername();
  const inviteLink = (visibleLinked[0] ?? linked[0]) && botName ? `https://t.me/${botName}?start=ref_${(visibleLinked[0] ?? linked[0])!.id}` : "";
  const shop = getSubscriptionShop();
  const testPlan = shop.test_plan;
  const testAvailable = isTestSubscriptionEligible(tgId);
  const activeGame = getWebAppActiveGame();
  const tickets = sumDropperTicketsForTgUser(tgId);
  const ticketsPerPurchase = getGameTicketsPerPurchase();
  const whitelist = buildWhitelistOfferForMiniApp(visibleLinked, tgId);
  const instrPhotoPath = getWhitelistVaultSettings().instruction.photo_path;
  const base = resolvePublicBaseUrl();
  const whitelist_instruction_photo_url =
    instrPhotoPath && base
      ? `${base}/api/whitelist-vault/instruction/photo/${encodeURIComponent(instrPhotoPath)}`
      : null;
  return {
    tg_id: tgId,
    brand_name: publicBrandName("VPN"),
    name: displayName,
    avatar_url: avatarUrl,
    stats_html: visibleLinked.length > 0 ? formatStatsHtml(visibleLinked) : "Подписок пока нет.",
    subscriptions,
    device_limit: deviceLimitSettingsForWebApp(),
    payment_url: resolveClientPaymentUrl(shop.payment_url),
    payment_methods: resolveClientPaymentMethods(shop),
    receipt_auto_check_enabled: isScreenshotsAutoCheckActive(shop),
    pdf_auto_check_enabled: Boolean(shop.pdf_auto_check?.enabled),
    screenshot_auto_check_enabled: isScreenshotsAutoCheckActive(shop),
    plans: shop.plans,
    topup_plans: shop.topup_plans,
    stars: {
      enabled: shop.stars?.enabled === true,
      discount_percent: Math.min(90, Math.max(0, Math.floor(Number(shop.stars?.discount_percent) || 0))),
      rub_per_star: Number(shop.stars?.rub_per_star) > 0 ? Number(shop.stars?.rub_per_star) : 2.0,
    },
    test_plan: {
      enabled: testPlan.enabled,
      available: testAvailable,
      title: testPlan.title,
      total_gb: testPlan.total_gb,
      days: testPlan.days,
      price_rub: testPlan.price_rub,
      price_stars: Math.max(0, Math.floor(Number(testPlan.price_stars) || 0)),
      is_free: testPlan.is_free === true,
    },
    sales_disabled_for_new: visibleLinked.length === 0 && shop.sales_disabled,
    gift_subscription_enabled: isGiftSubscriptionEnabled(),
    gift_subscription_buyer_bonus_days: isGiftSubscriptionEnabled()
      ? Math.max(0, Math.floor(Number(shop.gift_subscription_buyer_bonus_days) || 0))
      : 0,
    gift_subscriptions: isGiftSubscriptionEnabled()
      ? listReadyGiftsForBuyer(tgId).map((g) => giftPublicDto(g))
      : [],
    webapp_desktop_fullscreen: getPanelSettings().ui.webAppDesktopFullscreen === true,
    webapp_desktop_layout: getPanelSettings().ui.webAppDesktopLayout ?? 1,
    webapp_new_design: true,
    webapp_accent: normalizePanelWebAppAccent(getPanelSettings().ui.webAppAccent),
    webapp_new_year_theme: getPanelSettings().ui.webAppNewYearTheme === true,
    roulette_purchase_discount: (() => {
      const d = getRoulettePurchaseDiscount(tgId);
      if (!d) return null;
      return {
        discount_percent: d.discount_percent,
        queue_count: countRoulettePurchaseDiscounts(tgId),
      };
    })(),
    referral_purchase_discount: (() => {
      if (getRoulettePurchaseDiscount(tgId)) return null;
      const d = getActiveReferralDiscount(tgId);
      if (!d) return null;
      return { discount_percent: d.percent, inviter_name: d.inviter_label };
    })(),
    active_game: activeGame,
    game_tab_visible: activeGame !== "none",
    tickets_per_purchase: ticketsPerPurchase,
    roulette: {
      ...getRoulettePublicConfig(),
      tickets,
      ticket_shop: getRouletteTicketShopPublicForUser(tgId),
      // История догружается при открытии вкладки игры (см. /webapp/roulette/history).
      history: [] as Array<Record<string, unknown>>,
      ticket_purchase_history: [] as Array<Record<string, unknown>>,
    },
    support_appeals: {
      enabled: getSupportAppealsConfig().enabled,
    },
    referral: {
      enabled: referralCfg.enabled,
      invite_copy_text: referralCfg.invite_copy_text,
      invite_link: inviteLink,
      inviter_reward_gb: referralCfg.inviter_reward_gb,
      inviter_reward_days: referralCfg.inviter_reward_days,
      invited_discount_percent: referralCfg.invited_discount_percent,
      brand_name: getPanelSettings().panel.brandName.trim() || "Клиент",
      invited_friends: rewardRows.map((r) => ({
        reward_id: r.id,
        name: String(r.invitee_name || "Пользователь"),
        tg_user_id: r.invitee_tg_user_id,
        status: r.status,
        created_at: r.created_at,
        reward_gb: r.reward_gb,
        reward_days: r.reward_days,
      })),
    },
    whitelist: {
      ...whitelist,
      instruction: {
        ...whitelist.instruction,
        photo_url: whitelist_instruction_photo_url,
      },
    },
    combo_offers: buildComboOffersForClient(tgId, visibleLinked),
    daily_gift: buildDailyGiftWebAppState(
      tgId,
      subscriptions.find((s) => s.stats.subscription_active)?.id ?? subscriptions[0]?.id,
    ),
    home_banners: listEnabledWebappBanners().map((b) => ({
      id: b.id,
      image_url: `/api/webapp-banners/image/${encodeURIComponent(b.image_path)}`,
      action_type: b.action_type,
      action_value: b.action_value,
    })),
    home_banners_interval_sec: getWebappBannerIntervalSec(),
    settings: (() => {
      try {
        return getUserSettings(tgId);
      } catch {
        return defaultUserSettings(tgId);
      }
    })(),
  };
}

router.post("/webapp/profile", async (req, res) => {
  const initData = String((req.body as { init_data?: unknown })?.init_data ?? "").trim();
  const ver = verifyTelegramWebAppInitData(initData);
  if (!ver.ok) {
    res.status(401).json({ error: "tg_webapp_auth_required", reason: ver.reason });
    return;
  }
  const tgId = parseTgId(String(ver.user.id ?? ""));
  if (!tgId) {
    res.status(401).json({ error: "tg_webapp_auth_required", reason: "bad_user_id" });
    return;
  }
  try {
    recordWebAppOpen({
      tg_id: tgId,
      username: ver.user.username,
      first_name: ver.user.first_name,
      last_name: ver.user.last_name,
    });
  } catch {
    /* ignore telemetry error */
  }
  const cached = getCachedProfileDto(tgId);
  if (cached) {
    res.json(cached);
    return;
  }
  const displayNameHint =
    `${String(ver.user.first_name ?? "").trim()} ${String(ver.user.last_name ?? "").trim()}`.trim() ||
    (ver.user.username ? `@${ver.user.username}` : "");
  const profile = await buildMySubWebAppProfileDto(tgId, { displayNameHint });
  setCachedProfileDto(tgId, profile);
  res.json(profile);
});

router.post("/webapp/settings", async (req, res) => {
  const body = (req.body ?? {}) as {
    init_data?: unknown;
    allow_broadcasts?: unknown;
    notify_expiry?: unknown;
    notify_traffic?: unknown;
    theme?: unknown;
    accent?: unknown;
    language?: unknown;
  };
  const initData = String(body.init_data ?? "").trim();
  const ver = verifyTelegramWebAppInitData(initData);
  if (!ver.ok) {
    res.status(401).json({ error: "tg_webapp_auth_required", reason: ver.reason });
    return;
  }
  const tgId = parseTgId(String(ver.user.id ?? ""));
  if (!tgId) {
    res.status(401).json({ error: "tg_webapp_auth_required", reason: "bad_user_id" });
    return;
  }

  const patch: UserSettingsPatch = {};
  if (typeof body.allow_broadcasts === "boolean") patch.allow_broadcasts = body.allow_broadcasts;
  if (typeof body.notify_expiry === "boolean") patch.notify_expiry = body.notify_expiry;
  if (typeof body.notify_traffic === "boolean") patch.notify_traffic = body.notify_traffic;
  if (typeof body.theme === "string") {
    const t = body.theme.trim().toLowerCase();
    if (t === "dark" || t === "light" || t === "system") patch.theme = t;
  }
  if (typeof body.accent === "string") {
    const a = body.accent.trim().toLowerCase();
    if (a === "crimson" || a === "blue" || a === "violet" || a === "emerald" || a === "amber" || a === "cyan") {
      patch.accent = a;
    }
  }
  if (typeof body.language === "string") {
    const l = body.language.trim().toLowerCase();
    if (l === "ru" || l === "en" || l === "de") {
      patch.language = l;
    }
  }

  const updated = updateUserSettings(tgId, patch);
  invalidateProfileDtoCache(tgId);
  res.json({ ok: true, settings: updated });
});

/** Admin: профиль WebApp по tg_id (только чтение, без init_data). */
router.get("/admin/webapp-profile/:tgId", requireAuth, async (req, res) => {
  const tgId = parseTgId(String(req.params.tgId ?? ""));
  if (!tgId) {
    res.status(400).json({ error: "bad_tg_id" });
    return;
  }
  try {
    const profile = await buildMySubWebAppProfileDto(tgId);
    res.json(profile);
  } catch (e) {
    console.error("[mysub] admin webapp-profile:", e);
    res.status(500).json({ error: "profile_failed" });
  }
});

router.post("/webapp/daily-gift/claim", async (req, res) => {
  const body = (req.body ?? {}) as { init_data?: unknown; user_id?: unknown };
  const initData = String(body.init_data ?? "").trim();
  const ver = verifyTelegramWebAppInitData(initData);
  if (!ver.ok) {
    res.status(401).json({ error: "tg_webapp_auth_required", reason: ver.reason });
    return;
  }
  const tgId = parseTgId(String(ver.user.id ?? ""));
  if (!tgId) {
    res.status(400).json({ error: "bad_payload" });
    return;
  }
  const userIdRaw = body.user_id != null ? Math.floor(Number(body.user_id)) : 0;
  const userId = userIdRaw > 0 ? userIdRaw : undefined;
  if (userId) {
    const linked = findUsersByTelegramChatId(tgId);
    if (!linked.some((u) => u.id === userId)) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
  }
  const result = await claimDailyGift(tgId, userId, {
    tgUsername: String(ver.user.username ?? "").trim() || null,
  });
  const stateUserId = result.user_id ?? userId;
  if (!result.ok) {
    const status =
      result.error === "disabled" || result.error === "no_prize"
        ? 404
        : result.error === "no_subscription" || result.error === "forbidden"
          ? 403
        : result.error === "subscription_required"
          ? 400
        : result.error === "prize_limit_reached" || result.error === "already_claimed"
          ? 409
          : 400;
    res.status(status).json({
      error: result.error,
      gift: result.gift ?? null,
      user_id: stateUserId ?? null,
      daily_gift: stateUserId ? buildDailyGiftWebAppState(tgId, stateUserId) : buildDailyGiftWebAppState(tgId),
    });
    return;
  }
  res.json({
    ok: true,
    gift: result.gift,
    user_id: result.user_id,
    daily_gift: buildDailyGiftWebAppState(tgId, result.user_id),
  });
});

/** Бесплатная тестовая подписка (is_free) — мгновенная выдача без чека. */
router.post("/webapp/claim-test", async (req, res) => {
  const body = (req.body ?? {}) as { init_data?: unknown };
  const initData = String(body.init_data ?? "").trim();
  const ver = verifyTelegramWebAppInitData(initData);
  if (!ver.ok) {
    res.status(401).json({ error: "tg_webapp_auth_required", reason: ver.reason });
    return;
  }
  const tgId = parseTgId(String(ver.user.id ?? ""));
  if (!tgId) {
    res.status(400).json({ error: "bad_payload" });
    return;
  }
  const shop = getSubscriptionShop();
  if (!shop.test_plan.is_free) {
    res.status(400).json({ error: "not_free", message: "Тестовая подписка не бесплатная." });
    return;
  }
  if (!isTestSubscriptionEligible(tgId)) {
    res.status(403).json({ error: "not_eligible", message: "Тестовая подписка недоступна." });
    return;
  }
  const result = await grantFreeTestSubscription({
    chatId: tgId,
    tgUserId: tgId,
    username: String(ver.user.username ?? "").trim() || undefined,
    firstName: String(ver.user.first_name ?? "").trim() || undefined,
    notifyClient: true,
  });
  if (!result.ok) {
    const status = result.code === "not_eligible" ? 403 : 400;
    res.status(status).json({ error: result.code ?? "claim_failed", message: result.error });
    return;
  }
  try {
    const profile = await buildMySubWebAppProfileDto(tgId);
    res.json({
      ok: true,
      subscription_url: result.subscription_url,
      user_id: result.user.id,
      profile,
    });
  } catch (e) {
    console.error("[mysub] claim-test profile:", e);
    res.json({
      ok: true,
      subscription_url: result.subscription_url,
      user_id: result.user.id,
    });
  }
});

router.post("/webapp/daily-gift/reminder", async (req, res) => {
  const body = (req.body ?? {}) as { init_data?: unknown; enabled?: unknown };
  const initData = String(body.init_data ?? "").trim();
  const ver = verifyTelegramWebAppInitData(initData);
  if (!ver.ok) {
    res.status(401).json({ error: "tg_webapp_auth_required", reason: ver.reason });
    return;
  }
  const tgId = parseTgId(String(ver.user.id ?? ""));
  if (!tgId) {
    res.status(400).json({ error: "bad_payload" });
    return;
  }
  const enabled = body.enabled !== false;
  setDailyGiftReminder(tgId, enabled);
  if (getTelegramBotToken()) {
    const confirmHtml = enabled
      ? "🔔 <b>Напоминания о ежедневном подарке включены</b>\n\nМы напишем вам в чат, когда подарок будет готов."
      : "🔕 Напоминания о ежедневном подарке выключены.";
    try {
      await sendTelegramHtml(tgId, confirmHtml);
    } catch (e) {
      console.error("[daily-gift] reminder confirm notify:", e);
    }
  }
  res.json({ ok: true, reminder_enabled: enabled, daily_gift: buildDailyGiftWebAppState(tgId) });
});

router.post("/webapp/daily-gift/seen", (req, res) => {
  const body = (req.body ?? {}) as { init_data?: unknown };
  const initData = String(body.init_data ?? "").trim();
  const ver = verifyTelegramWebAppInitData(initData);
  if (!ver.ok) {
    res.status(401).json({ error: "tg_webapp_auth_required", reason: ver.reason });
    return;
  }
  const tgId = parseTgId(String(ver.user.id ?? ""));
  if (!tgId) {
    res.status(400).json({ error: "bad_payload" });
    return;
  }
  logDailyGiftBlockSeen(tgId);
  res.json({ ok: true });
});

router.post("/webapp/referral-reward", async (req, res) => {
  const body = (req.body ?? {}) as ClaimReferralBody;
  const initData = String(body.init_data ?? "").trim();
  const ver = verifyTelegramWebAppInitData(initData);
  if (!ver.ok) {
    res.status(401).json({ error: "tg_webapp_auth_required", reason: ver.reason });
    return;
  }
  const tgId = parseTgId(String(ver.user.id ?? ""));
  const rewardId = String(body.reward_id ?? "").trim();
  const kind = String(body.kind ?? "").trim().toLowerCase();
  if (!tgId || !rewardId || (kind !== "gb" && kind !== "days")) {
    res.status(400).json({ error: "bad_payload" });
    return;
  }
  res.status(400).json({ error: "reward_granted_automatically" });
});

router.post("/webapp/promo/preview", async (req, res) => {
  const body = (req.body ?? {}) as {
    init_data?: unknown;
    code?: unknown;
    original_price_rub?: unknown;
    plan_id?: unknown;
    duration_months?: unknown;
    purchase_kind?: unknown;
  };
  const initData = String(body.init_data ?? "").trim();
  const ver = verifyTelegramWebAppInitData(initData);
  if (!ver.ok) {
    res.status(401).json({ error: "tg_webapp_auth_required", reason: ver.reason });
    return;
  }
  const tgId = parseTgId(String(ver.user.id ?? ""));
  const code = String(body.code ?? "").trim();
  const original = Math.max(0, Math.floor(Number(body.original_price_rub) || 0));
  const planIdRaw = Math.floor(Number(body.plan_id));
  const planId = Number.isFinite(planIdRaw) && planIdRaw > 0 ? planIdRaw : undefined;
  const durationRaw = Math.floor(Number(body.duration_months));
  const durationMonths = [1, 3, 6, 12].includes(durationRaw) ? durationRaw : undefined;
  const kindRaw = String(body.purchase_kind ?? "").trim().toLowerCase();
  const purchaseKind = kindRaw === "topup" ? "topup" : kindRaw === "subscription" ? "subscription" : undefined;
  if (!tgId || !code) {
    res.status(400).json({ error: "bad_payload" });
    return;
  }
  const cleanPromo = getPromoCodeByText(code);
  if (cleanPromo && isOneTimePromoCode(cleanPromo)) {
    cancelPendingSessionsForPromoUser(cleanPromo.id, tgId);
  }
  try {
    const calc = applyPromoCodeForUser({
      code,
      tg_user_id: tgId,
      original_price_rub: original,
      plan_id: planId,
      duration_months: durationMonths,
      purchase_kind: purchaseKind,
    });
    res.json(calc);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg === "promo_not_found") {
      res.status(404).json({ error: msg });
      return;
    }
    if (msg === "promo_duration_not_allowed") {
      res.status(409).json({
        error: msg,
        allowed_durations: cleanPromo?.apply_duration_months ?? [],
      });
      return;
    }
    if (msg === "promo_already_used" || msg === "promo_user_limit_reached" || msg === "promo_limit_reached") {
      res.status(409).json({ error: msg });
      return;
    }
    res.status(400).json({ error: msg });
  }
});

type SupportAppealBody = {
  init_data?: unknown;
  text?: unknown;
  photos?: unknown;
};

const supportAppealRateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: process.env.NODE_ENV === "test" || Boolean(process.env.VITEST) ? 1000 : 5,
  message: "Слишком много обращений. Попробуйте через минуту.",
});

router.post("/webapp/support-appeal", supportAppealRateLimiter, async (req, res) => {
  const body = (req.body ?? {}) as SupportAppealBody;
  const initData = String(body.init_data ?? "").trim();
  const ver = verifyTelegramWebAppInitData(initData);
  if (!ver.ok) {
    res.status(401).json({ error: "tg_webapp_auth_required", reason: ver.reason });
    return;
  }
  if (!getSupportAppealsConfig().enabled) {
    res.status(403).json({ error: "support_disabled" });
    return;
  }
  const tgId = parseTgId(String(ver.user.id ?? ""));
  if (!tgId) {
    res.status(400).json({ error: "bad_payload" });
    return;
  }
  const text = String(body.text ?? "").trim().slice(0, 8000);
  const photosRaw = Array.isArray(body.photos) ? body.photos : [];
  const photoParts: { mime: string; bytes: Uint8Array; name: string }[] = [];
  for (const item of photosRaw.slice(0, 5)) {
    if (!item || typeof item !== "object") continue;
    const o = item as { base64?: unknown; mime?: unknown; name?: unknown };
    const b64 = String(o.base64 ?? "").trim();
    const parsed = parseDataUrl(b64.startsWith("data:") ? b64 : `data:image/jpeg;base64,${b64}`);
    if (!parsed) continue;
    if (parsed.bytes.length === 0 || parsed.bytes.length > MAX_APPEAL_PHOTO_BYTES) {
      res.status(413).json({ error: "photo_too_large", message: "Размер фото не должен превышать 5 МБ." });
      return;
    }
    const magicMime = detectImageMagicMime(parsed.bytes);
    if (!magicMime) {
      res.status(400).json({ error: "invalid_photo_format", message: "Допустимы только изображения JPEG, PNG, GIF или WebP." });
      return;
    }
    photoParts.push({
      mime: magicMime,
      bytes: parsed.bytes,
      name: String(o.name ?? "photo.jpg").trim() || "photo.jpg",
    });
  }
  if (!text && photoParts.length === 0) {
    res.status(400).json({ error: "empty_appeal" });
    return;
  }
  try {
    const linkedAppeal = findUsersByTelegramChatId(tgId);
    const row = createSupportAppeal({
      tg_chat_id: tgId,
      tg_user_id: tgId,
      tg_username: String(ver.user.username ?? "").trim() || undefined,
      tg_first_name: String(ver.user.first_name ?? "").trim() || undefined,
      user_id: linkedAppeal[0]?.id,
      text: text || "(без текста)",
      photo_file_ids: [],
      photo_paths: [],
      source: "webapp",
    });
    const photoPaths: string[] = [];
    for (let i = 0; i < photoParts.length; i++) {
      const p = photoParts[i]!;
      photoPaths.push(saveAppealUserPhoto(row.id, i, Buffer.from(p.bytes), p.mime));
    }
    if (photoPaths.length > 0) {
      patchSupportAppealPhotoPaths(row.id, photoPaths);
    }
    const appealForNotify = getSupportAppeal(row.id) ?? row;
    let aiHandled = false;
    if (getSupportAppealsConfig().ai_first_line_enabled) {
      try {
        const { maybeHandleSupportAppealWithAi } = await import("../supportAppealAutoReply.js");
        const aiRes = await maybeHandleSupportAppealWithAi(appealForNotify);
        if (aiRes.handled && aiRes.confidence === "resolved_candidate") {
          res.json({ ok: true, appeal_id: row.id, ai_answered: true });
          return;
        }
        aiHandled = aiRes.handled;
      } catch (e) {
        console.error("[support] webapp L1 AI:", e);
      }
    }
    if (!aiHandled) {
      await notifyAdminsNewSupportAppeal(appealForNotify);
    }
    const tag =
      ver.user.username && String(ver.user.username).trim()
        ? `@${escHtml(String(ver.user.username).replace(/^@/, ""))}`
        : escHtml(String(ver.user.first_name ?? "").trim() || `id ${tgId}`);
    const panelBase = resolvePublicBaseUrl();
    const captionBase =
      `📩 <b>Обращение из WebApp</b>\n` +
      `Пользователь: <b>${tag}</b> (chat <code>${tgId}</code>)\n\n` +
      `${text ? escHtml(text.slice(0, 500)) : "<i>без текста</i>"}\n\n` +
      (panelBase
        ? `Перейдите в панель «Обращения»: <a href="${escHtml(panelBase)}/support-appeals">${escHtml(panelBase)}/support-appeals</a>`
        : "");
    const admins = getTelegramPaymentNotifyChatIds();
    for (const adminChat of admins) {
      try {
        if (photoParts.length === 0) {
          await sendTelegramHtml(adminChat, captionBase);
        } else {
          for (let i = 0; i < photoParts.length; i++) {
            const p = photoParts[i]!;
            await sendTelegramPhotoBinary(adminChat, p.bytes, {
              caption: i === 0 ? captionBase : undefined,
              filename: p.name,
              mimeType: p.mime,
              parse_mode: "HTML",
            });
          }
        }
      } catch {
        // skip admin
      }
    }
    res.json({ ok: true, appeal_id: row.id });
  } catch (e) {
    console.error("[mysub] support-appeal:", e);
    res.status(500).json({ error: "submit_failed" });
  }
});

registerMySubPaymentAndGiftRoutes(router);

export default router;
