import { effectiveVaultKeyLatency } from "../configVaultDb.js";
import {
  DEFAULT_CASCADE_MAX_TRIALS,
  type ConfigVaultCascadeConfig,
  type VlessKeyRow,
} from "../configVaultTypes.js";
import { parseProxyUri, type ParsedVlessParams } from "../configVaultUri.js";
import { getServerSubscriptionSettings, userAllowedOnServers, type UserRow } from "../db.js";
import { DEFAULT_CASCADE_SNI } from "../probeConstants.js";
import { buildVlessUriFromSubscriptionSettings } from "../vlessLink.js";
import {
  CASCADE_OBSERVATORY_PROBE_URL,
  CASCADE_XRAY_CONFIG_PATH,
  allocateTrialKeyPorts,
  formatCascadeTrialLabel,
  listCascadePanelServers,
  parseExtraObject,
  type CascadePanelServerEntry,
} from "./cascadeCommon.js";

/** Единый дефолтный профиль для исходящих подключений без явно заданного uTLS fingerprint. */
const CASCADE_OUTBOUND_MACBOOK_FINGERPRINT = "firefox";
const CASCADE_OUTBOUND_MACBOOK_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15";

function resolveOutboundFingerprint(fp?: string, sni?: string): string {
  const sniLower = String(sni ?? "").trim().toLowerCase();
  if (sniLower.includes("mozilla.org") || sniLower.includes("firefox.com")) {
    return "firefox";
  }
  const raw = String(fp ?? "").trim().toLowerCase();
  if (!raw || raw === "random" || raw === "randomized") {
    return CASCADE_OUTBOUND_MACBOOK_FINGERPRINT;
  }
  return raw;
}

