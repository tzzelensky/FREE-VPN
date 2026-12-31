import type { ServerRow, UserOnlineServer } from "./db.js";
import { listServersOrdered } from "./db.js";
import { HYSTERIA2_STATS_LISTEN } from "./hysteria2Constants.js";
import { serverToSshConfig, sshExecCommand, type SshLog } from "./ssh.js";
import { parseHostKeyUnconfirmedError } from "./sshHostKey.js";
import type { UserTrafficAgg } from "./xrayStatsPull.js";

function shellQuote(s: string): string {
  return `'${String(s).replace(/'/g, `'\\''`)}'`;
}

/** Разбор ответа `/online` Hysteria2 Traffic Stats API (`{"<id>": <count>}`). */
export function parseHysteria2OnlineStdout(rawStdout: string): Map<string, number> {
  const out = new Map<string, number>();
  const raw = rawStdout.trim();
  if (!raw) return out;
  const start = raw.indexOf("{");
  if (start < 0) return out;
  try {
    const parsed = JSON.parse(raw.slice(start)) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return out;
    for (const [id, val] of Object.entries(parsed)) {
      const key = String(id).trim().toLowerCase();
      if (!key || key === "__placeholder__") continue;
      const count = Math.max(0, Math.floor(Number(val) || 0));
      if (count > 0) out.set(key, count);
    }
  } catch {
    /* ignore malformed /online JSON */
  }
  return out;
}

/** tx = server→client (down), rx = client→server (up). */
export async function pullHysteria2TrafficFromServer(
  row: ServerRow,
  log?: SshLog,
): Promise<{ byUuid: Map<string, UserTrafficAgg>; warn?: string }> {
  const secret = String(row.hysteria2_stats_secret ?? "").trim();
  if (!secret) {
    return { byUuid: new Map(), warn: "нет hysteria2_stats_secret" };
  }
  const cfg = serverToSshConfig(row);
  const trafficUrl = `http://${HYSTERIA2_STATS_LISTEN}/traffic`;
  const onlineUrl = `http://${HYSTERIA2_STATS_LISTEN}/online`;
  const sep = "___HY2_ONLINE_SEP___";
  const cmd = [
    `curl -fsS -H ${shellQuote(`Authorization: ${secret}`)} ${shellQuote(trafficUrl)} 2>/dev/null || true`,
    `echo ${shellQuote(sep)}`,
    `curl -fsS -H ${shellQuote(`Authorization: ${secret}`)} ${shellQuote(onlineUrl)} 2>/dev/null || true`,
  ].join("; ");
  const r = await sshExecCommand(cfg, cmd);
  const [trafficRawPart = "", onlineRawPart = ""] = r.stdout.split(sep);
  const raw = trafficRawPart.trim();
  const byUuid = new Map<string, UserTrafficAgg>();
  let warn: string | undefined;
  if (!raw) {
    warn = "пустой ответ Traffic Stats API";
  } else {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        for (const [id, stats] of Object.entries(parsed as Record<string, unknown>)) {
          const key = String(id).trim().toLowerCase();
          if (!key || key === "__placeholder__") continue;
          const o = (stats ?? {}) as { tx?: unknown; rx?: unknown };
          const down = Math.max(0, Math.floor(Number(o.tx) || 0));
          const up = Math.max(0, Math.floor(Number(o.rx) || 0));
          byUuid.set(key, { up, down, online: 0 });
        }
      }
    } catch {
      warn = `не JSON от /traffic: ${raw.slice(0, 120)}`;
    }
  }
  const onlineByKey = parseHysteria2OnlineStdout(onlineRawPart);
  for (const [key, count] of onlineByKey) {
    const cur = byUuid.get(key) ?? { up: 0, down: 0, online: 0 };
    cur.online = Math.max(cur.online, count);
    byUuid.set(key, cur);
  }
  log?.(`Hysteria2 ${row.host}: ${byUuid.size} user stats (${onlineByKey.size} online)`);
  return warn ? { byUuid, warn } : { byUuid };
}

export async function pullHysteria2TrafficFromAllServers(log?: SshLog): Promise<{
  byUuid: Map<string, UserTrafficAgg>;
  serversByUuid: Map<string, UserOnlineServer[]>;
  errors: string[];
  warns: string[];
}> {
  const errors: string[] = [];
  const warns: string[] = [];
  const merged = new Map<string, UserTrafficAgg>();
  const serversByUuid = new Map<string, UserOnlineServer[]>();
  const servers = listServersOrdered().filter((r) => r.hysteria2_deployed === 1);
  if (servers.length === 0) return { byUuid: merged, serversByUuid, errors, warns };

  const results = await Promise.all(
    servers.map(async (row) => {
      try {
        const pulled = await pullHysteria2TrafficFromServer(row, log);
        return { ok: true as const, row, ...pulled };
      } catch (e) {
        return { ok: false as const, host: row.host, error: e instanceof Error ? e.message : String(e) };
      }
    }),
  );

  const now = Date.now();
  for (const result of results) {
    if (!result.ok) {
      if (parseHostKeyUnconfirmedError(result.error)) {
        warns.push(`hy2 ${result.host}: SSH host key не подтверждён (TOFU) — пропуск`);
        continue;
      }
      errors.push(`hy2 ${result.host}: ${result.error}`);
      continue;
    }
    if (result.warn) warns.push(`hy2 ${result.row.host}: ${result.warn}`);
    for (const [uuid, v] of result.byUuid) {
      const cur = merged.get(uuid) ?? { up: 0, down: 0, online: 0 };
      cur.up += v.up;
      cur.down += v.down;
      const onlineCount = Math.max(0, Math.floor(Number(v.online) || 0));
      cur.online += onlineCount;
      merged.set(uuid, cur);
      if (onlineCount > 0) {
        const curServers = serversByUuid.get(uuid) ?? [];
        if (!curServers.some((s) => s.id === result.row.id && s.protocol === "Hysteria2")) {
          curServers.push({
            id: result.row.id,
            name: result.row.name || result.row.host || `Сервер #${result.row.id}`,
            country_code: result.row.country_code || "",
            host: result.row.host || "",
            protocol: "Hysteria2",
            last_seen: now,
          });
        }
        serversByUuid.set(uuid, curServers);
      }
    }
  }
  return { byUuid: merged, serversByUuid, errors, warns };
}
