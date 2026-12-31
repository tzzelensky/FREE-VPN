import { randomBytes } from "node:crypto";
import net from "node:net";
import tls from "node:tls";
import dns from "node:dns/promises";
import { Resolver } from "node:dns/promises";
import { parseProxyUri } from "../configVaultUri.js";
import { HAPP_PROBE_MOBILE_USER_AGENT, INCY_PROBE_MOBILE_USER_AGENT } from "../probeConstants.js";
import type { VlessProbeResult } from "../vlessKeyChecker.js";

export function socks5ConnectSocket(
  proxyHost: string,
  proxyPort: number,
  destHost: string,
  destPort: number,
  timeoutMs: number,
  auth?: { user: string; pass: string } | null,
): Promise<{ socket: net.Socket; latencyMs: number }> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const socket = net.connect({ host: proxyHost, port: proxyPort });
    let settled = false;
    let step: "greeting" | "auth" | "connect" = "greeting";
    let buf = Buffer.alloc(0);

    const fail = (err: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.destroy();
      } catch {
        /* ignore */
      }
      reject(new Error(err));
    };

    const timer = setTimeout(() => {
      if (step === "greeting" || step === "auth") {
        fail(`РУ-зонд недоступен (таймаут ответа SOCKS-прокси ${proxyHost}:${proxyPort})`);
      } else {
        fail("Таймаут ожидания ответа узла через зонд (пакеты сброшены ТСПУ)");
      }
    }, timeoutMs);

    socket.on("connect", () => {
      if (auth?.user && auth?.pass) {
        socket.write(Buffer.from([0x05, 0x02, 0x00, 0x02]));
      } else {
        socket.write(Buffer.from([0x05, 0x01, 0x00]));
      }
    });

    const sendConnect = () => {
      step = "connect";
      const clean = destHost.replace(/^\[|\]$/g, "").trim();
      if (net.isIPv4(clean)) {
        const parts = clean.split(".").map(Number);
        const req = Buffer.from([0x05, 0x01, 0x00, 0x01, ...parts, (destPort >> 8) & 0xff, destPort & 0xff]);
        socket.write(req);
      } else if (net.isIPv6(clean)) {
        const ipv6Buf = parseIPv6ToBuffer(clean);
        if (ipv6Buf) {
          const req = Buffer.alloc(4 + 16 + 2);
          req[0] = 0x05;
          req[1] = 0x01; // CONNECT
          req[2] = 0x00;
          req[3] = 0x04; // IPv6
          ipv6Buf.copy(req, 4);
          req.writeUInt16BE(destPort, 20);
          socket.write(req);
        } else {
          fail("Некорректный IPv6 адрес");
        }
      } else {
        const hostBuf = Buffer.from(clean, "utf8");
        const req = Buffer.alloc(7 + hostBuf.length);
        req[0] = 0x05;
        req[1] = 0x01; // CONNECT
        req[2] = 0x00;
        req[3] = 0x03; // domain
        req[4] = hostBuf.length;
        hostBuf.copy(req, 5);
        req.writeUInt16BE(destPort, 5 + hostBuf.length);
        socket.write(req);
      }
    };

    socket.on("data", (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (step === "greeting") {
        if (buf.length < 2) return;
        if (buf[0] !== 0x05) {
          fail("Неверная версия SOCKS");
          return;
        }
        const method = buf[1];
        buf = buf.subarray(2);
        if (method === 0x00) {
          sendConnect();
          return;
        }
        if (method === 0x02 && auth?.user && auth?.pass) {
          step = "auth";
          const uBuf = Buffer.from(auth.user, "utf8");
          const pBuf = Buffer.from(auth.pass, "utf8");
          const authReq = Buffer.concat([
            Buffer.from([0x01, uBuf.length]),
            uBuf,
            Buffer.from([pBuf.length]),
            pBuf,
          ]);
          socket.write(authReq);
          return;
        }
        fail("SOCKS5: отказ в авторизации");
        return;
      }
      if (step === "auth") {
        if (buf.length < 2) return;
        if (buf[0] !== 0x01 || buf[1] !== 0x00) {
          fail(`SOCKS5: ошибка авторизации (код ${buf[1]})`);
          return;
        }
        buf = buf.subarray(2);
        sendConnect();
        return;
      }
      if (step === "connect") {
        if (buf.length < 5) return;
        const rep = buf[1];
        if (rep !== 0x00) {
          if (rep === 0x04) fail("Узел недоступен через зонд (хост недостижим)");
          else if (rep === 0x05) fail("Соединение отклонено узлом (Connection refused)");
          else fail(`SOCKS5 CONNECT отказан (код ${rep})`);
          return;
        }
        settled = true;
        clearTimeout(timer);
        socket.removeAllListeners("data");
        socket.removeAllListeners("error");
        resolve({ socket, latencyMs: Date.now() - started });
      }
    });

    socket.on("error", (err) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (step === "greeting" || step === "auth") {
        fail(`РУ-зонд недоступен (${msg})`);
      } else {
        fail(msg);
      }
    });
  });
}

