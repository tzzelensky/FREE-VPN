import { createHash, randomUUID } from "node:crypto";
import {
  isValidConfigVaultUri,
  isValidHysteriaUri,
  isValidTrojanUri,
  isValidVlessUri,
  isValidWhitelistVaultUri,
  labelFromProxyUri,
} from "./extraVless.js";
import { formatSubscriptionNodeName } from "./subscriptionNodeName.js";
import { firstRealityShortId } from "./vlessLinkHints.js";
import { resolveCountryCodeForHost } from "./configVaultGeminiChecker.js";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Идентификатор клиента в VLESS URI (UUID, числовой id, произвольная строка). */
export function isValidVlessUserId(s: string): boolean {
  const v = String(s ?? "").trim();
  if (!v || v.length > 512) return false;
  if (/\s/.test(v)) return false;
  return true;
}

/** RFC UUID (для справки / строгих случаев). */
export function isValidUuid(s: string): boolean {
  return UUID_RE.test(String(s ?? "").trim());
}

export type ParsedVlessParams = {
  protocol?: string;
  address: string;
  port: number;
  uuid: string;
  network: string;
  security: string;
  flow: string;
  sni: string;
  fingerprint: string;
  publicKey: string;
  shortId: string;
  /** Reality spiderX / spx (path). */
  spiderX: string;
  remark: string;
  encryption: string;
  alpn: string;
  path: string;
  host: string;
  mode: string;
  serviceName?: string;
  obfs?: string;
  obfsPassword?: string;
  mport?: string;
  allowInsecure: boolean;
  /** SHA-256 fingerprint сертификата (pcs / pinnedPeerCertSha256). */
  pinnedPeerCertSha256: string;
  /** Сырой JSON из query `extra` (для xhttp). */
  extra: string;
};

export type ParsedProxyUri = ParsedVlessParams;

export function parseVlessUri(raw: string): ParsedVlessParams | null {
  const uri = raw.trim();
  if (!isValidVlessUri(uri)) return null;
  try {
    const u = new URL(uri);
    const uuid = decodeURIComponent(u.username || "").trim();
    const address = u.hostname.trim();
    const port = u.port ? Number(u.port) : 443;
    if (!address || !Number.isFinite(port) || port < 1 || port > 65535) return null;
    if (!isValidVlessUserId(uuid)) return null;
    const q = u.searchParams;
    const network = (q.get("type") || "tcp").trim().toLowerCase();
    const security = (q.get("security") || "none").trim().toLowerCase();
    const flow = (q.get("flow") || "").trim();
    const sni = (q.get("sni") || q.get("serverName") || "").trim();
    const fingerprint = (q.get("fp") || "").trim();
    const publicKey = (q.get("pbk") || "").trim();
    const shortId = (q.get("sid") || "").trim();
    const spiderX = (q.get("spx") || q.get("spiderX") || "").trim();
    const encryption = (q.get("encryption") || "none").trim() || "none";
    const alpn = (q.get("alpn") || "").trim();
    const path = (q.get("path") || q.get("serviceName") || "").trim();
    const host = (q.get("host") || "").trim();
    const mode = (q.get("mode") || "").trim();
    const allowInsecure =
      q.get("allowInsecure") === "1" ||
      q.get("allowInsecure") === "true" ||
      q.get("insecure") === "1" ||
      q.get("insecure") === "true";
    const pinnedPeerCertSha256 = (
      q.get("pcs") ||
      q.get("pinnedPeerCertSha256") ||
      q.get("pinSHA256") ||
      ""
    )
      .trim()
      .replace(/:/g, "")
      .toLowerCase();
    const extra = (q.get("extra") || "").trim();
    let remark = "";
    if (u.hash.length > 1) {
      try {
        remark = decodeURIComponent(u.hash.slice(1)).trim();
      } catch {
        remark = u.hash.slice(1).trim();
      }
    }
    return {
      protocol: "vless",
      address,
      port: Math.floor(port),
      uuid,
      network,
      security,
      flow,
      sni,
      fingerprint,
      publicKey,
      shortId,
      spiderX,
      remark,
      encryption,
      alpn,
      path,
      host,
      mode,
      allowInsecure,
      pinnedPeerCertSha256,
      extra,
    };
  } catch {
    return null;
  }
}

function maskMiddle(value: string, head = 4, tail = 0): string {
  const v = String(value ?? "").trim();
  if (!v) return "";
  if (v.length <= head + tail + 2) return "****";
  return `${v.slice(0, head)}****${tail > 0 ? v.slice(-tail) : ""}`;
}

/** Маскированная ссылка для UI и логов (без полного uuid и секретов в query). */
export function maskVlessUri(raw: string): string {
  return maskProxyUri(raw);
}

