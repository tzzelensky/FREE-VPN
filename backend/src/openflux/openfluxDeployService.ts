import { randomBytes, randomUUID } from "node:crypto";
import { getServer } from "../db.js";
import { serverToSshConfig, shellQuote, withSsh } from "../ssh.js";
import { testHooksEnabled } from "../testHooks.js";
import {
  OPENFLUX_DEFAULT_CARRIER,
  OPENFLUX_DEFAULT_DIRECT_PORT,
  OPENFLUX_NODE_VERSION,
  OPENFLUX_PATHS,
  OPENFLUX_SCRIPT_URL,
} from "./openfluxConstants.js";
import {
  buildOpenFluxConfig,
  encodeOpenFluxLink,
  generateCupsRooms,
  generateOpenFluxQrSvg,
} from "./openfluxLink.js";
import {
  deleteOpenFluxChannel,
  getOpenFluxChannel,
  getOpenFluxChannelByName,
  listOpenFluxChannels,
  saveOpenFluxChannel,
  updateOpenFluxChannelStatus,
} from "./openfluxDb.js";
import type {
  OpenFluxCarrierType,
  OpenFluxChannelLiveStatus,
  OpenFluxChannelRow,
  OpenFluxClientLiveState,
  OpenFluxDeployRequest,
  OpenFluxMode,
} from "./openfluxTypes.js";

/**
 * Extracts Cups.online rooms base64 payload from openflux journalctl output.
 */
export function extractCupsRooms(text: string): string | null {
  const match = text.match(
    /COPY THIS TO CLIENT\s*={3,}\s*(?:[\r\n]+[^\r\n]*?(?:openflux(?:\[\d+\])?:\s*)?([A-Za-z0-9_-]{20,}))/,
  );
  if (match && match[1]) {
    const candidate = match[1].trim();
    try {
      const parsed = JSON.parse(Buffer.from(candidate, "base64url").toString("utf8"));
      if (Array.isArray(parsed) && parsed.length > 0) return candidate;
    } catch {
      return candidate;
    }
  }
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes("COPY THIS TO CLIENT")) {
      for (let j = i + 1; j < Math.min(i + 5, lines.length); j++) {
        const line = lines[j];
        if (line.includes("===")) continue;
        const cleaned = line.replace(/^.*?openflux(?:\[\d+\])?:\s*/i, "").trim();
        if (/^[A-Za-z0-9_-]{20,}$/.test(cleaned)) {
          return cleaned;
        }
      }
    }
  }
  return null;
}

