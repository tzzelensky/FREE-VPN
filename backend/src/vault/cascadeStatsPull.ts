import { ensureKkPanelLabel, getConfigVaultSettings } from "../configVaultDb.js";
import { publicBrandName } from "../publicBrand.js";
import { listUsers, userAllowedOnServers, type UserRow } from "../db.js";
import {
  isSshHostCachedUnreachable,
  resolveKazanSocksProxy,
  shellQuote,
  sshExecOn,
  withSsh,
  type SshLog,
} from "../ssh.js";
import { resolveCascadeBridgeTarget } from "./cascadeCommon.js";
import { buildCascadeSshOptions } from "./cascadeSsh.js";

export type CascadeStatsSnapshot = {
  byUuid: Map<string, { up: number; down: number; online: number }>;
  host: string;
  label: string;
};

/**
 * Разбор вывода `xray api statsquery` и `xray api statsgetallonlineusers` с каскадного узла.
 * Поддерживает как `user>>>{uuid}>>>online` внутри `statsquery`, так и список `users` от `statsgetallonlineusers`.
 */
export function parseCascadeStatsOutput(
  statsQueryStdout: string,
  onlineUsersStdout = "",
): Map<string, { up: number; down: number; online: number }> {
  const byUuid = new Map<string, { up: number; down: number; online: number }>();

  const qStart = statsQueryStdout.indexOf("{");
  if (qStart >= 0) {
    try {
      const parsed = JSON.parse(statsQueryStdout.slice(qStart)) as {
        stat?: Array<{ name?: string; value?: number | string; Name?: string; Value?: number | string }>;
        Stat?: Array<{ name?: string; value?: number | string; Name?: string; Value?: number | string }>;
      };
      const rows = Array.isArray(parsed.stat)
        ? parsed.stat
        : Array.isArray(parsed.Stat)
          ? parsed.Stat
          : [];
      for (const row of rows) {
        const name = String(row.name ?? row.Name ?? "");
        if (!name.startsWith("user>>>")) continue;
        const parts = name.split(">>>");
        if (parts.length < 3) continue;
        const uuidKey = (parts[1] ?? "").trim().toLowerCase();
        if (!uuidKey) continue;
        const val = Math.max(0, Math.floor(Number(row.value ?? row.Value) || 0));
        const cur = byUuid.get(uuidKey) ?? { up: 0, down: 0, online: 0 };
        const seg2 = (parts[2] ?? "").toLowerCase();
        if (parts.length === 3 && seg2 === "online") {
          cur.online = Math.max(cur.online, val);
        } else if (parts.length >= 4 && seg2 === "traffic") {
          const seg3 = (parts[3] ?? "").toLowerCase();
          if (seg3 === "uplink") cur.up += val;
          else if (seg3 === "downlink") cur.down += val;
        }
        byUuid.set(uuidKey, cur);
      }
    } catch {
      /* ignore malformed statsquery JSON */
    }
  }

  const trimmedOnline = onlineUsersStdout.trim();
  if (trimmedOnline && !/unknown command|not found|No help topic|unrecognized/i.test(trimmedOnline)) {
    const oStart = trimmedOnline.indexOf("{");
    if (oStart >= 0) {
      try {
        const parsed = JSON.parse(trimmedOnline.slice(oStart)) as {
          users?: unknown;
          Users?: unknown;
        };
        const list = Array.isArray(parsed.users)
          ? parsed.users
          : Array.isArray(parsed.Users)
            ? parsed.Users
            : [];
        for (const item of list) {
          if (typeof item !== "string") continue;
          const parts = item.split(">>>");
          if (parts.length < 3) continue;
          if (String(parts[0]).toLowerCase() !== "user") continue;
          if (String(parts[parts.length - 1]).toLowerCase() !== "online") continue;
          const uuidKey = String(parts[1] ?? "").trim().toLowerCase();
          if (!uuidKey) continue;
          const cur = byUuid.get(uuidKey) ?? { up: 0, down: 0, online: 0 };
          cur.online = Math.max(cur.online, 1);
          byUuid.set(uuidKey, cur);
        }
      } catch {
        /* ignore malformed statsgetallonlineusers JSON */
      }
    }
    for (const line of trimmedOnline.split(/\r?\n/)) {
      const m = /^ONLINE:([^\s]+)\s*$/i.exec(line.trim());
      if (!m?.[1]) continue;
      const uuidKey = m[1].trim().toLowerCase();
      if (!uuidKey) continue;
      const cur = byUuid.get(uuidKey) ?? { up: 0, down: 0, online: 0 };
      cur.online = Math.max(cur.online, 1);
      byUuid.set(uuidKey, cur);
    }
  }

  return byUuid;
}

