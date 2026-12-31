import type { ExtraVlessLink } from "../extraVless.js";
import type { RealityScanState } from "../realityScanParse.js";
import type { ServerSubscriptionSettings } from "../serverSubscriptionSettings.js";
import type { UserDeviceSlot } from "../userDeviceSlots.js";

export type { UserDeviceSlot };


export type CreateUserInput = {
  name?: string;
  email?: string;
  vless_uuid?: string;
  sub_token?: string;
  flow?: string;
  total_gb?: number;
  expiry_time?: number;
  enable?: number;
  tg_id?: string;
  comment?: string;
  traffic_up?: number;
  traffic_down?: number;
  remote_port?: number | null;
  reality_pbk?: string;
  reality_fp?: string;
  reality_sni?: string;
  reality_sid?: string;
  reality_spx?: string;
  /** 0 = все развёрнутые серверы в подписке; иначе только первые N по порядку id (legacy). */
  subscription_server_count?: number;
  /** Явный список id развёрнутых серверов в подписке (порядок сохраняется). */
  subscription_server_ids?: number[];
  /** Порядок элементов подписки: vless:1, hy2:1, vault:5, whitelist:3 (пусто = глобальный). */
  subscription_entry_order?: string[];
  /** Ограничение по количеству одновременно подключённых устройств. */
  device_limit_enabled?: number;
  /** Максимум устройств при включённом device_limit_enabled. */
  device_limit_count?: number;
  /** Докупленные дополнительные слоты устройств. */
  device_extra_slots?: number;
  /** Зарегистрированные устройства (UUID в ?did= ссылки подписки). */
  device_slots?: UserDeviceSlot[];
  /** 1 = к подписке дописать последние 4 узла + строка Happ (белые списки). По умолчанию выкл. */
  whitelist_happ_enabled?: number;
  whitelist_active_until?: number;
  whitelist_purchase_id?: string;
  /** Служебные поля синхронизации с Xray (не задавать из формы клиента). */
  online_snapshot?: number;
  /** Текущее число онлайн-подключений по UUID (снимок последнего опроса). */
  online_devices?: number;
  stats_synced_at?: number;
  /** Последний «сырой» снимок счётчиков Xray (для корректного инкремента после рестартов). */
  stats_raw_up?: number;
  stats_raw_down?: number;
  /** Сырой снимок Hysteria2 Traffic Stats API. */
  hy2_stats_raw_up?: number;
  hy2_stats_raw_down?: number;
  /** Антиспам-состояние авто-уведомлений о трафике в Telegram. */
  traffic_notify_state?: "" | "low30" | "empty";
  /** Антиспам авто-уведомлений о сроке подписки: warn = устар., expired = истекла. */
  expiry_notify_state?: "" | "warn" | "expired";
  /** YYYY-MM-DD — последний день отправки напоминания о сроке (пояс панели). */
  expiry_warn_sent_day?: string;
  /** Текст последней ошибки авто-напоминания о сроке. */
  expiry_warn_last_error?: string;
  /** YYYY-MM-DD — день последней ошибки авто-напоминания. */
  expiry_warn_error_day?: string;
  /** legacy = старый plain/tls; reality = использовать Reality-профиль в ссылках. */
  connection_profile?: "legacy" | "reality";
  /** 1 = тестовая подписка (скрыта из раздела «Пользователи»). */
  is_test_subscription?: number;
  /** 1 = не учитывать покупки/продления этого клиента в отчёте выручки. */
  exclude_from_revenue?: number;
  /** Дополнительные VLESS-строки в подписке (вне узлов панели). */
  extra_vless_links?: ExtraVlessLink[];
  /** Серверы, с которых пользователь онлайн. */
  online_servers?: UserOnlineServer[];
  /** Сервер последнего зафиксированного подключения. */
  last_seen_server?: UserOnlineServer | null;
  /** Unix ms последнего зафиксированного онлайна (Xray/Hysteria2). */
  last_online_at?: number;
};

