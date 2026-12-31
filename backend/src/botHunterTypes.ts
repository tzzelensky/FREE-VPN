export type TrialBotCandidate = {
  username: string; // e.g. "hitvpn_bot"
  title: string;
  enabled: boolean;
  notes?: string;
};

export type BotHunterAccountHealthStatus = "ok" | "flood_wait" | "auth_dead";

export type BotHunterMtprotoAccount = {
  id: string;
  label: string;
  tg_api_id: number | null;
  tg_api_hash: string;
  tg_session_string: string;
  tg_phone: string;
  enabled: boolean;
  health_status?: BotHunterAccountHealthStatus;
  flood_wait_until?: string | null;
  last_error?: string | null;
  last_ok_at?: string | null;
  consecutive_failures?: number;
  auth_dead_alerted_at?: string | null;
};

export type TrialBotHarvestedResult = {
  id: string;
  bot_username: string;
  subscription_url: string;
  expiry_date_str: string | null;
  trial_duration_human: string;
  sub_upload_bytes?: number | null;
  sub_download_bytes?: number | null;
  sub_total_bytes?: number | null;
  sub_expire_at?: number | null;
  total_configs: number;
  working_configs: number;
  avg_latency_ms: number | null;
  working_uris: string[];
  raw_message_excerpt: string;
  created_at: string;
  added_to_vault: boolean;
  vault_group_id?: number | null;
  account_id?: string;
  account_label?: string;
};

export type BotHunterOutageReason =
  | "all_configs_unavailable"
  | "all_subscriptions_sync_failed"
  | "trial_low_traffic"
  | "trial_expiring"
  | "below_fastest_limit";

export type BotHunterLogStatus =
  | "searching"
  | "testing"
  | "success"
  | "skipped"
  | "error";

export type BotHunterSearchLogEntry = {
  id: string;
  task_id: string;
  bot_username: string;
  account_id?: string;
  account_label: string;
  status: BotHunterLogStatus;
  reason: string;
  subscription_url?: string | null;
  working_configs?: number | null;
  total_configs?: number | null;
  trial_duration_human?: string | null;
  remaining_gb?: number | null;
  started_at: string;
  updated_at: string;
  finished_at?: string | null;
};

export type BotHunterActiveCheck = {
  bot_username: string;
  account_id?: string;
  account_label: string;
  phase: "searching" | "testing";
  stage?: string;
};

export type BotHunterRecentEvent = {
  id: string;
  bot_username: string;
  account_label: string;
  status: "success" | "skipped" | "error";
  reason: string;
  subscription_url?: string | null;
  timestamp: string;
};

export type BotHunterSettings = {
  tg_api_id: number | null;
  tg_api_hash: string;
  tg_session_string: string;
  tg_phone: string;
  accounts: BotHunterMtprotoAccount[];
  auto_join_channels: boolean;
  auto_discover_bots: boolean;
  /** Аварийный автозапуск: если все конфиги недоступны или все подписки не обновляются */
  auto_hunt_on_outage: boolean;
  search_queries: string[];
  /** Автоматически расширять search_queries через DeepSeek при исчерпании очереди. */
  auto_expand_queries?: boolean;
  /** Последний запуск авто-расширения search_queries (ISO). */
  last_query_expansion_at?: string | null;
  /** TTL автосброса неудачных ботов в seen_bots (в днях, по умолчанию 5). */
  seen_fail_retry_days?: number;
  /** TTL автосброса успешных ботов в seen_bots (в днях, по умолчанию 5). */
  seen_ok_retry_days?: number;
  excluded_bots: string[];
  stopping_rule_min_working: number;
  max_subscriptions_target: number;
  parallel_chats_per_account?: number;
  bots: TrialBotCandidate[];
};

export type BotHunterTaskStatus = {
  id: string;
  state: "idle" | "searching" | "testing" | "completed" | "failed" | "cancelled";
  progress_message: string;
  current_bot?: string;
  current_bots?: string[];
  active_checks?: BotHunterActiveCheck[];
  recent_events?: BotHunterRecentEvent[];
  active_accounts?: number;
  parallel_chats_per_account?: number;
  available_at_start?: number;
  available_now?: number;
  target_min_configs?: number;
  triggered_by?: "manual" | "auto_outage";
  outage_reason?: BotHunterOutageReason | null;
  started_at: string | null;
  finished_at: string | null;
  results: TrialBotHarvestedResult[];
  error?: string | null;
};
