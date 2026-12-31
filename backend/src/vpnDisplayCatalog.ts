import {
  AUTO_SPEED_DISPLAY_LABEL,
  buildAutoSpeedSubscriptionLinkForUser,
  configVaultLinksForUser,
  effectiveVaultKeyLatency,
  ensureKkPanelLabel,
  getConfigVaultKey,
  getConfigVaultSettings,
  getEffectiveSubscriptionVaultKeys,
  isKeyInCascadeOnlyGroup,
  listConfigVaultKeys,
  selectFastestVaultKeyForAutoSpeed,
  type ConfigVaultSubscriptionLink,
} from "./configVaultDb.js";
import type { ConfigVaultSettings, VlessKeyRow } from "./configVaultTypes.js";
import { publicBrandName } from "./publicBrand.js";
import {
  isCascadeActiveForSubscriptions,
  listActiveCascadeKinds,
  listCascadePanelServers,
  listCascadeTrialEntries,
  resolveCascadeBridgeTarget,
  shouldHideDirectVaultKeysForCascade,
  type CascadeSubscriptionEntry,
} from "./configVaultCascade.js";
import { listDeployedServers, listUsers, updateUserRow, type ServerRow, type UserRow } from "./db.js";
import {
  getWhitelistVaultKey,
  listWhitelistVaultKeys,
  subscriptionWhitelistEntriesForUser,
  type WhitelistSubscriptionEntry,
} from "./whitelistVaultDb.js";

export type SubscriptionCatalogPrecomputed = {
  vaultSettings?: ConfigVaultSettings;
  vaultKeys?: VlessKeyRow[];
  deployedServers?: ServerRow[];
  cascadeEntries?: CascadeSubscriptionEntry[];
  autoSpeedLink?: ConfigVaultSubscriptionLink | null;
  vaultLinks?: ConfigVaultSubscriptionLink[];
  wlEntries?: WhitelistSubscriptionEntry[];
};
import {
  AUTO_SPEED_ENTRY_KEY,
  makeVpnEntryKey,
  normalizeVpnEntryOrder,
  parseVpnEntryKey,
  vlessIdsFromEntryOrder,
} from "./vpnDisplayOrder.js";
import { reorderIdsByTemplate } from "./panelSettingsTypes.js";
import { getPanelSettings } from "./panelSettings.js";

export function isPanelServerEntryKey(key: string): boolean {
  return key.startsWith("vless:") || key.startsWith("hy2:");
}

export function isCascadeEntryKey(key: string): boolean {
  return key.startsWith("cascade:");
}

/** Каталог всех элементов «Отображение VPN». */
export function listGlobalVpnDisplayAvailableKeys(): string[] {
  const keys: string[] = [];
  for (const s of listDeployedServers()) {
    if (s.vless_in_subscriptions === 1) {
      keys.push(makeVpnEntryKey("vless", s.id));
    }
    if (s.hysteria2_deployed === 1 && s.hysteria2_in_subscriptions === 1) {
      keys.push(makeVpnEntryKey("hy2", s.id));
    }
  }
  const vaultSettings = getConfigVaultSettings();
  const allVaultKeys = listConfigVaultKeys();
  for (const kind of listActiveCascadeKinds(vaultSettings, allVaultKeys)) {
    keys.push(makeVpnEntryKey("cascade", kind));
  }
  if (
    vaultSettings.auto_fastest_enabled === true &&
    selectFastestVaultKeyForAutoSpeed(allVaultKeys, vaultSettings)
  ) {
    keys.push(AUTO_SPEED_ENTRY_KEY);
  }
  if (!shouldHideDirectVaultKeysForCascade(vaultSettings)) {
    for (const k of getEffectiveSubscriptionVaultKeys(vaultSettings)) {
      keys.push(makeVpnEntryKey("vault", k.id));
    }
  }
  for (const k of listWhitelistVaultKeys()) {
    if (!k.active || k.removed_from_subscriptions) continue;
    keys.push(makeVpnEntryKey("whitelist", k.id));
  }
  for (const k of allVaultKeys) {
    if (!k.whitelist_only || !k.active || !k.added_to_subscriptions || k.auto_removed_from_subs) continue;
    keys.push(makeVpnEntryKey("whitelist", 1_000_000 + k.id));
  }
  return keys;
}