function isStatsGetAllOnlineUsersSupported(stdout: string): boolean {
  const trimmed = stdout.trim();
  if (!trimmed || /unknown command|not found|No help topic|unrecognized/i.test(trimmed)) {
    return false;
  }
  const idx = trimmed.indexOf("{");
  if (idx < 0) return false;
  try {
    const parsed = JSON.parse(trimmed.slice(idx));
    return Boolean(parsed && typeof parsed === "object" && !Array.isArray(parsed));
  } catch {
    return false;
  }
}

const CASCADE_XRAY_RESOLVE_SH = [
  "PATH=/usr/local/bin:/usr/bin:/usr/local/x-ui/bin:$PATH",
  "X=/usr/local/bin/xray",
  '[ -x "$X" ] || X=$(command -v xray 2>/dev/null || true)',
  '[ -x "$X" ] || { [ -x /usr/local/x-ui/bin/xray-linux-amd64 ] && X=/usr/local/x-ui/bin/xray-linux-amd64; }',
  '[ -x "$X" ] || { [ -x /usr/local/x-ui/bin/xray ] && X=/usr/local/x-ui/bin/xray; }',
  '[ -x "$X" ] || { [ -x /usr/bin/xray ] && X=/usr/bin/xray; }',
  '[ -x "$X" ] || exit 0',
].join("; ");

export function buildCascadeOnlineFallbackCommand(apiAddr: string, candidates: string[]): string {
  const srv = shellQuote(apiAddr);
  const quotedList = candidates.map((id) => shellQuote(id)).join(" ");
  return [
    CASCADE_XRAY_RESOLVE_SH,
    `for u in ${quotedList}; do`,
    `  r=$("$X" api statsonlineiplist --server=${srv} --email="$u" 2>/dev/null || true)`,
    `  if printf '%s' "$r" | tr -d '[:space:]' | grep -qi '"ips":{[^}]'; then`,
    '    echo "ONLINE:$u"',
    "  else",
    `    r2=$("$X" api statsonline --server=${srv} --name="user>>>\${u}>>>online" 2>/dev/null || true)`,
    `    if printf '%s' "$r2" | tr -d '[:space:]' | grep -qiE '"value":"?[1-9]'; then`,
    '      echo "ONLINE:$u"',
    "    fi",
    "  fi",
    "done",
  ].join("\n");
}

