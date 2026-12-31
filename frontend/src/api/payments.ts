import { handle, jsonHeaders, SYNC_STATS_FETCH_TIMEOUT_MS } from "./client";

export type SubscriptionShopPlanDto = {
  id: number;
  title: string;
  total_gb: number;
  days: number;
  price_rub: number;
  /** Цена за один период в Telegram Stars (0/undefined — недоступно). */
  price_stars?: number;
  /** Базовый лимит устройств при покупке тарифа. */
  device_limit_count?: number;
};

export type TopUpShopPlanDto = {
  id: number;
  title: string;
  add_gb: number;
  price_rub: number;
  /** Цена пакета в Telegram Stars (0/undefined — недоступно). */
  price_stars?: number;
};

export type TestSubscriptionPlanDto = {
  enabled: boolean;
  title: string;
  total_gb: number;
  days: number;
  price_rub: number;
  /** Цена в Telegram Stars (0/undefined — недоступно). */
  price_stars?: number;
  /** Без оплаты — мгновенная выдача в боте/WebApp. */
  is_free?: boolean;
  device_limit_count?: number;
};

export type ComboSubscriptionOfferDto = {
  id: string;
  enabled: boolean;
  title: string;
  plan_id: number;
  include_white_lists: boolean;
  include_topup: boolean;
  topup_plan_id: number;
  include_device_slot: boolean;
  discount_percent: number;
};

export type ComboOfferPublicDto = ComboSubscriptionOfferDto & {
  original_rub: number;
  final_rub: number;
  discount_rub: number;
  plan_title: string;
  addon_labels: string[];
  eligible: boolean;
  block_reason: string | null;
  parts?: Array<{ label: string; price_rub: number }>;
  eligible_subscription_ids?: number[];
  eligible_subscription_names?: string[];
  for_subscription_hint?: string | null;
  preferred_subscription_id?: number | null;
};

export type PaymentMethodKind = "link" | "qr" | "phone";

export type ShopCustomPaymentMethodDto = {
  id: string;
  label: string;
  kind: PaymentMethodKind;
  url: string;
  phone: string;
  note: string;
  /** Для `phone`: кнопка выбора банка СБП у клиента. По умолчанию выкл. */
  bank_apps_enabled: boolean;
  enabled: boolean;
};

export type ShopPaymentMethodsDto = {
  enabled: boolean;
  sber_url: string;
  qr_url: string;
  tbank_enabled: boolean;
  sber_enabled: boolean;
  qr_enabled: boolean;
  custom: ShopCustomPaymentMethodDto[];
};

export type ClientPaymentMethodBrand = "tbank" | "sber" | "qr" | "custom";

export type ClientPaymentMethodDto = {
  id: string;
  label: string;
  url: string;
  /** Старые бэкенды не присылают — тогда выводится из `id`. */
  kind?: PaymentMethodKind;
  brand?: ClientPaymentMethodBrand;
  phone?: string;
  note?: string;
  bank_apps_enabled?: boolean;
};

export type SbpBankDto = {
  id: string;
  name: string;
  logoUrl: string;
  schema: string;
  packageName: string;
};

export type ShopStarsDto = {
  enabled: boolean;
  /** Дополнительная скидка % при оплате Stars. */
  discount_percent: number;
  /** Курс обмена: сколько рублей стоит 1 звезда Telegram (например, 2.0). */
  rub_per_star?: number;
};

export type PdfAutoCheckDto = {
  enabled: boolean;
  screenshots_enabled?: boolean;
  recipients: string[];
  max_age_minutes: number;
  notify_admin_on_auto_confirm: boolean;
};

export type PdfReceiptUsageDto = {
  tx_key: string;
  tx_id: string;
  bank: string;
  bank_label?: string;
  source?: "pdf" | "screenshot";
  needs_admin_review?: boolean;
  file_sha256: string;
  session_id: string;
  tg_user_id: number;
  amount_rub: number;
  receipt_at: string;
  used_at: string;
};

