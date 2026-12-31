import type { WebAppAccentId } from "../webAppAccents";
import { handle, jsonHeaders } from "./client";
import type { ClientPaymentMethodDto, ComboOfferPublicDto, SbpBankDto, ShopStarsDto } from "./payments";
import type { MySubRoulettePrizeDto, RouletteGbPiggyDto, RouletteTicketShopPublicDto } from "./roulette";

export type MySubProfileDto = {
  tg_id: number;
  brand_name?: string;
  name: string;
  avatar_url: string | null;
  stats_html: string;
  subscriptions: Array<{
    id: number;
    name: string;
    subscription_url: string;
    enable: boolean;
    allowed: boolean;
    is_test_subscription?: boolean;
    total_gb: number;
    traffic_up: number;
    traffic_down: number;
    used_text: string;
    total_text: string;
    expiry_time: number;
    tickets?: number;
    gb_piggy?: RouletteGbPiggyDto | null;
    stats: {
      subscription_active: boolean;
      access_ok: boolean;
      unlimited_time: boolean;
      unlimited_traffic: boolean;
      remaining_ms: number | null;
      remaining_days: number | null;
      remaining_gb?: number | null;
      time_progress: number | null;
      traffic_percent: number | null;
      expiry_label: string | null;
    };
    devices?: MySubDevicesInfoDto;
    daily_gift?: MySubDailyGiftDto;
    whitelist?: {
      can_buy: boolean;
      status: "none" | "active" | "suspended" | "expired";
      block_reason?: string | null;
      active_until?: string | null;
      remaining_days?: number | null;
    };
  }>;
  device_limit?: {
    enabled: boolean;
    purchase_enabled: boolean;
    purchase_price_rub: number;
    purchase_price_stars?: number;
    default_slots: number;
  };
  payment_url: string;
  /** `null` — новые способы оплаты выключены, показываем одну ссылку `payment_url`. */
  payment_methods?: ClientPaymentMethodDto[] | null;
  /** Включена автопроверка скриншотов чеков (если с чеком всё ок — автоапрув). */
  receipt_auto_check_enabled?: boolean;
  /** Включена автопроверка PDF-чеков. */
  pdf_auto_check_enabled?: boolean;
  /** Включена автопроверка скриншотов/фото чеков (Gemini Vision). */
  screenshot_auto_check_enabled?: boolean;
  plans: Array<{
    id: number;
    title: string;
    total_gb: number;
    days: number;
    price_rub: number;
    price_stars?: number;
    device_limit_count?: number;
  }>;
  topup_plans: Array<{ id: number; title: string; add_gb: number; price_rub: number; price_stars?: number }>;
  stars?: ShopStarsDto;
  combo_offers?: ComboOfferPublicDto[];
  test_plan?: {
    enabled: boolean;
    available: boolean;
    title: string;
    total_gb: number;
    days: number;
    price_rub: number;
    price_stars?: number;
    is_free?: boolean;
    device_limit_count?: number;
  };
  sales_disabled_for_new?: boolean;
  /** Покупка подписки в подарок другу (ссылка t.me/?start=gift_…). */
  gift_subscription_enabled?: boolean;
  /** Дни бонуса дарителю после активации другом. */
  gift_subscription_buyer_bonus_days?: number;
  gift_subscriptions?: MySubGiftSubscriptionDto[];
  /** Разворачивать Mini App на весь экран в Telegram Desktop / web. */
  webapp_desktop_fullscreen?: boolean;
  /** Вариант адаптации WebApp на широких экранах ПК и iPad (1..4). */
  webapp_desktop_layout?: 1 | 2 | 3 | 4;
  /** Новый дизайн Mini App (настройка панели). */
  webapp_new_design?: boolean;
  /** Палитра акцентного цвета Mini App (настройка панели, только новый дизайн). */
  webapp_accent?: WebAppAccentId;
  /** Новогодняя тема Mini App («Стеклянная зимняя ночь», настройка панели). */
  webapp_new_year_theme?: boolean;
  roulette_purchase_discount?: { discount_percent: number } | null;
  /** Скидка за приглашение: до первой оплаты гостя без подписок. */
  referral_purchase_discount?: { discount_percent: number; inviter_name: string } | null;
  active_game?: "none" | "roulette";
  game_tab_visible?: boolean;
  tickets_per_purchase?: number;
  roulette?: {
    enabled: boolean;
    tickets: number;
    tickets_per_purchase: number;
    chance_sum: number;
    /** `wheel` — классическое колесо; `case` — лента как CS-кейс. */
    ui_mode?: "wheel" | "case";
    prizes: MySubRoulettePrizeDto[];
    ticket_shop?: RouletteTicketShopPublicDto;
    history: Array<{
      kind?: "spin";
      id: number;
      date: string;
      prize: string;
      status: string;
      error_message?: string | null;
    }>;
    ticket_purchase_history?: Array<{
      kind: "ticket_purchase";
      id: string;
      date: string;
      tickets: number;
      payment_type: "subscription_days" | "traffic_gb";
      cost: number;
    }>;
  };
  support_appeals: {
    enabled: boolean;
  };
  referral: {
    enabled: boolean;
    invite_copy_text: string;
    invite_link: string;
    inviter_reward_gb?: number;
    inviter_reward_days?: number;
    invited_discount_percent?: number;
    brand_name?: string;
    invited_friends: Array<{
      reward_id: string;
      name: string;
      tg_user_id: number;
      status: "pending" | "claimed";
      created_at: string;
      reward_gb: number;
      reward_days: number;
    }>;
  };
  whitelist?: {
    visible: boolean;
    status: "hidden" | "not_connected" | "connected" | "suspended" | "expired";
    access_status?: "none" | "active" | "suspended" | "expired";
    price_rub: number;
    price_stars?: number;
    description: string;
    active_until: string | null;
    remaining_days?: number | null;
    can_buy: boolean;
    block_reason?: string | null;
    purchase_user_id?: number | null;
    eligible_subscription_ids?: number[];
    instruction: {
      title: string;
      text: string;
      has_photo: boolean;
      photo_url?: string | null;
    };
  };
  daily_gift?: MySubDailyGiftDto;
  /** Рекламные баннеры на главной (enabled, по sort_order). */
  home_banners?: Array<{
    id: string;
    image_url: string;
    action_type: "none" | "url" | "open";
    action_value: string | null;
  }>;
  home_banners_interval_sec?: number;
  settings?: UserSettingsDto;
};

