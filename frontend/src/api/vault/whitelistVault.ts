import { handleVault, jsonHeaders } from "../client";
import type { VlessCheckStatusDto } from "./configVault";

type WhitelistAssignmentModeDto = "none" | "all" | "selected" | "purchasers";

export type WhitelistVaultKeyDto = {
  id: number;
  name: string;
  raw_uri?: string;
  masked_uri: string;
  /** VLESS UUID из JSON/URI — для поиска в списке БС */
  parsed_uuid?: string | null;
  /** Хост / порт / SNI — отличают ключи с одним UUID */
  parsed_address?: string | null;
  parsed_port?: number | null;
  parsed_sni?: string | null;
  source_type: "manual_vless" | "json_import";
  active: boolean;
  include_in_sale?: boolean;
  assignment_mode: WhitelistAssignmentModeDto;
  assigned_user_ids?: number[];
  assigned_users_count: number;
  assignment_label: string;
  group_id?: number | null;
  group_name?: string | null;
  remove_on_unavailable?: boolean;
  checks_before_remove?: number;
  effective_remove_on_unavailable?: boolean;
  effective_checks_before_remove?: number;
  consecutive_unavailable_checks?: number;
  removed_from_subscriptions?: boolean;
  removed_manually?: boolean;
  removed_at?: string | null;
  last_check_at: string | null;
  last_check_status: VlessCheckStatusDto;
  last_check_latency_ms: number | null;
  last_error: string | null;
  notify_on_fail: boolean;
  notify_on_expiry?: boolean;
  expiry_notify_date?: string | null;
  expiry_notified_at?: string | null;
  created_at: string;
  updated_at: string;
};

type WhitelistVaultGroupDto = {
  id: number;
  name: string;
  source_url?: string | null;
  last_synced_at?: string | null;
  last_sync_status?: "ok" | "fail" | "no_change" | null;
  last_sync_error?: string | null;
  notify_on_expiry?: boolean;
  expiry_notify_date?: string | null;
  expiry_notified_at?: string | null;
  sub_upload_bytes?: number | null;
  sub_download_bytes?: number | null;
  sub_total_bytes?: number | null;
  sub_expire_at?: number | null;
  remove_on_unavailable: boolean;
  checks_before_remove: number;
  keys_count: number;
  removed_count: number;
  unavailable_count: number;
  created_at: string;
  updated_at: string;
};

export type WhitelistVaultSettingsDto = {
  enabled: boolean;
  auto_check_enabled: boolean;
  interval_minutes: number;
  attempts_per_check: number;
  attempt_timeout_sec: number;
  test_url: string;
  notify_on_unavailable: boolean;
  notify_cooldown_minutes: number;
  last_auto_run_at: string | null;
  purchase: {
    sale_enabled: boolean;
    price_rub: number;
    /** Цена в Telegram Stars (0/undefined — недоступно). */
    price_stars?: number;
    duration: "subscription_end" | "30_days" | "forever";
    miniapp_description: string;
    bot_description: string;
    issue_unavailable_keys: boolean;
  };
  instruction: {
    title: string;
    text: string;
    photo_path: string | null;
  };
};

export type WhitelistPurchaseRowDto = {
  id: string;
  user_id: number;
  user_name: string;
  tg_id: string;
  payment_id: string;
  amount: number;
  status: "pending" | "paid" | "failed" | "refunded";
  activated_at: string | null;
  expires_at: string | null;
  instruction_sent: boolean;
  instruction_error: string | null;
  activation_error: string | null;
  created_at: string;
  updated_at: string;
};

export type WhitelistVaultOverviewDto = {
  stats: {
    total: number;
    available: number;
    unavailable: number;
    unstable: number;
    never: number;
    assigned_users: number;
    last_auto_run_at: string | null;
    enabled: boolean;
  };
  telegram_configured: boolean;
  disabled_warning: string | null;
  purchase_warning?: string | null;
  purchase_visible?: boolean;
  sale_keys_count?: number;
  settings: WhitelistVaultSettingsDto;
  keys: WhitelistVaultKeyDto[];
  groups?: WhitelistVaultGroupDto[];
  check_all_running?: boolean;
};

export async function loadWhitelistVault(): Promise<WhitelistVaultOverviewDto> {
  const res = await fetch("/api/whitelist-vault", { credentials: "include" });
  return handleVault(res);
}

export async function patchWhitelistVaultSettings(
  patch: Partial<WhitelistVaultSettingsDto>,
): Promise<WhitelistVaultOverviewDto> {
  const res = await fetch("/api/whitelist-vault/settings", {
    method: "PATCH",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(patch),
  });
  return handleVault(res);
}

export async function listWhitelistPurchases(): Promise<{ purchases: WhitelistPurchaseRowDto[] }> {
  const res = await fetch("/api/whitelist-vault/purchases", { credentials: "include" });
  return handleVault(res);
}

export async function resetAllWhitelistPurchases(): Promise<{
  ok: boolean;
  reset_purchases: number;
  reset_users: number;
  cleared_assignments?: number;
  users: Array<{ id: number; name: string; purchase_ids: string[] }>;
}> {
  const res = await fetch("/api/whitelist-vault/purchases/reset-all", {
    method: "POST",
    credentials: "include",
  });
  return handleVault(res);
}

export async function grantWhitelistAccessToUser(userId: number): Promise<{ ok: boolean; user_id: number }> {
  const res = await fetch(`/api/whitelist-vault/users/${userId}/grant`, {
    method: "POST",
    credentials: "include",
  });
  return handleVault(res);
}

export async function revokeWhitelistAccessFromUser(userId: number): Promise<{ ok: boolean; user_id: number }> {
  const res = await fetch(`/api/whitelist-vault/users/${userId}/revoke`, {
    method: "POST",
    credentials: "include",
  });
  return handleVault(res);
}

export async function patchWhitelistPurchaseSettings(
  patch: Partial<WhitelistVaultSettingsDto["purchase"]>,
): Promise<WhitelistVaultOverviewDto> {
  const res = await fetch("/api/whitelist-vault/purchase-settings", {
    method: "PATCH",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(patch),
  });
  return handleVault(res);
}

export async function patchWhitelistInstructionSettings(
  patch: Partial<WhitelistVaultSettingsDto["instruction"]>,
): Promise<WhitelistVaultOverviewDto> {
  const res = await fetch("/api/whitelist-vault/instruction", {
    method: "PATCH",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(patch),
  });
  return handleVault(res);
}

export async function uploadWhitelistInstructionPhoto(photo_base64: string): Promise<WhitelistVaultOverviewDto> {
  const res = await fetch("/api/whitelist-vault/instruction/photo", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ photo_base64 }),
  });
  return handleVault(res);
}

export async function deleteWhitelistInstructionPhoto(): Promise<WhitelistVaultOverviewDto> {
  const res = await fetch("/api/whitelist-vault/instruction/photo", { method: "DELETE", credentials: "include" });
  return handleVault(res);
}

export async function testWhitelistInstruction(admin_chat_id: number): Promise<{ ok: boolean }> {
  const res = await fetch("/api/whitelist-vault/instruction/test", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ admin_chat_id }),
  });
  return handleVault(res);
}
