import type { Client } from "ssh2";
import {
  detectCountryCodeFromHost,
  detectCountryCodeFromText,
  extractCountryFlag,
  parseVlessUri,
  type ParsedVlessParams,
} from "./configVaultUri.js";
import {
  resolveKazanSocksProxy,
  shellQuote,
  sshExecOn,
  sshSftpReadOn,
  sshSftpWriteOn,
  withSsh,
  type SshCallOptions,
  type SshConfig,
} from "./ssh.js";
import { ROUTER_TELEGRAM_IPV4_ROUTES } from "./db/routers.js";
import { resolveCascadeBridgeTarget } from "./vault/cascadeCommon.js";
import { buildXrayOutboundFromParsedProxy } from "./vault/cascadeXrayBuilder.js";

export { ROUTER_TELEGRAM_IPV4_ROUTES };

export const ROUTER_VLESS_XRAY_CONFIG_PATH = "/etc/xray-router-vless/config.json";
export const ROUTER_VLESS_XRAY_TMP_CONFIG_PATH = "/etc/xray-router-vless/config.tmp.json";
export const ROUTER_VLESS_XRAY_BAK_CONFIG_PATH = "/etc/xray-router-vless/config.bak.json";
export const ROUTER_VLESS_XRAY_SERVICE = "xray-router-vless.service";
export const ROUTER_VLESS_OVPN_SERVICE = "openvpn-server@router-vless.service";
export const ROUTER_VLESS_PKI_DIR = "/etc/openvpn/router-vless-pki";
export const ROUTER_VLESS_SOCKS_PORT = 10991;
export const ROUTER_VLESS_OVPN_PORT = 1194;
export const ROUTER_VLESS_TELEGRAM_PROBE_URL = "https://api.telegram.org";
export const ROUTER_SSH_CONNECT_TIMEOUT_MS = 5_000;
export const ROUTER_SOCKS_SSH_TIMEOUT_MS = 8_000;

export type RouterOvpnConfigureResult = {
  ovpnContent: string;
  filename: string;
  bridgeHost: string;
  vlessAddress: string;
  vlessPort: number;
  remark: string;
  latencyMs: number;
};

const XRAY_BIN_RESOLVE_SH = [
  "PATH=/usr/local/bin:/usr/bin:/usr/local/x-ui/bin:$PATH",
  "X=/usr/local/bin/xray",
  '[ -x "$X" ] || X=$(command -v xray 2>/dev/null || true)',
  '[ -x "$X" ] || { [ -x /usr/local/x-ui/bin/xray-linux-amd64 ] && X=/usr/local/x-ui/bin/xray-linux-amd64; }',
  '[ -x "$X" ] || { [ -x /usr/local/x-ui/bin/xray ] && X=/usr/local/x-ui/bin/xray; }',
  '[ -x "$X" ] || { [ -x /usr/bin/xray ] && X=/usr/bin/xray; }',
  'if [ ! -x "$X" ]; then echo "xray binary not found" >&2; exit 20; fi',
].join("; ");

let routerSwitchQueue: Promise<void> = Promise.resolve();

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** Извлекает первую корректную VLESS-ссылку (`vless://...`) из произвольного текста. */
export function extractVlessUriFromText(text: string): string | null {
  const res = extractRouterVlessUriResult(text);
  return "uri" in res ? res.uri : null;
}

