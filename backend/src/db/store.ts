import { resolveDataPath } from "../runtimePaths.js";
import {
  normalizeVpnServerOrder,
} from "../panelSettingsTypes.js";
import { vlessIdsFromEntryOrder, parseVpnEntryKey } from "../vpnDisplayOrder.js";
import { getPanelSettings } from "../panelSettings.js";
import {
  normalizeSubscriptionSettings,
  subscriptionSettingsFromLegacyServer,
  type ServerSubscriptionSettings,
} from "../serverSubscriptionSettings.js";
import { pruneStoreBeforeWrite } from "./storeMaintenance.js";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { normalizeExtraVlessLinks } from "../extraVless.js";
import {
  defaultRealitySni,
  normalizeFlow,
} from "../realityKeygen.js";
import {
  normalizeDeviceSlots,
} from "../userDeviceSlots.js";
import { readDocumentText, storageMode, writeDocumentText } from "../documentStorage.js";
import { SplitStore } from "../splitStore.js";


export * from "./types.js";
import type {
  CommunicationMessageLogRow, CommunicationSegmentRow, FileStore,
  PaymentSessionRow,
  PdfReceiptUsageRow, PromoCodeRow, PromoCodeUsageRow, ReferralAdminGiftRow, ReferralInviteRow,
  ReferralRewardRow, ReferralSettingsChangeRow,
  RouletteGbPiggyRow, RoulettePurchaseDiscountRow,
  ServerRow, ShopActivityRow,
  SupportAppealRow, SupportAppealsConfig,
  UserOnlineServer, UserRow,
  SupportAppealStatus,
  CommunicationMessageRecipient, OvpnClientRow, WgPeerRow,
} from "./types.js";
import { normalizePromoCode, normalizePromoCodeUsage } from "../stores/promoStore.js";
import { normalizeRouletteUiMode } from "../stores/gameStore.js";
import { normalizeOvpnClient, normalizeServerRouterFields, normalizeWgPeer } from "./routers.js";

export const dataPath = resolveDataPath();

/** Кэш data.json: иначе каждый listUsers/listServers парсит весь файл заново. */
let storeCache: { mtimeMs: number; store: FileStore } | null = null;

export function communicationLogPath(): string {
  return path.join(path.dirname(dataPath), "communication_message_log.json");
}

import {
  defaultPdfAutoCheck, defaultReferralProgram, defaultShopPaymentMethods,
  defaultShopStars,
  defaultSubscriptionShop,
  defaultSupportAppealsConfig,
  isValidPaymentPhone,
  normalizePaymentPhone,
  normalizePaymentSession,
  normalizePdfAutoCheck, normalizePdfReceiptUsage, normalizeReferralProgram,
  normalizeShopActivity,
  normalizeShopPaymentMethods,
  normalizeShopStars,
  normalizeSubscriptionShop,
  REFERRAL_FIELD_LABELS,
  referralFieldDisplay,
} from "./shopNormalizers.js";
import {
  defaultRouletteTicketShop,
  normalizeGameTicketsPerPurchase,
  normalizeGameTicketTransaction,
  normalizeGameTicketTransactions,
  normalizeGameTicketTransactionSource,
  normalizeRouletteGbPiggy,
  normalizeRoulettePrize,
  normalizeRoulettePrizes,
  normalizeRoulettePurchaseDiscount,
  normalizeRouletteSpin,
  normalizeRouletteSpins,
  normalizeRouletteTicketShop,
  normalizeWebAppActiveGame,
} from "./rouletteNormalizers.js";

export {
  defaultPdfAutoCheck, defaultReferralProgram, defaultShopPaymentMethods,
  defaultShopStars,
  defaultSubscriptionShop,
  defaultSupportAppealsConfig,
  isValidPaymentPhone,
  normalizePaymentPhone,
  normalizePaymentSession,
  normalizePdfAutoCheck, normalizePdfReceiptUsage, normalizeReferralProgram,
  normalizeShopActivity,
  normalizeShopPaymentMethods,
  normalizeShopStars,
  normalizeSubscriptionShop,
  REFERRAL_FIELD_LABELS,
  referralFieldDisplay,
  defaultRouletteTicketShop,
  normalizeGameTicketsPerPurchase,
  normalizeGameTicketTransaction,
  normalizeGameTicketTransactions,
  normalizeGameTicketTransactionSource,
  normalizeRouletteGbPiggy,
  normalizeRoulettePrize,
  normalizeRoulettePrizes,
  normalizeRoulettePurchaseDiscount,
  normalizeRouletteSpin,
  normalizeRouletteSpins,
  normalizeRouletteTicketShop,
  normalizeWebAppActiveGame,
};

export function emptyStore(): FileStore {
  return {
    subscription_token: null,
    next_server_id: 1,
    next_user_id: 1,
    servers: [],
    users: [],
    payment_sessions: [],
    shop_activity_log: [],
    subscription_shop: defaultSubscriptionShop(),
    referral_program: defaultReferralProgram(),
    referral_invites: [],
    referral_rewards: [],
    referral_admin_gifts: [],
    referral_settings_history: [],
    promo_codes: [],
    promo_code_usages: [],
    communication_segments: [],
    webapp_active_game: "none",
    game_tickets_per_purchase: 1,
    roulette_ui_mode: "wheel",
    roulette_prizes: [],
    roulette_spins: [],
    game_ticket_transactions: [],
    roulette_ticket_shop: defaultRouletteTicketShop(),
    roulette_purchase_discounts: [],
    roulette_gb_piggy: [],
    next_roulette_spin_id: 1,
    support_appeals_config: defaultSupportAppealsConfig(),
    support_appeals: [],
    test_subscription_used_tg_ids: [],
    pdf_receipt_usages: [],
    wg_peers: [],
    ovpn_clients: [],
  };
}

export function defaultCommunicationSegments(): CommunicationSegmentRow[] {
  const now = new Date().toISOString();
  return [
    {
      id: randomBytes(8).toString("hex"),
      name: "Подписка заканчивается через 3 дня",
      user_ids: [],
      days_mode: "range",
      days_from: 0,
      days_to: 3,
      gb_mode: "any",
      preset_enabled: false,
      preset_text: "",
      created_at: now,
      updated_at: now,
    },
    {
      id: randomBytes(8).toString("hex"),
      name: "Осталось 10 ГБ и меньше",
      user_ids: [],
      days_mode: "any",
      gb_mode: "range",
      gb_from: 0,
      gb_to: 10,
      preset_enabled: false,
      preset_text: "",
      created_at: now,
      updated_at: now,
    },
  ];
}

