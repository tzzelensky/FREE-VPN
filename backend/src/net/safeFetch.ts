import { spawn } from "node:child_process";
import dns from "node:dns/promises";
import net from "node:net";

const DEFAULT_MAX_BYTES = 4 * 1024 * 1024;
const DEFAULT_MAX_REDIRECTS = 5;

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let num = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    num = ((num << 8) | n) >>> 0;
  }
  return num;
}

function inCidr4(ipInt: number, baseIp: string, prefixLen: number): boolean {
  const base = ipv4ToInt(baseIp);
  if (base === null) return false;
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (base & mask);
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  if (n === null) return true;
  return (
    inCidr4(n, "0.0.0.0", 8) ||
    inCidr4(n, "10.0.0.0", 8) ||
    inCidr4(n, "100.64.0.0", 10) ||
    inCidr4(n, "127.0.0.0", 8) ||
    inCidr4(n, "169.254.0.0", 16) ||
    inCidr4(n, "172.16.0.0", 12) ||
    inCidr4(n, "192.0.0.0", 24) ||
    inCidr4(n, "192.0.2.0", 24) ||
    inCidr4(n, "192.168.0.0", 16) ||
    inCidr4(n, "198.18.0.0", 15) ||
    inCidr4(n, "198.51.100.0", 24) ||
    inCidr4(n, "203.0.113.0", 24) ||
    inCidr4(n, "224.0.0.0", 4) ||
    inCidr4(n, "240.0.0.0", 4)
  );
}

