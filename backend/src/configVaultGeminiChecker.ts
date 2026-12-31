import dns from "node:dns";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import type { VlessKeyRow } from "./configVaultTypes.js";
import { CHROME_PROBE_USER_AGENT } from "./probeConstants.js";
import {
  findLocalXrayBinary,
  runWithViaConfigTunnel,
  socks5ConnectSocket,
} from "./configVaultViaConfig.js";

// In-memory cache for IP / host country lookup: Map<hostOrIp, { countryCode: string; ts: number }>
const geoCache = new Map<string, { countryCode: string; ts: number }>();
const GEO_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export function getCachedCountryCode(hostOrIp: string): string | null {
  const clean = String(hostOrIp ?? "").replace(/^\[|\]$/g, "").trim().toLowerCase();
  if (!clean) return null;
  const cached = geoCache.get(clean);
  if (cached && Date.now() - cached.ts < GEO_CACHE_TTL_MS) {
    return cached.countryCode;
  }
  return null;
}

export function setCachedCountryCode(hostOrIp: string, countryCode: string): void {
  const clean = String(hostOrIp ?? "").replace(/^\[|\]$/g, "").trim().toLowerCase();
  const cc = String(countryCode ?? "").trim().toUpperCase();
  if (!clean || !cc || cc.length !== 2) return;
  geoCache.set(clean, { countryCode: cc, ts: Date.now() });
}

// Countries where Google Gemini has geo-restrictions / blocks:
// Russia (RU), Belarus (BY), Iran (IR), China (CN), North Korea (KP), Cuba (CU), Syria (SY)
export const BLOCKED_GEMINI_COUNTRY_CODES = new Set(["RU", "BY", "IR", "CN", "KP", "CU", "SY"]);

// European / Global countries where Google Gemini is known to be fully supported:
export const SUPPORTED_GEMINI_COUNTRY_CODES = new Set([
  "NL", "DE", "US", "FI", "SE", "PL", "AL", "GB", "FR", "ES", "IT",
  "AT", "CH", "TR", "KZ", "CA", "JP", "SG", "AU", "IE", "NO", "DK",
  "CZ", "RO", "BG", "HU", "EE", "LV", "LT", "GE", "AM", "UA", "MD",
  "RS", "HR", "SK", "SI", "PT", "GR", "CY", "IS", "LU", "BE", "NZ",
]);

/**
 * Проверяет наличие маркеров стран и регионов, в которых Google Gemini заблокирован.
 */
export function isLocationBlockedByGemini(text: string): boolean {
  if (!text) return false;
  const t = text.toLowerCase();

  // Флаги заблокированных стран: 🇷🇺 RU, 🇧🇾 BY, 🇮🇷 IR, 🇨🇳 CN, 🇰🇵 KP, 🇨🇺 CU, 🇸🇾 SY
  if (
    text.includes("🇷🇺") ||
    text.includes("🇧🇾") ||
    text.includes("🇮🇷") ||
    text.includes("🇨🇳") ||
    text.includes("🇰🇵") ||
    text.includes("🇨🇺") ||
    text.includes("🇸🇾")
  ) {
    return true;
  }

  // Города РФ и маркеры RU-региона:
  const ruPattern =
    /(?:^|[^a-zа-я0-9])(москва|moscow|спб|spb|санкт-петербург|петербург|россия|russia|russian|казань|kazan|екатеринбург|новосибирск|питер|владивосток|vladivostok|самара|samara|нижний\s+новгород|омск|челябинск|красноярск|уфа|пермь|воронеж|волгоград|краснодар|ростов|сочи|sochi|минск|minsk|тегеран|tehran|пекин|beijing)(?:[^a-zа-я0-9]|$)/i;
  if (ruPattern.test(t)) return true;

  // Изолированные буквенные маркеры заблокированных стран: [RU], (RU), RU-NODE, _RU_, "RU " и т.п.
  if (/(?:^|[\s_(\[-])(ru|rus|by|blr|ir|irn|cn|chn|kp|prk|cu|sy)(?:[\s_)\]-]|$)/i.test(t)) {
    return true;
  }

  // Доменные зоны заблокированных стран
  if (
    /\.(ru|su|by|ir|cn|рф)(\b|\/|:)/i.test(t) ||
    t.endsWith(".ru") ||
    t.endsWith(".su") ||
    t.endsWith(".by") ||
    t.endsWith(".рф")
  ) {
    return true;
  }

  // Общие упоминания каскадов / серверов в РФ
  if (/каскад.*(?:москва|спб|казань|рос)|сервер.*(?:москва|спб|казань|россия)/i.test(t)) {
    return true;
  }

  return false;
}

