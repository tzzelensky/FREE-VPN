import { spawn } from "node:child_process";
import tls from "node:tls";
import { findUsersByTelegramChatId } from "./db.js";
import { primarySubscriptionUrl } from "./subscriptionUrl.js";
import { socks5ConnectSocket } from "./vault/socks5Client.js";
import { HAPP_PROBE_USER_AGENT } from "./probeConstants.js";

/** Telegram chat id для проверки «обновления подписки» (из via_config или SUBSCRIPTION_REFRESH_TG_CHAT_ID). */
export function resolveSubscriptionRefreshTgChatId(override?: number | null): number | null {
  const fromOverride = Math.floor(Number(override));
  if (Number.isFinite(fromOverride) && fromOverride > 0) return fromOverride;
  const fromEnv = Math.floor(Number(process.env.SUBSCRIPTION_REFRESH_TG_CHAT_ID ?? ""));
  if (Number.isFinite(fromEnv) && fromEnv > 0) return fromEnv;
  return null;
}

export type ViaConfigTunnelEndpoint = {
  socksHost: string;
  socksPort: number;
  auth?: { user: string; pass: string } | null;
};

/** Хосты для исходящего CONNECT через туннель конфига (доказывают живой VLESS, без HTTP к Google). */
const TUNNEL_CONNECT_TARGETS: Array<{ host: string; port: number }> = [
  { host: "www.gstatic.com", port: 443 },
  { host: "cp.cloudflare.com", port: 80 },
  { host: "cloudflare.com", port: 443 },
];

export function tunnelConnectTargetsFromTestUrl(testUrl: string): Array<{ host: string; port: number }> {
  const out: Array<{ host: string; port: number }> = [];
  const raw = String(testUrl || "").trim();
  if (raw) {
    try {
      const u = new URL(raw);
      const host = u.hostname.replace(/^\[|\]$/g, "").trim();
      const port = u.port ? Number(u.port) : u.protocol === "http:" ? 80 : 443;
      if (host && Number.isFinite(port) && port > 0) {
        out.push({ host, port });
      }
    } catch {
      /* ignore bad test_url */
    }
  }
  for (const t of TUNNEL_CONNECT_TARGETS) {
    if (!out.some((x) => x.host === t.host && x.port === t.port)) out.push(t);
  }
  return out;
}

/**
 * Исходящий TCP CONNECT через SOCKS туннеля — достаточно, чтобы подтвердить живой VLESS/Reality.
 * HTTP к google.com через curl часто даёт ложные SSL/timeout на рабочих узлах.
 */