export type UserThemePreference = "dark" | "light" | "system";
export type UserAccentPreference = "crimson" | "blue" | "violet" | "emerald" | "amber" | "cyan";
export type UserLanguagePreference = "ru" | "en" | "de";

export type UserSettingsDto = {
  tg_user_id: number;
  allow_broadcasts: boolean;
  notify_expiry: boolean;
  notify_traffic: boolean;
  theme?: UserThemePreference;
  accent?: UserAccentPreference;
  language?: UserLanguagePreference;
  updated_at?: string;
};

export type MySubDailyGiftDto = {
  enabled: boolean;
  visible: boolean;
  can_open: boolean;
  opened: boolean;
  golden: boolean;
  reminder_enabled: boolean;
  day_key: string;
  empty_message: string | null;
  banner_image_url: string | null;
  prize_preview: {
    id: string;
    title: string;
    type: "gb" | "days" | "promo" | "discount";
    value: string;
    description: string;
    golden: boolean;
  } | null;
  opened_gift: {
    title: string;
    type: "gb" | "days" | "promo" | "discount";
    value: string;
    description: string;
    golden: boolean;
    status: "applied" | "failed" | "pending";
    error_message: string | null;
    credit_mode?: "direct" | "piggy" | null;
  } | null;
  next_reset_at: string | null;
};

export async function loadSbpBanks(): Promise<{ banks: SbpBankDto[]; stale: boolean }> {
  const res = await fetch("/api/mysub/sbp-banks");
  const data = (await handle(res)) as { banks?: SbpBankDto[]; stale?: boolean };
  return {
    banks: Array.isArray(data.banks) ? data.banks : [],
    stale: data.stale === true,
  };
}

export async function loadMySubWebAppProfile(initData: string): Promise<MySubProfileDto> {
  const res = await fetch("/api/mysub/webapp/profile", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ init_data: initData }),
  });
  return handle(res);
}