export type PdfReceiptTestResultDto = {
  ok: boolean;
  source?: "pdf" | "screenshot" | "pdf_vision";
  vision_used?: boolean;
  vision_configured?: boolean;
  bank: string | null;
  bank_label: string;
  status_ok: boolean;
  status_reason: string | null;
  amount_rub: number | null;
  amount_matches: boolean | null;
  date_raw: string | null;
  date_valid: boolean;
  recipient_phones: string[];
  recipient_names: string[];
  recipient_card_last4: string[];
  recipient_matched: boolean;
  recipient_matched_by: string | null;
  tx_id: string | null;
  tx_key: string | null;
  duplicate: boolean;
  duplicate_session_id: string | null;
  lines_count: number;
  would_auto_confirm?: boolean;
  needs_admin_review?: boolean;
  review_reasons?: string[];
  failure_reason?: string | null;
};

export type SubscriptionShopDto = {
  sales_disabled: boolean;
  payment_url: string;
  payment_methods: ShopPaymentMethodsDto;
  pdf_auto_check?: PdfAutoCheckDto;
  plans: SubscriptionShopPlanDto[];
  topup_plans: TopUpShopPlanDto[];
  stars?: ShopStarsDto;
  test_plan: TestSubscriptionPlanDto;
  combo_offers?: ComboSubscriptionOfferDto[];
  /** Подарок подписки другу в WebApp. */
  gift_subscription_enabled?: boolean;
  /** Дни бонуса дарителю после активации (0 = без бонуса). */
  gift_subscription_buyer_bonus_days?: number;
};

export type SubscriptionShopActivityEntry = { line: string; created_at: string };

export type TestSubscriptionEntryDto = {
  id: number;
  name: string;
  tg_id: string;
  line: string;
  created_at: string;
  expiry_time: number;
  enable?: number;
  active?: boolean;
  status?: "active" | "expired" | "disabled";
};

export async function loadTestSubscriptions(): Promise<{ entries: TestSubscriptionEntryDto[] }> {
  const res = await fetch("/api/subscription-shop/test-subscriptions", { credentials: "include" });
  return handle(res);
}