/**
 * Проверяет наличие маркеров стран, где Google Gemini доступен без ограничений.
 */
export function isLocationSupportedByGemini(text: string): boolean {
  if (!text) return false;
  if (isLocationBlockedByGemini(text)) return false;

  // Флаги стран с подтверждённым доступом к Gemini
  const supportedFlags = [
    "🇳🇱", "🇩🇪", "🇺🇸", "🇵🇱", "🇦🇱", "🇫🇮", "🇸🇪", "🇬🇧", "🇫🇷", "🇪🇸",
    "🇮🇹", "🇦🇹", "🇨🇭", "🇹🇷", "🇰🇿", "🇨🇦", "🇯🇵", "🇸🇬", "🇦🇺", "🇮🇪",
    "🇳🇴", "🇩🇰", "🇨🇿", "🇷🇴", "🇧🇬", "🇭🇺", "🇪🇪", "🇱🇻", "🇱🇹", "🇪🇺",
  ];
  for (const f of supportedFlags) {
    if (text.includes(f)) return true;
  }

  const supportedWords =
    /(?:^|[^a-zа-я0-9])(амстердам|amsterdam|нидерланды|netherlands|германия|germany|франкфурт|frankfurt|польша|poland|варшава|warsaw|албания|albania|тирана|tirana|финляндия|finland|хельсинки|helsinki|швеция|sweden|стокгольм|stockholm|сша|usa|франция|france|париж|paris|лондон|london|турция|turkey|стамбул|istanbul|казахстан|kazakhstan|алматы|almaty|астана|astana)(?:[^a-zа-я0-9]|$)/i;
  return supportedWords.test(text);
}

/**
 * Резолвит двухбуквенный ISO-код страны по IP или доменному имени узла.
 */
export async function resolveCountryCodeForHost(host: string): Promise<string | null> {
  const clean = host.replace(/^\[|\]$/g, "").trim().toLowerCase();
  if (!clean || clean === "localhost" || clean === "127.0.0.1" || clean.endsWith(".local")) {
    return null;
  }

  const cached = geoCache.get(clean);
  if (cached && Date.now() - cached.ts < GEO_CACHE_TTL_MS) {
    return cached.countryCode;
  }

  let ip = clean;
  if (!net.isIP(clean)) {
    try {
      const res = await dns.promises.lookup(clean, { family: 4 });
      ip = res.address;
    } catch {
      return null;
    }
  }

  if (
    ip.startsWith("10.") ||
    ip.startsWith("192.168.") ||
    ip.startsWith("172.16.") ||
    ip.startsWith("127.")
  ) {
    return null;
  }

  const cachedIp = geoCache.get(ip);
  if (cachedIp && Date.now() - cachedIp.ts < GEO_CACHE_TTL_MS) {
    geoCache.set(clean, cachedIp);
    return cachedIp.countryCode;
  }

  try {
    const cc = await fetchHttpsGeoIpCountryCode(ip);
    if (cc) {
      geoCache.set(clean, { countryCode: cc, ts: Date.now() });
      geoCache.set(ip, { countryCode: cc, ts: Date.now() });
      return cc;
    }
  } catch {
    /* ignore network errors */
  }

  return null;
}

function fetchHttpsJson(url: string): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    const req = https.get(url, { timeout: 2500 }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return resolve(null);
      }
      let raw = "";
      res.on("data", (chunk) => {
        raw += chunk;
      });
      res.on("end", () => {
        try {
          const j = JSON.parse(raw);
          if (j && typeof j === "object") return resolve(j as Record<string, unknown>);
        } catch {
          /* ignore */
        }
        resolve(null);
      });
    });
    req.on("error", () => resolve(null));
    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
  });
}