export async function loadMySubRouletteHistory(initData: string): Promise<{
  history: NonNullable<MySubProfileDto["roulette"]>["history"];
  ticket_purchase_history: NonNullable<MySubProfileDto["roulette"]>["ticket_purchase_history"];
}> {
  const res = await fetch("/api/mysub/webapp/roulette/history", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ init_data: initData }),
  });
  const data = await handle<{
    ok?: boolean;
    history?: NonNullable<MySubProfileDto["roulette"]>["history"];
    ticket_purchase_history?: NonNullable<MySubProfileDto["roulette"]>["ticket_purchase_history"];
  }>(res);
  return {
    history: Array.isArray(data.history) ? data.history : [],
    ticket_purchase_history: Array.isArray(data.ticket_purchase_history) ? data.ticket_purchase_history : [],
  };
}

/** Admin: WebApp-профиль клиента по Telegram id (только чтение). */
export async function loadAdminMySubWebAppProfile(tgId: number): Promise<MySubProfileDto> {
  const res = await fetch(`/api/mysub/admin/webapp-profile/${encodeURIComponent(String(tgId))}`, {
    credentials: "include",
  });
  return handle(res);
}

export async function updateMySubUserSettings(
  initData: string,
  patch: Partial<Omit<UserSettingsDto, "tg_user_id" | "updated_at">>,
): Promise<{ ok: boolean; settings: UserSettingsDto }> {
  const res = await fetch("/api/mysub/webapp/settings", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ init_data: initData, ...patch }),
  });
  return handle(res);
}

export type MySubDevicesInfoDto = {
  enabled: boolean;
  used: number;
  limit: number;
  over_limit?: number;
  free_slots: number;
  can_buy_slot: boolean;
  purchase_enabled?: boolean;
  purchase_price_rub: number;
  purchase_price_stars?: number;
  devices: Array<{
    id: string;
    device_name: string;
    device_type: string;
    device_icon: string;
    last_seen_at: string;
    last_ip: string;
    subscription_url: string;
    status?: "active" | "over_limit";
  }>;
};

export type MySubGiftSubscriptionDto = {
  id: string;
  token: string;
  status: "pending_payment" | "ready" | "claimed" | "cancelled" | "expired";
  plan_title: string;
  duration_months: number;
  total_gb: number;
  days: number;
  device_limit_count: number;
  price_rub: number;
  claim_link: string;
  expires_at: string;
  ready_at?: string | null;
  claimed_at?: string | null;
  buyer_bonus_days?: number;
  buyer_bonus_applied?: boolean;
};