export function normalizeCommunicationSegment(raw: unknown): CommunicationSegmentRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? "").trim();
  const name = String(o.name ?? "").trim();
  if (!id || !name) return null;
  const user_ids = Array.isArray(o.user_ids)
    ? [
        ...new Set(
          o.user_ids
            .map((x) => Math.floor(Number(x)))
            // >0 — id клиента; <0 — chatId гостя (сегмент «Бывшие клиенты»)
            .filter((n) => Number.isFinite(n) && n !== 0),
        ),
      ]
    : [];
  const days_mode_raw = String(o.days_mode ?? "any").trim().toLowerCase();
  const gb_mode_raw = String(o.gb_mode ?? "any").trim().toLowerCase();
  const days_mode = days_mode_raw === "exact" || days_mode_raw === "range" ? (days_mode_raw as "exact" | "range") : "any";
  const gb_mode = gb_mode_raw === "exact" || gb_mode_raw === "range" ? (gb_mode_raw as "exact" | "range") : "any";
  const days_exact = Math.max(0, Math.floor(Number(o.days_exact) || 0));
  const days_from = Math.max(0, Math.floor(Number(o.days_from) || 0));
  const days_to = Math.max(0, Math.floor(Number(o.days_to) || 0));
  const gb_exact = Math.max(0, Math.floor(Number(o.gb_exact) || 0));
  const gb_from = Math.max(0, Math.floor(Number(o.gb_from) || 0));
  const gb_to = Math.max(0, Math.floor(Number(o.gb_to) || 0));
  const preset_enabled = o.preset_enabled === true || o.preset_enabled === 1 || o.preset_enabled === "1";
  const preset_text = String(o.preset_text ?? "").trim();
  const system_key = String(o.system_key ?? "").trim() || undefined;
  return {
    id,
    name: name.slice(0, 120),
    user_ids,
    days_mode,
    ...(days_mode === "exact" ? { days_exact } : {}),
    ...(days_mode === "range" ? { days_from: Math.min(days_from, days_to), days_to: Math.max(days_from, days_to) } : {}),
    gb_mode,
    ...(gb_mode === "exact" ? { gb_exact } : {}),
    ...(gb_mode === "range" ? { gb_from: Math.min(gb_from, gb_to), gb_to: Math.max(gb_from, gb_to) } : {}),
    preset_enabled,
    preset_text: preset_enabled ? preset_text.slice(0, 4000) : "",
    ...(system_key ? { system_key } : {}),
    created_at: String(o.created_at ?? new Date().toISOString()),
    updated_at: String(o.updated_at ?? o.created_at ?? new Date().toISOString()),
  };
}

export function normalizeCommunicationMessageLog(raw: unknown): CommunicationMessageLogRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? "").trim();
  const source_label = String(o.source_label ?? "").trim();
  const text = String(o.text ?? "").trim();
  if (!id || !source_label || !text) return null;
  const recipientsRaw = Array.isArray(o.recipients) ? o.recipients : [];
  const recipients: CommunicationMessageRecipient[] = [];
  for (const r of recipientsRaw) {
    if (!r || typeof r !== "object") continue;
    const row = r as Record<string, unknown>;
    const user_id = Math.floor(Number(row.user_id) || 0);
    const user_name = String(row.user_name ?? "").trim();
    if (!user_name) continue;
    recipients.push({ user_id, user_name: user_name.slice(0, 200) });
  }
  const modeRaw = String(o.mode ?? "").trim();
  const mode =
    modeRaw === "global" || modeRaw === "single" || modeRaw === "selected" || modeRaw === "segment"
      ? modeRaw
      : undefined;
  const body_text = String(o.body_text ?? "").trim();
  const title = String(o.title ?? "").trim();
  const mark_text = String(o.mark_text ?? "").trim();
  const buttonsRaw = Array.isArray(o.buttons) ? o.buttons : [];
  const buttons = [
    ...new Set(
      buttonsRaw
        .map((x) => String(x ?? "").trim())
        .filter(
          (x) =>
            x === "pay" ||
            x === "ref" ||
            x === "sub" ||
            x === "buygb" ||
            x === "webapp" ||
            x === "whitelist" ||
            x === "problem",
        ),
    ),
  ];
  const userIdsRaw = Array.isArray(o.user_ids) ? o.user_ids : [];
  const user_ids = [
    ...new Set(userIdsRaw.map((x) => Math.floor(Number(x))).filter((n) => Number.isFinite(n) && n > 0)),
  ];
  const photo_path = String(o.photo_path ?? "").replace(/\\/g, "/").trim();
  const photo_mime = String(o.photo_mime ?? "").trim();
  const photo_name = String(o.photo_name ?? "").trim();
  return {
    id,
    sent_at: String(o.sent_at ?? new Date().toISOString()),
    automatic: o.automatic === true || o.automatic === 1 || o.automatic === "1",
    source_label: source_label.slice(0, 160),
    ...(mode ? { mode } : {}),
    ...(o.segment_id != null && String(o.segment_id).trim()
      ? { segment_id: String(o.segment_id).trim().slice(0, 64) }
      : {}),
    ...(o.segment_name != null && String(o.segment_name).trim()
      ? { segment_name: String(o.segment_name).trim().slice(0, 120) }
      : {}),
    text: text.slice(0, 8000),
    ...(body_text ? { body_text: body_text.slice(0, 16000) } : {}),
    ...(title ? { title: title.slice(0, 200) } : {}),
    ...(o.mark_enabled !== undefined
      ? { mark_enabled: o.mark_enabled === true || o.mark_enabled === 1 || o.mark_enabled === "1" }
      : {}),
    ...(mark_text ? { mark_text: mark_text.slice(0, 200) } : {}),
    ...(buttons.length ? { buttons } : {}),
    ...(user_ids.length ? { user_ids } : {}),
    has_photo: o.has_photo === true || o.has_photo === 1 || o.has_photo === "1" || Boolean(photo_path),
    ...(photo_path && !photo_path.includes("..") ? { photo_path: photo_path.slice(0, 260) } : {}),
    ...(photo_mime ? { photo_mime: photo_mime.slice(0, 80) } : {}),
    ...(photo_name ? { photo_name: photo_name.slice(0, 160) } : {}),
    recipients,
    sent: Math.max(0, Math.floor(Number(o.sent) || 0)),
    attempted: Math.max(0, Math.floor(Number(o.attempted) || 0)),
    failed: Math.max(0, Math.floor(Number(o.failed) || 0)),
  };
}

