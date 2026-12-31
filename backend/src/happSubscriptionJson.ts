import {
  applyUserRemarkToProxyUri,
  defaultNameFromUri,
  parseProxyUri,
  extractCountryFlag,
  resolveCountryFlag,
  type ParsedVlessParams,
} from "./configVaultUri.js";
import {
  buildCascadedPanelHy2EntryForUser,
  buildCascadedPanelVlessEntryForUser,
  shouldHideDirectVaultKeysForCascade,
  type CascadeEntryKind,
} from "./configVaultCascade.js";
import {
  getServerSubscriptionSettings,
  userAllowedOnServers,
  type ServerRow,
  type UserRow,
} from "./db.js";
import { prepareUserSubscription, type PreparedUserSubscription } from "./subscriptionLinks.js";
import { parseVpnEntryKey } from "./vpnDisplayOrder.js";
import { buildHysteria2UriForUser } from "./hysteria2Link.js";
import { formatSubscriptionNodeName } from "./subscriptionNodeName.js";
import { buildVlessUriFromSubscriptionSettings } from "./vlessLink.js";
import { whitelistOfferNoticeUriForUser } from "./whitelistOfferSubscription.js";
import { buildHappClientDns, buildHappClientRoutingRules } from "./happClientRouting.js";
import { isServiceLabel, publicBrandName } from "./publicBrand.js";
import type { ServerSubscriptionSettings } from "./serverSubscriptionSettings.js";

export function isHappUserAgent(ua: string | undefined | null): boolean {
  return /happ/i.test(String(ua ?? ""));
}

/** Happ и Incy — Xray-клиенты; им нужен JSON с pinnedPeerCertSha256, без allowInsecure. */
export function isXrayJsonSubscriptionClient(
  ua: string | undefined | null,
  xClient?: string | undefined | null,
): boolean {
  if (/happ/i.test(String(ua ?? ""))) return true;
  if (/incy/i.test(String(ua ?? ""))) return true;
  if (/incy/i.test(String(xClient ?? ""))) return true;
  return false;
}

function defaultInbounds(): unknown[] {
  return [
    {
      listen: "127.0.0.1",
      port: 10808,
      protocol: "socks",
      settings: { auth: "noauth", udp: true },
      sniffing: { destOverride: ["http", "tls", "quic"], enabled: true, routeOnly: true },
      tag: "socks",
    },
    {
      listen: "127.0.0.1",
      port: 10809,
      protocol: "http",
      settings: { allowTransparent: false },
      sniffing: { destOverride: ["http", "tls", "quic"], enabled: true, routeOnly: true },
      tag: "http",
    },
  ];
}

function parseExtraObject(raw: string): Record<string, unknown> | undefined {
  const s = String(raw ?? "").trim();
  if (!s) return undefined;
  try {
    const o = JSON.parse(s);
    if (o && typeof o === "object" && !Array.isArray(o)) return o as Record<string, unknown>;
  } catch {
    /* ignore */
  }
  return undefined;
}

function buildVlessOutbound(p: ParsedVlessParams): Record<string, unknown> {
  const stream: Record<string, unknown> = {
    network: p.network || "tcp",
    security: p.security || "none",
  };

  const isReality = p.security === "reality";
  const net = (p.network || "tcp").toLowerCase();

  if (isReality) {
    stream.realitySettings = {
      serverName: p.sni || undefined,
      fingerprint: p.fingerprint || "chrome",
      publicKey: p.publicKey || undefined,
      shortId: p.shortId || undefined,
      spiderX: p.spiderX || undefined,
    };
  } else if (p.security === "tls") {
    const tls: Record<string, unknown> = {
      serverName: p.sni || undefined,
    };
    if (p.fingerprint) tls.fingerprint = p.fingerprint;
    if (p.alpn) tls.alpn = p.alpn.split(",").map((x) => x.trim()).filter(Boolean);
    const pin = String(p.pinnedPeerCertSha256 ?? "")
      .trim()
      .replace(/:/g, "")
      .toLowerCase();
    if (pin) tls.pinnedPeerCertSha256 = pin;
    // allowInsecure удалён в новых ядрах Xray/Happ — не эмитим
    stream.tlsSettings = tls;
  }

  if (net === "ws") {
    stream.wsSettings = {
      path: p.path || "/",
      headers: p.host ? { Host: p.host } : {},
    };
  } else if (net === "grpc") {
    stream.grpcSettings = { serviceName: p.path || "" };
  } else if (net === "xhttp" || net === "splithttp" || net === "httpupgrade") {
    const xhttp: Record<string, unknown> = {
      host: p.host || "",
      mode: p.mode || "auto",
      path: p.path || "",
    };
    const extra = parseExtraObject(p.extra);
    if (extra) xhttp.extra = extra;
    stream.xhttpSettings = xhttp;
  } else if (net === "tcp" && p.path && !isReality) {
    stream.tcpSettings = {
      header: { type: "http", request: { path: [p.path] } },
    };
  }

  const resolvedFlow =
    p.flow ||
    (isReality && net === "tcp"
      ? "xtls-rprx-vision"
      : "");

  return {
    protocol: "vless",
    settings: {
      vnext: [
        {
          address: p.address,
          port: p.port,
          users: [
            {
              encryption: p.encryption || "none",
              flow: resolvedFlow,
              id: p.uuid,
            },
          ],
        },
      ],
    },
    streamSettings: stream,
    tag: "proxy",
  };
}

