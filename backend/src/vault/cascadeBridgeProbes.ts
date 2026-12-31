import type { ConfigVaultCascadeConfig, VlessKeyRow } from "../configVaultTypes.js";
import { parseProxyUri } from "../configVaultUri.js";
import type { UserRow } from "../db.js";
import { publicBrandName } from "../publicBrand.js";
import { shellQuote, sshExecOn, sshSftpWriteOn, withSsh } from "../ssh.js";
import {
  CASCADE_OBSERVATORY_PROBE_URL,
  CASCADE_TELEGRAM_PROBE_URL,
  CASCADE_YOUTUBE_CDN_PROBE_URL,
  dedupeKeysByEndpoint,
  type CascadePanelServerEntry,
} from "./cascadeCommon.js";
import { buildCascadeVlessUri } from "./cascadeUserEntries.js";
import { buildPanelServerBridgeParsed, buildXrayOutboundFromParsedProxy } from "./cascadeXrayBuilder.js";

export type CascadeYtTgProbeRow = {
  keyId: number;
  youtubeCode: number;
  telegramCode: number;
  youtubeOk: boolean;
  telegramOk: boolean;
  ok: boolean;
  latencyMs: number;
};

/** Разбирает строки `CAND:<id>|<ytCode> <ytSec>|<tgCode> <tgSec>` из пробы YouTube + Telegram на РУ-мосте. */
export function parseCascadeYtTgProbeLines(stdout: string): CascadeYtTgProbeRow[] {
  const rows: CascadeYtTgProbeRow[] = [];
  for (const rawLine of String(stdout ?? "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("CAND:")) continue;
    const parts = line.slice(5).split("|");
    if (parts.length < 3) continue;
    const keyId = Math.floor(Number(parts[0]));
    if (!Number.isFinite(keyId) || keyId <= 0) continue;
    const [ytCodeStr, ytSecStr] = (parts[1] ?? "").trim().split(/\s+/);
    const [tgCodeStr, tgSecStr] = (parts[2] ?? "").trim().split(/\s+/);
    const hasCdn = parts.length >= 4;
    const [cdnCodeStr, cdnSecStr] = hasCdn ? (parts[3] ?? "").trim().split(/\s+/) : ["", ""];
    const hasDc2 = parts.length >= 5;
    const [dc2ExitStr, dc2SecStr] = hasDc2 ? (parts[4] ?? "").trim().split(/\s+/) : ["", ""];
    const youtubeCode = Math.floor(Number(ytCodeStr) || 0);
    const telegramCode = Math.floor(Number(tgCodeStr) || 0);
    const cdnCode = Math.floor(Number(cdnCodeStr) || 0);
    const dc2Exit = Math.floor(Number(dc2ExitStr) || 0);
    const dc2Sec = Number(dc2SecStr) || 0;
    const youtubeOk = youtubeCode === 204 || youtubeCode === 200 || youtubeCode === 301 || youtubeCode === 302;
    const cdnOk = !hasCdn || cdnCode === 204 || cdnCode === 200 || cdnCode === 301 || cdnCode === 302;
    const dc2Ok = !hasDc2 || (dc2Exit !== 28 && dc2Exit !== 7 && dc2Exit !== 97 && dc2Sec < 2.8);
    const telegramOk = telegramCode >= 200 && telegramCode < 500 && dc2Ok;
    const ytMs = Math.round((Number(ytSecStr) || 0) * 1000);
    const tgMs = Math.round((Number(tgSecStr) || 0) * 1000);
    const cdnMs = hasCdn ? Math.round((Number(cdnSecStr) || 0) * 1000) : 0;
    const samples = [ytMs, tgMs, ...(hasCdn && cdnMs > 0 ? [cdnMs] : [])].filter((v) => v > 0);
    const avgMs = samples.length > 0 ? samples.reduce((s, v) => s + v, 0) / samples.length : 9999;
    const maxMs = samples.length > 0 ? Math.max(...samples) : 9999;
    // При наличии замера YouTube CDN штрафуем джиттер (avg*0.5 + max*0.5), чтобы нестабильные узлы уходили вниз.
    const latencyMs =
      samples.length > 0 ? Math.round(hasCdn ? avgMs * 0.5 + maxMs * 0.5 : avgMs) : 9999;
    rows.push({
      keyId,
      youtubeCode,
      telegramCode,
      youtubeOk: youtubeOk && cdnOk,
      telegramOk,
      ok: youtubeOk && cdnOk && telegramOk,
      latencyMs,
    });
  }
  return rows;
}

export async function probeBridgeCandidatesYouTubeAndTelegram(
  conn: Parameters<Parameters<typeof withSsh>[1]>[0],
  candidates: VlessKeyRow[],
  maxTrials: number,
  pushLog: (msg: string) => void,
): Promise<{
  verifiedKeys: VlessKeyRow[];
  latenciesByKeyId: Map<number, number>;
  testedCount: number;
  droppedCount: number;
}> {
  if (candidates.length === 0) {
    return { verifiedKeys: [], latenciesByKeyId: new Map(), testedCount: 0, droppedCount: 0 };
  }
  const inbounds: Record<string, unknown>[] = [];
  const outbounds: Record<string, unknown>[] = [];
  const rules: Record<string, unknown>[] = [];
  const probeItems: Array<{ key: VlessKeyRow; port: number }> = [];

  candidates.forEach((k, idx) => {
    const parsed = parseProxyUri(k.raw_uri.trim());
    if (!parsed) return;
    const ob = buildXrayOutboundFromParsedProxy(parsed, `cand-${k.id}`);
    if (!ob) return;
    const port = 28400 + idx;
    inbounds.push({
      tag: `in-cand-${k.id}`,
      listen: "127.0.0.1",
      port,
      protocol: "socks",
      settings: { udp: true },
    });
    outbounds.push(ob);
    rules.push({
      type: "field",
      inboundTag: [`in-cand-${k.id}`],
      outboundTag: `cand-${k.id}`,
    });
    probeItems.push({ key: k, port });
  });

  if (probeItems.length === 0) {
    return { verifiedKeys: [], latenciesByKeyId: new Map(), testedCount: 0, droppedCount: 0 };
  }

  const mkd = await sshExecOn(conn, "mktemp -d /tmp/vpnpanel-cascade-probe-XXXXXX && chmod 700 /tmp/vpnpanel-cascade-probe-* 2>/dev/null || true");
  const probeDir = mkd.stdout.trim().split(/\r?\n/)[0]?.trim() || "";
  if (!probeDir || !probeDir.startsWith("/tmp/vpnpanel-cascade-probe-")) {
    throw new Error("Не удалось создать приватный временный каталог для пробы каскада");
  }
  await sshExecOn(conn, `chmod 700 ${shellQuote(probeDir)}`);
  const probeCfgPath = `${probeDir}/probe.json`;
  await sshSftpWriteOn(
    conn,
    probeCfgPath,
    Buffer.from(
      JSON.stringify({
        log: { loglevel: "none" },
        inbounds,
        outbounds,
        routing: { rules },
      }),
      "utf8",
    ),
  );

  // Проверяем группами по 8 параллельно (YouTube + YouTube CDN + Telegram внутри кандидата тоже параллельно), отсеивая недоступные и нестабильные по джиттеру узлы
  const batchLines: string[] = [];
  for (let i = 0; i < probeItems.length; i += 8) {
    const chunk = probeItems.slice(i, i + 8);
    batchLines.push('BPIDS=""');
    for (const { key, port } of chunk) {
      const yf = `${probeDir}/yt_${port}`;
      const tf = `${probeDir}/tg_${port}`;
      const cf = `${probeDir}/cdn_${port}`;
      const df = `${probeDir}/dc2_${port}`;
      batchLines.push(
        `((curl -4 -s -o /dev/null -w '%{http_code} %{time_total}' --connect-timeout 3 --max-time 4 --socks5-hostname 127.0.0.1:${port} ${CASCADE_OBSERVATORY_PROBE_URL} 2>/dev/null > ${shellQuote(yf)} || echo "000 0" > ${shellQuote(yf)}) </dev/null & P1=$!; (curl -4 -s -o /dev/null -w '%{http_code} %{time_total}' --connect-timeout 3 --max-time 4 --socks5-hostname 127.0.0.1:${port} ${CASCADE_TELEGRAM_PROBE_URL} 2>/dev/null > ${shellQuote(tf)} || echo "000 0" > ${shellQuote(tf)}) </dev/null & P2=$!; (curl -4 -s -o /dev/null -w '%{http_code} %{time_total}' --connect-timeout 3 --max-time 4 --socks5-hostname 127.0.0.1:${port} ${CASCADE_YOUTUBE_CDN_PROBE_URL} 2>/dev/null > ${shellQuote(cf)} || echo "000 0" > ${shellQuote(cf)}) </dev/null & P3=$!; (curl -4 -sk -o /dev/null -w '%{exitcode} %{time_total}' --connect-timeout 3 --max-time 3 --socks5-hostname 127.0.0.1:${port} https://149.154.167.51/ 2>/dev/null > ${shellQuote(df)} || true) </dev/null & P4=$!; wait $P1 $P2 $P3 $P4 2>/dev/null || true; yt=$(cat ${shellQuote(yf)} 2>/dev/null || echo "000 0"); tg=$(cat ${shellQuote(tf)} 2>/dev/null || echo "000 0"); cdn=$(cat ${shellQuote(cf)} 2>/dev/null || echo "000 0"); dc2=$(cat ${shellQuote(df)} 2>/dev/null); [ -n "$dc2" ] || dc2="28 3.0"; rm -f ${shellQuote(yf)} ${shellQuote(tf)} ${shellQuote(cf)} ${shellQuote(df)}; echo "CAND:${key.id}|\${yt}|\${tg}|\${cdn}|\${dc2}") </dev/null & BPIDS="$BPIDS $!"`,
      );
    }
    batchLines.push('for p in $BPIDS; do wait "$p" 2>/dev/null || true; done');
  }

  const probePidPath = `${probeDir}/probe.pid`;
  const script = [
    `umask 077`,
    `/usr/local/bin/xray run -config ${shellQuote(probeCfgPath)} </dev/null >/dev/null 2>&1 &`,
    "XPID=$!",
    `echo "$XPID" > ${shellQuote(probePidPath)}`,
    `trap "kill $XPID 2>/dev/null || true; rm -rf ${shellQuote(probeDir)}" EXIT`,
    "sleep 1.2",
    ...batchLines,
    "kill $XPID 2>/dev/null || true",
    "wait $XPID 2>/dev/null || true",
    `rm -rf ${shellQuote(probeDir)}`,
  ].join("\n");

  const execRes = await sshExecOn(conn, script);
  const parsed = parseCascadeYtTgProbeLines(execRes.stdout);
  if (parsed.length === 0 && probeItems.length > 0 && execRes.stdout.trim() === "") {
    throw new Error(
      `Сбой пробы YouTube/Telegram на РУ-мосте (exit=${execRes.code ?? "null"}): ${execRes.stderr.trim() || "пустой вывод"}`,
    );
  }
  const byId = new Map(parsed.map((r) => [r.keyId, r]));

  const okPairs: Array<{ key: VlessKeyRow; latencyMs: number }> = [];
  const latenciesByKeyId = new Map<number, number>();
  let droppedCount = 0;
  for (const { key } of probeItems) {
    const row = byId.get(key.id);
    if (row?.ok) {
      okPairs.push({ key, latencyMs: row.latencyMs });
      latenciesByKeyId.set(key.id, row.latencyMs);
    } else {
      droppedCount += 1;
    }
  }

  okPairs.sort((a, b) => a.latencyMs - b.latencyMs || a.key.id - b.key.id);
  const verifiedKeys = dedupeKeysByEndpoint(
    okPairs.map((x) => x.key),
    maxTrials,
  );
  const bestMs = okPairs[0]?.latencyMs;
  pushLog(
    `Проверка YouTube + Telegram на РУ-мосте: ${okPairs.length}/${probeItems.length} узлов работают (исключено без YT/TG: ${droppedCount}${bestMs != null ? `, лучший: ${bestMs} мс` : ""}).`,
  );

  return {
    verifiedKeys,
    latenciesByKeyId,
    testedCount: probeItems.length,
    droppedCount,
  };
}

export async function probeBridgePanelServers(
  conn: Parameters<Parameters<typeof withSsh>[1]>[0],
  panelTargets: CascadePanelServerEntry[],
  fallbackUser: UserRow | null,
  pushLog: (msg: string) => void,
): Promise<{
  panelPortOverridesByServerId: Map<number, number>;
  panelEndpointOverridesByServerId: Map<number, { address: string; port: number }>;
  unhealthyPanelServerIds: Set<number>;
}> {
  const panelPortOverridesByServerId = new Map<number, number>();
  const panelEndpointOverridesByServerId = new Map<number, { address: string; port: number }>();
  const unhealthyPanelServerIds = new Set<number>();
  if (panelTargets.length === 0) {
    return { panelPortOverridesByServerId, panelEndpointOverridesByServerId, unhealthyPanelServerIds };
  }

  const inbounds: Record<string, unknown>[] = [];
  const outbounds: Record<string, unknown>[] = [];
  const rules: Record<string, unknown>[] = [];
  const items: Array<{
    probeId: number;
    serverId: number;
    remoteAddress: string;
    remotePort: number;
    priority: number;
    socksPort: number;
  }> = [];

  for (const ps of panelTargets) {
    const baseParsed = buildPanelServerBridgeParsed(ps.server, fallbackUser);
    if (!baseParsed) {
      unhealthyPanelServerIds.add(ps.server.id);
      continue;
    }
    const seenEndpoints = new Set<string>();
    const candidates: Array<{ address: string; port: number; priority: number }> = [];
    const addCandidate = (address: string, port: number, priority: number) => {
      if (!address || !(port > 0 && port <= 65535)) return;
      const key = `${address}:${port}`;
      if (seenEndpoints.has(key)) return;
      seenEndpoints.add(key);
      candidates.push({ address, port, priority });
    };

    // 1. Нестандартный sub_port (например :8443) не режется DPI/ТСПУ на 3-м коннекте в отличие от :443
    if (ps.server.sub_port && ps.server.sub_port > 0 && ps.server.sub_port !== 443) {
      addCandidate(baseParsed.address, ps.server.sub_port, 0);
    }
    if (ps.server.vless_port && ps.server.vless_port > 0 && ps.server.vless_port !== 443) {
      addCandidate(baseParsed.address, ps.server.vless_port, 0);
    }
    // 2. Прямой порт подписки (обычно :443) — пройдёт только если выдержит 3 подряд коннекта без дропа ТСПУ
    if (baseParsed.port > 0) {
      addCandidate(baseParsed.address, baseParsed.port, baseParsed.port === 443 ? 1 : 0);
    }
    if (ps.server.sub_port && ps.server.sub_port > 0) {
      addCandidate(baseParsed.address, ps.server.sub_port, ps.server.sub_port === 443 ? 1 : 0);
    }
    // 3. Резервный локальный SSH reverse-туннель на РУ-мосте (127.0.0.1:1443 -> панель:443), неуязвимый для ТСПУ
    addCandidate("127.0.0.1", 1443, 2);

    for (const cand of candidates) {
      const probeId = items.length + 1;
      const socksPort = 28610 + items.length;
      const parsedClone = { ...baseParsed, address: cand.address, port: cand.port };
      const ob = buildXrayOutboundFromParsedProxy(parsedClone, `psrv-${probeId}`);
      if (!ob) continue;
      inbounds.push({
        tag: `in-psrv-${probeId}`,
        listen: "127.0.0.1",
        port: socksPort,
        protocol: "socks",
        settings: { udp: true },
      });
      outbounds.push(ob);
      rules.push({
        type: "field",
        inboundTag: [`in-psrv-${probeId}`],
        outboundTag: `psrv-${probeId}`,
      });
      items.push({
        probeId,
        serverId: ps.server.id,
        remoteAddress: cand.address,
        remotePort: cand.port,
        priority: cand.priority,
        socksPort,
      });
    }
  }

  if (items.length === 0) {
    return { panelPortOverridesByServerId, panelEndpointOverridesByServerId, unhealthyPanelServerIds };
  }

  const cfgPath = "/tmp/vpnpanel-cascade-panelprobe.json";
  const pidPath = "/tmp/vpnpanel-cascade-panelprobe.pid";
  await sshSftpWriteOn(
    conn,
    cfgPath,
    Buffer.from(
      JSON.stringify({
        log: { loglevel: "none" },
        dns: {
          queryStrategy: "UseIPv4",
          servers: ["tcp+local://1.1.1.1", "tcp+local://77.88.8.8", "77.88.8.8"],
        },
        inbounds,
        outbounds,
        routing: { rules },
      }),
      "utf8",
    ),
  );

  // Требуем 3 последовательных успешных TCP/Reality-соединения к generate_204 (отсекает ловушку ТСПУ, где #1-#2 проходят, а #3 дропается) + Telegram + >=24 КБ YouTube
  const checkLines: string[] = ['BPIDS=""'];
  for (const it of items) {
    const yf = `/tmp/tzpprobe_${it.socksPort}_yt`;
    const tf = `/tmp/tzpprobe_${it.socksPort}_tg`;
    const bf = `/tmp/tzpprobe_${it.socksPort}_bytes`;
    checkLines.push(
      `((yt_res="000 0"; for _try in 1 2 3; do r=$(curl -4 -s -o /dev/null -w '%{http_code} %{time_total}' --connect-timeout 3 --max-time 4 --socks5-hostname 127.0.0.1:${it.socksPort} ${CASCADE_OBSERVATORY_PROBE_URL} 2>/dev/null || echo "000 0"); c=\${r%% *}; case "$c" in 204|200|301|302) yt_res="$r" ;; *) yt_res="000 0"; break ;; esac; done; echo "$yt_res" > ${yf}) </dev/null & P1=$!; (curl -4 -s -o /dev/null -w '%{http_code} %{time_total}' --connect-timeout 4 --max-time 5 --socks5-hostname 127.0.0.1:${it.socksPort} ${CASCADE_TELEGRAM_PROBE_URL} 2>/dev/null > ${tf} || echo "000 0" > ${tf}) </dev/null & P2=$!; (curl -4 -sL --connect-timeout 4 --max-time 5 --socks5-hostname 127.0.0.1:${it.socksPort} https://www.youtube.com/ 2>/dev/null | head -c 32768 | wc -c > ${bf} || echo "0" > ${bf}) </dev/null & P3=$!; wait $P1 $P2 $P3 2>/dev/null || true; yt=$(cat ${yf} 2>/dev/null || echo "000 0"); tg=$(cat ${tf} 2>/dev/null || echo "000 0"); bsz=$(tr -d '[:space:]' < ${bf} 2>/dev/null || echo "0"); if [ "\${bsz:-0}" -lt 24000 ] 2>/dev/null; then yt="000 0"; fi; rm -f ${yf} ${tf} ${bf}; echo "CAND:${it.probeId}|\${yt}|\${tg}") </dev/null & BPIDS="$BPIDS $!"`,
    );
  }
  checkLines.push('for p in $BPIDS; do wait "$p" 2>/dev/null || true; done');

  const script = [
    `if [ -f ${pidPath} ]; then OLD_PID=$(cat ${pidPath} 2>/dev/null || true); if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then kill "$OLD_PID" 2>/dev/null || true; sleep 0.2; kill -9 "$OLD_PID" 2>/dev/null || true; fi; fi`,
    `/usr/local/bin/xray run -config ${cfgPath} </dev/null >/dev/null 2>&1 &`,
    "XPID=$!",
    `echo "$XPID" > ${pidPath}`,
    `trap "kill $XPID 2>/dev/null || true; rm -f ${cfgPath} ${pidPath}" EXIT`,
    "sleep 1.2",
    ...checkLines,
    "kill $XPID 2>/dev/null || true",
    "wait $XPID 2>/dev/null || true",
    `rm -f ${cfgPath} ${pidPath}`,
  ].join("\n");

  const execRes = await sshExecOn(conn, script);
  const parsedRows = parseCascadeYtTgProbeLines(execRes.stdout);
  const rowByProbeId = new Map(parsedRows.map((r) => [r.keyId, r]));

  for (const ps of panelTargets) {
    const srvItems = items.filter((x) => x.serverId === ps.server.id);
    if (srvItems.length === 0) continue;
    const working = srvItems
      .map((it) => ({ it, res: rowByProbeId.get(it.probeId) }))
      .filter((x): x is { it: (typeof items)[number]; res: CascadeYtTgProbeRow } => Boolean(x.res?.ok))
      .sort((a, b) => a.it.priority - b.it.priority || a.res.latencyMs - b.res.latencyMs);
    if (working.length > 0) {
      const best = working[0]!;
      panelPortOverridesByServerId.set(ps.server.id, best.it.remotePort);
      panelEndpointOverridesByServerId.set(ps.server.id, {
        address: best.it.remoteAddress,
        port: best.it.remotePort,
      });
      pushLog(
        `Сервер панели #${ps.server.id} (${best.it.remoteAddress}:${best.it.remotePort}) проверен с РУ-моста (3/3 пинга + YT 32KB + TG, ${best.res.latencyMs} мс).`,
      );
    } else {
      unhealthyPanelServerIds.add(ps.server.id);
      pushLog(
        `Сервер панели #${ps.server.id} (${ps.server.host}): маршруты ${srvItems.map((x) => `${x.remoteAddress}:${x.remotePort}`).join(", ")} недоступны с РУ-моста — переключён на резервный пул.`,
      );
    }
  }

  return { panelPortOverridesByServerId, panelEndpointOverridesByServerId, unhealthyPanelServerIds };
}

export async function verifyLiveCascadeYouTubeAndTelegram(
  conn: Parameters<Parameters<typeof withSsh>[1]>[0],
  cascade: ConfigVaultCascadeConfig,
  sampleUuid: string,
  pushLog: (msg: string) => void,
  panelTargets: CascadePanelServerEntry[] = [],
): Promise<void> {
  if (!sampleUuid) return;
  const targets: Array<{ name: string; port: number }> = [];
  if (cascade.auto_entry_enabled !== false) {
    targets.push({ name: "KK-Auto", port: cascade.auto_port || 8442 });
  }
  targets.push({ name: cascade.main_label || `KK-${publicBrandName("VPN")}`, port: cascade.main_port || 8443 });
  for (const ps of panelTargets) {
    targets.push({ name: `KK-Panel-${ps.server.id}`, port: ps.port });
  }

  const inbounds: Record<string, unknown>[] = [];
  const outbounds: Record<string, unknown>[] = [];
  const rules: Record<string, unknown>[] = [];

  targets.forEach((t, idx) => {
    const uri = buildCascadeVlessUri({
      uuid: sampleUuid,
      host: "127.0.0.1",
      port: t.port,
      sni: cascade.sni,
      fingerprint: cascade.fingerprint,
      publicKey: cascade.reality_public_key,
      shortId: cascade.reality_short_id,
      remark: t.name,
    });
    const parsed = parseProxyUri(uri);
    const ob = parsed ? buildXrayOutboundFromParsedProxy(parsed, `live-${idx}`) : null;
    if (!ob) return;
    const localPort = 28550 + idx;
    inbounds.push({
      tag: `in-live-${idx}`,
      listen: "127.0.0.1",
      port: localPort,
      protocol: "socks",
      settings: { udp: true },
    });
    outbounds.push(ob);
    rules.push({ type: "field", inboundTag: [`in-live-${idx}`], outboundTag: `live-${idx}` });
  });

  if (outbounds.length === 0) return;

  const cfgPath = "/tmp/vpnpanel-cascade-livecheck.json";
  await sshSftpWriteOn(
    conn,
    cfgPath,
    Buffer.from(JSON.stringify({ log: { loglevel: "none" }, inbounds, outbounds, routing: { rules } }), "utf8"),
  );

  const checks = targets.map((t, idx) => {
    const sp = 28550 + idx;
    return [
      `yt=$(curl -s -o /dev/null -w '%{http_code}' --connect-timeout 6 --max-time 10 --socks5-hostname 127.0.0.1:${sp} ${CASCADE_OBSERVATORY_PROBE_URL} 2>/dev/null || echo "000")`,
      `case "$yt" in 204|200|301|302) ;; *) sleep 3; yt=$(curl -s -o /dev/null -w '%{http_code}' --connect-timeout 6 --max-time 10 --socks5-hostname 127.0.0.1:${sp} ${CASCADE_OBSERVATORY_PROBE_URL} 2>/dev/null || echo "000") ;; esac`,
      `case "$yt" in 204|200|301|302) ;; *) sleep 4; yt=$(curl -s -o /dev/null -w '%{http_code}' --connect-timeout 6 --max-time 10 --socks5-hostname 127.0.0.1:${sp} ${CASCADE_OBSERVATORY_PROBE_URL} 2>/dev/null || echo "000") ;; esac`,
      `tg=$(curl -s -o /dev/null -w '%{http_code}' --connect-timeout 6 --max-time 10 --socks5-hostname 127.0.0.1:${sp} ${CASCADE_TELEGRAM_PROBE_URL} 2>/dev/null || echo "000")`,
      `case "$tg" in 2*|3*|4*) ;; *) sleep 3; tg=$(curl -s -o /dev/null -w '%{http_code}' --connect-timeout 6 --max-time 10 --socks5-hostname 127.0.0.1:${sp} ${CASCADE_TELEGRAM_PROBE_URL} 2>/dev/null || echo "000") ;; esac`,
      `case "$tg" in 2*|3*|4*) ;; *) sleep 4; tg=$(curl -s -o /dev/null -w '%{http_code}' --connect-timeout 6 --max-time 10 --socks5-hostname 127.0.0.1:${sp} ${CASCADE_TELEGRAM_PROBE_URL} 2>/dev/null || echo "000") ;; esac`,
      `echo "LIVE:${t.name}:${t.port}:$yt:$tg"`,
    ].join("; ");
  });

  const pidPath = "/tmp/vpnpanel-cascade-livecheck.pid";
  const script = [
    `if [ -f ${pidPath} ]; then OLD_PID=$(cat ${pidPath} 2>/dev/null || true); if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then kill "$OLD_PID" 2>/dev/null || true; sleep 0.3; kill -9 "$OLD_PID" 2>/dev/null || true; fi; fi`,
    `/usr/local/bin/xray run -config ${cfgPath} </dev/null >/dev/null 2>&1 &`,
    "XPID=$!",
    `echo "$XPID" > ${pidPath}`,
    `trap "kill $XPID 2>/dev/null || true; rm -f ${cfgPath} ${pidPath}" EXIT`,
    "sleep 3",
    ...checks,
    "kill $XPID 2>/dev/null || true",
    "wait $XPID 2>/dev/null || true",
    `rm -f ${cfgPath} ${pidPath}`,
  ].join("\n");

  const r = await sshExecOn(conn, script);
  const summaryParts: string[] = [];
  const failures: string[] = [];
  for (const line of r.stdout.split(/\r?\n/)) {
    if (!line.startsWith("LIVE:")) continue;
    const [, name, portStr, ytStr, tgStr] = line.split(":");
    const yt = Number(ytStr || 0);
    const tg = Number(tgStr || 0);
    const ytOk = yt === 204 || yt === 200 || yt === 301 || yt === 302;
    const tgOk = tg >= 200 && tg < 500;
    summaryParts.push(`${name} (:${portStr}) YT=${yt} TG=${tg}`);
    if (!ytOk || !tgOk) {
      failures.push(`${name} (:${portStr}) YT=${yt} TG=${tg}`);
    }
  }
  if (summaryParts.length > 0) {
    pushLog(`Живая проверка каскада (YouTube + Telegram): ${summaryParts.join(", ")}.`);
  }
  if (failures.length > 0) {
    throw new Error(`После запуска каскада не открывается YouTube/Telegram: ${failures.join("; ")}`);
  }
}

/** Устанавливает/обновляет Xray-каскад на РУ-сервере-мосте по SSH. */
