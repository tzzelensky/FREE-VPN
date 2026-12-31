import { randomBytes } from "node:crypto";
import { listTriggerUserMetaEntries, markUserBlocked } from "../triggerMailingsStore.js";
import { listPaymentSessionLogs } from "../paymentSessionLogStore.js";
import { readStatisticsStore } from "../statisticsStore.js";
import { localYmdInTz, projectTimezone } from "../projectTime.js";
import { listPaymentSessions, listShopActivity } from "./payments.js";
import { userHasActiveSubscription } from "./users.js";
import {
  mutate,
  normalizeUser,
  readCommunicationLogFile,
  readStore,
  defaultCommunicationSegments,
  normalizeCommunicationMessageLog,
  normalizeCommunicationSegment,
  writeCommunicationLogFile,
} from "./store.js";
import { listUsers } from "./users.js";
import type {
  CommunicationMessageLogRow,
  CommunicationSegmentRow,
  FormerClientTargetLite,
  UserRow,
} from "./types.js";

export function listCommunicationSegments(): CommunicationSegmentRow[] {
  const rows = readStore().communication_segments ?? [];
  if (rows.length === 0) return defaultCommunicationSegments();
  return [...rows].sort((a, b) => {
    const ta = Date.parse(a.created_at);
    const tb = Date.parse(b.created_at);
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });
}

export function createCommunicationSegment(input: Omit<CommunicationSegmentRow, "id" | "created_at" | "updated_at">): CommunicationSegmentRow {
  const now = new Date().toISOString();
  const normalized = normalizeCommunicationSegment({
    ...input,
    id: randomBytes(8).toString("hex"),
    created_at: now,
    updated_at: now,
  });
  if (!normalized) throw new Error("segment_invalid");
  let out: CommunicationSegmentRow | undefined;
  mutate((store) => {
    const rows = store.communication_segments ?? [];
    out = normalized;
    store.communication_segments = [out!, ...rows];
  });
  return out!;
}

export function updateCommunicationSegment(
  id: string,
  patch: Partial<Omit<CommunicationSegmentRow, "id" | "created_at" | "updated_at">>,
): CommunicationSegmentRow | undefined {
  const key = String(id ?? "").trim();
  if (!key) return undefined;
  let out: CommunicationSegmentRow | undefined;
  mutate((store) => {
    const rows = store.communication_segments ?? [];
    const idx = rows.findIndex((r) => r.id === key);
    if (idx === -1) return;
    const merged = normalizeCommunicationSegment({
      ...rows[idx],
      ...patch,
      id: key,
      created_at: rows[idx]!.created_at,
      updated_at: new Date().toISOString(),
    });
    if (!merged) return;
    rows[idx] = merged;
    store.communication_segments = rows;
    out = merged;
  });
  return out;
}

export function deleteCommunicationSegment(id: string): boolean {
  const key = String(id ?? "").trim();
  if (!key) return false;
  let removed = false;
  mutate((store) => {
    const target = (store.communication_segments ?? []).find((r) => r.id === key);
    if (target && isSystemCommunicationSegment(target)) {
      return;
    }
    const before = (store.communication_segments ?? []).length;
    store.communication_segments = (store.communication_segments ?? []).filter((r) => r.id !== key);
    removed = (store.communication_segments ?? []).length !== before;
    if ((store.communication_segments ?? []).length === 0) {
      store.communication_segments = defaultCommunicationSegments();
    }
  });
  return removed;
}

export const TEST_SUBSCRIPTION_SEGMENT_ID = "sys_test_subscriptions";
export const TEST_SUBSCRIPTION_SEGMENT_SYSTEM_KEY = "test_subscriptions";
export const TEST_SUBSCRIPTION_SEGMENT_NAME = "Оформившие тестовые подписки";
export const TEST_SUBSCRIPTION_SEGMENT_PRESET =
  "Вам понравился наш VPN? Оформите полную подписку — вот промокод: ";

export const WHITELIST_CONNECTED_SEGMENT_ID = "sys_whitelist_connected";
export const WHITELIST_CONNECTED_SEGMENT_SYSTEM_KEY = "whitelist_connected";
export const WHITELIST_CONNECTED_SEGMENT_NAME = "Пользователи с подключенными БС";

export const FORMER_CLIENTS_SEGMENT_ID = "sys_former_clients";
export const FORMER_CLIENTS_SEGMENT_SYSTEM_KEY = "former_clients";
export const FORMER_CLIENTS_SEGMENT_NAME = "Бывшие клиенты";