export type UserOnlineServer = {
  id: number;
  name: string;
  country_code?: string;
  host?: string;
  protocol?: string;
  last_seen?: number;
  device_name?: string;
  device_type?: string;
};

export type UserRow = {
  id: number;
  name: string;
  email: string;
  vless_uuid: string;
  sub_token: string;
  flow: string;
  total_gb: number;
  expiry_time: number;
  enable: number;
  tg_id: string;
  comment: string;
  traffic_up: number;
  traffic_down: number;
  remote_port: number | null;
  reality_pbk: string;
  reality_fp: string;
  reality_sni: string;
  reality_sid: string;
  reality_spx: string;
  subscription_server_count: number;
  subscription_server_ids: number[];
  /** Порядок vless/hy2/vault/whitelist в подписке; [] = брать из panelSettings.vpnDisplay.entryOrder. */
  subscription_entry_order: string[];
  /** 1 = при последнем опросе Xray сообщал online>0 для этого UUID. */
  online_snapshot: number;
  /** Число одновременных активных подключений по последнему опросу Xray. */
  online_devices: number;
  /** Серверы, с которых пользователь сейчас онлайн (снимок последнего опроса узлов). */
  online_servers: UserOnlineServer[];
  /** Сервер последнего зафиксированного подключения (сохраняется при уходе в офлайн). */
  last_seen_server: UserOnlineServer | null;
  /** Unix ms последнего зафиксированного онлайна (сохраняется при уходе в офлайн). */
  last_online_at: number;
  /** Ограничение устройств для подписки: 0=выкл, 1=вкл. */
  device_limit_enabled: number;
  /** Максимум устройств, когда ограничение включено. */
  device_limit_count: number;
  /** Докупленные дополнительные слоты. */
  device_extra_slots: number;
  /** Зарегистрированные устройства для лимита подписки. */
  device_slots: UserDeviceSlot[];
  /** 1 = к подписке дописываются последние 4 сервера + happ-строка белых списков. */
  whitelist_happ_enabled: number;
  /** Срок действия купленных белых списков (ms); 0 = до конца подписки или бессрочно. */
  whitelist_active_until: number;
  /** ID последней оплаченной покупки белых списков. */
  whitelist_purchase_id: string;
  /** Время последнего успешного sync трафика с узлов (ms). */
  stats_synced_at: number;
  /** Последний «сырой» снимок uplink/downlink из Xray; -1 = ещё не инициализировано. */
  stats_raw_up: number;
  stats_raw_down: number;
  /** Сырой снимок Hysteria2; -1 = ещё не инициализировано. */
  hy2_stats_raw_up: number;
  hy2_stats_raw_down: number;
  /** Антиспам-состояние авто-уведомлений о трафике в Telegram. */
  traffic_notify_state: "" | "low30" | "empty";
  expiry_notify_state: "" | "warn" | "expired";
  expiry_warn_sent_day: string;
  expiry_warn_last_error: string;
  expiry_warn_error_day: string;
  connection_profile: "legacy" | "reality";
  /** Билеты на мини-игру «Дроппер» в WebApp. */
  dropper_tickets: number;
  /** 1 = клиент создан по тестовой подписке (не показывается в разделе «Пользователи»). */
  is_test_subscription: number;
  /** 1 = не учитывать в отчёте выручки. */
  exclude_from_revenue: number;
  /** Доп. VLESS-ключи, добавленные вручную в подписку. */
  extra_vless_links: ExtraVlessLink[];
  created_at: string;
  updated_at: string;
};

export type PaymentPlanId = 1 | 2 | 3;