export function maskProxyUri(raw: string): string {
  const uri = raw.trim();
  if (!uri) return "";
  try {
    const u = new URL(uri);
    const user = decodeURIComponent(u.username || "");
    const maskedUser = maskMiddle(user, 4, 0);
    const host = u.hostname;
    const port = u.port || "443";
    const hasQuery = u.search.length > 1;
    const hash = u.hash ? u.hash : "";
    const scheme = u.protocol.replace(/:$/, "");
    return `${scheme}://${maskedUser}@${host}:${port}${hasQuery ? "?..." : ""}${hash ? hash : ""}`;
  } catch {
    const at = uri.indexOf("@");
    if (at > 8) {
      const prefix = uri.slice(0, at + 1);
      const rest = uri.slice(at);
      return `${prefix}****${rest.length > 40 ? rest.slice(0, 40) + "..." : rest}`;
    }
    return maskMiddle(uri, 12, 4);
  }
}

export function validateConfigVaultKeyInput(
  name: string,
  rawUri: string,
  existingUris: string[],
): string | null {
  const n = name.trim();
  if (!n) return "Укажите название ключа";
  const uri = rawUri.trim();
  if (!isValidConfigVaultUri(uri)) {
    return "Ссылка должна начинаться с vless://, trojan:// или hysteria2://";
  }
  const parsed = parseProxyUri(uri);
  if (!parsed) return "Некорректная ссылка (адрес, порт или авторизация)";
  const key = uri.toLowerCase();
  if (existingUris.some((x) => x.trim().toLowerCase() === key)) {
    return "Такой ключ уже есть в хранилище";
  }
  return null;
}

/** @deprecated Используйте validateConfigVaultKeyInput */
export function validateVlessKeyInput(name: string, rawUri: string, existingUris: string[]): string | null {
  return validateConfigVaultKeyInput(name, rawUri, existingUris);
}

/** Меняет фрагмент #… в vless:// / trojan:// / hysteria2:// (название в клиенте). */
export function setProxyUriRemark(rawUri: string, remark: string): string | null {
  const uri = rawUri.trim();
  if (!isValidConfigVaultUri(uri)) return null;
  const name = remark.trim().slice(0, 120);
  if (!name) return null;
  const hash = `#${encodeURIComponent(name)}`;
  const cut = uri.indexOf("#");
  const next = cut >= 0 ? uri.slice(0, cut) + hash : uri + hash;
  return parseProxyUri(next) ? next : null;
}

/** Возвращает URI без фрагмента #remark */
export function stripProxyUriHash(rawUri: string): string {
  const u = String(rawUri ?? "").trim();
  const idx = u.indexOf("#");
  return idx >= 0 ? u.slice(0, idx) : u;
}

/**
 * Уникальная сигнатура конфигурации подключения прокси-узла (без учета #remark).
 * Включает протокол, адрес, порт, uuid, тип безопасности, транспорт/сеть, sni, flow, pbk, sid, path, host.
 */
export function proxyConfigSignature(p: ParsedProxyUri): string {
  const proto = (p.protocol || "").toLowerCase();
  const addr = (p.address || "").toLowerCase();
  const port = p.port || 0;
  const uuid = (p.uuid || "").toLowerCase();
  const sec = (p.security || "").toLowerCase();
  const net = (p.network || "").toLowerCase();
  const sni = (p.sni || "").toLowerCase();
  const flow = (p.flow || "").toLowerCase();
  const pbk = p.publicKey || "";
  const sid = (p.shortId || "").toLowerCase();
  const path = p.path || "";
  const host = (p.host || "").toLowerCase();
  return `${proto}:${addr}:${port}:${uuid}:${sec}:${net}:${sni}:${flow}:${pbk}:${sid}:${path}:${host}`;
}

/**
 * Проверяет, относятся ли два разобранных прокси к одной и той же конфигурации подключения.
 */
export function areProxyConfigsEquivalent(a: ParsedProxyUri, b: ParsedProxyUri): boolean {
  if ((a.protocol || "").toLowerCase() !== (b.protocol || "").toLowerCase()) return false;
  if (a.address.toLowerCase() !== b.address.toLowerCase()) return false;
  if (a.port !== b.port) return false;
  if ((a.uuid || "").toLowerCase() !== (b.uuid || "").toLowerCase()) return false;
  if ((a.security || "").toLowerCase() !== (b.security || "").toLowerCase()) return false;
  if ((a.network || "").toLowerCase() !== (b.network || "").toLowerCase()) return false;
  if ((a.sni || "").toLowerCase() !== (b.sni || "").toLowerCase()) return false;
  if ((a.flow || "").toLowerCase() !== (b.flow || "").toLowerCase()) return false;
  if ((a.publicKey || "") !== (b.publicKey || "")) return false;
  if ((a.shortId || "").toLowerCase() !== (b.shortId || "").toLowerCase()) return false;
  if ((a.path || "") !== (b.path || "")) return false;
  if ((a.host || "").toLowerCase() !== (b.host || "").toLowerCase()) return false;
  return true;
}