export function listVpnDisplayAvailableKeysForUser(
  user: UserRow,
  pre?: SubscriptionCatalogPrecomputed,
): string[] {
  const keys: string[] = [];
  const deployedServers = pre?.deployedServers ?? listDeployedServers();
  const serverIds = new Set(user.subscription_server_ids ?? []);
  for (const s of deployedServers) {
    if (!serverIds.has(s.id)) continue;
    if (s.vless_in_subscriptions === 1) {
      keys.push(makeVpnEntryKey("vless", s.id));
    }
    if (s.hysteria2_deployed === 1 && s.hysteria2_in_subscriptions === 1) {
      keys.push(makeVpnEntryKey("hy2", s.id));
    }
  }
  const vaultSettings = pre?.vaultSettings ?? getConfigVaultSettings();
  if (pre?.cascadeEntries) {
    for (const cEntry of pre.cascadeEntries) {
      keys.push(cEntry.entryKey);
    }
  } else if (isCascadeActiveForSubscriptions(vaultSettings) && resolveCascadeBridgeTarget(vaultSettings.cascade)) {
    for (const kind of listActiveCascadeKinds(vaultSettings, pre?.vaultKeys)) {
      keys.push(makeVpnEntryKey("cascade", kind));
    }
  }
  if (vaultSettings.auto_fastest_enabled === true) {
    const autoSpeedLink =
      pre?.autoSpeedLink !== undefined
        ? pre.autoSpeedLink
        : buildAutoSpeedSubscriptionLinkForUser(user, vaultSettings, pre?.vaultKeys);
    if (autoSpeedLink) {
      keys.push(AUTO_SPEED_ENTRY_KEY);
    }
  }
  if (!shouldHideDirectVaultKeysForCascade(vaultSettings)) {
    const vaultLinks = pre?.vaultLinks ?? configVaultLinksForUser(user, vaultSettings);
    for (const link of vaultLinks) {
      keys.push(makeVpnEntryKey("vault", link.vault_key_id));
    }
  }
  const wlEntries = pre?.wlEntries ?? subscriptionWhitelistEntriesForUser(user);
  for (const e of wlEntries) {
    keys.push(makeVpnEntryKey("whitelist", e.key_id));
  }
  for (const x of user.extra_vless_links ?? []) {
    const id = String(x.id ?? "").trim();
    const uri = String(x.uri ?? "").trim();
    if (!id || !uri) continue;
    keys.push(makeVpnEntryKey("extra", id));
  }
  return keys;
}

/**
 * Выравнивает слоты хранилища (vault:*) в порядке отображения:
 * Если в сохранённом порядке есть слоты vault:*, они заполняются самыми быстрыми
 * доступными ключами хранилища по порядку (1-й слот -> самый быстрый, 2-й -> второй и т.д.).
 * Лишние слоты (если доступных ключей меньше) отбрасываются.
 * Затем normalizeVpnEntryOrder аккуратно дописывает оставшиеся доступные ключи.
 */
export function alignVaultEntriesByFastest(order: string[], available: string[]): string[] {
  const vaultAvailable = available.filter((k) => k.startsWith("vault:"));
  if (vaultAvailable.length === 0) {
    return order.filter((k) => !k.startsWith("vault:"));
  }
  let vaultIdx = 0;
  return order
    .map((k) => {
      if (k.startsWith("vault:")) {
        if (vaultIdx < vaultAvailable.length) {
          return vaultAvailable[vaultIdx++];
        }
        return null;
      }
      return k;
    })
    .filter((k): k is string => Boolean(k));
}

export function isVpnEntryAi(key: string, user?: UserRow): boolean {
  return createAiEntryPredicate(user)(key);
}