export async function sendMySubPaymentProof(payload: {
  init_data: string;
  pay_kind?: "subscription" | "topup" | "test" | "white_lists" | "device_slot" | "combo" | "bulk_subscription_renewal";
  user_id?: number;
  user_ids?: number[];
  plan_id: number;
  photo_base64: string;
  photo_mime?: string;
  photo_name?: string;
  new_subscription_name?: string;
  promo_code?: string;
  combo_offer_id?: string;
  duration_months?: 1 | 3 | 6 | 12;
  is_gift?: boolean;
}): Promise<{
  ok: boolean;
  session_id?: string;
  auto_confirmed?: boolean;
  gift?: MySubGiftSubscriptionDto;
  gift_pending?: boolean;
  local_auto_confirmed?: boolean;
  promo_consumed?: boolean;
}> {
  const res = await fetch("/api/mysub/webapp/payment-proof", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export async function mySubStarsCheckout(payload: {
  init_data: string;
  pay_kind?: "subscription" | "topup" | "test" | "white_lists" | "device_slot" | "combo" | "bulk_subscription_renewal";
  user_id?: number;
  user_ids?: number[];
  plan_id: number;
  new_subscription_name?: string;
  promo_code?: string;
  combo_offer_id?: string;
  duration_months?: 1 | 3 | 6 | 12;
  is_gift?: boolean;
  prefer_invoice_link?: boolean;
}): Promise<{
  ok: boolean;
  session_id?: string;
  stars_amount?: number;
  invoice_url?: string;
  error?: string;
  message?: string;
  promo_consumed?: boolean;
}> {
  const res = await fetch("/api/mysub/webapp/stars-checkout", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export async function loadMySubPaymentStatus(
  initData: string,
  sessionId?: string | null,
): Promise<{
  ok: boolean;
  session_id: string | null;
  status: string | null;
  amount_rub: number | null;
  updated_at: string | null;
}> {
  const qs = new URLSearchParams({ init_data: initData });
  if (sessionId && sessionId.trim()) qs.set("session_id", sessionId.trim());
  const res = await fetch(`/api/mysub/webapp/payment-status?${qs.toString()}`);
  return handle(res);
}

export async function mySubRenameDevice(payload: { init_data: string; user_id: number; device_id: string; name: string }) {
  const res = await fetch("/api/mysub/webapp/devices/rename", {
    method: "PATCH",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export async function mySubRemoveDevice(payload: { init_data: string; user_id: number; device_id: string }) {
  const res = await fetch("/api/mysub/webapp/devices/remove", {
    method: "DELETE",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export async function sendMySubSupportAppeal(payload: {
  init_data: string;
  text: string;
  photos?: Array<{ base64: string; mime?: string; name?: string }>;
}): Promise<{ ok: boolean; appeal_id?: string }> {
  const res = await fetch("/api/mysub/webapp/support-appeal", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export type SupportAppealStatus = "new" | "ai_answered" | "in_progress" | "closed";

export type SupportAppealDto = {
  id: string;
  tg_chat_id: number;
  tg_user_id: number;
  tg_username?: string;
  tg_first_name?: string;
  user_id?: number;
  text: string;
  text_preview?: string;
  photo_file_ids: string[];
  photo_paths: string[];
  photo_count?: number;
  status: SupportAppealStatus;
  source: "bot" | "webapp";
  created_at: string;
  updated_at: string;
  taken_at?: string;
  closed_at?: string;
  admin_reply_text?: string;
  admin_reply_photo_paths?: string[];
  ai_reply_text?: string;
  ai_replied_at?: string;
  ai_confidence?: "resolved_candidate" | "needs_human";
};

export type SupportAppealsConfigDto = {
  enabled: boolean;
  ai_first_line_enabled?: boolean;
};

export type SupportAppealsPageDto = {
  config: SupportAppealsConfigDto;
  appeals: SupportAppealDto[];
};

export async function loadSupportAppeals(): Promise<SupportAppealsPageDto> {
  const res = await fetch("/api/support-appeals", { credentials: "include" });
  return handle(res);
}

export async function loadSupportAppealsBadge(): Promise<{ new_count: number }> {
  const res = await fetch("/api/support-appeals/badge", { credentials: "include" });
  return handle(res);
}

export async function saveSupportAppealsConfig(cfg: SupportAppealsConfigDto): Promise<SupportAppealsConfigDto> {
  const res = await fetch("/api/support-appeals/config", {
    method: "PUT",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(cfg),
  });
  return handle(res);
}

export async function takeSupportAppeal(id: string): Promise<{ ok: boolean; appeal: SupportAppealDto }> {
  const res = await fetch(`/api/support-appeals/${encodeURIComponent(id)}/take`, {
    method: "POST",
    credentials: "include",
  });
  return handle(res);
}

export function supportAppealPhotoUrl(id: string, photoIndex: number): string {
  return `/api/support-appeals/${encodeURIComponent(id)}/photo/${photoIndex}`;
}

export function supportAppealReplyPhotoUrl(id: string, photoIndex: number): string {
  return `/api/support-appeals/${encodeURIComponent(id)}/reply-photo/${photoIndex}`;
}

export async function completeSupportAppeal(
  id: string,
  payload: { reply_text: string; photos?: Array<{ base64: string; mime?: string; name?: string }> },
): Promise<{ ok: boolean; appeal: SupportAppealDto }> {
  const res = await fetch(`/api/support-appeals/${encodeURIComponent(id)}/complete`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export async function deleteSupportAppeal(id: string): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/support-appeals/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}

export async function claimMySubDailyGift(payload: {
  init_data: string;
  user_id?: number;
}): Promise<{
  ok: boolean;
  gift: MySubDailyGiftDto["opened_gift"];
  daily_gift: MySubDailyGiftDto;
  user_id?: number;
}> {
  const res = await fetch("/api/mysub/webapp/daily-gift/claim", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export async function claimMySubFreeTest(payload: {
  init_data: string;
}): Promise<{
  ok: boolean;
  subscription_url?: string;
  user_id?: number;
  profile?: MySubProfileDto;
}> {
  const res = await fetch("/api/mysub/webapp/claim-test", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export async function toggleMySubDailyGiftReminder(payload: {
  init_data: string;
  enabled: boolean;
}): Promise<{ ok: boolean; reminder_enabled: boolean; daily_gift: MySubDailyGiftDto }> {
  const res = await fetch("/api/mysub/webapp/daily-gift/reminder", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export async function markMySubDailyGiftSeen(initData: string): Promise<{ ok: boolean }> {
  const res = await fetch("/api/mysub/webapp/daily-gift/seen", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ init_data: initData }),
  });
  return handle(res);
}

export async function grantDropperGameTickets(body: {
  user_ids: number[];
  tickets: number;
}): Promise<{ ok: boolean; selected_rows: number; unique_pools: number; tickets_each: number }> {
  const res = await fetch("/api/roulette-game/grant-tickets", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handle(res);
}

export async function resetAllDropperGameTickets(): Promise<{ ok: boolean }> {
  const res = await fetch("/api/roulette-game/reset-all-tickets", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
  });
  return handle(res);
}

export async function setDropperUserTicketsPool(body: {
  user_id: number;
  tickets: number;
}): Promise<{ ok: boolean; tickets: number }> {
  const res = await fetch("/api/roulette-game/set-user-tickets", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handle(res);
}


export type DailyGiftPrizeType = "gb" | "days" | "promo" | "discount";
export type DailyGiftSelectionMode = "random" | "scheduled" | "queue";

export type DailyGiftPrizeDto = {
  id: string;
  title: string;
  type: DailyGiftPrizeType;
  value: string;
  description: string;
  active: boolean;
  weight: number;
  valid_from: string | null;
  valid_until: string | null;
  max_total_claims: number | null;
  max_per_user: number | null;
  claims_count: number;
  golden?: boolean;
  created_at: string;
  updated_at: string;
};

export type DailyGiftConfigDto = {
  enabled: boolean;
  selection_mode: DailyGiftSelectionMode;
  queue_prize_ids: string[];
  queue_index: number;
  banner_image_url: string | null;
  reset_hour: number;
  reset_minute: number;
  notify_hour: number;
  notify_minute: number;
};

export type DailyGiftAdminDto = {
  config: DailyGiftConfigDto;
  prizes: DailyGiftPrizeDto[];
  schedules: Array<{ day_key: string; prize_id: string }>;
  day_assignments: Array<{ day_key: string; prize_id: string }>;
  claims: Array<{
    id: string;
    tg_user_id: number;
    tg_username: string | null;
    subscription_name?: string | null;
    user_id: number | null;
    day_key: string;
    prize_title: string;
    prize_type: DailyGiftPrizeType;
    prize_golden?: boolean;
    status: string;
    opened_at: string;
  }>;
  events: Array<{ id: string; event: string; detail: string | null; created_at: string; tg_user_id: number | null }>;
  reminders_count: number;
};

export async function loadDailyGiftAdmin(): Promise<DailyGiftAdminDto> {
  const res = await fetch("/api/daily-gift", { credentials: "include" });
  return handle(res);
}

export async function saveDailyGiftConfig(config: Partial<DailyGiftConfigDto>): Promise<DailyGiftConfigDto> {
  const res = await fetch("/api/daily-gift/config", {
    method: "PUT",
    headers: jsonHeaders,
    body: JSON.stringify(config),
    credentials: "include",
  });
  return handle(res);
}

export async function saveDailyGiftPrize(prize: Partial<DailyGiftPrizeDto> & { id?: string }): Promise<DailyGiftPrizeDto> {
  const hasId = Boolean(prize.id);
  const res = await fetch(hasId ? `/api/daily-gift/prizes/${encodeURIComponent(prize.id!)}` : "/api/daily-gift/prizes", {
    method: hasId ? "PUT" : "POST",
    headers: jsonHeaders,
    body: JSON.stringify(prize),
    credentials: "include",
  });
  return handle(res);
}

export async function deleteDailyGiftPrize(id: string): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/daily-gift/prizes/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}

export async function saveDailyGiftSchedule(day_key: string, prize_id: string): Promise<{ ok: boolean }> {
  const res = await fetch("/api/daily-gift/schedules", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ day_key, prize_id }),
    credentials: "include",
  });
  return handle(res);
}

export async function deleteDailyGiftSchedule(dayKey: string): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/daily-gift/schedules/${encodeURIComponent(dayKey)}`, {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}

export async function saveDailyGiftQueue(prize_ids: string[]): Promise<DailyGiftConfigDto> {
  const res = await fetch("/api/daily-gift/queue", {
    method: "PUT",
    headers: jsonHeaders,
    body: JSON.stringify({ prize_ids }),
    credentials: "include",
  });
  return handle(res);
}

export async function resetDailyGiftUserClaim(payload: {
  tg_user_id: number;
  day_key?: string;
}): Promise<{ ok: boolean; removed: number; day_key: string; claims: DailyGiftAdminDto["claims"] }> {
  const res = await fetch("/api/daily-gift/reset-user-claim", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
    credentials: "include",
  });
  return handle(res);
}

export async function sendDailyGiftReminderManual(payload: {
  tg_user_ids: number[];
}): Promise<{
  ok: boolean;
  sent: number;
  failed: number;
  total: number;
  results: Array<{ tg_user_id: number; ok: boolean; error?: string }>;
}> {
  const res = await fetch("/api/daily-gift/send-reminder", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
    credentials: "include",
  });
  return handle(res);
}

// --- Баннеры WebApp ---

export type WebappBannerActionType = "none" | "url" | "open";

export type WebappBannerDto = {
  id: string;
  enabled: boolean;
  sort_order: number;
  image_path: string;
  action_type: WebappBannerActionType;
  action_value: string | null;
  created_at: string;
  updated_at: string;
};

export type WebappBannersAdminDto = {
  banners: WebappBannerDto[];
  interval_sec: number;
  max: number;
  recommended_size: { width: number; height: number };
  deepseek_configured: boolean;
  open_targets: Array<{ id: string; label: string }>;
};

export function webappBannerImageUrl(imagePath: string): string {
  return `/api/webapp-banners/image/${encodeURIComponent(imagePath)}`;
}

export async function loadWebappBannersAdmin(): Promise<WebappBannersAdminDto> {
  const res = await fetch("/api/webapp-banners", { credentials: "include" });
  return handle(res);
}

export async function uploadWebappBanner(payload: {
  image_base64: string;
  action_type?: WebappBannerActionType;
  action_value?: string | null;
  enabled?: boolean;
}): Promise<WebappBannerDto> {
  const res = await fetch("/api/webapp-banners/upload", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
    credentials: "include",
  });
  return handle(res);
}

export async function updateWebappBanner(
  id: string,
  patch: {
    enabled?: boolean;
    action_type?: WebappBannerActionType;
    action_value?: string | null;
    sort_order?: number;
  },
): Promise<WebappBannerDto> {
  const res = await fetch(`/api/webapp-banners/${encodeURIComponent(id)}`, {
    method: "PUT",
    headers: jsonHeaders,
    body: JSON.stringify(patch),
    credentials: "include",
  });
  return handle(res);
}

export async function reorderWebappBanners(order: string[]): Promise<{ banners: WebappBannerDto[]; interval_sec?: number }> {
  const res = await fetch("/api/webapp-banners", {
    method: "PUT",
    headers: jsonHeaders,
    body: JSON.stringify({ order }),
    credentials: "include",
  });
  return handle(res);
}

export async function updateWebappBannerInterval(interval_sec: number): Promise<{ banners: WebappBannerDto[]; interval_sec: number }> {
  const res = await fetch("/api/webapp-banners", {
    method: "PUT",
    headers: jsonHeaders,
    body: JSON.stringify({ interval_sec }),
    credentials: "include",
  });
  return handle(res);
}

export async function deleteWebappBanner(id: string): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/webapp-banners/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}

export async function generateWebappBannerPrompt(brief: string): Promise<{ prompt: string }> {
  const res = await fetch("/api/webapp-banners/generate-prompt", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ brief }),
    credentials: "include",
  });
  return handle(res);
}