/** Подставляет в URI имя узла с суффиксом пользователя (как у серверов). */
export function applyUserRemarkToProxyUri(
  rawUri: string,
  baseName: string,
  userName?: string | null,
  countryCode?: string | null,
): string {
  const base = baseName.trim() || defaultNameFromUri(rawUri);
  const remark = formatSubscriptionNodeName(base, userName, countryCode);
  return setProxyUriRemark(rawUri, remark) ?? rawUri;
}

/** Приводит remark узла к виду «[Флаг] DEMO-VPN [+AI]», сохраняя оригинальный URI. */
export function withBrandedVpnRemark(uri: string, countryCode?: string | null): string {
  const parsed = parseProxyUri(uri);
  const original = defaultNameFromUri(uri, "");
  const name = brandedVpnNameFromOriginal(original, parsed?.address, countryCode);
  return setProxyUriRemark(uri, name) ?? uri;
}

export function defaultNameFromUri(uri: string, fallback = "VLESS"): string {
  const parsed = parseProxyUri(uri);
  if (parsed?.remark) return parsed.remark.slice(0, 120);
  return labelFromProxyUri(uri).slice(0, 120) || fallback;
}

import {
  countryFlagEmoji,
  extractCountryFlag,
  extractLeadingCountryFlag,
  COUNTRY_PATTERNS,
  detectCountryCodeFromText,
  detectCountryCodeFromHost,
  resolveCountryFlag,
  brandedVpnNameFromOriginal,
} from "./countryFlagUtils.js";

export {
  countryFlagEmoji,
  extractCountryFlag,
  extractLeadingCountryFlag,
  COUNTRY_PATTERNS,
  detectCountryCodeFromText,
  detectCountryCodeFromHost,
  resolveCountryFlag,
  brandedVpnNameFromOriginal,
};

/**
 * Асинхронное сопоставление с запросом GeoIP при отсутствии в кэше.
 */
export async function asyncResolveCountryFlag(
  name: string,
  hostOrIp?: string,
  countryCode?: string | null,
): Promise<string> {
  const syncFlag = resolveCountryFlag(name, hostOrIp, countryCode);
  if (syncFlag) return syncFlag;

  if (hostOrIp) {
    try {
      const cc = await resolveCountryCodeForHost(hostOrIp);
      if (cc) {
        const flag = countryFlagEmoji(cc);
        if (flag) return flag;
      }
    } catch {
      /* ignore lookup errors */
    }
  }

  return "🇪🇺";
}

function emptyLinkTransportFields(): Pick<
  ParsedVlessParams,
  "encryption" | "alpn" | "path" | "host" | "mode" | "allowInsecure" | "pinnedPeerCertSha256" | "extra"
> {
  return {
    encryption: "none",
    alpn: "",
    path: "",
    host: "",
    mode: "",
    allowInsecure: false,
    pinnedPeerCertSha256: "",
    extra: "",
  };
}

export function parseTrojanUri(raw: string): ParsedVlessParams | null {
  const uri = raw.trim();
  if (!isValidTrojanUri(uri)) return null;
  try {
    const u = new URL(uri);
    const password = decodeURIComponent(u.username || "").trim();
    const address = u.hostname.trim();
    const port = u.port ? Number(u.port) : 443;
    if (!address || !password || !Number.isFinite(port) || port < 1 || port > 65535) return null;
    const q = u.searchParams;
    const network = (q.get("type") || "tcp").trim().toLowerCase();
    const security = (q.get("security") || "tls").trim().toLowerCase();
    const sni = (q.get("sni") || q.get("peer") || "").trim();
    const fingerprint = (q.get("fp") || "").trim();
    let remark = "";
    if (u.hash.length > 1) {
      try {
        remark = decodeURIComponent(u.hash.slice(1)).trim();
      } catch {
        remark = u.hash.slice(1).trim();
      }
    }
    const allowInsecure =
      q.get("allowInsecure") === "1" ||
      q.get("allowInsecure") === "true" ||
      q.get("insecure") === "1" ||
      q.get("insecure") === "true";
    const pinnedPeerCertSha256 = (
      q.get("pcs") ||
      q.get("pinnedPeerCertSha256") ||
      q.get("pinSHA256") ||
      ""
    )
      .trim()
      .replace(/:/g, "")
      .toLowerCase();
    return {
      protocol: "trojan",
      address,
      port: Math.floor(port),
      uuid: password,
      network,
      security,
      flow: "",
      sni,
      fingerprint,
      publicKey: "",
      shortId: "",
      spiderX: "",
      remark,
      ...emptyLinkTransportFields(),
      path: (q.get("path") || "").trim(),
      host: (q.get("host") || "").trim(),
      serviceName: (q.get("serviceName") || "").trim(),
      alpn: (q.get("alpn") || "").trim(),
      allowInsecure,
      pinnedPeerCertSha256,
    };
  } catch {
    return null;
  }
}

