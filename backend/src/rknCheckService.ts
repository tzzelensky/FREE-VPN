import { getPanelSettings } from "./panelSettings.js";
import { execFile } from "node:child_process";
import dns from "node:dns/promises";
import os from "node:os";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const DEFAULT_WARP_SOCKS_PROXY = "127.0.0.1:40000";
const WARP_STICKY_TTL_MS = 30 * 60_000;
let preferWarpUntil = 0;

export type PanelRknStatus = "ok" | "unreachable" | "blocked" | "unknown";

export type PanelRknRegionDto = {
  region: string;
  name: string;
  flag: string;
  isUp: boolean | null;
  statusCode: number | null;
  responseTimeMs: number | null;
  error: string | null;
};

export type PanelRknCheckDto = {
  ok: boolean;
  target: string;
  status: PanelRknStatus;
  blocked: boolean;
  reachableFromRu: boolean | null;
  http404Fallback: boolean;
  summary: string;
  detail: string;
  registryVerdict: string | null;
  reason: string | null;
  authority: string | null;
  dateAdded: string | null;
  httpStatusCode: number | null;
  responseTimeMs: number | null;
  regions: PanelRknRegionDto[];
  checkedAt: string;
  cached: boolean;
  checkUrl: string;
  error?: string;
};

export type EnternoRknData = {
  query?: string;
  blocked?: boolean;
  verdict?: string;
  verdict_ru?: string;
  reason?: string | null;
  authority?: string | null;
  date_added?: string | null;
  evidence?: Array<{ check?: string; result?: string; status?: string }>;
};

export type EnternoAvailabilityRegion = {
  region?: string;
  name?: string;
  flag?: string;
  is_up?: number | null;
  status_code?: number | null;
  response_time_ms?: number | null;
  error?: string | null;
};

export type EnternoAvailabilityData = {
  host?: string;
  regions?: EnternoAvailabilityRegion[];
  checked_at?: string;
};

const ENTERNO_BASE = "https://enterno.io";
const CACHE_TTL_MS = 5 * 60_000;
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

const resultCache = new Map<string, { dto: PanelRknCheckDto; expiresAt: number }>();
const inFlight = new Map<string, Promise<PanelRknCheckDto>>();

export function clearRknCheckCache(): void {
  resultCache.clear();
  inFlight.clear();
  preferWarpUntil = 0;
}

export function isValidIpv4(value: string): boolean {
  if (!IPV4_RE.test(value)) return false;
  return value.split(".").every((octet) => {
    const n = Number(octet);
    return Number.isInteger(n) && n >= 0 && n <= 255;
  });
}

export function isPrivateIpv4(ip: string): boolean {
  if (!isValidIpv4(ip)) return false;
  const [a, b] = ip.split(".").map(Number);
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 169 && b === 254) return true;
  return false;
}

export function detectLocalPublicIpv4(): string {
  try {
    const ifaces = os.networkInterfaces();
    for (const entries of Object.values(ifaces)) {
      if (!entries) continue;
      for (const entry of entries) {
        if (!entry || entry.internal) continue;
        const family = String(entry.family);
        if (family !== "IPv4" && family !== "4") continue;
        const ip = sanitizeRknTarget(entry.address);
        if (ip && isValidIpv4(ip) && !isPrivateIpv4(ip)) {
          return ip;
        }
      }
    }
  } catch {
    /* ignore */
  }
  return "";
}

