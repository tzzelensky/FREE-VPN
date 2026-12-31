import type { Client } from "ssh2";
import path from "node:path";
import {
ensureRealityPublicKeyOnHintsFromConfig,
extractVlessLinkHintsFromConfig,
streamSettingsOfInbound,
type ServerLinkHints
} from "./vlessLinkHints.js";
import type { ServerSubscriptionSettings } from "./serverSubscriptionSettings.js";
import { resolveSubscriptionFlow,resolveInboundDecryption,subscriptionUsesPqClientEncryption } from "./serverSubscriptionSettings.js";
import {
buildInboundSniffing,
buildInboundStreamFromSubscription,
buildServerDnsBlock,
resolveRealityKeysForApply,
} from "./subscriptionXrayShared.js";
import { tryOpenFirewallPort, type FirewallOpenResult } from "./sshFirewall.js";
import {
buildVlessAuthPair,
parseVlessEncOutput,
type VlessAuthGenMode,
} from "./vlessAuthKeygen.js";
import {
exec,
sftpReadFile,
sftpWriteFile,
shellQuote,
withSsh,
type SshCallOptions,
type SshConfig,
type SshLog,
} from "./ssh/transport.js";

export {
  getDefaultSshKey,
  serverToSshConfig,
  isSshHostCachedUnreachable,
  markSshHostUnreachable,
  clearSshHostUnreachable,
  closeAllSshPoolConnections,
  evictSshPoolHost,
  resolveKazanSocksProxy,
  openSocks5TunnelSocket,
  withSsh,
  shellQuote,
  testSshConnection,
  sshExecOn,
  sshSftpReadOn,
  sshSftpWriteOn,
  sshReadRemoteFile,
  sshExecCommand,
  type SshConfig,
  type SshLog,
  type SshCallOptions,
  type Socks5ProxyConfig,
  type Socks5TunnelConnectParams,
  type SshSocks5FallbackOptions,
} from "./ssh/transport.js";

import {
VPNPANEL_VLESS_TAG,
buildManagedClients,
buildManagedInbound,
buildMinimalConfig,
chooseManagedPort,
clientPolicyLevel,
defaultClientFlowForInbound,
deviceLimitPolicyLevel,
ensureClientPolicyLevels,
ensureDeviceLimitPolicyLevels,
ensureXrayStatsPolicyApi,
findCandidateVlessInboundIndex,shouldForceClientFlowForInbound,
type ManagedClientInput
} from "./sshXrayConfig.js";

export {
  VPNPANEL_VLESS_TAG,
  clientPolicyLevel,
  deviceLimitPolicyLevel,
  ensureClientPolicyLevels,
  ensureDeviceLimitPolicyLevels,
  ensureXrayStatsPolicyApi,
  type ManagedClientInput,
};

export const VPNPANEL_XRAY_CONFIG_PATH =
  String(process.env.VPNPANEL_XRAY_CONFIG_PATH ?? "").trim() || "/etc/vpnpanel-xray/config.json";

export function isVpnPanelManagedConfigPath(configPath: string): boolean {
  return configPath.includes("/vpnpanel-xray/");
}

async function restartVpnPanelXrayService(conn: Client, configPath: string, log?: SshLog): Promise<void> {
  const launcher = [
    "#!/usr/bin/env bash",
    "set -euo pipefail",
    "PATH=/usr/local/bin:/usr/bin:/usr/local/sbin:/usr/sbin:/usr/local/x-ui/bin:$PATH",
    `CONFIG_PATH=${shellQuote(configPath)}`,
    "PID=$(pgrep -x xray 2>/dev/null | head -n1 || true)",
    `if [ -z "$PID" ]; then PID=$(pgrep -f 'xray-linux-amd64|/usr/local/x-ui/bin/xray|/usr/local/bin/xray|/usr/bin/xray' 2>/dev/null | head -n1 || true); fi`,
    'X=""',
    'CWD=""',
    'BIN=""',
    'if [ -n "$PID" ]; then',
    '  X=$(readlink -f "/proc/$PID/exe" 2>/dev/null || true)',
    '  CWD=$(readlink -f "/proc/$PID/cwd" 2>/dev/null || true)',
    `  BIN=$(tr '\\000' ' ' < "/proc/$PID/cmdline" 2>/dev/null | cut -d' ' -f1)`,
    '  if [ ! -x "$X" ] && [ -n "$BIN" ]; then',
    '    case "$BIN" in',
    '      /*) CAND="$BIN" ;;',
    '      *) CAND="$CWD/$BIN" ;;',
    "    esac",
    '    [ -x "$CAND" ] && X="$CAND"',
    "  fi",
    "fi",
    "for CAND in /usr/local/x-ui/bin/xray-linux-amd64 /usr/local/x-ui/bin/xray /usr/local/sbin/xray /usr/local/bin/xray /usr/sbin/xray /usr/bin/xray; do",
    '  if [ ! -x "$X" ] && [ -x "$CAND" ]; then X="$CAND"; fi',
    "done",
    `[ -x "$X" ] || X="$(command -v xray 2>/dev/null || true)"`,
    'if [ -x "$X" ]; then',
    '  exec "$X" -config "$CONFIG_PATH"',
    "fi",
    'if [ -n "$BIN" ] && [ -n "$CWD" ]; then',
    '  cd "$CWD"',
    '  exec "$BIN" -config "$CONFIG_PATH"',
    "fi",
    'echo "xray binary not found" >&2',
    "exit 20",
  ].join("\n");
  const unit = [
    "[Unit]",
    "Description=VpnPanel Managed Xray Service",
    "After=network.target",
    "",
    "[Service]",
    "Type=simple",
    "ExecStart=/etc/vpnpanel-xray/launch.sh",
    "Restart=always",
    "RestartSec=3",
    "LimitNOFILE=1048576",
    "",
    "[Install]",
    "WantedBy=multi-user.target",
  ].join("\n");
  const launcherB64 = Buffer.from(launcher, "utf8").toString("base64");
  const unitB64 = Buffer.from(unit, "utf8").toString("base64");
  const script = [
    "set -e",
    "install -d -m 0755 /etc/vpnpanel-xray",
    `printf %s ${shellQuote(launcherB64)} | base64 -d > /etc/vpnpanel-xray/launch.sh`,
    "chmod 0755 /etc/vpnpanel-xray/launch.sh",
    `printf %s ${shellQuote(unitB64)} | base64 -d > /etc/systemd/system/vpnpanel-xray.service`,
    "systemctl daemon-reload",
    "systemctl unmask vpnpanel-xray >/dev/null 2>&1 || true",
    "systemctl enable vpnpanel-xray >/dev/null 2>&1 || true",
    "systemctl restart vpnpanel-xray",
    "systemctl is-active vpnpanel-xray >/dev/null",
  ].join("; ");
  const r = await exec(conn, `bash -lc ${JSON.stringify(script)}`);
  if (r.code === 0) return;
  const text = (r.stderr || r.stdout || "").trim();
  const journal = await exec(conn, "journalctl -u vpnpanel-xray -n 8 --no-pager 2>/dev/null || true");
  const jtail = (journal.stdout || "").trim();
  if (/binary not found|exit 20/i.test(`${text}\n${jtail}`)) {
    throw new Error("На сервере не найден бинарник xray. Установите Xray (/usr/local/bin/xray) или x-ui.");
  }
  throw new Error(`vpnpanel-xray restart: ${text || jtail.slice(-400) || `exit ${r.code}`}`);
}