export function parseProxyUri(raw: string): ParsedVlessParams | null {
  const vless = parseVlessUri(raw);
  if (vless) return vless;
  const trojan = parseTrojanUri(raw);
  if (trojan) return trojan;
  const uri = raw.trim();
  if (!isValidHysteriaUri(uri)) return null;
  try {
    const u = new URL(uri);
    const user = decodeURIComponent(u.username || "").trim();
    const pass = decodeURIComponent(u.password || "").trim();
    // userpass: username:password; одиночный auth — только username
    const auth = pass ? `${user}:${pass}` : user;
    const address = u.hostname.trim();
    const port = u.port ? Number(u.port) : 443;
    if (!address || !auth || !Number.isFinite(port) || port < 1 || port > 65535) return null;
    const q = u.searchParams;
    const sni = (q.get("sni") || q.get("serverName") || "").trim();
    const fingerprint = (q.get("fp") || "").trim();
    const obfs = (q.get("obfs") || "").trim();
    const obfsPassword = (q.get("obfs-password") || q.get("obfs_password") || q.get("obfsParam") || "").trim();
    const mport = (q.get("mport") || q.get("ports") || "").trim();
    const allowInsecure =
      q.get("allowInsecure") === "1" ||
      q.get("allowInsecure") === "true" ||
      q.get("insecure") === "1" ||
      q.get("insecure") === "true";
    const pinnedPeerCertSha256 = (
      q.get("pcs") ||
      q.get("pinnedPeerCertSha256") ||
      q.get("pinSHA256") ||
      ""
    )
      .trim()
      .replace(/:/g, "")
      .toLowerCase();
    let remark = "";
    if (u.hash.length > 1) {
      try {
        remark = decodeURIComponent(u.hash.slice(1)).trim();
      } catch {
        remark = u.hash.slice(1).trim();
      }
    }
    return {
      protocol: u.protocol === "hysteria2:" ? "hysteria2" : "hysteria",
      address,
      port: Math.floor(port),
      uuid: auth,
      network: u.protocol === "hysteria2:" ? "hysteria2" : "hysteria",
      security: "tls",
      flow: "",
      sni,
      fingerprint,
      publicKey: "",
      shortId: "",
      spiderX: "",
      remark,
      ...emptyLinkTransportFields(),
      obfs,
      obfsPassword,
      mport,
      allowInsecure,
      pinnedPeerCertSha256,
    };
  } catch {
    return null;
  }
}

export function newVaultKeyId(): string {
  return randomUUID();
}

type JsonRecord = Record<string, unknown>;

function asRecord(v: unknown): JsonRecord | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as JsonRecord) : null;
}