export const ABANDONED_TEST_PAYMENT_SEGMENT_ID = "sys_abandoned_test_payment";
export const ABANDONED_TEST_PAYMENT_SEGMENT_SYSTEM_KEY = "abandoned_test_payment";
export const ABANDONED_TEST_PAYMENT_SEGMENT_NAME = "Не завершили оплату теста";

export const MULTI_SUBSCRIPTIONS_SEGMENT_ID = "sys_multi_subscriptions";
export const MULTI_SUBSCRIPTIONS_SEGMENT_SYSTEM_KEY = "multi_subscriptions";
export const MULTI_SUBSCRIPTIONS_SEGMENT_NAME = "2 и более подписок";

export const OPENED_NO_PURCHASE_SEGMENT_ID = "sys_opened_no_purchase";
export const OPENED_NO_PURCHASE_SEGMENT_SYSTEM_KEY = "opened_no_purchase";
export const OPENED_NO_PURCHASE_SEGMENT_NAME = "Открыли бота/WebApp, не купили";

export function isTestSubscriptionSystemSegment(segment: Pick<CommunicationSegmentRow, "system_key" | "id">): boolean {
  return (
    segment.system_key === TEST_SUBSCRIPTION_SEGMENT_SYSTEM_KEY ||
    segment.id === TEST_SUBSCRIPTION_SEGMENT_ID
  );
}

export function isWhitelistConnectedSystemSegment(segment: Pick<CommunicationSegmentRow, "system_key" | "id">): boolean {
  return (
    segment.system_key === WHITELIST_CONNECTED_SEGMENT_SYSTEM_KEY ||
    segment.id === WHITELIST_CONNECTED_SEGMENT_ID
  );
}

export function isFormerClientsSystemSegment(segment: Pick<CommunicationSegmentRow, "system_key" | "id">): boolean {
  return (
    segment.system_key === FORMER_CLIENTS_SEGMENT_SYSTEM_KEY ||
    segment.id === FORMER_CLIENTS_SEGMENT_ID
  );
}

export function isAbandonedTestPaymentSystemSegment(
  segment: Pick<CommunicationSegmentRow, "system_key" | "id">,
): boolean {
  return (
    segment.system_key === ABANDONED_TEST_PAYMENT_SEGMENT_SYSTEM_KEY ||
    segment.id === ABANDONED_TEST_PAYMENT_SEGMENT_ID
  );
}

export function isMultiSubscriptionsSystemSegment(
  segment: Pick<CommunicationSegmentRow, "system_key" | "id">,
): boolean {
  return (
    segment.system_key === MULTI_SUBSCRIPTIONS_SEGMENT_SYSTEM_KEY ||
    segment.id === MULTI_SUBSCRIPTIONS_SEGMENT_ID
  );
}

export function isOpenedNoPurchaseSystemSegment(
  segment: Pick<CommunicationSegmentRow, "system_key" | "id">,
): boolean {
  return (
    segment.system_key === OPENED_NO_PURCHASE_SEGMENT_SYSTEM_KEY ||
    segment.id === OPENED_NO_PURCHASE_SEGMENT_ID
  );
}

export function isSystemCommunicationSegment(segment: Pick<CommunicationSegmentRow, "system_key" | "id">): boolean {
  return (
    isTestSubscriptionSystemSegment(segment) ||
    isWhitelistConnectedSystemSegment(segment) ||
    isFormerClientsSystemSegment(segment) ||
    isAbandonedTestPaymentSystemSegment(segment) ||
    isMultiSubscriptionsSystemSegment(segment) ||
    isOpenedNoPurchaseSystemSegment(segment)
  );
}

export function ensureTestSubscriptionSegment(): CommunicationSegmentRow {
  const rows = readStore().communication_segments ?? [];
  const existing = rows.find((s) => isTestSubscriptionSystemSegment(s));
  if (existing) return existing;

  const now = new Date().toISOString();
  const created = normalizeCommunicationSegment({
    id: TEST_SUBSCRIPTION_SEGMENT_ID,
    name: TEST_SUBSCRIPTION_SEGMENT_NAME,
    user_ids: [],
    days_mode: "any",
    gb_mode: "any",
    preset_enabled: true,
    preset_text: TEST_SUBSCRIPTION_SEGMENT_PRESET,
    system_key: TEST_SUBSCRIPTION_SEGMENT_SYSTEM_KEY,
    created_at: now,
    updated_at: now,
  });
  if (!created) throw new Error("segment_invalid");
  mutate((store) => {
    const prev = store.communication_segments ?? [];
    store.communication_segments = [created, ...prev.filter((s) => !isTestSubscriptionSystemSegment(s))];
  });
  return created;
}