export function sanitizeRknTarget(raw: string | undefined | null): string {
  const firstPart = String(raw ?? "").split(",")[0] ?? "";
  const trimmed = firstPart
    .trim()
    .replace(/^https?:\/\//i, "")
    .split("/")[0]
    ?.split(":")[0]
    ?.trim()
    .toLowerCase();
  if (!trimmed) return "";
  if (isValidIpv4(trimmed)) return trimmed;
  if (HOSTNAME_RE.test(trimmed) && trimmed !== "localhost") return trimmed;
  return "";
}

function extractHostFromUrl(raw: string | undefined): string {
  const s = String(raw ?? "").trim();
  if (!s) return "";
  try {
    const u = new URL(s.includes("://") ? s : `http://${s}`);
    return sanitizeRknTarget(u.hostname);
  } catch {
    return "";
  }
}

export async function resolvePanelRknTarget(options: {
  explicitTarget?: string;
  reqHost?: string;
  fetchImpl?: typeof fetch;
}): Promise<string> {
  const explicit = sanitizeRknTarget(options.explicitTarget);
  if (explicit) return explicit;

  const envIp = sanitizeRknTarget(process.env.PANEL_PUBLIC_IP);
  if (envIp && !isPrivateIpv4(envIp)) return envIp;

  // Главный публичный IPv4 самого сервера панели (без хардкода, напрямую из сетевых интерфейсов VPS).
  const localPublicIp = detectLocalPublicIpv4();
  if (localPublicIp) return localPublicIp;

  // Если сервер за NAT/Docker — определяем его внешний IP через ipify.
  const fetcher = options.fetchImpl ?? fetch;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const res = await fetcher("https://api.ipify.org?format=json", { signal: controller.signal });
      if (res.ok) {
        const json = (await res.json()) as { ip?: string };
        const ip = sanitizeRknTarget(json.ip);
        if (ip && isValidIpv4(ip) && !isPrivateIpv4(ip)) return ip;
      }
    } finally {
      clearTimeout(timer);
    }
  } catch {
    /* ignore */
  }

  // Запасной вариант: резолв домена панели, если прямой IP хоста недоступен.
  const hostCandidates = [
    extractHostFromUrl(process.env.FRONTEND_ORIGIN),
    extractHostFromUrl(process.env.PUBLIC_API_URL),
    sanitizeRknTarget(options.reqHost),
  ].filter(Boolean);

  for (const candidate of hostCandidates) {
    if (isValidIpv4(candidate)) {
      if (!isPrivateIpv4(candidate)) return candidate;
      continue;
    }
    try {
      const lookup = await dns.lookup(candidate, { family: 4 });
      if (lookup.address && isValidIpv4(lookup.address) && !isPrivateIpv4(lookup.address)) {
        return lookup.address;
      }
    } catch {
      return candidate;
    }
  }

  return "";
}

/**
 * Классифицирует ответ enterno.io/rkn в один из 4 статусов индикатора:
 * - blocked (красный): IP/домен числится в реестре РКН.
 * - ok (зелёный): не в реестре и доступен из РФ (включая случай, когда nginx на :80
 *   по голому IP вернул HTTP 404 — соединение из Москвы прошло и сервер ответил).
 * - unreachable (жёлтый): не в реестре, но ответа из РФ нет.
 * - unknown (серый): нет данных от enterno.io.
 */