function normalizeCountryCode(raw: unknown): string {
  const t = String(raw ?? "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "");
  return t.length === 2 ? t : "";
}

export function normalizeServer(s: ServerRow): ServerRow {
  const host = (s.host ?? "").trim() || "0.0.0.0";
  const name = (s.name ?? "").trim() || host;
  return {
    ...s,
    host,
    name,
    country_code: normalizeCountryCode(s.country_code),
    ssh_host_key_sha256: String(s.ssh_host_key_sha256 ?? "")
      .trim()
      .toLowerCase()
      .replace(/:/g, ""),
    xray_config_path: s.xray_config_path ?? null,
    sub_port: Number(s.sub_port) > 0 ? Number(s.sub_port) : Number(s.vless_port) || 0,
    sub_network: String(s.sub_network ?? "").trim(),
    sub_security: String(s.sub_security ?? "").trim().toLowerCase(),
    sub_type: String(s.sub_type ?? "").trim(),
    sub_host: String(s.sub_host ?? "").trim(),
    sub_path: String(s.sub_path ?? "").trim(),
    sub_sni: String(s.sub_sni ?? "").trim(),
    sub_fp: String(s.sub_fp ?? "").trim(),
    sub_alpn: String(s.sub_alpn ?? "").trim(),
    sub_allow_insecure: s.sub_allow_insecure === 1 ? 1 : 0,
    sub_reality_pbk: String(s.sub_reality_pbk ?? "").trim(),
    sub_reality_sid: String(s.sub_reality_sid ?? "").trim(),
    sub_reality_spx: String(s.sub_reality_spx ?? "").trim() || "/",
    subscription_settings: normalizeSubscriptionSettings(
      s.subscription_settings ?? subscriptionSettingsFromLegacyServer(s as ServerRow),
      s as ServerRow,
    ),
    subscription_settings_custom: s.subscription_settings_custom === 1 ? 1 : 0,
    vless_deployed: s.vless_deployed === 1 ? 1 : 0,
    vless_in_subscriptions:
      s.vless_in_subscriptions === 1 ? 1 : s.vless_in_subscriptions === 0 ? 0 : s.vless_deployed === 1 ? 1 : 0,
    exclude_from_new_subscriptions: s.exclude_from_new_subscriptions === 1 ? 1 : 0,
    cascade_via_bridge: s.cascade_via_bridge === 1 ? 1 : 0,
    hysteria2_deployed: s.hysteria2_deployed === 1 ? 1 : 0,
    hysteria2_in_subscriptions: s.hysteria2_in_subscriptions === 1 ? 1 : 0,
    hysteria2_port: (() => {
      const n = Math.floor(Number(s.hysteria2_port) || 0);
      return n >= 1 && n <= 65535 ? n : 36712;
    })(),
    hysteria2_sni: String(s.hysteria2_sni ?? "").trim() || "www.cloudflare.com",
    hysteria2_stats_secret: String(s.hysteria2_stats_secret ?? "").trim(),
    hysteria2_config_path: s.hysteria2_config_path ?? null,
    hysteria2_cert_sha256: String(s.hysteria2_cert_sha256 ?? "")
      .trim()
      .replace(/:/g, "")
      .toLowerCase(),
    hysteria2_obfs_enabled: s.hysteria2_obfs_enabled === 1 ? 1 : 0,
    hysteria2_obfs_password: String(s.hysteria2_obfs_password ?? "").trim(),
    hysteria2_up_mbps: (() => {
      const n = Math.floor(Number(s.hysteria2_up_mbps) || 0);
      return n > 0 && n <= 100000 ? n : 0;
    })(),
    hysteria2_down_mbps: (() => {
      const n = Math.floor(Number(s.hysteria2_down_mbps) || 0);
      return n > 0 && n <= 100000 ? n : 0;
    })(),
    hysteria2_masquerade_url: String(s.hysteria2_masquerade_url ?? "").trim(),
    hysteria2_port_range: String(s.hysteria2_port_range ?? "").trim(),
    experimental_only: s.experimental_only === 1 ? 1 : 0,
    ...normalizeServerRouterFields(s),
  };
}

export function getServerSubscriptionSettings(server: ServerRow): ServerSubscriptionSettings {
  return normalizeSubscriptionSettings(
    server.subscription_settings ?? subscriptionSettingsFromLegacyServer(server),
    server,
  );
}

const BYTES_PER_GB = 1073741824;
/** Значения ниже ~1e10 считаем Unix seconds (x-ui и старые импорты), иначе — миллисекунды. */
const MAX_UNIX_SECONDS_AS_MS_THRESHOLD = 10_000_000_000;

/**
 * Окончание в 12:00:00 UTC на календарный UTC-день из `ms`.
 * Имя историческое (Local); snap стабилен на любом TZ процесса сервера.
 */
export function snapExpiryTimeToNoonLocal(ms: number): number {
  if (!Number.isFinite(ms) || ms <= 0) return 0;
  const d = new Date(ms);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12, 0, 0, 0);
}

/**
 * Продление срока на `days` суток (бонусы: промо, рулетка, подарки).
 * Безлимит (`current <= 0`) не трогаем — остаётся 0.
 */
export function extendExpiryMs(current: number, days: number, nowMs = Date.now()): number {
  const cur = Number(current) || 0;
  const d = Math.max(0, Math.floor(Number(days) || 0));
  if (d <= 0) return cur > 0 ? snapExpiryTimeToNoonLocal(cur) : 0;
  if (cur <= 0) return 0;
  return snapExpiryTimeToNoonLocal(Math.max(nowMs, cur) + d * 86_400_000);
}

/**
 * Платная оплата/продление: клиент платит за N дней.
 * Если `current <= 0` (срок не задан / «без срока»), считаем от `now` — иначе вечная подписка за цену периода.
 * Возвращает `{ expiry, startedFromUnset }` для лога/алерта админу.
 */
export function paidExtendExpiryMs(
  current: number,
  days: number,
  nowMs = Date.now(),
): { expiry: number; startedFromUnset: boolean } {
  const cur = Number(current) || 0;
  const d = Math.max(0, Math.floor(Number(days) || 0));
  if (d <= 0) {
    return { expiry: cur > 0 ? snapExpiryTimeToNoonLocal(cur) : 0, startedFromUnset: cur <= 0 };
  }
  if (cur <= 0) {
    return { expiry: snapExpiryTimeToNoonLocal(nowMs + d * 86_400_000), startedFromUnset: true };
  }
  return {
    expiry: snapExpiryTimeToNoonLocal(Math.max(nowMs, cur) + d * 86_400_000),
    startedFromUnset: false,
  };
}

/** Приводит срок к миллисекундам для сравнения с Date.now(); время — полдень выбранного дня (UTC). */
export function coerceExpiryTimeMs(raw: unknown): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  const ms = n < MAX_UNIX_SECONDS_AS_MS_THRESHOLD ? Math.round(n * 1000) : Math.round(n);
  return snapExpiryTimeToNoonLocal(ms);
}

/** Лимит в ГБ; если в поле попали байты (импорт), переводим в ГБ. */
export function coerceTotalGbField(raw: unknown): number {
  let gb = Number(raw);
  if (!Number.isFinite(gb) || gb < 0) return 0;
  if (gb > BYTES_PER_GB) gb = Math.max(1, Math.ceil(gb / BYTES_PER_GB));
  return gb;
}

function deployedIdsRawById(servers: ServerRow[]): number[] {
  return [...servers]
    .filter((r) => r.vless_deployed === 1 && r.vless_uuid != null)
    .sort((a, b) => a.id - b.id)
    .map((s) => s.id);
}

export function deployedIdsFromServerRows(servers: ServerRow[]): number[] {
  const byId = deployedIdsRawById(servers);
  try {
    const vd = getPanelSettings().vpnDisplay;
    const fromEntries = vlessIdsFromEntryOrder(vd?.entryOrder ?? []);
    const order = fromEntries.length > 0 ? fromEntries : (vd?.serverOrder ?? []);
    return normalizeVpnServerOrder(order, byId);
  } catch {
    return byId;
  }
}