/** Сборка vless:// из outbound Xray/Happ (protocol vless). */
function buildVlessUriFromOutbound(
  outbound: JsonRecord,
  remarks: string,
): { uri: string; name: string } | { error: string } {
  const settings = asRecord(outbound.settings);
  const vnextArr = settings && Array.isArray(settings.vnext) ? settings.vnext : [];
  const vnext = asRecord(vnextArr[0]);
  if (!vnext) return { error: "Не найден settings.vnext[0]" };

  const address = String(vnext.address ?? "").trim();
  const port = Math.floor(Number(vnext.port) || 443);
  if (!address) return { error: "Пустой address в vnext" };
  if (port < 1 || port > 65535) return { error: "Некорректный port в vnext" };

  const usersArr = Array.isArray(vnext.users) ? vnext.users : [];
  const user0 = asRecord(usersArr[0]);
  if (!user0) return { error: "Не найден users[0] в vnext" };

  const uuid = String(user0.id ?? "").trim();
  if (!isValidVlessUserId(uuid)) return { error: "Некорректный id пользователя в vnext" };

  const flow = String(user0.flow ?? "").trim();
  const encryption = String(user0.encryption ?? "none").trim() || "none";

  const stream = asRecord(outbound.streamSettings);
  const network = String(stream?.network ?? "tcp").trim().toLowerCase() || "tcp";
  const security = String(stream?.security ?? "none").trim().toLowerCase() || "none";

  const q = new URLSearchParams();
  q.set("encryption", encryption);
  q.set("type", network);
  if (security && security !== "none") q.set("security", security);
  if (flow) q.set("flow", flow);

  if (security === "reality") {
    const rs = asRecord(stream?.realitySettings);
    const sni = String(rs?.serverName ?? rs?.servername ?? "").trim();
    const fp = String(rs?.fingerprint ?? "").trim();
    const pbk = String(rs?.publicKey ?? "").trim();
    const sid = rs ? firstRealityShortId(rs) : "";
    if (sni) q.set("sni", sni);
    if (fp) q.set("fp", fp);
    if (pbk) q.set("pbk", pbk);
    if (sid) q.set("sid", sid);
  } else if (security === "tls") {
    const tls = asRecord(stream?.tlsSettings);
    const sni = String(tls?.serverName ?? "").trim();
    if (sni) q.set("sni", sni);
    const fp = String(tls?.fingerprint ?? "").trim();
    if (fp) q.set("fp", fp);
    const alpnArr = Array.isArray(tls?.alpn) ? tls!.alpn.map((x) => String(x).trim()).filter(Boolean) : [];
    if (alpnArr.length) q.set("alpn", alpnArr.join(","));
  }

  if (network === "grpc") {
    const gs = asRecord(stream?.grpcSettings);
    const serviceName = String(gs?.serviceName ?? "").trim();
    if (serviceName) q.set("serviceName", serviceName);
  } else if (network === "ws") {
    const ws = asRecord(stream?.wsSettings);
    const path = String(ws?.path ?? "").trim();
    if (path) q.set("path", path);
    const headers = asRecord(ws?.headers);
    const host = String(headers?.Host ?? headers?.host ?? "").trim();
    if (host) q.set("host", host);
  } else if (network === "tcp") {
    const tcp = asRecord(stream?.tcpSettings);
    const header = asRecord(tcp?.header);
    const request = asRecord(header?.request);
    const pathArr = request && Array.isArray(request.path) ? request.path : [];
    const path = String(pathArr[0] ?? "").trim();
    if (path) q.set("path", path);
  } else if (network === "xhttp" || network === "splithttp" || network === "httpupgrade") {
    const xs =
      asRecord(stream?.xhttpSettings) ??
      asRecord(stream?.splithttpSettings) ??
      asRecord(stream?.httpupgradeSettings);
    if (xs) {
      const path = String(xs.path ?? "").trim();
      if (path) q.set("path", path);
      const host = String(xs.host ?? "").trim();
      if (host) q.set("host", host);
      const mode = String(xs.mode ?? "").trim();
      if (mode) q.set("mode", mode);
      const extra = xs.extra;
      if (extra != null && (typeof extra === "object" || typeof extra === "string")) {
        const extraStr = typeof extra === "string" ? extra.trim() : JSON.stringify(extra);
        if (extraStr && extraStr !== "{}" && extraStr !== "null") q.set("extra", extraStr);
      }
    }
  }

  const tag = String(outbound.tag ?? "").trim();
  const hashName = remarks || tag || `${address}:${port}`;
  const hash = `#${encodeURIComponent(hashName)}`;
  const uri = `vless://${encodeURIComponent(uuid)}@${address}:${port}?${q.toString()}${hash}`;
  if (!parseVlessUri(uri)) return { error: "Не удалось собрать корректную VLESS-ссылку из JSON" };

  const name =
    (tag && remarks ? `${remarks} · ${tag}` : remarks || tag || defaultNameFromUri(uri, "Белый список")).slice(
      0,
      120,
    ) || `Белый список ${address}`;
  return { uri, name };
}

/** Сборка hysteria2:// из outbound Happ/Finalmask (protocol hysteria, version 2). */
function buildHysteria2UriFromOutbound(
  outbound: JsonRecord,
  remarks: string,
): { uri: string; name: string } | { error: string } {
  const settings = asRecord(outbound.settings);
  const address = String(settings?.address ?? "").trim();
  const port = Math.floor(Number(settings?.port) || 443);
  if (!address) return { error: "Пустой address в hysteria outbound" };
  if (port < 1 || port > 65535) return { error: "Некорректный port в hysteria outbound" };

  const stream = asRecord(outbound.streamSettings);
  const hs = asRecord(stream?.hysteriaSettings) ?? asRecord(stream?.hysteria2Settings);
  const auth = String(hs?.auth ?? settings?.auth ?? settings?.password ?? "").trim();
  if (!auth) return { error: "Не найден auth в hysteria outbound" };

  const version = Math.floor(Number(settings?.version ?? hs?.version ?? 2));
  if (version !== 2) return { error: "Поддерживается только Hysteria v2 (version: 2)" };

  const tls = asRecord(stream?.tlsSettings);
  const sni = String(tls?.serverName ?? tls?.servername ?? "").trim();
  const fp = String(tls?.fingerprint ?? "").trim();
  const pin = String(tls?.pinnedPeerCertSha256 ?? "")
    .trim()
    .replace(/:/g, "")
    .toLowerCase();
  const insecure = tls?.allowInsecure === true || Boolean(pin) ? "1" : "0";

  const q = new URLSearchParams();
  q.set("insecure", insecure);
  if (sni) q.set("sni", sni);
  if (fp) q.set("fp", fp);
  if (pin) {
    q.set("pinSHA256", pin);
    q.set("pcs", pin);
  }

  const tag = String(outbound.tag ?? "").trim();
  const hashName = (tag && remarks ? `${remarks} · ${tag}` : remarks || tag || `${address}:${port}`).slice(0, 120);
  const uri = `hysteria2://${encodeURIComponent(auth)}@${address}:${port}/?${q.toString()}#${encodeURIComponent(hashName)}`;
  if (!parseProxyUri(uri)) return { error: "Не удалось собрать корректную hysteria2-ссылку из JSON" };

  return { uri, name: hashName || `Белый список ${address}` };
}