export function checkProbeHttpResponse(
  responseStr: string,
  isWebSocket: boolean,
  opts?: { isReality?: boolean },
): { ok: boolean; error: string | null } {
  if (!responseStr || !responseStr.trim()) {
    return { ok: false, error: "Пустой ответ от сервера" };
  }
  const lower = responseStr.toLowerCase();

  // 1. Ошибки Cloudflare / CDN и страницы защиты (DDoS-Guard, Qrator, Stormwall, Cloudflare)
  if (
    lower.includes("attention required! | cloudflare") ||
    lower.includes("error code: 10") ||
    lower.includes("error code: 52") ||
    lower.includes("direct ip access not allowed") ||
    lower.includes("just a moment...") ||
    lower.includes("ddos-guard") ||
    lower.includes("qrator") ||
    lower.includes("stormwall") ||
    lower.includes("challenge-platform") ||
    lower.includes("cf-browser-verification") ||
    lower.includes("verify you are human") ||
    (lower.includes("cloudflare") &&
      /HTTP\/\d\.\d\s+(?:400|401|403|404|429|500|502|503|504|520|521|522|523|524|525|526|530)/i.test(
        responseStr,
      ))
  ) {
    return { ok: false, error: "CDN/Cloudflare отклонил запрос (код блокировки или страница защиты)" };
  }

  // 2. Блокировки ТСПУ / РКН (заглушки провайдеров РФ)
  if (
    lower.includes("eais.rkn.gov.ru") ||
    lower.includes("warning.rt.ru") ||
    lower.includes("block.mts.ru") ||
    lower.includes("blackhole.beeline.ru") ||
    lower.includes("warning.megafon.ru") ||
    lower.includes("zapret.ertelecom.ru") ||
    lower.includes("blocked.domru.ru") ||
    lower.includes("warning.telecom.kz") ||
    lower.includes("доступ ограничен") ||
    lower.includes("доступ к информационному ресурсу ограничен") ||
    lower.includes("заблокирован по решению")
  ) {
    return { ok: false, error: "Блокировка ТСПУ/РКН (заглушка провайдера)" };
  }

  // 3. Для WebSocket: ожидаем HTTP 101 Switching Protocols
  if (isWebSocket) {
    if (responseStr.includes("101 Switching Protocols") || /HTTP\/\d\.\d\s+101/i.test(responseStr)) {
      return { ok: true, error: null };
    }
    const statusMatch = /HTTP\/\d\.\d\s+(\d{3})/i.exec(responseStr);
    const code = statusMatch ? statusMatch[1] : null;
    if (code) {
      return { ok: false, error: `WebSocket не переключился (код ${code})` };
    }
    if (responseStr.length < 16) {
      return { ok: false, error: "Неполный ответ сервера" };
    }
    return { ok: false, error: "WebSocket не переключился (нет 101 Switching Protocols)" };
  }

  // 4. Для обычного HTTP/TLS:
  const statusMatch = /HTTP\/\d\.\d\s+(\d{3})/i.exec(responseStr);
  if (statusMatch) {
    const code = parseInt(statusMatch[1]!, 10);
    // Отклоняем HTTP-ошибки клиентов и серверов (включая 400, 401, 403, 404, 405, 407, 408, 429, 500..530)
    if (
      code === 400 ||
      code === 401 ||
      code === 403 ||
      code === 404 ||
      code === 405 ||
      code === 407 ||
      code === 408 ||
      code === 429 ||
      code === 500 ||
      code === 502 ||
      code === 503 ||
      code === 504 ||
      (code >= 520 && code <= 530)
    ) {
      return { ok: false, error: `Сервер вернул статус HTTP ${code}` };
    }
    // Проверяем редиректы (301, 302, 307) на провайдерские заглушки блокировок
    if (code >= 300 && code <= 308) {
      const locMatch = /location:\s*([^\r\n]+)/i.exec(responseStr);
      if (locMatch) {
        const loc = locMatch[1]!.toLowerCase();
        if (
          loc.includes("rkn") ||
          loc.includes("warning") ||
          loc.includes("block") ||
          loc.includes("zapret") ||
          loc.includes("eais")
        ) {
          return {
            ok: false,
            error: `Редирект на страницу блокировки провайдера: ${locMatch[1]!.trim().slice(0, 80)}`,
          };
        }
      }
    }
  }

  return { ok: true, error: null };
}

