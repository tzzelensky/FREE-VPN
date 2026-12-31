import { buildHysteria2UriForUser } from "./hysteria2Link.js";
import {
  buildAutoSpeedSubscriptionLinkForUser,
  configVaultLinksForUser,
  getConfigVaultSettings,
  listConfigVaultKeys,
  type ConfigVaultSubscriptionLink,
} from "./configVaultDb.js";
import type { ConfigVaultSettings, VlessKeyRow } from "./configVaultTypes.js";
import {
  buildCascadeEntriesForUser,
  buildCascadedPanelHy2EntryForUser,
  buildCascadedPanelVlessEntryForUser,
  listCascadePanelServers,
  shouldHideDirectVaultKeysForCascade,
  type CascadeEntryKind,
  type CascadePanelServerEntry,
  type CascadeSubscriptionEntry,
} from "./configVaultCascade.js";
import {
  applyUserRemarkToProxyUri,
  defaultNameFromUri,
  isClientJsonProfileUri,
  parseProxyUri,
} from "./configVaultUri.js";
import {
  getWhitelistAccessState,
  subscriptionWhitelistEntriesForUser,
  type WhitelistSubscriptionEntry,
} from "./whitelistVaultDb.js";
import {
  getServerSubscriptionSettings,
  listDeployedServers,
  serversForUserSubscription,
  userHasActiveSubscription,
  type ServerRow,
  type UserRow,
} from "./db.js";
import { getHappWhitelistSubscriptionLine } from "./happWhitelistLine.js";
import { buildVlessUriFromSubscriptionSettings } from "./vlessLink.js";
import {
  resolveVpnDisplayEntryOrderForUser,
  type SubscriptionCatalogPrecomputed,
} from "./vpnDisplayCatalog.js";
import { parseVpnEntryKey } from "./vpnDisplayOrder.js";
import { whitelistOfferNoticeUriForUser } from "./whitelistOfferSubscription.js";

export type PreparedUserSubscription = SubscriptionCatalogPrecomputed & {
  vaultSettings: ConfigVaultSettings;
  vaultKeys: VlessKeyRow[];
  deployedServers: ServerRow[];
  cascadePanelServers: CascadePanelServerEntry[];
  cascadeEntries: CascadeSubscriptionEntry[];
  autoSpeedLink: ConfigVaultSubscriptionLink | null;
  vaultLinks: ConfigVaultSubscriptionLink[];
  wlEntries: WhitelistSubscriptionEntry[];
  entryOrder: string[];
};

export function prepareUserSubscription(user: UserRow): PreparedUserSubscription {
  const vaultSettings = getConfigVaultSettings();
  const vaultKeys = listConfigVaultKeys();
  const deployedServers = listDeployedServers();
  const cascadePanelServers = listCascadePanelServers(vaultSettings.cascade, deployedServers);
  const cascadeEntries = buildCascadeEntriesForUser(user, vaultSettings, vaultKeys, cascadePanelServers);
  const autoSpeedLink = buildAutoSpeedSubscriptionLinkForUser(user, vaultSettings, vaultKeys);
  const vaultLinks = configVaultLinksForUser(user, vaultSettings, vaultKeys);
  const wlEntries = subscriptionWhitelistEntriesForUser(user);
  const entryOrder = resolveVpnDisplayEntryOrderForUser(user, {
    vaultSettings,
    vaultKeys,
    deployedServers,
    cascadeEntries,
    autoSpeedLink,
    vaultLinks,
    wlEntries,
  });
  return {
    vaultSettings,
    vaultKeys,
    deployedServers,
    cascadePanelServers,
    cascadeEntries,
    autoSpeedLink,
    vaultLinks,
    wlEntries,
    entryOrder,
  };
}

function vlessUriForRow(user: UserRow, r: ServerRow): string {
  const settings = getServerSubscriptionSettings(r);
  return buildVlessUriFromSubscriptionSettings(r, user, settings);
}