/** Развёрнутые серверы, которые автоматически попадают в новые подписки (без явно убранных). */
export function defaultNewSubscriptionServerIds(servers: ServerRow[]): number[] {
  const excluded = new Set(
    servers.filter((s) => s.exclude_from_new_subscriptions === 1).map((s) => s.id),
  );
  if (excluded.size === 0) return deployedIdsFromServerRows(servers);
  return deployedIdsFromServerRows(servers).filter((id) => !excluded.has(id));
}

export function coerceSubscriptionEntryOrder(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const p = parseVpnEntryKey(item);
    if (!p || seen.has(p.key)) continue;
    seen.add(p.key);
    out.push(p.key);
  }
  return out;
}


export function coerceSubscriptionServerIds(rawIds: unknown, legacyCount: number, allIds: number[]): number[] {
  if (Array.isArray(rawIds)) {
    if (rawIds.length === 0) return [];
    const valid = new Set(allIds);
    const seen = new Set<number>();
    const out: number[] = [];
    for (const x of rawIds) {
      const id = Math.floor(Number(x));
      if (!valid.has(id) || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out.length > 0 ? out : allIds;
  }
  const lim = Math.max(0, Math.floor(legacyCount || 0));
  if (lim <= 0 || lim >= allIds.length) return allIds;
  return allIds.slice(0, lim);
}

/** Legacy-поле для совместимости: 0 = все развёрнутые, иначе число выбранных. */
export function subscriptionCountFromIds(ids: number[], allIds: number[]): number {
  const all = allIds;
  if (all.length === 0) return 0;
  if (ids.length >= all.length) {
    const set = new Set(ids);
    if (all.every((id) => set.has(id))) return 0;
  }
  return ids.length;
}

export function subscriptionIdsFromInput(
  input: {
    subscription_server_ids?: unknown;
    subscription_server_count?: number;
  },
  allIds?: number[],
  defaultIds?: number[],
): number[] {
  const deployedIds = allIds ?? deployedIdsFromServerRows(listDeployedServers());
  if (input.subscription_server_ids !== undefined) {
    return coerceSubscriptionServerIds(input.subscription_server_ids, 0, deployedIds);
  }
  if (input.subscription_server_count !== undefined) {
    return coerceSubscriptionServerIds(undefined, input.subscription_server_count, deployedIds);
  }
  return defaultIds ?? deployedIds;
}

export function normalizeOnlineServers(raw: unknown): UserOnlineServer[] {
  if (!Array.isArray(raw)) return [];
  const res: UserOnlineServer[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const rawId = Number(o.id);
    const id = Number.isFinite(rawId) ? Math.floor(rawId) : 0;
    const name = String(o.name ?? "").trim();
    if (!id && !name) continue;
    const devName = typeof o.device_name === "string" ? o.device_name.trim() : undefined;
    const devType = typeof o.device_type === "string" ? o.device_type.trim() : undefined;
    res.push({
      id,
      name: name || `Сервер #${id}`,
      country_code: String(o.country_code ?? "").trim().toUpperCase().slice(0, 2),
      host: String(o.host ?? "").trim(),
      protocol: String(o.protocol ?? "VLESS").trim() || "VLESS",
      last_seen: Number.isFinite(Number(o.last_seen)) ? Math.max(0, Math.floor(Number(o.last_seen))) : 0,
      ...(devName ? { device_name: devName } : {}),
      ...(devType ? { device_type: devType } : {}),
    });
  }
  return res;
}

export function normalizeLastSeenServer(raw: unknown): UserOnlineServer | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const rawId = Number(o.id);
  const id = Number.isFinite(rawId) ? Math.floor(rawId) : 0;
  const name = String(o.name ?? "").trim();
  if (!id && !name) return null;
  const devName = typeof o.device_name === "string" ? o.device_name.trim() : undefined;
  const devType = typeof o.device_type === "string" ? o.device_type.trim() : undefined;
  return {
    id,
    name: name || `Сервер #${id}`,
    country_code: String(o.country_code ?? "").trim().toUpperCase().slice(0, 2),
    host: String(o.host ?? "").trim(),
    protocol: String(o.protocol ?? "VLESS").trim() || "VLESS",
    last_seen: Number.isFinite(Number(o.last_seen)) ? Math.max(0, Math.floor(Number(o.last_seen))) : 0,
    ...(devName ? { device_name: devName } : {}),
    ...(devType ? { device_type: devType } : {}),
  };
}

export function normalizeUser(u: UserRow, deployedIdsForNormalize?: number[]): UserRow {
  const mode = String((u as { connection_profile?: unknown }).connection_profile ?? "legacy").toLowerCase();
  const allDeployedIds = deployedIdsForNormalize ?? deployedIdsFromServerRows(listDeployedServers());
  const subscription_server_ids = coerceSubscriptionServerIds(
    (u as { subscription_server_ids?: unknown }).subscription_server_ids,
    u.subscription_server_count,
    allDeployedIds,
  );
  return {
    id: u.id,
    name: u.name ?? "user",
    email: u.email ?? u.name ?? "user",
    vless_uuid: u.vless_uuid,
    sub_token: String(u.sub_token ?? "").trim(),
    flow: normalizeFlow(u.flow ?? ""),
    total_gb: coerceTotalGbField(u.total_gb),
    expiry_time: coerceExpiryTimeMs(u.expiry_time),
    enable: u.enable === 0 ? 0 : 1,
    tg_id: u.tg_id ?? "",
    comment: u.comment ?? "",
    traffic_up: Number(u.traffic_up) || 0,
    traffic_down: Number(u.traffic_down) || 0,
    remote_port: u.remote_port != null && u.remote_port > 0 ? u.remote_port : null,
    reality_pbk: u.reality_pbk ?? "",
    reality_fp: u.reality_fp ?? "chrome",
    reality_sni: (u.reality_sni ?? "").trim() || defaultRealitySni(),
    reality_sid: u.reality_sid ?? "",
    reality_spx: u.reality_spx ?? "/",
    subscription_server_ids,
    subscription_server_count: subscriptionCountFromIds(subscription_server_ids, allDeployedIds),
    subscription_entry_order: coerceSubscriptionEntryOrder(
      (u as { subscription_entry_order?: unknown }).subscription_entry_order,
    ),
    online_snapshot: u.online_snapshot === 1 ? 1 : 0,
    online_devices: Math.max(0, Math.floor(Number((u as { online_devices?: unknown }).online_devices) || 0)),
    online_servers: normalizeOnlineServers((u as { online_servers?: unknown }).online_servers),
    last_seen_server: normalizeLastSeenServer((u as { last_seen_server?: unknown }).last_seen_server),
    last_online_at: (() => {
      const explicit = Number((u as { last_online_at?: unknown }).last_online_at);
      const fromExplicit = Number.isFinite(explicit) && explicit > 0 ? Math.floor(explicit) : 0;
      const lss = normalizeLastSeenServer((u as { last_seen_server?: unknown }).last_seen_server);
      const fromServer = lss?.last_seen && lss.last_seen > 0 ? lss.last_seen : 0;
      return Math.max(fromExplicit, fromServer);
    })(),
    device_limit_enabled: Number((u as { device_limit_enabled?: unknown }).device_limit_enabled) === 1 ? 1 : 0,
    device_limit_count: Math.max(1, Math.floor(Number((u as { device_limit_count?: unknown }).device_limit_count) || 1)),
    device_extra_slots: Math.max(0, Math.floor(Number((u as { device_extra_slots?: unknown }).device_extra_slots) || 0)),
    device_slots: normalizeDeviceSlots((u as { device_slots?: unknown }).device_slots),
    whitelist_happ_enabled: Number((u as { whitelist_happ_enabled?: unknown }).whitelist_happ_enabled) === 1 ? 1 : 0,
    whitelist_active_until: Math.max(0, Math.floor(Number((u as { whitelist_active_until?: unknown }).whitelist_active_until) || 0)),
    whitelist_purchase_id: String((u as { whitelist_purchase_id?: unknown }).whitelist_purchase_id ?? "").trim(),
    stats_synced_at: Number.isFinite(Number(u.stats_synced_at))
      ? Math.max(0, Math.floor(Number(u.stats_synced_at)))
      : 0,
    stats_raw_up: Number.isFinite(Number(u.stats_raw_up)) ? Math.max(-1, Math.floor(Number(u.stats_raw_up))) : -1,
    stats_raw_down: Number.isFinite(Number(u.stats_raw_down))
      ? Math.max(-1, Math.floor(Number(u.stats_raw_down)))
      : -1,
    hy2_stats_raw_up: Number.isFinite(Number((u as { hy2_stats_raw_up?: unknown }).hy2_stats_raw_up))
      ? Math.max(-1, Math.floor(Number((u as { hy2_stats_raw_up?: unknown }).hy2_stats_raw_up)))
      : -1,
    hy2_stats_raw_down: Number.isFinite(Number((u as { hy2_stats_raw_down?: unknown }).hy2_stats_raw_down))
      ? Math.max(-1, Math.floor(Number((u as { hy2_stats_raw_down?: unknown }).hy2_stats_raw_down)))
      : -1,
    traffic_notify_state:
      u.traffic_notify_state === "low30" || u.traffic_notify_state === "empty" ? u.traffic_notify_state : "",
    expiry_notify_state:
      (u as { expiry_notify_state?: unknown }).expiry_notify_state === "warn" ||
      (u as { expiry_notify_state?: unknown }).expiry_notify_state === "expired"
        ? ((u as { expiry_notify_state: "warn" | "expired" }).expiry_notify_state)
        : "",
    expiry_warn_sent_day: String((u as { expiry_warn_sent_day?: unknown }).expiry_warn_sent_day ?? "").trim().slice(0, 10),
    expiry_warn_last_error: String((u as { expiry_warn_last_error?: unknown }).expiry_warn_last_error ?? "")
      .trim()
      .slice(0, 200),
    expiry_warn_error_day: String((u as { expiry_warn_error_day?: unknown }).expiry_warn_error_day ?? "")
      .trim()
      .slice(0, 10),
    connection_profile: mode === "reality" ? "reality" : "legacy",
    dropper_tickets: Math.max(0, Math.floor(Number((u as { dropper_tickets?: unknown }).dropper_tickets) || 0)),
    is_test_subscription: Number((u as { is_test_subscription?: unknown }).is_test_subscription) === 1 ? 1 : 0,
    exclude_from_revenue: Number((u as { exclude_from_revenue?: unknown }).exclude_from_revenue) === 1 ? 1 : 0,
    extra_vless_links: normalizeExtraVlessLinks((u as { extra_vless_links?: unknown }).extra_vless_links),
    created_at: u.created_at ?? new Date().toISOString(),
    updated_at: u.updated_at ?? u.created_at ?? new Date().toISOString(),
  };
}

export function readStore(): FileStore {
  return dataSplit.read();
}

/** Разобранный документ data → store (общий для документа и таблиц). */
function parseStore(raw: Record<string, unknown> | null): FileStore {
  if (!raw) return emptyStore();
  const parsed = raw as unknown as FileStore;
  if (!Array.isArray(parsed.servers)) return emptyStore();
  const servers = parsed.servers.map((x) => normalizeServer(x as ServerRow));
  const deployedIds = deployedIdsFromServerRows(servers);
  const users = Array.isArray(parsed.users)
    ? parsed.users.map((x) => normalizeUser(x as UserRow, deployedIds))
    : [];
  const sessionsRaw = Array.isArray((parsed as { payment_sessions?: unknown }).payment_sessions)
    ? (parsed as { payment_sessions: unknown[] }).payment_sessions
    : [];
  const payment_sessions = sessionsRaw
    .map((x) => normalizePaymentSession(x))
    .filter((x): x is PaymentSessionRow => x != null);
  const shopActivityRaw = Array.isArray((parsed as { shop_activity_log?: unknown }).shop_activity_log)
    ? (parsed as { shop_activity_log: unknown[] }).shop_activity_log
    : [];
  const shop_activity_log = shopActivityRaw
    .map((x) => normalizeShopActivity(x))
    .filter((x): x is ShopActivityRow => x != null);
  const invitesRaw = Array.isArray((parsed as { referral_invites?: unknown }).referral_invites)
    ? (parsed as { referral_invites: unknown[] }).referral_invites
    : [];
  const referral_invites = invitesRaw
    .map((x) => {
      if (!x || typeof x !== "object") return null;
      const o = x as Record<string, unknown>;
      const tg = Number(o.tg_user_id);
      const inviter = Number(o.inviter_user_id);
      if (!Number.isFinite(tg) || tg <= 0 || !Number.isFinite(inviter) || inviter <= 0) return null;
      return {
        tg_user_id: Math.floor(tg),
        inviter_user_id: Math.floor(inviter),
        created_at: String(o.created_at ?? new Date().toISOString()),
        consumed: o.consumed === 1 ? 1 : 0,
      } as ReferralInviteRow;
    })
    .filter((x): x is ReferralInviteRow => x != null);
  const rewardsRaw = Array.isArray((parsed as { referral_rewards?: unknown }).referral_rewards)
    ? (parsed as { referral_rewards: unknown[] }).referral_rewards
    : [];
  const referral_rewards = rewardsRaw
    .map((x) => {
      if (!x || typeof x !== "object") return null;
      const o = x as Record<string, unknown>;
      const id = String(o.id ?? "").trim();
      const inviterUserId = Number(o.inviter_user_id);
      const inviteeTgUserId = Number(o.invitee_tg_user_id);
      if (!id || !Number.isFinite(inviterUserId) || inviterUserId <= 0 || !Number.isFinite(inviteeTgUserId) || inviteeTgUserId <= 0) {
        return null;
      }
      const ck = String(o.claimed_kind ?? "").trim().toLowerCase();
      const claimed_kind = ck === "gb" || ck === "days" ? (ck as "gb" | "days") : undefined;
      return {
        id,
        inviter_user_id: Math.floor(inviterUserId),
        invitee_tg_user_id: Math.floor(inviteeTgUserId),
        invitee_name: String(o.invitee_name ?? "").trim(),
        reward_gb: Math.max(0, Math.floor(Number(o.reward_gb) || 0)),
        reward_days: Math.max(1, Math.floor(Number(o.reward_days) || 1)),
        status: o.status === "claimed" ? "claimed" : "pending",
        ...(claimed_kind ? { claimed_kind } : {}),
        created_at: String(o.created_at ?? new Date().toISOString()),
      } as ReferralRewardRow;
    })
    .filter((x): x is ReferralRewardRow => x != null);
  const adminGiftsRaw = Array.isArray((parsed as { referral_admin_gifts?: unknown }).referral_admin_gifts)
    ? (parsed as { referral_admin_gifts: unknown[] }).referral_admin_gifts
    : [];
  const referral_admin_gifts = adminGiftsRaw
    .map((x) => {
      if (!x || typeof x !== "object") return null;
      const o = x as Record<string, unknown>;
      const id = String(o.id ?? "").trim();
      const userId = Number(o.user_id);
      const kind = String(o.kind ?? "").trim().toLowerCase();
      const amount = Math.floor(Number(o.amount));
      if (!id || !Number.isFinite(userId) || userId <= 0 || (kind !== "gb" && kind !== "days") || amount <= 0) {
        return null;
      }
      const admin_comment = String(o.admin_comment ?? "").trim() || undefined;
      const granted_by = String(o.granted_by ?? "").trim() || undefined;
      const telegram_text = String(o.telegram_text ?? "").trim() || undefined;
      const telegram_sent =
        o.telegram_sent === true || o.telegram_sent === 1 || o.telegram_sent === "1"
          ? true
          : o.telegram_sent === false || o.telegram_sent === 0 || o.telegram_sent === "0"
            ? false
            : undefined;
      return {
        id,
        user_id: Math.floor(userId),
        user_name: String(o.user_name ?? "").trim() || `Клиент #${Math.floor(userId)}`,
        kind: kind as "gb" | "days",
        amount,
        created_at: String(o.created_at ?? new Date().toISOString()),
        ...(admin_comment ? { admin_comment } : {}),
        ...(granted_by ? { granted_by } : {}),
        ...(telegram_sent !== undefined ? { telegram_sent } : {}),
        ...(telegram_text ? { telegram_text } : {}),
      } as ReferralAdminGiftRow;
    })
    .filter((x): x is ReferralAdminGiftRow => x != null);
  const settingsHistoryRaw = Array.isArray((parsed as { referral_settings_history?: unknown }).referral_settings_history)
    ? (parsed as { referral_settings_history: unknown[] }).referral_settings_history
    : [];
  const referral_settings_history = settingsHistoryRaw
    .map((x) => {
      if (!x || typeof x !== "object") return null;
      const o = x as Record<string, unknown>;
      const id = String(o.id ?? "").trim();
      const field = String(o.field ?? "").trim();
      if (!id || !field) return null;
      return {
        id,
        changed_by: String(o.changed_by ?? "Администратор").trim() || "Администратор",
        field,
        field_label: String(o.field_label ?? field).trim() || field,
        old_value: String(o.old_value ?? ""),
        new_value: String(o.new_value ?? ""),
        created_at: String(o.created_at ?? new Date().toISOString()),
      } as ReferralSettingsChangeRow;
    })
    .filter((x): x is ReferralSettingsChangeRow => x != null);
  const promoCodesRaw = Array.isArray((parsed as { promo_codes?: unknown }).promo_codes)
    ? (parsed as { promo_codes: unknown[] }).promo_codes
    : [];
  const promo_codes = promoCodesRaw.map((x) => normalizePromoCode(x)).filter((x): x is PromoCodeRow => x != null);
  const promoUsagesRaw = Array.isArray((parsed as { promo_code_usages?: unknown }).promo_code_usages)
    ? (parsed as { promo_code_usages: unknown[] }).promo_code_usages
    : [];
  const promo_code_usages = promoUsagesRaw
    .map((x) => normalizePromoCodeUsage(x))
    .filter((x): x is PromoCodeUsageRow => x != null);
  const commSegmentsRaw = Array.isArray((parsed as { communication_segments?: unknown }).communication_segments)
    ? (parsed as { communication_segments: unknown[] }).communication_segments
    : [];
  const communication_segments = commSegmentsRaw
    .map((x) => normalizeCommunicationSegment(x))
    .filter((x): x is CommunicationSegmentRow => x != null);
  const store: FileStore = {
    subscription_token: parsed.subscription_token ?? null,
    next_server_id: Number(parsed.next_server_id) > 0 ? Number(parsed.next_server_id) : 1,
    next_user_id: Number(parsed.next_user_id) > 0 ? Number(parsed.next_user_id) : 1,
    servers,
    users,
    payment_sessions,
    shop_activity_log,
    subscription_shop: normalizeSubscriptionShop(
      (parsed as { subscription_shop?: unknown }).subscription_shop,
    ),
    referral_program: normalizeReferralProgram((parsed as { referral_program?: unknown }).referral_program),
    referral_invites,
    referral_rewards,
    referral_admin_gifts,
    referral_settings_history,
    promo_codes,
    promo_code_usages,
    communication_segments: communication_segments.length > 0 ? communication_segments : defaultCommunicationSegments(),
    webapp_active_game: normalizeWebAppActiveGame((parsed as { webapp_active_game?: unknown }).webapp_active_game),
    game_tickets_per_purchase: normalizeGameTicketsPerPurchase((parsed as { game_tickets_per_purchase?: unknown }).game_tickets_per_purchase),
    roulette_ui_mode: normalizeRouletteUiMode((parsed as { roulette_ui_mode?: unknown }).roulette_ui_mode),
    roulette_prizes: normalizeRoulettePrizes((parsed as { roulette_prizes?: unknown }).roulette_prizes),
    roulette_spins: normalizeRouletteSpins((parsed as { roulette_spins?: unknown }).roulette_spins),
    game_ticket_transactions: normalizeGameTicketTransactions(
      (parsed as { game_ticket_transactions?: unknown }).game_ticket_transactions,
    ),
    roulette_ticket_shop: normalizeRouletteTicketShop(
      (parsed as { roulette_ticket_shop?: unknown }).roulette_ticket_shop,
    ),
    roulette_purchase_discounts: Array.isArray(
      (parsed as { roulette_purchase_discounts?: unknown }).roulette_purchase_discounts,
    )
      ? (parsed as { roulette_purchase_discounts: unknown[] }).roulette_purchase_discounts
          .map((x) => normalizeRoulettePurchaseDiscount(x))
          .filter((x): x is RoulettePurchaseDiscountRow => x != null)
      : [],
    roulette_gb_piggy: Array.isArray((parsed as { roulette_gb_piggy?: unknown }).roulette_gb_piggy)
      ? (parsed as { roulette_gb_piggy: unknown[] }).roulette_gb_piggy
          .map((x) => normalizeRouletteGbPiggy(x, users))
          .filter((x): x is RouletteGbPiggyRow => x != null)
      : [],
    next_roulette_spin_id:
      Number((parsed as { next_roulette_spin_id?: unknown }).next_roulette_spin_id) > 0
        ? Number((parsed as { next_roulette_spin_id?: unknown }).next_roulette_spin_id)
        : 1,
    support_appeals_config: normalizeSupportAppealsConfig(
      (parsed as { support_appeals_config?: unknown }).support_appeals_config,
    ),
    support_appeals: (Array.isArray((parsed as { support_appeals?: unknown }).support_appeals)
      ? (parsed as { support_appeals: unknown[] }).support_appeals
      : []
    )
      .map((x) => normalizeSupportAppeal(x))
      .filter((x): x is SupportAppealRow => x != null),
    test_subscription_used_tg_ids: Array.isArray(
      (parsed as { test_subscription_used_tg_ids?: unknown }).test_subscription_used_tg_ids,
    )
      ? [
          ...new Set(
            (parsed as { test_subscription_used_tg_ids: unknown[] }).test_subscription_used_tg_ids
              .map((x) => Math.floor(Number(x)))
              .filter((n) => Number.isFinite(n) && n > 0),
          ),
        ]
      : [],
    pdf_receipt_usages: (Array.isArray(parsed.pdf_receipt_usages) ? parsed.pdf_receipt_usages : [])
      .map((x) => normalizePdfReceiptUsage(x)).filter((x): x is PdfReceiptUsageRow => x != null),
    wg_peers: (Array.isArray((parsed as { wg_peers?: unknown }).wg_peers)
      ? (parsed as { wg_peers: unknown[] }).wg_peers
      : []
    )
      .map((x) => normalizeWgPeer(x))
      .filter((x): x is WgPeerRow => x != null),
    ovpn_clients: (Array.isArray((parsed as { ovpn_clients?: unknown }).ovpn_clients)
      ? (parsed as { ovpn_clients: unknown[] }).ovpn_clients
      : []
    )
      .map((x) => normalizeOvpnClient(x))
      .filter((x): x is OvpnClientRow => x != null),
  };
  return store;
}

const dataSplit = new SplitStore<FileStore>({
  doc: "data",
  filePath: () => dataPath,
  parse: parseStore,
  shared: true,
});

export const isDbTestEnv = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);
export const DEVICE_TOUCH_PERSIST_INTERVAL_MS = 5 * 60_000;
let deferredDataFlushTimer: ReturnType<typeof setTimeout> | null = null;
export const lastDeviceTouchPersistAt = new Map<string, number>();