const RAW_HTTP_INCOMPATIBLE_TLS_NETWORKS = new Set([
  "ws",
  "xhttp",
  "splithttp",
  "grpc",
  "httpupgrade",
  "h2",
  "http",
]);

export function parseAlpnProtocols(alpn: unknown): string[] {
  if (Array.isArray(alpn)) {
    return alpn.map((s) => String(s).trim()).filter(Boolean);
  }
  if (typeof alpn === "string" && alpn.trim()) {
    return alpn
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * Для non-Reality TLS-транспортов (ws, xhttp, splithttp, grpc, httpupgrade, h2, http)
 * и явного ALPN без http/1.1 (например, только h2) сырой TLS + HTTP/1.1 Upgrade-запрос
 * даёт ложные сбои (SSL alert 120 / бинарный фрейминг HTTP/2).
 * Ограничиваемся TCP-коннектом — реальную проверку выполняет Xray (confirmProxyViaTunnel).
 */
export function shouldSkipRawHttpTlsProbe(
  parsed: NonNullable<ReturnType<typeof parseProxyUri>>,
  isTls: boolean,
): boolean {
  if (!isTls) return false;
  const network = String(parsed.network || "").trim().toLowerCase();
  if (RAW_HTTP_INCOMPATIBLE_TLS_NETWORKS.has(network)) return true;
  const alpn = parseAlpnProtocols(parsed.alpn).map((p) => p.toLowerCase());
  if (alpn.length > 0 && !alpn.includes("http/1.1")) return true;
  return false;
}

export function emulateClientOverSocket(
  socket: net.Socket,
  parsed: NonNullable<ReturnType<typeof parseProxyUri>>,
  opts?: { emulateClient?: "happ" | "incy"; timeoutMs?: number },
): Promise<{ ok: boolean; latencyMs: number; error: string | null }> {
  return new Promise((resolve) => {
    const started = Date.now();
    const timeoutMs = Math.max(3000, opts?.timeoutMs ?? 5000);
    const isReality = parsed.security === "reality";
    const isTls =
      isReality ||
      parsed.security === "tls" ||
      parsed.protocol === "trojan" ||
      parsed.port === 443 ||
      parsed.port === 8443;
    const userAgent =
      opts?.emulateClient === "incy"
        ? INCY_PROBE_MOBILE_USER_AGENT
        : HAPP_PROBE_MOBILE_USER_AGENT;

    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (ok: boolean, error: string | null) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try {
        socket.destroy();
      } catch {
        /* ignore */
      }
      resolve({ ok, latencyMs: Date.now() - started, error });
    };

    if (isReality) {
      const pbk = (parsed.publicKey || "").trim();
      if (!pbk) {
        finish(false, "Некорректная конфигурация Reality: отсутствует public key (pbk)");
        return;
      }
      try {
        const decoded = Buffer.from(pbk, "base64url");
        if (decoded.length !== 32) {
          finish(false, "Некорректный Reality public key (длина должна быть 32 байта)");
          return;
        }
      } catch {
        finish(false, "Некорректный Reality public key (ошибка декодирования base64url)");
        return;
      }
      const sni = (parsed.sni || "").trim();
      if (!sni) {
        finish(false, "Некорректная конфигурация Reality: отсутствует SNI (serverName)");
        return;
      }
      // TCP до узла уже установлен вызывающим кодом. Обычный TLS к Reality-порту
      // ходит в decoy (CDN/сайт) и даёт ложные «available» даже при мёртвом UUID/pbk.
      // Реальная проверка VLESS/Reality — confirmProxyViaTunnel (Xray + исходящий CONNECT).
      finish(true, null);
      return;
    }

    if (shouldSkipRawHttpTlsProbe(parsed, isTls)) {
      finish(true, null);
      return;
    }

    timer = setTimeout(() => {
      finish(false, "Таймаут ожидания ответа при эмуляции клиента (пакеты сброшены ТСПУ или сервер не отвечает)");
    }, timeoutMs);

    const isWebSocket = parsed.network === "ws";
    const reqPath = parsed.path || "/";
    const reqHost = parsed.host || parsed.sni || parsed.address;

    const probeReq = isWebSocket
      ? `GET ${reqPath} HTTP/1.1\r\n` +
        `Host: ${reqHost}\r\n` +
        `Upgrade: websocket\r\n` +
        `Connection: Upgrade\r\n` +
        `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}\r\n` +
        `Sec-WebSocket-Version: 13\r\n` +
        `User-Agent: ${userAgent}\r\n` +
        `Accept: */*\r\n\r\n`
      : `GET ${reqPath} HTTP/1.1\r\n` +
        `Host: ${reqHost}\r\n` +
        `User-Agent: ${userAgent}\r\n` +
        `Accept: */*\r\n` +
        `Connection: close\r\n\r\n`;

    if (isTls) {
      const servername = parsed.sni || parsed.address;
      // Для сырого HTTP/1.1-запроса согласуем только http/1.1 (иначе h2 сломает текстовую пробу).
      const alpnProtocols: string[] = ["http/1.1"];

      let receivedData = "";
      const tlsSocket = tls.connect(
        {
          socket,
          servername,
          rejectUnauthorized: false,
          ALPNProtocols: alpnProtocols,
        },
        () => {
          try {
            tlsSocket.write(probeReq);
          } catch (e) {
            finish(false, `Ошибка записи в TLS: ${e instanceof Error ? e.message : String(e)}`);
          }
        },
      );

      tlsSocket.on("error", (err) => {
        finish(false, `TLS сброшен ТСПУ / ошибка клиента: ${err instanceof Error ? err.message : String(err)}`);
      });

      tlsSocket.on("data", (chunk) => {
        receivedData += chunk.toString("utf8");
        const check = checkProbeHttpResponse(receivedData, isWebSocket, { isReality });
        if (!check.ok && (receivedData.includes("\r\n\r\n") || receivedData.length > 80)) {
          finish(false, check.error);
        } else if (
          (isWebSocket && (receivedData.includes("101 Switching Protocols") || /HTTP\/\d\.\d\s+101/i.test(receivedData))) ||
          (!isWebSocket && (receivedData.includes("\r\n\r\n") || receivedData.length > 200))
        ) {
          finish(check.ok, check.error);
        }
      });

      tlsSocket.on("end", () => {
        if (!settled) {
          if (receivedData.length > 0) {
            const check = checkProbeHttpResponse(receivedData, isWebSocket, { isReality });
            finish(check.ok, check.error);
          } else {
            finish(false, "Сервер разорвал TLS-соединение без ответа");
          }
        }
      });
    } else {
      let receivedData = "";

      socket.on("error", (err) => {
        finish(false, err instanceof Error ? err.message : String(err));
      });

      socket.on("data", (chunk) => {
        receivedData += chunk.toString("utf8");
        const check = checkProbeHttpResponse(receivedData, isWebSocket, { isReality });
        if (!check.ok && (receivedData.includes("\r\n\r\n") || receivedData.length > 80)) {
          finish(false, check.error);
        } else if (
          (isWebSocket && (receivedData.includes("101 Switching Protocols") || /HTTP\/\d\.\d\s+101/i.test(receivedData))) ||
          (!isWebSocket && (receivedData.includes("\r\n\r\n") || receivedData.length > 200))
        ) {
          finish(check.ok, check.error);
        }
      });

      socket.on("end", () => {
        if (!settled) {
          if (receivedData.length > 0) {
            const check = checkProbeHttpResponse(receivedData, isWebSocket, { isReality });
            finish(check.ok, check.error);
          } else {
            finish(false, "Сервер разорвал соединение без ответа");
          }
        }
      });

      try {
        socket.write(probeReq);
      } catch (e) {
        finish(false, `Ошибка записи в сокет: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  });
}

export async function socks5ConnectOnce(
  proxyHost: string,
  proxyPort: number,
  destHost: string,
  destPort: number,
  timeoutMs: number,
  auth?: { user: string; pass: string } | null,
): Promise<{ ok: boolean; latencyMs: number; error: string | null }> {
  try {
    const res = await socks5ConnectSocket(proxyHost, proxyPort, destHost, destPort, timeoutMs, auth);
    try {
      res.socket.destroy();
    } catch {
      /* ignore */
    }
    return { ok: true, latencyMs: res.latencyMs, error: null };
  } catch (e) {
    return { ok: false, latencyMs: 0, error: e instanceof Error ? e.message : String(e) };
  }
}

export function parseIPv6ToBuffer(ip: string): Buffer | null {
  const clean = ip.replace(/^\[|\]$/g, "").trim();
  if (!net.isIPv6(clean)) return null;
  const parts = clean.split("::");
  if (parts.length > 2) return null;
  const left = parts[0] ? parts[0].split(":").map((h) => parseInt(h, 16)) : [];
  const right = parts[1] ? parts[1].split(":").map((h) => parseInt(h, 16)) : [];
  const middleLen = parts.length === 2 ? 8 - (left.length + right.length) : 0;
  const full = [...left, ...Array(middleLen).fill(0), ...right];
  if (full.length !== 8) return null;
  const buf = Buffer.alloc(16);
  for (let i = 0; i < 8; i++) {
    buf.writeUInt16BE(full[i], i * 2);
  }
  return buf;
}

function isReservedOrFakeIp(ip: string): boolean {
  if (ip.startsWith("127.")) return true;
  if (
    ip.startsWith("240.") || ip.startsWith("241.") || ip.startsWith("242.") || ip.startsWith("243.") ||
    ip.startsWith("244.") || ip.startsWith("245.") || ip.startsWith("246.") || ip.startsWith("247.") ||
    ip.startsWith("248.") || ip.startsWith("249.") || ip.startsWith("250.") || ip.startsWith("251.") ||
    ip.startsWith("252.") || ip.startsWith("253.") || ip.startsWith("254.") || ip.startsWith("255.")
  ) {
    return true; // Class E / Fake-IP (Surge, Clash, Mihomo)
  }
  if (ip.startsWith("198.18.") || ip.startsWith("198.19.")) {
    return true; // RFC 2544 / Clash Fake-IP
  }
  return false;
}

const dnsResolveCache = new Map<string, { ip: string; expires: number }>();

export async function resolveHostIp(host: string): Promise<string | null> {
  const trimmed = host.replace(/^\[|\]$/g, "").trim();
  if (!trimmed) return null;
  if (net.isIP(trimmed)) return trimmed;

  const cached = dnsResolveCache.get(trimmed);
  if (cached && cached.expires > Date.now()) {
    return cached.ip;
  }

  // 1. Сначала пробуем системный резолвер Node
  try {
    const res = await dns.lookup(trimmed, { family: 4 });
    if (res.address && !isReservedOrFakeIp(res.address)) {
      dnsResolveCache.set(trimmed, { ip: res.address, expires: Date.now() + 60000 });
      return res.address;
    }
  } catch {
    /* fallback to explicit resolver */
  }

  // 2. Публичные DNS-резолверы (1.1.1.1, 8.8.8.8, 77.88.8.8) в обход Fake-IP и сбойных локальных DNS
  try {
    const resolver = new Resolver();
    resolver.setServers(["1.1.1.1", "8.8.8.8", "77.88.8.8"]);
    const addrs = await resolver.resolve4(trimmed);
    if (addrs && addrs.length > 0) {
      dnsResolveCache.set(trimmed, { ip: addrs[0], expires: Date.now() + 60000 });
      return addrs[0];
    }
  } catch {
    /* ignore */
  }

  // 3. Если IPv4 не найден, проверяем IPv6
  try {
    const resolver = new Resolver();
    resolver.setServers(["1.1.1.1", "8.8.8.8", "77.88.8.8"]);
    const addrs6 = await resolver.resolve6(trimmed);
    if (addrs6 && addrs6.length > 0) {
      dnsResolveCache.set(trimmed, { ip: addrs6[0], expires: Date.now() + 60000 });
      return addrs6[0];
    }
  } catch {
    /* ignore */
  }

  return null;
}

export function tcpConnectDirect(
  host: string,
  port: number,
  timeoutMs: number,
): Promise<{ ok: boolean; latencyMs: number; error: string | null }> {
  return new Promise((resolve) => {
    const cleanHost = host.replace(/^\[|\]$/g, "").trim();
    const started = Date.now();
    const socket = net.connect({ host: cleanHost, port });
    let settled = false;
    const finish = (ok: boolean, error: string | null) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        /* ignore */
      }
      resolve({ ok, latencyMs: Date.now() - started, error });
    };
    const timer = setTimeout(() => finish(false, "Таймаут подключения к узлу напрямую"), timeoutMs);
    socket.once("connect", () => {
      clearTimeout(timer);
      finish(true, null);
    });
    socket.once("error", (err) => {
      clearTimeout(timer);
      finish(false, err instanceof Error ? err.message : String(err));
    });
  });
}

function directConnectAndProbe(
  host: string,
  port: number,
  timeoutMs: number,
  parsed: NonNullable<ReturnType<typeof parseProxyUri>>,
  emulateClient?: "happ" | "incy",
): Promise<{ ok: boolean; latencyMs: number; error: string | null }> {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = net.connect({ host, port });
    let settled = false;
    const finish = (ok: boolean, latencyMs: number, error: string | null) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        /* ignore */
      }
      resolve({ ok, latencyMs, error });
    };
    const timer = setTimeout(() => finish(false, 0, "Таймаут подключения к узлу напрямую"), timeoutMs);
    socket.once("connect", () => {
      clearTimeout(timer);
      const connLatency = Date.now() - started;
      const remainingTimeout = Math.max(2000, timeoutMs - connLatency);
      void emulateClientOverSocket(socket, parsed, {
        emulateClient,
        timeoutMs: remainingTimeout,
      }).then((res) => {
        finish(res.ok, connLatency + res.latencyMs, res.error);
      });
    });
    socket.once("error", (err) => {
      clearTimeout(timer);
      finish(false, 0, err instanceof Error ? err.message : String(err));
    });
  });
}

export async function socks5ConnectWithFallback(
  proxyHost: string,
  proxyPort: number,
  destHost: string,
  destPort: number,
  timeoutMs: number,
  auth?: { user: string; pass: string } | null,
  opts?: {
    strictRu?: boolean;
    parsedUri?: ReturnType<typeof parseProxyUri>;
    emulateClient?: "happ" | "incy";
  },
): Promise<{ ok: boolean; latencyMs: number; error: string | null }> {
  const cleanHost = destHost.replace(/^\[|\]$/g, "").trim();

  const connectAndProbe = async (host: string): Promise<{ ok: boolean; latencyMs: number; error: string | null }> => {
    if (opts?.emulateClient && opts?.parsedUri) {
      try {
        const s = await socks5ConnectSocket(proxyHost, proxyPort, host, destPort, timeoutMs, auth);
        return await emulateClientOverSocket(s.socket, opts.parsedUri, {
          emulateClient: opts.emulateClient,
          timeoutMs: Math.max(2000, timeoutMs - s.latencyMs),
        });
      } catch (e) {
        return { ok: false, latencyMs: 0, error: e instanceof Error ? e.message : String(e) };
      }
    }
    return socks5ConnectOnce(proxyHost, proxyPort, host, destPort, timeoutMs, auth);
  };

  // Если destHost уже IP (IPv4 или IPv6)
  if (net.isIP(cleanHost)) {
    const res = await connectAndProbe(cleanHost);
    if (res.ok) return res;
    if (opts?.strictRu) return res;
    // Фолбек: если зонд недоступен или сбросил соединение (только для direct-проверок вне строгой РФ-политики)
    if (opts?.parsedUri) {
      return await directConnectAndProbe(cleanHost, destPort, Math.min(timeoutMs, 2500), opts.parsedUri, opts.emulateClient);
    }
    return res;
  }

  // destHost — доменное имя
  // 1. Сначала пробуем SOCKS5 CONNECT с доменным именем
  const domainRes = await connectAndProbe(cleanHost);
  if (domainRes.ok) {
    return domainRes;
  }

  // 2. Если зонд в РФ не может отрезолвить домен (завис / таймаут DNS / блокировка),
  // резолвим IP на панели и делаем SOCKS5 CONNECT по IP через зонд Казань
  const resolvedIp = await resolveHostIp(cleanHost);
  if (resolvedIp) {
    const ipRes = await connectAndProbe(resolvedIp);
    if (ipRes.ok) {
      return ipRes;
    }
  }

  // 3. Фолбек: если зонд целиком недоступен, проверяем прямой TCP с панели с эмуляцией клиента (ТОЛЬКО если не strictRu)
  if (!opts?.strictRu && opts?.parsedUri) {
    const directTimeout = Math.min(2500, timeoutMs);
    const directTarget = resolvedIp || cleanHost;
    return await directConnectAndProbe(directTarget, destPort, directTimeout, opts.parsedUri, opts.emulateClient);
  }

  return domainRes;
}

export async function probeVlessEndpointViaSocks(
  rawUri: string,
  socksHost: string,
  socksPort: number,
  attempts: number,
  timeoutSec: number,
  auth?: { user: string; pass: string } | null,
  opts?: { emulateClient?: "happ" | "incy"; testUrl?: string; strictRu?: boolean },
): Promise<VlessProbeResult> {
  const parsed = parseProxyUri(rawUri);
  if (!parsed) {
    return {
      attempts_total: attempts,
      attempts_success: 0,
      attempts_failed: attempts,
      avg_latency_ms: null,
      min_latency_ms: null,
      max_latency_ms: null,
      last_error: "Некорректная ссылка (vless://, trojan:// или hysteria2://)",
      status: "unavailable",
    };
  }
  const emulateClient = opts?.emulateClient ?? "happ";
  const strictRu = opts?.strictRu ?? true;
  return probeTcpHostPortViaSocks(parsed.address, parsed.port, socksHost, socksPort, attempts, timeoutSec, auth, {
    strictRu,
    parsedUri: parsed,
    emulateClient,
  });
}

/** TCP CONNECT через SOCKS5 к произвольному host:port (серверы панели). */
export async function probeTcpHostPortViaSocks(
  destHost: string,
  destPort: number,
  socksHost: string,
  socksPort: number,
  attempts: number,
  timeoutSec: number,
  auth?: { user: string; pass: string } | null,
  opts?: {
    strictRu?: boolean;
    parsedUri?: ReturnType<typeof parseProxyUri>;
    emulateClient?: "happ" | "incy";
  },
): Promise<VlessProbeResult> {
  const host = String(destHost ?? "").trim();
  const port = Math.floor(Number(destPort) || 0);
  if (!host || !(port >= 1 && port <= 65535)) {
    return {
      attempts_total: attempts,
      attempts_success: 0,
      attempts_failed: attempts,
      avg_latency_ms: null,
      min_latency_ms: null,
      max_latency_ms: null,
      last_error: "Некорректный host:port",
      status: "unavailable",
    };
  }
  const timeoutMs = Math.max(2000, Math.min(5000, (timeoutSec || 4) * 1000));
  const total = Math.max(1, Math.min(2, attempts));
  const results: Array<{ ok: boolean; latencyMs: number; error: string | null }> = [];
  for (let i = 0; i < total; i++) {
    const res = await socks5ConnectWithFallback(socksHost, socksPort, host, port, timeoutMs, auth, opts);
    results.push(res);
    if (!res.ok && i === 0 && total > 1) {
      results.push(await socks5ConnectWithFallback(socksHost, socksPort, host, port, 2000, auth, opts));
      break;
    }
  }
  const latencies: number[] = [];
  let last_error: string | null = null;
  let success = 0;
  for (const r of results) {
    if (r.ok) {
      success += 1;
      latencies.push(r.latencyMs);
    } else {
      last_error = r.error;
    }
  }
  const failed = results.length - success;
  const avg =
    latencies.length > 0 ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null;
  const min = latencies.length > 0 ? Math.min(...latencies) : null;
  const max = latencies.length > 0 ? Math.max(...latencies) : null;
  let status: "available" | "unavailable" | "unstable";
  if (success === results.length) status = "available";
  else if (success === 0) status = "unavailable";
  else status = "unstable";
  return {
    attempts_total: results.length,
    attempts_success: success,
    attempts_failed: failed,
    avg_latency_ms: avg,
    min_latency_ms: min,
    max_latency_ms: max,
    last_error,
    status,
  };
}