export function ensureWhitelistConnectedSegment(): CommunicationSegmentRow {
  const rows = readStore().communication_segments ?? [];
  const existing = rows.find((s) => isWhitelistConnectedSystemSegment(s));
  if (existing) return existing;

  const now = new Date().toISOString();
  const created = normalizeCommunicationSegment({
    id: WHITELIST_CONNECTED_SEGMENT_ID,
    name: WHITELIST_CONNECTED_SEGMENT_NAME,
    user_ids: [],
    days_mode: "any",
    gb_mode: "any",
    preset_enabled: false,
    preset_text: "",
    system_key: WHITELIST_CONNECTED_SEGMENT_SYSTEM_KEY,
    created_at: now,
    updated_at: now,
  });
  if (!created) throw new Error("segment_invalid");
  mutate((store) => {
    const prev = store.communication_segments ?? [];
    store.communication_segments = [created, ...prev.filter((s) => !isWhitelistConnectedSystemSegment(s))];
  });
  return created;
}

export function refreshTestSubscriptionSegment(): CommunicationSegmentRow {
  ensureTestSubscriptionSegment();
  const ids = listTestSubscriptionSegmentUserIds();
  const updated = updateCommunicationSegment(TEST_SUBSCRIPTION_SEGMENT_ID, { user_ids: ids });
  return updated ?? ensureTestSubscriptionSegment();
}

/** Возвращает множество Telegram chat_id, которые заблокировали бота. */
export function getBlockedChatIdsSet(): Set<number> {
  return new Set(
    listTriggerUserMetaEntries()
      .filter((e) => e.meta.bot_blocked)
      .map((e) => e.tg_chat_id),
  );
}

function isUserChatBlocked(u: Pick<UserRow, "tg_id">, blockedChats: Set<number>): boolean {
  const chatId = Math.floor(Number(String(u.tg_id ?? "").trim()));
  return Number.isFinite(chatId) && chatId > 0 && blockedChats.has(chatId);
}

/** Пользователи с флагом БС и активной основной подпиской (кроме заблокировавших бота). */
export function listWhitelistConnectedSegmentUserIds(): number[] {
  const blockedChats = getBlockedChatIdsSet();
  return listUsers()
    .filter(
      (u) =>
        u.whitelist_happ_enabled === 1 &&
        userHasActiveSubscription(u) &&
        !isUserChatBlocked(u, blockedChats),
    )
    .map((u) => u.id);
}

export function refreshWhitelistConnectedSegment(): CommunicationSegmentRow {
  ensureWhitelistConnectedSegment();
  const ids = listWhitelistConnectedSegmentUserIds();
  const updated = updateCommunicationSegment(WHITELIST_CONNECTED_SEGMENT_ID, {
    name: WHITELIST_CONNECTED_SEGMENT_NAME,
    user_ids: ids,
    days_mode: "any",
    gb_mode: "any",
  });
  return updated ?? ensureWhitelistConnectedSegment();
}

export function ensureFormerClientsSegment(): CommunicationSegmentRow {
  const rows = readStore().communication_segments ?? [];
  const existing = rows.find((s) => isFormerClientsSystemSegment(s));
  if (existing) return existing;

  const now = new Date().toISOString();
  const created = normalizeCommunicationSegment({
    id: FORMER_CLIENTS_SEGMENT_ID,
    name: FORMER_CLIENTS_SEGMENT_NAME,
    user_ids: [],
    days_mode: "any",
    gb_mode: "any",
    preset_enabled: false,
    preset_text: "",
    system_key: FORMER_CLIENTS_SEGMENT_SYSTEM_KEY,
    created_at: now,
    updated_at: now,
  });
  if (!created) throw new Error("segment_invalid");
  mutate((store) => {
    const prev = store.communication_segments ?? [];
    store.communication_segments = [created, ...prev.filter((s) => !isFormerClientsSystemSegment(s))];
  });
  return created;
}

/** Клиенты панели без активной подписки + гости из trigger meta (для гостей id = −chatId). */
export function listFormerClientsSegmentUserIds(): number[] {
  return listFormerClientsSegmentTargets().map((t) => {
    if (t.id > 0) return t.id;
    const chatId = Math.floor(Number(String(t.tg_id ?? "").trim()));
    return chatId > 0 ? -chatId : 0;
  }).filter((id) => id !== 0);
}

