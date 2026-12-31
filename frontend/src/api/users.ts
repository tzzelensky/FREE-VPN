import { handle, jsonHeaders } from "./client";

export type UserDto = {
  id: number;
  name: string;
  raw_name?: string;
  admin_display_name?: string;
  tg_username?: string | null;
  email: string;
  vless_uuid: string;
  sub_token: string;
  subscription_url: string;
  flow: string;
  total_gb: number;
  expiry_time: number;
  enable: boolean;
  /** Не учитывать покупки/продления в отчёте выручки. */
  exclude_from_revenue?: boolean;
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
  /** 0 = все развёрнутые серверы в подписке (legacy) */
  subscription_server_count: number;
  /** Id серверов в подписке (явный выбор). */
  subscription_server_ids: number[];
  /** Порядок элементов подписки (vless:/hy2:/vault:/whitelist:). */
  subscription_entry_order?: string[];
  /** Включено ли ограничение устройств для подписки. */
  device_limit_enabled: boolean;
  /** Глобальный переключатель лимита устройств в настройках панели. */
  device_limit_global_enabled?: boolean;
  /** Лимит реально применяется (глобально и для пользователя). */
  device_limit_active?: boolean;
  /** Базовый лимит устройств подписки. */
  device_limit_count: number;
  /** Докупленные слоты. */
  device_extra_slots?: number;
  /** Итоговый лимит: база + докупленные места. */
  device_limit_total?: number;
  /** Зарегистрированные устройства (не онлайн). */
  devices_registered?: number;
  /** Зарегистрированные устройства (ссылка подписки с ?did=). */
  device_slots: UserDeviceSlotDto[];
  /** К подписке дописываются последние 4 узла + happ (белые списки). По умолчанию выкл. */
  whitelist_happ_enabled: boolean;
  /** Оплаченный продукт «белые списки» (не ручное назначение). */
  whitelist_purchased?: boolean;
  whitelist_active_until?: number;
  whitelist_purchase_id?: string;
  /** Активность по данным Xray (обновляется при опросе узлов). */
  online: boolean;
  /** Число текущих подключенных устройств (по последнему опросу узлов). */
  online_devices: number;
  /** Серверы, с которых пользователь онлайн в данный момент. */
  online_servers?: UserOnlineServerDto[];
  /** Сервер последнего зафиксированного подключения. */
  last_seen_server?: UserOnlineServerDto | null;
  /** Unix ms последнего зафиксированного онлайна (сохраняется при уходе в офлайн). */
  last_online_at?: number;
  /** Имя устройства, с которого пользователь онлайн (или подключался). */
  online_device_name?: string | null;
  /** Unix ms последнего sync трафика с узлов. */
  stats_synced_at: number;
  /** Билеты игры на этой подписке (отдельный счётчик на каждую строку). */
  dropper_tickets: number;
  extra_vless_links: ExtraVlessLinkDto[];
  /** Ключи из конфиг-хранилища (полные URI — только после ленивой загрузки в модалке). */
  config_vault_links?: ConfigVaultLinkDto[];
  /** Число ключей хранилища в подписке (без URI — для списка). */
  config_vault_links_count?: number;
  /** Число строк в подписке (серверы + хранилище + прочее); 0 если подписка неактивна. */
  subscription_nodes_count?: number;
  /** Статус авто-напоминания о сроке: sent | waiting | error | null */
  expiry_auto_notify_status?: "sent" | "waiting" | "error" | null;
  expiry_auto_notify_hint?: string;
  created_at: string;
  updated_at: string;
};

export type UserOnlineServerDto = {
  id: number;
  name: string;
  country_code?: string;
  country_flag?: string;
  host?: string;
  protocol?: string;
  last_seen?: number;
  device_name?: string;
  device_type?: string;
};

export type ExtraVlessLinkDto = {
  id: string;
  uri: string;
  label: string;
};

export type ConfigVaultLinkDto = {
  vault_key_id: number;
  name: string;
  uri: string;
  masked_uri: string;
};