export type StoreIndexes = {
  store: FileStore;
  revision: number;
  sortedUsers: UserRow[];
  userById: Map<number, UserRow>;
  userBySubTokenExact: Map<string, UserRow>;
  userBySubTokenLower: Map<string, UserRow>;
  userByUuid: Map<string, UserRow>;
  usersByTgId: Map<string, UserRow[]>;
  serversOrdered: ServerRow[];
  deployedServers: ServerRow[];
  deployedServerById: Map<number, ServerRow>;
  serverById: Map<number, ServerRow>;
};

let storeRevision = 0;
let cachedIndexes: StoreIndexes | null = null;

export function bumpStoreRevision(): void {
  storeRevision += 1;
}

export function getStoreIndexes(): StoreIndexes {
  const store = readStore();
  if (cachedIndexes && cachedIndexes.store === store && cachedIndexes.revision === storeRevision) {
    return cachedIndexes;
  }
  const sortedUsers = [...store.users].sort((a, b) => a.id - b.id);
  const userById = new Map<number, UserRow>();
  const userBySubTokenExact = new Map<string, UserRow>();
  const userBySubTokenLower = new Map<string, UserRow>();
  const userByUuid = new Map<string, UserRow>();
  const usersByTgId = new Map<string, UserRow[]>();

  for (const u of sortedUsers) {
    userById.set(u.id, u);
    const tok = String(u.sub_token ?? "").trim();
    if (tok) {
      if (!userBySubTokenExact.has(tok)) userBySubTokenExact.set(tok, u);
      const tokLower = tok.toLowerCase();
      if (!userBySubTokenLower.has(tokLower)) userBySubTokenLower.set(tokLower, u);
    }
    if (u.vless_uuid && !userByUuid.has(u.vless_uuid)) {
      userByUuid.set(u.vless_uuid, u);
    }
    const tgKey = String(u.tg_id ?? "").trim();
    if (tgKey) {
      const arr = usersByTgId.get(tgKey);
      if (arr) arr.push(u);
      else usersByTgId.set(tgKey, [u]);
    }
  }

  const serversOrdered = [...store.servers].sort((a, b) => a.id - b.id);
  const serverById = new Map<number, ServerRow>();
  const deployedServers: ServerRow[] = [];
  const deployedServerById = new Map<number, ServerRow>();
  for (const s of serversOrdered) {
    serverById.set(s.id, s);
    if (s.vless_deployed === 1 && s.vless_uuid != null) {
      deployedServers.push(s);
      deployedServerById.set(s.id, s);
    }
  }

  cachedIndexes = {
    store,
    revision: storeRevision,
    sortedUsers,
    userById,
    userBySubTokenExact,
    userBySubTokenLower,
    userByUuid,
    usersByTgId,
    serversOrdered,
    deployedServers,
    deployedServerById,
    serverById,
  };
  return cachedIndexes;
}