/** Сбор статистики трафика и онлайна с Xray Stats API каскадного узла. */
export async function pullTrafficFromCascadeBridge(
  log?: SshLog,
  opts?: { onError?: (reason: string) => void },
): Promise<CascadeStatsSnapshot | null> {
  const settings = getConfigVaultSettings();
  if (!settings.cascade?.enabled) return null;
  const target = resolveCascadeBridgeTarget(settings.cascade);
  if (!target) return null;
  if (!resolveKazanSocksProxy() && isSshHostCachedUnreachable(target.sshConfig.host, target.sshConfig.port)) {
    const reason = `Каскадный РУ-мост (${target.host}): SSH недоступен (кэш) — опрос онлайна пропущен`;
    log?.(reason);
    opts?.onError?.(reason);
    return null;
  }
  const apiAddr = `127.0.0.1:${settings.cascade.api_port || 10089}`;
  const srv = shellQuote(apiAddr);
  try {
    const { sshConfig: statsSshCfg, callOptions: statsCallOpts } = buildCascadeSshOptions({
      ...target.sshConfig,
      readyTimeoutMs: 8_000,
    });
    const { trafficStdout, onlineStdout } = await withSsh<{ trafficStdout: string; onlineStdout: string }>(
      statsSshCfg,
      async (conn) => {
        const trafficRes = await sshExecOn(
          conn,
          `${CASCADE_XRAY_RESOLVE_SH}; "$X" api statsquery --server=${srv} -pattern "user>>>" 2>/dev/null || true`,
        );
        const onlineRes = await sshExecOn(
          conn,
          `${CASCADE_XRAY_RESOLVE_SH}; "$X" api statsgetallonlineusers --server=${srv} 2>&1 || true`,
        );
        let combinedOnline = onlineRes.stdout;
        if (!isStatsGetAllOnlineUsersSupported(combinedOnline)) {
          // Fallback для Xray < 24.12.18 без statsgetallonlineusers: опрашиваем statsonlineiplist / statsonline по активным UUID.
          const seedMap = parseCascadeStatsOutput(trafficRes.stdout, "");
          const candidateByLower = new Map<string, string>();
          for (const k of seedMap.keys()) candidateByLower.set(k.toLowerCase(), k);
          for (const u of listUsers()) {
            if (!userAllowedOnServers(u)) continue;
            const id = String(u.vless_uuid ?? "").trim();
            if (id) candidateByLower.set(id.toLowerCase(), id);
          }
          const candidates = [...candidateByLower.values()];
          if (candidates.length > 0) {
            const fbCmd = buildCascadeOnlineFallbackCommand(apiAddr, candidates);
            const fbRes = await sshExecOn(conn, fbCmd);
            combinedOnline = fbRes.stdout;
          }
        }
        return {
          trafficStdout: trafficRes.stdout,
          onlineStdout: combinedOnline,
        };
      },
      log,
      statsCallOpts,
    );
    const byUuid = parseCascadeStatsOutput(trafficStdout, onlineStdout);
    return {
      byUuid,
      host: target.host,
      label: ensureKkPanelLabel(settings.cascade.main_label, `🇷🇺 ⚡ KK-${publicBrandName("VPN")}`),
    };
  } catch (e) {
    const errMsg = e instanceof Error ? e.message : String(e);
    const reason = `Каскадный РУ-мост (${target.host}): ${errMsg}`;
    log?.(`Cascade stats pull (${target.host}): ${errMsg}`);
    opts?.onError?.(reason);
    return null;
  }
}

/** Возвращает список онлайн IP пользователя на активном каскадном РУ-мосте. */
export async function listOnlineIpsForUserOnCascadeBridge(
  user: UserRow,
  log?: SshLog,
): Promise<string[]> {
  const email = String(user.vless_uuid ?? "").trim();
  if (!email) return [];
  const settings = getConfigVaultSettings();
  if (!settings.cascade?.enabled) return [];
  const target = resolveCascadeBridgeTarget(settings.cascade);
  if (!target) return [];
  if (!resolveKazanSocksProxy() && isSshHostCachedUnreachable(target.sshConfig.host, target.sshConfig.port)) {
    return [];
  }
  const apiAddr = `127.0.0.1:${settings.cascade.api_port || 10089}`;
  const srv = shellQuote(apiAddr);
  const em = shellQuote(email);
  try {
    const { sshConfig: statsSshCfg, callOptions: statsCallOpts } = buildCascadeSshOptions({
      ...target.sshConfig,
      readyTimeoutMs: 8_000,
    });
    const res = await withSsh(
      statsSshCfg,
      async (conn) =>
        sshExecOn(
          conn,
          `${CASCADE_XRAY_RESOLVE_SH}; "$X" api statsonlineiplist --server=${srv} --email=${em} 2>/dev/null || true`,
        ),
      log,
      statsCallOpts,
    );
    const trimmed = res.stdout.trim();
    if (!trimmed || /unknown command|not found|No help topic|unrecognized/i.test(trimmed)) return [];
    const idx = trimmed.indexOf("{");
    if (idx < 0) return [];
    const raw = JSON.parse(trimmed.slice(idx)) as Record<string, unknown>;
    const ips = raw.ips ?? raw.Ips;
    if (ips && typeof ips === "object" && !Array.isArray(ips)) {
      return Object.keys(ips as Record<string, unknown>)
        .map((x) => x.trim())
        .filter(Boolean);
    }
    return [];
  } catch {
    return [];
  }
}