export type PaymentSessionRow = {
  id: string;
  tg_chat_id: number;
  tg_user_id: number;
  target_user_id?: number;
  target_user_ids?: number[];
  new_subscription_name?: string;
  kind: "subscription" | "topup" | "test" | "white_lists" | "device_slot" | "combo" | "bulk_subscription_renewal";
  plan_id: PaymentPlanId;
  created_at: string;
  status: "awaiting_proof" | "pending_admin" | "confirming";
  proof_file_id?: string;
  /** Для kind=combo — id предложения из subscription_shop.combo_offers */
  combo_offer_id?: string;
  /** Снимок из Telegram при выборе тарифа — для имени клиента в панели. */
  tg_username?: string;
  tg_first_name?: string;
  referral_inviter_user_id?: number;
  referral_discount_percent?: number;
  roulette_discount_percent?: number;
  roulette_discount_spin_id?: number;
  duration_months?: 1 | 3 | 6 | 12;
  /** Оплата подарка другу: после confirm создаётся claim-токен, а не подписка покупателя. */
  is_gift?: boolean;
  /** Платёжный провайдер. undefined = перевод/чек; "stars" = Telegram Stars. */
  provider?: "stars";
  /** Сумма инвойса в звёздах (XTR) — сверяется с successful_payment.total_amount. */
  stars_amount?: number;
  /** Время последнего обновления состояния сессии (ISO). */
  updated_at?: string;
  /** Момент перехода в статус confirming (ISO) для отслеживания зависаний. */
  confirming_since?: string;
  /** Момент перевода в статус pending_admin (ISO). */
  pending_admin_at?: string;
  /** Счётчик автоматических попыток восстановления зависшей сессии. */
  auto_retry_count?: number;
  /** Счётчик повторных попыток при исправимой ошибке распознавания чека. */
  receipt_retry_count?: number;
  /** Последняя ошибка активации или проверки (без секретов). */
  last_error?: string;
  /** Время последнего напоминания админу о долгом ожидании pending_admin (ISO). */
  last_admin_reminder_at?: string;
};

export type PurchaseDiscountSource = "roulette" | "daily_gift" | "admin";

export type RoulettePurchaseDiscountRow = {
  id: string;
  tg_user_id: number;
  discount_percent: number;
  spin_id: number;
  source: PurchaseDiscountSource;
  source_label?: string;
  created_at: string;
};

export type RouletteGbPiggyRow = {
  user_id: number;
  accumulated_gb: number;
  updated_at: string;
};

export const ROULETTE_GB_PIGGY_EXCHANGE_THRESHOLD = 50;

export type ShopActivityRow = {
  id: string;
  kind: "subscription" | "topup" | "test" | "white_lists" | "device_slot" | "combo";
  user_id: number;
  user_name: string;
  plan_id: PaymentPlanId;
  plan_title: string;
  total_gb?: number;
  days?: number;
  add_gb?: number;
  duration_months?: number;
  created_at: string;
};

export type SubscriptionShopPlanRow = {
  id: PaymentPlanId;
  title: string;
  total_gb: number;
  days: number;
  price_rub: number;
  /** Цена за один период (1 мес.) в Telegram Stars. 0/undefined — Stars недоступны. */
  price_stars?: number;
  /** Базовый лимит устройств при покупке этого тарифа. */
  device_limit_count: number;
};

export type TopUpShopPlanRow = {
  id: PaymentPlanId;
  title: string;
  add_gb: number;
  price_rub: number;
  /** Цена пакета в Telegram Stars. 0/undefined — Stars недоступны. */
  price_stars?: number;
};

export type TestSubscriptionPlanConfig = {
  enabled: boolean;
  title: string;
  total_gb: number;
  days: number;
  price_rub: number;
  /** Цена в Telegram Stars. 0/undefined — Stars недоступны (или is_free). */
  price_stars?: number;
  /** Без оплаты: мгновенная выдача в боте/WebApp. price_rub сохраняется, но не используется. */
  is_free: boolean;
  /** Базовый лимит устройств тестовой подписки. */
  device_limit_count: number;
};

