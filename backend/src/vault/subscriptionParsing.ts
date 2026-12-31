import { createHash } from "node:crypto";
import { listConfigVaultKeys } from "../configVaultDb.js";
import {
  defaultNameFromUri,
  brandedVpnNameFromOriginal,
  parseConfigVaultJsonImport,
  parseProxyUri,
  setProxyUriRemark,
} from "../configVaultUri.js";
import { isValidConfigVaultUri } from "../extraVless.js";

export const DIRECT_TIMEOUT_MS = 12_000;
export const VIA_FETCH_TIMEOUT_SEC = 22;
/** Happ первым: ddos-guard часто режет v2rayN (502). */
export const PRIMARY_UA = "Happ/3.0.0";
export const FALLBACK_UA = "v2rayN/6.45";

export type SubscriptionPreviewItem = {
  id: string;
  uri: string;
  original_name: string;
  display_name: string;
  protocol: string;
  address: string;
  port: number;
  already_exists: boolean;
};

function protocolFromUri(uri: string): string {
  const s = uri.trim().toLowerCase();
  if (s.startsWith("vless://")) return "vless";
  if (s.startsWith("trojan://")) return "trojan";
  if (s.startsWith("hysteria2://") || s.startsWith("hysteria://")) return "hy2";
  return "unknown";
}

function subscriptionHwid(): string {
  const fromEnv = String(process.env.CONFIG_VAULT_SUB_HWID ?? "").trim().replace(/-/g, "");
  if (/^[a-f0-9]{16,64}$/i.test(fromEnv)) return fromEnv.slice(0, 32).toLowerCase();
  const seed = `panel-vault-import:${process.env.DATA_PATH ?? "local"}:v2`;
  return createHash("sha256").update(seed).digest("hex").slice(0, 32);
}

export function subscriptionFetchHeaders(userAgent = PRIMARY_UA): Record<string, string> {
  const ua = String(userAgent || PRIMARY_UA).trim() || PRIMARY_UA;
  const isHapp = /^happ/i.test(ua);
  const headers: Record<string, string> = {
    Accept: "*/*",
    "User-Agent": ua,
  };
  if (isHapp) {
    headers["x-hwid"] = subscriptionHwid();
    headers["x-device-os"] = "macOS";
    headers["x-ver-os"] = "15.3.1";
    headers["x-device-model"] = "MacBook Pro";
    headers["x-app-version"] = "3.0.0";
  }
  return headers;
}

/** Base64 subscription body → plaintext, or pass-through if already URIs/JSON. */
export function decodeSubscriptionBody(raw: string): string {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) return "";
  if (/^(vless|trojan|hysteria2?):\/\//im.test(trimmed)) return trimmed;
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) return trimmed;
  const compact = trimmed.replace(/\s+/g, "");
  try {
    const normalized = compact.replace(/-/g, "+").replace(/_/g, "/");
    const padLen = (4 - (normalized.length % 4)) % 4;
    const padded = normalized + "=".repeat(padLen);
    const decoded = Buffer.from(padded, "base64").toString("utf8");
    if (/vless:\/\/|trojan:\/\/|hysteria2?:\/\//i.test(decoded)) return decoded;
    if (decoded.trim().startsWith("{") || decoded.trim().startsWith("[")) return decoded;
  } catch {
    /* fall through */
  }
  return trimmed;
}

export function parseSubscriptionLines(text: string): string[] {
  const decoded = decodeSubscriptionBody(text);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const line of decoded.split(/\r?\n/)) {
    const uri = line.trim();
    if (!uri || uri.startsWith("#")) continue;
    if (!isValidConfigVaultUri(uri)) continue;
    if (!parseProxyUri(uri)) continue;
    const key = uri.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(uri);
  }
  return out;
}

/** URI-строки или Happ/Xray JSON (один профиль / массив профилей). */
export function extractUrisFromSubscriptionBody(text: string): string[] {
  const fromLines = parseSubscriptionLines(text);
  if (fromLines.length > 0) return fromLines;

  const trimmed = String(text ?? "").trim();
  if (!trimmed) return [];
  const decoded = decodeSubscriptionBody(trimmed);
  if (!(decoded.startsWith("{") || decoded.startsWith("["))) return [];

  const parsed = parseConfigVaultJsonImport(decoded);
  if ("error" in parsed) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of parsed.items) {
    const uri = String(item.uri ?? "").trim();
    if (!uri || !isValidConfigVaultUri(uri) || !parseProxyUri(uri)) continue;
    const key = uri.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(uri);
  }
  return out;
}

function isDummyPlaceholderUri(uri: string): boolean {
  const p = parseProxyUri(uri);
  if (!p) return true;
  if (p.address === "0.0.0.0" || p.address === "127.0.0.1") return true;
  if (/^0{8}-0{4}-0{4}-0{4}-0{12}$/i.test(p.uuid || "")) return true;
  return false;
}