function remoteXrayBinaryProbeCommand(): string {
  return (
    "for p in /usr/local/bin/xray /usr/local/x-ui/bin/xray-linux-amd64 /usr/local/x-ui/bin/xray /usr/local/sbin/xray /usr/sbin/xray; do " +
    'if [ -x "$p" ]; then echo "$p"; exit 0; fi; done; ' +
    "command -v xray 2>/dev/null || true"
  );
}

async function resolveRemoteXrayBinary(conn: Client): Promise<string> {
  const r = await exec(conn, remoteXrayBinaryProbeCommand());
  const bin = (r.stdout || "").trim().split("\n").map((l) => l.trim()).find((l) => l.startsWith("/")) ?? "";
  if (!bin) {
    throw new Error("На сервере не найден бинарник xray. Установите Xray или x-ui на узле.");
  }
  return bin;
}

async function ensureVpnPanelLogDir(conn: Client, log?: SshLog): Promise<void> {
  log?.("Подготовка /var/log/vpnpanel-xray…");
  await exec(
    conn,
    "install -d -m 0755 /var/log/vpnpanel-xray && touch /var/log/vpnpanel-xray/access.log /var/log/vpnpanel-xray/error.log && chmod 644 /var/log/vpnpanel-xray/access.log /var/log/vpnpanel-xray/error.log 2>/dev/null || true",
  );
}

/** Порт занят не-xray (nginx и т.д.) — inbound не поднимется. */
async function assertHostPortAvailableForInbound(conn: Client, port: number, log?: SshLog): Promise<void> {
  const r = await exec(conn, `ss -lntp 2>/dev/null | grep -F ':${port} ' || true`);
  const line = (r.stdout || "").trim();
  if (!line) return;
  if (/xray|xray-linux-amd64/i.test(line)) return;
  log?.(`Порт ${port} занят: ${line.slice(0, 160)}`);
  throw new Error(
    `Порт ${port} уже занят на сервере (${line.slice(0, 120)}). ` +
      (port === 443 ? "На 443 обычно nginx — укажите другой порт (например 444 или 8433)." : "Выберите другой порт."),
  );
}

/** Сгенерировать пару decryption/encryption через `xray vlessenc` на целевом узле. */
export async function generateRemoteVlessAuthPair(
  conn: Client,
  mode: VlessAuthGenMode,
  log?: SshLog,
): Promise<ReturnType<typeof buildVlessAuthPair>> {
  const xray = await resolveRemoteXrayBinary(conn);
  log?.(`Генерация VLESS auth (${mode}) через ${xray} vlessenc…`);
  const r = await exec(conn, `${shellQuote(xray)} vlessenc 2>&1`);
  const out = `${r.stdout || ""}\n${r.stderr || ""}`.trim();
  if (r.code !== 0 && !out.includes('"decryption"')) {
    throw new Error(out || `xray vlessenc exit ${r.code}`);
  }
  const { decrypt_value, encrypt_value } = parseVlessEncOutput(out, mode);
  return buildVlessAuthPair(mode, decrypt_value, encrypt_value);
}

async function verifyRemoteXrayConfig(conn: Client, configPath: string, port: number, log?: SshLog): Promise<void> {
  log?.(`Проверка inbound на порту ${port}…`);
  await exec(conn, "sleep 2");
  if (isVpnPanelManagedConfigPath(configPath)) {
    const active = await exec(conn, "systemctl is-active vpnpanel-xray 2>/dev/null || true");
    if (active.stdout.trim() !== "active") {
      const journal = await exec(conn, "journalctl -u vpnpanel-xray -n 10 --no-pager 2>/dev/null || true");
      const hint = (journal.stdout || "").trim().split("\n").slice(-3).join(" ");
      throw new Error(`Сервис vpnpanel-xray не активен.${hint ? ` ${hint.slice(0, 300)}` : ""}`);
    }
  }
  const listen = await exec(conn, `ss -lntp 2>/dev/null | grep -F ':${port} ' || true`);
  if (!(listen.stdout || "").includes(String(port))) {
    throw new Error(
      `После перезапуска порт ${port} не слушается. Проверьте конфиг и journalctl -u vpnpanel-xray.`,
    );
  }
}