function getFallbackInstallerScriptCmd(): string {
  const script = `#!/bin/sh
set -u
BIN_DIR="/opt/openflux-node/bin"
CONF_ROOT="/etc/openflux-node"
STATE_ROOT="/var/lib/openflux-node"
UNIT_FILE="/etc/systemd/system/openflux-node@.service"
NODE_USER="openflux-node"

fail() { printf '{"ok":false,"step":"%s","error":"%s"}\\n' "$1" "$2"; exit 1; }

detect_arch() {
  case "$(uname -m)" in
    x86_64|amd64) echo amd64 ;;
    aarch64|arm64) echo arm64 ;;
    *) echo "" ;;
  esac
}

case "\${1:-}" in
  probe)
    arch=$(detect_arch)
    printf '{"ok":true,"arch":"%s","systemd":true}\\n' "$arch"
    exit 0
    ;;
  remove)
    ch="\${2:-}"
    [ -n "$ch" ] || fail remove "не указан канал"
    systemctl stop "openflux-node@$ch" 2>/dev/null || true
    systemctl disable "openflux-node@$ch" 2>/dev/null || true
    rm -rf "$CONF_ROOT/$ch" "$STATE_ROOT/$ch"
    printf '{"ok":true,"channel":"%s"}\\n' "$ch"
    exit 0
    ;;
  apply)
    conf_file="\${2:-}"
    [ -f "$conf_file" ] || fail apply "нет файла конфигурации"
    CHANNEL=""; KEY=""; PORT=""; CUPS=""; URL=""; MAILRU=""; MODE="l4"
    while IFS= read -r line || [ -n "$line" ]; do
      case "$line" in
        channel=*) CHANNEL=\${line#channel=} ;;
        key=*) KEY=\${line#key=} ;;
        port=*) PORT=\${line#port=} ;;
        mode=*) MODE=\${line#mode=} ;;
        cupsonline=*) CUPS=\${line#cupsonline=} ;;
        vyandex=*|url=*) URL=\${line#*=} ;;
        mailru=*) MAILRU=\${line#mailru=} ;;
      esac
    done < "$conf_file"
    rm -f "$conf_file"
    [ -n "$CHANNEL" ] || fail apply "не указан канал"
    [ -n "$PORT" ] || fail apply "не указан порт"
    arch=$(detect_arch)
    [ -n "$arch" ] || fail apply "архитектура не поддерживается"
    if ! id "$NODE_USER" >/dev/null 2>&1; then
      useradd --system --no-create-home --shell /bin/false "$NODE_USER" 2>/dev/null || adduser -S -H -D "$NODE_USER" 2>/dev/null || true
    fi
    mkdir -p "$BIN_DIR" "$CONF_ROOT/$CHANNEL" "$STATE_ROOT/$CHANNEL"
    core="$BIN_DIR/openflux"
    if [ ! -x "$core" ]; then
      curl -fsSL --retry 3 "https://github.com/p1neappleXpress/OpenFlux/releases/download/${OPENFLUX_NODE_VERSION}/openflux-linux-$arch" -o "$core" || fail apply "не удалось скачать бинарник"
      chmod 0755 "$core"
    fi
    printf '%s\\n' "$KEY" > "$CONF_ROOT/$CHANNEL/encryption-key"
    printf '%s\\n' "$PORT" > "$CONF_ROOT/$CHANNEL/port"
    cat > "$CONF_ROOT/$CHANNEL/node.conf" <<EOF
Role = exit
Mode = $MODE
EncryptionKeyFile = $CONF_ROOT/$CHANNEL/encryption-key
CookieStore = $STATE_ROOT/$CHANNEL/cookies.json
EOF
    if [ -n "$URL" ]; then
      printf '\\n[Transport vyandex]\\nType = vyandex\\nPriority = 100\\nURL = %s\\n' "$URL" >> "$CONF_ROOT/$CHANNEL/node.conf"
    fi
    if [ -n "$MAILRU" ]; then
      printf '\\n[Transport mailru]\\nType = mailru\\nPriority = 90\\nURL = %s\\n' "$MAILRU" >> "$CONF_ROOT/$CHANNEL/node.conf"
    fi
    if [ -n "$CUPS" ]; then
      if [ "$CUPS" = "yes" ] || [ "$CUPS" = "true" ] || [ "$CUPS" = "new" ]; then
        printf '\\n[Transport cupsonline]\\nType = cupsonline\\nPriority = 70\\n' >> "$CONF_ROOT/$CHANNEL/node.conf"
      else
        printf '\\n[Transport cupsonline]\\nType = cupsonline\\nPriority = 70\\nURL = %s\\n' "$CUPS" >> "$CONF_ROOT/$CHANNEL/node.conf"
      fi
    fi
    printf '\\n[Transport direct]\\nType = direct\\nPriority = 50\\nListen = 0.0.0.0:%s\\n' "$PORT" >> "$CONF_ROOT/$CHANNEL/node.conf"
    chown -R "root:$NODE_USER" "$CONF_ROOT/$CHANNEL"
    chmod 0751 "$CONF_ROOT/$CHANNEL"
    chmod 0640 "$CONF_ROOT/$CHANNEL/encryption-key" "$CONF_ROOT/$CHANNEL/node.conf"
    if [ ! -f "$UNIT_FILE" ]; then
      cat > "$UNIT_FILE" <<EOF
[Unit]
Description=OpenFlux node channel %i
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$NODE_USER
Group=$NODE_USER
WorkingDirectory=$STATE_ROOT/%i
ExecStart=$BIN_DIR/openflux --config $CONF_ROOT/%i/node.conf
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
      chmod 0644 "$UNIT_FILE"
    fi
    systemctl daemon-reload
    systemctl enable "openflux-node@$CHANNEL" 2>/dev/null || true
    systemctl restart "openflux-node@$CHANNEL"
    printf '{"ok":true,"channel":"%s"}\\n' "$CHANNEL"
    exit 0
    ;;
  *)
    fail args "неизвестная команда"
    ;;
esac
`;
  return `mkdir -p /opt/openflux-node/bin && cat << 'EOF' > ${OPENFLUX_PATHS.INSTALL_SCRIPT}\n${script}\nEOF\nchmod +x ${OPENFLUX_PATHS.INSTALL_SCRIPT}`;
}