export function listFormerClientsSegmentTargets(): FormerClientTargetLite[] {
  const byChat = new Map<number, FormerClientTargetLite>();
  const activeChats = new Set<number>();
  const blockedChats = new Set(
    listTriggerUserMetaEntries()
      .filter((e) => e.meta.bot_blocked)
      .map((e) => e.tg_chat_id),
  );

  for (const u of listUsers()) {
    const chatId = Math.floor(Number(String(u.tg_id ?? "").trim()));
    if (!Number.isFinite(chatId) || chatId <= 0) continue;
    if (userHasActiveSubscription(u)) {
      activeChats.add(chatId);
      continue;
    }
    if (blockedChats.has(chatId)) continue;
    const prev = byChat.get(chatId);
    if (prev && prev.id > 0) continue;
    byChat.set(chatId, {
      id: u.id,
      name: u.name,
      tg_id: String(u.tg_id).trim(),
      enable: u.enable === 1,
    });
  }

  for (const { tg_chat_id, meta } of listTriggerUserMetaEntries()) {
    if (activeChats.has(tg_chat_id)) continue;
    if (meta.bot_blocked || blockedChats.has(tg_chat_id)) continue;
    if (byChat.has(tg_chat_id)) continue;
    const un = String(meta.tg_username ?? "").trim().replace(/^@/, "");
    byChat.set(tg_chat_id, {
      id: 0,
      name: un ? `@${un}` : `tg:${tg_chat_id}`,
      tg_id: String(tg_chat_id),
      enable: false,
    });
  }

  return [...byChat.values()].sort((a, b) => a.name.localeCompare(b.name, "ru-RU"));
}

/** Убрать чаты, заблокировавшие бота, из всех сегментов (ручных и системных) и пометить в trigger meta. */
export function excludeBlockedChatsFromSegments(chatIds: number[]): void {
  const seen = new Set<number>();
  for (const raw of chatIds) {
    const chatId = Math.floor(Number(raw));
    if (!Number.isFinite(chatId) || chatId <= 0 || seen.has(chatId)) continue;
    seen.add(chatId);
    markUserBlocked(chatId);
  }
  if (seen.size === 0) return;

  const dropIds = new Set<number>();
  for (const chatId of seen) {
    dropIds.add(-chatId);
  }
  for (const u of listUsers()) {
    const chatId = Math.floor(Number(String(u.tg_id ?? "").trim()));
    if (Number.isFinite(chatId) && chatId > 0 && seen.has(chatId)) {
      dropIds.add(u.id);
    }
  }

  for (const seg of listCommunicationSegments()) {
    if (isSystemCommunicationSegment(seg)) continue;
    if (!Array.isArray(seg.user_ids) || seg.user_ids.length === 0) continue;
    const nextIds = seg.user_ids.filter((id) => !dropIds.has(id));
    if (nextIds.length !== seg.user_ids.length) {
      updateCommunicationSegment(seg.id, { user_ids: nextIds });
    }
  }

  const allSegments = listCommunicationSegments();
  if (allSegments.some((s) => isFormerClientsSystemSegment(s))) refreshFormerClientsSegment();
  if (allSegments.some((s) => isAbandonedTestPaymentSystemSegment(s))) refreshAbandonedTestPaymentSegment();
  if (allSegments.some((s) => isTestSubscriptionSystemSegment(s))) refreshTestSubscriptionSegment();
  if (allSegments.some((s) => isWhitelistConnectedSystemSegment(s))) refreshWhitelistConnectedSegment();
  if (allSegments.some((s) => isMultiSubscriptionsSystemSegment(s))) refreshMultiSubscriptionsSegment();
  if (allSegments.some((s) => isOpenedNoPurchaseSystemSegment(s))) refreshOpenedNoPurchaseSegment();
}

export function refreshFormerClientsSegment(): CommunicationSegmentRow {
  ensureFormerClientsSegment();
  const ids = listFormerClientsSegmentUserIds();
  const updated = updateCommunicationSegment(FORMER_CLIENTS_SEGMENT_ID, {
    name: FORMER_CLIENTS_SEGMENT_NAME,
    user_ids: ids,
    days_mode: "any",
    gb_mode: "any",
    preset_enabled: false,
    preset_text: "",
  });
  return updated ?? ensureFormerClientsSegment();
}

