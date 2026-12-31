import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { Client } from "ssh2";
import {
  canRequestRuVpn,
  getRuVpnUsageToday,
  recordRuVpnGeneration,
} from "./ruVpnStore.js";
import { inlineCopyBtn } from "./telegram/inlineButtonStyles.js";
import { escHtml, escUrlForCode } from "./telegram/format.js";
import { sha256HexHostKey, verifySshHostKeySha256 } from "./sshHostKey.js";
import { publicBrandName } from "./publicBrand.js";

const execFileAsync = promisify(execFile);

export type RuVpnConfig = {
  serverIp: string;
  serverPort: number;
  realityPbk: string;
  realitySni: string;
  realitySid: string;
  sshUser: string;
  sshPass: string;
  sshPort: number;
  sshHostKeySha256: string;
  sshKnownHosts: string;
};

function envTrim(name: string): string {
  return String(process.env[name] ?? "").trim();
}

/**
 * RU-VPN settings come only from env — no hardcoded secrets/defaults.
 * Returns null when required vars are missing (feature disabled).
 */
export function getRuVpnConfig(): RuVpnConfig | null {
  const serverIp = envTrim("RU_VPN_SERVER_IP");
  const realityPbk = envTrim("RU_VPN_REALITY_PBK");
  const realitySni = envTrim("RU_VPN_REALITY_SNI");
  const realitySid = envTrim("RU_VPN_REALITY_SID");
  const sshUser = envTrim("RU_VPN_SSH_USER");
  const sshPass = envTrim("RU_VPN_SSH_PASS");
  const sshHostKeySha256 = envTrim("RU_VPN_SSH_HOSTKEY_SHA256").toLowerCase().replace(/:/g, "");
  const serverPort = Number(envTrim("RU_VPN_SERVER_PORT") || NaN);
  const sshPort = Number(envTrim("RU_VPN_SSH_PORT") || NaN);
  const sshKnownHosts = envTrim("RU_VPN_SSH_KNOWN_HOSTS");

  if (
    !serverIp ||
    !realityPbk ||
    !realitySni ||
    !realitySid ||
    !sshUser ||
    !sshPass ||
    !sshHostKeySha256 ||
    !Number.isFinite(serverPort) ||
    serverPort <= 0 ||
    !Number.isFinite(sshPort) ||
    sshPort <= 0
  ) {
    return null;
  }

  return {
    serverIp,
    serverPort,
    realityPbk,
    realitySni,
    realitySid,
    sshUser,
    sshPass,
    sshPort,
    sshHostKeySha256,
    sshKnownHosts,
  };
}

export function assertRuVpnConfigured(): RuVpnConfig {
  const cfg = getRuVpnConfig();
  if (!cfg) {
    throw new Error(
      "RU_VPN is not configured: set RU_VPN_SERVER_IP, RU_VPN_SERVER_PORT, RU_VPN_REALITY_*, RU_VPN_SSH_USER, RU_VPN_SSH_PASS, RU_VPN_SSH_PORT, RU_VPN_SSH_HOSTKEY_SHA256 in .env",
    );
  }
  return cfg;
}

export function buildRuVpnVlessUri(uuid: string, label?: string): string {
  const cfg = assertRuVpnConfigured();
  const effectiveLabel =
    (label ?? "").trim() ||
    envTrim("RU_VPN_LABEL") ||
    `🇷🇺 ${publicBrandName("VPN")} RU-VPN`;
  const encLabel = encodeURIComponent(effectiveLabel);
  return `vless://${uuid}@${cfg.serverIp}:${cfg.serverPort}?type=tcp&security=reality&pbk=${cfg.realityPbk}&fp=chrome&sni=${cfg.realitySni}&sid=${cfg.realitySid}&flow=xtls-rprx-vision#${encLabel}`;
}