// serverToSshConfig импортируется из ../ssh.js (включает privateKeyEnc и authMethod)

function normalizeChannelName(raw?: string): string {
  const base = String(raw ?? "").trim().toLowerCase();
  if (base && /^[a-z0-9][a-z0-9-]{0,30}$/.test(base)) {
    return base;
  }
  // Generate safe channel slug
  return `ch-${Date.now().toString(36)}`;
}

function isTestMode(): boolean {
  return testHooksEnabled() || process.env.NODE_ENV === "test";
}

/**
 * Deploys an OpenFlux exit channel to the target server via SSH.
 */
export async function deployOpenFluxChannel(
  req: OpenFluxDeployRequest,
  onLog?: (line: string) => void,
): Promise<OpenFluxChannelRow> {
  const log = (msg: string) => {
    onLog?.(msg);
  };

  const server = getServer(req.server_id);
  if (!server) {
    throw new Error(`Сервер id=${req.server_id} не найден`);
  }

  const channelName = normalizeChannelName(req.channel_name);
  const carrierType: OpenFluxCarrierType = req.carrier_type || OPENFLUX_DEFAULT_CARRIER;
  let carrierUrl = String(req.carrier_url ?? "").trim();

  if (carrierUrl && (/[\r\n\x00-\x1f\x7f\s]/.test(carrierUrl) || carrierUrl.length > 2048)) {
    throw new Error("Некорректный формат carrier_url: недопустимы переносы строк, пробелы и управляющие символы");
  }

  if (carrierType === "cupsonline") {
    if (carrierUrl && carrierUrl !== "new" && !/^[A-Za-z0-9_.:/?&=+%#@,-]+$/.test(carrierUrl)) {
      throw new Error("Некорректный формат carrier_url для cupsonline");
    }
    if (!carrierUrl && isTestMode()) {
      log("Генерация комнат Cups.online (Centrifugo)...");
      carrierUrl = generateCupsRooms(4);
    }
  } else if (carrierType === "vyandex" || carrierType === "mailru") {
    if (!carrierUrl) {
      throw new Error(`Для транспорта ${carrierType} необходимо указать ссылку на документ`);
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(carrierUrl);
    } catch {
      throw new Error(`Для транспорта ${carrierType} указан некорректный URL`);
    }
    if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
      throw new Error(`Для транспорта ${carrierType} допускаются только http/https URL`);
    }
  }

  const mode: OpenFluxMode = req.mode === "l4" ? "l4" : "l3";
  const directPort = Number(req.direct_port) || OPENFLUX_DEFAULT_DIRECT_PORT;
  const key = randomBytes(32).toString("hex"); // 64 hex characters (AES-256)
  const isRescue = Boolean(req.is_rescue ?? true);

  log(`Инициализация деплоя OpenFlux канала "${channelName}" на сервере ${server.name} (${server.host})...`);
  log(`Режим: ${mode.toUpperCase()}, Транспорт: ${carrierType}, Прямой порт: :${directPort}`);

  // Test mode simulation
  if (isTestMode()) {
    log("[TEST MODE] Имитация SSH команд и создания службы openflux-node...");
    log("[TEST MODE] Установка ядра node-v1.3.1 завершена успешно.");
    log(`[TEST MODE] Служба openflux-node@${channelName} запущена.`);

    const shareConfig = buildOpenFluxConfig({
      name: `${server.name} OpenFlux`,
      host: server.host,
      directPort,
      carrierType,
      carrierUrl,
      secret: key,
    });
    const shareLink = encodeOpenFluxLink(shareConfig);
    const qrSvg = await generateOpenFluxQrSvg(shareLink);

    const existing = getOpenFluxChannelByName(server.id, channelName);
    const channelId = existing ? existing.id : `of-${randomUUID()}`;
    const now = new Date().toISOString();

    const row: OpenFluxChannelRow = {
      id: channelId,
      server_id: server.id,
      channel_name: channelName,
      carrier_type: carrierType,
      carrier_url: carrierUrl,
      direct_port: directPort,
      mode,
      key,
      status: "active",
      share_link: shareLink,
      qr_svg: qrSvg,
      created_at: existing ? existing.created_at : now,
      updated_at: now,
      last_error: null,
      is_rescue: isRescue,
    };

    saveOpenFluxChannel(row);
    log(`[TEST MODE] Канал "${channelName}" успешно развернут.`);
    return row;
  }

  // Live deployment over SSH
  const sshCfg = serverToSshConfig(server);

  await withSsh(
    sshCfg,
    async (conn) => {
      const execSsh = (cmd: string): Promise<{ stdout: string; stderr: string; code: number | null }> => {
        return new Promise((resolve, reject) => {
          conn.exec(cmd, (err, stream) => {
            if (err) return reject(err);
            let stdout = "";
            let stderr = "";
            stream
              .on("close", (code: number | null) => resolve({ code, stdout, stderr }))
              .on("data", (d: Buffer) => {
                stdout += d.toString();
              })
              .stderr.on("data", (d: Buffer) => {
                stderr += d.toString();
              });
          });
        });
      };

      log("SSH: Проверка архитектуры и окружения...");
      const probeRes = await execSsh("uname -m");
      const archRaw = probeRes.stdout.trim();
      log(`SSH: Архитектура хоста: ${archRaw}`);

      log("SSH: Подготовка каталогов OpenFlux (/opt/openflux-node, /etc/openflux-node)...");
      await execSsh(`mkdir -p ${OPENFLUX_PATHS.BIN_DIR} ${OPENFLUX_PATHS.CONF_ROOT} ${OPENFLUX_PATHS.STATE_ROOT}`);

      log("SSH: Проверка скрипта node-install.sh...");
      const checkScriptRes = await execSsh(`test -x ${OPENFLUX_PATHS.INSTALL_SCRIPT} && test -s ${OPENFLUX_PATHS.INSTALL_SCRIPT} && echo ok`);
      if (checkScriptRes.stdout.trim() !== "ok") {
        log("SSH: Загрузка официального установщика OpenFlux node-install.sh...");
        const dlRes = await execSsh(
          `curl -fsSL --retry 3 ${OPENFLUX_SCRIPT_URL} -o ${OPENFLUX_PATHS.INSTALL_SCRIPT} && chmod +x ${OPENFLUX_PATHS.INSTALL_SCRIPT}`
        );
        if (dlRes.code !== 0) {
          log(`SSH: Загрузка с GitHub не удалась (код ${dlRes.code}), генерация автономного установщика node-install.sh...`);
          const fallbackCmd = getFallbackInstallerScriptCmd();
          const fallbackRes = await execSsh(fallbackCmd);
          if (fallbackRes.code !== 0) {
            throw new Error(`Не удалось записать резервный установщик: ${fallbackRes.stderr || fallbackRes.stdout}`);
          }
        }
      }

      // Verify probe
      const probeTest = await execSsh(`${OPENFLUX_PATHS.INSTALL_SCRIPT} probe`);
      if (probeTest.code === 0) {
        log(`SSH Probe: ${probeTest.stdout.trim()}`);
      } else {
        log(`SSH: Предупреждение probe: ${probeTest.stderr || probeTest.stdout}`);
      }

      if (mode === "l3") {
        log("SSH (L3): Настройка net.ipv4.ip_forward=1 и iptables RST drop...");
        const l3Sysctl = "sysctl -w net.ipv4.ip_forward=1 >/dev/null 2>&1 || true";
        const l3Iptables = [
          "iptables -D OUTPUT -p tcp --tcp-flags RST RST -j DROP 2>/dev/null || true",
          "iptables -I OUTPUT 1 -p tcp --tcp-flags RST RST -j DROP",
          "if [ -f /etc/ufw/before.rules ]; then grep -q -- '-p tcp --tcp-flags RST RST -j DROP' /etc/ufw/before.rules || sed -i '/-A ufw-before-output -m conntrack/i -A ufw-before-output -p tcp --tcp-flags RST RST -j DROP' /etc/ufw/before.rules; fi",
        ].join(" && ");
        await execSsh(`${l3Sysctl} && ${l3Iptables}`);
      }

      // Cleanup existing channel instance if redeploying
      const qChannel = shellQuote(channelName);
      log(`SSH: Очистка предыдущей конфигурации канала "${channelName}" (если существует)...`);
      const cleanOldCmd = `(systemctl stop ${shellQuote(`openflux-node@${channelName}`)} 2>/dev/null || true) && (${OPENFLUX_PATHS.INSTALL_SCRIPT} remove ${qChannel} 2>/dev/null || true) && rm -rf ${shellQuote(`${OPENFLUX_PATHS.CONF_ROOT}/${channelName}`)} ${shellQuote(`${OPENFLUX_PATHS.STATE_ROOT}/${channelName}`)}`;
      await execSsh(cleanOldCmd);

      log(`SSH: Запись параметров конфигурации во временный файл (0600)...`);

      // Official node-install.sh accepts only: channel, key, port, url/vyandex,
      // mailru, cupsonline, autoupdate. Mode (l3/l4) is applied after via sed.
      let transportParam = "";
      if (carrierType === "cupsonline") {
        if (!carrierUrl || carrierUrl === "new") {
          carrierUrl = generateCupsRooms(4);
          log(`SSH: Сгенерированы комнаты Cups.online (${carrierUrl.slice(0, 24)}…).`);
        }
        transportParam = `cupsonline=${carrierUrl}`;
      } else if (carrierType === "vyandex") {
        transportParam = `vyandex=${carrierUrl}`;
      } else if (carrierType === "mailru") {
        transportParam = `mailru=${carrierUrl}`;
      }

      const confContent = [
        `channel=${channelName}`,
        `key=${key}`,
        `port=${directPort}`,
        transportParam,
        "autoupdate=no",
      ]
        .filter(Boolean)
        .join("\n") + "\n";

      const confB64 = Buffer.from(confContent, "utf8").toString("base64");
      log(`SSH: Запуск ${OPENFLUX_PATHS.INSTALL_SCRIPT} apply...`);
      const applyScript = [
        "set -euo pipefail",
        "umask 077",
        'CONF=$(mktemp /tmp/openflux_XXXXXX.conf)',
        'trap \'rm -f "$CONF"\' EXIT',
        `printf %s ${shellQuote(confB64)} | base64 -d > "$CONF"`,
        `${OPENFLUX_PATHS.INSTALL_SCRIPT} apply "$CONF"`,
      ].join("; ");
      const applyRes = await execSsh(`bash -lc ${shellQuote(applyScript)}`);
      log(`SSH: ${applyRes.stdout.trim()}`);
      if (applyRes.code !== 0) {
        throw new Error(`Ошибка node-install.sh apply: ${applyRes.stderr || applyRes.stdout}`);
      }

      if (mode === "l3") {
        log("SSH (L3): Настройка systemd capabilities (CAP_NET_RAW) и переключение в L3...");
        const confFile = `${OPENFLUX_PATHS.CONF_ROOT}/${channelName}/node.conf`;
        const dropinDir = `/etc/systemd/system/openflux-node@.service.d`;
        const l3SetupCmd = [
          `sed -i 's/^[Mm]ode\\s*=.*/Mode = l3/' ${confFile}`,
          `mkdir -p ${dropinDir}`,
          `printf '[Service]\\nAmbientCapabilities=CAP_NET_RAW CAP_NET_ADMIN\\nCapabilityBoundingSet=CAP_NET_RAW CAP_NET_ADMIN\\n' > ${dropinDir}/l3.conf`,
          `setcap cap_net_raw,cap_net_admin+ep $(readlink -f ${OPENFLUX_PATHS.BIN_DIR}/openflux 2>/dev/null || echo ${OPENFLUX_PATHS.BIN_DIR}/openflux) 2>/dev/null || setcap cap_net_raw,cap_net_admin+ep ${OPENFLUX_PATHS.BIN_DIR}/openflux* 2>/dev/null || true`,
          `systemctl daemon-reload`,
          `systemctl restart openflux-node@${channelName}`,
        ].join(" && ");
        await execSsh(l3SetupCmd);
      }

      // Cups.online: seed rooms from conf usually 404; the node creates real
      // rooms and prints "COPY THIS TO CLIENT". Capture and persist them.
      if (carrierType === "cupsonline") {
        log(`SSH: Ожидание реальных комнат Cups.online от openflux-node@${channelName}...`);
        const confFile = `${OPENFLUX_PATHS.CONF_ROOT}/${channelName}/node.conf`;
        let capturedRooms: string | null = null;
        for (let attempt = 1; attempt <= 15; attempt++) {
          await new Promise((r) => setTimeout(r, 1000));
          const journalRes = await execSsh(`journalctl -u openflux-node@${channelName} -n 60 --no-pager`);
          capturedRooms = extractCupsRooms(journalRes.stdout);
          if (capturedRooms && capturedRooms !== carrierUrl) {
            log(`SSH: Получены комнаты Cups.online: ${capturedRooms.slice(0, 24)}…`);
            break;
          }
          // If node joined 4/4 with our seed (rare), keep carrierUrl as-is.
          if (/Cups: зашли в 4 из 4/.test(journalRes.stdout) && !/создаю новые/.test(journalRes.stdout)) {
            capturedRooms = carrierUrl;
            log("SSH: Сид-комнаты Cups.online уже активны (4/4).");
            break;
          }
          capturedRooms = null;
        }
        if (!capturedRooms) {
          throw new Error("Не удалось получить комнаты Cups.online из журнала openflux-node");
        }
        if (capturedRooms !== carrierUrl) {
          carrierUrl = capturedRooms;
          const updateConfCmd = `python3 -c "
import re, sys
path, rooms = sys.argv[1], sys.argv[2]
c = open(path).read()
c2 = re.sub(r'(\\[Transport cupsonline\\][^\\[]*?URL\\s*=\\s*)\\S+', r'\\\\1' + rooms, c, count=1, flags=re.S)
open(path, 'w').write(c2)
" "${confFile}" "${carrierUrl}" && systemctl restart openflux-node@${channelName}`;
          await execSsh(updateConfCmd);
          await new Promise((r) => setTimeout(r, 2000));
        }
      }

      // Ensure direct port is allowed in iptables INPUT
      const openPortCmd = `iptables -C INPUT -p tcp --dport ${directPort} -j ACCEPT 2>/dev/null || iptables -I INPUT -p tcp --dport ${directPort} -j ACCEPT 2>/dev/null || true`;
      await execSsh(openPortCmd);

      log(`SSH: Проверка статуса службы openflux-node@${channelName}...`);
      const statusRes = await execSsh(`systemctl is-active openflux-node@${channelName}`);
      const active = statusRes.stdout.trim() === "active";
      if (!active) {
        log(`SSH: Предупреждение: статус службы ${statusRes.stdout.trim()}`);
      } else {
        log(`SSH: Служба openflux-node@${channelName} активна и работает.`);
      }
    },
    (line) => log(`SSH: ${line}`),
  );

  // Generate link and QR
  log("Генерация ссылки openflux://v1/... и QR-кода...");
  const shareConfig = buildOpenFluxConfig({
    name: `${server.name} OpenFlux`,
    host: server.host,
    directPort,
    carrierType,
    carrierUrl,
    secret: key,
  });
  const shareLink = encodeOpenFluxLink(shareConfig);
  const qrSvg = await generateOpenFluxQrSvg(shareLink);

  const existing = getOpenFluxChannelByName(server.id, channelName);
  const channelId = existing ? existing.id : `of-${randomUUID()}`;
  const now = new Date().toISOString();

  const row: OpenFluxChannelRow = {
    id: channelId,
    server_id: server.id,
    channel_name: channelName,
    carrier_type: carrierType,
    carrier_url: carrierUrl,
    direct_port: directPort,
    mode,
    key,
    status: "active",
    share_link: shareLink,
    qr_svg: qrSvg,
    created_at: existing ? existing.created_at : now,
    updated_at: now,
    last_error: null,
    is_rescue: isRescue,
  };

  saveOpenFluxChannel(row);
  log(`Деплой OpenFlux канала "${channelName}" успешно завершен!`);
  return row;
}

