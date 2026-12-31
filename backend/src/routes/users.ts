import { Router } from "express";
import {
  applyUsersTrafficSnapshot,
  backfillDeployedServerRealityFromUser,
  coerceExpiryTimeMs,
  createUser,
  deleteUser,
  getUser,
  listDeployedServers,
  listUsers,
  serversForUserSubscription,
  snapExpiryTimeToNoonLocal,
  updateUserRow,
  userAllowedOnServers,
  userHasActiveSubscription,
  type CreateUserInput,
  type ServerRow,
  type UserOnlineServer,
  type UserRow,
} from "../db.js";
import { countryFlagEmoji } from "../serverDisplay.js";
import { primarySubscriptionUrl, publicSubUrl } from "../subscriptionUrl.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { pushClientListToAllDeployedServers, removeUserUuidFromAllServers } from "../userSync.js";
import { initNdjsonStream, ndjsonLine, wantsNdjsonStream } from "../streamUtil.js";
import { resolveSubscriptionBase64, resolveSubscriptionLinks } from "../subscriptionResolve.js";
import { peekUserTrafficForSubscription } from "../xrayStatsPull.js";
import { generateX25519RealityKeyPair } from "../realityKeygen.js";
import { logCommunicationMessage, stripHtmlPreview } from "../communicationLog.js";
import { sendTelegramHtml, sendTelegramMessage } from "../telegram/api.js";
import { backHomeRow } from "../telegram/keyboards.js";
import { escHtml, subscriptionPublicName } from "../telegram/format.js";
import { sendExpiredSubscriptionReminder, sendExpiryRenewalReminder } from "../telegram/expiryNotify.js";
import {
  createExpiryAutoNotifyPrecomputed,
  expiryAutoNotifyStatusForUser,
  type ExpiryAutoNotifyPrecomputed,
} from "../expiryAutoNotifyStatus.js";
import { buildTelegramUsernameLookup, getTelegramUsernameForUser, getTelegramUsernameFromLookup } from "../subscriptionNaming.js";
import {
  configVaultLinksCountForUser,
  configVaultLinksForUser,
  effectiveVaultKeyLatency,
  getCascadeOnlyGroupIds,
  getConfigVaultSettings,
  getEffectiveSubscriptionVaultKeys,
  isKeyInCascadeOnlyGroup,
  listConfigVaultKeys,
} from "../configVaultDb.js";
import {
  buildCascadeEntriesForUser,
  countActiveCascadeEntries,
  listCascadePanelServers,
  shouldHideDirectVaultKeysForCascade,
} from "../configVaultCascade.js";
import {
  createWhitelistReadSnapshot,
  getWhitelistAccessState,
  getWhitelistAccessStateFromSnapshot,
  subscriptionWhitelistNonClientJsonCountForUserFromSnapshot,
  subscriptionWhitelistUrisForUser,
  sweepExpiredManualWhitelistGrants,
  userHasPaidWhitelistProduct,
  userHasPaidWhitelistProductFromSnapshot,
  type WhitelistReadSnapshot,
} from "../whitelistVaultDb.js";
import { getHappWhitelistSubscriptionLine } from "../happWhitelistLine.js";
import { runAutoTrafficNotificationsOnce } from "../telegram/trafficNotify.js";
import { pullTrafficFromAllDeployedServers } from "../xrayStatsPull.js";
import { CASCADE_VIRTUAL_SERVER_ID } from "../configVaultCascade.js";
import { pullHysteria2TrafficFromAllServers } from "../hysteria2TrafficPull.js";
import { refreshMissingSubscriptionHintsIfDue } from "../subscriptionHintsRefresh.js";
import { resetUserTrafficCounters, setUserTrafficUsedBytes, usedGbToBytes } from "../trafficReset.js";
import { getPanelSettings, getPanelUsersDayminusApiKey } from "../panelSettings.js";
import { calendarDaysUntilExpiry, localYmdInTz, projectTimezone } from "../projectTime.js";
import { timingSafeEqual } from "node:crypto";
import { coerceExtraVlessLinksInput, isValidVlessUri } from "../extraVless.js";
import { appendAdminRenewalRevenue, adminRenewalPricingForUser } from "../paymentSessionLogService.js";
import { isDeviceLimitGloballyEnabled, isDeviceLimitActiveForUser } from "../deviceLimitEffective.js";
import { activeDeviceSlots, reconcileUserDeviceSlots, userDeviceTotalLimit } from "../userDeviceSlots.js";
import { migrateUserDeviceSlotsFromOnline } from "../deviceLimitMigration.js";
import {
  getRecentSubscriptionDeviceHit,
  getRecentSubscriptionDeviceHitMap,
  getDeviceLimitSettings,
  type DeviceLimitSettings,
  type RecentSubscriptionDeviceHit,
} from "../deviceLimitStore.js";
import { parseDeviceFromUserAgent } from "../deviceNameFromUa.js";

const router = Router();

/** После sync онлайн считается актуальным это время (клиенты/админка опрос не чаще ~30 с). */
const ONLINE_SNAPSHOT_TTL_MS = 75_000;

function deriveOnlineFromRow(u: UserRow): boolean {
  const t = u.stats_synced_at;
  if (!t || !Number.isFinite(t) || Date.now() - t > ONLINE_SNAPSHOT_TTL_MS) return false;
  return Number(u.online_devices) > 0 || u.online_snapshot === 1;
}

function isExpiredUser(u: UserRow): boolean {
  return Number(u.expiry_time) > 0 && Number(u.expiry_time) <= Date.now();
}