async function fetchHttpsGeoIpCountryCode(ip: string): Promise<string | null> {
  const customTemplate = String(process.env.GEOIP_LOOKUP_URL ?? "").trim();
  const encIp = encodeURIComponent(ip);
  const candidates = customTemplate
    ? [customTemplate.replace(/\{ip\}/g, encIp)]
    : [
        `https://ipwho.is/${encIp}?fields=success,country_code`,
        `https://api.country.is/${encIp}`,
      ];
  for (const url of candidates) {
    if (!url.startsWith("https://")) continue;
    const j = await fetchHttpsJson(url);
    if (!j) continue;
    if (j.success === false) continue;
    const rawCc = j.country_code ?? j.countryCode ?? j.country;
    if (typeof rawCc === "string" && /^[A-Za-z]{2}$/.test(rawCc.trim())) {
      return rawCc.trim().toUpperCase();
    }
  }
  return null;
}

/**
 * Форматирует имя узла с пометкой +AI или удаляет её, если Gemini недоступен.
 */
export function formatKeyNameWithAi(name: string, geminiAvailable: boolean): string {
  const cleanName = String(name ?? "").replace(/^[\s?？]+/, "").trim();
  // Для заблокированных регионов (РФ и др.) или если Gemini недоступен — строго убираем +AI
  if (!geminiAvailable || isLocationBlockedByGemini(cleanName)) {
    return cleanName.replace(/\s*\+AI\b/gi, "").trim();
  }

  if (cleanName.includes("+AI")) {
    return cleanName;
  }
  const dotMatch = cleanName.match(/(\s*·\s*[^·]+)$/);
  const parenMatch = cleanName.match(/(\s*\([^()]+\))$/);
  if (dotMatch && dotMatch.index !== undefined) {
    const prefix = cleanName.slice(0, dotMatch.index).trim();
    const suffix = dotMatch[1]!;
    return `${prefix} +AI${suffix}`.slice(0, 120);
  }
  if (parenMatch && parenMatch.index !== undefined) {
    const prefix = cleanName.slice(0, parenMatch.index).trim();
    const suffix = parenMatch[1]!;
    return `${prefix} +AI${suffix}`.slice(0, 120);
  }
  return `${cleanName} +AI`.slice(0, 120);
}

/** Перекрытие с предыдущим чанком: все искомые маркеры заметно короче. */
const CHUNK_SCAN_OVERLAP = 1024;

/**
 * Кусок ответа для проверки на очередном data-событии: новый чанк + хвост предыдущего.
 * Раньше на каждый чанк весь накопленный body (страница Gemini ~1 МБ) заново
 * переводился в lowercase и гонялся через регулярки — O(n²), секунды CPU в event loop.
 */
function chunkScanSegment(body: string, prevLen: number): string {
  return body.slice(Math.max(0, prevLen - CHUNK_SCAN_OVERLAP));
}

/**
 * Извлекает ISO-код страны, определённый Google Gemini при загрузке web/app интерфейса.
 * Google встраивает detected location в window.WIZ_global_data: "vXmutd":"%.@.\"RU\",\"ZZ\"...
 */
