import { importMigratedWhitelistVaultEntries, listConfigVaultKeys } from "../configVaultDb.js";
import type { VlessKeyRow } from "../configVaultTypes.js";
import { applyUserRemarkToProxyUri, defaultNameFromUri, isClientJsonProfileUri } from "../configVaultUri.js";
import { listUsers, updateUserRow, userHasActiveSubscription, type UserRow } from "../db.js";
import { formatSubscriptionNodeName } from "../subscriptionNodeName.js";
import type {
  WhiteListPurchaseRow,
  WhitelistAssignmentMode,
  WhitelistKeyRow,
  WhitelistVaultSettings,
} from "../whitelistVaultTypes.js";
import { getLatestPaidWhitelistPurchase } from "./whitelistPurchases.js";
import { mutateVault, normalizeUserIds, readVault } from "./whitelistVaultStore.js";

function isWhitelistVaultEnabled(): boolean {
  return readVault().settings.enabled;
}

function getWhitelistVaultSettings(): WhitelistVaultSettings {
  return readVault().settings;
}

export const CONFIG_VAULT_WL_KEY_ID_OFFSET = 1_000_000;

export function countSaleWhitelistKeys(): number {
  const legacyCount = readVault().keys.filter(
    (k) => k.active && k.include_in_sale && !k.removed_from_subscriptions,
  ).length;
  const unifiedCount = listConfigVaultKeys().filter(
    (k) => k.whitelist_only === true && k.active && k.added_to_subscriptions && !k.auto_removed_from_subs,
  ).length;
  return legacyCount + unifiedCount;
}

export function userHasPaidWhitelistProduct(user: UserRow): boolean {
  if (!isWhitelistVaultEnabled()) return false;
  const now = Date.now();
  const until = user.whitelist_active_until;
  const purchase = getLatestPaidWhitelistPurchase(user.id);
  if (!purchase || purchase.status !== "paid") return false;
  const settings = getWhitelistVaultSettings();
  if (settings.purchase.duration === "forever") return true;
  if (until > now) return true;
  if (purchase.expires_at) {
    const exp = Date.parse(purchase.expires_at);
    if (Number.isFinite(exp)) return exp > now;
  }
  if (settings.purchase.duration === "subscription_end" && until <= 0 && !purchase.expires_at) {
    return userHasActiveSubscription(user);
  }
  return false;
}

/** Доступ к ключам из продажи (оплаченный продукт «белые списки»). */
export function userHasActiveWhitelistAccess(user: UserRow): boolean {
  return userHasPaidWhitelistProduct(user);
}

export type WhitelistAccessStatus = "none" | "active" | "suspended" | "expired";

export function userHasWhitelistEntitlement(user: UserRow): boolean {
  if (!isWhitelistVaultEnabled()) return false;
  const hasManual =
    user.whitelist_happ_enabled === 1 ||
    readVault().keys.some((k) => k.active && userReceivesWhitelistKey(user.id, k));
  const purchase = getLatestPaidWhitelistPurchase(user.id);
  const hasPaid = !!(purchase && purchase.status === "paid");
  return hasManual || hasPaid;
}

