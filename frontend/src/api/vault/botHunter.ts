import { handleVault, jsonHeaders } from "../client";

export type TrialBotCandidateDto = {
  username: string;
  title: string;
  enabled: boolean;
  notes?: string;
};

export type BotHunterAccountDto = {
  id: string;
  label: string;
  tg_api_id: number | null;
  tg_api_hash_masked: string;
  tg_session_configured: boolean;
  tg_phone: string;
  enabled: boolean;
  health_status?: "ok" | "flood_wait" | "auth_dead";
  flood_wait_until?: string | null;
  last_error?: string | null;
  last_ok_at?: string | null;
  consecutive_failures?: number;
};

export type BotHunterAccountPatchInput = {
  id?: string;
  label?: string;
  tg_api_id?: number | null;
  tg_api_hash?: string;
  tg_session_string?: string;
  tg_phone?: string;
  enabled?: boolean;
  clear_session?: boolean;
};

export type TrialBotHarvestedResultDto = {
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

export type BotHunterLogStatusDto =
  | "searching"
  | "testing"
  | "success"
  | "skipped"
  | "error";

export type BotHunterSearchLogEntryDto = {
  id: string;
  task_id: string;
  bot_username: string;
  account_id?: string;
  account_label: string;
  status: BotHunterLogStatusDto;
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

export type BotHunterActiveCheckDto = {
  bot_username: string;
  account_id?: string;
  account_label: string;
  phase: "searching" | "testing";
  stage?: string;
};

export type BotHunterRecentEventDto = {
  id: string;
  bot_username: string;
  account_label: string;
  status: "success" | "skipped" | "error";
  reason: string;
  subscription_url?: string | null;
  timestamp: string;
};

export type BotHunterTaskStatusDto = {
  id: string;
  state: "idle" | "searching" | "testing" | "completed" | "failed" | "cancelled";
  progress_message: string;
  current_bot?: string;
  current_bots?: string[];
  active_checks?: BotHunterActiveCheckDto[];
  recent_events?: BotHunterRecentEventDto[];
  active_accounts?: number;
  parallel_chats_per_account?: number;
  available_at_start?: number;
  available_now?: number;
  target_min_configs?: number;
  triggered_by?: "manual" | "auto_outage";
  outage_reason?:
    | "all_configs_unavailable"
    | "all_subscriptions_sync_failed"
    | "trial_low_traffic"
    | "trial_expiring"
    | "below_fastest_limit"
    | null;
  started_at: string | null;
  finished_at: string | null;
  results: TrialBotHarvestedResultDto[];
  error?: string | null;
};

export type BotHunterSettingsDto = {
  tg_api_id: number | null;
  tg_api_hash_masked: string;
  tg_session_configured: boolean;
  tg_phone: string;
  accounts?: BotHunterAccountDto[];
  auto_join_channels: boolean;
  auto_discover_bots: boolean;
  auto_hunt_on_outage: boolean;
  auto_expand_queries?: boolean;
  last_query_expansion_at?: string | null;
  seen_fail_retry_days?: number;
  seen_ok_retry_days?: number;
  search_queries: string[];
  excluded_bots: string[];
  stopping_rule_min_working: number;
  max_subscriptions_target: number;
  parallel_chats_per_account?: number;
  bots: TrialBotCandidateDto[];
};

export async function fetchBotHunterStatus(): Promise<{
  status: BotHunterTaskStatusDto;
  recent_results: TrialBotHarvestedResultDto[];
  search_logs?: BotHunterSearchLogEntryDto[];
  is_mtproto_configured: boolean;
  configured_accounts_count?: number;
  total_accounts_count?: number;
}> {
  const res = await fetch("/api/config-vault/bot-hunter/status", {
    credentials: "include",
    headers: jsonHeaders,
  });
  return handleVault(res);
}

export async function clearBotHunterLogs(): Promise<{ ok: boolean }> {
  const res = await fetch("/api/config-vault/bot-hunter/logs", {
    method: "DELETE",
    credentials: "include",
    headers: jsonHeaders,
  });
  return handleVault(res);
}

export async function startBotHunterJob(body?: {
  custom_bots?: string[];
  parallel_chats_per_account?: number;
}): Promise<{
  started: boolean;
  task: BotHunterTaskStatusDto;
  error?: string;
}> {
  const res = await fetch("/api/config-vault/bot-hunter/start", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body ?? {}),
  });
  return handleVault(res);
}

export async function deleteBotHunterResult(resultId: string): Promise<{
  ok: boolean;
  removed_from_vault?: boolean;
  error?: string;
}> {
  const res = await fetch(`/api/config-vault/bot-hunter/results/${encodeURIComponent(resultId)}`, {
    method: "DELETE",
    credentials: "include",
    headers: jsonHeaders,
  });
  return handleVault(res);
}