import { shellQuote } from "./ssh.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Добавляет client UUID в конфигурацию Xray на российском RU-VPN сервере */
export async function pushClientUuidToRuServer(uuid: string): Promise<boolean> {
  const cleanUuid = String(uuid ?? "").trim();
  if (!UUID_RE.test(cleanUuid)) {
    throw new Error("Некорректный формат UUID для RU-VPN сервера");
  }
  if (process.env.NODE_ENV === "test" && !process.env.REAL_SSH_TEST) {
    return true;
  }

  let cfg: RuVpnConfig;
  try {
    cfg = assertRuVpnConfigured();
  } catch (e) {
    console.warn("[ruVpnService] skip SSH sync:", e instanceof Error ? e.message : e);
    return false;
  }

  const pyBody = [
    "import json, subprocess, sys",
    "uid = sys.argv[1]",
    "p = '/usr/local/etc/xray/config.json'",
    "try:",
    "    with open(p) as f:",
    "        cfg = json.load(f)",
    "    clients = cfg['inbounds'][0]['settings']['clients']",
    "    if not any(c.get('id') == uid for c in clients):",
    "        clients.append({'id': uid, 'flow': 'xtls-rprx-vision'})",
    "        with open(p, 'w') as f:",
    "            json.dump(cfg, f, indent=2)",
    "        subprocess.run(['systemctl', 'restart', 'xray'], check=True)",
    "        print('OK')",
    "    else:",
    "        print('EXISTS')",
    "except Exception as e:",
    "    print('ERR:', e)",
  ].join("\n");
  const pyScript = `python3 -c ${shellQuote(pyBody)} ${shellQuote(cleanUuid)}`;

  const knownHosts = cfg.sshKnownHosts || "/var/lib/vpn-admin/ru_vpn_known_hosts";

  // 1. Try fast native OpenSSH with pinned known_hosts
  try {
    const { stdout } = await execFileAsync(
      "ssh",
      [
        "-p",
        String(cfg.sshPort),
        "-o",
        "StrictHostKeyChecking=yes",
        "-o",
        `UserKnownHostsFile=${knownHosts}`,
        "-o",
        "GlobalKnownHostsFile=/dev/null",
        "-o",
        "ConnectTimeout=5",
        "-o",
        "BatchMode=no",
        `${cfg.sshUser}@${cfg.serverIp}`,
        pyScript,
      ],
      {
        timeout: 8000,
        env: {
          ...process.env,
          SSH_ASKPASS_REQUIRE: "never",
        },
      },
    );
    if (stdout.includes("OK") || stdout.includes("EXISTS")) {
      return true;
    }
  } catch (nativeErr) {
    console.warn(
      "[ruVpnService] Native SSH sync failed, trying ssh2 fallback:",
      nativeErr instanceof Error ? nativeErr.message : nativeErr,
    );
  }

  // 2. Fallback: ssh2 with host key pin + password
  return new Promise((resolve) => {
    const conn = new Client();
    let settled = false;
    const finish = (result: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        conn.end();
      } catch {
        /* ignore */
      }
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish(false);
    }, 8000);

    conn
      .on("ready", () => {
        conn.exec(pyScript, (err, stream) => {
          if (err) {
            return finish(false);
          }
          let out = "";
          stream
            .on("close", () => {
              finish(out.includes("OK") || out.includes("EXISTS"));
            })
            .on("data", (data: Buffer) => {
              out += data.toString();
            });
        });
      })
      .on("error", (err) => {
        console.warn("[ruVpnService] SSH2 error syncing UUID:", err.message);
        finish(false);
      })
      .connect({
        host: cfg.serverIp,
        port: cfg.sshPort,
        username: cfg.sshUser,
        password: cfg.sshPass,
        readyTimeout: 6000,
        algorithms: {
          serverHostKey: ["ssh-ed25519", "ecdsa-sha2-nistp256", "rsa-sha2-512", "rsa-sha2-256", "ssh-rsa"],
        },
        hostVerifier: (key: Buffer) => {
          const hex = sha256HexHostKey(key);
          return verifySshHostKeySha256(hex, cfg.sshHostKeySha256);
        },
      });
  });
}

export type RuVpnGenerateResult =
  | {
      ok: true;
      uuid: string;
      vlessUri: string;
      count: number;
      remaining: number;
    }
  | {
      ok: false;
      error: "LIMIT_EXCEEDED" | "NOT_CONFIGURED";
      count: number;
      remaining: 0;
    };