function createAiEntryPredicate(
  user?: UserRow,
  pre?: SubscriptionCatalogPrecomputed,
): (key: string) => boolean {
  let vaultKeyById: Map<number, VlessKeyRow> | null = pre?.vaultKeys
    ? new Map(pre.vaultKeys.map((k) => [k.id, k]))
    : null;
  let vaultLinkById: Map<number, ConfigVaultSubscriptionLink> | null = pre?.vaultLinks
    ? new Map(pre.vaultLinks.map((x) => [x.vault_key_id, x]))
    : null;
  let deployedById: Map<number, ServerRow> | null = pre?.deployedServers
    ? new Map(pre.deployedServers.map((s) => [s.id, s]))
    : null;
  let wlNameById: Map<number, string> | null = null;

  return (key: string): boolean => {
    const p = parseVpnEntryKey(key);
    if (!p) return false;
    if (p.kind === "cascade") {
      return p.id === "ai";
    }
    if (p.kind === "auto_speed") {
      return false;
    }
    if (p.kind === "vault") {
      const id = Math.floor(Number(p.id));
      const k = vaultKeyById ? vaultKeyById.get(id) : getConfigVaultKey(id);
      if (k && (k.gemini_available || k.name?.includes("+AI"))) return true;
      if (user) {
        if (!vaultLinkById) {
          vaultLinkById = new Map(
            configVaultLinksForUser(user, pre?.vaultSettings).map((x) => [x.vault_key_id, x]),
          );
        }
        const link = vaultLinkById.get(id);
        if (link && (link.name?.includes("+AI") || link.uri?.includes("+AI"))) return true;
      }
      return false;
    }
    if (p.kind === "vless" || p.kind === "hy2") {
      const id = Math.floor(Number(p.id));
      if (!deployedById) {
        deployedById = new Map(listDeployedServers().map((srv) => [srv.id, srv]));
      }
      const s = deployedById.get(id);
      return Boolean(s && s.name?.includes("+AI"));
    }
    if (p.kind === "whitelist") {
      const id = Math.floor(Number(p.id));
      if (!wlNameById) {
        wlNameById = new Map(listWhitelistVaultKeys().map((w) => [w.id, w.name ?? ""]));
      }
      const name = wlNameById.get(id) ?? "";
      return name.includes("+AI");
    }
    return false;
  };
}

/**
 * Закрепляет каскадный «Авто» (cascade:auto — самый быстрый конфиг на текущий момент) самым первым (#1),
 * затем закреплённые серверы панели (vless/hy2),
 * сразу после них — каскадные KK-DEMO-VPN (сначала +AI, затем основной),
 * а остальные (конфиг-хранилище, БС, доп.) располагает после них (+AI первыми среди динамических).
 */
export function enforcePanelServersPinnedFirst(
  order: string[],
  user?: UserRow,
  pre?: SubscriptionCatalogPrecomputed,
): string[] {
  const cascadeAuto: string[] = [];
  const autoSpeed: string[] = [];
  const pinnedServers: string[] = [];
  const cascadeAi: string[] = [];
  const cascadeOther: string[] = [];
  const aiDynamic: string[] = [];
  const otherDynamic: string[] = [];
  const isAi = createAiEntryPredicate(user, pre);

  for (const k of order) {
    if (k === "cascade:auto") {
      cascadeAuto.push(k);
    } else if (k === AUTO_SPEED_ENTRY_KEY) {
      autoSpeed.push(k);
    } else if (isPanelServerEntryKey(k)) {
      pinnedServers.push(k);
    } else if (isCascadeEntryKey(k)) {
      if (k === "cascade:ai") cascadeAi.push(k);
      else cascadeOther.push(k);
    } else if (isAi(k)) {
      aiDynamic.push(k);
    } else {
      otherDynamic.push(k);
    }
  }
  const base = [...cascadeAuto, ...pinnedServers, ...cascadeAi, ...cascadeOther, ...aiDynamic, ...otherDynamic];
  if (autoSpeed.length > 0) {
    const insertAt = Math.min(1, base.length);
    return [...base.slice(0, insertAt), ...autoSpeed, ...base.slice(insertAt)];
  }
  return base;
}