async function restartXray(conn: Client, configPath: string, log?: SshLog): Promise<void> {
  if (isVpnPanelManagedConfigPath(configPath)) {
    log?.("Перезапуск отдельного сервиса панели vpnpanel-xray…");
    await restartVpnPanelXrayService(conn, configPath, log);
    return;
  }
  const xrayProcPattern = "xray-linux-amd64|/usr/local/x-ui/bin/xray|/usr/local/bin/xray|/usr/bin/xray|(^|/)xray(\\s|$)";
  const hasAnyXrayProc = async (): Promise<boolean> => {
    const byName = await exec(conn, "pgrep -x xray >/dev/null 2>&1; echo $?");
    if (byName.stdout.trim() === "0") return true;
    const byPath = await exec(conn, `pgrep -f '${xrayProcPattern}' >/dev/null 2>&1; echo $?`);
    return byPath.stdout.trim() === "0";
  };
  const unitPath = await exec(
    conn,
    "systemctl show -p FragmentPath --value x-ui.service 2>/dev/null || true",
  );
  const hasXuiUnit = Boolean((unitPath.stdout || "").trim()) && !/(not-found|\/dev\/null)/i.test(unitPath.stdout);
  const xuiBin = await exec(conn, "test -x /usr/local/x-ui/x-ui && echo OK || true");
  const hasXuiBin = xuiBin.stdout.includes("OK");
  const xuiActive = await exec(
    conn,
    "systemctl is-active x-ui 2>/dev/null || systemctl is-active x-ui.service 2>/dev/null || true",
  );
  const xuiProc = await exec(conn, "pgrep -f '/usr/local/x-ui/x-ui' >/dev/null 2>&1; echo $?");
  const shouldUseXui =
    (hasXuiUnit && (xuiActive.stdout.trim() === "active" || xuiProc.stdout.trim() === "0")) ||
    (hasXuiBin && xuiProc.stdout.trim() === "0");

  if (shouldUseXui) {
    log?.("Обнаружен x-ui: пробуем HUP xray, затем reload x-ui (USR1), затем restart x-ui.");
    const hup = await exec(
      conn,
      `pkill -HUP -x xray 2>/dev/null || pkill -HUP -f '${xrayProcPattern}' 2>/dev/null || true`,
    );
    const hupErr = (hup.stderr || hup.stdout || "").trim();
    if (hupErr) log?.(`HUP xray: ${hupErr}`);
    if (await hasAnyXrayProc()) return;

    const rel = await exec(
      conn,
      "systemctl reload x-ui 2>/dev/null || systemctl reload x-ui.service 2>/dev/null || pkill -USR1 -f '/usr/local/x-ui/x-ui' 2>/dev/null || true",
    );
    const relErr = (rel.stderr || rel.stdout || "").trim();
    if (relErr) log?.(`reload x-ui: ${relErr}`);
    if (await hasAnyXrayProc()) return;

    const rst = await exec(conn, "systemctl restart x-ui 2>/dev/null || systemctl restart x-ui.service 2>/dev/null || true");
    const rstErr = (rst.stderr || rst.stdout || "").trim();
    if (rstErr) log?.(`restart x-ui: ${rstErr}`);
    if (await hasAnyXrayProc()) return;
    throw new Error("x-ui активен, но процесс xray не найден после HUP/reload/restart x-ui");
  }

  const restartCmds = ["systemctl restart xray", "systemctl restart xray.service", "service xray restart"];
  let lastError = "не удалось перезапустить xray";
  for (const c of restartCmds) {
    log?.(`Выполнение: ${c}`);
    const r = await exec(conn, c);
    if (r.code !== 0) {
      const err = (r.stderr || r.stdout || "").trim();
      if (err) lastError = `${c}: ${err}`;
      continue;
    }
    // Не вызываем несколько restart подряд: это может уронить сервис в start-limit-hit.
    const active = await exec(
      conn,
      "systemctl is-active xray 2>/dev/null || systemctl is-active xray.service 2>/dev/null || true",
    );
    if (active.stdout.trim() === "active") return;

    const hasProc = await exec(conn, "pgrep -x xray >/dev/null 2>&1; echo $?");
    if (hasProc.stdout.trim() === "0") return;

    const status = await exec(conn, "systemctl status xray --no-pager 2>/dev/null || true");
    const text = (status.stderr || status.stdout || "").trim();
    if (text) lastError = `${c}: xray не активен после restart.\n${text.slice(0, 700)}`;
  }
  throw new Error(lastError);
}

/** Inbound VLESS, которым управляет панель (список UUID клиентов). */
function parseXrayApiServer(config: Record<string, unknown>): string | null {
  const inbounds = config.inbounds;
  if (Array.isArray(inbounds)) {
    for (const raw of inbounds) {
      const ib = raw as Record<string, unknown>;
      if (String(ib.tag ?? "") !== "api") continue;
      const listenRaw = ib.listen;
      const listen =
        listenRaw === "0.0.0.0" || listenRaw === "::" ? "127.0.0.1" : String(listenRaw ?? "127.0.0.1");
      const port = Number(ib.port);
      if (!Number.isFinite(port) || port <= 0) continue;
      if (listen.includes(":") && !listen.startsWith("[")) return `[${listen}]:${port}`;
      if (listen.startsWith("[") && listen.includes("]")) return `${listen}:${port}`;
      return `${listen}:${port}`;
    }
  }
  const api = config.api as Record<string, unknown> | undefined;
  if (api && typeof api.listen === "string" && api.listen.trim()) {
    return api.listen.trim();
  }
  return null;
}

function pickInboundForApiUserOps(config: Record<string, unknown>, preferredPort: number): Record<string, unknown> | null {
  const inbounds = Array.isArray(config.inbounds) ? (config.inbounds as Record<string, unknown>[]) : [];
  const managed = inbounds.find((ib) => String(ib.tag ?? "") === VPNPANEL_VLESS_TAG);
  if (managed) return managed;
  const idx = findCandidateVlessInboundIndex(inbounds, preferredPort);
  if (idx < 0) return null;
  return inbounds[idx] ?? null;
}

function xrayBinaryDetectScript(): string {
  return [
    "PATH=/usr/local/bin:/usr/bin:/usr/local/x-ui/bin:$PATH",
    "X=$(command -v xray 2>/dev/null || true)",
    '[ -z "$X" ] && [ -x /usr/local/x-ui/bin/xray-linux-amd64 ] && X=/usr/local/x-ui/bin/xray-linux-amd64',
    '[ -z "$X" ] && [ -x /usr/local/x-ui/bin/xray ] && X=/usr/local/x-ui/bin/xray',
    '[ -z "$X" ] && [ -x /usr/local/bin/xray ] && X=/usr/local/bin/xray',
    '[ -z "$X" ] && [ -x /usr/bin/xray ] && X=/usr/bin/xray',
    '[ -n "$X" ] || { echo "xray binary not found for api user ops" >&2; exit 127; }',
  ].join("; ");
}