/** Сборка trojan:// из outbound Xray/Happ (protocol trojan). */
function buildTrojanUriFromOutbound(
  outbound: JsonRecord,
  remarks: string,
): { uri: string; name: string } | { error: string } {
  const settings = asRecord(outbound.settings);
  const serversArr = settings && Array.isArray(settings.servers) ? settings.servers : [];
  const srv = asRecord(serversArr[0]);
  if (!srv) return { error: "Не найден settings.servers[0]" };

  const address = String(srv.address ?? "").trim();
  const port = Math.floor(Number(srv.port) || 443);
  const password = String(srv.password ?? "").trim();
  if (!address) return { error: "Пустой address в trojan servers" };
  if (!password) return { error: "Пустой password в trojan servers" };
  if (port < 1 || port > 65535) return { error: "Некорректный port в trojan servers" };

  const stream = asRecord(outbound.streamSettings);
  const network = String(stream?.network ?? "tcp").trim().toLowerCase() || "tcp";
  const security = String(stream?.security ?? "tls").trim().toLowerCase() || "tls";

  const q = new URLSearchParams();
  q.set("security", security);
  q.set("type", network);
  if (security === "tls") {
    const tls = asRecord(stream?.tlsSettings);
    const sni = String(tls?.serverName ?? tls?.servername ?? "").trim();
    const fp = String(tls?.fingerprint ?? "").trim();
    if (sni) q.set("sni", sni);
    if (fp) q.set("fp", fp);
    const pin = String(tls?.pinnedPeerCertSha256 ?? tls?.pinSHA256 ?? "")
      .trim()
      .replace(/:/g, "")
      .toLowerCase();
    if (pin) {
      q.set("pinSHA256", pin);
      q.set("pcs", pin);
    } else if (tls?.allowInsecure === true) {
      q.set("allowInsecure", "1");
    }
  } else if (network === "ws") {
    const ws = asRecord(stream?.wsSettings);
    const path = String(ws?.path ?? "").trim();
    if (path) q.set("path", path);
    const headers = asRecord(ws?.headers);
    const host = String(headers?.Host ?? headers?.host ?? "").trim();
    if (host) q.set("host", host);
  }

  const tag = String(outbound.tag ?? "").trim();
  const hashName = (tag && remarks ? `${remarks} · ${tag}` : remarks || tag || `${address}:${port}`).slice(0, 120);
  const uri = `trojan://${encodeURIComponent(password)}@${address}:${port}?${q.toString()}#${encodeURIComponent(hashName)}`;
  if (!parseTrojanUri(uri)) return { error: "Не удалось собрать корректную trojan-ссылку из JSON" };

  return { uri, name: hashName || `Ключ ${address}` };
}

/** Сборка vless://, trojan:// или hysteria2:// из JSON-конфига клиента (все proxy-outbound). */
export function buildProxyUrisFromClientJson(
  jsonText: string,
): { uris: { uri: string; name: string }[] } | { error: string } {
  let root: unknown;
  try {
    root = JSON.parse(jsonText);
  } catch {
    return { error: "Некорректный JSON" };
  }
  const obj = asRecord(root);
  if (!obj) return { error: "Ожидается JSON-объект" };

  const remarks = String(obj.remarks ?? "").trim();
  const outbounds = Array.isArray(obj.outbounds) ? obj.outbounds : [];
  const uris: { uri: string; name: string }[] = [];
  const protocols = new Set<string>();

  for (const item of outbounds) {
    const outbound = asRecord(item);
    if (!outbound) continue;
    const protocol = String(outbound.protocol ?? "").trim().toLowerCase();
    if (protocol !== "vless" && protocol !== "hysteria" && protocol !== "trojan") continue;
    protocols.add(protocol);

    const built =
      protocol === "vless"
        ? buildVlessUriFromOutbound(outbound, remarks)
        : protocol === "trojan"
          ? buildTrojanUriFromOutbound(outbound, remarks)
          : buildHysteria2UriFromOutbound(outbound, remarks);
    if ("error" in built) continue;
    uris.push(built);
  }

  if (uris.length === 0) {
    if (protocols.size > 0) {
      return {
        error: `Не удалось собрать ссылки из outbound (${[...protocols].join(", ")}). Проверьте address, port и auth/id.`,
      };
    }
    return {
      error: "В JSON не найден outbound с protocol: vless, trojan или hysteria",
    };
  }

  return { uris };
}

/** Хост-маркер для JSON-профилей Happ без извлекаемого proxy-URI (balancer / routing). */
export const CLIENT_JSON_PROFILE_HOST = "json-profile.local";