export async function stopBotHunterJob(): Promise<{
  cancelled: boolean;
  task: BotHunterTaskStatusDto;
}> {
  const res = await fetch("/api/config-vault/bot-hunter/stop", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
  });
  return handleVault(res);
}

export async function addBotHunterResultToVault(resultId: string): Promise<{
  ok: boolean;
  group_id?: number;
  added_configs?: number;
  error?: string;
}> {
  const res = await fetch("/api/config-vault/bot-hunter/add-to-vault", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ result_id: resultId }),
  });
  return handleVault(res);
}

export async function fetchBotHunterSettings(): Promise<BotHunterSettingsDto> {
  const res = await fetch("/api/config-vault/bot-hunter/settings", {
    credentials: "include",
    headers: jsonHeaders,
  });
  return handleVault(res);
}

export async function patchBotHunterSettings(body: Partial<{
  tg_api_id: number | null;
  tg_api_hash: string;
  tg_session_string: string;
  tg_phone: string;
  accounts: BotHunterAccountPatchInput[];
  auto_join_channels: boolean;
  auto_discover_bots: boolean;
  auto_hunt_on_outage: boolean;
  auto_expand_queries: boolean;
  seen_fail_retry_days: number;
  seen_ok_retry_days: number;
  search_queries: string[];
  excluded_bots: string[];
  stopping_rule_min_working: number;
  max_subscriptions_target: number;
  parallel_chats_per_account: number;
  bots: TrialBotCandidateDto[];
}>): Promise<{ ok: boolean; settings: BotHunterSettingsDto }> {
  const res = await fetch("/api/config-vault/bot-hunter/settings", {
    method: "PATCH",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handleVault(res);
}

export type BotHunterSeenSummaryDto = {
  total: number;
  blocked_ok: number;
  blocked_fail: number;
  expired_ready: number;
  ok_retry_days: number;
  fail_retry_days: number;
};

export async function fetchBotHunterSeenSummary(): Promise<BotHunterSeenSummaryDto> {
  const res = await fetch("/api/config-vault/bot-hunter/seen", {
    credentials: "include",
    headers: jsonHeaders,
  });
  return handleVault(res);
}

export async function resetBotHunterSeen(usernames?: string[]): Promise<{ ok: boolean; removed: number; remaining: number }> {
  const res = await fetch("/api/config-vault/bot-hunter/seen/reset", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(usernames ? { usernames } : {}),
  });
  return handleVault(res);
}






export type MtprotoAuthStep =
  | "starting"
  | "awaiting_code"
  | "awaiting_password"
  | "done"
  | "failed";

export type MtprotoAuthStartDto =
  | { ok: true; flow_id: string }
  | { ok: false; error: string };

export type MtprotoAuthStatusDto = {
  ok: boolean;
  step?: MtprotoAuthStep;
  phone?: string;
  is_code_via_app?: boolean | null;
  password_hint?: string | null;
  last_error?: string | null;
  session_string?: string | null;
  error?: string;
};

export async function startMtprotoAuth(body: {
  account_id?: string;
  api_id?: number | null;
  api_hash?: string;
  phone?: string;
}): Promise<MtprotoAuthStartDto> {
  const res = await fetch("/api/config-vault/bot-hunter/mtproto/auth/start", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handleVault(res);
}

export async function submitMtprotoAuthCode(flowId: string, code: string): Promise<{ ok: boolean }> {
  const res = await fetch("/api/config-vault/bot-hunter/mtproto/auth/code", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ flow_id: flowId, code }),
  });
  return handleVault(res);
}

export async function submitMtprotoAuthPassword(flowId: string, password: string): Promise<{ ok: boolean }> {
  const res = await fetch("/api/config-vault/bot-hunter/mtproto/auth/password", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ flow_id: flowId, password }),
  });
  return handleVault(res);
}

export async function fetchMtprotoAuthStatus(flowId: string): Promise<MtprotoAuthStatusDto> {
  const res = await fetch(`/api/config-vault/bot-hunter/mtproto/auth/status?flow_id=${encodeURIComponent(flowId)}`, {
    credentials: "include",
    headers: jsonHeaders,
  });
  if (res.status === 404) {
    return { ok: false, error: "Сессия авторизации не найдена или истекла" };
  }
  return handleVault(res);
}

export async function cancelMtprotoAuth(flowId: string): Promise<{ ok: boolean }> {
  const res = await fetch("/api/config-vault/bot-hunter/mtproto/auth/cancel", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ flow_id: flowId }),
  });
  return handleVault(res);
}


