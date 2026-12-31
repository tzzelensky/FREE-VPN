import { DEFAULT_CASCADE_SNI } from "./probeConstants.js";

export type VlessCheckStatus = "available" | "unavailable" | "unstable" | "never" | "checking";

export type ConfigVaultSubscriptionMode = "all" | "selected";

export type ConfigVaultGroupRow = {
  id: number;
  name: string;
  source_url?: string | null;
  last_synced_at?: string | null;
  last_sync_status?: "ok" | "fail" | "no_change" | null;
  last_sync_error?: string | null;
  notify_on_expiry?: boolean;
  expiry_notify_date?: string | null;
  expiry_notified_at?: string | null;
  /** Если true — конфиги группы участвуют только в каскаде и не попадают в обычные подписки. */
  cascade_only?: boolean;
  sub_upload_bytes?: number | null;
  sub_download_bytes?: number | null;
  sub_total_bytes?: number | null;
  sub_expire_at?: number | null;
  /** Счётчик последовательных сбоев автообновления группы. */
  consecutive_sync_failures?: number;
  /** Момент первого сбоя в текущей серии (ISO). */
  first_sync_fail_at?: string | null;
  /** Если задано — группа автоматически архивирована (ключи выключены и сняты с подписок). */
  archived_at?: string | null;
  created_at: string;
  updated_at: string;
};

export type VlessKeyRow = {
  id: number;
  name: string;
  original_name?: string | null;
  country_code?: string | null;
  auto_removed_from_subs?: boolean;
  gemini_available?: boolean;
  /** Если true — конфиг отдаётся ТОЛЬКО пользователям с Белыми списками (БС). */
  whitelist_only?: boolean;
  raw_uri: string;
  masked_uri: string;
  active: boolean;
  added_to_subscriptions: boolean;
  /** Кому отдавать ключ в подписке, если added_to_subscriptions. */
  subscription_mode: ConfigVaultSubscriptionMode;
  subscription_user_ids: number[];
  last_check_at: string | null;
  last_check_status: VlessCheckStatus;
  last_check_latency_ms: number | null;
  last_error: string | null;
  unavailable_since: string | null;
  notify_on_fail: boolean;
  /** Для антиспама Telegram: последний уведомлённый статус. */
  last_notified_status: VlessCheckStatus | null;
  last_notify_at: string | null;
  /** Группа конфигов (null — отдельный ключ). */
  group_id: number | null;
  notify_on_expiry?: boolean;
  expiry_notify_date?: string | null;
  expiry_notified_at?: string | null;
  /**
   * Полный клиентский JSON (Happ/Xray profile) — в подписку Happ отдаём as-is,
   * чтобы сохранить routing/dns (как в белых списках).
   */
  client_json: string | null;
  parsed_address: string;
  parsed_port: number;
  parsed_uuid: string;
  parsed_network: string;
  parsed_security: string;
  parsed_flow: string;
  parsed_sni: string;
  parsed_fingerprint: string;
  parsed_public_key: string;
  parsed_short_id: string;
  created_at: string;
  updated_at: string;
};

export type VlessKeyCheckRow = {
  id: number;
  key_id: number;
  checked_at: string;
  attempts_total: number;
  attempts_success: number;
  attempts_failed: number;
  avg_latency_ms: number | null;
  min_latency_ms: number | null;
  max_latency_ms: number | null;
  status: "available" | "unavailable" | "unstable";
  gemini_available?: boolean;
  country_code?: string | null;
  error_message: string | null;
  triggered_by: "manual" | "auto";
  notification_sent: boolean;
};

/** Сторонний конфиг: проверка ключей хранилища через локальный Xray-туннель. */
export type ConfigVaultViaConfig = {
  /** vless/trojan/hysteria2 URI или JSON Happ/Xray. */
  raw: string;
  /** Если true — авто и ручные проверки идут только через туннель. */
  check_only_via: boolean;
  /** Перед check-all через туннель: GET подписки клиента с Happ UA. */
  try_refresh_subscription: boolean;
  /** Telegram ID клиента для обновления подписки перед check-all (если не задан — SUBSCRIPTION_REFRESH_TG_CHAT_ID из env). */
  subscription_refresh_tg_id?: number | null;
  /** Вместе с ключами пинговать VLESS/HY2/Trojan добавленных серверов панели. */
  check_servers: boolean;
};

