import { randomBytes } from "node:crypto";
import net from "node:net";
import tls from "node:tls";
import { parseProxyUri } from "./configVaultUri.js";
import { checkProbeHttpResponse, shouldSkipRawHttpTlsProbe } from "./configVaultViaConfig.js";
import { HAPP_PROBE_MOBILE_USER_AGENT } from "./probeConstants.js";

export type VlessProbeResult = {
  attempts_total: number;
  attempts_success: number;
  attempts_failed: number;
  avg_latency_ms: number | null;
  min_latency_ms: number | null;
  max_latency_ms: number | null;
  last_error: string | null;
  status: "available" | "unavailable" | "unstable";
};

export function probeEndpointOnce(
  parsed: NonNullable<ReturnType<typeof parseProxyUri>>,
  timeoutMs: number,
): Promise<{ ok: boolean; latencyMs: number; error: string | null }> {
  return new Promise((resolve) => {
    const started = Date.now();
    const isReality = parsed.security === "reality";

    if (isReality) {
      const pbk = (parsed.publicKey || "").trim();
      if (!pbk) {
        resolve({ ok: false, latencyMs: 0, error: "Некорректная конфигурация Reality: отсутствует public key (pbk)" });
        return;
      }
      try {
        const decoded = Buffer.from(pbk, "base64url");
        if (decoded.length !== 32) {
          resolve({ ok: false, latencyMs: 0, error: "Некорректный Reality public key (длина должна быть 32 байта)" });
          return;
        }
      } catch {
        resolve({ ok: false, latencyMs: 0, error: "Некорректный Reality public key (ошибка декодирования base64url)" });
        return;
      }
      const sni = (parsed.sni || "").trim();
      if (!sni) {
        resolve({ ok: false, latencyMs: 0, error: "Некорректная конфигурация Reality: отсутствует SNI (serverName)" });
        return;
      }
    }

    const isTls =
      isReality ||
      parsed.security === "tls" ||
      parsed.protocol === "trojan" ||
      parsed.port === 443 ||
      parsed.port === 8443;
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
        `User-Agent: ${HAPP_PROBE_MOBILE_USER_AGENT}\r\n` +
        `Accept: */*\r\n\r\n`
      : `GET ${reqPath} HTTP/1.1\r\n` +
        `Host: ${reqHost}\r\n` +
        `User-Agent: ${HAPP_PROBE_MOBILE_USER_AGENT}\r\n` +
        `Accept: */*\r\n` +
        `Connection: close\r\n\r\n`;

    let settled = false;
    let rawSocket: net.Socket | null = null;
    let tlsSocket: tls.TLSSocket | null = null;

    const finish = (ok: boolean, error: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        tlsSocket?.destroy();
      } catch {
        /* ignore */
      }
      try {
        rawSocket?.destroy();
      } catch {
        /* ignore */
      }
      resolve({ ok, latencyMs: Date.now() - started, error });
    };

    const timer = setTimeout(() => finish(false, "Таймаут подключения к узлу"), timeoutMs);

    rawSocket = net.connect({ host: parsed.address, port: parsed.port });

    rawSocket.once("error", (err) => {
      finish(false, err instanceof Error ? err.message : String(err));
    });

    rawSocket.once("connect", () => {
      if (settled) return;
      // Reality: обычный TLS отвечает decoy-сайтом → ложные available.
      // Работоспособность VLESS подтверждает confirmProxyViaTunnel (Xray + test_url).
      if (isReality || shouldSkipRawHttpTlsProbe(parsed, isTls)) {
        finish(true, null);
        return;
      }
      if (isTls) {
        const rawSni = (parsed.sni || parsed.address || "").trim();
        const servername = rawSni && net.isIP(rawSni) === 0 ? rawSni : undefined;
        // Для сырого HTTP/1.1-запроса согласуем только http/1.1 (иначе h2 сломает текстовую пробу).
        const alpnProtocols: string[] = ["http/1.1"];

        let receivedData = "";
        tlsSocket = tls.connect(
          {
            socket: rawSocket!,
            ...(servername ? { servername } : {}),
            rejectUnauthorized: false,
            ALPNProtocols: alpnProtocols,
          },
          () => {
            try {
              tlsSocket!.write(probeReq);
            } catch (e) {
              finish(false, `Ошибка записи в TLS: ${e instanceof Error ? e.message : String(e)}`);
            }
          },
        );

        tlsSocket.on("error", (err) => {
          finish(false, `TLS сброшен / ошибка сертификата: ${err instanceof Error ? err.message : String(err)}`);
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
              finish(false, "Сервер закрыл TLS-соединение без ответа");
            }
          }
        });
      } else {
        let receivedData = "";
        rawSocket!.on("data", (chunk) => {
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

        rawSocket!.on("end", () => {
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
          rawSocket!.write(probeReq);
        } catch (e) {
          finish(false, `Ошибка записи в сокет: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
    });
  });
}

/**
 * Проверка доступности VLESS-узла: TLS/TCP рукопожатие и проверка ответов зонда/CDN.
 * Не логирует полный URI.
 */
export async function probeVlessEndpoint(
  rawUri: string,
  attempts: number,
  timeoutSec: number,
  _testUrl?: string,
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
  const timeoutMs = Math.max(3000, Math.min(60000, timeoutSec * 1000));
  const total = Math.max(1, Math.min(10, attempts));
  const results = await Promise.all(
    Array.from({ length: total }, () => probeEndpointOnce(parsed, timeoutMs)),
  );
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
  const failed = total - success;
  const avg =
    latencies.length > 0 ? Math.round(latencies.reduce((a, b) => a + b, 0) / latencies.length) : null;
  const min = latencies.length > 0 ? Math.min(...latencies) : null;
  const max = latencies.length > 0 ? Math.max(...latencies) : null;
  let status: "available" | "unavailable" | "unstable";
  if (success === total) status = "available";
  else if (success === 0) status = "unavailable";
  else status = "unstable";
  return {
    attempts_total: total,
    attempts_success: success,
    attempts_failed: failed,
    avg_latency_ms: avg,
    min_latency_ms: min,
    max_latency_ms: max,
    last_error,
    status,
  };
}