export function assertUsableSubscriptionUris(uris: string[]): string[] {
  const usable = uris.filter((u) => !isDummyPlaceholderUri(u));
  if (usable.length === 0 && uris.length > 0) {
    throw new Error(
      "Подписка вернула заглушку (лимит устройств / App not supported). Вставьте тело из Happ или задайте CONFIG_VAULT_SUB_HWID.",
    );
  }
  if (usable.length === 0) {
    throw new Error("По ссылке не найдено валидных конфигов (vless / trojan / hysteria2)");
  }
  return usable;
}

export function buildSubscriptionPreviewItems(uris: string[]): SubscriptionPreviewItem[] {
  const existing = new Set(listConfigVaultKeys().map((k) => k.raw_uri.trim().toLowerCase()));
  return uris.map((uri, i) => {
    const parsed = parseProxyUri(uri)!;
    const withoutHash = uri.includes("#") ? uri.slice(0, uri.indexOf("#")) : uri;
    const already = existing.has(uri.toLowerCase()) || existing.has(withoutHash.toLowerCase());
    let already_exists = already;
    if (!already_exists) {
      for (const ex of existing) {
        const exCut = ex.includes("#") ? ex.slice(0, ex.indexOf("#")) : ex;
        if (exCut === withoutHash.toLowerCase()) {
          already_exists = true;
          break;
        }
      }
    }
    const original = defaultNameFromUri(uri, `Конфиг ${i + 1}`);
    const display = brandedVpnNameFromOriginal(original, parsed.address);
    return {
      id: `tmp-${i}`,
      uri: setProxyUriRemark(uri, display) ?? uri,
      original_name: original,
      display_name: display,
      protocol: protocolFromUri(uri),
      address: parsed.address,
      port: parsed.port,
      already_exists,
    };
  });
}

export function mapNetworkError(e: unknown): Error {
  if (e instanceof Error && e.message && !/^fetch failed$/i.test(e.message) && !/Connect Timeout/i.test(e.message)) {
    if (/таймаут|не удалось|сервер подписки|некоррект|сторонн|заглушк|лимит/i.test(e.message)) return e;
  }
  const parts: string[] = [];
  if (e instanceof Error) {
    parts.push(e.message);
    if (e.cause instanceof Error) parts.push(e.cause.message);
    else if (e.cause) parts.push(String(e.cause));
  } else {
    parts.push(String(e));
  }
  const full = parts.join(" ").toLowerCase();
  if (full.includes("abort") || full.includes("timeout") || full.includes("timed out") || full.includes("budget")) {
    return new Error(
      "Таймаут загрузки ссылки. Проверьте доступность ссылки или вставьте содержимое вручную.",
    );
  }
  if (
    full.includes("fetch failed") ||
    full.includes("econnrefused") ||
    full.includes("enotfound") ||
    full.includes("econnreset") ||
    full.includes("connect")
  ) {
    return new Error(
      "Не удалось скачать ссылку с сервера панели. Вставьте содержимое подписки вручную.",
    );
  }
  return e instanceof Error ? e : new Error(String(e));
}

export function isRetryableFetchError(e: unknown): boolean {
  const msg = (e instanceof Error ? e.message : String(e)).toLowerCase();
  return (
    /400|401|403|404|429|451|500|502|503|520|521|522|523|524|таймаут|timeout|timed out|fetch failed|econn|не удалось|пустой ответ|заглушк|лимит|app not supported|budget|forbidden|not found/i.test(
      msg,
    )
  );
}

export function bodyLooksLikeDeviceLimitStub(text: string): boolean {
  const t = String(text ?? "");
  if (/limit of devices reached/i.test(t)) return true;
  if (/app not supported/i.test(t)) return true;
  const uris = extractUrisFromSubscriptionBody(t);
  if (uris.length === 0) return false;
  return uris.every((u) => isDummyPlaceholderUri(u));
}

/** Возвращает нормализованный URL подписки без подстановки захардкоженных зеркал. */
export function subscriptionUrlCandidates(urlRaw: string): string[] {
  const trimmed = String(urlRaw ?? "").trim();
  if (!trimmed) return [];
  try {
    return [new URL(trimmed).toString()];
  } catch {
    return [trimmed];
  }
}

export function remainingMs(deadline: number): number {
  return Math.max(0, deadline - Date.now());
}

export function ensureBudget(deadline: number): void {
  if (Date.now() >= deadline) {
    throw new Error("Таймаут загрузки ссылки (превышен лимит ожидания)");
  }
}

export type SubscriptionUserInfo = {
  upload?: number;
  download?: number;
  total?: number;
  expire?: number; // timestamp in milliseconds
};