/**
 * Генерирует персональный VLESS ключ с лимитом 5 конфигов в день на пользователя.
 */
export async function generateRuVpnForUser(
  tgId: number,
  username?: string,
): Promise<RuVpnGenerateResult> {
  if (!getRuVpnConfig()) {
    return { ok: false, error: "NOT_CONFIGURED", count: 0, remaining: 0 };
  }

  if (!canRequestRuVpn(tgId)) {
    const count = getRuVpnUsageToday(tgId);
    return { ok: false, error: "LIMIT_EXCEEDED", count, remaining: 0 };
  }

  const uuid = crypto.randomUUID();
  const vlessUri = buildRuVpnVlessUri(uuid);

  try {
    await pushClientUuidToRuServer(uuid);
  } catch (e) {
    console.warn("[ruVpnService] Push failed, continuing:", e);
  }

  const { count, remaining } = recordRuVpnGeneration({
    tgId,
    username,
    uuid,
    vlessUri,
  });

  return {
    ok: true,
    uuid,
    vlessUri,
    count,
    remaining,
  };
}

/** Форматирует HTML сообщение для Telegram бота */
export function formatRuVpnTelegramMessage(result: RuVpnGenerateResult): string {
  if (!result.ok) {
    if (result.error === "NOT_CONFIGURED") {
      return "⚠️ <b>Российский VPN временно недоступен</b>\n\nАдминистратор ещё не настроил сервер. Попробуйте позже.";
    }
    return [
      "⚠️ <b>Лимит исчерпан на сегодня</b>",
      "",
      "Вы уже получили максимум <b>5 конфигураций</b> Российского VPN за сегодня.",
      "Счётчик обновится в <b>00:00 по времени панели</b>. Попробуйте снова завтра!",
    ].join("\n");
  }

  const locationLabel = envTrim("RU_VPN_LOCATION_LABEL") || "российский сервер";
  const extensionName = envTrim("RU_VPN_EXTENSION_NAME") || publicBrandName("VPN");

  return [
    "🇷🇺 <b>Ваш персональный Российский VPN готов!</b>",
    "",
    `Этот ключ направляет трафик через ${escHtml(locationLabel)} для бесперебойного доступа к <b>Госуслугам, Rutube, VK, Кинопоиску</b> и корпоративным сайтам.`,
    "",
    "🔑 <b>Ваш персональный VLESS-ключ:</b>",
    `<code>${escUrlForCode(result.vlessUri)}</code>`,
    "<i>(нажмите на ключ или кнопку ниже, чтобы мгновенно скопировать)</i>",
    "",
    "📋 <b>Как подключить в расширении:</b>",
    "1. Скопируйте ключ выше",
    `2. Откройте расширение <b>${escHtml(extensionName)}</b> в браузере`,
    "3. Перейдите во вкладку <b>«Прямой / РУ VPN»</b>",
    "4. Вставьте ключ и нажмите <b>«Активировать»</b>",
    "",
    `📊 <i>Получено сегодня: <b>${result.count} из 5</b> (осталось: <b>${result.remaining}</b>)</i>`,
  ].join("\n");
}

/** Собирает клавиатуру для ответа бота на запрос RU VPN */
export function buildRuVpnKeyboard(result: RuVpnGenerateResult): {
  inline_keyboard: Array<Array<{ text: string; copy_text?: { text: string }; callback_data?: string }>>;
} {
  const rows: Array<Array<{ text: string; copy_text?: { text: string }; callback_data?: string }>> = [];
  if (result.ok) {
    rows.push([inlineCopyBtn("📋 Скопировать ключ", result.vlessUri)]);
    if (result.remaining > 0) {
      rows.push([
        { text: `🔄 Получить ещё один ключ (${result.remaining}/5)`, callback_data: "get_ru_vpn" },
      ]);
    }
  }
  rows.push([{ text: "« Главное меню", callback_data: "home" }]);
  return { inline_keyboard: rows };
}