/** Unix ms окончания белых списков; null = без фиксированной даты (бессрочно). */
export function resolveWhitelistExpiryMs(user: UserRow): number | null {
  const until = user.whitelist_active_until;
  if (until > 0) return until;
  const purchase = getLatestPaidWhitelistPurchase(user.id);
  if (!purchase || purchase.status !== "paid") return null;
  const settings = getWhitelistVaultSettings();
  if (settings.purchase.duration === "forever") return null;
  if (purchase.expires_at) {
    const ms = Date.parse(purchase.expires_at);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

export function whitelistPeriodRemaining(user: UserRow): boolean {
  if (!userHasWhitelistEntitlement(user)) return false;
  const expiresMs = resolveWhitelistExpiryMs(user);
  if (expiresMs === null) return true;
  return expiresMs > Date.now();
}

export function getWhitelistAccessState(user: UserRow): {
  status: WhitelistAccessStatus;
  expires_at_ms: number | null;
  remaining_days: number | null;
} {
  if (!userHasWhitelistEntitlement(user)) {
    return { status: "none", expires_at_ms: null, remaining_days: null };
  }
  const expiresMs = resolveWhitelistExpiryMs(user);
  const remaining = whitelistPeriodRemaining(user);
  const remaining_days =
    expiresMs != null && expiresMs > Date.now()
      ? Math.max(0, Math.ceil((expiresMs - Date.now()) / 86400000))
      : expiresMs === null
        ? null
        : 0;

  if (!remaining) {
    return { status: "expired", expires_at_ms: expiresMs, remaining_days: 0 };
  }
  if (!userHasActiveSubscription(user)) {
    return { status: "suspended", expires_at_ms: expiresMs, remaining_days };
  }
  return { status: "active", expires_at_ms: expiresMs, remaining_days };
}

export function resolveAssignmentMode(
  mode: WhitelistAssignmentMode,
  userIds: number[] | undefined,
): { mode: WhitelistAssignmentMode; userIds: number[] } {
  const ids = normalizeUserIds(userIds);
  if (mode === "selected" && ids.length === 0) {
    return { mode: "none", userIds: [] };
  }
  if (mode === "selected") return { mode, userIds: ids };
  return { mode, userIds: [] };
}

function enableWhitelistHappForUsers(userIds: number[]): void {
  const unique = [...new Set(userIds.filter((id) => Number.isFinite(id) && id > 0))];
  for (const userId of unique) {
    updateUserRow(userId, { whitelist_happ_enabled: 1 });
  }
}

function userHasManualWhitelistAssignment(userId: number): boolean {
  return readVault().keys.some(
    (k) => k.active && k.assignment_mode === "selected" && k.assigned_user_ids.includes(userId),
  );
}

function disableWhitelistHappIfUnassigned(userIds: number[]): void {
  const unique = [...new Set(userIds.filter((id) => Number.isFinite(id) && id > 0))];
  for (const userId of unique) {
    if (!userHasManualWhitelistAssignment(userId)) {
      updateUserRow(userId, { whitelist_happ_enabled: 0 });
    }
  }
}

export function syncWhitelistHappForAssignment(
  mode: WhitelistAssignmentMode,
  userIds: number[],
  prevUserIds: number[] = [],
): void {
  const nextIds = mode === "selected" ? userIds : [];
  if (nextIds.length > 0) {
    enableWhitelistHappForUsers(nextIds);
  }
  const nextSet = new Set(nextIds);
  const removed = prevUserIds.filter((id) => !nextSet.has(id));
  if (removed.length > 0) {
    disableWhitelistHappIfUnassigned(removed);
  }
}

function keyEligibleForSubscription(key: WhitelistKeyRow, user: UserRow): boolean {
  if (!key.active) return false;
  if (key.removed_from_subscriptions) return false;
  // Ручное назначение: только при живой основной подписке (после истечения флаг снимается).
  if (user.whitelist_happ_enabled === 1) {
    // Если флаг был выставлен платной покупкой с ограниченным сроком — проверяем срок покупки.
    if (user.whitelist_purchase_id || user.whitelist_active_until > 0) {
      if (!userHasPaidWhitelistProduct(user)) return false;
    }
    if (userHasManualWhitelistGrant(user) && !userHasActiveSubscription(user)) return false;
    return true;
  }
  if (userReceivesWhitelistKey(user.id, key)) return true;
  // БС всегда остается в подписке даже при временной недоступности узла
  if (userHasActiveWhitelistAccess(user)) return true;
  return false;
}

/** Ручное назначение БС (кнопка в админке), не оплаченный продукт. */
export function userHasManualWhitelistGrant(user: UserRow): boolean {
  return (
    user.whitelist_happ_enabled === 1 &&
    !user.whitelist_purchase_id &&
    user.whitelist_active_until <= 0 &&
    !userHasPaidWhitelistProduct(user)
  );
}

/**
 * Ручные БС действуют только до конца основной подписки; платные с ограниченным сроком — до whitelist_active_until.
 * После истечения флаг whitelist_happ_enabled снимается.
 */
export function clearManualWhitelistGrantIfSubscriptionInactive(user: UserRow): boolean {
  if (user.whitelist_happ_enabled !== 1) return false;
  if (user.whitelist_purchase_id || user.whitelist_active_until > 0) {
    if (userHasPaidWhitelistProduct(user)) return false;
    updateUserRow(user.id, { whitelist_happ_enabled: 0 });
    return true;
  }
  if (!userHasManualWhitelistGrant(user)) return false;
  if (userHasActiveSubscription(user)) return false;
  updateUserRow(user.id, { whitelist_happ_enabled: 0 });
  return true;
}

export type WhitelistReadSnapshot = {
  enabled: boolean;
  settings: WhitelistVaultSettings;
  activeKeys: WhitelistKeyRow[];
  keysForSub: WhitelistKeyRow[];
  configVaultWlKeysForSub: VlessKeyRow[];
  latestPaidByUserId: Map<number, WhiteListPurchaseRow>;
  hasAllModeActiveKey: boolean;
  hasPurchasersModeActiveKey: boolean;
  selectedActiveKeysByUserId: Set<number>;
};

/** Снимок Whitelist Vault для пакетного чтения за O(K + P) без повторных JSON.parse на каждого пользователя. */
export function createWhitelistReadSnapshot(): WhitelistReadSnapshot {
  const v = readVault();
  const enabled = v.settings.enabled === true;
  const activeKeys = v.keys.filter((k) => k.active);
  let hasAllModeActiveKey = false;
  let hasPurchasersModeActiveKey = false;
  const selectedActiveKeysByUserId = new Set<number>();
  for (const k of activeKeys) {
    if (k.assignment_mode === "all") hasAllModeActiveKey = true;
    else if (k.assignment_mode === "purchasers") hasPurchasersModeActiveKey = true;
    else if (k.assignment_mode === "selected") {
      for (const uid of k.assigned_user_ids) selectedActiveKeysByUserId.add(uid);
    }
  }
  const keysForSub = [...v.keys]
    .filter((k) => k.active && !k.removed_from_subscriptions && Boolean(k.raw_uri.trim()))
    .sort((a, b) => {
      const ta = Date.parse(a.created_at) || 0;
      const tb = Date.parse(b.created_at) || 0;
      if (ta !== tb) return ta - tb;
      return a.id - b.id;
    });
  const configVaultWlKeysForSub = listConfigVaultKeys()
    .filter(
      (k) =>
        k.whitelist_only === true &&
        k.active &&
        k.added_to_subscriptions &&
        !k.auto_removed_from_subs &&
        Boolean(k.raw_uri.trim()),
    )
    .sort((a, b) => {
      const ta = Date.parse(a.created_at) || 0;
      const tb = Date.parse(b.created_at) || 0;
      if (ta !== tb) return ta - tb;
      return a.id - b.id;
    });
  const sortedPurchases = [...v.purchases].sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const latestPaidByUserId = new Map<number, WhiteListPurchaseRow>();
  for (const p of sortedPurchases) {
    if (p.status === "paid" && !latestPaidByUserId.has(p.user_id)) {
      latestPaidByUserId.set(p.user_id, p);
    }
  }
  return {
    enabled,
    settings: v.settings,
    activeKeys,
    keysForSub,
    configVaultWlKeysForSub,
    latestPaidByUserId,
    hasAllModeActiveKey,
    hasPurchasersModeActiveKey,
    selectedActiveKeysByUserId,
  };
}

export function userHasPaidWhitelistProductFromSnapshot(
  user: UserRow,
  snap: WhitelistReadSnapshot,
  now = Date.now(),
): boolean {
  if (!snap.enabled) return false;
  const purchase = snap.latestPaidByUserId.get(user.id);
  if (!purchase || purchase.status !== "paid") return false;
  if (snap.settings.purchase.duration === "forever") return true;
  if (user.whitelist_active_until > now) return true;
  if (purchase.expires_at) {
    const exp = Date.parse(purchase.expires_at);
    if (Number.isFinite(exp)) return exp > now;
  }
  if (snap.settings.purchase.duration === "subscription_end" && user.whitelist_active_until <= 0 && !purchase.expires_at) {
    return userHasActiveSubscription(user);
  }
  return false;
}

export function getWhitelistAccessStateFromSnapshot(
  user: UserRow,
  snap: WhitelistReadSnapshot,
  now = Date.now(),
): {
  status: WhitelistAccessStatus;
  expires_at_ms: number | null;
  remaining_days: number | null;
} {
  if (!snap.enabled) return { status: "none", expires_at_ms: null, remaining_days: null };
  const purchase = snap.latestPaidByUserId.get(user.id);
  const paidActive = userHasPaidWhitelistProductFromSnapshot(user, snap, now);
  const hasManual =
    user.whitelist_happ_enabled === 1 ||
    snap.hasAllModeActiveKey ||
    (snap.hasPurchasersModeActiveKey && paidActive) ||
    snap.selectedActiveKeysByUserId.has(user.id);
  const hasPaid = !!(purchase && purchase.status === "paid");
  if (!hasManual && !hasPaid) {
    return { status: "none", expires_at_ms: null, remaining_days: null };
  }
  let expiresMs: number | null = null;
  if (user.whitelist_active_until > 0) {
    expiresMs = user.whitelist_active_until;
  } else if (purchase && purchase.status === "paid" && snap.settings.purchase.duration !== "forever" && purchase.expires_at) {
    const ms = Date.parse(purchase.expires_at);
    expiresMs = Number.isFinite(ms) ? ms : null;
  }
  const remaining = expiresMs === null ? true : expiresMs > now;
  const remaining_days =
    expiresMs != null && expiresMs > now
      ? Math.max(0, Math.ceil((expiresMs - now) / 86400000))
      : expiresMs === null
        ? null
        : 0;
  if (!remaining) {
    return { status: "expired", expires_at_ms: expiresMs, remaining_days: 0 };
  }
  if (!userHasActiveSubscription(user)) {
    return { status: "suspended", expires_at_ms: expiresMs, remaining_days };
  }
  return { status: "active", expires_at_ms: expiresMs, remaining_days };
}

export function subscriptionWhitelistNonClientJsonCountForUserFromSnapshot(
  user: UserRow,
  snap: WhitelistReadSnapshot,
  now = Date.now(),
): number {
  if (!snap.enabled) return 0;
  if (!userHasActiveSubscription(user)) return 0;
  const paidActive = userHasPaidWhitelistProductFromSnapshot(user, snap, now);
  const hasManualAssignment =
    snap.hasAllModeActiveKey ||
    (snap.hasPurchasersModeActiveKey && paidActive) ||
    snap.selectedActiveKeysByUserId.has(user.id);
  const manualFlagActive =
    user.whitelist_happ_enabled === 1 &&
    (user.whitelist_purchase_id || user.whitelist_active_until > 0 ? paidActive : true);
  const hasWhitelistAccess = manualFlagActive || paidActive;
  if (!hasWhitelistAccess && !hasManualAssignment) return 0;

  const seen = new Set<string>();
  let count = 0;
  for (const k of snap.keysForSub) {
    let eligible = false;
    if (manualFlagActive) {
      eligible = true;
    } else if (
      k.assignment_mode === "all" ||
      (k.assignment_mode === "purchasers" && paidActive) ||
      (k.assignment_mode === "selected" && k.assigned_user_ids.includes(user.id)) ||
      paidActive
    ) {
      eligible = true;
    }
    if (!eligible) continue;
    const raw = k.raw_uri.trim();
    if (!raw) continue;
    const baseName = k.name || defaultNameFromUri(raw);
    const uri = applyUserRemarkToProxyUri(raw, baseName, user.name);
    const dedupKey = uri.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    if (!isClientJsonProfileUri(uri)) count += 1;
  }

  if (hasWhitelistAccess) {
    const issueUnavailable = snap.settings.purchase.issue_unavailable_keys === true;
    for (const k of snap.configVaultWlKeysForSub) {
      if (!issueUnavailable && k.last_check_status === "unavailable") continue;
      if (k.subscription_mode === "selected" && !k.subscription_user_ids.includes(user.id)) continue;
      const raw = k.raw_uri.trim();
      if (!raw) continue;
      const baseName = k.name || defaultNameFromUri(raw);
      const uri = applyUserRemarkToProxyUri(raw, baseName, user.name);
      const dedupKey = uri.toLowerCase();
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      if (!isClientJsonProfileUri(uri)) count += 1;
    }
  }
  return count;
}

export function sweepExpiredManualWhitelistGrants(): number {
  let snap: WhitelistReadSnapshot | null = null;
  const now = Date.now();
  let n = 0;
  for (const u of listUsers()) {
    if (u.whitelist_happ_enabled !== 1) continue;
    if (!snap) snap = createWhitelistReadSnapshot();
    if (userHasPaidWhitelistProductFromSnapshot(u, snap, now)) continue;
    const isPaidOrigin = Boolean(u.whitelist_purchase_id) || u.whitelist_active_until > 0;
    if (!isPaidOrigin && userHasActiveSubscription(u)) continue;
    updateUserRow(u.id, { whitelist_happ_enabled: 0 });
    n += 1;
  }
  return n;
}

/** Включить БС пользователю: в подписку попадут все активные ключи. */
export function grantWhitelistAccessToUser(userId: number): void {
  const id = Math.floor(Number(userId));
  if (!Number.isFinite(id) || id <= 0) throw new Error("Некорректный пользователь");
  const user = listUsers().find((u) => u.id === id);
  if (!user) throw new Error("Пользователь не найден");
  if (!userHasActiveSubscription(user)) {
    throw new Error("У пользователя нет активной подписки — ручные БС действуют только до её окончания");
  }
  updateUserRow(id, { whitelist_happ_enabled: 1 });
}

/** Снять БС у пользователя (ручное и покупка). */
export function revokeWhitelistAccessFromUser(userId: number): void {
  const id = Math.floor(Number(userId));
  if (!Number.isFinite(id) || id <= 0) throw new Error("Некорректный пользователь");
  const user = listUsers().find((u) => u.id === id);
  if (!user) throw new Error("Пользователь не найден");
  const now = new Date().toISOString();
  mutateVault((v) => {
    for (const p of v.purchases) {
      if (p.user_id !== id) continue;
      if (p.status === "paid" || p.status === "pending") {
        p.status = "refunded";
        p.updated_at = now;
        p.activation_error = p.activation_error ?? "admin_revoke";
      }
    }
    for (const k of v.keys) {
      if (k.assignment_mode !== "selected") continue;
      if (!k.assigned_user_ids.includes(id)) continue;
      k.assigned_user_ids = k.assigned_user_ids.filter((x) => x !== id);
      if (k.assigned_user_ids.length === 0) k.assignment_mode = "none";
      k.updated_at = now;
    }
  });
  updateUserRow(id, {
    whitelist_happ_enabled: 0,
    whitelist_active_until: 0,
    whitelist_purchase_id: "",
  });
}

function countActiveWhitelistPurchasers(): number {
  return listUsers().filter((u) => userHasActiveWhitelistAccess(u)).length;
}

export function assignedUsersCount(k: WhitelistKeyRow): number {
  if (k.assignment_mode === "all") return listUsers().length;
  if (k.assignment_mode === "selected") return k.assigned_user_ids.length;
  if (k.assignment_mode === "purchasers") return countActiveWhitelistPurchasers();
  // Ключи «в продажу» с режимом «никому» всё равно попадают к покупателям БС.
  if (k.include_in_sale) return countActiveWhitelistPurchasers();
  return 0;
}

function usersCountLabel(n: number): string {
  if (n === 0) return "0 пользователей";
  const mod10 = n % 10;
  const mod100 = n % 100;
  if (mod10 === 1 && mod100 !== 11) return `${n} пользователь`;
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return `${n} пользователя`;
  return `${n} пользователей`;
}

export function assignmentLabel(k: WhitelistKeyRow): string {
  const n = assignedUsersCount(k);
  if (k.assignment_mode === "purchasers" || (k.assignment_mode === "none" && k.include_in_sale)) {
    if (n === 0) return "0 с купленными БС";
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return `${n} с купленными БС`;
    return `${n} с купленными БС`;
  }
  return usersCountLabel(n);
}

export function userReceivesWhitelistKey(userId: number, key: WhitelistKeyRow): boolean {
  if (!key.active) return false;
  if (key.assignment_mode === "none") return false;
  if (key.assignment_mode === "all") return true;
  if (key.assignment_mode === "purchasers") {
    const user = listUsers().find((u) => u.id === userId);
    return user != null && userHasActiveWhitelistAccess(user);
  }
  return key.assigned_user_ids.includes(userId);
}

export function subscriptionWhitelistUrisForUser(user: UserRow): string[] {
  return subscriptionWhitelistEntriesForUser(user)
    .filter((e) => !isClientJsonProfileUri(e.uri))
    .map((e) => e.uri);
}

export type WhitelistSubscriptionEntry = {
  key_id: number;
  uri: string;
  name: string;
  /** Полный Happ/Xray JSON, если импортировали из JSON. */
  client_json: Record<string, unknown> | null;
};

function parseClientJsonObject(raw: string | null | undefined): Record<string, unknown> | null {
  if (!raw || !String(raw).trim()) return null;
  try {
    const parsed = JSON.parse(String(raw));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

export function subscriptionWhitelistEntriesForUser(user: UserRow): WhitelistSubscriptionEntry[] {
  if (!isWhitelistVaultEnabled()) return [];
  clearManualWhitelistGrantIfSubscriptionInactive(user);
  const fresh = listUsers().find((u) => u.id === user.id) ?? user;
  if (!userHasActiveSubscription(fresh)) return [];
  const wlSettings = getWhitelistVaultSettings();
  const paidActive = userHasPaidWhitelistProduct(fresh);
  const hasWhitelistAccess = fresh.whitelist_happ_enabled === 1 || paidActive;
  const hasManualAssignment = readVault().keys.some(
    (k) => k.active && userReceivesWhitelistKey(fresh.id, k),
  );
  if (!hasWhitelistAccess && !hasManualAssignment) return [];
  const seen = new Set<string>();
  const out: WhitelistSubscriptionEntry[] = [];
  // В Happ сверху раньше добавленные ключи (не по убыванию id как в админке).
  const keysForSub = [...readVault().keys].sort((a, b) => {
    const ta = Date.parse(a.created_at) || 0;
    const tb = Date.parse(b.created_at) || 0;
    if (ta !== tb) return ta - tb;
    return a.id - b.id;
  });
  for (const k of keysForSub) {
    if (!keyEligibleForSubscription(k, fresh)) continue;
    const raw = k.raw_uri.trim();
    if (!raw) continue;
    const baseName = k.name || defaultNameFromUri(raw);
    const displayName = formatSubscriptionNodeName(baseName, fresh.name);
    const uri = applyUserRemarkToProxyUri(raw, baseName, fresh.name);
    const key = uri.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    let client_json = parseClientJsonObject(k.client_json);
    if (client_json) {
      client_json = { ...client_json, remarks: displayName };
    }
    out.push({
      key_id: k.id,
      uri,
      name: displayName,
      client_json,
    });
  }

  // Единые «Сторонние Конфиги» с активным свитчем «Только для БС» (whitelist_only: true)
  if (hasWhitelistAccess) {
    const issueUnavailable = wlSettings.purchase.issue_unavailable_keys === true;
    const unifiedKeys = listConfigVaultKeys()
      .filter(
        (k) =>
          k.whitelist_only === true &&
          k.active &&
          k.added_to_subscriptions &&
          !k.auto_removed_from_subs &&
          Boolean(k.raw_uri.trim()),
      )
      .sort((a, b) => {
        const ta = Date.parse(a.created_at) || 0;
        const tb = Date.parse(b.created_at) || 0;
        if (ta !== tb) return ta - tb;
        return a.id - b.id;
      });
    for (const k of unifiedKeys) {
      if (!issueUnavailable && k.last_check_status === "unavailable") continue;
      if (k.subscription_mode === "selected" && !k.subscription_user_ids.includes(fresh.id)) continue;
      const raw = k.raw_uri.trim();
      if (!raw) continue;
      const baseName = k.name || defaultNameFromUri(raw);
      const displayName = formatSubscriptionNodeName(baseName, fresh.name);
      const uri = applyUserRemarkToProxyUri(raw, baseName, fresh.name);
      const key = uri.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      let client_json = parseClientJsonObject(k.client_json);
      if (client_json) {
        client_json = { ...client_json, remarks: displayName };
      }
      out.push({
        key_id: CONFIG_VAULT_WL_KEY_ID_OFFSET + k.id,
        uri,
        name: displayName,
        client_json,
      });
    }
  }

  return out;
}

/** Однократная переносимая миграция ключей и групп из legacy whitelist_vault в единый config_vault (whitelist_only: true). */
export function migrateWhitelistVaultToConfigVault(): { migratedGroups: number; migratedKeys: number } {
  const v = readVault();
  if (v.keys.length === 0 && v.groups.length === 0) {
    return { migratedGroups: 0, migratedKeys: 0 };
  }
  const res = importMigratedWhitelistVaultEntries({
    groups: v.groups.map((g) => ({
      old_id: g.id,
      name: g.name,
      source_url: g.source_url ?? null,
      last_synced_at: g.last_synced_at ?? null,
      last_sync_status: g.last_sync_status ?? null,
      last_sync_error: g.last_sync_error ?? null,
      notify_on_expiry: g.notify_on_expiry,
      expiry_notify_date: g.expiry_notify_date ?? null,
      expiry_notified_at: g.expiry_notified_at ?? null,
      sub_upload_bytes: g.sub_upload_bytes ?? null,
      sub_download_bytes: g.sub_download_bytes ?? null,
      sub_total_bytes: g.sub_total_bytes ?? null,
      sub_expire_at: g.sub_expire_at ?? null,
      created_at: g.created_at,
      updated_at: g.updated_at,
    })),
    keys: v.keys.map((k) => ({
      name: k.name,
      raw_uri: k.raw_uri,
      client_json: k.client_json,
      active: k.active,
      added_to_subscriptions: k.include_in_sale || k.assignment_mode !== "none",
      subscription_mode: k.assignment_mode === "selected" ? "selected" : "all",
      subscription_user_ids: k.assigned_user_ids ?? [],
      old_group_id: k.group_id ?? null,
      notify_on_fail: k.notify_on_fail,
      notify_on_expiry: k.notify_on_expiry,
      expiry_notify_date: k.expiry_notify_date ?? null,
      expiry_notified_at: k.expiry_notified_at ?? null,
      auto_removed_from_subs: k.removed_from_subscriptions,
      last_check_at: k.last_check_at,
      last_check_status: k.last_check_status,
      last_check_latency_ms: k.last_check_latency_ms,
      last_error: k.last_error,
      unavailable_since: k.unavailable_since,
      created_at: k.created_at,
      updated_at: k.updated_at,
    })),
  });
  mutateVault((cur) => {
    cur.keys = [];
    cur.groups = [];
  });
  if (res.migratedKeys > 0 || res.migratedGroups > 0) {
    console.log(
      `[config-vault] migrated legacy whitelist_vault -> config_vault (groups=${res.migratedGroups}, keys=${res.migratedKeys})`,
    );
  }
  return res;
}

export function userHasWhitelistClientJsonProfiles(user: UserRow): boolean {
  return subscriptionWhitelistEntriesForUser(user).some((e) => e.client_json != null);
}

/** Уникальные пользователи, у которых реально подключены БС (не сумма назначений по ключам). */
export function countUsersWithWhitelistConnected(): number {
  const keys = readVault().keys;
  return listUsers().filter((u) => {
    if (u.is_test_subscription === 1) return false;
    if (u.whitelist_happ_enabled === 1) return true;
    if (userHasActiveWhitelistAccess(u) && getWhitelistAccessState(u).status === "active") return true;
    return keys.some((k) => k.active && userReceivesWhitelistKey(u.id, k));
  }).length;
}