export type FetchSubscriptionResult = {
  body: string;
  userInfo: SubscriptionUserInfo | null;
};

function parseBytesString(raw: string): number | null {
  const clean = raw.replace(/^["']|["']$/g, "").trim();
  const directNum = Number(clean);
  if (Number.isFinite(directNum) && directNum >= 0) {
    return Math.floor(directNum);
  }
  const m = /^(\d+(?:[.,]\d+)?)\s*(gb|mb|kb|гб|мб|кб|g|m|k|b)?$/i.exec(clean);
  if (!m) return null;
  const val = parseFloat(m[1]!.replace(",", "."));
  if (!Number.isFinite(val) || val < 0) return null;
  const unit = (m[2] || "").toLowerCase();
  if (unit.startsWith("g") || unit.startsWith("г")) return Math.round(val * 1073741824);
  if (unit.startsWith("m") || unit.startsWith("м")) return Math.round(val * 1048576);
  if (unit.startsWith("k") || unit.startsWith("к")) return Math.round(val * 1024);
  return Math.round(val);
}

function parseExpireTimestamp(raw: string): number | null {
  const clean = raw.replace(/^["']|["']$/g, "").trim();
  const num = Number(clean);
  if (Number.isFinite(num) && num > 0) {
    return num > 1e11 ? Math.floor(num) : Math.floor(num * 1000);
  }
  const parsedDate = Date.parse(clean);
  if (Number.isFinite(parsedDate) && parsedDate > 0) {
    return parsedDate;
  }
  return null;
}

export function parseSubscriptionUserInfo(headerValue: string | null | undefined): SubscriptionUserInfo | null {
  if (!headerValue || typeof headerValue !== "string") return null;
  const parts = headerValue.split(";");
  const info: SubscriptionUserInfo = {};
  let found = false;
  for (const part of parts) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const rawKey = part.slice(0, eqIdx).trim().toLowerCase();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!rawKey || !rawVal) continue;
    if (rawKey === "upload") {
      const b = parseBytesString(rawVal);
      if (b != null) {
        info.upload = b;
        found = true;
      }
    } else if (rawKey === "download") {
      const b = parseBytesString(rawVal);
      if (b != null) {
        info.download = b;
        found = true;
      }
    } else if (rawKey === "total") {
      const b = parseBytesString(rawVal);
      if (b != null) {
        info.total = b;
        found = true;
      }
    } else if (rawKey === "expire") {
      const exp = parseExpireTimestamp(rawVal);
      if (exp != null) {
        info.expire = exp;
        found = true;
      }
    }
  }
  return found ? info : null;
}

export function parseSubscriptionUrlMeta(urlStr: string): SubscriptionUserInfo | null {
  try {
    const u = new URL(urlStr);
    const info: SubscriptionUserInfo = {};
    let found = false;
    const exp =
      u.searchParams.get("expire") ||
      u.searchParams.get("expires") ||
      u.searchParams.get("exp") ||
      u.searchParams.get("expiry") ||
      u.searchParams.get("expiration") ||
      u.searchParams.get("valid_until") ||
      u.searchParams.get("until");
    if (exp) {
      const parsed = parseExpireTimestamp(exp);
      if (parsed) {
        info.expire = parsed;
        found = true;
      }
    }

    const daysParam =
      u.searchParams.get("days") ||
      u.searchParams.get("day") ||
      u.searchParams.get("period") ||
      u.searchParams.get("duration");
    if (daysParam && !info.expire) {
      const m = /^(\d+)\s*(?:d|дн|дней|day|days)?$/i.exec(daysParam.trim());
      if (m) {
        const d = parseInt(m[1]!, 10);
        if (d > 0) {
          info.expire = Date.now() + d * 86400000;
          found = true;
        }
      }
    }

    const tot =
      u.searchParams.get("total") ||
      u.searchParams.get("traffic") ||
      u.searchParams.get("limit") ||
      u.searchParams.get("data") ||
      u.searchParams.get("quota") ||
      u.searchParams.get("bytes") ||
      u.searchParams.get("gb");
    if (tot) {
      const parsed = parseBytesString(tot);
      if (parsed != null) {
        info.total = parsed;
        found = true;
      }
    }

    // Check hash fragment (e.g. #50GB_3d or #50gb)
    if (u.hash) {
      const h = decodeURIComponent(u.hash);
      if (!info.total) {
        const tm = /(\d+(?:[.,]\d+)?)\s*(gb|гб|mb|мб)/i.exec(h);
        if (tm) {
          const parsed = parseBytesString(tm[0]);
          if (parsed != null) {
            info.total = parsed;
            found = true;
          }
        }
      }
      if (!info.expire) {
        const dm = /(\d+)\s*(?:дн|дней|дня|day|days|d\b)/i.exec(h);
        if (dm) {
          const d = parseInt(dm[1]!, 10);
          if (d > 0) {
            info.expire = Date.now() + d * 86400000;
            found = true;
          }
        }
      }
    }

    return found ? info : null;
  } catch {
    return null;
  }
}

export function extractSubscriptionUserInfoFromHeadersText(rawHeaders: string): SubscriptionUserInfo | null {
  const matches = [...rawHeaders.matchAll(/subscription-userinfo:\s*([^\r\n]+)/gi)];
  if (matches.length === 0) return null;
  const lastMatch = matches[matches.length - 1]!;
  return parseSubscriptionUserInfo(lastMatch[1]);
}

export function extractSubscriptionUserInfoFromBody(body: string): SubscriptionUserInfo | null {
  if (!body || typeof body !== "string") return null;
  const decoded = decodeSubscriptionBody(body);
  const targets = [body];
  if (decoded && decoded !== body) targets.push(decoded);

  for (const text of targets) {
    const m = /(?:^|[\r\n])\s*(?:#|\/\/)\s*(?:subscription[-_])?userinfo:\s*([^\r\n]+)/i.exec(text);
    if (m) {
      const parsed = parseSubscriptionUserInfo(m[1]);
      if (parsed) return parsed;
    }
  }

  // Also check dummy proxy remark lines (e.g. 0.0.0.0:0#Осталось 50 ГБ)
  for (const text of targets) {
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (isDummyPlaceholderUri(trimmed)) {
        const p = parseProxyUri(trimmed);
        const remark = p?.remark || "";
        if (remark) {
          const info: SubscriptionUserInfo = {};
          let found = false;
          const tm = /(?:трафик|лимит|осталось|объем)?[:\s]*(\d+(?:[.,]\d+)?)\s*(?:гб|gb|гигабайт|мб|mb|мегабайт)/i.exec(remark);
          if (tm) {
            const parsed = parseBytesString(tm[0]);
            if (parsed != null) {
              info.total = parsed;
              found = true;
            }
          }
          const dm = /до\s+(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?/i.exec(remark);
          if (dm) {
            const day = parseInt(dm[1]!, 10);
            const month = parseInt(dm[2]!, 10);
            const year = dm[3] ? parseInt(dm[3], 10) : new Date().getFullYear();
            const fullYear = year < 100 ? 2000 + year : year;
            const target = new Date(fullYear, month - 1, day, 23, 59, 59);
            if (Number.isFinite(target.getTime())) {
              info.expire = target.getTime();
              found = true;
            }
          }
          if (found) return info;
        }
      }
    }
  }

  return null;
}

export function extractSubscriptionUserInfo(opts: {
  headerValue?: string | null;
  rawHeaders?: string | null;
  body?: string | null;
  url?: string | null;
}): SubscriptionUserInfo | null {
  const fromHeaders =
    parseSubscriptionUserInfo(opts.headerValue) ||
    (opts.rawHeaders ? extractSubscriptionUserInfoFromHeadersText(opts.rawHeaders) : null);
  const fromBody = opts.body ? extractSubscriptionUserInfoFromBody(opts.body) : null;
  const fromUrl = opts.url ? parseSubscriptionUrlMeta(opts.url) : null;

  if (!fromHeaders && !fromBody && !fromUrl) return null;

  const out: SubscriptionUserInfo = {};
  if (fromHeaders?.upload !== undefined) out.upload = fromHeaders.upload;
  else if (fromBody?.upload !== undefined) out.upload = fromBody.upload;

  if (fromHeaders?.download !== undefined) out.download = fromHeaders.download;
  else if (fromBody?.download !== undefined) out.download = fromBody.download;

  if (fromHeaders?.total !== undefined) out.total = fromHeaders.total;
  else if (fromBody?.total !== undefined) out.total = fromBody.total;
  else if (fromUrl?.total !== undefined) out.total = fromUrl.total;

  if (fromHeaders?.expire !== undefined) out.expire = fromHeaders.expire;
  else if (fromBody?.expire !== undefined) out.expire = fromBody.expire;
  else if (fromUrl?.expire !== undefined) out.expire = fromUrl.expire;

  return Object.keys(out).length > 0 ? out : null;
}

export function splitCurlHeaderAndBody(raw: string): { headers: string; body: string } {
  let text = raw;
  let headersAccum = "";
  while (/^HTTP\/\d/i.test(text.trimStart())) {
    const doubleNewlineIdx = text.search(/\r?\n\r?\n/);
    if (doubleNewlineIdx === -1) break;
    const headerBlock = text.slice(0, doubleNewlineIdx);
    headersAccum += headerBlock + "\n";
    text = text.slice(doubleNewlineIdx).replace(/^\r?\n\r?\n/, "");
  }
  return { headers: headersAccum, body: text };
}

