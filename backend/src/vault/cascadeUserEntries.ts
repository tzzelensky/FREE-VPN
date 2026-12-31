import {
  ensureKkPanelLabel,
  getConfigVaultSettings,
  listConfigVaultKeys,
} from "../configVaultDb.js";
import type { ConfigVaultSettings, VlessKeyRow } from "../configVaultTypes.js";
import {
  type ServerRow,
  type UserRow,
} from "../db.js";
import { buildHysteria2UriForUser } from "../hysteria2Link.js";
import { DEFAULT_CASCADE_SNI } from "../probeConstants.js";
import { publicBrandName } from "../publicBrand.js";
import { formatSubscriptionNodeName } from "../subscriptionNodeName.js";
import {
  allocateTrialKeyPorts,
  formatCascadeTrialLabel,
  isCascadeActiveForSubscriptions,
  listCascadePanelServers,
  resolveCascadeBridgeTarget,
  selectCascadeTrialKeys,
  type CascadeEntryKind,
  type CascadePanelServerEntry,
  type CascadeSubscriptionEntry,
  type CascadeTrialEntry,
} from "./cascadeCommon.js";

/** Отдельные каскадные входы для каждого выбранного триала из пула (строго совпадают с портами на РУ-мосте). */
export function listCascadeTrialEntries(
  settings: ConfigVaultSettings = getConfigVaultSettings(),
  keys: VlessKeyRow[] = listConfigVaultKeys(),
  panelServers: CascadePanelServerEntry[] = listCascadePanelServers(settings.cascade),
): CascadeTrialEntry[] {
  const c = settings.cascade;
  if (Array.isArray(c.last_synced_trial_keys) && c.last_synced_trial_keys.length > 0) {
    const byId = new Map(keys.map((k) => [k.id, k]));
    return c.last_synced_trial_keys.map((s) => {
      const existing = byId.get(s.id);
      const keyStub =
        existing ??
        ({
          id: s.id,
          name: s.label,
          country_code: s.country_code,
        } as VlessKeyRow);
      return {
        key: keyStub,
        kind: `key-${s.id}` as `key-${number}`,
        port: s.port,
        label: s.label,
        isAi: s.is_ai,
      };
    });
  }
  const pool = selectCascadeTrialKeys(keys, settings);
  const portById = allocateTrialKeyPorts(c, pool.mainKeys, panelServers);
  const sortedKeys = [...pool.mainKeys].sort((a, b) => a.id - b.id);
  const out: CascadeTrialEntry[] = [];
  for (const k of sortedKeys) {
    const port = portById.get(k.id);
    if (!port) continue;
    const { label, isAi: ai } = formatCascadeTrialLabel(k);
    out.push({
      key: k,
      kind: `key-${k.id}`,
      port,
      label,
      isAi: ai,
    });
  }
  return out;
}

function activeCascadeKindsFromComputed(
  settings: ConfigVaultSettings,
  keys: VlessKeyRow[],
  trialEntries: CascadeTrialEntry[],
): CascadeEntryKind[] {
  if (!isCascadeActiveForSubscriptions(settings)) return [];
  const c = settings.cascade;
  const hasAiEntry =
    c.ai_entry_enabled !== false &&
    (c.last_synced_ai_outbounds_count > 0 || selectCascadeTrialKeys(keys, settings).aiKeys.length > 0);
  const out: CascadeEntryKind[] = [];
  if (c.auto_entry_enabled !== false) {
    out.push("auto");
  }
  if (hasAiEntry) {
    out.push("ai");
  }
  out.push("main");
  for (const te of trialEntries) {
    out.push(te.kind);
  }
  return out;
}

/** Какие слоты каскада активны (auto + ai + main + индивидуальные KK-триалы; серверы панели заменяются на месте). */
export function listActiveCascadeKinds(
  settings: ConfigVaultSettings = getConfigVaultSettings(),
  keys: VlessKeyRow[] = listConfigVaultKeys(),
  panelServers: CascadePanelServerEntry[] = listCascadePanelServers(settings.cascade),
): CascadeEntryKind[] {
  if (!isCascadeActiveForSubscriptions(settings)) return [];
  const trialEntries = listCascadeTrialEntries(settings, keys, panelServers);
  return activeCascadeKindsFromComputed(settings, keys, trialEntries);
}