export function classifyEnternoRknResult(
  target: string,
  rknData: EnternoRknData | null,
  availData: EnternoAvailabilityData | null,
  checkedAt = new Date().toISOString(),
): PanelRknCheckDto {
  const checkUrl = `${ENTERNO_BASE}/rkn#${encodeURIComponent(target)}`;
  const rawRegions = Array.isArray(availData?.regions) ? availData.regions : [];
  const regions: PanelRknRegionDto[] = rawRegions.map((r) => ({
    region: String(r.region ?? "ru"),
    name: String(r.name ?? r.region ?? "Россия"),
    flag: String(r.flag ?? "🇷🇺"),
    isUp: r.is_up === 1 ? true : r.is_up === 0 ? false : null,
    statusCode: typeof r.status_code === "number" ? r.status_code : null,
    responseTimeMs: typeof r.response_time_ms === "number" ? r.response_time_ms : null,
    error: r.error ? String(r.error) : null,
  }));

  const ruRegions = regions.filter((r) => r.region.toLowerCase().startsWith("ru"));
  const evalRegions = ruRegions.length > 0 ? ruRegions : regions;

  const blocked = Boolean(rknData?.blocked === true || rknData?.verdict === "blocked");
  const upRegion = evalRegions.find((r) => r.isUp === true) ?? null;
  // Nginx по голому IP на :80 часто отдаёт 404 (default Certbot block), но TCP+HTTP-ответ из РФ дошёл.
  const http404Region =
    !upRegion
      ? (evalRegions.find(
          (r) =>
            r.isUp === false &&
            r.statusCode === 404 &&
            r.responseTimeMs != null &&
            r.responseTimeMs > 0,
        ) ?? null)
      : null;
  const downRegion = evalRegions.find((r) => r.isUp === false) ?? null;
  const primaryRegion = upRegion ?? http404Region ?? downRegion ?? evalRegions[0] ?? null;

  const httpStatusCode = primaryRegion?.statusCode ?? null;
  const responseTimeMs = primaryRegion?.responseTimeMs ?? null;
  const registryVerdict = rknData?.verdict_ru ? String(rknData.verdict_ru) : null;
  const reason = rknData?.reason ? String(rknData.reason) : null;
  const authority = rknData?.authority ? String(rknData.authority) : null;
  const dateAdded = rknData?.date_added ? String(rknData.date_added) : null;

  if (blocked) {
    const detailParts = ["Обнаружена запись в реестре блокировок РКН"];
    if (authority) detailParts.push(`орган: ${authority}`);
    if (dateAdded) detailParts.push(`дата: ${dateAdded}`);
    return {
      ok: true,
      target,
      status: "blocked",
      blocked: true,
      reachableFromRu: upRegion ? true : evalRegions.length > 0 ? false : null,
      http404Fallback: false,
      summary: "Заблокирован РКН",
      detail: detailParts.join(" · "),
      registryVerdict,
      reason,
      authority,
      dateAdded,
      httpStatusCode,
      responseTimeMs,
      regions,
      checkedAt,
      cached: false,
      checkUrl,
    };
  }

  // Если проверка реестра РКН (rkn.php) не вернула данных, нельзя утверждать «не в реестре РКН».
  if (!rknData) {
    const reachableFromRu = upRegion || http404Region ? true : downRegion ? false : null;
    const latency = responseTimeMs != null ? ` · ${responseTimeMs} мс` : "";
    const detail =
      reachableFromRu === true
        ? `Узел в РФ ответил${httpStatusCode != null ? ` (HTTP ${httpStatusCode}${latency})` : ""}, но проверка реестра РКН не ответила`
        : reachableFromRu === false
          ? "Ответа из РФ нет, и проверка реестра РКН не ответила"
          : "Не удалось получить ответ от enterno.io/rkn";
    return {
      ok: false,
      target,
      status: "unknown",
      blocked: false,
      reachableFromRu,
      http404Fallback: Boolean(http404Region),
      summary: "Не удалось проверить реестр РКН",
      detail,
      registryVerdict: null,
      reason: null,
      authority: null,
      dateAdded: null,
      httpStatusCode,
      responseTimeMs,
      regions,
      checkedAt,
      cached: false,
      checkUrl,
    };
  }

  if (upRegion) {
    const latency = responseTimeMs != null ? ` · ${responseTimeMs} мс` : "";
    const code = httpStatusCode != null ? ` (HTTP ${httpStatusCode})` : "";
    const nodeLabel = primaryRegion?.name || "РФ";
    return {
      ok: true,
      target,
      status: "ok",
      blocked: false,
      reachableFromRu: true,
      http404Fallback: false,
      summary: "Доступен из РФ · не в реестре РКН",
      detail: `Ответ с узла ${nodeLabel}${code}${latency}`,
      registryVerdict: registryVerdict ?? "Блокировок не обнаружено",
      reason,
      authority,
      dateAdded,
      httpStatusCode,
      responseTimeMs,
      regions,
      checkedAt,
      cached: false,
      checkUrl,
    };
  }

  if (http404Region) {
    const latency = responseTimeMs != null ? ` · ${responseTimeMs} мс` : "";
    const nodeLabel = primaryRegion?.name || "РФ";
    return {
      ok: true,
      target,
      status: "ok",
      blocked: false,
      reachableFromRu: true,
      http404Fallback: true,
      summary: "Доступен из РФ · не в реестре РКН",
      detail: `Сервер ответил (${nodeLabel}: HTTP 404 по :80 для IP${latency})`,
      registryVerdict: registryVerdict ?? "Блокировок не обнаружено",
      reason,
      authority,
      dateAdded,
      httpStatusCode,
      responseTimeMs,
      regions,
      checkedAt,
      cached: false,
      checkUrl,
    };
  }

  if (downRegion) {
    const errText = primaryRegion?.error ? ` (${primaryRegion.error})` : "";
    const nodeLabel = primaryRegion?.name || "РФ";
    return {
      ok: true,
      target,
      status: "unreachable",
      blocked: false,
      reachableFromRu: false,
      http404Fallback: false,
      summary: "Недоступен из РФ · не в реестре РКН",
      detail: `В реестре РКН не числится, но ответа от ${nodeLabel} нет${errText}`,
      registryVerdict: registryVerdict ?? "Блокировок не обнаружено",
      reason,
      authority,
      dateAdded,
      httpStatusCode,
      responseTimeMs,
      regions,
      checkedAt,
      cached: false,
      checkUrl,
    };
  }

  return {
    ok: Boolean(rknData),
    target,
    status: "unknown",
    blocked: false,
    reachableFromRu: null,
    http404Fallback: false,
    summary: "Нет данных о доступности из РФ",
    detail: rknData
      ? "В реестре РКН не числится, но проверка доступности из РФ не вернула результат"
      : "Не удалось получить ответ от enterno.io/rkn",
    registryVerdict,
    reason,
    authority,
    dateAdded,
    httpStatusCode,
    responseTimeMs,
    regions,
    checkedAt,
    cached: false,
    checkUrl,
  };
}