function applySubscriptionVaultLimit(
  order: string[],
  vaultSettings: ConfigVaultSettings,
  autoSpeedKeyId?: number | null,
): string[] {
  // Исключаем прямые vault:<id>, если этот же ключ уже выдан через каскад как cascade:key-<id>
  // или через авто-слот AUTO-SPEED (без дублей в подписке).
  const excludedVaultIds = new Set<number>();
  for (const key of order) {
    if (key.startsWith("cascade:key-")) {
      const id = Math.floor(Number(key.slice("cascade:key-".length)));
      if (Number.isFinite(id) && id > 0) excludedVaultIds.add(id);
    }
  }
  if (autoSpeedKeyId && autoSpeedKeyId > 0 && order.includes(AUTO_SPEED_ENTRY_KEY)) {
    excludedVaultIds.add(autoSpeedKeyId);
  }
  const deduped =
    excludedVaultIds.size > 0
      ? order.filter((key) => {
          if (!key.startsWith("vault:")) return true;
          const id = Math.floor(Number(key.slice("vault:".length)));
          return !excludedVaultIds.has(id);
        })
      : order;

  const limit =
    vaultSettings.fastest_mode_enabled !== false &&
    vaultSettings.fastest_limit != null &&
    vaultSettings.fastest_limit > 0
      ? vaultSettings.fastest_limit
      : 0;
  if (limit <= 0) return deduped;
  const pinnedCount = deduped.filter(isPanelServerEntryKey).length;
  const cascadeCount = deduped.filter(isCascadeEntryKey).length;
  const autoSpeedCount = deduped.includes(AUTO_SPEED_ENTRY_KEY) ? 1 : 0;
  const maxVault = Math.max(0, limit - pinnedCount - cascadeCount - autoSpeedCount);
  let vaultSeen = 0;
  return deduped.filter((key) => {
    if (!key.startsWith("vault:")) return true;
    if (vaultSeen >= maxVault) return false;
    vaultSeen += 1;
    return true;
  });
}

export function resolveVpnDisplayEntryOrderForUser(
  user: UserRow,
  pre?: SubscriptionCatalogPrecomputed,
): string[] {
  const vaultSettings = pre?.vaultSettings ?? getConfigVaultSettings();
  const autoSpeedLink =
    pre?.autoSpeedLink !== undefined
      ? pre.autoSpeedLink
      : buildAutoSpeedSubscriptionLinkForUser(user, vaultSettings, pre?.vaultKeys);
  const effectivePre: SubscriptionCatalogPrecomputed = { ...pre, vaultSettings, autoSpeedLink };
  const available = listVpnDisplayAvailableKeysForUser(user, effectivePre);
  const custom = Array.isArray(user.subscription_entry_order) ? user.subscription_entry_order : [];
  const rawOrder = custom.length > 0 ? custom : (getPanelSettings().vpnDisplay?.entryOrder ?? []);

  let normalized: string[];
  if (vaultSettings.fastest_mode_enabled) {
    const aligned = alignVaultEntriesByFastest(rawOrder, available);
    normalized = normalizeVpnEntryOrder(aligned, available);
  } else {
    normalized = normalizeVpnEntryOrder(rawOrder, available);
  }

  return applySubscriptionVaultLimit(
    enforcePanelServersPinnedFirst(normalized, user, effectivePre),
    vaultSettings,
    autoSpeedLink?.vault_key_id ?? null,
  );
}

export function normalizeGlobalVpnDisplayEntryOrder(order: unknown): string[] {
  const vaultSettings = getConfigVaultSettings();
  const available = listGlobalVpnDisplayAvailableKeys();
  const raw = Array.isArray(order) ? order.map(String) : [];
  const aligned = vaultSettings.fastest_mode_enabled
    ? alignVaultEntriesByFastest(raw, available)
    : raw;
  const normalized = normalizeVpnEntryOrder(aligned, available);
  const fastestKey = selectFastestVaultKeyForAutoSpeed(listConfigVaultKeys(), vaultSettings);
  return applySubscriptionVaultLimit(
    enforcePanelServersPinnedFirst(normalized),
    vaultSettings,
    fastestKey?.id ?? null,
  );
}