export async function alterInboundUsersViaApi(
  cfg: SshConfig,
  opts: {
    configPath: string;
    preferredVlessPort: number;
    addUuids?: string[];
    addClients?: ManagedClientInput[];
    removeUuids?: string[];
  },
  log?: SshLog,
): Promise<{ ok: boolean; detail: string }> {
  try {
    const detail = await withSsh(
      cfg,
      async (conn) => {
        const raw = await sftpReadFile(conn, opts.configPath);
        const config = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
        const apiServer = parseXrayApiServer(config);
        if (!apiServer) throw new Error("xray api.listen не найден");
        const apiServices = Array.isArray((config.api as Record<string, unknown> | undefined)?.services)
          ? ((config.api as Record<string, unknown>).services as unknown[]).map((s) => String(s))
          : [];
        if (!apiServices.includes("HandlerService")) {
          throw new Error("xray api.services не содержит HandlerService");
        }
        const inbound = pickInboundForApiUserOps(config, opts.preferredVlessPort);
        if (!inbound) throw new Error("не найден VLESS inbound для API user ops");
        const tag = String(inbound.tag ?? "").trim();
        if (!tag) throw new Error("VLESS inbound без tag, API user ops невозможен");
        const sec = String(streamSettingsOfInbound(inbound).security ?? "").toLowerCase();
        const defaultFlow = sec === "reality" ? "xtls-rprx-vision" : "";
        const addById = new Map<string, ManagedClientInput>();
        for (const id of opts.addUuids ?? []) {
          const norm = String(id ?? "").trim();
          if (!norm) continue;
          addById.set(norm.toLowerCase(), { id: norm });
        }
        for (const c of opts.addClients ?? []) {
          const norm = String(c.id ?? "").trim();
          if (!norm) continue;
          addById.set(norm.toLowerCase(), {
            id: norm,
            deviceLimit: c.deviceLimit,
          });
        }
        const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        const addClients = [...addById.values()];
        const removeUuids = [...new Set((opts.removeUuids ?? []).map((x) => String(x).trim()).filter(Boolean))];
        for (const id of removeUuids) {
          if (!UUID_RE.test(id)) {
            throw new Error(`некорректный UUID для удаления: ${id.slice(0, 64)}`);
          }
        }
        if (addClients.length === 0 && removeUuids.length === 0) return "no-op";

        const policyLevels = ((config.policy as Record<string, unknown> | undefined)?.levels ?? {}) as Record<string, unknown>;
        for (const entry of addClients) {
          const lvNum = clientPolicyLevel(entry);
          if (lvNum > 0) {
            const lvObj = policyLevels[String(lvNum)] as Record<string, unknown> | undefined;
            const wantMaxIps = Math.floor(Number(entry.deviceLimit));
            if (!lvObj || Number(lvObj.maxIPs) !== wantMaxIps) {
              throw new Error(`policy.levels[${lvNum}] отсутствует или не совпадает maxIPs=${wantMaxIps}`);
            }
          }
        }

        const prevSettings = (inbound.settings as Record<string, unknown> | undefined) ?? {};
        const prevClients = Array.isArray(prevSettings.clients)
          ? (prevClientsList(prevSettings.clients))
          : [];
        const existingEmailById = new Map<string, string>();
        for (const c of prevClients) {
          const cid = String(c?.id ?? "").trim().toLowerCase();
          const cemail = String(c?.email ?? "").trim();
          if (cid && cemail) existingEmailById.set(cid, cemail);
        }

        if (removeUuids.length > 0) {
          const rmuCmds = removeUuids.map((id) => {
            const email = existingEmailById.get(id.toLowerCase()) || id;
            return `"$X" api rmu --server="$API" -tag="$TAG" ${shellQuote(email)}`;
          });
          const cmd = [
            xrayBinaryDetectScript(),
            `API=${shellQuote(apiServer)}`,
            `TAG=${shellQuote(tag)}`,
            rmuCmds.join(" && "),
          ].join("; ");
          const r = await exec(conn, `bash -lc ${shellQuote(cmd)}`);
          if (r.code !== 0) {
            const txt = (r.stderr || r.stdout || "").trim();
            throw new Error(`xray api rmu failed: ${txt || `exit ${r.code}`}`);
          }
        }

        const addedClientObjects = addClients.map((entry) => {
          const level = clientPolicyLevel(entry);
          return {
            id: String(entry.id),
            email: String(entry.id),
            level,
            ...(defaultFlow ? { flow: defaultFlow } : {}),
          };
        });

        if (addedClientObjects.length > 0) {
          const payload = {
            inbounds: [
              {
                tag,
                protocol: "vless",
                settings: {
                  clients: addedClientObjects,
                  decryption: "none",
                },
              },
            ],
          };
          const aduB64 = Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
          const cmd = [
            "umask 077",
            xrayBinaryDetectScript(),
            `API=${shellQuote(apiServer)}`,
            'TMP=$(mktemp /tmp/vpnpanel-adu-XXXXXX.json)',
            'trap \'rm -f "$TMP"\' EXIT',
            `printf %s ${shellQuote(aduB64)} | base64 -d > "$TMP"`,
            '"$X" api adu --server="$API" "$TMP"',
          ].join("; ");
          const r = await exec(conn, `bash -lc ${shellQuote(cmd)}`);
          if (r.code !== 0) {
            const txt = (r.stderr || r.stdout || "").trim();
            throw new Error(`xray api adu failed: ${txt || `exit ${r.code}`}`);
          }
        }

        const replaceIds = new Set<string>([
          ...removeUuids.map((id) => id.toLowerCase()),
          ...addedClientObjects.map((c) => c.id.toLowerCase()),
        ]);
        const nextClients = [
          ...prevClients.filter((c) => !replaceIds.has(String(c?.id ?? "").trim().toLowerCase())),
          ...addedClientObjects,
        ];
        prevSettings.clients = nextClients;
        inbound.settings = prevSettings;

        // Обновляем backup-inbound для x-ui, если он есть и отличается от основного.
        if (tag === VPNPANEL_VLESS_TAG && Array.isArray(config.inbounds)) {
          const inbounds = config.inbounds as Record<string, unknown>[];
          const candIdx = findCandidateVlessInboundIndex(inbounds, opts.preferredVlessPort);
          if (candIdx >= 0 && inbounds[candIdx] !== inbound) {
            const cand = inbounds[candIdx]!;
            const candSettings = (cand.settings as Record<string, unknown> | undefined) ?? {};
            const candPrev = Array.isArray(candSettings.clients) ? prevClientsList(candSettings.clients) : [];
            const candFlow = defaultClientFlowForInbound(cand, candPrev);
            const candAdded = addClients.map((entry) => ({
              id: String(entry.id),
              email: String(entry.id),
              level: clientPolicyLevel(entry),
              ...(candFlow ? { flow: candFlow } : {}),
            }));
            candSettings.clients = [
              ...candPrev.filter((c) => !replaceIds.has(String(c?.id ?? "").trim().toLowerCase())),
              ...candAdded,
            ];
            cand.settings = candSettings;
          }
        }

        const updatedJson = JSON.stringify(config, null, 2);
        await sftpWriteFile(conn, opts.configPath, Buffer.from(updatedJson, "utf8"));

        log?.(`Xray API user ops OK on inbound tag=${tag}: +${addClients.length}, -${removeUuids.length}`);
        return `ok +${addClients.length} -${removeUuids.length}`;
      },
      log,
    );
    return { ok: true, detail };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
}

function prevClientsList(raw: unknown[]): Array<Record<string, unknown>> {
  return raw.filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === "object");
}

