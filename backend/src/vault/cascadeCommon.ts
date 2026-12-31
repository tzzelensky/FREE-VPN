import {
  compareVaultKeysBySpeed,
  effectiveVaultKeyLatency,
  ensureKkPanelLabel,
  getConfigVaultSettings,
  isAiKey,
  listConfigVaultKeys,
} from "../configVaultDb.js";
import {
  DEFAULT_CASCADE_MAX_TRIALS,
  type ConfigVaultCascadeConfig,
  type ConfigVaultSettings,
  type VlessKeyRow,
} from "../configVaultTypes.js";
import { parseProxyUri } from "../configVaultUri.js";
import { getServer, listDeployedServers, type ServerRow } from "../db.js";
import { publicBrandName } from "../publicBrand.js";
import { serverToSshConfig, type SshConfig } from "../ssh.js";

const CASCADE_XRAY_DIR = (process.env.CASCADE_XRAY_DIR ?? "").trim() || "/etc/vpnpanel-cascade-xray";
export const CASCADE_XRAY_CONFIG_PATH = `${CASCADE_XRAY_DIR}/config.json`;
export const CASCADE_XRAY_CONFIG_TMP_PATH = `${CASCADE_XRAY_DIR}/config.tmp.json`;
export const CASCADE_SYSTEMD_SERVICE =
  (process.env.CASCADE_SYSTEMD_SERVICE ?? "").trim() || "vpnpanel-cascade-xray";
export const CASCADE_SYSTEMD_UNIT_PATH = `/etc/systemd/system/${CASCADE_SYSTEMD_SERVICE}.service`;
export const CASCADE_VIRTUAL_SERVER_ID = -100;
export const CASCADE_OBSERVATORY_PROBE_URL = "https://www.youtube.com/generate_204";
export const CASCADE_YOUTUBE_CDN_PROBE_URL = "https://i.ytimg.com/generate_204";
export const CASCADE_TELEGRAM_PROBE_URL = "https://api.telegram.org";

export type CascadeEntryKind = "auto" | "main" | "ai" | `srv-${number}` | `key-${number}`;

export type CascadePanelServerEntry = {
  server: ServerRow;
  kind: `srv-${number}`;
  port: number;
  hy2Port: number | null;
  label: string;
};

export type CascadeTrialEntry = {
  key: VlessKeyRow;
  kind: `key-${number}`;
  port: number;
  label: string;
  isAi: boolean;
};

export type CascadeSubscriptionEntry = {
  id: CascadeEntryKind;
  entryKey: `cascade:${CascadeEntryKind}`;
  label: string;
  displayName: string;
  uri: string;
  port: number;
  host: string;
  isAi: boolean;
};

export type CascadePoolSelection = {
  mode: "manual" | "auto";
  mainKeys: VlessKeyRow[];
  aiKeys: VlessKeyRow[];
  allSelectedIds: number[];
};

export type CascadeBridgeTarget = {
  host: string;
  sshConfig: SshConfig;
  source: "server" | "manual";
  serverId: number | null;
  serverName: string;
};

export function dedupeKeysByEndpoint(sortedKeys: VlessKeyRow[], limit: number): VlessKeyRow[] {
  const picked: VlessKeyRow[] = [];
  const seenEndpoints = new Set<string>();
  const deferred: VlessKeyRow[] = [];
  for (const k of sortedKeys) {
    const parsed = parseProxyUri(k.raw_uri.trim());
    const ep = parsed
      ? `${(parsed.protocol || "vless").toLowerCase()}://${parsed.address.trim().toLowerCase()}:${parsed.port}`
      : `id:${k.id}`;
    if (!seenEndpoints.has(ep)) {
      seenEndpoints.add(ep);
      picked.push(k);
      if (picked.length >= limit) break;
    } else {
      deferred.push(k);
    }
  }
  for (const k of deferred) {
    if (picked.length >= limit) break;
    picked.push(k);
  }
  return picked;
}

