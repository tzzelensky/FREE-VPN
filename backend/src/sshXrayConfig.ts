import {
  deriveRealityPublicKeyFromPrivateLocal,
  streamSettingsOfInbound,
} from "./vlessLinkHints.js";
import { DEFAULT_REALITY_SNI } from "./probeConstants.js";
import { generateX25519RealityKeyPair, randomRealityShortId } from "./realityKeygen.js";
import { applyXrayLogConfig } from "./xrayLogUtil.js";

export type ManagedClientInput = { id: string; deviceLimit?: number };

export function deviceLimitPolicyLevel(maxIps: number): number {
  const n = Math.max(1, Math.floor(maxIps));
  return 200 + n;
}

export function clientPolicyLevel(entry: Pick<ManagedClientInput, "deviceLimit">): number {
  const dev = Number(entry.deviceLimit);
  if (Number.isFinite(dev) && dev > 0) return deviceLimitPolicyLevel(Math.floor(dev));
  return 0;
}

export const VPNPANEL_VLESS_TAG = "vpnpanel-vless";

/**
 * Включает stats + policy (per-user uplink/downlink/online) и API StatsService / HandlerService.
 * Без `email` у клиента VLESS Xray не ведёт user>>>…>>>traffic (см. документацию stats).
 */
export function ensureXrayStatsPolicyApi(config: Record<string, unknown>): void {
  if (!config.stats) config.stats = {};
  const prevPol = (config.policy as Record<string, unknown>) || {};
  const levels = { ...((prevPol.levels as Record<string, Record<string, unknown>>) || {}) };
  const levelKeys = new Set<string>(["0", ...Object.keys(levels)]);
  for (const k of levelKeys) {
    const lv = { ...(levels[k] || {}) };
    lv.statsUserUplink = true;
    lv.statsUserDownlink = true;
    lv.statsUserOnline = true;
    levels[k] = lv;
  }
  config.policy = { ...prevPol, levels };

  const prevApi = (config.api as Record<string, unknown>) || {};
  const services = new Set<string>();
  for (const s of Array.isArray(prevApi.services) ? (prevApi.services as string[]) : []) {
    if (typeof s === "string" && s) services.add(s);
  }
  services.add("StatsService");
  services.add("HandlerService");
  const api: Record<string, unknown> = {
    ...prevApi,
    tag: String(prevApi.tag || "api"),
    services: [...services],
  };
  config.api = api;

  const inbounds = Array.isArray(config.inbounds) ? [...(config.inbounds as Record<string, unknown>[])] : [];
  const apiIdx = inbounds.findIndex((ib) => String(ib?.tag ?? "") === "api");
  const hasApiListen = typeof (config.api as Record<string, unknown>).listen === "string";

  if (hasApiListen) {
    if (apiIdx >= 0) {
      inbounds.splice(apiIdx, 1);
      config.inbounds = inbounds;
    }
  } else if (apiIdx >= 0) {
    const proto = String((inbounds[apiIdx] as Record<string, unknown>).protocol ?? "").toLowerCase();
    if (proto && proto !== "dokodemo-door") {
      config.inbounds = inbounds;
    } else {
      const apiInbound: Record<string, unknown> = {
        ...(apiIdx >= 0 ? inbounds[apiIdx] : {}),
        tag: "api",
        listen: "127.0.0.1",
        port: 10085,
        protocol: "dokodemo-door",
        settings: {
          address: "127.0.0.1",
          ...(apiIdx >= 0 ? (((inbounds[apiIdx].settings as Record<string, unknown>) || {}) as Record<string, unknown>) : {}),
        },
      };
      inbounds[apiIdx] = apiInbound;
      config.inbounds = inbounds;
      delete (config.api as Record<string, unknown>).listen;
    }
  } else {
    const apiInbound: Record<string, unknown> = {
      tag: "api",
      listen: "127.0.0.1",
      port: 10085,
      protocol: "dokodemo-door",
      settings: {
        address: "127.0.0.1",
      },
    };
    inbounds.push(apiInbound);
    config.inbounds = inbounds;
    delete (config.api as Record<string, unknown>).listen;
  }

  const prevRouting = (config.routing as Record<string, unknown>) || {};
  const rules = Array.isArray(prevRouting.rules) ? [...(prevRouting.rules as Record<string, unknown>[])] : [];
  const hasApiRoute = rules.some(
    (r) =>
      String(r?.type ?? "").toLowerCase() === "field" &&
      Array.isArray(r.inboundTag) &&
      (r.inboundTag as unknown[]).some((t) => String(t) === "api") &&
      String(r.outboundTag ?? "") === "api",
  );
  if (!hasApiRoute) {
    rules.push({
      type: "field",
      inboundTag: ["api"],
      outboundTag: "api",
    });
  }
  config.routing = { ...prevRouting, rules };
}