/** Telegram Stars: нативная оплата внутри Telegram (currency XTR). */
export type ShopStarsConfig = {
  enabled: boolean;
  /** Дополнительная скидка % к цене в Stars при оплате звёздами. */
  discount_percent: number;
  /** Курс обмена: сколько рублей стоит 1 звезда Telegram (по умолчанию 2.0). */
  rub_per_star: number;
};

export type ComboSubscriptionOffer = {
  id: string;
  enabled: boolean;
  title: string;
  plan_id: PaymentPlanId;
  include_white_lists: boolean;
  include_topup: boolean;
  topup_plan_id: PaymentPlanId;
  include_device_slot: boolean;
  /** Скидка от суммы подписки + аддонов, по умолчанию 15%. */
  discount_percent: number;
};

export type ShopCustomPaymentMethodKind = "link" | "qr" | "phone";

/** Способ оплаты, добавленный админом: своё название + ссылка, QR или номер телефона. */
export type ShopCustomPaymentMethod = {
  id: string;
  label: string;
  kind: ShopCustomPaymentMethodKind;
  url: string;
  /** Для `phone`: номер в виде `+79XXXXXXXXX` (РФ мобильный). */
  phone: string;
  /** Для `phone`: банк / получатель, показывается клиенту под номером. */
  note: string;
  /**
   * Для `phone`: показать клиенту кнопку выбора банка (список СБП / НСПК).
   * По умолчанию выкл.
   */
  bank_apps_enabled: boolean;
  enabled: boolean;
};

export const SHOP_CUSTOM_PAYMENT_METHODS_MAX = 8;
export const SHOP_CUSTOM_PAYMENT_LABEL_MAX = 32;
export const SHOP_CUSTOM_PAYMENT_NOTE_MAX = 80;

/**
 * Нормализация РФ мобильного: `909…` / `8909…` / `+7909…` → `+79XXXXXXXXX`.
 * Прочие номера (городские, зарубежные) → пустая строка.
 */
/** Дополнительные способы оплаты; T-Банк — это `payment_url`. */
export type ShopPaymentMethodsConfig = {
  /** Выключено — бот и WebApp показывают одну ссылку `payment_url`, как раньше. */
  enabled: boolean;
  sber_url: string;
  /** Ссылка, расшифрованная из QR-кода; сам QR рисуется заново по ней. */
  qr_url: string;
  tbank_enabled: boolean;
  sber_enabled: boolean;
  qr_enabled: boolean;
  custom: ShopCustomPaymentMethod[];
};

export type PdfAutoCheckConfig = {
  /** Главный свитч автопроверки чеков (PDF и скриншоты) в боте (по умолчанию false). */
  enabled: boolean;
  /** Распознавать скриншоты и фото чеков через AI Vision (по умолчанию true). */
  screenshots_enabled?: boolean;
  /** Ожидаемые получатели: телефоны, имена/ФИО или *XXXX карты. */
  recipients: string[];
  /** Максимальный возраст чека в минутах (по умолчанию 120). */
  max_age_minutes: number;
  /** Отправлять админу уведомление при автоподтверждении (по умолчанию true). */
  notify_admin_on_auto_confirm: boolean;
};