/** Извлекает первую корректную VLESS-ссылку или возвращает конкретную причину ошибки валидации. */
export function extractRouterVlessUriResult(text: string): { uri: string } | { error: string } {
  const raw = String(text ?? "");
  const matches = raw.matchAll(/vless:\/\/[^\s<>"'`]+/gi);
  let firstValidationError: string | null = null;
  let sawCandidate = false;
  for (const m of matches) {
    const candidate = m[0].replace(/[),.;!?]+$/g, "").trim();
    if (!candidate) continue;
    sawCandidate = true;
    const parsed = parseVlessUri(candidate);
    if (!parsed) {
      if (!firstValidationError) {
        firstValidationError = "Некорректный формат VLESS-ссылки (проверьте UUID, адрес и порт).";
      }
      continue;
    }
    const validationErr = validateRouterVlessParams(parsed);
    if (!validationErr) {
      return { uri: candidate };
    }
    if (!firstValidationError) {
      firstValidationError = validationErr;
    }
  }
  return {
    error: sawCandidate && firstValidationError ? firstValidationError : "Не найдена корректная ссылка vless://...",
  };
}

/** Проверяет обязательные параметры VLESS-ссылки для шлюза роутера. */
export function validateRouterVlessParams(parsed: ParsedVlessParams): string | null {
  if ((parsed.protocol || "vless").toLowerCase() !== "vless") {
    return "Поддерживаются только VLESS-ссылки (vless://...).";
  }
  if (!parsed.address || parsed.address === "json-profile.local") {
    return "В VLESS-ссылке указан некорректный адрес сервера.";
  }
  if (!Number.isInteger(parsed.port) || parsed.port < 1 || parsed.port > 65535) {
    return "В VLESS-ссылке указан некорректный порт.";
  }
  if (!parsed.uuid) {
    return "В VLESS-ссылке отсутствует UUID.";
  }
  if (parsed.security === "reality" && !parsed.publicKey) {
    return "В VLESS-ссылке с security=reality отсутствует параметр pbk.";
  }
  return null;
}

/** Заменяет активный VLESS outbound в JSON-конфиге `/etc/xray-router-vless/config.json`, сохраняя tag, inbounds и routing. */
export function replaceActiveVlessOutboundInConfig(
  rawConfigJson: string,
  parsed: ParsedVlessParams,
): { nextConfigJson: string; outboundTag: string } {
  let root: unknown;
  try {
    root = JSON.parse(rawConfigJson);
  } catch {
    throw new Error(`Файл ${ROUTER_VLESS_XRAY_CONFIG_PATH} содержит некорректный JSON.`);
  }
  const config = asRecord(root);
  if (!config || !Array.isArray(config.outbounds) || config.outbounds.length === 0) {
    throw new Error(`В конфиге ${ROUTER_VLESS_XRAY_CONFIG_PATH} отсутствует список outbounds.`);
  }

  const outbounds = [...config.outbounds];
  let targetIndex = outbounds.findIndex(
    (item) => String(asRecord(item)?.protocol ?? "").trim().toLowerCase() === "vless",
  );
  if (targetIndex < 0) {
    targetIndex = outbounds.findIndex((item) => {
      const proto = String(asRecord(item)?.protocol ?? "").trim().toLowerCase();
      return Boolean(proto) && proto !== "freedom" && proto !== "blackhole" && proto !== "dns";
    });
  }
  if (targetIndex < 0) {
    throw new Error(`В конфиге ${ROUTER_VLESS_XRAY_CONFIG_PATH} не найден активный VLESS outbound.`);
  }

  const existingOutbound = asRecord(outbounds[targetIndex]) ?? {};
  const outboundTag = String(existingOutbound.tag ?? "").trim() || "vless-out";
  const built = buildXrayOutboundFromParsedProxy(parsed, outboundTag);
  if (!built) {
    throw new Error("Не удалось собрать Xray outbound из переданной VLESS-ссылки.");
  }

  // Сохраняем привязку сокета (mark / interface / tproxy), если она настроена на шлюзе
  if (existingOutbound.sendThrough !== undefined) {
    built.sendThrough = existingOutbound.sendThrough;
  }
  const existingStream = asRecord(existingOutbound.streamSettings);
  const existingSockopt = asRecord(existingStream?.sockopt);
  if (existingSockopt) {
    const nextStream = asRecord(built.streamSettings) ?? {};
    const nextSockopt = asRecord(nextStream.sockopt) ?? {};
    for (const key of ["mark", "interface", "tproxy", "dialerProxy"] as const) {
      if (existingSockopt[key] !== undefined) {
        nextSockopt[key] = existingSockopt[key];
      }
    }
    nextStream.sockopt = nextSockopt;
    built.streamSettings = nextStream;
  }

  outbounds[targetIndex] = built;
  const nextConfig: Record<string, unknown> = {
    ...config,
    outbounds,
  };

  return {
    nextConfigJson: `${JSON.stringify(nextConfig, null, 2)}\n`,
    outboundTag,
  };
}

/** Извлекает PEM-сертификат(ы), отбрасывая текстовый заголовок EasyRSA/OpenSSL. */
export function extractPemCertificate(raw: string): string {
  const s = String(raw ?? "").trim();
  const matches = s.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g);
  if (matches && matches.length > 0) {
    return matches.map((m) => m.trim()).join("\n");
  }
  return "";
}