/** Ключ для дедупликации: один host+port+uuid = одна строка (фрагмент #… не учитываем). */
function subscriptionUriIdentityKey(uri: string): string {
  const trimmed = uri.trim();
  if (!trimmed) return "";
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("happ://")) return lower;
  const parsed = parseProxyUri(trimmed);
  if (parsed) {
    const net = (parsed.network || "tcp").toLowerCase();
    return `${net}:${parsed.uuid.toLowerCase()}@${parsed.address.toLowerCase()}:${parsed.port}`;
  }
  return lower;
}

function appendUniqueSubscriptionUris(out: string[], seen: Set<string>, uris: string[]): void {
  for (const raw of uris) {
    const uri = raw.trim();
    const key = subscriptionUriIdentityKey(uri);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(uri);
  }
}

/**
 * Строки подписки в порядке vpnDisplay / subscription_entry_order:
 * vless, hy2, trojan, vault, whitelist + extras в конце + happ-хвост БС при необходимости.
 */
export function subscriptionVlessLinksForUser(user: UserRow, prepared?: PreparedUserSubscription): string[] {
  const pre = prepared ?? prepareUserSubscription(user);
  const seen = new Set<string>();
  const out: string[] = [];
  const offerUri = whitelistOfferNoticeUriForUser(user);
  if (offerUri) appendUniqueSubscriptionUris(out, seen, [offerUri]);
  const servers = new Map(pre.deployedServers.map((s) => [s.id, s]));
  const cascadeById = new Map(pre.cascadeEntries.map((x) => [x.id, x]));
  const vaultById = new Map(pre.vaultLinks.map((x) => [x.vault_key_id, x]));
  const wlById = new Map(pre.wlEntries.map((x) => [x.key_id, x]));
  const extraById = new Map(
    (user.extra_vless_links ?? [])
      .filter((x) => String(x.id ?? "").trim() && String(x.uri ?? "").trim())
      .map((x) => [String(x.id).trim(), x] as const),
  );
  const entryOrder = pre.entryOrder;
  const strictCascade = shouldHideDirectVaultKeysForCascade(pre.vaultSettings);
  const pinnedPanelUris = new Set<string>();
  const cascadeUris = new Set<string>();
  let cascadeAutoUri = "";
  let autoSpeedUri = "";

  for (const key of entryOrder) {
    const p = parseVpnEntryKey(key);
    if (!p) continue;
    if (p.kind === "vless") {
      const row = servers.get(Math.floor(Number(p.id)));
      if (!row) continue;
      const cascaded = buildCascadedPanelVlessEntryForUser(
        user,
        row,
        pre.vaultSettings,
        pre.cascadePanelServers,
      );
      if (!cascaded && row.cascade_via_bridge === 1) continue;
      const uri = cascaded ? cascaded.uri : vlessUriForRow(user, row);
      pinnedPanelUris.add(uri.trim());
      appendUniqueSubscriptionUris(out, seen, [uri]);
      continue;
    }
    if (p.kind === "hy2") {
      const row = servers.get(Math.floor(Number(p.id)));
      if (!row || row.hysteria2_deployed !== 1 || row.hysteria2_in_subscriptions !== 1) continue;
      const cascadedHy2 = buildCascadedPanelHy2EntryForUser(
        user,
        row,
        pre.vaultSettings,
        pre.cascadePanelServers,
      );
      if (!cascadedHy2 && row.cascade_via_bridge === 1) continue;
      const uri = cascadedHy2 ? cascadedHy2.uri : buildHysteria2UriForUser(row, user);
      if (uri) {
        pinnedPanelUris.add(uri.trim());
        appendUniqueSubscriptionUris(out, seen, [uri]);
      }
      continue;
    }
    if (p.kind === "cascade") {
      const cEntry = cascadeById.get(String(p.id) as CascadeEntryKind);
      if (cEntry?.uri) {
        const trimmed = cEntry.uri.trim();
        if (p.id === "auto") cascadeAutoUri = trimmed;
        cascadeUris.add(trimmed);
        appendUniqueSubscriptionUris(out, seen, [cEntry.uri]);
      }
      continue;
    }
    if (p.kind === "auto_speed") {
      if (strictCascade) continue;
      if (pre.autoSpeedLink?.uri) {
        const trimmed = pre.autoSpeedLink.uri.trim();
        if (trimmed) {
          autoSpeedUri = trimmed;
          appendUniqueSubscriptionUris(out, seen, [trimmed]);
        }
      }
      continue;
    }
    if (p.kind === "vault") {
      if (strictCascade) continue;
      const link = vaultById.get(Math.floor(Number(p.id)));
      if (link?.uri) appendUniqueSubscriptionUris(out, seen, [link.uri]);
      continue;
    }
    if (p.kind === "whitelist") {
      if (strictCascade) continue;
      const e = wlById.get(Math.floor(Number(p.id)));
      if (!e?.uri || isClientJsonProfileUri(e.uri)) continue;
      appendUniqueSubscriptionUris(out, seen, [e.uri]);
      continue;
    }
    if (p.kind === "extra") {
      if (strictCascade) continue;
      const x = extraById.get(String(p.id));
      if (!x) continue;
      const uri = x.uri.trim();
      if (!uri) continue;
      const base = (x.label || defaultNameFromUri(uri)).trim();
      appendUniqueSubscriptionUris(out, seen, [applyUserRemarkToProxyUri(uri, base, user.name)]);
    }
  }

  // Страховка: доп. ключи, которых нет в entryOrder, всё равно в конец подписки (кроме строгого режима каскада).
  if (!strictCascade) {
    const extras = (user.extra_vless_links ?? [])
      .map((x) => {
        const uri = x.uri.trim();
        if (!uri) return "";
        const base = (x.label || defaultNameFromUri(uri)).trim();
        return applyUserRemarkToProxyUri(uri, base, user.name);
      })
      .filter(Boolean);
    appendUniqueSubscriptionUris(out, seen, extras);
  }

  const prioritizeAi = (list: string[]) => {
    const isUriAi = (uri: string) => {
      try {
        const hash = decodeURIComponent(uri.split("#")[1] || "");
        return hash.includes("+AI") || uri.includes("+AI");
      } catch {
        return uri.includes("+AI");
      }
    };
    const offer = offerUri && list[0] === offerUri ? list.slice(0, 1) : [];
    const rest = offer.length ? list.slice(1) : list;
    // Первым всегда идёт каскадный KK-Auto (если активен), вторым — AUTO-SPEED (если активен), затем серверы панели и остальные.
    const cascadeAuto = cascadeAutoUri ? rest.filter((u) => u === cascadeAutoUri) : [];
    const autoSpeed = autoSpeedUri ? rest.filter((u) => u === autoSpeedUri) : [];
    const pinned = rest.filter((u) => u !== cascadeAutoUri && u !== autoSpeedUri && pinnedPanelUris.has(u));
    const cascade = rest.filter((u) => u !== cascadeAutoUri && u !== autoSpeedUri && !pinnedPanelUris.has(u) && cascadeUris.has(u));
    const cascadeAi = cascade.filter(isUriAi);
    const cascadeOther = cascade.filter((u) => !isUriAi(u));
    const dynamic = rest.filter((u) => u !== cascadeAutoUri && u !== autoSpeedUri && !pinnedPanelUris.has(u) && !cascadeUris.has(u));
    const aiLinks = dynamic.filter(isUriAi);
    const otherLinks = dynamic.filter((u) => !isUriAi(u));
    const base = [...cascadeAuto, ...pinned, ...cascadeAi, ...cascadeOther, ...aiLinks, ...otherLinks];
    const withAutoSpeed =
      autoSpeed.length > 0
        ? [...base.slice(0, Math.min(1, base.length)), ...autoSpeed, ...base.slice(Math.min(1, base.length))]
        : base;
    return [...offer, ...withAutoSpeed];
  };

  if (strictCascade) return prioritizeAi(out);
  if (user.whitelist_happ_enabled !== 1) return prioritizeAi(out);
  if (!userHasActiveSubscription(user) || getWhitelistAccessState(user).status !== "active") return prioritizeAi(out);

  const rows = serversForUserSubscription(user);
  const tail = rows.length ? rows.slice(-4) : [];
  appendUniqueSubscriptionUris(
    out,
    seen,
    tail.map((r) => vlessUriForRow(user, r)),
  );

  const happ = getHappWhitelistSubscriptionLine();
  if (happ) appendUniqueSubscriptionUris(out, seen, [happ]);

  return prioritizeAi(out);
}