export function writeStore(store: FileStore): void {
  if (deferredDataFlushTimer) { clearTimeout(deferredDataFlushTimer); deferredDataFlushTimer = null; }
  pruneStoreBeforeWrite(store, lastDeviceTouchPersistAt, DEVICE_TOUCH_PERSIST_INTERVAL_MS);
  dataSplit.write(store);
  storeCache = { mtimeMs: 0, store };
  storeRevision += 1;
}

export function scheduleDeferredStoreWrite(): void {
  if (deferredDataFlushTimer) return;
  deferredDataFlushTimer = setTimeout(() => {
    deferredDataFlushTimer = null;
    const live = readStore();
    storeCache = { mtimeMs: 0, store: live };
    void dataSplit.writeAsync(live).catch((err) => console.error("[db/store] deferred writeAsync failed:", err instanceof Error ? err.message : err));
  }, 250);
  deferredDataFlushTimer.unref?.();
}

export function flushDeferredStoreWrite(): void {
  if (!deferredDataFlushTimer) return;
  clearTimeout(deferredDataFlushTimer);
  deferredDataFlushTimer = null;
  if (storeCache) { try { dataSplit.write(storeCache.store); } catch (err) { console.error("[db/store] flush failed:", err instanceof Error ? err.message : err); } }
}
export function persistStore(store: FileStore, deferPersist?: boolean): void {
  if (deferPersist && !isDbTestEnv) { storeCache = { mtimeMs: 0, store }; storeRevision += 1; scheduleDeferredStoreWrite(); return; }
  writeStore(store);
}
export function mutate(fn: (store: FileStore) => void): void {
  const store = readStore();
  try { fn(store); writeStore(store); } catch (err) { storeCache = null; storeRevision += 1; dataSplit.reset(); throw err; }
}