/** Преобразует распарсенный URI триала в Xray Outbound с заданным tag. */
export function buildXrayOutboundFromParsedProxy(
  p: ParsedVlessParams,
  tag: string,
): Record<string, unknown> | null {
  const proto = (p.protocol || "vless").toLowerCase();
  const resolvedFingerprint = resolveOutboundFingerprint(p.fingerprint, p.sni);
  if (proto === "vless") {
    const net = (p.network || "tcp").toLowerCase();
    const isReality = p.security === "reality";
    const stream: Record<string, unknown> = {
      network: net,
      security: p.security || "none",
      sockopt: {
        domainStrategy: "UseIPv4",
        tcpKeepAliveIdle: 45,
        tcpKeepAliveInterval: 15,
        tcpNoDelay: true,
      },
    };
    if (isReality) {
      stream.realitySettings = {
        serverName: p.sni || undefined,
        fingerprint: resolvedFingerprint,
        publicKey: p.publicKey || undefined,
        shortId: p.shortId || undefined,
        spiderX: p.spiderX || undefined,
      };
    } else if (p.security === "tls") {
      const tls: Record<string, unknown> = {
        serverName: p.sni || undefined,
        fingerprint: resolvedFingerprint,
      };
      if (p.alpn) tls.alpn = p.alpn.split(",").map((x) => x.trim()).filter(Boolean);
      const pin = String(p.pinnedPeerCertSha256 ?? "").trim().replace(/:/g, "").toLowerCase();
      if (pin) tls.pinnedPeerCertSha256 = pin;
      stream.tlsSettings = tls;
    }
    if (net === "ws") {
      stream.wsSettings = {
        path: p.path || "/",
        headers: {
          ...(p.host ? { Host: p.host } : {}),
          "User-Agent": CASCADE_OUTBOUND_MACBOOK_UA,
        },
      };
    } else if (net === "grpc") {
      stream.grpcSettings = { serviceName: p.path || "" };
    } else if (net === "xhttp" || net === "splithttp" || net === "httpupgrade") {
      const xhttp: Record<string, unknown> = {
        host: p.host || "",
        mode: p.mode || "auto",
        path: p.path || "",
        headers: {
          "User-Agent": CASCADE_OUTBOUND_MACBOOK_UA,
        },
      };
      const extra = parseExtraObject(p.extra);
      if (extra) xhttp.extra = extra;
      stream.xhttpSettings = xhttp;
    }
    const hasPostQuantumEnc = Boolean(p.encryption && p.encryption !== "none");
    const resolvedFlow =
      net === "tcp"
        ? hasPostQuantumEnc
          ? p.flow || ""
          : p.flow || (isReality ? "xtls-rprx-vision" : "")
        : p.flow === "xtls-rprx-vision"
          ? ""
          : p.flow || "";
    return {
      tag,
      protocol: "vless",
      settings: {
        vnext: [
          {
            address: p.address,
            port: p.port,
            users: [
              {
                id: p.uuid,
                encryption: p.encryption || "none",
                flow: resolvedFlow,
              },
            ],
          },
        ],
      },
      streamSettings: stream,
    };
  }

  if (proto === "trojan") {
    const tls: Record<string, unknown> = {
      serverName: p.sni || undefined,
      fingerprint: resolvedFingerprint,
    };
    const streamSettings: Record<string, unknown> = {
      network: p.network || "tcp",
      security: p.security || "tls",
      tlsSettings: tls,
      sockopt: {
        domainStrategy: "UseIPv4",
        tcpKeepAliveIdle: 45,
        tcpKeepAliveInterval: 15,
        tcpNoDelay: true,
      },
    };
    if (p.network === "ws") {
      streamSettings.wsSettings = {
        path: p.path || "/",
        headers: {
          ...(p.host ? { Host: p.host } : {}),
          "User-Agent": CASCADE_OUTBOUND_MACBOOK_UA,
        },
      };
    } else if (p.network === "grpc") {
      streamSettings.grpcSettings = { serviceName: p.serviceName || p.path || "", multiMode: true };
    }
    return {
      tag,
      protocol: "trojan",
      settings: {
        servers: [{ address: p.address, port: p.port, password: p.uuid }],
      },
      streamSettings,
    };
  }

  if (proto === "hysteria2" || proto === "hysteria" || proto === "hy2") {
    const tls: Record<string, unknown> = {
      serverName: p.sni || undefined,
      alpn: ["h3"],
    };
    if (p.fingerprint) tls.fingerprint = p.fingerprint;
    const pin = String(p.pinnedPeerCertSha256 ?? "")
      .trim()
      .replace(/:/g, "")
      .toLowerCase();
    if (pin) {
      tls.pinnedPeerCertSha256 = pin;
    } else if (p.allowInsecure) {
      tls.allowInsecure = true;
    }
    const hysteriaSettings: Record<string, unknown> = {
      version: 2,
      auth: p.uuid,
    };
    if (p.obfs === "salamander" && p.obfsPassword) {
      hysteriaSettings.obfs = p.obfsPassword;
      hysteriaSettings.obfsType = "salamander";
    }
    return {
      tag,
      protocol: "hysteria",
      settings: {
        version: 2,
        address: p.address,
        port: p.port,
        ...(p.mport ? { ports: p.mport } : {}),
      },
      streamSettings: {
        network: "hysteria",
        security: "tls",
        hysteriaSettings,
        tlsSettings: tls,
        sockopt: {
          domainStrategy: "UseIPv4",
        },
      },
    };
  }

  return null;
}

export function buildPanelServerBridgeParsed(
  server: CascadePanelServerEntry["server"],
  fallbackUser: UserRow | null,
): ParsedVlessParams | null {
  const bridgeUuid = String(server.vless_uuid ?? "").trim() || String(fallbackUser?.vless_uuid ?? "").trim();
  if (!bridgeUuid) return null;
  const syntheticUser = {
    ...(fallbackUser ?? ({} as UserRow)),
    vless_uuid: bridgeUuid,
    name: "cascade-bridge",
    flow: fallbackUser?.flow ?? "",
  };
  const subSettings = getServerSubscriptionSettings(server);
  const uri = buildVlessUriFromSubscriptionSettings(server, syntheticUser, subSettings);
  const parsed = parseProxyUri(uri.trim());
  if (!parsed) return null;
  if (!parsed.publicKey && server.sub_reality_pbk?.trim()) {
    parsed.publicKey = server.sub_reality_pbk.trim();
  }
  if (!parsed.shortId && server.sub_reality_sid?.trim()) {
    parsed.shortId = server.sub_reality_sid.trim();
  }
  if ((!parsed.sni || parsed.sni === "dl.google.com") && server.sub_sni?.trim()) {
    parsed.sni = server.sub_sni.trim();
  }
  if ((!parsed.fingerprint || parsed.fingerprint === "chrome") && server.sub_fp?.trim()) {
    parsed.fingerprint = server.sub_fp.trim();
  }
  return parsed;
}