/** Добавляет в config.policy.levels записи maxIPs. Вызывать до ensureXrayStatsPolicyApi. */
export function ensureClientPolicyLevels(
  config: Record<string, unknown>,
  clientEntries: ManagedClientInput[],
): void {
  const prevPol = (config.policy as Record<string, unknown>) || {};
  const levels = { ...((prevPol.levels as Record<string, Record<string, unknown>>) || {}) };
  const byLevel = new Map<number, { maxIPs?: number }>();
  for (const e of clientEntries) {
    const dev = Number(e.deviceLimit);
    const hasDev = Number.isFinite(dev) && dev > 0;
    if (!hasDev) continue;
    const lv = clientPolicyLevel(e);
    const cur = byLevel.get(lv) ?? {};
    cur.maxIPs = Math.floor(dev);
    byLevel.set(lv, cur);
  }
  for (const k of Object.keys(levels)) {
    const n = Number(k);
    if (Number.isFinite(n) && n >= 10000) delete levels[k];
  }
  for (const [lvNum, spec] of byLevel) {
    const k = String(lvNum);
    const lv = { ...(levels[k] || {}) };
    if (spec.maxIPs != null) lv.maxIPs = spec.maxIPs;
    else delete lv.maxIPs;
    delete lv.bufferSize;
    delete lv.uplinkOnly;
    delete lv.downlinkOnly;
    levels[k] = lv;
  }
  config.policy = { ...prevPol, levels };
}

/** @deprecated Используйте ensureClientPolicyLevels. */
export function ensureDeviceLimitPolicyLevels(
  config: Record<string, unknown>,
  clientEntries: ManagedClientInput[],
): void {
  ensureClientPolicyLevels(config, clientEntries);
}

export function buildManagedClients(
  prevList: Array<Record<string, unknown>>,
  clientEntries: ManagedClientInput[],
  defaultFlow: string,
  forceFlow: boolean,
): Array<Record<string, unknown>> {
  const prevById = new Map(prevList.map((c) => [String(c.id ?? "").toLowerCase(), c]));
  return clientEntries.map((entry) => {
    const id = String(entry.id ?? "").trim();
    const prev = prevById.get(id.toLowerCase());
    const base: Record<string, unknown> = prev && typeof prev === "object" ? { ...prev } : {};
    const flow = String(base.flow ?? "").trim();
    const out: Record<string, unknown> = {
      ...base,
      id,
      email: String(base.email ?? id).trim() || id,
    };
    delete out.limitIp;
    out.level = clientPolicyLevel(entry);
    if (defaultFlow && (forceFlow || !flow)) out.flow = defaultFlow;
    return out;
  });
}

export function defaultClientFlowForInbound(
  ib: Record<string, unknown>,
  prevList: Array<Record<string, unknown>>,
): string {
  for (const c of prevList) {
    const f = String(c?.flow ?? "").trim();
    if (f) return f;
  }
  const sec = String(streamSettingsOfInbound(ib).security ?? "").toLowerCase();
  if (sec === "reality") return "xtls-rprx-vision";
  return "";
}

export function shouldForceClientFlowForInbound(ib: Record<string, unknown>): boolean {
  const sec = String(streamSettingsOfInbound(ib).security ?? "").toLowerCase();
  return sec === "reality";
}

export function findCandidateVlessInboundIndex(
  inbounds: Record<string, unknown>[],
  preferredPort: number,
): number {
  const vlessIdx = inbounds
    .map((ib, i) => ({ ib, i }))
    .filter(({ ib }) => String(ib.protocol ?? "").toLowerCase() === "vless");
  if (vlessIdx.length === 0) return -1;

  const samePort = vlessIdx.find(({ ib }) => Number(ib.port) === preferredPort);
  if (samePort) return samePort.i;

  const secure = vlessIdx.find(({ ib }) => {
    const sec = String(streamSettingsOfInbound(ib as Record<string, unknown>).security ?? "").toLowerCase();
    return sec === "reality" || sec === "tls";
  });
  if (secure) return secure.i;

  return vlessIdx[0]!.i;
}

export function buildMinimalConfig(
  clientEntries: ManagedClientInput[],
  vlessPort: number,
): Record<string, unknown> {
  const clients = clientEntries.map((entry) => {
    const id = String(entry.id ?? "").trim();
    const level = clientPolicyLevel(entry);
    return {
      id,
      email: id,
      level,
    };
  });
  const cfg: Record<string, unknown> = {
    stats: {},
    policy: {
      levels: {
        "0": {
          statsUserUplink: true,
          statsUserDownlink: true,
          statsUserOnline: true,
        },
      },
    },
    api: {
      tag: "api",
      services: ["StatsService", "HandlerService"],
    },
    inbounds: [
      {
        listen: "0.0.0.0",
        port: vlessPort,
        protocol: "vless",
        settings: {
          clients,
          decryption: "none",
        },
        streamSettings: {
          network: "tcp",
          security: "none",
        },
        tag: VPNPANEL_VLESS_TAG,
      },
    ],
    outbounds: [{ protocol: "freedom", tag: "direct" }],
    routing: {
      rules: [{ type: "field", inboundTag: ["api"], outboundTag: "api" }],
    },
  };
  ensureClientPolicyLevels(cfg, clientEntries);
  ensureXrayStatsPolicyApi(cfg);
  applyXrayLogConfig(cfg, { loglevel: "warning", ensureFilePaths: true });
  return cfg;
}