/** Заменяет прямой VLESS-конфиг сервера панели на каскадный (через РУ-мост), если у сервера включён флаг cascade_via_bridge. */
export function buildCascadedPanelVlessEntryForUser(
  user: UserRow,
  server: ServerRow,
  settings: ConfigVaultSettings = getConfigVaultSettings(),
  panelServers: CascadePanelServerEntry[] = listCascadePanelServers(settings.cascade),
): { uri: string; displayName: string; port: number; host: string } | null {
  if (server.cascade_via_bridge !== 1) return null;
  if (!isCascadeActiveForSubscriptions(settings)) return null;
  const target = resolveCascadeBridgeTarget(settings.cascade);
  if (!target) return null;
  const panel = panelServers.find((p) => p.server.id === server.id);
  if (!panel) return null;
  const c = settings.cascade;
  const displayName = formatSubscriptionNodeName(panel.label, user.name, server.country_code || null);
  const uri = buildCascadeVlessUri({
    uuid: user.vless_uuid,
    host: target.host,
    port: panel.port,
    sni: c.sni,
    fingerprint: c.fingerprint,
    publicKey: c.reality_public_key,
    shortId: c.reality_short_id,
    remark: displayName,
  });
  return { uri, displayName, port: panel.port, host: target.host };
}

/** Заменяет прямой Hysteria2-конфиг сервера панели на UDP-ретрансляцию через РУ-мост, если у сервера включён флаг cascade_via_bridge. */
export function buildCascadedPanelHy2EntryForUser(
  user: UserRow,
  server: ServerRow,
  settings: ConfigVaultSettings = getConfigVaultSettings(),
  panelServers: CascadePanelServerEntry[] = listCascadePanelServers(settings.cascade),
): { uri: string; displayName: string; port: number; host: string } | null {
  if (server.cascade_via_bridge !== 1) return null;
  if (!isCascadeActiveForSubscriptions(settings)) return null;
  const target = resolveCascadeBridgeTarget(settings.cascade);
  if (!target) return null;
  const panel = panelServers.find((p) => p.server.id === server.id);
  if (!panel?.hy2Port) return null;
  const directUri = buildHysteria2UriForUser(server, user);
  if (!directUri) return null;
  try {
    const u = new URL(directUri);
    u.hostname = target.host;
    u.port = String(panel.hy2Port);
    // Убираем port-hopping range (mport), т.к. РУ-мост ретранслирует на один UDP-порт
    u.searchParams.delete("mport");
    const displayName = formatSubscriptionNodeName(`${panel.label} HY2`, user.name, server.country_code || null);
    u.hash = encodeURIComponent(displayName);
    return { uri: u.toString(), displayName, port: panel.hy2Port, host: target.host };
  } catch {
    return null;
  }
}

/** Сборка VLESS Reality URI каскадного входа для пользователя. */
export function buildCascadeVlessUri(opts: {
  uuid: string;
  host: string;
  port: number;
  sni: string;
  fingerprint: string;
  publicKey: string;
  shortId: string;
  remark: string;
}): string {
  const params = new URLSearchParams();
  params.set("encryption", "none");
  params.set("flow", "xtls-rprx-vision");
  params.set("security", "reality");
  params.set("sni", opts.sni || DEFAULT_CASCADE_SNI);
  params.set("fp", opts.fingerprint || "firefox");
  params.set("pbk", opts.publicKey);
  if (opts.shortId) params.set("sid", opts.shortId);
  params.set("type", "tcp");
  const hostFormatted = opts.host.includes(":") && !opts.host.startsWith("[") ? `[${opts.host}]` : opts.host;
  return `vless://${encodeURIComponent(opts.uuid)}@${hostFormatted}:${opts.port}?${params.toString()}#${encodeURIComponent(opts.remark)}`;
}

/** Быстрый подсчёт количества каскадных записей без сборки VLESS URI и URLSearchParams. */
export function countActiveCascadeEntries(
  settings: ConfigVaultSettings = getConfigVaultSettings(),
  keys: VlessKeyRow[] = listConfigVaultKeys(),
  panelServers: CascadePanelServerEntry[] = listCascadePanelServers(settings.cascade),
): number {
  if (!isCascadeActiveForSubscriptions(settings)) return 0;
  const target = resolveCascadeBridgeTarget(settings.cascade);
  if (!target) return 0;
  const trialEntries = listCascadeTrialEntries(settings, keys, panelServers);
  return activeCascadeKindsFromComputed(settings, keys, trialEntries).length;
}