/** Генерирует Xray-конфиг РУ-сервера-моста с observatory + leastPing balancer и Stats API. */
export function buildCascadeXrayServerConfig(opts: {
  cascade: ConfigVaultCascadeConfig;
  mainKeys: VlessKeyRow[];
  aiKeys: VlessKeyRow[];
  users: UserRow[];
  panelServers?: CascadePanelServerEntry[];
  panelPortOverridesByServerId?: Map<number, number>;
  panelEndpointOverridesByServerId?: Map<number, { address: string; port: number }>;
  unhealthyPanelServerIds?: Set<number>;
  enableReserveTrialPorts?: boolean;
  latenciesByKeyId?: Map<number, number>;
  probeUrl?: string;
}): {
  config: Record<string, unknown>;
  mainOutboundsCount: number;
  aiOutboundsCount: number;
  panelOutboundsCount: number;
  usersCount: number;
  syncedTrialKeys: Array<{
    id: number;
    port: number;
    label: string;
    country_code: string | null;
    is_ai: boolean;
  }>;
} {
  const { cascade, mainKeys, aiKeys, users } = opts;
  const panelServers = opts.panelServers ?? listCascadePanelServers(cascade);
  const activeUsers = users.filter((u) => userAllowedOnServers(u) && Boolean(String(u.vless_uuid ?? "").trim()));
  const seenUuids = new Set<string>();
  const clients: Array<Record<string, unknown>> = [];
  for (const u of activeUsers) {
    const id = String(u.vless_uuid).trim();
    const key = id.toLowerCase();
    if (seenUuids.has(key)) continue;
    seenUuids.add(key);
    clients.push({
      id,
      email: id,
      flow: String(u.flow ?? "").trim() || "xtls-rprx-vision",
      level: 0,
    });
  }

  const sni = cascade.sni || DEFAULT_CASCADE_SNI;
  const dest = sni.includes(":") ? sni : `${sni}:443`;
  const realitySettings = {
    show: false,
    dest,
    xver: 0,
    serverNames: [sni],
    privateKey: cascade.reality_private_key,
    shortIds: [cascade.reality_short_id || ""],
  };

  const makeVlessInbound = (tag: string, port: number) => ({
    tag,
    listen: "0.0.0.0",
    port,
    protocol: "vless",
    settings: {
      clients,
      decryption: "none",
    },
    streamSettings: {
      network: "tcp",
      security: "reality",
      realitySettings,
      sockopt: {
        tcpNoDelay: true,
        tcpKeepAliveIdle: 45,
        tcpKeepAliveInterval: 15,
      },
    },
    // Маршрутизация идёт строго по inboundTag — отключаем sniffing ради экономии CPU на 1 vCPU
    sniffing: {
      enabled: false,
    },
  });

  const inbounds: Record<string, unknown>[] = [
    {
      tag: "cascade-api",
      listen: "127.0.0.1",
      port: cascade.api_port || 10089,
      protocol: "dokodemo-door",
      settings: { address: "127.0.0.1" },
    },
    ...(cascade.auto_entry_enabled !== false
      ? [makeVlessInbound("cascade-vless-auto", cascade.auto_port || 8442)]
      : []),
    makeVlessInbound("cascade-vless-main", cascade.main_port || 8443),
  ];

  if (cascade.ai_entry_enabled !== false) {
    inbounds.push(makeVlessInbound("cascade-vless-ai", cascade.ai_port || 8444));
  }

  const outbounds: Record<string, unknown>[] = [];
  let mainOutboundsCount = 0;
  let aiOutboundsCount = 0;
  let panelOutboundsCount = 0;
  let firstMainTag = "";
  let firstAiTag = "";
  const panelRoutes: Array<{ serverId: number; inboundTag: string; outboundTag: string }> = [];
  const hy2Routes: Array<{ inboundTag: string; outboundTag: string }> = [];
  const degradedPanelInbounds: string[] = [];
  const panelVlessOutboundTags: string[] = [];

  const samplePanelUser = activeUsers[0] ?? users.find((u) => Boolean(String(u.vless_uuid ?? "").trim())) ?? null;
  for (const ps of panelServers) {
    try {
      const parsed = buildPanelServerBridgeParsed(ps.server, samplePanelUser);
      if (!parsed) continue;
      const overrideEndpoint = opts.panelEndpointOverridesByServerId?.get(ps.server.id);
      if (overrideEndpoint) {
        if (overrideEndpoint.address) parsed.address = overrideEndpoint.address;
        if (overrideEndpoint.port > 0 && overrideEndpoint.port <= 65535) {
          parsed.port = overrideEndpoint.port;
        }
      } else {
        const overridePort = opts.panelPortOverridesByServerId?.get(ps.server.id);
        if (overridePort && overridePort > 0 && overridePort <= 65535) {
          parsed.port = overridePort;
        }
      }
      const outTag = `panel-srv-${ps.server.id}`;
      const inTag = `cascade-panel-srv-${ps.server.id}`;
      if (opts.unhealthyPanelServerIds?.has(ps.server.id)) {
        inbounds.push(makeVlessInbound(inTag, ps.port));
        degradedPanelInbounds.push(inTag);
      } else {
        const ob = buildXrayOutboundFromParsedProxy(parsed, outTag);
        if (!ob) continue;
        inbounds.push(makeVlessInbound(inTag, ps.port));
        outbounds.push(ob);
        panelRoutes.push({ serverId: ps.server.id, inboundTag: inTag, outboundTag: outTag });
        panelVlessOutboundTags.push(outTag);
        panelOutboundsCount += 1;
      }
      if (ps.hy2Port) {
        const hy2RemotePort =
          ps.server.hysteria2_port >= 1024 && ps.server.hysteria2_port <= 65535 ? ps.server.hysteria2_port : 36712;
        const hy2InTag = `cascade-hy2-srv-${ps.server.id}`;
        inbounds.push({
          tag: hy2InTag,
          listen: "0.0.0.0",
          port: ps.hy2Port,
          protocol: "dokodemo-door",
          settings: {
            address: ps.server.host,
            port: hy2RemotePort,
            network: "udp",
          },
        });
        hy2Routes.push({ inboundTag: hy2InTag, outboundTag: "direct" });
      }
    } catch {
      /* skip malformed panel server */
    }
  }

  const trialPortById = allocateTrialKeyPorts(cascade, mainKeys, panelServers);
  let secondMainTag = "";
  const trialKeyEntries: Array<{
    id: number;
    port: number;
    inTag: string;
    outTag: string;
    label: string;
    country_code: string | null;
    is_ai: boolean;
  }> = [];
  const builtMainTagById = new Map<number, string>();
  let fastestMainTag = "";
  let fastestMainLatency = Number.POSITIVE_INFINITY;
  for (const k of mainKeys) {
    const parsed = parseProxyUri(k.raw_uri.trim());
    if (!parsed) continue;
    const tag = `trial-main-${k.id}`;
    const ob = buildXrayOutboundFromParsedProxy(parsed, tag);
    if (ob) {
      outbounds.push(ob);
      builtMainTagById.set(k.id, tag);
      if (!firstMainTag) firstMainTag = tag;
      else if (!secondMainTag) secondMainTag = tag;
      const liveLat = opts.latenciesByKeyId?.get(k.id);
      const lat = liveLat != null ? liveLat : effectiveVaultKeyLatency(k);
      if (lat != null && lat < fastestMainLatency) {
        fastestMainLatency = lat;
        fastestMainTag = tag;
      }
      mainOutboundsCount += 1;
      const keyPort = trialPortById.get(k.id);
      if (keyPort) {
        const inTag = `cascade-key-${k.id}`;
        inbounds.push(makeVlessInbound(inTag, keyPort));
        const { label, isAi: ai } = formatCascadeTrialLabel(k);
        trialKeyEntries.push({
          id: k.id,
          port: keyPort,
          inTag,
          outTag: tag,
          label,
          country_code: k.country_code ?? null,
          is_ai: ai,
        });
      }
    }
  }
  trialKeyEntries.sort((a, b) => a.id - b.id);

  // Не дублируем outbound для AI-ключей, которые уже есть в trial-main-*, чтобы не гонять лишние observatory-пробы на 1 vCPU.
  const aiBalancerSelectors: string[] = [];
  for (const k of aiKeys) {
    const existingMainTag = builtMainTagById.get(k.id);
    if (existingMainTag) {
      aiBalancerSelectors.push(existingMainTag);
      if (!firstAiTag) firstAiTag = existingMainTag;
      aiOutboundsCount += 1;
      continue;
    }
    const parsed = parseProxyUri(k.raw_uri.trim());
    if (!parsed) continue;
    const tag = `trial-ai-${k.id}`;
    const ob = buildXrayOutboundFromParsedProxy(parsed, tag);
    if (ob) {
      outbounds.push(ob);
      aiBalancerSelectors.push(tag);
      if (!firstAiTag) firstAiTag = tag;
      aiOutboundsCount += 1;
    }
  }

  outbounds.push(
    { tag: "direct", protocol: "freedom", streamSettings: { sockopt: { domainStrategy: "UseIPv4", tcpNoDelay: true } } },
    { tag: "block", protocol: "blackhole" },
  );

  const balancers: Record<string, unknown>[] = [];
  const rules: Record<string, unknown>[] = [
    { type: "field", inboundTag: ["cascade-api"], outboundTag: "cascade-api" },
    // Отбрасываем IPv6 мгновенно (многие триалы/мост без IPv6 иначе висят 1.2-3.0 сек на каждом сокете)
    { type: "field", ip: ["::/0"], outboundTag: "block" },
    ...hy2Routes.map((hr) => ({
      type: "field",
      inboundTag: [hr.inboundTag],
      outboundTag: hr.outboundTag,
    })),
  ];

  let panelPoolBalancerTag = "";
  const ensurePanelPoolBalancer = (): string => {
    if (panelPoolBalancerTag) return panelPoolBalancerTag;
    if (panelVlessOutboundTags.length >= 2) {
      panelPoolBalancerTag = "balancer-panel-pool";
      balancers.push({
        tag: panelPoolBalancerTag,
        selector: [...panelVlessOutboundTags],
        strategy: { type: "leastPing" },
        fallbackTag: panelVlessOutboundTags[0]!,
      });
    }
    return panelPoolBalancerTag;
  };

  if (cascade.auto_entry_enabled !== false) {
    const autoFallback = fastestMainTag || firstMainTag || panelVlessOutboundTags[0] || "";
    if (mainOutboundsCount > 0) {
      balancers.push({
        tag: "balancer-auto",
        selector: panelOutboundsCount > 0 ? ["panel-", "trial-main-"] : ["trial-main-"],
        strategy: { type: "leastPing" },
        ...(autoFallback ? { fallbackTag: autoFallback } : {}),
      });
      rules.push({
        type: "field",
        inboundTag: ["cascade-vless-auto"],
        balancerTag: "balancer-auto",
      });
    } else if (panelVlessOutboundTags.length >= 2) {
      rules.push({
        type: "field",
        inboundTag: ["cascade-vless-auto"],
        balancerTag: ensurePanelPoolBalancer(),
      });
    } else if (panelVlessOutboundTags.length === 1) {
      rules.push({
        type: "field",
        inboundTag: ["cascade-vless-auto"],
        outboundTag: panelVlessOutboundTags[0]!,
      });
    } else {
      rules.push({
        type: "field",
        inboundTag: ["cascade-vless-auto"],
        outboundTag: "block",
      });
    }
  }

  if (mainOutboundsCount > 0) {
    const mainFallback = fastestMainTag || firstMainTag || panelVlessOutboundTags[0] || "";
    balancers.push({
      tag: "balancer-main",
      selector: ["trial-main-"],
      strategy: { type: "leastPing" },
      ...(mainFallback ? { fallbackTag: mainFallback } : {}),
    });
    rules.push({
      type: "field",
      inboundTag: ["cascade-vless-main"],
      balancerTag: "balancer-main",
    });
    if (degradedPanelInbounds.length > 0) {
      rules.push({
        type: "field",
        inboundTag: degradedPanelInbounds,
        balancerTag: "balancer-main",
      });
    }
  } else if (panelVlessOutboundTags.length >= 2) {
    rules.push({
      type: "field",
      inboundTag: ["cascade-vless-main"],
      balancerTag: ensurePanelPoolBalancer(),
    });
    if (degradedPanelInbounds.length > 0) {
      rules.push({
        type: "field",
        inboundTag: degradedPanelInbounds,
        balancerTag: ensurePanelPoolBalancer(),
      });
    }
  } else if (panelVlessOutboundTags.length === 1) {
    rules.push({
      type: "field",
      inboundTag: ["cascade-vless-main"],
      outboundTag: panelVlessOutboundTags[0]!,
    });
    if (degradedPanelInbounds.length > 0) {
      rules.push({
        type: "field",
        inboundTag: degradedPanelInbounds,
        outboundTag: panelVlessOutboundTags[0]!,
      });
    }
  } else {
    rules.push({
      type: "field",
      inboundTag: ["cascade-vless-main"],
      outboundTag: "block",
    });
    if (degradedPanelInbounds.length > 0) {
      rules.push({
        type: "field",
        inboundTag: degradedPanelInbounds,
        outboundTag: "block",
      });
    }
  }

  if (cascade.ai_entry_enabled !== false) {
    if (aiOutboundsCount > 0) {
      balancers.push({
        tag: "balancer-ai",
        selector: aiBalancerSelectors.length > 0 ? aiBalancerSelectors : ["trial-ai-"],
        strategy: { type: "leastPing" },
        ...(firstAiTag ? { fallbackTag: firstAiTag } : {}),
      });
      rules.push({
        type: "field",
        inboundTag: ["cascade-vless-ai"],
        balancerTag: "balancer-ai",
      });
    } else if (mainOutboundsCount > 0) {
      rules.push({
        type: "field",
        inboundTag: ["cascade-vless-ai"],
        balancerTag: "balancer-main",
      });
    } else if (panelVlessOutboundTags.length >= 2) {
      rules.push({
        type: "field",
        inboundTag: ["cascade-vless-ai"],
        balancerTag: ensurePanelPoolBalancer(),
      });
    } else if (panelVlessOutboundTags.length === 1) {
      rules.push({
        type: "field",
        inboundTag: ["cascade-vless-ai"],
        outboundTag: panelVlessOutboundTags[0]!,
      });
    } else {
      rules.push({
        type: "field",
        inboundTag: ["cascade-vless-ai"],
        outboundTag: "block",
      });
    }
  }

  // Самовосстанавливающийся failover для серверов панели и индивидуальных KK-портов:
  // пока сервер панели жив по observatory — 100% трафика идёт строго на него (selector: ["panel-srv-<id>"]),
  // а при кратковременной блокировке ТСПУ Xray мгновенно подставляет живой fallbackTag без статуса «н/д».
  const bestMainFallback = fastestMainTag || firstMainTag;
  for (const pr of panelRoutes) {
    if (bestMainFallback) {
      const balTag = `balancer-panel-srv-${pr.serverId}`;
      balancers.push({
        tag: balTag,
        selector: [pr.outboundTag],
        strategy: { type: "leastPing" },
        fallbackTag: bestMainFallback,
      });
      rules.push({
        type: "field",
        inboundTag: [pr.inboundTag],
        balancerTag: balTag,
      });
    } else {
      rules.push({
        type: "field",
        inboundTag: [pr.inboundTag],
        outboundTag: pr.outboundTag,
      });
    }
  }
  for (const tk of trialKeyEntries) {
    const fallback = tk.outTag === bestMainFallback ? secondMainTag || firstMainTag : bestMainFallback;
    const balTag = `balancer-key-${tk.id}`;
    balancers.push({
      tag: balTag,
      selector: [tk.outTag],
      strategy: { type: "leastPing" },
      ...(fallback ? { fallbackTag: fallback } : {}),
    });
    rules.push({
      type: "field",
      inboundTag: [tk.inTag],
      balancerTag: balTag,
    });
  }

  // Резервные порты пула (до max_trials): если у клиента в приложении ещё не обновлена подписка после ротации ключей,
  // освободившиеся порты не дают Connection Refused ("н/д"), а прозрачно идут через живой balancer-main.
  if (opts.enableReserveTrialPorts && mainOutboundsCount > 0) {
    const maxReserveSlots = Math.max(
      1,
      Math.min(50, Math.floor(Number(cascade.max_trials) || DEFAULT_CASCADE_MAX_TRIALS)),
    );
    const occupiedPorts = new Set<number>(
      inbounds.map((ib) => Number(ib.port)).filter((p) => Number.isFinite(p) && p > 0),
    );
    const panelPorts = panelServers.flatMap((p) => (p.hy2Port ? [p.port, p.hy2Port] : [p.port]));
    let candidatePort = Math.max(cascade.main_port || 8443, cascade.ai_port || 8444, ...panelPorts) + 1;
    const reserveTags: string[] = [];
    let totalSlots = trialKeyEntries.length;
    while (totalSlots < maxReserveSlots && candidatePort < 65535) {
      if (!occupiedPorts.has(candidatePort)) {
        const resTag = `cascade-reserve-${candidatePort}`;
        inbounds.push(makeVlessInbound(resTag, candidatePort));
        occupiedPorts.add(candidatePort);
        reserveTags.push(resTag);
        totalSlots += 1;
      }
      candidatePort += 1;
    }
    if (reserveTags.length > 0) {
      rules.push({
        type: "field",
        inboundTag: reserveTags,
        balancerTag: "balancer-main",
      });
    }
  }

  const config: Record<string, unknown> = {
    // Без тяжёлых access-логов на диск — оптимизация под VPS с 512 МБ RAM / 10 ГБ HDD
    log: {
      loglevel: "warning",
      access: "none",
      error: "",
    },
    stats: {},
    api: {
      tag: "cascade-api",
      services: ["HandlerService", "StatsService"],
    },
    dns: {
      queryStrategy: "UseIPv4",
      // +local обходит маршрутизатор Xray (исключая дедлок DNS через outbounds[0]), а TCP/53 защищает от UDP-спуфинга ТСПУ
      servers: ["tcp+local://1.1.1.1", "tcp+local://77.88.8.8", "77.88.8.8"],
    },
    policy: {
      levels: {
        "0": {
          // Сбалансировано под VPS 512 МБ RAM: 64 КБ буфер убирает троттлинг TLS/YouTube/Telegram без лишнего ОЗУ
          handshake: 8,
          connIdle: 300,
          uplinkOnly: 2,
          downlinkOnly: 5,
          bufferSize: 64,
          statsUserUplink: true,
          statsUserDownlink: true,
          statsUserOnline: true,
        },
      },
      system: {
        statsInboundUplink: true,
        statsInboundDownlink: true,
      },
    },
    inbounds,
    outbounds,
    routing: {
      domainStrategy: "AsIs",
      ...(balancers.length > 0 ? { balancers } : {}),
      rules,
    },
  };

  if (panelOutboundsCount > 0 || mainOutboundsCount > 0 || aiOutboundsCount > 0) {
    config.observatory = {
      subjectSelector: panelOutboundsCount > 0 ? ["panel-", "trial-main-", "trial-ai-"] : ["trial-main-", "trial-ai-"],
      probeURL: opts.probeUrl || CASCADE_OBSERVATORY_PROBE_URL,
      probeInterval: "30s",
      enableConcurrency: true,
    };
  }

  return {
    config,
    mainOutboundsCount,
    aiOutboundsCount,
    panelOutboundsCount,
    usersCount: clients.length,
    syncedTrialKeys: trialKeyEntries.map(({ id, port, label, country_code, is_ai }) => ({
      id,
      port,
      label,
      country_code,
      is_ai,
    })),
  };
}