function extractCookies(headers: Headers): string {
  const withGetSetCookie = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof withGetSetCookie.getSetCookie === "function") {
    return withGetSetCookie
      .getSetCookie()
      .map((c) => c.split(";")[0]?.trim())
      .filter(Boolean)
      .join("; ");
  }
  const single = headers.get("set-cookie");
  if (!single) return "";
  return single
    .split(/,(?=[^;]+=[^;]+)/)
    .map((c) => c.split(";")[0]?.trim())
    .filter(Boolean)
    .join("; ");
}

function extractRknToken(html: string): string {
  const m =
    html.match(/id=["']rknToken["'][^>]*value=["']([^"']+)["']/i) ??
    html.match(/value=["']([^"']+)["'][^>]*id=["']rknToken["']/i);
  return m?.[1]?.trim() ?? "";
}

async function fetchWithTimeout(
  fetcher: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetcher(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Адаптер fetch поверх системного curl --socks5-hostname (для локального Cloudflare WARP
 * на 127.0.0.1:40000, когда enterno.io режет прямой IP зарубежного VPS).
 */
function createCurlSocksFetcher(proxyAddr: string): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();
    const args: string[] = [
      "-sS",
      "-i",
      "--http1.1",
      "--socks5-hostname",
      proxyAddr,
      "--connect-timeout",
      "6",
      "--max-time",
      "16",
      "-X",
      method,
    ];
    if (init?.headers) {
      const h = new Headers(init.headers);
      h.forEach((val, key) => {
        args.push("-H", `${key}: ${val}`);
      });
    }
    if (init?.body instanceof FormData) {
      for (const [k, v] of init.body.entries()) {
        args.push("-F", `${k}=${String(v)}`);
      }
    } else if (typeof init?.body === "string") {
      args.push("--data-raw", init.body);
    }
    args.push(url);

    const { stdout } = await execFileAsync("curl", args, {
      maxBuffer: 8 * 1024 * 1024,
      timeout: 18_000,
    });
    const splitIdx = stdout.indexOf("\r\n\r\n");
    const splitAlt = splitIdx >= 0 ? splitIdx : stdout.indexOf("\n\n");
    const sepLen = splitIdx >= 0 ? 4 : 2;
    if (splitAlt < 0) {
      throw new Error("Некорректный HTTP-ответ через SOCKS5");
    }
    const headerBlock = stdout.slice(0, splitAlt);
    const body = stdout.slice(splitAlt + sepLen);
    const headerLines = headerBlock.split(/\r?\n/);
    const statusMatch = /^HTTP\/\S+\s+(\d{3})/.exec(headerLines[0] ?? "");
    const status = statusMatch ? Number(statusMatch[1]) : 502;
    const resHeaders = new Headers();
    for (let i = 1; i < headerLines.length; i++) {
      const line = headerLines[i] ?? "";
      const colon = line.indexOf(":");
      if (colon <= 0) continue;
      resHeaders.append(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
    }
    return new Response(body, { status, headers: resHeaders });
  }) as typeof fetch;
}

async function runEnternoCheck(
  target: string,
  fetcher: typeof fetch,
  pageTimeoutMs = 10_000,
): Promise<PanelRknCheckDto> {
  const checkedAt = new Date().toISOString();
  const pageRes = await fetchWithTimeout(
    fetcher,
    `${ENTERNO_BASE}/rkn`,
    {
      method: "GET",
      headers: {
        Accept: "text/html,application/xhtml+xml",
        "User-Agent": "Mozilla/5.0 (compatible; PanelHealthCheck/1.0)",
      },
    },
    pageTimeoutMs,
  );
  if (!pageRes.ok) {
    throw new Error(`enterno.io/rkn вернул HTTP ${pageRes.status}`);
  }
  const html = await pageRes.text();
  const token = extractRknToken(html);
  const cookie = extractCookies(pageRes.headers);
  if (!token) {
    throw new Error("Не удалось получить CSRF-токен enterno.io/rkn");
  }

  const commonHeaders: Record<string, string> = {
    Referer: `${ENTERNO_BASE}/rkn`,
    Origin: ENTERNO_BASE,
    "User-Agent": "Mozilla/5.0 (compatible; PanelHealthCheck/1.0)",
  };
  if (cookie) commonHeaders.Cookie = cookie;

  const rknForm = new FormData();
  rknForm.append("url", target);
  rknForm.append("_token", token);

  const availForm = new FormData();
  availForm.append("url", target);
  availForm.append("_token", token);

  const [rknOutcome, availOutcome] = await Promise.allSettled([
    fetchWithTimeout(
      fetcher,
      `${ENTERNO_BASE}/api/rkn.php`,
      { method: "POST", body: rknForm, headers: commonHeaders },
      12_000,
    ).then(async (r) => {
      if (!r.ok) throw new Error(`rkn.php HTTP ${r.status}`);
      return (await r.json()) as { status?: string; data?: EnternoRknData; error?: string };
    }),
    fetchWithTimeout(
      fetcher,
      `${ENTERNO_BASE}/api/rkn-availability.php`,
      { method: "POST", body: availForm, headers: commonHeaders },
      16_000,
    ).then(async (r) => {
      if (!r.ok) throw new Error(`rkn-availability.php HTTP ${r.status}`);
      return (await r.json()) as { status?: string; data?: EnternoAvailabilityData; error?: string };
    }),
  ]);

  const rknData =
    rknOutcome.status === "fulfilled" && rknOutcome.value?.status === "success"
      ? (rknOutcome.value.data ?? null)
      : null;
  const availData =
    availOutcome.status === "fulfilled" && availOutcome.value?.status === "success"
      ? (availOutcome.value.data ?? null)
      : null;

  if (!rknData && !availData) {
    const errMsg =
      rknOutcome.status === "rejected"
        ? String(rknOutcome.reason?.message ?? rknOutcome.reason)
        : availOutcome.status === "rejected"
          ? String(availOutcome.reason?.message ?? availOutcome.reason)
          : "Пустой ответ от enterno.io";
    throw new Error(errMsg);
  }

  return classifyEnternoRknResult(target, rknData, availData, checkedAt);
}

async function runCheckHostRuFallback(target: string, fetcher: typeof fetch): Promise<PanelRknCheckDto> {
  const checkedAt = new Date().toISOString();
  const nodes = [
    { id: "ru1.node.check-host.net", name: "Москва #1" },
    { id: "ru2.node.check-host.net", name: "Москва #2" },
    { id: "ru3.node.check-host.net", name: "Санкт-Петербург" },
  ];
  const qs = `host=${encodeURIComponent(`${target}:443`)}&${nodes.map((n) => `node=${encodeURIComponent(n.id)}`).join("&")}`;
  const startRes = await fetchWithTimeout(
    fetcher,
    `https://check-host.net/check-tcp?${qs}`,
    { method: "GET", headers: { Accept: "application/json" } },
    8_000,
  );
  if (!startRes.ok) throw new Error(`check-host HTTP ${startRes.status}`);
  const startJson = (await startRes.json()) as { ok?: number; request_id?: string; permanent_link?: string };
  if (!startJson.request_id) throw new Error("check-host не вернул request_id");

  await new Promise((r) => setTimeout(r, 2500));
  const resRes = await fetchWithTimeout(
    fetcher,
    `https://check-host.net/check-result/${encodeURIComponent(startJson.request_id)}`,
    { method: "GET", headers: { Accept: "application/json" } },
    8_000,
  );
  if (!resRes.ok) throw new Error(`check-host result HTTP ${resRes.status}`);
  const resJson = (await resRes.json()) as Record<string, Array<{ time?: number; error?: string }> | null>;

  const regions: PanelRknRegionDto[] = nodes.map((n) => {
    const arr = resJson[n.id];
    const first = Array.isArray(arr) ? arr[0] : null;
    const isUp = first ? typeof first.time === "number" && !first.error : null;
    return {
      region: n.id,
      name: n.name,
      flag: "🇷🇺",
      isUp,
      statusCode: isUp ? 200 : null,
      responseTimeMs: first && typeof first.time === "number" ? Math.round(first.time * 1000) : null,
      error: first?.error ?? null,
    };
  });
  const upCount = regions.filter((r) => r.isUp === true).length;
  const knownCount = regions.filter((r) => r.isUp !== null).length;
  const avgMs =
    upCount > 0
      ? Math.round(
          regions.filter((r) => r.isUp === true && r.responseTimeMs != null).reduce((s, r) => s + (r.responseTimeMs ?? 0), 0) /
            upCount,
        )
      : null;
  const status: PanelRknStatus = knownCount === 0 ? "unknown" : upCount > 0 ? "ok" : "unreachable";
  return {
    ok: status === "ok",
    target,
    status,
    blocked: false,
    reachableFromRu: knownCount === 0 ? null : upCount > 0,
    http404Fallback: false,
    summary:
      status === "ok"
        ? `Доступен из РФ (${upCount}/${knownCount} нод)`
        : status === "unreachable"
          ? "Недоступен из РФ (check-host.net)"
          : "Нет ответа от нод РФ",
    detail: "Проверка через check-host.net (enterno.io недоступен напрямую)",
    registryVerdict: null,
    reason: null,
    authority: null,
    dateAdded: null,
    httpStatusCode: status === "ok" ? 200 : null,
    responseTimeMs: avgMs,
    regions,
    checkedAt,
    cached: false,
    checkUrl: startJson.permanent_link || `${ENTERNO_BASE}/rkn#${encodeURIComponent(target)}`,
  };
}

async function runEnternoWithFallback(
  target: string,
  fetcher: typeof fetch,
  allowSystemFallbacks: boolean,
): Promise<PanelRknCheckDto> {
  if (!allowSystemFallbacks) {
    return runEnternoCheck(target, fetcher);
  }
  const warpProxy = (process.env.RKN_CHECK_SOCKS_PROXY ?? DEFAULT_WARP_SOCKS_PROXY).trim();
  const tryWarp = async () => {
    if (!warpProxy) throw new Error("WARP SOCKS proxy disabled");
    const dto = await runEnternoCheck(target, createCurlSocksFetcher(warpProxy), 8_000);
    preferWarpUntil = Date.now() + WARP_STICKY_TTL_MS;
    return dto;
  };

  if (warpProxy && Date.now() < preferWarpUntil) {
    try {
      return await tryWarp();
    } catch {
      preferWarpUntil = 0;
    }
  }

  let primaryErr: unknown;
  try {
    return await runEnternoCheck(target, fetcher, 5_000);
  } catch (err) {
    primaryErr = err;
  }

  if (warpProxy) {
    try {
      return await tryWarp();
    } catch {
      /* fallback next */
    }
  }

  try {
    return await runCheckHostRuFallback(target, fetcher);
  } catch {
    throw primaryErr;
  }
}

export async function checkPanelRknStatus(options: {
  target?: string;
  reqHost?: string;
  force?: boolean;
  fetchImpl?: typeof fetch;
} = {}): Promise<PanelRknCheckDto> {
  const fetcher = options.fetchImpl ?? fetch;
  const enabled = getPanelSettings().security.rknCheckEnabled;
  const target = !enabled ? "" : await resolvePanelRknTarget({
    explicitTarget: options.target,
    reqHost: options.reqHost,
    fetchImpl: fetcher,
  });

  if (!target) {
    return {
      ok: false,
      target: "",
      status: "unknown",
      blocked: false,
      reachableFromRu: null,
      http404Fallback: false,
      summary: enabled ? "IP панели не определён" : "Внешняя проверка отключена",
      detail: !enabled ? "Включите внешнюю проверку IP в настройках системы." : "Укажите FRONTEND_ORIGIN или PANEL_PUBLIC_IP для проверки через enterno.io/rkn",
      registryVerdict: null,
      reason: null,
      authority: null,
      dateAdded: null,
      httpStatusCode: null,
      responseTimeMs: null,
      regions: [],
      checkedAt: new Date().toISOString(),
      cached: false,
      checkUrl: `${ENTERNO_BASE}/rkn`,
      error: enabled ? "target_unavailable" : "disabled",
    };
  }

  const now = Date.now();
  if (!options.force) {
    const cached = resultCache.get(target);
    if (cached && cached.expiresAt > now) {
      return { ...cached.dto, cached: true };
    }
    const existing = inFlight.get(target);
    if (existing) return existing;
  }

  const promise = runEnternoWithFallback(target, fetcher, !options.fetchImpl)
    .then((dto) => {
      if (dto.status !== "unknown") {
        resultCache.set(target, { dto, expiresAt: Date.now() + CACHE_TTL_MS });
      }
      return dto;
    })
    .catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        ok: false,
        target,
        status: "unknown" as const,
        blocked: false,
        reachableFromRu: null,
        http404Fallback: false,
        summary: "Не удалось проверить через enterno.io",
        detail: msg,
        registryVerdict: null,
        reason: null,
        authority: null,
        dateAdded: null,
        httpStatusCode: null,
        responseTimeMs: null,
        regions: [],
        checkedAt: new Date().toISOString(),
        cached: false,
        checkUrl: `${ENTERNO_BASE}/rkn#${encodeURIComponent(target)}`,
        error: msg,
      };
    })
    .finally(() => {
      if (inFlight.get(target) === promise) {
        inFlight.delete(target);
      }
    });

  inFlight.set(target, promise);
  return promise;
}