function countryCodeFromFlagEmoji(text: string): string | null {
  const flag = extractCountryFlag(text);
  if (!flag) return null;
  const cps = [...flag].map((ch) => ch.codePointAt(0) ?? 0);
  if (cps.length !== 2) return null;
  const REGIONAL_A = 0x1f1e6;
  const REGIONAL_Z = 0x1f1ff;
  if (cps[0]! < REGIONAL_A || cps[0]! > REGIONAL_Z || cps[1]! < REGIONAL_A || cps[1]! > REGIONAL_Z) {
    return null;
  }
  return String.fromCharCode(65 + (cps[0]! - REGIONAL_A), 65 + (cps[1]! - REGIONAL_A));
}

/** Собирает быстрый UDP `.ovpn` конфиг для роутера с маршрутизацией только Telegram IPv4-подсетей. */
export function buildRouterFastUdpOvpnConfig(params: {
  serverHost: string;
  serverPort?: number;
  caCert: string;
  clientCert: string;
  clientKey: string;
  tlsCryptKey: string;
}): string {
  const host = String(params.serverHost ?? "").trim();
  const port = Math.floor(Number(params.serverPort) || ROUTER_VLESS_OVPN_PORT);
  if (!host || /\s/.test(host)) throw new Error("Не задан корректный адрес RU-моста для .ovpn.");
  if (port < 1 || port > 65535) throw new Error("Некорректный порт OpenVPN для .ovpn.");

  const ca = extractPemCertificate(params.caCert);
  const cert = extractPemCertificate(params.clientCert);
  const key = String(params.clientKey ?? "").trim();
  const ta = String(params.tlsCryptKey ?? "").trim();
  const hasPemKey = /-----BEGIN [A-Z0-9 _-]+-----/i.test(key) && /-----END [A-Z0-9 _-]+-----/i.test(key);
  const hasPemTa = /-----BEGIN [A-Z0-9 _-]+-----/i.test(ta) && /-----END [A-Z0-9 _-]+-----/i.test(ta);
  if (!ca || !cert || !hasPemKey || !hasPemTa) {
    throw new Error("Отсутствуют или повреждены файлы PKI (ca.crt, client1.crt, client1.key, ta.key) на RU-мосте.");
  }

  return [
    "client",
    "dev tun",
    "proto udp4",
    `remote ${host} ${port}`,
    "resolv-retry infinite",
    "nobind",
    "persist-key",
    "persist-tun",
    "remote-cert-tls server",
    "cipher AES-128-GCM",
    "data-ciphers AES-128-GCM:CHACHA20-POLY1305:AES-256-GCM",
    "data-ciphers-fallback AES-128-GCM",
    "auth SHA256",
    "tls-version-min 1.2",
    "tun-mtu 1400",
    "mssfix 1360",
    "sndbuf 0",
    "rcvbuf 0",
    "fast-io",
    "keepalive 10 45",
    "verb 3",
    "route-nopull",
    ...ROUTER_TELEGRAM_IPV4_ROUTES.map((r) => `route ${r.network} ${r.netmask}`),
    "<ca>",
    ca,
    "</ca>",
    "<cert>",
    cert,
    "</cert>",
    "<key>",
    key,
    "</key>",
    "<tls-crypt>",
    ta,
    "</tls-crypt>",
    "",
  ].join("\n");
}