/** Генерирует systemd unit для отдельного Xray-каскада с GOMEMLIMIT (под 512 МБ RAM). */
export function buildCascadeSystemdUnit(memoryLimitMb = 256): string {
  const mem = Math.max(64, Math.min(4096, Math.floor(Number(memoryLimitMb) || 256)));
  const memMax = Math.min(4096, mem + 64);
  return [
    "[Unit]",
    "Description=Smart Cascade Xray",
    "After=network.target nss-lookup.target",
    "",
    "[Service]",
    "Type=simple",
    "User=root",
    `Environment="GOMEMLIMIT=${mem}MiB"`,
    'Environment="GOGC=50"',
    `MemoryMax=${memMax}M`,
    `ExecStart=/usr/local/bin/xray run -config ${CASCADE_XRAY_CONFIG_PATH}`,
    "Restart=on-failure",
    "RestartSec=3",
    "LimitNOFILE=65535",
    "",
    "[Install]",
    "WantedBy=multi-user.target",
    "",
  ].join("\n");
}

export function parseX25519KeyPair(stdout: string): { privateKey: string; publicKey: string } | null {
  const privMatch = /(?:Private\s*key|PrivateKey)\s*:\s*([A-Za-z0-9_\-+/=]+)/i.exec(stdout);
  const pubMatch =
    /(?:Public\s*key|PublicKey|Password(?:\s*\(\s*Public\s*Key\s*\))?)\s*:\s*([A-Za-z0-9_\-+/=]+)/i.exec(stdout);
  if (privMatch?.[1] && pubMatch?.[1]) {
    return { privateKey: privMatch[1].trim(), publicKey: pubMatch[1].trim() };
  }
  return null;
}