function expandIpv6ToWords(raw: string): number[] | null {
  let ip = raw;
  // Convert trailing embedded IPv4 (e.g. ::ffff:127.0.0.1) to two hex groups
  const lastColon = ip.lastIndexOf(":");
  if (lastColon >= 0 && ip.slice(lastColon + 1).includes(".")) {
    const v4Int = ipv4ToInt(ip.slice(lastColon + 1));
    if (v4Int === null) return null;
    const hi = ((v4Int >>> 16) & 0xffff).toString(16);
    const lo = (v4Int & 0xffff).toString(16);
    ip = `${ip.slice(0, lastColon + 1)}${hi}:${lo}`;
  }
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const parseSide = (s: string): number[] | null => {
    if (!s) return [];
    const parts = s.split(":");
    const out: number[] = [];
    for (const p of parts) {
      if (!/^[0-9a-f]{1,4}$/.test(p)) return null;
      out.push(parseInt(p, 16));
    }
    return out;
  };
  const left = parseSide(halves[0] ?? "");
  if (!left) return null;
  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }
  const right = parseSide(halves[1] ?? "");
  if (!right) return null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function wordsToIpv4(hi: number, lo: number): string {
  return `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  let ip = String(rawIp ?? "").trim().toLowerCase();
  if (!ip) return true;
  if (ip.startsWith("[") && ip.endsWith("]")) {
    ip = ip.slice(1, -1);
  }
  const zoneIdx = ip.indexOf("%");
  if (zoneIdx >= 0) ip = ip.slice(0, zoneIdx);

  if (net.isIPv4(ip)) {
    return isPrivateOrReservedIpv4(ip);
  }

  if (net.isIPv6(ip)) {
    const w = expandIpv6ToWords(ip);
    if (!w) return true;
    const isZeroPrefix = (count: number) => w.slice(0, count).every((x) => x === 0);
    // ::/128 (unspecified) and ::1/128 (loopback)
    if (isZeroPrefix(7) && (w[7] === 0 || w[7] === 1)) return true;
    // ::ffff:0:0/96 (IPv4-mapped)
    if (isZeroPrefix(5) && w[5] === 0xffff) {
      return isPrivateOrReservedIpv4(wordsToIpv4(w[6]!, w[7]!));
    }
    // ::ffff:0:0:0/96 (IPv4-translated)
    if (isZeroPrefix(4) && w[4] === 0xffff && w[5] === 0) {
      return isPrivateOrReservedIpv4(wordsToIpv4(w[6]!, w[7]!));
    }
    // 64:ff9b::/96 (NAT64 well-known prefix)
    if (w[0] === 0x0064 && w[1] === 0xff9b && w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0) {
      return isPrivateOrReservedIpv4(wordsToIpv4(w[6]!, w[7]!));
    }
    // 64:ff9b:1::/48 (NAT64 local-use)
    if (w[0] === 0x0064 && w[1] === 0xff9b && w[2] === 0x0001) return true;
    // 100::/64 (discard)
    if (w[0] === 0x0100 && w[1] === 0 && w[2] === 0 && w[3] === 0) return true;
    // 2001:db8::/32 (documentation)
    if (w[0] === 0x2001 && w[1] === 0x0db8) return true;
    // fc00::/7 (ULA), fe80::/10 (link-local), fec0::/10 (site-local), ff00::/8 (multicast)
    if ((w[0]! & 0xfe00) === 0xfc00) return true;
    if ((w[0]! & 0xffc0) === 0xfe80) return true;
    if ((w[0]! & 0xffc0) === 0xfec0) return true;
    if ((w[0]! & 0xff00) === 0xff00) return true;
    return false;
  }

  return true;
}

export async function assertPublicHttpUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(String(rawUrl ?? "").trim());
  } catch {
    throw new Error("Некорректный URL");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("URL должен начинаться с http:// или https://");
  }
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new Error("Запрещённый адрес назначения (SSRF)");
  }

  const bareHost = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (net.isIP(bareHost)) {
    if (isPrivateOrReservedIp(bareHost)) {
      throw new Error("Запрещённый приватный/локальный IP-адрес (SSRF)");
    }
    return parsed;
  }

  // В Vitest-тестах глобальный fetch мокается синтетическими доменами (*.example и т.п.),
  // которые не резолвятся в реальном DNS; IP-литералы и localhost блокируются всегда.
  if (process.env.VITEST && process.env.SAFE_FETCH_ENFORCE_DNS !== "1") {
    return parsed;
  }

  let resolved: { address: string }[];
  try {
    resolved = await dns.lookup(bareHost, { all: true, verbatim: true });
  } catch {
    throw new Error(`Не удалось разрешить DNS-имя: ${bareHost}`);
  }
  if (!resolved.length) {
    throw new Error(`DNS не вернул адресов для ${bareHost}`);
  }
  for (const r of resolved) {
    if (isPrivateOrReservedIp(r.address)) {
      throw new Error("Домен указывает на приватный/локальный IP-адрес (SSRF)");
    }
  }
  return parsed;
}

export async function readResponseTextLimited(res: Response, maxBytes = DEFAULT_MAX_BYTES): Promise<string> {
  const contentLen = Number(res.headers?.get?.("content-length") ?? "0");
  if (Number.isFinite(contentLen) && contentLen > maxBytes) {
    throw new Error(`Размер ответа превышает лимит (${maxBytes} байт)`);
  }
  if (!res.body || typeof res.body.getReader !== "function") {
    const txt = await res.text();
    if (Buffer.byteLength(txt, "utf8") > maxBytes) {
      throw new Error(`Размер ответа превышает лимит (${maxBytes} байт)`);
    }
    return txt;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`Размер ответа превышает лимит (${maxBytes} байт)`);
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
}

export async function safeFetchText(
  rawUrl: string,
  opts: {
    headers?: Record<string, string>;
    timeoutMs?: number;
    maxBytes?: number;
    maxRedirects?: number;
    signal?: AbortSignal;
    dispatcher?: unknown;
  } = {},
): Promise<{ res: Response; body: string; finalUrl: string }> {
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxRedirects = opts.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const timeoutMs = opts.timeoutMs ?? 12_000;
  let currentUrl = (await assertPublicHttpUrl(rawUrl)).toString();

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const init: RequestInit & { dispatcher?: unknown } = {
      method: "GET",
      redirect: "manual",
      signal: opts.signal ?? AbortSignal.timeout(timeoutMs),
      headers: opts.headers,
    };
    if (opts.dispatcher) init.dispatcher = opts.dispatcher;
    const res = await fetch(currentUrl, init as RequestInit);
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers?.get?.("location");
      if (!loc) {
        throw new Error(`Редирект ${res.status} без заголовка Location`);
      }
      const nextUrl = new URL(loc, currentUrl).toString();
      currentUrl = (await assertPublicHttpUrl(nextUrl)).toString();
      continue;
    }
    if (!res.ok) {
      throw new Error(`Сервер подписки ответил ${res.status}`);
    }
    const body = await readResponseTextLimited(res, maxBytes);
    return { res, body, finalUrl: currentUrl };
  }
  throw new Error("Слишком много редиректов при загрузке URL");
}

function escapeCurlConfigValue(val: string): string {
  return val.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n]/g, "");
}

function extractCurlLocationHeader(raw: string): string | null {
  const normalized = raw.replace(/\r\n/g, "\n");
  // When using an HTTP proxy, curl -D - may emit "HTTP/1.1 200 Connection established\n\n" before the target response.
  const blocks = normalized.split("\n\n");
  let lastHttpHeaderBlock = "";
  for (const block of blocks) {
    if (/^HTTP\/\d/i.test(block.trimStart())) {
      lastHttpHeaderBlock = block;
    } else {
      break;
    }
  }
  if (!lastHttpHeaderBlock) return null;
  for (const line of lastHttpHeaderBlock.split("\n")) {
    const m = /^location\s*:\s*(.+)$/i.exec(line.trim());
    if (m && m[1]?.trim()) {
      return m[1].trim();
    }
  }
  return null;
}

function runSingleCurlHop(opts: {
  safeUrl: string;
  headerArgs: string[];
  extraArgs: string[];
  timeoutSec: number;
  maxBytes: number;
  proxyAuth?: { user: string; pass: string };
}): Promise<{ status: number; raw: string }> {
  const args = [
    "-sS",
    "--proto",
    "=http,https",
    "--proto-redir",
    "=http,https",
    "--max-filesize",
    String(opts.maxBytes),
    "-D",
    "-",
    "--max-time",
    String(opts.timeoutSec),
    "--connect-timeout",
    String(Math.min(10, opts.timeoutSec)),
    ...opts.headerArgs,
    "-w",
    "\n__HTTPSTATUS__:%{http_code}",
    ...opts.extraArgs,
    ...(opts.proxyAuth ? ["--config", "-"] : []),
    "--",
    opts.safeUrl,
  ];
  return new Promise((resolve, reject) => {
    const child = spawn("curl", args, { stdio: [opts.proxyAuth ? "pipe" : "ignore", "pipe", "pipe"] });
    if (opts.proxyAuth && child.stdin) {
      const creds = `${opts.proxyAuth.user}:${opts.proxyAuth.pass}`;
      child.stdin.end(`proxy-user = "${escapeCurlConfigValue(creds)}"\n`);
    }
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let sizeExceeded = false;
    let err = "";
    child.stdout?.on("data", (d: Buffer) => {
      totalBytes += d.byteLength;
      if (totalBytes > opts.maxBytes + 65536) {
        sizeExceeded = true;
        child.kill("SIGKILL");
        return;
      }
      chunks.push(d);
    });
    child.stderr?.on("data", (d: Buffer) => {
      if (err.length < 4096) err += d.toString();
    });
    child.on("error", (e) => reject(e));
    child.on("close", (code) => {
      if (sizeExceeded) {
        reject(new Error(`Размер ответа превышает лимит (${opts.maxBytes} байт)`));
        return;
      }
      const out = Buffer.concat(chunks).toString("utf8");
      const m = /\n__HTTPSTATUS__:(\d+)\s*$/.exec(out);
      const status = m ? Number(m[1]) : 0;
      const raw = m ? out.slice(0, m.index) : out;
      if (code !== 0 && !raw.trim()) {
        reject(new Error(err.trim() || `curl_exit_${code}`));
        return;
      }
      resolve({ status, raw });
    });
  });
}

export async function runSafeCurl(opts: {
  url: string;
  headers: Record<string, string>;
  extraArgs?: string[];
  timeoutSec?: number;
  maxBytes?: number;
  maxRedirects?: number;
  proxyAuth?: { user: string; pass: string };
}): Promise<{ status: number; raw: string; safeUrl: string }> {
  let currentUrl = (await assertPublicHttpUrl(opts.url)).toString();
  const maxBytes = opts.maxBytes ?? 5 * 1024 * 1024;
  const timeoutSec = opts.timeoutSec ?? 22;
  const maxRedirects = opts.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const headerArgs: string[] = [];
  for (const [k, v] of Object.entries(opts.headers)) {
    if (k.toLowerCase() === "user-agent") headerArgs.push("-A", v);
    else headerArgs.push("-H", `${k}: ${v}`);
  }
  const extraArgs = opts.extraArgs ?? [];

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const { status, raw } = await runSingleCurlHop({
      safeUrl: currentUrl,
      headerArgs,
      extraArgs,
      timeoutSec,
      maxBytes,
      proxyAuth: opts.proxyAuth,
    });
    if (status >= 300 && status < 400) {
      const loc = extractCurlLocationHeader(raw);
      if (!loc) {
        return { status, raw, safeUrl: currentUrl };
      }
      const nextUrl = new URL(loc, currentUrl).toString();
      currentUrl = (await assertPublicHttpUrl(nextUrl)).toString();
      continue;
    }
    return { status, raw, safeUrl: currentUrl };
  }
  throw new Error("Слишком много редиректов при загрузке URL");
}