/** Настройки «Умного Авто-Каскада» (KK-DEMO-VPN) через РУ-сервер-мост. */
export type ConfigVaultCascadeConfig = {
  /** Включён ли режим каскада (при false всё работает как раньше — прямые триалы). */
  enabled: boolean;
  /** ID существующего сервера панели для РУ-моста (null — ручные SSH-параметры ниже). */
  server_id: number | null;
  /** IP или домен РУ-моста (если server_id === null). */
  host: string;
  /** SSH-порт РУ-моста (по умолчанию 22). */
  ssh_port: number;
  /** SSH-пользователь (по умолчанию "root"). */
  ssh_user: string;
  /** Зашифрованный SSH-пароль (AES-256-GCM). */
  ssh_password_enc: string;
  /** SHA-256 отпечаток SSH host key (опционально). */
  ssh_host_key_sha256: string;
  /** Порт самого первого авто-каскадного входа KK-Auto (по умолчанию 8442). */
  auto_port?: number;
  /** Порт основного каскадного VLESS-входа (по умолчанию 8443, не трогает 443). */
  main_port: number;
  /** Порт +AI каскадного VLESS-входа (по умолчанию 8444). */
  ai_port: number;
  /** Порт Xray Stats/Handler API на 127.0.0.1 (по умолчанию 10089). */
  api_port: number;
  /** SNI / dest для Reality маскировки. */
  sni: string;
  /** Reality private key (генерируется на мосте при установке, если пуст). */
  reality_private_key: string;
  /** Reality public key (pbk в клиентских VLESS-ссылках). */
  reality_public_key: string;
  /** Reality shortId (hex). */
  reality_short_id: string;
  /** uTLS fingerprint (по умолчанию "chrome"). */
  fingerprint: string;
  /** Сколько триалов-конфигов идёт через каскадный пул (1..50). */
  max_trials: number;
  /** Конкретные ID конфигов из Конфиг-хранилища (пусто = автоотбор самых быстрых). */
  key_ids: number[];
  /** Первый сервер «🇪🇺 ⚡ KK-Auto» — автоматически выдаёт самый быстрый конфиг каскада. */
  auto_entry_enabled?: boolean;
  /** Отдельный вход KK-DEMO-VPN +AI для Gemini/AI триалов. */
  ai_entry_enabled: boolean;
  /** Скрывать прямые триалы хранилища из подписок при включённом каскаде. */
  hide_direct_vault_keys: boolean;
  /** Проводить добавленные серверы панели через РУ-мост (KK-<Сервер>). */
  cascade_panel_servers: boolean;
  /** Лимит памяти GOMEMLIMIT в МБ (по умолчанию 256 для VPS с 512 МБ RAM). */
  memory_limit_mb: number;
  /** Имя самого первого авто-узла (по умолчанию «🇪🇺 ⚡ KK-Auto»). */
  auto_label?: string;
  /** Имя основного каскадного узла (с префиксом KK- перед DEMO-VPN). */
  main_label: string;
  /** Имя +AI каскадного узла (с префиксом KK- перед DEMO-VPN). */
  ai_label: string;
  last_synced_at: string | null;
  last_sync_status: "ok" | "fail" | null;
  last_sync_error: string | null;
  last_synced_outbounds_count: number;
  last_synced_ai_outbounds_count: number;
  last_synced_users_count: number;
  /** Снимок фактически развёрнутых на РУ-мосте портов триалов (чтобы /sub/ никогда не расходился с мостом). */
  last_synced_trial_keys?: Array<{
    id: number;
    port: number;
    label: string;
    country_code: string | null;
    is_ai: boolean;
  }>;
};

/** Параметры, относящиеся к конкретному РУ-мосту (переносятся при смене активного каскадного сервера). */
export const CASCADE_BRIDGE_FIELDS = [
  "server_id",
  "host",
  "ssh_port",
  "ssh_user",
  "ssh_password_enc",
  "ssh_host_key_sha256",
  "auto_port",
  "main_port",
  "ai_port",
  "api_port",
  "sni",
  "reality_private_key",
  "reality_public_key",
  "reality_short_id",
  "fingerprint",
  "memory_limit_mb",
  "last_synced_at",
  "last_sync_status",
  "last_sync_error",
  "last_synced_outbounds_count",
  "last_synced_ai_outbounds_count",
  "last_synced_users_count",
  "last_synced_trial_keys",
] as const satisfies ReadonlyArray<keyof ConfigVaultCascadeConfig>;

export type CascadeBridgeFields = Pick<ConfigVaultCascadeConfig, (typeof CASCADE_BRIDGE_FIELDS)[number]>;

/** Сохранённый каскадный сервер (РУ-мост). Активный — тот, чьи параметры сейчас лежат в settings.cascade. */
export type CascadeServerProfile = CascadeBridgeFields & {
  id: number;
  name: string;
  note: string;
  created_at: string;
  updated_at: string;
  /** Последняя проверка SSH-доступа к мосту с панели. */
  last_check_at: string | null;
  last_check_ok: boolean | null;
  last_check_error: string | null;
  last_check_latency_ms: number | null;
  /** Краткая сводка с моста: hostname, uptime, состояние Xray каскада, память. */
  last_check_info: {
    hostname: string;
    uptime: string;
    xray_active: boolean;
    mem_total_mb: number | null;
    mem_available_mb: number | null;
  } | null;
};