/**
 * Toggles channel state (active/inactive) by starting/stopping the systemd unit.
 */
export async function toggleOpenFluxChannel(id: string): Promise<OpenFluxChannelRow> {
  const channel = getOpenFluxChannel(id);
  if (!channel) {
    throw new Error(`Канал ${id} не найден`);
  }
  const server = getServer(channel.server_id);
  if (!server) {
    throw new Error(`Сервер для канала ${id} не найден`);
  }

  const nextStatus = channel.status === "active" ? "inactive" : "active";

  if (!isTestMode()) {
    const sshCfg = serverToSshConfig(server);
    await withSsh(sshCfg, async (conn) => {
      const cmd =
        nextStatus === "active"
          ? `systemctl start openflux-node@${channel.channel_name}`
          : `systemctl stop openflux-node@${channel.channel_name}`;
      return new Promise<void>((resolve, reject) => {
        conn.exec(cmd, (err, stream) => {
          if (err) return reject(err);
          stream.on("close", (code: number | null) => {
            if (code === 0) resolve();
            else reject(new Error(`Команда "${cmd}" завершилась с кодом ${code}`));
          });
        });
      });
    });
  }

  updateOpenFluxChannelStatus(id, nextStatus, null);
  const updated = getOpenFluxChannel(id);
  return updated!;
}