export function ensureAbandonedTestPaymentSegment(): CommunicationSegmentRow {
  const rows = readStore().communication_segments ?? [];
  const existing = rows.find((s) => isAbandonedTestPaymentSystemSegment(s));
  if (existing) return existing;

  const now = new Date().toISOString();
  const created = normalizeCommunicationSegment({
    id: ABANDONED_TEST_PAYMENT_SEGMENT_ID,
    name: ABANDONED_TEST_PAYMENT_SEGMENT_NAME,
    user_ids: [],
    days_mode: "any",
    gb_mode: "any",
    preset_enabled: false,
    preset_text: "",
    system_key: ABANDONED_TEST_PAYMENT_SEGMENT_SYSTEM_KEY,
    created_at: now,
    updated_at: now,
  });
  if (!created) throw new Error("segment_invalid");
  mutate((store) => {
    const prev = store.communication_segments ?? [];
    store.communication_segments = [created, ...prev.filter((s) => !isAbandonedTestPaymentSystemSegment(s))];
  });
  return created;
}

/**
 * Цели сегмента «Не завершили оплату теста»:
 * начали оплату теста (kind=test), но не дошли до подтверждения —
 * зависли на awaiting_proof или отменили сессию (cancelled).
 * Гости без UserRow → id = 0 / в user_ids сегмента −chatId.
 */
export function listAbandonedTestPaymentSegmentTargets(): FormerClientTargetLite[] {
  const abandonedChats = new Set<number>();
  const confirmedTestChats = new Set<number>();
  const displayByChat = new Map<number, { username?: string; firstName?: string }>();

  for (const s of listPaymentSessionLogs({ limit: 5000 })) {
    if (s.kind !== "test") continue;
    const chatId = Math.floor(Number(s.tg_chat_id) || 0);
    if (!(chatId > 0)) continue;
    const un = String(s.tg_username ?? "").trim().replace(/^@/, "");
    const fn = String(s.tg_first_name ?? "").trim();
    if (un || fn) {
      const prev = displayByChat.get(chatId) ?? {};
      displayByChat.set(chatId, {
        username: un || prev.username,
        firstName: fn || prev.firstName,
      });
    }
    if (s.status === "confirmed") {
      confirmedTestChats.add(chatId);
      continue;
    }
    if (s.status === "awaiting_proof" || s.status === "cancelled") {
      abandonedChats.add(chatId);
    }
  }

  for (const s of listPaymentSessions()) {
    if (s.kind !== "test") continue;
    const chatId = Math.floor(Number(s.tg_chat_id) || 0);
    if (!(chatId > 0)) continue;
    const un = String(s.tg_username ?? "").trim().replace(/^@/, "");
    const fn = String(s.tg_first_name ?? "").trim();
    if (un || fn) {
      const prev = displayByChat.get(chatId) ?? {};
      displayByChat.set(chatId, {
        username: un || prev.username,
        firstName: fn || prev.firstName,
      });
    }
    if (s.status === "awaiting_proof") abandonedChats.add(chatId);
  }

  const usedTg = new Set(readStore().test_subscription_used_tg_ids ?? []);
  const blockedChats = getBlockedChatIdsSet();
  const byChat = new Map<number, FormerClientTargetLite>();

  for (const u of listUsers()) {
    const chatId = Math.floor(Number(String(u.tg_id ?? "").trim()));
    if (!Number.isFinite(chatId) || chatId <= 0) continue;
    if (blockedChats.has(chatId)) continue;
    if (!abandonedChats.has(chatId)) continue;
    if (confirmedTestChats.has(chatId)) continue;
    if (usedTg.has(chatId)) continue;
    if (u.is_test_subscription === 1) continue;
    const prev = byChat.get(chatId);
    if (prev && prev.id > 0) continue;
    byChat.set(chatId, {
      id: u.id,
      name: u.name,
      tg_id: String(u.tg_id).trim(),
      enable: u.enable === 1,
    });
  }

  for (const chatId of abandonedChats) {
    if (blockedChats.has(chatId)) continue;
    if (confirmedTestChats.has(chatId)) continue;
    if (usedTg.has(chatId)) continue;
    if (byChat.has(chatId)) continue;
    const disp = displayByChat.get(chatId);
    const name = disp?.username ? `@${disp.username}` : disp?.firstName ? disp.firstName : `tg:${chatId}`;
    byChat.set(chatId, {
      id: 0,
      name,
      tg_id: String(chatId),
      enable: false,
    });
  }

  return [...byChat.values()].sort((a, b) => a.name.localeCompare(b.name, "ru-RU"));
}