export type ConfigVaultSettings = {
  auto_check_enabled: boolean;
  interval_minutes: number;
  attempts_per_check: number;
  attempt_timeout_sec: number;
  test_url: string;
  notify_on_unavailable: boolean;
  notify_on_recovery: boolean;
  notify_cooldown_minutes: number;
  last_auto_run_at: string | null;
  via_config: ConfigVaultViaConfig;
  cascade: ConfigVaultCascadeConfig;
  /** Сохранённые каскадные серверы (РУ-мосты); активный задаёт cascade_active_server_id. */
  cascade_servers: CascadeServerProfile[];
  /** ID активного каскадного сервера (его параметры скопированы в cascade). */
  cascade_active_server_id: number | null;
  /** Авто-переключение на резервный РУ-мост после 3 последовательных сбоев (нужно ≥ 2 моста). */
  cascade_auto_failover_enabled?: boolean;
  check_via_ru_server: boolean;
  ru_server_auto_manage_subs: boolean;
  ru_server_client_emulation?: "happ" | "incy";
  /** Включить фильтрацию и сортировку по самой быстрой задержке при выдаче в подписки. */
  fastest_mode_enabled: boolean;
  /** Автовыбор самого быстрого конфига с пингом с РУ-сервера и выдачей вторым в списке (🇪🇺 ⚡ AUTO-SPEED). */
  auto_fastest_enabled: boolean;
  /** Лимит самых быстрых конфигов в подписке (0 = отдавать все подходящие узлы). */
  fastest_limit: number;
  /** Если доступных конфигов меньше fastest_limit — автоматически запускать поиск триалов до достижения лимита. */
  auto_hunt_below_fastest_limit: boolean;
  /** Исключать недоступные (unavailable) узлы из подписок. */
  exclude_unavailable_keys: boolean;
  /** Максимально допустимая задержка в мс (null или 0 = без порога). */
  max_latency_filter_ms: number | null;
  /** Частота автообновления импортированных ссылок подписок в минутах (по умолчанию 120 мин). */
  sync_interval_minutes: number;
};

export const DEFAULT_VIA_CONFIG: ConfigVaultViaConfig = {
  raw: "",
  check_only_via: false,
  try_refresh_subscription: false,
  subscription_refresh_tg_id: null,
  check_servers: false,
};

export const DEFAULT_CASCADE_MAX_TRIALS = 10;

export const DEFAULT_CASCADE_CONFIG: ConfigVaultCascadeConfig = {
  enabled: false,
  server_id: null,
  host: "",
  ssh_port: 22,
  ssh_user: "root",
  ssh_password_enc: "",
  ssh_host_key_sha256: "",
  auto_port: 8442,
  main_port: 8443,
  ai_port: 8444,
  api_port: 10089,
  sni: DEFAULT_CASCADE_SNI,
  reality_private_key: "",
  reality_public_key: "",
  reality_short_id: "",
  fingerprint: "firefox",
  max_trials: DEFAULT_CASCADE_MAX_TRIALS,
  key_ids: [],
  auto_entry_enabled: true,
  ai_entry_enabled: true,
  hide_direct_vault_keys: true,
  cascade_panel_servers: true,
  memory_limit_mb: 256,
  auto_label: "🇪🇺 ⚡ KK-Auto",
  main_label: "🇷🇺 ⚡ KK-VPN",
  ai_label: "🇷🇺 ✨ KK-VPN +AI",
  last_synced_at: null,
  last_sync_status: null,
  last_sync_error: null,
  last_synced_outbounds_count: 0,
  last_synced_ai_outbounds_count: 0,
  last_synced_users_count: 0,
};

export const DEFAULT_CONFIG_VAULT_SETTINGS: ConfigVaultSettings = {
  auto_check_enabled: false,
  interval_minutes: 15,
  attempts_per_check: 2,
  attempt_timeout_sec: 8,
  test_url: "https://www.google.com/generate_204",
  notify_on_unavailable: true,
  notify_on_recovery: true,
  notify_cooldown_minutes: 45,
  last_auto_run_at: null,
  via_config: { ...DEFAULT_VIA_CONFIG },
  cascade: { ...DEFAULT_CASCADE_CONFIG },
  cascade_servers: [],
  cascade_active_server_id: null,
  cascade_auto_failover_enabled: false,
  check_via_ru_server: false,
  ru_server_auto_manage_subs: true,
  ru_server_client_emulation: "happ",
  fastest_mode_enabled: true,
  auto_fastest_enabled: false,
  fastest_limit: 0,
  auto_hunt_below_fastest_limit: false,
  exclude_unavailable_keys: true,
  max_latency_filter_ms: null,
  sync_interval_minutes: 120,
};