/**
 * Removes an OpenFlux channel from the server and local database.
 */
export async function removeOpenFluxChannel(id: string): Promise<void> {
  const channel = getOpenFluxChannel(id);
  if (!channel) return;

  const server = getServer(channel.server_id);
  if (server && !isTestMode()) {
    try {
      const sshCfg = serverToSshConfig(server);
      await withSsh(sshCfg, async (conn) => {
        const cmd = `${OPENFLUX_PATHS.INSTALL_SCRIPT} remove ${channel.channel_name} 2>/dev/null || (systemctl stop openflux-node@${channel.channel_name} ; systemctl disable openflux-node@${channel.channel_name} ; rm -rf ${OPENFLUX_PATHS.CONF_ROOT}/${channel.channel_name})`;
        return new Promise<void>((resolve) => {
          conn.exec(cmd, (_err, stream) => {
            if (stream) stream.on("close", () => resolve());
            else resolve();
          });
        });
      });
    } catch (e) {
      console.warn(`[openflux] Не удалось удалить канал ${channel.channel_name} по SSH:`, e);
    }
  }

  deleteOpenFluxChannel(id);
}

const SESSION_LINE_RE =
  /^(\d{4}-\d{2}-\d{2}T[0-9:.+-]+Z?|\w{3}\s+\d+\s+\d{2}:\d{2}:\d{2})\s+.*\[SESSION\].*?on "([^"]+)"/i;