export function listAbandonedTestPaymentSegmentUserIds(): number[] {
  return listAbandonedTestPaymentSegmentTargets()
    .map((t) => {
      if (t.id > 0) return t.id;
      const chatId = Math.floor(Number(String(t.tg_id ?? "").trim()));
      return chatId > 0 ? -chatId : 0;
    })
    .filter((id) => id !== 0);
}

export function refreshAbandonedTestPaymentSegment(): CommunicationSegmentRow {
  ensureAbandonedTestPaymentSegment();
  const ids = listAbandonedTestPaymentSegmentUserIds();
  const updated = updateCommunicationSegment(ABANDONED_TEST_PAYMENT_SEGMENT_ID, {
    name: ABANDONED_TEST_PAYMENT_SEGMENT_NAME,
    user_ids: ids,
    days_mode: "any",
    gb_mode: "any",
    preset_enabled: false,
    preset_text: "",
  });
  return updated ?? ensureAbandonedTestPaymentSegment();
}

export function ensureOpenedNoPurchaseSegment(): CommunicationSegmentRow {
  const rows = readStore().communication_segments ?? [];
  const existing = rows.find((s) => isOpenedNoPurchaseSystemSegment(s));
  if (existing) return existing;

  const now = new Date().toISOString();
  const created = normalizeCommunicationSegment({
    id: OPENED_NO_PURCHASE_SEGMENT_ID,
    name: OPENED_NO_PURCHASE_SEGMENT_NAME,
    user_ids: [],
    days_mode: "any",
    gb_mode: "any",
    preset_enabled: false,
    preset_text: "",
    system_key: OPENED_NO_PURCHASE_SEGMENT_SYSTEM_KEY,
    created_at: now,
    updated_at: now,
  });
  if (!created) throw new Error("segment_invalid");
  mutate((store) => {
    const prev = store.communication_segments ?? [];
    store.communication_segments = [created, ...prev.filter((s) => !isOpenedNoPurchaseSystemSegment(s))];
  });
  return created;
}

/**
 * Пользователи, которые открыли бота или WebApp, покликали и ничего не купили:
 * есть запись в statistics_store.visitors (bot_opens > 0 или webapp_opens > 0),
 * нет подписки/UserRow и нет подтверждённых оплат (status === "confirmed").
 */
export function listOpenedNoPurchaseSegmentTargets(): FormerClientTargetLite[] {
  const blockedChats = getBlockedChatIdsSet();
  const userChatIds = new Set<number>();
  for (const u of listUsers()) {
    const chatId = Math.floor(Number(String(u.tg_id ?? "").trim()));
    if (Number.isFinite(chatId) && chatId > 0) {
      userChatIds.add(chatId);
    }
  }
  const confirmedPaymentChats = new Set<number>();
  for (const s of listPaymentSessionLogs({ limit: 5000 })) {
    if (s.status !== "confirmed") continue;
    const chatId = Math.floor(Number(s.tg_chat_id) || 0);
    if (chatId > 0) confirmedPaymentChats.add(chatId);
  }

  const byChat = new Map<number, FormerClientTargetLite>();
  const visitors = Object.values(readStatisticsStore().visitors ?? {});
  for (const v of visitors) {
    const chatId = Math.floor(Number(v.tg_id) || 0);
    if (!(chatId > 0)) continue;
    if ((v.bot_opens ?? 0) <= 0 && (v.webapp_opens ?? 0) <= 0) continue;
    if (blockedChats.has(chatId)) continue;
    if (userChatIds.has(chatId)) continue;
    if (confirmedPaymentChats.has(chatId)) continue;
    if (byChat.has(chatId)) continue;
    const username = String(v.username ?? "").trim().replace(/^@/, "");
    const fullName = [String(v.first_name ?? "").trim(), String(v.last_name ?? "").trim()]
      .filter(Boolean)
      .join(" ")
      .trim();
    const name = username ? `@${username}` : fullName || `tg:${chatId}`;
    byChat.set(chatId, {
      id: 0,
      name,
      tg_id: String(chatId),
      enable: false,
    });
  }

  return [...byChat.values()].sort((a, b) => a.name.localeCompare(b.name, "ru-RU"));
}

export function listOpenedNoPurchaseSegmentUserIds(): number[] {
  return listOpenedNoPurchaseSegmentTargets()
    .map((t) => {
      const chatId = Math.floor(Number(String(t.tg_id ?? "").trim()));
      return chatId > 0 ? -chatId : 0;
    })
    .filter((id) => id !== 0);
}