/** Outbound Hysteria2 для Happ/Xray (protocol hysteria, version 2). */
function buildHysteria2Outbound(p: ParsedVlessParams): Record<string, unknown> {
  const tls: Record<string, unknown> = {
    serverName: p.sni || undefined,
    alpn: ["h3"],
  };
  if (p.fingerprint) tls.fingerprint = p.fingerprint;
  // allowInsecure удалён в Xray (2026-06-01) — только pin сертификата
  const pin = String(p.pinnedPeerCertSha256 ?? "")
    .trim()
    .replace(/:/g, "")
    .toLowerCase();
  if (pin) tls.pinnedPeerCertSha256 = pin;
  const hysteriaSettings: Record<string, unknown> = {
    version: 2,
    auth: p.uuid,
  };
  if (p.obfs === "salamander" && p.obfsPassword) {
    hysteriaSettings.obfs = p.obfsPassword;
    hysteriaSettings.obfsType = "salamander";
  }
  const settings: Record<string, unknown> = {
    version: 2,
    address: p.address,
    port: p.port,
  };
  if (p.mport) {
    settings.ports = p.mport;
  }
  return {
    protocol: "hysteria",
    settings,
    streamSettings: {
      network: "hysteria",
      security: "tls",
      hysteriaSettings,
      tlsSettings: tls,
    },
    tag: "proxy",
  };
}

function buildTrojanOutbound(p: ParsedVlessParams): Record<string, unknown> {
  const tls: Record<string, unknown> = {
    serverName: p.sni || undefined,
    fingerprint: p.fingerprint || "chrome",
  };
  const pin = String(p.pinnedPeerCertSha256 ?? "")
    .trim()
    .replace(/:/g, "")
    .toLowerCase();
  if (pin) tls.pinnedPeerCertSha256 = pin;
  const streamSettings: Record<string, unknown> = {
    network: p.network || "tcp",
    security: p.security || "tls",
    tlsSettings: tls,
  };
  if (p.network === "ws") {
    streamSettings.wsSettings = {
      path: p.path || "/trojan-ws",
      headers: p.host ? { Host: p.host } : {},
    };
  } else if (p.network === "grpc") {
    streamSettings.grpcSettings = {
      serviceName: p.serviceName || p.path || "trojan-grpc",
      multiMode: true,
    };
  }
  return {
    protocol: "trojan",
    settings: {
      servers: [
        {
          address: p.address,
          port: p.port,
          password: p.uuid,
        },
      ],
    },
    streamSettings,
    tag: "proxy",
  };
}

/**
 * Эффективные поля field-правила маршрутизации в Xray. Правило хотя бы с одним из них
 * валидно; иначе новые ядра (Happ) падают с "this rule has no effective fields".
 */
const XRAY_RULE_EFFECTIVE_FIELDS = [
  "domain",
  "ip",
  "port",
  "sourcePort",
  "network",
  "sourceIp",
  "user",
  "inboundTag",
  "protocol",
  "attrs",
] as const;