function parseChatId(raw: string): number | null {
  const n = Math.floor(Number(String(raw ?? "").trim()));
  return Number.isFinite(n) && n > 0 ? n : null;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

function authorizationSecret(raw: unknown): string {
  const h = String(raw ?? "").trim();
  if (!h) return "";
  const m = /^Bearer\s+(.+)$/i.exec(h);
  return (m ? m[1] : h).trim();
}

const DAY_MS = 86_400_000;

/** Не списывать день, если до окончания осталось ≤ этого числа календарных суток. */
const DAYMINUS_MIN_DAYS_LEFT = 3;

import { createRateLimiter } from "../rateLimiter.js";

const isTestEnvDayminus = process.env.NODE_ENV === "test" || Boolean(process.env.VITEST);
const dayminusRateLimiter = createRateLimiter({
  windowMs: 60_000,
  max: isTestEnvDayminus ? 1000 : 5,
  message: "Слишком много запросов к dayminus. Попробуйте позже.",
});

/**
 * Тихое −1 день ко всем с датой окончания (кроме тех, у кого ≤3 дня).
 * Auth: Authorization: <secret> или Bearer <secret> (ключ из настроек).
 */
router.post("/dayminus", dayminusRateLimiter, (req, res) => {
  const provided = authorizationSecret(req.headers.authorization);
  if (!provided) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  const expected = getPanelUsersDayminusApiKey();
  if (!expected) {
    res.status(503).json({ error: "dayminus_key_not_configured" });
    return;
  }
  if (!timingSafeEqualStr(provided, expected)) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }

  const now = Date.now();
  const tz = projectTimezone();
  const todayKey = localYmdInTz(now, tz);
  const changed: Array<{ id: number; name: string; expiry_before: number; expiry_after: number }> = [];
  let skipped_no_expiry = 0;
  let skipped_low_days = 0;

  for (const u of listUsers()) {
    const expiryBefore = Number(u.expiry_time) || 0;
    if (expiryBefore <= 0) {
      skipped_no_expiry += 1;
      continue;
    }
    const daysLeft = calendarDaysUntilExpiry(expiryBefore, now, tz);
    if (daysLeft <= DAYMINUS_MIN_DAYS_LEFT) {
      skipped_low_days += 1;
      continue;
    }
    const expiryAfter = snapExpiryTimeToNoonLocal(expiryBefore - DAY_MS);
    const patch: Partial<CreateUserInput> = { expiry_time: expiryAfter };
    if (expiryAfter <= now) {
      patch.expiry_notify_state = "expired";
      patch.expiry_warn_sent_day = "";
    } else {
      patch.expiry_warn_sent_day = todayKey;
    }
    updateUserRow(u.id, patch);
    changed.push({
      id: u.id,
      name: u.name,
      expiry_before: expiryBefore,
      expiry_after: expiryAfter,
    });
  }

  res.json({ ok: true, changed, skipped_no_expiry, skipped_low_days });
});

router.use(requireAuth);

/** Пара X25519 для Reality: publicKey в клиент, privateKey — в inbound Xray на сервере. */
router.post("/reality-key", (_req, res) => {
  res.json(generateX25519RealityKeyPair());
});