export function refreshOpenedNoPurchaseSegment(): CommunicationSegmentRow {
  ensureOpenedNoPurchaseSegment();
  const ids = listOpenedNoPurchaseSegmentUserIds();
  const updated = updateCommunicationSegment(OPENED_NO_PURCHASE_SEGMENT_ID, {
    name: OPENED_NO_PURCHASE_SEGMENT_NAME,
    user_ids: ids,
    days_mode: "any",
    gb_mode: "any",
    preset_enabled: false,
    preset_text: "",
  });
  return updated ?? ensureOpenedNoPurchaseSegment();
}

export function ensureMultiSubscriptionsSegment(): CommunicationSegmentRow {
  const rows = readStore().communication_segments ?? [];
  const existing = rows.find((s) => isMultiSubscriptionsSystemSegment(s));
  if (existing) return existing;

  const now = new Date().toISOString();
  const created = normalizeCommunicationSegment({
    id: MULTI_SUBSCRIPTIONS_SEGMENT_ID,
    name: MULTI_SUBSCRIPTIONS_SEGMENT_NAME,
    user_ids: [],
    days_mode: "any",
    gb_mode: "any",
    preset_enabled: false,
    preset_text: "",
    system_key: MULTI_SUBSCRIPTIONS_SEGMENT_SYSTEM_KEY,
    created_at: now,
    updated_at: now,
  });
  if (!created) throw new Error("segment_invalid");
  mutate((store) => {
    const prev = store.communication_segments ?? [];
    store.communication_segments = [created, ...prev.filter((s) => !isMultiSubscriptionsSystemSegment(s))];
  });
  return created;
}

/**
 * Пользователи, у которых 2 и более подписок (привязанных к одному Telegram ID > 0).
 * Возвращает по одному основному user_id на каждого такого Telegram-пользователя.
 */
export function listMultiSubscriptionsSegmentUserIds(): number[] {
  const blockedChats = getBlockedChatIdsSet();
  const byChat = new Map<number, UserRow[]>();
  for (const u of listUsers()) {
    const chatId = Math.floor(Number(String(u.tg_id ?? "").trim()));
    if (!Number.isFinite(chatId) || chatId <= 0 || blockedChats.has(chatId)) continue;
    const arr = byChat.get(chatId) ?? [];
    arr.push(u);
    byChat.set(chatId, arr);
  }
  const ids: number[] = [];
  for (const [, subs] of byChat) {
    if (subs.length < 2) continue;
    const sorted = [...subs].sort((a, b) => {
      if ((b.enable === 1 ? 1 : 0) !== (a.enable === 1 ? 1 : 0)) {
        return (b.enable === 1 ? 1 : 0) - (a.enable === 1 ? 1 : 0);
      }
      return a.id - b.id;
    });
    if (sorted[0]) ids.push(sorted[0].id);
  }
  return ids;
}

export function refreshMultiSubscriptionsSegment(): CommunicationSegmentRow {
  const existing = ensureMultiSubscriptionsSegment();
  const ids = listMultiSubscriptionsSegmentUserIds();
  const updated = updateCommunicationSegment(existing.id, {
    name: MULTI_SUBSCRIPTIONS_SEGMENT_NAME,
    user_ids: ids,
    days_mode: "any",
    gb_mode: "any",
  });
  return updated ?? ensureMultiSubscriptionsSegment();
}

/** Активные тестовые подписчики: тест оформлен и полный тариф после не покупали. */
export function listTestSubscriptionSegmentUserIds(): number[] {
  const usedTg = new Set(readStore().test_subscription_used_tg_ids ?? []);
  const blockedChats = getBlockedChatIdsSet();
  const regularSubUserIds = new Set(
    listShopActivity()
      .filter((a) => a.kind === "subscription")
      .map((a) => a.user_id),
  );
  return listUsers()
    .filter((u) => {
      if (isUserChatBlocked(u, blockedChats)) return false;
      if (u.is_test_subscription === 1) return true;
      const tg = Math.floor(Number(String(u.tg_id ?? "").trim()));
      if (!Number.isFinite(tg) || tg <= 0 || !usedTg.has(tg)) return false;
      if (regularSubUserIds.has(u.id)) return false;
      const comment = String(u.comment ?? "").toLowerCase();
      if (comment.includes("тестов")) return true;
      return listShopActivity().some((a) => a.user_id === u.id && a.kind === "test");
    })
    .map((u) => u.id);
}