export function applyVpnDisplayOrderToAllUsers(templateOrder: string[]): { updated_users: number } {
  let updated = 0;
  const template = normalizeGlobalVpnDisplayEntryOrder(templateOrder);
  const vlessTemplate = vlessIdsFromEntryOrder(template);
  for (const u of listUsers()) {
    if (u.is_test_subscription === 1) continue;
    const available = listVpnDisplayAvailableKeysForUser(u);
    const nextEntry = normalizeVpnEntryOrder(template, available);
    const nextServers = reorderIdsByTemplate(u.subscription_server_ids ?? [], vlessTemplate);
    const prevEntry = u.subscription_entry_order ?? [];
    const sameEntry =
      prevEntry.length === nextEntry.length && prevEntry.every((k, i) => k === nextEntry[i]);
    const curServers = u.subscription_server_ids ?? [];
    const sameServers =
      nextServers.length === curServers.length && nextServers.every((id, i) => id === curServers[i]);
    if (sameEntry && sameServers) continue;
    updateUserRow(u.id, {
      subscription_entry_order: nextEntry,
      subscription_server_ids: nextServers,
    });
    updated += 1;
  }
  return { updated_users: updated };
}

export type VpnDisplayCatalogItem = {
  key: string;
  kind: "vless" | "hy2" | "cascade" | "auto_speed" | "vault" | "whitelist" | "extra";
  id: number | string;
  title: string;
  subtitle: string;
  badge: string;
};