function emptyLiveStatus(): OpenFluxChannelLiveStatus {
  return {
    unit_active: false,
    client_state: "unknown",
    client_connected: false,
    last_session_at: null,
    last_session_transport: null,
  };
}

function parseSessionStamp(raw: string): string | null {
  const iso = raw.trim();
  if (!iso) return null;
  // journalctl short-iso: 2026-11-11T10:42:20+0000
  const normalized = iso.replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  const d = new Date(normalized);
  if (!Number.isNaN(d.getTime())) return d.toISOString();
  // classic: Nov 11 10:42:20 — assume UTC wall clock from journal host
  const classic = Date.parse(`${iso} UTC`);
  if (!Number.isNaN(classic)) return new Date(classic).toISOString();
  return null;
}

/**
 * Reads live occupancy for channels on a server (systemd + [SESSION] journal).
 * One SSH round-trip for all channel names on that server.
 */
export async function enrichOpenFluxChannelsLiveStatus(
  channels: OpenFluxChannelRow[],
): Promise<OpenFluxChannelRow[]> {
  if (channels.length === 0) return channels;

  if (isTestMode()) {
    return channels.map((c) => ({
      ...c,
      live: {
        unit_active: c.status === "active",
        client_state: "free" as OpenFluxClientLiveState,
        client_connected: false,
        last_session_at: null,
        last_session_transport: null,
      },
    }));
  }

  const byServer = new Map<number, OpenFluxChannelRow[]>();
  for (const ch of channels) {
    const list = byServer.get(ch.server_id) ?? [];
    list.push(ch);
    byServer.set(ch.server_id, list);
  }

  const liveById = new Map<string, OpenFluxChannelLiveStatus>();

  for (const [serverId, serverChannels] of byServer) {
    const server = getServer(serverId);
    if (!server) {
      for (const ch of serverChannels) liveById.set(ch.id, emptyLiveStatus());
      continue;
    }

    const names = serverChannels.map((c) => c.channel_name);
    const namesQuoted = names.map((n) => `'${n.replace(/'/g, `'\\''`)}'`).join(" ");
    const probeCmd = `for ch in ${namesQuoted}; do
  active=$(systemctl is-active "openflux-node@$ch" 2>/dev/null || echo inactive)
  since=$(systemctl show -p ActiveEnterTimestamp --value "openflux-node@$ch" 2>/dev/null || true)
  if [ -n "$since" ] && [ "$since" != "n/a" ] && [ "$since" != "0" ]; then
    sess=$(journalctl -u "openflux-node@$ch" --since "$since" -o short-iso --no-pager 2>/dev/null | grep '\\[SESSION\\]' | tail -n 1 || true)
  else
    sess=$(journalctl -u "openflux-node@$ch" -n 200 -o short-iso --no-pager 2>/dev/null | grep '\\[SESSION\\]' | tail -n 1 || true)
  fi
  printf 'OFLIVE|%s|%s|%s\\n' "$ch" "$active" "$sess"
done`;

    try {
      const sshCfg = serverToSshConfig(server);
      const stdout = await withSsh(sshCfg, async (conn) => {
        return new Promise<string>((resolve, reject) => {
          conn.exec(probeCmd, (err, stream) => {
            if (err) return reject(err);
            let out = "";
            let errOut = "";
            stream
              .on("close", () => resolve(out || errOut))
              .on("data", (d: Buffer) => {
                out += d.toString();
              })
              .stderr.on("data", (d: Buffer) => {
                errOut += d.toString();
              });
          });
        });
      });

      const parsed = new Map<string, OpenFluxChannelLiveStatus>();
      for (const line of stdout.split(/\r?\n/)) {
        if (!line.startsWith("OFLIVE|")) continue;
        const parts = line.split("|");
        const name = parts[1] || "";
        const active = (parts[2] || "").trim() === "active";
        const sessRaw = parts.slice(3).join("|").trim();
        let lastAt: string | null = null;
        let transport: string | null = null;
        if (sessRaw) {
          const m = sessRaw.match(SESSION_LINE_RE);
          if (m) {
            lastAt = parseSessionStamp(m[1]);
            transport = m[2] || null;
          } else {
            // Fallback: keep whole line timestamp prefix if present
            const ts = sessRaw.match(/^(\d{4}-\d{2}-\d{2}T\S+)/);
            if (ts) lastAt = parseSessionStamp(ts[1]);
            const tr = sessRaw.match(/on "([^"]+)"/);
            if (tr) transport = tr[1];
          }
        }
        const connected = Boolean(lastAt);
        parsed.set(name, {
          unit_active: active,
          client_state: connected ? "in_use" : active ? "free" : "unknown",
          client_connected: connected,
          last_session_at: lastAt,
          last_session_transport: transport,
        });
      }

      for (const ch of serverChannels) {
        liveById.set(ch.id, parsed.get(ch.channel_name) ?? emptyLiveStatus());
      }
    } catch (e) {
      console.warn(`[openflux] live status probe failed for server ${serverId}:`, e);
      for (const ch of serverChannels) liveById.set(ch.id, emptyLiveStatus());
    }
  }

  return channels.map((c) => ({
    ...c,
    live: liveById.get(c.id) ?? emptyLiveStatus(),
  }));
}

/**
 * Checks server OpenFlux status.
 */
export async function getOpenFluxServerStatus(serverId: number): Promise<{
  installed: boolean;
  channels: OpenFluxChannelRow[];
}> {
  const channels = await enrichOpenFluxChannelsLiveStatus(listOpenFluxChannels(serverId));
  return {
    installed: channels.length > 0,
    channels,
  };
}