/** Синхронизация UUID всех клиентов на развёрнутые серверы (как после сохранения карточки). */
router.post("/push-all", async (_req, res) => {
  try {
    await pushClientListToAllDeployedServers();
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

/** Опрос Xray на узлах (statsquery) и запись traffic_up/down + онлайн в БД. */
router.post("/sync-stats", async (_req, res) => {
  const t0 = Date.now();
  try {
    const beforeUsers = listUsers();
    const wasAllowed = new Map<number, boolean>(beforeUsers.map((u) => [u.id, userAllowedOnServers(u)]));
    const { byUuid, serversByUuid, errors, warns, cascadeUnavailable } = await pullTrafficFromAllDeployedServers();
    const rows: Array<{
      vless_uuid: string;
      traffic_up: number;
      traffic_down: number;
      online_count: number;
      online_servers?: UserOnlineServer[];
    }> = [];
    for (const u of listUsers()) {
      const k = u.vless_uuid.trim().toLowerCase();
      const agg = byUuid.get(k) ?? byUuid.get(u.vless_uuid);
      let onlineCount = Math.max(0, Math.floor(Number(agg?.online) || 0));
      let onlineServers = serversByUuid?.get(k) ?? serversByUuid?.get(u.vless_uuid) ?? [];
      // Если каскадный РУ-мост временно недоступен по SSH, не затираем статус клиентов,
      // которые числились онлайн на каскаде, нулём от других узлов.
      if (cascadeUnavailable && onlineCount === 0 && u.online_snapshot === 1) {
        const prevCascadeServers = (u.online_servers ?? []).filter((s) => s.id === CASCADE_VIRTUAL_SERVER_ID);
        if (prevCascadeServers.length > 0) {
          onlineCount = Math.max(1, Number(u.online_devices) || 1);
          onlineServers = prevCascadeServers;
        }
      }
      if (agg || onlineCount > 0) {
        rows.push({
          vless_uuid: u.vless_uuid,
          traffic_up: Math.max(0, Math.floor(Number(agg?.up) || 0)),
          traffic_down: Math.max(0, Math.floor(Number(agg?.down) || 0)),
          online_count: onlineCount,
          online_servers: onlineServers,
        });
      }
    }
    let updated = applyUsersTrafficSnapshot(rows, Date.now(), { source: "xray" });

    try {
      const hy2 = await pullHysteria2TrafficFromAllServers();
      errors.push(...hy2.errors);
      warns.push(...hy2.warns);
      const hy2Rows: Array<{
        vless_uuid: string;
        traffic_up: number;
        traffic_down: number;
        online_count?: number;
        online_servers?: UserOnlineServer[];
      }> = [];
      for (const u of listUsers()) {
        const k = u.vless_uuid.trim().toLowerCase();
        const agg = hy2.byUuid.get(k) ?? hy2.byUuid.get(u.vless_uuid);
        if (!agg) continue;
        const hy2Online = Math.max(0, Math.floor(Number(agg.online) || 0));
        const hy2Servers = hy2.serversByUuid?.get(k) ?? hy2.serversByUuid?.get(u.vless_uuid) ?? [];
        hy2Rows.push({
          vless_uuid: u.vless_uuid,
          traffic_up: Math.max(0, Math.floor(Number(agg.up) || 0)),
          traffic_down: Math.max(0, Math.floor(Number(agg.down) || 0)),
          online_count: hy2Online,
          online_servers: hy2Servers,
        });
      }
      updated += applyUsersTrafficSnapshot(hy2Rows, Date.now(), { source: "hysteria2" });
    } catch (e) {
      warns.push(`hysteria2-stats: ${e instanceof Error ? e.message : String(e)}`);
    }

    const afterUsers = listUsers();
    const accessChanged = afterUsers.some((u) => (wasAllowed.get(u.id) ?? false) !== userAllowedOnServers(u));
    if (accessChanged) {
      try {
        // Если лимит исчерпан (или, наоборот, снова появился доступ), сразу синхронизируем UUID на узлы.
        await pushClientListToAllDeployedServers();
      } catch (e) {
        warns.push(`push-after-sync: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    try {
      // Не ждём фонового интервала: уведомляем о low/empty сразу после актуализации счётчиков.
      await runAutoTrafficNotificationsOnce();
    } catch (e) {
      warns.push(`traffic-notify: ${e instanceof Error ? e.message : String(e)}`);
    }
    res.json({
      ok: errors.length === 0,
      updated,
      errors,
      warns,
      ms: Date.now() - t0,
    });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

function deviceSlotDto(u: UserRow, slot: UserRow["device_slots"][number]) {
  return {
    id: slot.id,
    label: slot.label,
    device_name: slot.device_name || slot.label,
    device_type: slot.device_type,
    created_at: slot.created_at,
    last_seen_at: slot.last_seen_at,
    last_ip: slot.last_ip,
    subscription_url: publicSubUrl(u.sub_token, slot.id),
  };
}

type UsersListBatchCtx = {
  now: number;
  deployedMap: Map<number, ServerRow>;
  expiryPre: ExpiryAutoNotifyPrecomputed;
  cvSettings: ReturnType<typeof getConfigVaultSettings>;
  cvKeys: ReturnType<typeof listConfigVaultKeys>;
  vaultAllModeCount: number;
  vaultSelectedCountByUser: Map<number, number>;
  vaultFastestLimit: number;
  cascadeCount: number;
  hideDirectVault: boolean;
  wlSnap: WhitelistReadSnapshot;
  happLineBonus: number;
  dlSettings: DeviceLimitSettings;
  deviceHitsMap: Map<number, RecentSubscriptionDeviceHit>;
  tgUsernameMap: Map<number, string>;
};

function createUsersListBatchCtx(): UsersListBatchCtx {
  const now = Date.now();
  const deployedMap = new Map(listDeployedServers().map((s) => [s.id, s]));
  const cvSettings = getConfigVaultSettings();
  const cvKeys = listConfigVaultKeys();
  const panelServers = listCascadePanelServers(cvSettings.cascade);
  const fastestLimit =
    cvSettings.fastest_mode_enabled !== false &&
    cvSettings.fastest_limit != null &&
    cvSettings.fastest_limit > 0
      ? cvSettings.fastest_limit
      : 0;
  const effectiveSubIds =
    fastestLimit > 0 ? new Set(getEffectiveSubscriptionVaultKeys(cvSettings).map((k) => k.id)) : null;
  const cascadeOnlyGroupIds = getCascadeOnlyGroupIds();
  let vaultAllModeCount = 0;
  const vaultSelectedCountByUser = new Map<number, number>();
  for (const k of cvKeys) {
    if (!k.active || !k.added_to_subscriptions || k.whitelist_only || isKeyInCascadeOnlyGroup(k, cascadeOnlyGroupIds)) continue;
    if (cvSettings.exclude_unavailable_keys !== false && k.last_check_status !== "available") continue;
    if (effectiveSubIds && !effectiveSubIds.has(k.id)) continue;
    if (!k.raw_uri.trim()) continue;
    if (
      cvSettings.fastest_mode_enabled &&
      cvSettings.max_latency_filter_ms != null &&
      cvSettings.max_latency_filter_ms > 0
    ) {
      const lat = effectiveVaultKeyLatency(k);
      if (lat != null && lat > cvSettings.max_latency_filter_ms) continue;
    }
    if (k.subscription_mode === "all") {
      vaultAllModeCount += 1;
    } else {
      for (const uid of k.subscription_user_ids) {
        vaultSelectedCountByUser.set(uid, (vaultSelectedCountByUser.get(uid) ?? 0) + 1);
      }
    }
  }
  return {
    now,
    deployedMap,
    expiryPre: createExpiryAutoNotifyPrecomputed(now),
    cvSettings,
    cvKeys,
    vaultAllModeCount,
    vaultSelectedCountByUser,
    vaultFastestLimit: fastestLimit,
    cascadeCount: countActiveCascadeEntries(cvSettings, cvKeys, panelServers),
    hideDirectVault: shouldHideDirectVaultKeysForCascade(cvSettings),
    wlSnap: createWhitelistReadSnapshot(),
    happLineBonus: getHappWhitelistSubscriptionLine() ? 1 : 0,
    dlSettings: getDeviceLimitSettings(),
    deviceHitsMap: getRecentSubscriptionDeviceHitMap(now),
    tgUsernameMap: buildTelegramUsernameLookup(),
  };
}

function vaultCountFromBatch(userId: number, batch: UsersListBatchCtx): number {
  const raw = batch.vaultAllModeCount + (batch.vaultSelectedCountByUser.get(userId) ?? 0);
  return batch.vaultFastestLimit > 0 ? Math.min(batch.vaultFastestLimit, raw) : raw;
}

function resolveUserActiveDevice(
  u: UserRow,
  hitOverride?: RecentSubscriptionDeviceHit | null,
): { device_name: string; device_type?: string } | null {
  const activeSlots = activeDeviceSlots(u.device_slots ?? []);
  if (activeSlots.length > 0) {
    const sorted = [...activeSlots].sort((a, b) => {
      const tA = a.last_seen_at ? Date.parse(a.last_seen_at) : 0;
      const tB = b.last_seen_at ? Date.parse(b.last_seen_at) : 0;
      return tB - tA;
    });
    const top = sorted[0];
    const name = (top.device_name || top.label || "").trim();
    if (name) {
      return { device_name: name, device_type: top.device_type };
    }
  }

  const hit = hitOverride !== undefined ? hitOverride : getRecentSubscriptionDeviceHit(u.id);
  if (hit?.ua) {
    const parsed = parseDeviceFromUserAgent(hit.ua);
    if (parsed.device_name && parsed.device_name !== "Устройство") {
      return { device_name: parsed.device_name, device_type: parsed.device_type };
    }
  }

  const anySlots = u.device_slots ?? [];
  if (anySlots.length > 0) {
    const top = anySlots[0];
    const name = (top.device_name || top.label || "").trim();
    if (name) {
      return { device_name: name, device_type: top.device_type };
    }
  }

  return null;
}

function subscriptionNodesCount(u: UserRow, batch?: UsersListBatchCtx, vaultCountHint?: number): number {
  if (!userAllowedOnServers(u)) return 0;
  let serverN = 0;
  if (batch) {
    const sids = u.subscription_server_ids;
    if (sids && sids.length > 0) {
      for (let i = 0; i < sids.length; i++) {
        if (batch.deployedMap.has(sids[i]!)) serverN += 1;
      }
    }
  } else {
    serverN = serversForUserSubscription(u).length;
  }
  const extraN = (u.extra_vless_links ?? []).filter((x) => String(x.uri ?? "").trim()).length;
  const cascadeN = batch ? batch.cascadeCount : buildCascadeEntriesForUser(u).length;
  const vaultN = batch
    ? batch.hideDirectVault
      ? 0
      : (vaultCountHint ?? configVaultLinksCountForUser(u, batch.cvSettings, batch.cvKeys))
    : shouldHideDirectVaultKeysForCascade()
      ? 0
      : configVaultLinksCountForUser(u);
  const wlN = batch
    ? subscriptionWhitelistNonClientJsonCountForUserFromSnapshot(u, batch.wlSnap, batch.now)
    : subscriptionWhitelistUrisForUser(u).length;
  let n = serverN + cascadeN + extraN + vaultN + wlN;
  const wlActive = batch
    ? u.whitelist_happ_enabled === 1 &&
      userHasActiveSubscription(u) &&
      getWhitelistAccessStateFromSnapshot(u, batch.wlSnap, batch.now).status === "active"
    : u.whitelist_happ_enabled === 1 &&
      userHasActiveSubscription(u) &&
      getWhitelistAccessState(u).status === "active";
  if (wlActive) {
    n += Math.min(4, serverN);
    n += batch ? batch.happLineBonus : getHappWhitelistSubscriptionLine() ? 1 : 0;
  }
  return n;
}

function enrichOnlineServer(
  s: UserOnlineServer,
  deployedMap?: Map<number, ServerRow>,
  user?: UserRow,
  activeDeviceOverride?: { device_name: string; device_type?: string } | null,
) {
  const map = deployedMap ?? new Map(listDeployedServers().map((srv) => [srv.id, srv]));
  const live = map.get(s.id);
  const countryCode = (live?.country_code ?? s.country_code ?? "").trim().toUpperCase();
  const dev = s.device_name
    ? { device_name: s.device_name, device_type: s.device_type }
    : activeDeviceOverride !== undefined
      ? activeDeviceOverride
      : user
        ? resolveUserActiveDevice(user)
        : null;
  return {
    id: s.id,
    name: (live?.name ?? s.name ?? "").trim() || (live?.host ?? s.host ?? `Сервер #${s.id}`),
    country_code: countryCode,
    country_flag: countryFlagEmoji(countryCode),
    host: live?.host ?? s.host ?? "",
    protocol: s.protocol || (live?.vless_deployed ? "VLESS" : "VPN"),
    last_seen: s.last_seen ?? 0,
    ...(dev?.device_name ? { device_name: dev.device_name, device_type: dev.device_type } : {}),
  };
}

function userDto(
  u: UserRow,
  opts?: { includeVaultLinks?: boolean; deployedMap?: Map<number, ServerRow>; batch?: UsersListBatchCtx },
) {
  const batch = opts?.batch;
  const deployedMap = opts?.deployedMap ?? batch?.deployedMap;
  const expiryAuto = batch
    ? expiryAutoNotifyStatusForUser(u, batch.now, batch.expiryPre)
    : expiryAutoNotifyStatusForUser(u);
  const vaultCount = batch
    ? vaultCountFromBatch(u.id, batch)
    : configVaultLinksCountForUser(u);
  const tgNick = batch
    ? getTelegramUsernameFromLookup(u, batch.tgUsernameMap)
    : getTelegramUsernameForUser(u);
  const adminDisplayName = tgNick ? `@${tgNick}` : u.name;
  const isOnline = deriveOnlineFromRow(u);
  const activeDevice = batch
    ? resolveUserActiveDevice(u, batch.deviceHitsMap.get(u.id) ?? null)
    : resolveUserActiveDevice(u);
  const dlGlobalEnabled = batch
    ? isDeviceLimitGloballyEnabled(batch.dlSettings)
    : isDeviceLimitGloballyEnabled();
  const dlActive = batch
    ? isDeviceLimitActiveForUser(u, batch.dlSettings)
    : isDeviceLimitActiveForUser(u);
  const onlineServers =
    isOnline && Array.isArray(u.online_servers)
      ? u.online_servers.map((s) => enrichOnlineServer(s, deployedMap, u, activeDevice))
      : [];
  const lastSeenServer = u.last_seen_server
    ? enrichOnlineServer(u.last_seen_server, deployedMap, u, activeDevice)
    : null;
  return {
    id: u.id,
    name: adminDisplayName,
    raw_name: u.name,
    admin_display_name: adminDisplayName,
    tg_username: tgNick ? `@${tgNick}` : null,
    email: u.email,
    vless_uuid: u.vless_uuid,
    sub_token: u.sub_token,
    subscription_url: primarySubscriptionUrl(u, dlActive),
    flow: u.flow,
    total_gb: u.total_gb,
    expiry_time: u.expiry_time,
    enable: u.enable === 1,
    exclude_from_revenue: u.exclude_from_revenue === 1,
    tg_id: u.tg_id,
    comment: u.comment,
    traffic_up: u.traffic_up,
    traffic_down: u.traffic_down,
    remote_port: u.remote_port,
    reality_pbk: u.reality_pbk,
    reality_fp: u.reality_fp,
    reality_sni: u.reality_sni,
    reality_sid: u.reality_sid,
    reality_spx: u.reality_spx,
    subscription_server_count: u.subscription_server_count,
    subscription_server_ids: u.subscription_server_ids,
    subscription_entry_order: u.subscription_entry_order ?? [],
    device_limit_enabled: u.device_limit_enabled === 1,
    device_limit_global_enabled: dlGlobalEnabled,
    device_limit_active: dlActive,
    device_limit_count: u.device_limit_count,
    device_extra_slots: Math.max(0, Math.floor(Number(u.device_extra_slots) || 0)),
    device_limit_total: dlActive ? userDeviceTotalLimit(u) : 0,
    devices_registered: activeDeviceSlots(u.device_slots ?? []).length,
    device_slots: (u.device_slots ?? []).map((s) => deviceSlotDto(u, s)),
    whitelist_happ_enabled: u.whitelist_happ_enabled === 1,
    whitelist_purchased: batch
      ? userHasPaidWhitelistProductFromSnapshot(u, batch.wlSnap, batch.now)
      : userHasPaidWhitelistProduct(u),
    online: isOnline,
    online_devices: Number(u.online_devices) || 0,
    online_servers: onlineServers,
    last_seen_server: lastSeenServer,
    last_online_at: Math.max(
      Number(u.last_online_at) || 0,
      Number(lastSeenServer?.last_seen) || 0,
      ...onlineServers.map((s) => Number(s.last_seen) || 0),
    ),
    online_device_name: isOnline ? (activeDevice?.device_name ?? null) : null,
    stats_synced_at: u.stats_synced_at,
    connection_profile: u.connection_profile,
    dropper_tickets: u.dropper_tickets,
    extra_vless_links: u.extra_vless_links ?? [],
    /** Полные URI только по запросу (модалка); в списке — пусто + count. */
    config_vault_links: opts?.includeVaultLinks ? configVaultLinksForUser(u) : [],
    config_vault_links_count: vaultCount,
    subscription_nodes_count: subscriptionNodesCount(u, batch, vaultCount),
    expiry_auto_notify_status: expiryAuto.status,
    expiry_auto_notify_hint: expiryAuto.hint,
    created_at: u.created_at,
    updated_at: u.updated_at,
  };
}

router.get("/", (_req, res) => {
  sweepExpiredManualWhitelistGrants();
  const batch = createUsersListBatchCtx();
  res.json(
    listUsers()
      .filter((u) => u.is_test_subscription !== 1)
      .map((u) => userDto(u, { batch })),
  );
});

router.get("/:id(\\d+)/config-vault-links", (req, res) => {
  const id = Number(req.params.id);
  const u = getUser(id);
  if (!u) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.json({ links: configVaultLinksForUser(u) });
});

function parseCreateBody(req: import("express").Request): CreateUserInput & { name?: string } {
  const b = req.body as Record<string, unknown>;
  return {
    name: b.name != null ? String(b.name) : undefined,
    email: b.email != null ? String(b.email) : undefined,
    vless_uuid: b.vless_uuid != null ? String(b.vless_uuid) : undefined,
    sub_token: b.sub_token != null ? String(b.sub_token) : undefined,
    flow: b.flow != null ? String(b.flow) : undefined,
    total_gb: b.total_gb != null ? Number(b.total_gb) : undefined,
    expiry_time: b.expiry_time != null ? Number(b.expiry_time) : undefined,
    enable:
      typeof b.enable === "boolean"
        ? b.enable
          ? 1
          : 0
        : b.enable === false || b.enable === 0
          ? 0
          : b.enable === true || b.enable === 1
            ? 1
            : undefined,
    exclude_from_revenue:
      typeof b.exclude_from_revenue === "boolean"
        ? b.exclude_from_revenue
          ? 1
          : 0
        : b.exclude_from_revenue === false || b.exclude_from_revenue === 0
          ? 0
          : b.exclude_from_revenue === true || b.exclude_from_revenue === 1
            ? 1
            : undefined,
    tg_id: b.tg_id != null ? String(b.tg_id) : undefined,
    comment: b.comment != null ? String(b.comment) : undefined,
    traffic_up: b.traffic_up != null ? Number(b.traffic_up) : undefined,
    traffic_down: b.traffic_down != null ? Number(b.traffic_down) : undefined,
    remote_port: b.remote_port != null && b.remote_port !== "" ? Number(b.remote_port) : undefined,
    reality_pbk: b.reality_pbk != null ? String(b.reality_pbk) : undefined,
    reality_fp: b.reality_fp != null ? String(b.reality_fp) : undefined,
    reality_sni: b.reality_sni != null ? String(b.reality_sni) : undefined,
    reality_sid: b.reality_sid != null ? String(b.reality_sid) : undefined,
    reality_spx: b.reality_spx != null ? String(b.reality_spx) : undefined,
    subscription_server_count:
      b.subscription_server_count != null ? Number(b.subscription_server_count) : undefined,
    subscription_server_ids: Array.isArray(b.subscription_server_ids)
      ? (b.subscription_server_ids as unknown[]).map((x) => Math.floor(Number(x))).filter((n) => Number.isFinite(n) && n > 0)
      : undefined,
    subscription_entry_order: Array.isArray(b.subscription_entry_order)
      ? (b.subscription_entry_order as unknown[]).map((x) => String(x)).filter(Boolean)
      : undefined,
    device_limit_enabled:
      typeof b.device_limit_enabled === "boolean"
        ? b.device_limit_enabled
          ? 1
          : 0
        : b.device_limit_enabled === false || b.device_limit_enabled === 0
          ? 0
          : b.device_limit_enabled === true || b.device_limit_enabled === 1
            ? 1
            : undefined,
    device_limit_count: b.device_limit_count != null ? Number(b.device_limit_count) : undefined,
    whitelist_happ_enabled:
      typeof b.whitelist_happ_enabled === "boolean"
        ? b.whitelist_happ_enabled
          ? 1
          : 0
        : b.whitelist_happ_enabled === false || b.whitelist_happ_enabled === 0
          ? 0
          : b.whitelist_happ_enabled === true || b.whitelist_happ_enabled === 1
            ? 1
            : undefined,
    connection_profile:
      b.connection_profile != null && String(b.connection_profile).toLowerCase() === "reality" ? "reality" : undefined,
    extra_vless_links: coerceExtraVlessLinksInput(b.extra_vless_links),
  };
}

function assertExtraVlessValid(links: import("../extraVless.js").ExtraVlessLink[] | undefined): void {
  if (links === undefined) return;
  const raw = links;
  for (const item of raw) {
    if (!isValidVlessUri(item.uri)) {
      throw new Error("Некорректная VLESS-ссылка в дополнительных ключах");
    }
  }
}

router.post("/", async (req, res) => {
  const stream = wantsNdjsonStream(req);
  if (stream) initNdjsonStream(res);
  const log = stream
    ? (msg: string) => {
        ndjsonLine(res, { type: "log", msg, t: Date.now() });
      }
    : undefined;

  const input = parseCreateBody(req);
  if (!input.name?.trim() && !input.email?.trim()) {
    input.name = "Пользователь";
  }
  assertExtraVlessValid(input.extra_vless_links);

  try {
    log?.("Создание пользователя…");
    const user = createUser(input);
    log?.(`UUID: ${user.vless_uuid}`);
    log?.("Синхронизация на серверах…");
    await pushClientListToAllDeployedServers(log, { awaitSecondary: false });
    log?.("Готово.");
    if (stream) {
      ndjsonLine(res, { type: "done", ok: true, user: userDto(user) });
      return res.end();
    }
    res.json({ user: userDto(user) });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (stream) {
      ndjsonLine(res, { type: "error", message });
      return res.end();
    }
    res.status(message.includes("UUID") ? 409 : 500).json({ error: message });
  }
});

router.patch("/:id(\\d+)", async (req, res) => {
  const id = Number(req.params.id);
  const patch = parseCreateBody(req) as Partial<CreateUserInput> & { name?: string };
  assertExtraVlessValid(patch.extra_vless_links);
  const before = getUser(id);
  if (!before) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  // Продление срока после авто-disable — снова включить (дубль логики updateUserRow).
  if (
    patch.expiry_time !== undefined &&
    Number(patch.expiry_time) > Date.now() &&
    patch.enable === undefined &&
    before.enable === 0 &&
    before.expiry_time > 0 &&
    before.expiry_time <= Date.now()
  ) {
    patch.enable = 1;
  }

  let u = updateUserRow(id, patch);
  if (!u) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  backfillDeployedServerRealityFromUser(u);

  // Ручное удлинение срока в карточке (без кнопки «Продлить») → в выручку.
  // Только если до этого был задан срок (> 0), а не вечный/безлимитный доступ (<= 0).
  if (
    before.exclude_from_revenue !== 1 &&
    before.expiry_time > 0 &&
    patch.expiry_time !== undefined &&
    Number.isFinite(Number(patch.expiry_time)) &&
    Number(patch.expiry_time) - before.expiry_time >= 20 * 86_400_000
  ) {
    try {
      appendAdminRenewalRevenue({
        user: u,
        ...adminRenewalPricingForUser(u),
        id: `admin-expiry-patch-${u.id}-${before.expiry_time}-${Number(patch.expiry_time)}`,
        completed_at: new Date().toISOString(),
      });
    } catch (e) {
      console.error("[users] patch expiry revenue log:", e);
    }
  }

  const explicitlyEnabledNow = patch.device_limit_enabled === 1;
  const turnedOnInPatch = before.device_limit_enabled !== 1 && explicitlyEnabledNow;
  const becameLimitActive = !isDeviceLimitActiveForUser(before) && isDeviceLimitActiveForUser(u);
  if ((turnedOnInPatch || becameLimitActive) && isDeviceLimitActiveForUser(u)) {
    try {
      const migrated = await migrateUserDeviceSlotsFromOnline(id);
      if (migrated.user) u = migrated.user;
    } catch (e) {
      console.error("[users] migrate slots after enabling limit:", e instanceof Error ? e.message : e);
    }
  }

  const countChanged =
    patch.device_limit_count !== undefined &&
    Math.max(1, Math.floor(Number(before.device_limit_count) || 1)) !==
      Math.max(1, Math.floor(Number(u.device_limit_count) || 1));
  if (countChanged && isDeviceLimitActiveForUser(u)) {
    const reconciled = reconcileUserDeviceSlots(u);
    const next = updateUserRow(id, { device_slots: reconciled });
    if (next) u = next;
  }

  res.json({ user: userDto(u) });
  void pushClientListToAllDeployedServers().catch((e) => {
    console.error("[users] push after patch:", e);
  });
});

router.post("/:id(\\d+)/notify-expiry", async (req, res) => {
  const id = Number(req.params.id);
  const u = getUser(id);
  if (!u) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  const b = req.body as { tg_id?: unknown; expiry_time?: unknown };
  const effective: UserRow = { ...u };
  if (b.tg_id !== undefined) effective.tg_id = String(b.tg_id ?? "").trim();
  if (b.expiry_time !== undefined) effective.expiry_time = coerceExpiryTimeMs(b.expiry_time);
  try {
    await sendExpiryRenewalReminder(effective, { manual: true });
    res.json({ ok: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const bad = new Set(["no_tg", "no_expiry", "expired", "too_early"]);
    if (bad.has(msg)) {
      res.status(400).json({ error: msg });
      return;
    }
    if (msg === "telegram_not_configured") {
      res.status(503).json({ error: msg });
      return;
    }
    res.status(502).json({ error: msg });
  }
});

router.post("/:id(\\d+)/notify-expired", async (req, res) => {
  const id = Number(req.params.id);
  const u = getUser(id);
  if (!u) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  const b = req.body as { tg_id?: unknown; expiry_time?: unknown };
  const effective: UserRow = { ...u };
  if (b.tg_id !== undefined) effective.tg_id = String(b.tg_id ?? "").trim();
  if (b.expiry_time !== undefined) effective.expiry_time = coerceExpiryTimeMs(b.expiry_time);
  try {
    await sendExpiredSubscriptionReminder(effective, { manual: true });
    res.json({ ok: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const bad = new Set(["no_tg", "no_expiry", "not_expired"]);
    if (bad.has(msg)) {
      res.status(400).json({ error: msg });
      return;
    }
    if (msg === "telegram_not_configured") {
      res.status(503).json({ error: msg });
      return;
    }
    res.status(502).json({ error: msg });
  }
});

router.post("/:id(\\d+)/reset-traffic", async (req, res) => {
  const id = Number(req.params.id);
  const u = getUser(id);
  if (!u) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  const next = await resetUserTrafficCounters(u);
  if (!next) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.json({ ok: true, user: userDto(next) });
});

/** Выставить потраченный трафик (ГБ, до сотых) — отображается в Happ и других клиентах. */
router.post("/:id(\\d+)/set-traffic", async (req, res) => {
  if (!getPanelSettings().security.manualTrafficAdjust) {
    res.status(403).json({ error: "manual_traffic_adjust_disabled" });
    return;
  }
  const id = Number(req.params.id);
  const u = getUser(id);
  if (!u) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  const raw = (req.body as { used_gb?: unknown } | null)?.used_gb;
  const usedGb = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(usedGb) || usedGb < 0 || usedGb > 1_000_000) {
    res.status(400).json({ error: "invalid_used_gb" });
    return;
  }
  const next = await setUserTrafficUsedBytes(u, usedGbToBytes(usedGb));
  if (!next) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.json({ ok: true, user: userDto(next) });
});

/** Продление: срок = сейчас + 30 дней (не +30 к текущему). Трафик сбрасывается только если лимит не безлимит. */
router.post("/:id(\\d+)/renew-subscription", async (req, res) => {
  try {
    const id = Number(req.params.id);
    const u = getUser(id);
    if (!u) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    const DAY_MS = 86_400_000;
    const newExpiry = snapExpiryTimeToNoonLocal(Date.now() + 30 * DAY_MS);
    let next = updateUserRow(id, {
      expiry_time: newExpiry,
      enable: 1,
      expiry_warn_sent_day: "",
      expiry_warn_last_error: "",
      expiry_warn_error_day: "",
      expiry_notify_state: "",
      // Ручные БС не восстанавливаем при продлении — они оплачиваются отдельно.
    });
    if (!next) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    // На случай гонки с expiry-access loop: ещё раз зафиксировать enable после сброса трафика.
    if (next.enable !== 1) {
      next = updateUserRow(id, { enable: 1 }) ?? next;
    }
    const trafficReset = next.total_gb > 0;
    if (trafficReset) {
      next = (await resetUserTrafficCounters(next)) ?? next;
    }

    void pushClientListToAllDeployedServers().catch((e) => {
      console.error("[users] push after renew:", e);
    });

    if (next.exclude_from_revenue !== 1) {
      try {
        appendAdminRenewalRevenue({
          user: next,
          ...adminRenewalPricingForUser(next),
        });
      } catch (e) {
        console.error("[users] renew revenue log:", e);
      }
    }

    let telegram_notified = false;
    let telegram_error: string | undefined;
    const chatId = Math.floor(Number(String(next.tg_id ?? "").trim()));
    if (Number.isFinite(chatId) && chatId > 0) {
      const until = new Date(next.expiry_time).toLocaleDateString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      });
      const subName = escHtml(subscriptionPublicName(next));
      const trafficLine = trafficReset
        ? `\nЛимит трафика обновлён: счётчик использования обнулён.`
        : "";
      const body =
        `<b>✅ Подписка продлена</b>\n\n` +
        `«${subName}» снова активна.\n` +
        `Новый срок: до <b>${escHtml(until)}</b>.${trafficLine}\n\n` +
        `Обновите подписку в приложении (🔄) — и можно пользоваться как раньше. Спасибо, что с нами!`;
      try {
        await sendTelegramHtml(chatId, body, backHomeRow());
        telegram_notified = true;
        logCommunicationMessage({
          automatic: false,
          source_label: "Панель: продление подписки",
          text: stripHtmlPreview(body),
          has_photo: false,
          recipients: [{ user_id: next.id, user_name: next.name }],
          sent: 1,
          attempted: 1,
          failed: 0,
        });
      } catch (e) {
        telegram_error = e instanceof Error ? e.message : String(e);
        console.error("[users] renew telegram notify:", telegram_error);
      }
    }

    res.json({
      ok: true,
      traffic_reset: trafficReset,
      telegram_notified,
      ...(telegram_error ? { telegram_error } : {}),
      user: userDto(next),
    });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/bulk-delete-inactive", async (req, res) => {
  const body = req.body as { user_ids?: unknown; send_message?: unknown; message?: unknown };
  const requestedIds = Array.isArray(body.user_ids)
    ? body.user_ids
        .map((x) => Math.floor(Number(x)))
        .filter((n, i, arr) => Number.isFinite(n) && n > 0 && arr.indexOf(n) === i)
    : [];
  if (requestedIds.length === 0) {
    res.status(400).json({ error: "user_ids_required" });
    return;
  }

  const sendMessage = body.send_message === true || body.send_message === 1 || body.send_message === "1";
  const message = String(body.message ?? "").trim();
  if (sendMessage && !message) {
    res.status(400).json({ error: "message_required" });
    return;
  }

  const requestedSet = new Set(requestedIds);
  const inactiveUsers = listUsers().filter((u) => requestedSet.has(u.id) && isExpiredUser(u));
  if (inactiveUsers.length === 0) {
    res.status(400).json({ error: "inactive_users_not_found" });
    return;
  }

  const notifyFailures: Array<{ user_id: number; user_name: string; error: string }> = [];
  const deleteFailures: Array<{ user_id: number; user_name: string; error: string }> = [];
  const notifiedRecipients: Array<{ user_id: number; user_name: string }> = [];
  let deleted = 0;

  for (const u of inactiveUsers) {
    if (sendMessage) {
      const chatId = parseChatId(u.tg_id);
      if (chatId == null) {
        notifyFailures.push({ user_id: u.id, user_name: u.name, error: "no_tg_id" });
      } else {
        try {
          await sendTelegramMessage(chatId, message);
          notifiedRecipients.push({ user_id: u.id, user_name: u.name });
        } catch (e) {
          notifyFailures.push({
            user_id: u.id,
            user_name: u.name,
            error: e instanceof Error ? e.message : String(e),
          });
        }
      }
    }

    try {
      await removeUserUuidFromAllServers(u.vless_uuid);
      deleteUser(u.id);
      deleted++;
    } catch (e) {
      deleteFailures.push({
        user_id: u.id,
        user_name: u.name,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  if (sendMessage && notifiedRecipients.length > 0) {
    logCommunicationMessage({
      automatic: false,
      source_label: "Удаление неактивных",
      mode: "selected",
      text: message,
      has_photo: false,
      recipients: notifiedRecipients,
      sent: notifiedRecipients.length,
      attempted: inactiveUsers.length,
      failed: notifyFailures.length,
    });
  }

  res.json({
    ok: deleteFailures.length === 0,
    attempted: inactiveUsers.length,
    deleted,
    notified: notifiedRecipients.length,
    delete_failures: deleteFailures,
    notify_failures: notifyFailures,
  });
});

router.get("/:id(\\d+)/subscription", (req, res) => {
  const id = Number(req.params.id);
  const u = getUser(id);
  if (!u) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.json({ url: primarySubscriptionUrl(u) });
});

router.get("/:id(\\d+)/preview", async (req, res) => {
  const id = Number(req.params.id);
  const u = getUser(id);
  if (!u) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  try {
    await refreshMissingSubscriptionHintsIfDue();
  } catch {
    /* ignore */
  }
  backfillDeployedServerRealityFromUser(u);
  let fresh = getUser(id) ?? u;
  try {
    const peek = await peekUserTrafficForSubscription(fresh);
    fresh = {
      ...fresh,
      online_devices: Math.max(0, Math.floor(Number(peek.online) || 0)),
      online_snapshot: Number(peek.online) > 0 ? 1 : 0,
    };
  } catch {
    /* ignore */
  }
  const links = resolveSubscriptionLinks(fresh, { apply_device_limit: false });
  res.json({
    count: links.length,
    links,
    base64: resolveSubscriptionBase64(fresh, { apply_device_limit: false }),
  });
});

router.delete("/:id(\\d+)", async (req, res) => {
  const id = Number(req.params.id);
  const stream = wantsNdjsonStream(req);
  if (stream) initNdjsonStream(res);
  const log = stream
    ? (msg: string) => {
        ndjsonLine(res, { type: "log", msg, t: Date.now() });
      }
    : undefined;

  const u = getUser(id);
  if (!u) {
    if (stream) {
      ndjsonLine(res, { type: "error", message: "not_found" });
      return res.end();
    }
    return res.status(404).json({ error: "not_found" });
  }

  try {
    log?.(`Удаление UUID с серверов: ${u.vless_uuid}`);
    await removeUserUuidFromAllServers(u.vless_uuid, log);
    deleteUser(id);
    if (stream) {
      ndjsonLine(res, { type: "done", ok: true });
      return res.end();
    }
    res.json({ ok: true });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (stream) {
      ndjsonLine(res, { type: "error", message });
      return res.end();
    }
    res.status(500).json({ error: message });
  }
});

export default router;