export function buildManagedInbound(
  clientEntries: ManagedClientInput[],
  vlessPort: number,
): Record<string, unknown> {
  const clients = clientEntries.map((entry) => {
    const id = String(entry.id ?? "").trim();
    const level = clientPolicyLevel(entry);
    return {
      id,
      email: id,
      level,
      flow: "xtls-rprx-vision",
    };
  });
  const sni = (process.env.VPNPANEL_REALITY_SNI ?? DEFAULT_REALITY_SNI).trim() || DEFAULT_REALITY_SNI;
  const sid = (process.env.VPNPANEL_REALITY_SID ?? randomRealityShortId()).trim() || randomRealityShortId();
  const kp = generateX25519RealityKeyPair();
  return {
    listen: "0.0.0.0",
    port: vlessPort,
    protocol: "vless",
    settings: {
      clients,
      decryption: "none",
    },
    streamSettings: {
      network: "tcp",
      security: "reality",
      realitySettings: {
        show: false,
        dest: `${sni}:443`,
        xver: 0,
        serverNames: [sni],
        privateKey: kp.privateKey,
        publicKey: kp.publicKey,
        shortIds: [sid],
        fingerprint: "chrome",
        spiderX: "/",
      },
    },
    tag: VPNPANEL_VLESS_TAG,
  };
}

export function realityFromInboundOrNew(ib?: Record<string, unknown>): {
  sni: string;
  sid: string;
  privateKey: string;
  publicKey: string;
  fingerprint: string;
  spiderX: string;
} {
  const sniDefault = (process.env.VPNPANEL_REALITY_SNI ?? DEFAULT_REALITY_SNI).trim() || DEFAULT_REALITY_SNI;
  const sidDefault = (process.env.VPNPANEL_REALITY_SID ?? randomRealityShortId()).trim() || randomRealityShortId();
  const ss = ib ? streamSettingsOfInbound(ib) : {};
  const rs = ((ss.realitySettings as Record<string, unknown> | undefined) ?? {}) as Record<string, unknown>;
  const serverNames = Array.isArray(rs.serverNames) ? rs.serverNames : [];
  const shortIds = Array.isArray(rs.shortIds) ? rs.shortIds : [];
  const sni =
    (typeof rs.serverName === "string" && rs.serverName.trim()) ||
    (typeof serverNames[0] === "string" && String(serverNames[0]).trim()) ||
    sniDefault;
  const sid =
    (typeof rs.shortId === "string" && rs.shortId.trim()) ||
    (typeof shortIds[0] === "string" && String(shortIds[0]).trim()) ||
    sidDefault;
  const priv = typeof rs.privateKey === "string" ? rs.privateKey.trim() : "";
  let pub = typeof rs.publicKey === "string" ? rs.publicKey.trim() : "";
  let privateKey = priv;
  if (!privateKey) {
    const kp = generateX25519RealityKeyPair();
    privateKey = kp.privateKey;
    pub = kp.publicKey;
  }
  if (!pub) pub = deriveRealityPublicKeyFromPrivateLocal(privateKey);
  if (!pub) pub = generateX25519RealityKeyPair().publicKey;
  const fingerprint = (typeof rs.fingerprint === "string" && rs.fingerprint.trim()) || "chrome";
  const spiderX = (typeof rs.spiderX === "string" && rs.spiderX.trim()) || "/";
  return { sni, sid, privateKey, publicKey: pub, fingerprint, spiderX };
}

export function chooseManagedPort(
  inbounds: Record<string, unknown>[],
  preferredPort: number,
  opts?: { strict?: boolean },
): number {
  const strict = opts?.strict ?? false;
  const occupied = new Map<number, string[]>();
  for (const ib of inbounds) {
    if (String(ib.protocol ?? "").toLowerCase() !== "vless") continue;
    if (String(ib.tag ?? "") === VPNPANEL_VLESS_TAG) continue;
    const p = Number(ib.port);
    if (!Number.isFinite(p) || p <= 0) continue;
    const tag = String(ib.tag ?? ib.protocol ?? "vless");
    occupied.set(p, [...(occupied.get(p) ?? []), tag]);
  }
  if (!occupied.has(preferredPort)) return preferredPort;
  if (strict) {
    const blockers = occupied.get(preferredPort) ?? [];
    throw new Error(
      `Порт ${preferredPort} занят inbound: ${blockers.join(", ")}. Освободите порт или укажите другой в настройках.`,
    );
  }
  const candidates = [8433, 8443, 2053, 2083, 2087, 2096];
  for (const p of candidates) {
    if (!occupied.has(p)) return p;
  }
  let p = preferredPort + 1;
  while (p < 65535 && occupied.has(p)) p++;
  return p < 65535 ? p : preferredPort;
}