export type PdfReceiptUsageRow = {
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

/** Магазин в боте: цены, ссылка на оплату, отключение продажи новым клиентам. */
export type SubscriptionShopConfig = {
  sales_disabled: boolean;
  /** Пусто — взять из TELEGRAM_PAYMENT_URL / дефолт. */
  payment_url: string;
  payment_methods: ShopPaymentMethodsConfig;
  /** Автопроверка PDF-чеков Сбера и Т-Банка в боте (по умолчанию выкл.). */
  pdf_auto_check: PdfAutoCheckConfig;
  plans: SubscriptionShopPlanRow[];
  topup_plans: TopUpShopPlanRow[];
  test_plan: TestSubscriptionPlanConfig;
  combo_offers: ComboSubscriptionOffer[];
  /** Оплата Telegram Stars (нативный инвойс в боте/WebApp). */
  stars: ShopStarsConfig;
  /** Подарок подписки другу в WebApp (по умолчанию выкл.). */
  gift_subscription_enabled: boolean;
  /** Сколько дней начислить дарителю после активации подарка другом (0 = без бонуса). */
  gift_subscription_buyer_bonus_days: number;
};

export type ReferralProgramConfig = {
  enabled: boolean;
  inviter_reward_gb: number;
  inviter_reward_days: number;
  invited_discount_percent: number;
  invite_copy_text: string;
};

/** Кнопка «Сообщить о проблеме» в боте и «Поддержка» в WebApp. */
export type SupportAppealsConfig = {
  enabled: boolean;
  /** Автоответ первой линии поддержки через DeepSeek (по умолчанию выключен). */
  ai_first_line_enabled?: boolean;
};

export type SupportAppealStatus = "new" | "ai_answered" | "in_progress" | "closed";

export type SupportAppealRow = {
  id: string;
  tg_chat_id: number;
  tg_user_id: number;
  tg_username?: string;
  tg_first_name?: string;
  user_id?: number;
  text: string;
  /** file_id из Telegram (бот). */
  photo_file_ids: string[];
  /** Файлы на диске (WebApp и ответ админа). */
  photo_paths: string[];
  status: SupportAppealStatus;
  source: "bot" | "webapp";
  created_at: string;
  updated_at: string;
  taken_at?: string;
  closed_at?: string;
  admin_reply_text?: string;
  admin_reply_photo_paths?: string[];
  /** Ответ первой линии AI (если ai_first_line_enabled=true). */
  ai_reply_text?: string;
  ai_replied_at?: string;
  ai_confidence?: "resolved_candidate" | "needs_human";
};

export type ReferralInviteRow = {
  tg_user_id: number;
  inviter_user_id: number;
  created_at: string;
  consumed: 0 | 1;
};

export type WebAppActiveGame = "none" | "roulette";
import {
  type RouletteUiMode,
  type RoulettePrizeRow,
  normalizeRouletteUiMode,
} from "../stores/gameStore.js";
export {
  type RouletteUiMode,
  type RoulettePrizeRow,
  normalizeRouletteUiMode,
};

export type RouletteSpinRow = {
  id: number;
  user_id: number;
  tg_user_id: number;
  prize_id: string;
  prize_title: string;
  /** Пояснение для пользователя, если фактический приз отличается от сектора на колесе. */
  prize_display_message?: string | null;
  ticket_spent: boolean;
  result_type: string;
  result_value: number;
  status: "success" | "failed" | "pending";
  error_message: string | null;
  /** Telegram-уведомление пользователю отправлено (после анимации в Mini App). */
  user_notified?: boolean;
  created_at: string;
};

export type GameTicketTransactionSource =
  | "purchase"
  | "admin"
  | "roulette_prize"
  | "compensation"
  | "purchase_for_days"
  | "purchase_for_gb";

export type GameTicketTransactionRow = {
  id: string;
  user_id: number;
  tg_user_id: number;
  source: GameTicketTransactionSource;
  payment_id?: string | null;
  amount: number;
  roulette_spin_id?: number | null;
  game_type?: "roulette" | "dropper" | null;
  spent_resource_type?: "subscription_days" | "traffic_gb" | "none" | null;
  spent_resource_amount?: number | null;
  subscription_before?: number | null;
  subscription_after?: number | null;
  traffic_before?: number | null;
  traffic_after?: number | null;
  status?: "success" | "failed";
  error_message?: string | null;
  created_at: string;
};

export type RouletteTicketShopConfig = {
  enabled: boolean;
  price_days_per_ticket: number;
  price_gb_per_ticket: number;
  min_tickets: number;
  max_tickets: number;
  allow_days: boolean;
  allow_gb: boolean;
  notify_telegram_on_purchase: boolean;
};

export type ReferralRewardRow = {
  id: string;
  inviter_user_id: number;
  invitee_tg_user_id: number;
  invitee_name: string;
  reward_gb: number;
  reward_days: number;
  status: "pending" | "claimed";
  /** Заполняется при выборе награды в боте / WebApp (старые записи могут быть без поля). */
  claimed_kind?: "gb" | "days";
  created_at: string;
};

export type ReferralAdminGiftRow = {
  id: string;
  user_id: number;
  user_name: string;
  kind: "gb" | "days";
  amount: number;
  created_at: string;
  admin_comment?: string;
  granted_by?: string;
  telegram_sent?: boolean;
  /** Plain-text тела Telegram-сообщения, которое ушло (или пытались отправить) клиенту. */
  telegram_text?: string;
};

export type ReferralSettingsChangeRow = {
  id: string;
  changed_by: string;
  field: string;
  field_label: string;
  old_value: string;
  new_value: string;
  created_at: string;
};

import {
  type PromoCodeSource,
  type PromoCodeRow,
  type PromoCodeUsageRow,
  normalizePromoCodeText,
  normalizePromoCode,
  normalizePromoCodeUsage,
} from "../stores/promoStore.js";
export {
  type PromoCodeSource,
  type PromoCodeRow,
  type PromoCodeUsageRow,
  normalizePromoCodeText,
  normalizePromoCode,
  normalizePromoCodeUsage,
};

import {
  type ServerSubscriptionCoverage,
  type ServerDeployState,
  isServerInSubscriptions,
  isHysteriaInSubscriptions,
} from "../stores/serversStore.js";
export {
  type ServerSubscriptionCoverage,
  type ServerDeployState,
  isServerInSubscriptions,
  isHysteriaInSubscriptions,
};

export type CommunicationMessageRecipient = {
  user_id: number;
  user_name: string;
};

export type CommunicationMessageLogRow = {
  id: string;
  sent_at: string;
  automatic: boolean;
  /** Подпись в интерфейсе, напр. «Рассылка: всем» или «Авто: мало трафика». */
  source_label: string;
  mode?: "global" | "single" | "selected" | "segment";
  segment_id?: string;
  segment_name?: string;
  /** Превью текста для списков (может быть обрезано). */
  text: string;
  /** Полный шаблон сообщения без админской шапки (для копирования). */
  body_text?: string;
  title?: string;
  mark_enabled?: boolean;
  mark_text?: string;
  buttons?: string[];
  user_ids?: number[];
  has_photo: boolean;
  photo_path?: string;
  photo_mime?: string;
  photo_name?: string;
  recipients: CommunicationMessageRecipient[];
  sent: number;
  attempted: number;
  failed: number;
};

export type CommunicationSegmentRow = {
  id: string;
  name: string;
  user_ids: number[];
  days_mode: "any" | "exact" | "range";
  days_exact?: number;
  days_from?: number;
  days_to?: number;
  gb_mode: "any" | "exact" | "range";
  gb_exact?: number;
  gb_from?: number;
  gb_to?: number;
  preset_enabled: boolean;
  preset_text: string;
  /** Системный сегмент (нельзя удалить). */
  system_key?: string;
  created_at: string;
  updated_at: string;
};

export type ServerRow = {
  id: number;
  name: string;
  /** ISO 3166-1 alpha-2 (NL, DE, …) — для флага в подписке; пусто = без флага. */
  country_code: string;
  host: string;
  ssh_port: number;
  ssh_user: string;
  ssh_password_enc: string;
  ssh_auth_method?: "password" | "key";
  ssh_key_enc?: string;
  /** SHA-256 (hex) of SSH host public key; empty until TOFU pin on first connect. */
  ssh_host_key_sha256?: string;
  vless_port: number;
  vless_uuid: string | null;
  xray_config_path: string | null;
  /** Снимок транспорта inbound vpnpanel-vless для корректной подписки (заполняется при деплое). */
  sub_port: number;
  sub_network: string;
  sub_security: string;
  sub_type: string;
  sub_host: string;
  sub_path: string;
  sub_sni: string;
  sub_fp: string;
  sub_alpn: string;
  sub_allow_insecure: number;
  sub_reality_pbk: string;
  sub_reality_sid: string;
  sub_reality_spx: string;
  /** Индивидуальные настройки VLESS/JSON подписки для этого сервера. */
  subscription_settings: ServerSubscriptionSettings | null;
  /** 1 = админ сохранил настройки вручную; deploy/hints не перезаписывают subscription_settings. */
  subscription_settings_custom: number;
  vless_deployed: number;
  /** 1 = VLESS ссылка попадает в клиентские подписки (если сервер выбран у пользователя). */
  vless_in_subscriptions: number;
  /** 1 = не добавлять сервер автоматически в новые подписки (выставляется при «Убрать из подписок»). */
  exclude_from_new_subscriptions?: number;
  /** 1 = VLESS/HY2 этого сервера заменяются в подписках на вход через РУ-мост каскада (KK-). */
  cascade_via_bridge?: number;
  /** 1 = Hysteria2 установлен и запущен на узле. */
  hysteria2_deployed: number;
  /** 1 = ссылка Hysteria2 попадает в клиентские подписки (если сервер выбран у пользователя). */
  hysteria2_in_subscriptions: number;
  hysteria2_port: number;
  hysteria2_sni: string;
  hysteria2_stats_secret: string;
  hysteria2_config_path: string | null;
  /** SHA-256 leaf-сертификата HY2 (hex без `:`) для pinnedPeerCertSha256 / pcs. */
  hysteria2_cert_sha256: string;
  /** 1 = обфускация Salamander включена для Hysteria 2. */
  hysteria2_obfs_enabled?: number;
  /** Пароль обфускации Salamander. */
  hysteria2_obfs_password?: string;
  /** Ограничение исходящей скорости Hysteria 2 в Mbps (0 = без ограничений / 1 Gbps). */
  hysteria2_up_mbps?: number;
  /** Ограничение входящей скорости Hysteria 2 в Mbps (0 = без ограничений / 1 Gbps). */
  hysteria2_down_mbps?: number;
  /** URL сайта маскировки Hysteria 2 (proxy). */
  hysteria2_masquerade_url?: string;
  /** Диапазон портов для порт-хоппинга Hysteria 2 (например 20000:50000). */
  hysteria2_port_range?: string;
  /** 1 = только эксперименты, можно свободно использовать 443 без прод-подписок. */
  experimental_only: number;
  /** Подбор Reality SNI: последнее сканирование соседей, проверки кандидатов, прежний SNI. */
  reality_scan?: RealityScanState | null;
  /** WireGuard для роутеров (Cudy / Keenetic / MikroTik / ASUS). */
  wg_deployed?: number;
  wg_interface?: string;
  wg_port?: number;
  wg_subnet?: string;
  wg_ext_iface?: string;
  wg_server_public_key?: string;
  wg_dns?: string;
  wg_mtu?: number;
  /** OpenVPN TCP (резервный протокол для роутеров при DPI-блокировке UDP). */
  ovpn_deployed?: number;
  ovpn_port?: number;
  ovpn_subnet?: string;
  ovpn_ext_iface?: string;
  ovpn_dns?: string;
  last_ssh_ok: number;
  last_error: string | null;
  updated_at: string;
};

export type WgPeerRow = {
  id: string;
  server_id: number;
  user_id: number | null;
  name: string;
  /** Выделенный IP клиента, например "10.66.66.2/32". */
  client_ip: string;
  public_key: string;
  /** Зашифрованный приватный ключ клиента (AES-256-GCM через crypto.ts). */
  private_key_enc: string;
  /** Зашифрованный PresharedKey (AES-256-GCM) или пустая строка. */
  preshared_key_enc: string;
  allowed_ips: string;
  keepalive: number;
  /** Переопределение DNS (пусто = брать wg_dns сервера). */
  dns: string;
  /** Переопределение MTU (null = брать wg_mtu сервера). */
  mtu: number | null;
  enabled: number;
  created_at: string;
  updated_at: string;
};

export type OvpnClientRow = {
  id: string;
  server_id: number;
  user_id: number | null;
  name: string;
  common_name: string;
  /** Зашифрованный inline .ovpn профиль (AES-256-GCM). */
  config_enc: string;
  /** 1 = route-nopull + маршруты только для подсетей Telegram. */
  telegram_bypass?: number;
  enabled: number;
  created_at: string;
  updated_at: string;
};

export type FileStore = {
  subscription_token: string | null;
  next_server_id: number;
  next_user_id: number;
  servers: ServerRow[];
  users: UserRow[];
  payment_sessions: PaymentSessionRow[];
  shop_activity_log: ShopActivityRow[];
  subscription_shop: SubscriptionShopConfig;
  referral_program: ReferralProgramConfig;
  referral_invites: ReferralInviteRow[];
  referral_rewards: ReferralRewardRow[];
  referral_admin_gifts: ReferralAdminGiftRow[];
  referral_settings_history: ReferralSettingsChangeRow[];
  promo_codes: PromoCodeRow[];
  promo_code_usages: PromoCodeUsageRow[];
  communication_segments: CommunicationSegmentRow[];
  webapp_active_game?: WebAppActiveGame;
  game_tickets_per_purchase?: number;
  /** UI рулетки в Mini App: классическое колесо или лента как CS-кейс. */
  roulette_ui_mode?: RouletteUiMode;
  roulette_prizes?: RoulettePrizeRow[];
  roulette_spins?: RouletteSpinRow[];
  game_ticket_transactions?: GameTicketTransactionRow[];
  roulette_ticket_shop?: RouletteTicketShopConfig;
  roulette_purchase_discounts?: RoulettePurchaseDiscountRow[];
  roulette_gb_piggy?: RouletteGbPiggyRow[];
  next_roulette_spin_id?: number;
  support_appeals_config: SupportAppealsConfig;
  support_appeals: SupportAppealRow[];
  /** Telegram user id, уже оформивших тестовую подписку (1 раз на пользователя). */
  test_subscription_used_tg_ids: number[];
  /** Использованные транзакции PDF-чеков для защиты от повторной отправки. */
  pdf_receipt_usages?: PdfReceiptUsageRow[];
  /** Пиры WireGuard для роутеров. */
  wg_peers?: WgPeerRow[];
  /** Клиенты OpenVPN TCP для роутеров. */
  ovpn_clients?: OvpnClientRow[];
};

export type TelegramClientResetResult = {
  test_flag: boolean;
  referral_invites: number;
  payment_sessions: number;
  purchase_discounts: number;
  promo_usages: number;
};

export type FormerClientTargetLite = {
  id: number;
  name: string;
  tg_id: string;
  enable: boolean;
};

export type RouletteTicketShopValidationErrors = Partial<
  Record<
    | "enabled"
    | "price_days_per_ticket"
    | "price_gb_per_ticket"
    | "min_tickets"
    | "max_tickets"
    | "allow_days"
    | "allow_gb",
    string
  >
>;

export type AtomicRouletteTicketPurchaseInput = {
  tg_user_id: number;
  user_id: number;
  tickets: number;
  payment_type: "subscription_days" | "traffic_gb";
  cost: number;
};

export type AtomicRouletteTicketPurchaseResult =
  | {
      ok: true;
      transaction_id: string;
      tickets_remaining: number;
      remaining_days: number | null;
      remaining_gb: number | null;
      subscription_after: number;
      traffic_after: number | null;
    }
  | { ok: false; error: string };