export function buildRouterOvpnFilename(parsed: ParsedVlessParams): string {
  const cc =
    countryCodeFromFlagEmoji(parsed.remark || "") ||
    detectCountryCodeFromText(parsed.remark || "") ||
    detectCountryCodeFromHost(parsed.address || "");
  if (cc) {
    return `router-tg-vless-${cc.toLowerCase()}.ovpn`;
  }
  const slug = String(parsed.address || "node")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  return `router-tg-vless-${slug || "node"}.ovpn`;
}

export function parseRouterSocksProbeOutput(stdout: string): { ok: boolean; httpCode: number; latencyMs: number } {
  const lines = String(stdout ?? "").split(/\r?\n/);
  let payload = "";
  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith("PROBE:")) {
      payload = trimmed.slice(6).trim();
    }
  }
  if (!payload) payload = String(stdout ?? "").trim();
  const [codeStr, secStr] = payload.split(/\s+/);
  const httpCode = Math.floor(Number(codeStr) || 0);
  const secNormalized = String(secStr ?? "0").replace(",", ".");
  const latencyMs = Math.max(0, Math.round((Number(secNormalized) || 0) * 1000));
  const ok = httpCode >= 200 && httpCode < 500;
  return { ok, httpCode, latencyMs };
}

async function readRemotePkiFile(conn: Client, primaryPath: string, fallbackPath?: string): Promise<string> {
  try {
    return (await sshSftpReadOn(conn, primaryPath)).toString("utf8");
  } catch (err) {
    if (fallbackPath) {
      try {
        return (await sshSftpReadOn(conn, fallbackPath)).toString("utf8");
      } catch (fbErr) {
        const msg = fbErr instanceof Error ? fbErr.message : String(fbErr);
        throw new Error(`Не удалось прочитать PKI-файл (${primaryPath} / ${fallbackPath}): ${msg}`);
      }
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`Не удалось прочитать PKI-файл (${primaryPath}): ${msg}`);
  }
}