export function addUserToTestSubscriptionSegment(userId: number): void {
  const id = Math.floor(userId);
  if (!Number.isFinite(id) || id <= 0) return;
  ensureTestSubscriptionSegment();
  mutate((store) => {
    const rows = store.communication_segments ?? [];
    const idx = rows.findIndex((s) => isTestSubscriptionSystemSegment(s));
    if (idx === -1) return;
    const cur = rows[idx]!;
    const prevIds = Array.isArray(cur.user_ids) ? cur.user_ids : [];
    if (prevIds.includes(id)) return;
    rows[idx] = {
      ...cur,
      user_ids: [...prevIds, id],
      updated_at: new Date().toISOString(),
    };
    store.communication_segments = rows;
  });
}

export function clearTestSubscriptionFlags(userIds: number[]): void {
  const ids = [...new Set(userIds.map((x) => Math.floor(x)).filter((n) => Number.isFinite(n) && n > 0))];
  if (ids.length === 0) return;
  mutate((store) => {
    for (let i = 0; i < store.users.length; i++) {
      const u = store.users[i]!;
      if (!ids.includes(u.id)) continue;
      if (u.is_test_subscription !== 1) continue;
      store.users[i] = normalizeUser({
        ...u,
        is_test_subscription: 0,
        updated_at: new Date().toISOString(),
      });
    }
  });
  refreshTestSubscriptionSegment();
}

const COMMUNICATION_LOG_MAX = 2000;

function isPanelBroadcastLogRow(r: CommunicationMessageLogRow): boolean {
  if (r.mode === "global" || r.mode === "single" || r.mode === "selected" || r.mode === "segment") return true;
  return r.source_label.startsWith("Рассылка:");
}

export function listCommunicationMessageLog(
  limit = 200,
  opts?: { fromYmd?: string; toYmd?: string; manualOnly?: boolean },
): CommunicationMessageLogRow[] {
  const cap = Math.max(1, Math.min(5000, Math.floor(limit) || 200));
  const tz = projectTimezone();
  const fromYmd = String(opts?.fromYmd ?? "").trim();
  const toYmd = String(opts?.toYmd ?? "").trim();
  let rows = readCommunicationLogFile();
  if (opts?.manualOnly) {
    // Только рассылки из панели (всем / выбранным / сегменту), не карточка клиента и не авто.
    rows = rows.filter((r) => !r.automatic && isPanelBroadcastLogRow(r));
  }
  if (fromYmd || toYmd) {
    rows = rows.filter((r) => {
      const ts = Date.parse(r.sent_at);
      if (!Number.isFinite(ts)) return false;
      const ymd = localYmdInTz(ts, tz);
      if (fromYmd && ymd < fromYmd) return false;
      if (toYmd && ymd > toYmd) return false;
      return true;
    });
  }
  return [...rows]
    .sort((a, b) => {
      const ta = Date.parse(a.sent_at);
      const tb = Date.parse(b.sent_at);
      return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
    })
    .slice(0, cap);
}

/** Все уведомления «Панель: продление подписки» (для бэкфилла выручки). */
export function listPanelSubscriptionRenewalMessages(): CommunicationMessageLogRow[] {
  return readCommunicationLogFile().filter((r) => r.source_label === "Панель: продление подписки");
}

export function getCommunicationMessageLogById(id: string): CommunicationMessageLogRow | undefined {
  const key = String(id ?? "").trim();
  if (!key) return undefined;
  return readCommunicationLogFile().find((r) => r.id === key);
}

export function deleteCommunicationMessageLog(id: string): CommunicationMessageLogRow | null {
  const key = String(id ?? "").trim();
  if (!key) return null;
  const prev = readCommunicationLogFile();
  const idx = prev.findIndex((r) => r.id === key);
  if (idx === -1) return null;
  const removed = prev[idx]!;
  writeCommunicationLogFile(prev.filter((r) => r.id !== key));
  return removed;
}

export function appendCommunicationMessageLog(
  input: Omit<CommunicationMessageLogRow, "id" | "sent_at"> & { id?: string },
): CommunicationMessageLogRow {
  const now = new Date().toISOString();
  const presetId = String(input.id ?? "").trim();
  const row = normalizeCommunicationMessageLog({
    ...input,
    id: presetId || randomBytes(8).toString("hex"),
    sent_at: now,
  });
  if (!row) throw new Error("communication_log_invalid");
  const prev = readCommunicationLogFile();
  const next = [row, ...prev];
  writeCommunicationLogFile(
    next.length > COMMUNICATION_LOG_MAX ? next.slice(0, COMMUNICATION_LOG_MAX) : next,
  );
  return row;
}