export async function probeOutboundConnectViaSocks(
  tunnel: ViaConfigTunnelEndpoint,
  host: string,
  port: number,
  timeoutMs = 5000,
): Promise<{ ok: boolean; latencyMs: number; error: string | null }> {
  const started = Date.now();
  try {
    const s = await socks5ConnectSocket(
      tunnel.socksHost,
      tunnel.socksPort,
      host,
      port,
      Math.max(2000, timeoutMs),
      tunnel.auth,
    );

    return await new Promise<{ ok: boolean; latencyMs: number; error: string | null }>((resolve) => {
      let settled = false;
      const finish = (ok: boolean, error: string | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          s.socket.destroy();
        } catch {
          /* ignore */
        }
        resolve({ ok, latencyMs: Date.now() - started, error });
      };

      const timer = setTimeout(() => {
        finish(false, `Таймаут передачи данных через прокси к ${host}:${port}`);
      }, Math.max(2000, timeoutMs));

      s.socket.on("error", (err) => {
        finish(false, err.message);
      });
      s.socket.on("close", () => {
        finish(false, `Соединение закрыто удалённым узлом при связи с ${host}:${port}`);
      });

      if (port === 443) {
        const tlsSocket = tls.connect({
          socket: s.socket,
          servername: /^\d+\.\d+\.\d+\.\d+$/.test(host) ? undefined : host,
          rejectUnauthorized: false,
        });
        tlsSocket.once("secureConnect", () => {
          const req = `GET /generate_204 HTTP/1.1\r\nHost: ${host}\r\nUser-Agent: ${HAPP_PROBE_USER_AGENT}\r\nConnection: close\r\n\r\n`;
          try {
            tlsSocket.write(req);
          } catch (e) {
            finish(false, `Ошибка записи в TLS: ${e instanceof Error ? e.message : String(e)}`);
          }
        });
        tlsSocket.on("data", (chunk) => {
          const resp = chunk.toString("utf8");
          if (/^HTTP\/[0-9.]+\s+[1-5][0-9]{2}/i.test(resp)) {
            finish(true, null);
          } else {
            finish(false, "Некорректный HTTP ответ через TLS-туннель");
          }
        });
        tlsSocket.once("error", (err) => {
          finish(false, `TLS сбой через туннель: ${err.message}`);
        });
      } else {
        const req = `GET /generate_204 HTTP/1.1\r\nHost: ${host}\r\nUser-Agent: ${HAPP_PROBE_USER_AGENT}\r\nConnection: close\r\n\r\n`;
        s.socket.write(req);
        s.socket.on("data", (chunk) => {
          const resp = chunk.toString("utf8");
          if (/^HTTP\/[0-9.]+\s+[1-5][0-9]{2}/i.test(resp)) {
            finish(true, null);
          } else {
            finish(false, "Некорректный HTTP ответ от проверочного сервера");
          }
        });
      }
    });
  } catch (e) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

/** @deprecated совместимость — предпочитайте probeOutboundConnectViaSocks */
export async function probeTestUrlViaSocks(
  tunnel: ViaConfigTunnelEndpoint,
  testUrl: string,
  timeoutSec = 8,
): Promise<{ ok: boolean; latencyMs: number; error: string | null }> {
  const targets = tunnelConnectTargetsFromTestUrl(testUrl);
  const timeoutMs = Math.max(3000, timeoutSec * 1000);
  let lastError: string | null = null;
  for (const t of targets) {
    const r = await probeOutboundConnectViaSocks(tunnel, t.host, t.port, timeoutMs);
    if (r.ok) return r;
    lastError = r.error;
  }
  return { ok: false, latencyMs: 0, error: lastError || "Туннель не установил исходящее соединение" };
}

export type ViaConfigSubscriptionRefreshResult = {
  ok: boolean;
  status_code: number | null;
  error: string | null;
  user_found: boolean;
  url: string | null;
  /** true — запрос шёл через SOCKS стороннего конфига. */
  via_tunnel: boolean;
};

function evaluateSubscriptionBody(
  status: number,
  text: string,
  contentType: string | null,
  url: string,
  viaTunnel: boolean,
): ViaConfigSubscriptionRefreshResult {
  const ct = String(contentType ?? "").toLowerCase();
  const looksHtml = ct.includes("text/html") || /^\s*</.test(text);
  if (!status || status >= 400) {
    return {
      ok: false,
      status_code: status || null,
      error: `HTTP ${status || "?"}`,
      user_found: true,
      url,
      via_tunnel: viaTunnel,
    };
  }
  if (looksHtml) {
    return {
      ok: false,
      status_code: status,
      error: "Ответ похож на HTML-витрину, не на подписку Happ",
      user_found: true,
      url,
      via_tunnel: viaTunnel,
    };
  }
  if (!text.trim()) {
    return {
      ok: false,
      status_code: status,
      error: "Пустое тело подписки",
      user_found: true,
      url,
      via_tunnel: viaTunnel,
    };
  }
  return { ok: true, status_code: status, error: null, user_found: true, url, via_tunnel: viaTunnel };
}