export function extractGoogleGeminiCountry(html: string): string | null {
  if (!html) return null;
  // Format in WIZ_global_data: "vXmutd":"%.@.\"RU\",\"ZZ\"... or unescaped
  const match = html.match(/vXmutd["']?\s*:\s*["'][^"]*?\\?"([A-Z]{2})\\?"/);
  if (match) return match[1]!.toUpperCase();

  const match2 = html.match(/\[\\?"([A-Z]{2})\\?",\\?"ZZ\\?"/);
  if (match2) return match2[1]!.toUpperCase();

  return null;
}

/**
 * Проверка реального доступа к Google Generative Language API (generateContent) через SOCKS туннель.
 */
export function probeGenerateContentViaSocks(
  tunnel: { socksHost: string; socksPort: number; auth?: { user: string; pass: string } | null },
  timeoutMs: number,
): Promise<{ probed: boolean; accessible: boolean; blocked: boolean }> {
  return new Promise<{ probed: boolean; accessible: boolean; blocked: boolean }>((resolve) => {
    let settled = false;
    let socket: net.Socket | null = null;
    let tlsSocket: tls.TLSSocket | null = null;

    const finish = (result: { probed: boolean; accessible: boolean; blocked: boolean }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket?.destroy();
      } catch {
        /* ignore */
      }
      try {
        tlsSocket?.destroy();
      } catch {
        /* ignore */
      }
      resolve(result);
    };

    const timer = setTimeout(
      () => finish({ probed: false, accessible: false, blocked: false }),
      timeoutMs,
    );

    const postPayload = JSON.stringify({ contents: [{ parts: [{ text: "hi" }] }] });
    const httpRequest =
      "POST /v1beta/models/gemini-1.5-flash:generateContent?key=AIzaSyFakeKey12345 HTTP/1.1\r\n" +
      "Host: generativelanguage.googleapis.com\r\n" +
      `User-Agent: ${CHROME_PROBE_USER_AGENT}\r\n` +
      "Content-Type: application/json\r\n" +
      `Content-Length: ${Buffer.byteLength(postPayload)}\r\n` +
      "Connection: close\r\n\r\n" +
      postPayload;

    socks5ConnectSocket(
      tunnel.socksHost,
      tunnel.socksPort,
      "generativelanguage.googleapis.com",
      443,
      Math.min(timeoutMs, 8000),
      tunnel.auth ?? undefined,
    )
      .then(({ socket: s }) => {
        if (settled) {
          s.destroy();
          return;
        }
        socket = s;
        socket.on("error", () => finish({ probed: false, accessible: false, blocked: false }));
        tlsSocket = tls.connect(
          {
            socket: s,
            servername: "generativelanguage.googleapis.com",
            timeout: Math.min(timeoutMs, 8000),
          },
          () => {
            if (settled) return;
            tlsSocket!.write(httpRequest);
          },
        );
        tlsSocket.on("error", () => finish({ probed: false, accessible: false, blocked: false }));
        tlsSocket.on("timeout", () => finish({ probed: false, accessible: false, blocked: false }));

        let body = "";
        tlsSocket.on("data", (chunk) => {
          const prevLen = body.length;
          body += chunk.toString("utf8");
          const seg = chunkScanSegment(body, prevLen);
          const lower = seg.toLowerCase();

          // Ограничения по геопозиции / блокировка региона:
          if (
            seg.includes("User location is not supported") ||
            seg.includes("LOCATION_NOT_SUPPORTED") ||
            seg.includes("FAILED_PRECONDITION") ||
            lower.includes("geo-blocking") ||
            lower.includes("not available in your country") ||
            lower.includes("not supported in your country") ||
            body.startsWith("HTTP/1.1 403") ||
            body.startsWith("HTTP/1.0 403") ||
            body.startsWith("HTTP/1.1 451") ||
            body.startsWith("HTTP/1.0 451")
          ) {
            finish({ probed: true, accessible: false, blocked: true });
            return;
          }
        });

        tlsSocket.on("end", () => {
          if (settled) return;
          const lower = body.toLowerCase();
          const isBlocked =
            body.includes("User location is not supported") ||
            body.includes("LOCATION_NOT_SUPPORTED") ||
            body.includes("FAILED_PRECONDITION") ||
            lower.includes("geo-blocking") ||
            lower.includes("not available in your country") ||
            lower.includes("not supported in your country") ||
            body.startsWith("HTTP/1.1 403") ||
            body.startsWith("HTTP/1.0 403") ||
            body.startsWith("HTTP/1.1 451");

          const isHttp = body.startsWith("HTTP/");
          finish({ probed: isHttp, accessible: isHttp && !isBlocked, blocked: isBlocked });
        });
      })
      .catch(() => finish({ probed: false, accessible: false, blocked: false }));
  });
}

/**
 * Проверка веб/приложения Google Gemini (gemini.google.com/app) через SOCKS туннель.
 */
export function probeGeminiWebAppViaSocks(
  tunnel: { socksHost: string; socksPort: number; auth?: { user: string; pass: string } | null },
  timeoutMs: number,
): Promise<{ probed: boolean; accessible: boolean; countryCode?: string | null }> {
  return new Promise<{ probed: boolean; accessible: boolean; countryCode?: string | null }>((resolve) => {
    let settled = false;
    let socket: net.Socket | null = null;
    let tlsSocket: tls.TLSSocket | null = null;

    const finish = (result: { probed: boolean; accessible: boolean; countryCode?: string | null }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket?.destroy();
      } catch {
        /* ignore */
      }
      try {
        tlsSocket?.destroy();
      } catch {
        /* ignore */
      }
      resolve(result);
    };

    const timer = setTimeout(
      () => finish({ probed: false, accessible: false }),
      timeoutMs,
    );

    const httpRequest =
      "GET /app HTTP/1.1\r\n" +
      "Host: gemini.google.com\r\n" +
      `User-Agent: ${CHROME_PROBE_USER_AGENT}\r\n` +
      "Accept: text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8\r\n" +
      "Accept-Language: en-US,en;q=0.9\r\n" +
      "Connection: close\r\n\r\n";

    socks5ConnectSocket(
      tunnel.socksHost,
      tunnel.socksPort,
      "gemini.google.com",
      443,
      Math.min(timeoutMs, 8000),
      tunnel.auth ?? undefined,
    )
      .then(({ socket: s }) => {
        if (settled) {
          s.destroy();
          return;
        }
        socket = s;
        socket.on("error", () => finish({ probed: false, accessible: false }));
        tlsSocket = tls.connect(
          {
            socket: s,
            servername: "gemini.google.com",
            timeout: Math.min(timeoutMs, 8000),
          },
          () => {
            if (settled) return;
            tlsSocket!.write(httpRequest);
          },
        );
        tlsSocket.on("error", () => finish({ probed: false, accessible: false }));
        tlsSocket.on("timeout", () => finish({ probed: false, accessible: false }));

        let body = "";
        tlsSocket.on("data", (chunk) => {
          const prevLen = body.length;
          body += chunk.toString("utf8");
          const seg = chunkScanSegment(body, prevLen);
          const lower = seg.toLowerCase();

          // Ограничение по региону в Gemini Web / App
          if (
            body.startsWith("HTTP/1.1 403") ||
            body.startsWith("HTTP/1.0 403") ||
            body.startsWith("HTTP/1.1 451") ||
            body.startsWith("HTTP/1.0 451") ||
            lower.includes("geo_restrictions") ||
            lower.includes("not available in your country") ||
            lower.includes("not supported in your country") ||
            lower.includes("unsupported country")
          ) {
            finish({ probed: true, accessible: false });
            return;
          }

          // Проверка определения страны Google в WIZ_global_data
          const country = extractGoogleGeminiCountry(seg);
          if (country) {
            // Gemini доступна почти во всех странах — блок только санкционный список.
            // Whitelist не используем: AR/MX/BR и прочие «не в списке» ложно резались.
            const ok = !BLOCKED_GEMINI_COUNTRY_CODES.has(country);
            finish({ probed: true, accessible: ok, countryCode: country });
            return;
          }
        });

        tlsSocket.on("end", () => {
          if (settled) return;
          const lower = body.toLowerCase();
          const isBlocked =
            body.startsWith("HTTP/1.1 403") ||
            body.startsWith("HTTP/1.0 403") ||
            body.startsWith("HTTP/1.1 451") ||
            lower.includes("geo_restrictions") ||
            lower.includes("not available in your country") ||
            lower.includes("not supported in your country") ||
            lower.includes("unsupported country");

          const country = extractGoogleGeminiCountry(body);
          if (country) {
            const isSupported =
              !isBlocked && !BLOCKED_GEMINI_COUNTRY_CODES.has(country);
            finish({ probed: true, accessible: isSupported, countryCode: country });
            return;
          }

          const isHttp = body.startsWith("HTTP/");
          // Если страна Google не определена или не подтверждена — строго false
          finish({ probed: isHttp, accessible: false });
        });
      })
      .catch(() => finish({ probed: false, accessible: false }));
  });
}

/**
 * Реальное сетевое зондирование Google Gemini через SOCKS-туннель конфига.
 * Проверяет как Generative Language generateContent API, так и веб/приложение gemini.google.com.
 */
export async function probeGeminiAccessViaTunnel(
  rawUri: string,
  timeoutMs = 6000,
): Promise<{ probed: boolean; accessible: boolean }> {
  const xrayBin = findLocalXrayBinary();
  if (!xrayBin) return { probed: false, accessible: false };
  const raw = String(rawUri ?? "").trim();
  if (!raw) return { probed: false, accessible: false };

  try {
    return await runWithViaConfigTunnel(raw, async (tunnel) => {
      let [genRes, appRes] = await Promise.all([
        probeGenerateContentViaSocks(tunnel, timeoutMs),
        probeGeminiWebAppViaSocks(tunnel, timeoutMs),
      ]);

      // Транзиентные TLS/SOCKS-сбои через выходные ноды случаются часто
      // («bad record mac», RESET) — даём каждому неответившему эндпоинту
      // одну повторную попытку, прежде чем считать результат неопределённым.
      const [genRetry, appRetry] = await Promise.all([
        genRes.probed ? Promise.resolve(null) : probeGenerateContentViaSocks(tunnel, timeoutMs),
        appRes.probed ? Promise.resolve(null) : probeGeminiWebAppViaSocks(tunnel, timeoutMs),
      ]);
      if (genRetry) genRes = genRetry;
      if (appRetry) appRes = appRetry;

      // Гео-блок API — однозначный отказ (RU/BY/IR/...)
      if (genRes.probed && genRes.blocked) {
        return { probed: true, accessible: false };
      }

      // Доступен, если РАБОТАЕТ хотя бы один эндпоинт:
      // API generateContent (важнее — клиенты ходят именно туда) или веб-апп.
      // gemini.google.com бывает недоступен с некоторых выходов (Google
      // tarpits DC-IP), хотя API отвечает — такое не должно резать +AI.
      if ((genRes.probed && genRes.accessible) || (appRes.probed && appRes.accessible)) {
        return { probed: true, accessible: true };
      }

      // Веб ответил HTTP, но отказал (403/451/geo) — считаем блоком
      if (appRes.probed && !appRes.accessible) {
        return { probed: true, accessible: false };
      }

      // При любой неопределённости, недостижимости или сбое туннеля — строго false
      return { probed: false, accessible: false };
    });
  } catch {
    return { probed: false, accessible: false };
  }
}

/**
 * Проверяет, доступна ли Gemini через данный конфиг хранилища.
 */
export async function checkGeminiAccessForKey(
  key: Pick<
    VlessKeyRow,
    | "last_check_status"
    | "original_name"
    | "name"
    | "raw_uri"
    | "parsed_address"
    | "parsed_sni"
  >,
  opts?: { timeoutMs?: number; skipTunnel?: boolean } | unknown,
): Promise<boolean> {
  // Если узел целиком недоступен, Gemini недоступна
  if (key.last_check_status === "unavailable") {
    return false;
  }

  const options =
    typeof opts === "object" && opts !== null && !("socksPort" in (opts as Record<string, unknown>))
      ? (opts as { timeoutMs?: number; skipTunnel?: boolean })
      : undefined;

  // 1. Реальное сетевое зондирование через туннель конфига — основной источник
  //    истины (в проде/рантайме). В тестах (VITEST) или если skipTunnel — используем эвристику.
  const isVitest = Boolean(process.env.VITEST);
  if (!isVitest && options?.skipTunnel !== true && findLocalXrayBinary() && key.raw_uri) {
    try {
      const probeRes = await probeGeminiAccessViaTunnel(
        key.raw_uri,
        options?.timeoutMs ?? 8000,
      );
      if (probeRes.probed) {
        return probeRes.accessible;
      }
    } catch {
      /* ignore */
    }
  }

  // 2. Эвристика по локации (только если туннелирование отключено или недоступен бинарник Xray)
  const locationText = [
    key.original_name ?? "",
    key.name ?? "",
    key.parsed_address ?? "",
  ].join(" ");

  if (isLocationBlockedByGemini(locationText)) {
    return false;
  }

  const host = (key.parsed_address || "").trim();
  const hasSupportedMarker =
    isLocationSupportedByGemini(key.original_name ?? "") ||
    isLocationSupportedByGemini(key.name ?? "");

  if (host) {
    const countryCode = await resolveCountryCodeForHost(host);
    if (countryCode) {
      if (BLOCKED_GEMINI_COUNTRY_CODES.has(countryCode)) {
        return false;
      }
      if (!BLOCKED_GEMINI_COUNTRY_CODES.has(countryCode)) {
        return true;
      }
    }
  }

  if (hasSupportedMarker) {
    return true;
  }

  // По умолчанию для неизвестных узлов — false
  return false;
}