export type UserDeviceSlotDto = {
  id: string;
  label: string;
  device_name?: string;
  device_type?: string;
  device_icon?: string;
  created_at: string;
  first_seen_at?: string;
  last_seen_at: string;
  last_ip: string;
  subscription_url: string;
  active?: boolean;
};

export type CreateUserPayload = {
  name?: string;
  email?: string;
  vless_uuid?: string;
  sub_token?: string;
  flow?: string;
  total_gb?: number;
  expiry_time?: number;
  enable?: boolean;
  exclude_from_revenue?: boolean;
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
  subscription_server_count?: number;
  subscription_server_ids?: number[];
  subscription_entry_order?: string[];
  device_limit_enabled?: boolean;
  device_limit_count?: number;
  whitelist_happ_enabled?: boolean;
  extra_vless_links?: ExtraVlessLinkDto[];
};

function bodyFromPayload(p: CreateUserPayload): Record<string, unknown> {
  return compactPatch(p);
}

export async function listUsers(): Promise<UserDto[]> {
  const res = await fetch("/api/users", { credentials: "include" });
  return handle(res);
}

export async function createUser(payload: CreateUserPayload): Promise<{ user: UserDto }> {
  const res = await fetch("/api/users", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(bodyFromPayload(payload)),
  });
  return handle(res);
}

function compactPatch(p: Partial<CreateUserPayload>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p)) {
    if (v === undefined) continue;
    if (k === "enable") out[k] = v ? 1 : 0;
    else if (k === "device_limit_enabled") out[k] = v ? 1 : 0;
    else if (k === "whitelist_happ_enabled") out[k] = v ? 1 : 0;
    else out[k] = v;
  }
  return out;
}

export async function fetchUserConfigVaultLinks(id: number): Promise<ConfigVaultLinkDto[]> {
  const res = await fetch(`/api/users/${id}/config-vault-links`, { credentials: "include" });
  const data = (await handle(res)) as { links?: ConfigVaultLinkDto[] };
  return Array.isArray(data.links) ? data.links : [];
}

export async function patchUser(id: number, payload: Partial<CreateUserPayload>): Promise<{ user: UserDto }> {
  const res = await fetch(`/api/users/${id}`, {
    method: "PATCH",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(compactPatch(payload)),
  });
  return handle(res);
}

export type DeviceLimitSettingsDto = {
  enabled: boolean;
  limit_scope: "all" | "selected";
  default_slots: number;
  on_limit_exceeded: "stub" | "empty" | "instruction";
  purchase_enabled: boolean;
  purchase_price_rub: number;
  /** Цена в Telegram Stars (0/undefined — недоступно). */
  purchase_price_stars?: number;
  purchase_validity: "subscription_end" | "30_days" | "forever" | "custom";
  updated_at: string;
};

export type DeviceLimitOverviewDto = {
  settings: DeviceLimitSettingsDto;
  stats: {
    users_with_limit: number;
    total_devices: number;
    active_devices: number;
    users_at_limit: number;
    purchased_extra_slots: number;
    purchase_revenue_rub: number;
  };
  events?: Array<{
    id: string;
    event_type: string;
    message: string;
    user_id: number;
    subscription_id?: number;
    device_id?: string;
    created_at: string;
  }>;
};

export type DeviceLimitSubscriptionRowDto = {
  user_id: number;
  user_name: string;
  tg_id: string;
  subscription_id: number;
  subscription_name: string;
  expiry_time: number;
  device_limit_enabled: boolean;
  devices_used: number;
  device_limit: number | null;
  device_default_limit?: number;
  device_extra_slots: number;
  last_device_name: string;
  plan_title?: string;
  plan_initial_limit?: number;
  devices: Array<UserDeviceSlotDto & { device_id_masked?: string; device_icon?: string }>;
};