/** Выбор пула триалов-конфигов для каскада: вручную по ID или автоотбор самых быстрых. */
export function selectCascadeTrialKeys(
  keys: VlessKeyRow[] = listConfigVaultKeys(),
  settings: ConfigVaultSettings = getConfigVaultSettings(),
  overrideLimit?: number,
): CascadePoolSelection {
  const cascade = settings.cascade;
  const maxTrials =
    overrideLimit != null && overrideLimit > 0
      ? Math.min(50, Math.floor(overrideLimit))
      : Math.max(1, Math.min(50, Math.floor(Number(cascade.max_trials) || DEFAULT_CASCADE_MAX_TRIALS)));
  const manualIds = Array.isArray(cascade.key_ids)
    ? cascade.key_ids.filter((id) => Number.isFinite(id) && id > 0)
    : [];

  const hasValidProxy = (k: VlessKeyRow) => Boolean(k.raw_uri?.trim() && parseProxyUri(k.raw_uri.trim()));

  if (manualIds.length > 0) {
    const byId = new Map(keys.map((k) => [k.id, k]));
    const picked: VlessKeyRow[] = [];
    const seen = new Set<number>();
    for (const id of manualIds) {
      if (seen.has(id)) continue;
      const k = byId.get(id);
      if (!k || !k.active || k.whitelist_only || !hasValidProxy(k)) continue;
      seen.add(id);
      picked.push(k);
      if (picked.length >= maxTrials) break;
    }
    const aiKeys = picked.filter(isAiKey);
    return {
      mode: "manual",
      mainKeys: picked,
      aiKeys,
      allSelectedIds: picked.map((k) => k.id),
    };
  }

  const eligible = keys.filter((k) => {
    if (!k.active || k.whitelist_only || !hasValidProxy(k)) return false;
    if (settings.exclude_unavailable_keys !== false && k.last_check_status !== "available") {
      return false;
    }
    if (
      settings.fastest_mode_enabled &&
      settings.max_latency_filter_ms != null &&
      settings.max_latency_filter_ms > 0
    ) {
      const lat = effectiveVaultKeyLatency(k);
      if (lat != null && lat > settings.max_latency_filter_ms) return false;
    }
    return true;
  });

  const isRuTrial = (k: VlessKeyRow): boolean => {
    const cc = String(k.country_code ?? "").trim().toUpperCase();
    if (cc === "RU") return true;
    const nm = String(k.name ?? "").trim();
    return nm.startsWith("🇷🇺");
  };
  const nonRuEligible = eligible.filter((k) => !isRuTrial(k));
  const ruEligible = eligible.filter((k) => isRuTrial(k));
  nonRuEligible.sort(compareVaultKeysBySpeed);
  ruEligible.sort(compareVaultKeysBySpeed);
  const mainKeys = dedupeKeysByEndpoint([...nonRuEligible, ...ruEligible], maxTrials);
  const aiKeys = mainKeys.filter(isAiKey);
  return {
    mode: "auto",
    mainKeys,
    aiKeys,
    allSelectedIds: mainKeys.map((k) => k.id),
  };
}

/** Определяет хост и SSH-конфиг РУ-моста (из сервера панели или ручных настроек). */
export function resolveCascadeBridgeTarget(
  cascade: ConfigVaultCascadeConfig = getConfigVaultSettings().cascade,
): CascadeBridgeTarget | null {
  if (cascade.server_id != null && cascade.server_id > 0) {
    const srv = getServer(cascade.server_id);
    if (!srv || !srv.host?.trim()) return null;
    return {
      host: srv.host.trim(),
      sshConfig: serverToSshConfig(srv),
      source: "server",
      serverId: srv.id,
      serverName: srv.name || srv.host,
    };
  }
  const host = String(cascade.host ?? "").trim();
  if (!host) return null;
  return {
    host,
    sshConfig: {
      host,
      port: cascade.ssh_port || 22,
      username: cascade.ssh_user || "root",
      passwordEnc: cascade.ssh_password_enc || undefined,
      hostKeySha256: cascade.ssh_host_key_sha256 || "",
    },
    source: "manual",
    serverId: null,
    serverName: host,
  };
}

/** Доступна ли выдача каскадных ссылок клиентам (включён + есть хост и Reality public key). */
export function isCascadeActiveForSubscriptions(
  settings: ConfigVaultSettings = getConfigVaultSettings(),
): boolean {
  const c = settings.cascade;
  if (!c?.enabled) return false;
  const target = resolveCascadeBridgeTarget(c);
  if (!target?.host) return false;
  return Boolean(c.reality_public_key?.trim());
}

/** Скрывать ли прямые ключи Конфиг-хранилища (vault:*) из подписок, когда активен каскад. */
export function shouldHideDirectVaultKeysForCascade(
  settings: ConfigVaultSettings = getConfigVaultSettings(),
): boolean {
  return isCascadeActiveForSubscriptions(settings) && settings.cascade.hide_direct_vault_keys === true;
}