export async function fetchSubscriptionViaSocks(
  url: string,
  socksHost: string,
  socksPort: number,
  timeoutSec = 20,
  auth?: { user: string; pass: string } | null,
): Promise<{ status: number; body: string; contentType: string | null }> {
  const args = [
    "-sS",
    "-L",
    "--max-time",
    String(timeoutSec),
    "--connect-timeout",
    "15",
    "-A",
    "Happ/1.0",
    "-H",
    "Accept: */*",
    "--socks5-hostname",
    `${socksHost}:${socksPort}`,
  ];
  if (auth?.user && auth?.pass) {
    args.push("--proxy-user", `${auth.user}:${auth.pass}`);
  }
  args.push("-w", "\n__HTTPSTATUS__:%{http_code}\n__CONTENTTYPE__:%{content_type}", url);
  return new Promise((resolve, reject) => {
    const child = spawn("curl", args, { stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    let err = "";
    child.stdout.on("data", (d: Buffer) => chunks.push(d));
    child.stderr.on("data", (d: Buffer) => {
      err += d.toString();
    });
    child.on("error", (e) => reject(e));
    child.on("close", (code) => {
      const out = Buffer.concat(chunks).toString("utf8");
      const statusMatch = /\n__HTTPSTATUS__:(\d+)\s*/.exec(out);
      const ctMatch = /\n__CONTENTTYPE__:([^\n]*)\s*$/.exec(out);
      const status = statusMatch ? Number(statusMatch[1]) : 0;
      const cutAt = statusMatch?.index ?? out.length;
      const body = out.slice(0, cutAt);
      if (code !== 0 && !body.trim() && !status) {
        reject(new Error(err.trim() || `curl_exit_${code}`));
        return;
      }
      resolve({
        status,
        body,
        contentType: ctMatch?.[1]?.trim() || null,
      });
    });
  });
}

/**
 * GET подписки тестового клиента (как обновление в Happ).
 * Если передан tunnel — запрос идёт через SOCKS стороннего конфига.
 */
export async function tryRefreshVpnPanelSubscription(
  tunnel?: ViaConfigTunnelEndpoint,
  tgChatIdOverride?: number | null,
): Promise<ViaConfigSubscriptionRefreshResult> {
  const tgChatId = resolveSubscriptionRefreshTgChatId(tgChatIdOverride);
  if (!tgChatId) {
    return {
      ok: false,
      status_code: null,
      error: "Telegram ID для обновления подписки не задан (укажите SUBSCRIPTION_REFRESH_TG_CHAT_ID или в настройках туннеля)",
      user_found: false,
      url: null,
      via_tunnel: Boolean(tunnel),
    };
  }
  const linked = findUsersByTelegramChatId(tgChatId);
  const user = linked.find((u) => u.enable === 1) ?? linked[0] ?? null;
  if (!user) {
    return {
      ok: false,
      status_code: null,
      error: `Пользователь с Telegram id ${tgChatId} не найден`,
      user_found: false,
      url: null,
      via_tunnel: Boolean(tunnel),
    };
  }
  const url = primarySubscriptionUrl(user);
  const viaTunnel = Boolean(tunnel);
  try {
    if (tunnel) {
      const fetched = await fetchSubscriptionViaSocks(url, tunnel.socksHost, tunnel.socksPort, 20, tunnel.auth);
      return evaluateSubscriptionBody(fetched.status, fetched.body, fetched.contentType, url, true);
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20_000);
    const res = await fetch(url, {
      method: "GET",
      headers: {
        "User-Agent": "Happ/1.0",
        Accept: "*/*",
      },
      signal: ctrl.signal,
      redirect: "follow",
    });
    clearTimeout(timer);
    const text = await res.text();
    return evaluateSubscriptionBody(
      res.status,
      text,
      res.headers.get("content-type"),
      url,
      false,
    );
  } catch (e) {
    return {
      ok: false,
      status_code: null,
      error: e instanceof Error ? e.message : String(e),
      user_found: true,
      url,
      via_tunnel: viaTunnel,
    };
  }
}