function ruleHasEffectiveFields(rule: Record<string, unknown>): boolean {
  for (const f of XRAY_RULE_EFFECTIVE_FIELDS) {
    const v = rule[f];
    if (v == null) continue;
    if (Array.isArray(v) && v.length === 0) continue;
    if (typeof v === "string" && !v.trim()) continue;
    return true;
  }
  return false;
}

/**
 * Вырезает правила маршрутизации без эффективных полей (в т.ч. старые catch-all
 * { type: "field", outboundTag } из сохранённых client_json) — иначе Xray в Happ
 * отклоняет весь профиль: "app/router: this rule has no effective fields".
 */
export function stripIneffectiveRoutingRules(profile: Record<string, unknown>): Record<string, unknown> {
  const routing = profile.routing && typeof profile.routing === "object" && !Array.isArray(profile.routing)
    ? (profile.routing as Record<string, unknown>)
    : null;
  if (!routing || !Array.isArray(routing.rules)) return profile;
  const rules = routing.rules.filter(
    (r): r is Record<string, unknown> => Boolean(r) && typeof r === "object" && !Array.isArray(r) && ruleHasEffectiveFields(r),
  );
  if (rules.length !== routing.rules.length) {
    profile.routing = { ...routing, rules };
  }
  return profile;
}

/**
 * Валидация и нормализация профиля Xray для Happ/Incy:
 * 1. Для VLESS + Reality + TCP: Xray строго требует flow: "xtls-rprx-vision" и uTLS fingerprint (chrome).
 *    Без xtls-rprx-vision сервер сбрасывает TCP Reality соединение (статус "н/д" в клиенте).
 * 2. Очищает повреждённый tcpSettings.header (type: http) для Reality (Reality несовместим с http-заголовками TCP).
 * 3. Убирает field-правила маршрутизации без эффективных полей — новые ядра Xray (Happ)
 *    отклоняют такой профиль целиком ("this rule has no effective fields").
 */
export function sanitizeHappProfileForReality(profile: Record<string, unknown>): Record<string, unknown> {
  stripIneffectiveRoutingRules(profile);
  const outbounds = Array.isArray(profile.outbounds) ? profile.outbounds : [];
  for (const rawOut of outbounds) {
    if (!rawOut || typeof rawOut !== "object") continue;
    const out = rawOut as Record<string, unknown>;
    const proto = String(out.protocol ?? "").toLowerCase();
    const stream = (out.streamSettings && typeof out.streamSettings === "object" ? out.streamSettings : null) as Record<string, unknown> | null;
    const sec = String(stream?.security ?? "").toLowerCase();
    const net = String(stream?.network ?? "tcp").toLowerCase();

    if (proto === "vless" && sec === "reality") {
      if (stream) {
        const rs = (stream.realitySettings && typeof stream.realitySettings === "object"
          ? { ...(stream.realitySettings as Record<string, unknown>) }
          : {}) as Record<string, unknown>;
        if (!rs.fingerprint) {
          rs.fingerprint = "chrome";
        }
        stream.realitySettings = rs;

        if (net === "tcp" && stream.tcpSettings) {
          delete stream.tcpSettings;
        }
      }

      const settings = (out.settings && typeof out.settings === "object" ? out.settings : null) as Record<string, unknown> | null;
      const vnextArr = Array.isArray(settings?.vnext) ? settings!.vnext : [];
      if (net === "tcp") {
        for (const rawVnext of vnextArr) {
          if (!rawVnext || typeof rawVnext !== "object") continue;
          const vnext = rawVnext as Record<string, unknown>;
          const usersArr = Array.isArray(vnext.users) ? vnext.users : [];
          for (const rawUser of usersArr) {
            if (!rawUser || typeof rawUser !== "object") continue;
            const u = rawUser as Record<string, unknown>;
            if (!u.flow || u.flow === "") {
              u.flow = "xtls-rprx-vision";
            }
          }
        }
      } else {
        // Для не-TCP Reality (xhttp, ws, grpc) flow xtls-rprx-vision строго запрещён ядром Xray
        for (const rawVnext of vnextArr) {
          if (!rawVnext || typeof rawVnext !== "object") continue;
          const vnext = rawVnext as Record<string, unknown>;
          const usersArr = Array.isArray(vnext.users) ? vnext.users : [];
          for (const rawUser of usersArr) {
            if (!rawUser || typeof rawUser !== "object") continue;
            const u = rawUser as Record<string, unknown>;
            if (u.flow === "xtls-rprx-vision") {
              u.flow = "";
            }
          }
        }
      }
    }
  }

  // Защита от сломанного отображения флагов (??) в Happ на Android:
  // Если у профиля имя начинается с вопросительных знаков (??) или нет флага у DEMO-VPN, заменяем на флаг страны
  if (profile.remarks != null) {
    const rem = String(profile.remarks).trim();
    if (/^[\[(]?[\s?？]+[\])]?/.test(rem) || (!extractCountryFlag(rem) && isServiceLabel(rem))) {
      const cleanBody = rem
        .replace(/^[\[(]?[\s?？]+[\])]?\s*/, "")
        .replace(/^[\u{1F1E6}-\u{1F1FF}]{2}\s*/u, "")
        .trim();
      const flag = extractCountryFlag(rem) || resolveCountryFlag(cleanBody) || "🇪🇺";
      profile.remarks = `${flag} ${cleanBody || publicBrandName("VPN")}`.slice(0, 120);
    }
  }

  return profile;
}