const XRAY_CONFIG_PATHS = [
  "/usr/local/x-ui/bin/config.json",
  "/etc/x-ui/xray/config.json",
  "/usr/local/etc/xray/config.json",
  "/etc/xray/config.json",
];

function parseXrayConfigPathFromCmdline(cmdline: string): string | null {
  const m = cmdline.match(/(?:^|\s)-(?:config|c)\s+(\S+)/);
  if (!m?.[1]) return null;
  return m[1].trim().replace(/^['"]|['"]$/g, "");
}

export async function detectXrayConfigPath(cfg: SshConfig, log?: SshLog): Promise<string | null> {
  return withSsh(
    cfg,
    async (conn) => {
      const pidOut = await exec(
        conn,
        "sh -lc 'pgrep -f \"xray-linux-amd|/usr/local/bin/xray|/usr/bin/xray\" | head -n1 || true'",
      );
      const pid = pidOut.stdout.trim();
      if (/^\d+$/.test(pid)) {
        const cmdline = await exec(
          conn,
          `sh -lc 'if [ -r "/proc/${pid}/cmdline" ]; then tr "\\000" " " < "/proc/${pid}/cmdline"; fi'`,
        );
        const cwdOut = await exec(
          conn,
          `sh -lc 'if [ -L "/proc/${pid}/cwd" ]; then readlink -f "/proc/${pid}/cwd"; fi'`,
        );
        const cwd = cwdOut.stdout.trim();
        const runningCfgRaw = parseXrayConfigPathFromCmdline(cmdline.stdout);
        if (runningCfgRaw) {
          const runningCfg = path.posix.isAbsolute(runningCfgRaw)
            ? runningCfgRaw
            : cwd
              ? path.posix.join(cwd, runningCfgRaw)
              : runningCfgRaw;
          log?.(`Проверка config из процесса xray: ${runningCfg}…`);
          const r = await exec(conn, `test -f ${shellQuote(runningCfg)} && echo OK || true`);
          if (r.stdout.includes("OK")) return runningCfg;
        }
      }

      for (const p of XRAY_CONFIG_PATHS) {
        log?.(`Проверка наличия ${p}…`);
        const r = await exec(conn, `test -f ${shellQuote(p)} && echo OK || true`);
        if (r.stdout.includes("OK")) return p;
      }
      return null;
    },
    log,
  );
}

/**
 * Первоначальная схема: inbound с тегом «vpnpanel-vless» — только clients и порт из панели;
 * иначе полная замена минимальным VLESS (TCP, без TLS) на порту узла из панели.
 * Укажите в панели тот же порт, что слушает этот inbound.
 */
export async function deployOrSyncVless(
  cfg: SshConfig,
  opts: {
    clientUuids?: string[];
    clientEntries?: ManagedClientInput[];
    vlessPort: number;
    configPath: string;
    /** Настройки подписки — для PQ/decryption при sync UUID. */
    subscriptionSettings?: ServerSubscriptionSettings | null;
    /** Пропустить проверку/открытие порта в firewall (для рутинного синка клиентов). */
    skipFirewall?: boolean;
  },
  log?: SshLog,
): Promise<{ ok: boolean; detail: string; backup?: string; hints?: ServerLinkHints }> {
  const backup = `${opts.configPath}.bak.${Date.now()}`;
  const byId = new Map<string, ManagedClientInput>();
  for (const c of opts.clientEntries ?? []) {
    const id = String(c.id ?? "").trim();
    if (!id) continue;
    byId.set(id.toLowerCase(), {
      id,
      ...(Number.isFinite(Number(c.deviceLimit)) && Number(c.deviceLimit) > 0
        ? { deviceLimit: Math.floor(Number(c.deviceLimit)) }
        : {}),
    });
  }
  for (const rawId of opts.clientUuids ?? []) {
    const id = String(rawId ?? "").trim();
    if (!id) continue;
    if (!byId.has(id.toLowerCase())) byId.set(id.toLowerCase(), { id });
  }
  const clientEntries = [...byId.values()];
  const clientUuids = clientEntries.map((x) => x.id);
  const xuiConfigMode = /\/x-ui\//.test(opts.configPath);
  let hints: ServerLinkHints | undefined;

  try {
    const detail = await withSsh(
      cfg,
      async (conn) => {
        log?.(`Резервная копия (если файл был): ${backup}`);
        await exec(
          conn,
          `test -f ${shellQuote(opts.configPath)} && cp ${shellQuote(opts.configPath)} ${shellQuote(backup)} || true`,
        );

        await exec(conn, `mkdir -p $(dirname ${shellQuote(opts.configPath)})`);

        let config: Record<string, unknown>;
        try {
          log?.(`Чтение текущего конфига: ${opts.configPath}`);
          const raw = await sftpReadFile(conn, opts.configPath);
          const parsed = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
          const inbounds = parsed.inbounds;
          if (Array.isArray(inbounds)) {
            const idx = inbounds.findIndex((ib) => (ib as { tag?: string }).tag === VPNPANEL_VLESS_TAG);
            if (xuiConfigMode) {
              const rows = inbounds as Record<string, unknown>[];
              // На x-ui не держим отдельный vpnpanel inbound: x-ui может удалять его при reload.
              // Синхронизируем UUID прямо в рабочий VLESS inbound.
              if (idx >= 0) {
                rows.splice(idx, 1);
                log?.("x-ui режим: удалён vpnpanel-vless, используем только существующий inbound x-ui.");
              }
              const candIdx = findCandidateVlessInboundIndex(rows, opts.vlessPort);
              if (candIdx >= 0) {
                const cand = { ...(rows[candIdx] as Record<string, unknown>) };
                const candSettings = (cand.settings as Record<string, unknown>) ?? {};
                const candPrev = (candSettings.clients as Array<Record<string, unknown>>) ?? [];
                const defaultFlow = defaultClientFlowForInbound(cand, candPrev);
                const forceFlow = shouldForceClientFlowForInbound(cand);
                candSettings.clients = buildManagedClients(candPrev, clientEntries, defaultFlow, forceFlow);
                candSettings.decryption = "none";
                cand.settings = candSettings;
                rows[candIdx] = cand;
                parsed.inbounds = rows;
                config = parsed;
                log?.(`x-ui режим: клиенты синхронизированы в inbound порт ${Number(cand.port) || 0}.`);
              } else {
                config = buildMinimalConfig(clientEntries, opts.vlessPort);
                log?.("VLESS inbound не найден — записан минимальный конфиг.");
              }
            } else if (idx >= 0) {
              const ib = { ...(inbounds[idx] as Record<string, unknown>) };
              const prevSettings = (ib.settings as Record<string, unknown>) ?? {};
              const prevList = (prevSettings.clients as Array<Record<string, unknown>>) ?? [];
              const sub = opts.subscriptionSettings ?? null;
              if (sub) {
                const pq = subscriptionUsesPqClientEncryption(sub);
                const clientFlow = resolveSubscriptionFlow(sub);
                const forceFlow = sub.security === "reality" && Boolean(clientFlow) && !pq;
                prevSettings.decryption = resolveInboundDecryption(sub);
                let clients = buildManagedClients(prevList, clientEntries, clientFlow, forceFlow);
                if (pq) {
                  clients = clients.map((c) => {
                    const copy = { ...c };
                    delete copy.flow;
                    return copy;
                  });
                }
                prevSettings.clients = clients;
                ib.settings = prevSettings;
                log?.(
                  `Обновлён inbound «${VPNPANEL_VLESS_TAG}» (${clientUuids.length} UUID, decryption=${String(prevSettings.decryption).slice(0, 32)}…).`,
                );
              } else {
                const defaultFlow = defaultClientFlowForInbound(ib, prevList);
                const forceFlow = shouldForceClientFlowForInbound(ib);
                prevSettings.clients = buildManagedClients(prevList, clientEntries, defaultFlow, forceFlow);
                ib.settings = prevSettings;
                log?.(`Обновлён inbound «${VPNPANEL_VLESS_TAG}» (${clientUuids.length} UUID), decryption сохранён.`);
              }
              inbounds[idx] = ib;
              // Backup для x-ui: поддерживаем клиентов и в "рабочем" inbound,
              // чтобы подписка не падала, если x-ui потом удалит vpnpanel-vless.
              const rowsAll = inbounds as Record<string, unknown>[];
              const candIdx = findCandidateVlessInboundIndex(rowsAll, opts.vlessPort);
              if (candIdx >= 0 && candIdx !== idx) {
                const cand = { ...(rowsAll[candIdx] as Record<string, unknown>) };
                const candSettings = (cand.settings as Record<string, unknown>) ?? {};
                const candPrev = (candSettings.clients as Array<Record<string, unknown>>) ?? [];
                const defaultFlow = defaultClientFlowForInbound(cand, candPrev);
                const forceFlow = shouldForceClientFlowForInbound(cand);
                candSettings.clients = buildManagedClients(candPrev, clientEntries, defaultFlow, forceFlow);
                candSettings.decryption = "none";
                cand.settings = candSettings;
                rowsAll[candIdx] = cand;
                log?.(`Backup sync клиентов выполнен в inbound порт ${Number(cand.port) || 0}.`);
              }
              parsed.inbounds = inbounds;
              config = parsed;
              log?.(`Обновлён только inbound «${VPNPANEL_VLESS_TAG}» (${clientUuids.length} UUID).`);
            } else {
              const rows = inbounds as Record<string, unknown>[];
              const candIdx = findCandidateVlessInboundIndex(rows, opts.vlessPort);
              if (candIdx >= 0) {
                const cand = { ...(rows[candIdx] as Record<string, unknown>) };
                const candSettings = (cand.settings as Record<string, unknown>) ?? {};
                const candPrev = (candSettings.clients as Array<Record<string, unknown>>) ?? [];
                const defaultFlow = defaultClientFlowForInbound(cand, candPrev);
                const forceFlow = shouldForceClientFlowForInbound(cand);
                candSettings.clients = buildManagedClients(candPrev, clientEntries, defaultFlow, forceFlow);
                candSettings.decryption = "none";
                cand.settings = candSettings;
                rows[candIdx] = cand;
                log?.(`Клиенты синхронизированы в существующий inbound порт ${Number(cand.port) || 0}.`);
              }
              const managedPort = chooseManagedPort(rows, opts.vlessPort, { strict: true });
              if (managedPort !== opts.vlessPort) {
                log?.(`Порт ${opts.vlessPort} занят другим VLESS inbound, managed inbound создан на ${managedPort}.`);
              }
              rows.push(buildManagedInbound(clientEntries, managedPort));
              parsed.inbounds = rows;
              config = parsed;
              log?.(`Создан отдельный inbound «${VPNPANEL_VLESS_TAG}» (${clientUuids.length} UUID).`);
            }
          } else {
            config = buildMinimalConfig(clientEntries, opts.vlessPort);
            log?.("Некорректные inbounds — записан минимальный конфиг.");
          }
        } catch {
          config = buildMinimalConfig(clientEntries, opts.vlessPort);
          log?.("Файл отсутствует или не JSON — записан минимальный конфиг.");
        }
        ensureClientPolicyLevels(config, clientEntries);
        ensureXrayStatsPolicyApi(config);

        hints = extractVlessLinkHintsFromConfig(config, opts.vlessPort);
        ensureRealityPublicKeyOnHintsFromConfig(config, hints, opts.vlessPort);

        const json = JSON.stringify(config, null, 2);
        log?.(`Запись ${opts.configPath} (${json.length} байт)…`);
        await sftpWriteFile(conn, opts.configPath, Buffer.from(json, "utf8"));

        log?.("Перезапуск Xray…");
        try {
          await restartXray(conn, opts.configPath, log);
        } catch (restartErr) {
          log?.("Ошибка перезапуска Xray — откат конфига из резервной копии…");
          await exec(
            conn,
            `test -f ${shellQuote(backup)} && cp -a ${shellQuote(backup)} ${shellQuote(opts.configPath)} || true`,
          ).catch(() => undefined);
          await restartXray(conn, opts.configPath, log).catch(() => undefined);
          throw restartErr;
        }

        return "Конфиг обновлён.";
      },
      log,
    );
    const deployPort = Number(hints?.sub_port) > 0 ? Number(hints!.sub_port) : opts.vlessPort;
    let fwDetail = "";
    if (!opts.skipFirewall) {
      try {
        const fw = await tryOpenFirewallPort(cfg, deployPort);
        fwDetail = fw.opened ? ` Firewall: ${deployPort}/tcp открыт (${fw.kind}).` : ` Firewall: ${fw.detail}`;
      } catch (e) {
        fwDetail = ` Firewall: ${e instanceof Error ? e.message : String(e)}`;
      }
    }
    return { ok: true, detail: detail + fwDetail, backup, hints };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, detail: msg };
  }
}

export type ApplySubscriptionResult = {
  ok: boolean;
  detail: string;
  appliedPort?: number;
  publicKey?: string;
  privateKey?: string;
  /** Что записано на сервер (inbound, dns, sniffing, clients…). */
  pushed?: string[];
  firewall?: FirewallOpenResult;
};

/** Записать настройки подписки в inbound Xray на сервере (порт, REALITY, flow, fingerprint и т.д.). */
export async function applySubscriptionSettingsToServer(
  cfg: SshConfig,
  opts: {
    configPath: string;
    settings: ServerSubscriptionSettings;
    clientEntries: ManagedClientInput[];
  },
  log?: SshLog,
): Promise<ApplySubscriptionResult> {
  try {
    const applied = await withSsh(
      cfg,
      async (conn) => {
        log?.(`Применение настроек подписки → ${opts.configPath}`);
        const backup = `${opts.configPath}.bak.${Date.now()}`;
        await exec(
          conn,
          `test -f ${shellQuote(opts.configPath)} && cp ${shellQuote(opts.configPath)} ${shellQuote(backup)} || true`,
        );

        let parsed: Record<string, unknown>;
        try {
          const raw = await sftpReadFile(conn, opts.configPath);
          parsed = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
        } catch {
          throw new Error("Не удалось прочитать конфиг Xray на сервере");
        }

        if (!Array.isArray(parsed.inbounds)) parsed.inbounds = [];
        const inbounds = parsed.inbounds as Record<string, unknown>[];

        let idx = inbounds.findIndex((ib) => String(ib.tag ?? "") === VPNPANEL_VLESS_TAG);
        let ib: Record<string, unknown>;
        if (idx < 0) {
          const candIdx = findCandidateVlessInboundIndex(inbounds, opts.settings.vless_port);
          if (candIdx >= 0) {
            idx = candIdx;
            ib = { ...(inbounds[idx] as Record<string, unknown>) };
            if (!String(ib.tag ?? "").trim()) ib.tag = VPNPANEL_VLESS_TAG;
          } else {
            ib = buildManagedInbound(opts.clientEntries, opts.settings.vless_port);
            inbounds.push(ib);
            idx = inbounds.length - 1;
          }
        } else {
          ib = { ...(inbounds[idx] as Record<string, unknown>) };
        }

        const managedPort = chooseManagedPort(inbounds, opts.settings.vless_port, { strict: true });
        await assertHostPortAvailableForInbound(conn, managedPort, log);
        ib.port = managedPort;
        ib.protocol = "vless";
        ib.listen = ib.listen ?? "0.0.0.0";
        ib.tag = VPNPANEL_VLESS_TAG;

        const sec = opts.settings.security;
        const keys = sec === "reality" ? resolveRealityKeysForApply(opts.settings, ib) : { privateKey: "", publicKey: "" };
        ib.streamSettings = buildInboundStreamFromSubscription(opts.settings, keys);

        const sniffing = buildInboundSniffing(opts.settings);
        if (sniffing) ib.sniffing = sniffing;
        else delete ib.sniffing;

        const prevSettings = (ib.settings as Record<string, unknown>) ?? {};
        const prevList = (prevSettings.clients as Array<Record<string, unknown>>) ?? [];
        const pq = subscriptionUsesPqClientEncryption(opts.settings);
        const clientFlow = resolveSubscriptionFlow(opts.settings);
        const forceFlow = sec === "reality" && Boolean(clientFlow) && !pq;
        prevSettings.decryption = resolveInboundDecryption(opts.settings);
        let clients = buildManagedClients(prevList, opts.clientEntries, clientFlow, forceFlow);
        if (pq) {
          clients = clients.map((c) => {
            const copy = { ...c };
            delete copy.flow;
            return copy;
          });
        }
        prevSettings.clients = clients;
        ib.settings = prevSettings;

        inbounds[idx] = ib;
        parsed.inbounds = inbounds;

        parsed.dns = buildServerDnsBlock(opts.settings);

        ensureClientPolicyLevels(parsed, opts.clientEntries);
        ensureXrayStatsPolicyApi(parsed);

        const decLabel = resolveInboundDecryption(opts.settings);
        const pushed = [
          "inbound: port, network, security, REALITY/TLS",
          pq ? "clients: UUID без flow (PQ)" : "clients: UUID + flow",
          `decryption: ${decLabel === "none" ? "none" : "mlkem…"}`,
          "dns: servers + queryStrategy",
          sniffing ? "sniffing: inbound" : "sniffing: off",
        ];

        const json = JSON.stringify(parsed, null, 2);
        log?.(`Запись ${opts.configPath} (${json.length} байт)…`);
        await sftpWriteFile(conn, opts.configPath, Buffer.from(json, "utf8"));
        await ensureVpnPanelLogDir(conn, log);
        log?.("Перезапуск Xray…");
        await restartXray(conn, opts.configPath, log);
        await verifyRemoteXrayConfig(conn, opts.configPath, managedPort, log);

        return { port: managedPort, keys, pushed };
      },
      log,
    );

    let firewall: FirewallOpenResult | undefined;
    try {
      firewall = await tryOpenFirewallPort(cfg, applied.port);
      log?.(`Firewall ${applied.port}/tcp: ${firewall.detail}`);
    } catch (e) {
      firewall = {
        kind: "unknown",
        opened: false,
        already_open: false,
        detail: e instanceof Error ? e.message : String(e),
        manual_command: `ufw allow ${applied.port}/tcp`,
        cloud_security_group_hint: `Откройте TCP ${applied.port} в security group хостинга, если UFW не используется.`,
      };
    }

    const fwNote = firewall.opened
      ? ` Firewall: порт ${applied.port}/tcp открыт (${firewall.kind}).`
      : ` Firewall: ${firewall.detail}`;

    return {
      ok: true,
      detail: `Настройки применены на сервере (${(applied.pushed ?? []).join("; ")}), Xray перезапущен.${fwNote}`,
      appliedPort: applied.port,
      publicKey: applied.keys.publicKey,
      privateKey: applied.keys.privateKey,
      pushed: [
        ...(applied.pushed ?? []),
        firewall.opened ? `firewall: ${applied.port}/tcp open` : `firewall: ${firewall.detail.slice(0, 80)}`,
      ],
      firewall,
    };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
}

/** Синхронизировать список UUID клиентов на сервере с БД (все пользователи + UUID узла). */
export async function syncServerClientUuids(
  cfg: SshConfig,
  opts: {
    configPath: string;
    vlessPort: number;
    clientUuids?: string[];
    clientEntries?: ManagedClientInput[];
    subscriptionSettings?: ServerSubscriptionSettings | null;
    skipFirewall?: boolean;
  },
  log?: SshLog,
): Promise<{ ok: boolean; detail: string; hints?: ServerLinkHints }> {
  return deployOrSyncVless(
    cfg,
    {
      clientUuids: opts.clientUuids ?? [],
      clientEntries: opts.clientEntries ?? [],
      vlessPort: opts.vlessPort,
      configPath: opts.configPath,
      subscriptionSettings: opts.subscriptionSettings ?? null,
      skipFirewall: opts.skipFirewall,
    },
    log,
  );
}

export async function removeClientUuidFromVpnPanel(
  cfg: SshConfig,
  opts: {
    configPath: string;
    vlessPort: number;
    removeUuid: string;
    fallbackServerUuid: string | null;
  },
  log?: SshLog,
): Promise<{ ok: boolean; detail: string }> {
  try {
    const detail = await withSsh(
      cfg,
      async (conn) => {
        log?.(`Чтение ${opts.configPath}…`);
        const raw = await sftpReadFile(conn, opts.configPath);
        let parsed: Record<string, unknown>;
        try {
          parsed = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
        } catch {
          throw new Error("Не удалось разобрать JSON конфига");
        }
        const inbounds = parsed.inbounds;
        if (!Array.isArray(inbounds)) throw new Error("Нет inbounds");
        const idx = inbounds.findIndex((ib: { tag?: string }) => (ib as { tag?: string }).tag === VPNPANEL_VLESS_TAG);
        if (idx < 0) throw new Error(`Не найден inbound с тегом ${VPNPANEL_VLESS_TAG}`);
        const ib = inbounds[idx] as Record<string, unknown>;
        const settings = (ib.settings as Record<string, unknown>) ?? {};
        let clients = (settings.clients as Array<Record<string, unknown>>) ?? [];
        clients = clients.filter((c) => String(c.id) !== opts.removeUuid);
        if (clients.length === 0 && opts.fallbackServerUuid) {
          const fid = opts.fallbackServerUuid;
          clients = [{ id: fid, email: fid, level: 0 }];
          log?.("Клиентов не осталось — восстановлен только UUID узла.");
        } else {
          clients = clients.map((c) => {
            const id = String(c.id ?? "");
            return {
              ...c,
              id,
              email: String(c.email ?? id).trim() || id,
              level: Number(c.level ?? 0) || 0,
            };
          });
        }
        settings.clients = clients;
        ib.settings = settings;
        inbounds[idx] = ib;
        parsed.inbounds = inbounds;
        ensureXrayStatsPolicyApi(parsed);
        log?.(`Запись ${opts.configPath}…`);
        await sftpWriteFile(conn, opts.configPath, Buffer.from(JSON.stringify(parsed, null, 2), "utf8"));
        await restartXray(conn, opts.configPath, log);
        return "Клиент удалён из inbound.";
      },
      log,
    );
    return { ok: true, detail };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
}

export async function installXrayIfMissing(
  cfg: SshConfig,
  log?: SshLog,
  options?: SshCallOptions,
): Promise<{ ok: boolean; detail: string }> {
  try {
    const detail = await withSsh(
      cfg,
      async (conn) => {
        log?.("Проверка: command -v xray");
        const which = await exec(conn, "command -v xray || true");
        if (which.stdout.trim()) {
          log?.("Xray уже в PATH.");
          return "Xray уже установлен на сервере.";
        }
        log?.("Запуск официального install-release.sh (может занять несколько минут)…");
        // Фиксируем URL через env (по умолчанию — официальный скрипт XTLS/Xray-install) с опциональной проверкой SHA-256.
        const installUrl =
          (process.env.XRAY_INSTALL_SCRIPT_URL ?? "").trim() ||
          "https://github.com/XTLS/Xray-install/raw/main/install-release.sh";
        const expectedSha = (process.env.XRAY_INSTALL_SCRIPT_SHA256 ?? "").trim().toLowerCase();
        const shaCheck =
          /^[0-9a-f]{64}$/.test(expectedSha)
            ? `GOT=$(sha256sum "$S" | awk '{print $1}'); [ "$GOT" = ${shellQuote(expectedSha)} ] || { echo "install-release.sh SHA256 mismatch: $GOT" >&2; exit 2; }; `
            : "";
        const installScript =
          `umask 077; S=$(mktemp /tmp/xray-install-XXXXXX.sh); trap 'rm -f "$S"' EXIT; ` +
          `curl -fsSL --proto '=https' --tlsv1.2 ${shellQuote(installUrl)} -o "$S"; ` +
          shaCheck +
          `bash "$S" install`;
        const r = await exec(conn, `bash -lc ${shellQuote(installScript)}`);
        if (r.stdout) log?.(`stdout (фрагмент): ${r.stdout.slice(-800)}`);
        if (r.stderr) log?.(`stderr (фрагмент): ${r.stderr.slice(-800)}`);
        if (r.code !== 0) {
          throw new Error(r.stderr.slice(0, 500) || r.stdout.slice(0, 500) || `exit ${r.code}`);
        }
        return "Xray установлен. При необходимости перезапустите сервис вручную.";
      },
      log,
      options,
    );
    return { ok: true, detail };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, detail: msg };
  }
}

/** Прочитать конфиг, изменить и перезапустить Xray (для loglevel и др.). */
export async function mutateXrayConfigAndRestart(
  cfg: SshConfig,
  configPath: string,
  mutate: (config: Record<string, unknown>) => void,
  log?: SshLog,
): Promise<void> {
  return withSsh(
    cfg,
    async (conn) => {
      const raw = await sftpReadFile(conn, configPath);
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
      } catch {
        throw new Error("invalid_xray_config_json");
      }
      mutate(parsed);
      const json = JSON.stringify(parsed, null, 2);
      await sftpWriteFile(conn, configPath, Buffer.from(json, "utf8"));
      try {
        await restartXray(conn, configPath, log);
      } catch (restartErr) {
        log?.("Ошибка перезапуска Xray — откат конфига…");
        await sftpWriteFile(conn, configPath, raw).catch(() => undefined);
        await restartXray(conn, configPath, log).catch(() => undefined);
        throw restartErr;
      }
    },
    log,
  );
}