export async function loadDeviceLimitOverview(): Promise<DeviceLimitOverviewDto> {
  const [base, eventsRes] = await Promise.all([
    fetch("/api/device-limit", { credentials: "include" }).then(handle) as Promise<{ settings: DeviceLimitSettingsDto; stats: DeviceLimitOverviewDto["stats"] }>,
    fetch("/api/device-limit/events?limit=100", { credentials: "include" }).then(handle) as Promise<{ events: DeviceLimitOverviewDto["events"] }>,
  ]);
  return { ...base, events: eventsRes.events };
}

export async function saveDeviceLimitSettings(settings: Partial<DeviceLimitSettingsDto>): Promise<{ settings: DeviceLimitSettingsDto }> {
  const res = await fetch("/api/device-limit/settings", {
    method: "PUT",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(settings),
  });
  return handle(res);
}

export async function setSubscriptionDeviceLimit(
  subscriptionId: number,
  enabled: boolean,
): Promise<{ row: DeviceLimitSubscriptionRowDto }> {
  const res = await fetch(`/api/device-limit/subscriptions/${subscriptionId}/limit`, {
    method: "PUT",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ enabled }),
  });
  return handle(res);
}

export async function setAllSubscriptionDeviceLimit(
  enabled: boolean,
): Promise<{ changed: number; rows: DeviceLimitSubscriptionRowDto[] }> {
  const res = await fetch("/api/device-limit/subscriptions/limit-all", {
    method: "PUT",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ enabled }),
  });
  return handle(res);
}

export async function loadDeviceLimitSubscriptions(): Promise<{ rows: DeviceLimitSubscriptionRowDto[] }> {
  const res = await fetch("/api/device-limit/subscriptions", { credentials: "include" });
  return handle(res);
}

export async function loadDeviceLimitPurchases(): Promise<{
  purchases: Array<{
    id: string;
    user_name: string;
    subscription_name: string;
    slots_count: number;
    amount_total: number;
    status: string;
    created_at: string;
    activated_at?: string;
    payment_id?: string;
    expires_at?: number;
  }>;
}> {
  const res = await fetch("/api/device-limit/purchases", { credentials: "include" });
  return handle(res);
}

export async function addAdminDeviceSlots(subscriptionId: number, slots: number, comment?: string): Promise<{ row: DeviceLimitSubscriptionRowDto }> {
  const res = await fetch(`/api/device-limit/subscriptions/${subscriptionId}/add-slots`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ slots, comment }),
  });
  return handle(res);
}

/** Задать базовый лимит устройств подписки (докупка не меняется). */
export async function setAdminDeviceLimitTotal(
  subscriptionId: number,
  total: number,
  comment?: string,
): Promise<{ row: DeviceLimitSubscriptionRowDto }> {
  const res = await fetch(`/api/device-limit/subscriptions/${subscriptionId}/limit-total`, {
    method: "PUT",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ total, ...(comment ? { comment } : {}) }),
  });
  return handle(res);
}

export async function resetAdminDevices(subscriptionId: number): Promise<{ row: DeviceLimitSubscriptionRowDto }> {
  const res = await fetch(`/api/device-limit/subscriptions/${subscriptionId}/reset-devices`, {
    method: "POST",
    credentials: "include",
  });
  return handle(res);
}

/** Сбросить количество устройств пользователя к начальному значению по тарифу */
export async function resetDeviceLimitToInitial(
  userId: number,
  clearDevices = true,
  comment?: string,
): Promise<{
  ok: boolean;
  user_id: number;
  plan_title: string;
  initial_limit: number;
  row: DeviceLimitSubscriptionRowDto;
  message: string;
}> {
  const res = await fetch("/api/device-limit/reset-initial", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ user_id: userId, clear_devices: clearDevices, ...(comment ? { comment } : {}) }),
  });
  return handle(res);
}

export async function renameAdminDevice(subscriptionId: number, deviceId: string, name: string): Promise<{ row: DeviceLimitSubscriptionRowDto }> {
  const res = await fetch(`/api/device-limit/subscriptions/${subscriptionId}/devices/${encodeURIComponent(deviceId)}/rename`, {
    method: "PATCH",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ name }),
  });
  return handle(res);
}