export function buildVpnDisplayCatalogItems(
  keys: string[],
  opts?: { user?: UserRow | null },
): VpnDisplayCatalogItem[] {
  const servers = new Map(listDeployedServers().map((s) => [s.id, s]));
  const vaultSettings = getConfigVaultSettings();
  const cascadeTarget = resolveCascadeBridgeTarget(vaultSettings.cascade);
  const extrasById = new Map(
    (opts?.user?.extra_vless_links ?? [])
      .filter((x) => String(x.id ?? "").trim() && String(x.uri ?? "").trim())
      .map((x) => [String(x.id).trim(), x] as const),
  );
  const out: VpnDisplayCatalogItem[] = [];
  for (const key of keys) {
    const p = parseVpnEntryKey(key);
    if (!p) continue;
    if (p.kind === "vless" || p.kind === "hy2") {
      const sid = Math.floor(Number(p.id));
      const s = servers.get(sid);
      if (!s) continue;
      const port = p.kind === "hy2" ? s.hysteria2_port || 36712 : s.vless_port || 443;
      const cascadedPanel =
        s.cascade_via_bridge === 1 && vaultSettings.cascade.enabled
          ? listCascadePanelServers(vaultSettings.cascade).find((x) => x.server.id === sid)
          : undefined;
      const isCascadedVless = p.kind === "vless" && Boolean(cascadedPanel);
      const isCascadedHy2 = p.kind === "hy2" && Boolean(cascadedPanel?.hy2Port);
      const isCascaded = isCascadedVless || isCascadedHy2;
      const displayHost = isCascaded ? cascadeTarget?.host || vaultSettings.cascade.host || s.host : s.host;
      const displayPort = isCascadedVless
        ? cascadedPanel!.port
        : isCascadedHy2
          ? cascadedPanel!.hy2Port!
          : port;
      const displayTitle = isCascaded
        ? isCascadedHy2
          ? `${cascadedPanel!.label} HY2`
          : cascadedPanel!.label
        : s.name || `Сервер #${s.id}`;
      out.push({
        key: p.key,
        kind: p.kind,
        id: sid,
        title: displayTitle,
        subtitle: `${displayHost}:${displayPort}`,
        badge: isCascadedHy2
          ? "KK HY2"
          : isCascadedVless
            ? "KK VLESS"
            : p.kind === "hy2"
              ? "HY2"
              : "VLESS",
      });
      continue;
    }
    if (p.kind === "cascade") {
      const c = vaultSettings.cascade;
      const host = cascadeTarget?.host || c.host || "РУ-мост";
      const sidStr = String(p.id);
      if (sidStr.startsWith("srv-")) {
        const panel = listCascadePanelServers(c).find((x) => x.kind === sidStr);
        out.push({
          key: p.key,
          kind: "cascade",
          id: sidStr,
          title: panel ? panel.label : `KK-${sidStr}`,
          subtitle: `${host}:${panel?.port ?? c.main_port}`,
          badge: "KK Сервер",
        });
        continue;
      }
      if (sidStr.startsWith("key-")) {
        const trial = listCascadeTrialEntries(vaultSettings).find((x) => x.kind === sidStr);
        out.push({
          key: p.key,
          kind: "cascade",
          id: sidStr,
          title: trial ? trial.label : `KK-${sidStr}`,
          subtitle: `${host}:${trial?.port ?? c.main_port}`,
          badge: trial?.isAi ? "KK +AI" : "KK Каскад",
        });
        continue;
      }
      if (sidStr === "auto") {
        const port = c.auto_port || 8442;
        const title = String(c.auto_label ?? "").trim() || "🇪🇺 ⚡ KK-Auto";
        out.push({
          key: p.key,
          kind: "cascade",
          id: "auto",
          title,
          subtitle: `${host}:${port}`,
          badge: "KK Авто",
        });
        continue;
      }
      const isAi = p.id === "ai";
      const port = isAi ? c.ai_port : c.main_port;
      const brand = publicBrandName("VPN");
      const title = isAi
        ? ensureKkPanelLabel(c.ai_label, `🇷🇺 ✨ KK-${brand} +AI`)
        : ensureKkPanelLabel(c.main_label, `🇷🇺 ⚡ KK-${brand}`);
      out.push({
        key: p.key,
        kind: "cascade",
        id: sidStr,
        title,
        subtitle: `${host}:${port}`,
        badge: isAi ? "KK +AI" : "KK Каскад",
      });
      continue;
    }
    if (p.kind === "auto_speed") {
      const fastestKey = selectFastestVaultKeyForAutoSpeed(
        listConfigVaultKeys(),
        vaultSettings,
        opts?.user ?? undefined,
      );
      const lat = fastestKey ? effectiveVaultKeyLatency(fastestKey) : null;
      out.push({
        key: p.key,
        kind: "auto_speed",
        id: "auto",
        title: AUTO_SPEED_DISPLAY_LABEL,
        subtitle: fastestKey
          ? `${fastestKey.name}${lat != null ? ` · ${lat} мс` : ""}`
          : "Автовыбор самого быстрого конфига",
        badge: "AUTO-SPEED",
      });
      continue;
    }
    if (p.kind === "vault") {
      const vid = Math.floor(Number(p.id));
      const k = getConfigVaultKey(vid);
      if (!k || isKeyInCascadeOnlyGroup(k)) continue;
      out.push({
        key: p.key,
        kind: "vault",
        id: vid,
        title: k.name,
        subtitle: k.masked_uri || "конфиг",
        badge: "Конфиг",
      });
      continue;
    }
    if (p.kind === "extra") {
      const x = extrasById.get(String(p.id));
      if (!x) continue;
      const title = (x.label || "Доп. ключ").trim() || "Доп. ключ";
      out.push({
        key: p.key,
        kind: "extra",
        id: String(p.id),
        title,
        subtitle: String(x.uri).slice(0, 64),
        badge: "Доп.",
      });
      continue;
    }
    const wid = Math.floor(Number(p.id));
    const k = getWhitelistVaultKey(wid);
    if (!k) continue;
    out.push({
      key: p.key,
      kind: "whitelist",
      id: wid,
      title: k.name,
      subtitle: k.masked_uri || "белый список",
      badge: "БС",
    });
  }
  return out;
}