/** Список каскадных записей для конкретного пользователя (с префиксом KK-DEMO-VPN). */
export function buildCascadeEntriesForUser(
  user: UserRow,
  settings: ConfigVaultSettings = getConfigVaultSettings(),
  keys: VlessKeyRow[] = listConfigVaultKeys(),
  panelServers: CascadePanelServerEntry[] = listCascadePanelServers(settings.cascade),
): CascadeSubscriptionEntry[] {
  if (!isCascadeActiveForSubscriptions(settings)) return [];
  const target = resolveCascadeBridgeTarget(settings.cascade);
  if (!target) return [];
  const c = settings.cascade;
  const trialEntries = listCascadeTrialEntries(settings, keys, panelServers);
  const kinds = activeCascadeKindsFromComputed(settings, keys, trialEntries);
  const panelByKind = new Map(panelServers.map((p) => [p.kind, p]));
  const trialByKind = new Map(trialEntries.map((t) => [t.kind, t]));
  const entries: CascadeSubscriptionEntry[] = [];

  for (const kind of kinds) {
    const panel = panelByKind.get(kind as `srv-${number}`);
    if (panel) {
      const displayName = formatSubscriptionNodeName(panel.label, user.name, panel.server.country_code || null);
      const uri = buildCascadeVlessUri({
        uuid: user.vless_uuid,
        host: target.host,
        port: panel.port,
        sni: c.sni,
        fingerprint: c.fingerprint,
        publicKey: c.reality_public_key,
        shortId: c.reality_short_id,
        remark: displayName,
      });
      entries.push({
        id: kind,
        entryKey: `cascade:${kind}`,
        label: panel.label,
        displayName,
        uri,
        port: panel.port,
        host: target.host,
        isAi: false,
      });
      continue;
    }
    const trial = trialByKind.get(kind as `key-${number}`);
    if (trial) {
      const displayName = formatSubscriptionNodeName(trial.label, user.name, trial.key.country_code || null);
      const uri = buildCascadeVlessUri({
        uuid: user.vless_uuid,
        host: target.host,
        port: trial.port,
        sni: c.sni,
        fingerprint: c.fingerprint,
        publicKey: c.reality_public_key,
        shortId: c.reality_short_id,
        remark: displayName,
      });
      entries.push({
        id: kind,
        entryKey: `cascade:${kind}`,
        label: trial.label,
        displayName,
        uri,
        port: trial.port,
        host: target.host,
        isAi: trial.isAi,
      });
      continue;
    }
    if (kind === "auto") {
      const rawLabel = String(c.auto_label ?? "").trim() || "🇪🇺 ⚡ KK-Auto";
      const port = c.auto_port || 8442;
      const displayName = formatSubscriptionNodeName(rawLabel, user.name, "EU");
      const uri = buildCascadeVlessUri({
        uuid: user.vless_uuid,
        host: target.host,
        port,
        sni: c.sni,
        fingerprint: c.fingerprint,
        publicKey: c.reality_public_key,
        shortId: c.reality_short_id,
        remark: displayName,
      });
      entries.push({
        id: "auto",
        entryKey: "cascade:auto",
        label: rawLabel,
        displayName,
        uri,
        port,
        host: target.host,
        isAi: false,
      });
      continue;
    }
    const isAi = kind === "ai";
    const port = isAi ? c.ai_port : c.main_port;
    const brand = publicBrandName("VPN");
    const rawLabel = isAi
      ? ensureKkPanelLabel(c.ai_label, `🇷🇺 ✨ KK-${brand} +AI`)
      : ensureKkPanelLabel(c.main_label, `🇷🇺 ⚡ KK-${brand}`);
    const labelWithAi = isAi && !rawLabel.includes("+AI") ? `${rawLabel} +AI` : rawLabel;
    const displayName = formatSubscriptionNodeName(labelWithAi, user.name, "RU");
    const uri = buildCascadeVlessUri({
      uuid: user.vless_uuid,
      host: target.host,
      port,
      sni: c.sni,
      fingerprint: c.fingerprint,
      publicKey: c.reality_public_key,
      shortId: c.reality_short_id,
      remark: displayName,
    });
    entries.push({
      id: kind,
      entryKey: `cascade:${kind}`,
      label: labelWithAi,
      displayName,
      uri,
      port,
      host: target.host,
      isAi,
    });
  }
  return entries;
}