export async function deleteTestSubscription(userId: number): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/subscription-shop/test-subscriptions/${userId}`, {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}

export async function resetTestSubscriptionsEligibility(): Promise<{
  ok: boolean;
  before: number;
  after: number;
  cleared: number;
  kept: number;
  message?: string;
}> {
  const res = await fetch("/api/subscription-shop/test-subscriptions/reset", {
    method: "POST",
    credentials: "include",
  });
  return handle(res);
}

export async function loadSubscriptionShop(): Promise<SubscriptionShopDto> {
  const res = await fetch("/api/subscription-shop", { credentials: "include" });
  return handle(res);
}

export async function loadPdfReceiptUsages(limit = 30): Promise<{
  usages: PdfReceiptUsageDto[];
  vision_configured?: boolean;
}> {
  const res = await fetch(`/api/subscription-shop/pdf-receipt-usages?limit=${encodeURIComponent(String(limit))}`, {
    credentials: "include",
  });
  return handle(res);
}

export async function testPdfReceiptParse(payload: {
  pdf_base64: string;
  expected_amount_rub?: number;
  recipients?: string[];
  max_age_minutes?: number;
  screenshots_enabled?: boolean;
}): Promise<PdfReceiptTestResultDto> {
  const res = await fetch("/api/subscription-shop/pdf-receipt-test", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export async function recalculateShopStars(payload: {
  rub_per_star: number;
  discount_percent: number;
  mode?: "dynamic" | "fixed";
}): Promise<{
  ok: boolean;
  shop: SubscriptionShopDto;
  whitelist: { updated: boolean; price_stars: number };
  mode: string;
  rub_per_star: number;
  discount_percent: number;
  updated_counts: { plans: number; topups: number; whitelist: number };
}> {
  const res = await fetch("/api/subscription-shop/recalculate-stars", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(payload),
  });
  return handle(res);
}

export async function loadSubscriptionShopActivity(): Promise<{
  subscriptions: SubscriptionShopActivityEntry[];
  topups: SubscriptionShopActivityEntry[];
}> {
  const res = await fetch("/api/subscription-shop/activity", { credentials: "include" });
  return handle(res);
}

export type PaymentSessionLogStatus =
  | "awaiting_proof"
  | "pending_admin"
  | "confirmed"
  | "rejected"
  | "cancelled";

export type PaymentSessionChatMessageDto = {
  at: string;
  direction: "bot" | "user";
  text: string;
  has_photo?: boolean;
};

export type PaymentSessionReportRowDto = {
  id: string;
  status: PaymentSessionLogStatus;
  can_confirm?: boolean;
  kind: string;
  kind_label: string;
  channel: "chat" | "webapp";
  payer_name: string;
  tg_chat_id: number;
  tg_user_id: number;
  tg_username: string;
  target_user_id: number | null;
  target_user_name: string;
  new_subscription_name: string;
  plan_id: number;
  plan_title: string;
  tariff_line: string;
  amount_rub: number;
  amount_original_rub: number | null;
  discount_label: string;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  recent_messages: PaymentSessionChatMessageDto[];
};

export async function loadPaymentSessionsReport(opts?: {
  from?: string;
  to?: string;
  status?: string;
}): Promise<{ sessions: PaymentSessionReportRowDto[] }> {
  const q = new URLSearchParams();
  if (opts?.from) q.set("from", opts.from);
  if (opts?.to) q.set("to", opts.to);
  if (opts?.status) q.set("status", opts.status);
  const qs = q.toString();
  const res = await fetch(`/api/subscription-shop/payment-sessions${qs ? `?${qs}` : ""}`, {
    credentials: "include",
  });
  return handle(res);
}

export async function clearPaymentSessionsReport(opts?: {
  from?: string;
  to?: string;
  status?: string;
}): Promise<{ removed: number; bot_sessions_cancelled: number }> {
  const res = await fetch("/api/subscription-shop/payment-sessions/clear", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      from: opts?.from ?? "",
      to: opts?.to ?? "",
      status: opts?.status ?? "all",
    }),
  });
  return handle(res);
}

export async function confirmPaymentSessionReport(
  sessionId: string,
): Promise<{ ok: boolean; session: PaymentSessionReportRowDto | null; message?: string }> {
  const res = await fetch(`/api/subscription-shop/payment-sessions/${encodeURIComponent(sessionId)}/confirm`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
  });
  return handle(res);
}

export type RevenueReportRowDto = {
  id: string;
  kind: string;
  channel: "chat" | "webapp" | "admin" | string;
  payer_name: string;
  target_user_id: number | null;
  target_user_name: string;
  plan_title: string;
  tariff_line: string;
  amount_rub: number;
  amount_original_rub: number | null;
  created_at: string;
  completed_at: string | null;
};

export type RevenueReportDto = {
  month: string;
  total_rub: number;
  count: number;
  by_channel: { chat: number; webapp: number; admin: number };
  rows: RevenueReportRowDto[];
};

export async function loadRevenueReport(month: string): Promise<RevenueReportDto> {
  const q = new URLSearchParams();
  if (month) q.set("month", month);
  const res = await fetch(`/api/subscription-shop/revenue?${q}`, { credentials: "include" });
  return handle(res);
}

export async function patchRevenueAmount(
  id: string,
  amount_rub: number,
): Promise<{ ok: boolean; row: RevenueReportRowDto }> {
  const res = await fetch(`/api/subscription-shop/revenue/${encodeURIComponent(id)}`, {
    method: "PATCH",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ amount_rub }),
  });
  return handle(res);
}

export async function createRevenueEntry(body: {
  user_id?: number;
  user_ids?: number[];
  amount_rub: number;
  completed_at?: string;
  plan_title?: string;
}): Promise<{ ok: boolean; added?: number; row: RevenueReportRowDto; rows?: RevenueReportRowDto[] }> {
  const res = await fetch("/api/subscription-shop/revenue", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handle(res);
}

export async function deleteRevenueEntry(id: string): Promise<{ ok: boolean; id: string }> {
  const res = await fetch(`/api/subscription-shop/revenue/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}