export function listServersOrdered(): ServerRow[] {
  return [...getStoreIndexes().serversOrdered];
}

export function listDeployedServers(): ServerRow[] {
  return [...getStoreIndexes().deployedServers];
}

/** Сколько клиентов ещё не имеют этот развёрнутый узел в subscription_server_ids. */

export function normalizeSupportAppealsConfig(raw: unknown): SupportAppealsConfig {
  const base = defaultSupportAppealsConfig();
  if (!raw || typeof raw !== "object") return base;
  const o = raw as Record<string, unknown>;
  return {
    enabled: o.enabled === true || o.enabled === 1 || o.enabled === "1",
    ai_first_line_enabled:
      o.ai_first_line_enabled === true || o.ai_first_line_enabled === 1 || o.ai_first_line_enabled === "1",
  };
}

export function normalizeSupportAppeal(raw: unknown): SupportAppealRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? "").trim();
  if (!id) return null;
  const stRaw = String(o.status ?? "new").trim().toLowerCase();
  const status: SupportAppealStatus =
    stRaw === "in_progress" || stRaw === "closed" || stRaw === "ai_answered" ? (stRaw as SupportAppealStatus) : "new";
  const photosRaw = Array.isArray(o.photo_file_ids) ? o.photo_file_ids : [];
  const photo_file_ids = photosRaw
    .map((x) => String(x ?? "").trim())
    .filter(Boolean)
    .slice(0, 10);
  const pathsRaw = Array.isArray(o.photo_paths) ? o.photo_paths : [];
  const photo_paths = pathsRaw
    .map((x) => String(x ?? "").trim())
    .filter(Boolean)
    .slice(0, 10);
  const replyPathsRaw = Array.isArray(o.admin_reply_photo_paths) ? o.admin_reply_photo_paths : [];
  const admin_reply_photo_paths = replyPathsRaw
    .map((x) => String(x ?? "").trim())
    .filter(Boolean)
    .slice(0, 5);
  const src = String(o.source ?? "bot").trim().toLowerCase() === "webapp" ? "webapp" : "bot";
  const tg_chat_id = Math.floor(Number(o.tg_chat_id) || 0);
  const tg_user_id = Math.floor(Number(o.tg_user_id) || 0);
  if (!tg_chat_id || !tg_user_id) return null;
  const user_id = Number.isFinite(Number(o.user_id)) && Number(o.user_id) > 0 ? Math.floor(Number(o.user_id)) : undefined;
  return {
    id,
    tg_chat_id,
    tg_user_id,
    tg_username: String(o.tg_username ?? "").trim() || undefined,
    tg_first_name: String(o.tg_first_name ?? "").trim() || undefined,
    user_id,
    text: String(o.text ?? "").trim().slice(0, 8000),
    photo_file_ids,
    photo_paths,
    status,
    source: src,
    created_at: String(o.created_at ?? new Date().toISOString()),
    updated_at: String(o.updated_at ?? new Date().toISOString()),
    taken_at: o.taken_at ? String(o.taken_at) : undefined,
    closed_at: o.closed_at ? String(o.closed_at) : undefined,
    admin_reply_text: String(o.admin_reply_text ?? "").trim() || undefined,
    admin_reply_photo_paths: admin_reply_photo_paths.length ? admin_reply_photo_paths : undefined,
    ai_reply_text: String(o.ai_reply_text ?? "").trim() || undefined,
    ai_replied_at: o.ai_replied_at ? String(o.ai_replied_at) : undefined,
    ai_confidence: o.ai_confidence === "resolved_candidate" || o.ai_confidence === "needs_human" ? o.ai_confidence : undefined,
  };
}