async function runRouterSwitchOnBridge(vlessUri: string): Promise<RouterOvpnConfigureResult> {
  const parsed = parseVlessUri(vlessUri.trim());
  if (!parsed) {
    throw new Error("Некорректная VLESS-ссылка.");
  }
  const validationErr = validateRouterVlessParams(parsed);
  if (validationErr) {
    throw new Error(validationErr);
  }

  const target = resolveCascadeBridgeTarget();
  if (!target || !target.host) {
    throw new Error("Каскадный РУ-мост не настроен в панели.");
  }

  const sshConfig: SshConfig = {
    ...target.sshConfig,
    readyTimeoutMs:
      target.sshConfig.readyTimeoutMs && target.sshConfig.readyTimeoutMs > 0
        ? Math.min(target.sshConfig.readyTimeoutMs, ROUTER_SSH_CONNECT_TIMEOUT_MS)
        : ROUTER_SSH_CONNECT_TIMEOUT_MS,
  };
  const socksProxy = resolveKazanSocksProxy();
  const sshOptions: SshCallOptions = {
    reuse: false,
    skipUnreachableMark: true,
    ...(socksProxy
      ? {
          socks5Fallback: {
            proxy: socksProxy,
            timeoutMs: ROUTER_SOCKS_SSH_TIMEOUT_MS,
          },
        }
      : {
          directRetries: 1,
        }),
  };

  return withSsh(
    sshConfig,
    async (conn) => {
    let originalRaw = "";
    try {
      originalRaw = (await sshSftpReadOn(conn, ROUTER_VLESS_XRAY_CONFIG_PATH)).toString("utf8");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(`Не удалось прочитать ${ROUTER_VLESS_XRAY_CONFIG_PATH} на мосте ${target.host}: ${msg}`);
    }

    const { nextConfigJson } = replaceActiveVlessOutboundInConfig(originalRaw, parsed);

    await sshSftpWriteOn(conn, ROUTER_VLESS_XRAY_TMP_CONFIG_PATH, Buffer.from(nextConfigJson, "utf8"));

    const testCmd = [
      XRAY_BIN_RESOLVE_SH,
      `"$X" run -test -config ${shellQuote(ROUTER_VLESS_XRAY_TMP_CONFIG_PATH)} 2>&1`,
    ].join("\n");
    const testRes = await sshExecOn(conn, testCmd);
    if ((testRes.code ?? 1) !== 0) {
      await sshExecOn(conn, `rm -f ${shellQuote(ROUTER_VLESS_XRAY_TMP_CONFIG_PATH)}`).catch(() => undefined);
      const detail = (testRes.stderr || testRes.stdout).trim().slice(0, 400);
      throw new Error(`Проверка xray run -test не прошла: ${detail || `exit ${testRes.code}`}`);
    }

    const rollback = async (): Promise<string | null> => {
      try {
        const restoreRes = await sshExecOn(
          conn,
          `if [ -f ${shellQuote(ROUTER_VLESS_XRAY_BAK_CONFIG_PATH)} ]; then mv -f ${shellQuote(ROUTER_VLESS_XRAY_BAK_CONFIG_PATH)} ${shellQuote(ROUTER_VLESS_XRAY_CONFIG_PATH)} && echo RESTORED; fi`,
        );
        if (!restoreRes.stdout.includes("RESTORED")) {
          await sshSftpWriteOn(conn, ROUTER_VLESS_XRAY_CONFIG_PATH, Buffer.from(originalRaw, "utf8"));
        }
        const restartRes = await sshExecOn(
          conn,
          [
            `rm -f ${shellQuote(ROUTER_VLESS_XRAY_TMP_CONFIG_PATH)} ${shellQuote(ROUTER_VLESS_XRAY_BAK_CONFIG_PATH)}`,
            `systemctl restart ${shellQuote(ROUTER_VLESS_XRAY_SERVICE)}`,
            `systemctl is-active --quiet ${shellQuote(ROUTER_VLESS_XRAY_SERVICE)}`,
          ].join(" && "),
        );
        if ((restartRes.code ?? 1) !== 0) {
          return (restartRes.stderr || restartRes.stdout).trim().slice(0, 200) || `exit ${restartRes.code}`;
        }
        return null;
      } catch (rbErr) {
        return rbErr instanceof Error ? rbErr.message : String(rbErr);
      }
    };

    let appliedToLive = false;
    let latencyMs = 0;
    try {
      appliedToLive = true;
      const applyCmd = [
        "set -e",
        `cp -p ${shellQuote(ROUTER_VLESS_XRAY_CONFIG_PATH)} ${shellQuote(ROUTER_VLESS_XRAY_BAK_CONFIG_PATH)}`,
        `mv -f ${shellQuote(ROUTER_VLESS_XRAY_TMP_CONFIG_PATH)} ${shellQuote(ROUTER_VLESS_XRAY_CONFIG_PATH)}`,
        `chmod 600 ${shellQuote(ROUTER_VLESS_XRAY_CONFIG_PATH)} 2>/dev/null || true`,
        `systemctl restart ${shellQuote(ROUTER_VLESS_XRAY_SERVICE)}`,
        `systemctl is-active --quiet ${shellQuote(ROUTER_VLESS_XRAY_SERVICE)}`,
      ].join("\n");
      const applyRes = await sshExecOn(conn, applyCmd);
      if ((applyRes.code ?? 1) !== 0) {
        const detail = (applyRes.stderr || applyRes.stdout).trim().slice(0, 400);
        throw new Error(`Не удалось перезапустить ${ROUTER_VLESS_XRAY_SERVICE}: ${detail || `exit ${applyRes.code}`}`);
      }

      const probeCmd = [
        'out="000 0"',
        "for attempt in 1 2 3; do",
        `  out=$(LC_ALL=C curl -4 -s -o /dev/null -w '%{http_code} %{time_total}' --connect-timeout 5 --max-time 8 --socks5-hostname 127.0.0.1:${ROUTER_VLESS_SOCKS_PORT} ${shellQuote(ROUTER_VLESS_TELEGRAM_PROBE_URL)} 2>/dev/null || true)`,
        '  [ -z "$out" ] && out="000 0"',
        '  code=${out%% *}',
        '  case "$code" in',
        "    2*|3*|4*)",
        '      echo "PROBE:$out"',
        "      exit 0",
        "      ;;",
        "  esac",
        '  [ "$attempt" -lt 3 ] && sleep 1 || true',
        "done",
        'echo "PROBE:$out"',
        "exit 1",
      ].join("\n");
      const probeRes = await sshExecOn(conn, probeCmd);
      const parsedProbe = parseRouterSocksProbeOutput(probeRes.stdout);
      if ((probeRes.code ?? 1) !== 0 || !parsedProbe.ok) {
        throw new Error(
          `Нет связи через SOCKS 127.0.0.1:${ROUTER_VLESS_SOCKS_PORT} (${ROUTER_VLESS_TELEGRAM_PROBE_URL} HTTP ${parsedProbe.httpCode}).`,
        );
      }
      latencyMs = parsedProbe.latencyMs;

      await sshExecOn(conn, `rm -f ${shellQuote(ROUTER_VLESS_XRAY_BAK_CONFIG_PATH)}`).catch(() => undefined);
    } catch (err) {
      const baseMsg = err instanceof Error ? err.message : String(err);
      if (appliedToLive) {
        const rbErr = await rollback();
        if (rbErr) {
          throw new Error(`${baseMsg} Ошибка отката предыдущего конфига: ${rbErr}`);
        }
        throw new Error(`${baseMsg} Предыдущий конфиг восстановлен.`);
      }
      throw err;
    }

    const ovpnCheck = await sshExecOn(
      conn,
      `systemctl is-active --quiet ${shellQuote(ROUTER_VLESS_OVPN_SERVICE)} || systemctl start ${shellQuote(ROUTER_VLESS_OVPN_SERVICE)}`,
    );
    if ((ovpnCheck.code ?? 1) !== 0) {
      const detail = (ovpnCheck.stderr || ovpnCheck.stdout).trim().slice(0, 300);
      throw new Error(`Сервис ${ROUTER_VLESS_OVPN_SERVICE} не активен: ${detail || `exit ${ovpnCheck.code}`}`);
    }

    const [caCert, clientCert, clientKey, tlsCryptKey] = await Promise.all([
      readRemotePkiFile(conn, `${ROUTER_VLESS_PKI_DIR}/ca.crt`, `${ROUTER_VLESS_PKI_DIR}/pki/ca.crt`),
      readRemotePkiFile(conn, `${ROUTER_VLESS_PKI_DIR}/client1.crt`, `${ROUTER_VLESS_PKI_DIR}/pki/issued/client1.crt`),
      readRemotePkiFile(conn, `${ROUTER_VLESS_PKI_DIR}/client1.key`, `${ROUTER_VLESS_PKI_DIR}/pki/private/client1.key`),
      readRemotePkiFile(conn, `${ROUTER_VLESS_PKI_DIR}/ta.key`, `${ROUTER_VLESS_PKI_DIR}/pki/ta.key`),
    ]);

    const ovpnContent = buildRouterFastUdpOvpnConfig({
      serverHost: target.host,
      serverPort: ROUTER_VLESS_OVPN_PORT,
      caCert,
      clientCert,
      clientKey,
      tlsCryptKey,
    });

    return {
      ovpnContent,
      filename: buildRouterOvpnFilename(parsed),
      bridgeHost: target.host,
      vlessAddress: parsed.address,
      vlessPort: parsed.port,
      remark: parsed.remark,
      latencyMs,
    };
    },
    undefined,
    sshOptions,
  );
}

/**
 * Сериализованно переключает активный VLESS outbound на каскадном РУ-мосте,
 * проверяет `xray run -test` + SOCKS `127.0.0.1:10991`, откатывает при сбое и собирает `.ovpn`.
 */
export async function applyRouterVlessAndBuildOvpn(vlessUri: string): Promise<RouterOvpnConfigureResult> {
  let result!: RouterOvpnConfigureResult;
  const run = routerSwitchQueue.then(async () => {
    result = await runRouterSwitchOnBridge(vlessUri);
  });
  routerSwitchQueue = run.catch(() => {});
  await run;
  return result;
}