export async function pushAllUserClients(): Promise<{ ok: boolean }> {
  const res = await fetch("/api/users/push-all", { method: "POST", credentials: "include" });
  return handle(res);
}

export async function syncUserStatsFromServers(): Promise<{
  ok: boolean;
  updated: number;
  errors: string[];
  warns: string[];
  ms: number;
}> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), SYNC_STATS_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch("/api/users/sync-stats", { method: "POST", credentials: "include", signal: controller.signal });
    return handle(res);
  } catch (e) {
    if (e instanceof Error && e.name === "AbortError") {
      return { ok: false, updated: 0, errors: ["timeout"], warns: [], ms: SYNC_STATS_FETCH_TIMEOUT_MS };
    }
    throw e;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function saveSubscriptionShop(body: SubscriptionShopDto): Promise<SubscriptionShopDto> {
  const res = await fetch("/api/subscription-shop", {
    method: "PUT",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handle(res);
}

export type TestFeedbackSettingsDto = {
  enabled: boolean;
  survey_text: string;
  follow_up_scores: number[];
  follow_up_delay_minutes: number;
  follow_up_text: string;
  button_buy: boolean;
  button_open_app: boolean;
};

export type TestFeedbackEventDto = {
  id: string;
  user_id: number;
  tg_id: string;
  user_name: string;
  expiry_time: number;
  survey_sent_at: string | null;
  survey_send_ok: boolean;
  rating: number | null;
  rated_at: string | null;
  follow_up_sent_at: string | null;
  follow_up_send_ok: boolean;
};

export async function loadTestFeedbackSettings(): Promise<{ settings: TestFeedbackSettingsDto }> {
  const res = await fetch("/api/test-feedback/settings", { credentials: "include" });
  return handle(res);
}

export async function saveTestFeedbackSettings(
  body: Partial<TestFeedbackSettingsDto>,
): Promise<{ settings: TestFeedbackSettingsDto }> {
  const res = await fetch("/api/test-feedback/settings", {
    method: "PUT",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handle(res);
}

export type LoadTestFeedbackEventsOpts = {
  limit?: number;
  offset?: number;
  q?: string;
  rating?: "all" | "rated" | "unrated";
};

export type LoadTestFeedbackEventsResult = {
  events: TestFeedbackEventDto[];
  total: number;
  limit: number;
  offset: number;
};

export async function loadTestFeedbackEvents(
  limitOrOpts: number | LoadTestFeedbackEventsOpts = 25,
): Promise<LoadTestFeedbackEventsResult> {
  const opts: LoadTestFeedbackEventsOpts =
    typeof limitOrOpts === "number" ? { limit: limitOrOpts, offset: 0 } : limitOrOpts ?? {};
  const params = new URLSearchParams();
  params.set("limit", String(Math.max(1, Math.floor(Number(opts.limit) || 25))));
  params.set("offset", String(Math.max(0, Math.floor(Number(opts.offset) || 0))));
  const q = String(opts.q ?? "").trim();
  if (q) params.set("q", q);
  if (opts.rating && opts.rating !== "all") params.set("rating", opts.rating);
  const res = await fetch(`/api/test-feedback/events?${params}`, {
    credentials: "include",
  });
  const data = (await handle(res)) as Partial<LoadTestFeedbackEventsResult> & {
    events?: TestFeedbackEventDto[];
  };
  const events = Array.isArray(data.events) ? data.events : [];
  return {
    events,
    total: Math.max(0, Math.floor(Number(data.total) || events.length)),
    limit: Math.max(1, Math.floor(Number(data.limit) || opts.limit || 25)),
    offset: Math.max(0, Math.floor(Number(data.offset) || opts.offset || 0)),
  };
}

export async function backfillTestFeedbackSurveys(): Promise<{
  candidates: number;
  sent: number;
  skipped: number;
  errors: number;
}> {
  const res = await fetch("/api/test-feedback/backfill", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({}),
  });
  return handle(res);
}