let commLogCache: { filePath: string; sig: string; rows: CommunicationMessageLogRow[] } | null = null;

function commLogStatSig(filePath: string): string {
  if (storageMode() === "mysql") return "mysql";
  const st = fs.statSync(filePath, { throwIfNoEntry: false });
  if (!st) return "missing";
  return `${st.ino}:${st.size}:${st.mtimeMs}`;
}

function readCommunicationLogDocument(): CommunicationMessageLogRow[] {
  const fp = communicationLogPath();
  if (storageMode() !== "mysql") {
    const sig = commLogStatSig(fp);
    if (commLogCache && commLogCache.filePath === fp && commLogCache.sig === sig) {
      return commLogCache.rows;
    }
  }
  const text = readDocumentText("communication_message_log", fp);
  if (text == null) return [];
  const raw = JSON.parse(text) as unknown;
  if (!Array.isArray(raw)) return [];
  const rows = raw
    .map((x) => normalizeCommunicationMessageLog(x))
    .filter((x): x is CommunicationMessageLogRow => x != null);
  if (storageMode() !== "mysql") {
    commLogCache = { filePath: fp, sig: commLogStatSig(fp), rows };
  }
  return rows;
}

export function readCommunicationLogFile(): CommunicationMessageLogRow[] {
  return readCommunicationLogDocument();
}

export function writeCommunicationLogFile(rows: CommunicationMessageLogRow[]): void {
  const fp = communicationLogPath();
  writeDocumentText("communication_message_log", fp, JSON.stringify(rows, null, 2));
  if (storageMode() !== "mysql") {
    commLogCache = { filePath: fp, sig: commLogStatSig(fp), rows };
  }
}

/** Однократно переносит журнал из data.json, если он был записан до выноса в отдельный файл. */
export function migrateEmbeddedCommunicationLog(): void {
  if (readCommunicationLogFile().length > 0) return;
  try {
    if (!fs.existsSync(dataPath)) return;
    const parsed = JSON.parse(fs.readFileSync(dataPath, "utf8")) as {
      communication_message_log?: unknown;
    };
    const embedded = Array.isArray(parsed.communication_message_log) ? parsed.communication_message_log : [];
    const rows = embedded
      .map((x) => normalizeCommunicationMessageLog(x))
      .filter((x): x is CommunicationMessageLogRow => x != null);
    if (rows.length > 0) writeCommunicationLogFile(rows);
  } catch {
    /* ignore */
  }
}

export function resetStoreForTests(): void {
  if (deferredDataFlushTimer) {
    clearTimeout(deferredDataFlushTimer);
    deferredDataFlushTimer = null;
  }
  lastDeviceTouchPersistAt.clear();
  storeCache = null;
  cachedIndexes = null;
  commLogCache = null;
  storeRevision += 1;
  dataSplit.reset();
  writeStore(emptyStore());
}


export function appealsList(): SupportAppealRow[] {
  return readStore().support_appeals ?? [];
}