export function isClientJsonProfileUri(uri: string): boolean {
  const p = parseProxyUri(uri);
  return p?.address === CLIENT_JSON_PROFILE_HOST;
}

function hasRoutingBalancers(obj: Record<string, unknown>): boolean {
  const routing = asRecord(obj.routing);
  return Array.isArray(routing?.balancers) && routing!.balancers.length > 0;
}

function isHappClientJsonProfile(obj: Record<string, unknown>): boolean {
  if (!Array.isArray(obj.outbounds) || obj.outbounds.length === 0) return false;
  return (
    obj.remarks != null ||
    obj.routing != null ||
    obj.dns != null ||
    obj.inbounds != null ||
    obj.burstObservatory != null ||
    obj.observatory != null
  );
}

/** Детерминированный vless:// для хранения полного client_json без реальных узлов. */
export function syntheticUriForClientJson(jsonText: string, remark: string): string {
  const hash = createHash("sha256").update(jsonText).digest("hex");
  const uuid = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
  const name = (remark.trim() || "JSON-профиль").slice(0, 120);
  return `vless://${uuid}@${CLIENT_JSON_PROFILE_HOST}:443?encryption=none&type=tcp&security=none#${encodeURIComponent(name)}`;
}

export type WhitelistJsonImportItem = {
  uri: string;
  name: string;
  /** Полный JSON-профиль для Happ (passthrough). */
  client_json: string | null;
};

function itemsFromClientProfile(profile: Record<string, unknown>): WhitelistJsonImportItem[] | { error: string } {
  const jsonText = JSON.stringify(profile);
  const remarks = String(profile.remarks ?? "").trim();
  const built = buildProxyUrisFromClientJson(jsonText);
  const balancers = hasRoutingBalancers(profile);

  if (!("error" in built) && built.uris.length > 0) {
    // Профиль с balancer / сложным routing — один ключ с полным JSON для Happ.
    if (balancers) {
      const first = built.uris[0]!;
      return [
        {
          uri: first.uri,
          name: (remarks || first.name).slice(0, 120),
          client_json: jsonText,
        },
      ];
    }
    return built.uris.map((u) => ({
      uri: u.uri,
      name: u.name,
      client_json: jsonText,
    }));
  }

  // Авто-выбор / routing-only: нет vless/trojan/hysteria, но это валидный Happ client JSON.
  if (isHappClientJsonProfile(profile)) {
    const name = (remarks || "JSON-профиль").slice(0, 120);
    return [
      {
        uri: syntheticUriForClientJson(jsonText, name),
        name,
        client_json: jsonText,
      },
    ];
  }

  return {
    error:
      "error" in built
        ? built.error
        : "В JSON не найден outbound с protocol: vless, trojan или hysteria",
  };
}

/**
 * Импорт в БС: один/несколько Happ/Xray профилей (объект или массив),
 * либо экспорт `{ keys: [...] }`. Полные профили с balancer сохраняются как client_json.
 */
export function parseWhitelistJsonImport(
  jsonText: string,
): { items: WhitelistJsonImportItem[] } | { error: string } {
  let root: unknown;
  try {
    root = JSON.parse(jsonText);
  } catch {
    return { error: "Некорректный JSON" };
  }

  if (Array.isArray(root)) {
    const items: WhitelistJsonImportItem[] = [];
    const errors: string[] = [];
    for (let i = 0; i < root.length; i++) {
      const profile = asRecord(root[i]);
      if (!profile) {
        errors.push(`Элемент ${i + 1}: ожидается JSON-объект`);
        continue;
      }
      const part = itemsFromClientProfile(profile);
      if ("error" in part) {
        errors.push(`Элемент ${i + 1}: ${part.error}`);
        continue;
      }
      items.push(...part);
    }
    if (items.length > 0) return { items };
    return { error: errors[0] ?? "В JSON-массиве нет импортируемых профилей" };
  }

  const obj = asRecord(root);
  if (!obj) return { error: "Ожидается JSON-объект или массив профилей" };

  if (Array.isArray(obj.keys)) {
    const items: WhitelistJsonImportItem[] = [];
    for (const row of obj.keys) {
      const k = asRecord(row);
      if (!k) continue;
      const uri = String(k.uri ?? k.raw_uri ?? "").trim();
      if (!uri || !isValidWhitelistVaultUri(uri)) continue;
      const name = String(k.name ?? "").trim() || defaultNameFromUri(uri, "Ключ");
      let client_json: string | null = null;
      if (typeof k.client_json === "string" && k.client_json.trim()) {
        client_json = k.client_json.trim();
      } else if (k.client_json && typeof k.client_json === "object") {
        client_json = JSON.stringify(k.client_json);
      }
      items.push({
        uri,
        name: name.slice(0, 120),
        client_json,
      });
    }
    if (items.length > 0) return { items };
    return { error: "В keys нет корректных ссылок (vless://, trojan://, hysteria2://)" };
  }

  const fromProfile = itemsFromClientProfile(obj);
  if ("error" in fromProfile) return fromProfile;
  return { items: fromProfile };
}