/** Добавленные серверы панели с флагом cascade_via_bridge = 1, которые идут через РУ-мост (замена на месте). */
export function listCascadePanelServers(
  cascade: ConfigVaultCascadeConfig = getConfigVaultSettings().cascade,
  servers: ServerRow[] = listDeployedServers(),
): CascadePanelServerEntry[] {
  if (cascade.cascade_panel_servers === false) return [];
  const target = resolveCascadeBridgeTarget(cascade);
  const bridgeHost = target?.host?.trim().toLowerCase() || "";
  const eligible = servers
    .filter((s) => {
      if (s.cascade_via_bridge !== 1) return false;
      if (cascade.server_id != null && s.id === cascade.server_id) return false;
      const h = String(s.host ?? "").trim().toLowerCase();
      if (!h || (bridgeHost && h === bridgeHost)) return false;
      return true;
    })
    .sort((a, b) => a.id - b.id);

  const autoPort = cascade.auto_entry_enabled !== false ? cascade.auto_port || 8442 : null;
  const usedPorts = new Set<number>([
    ...(autoPort ? [autoPort] : []),
    cascade.main_port || 8443,
    cascade.ai_port || 8444,
    cascade.api_port || 10089,
  ]);
  let nextPort = Math.max(cascade.main_port || 8443, cascade.ai_port || 8444) + 1;
  const allocPort = (): number | null => {
    while (usedPorts.has(nextPort) && nextPort < 65535) nextPort += 1;
    if (nextPort >= 65535) return null;
    usedPorts.add(nextPort);
    const p = nextPort;
    nextPort += 1;
    return p;
  };
  const out: CascadePanelServerEntry[] = [];
  for (const s of eligible) {
    const vlessPort = allocPort();
    if (!vlessPort) break;
    const wantHy2 = s.hysteria2_deployed === 1 && s.hysteria2_in_subscriptions === 1;
    const hy2Port = wantHy2 ? allocPort() : null;
    const rawName = String(s.name || `Сервер #${s.id}`).trim();
    const kkFallback = `KK-${publicBrandName("VPN")}`;
    let kkLabel = ensureKkPanelLabel(rawName, kkFallback);
    if (!/\bKK-/i.test(kkLabel)) {
      const flagMatch = /^((?:[\u{1F1E6}-\u{1F1FF}]{2}|\p{Emoji_Presentation})\s+)/u.exec(kkLabel);
      kkLabel = flagMatch ? `${flagMatch[1]}KK-${kkLabel.slice(flagMatch[1].length)}` : `KK-${kkLabel}`;
    }
    out.push({
      server: s,
      kind: `srv-${s.id}`,
      port: vlessPort,
      hy2Port,
      label: kkLabel,
    });
  }
  return out;
}

export function allocateTrialKeyPorts(
  c: ConfigVaultCascadeConfig,
  mainKeys: VlessKeyRow[],
  panelServers: CascadePanelServerEntry[],
): Map<number, number> {
  const panelPorts = panelServers.flatMap((p) => (p.hy2Port ? [p.port, p.hy2Port] : [p.port]));
  const autoPort = c.auto_entry_enabled !== false ? c.auto_port || 8442 : null;
  const usedPorts = new Set<number>([
    ...(autoPort ? [autoPort] : []),
    c.main_port || 8443,
    c.ai_port || 8444,
    c.api_port || 10089,
    ...panelPorts,
  ]);
  const sortedKeys = [...mainKeys].sort((a, b) => a.id - b.id);
  const portById = new Map<number, number>();
  // Первый проход: сохраняем существующую привязку id -> port из last_synced_trial_keys,
  // чтобы добавление нового ключа с меньшим id не сдвигало порты уже развёрнутых ключей.
  if (Array.isArray(c.last_synced_trial_keys) && c.last_synced_trial_keys.length > 0) {
    const prevPortById = new Map<number, number>();
    for (const st of c.last_synced_trial_keys) {
      const id = Number(st?.id);
      const port = Number(st?.port);
      if (Number.isFinite(id) && id > 0 && Number.isFinite(port) && port > 0 && port < 65535) {
        prevPortById.set(id, port);
      }
    }
    for (const k of sortedKeys) {
      const prevPort = prevPortById.get(k.id);
      if (prevPort && !usedPorts.has(prevPort)) {
        usedPorts.add(prevPort);
        portById.set(k.id, prevPort);
      }
    }
  }
  let nextPort = Math.max(c.main_port || 8443, c.ai_port || 8444, ...panelPorts) + 1;
  for (const k of sortedKeys) {
    if (portById.has(k.id)) continue;
    while (usedPorts.has(nextPort) && nextPort < 65535) nextPort += 1;
    if (nextPort >= 65535) break;
    usedPorts.add(nextPort);
    portById.set(k.id, nextPort);
    nextPort += 1;
  }
  return portById;
}

export function formatCascadeTrialLabel(k: VlessKeyRow): { label: string; isAi: boolean } {
  const brand = publicBrandName("VPN");
  const rawName = String(k.name || brand).trim();
  let label = ensureKkPanelLabel(rawName, `KK-${brand}`);
  if (!/\bKK-/i.test(label)) {
    const flagMatch = /^((?:[\u{1F1E6}-\u{1F1FF}]{2}|\p{Emoji_Presentation})\s+)/u.exec(label);
    label = flagMatch ? `${flagMatch[1]}KK-${label.slice(flagMatch[1].length)}` : `KK-${label}`;
  }
  const ai = isAiKey(k);
  if (ai && !label.includes("+AI")) label = `${label} +AI`;
  return { label, isAi: ai };
}

export function parseExtraObject(raw: string): Record<string, unknown> | undefined {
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