/**
 * Профиль Happ из vless:// / trojan:// / hysteria2://.
 * DNS UseIP + block udp/443 + RU→direct — чтобы YouTube шёл по TCP через proxy.
 */
export function shareLinkToHappProfile(
  uri: string,
  opts?: {
    remarks?: string;
    dnsQueryStrategy?: string;
    dnsForceQueryStrategy?: "UseIP" | "UseIPv4" | "UseIPv6" | "UseIPv4v6";
    dnsServers?: string[];
  },
): Record<string, unknown> | null {
  const trimmed = uri.trim();
  if (!trimmed || /^happ:\/\//i.test(trimmed)) return null;
  const isHy = /^hysteria2:\/\//i.test(trimmed) || /^hysteria:\/\//i.test(trimmed);
  const isVless = /^vless:\/\//i.test(trimmed);
  const isTrojan = /^trojan:\/\//i.test(trimmed);
  if (!isHy && !isVless && !isTrojan) return null;
  const p = parseProxyUri(trimmed);
  if (!p) return null;
  const remarks = (opts?.remarks || p.remark || `${p.address}:${p.port}`).slice(0, 120);
  const outbound = isHy ? buildHysteria2Outbound(p) : isTrojan ? buildTrojanOutbound(p) : buildVlessOutbound(p);
  const profile: Record<string, unknown> = {
    dns: buildHappClientDns({
      queryStrategy: opts?.dnsQueryStrategy,
      forceQueryStrategy: opts?.dnsForceQueryStrategy,
      servers: opts?.dnsServers,
    }),
    inbounds: defaultInbounds(),
    outbounds: [
      outbound,
      { protocol: "freedom", settings: { domainStrategy: "UseIPv4" }, tag: "direct" },
      { protocol: "blackhole", tag: "block" },
    ],
    remarks,
    routing: {
      domainMatcher: "hybrid",
      domainStrategy: "AsIs",
      rules: buildHappClientRoutingRules("proxy"),
    },
  };
  return sanitizeHappProfileForReality(profile);
}

/** Panel VLESS → Happ-профиль с DNS из subscription_settings. */
export function happProfileForPanelServer(
  server: ServerRow,
  user: UserRow,
  settings: ServerSubscriptionSettings,
): Record<string, unknown> | null {
  const uri = buildVlessUriFromSubscriptionSettings(server, user, settings);
  return shareLinkToHappProfile(uri, {
    remarks: resolveSubscriptionRemarksSafe(server, settings, user),
    dnsQueryStrategy: settings.dns?.query_strategy,
    dnsServers: settings.dns?.servers,
  });
}

function resolveSubscriptionRemarksSafe(
  server: ServerRow,
  settings: ServerSubscriptionSettings,
  user: UserRow,
): string {
  const raw = String(settings.remarks ?? "").trim();
  if (raw) return formatSubscriptionNodeName(raw, user.name);
  const name = String(server.name ?? "").trim() || server.host;
  return formatSubscriptionNodeName(name, user.name);
}

/**
 * Тело подписки для Happ/Incy: JSON-массив профилей Xray в порядке vpnDisplay.
 * Ключи БС с client_json идут as-is (routing + xhttp.extra сохраняются).
 *
 * Важно: если `shareLinks` пустой (истечение / лимит устройств / отключение),
 * не пересобираем узлы из каталога — иначе клиент снова получит рабочие конфиги.
 */
export function buildHappJsonSubscriptionBody(
  user: UserRow,
  shareLinks: string[],
  prepared?: PreparedUserSubscription,
): { contentType: string; body: string } | null {
  if (!userAllowedOnServers(user) || shareLinks.length === 0) {
    return null;
  }
  const pre = prepared ?? prepareUserSubscription(user);
  const strictCascade = shouldHideDirectVaultKeysForCascade(pre.vaultSettings);

  const profiles: Record<string, unknown>[] = [];
  const profileCategories = new WeakMap<
    Record<string, unknown>,
    "auto" | "auto_speed" | "pinned" | "cascade" | "dynamic"
  >();
  const used = new Set<string>();
  const pushProfile = (
    profile: Record<string, unknown> | null,
    dedupeKey?: string,
    category: "auto" | "auto_speed" | "pinned" | "cascade" | "dynamic" = "dynamic",
  ) => {
    if (!profile) return;
    const sanitized = sanitizeHappProfileForReality(profile);
    const key = (dedupeKey || String(sanitized.remarks ?? "")).toLowerCase();
    if (key && used.has(key)) return;
    if (key) used.add(key);
    profileCategories.set(sanitized, category);
    profiles.push(sanitized);
  };

  const offerUri = whitelistOfferNoticeUriForUser(user);
  if (offerUri) pushProfile(shareLinkToHappProfile(offerUri), offerUri);

  const pushExtraProfiles = () => {
    for (const x of user.extra_vless_links ?? []) {
      const uri = String(x.uri ?? "").trim();
      if (!uri) continue;
      const base = (x.label || defaultNameFromUri(uri)).trim();
      const withRemark = applyUserRemarkToProxyUri(uri, base, user.name);
      const profile = shareLinkToHappProfile(withRemark);
      if (profile && x.label) profile.remarks = formatSubscriptionNodeName(x.label, user.name);
      pushProfile(profile, withRemark);
    }
  };

  const entryOrder = pre.entryOrder;
  if (entryOrder.length > 0) {
    const servers = new Map(pre.deployedServers.map((s) => [s.id, s]));
    const cascadeById = new Map(pre.cascadeEntries.map((x) => [x.id, x]));
    const vaultById = new Map(pre.vaultLinks.map((x) => [x.vault_key_id, x]));
    const wlById = new Map(pre.wlEntries.map((x) => [x.key_id, x]));
    const extraById = new Map(
      (user.extra_vless_links ?? [])
        .filter((x) => String(x.id ?? "").trim() && String(x.uri ?? "").trim())
        .map((x) => [String(x.id).trim(), x] as const),
    );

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
        if (cascaded) {
          pushProfile(
            shareLinkToHappProfile(cascaded.uri, {
              remarks: cascaded.displayName,
              dnsForceQueryStrategy: "UseIPv4",
            }),
            cascaded.uri,
            "pinned",
          );
        } else if (row.cascade_via_bridge === 1) {
          continue;
        } else {
          const settings = getServerSubscriptionSettings(row);
          const uri = buildVlessUriFromSubscriptionSettings(row, user, settings);
          pushProfile(happProfileForPanelServer(row, user, settings), uri, "pinned");
        }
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
        if (cascadedHy2) {
          pushProfile(
            shareLinkToHappProfile(cascadedHy2.uri, {
              remarks: cascadedHy2.displayName,
              dnsForceQueryStrategy: "UseIPv4",
            }),
            cascadedHy2.uri,
            "pinned",
          );
        } else if (row.cascade_via_bridge === 1) {
          continue;
        } else {
          const uri = buildHysteria2UriForUser(row, user);
          if (uri) pushProfile(shareLinkToHappProfile(uri, { remarks: `${row.name} HY2` }), uri, "pinned");
        }
        continue;
      }
      if (p.kind === "cascade") {
        const cEntry = cascadeById.get(String(p.id) as CascadeEntryKind);
        if (!cEntry?.uri) continue;
        const profile = shareLinkToHappProfile(cEntry.uri, {
          remarks: cEntry.displayName,
          dnsForceQueryStrategy: "UseIPv4",
        });
        pushProfile(profile, cEntry.uri, p.id === "auto" ? "auto" : "cascade");
        continue;
      }
      if (p.kind === "auto_speed") {
        if (strictCascade) continue;
        const speedLink = pre.autoSpeedLink;
        if (!speedLink?.uri && !speedLink?.client_json) continue;
        if (speedLink.client_json) {
          const clone = { ...speedLink.client_json };
          clone.remarks = speedLink.name || clone.remarks;
          pushProfile(clone, `vault:${speedLink.vault_key_id}`, "auto_speed");
        } else {
          const profile = shareLinkToHappProfile(speedLink.uri, { remarks: speedLink.name });
          pushProfile(profile, speedLink.uri, "auto_speed");
        }
        used.add(`vault:${speedLink.vault_key_id}`);
        continue;
      }
      if (p.kind === "vault") {
        if (strictCascade) continue;
        const link = vaultById.get(Math.floor(Number(p.id)));
        if (!link?.uri && !link?.client_json) continue;
        if (link.client_json) {
          const clone = { ...link.client_json };
          clone.remarks = link.name || clone.remarks;
          pushProfile(clone, `vault:${link.vault_key_id}`);
        } else {
          const profile = shareLinkToHappProfile(link.uri);
          if (profile && link.name) profile.remarks = link.name;
          pushProfile(profile, link.uri);
        }
        continue;
      }
      if (p.kind === "whitelist") {
        if (strictCascade) continue;
        const e = wlById.get(Math.floor(Number(p.id)));
        if (!e) continue;
        if (e.client_json) {
          const clone = { ...e.client_json };
          clone.remarks = e.name || clone.remarks;
          pushProfile(clone, `wl:${e.key_id}`);
        } else {
          const profile = shareLinkToHappProfile(e.uri);
          if (profile && e.name) profile.remarks = e.name;
          pushProfile(profile, e.uri);
        }
        continue;
      }
      if (p.kind === "extra") {
        if (strictCascade) continue;
        const x = extraById.get(String(p.id));
        if (!x) continue;
        const uri = x.uri.trim();
        if (!uri) continue;
        const base = (x.label || defaultNameFromUri(uri)).trim();
        const withRemark = applyUserRemarkToProxyUri(uri, base, user.name);
        const profile = shareLinkToHappProfile(withRemark);
        if (profile && x.label) profile.remarks = formatSubscriptionNodeName(x.label, user.name);
        pushProfile(profile, withRemark);
      }
    }
    // Доп. ключи, не попавшие в order (или дубликаты по dedupe), добираем в конец (кроме строгого режима каскада).
    if (!strictCascade) {
      pushExtraProfiles();
    }
  } else {
    const wl = pre.wlEntries;
    const usedUri = new Set(wl.map((e) => e.uri.trim().toLowerCase()).filter(Boolean));
    const vaultLinks = pre.vaultLinks;
    const vaultByUri = new Map(vaultLinks.map((l) => [l.uri.trim().toLowerCase(), l]));
    // Явный набор URI/endpoint-ключей каскадных узлов (вместо хрупкой проверки подстроки "KK-").
    const cascadeUriSet = new Set<string>();
    const cascadeEndpointSet = new Set<string>();
    const registerCascadeUri = (rawUri: string) => {
      const normalized = rawUri.trim().toLowerCase();
      if (!normalized) return;
      cascadeUriSet.add(normalized);
      const parsed = parseProxyUri(rawUri.trim());
      if (parsed) {
        cascadeEndpointSet.add(
          `${(parsed.protocol || "vless").toLowerCase()}:${parsed.uuid.toLowerCase()}@${parsed.address.toLowerCase()}:${parsed.port}`,
        );
      }
    };
    for (const cEntry of pre.cascadeEntries) {
      registerCascadeUri(cEntry.uri);
    }
    for (const row of pre.deployedServers) {
      if (row.cascade_via_bridge !== 1) continue;
      const cv = buildCascadedPanelVlessEntryForUser(user, row, pre.vaultSettings, pre.cascadePanelServers);
      if (cv) registerCascadeUri(cv.uri);
      const ch = buildCascadedPanelHy2EntryForUser(user, row, pre.vaultSettings, pre.cascadePanelServers);
      if (ch) registerCascadeUri(ch.uri);
    }

    for (const link of shareLinks) {
      const t = link.trim();
      if (!t || t.startsWith("#") || /^happ:\/\//i.test(t)) continue;
      if (usedUri.has(t.toLowerCase())) continue;
      const vault = vaultByUri.get(t.toLowerCase());
      if (vault?.client_json) {
        if (strictCascade) continue;
        const clone = { ...vault.client_json };
        clone.remarks = vault.name || clone.remarks;
        pushProfile(clone, `vault:${vault.vault_key_id}`);
        continue;
      }
      const parsedLink = parseProxyUri(t);
      const endpointKey = parsedLink
        ? `${(parsedLink.protocol || "vless").toLowerCase()}:${parsedLink.uuid.toLowerCase()}@${parsedLink.address.toLowerCase()}:${parsedLink.port}`
        : "";
      const isCascadeLink =
        cascadeUriSet.has(t.toLowerCase()) || (Boolean(endpointKey) && cascadeEndpointSet.has(endpointKey));
      pushProfile(shareLinkToHappProfile(t, isCascadeLink ? { dnsForceQueryStrategy: "UseIPv4" } : undefined), t);
    }

    if (!strictCascade) {
      for (const e of wl) {
        if (e.client_json) {
          const clone = { ...e.client_json };
          clone.remarks = e.name || clone.remarks;
          pushProfile(clone, `wl:${e.key_id}`);
        } else {
          const profile = shareLinkToHappProfile(e.uri);
          if (profile) {
            if (e.name) profile.remarks = e.name;
            pushProfile(profile, e.uri);
          }
        }
      }
    }
  }

  if (!profiles.length) return null;

  // Самым первым идёт каскадный KK-Auto, затем закреплённые серверы панели, затем остальные KK-DEMO-VPN, далее +AI и остальные.
  const isProfileAi = (p: Record<string, unknown>) => {
    return Boolean(typeof p.remarks === "string" && p.remarks.includes("+AI"));
  };
  const firstRemark = profiles.length > 0 && typeof profiles[0].remarks === "string" ? profiles[0].remarks : "";
  const hasOffer = firstRemark.includes("💡");
  const offerProfile = hasOffer ? profiles.slice(0, 1) : [];
  const restProfiles = hasOffer ? profiles.slice(1) : profiles;
  const autoProfiles = restProfiles.filter((p) => profileCategories.get(p) === "auto");
  const autoSpeedProfiles = restProfiles.filter((p) => profileCategories.get(p) === "auto_speed");
  const pinnedProfiles = restProfiles.filter((p) => profileCategories.get(p) === "pinned");
  const cascadeProfiles = restProfiles.filter((p) => profileCategories.get(p) === "cascade");
  const cascadeAi = cascadeProfiles.filter(isProfileAi);
  const cascadeOther = cascadeProfiles.filter((p) => !isProfileAi(p));
  const dynamicProfiles = restProfiles.filter(
    (p) =>
      profileCategories.get(p) !== "auto" &&
      profileCategories.get(p) !== "auto_speed" &&
      profileCategories.get(p) !== "pinned" &&
      profileCategories.get(p) !== "cascade",
  );
  const aiProfiles = dynamicProfiles.filter(isProfileAi);
  const otherProfiles = dynamicProfiles.filter((p) => !isProfileAi(p));
  const baseProfiles = [
    ...autoProfiles,
    ...pinnedProfiles,
    ...cascadeAi,
    ...cascadeOther,
    ...aiProfiles,
    ...otherProfiles,
  ];
  const withAutoSpeed =
    autoSpeedProfiles.length > 0
      ? [
          ...baseProfiles.slice(0, Math.min(1, baseProfiles.length)),
          ...autoSpeedProfiles,
          ...baseProfiles.slice(Math.min(1, baseProfiles.length)),
        ]
      : baseProfiles;
  const finalProfiles = [...offerProfile, ...withAutoSpeed];

  return {
    contentType: "application/json; charset=utf-8",
    body: JSON.stringify(finalProfiles),
  };
}

export function shouldServeHappJsonSubscription(
  _user: UserRow,
  userAgent: string,
  xClient?: string | null,
): boolean {
  // Happ/Incy на Xray: JSON с pinnedPeerCertSha256 (URI insecure→allowInsecure ломает ядро)
  return isXrayJsonSubscriptionClient(userAgent, xClient);
}