export async function fetchSubscriptionDevices(
  subscriptionId: number,
): Promise<DeviceLimitSubscriptionRowDto> {
  const res = await fetch(`/api/device-limit/subscriptions/${subscriptionId}/devices`, {
    credentials: "include",
  });
  return handle(res);
}

export async function removeAdminDevice(subscriptionId: number, deviceId: string): Promise<{ row: DeviceLimitSubscriptionRowDto }> {
  const res = await fetch(`/api/device-limit/subscriptions/${subscriptionId}/devices/${encodeURIComponent(deviceId)}`, {
    method: "DELETE",
    credentials: "include",
  });
  return handle(res);
}

export type DeviceLimitSubscriptionsSnapshotDto = {
  generated_at: string;
  scan_duration_ms?: number;
  servers_scanned?: number;
  errors?: string[];
  warnings?: string[];
  settings: {
    enabled: boolean;
    limit_scope: "all" | "selected";
    default_slots: number;
  };
  summary: {
    subscriptions_total: number;
    limit_active: number;
    online_now: number;
    total_live_connections: number;
    registered_devices_total: number;
    with_devices?: number;
    total_active_devices?: number;
    online_with_devices?: number;
    over_limit?: number;
  };
  rows: Array<{
    user_id: number;
    user_name: string;
    tg_id: string;
    limit_active: boolean;
    device_limit_enabled: boolean;
    registered_devices: number;
    registered_names: string[];
    device_limit: number | null;
    online_connections: number;
    online_ips: string[];
    xray_online_count?: number;
    /** legacy fields from DB-only snapshot */
    devices_used?: number;
    device_names?: string[];
    online?: boolean;
    online_devices?: number;
    last_device_name?: string;
    device_extra_slots?: number;
  }>;
};

export async function loadDeviceLimitSubscriptionsSnapshot(): Promise<DeviceLimitSubscriptionsSnapshotDto> {
  const res = await fetch("/api/device-limit/diagnose/connections-scan", {
    method: "POST",
    credentials: "include",
  });
  return handle(res);
}

export async function deleteUser(id: number): Promise<void> {
  const res = await fetch(`/api/users/${id}`, { method: "DELETE", credentials: "include" });
  await handle(res);
}

export async function bulkDeleteInactiveUsers(body: {
  user_ids: number[];
  send_message?: boolean;
  message?: string;
}): Promise<{
  ok: boolean;
  attempted: number;
  deleted: number;
  notified: number;
  delete_failures: Array<{ user_id: number; user_name: string; error: string }>;
  notify_failures: Array<{ user_id: number; user_name: string; error: string }>;
}> {
  const res = await fetch("/api/users/bulk-delete-inactive", {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handle(res);
}

export async function userPreview(id: number): Promise<{ count: number; links: string[] }> {
  const res = await fetch(`/api/users/${id}/preview`, { credentials: "include" });
  return handle(res);
}

export async function notifyUserExpiring(
  id: number,
  opts?: { tg_id?: string; expiry_time?: number },
): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/users/${id}/notify-expiry`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(opts ?? {}),
  });
  return handle(res);
}

export async function notifyUserExpired(
  id: number,
  opts?: { tg_id?: string; expiry_time?: number },
): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/users/${id}/notify-expired`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(opts ?? {}),
  });
  return handle(res);
}

export async function resetUserTraffic(id: number): Promise<{ ok: boolean; user: UserDto }> {
  const res = await fetch(`/api/users/${id}/reset-traffic`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({}),
  });
  return handle(res);
}

export async function setUserTrafficUsed(
  id: number,
  used_gb: number,
): Promise<{ ok: boolean; user: UserDto }> {
  const res = await fetch(`/api/users/${id}/set-traffic`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ used_gb }),
  });
  return handle(res);
}

export async function renewUserSubscription(
  id: number,
): Promise<{ ok: boolean; traffic_reset: boolean; telegram_notified?: boolean; telegram_error?: string; user: UserDto }> {
  const res = await fetch(`/api/users/${id}/renew-subscription`, {
    method: "POST",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({}),
  });
  return handle(res);
}