export type ConfigVaultJsonImportItem = {
  uri: string;
  name: string;
  active?: boolean;
  /** Полный Happ/Xray профиль — сохраняем для подписки. */
  client_json?: string | null;
};

/**
 * Импорт: JSON-конфиг Xray/Happ или экспорт хранилища `{ keys: [{ name, uri }] }`.
 * Happ-профили с routing/dns сохраняются с полным client_json (как в белых списках).
 */
export function parseConfigVaultJsonImport(
  jsonText: string,
): { items: ConfigVaultJsonImportItem[] } | { error: string } {
  let root: unknown;
  try {
    root = JSON.parse(jsonText);
  } catch {
    return { error: "Некорректный JSON" };
  }

  if (Array.isArray(root)) {
    const items: ConfigVaultJsonImportItem[] = [];
    for (const el of root) {
      const profile = asRecord(el);
      if (!profile) continue;
      const part = itemsFromConfigVaultClientProfile(profile);
      if ("error" in part) continue;
      items.push(...part);
    }
    if (items.length > 0) return { items };
    return {
      error:
        "В массиве нет outbound vless/trojan/hysteria и нет валидных Happ-профилей.",
    };
  }

  const obj = asRecord(root);
  if (!obj) return { error: "Ожидается JSON-объект или массив профилей" };

  if (Array.isArray(obj.keys)) {
    const items: ConfigVaultJsonImportItem[] = [];
    for (const row of obj.keys) {
      const k = asRecord(row);
      if (!k) continue;
      const uri = String(k.uri ?? k.raw_uri ?? "").trim();
      if (!uri) continue;
      if (!isValidConfigVaultUri(uri)) continue;
      const name = String(k.name ?? "").trim() || defaultNameFromUri(uri, "Ключ");
      let client_json: string | null = null;
      if (typeof k.client_json === "string" && k.client_json.trim()) {
        client_json = k.client_json.trim();
      } else if (k.client_json && typeof k.client_json === "object") {
        client_json = JSON.stringify(k.client_json);
      }
      items.push({
        uri,
        name: name.slice(0, 120),
        active: !(k.active === false || k.active === 0 || k.active === "0"),
        client_json,
      });
    }
    if (items.length > 0) return { items };
    return { error: "В keys нет корректных ссылок (vless://, trojan://, hysteria2://)" };
  }

  const fromProfile = itemsFromConfigVaultClientProfile(obj);
  if ("error" in fromProfile) return fromProfile;
  return { items: fromProfile };
}

function itemsFromConfigVaultClientProfile(
  profile: Record<string, unknown>,
): ConfigVaultJsonImportItem[] | { error: string } {
  const jsonText = JSON.stringify(profile);
  const remarks = String(profile.remarks ?? "").trim();
  const built = buildProxyUrisFromClientJson(jsonText);

  if (!("error" in built) && built.uris.length > 0) {
    // Полный Happ-профиль (routing/dns/inbounds) — один ключ с client_json, иначе routing потеряется.
    if (isHappClientJsonProfile(profile)) {
      const first = built.uris[0]!;
      return [
        {
          uri: first.uri,
          name: (remarks || first.name).slice(0, 120),
          client_json: jsonText,
        },
      ];
    }
    return built.uris.map((u) => ({ uri: u.uri, name: u.name, client_json: null }));
  }

  if (isHappClientJsonProfile(profile)) {
    const name = (remarks || "JSON-профиль").slice(0, 120);
    return [
      {
        uri: syntheticUriForClientJson(jsonText, name),
        name,
        client_json: jsonText,
      },
    ];
  }

  return {
    error:
      "error" in built
        ? built.error
        : "В JSON не найден outbound с protocol: vless, trojan или hysteria",
  };
}

/** Сборка vless:// из JSON-конфига Xray (первый vless/hysteria outbound). */
export function buildVlessUriFromXrayJson(jsonText: string): { uri: string; name: string } | { error: string } {
  const built = buildProxyUrisFromClientJson(jsonText);
  if ("error" in built) return built;
  return built.uris[0]!;
}

export function validateWhitelistKeyInput(
  name: string,
  rawUri: string,
  existingUris: string[],
): string | null {
  const n = name.trim();
  if (!n) return "Укажите название ключа";
  const uri = rawUri.trim();
  if (!isValidWhitelistVaultUri(uri)) {
    return "Ссылка должна начинаться с vless://, trojan:// или hysteria2://";
  }
  const parsed = parseProxyUri(uri);
  if (!parsed) return "Некорректная ссылка (адрес, порт или авторизация)";
  const key = uri.toLowerCase();
  if (existingUris.some((x) => x.trim().toLowerCase() === key)) {
    return "Такой ключ уже есть в белых списках";
  }
  return null;
}
