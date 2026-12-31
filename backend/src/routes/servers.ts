import { Router } from "express";
import { v4 as uuidv4 } from "uuid";
import {
addServerToAllSubscriptions,
removeServerFromAllSubscriptions,
clientUuidsForServer,
createServer,
deleteServer,
getServer,
getServerSubscriptionSettings,listServersOrdered,
getServerSubscriptionCoverage,
getServerSubscriptionCoverageMap,
type ServerSubscriptionCoverage,
updateServer,
type ServerRow
} from "../db.js";
import { deployOrSyncHysteria2 } from "../hysteria2Deploy.js";
import { HYSTERIA2_CONFIG_PATH } from "../hysteria2Constants.js";
import { pushClientListToAllDeployedServers } from "../userSync.js";
import { countryFlagEmoji } from "../serverDisplay.js";
import { encryptSecret } from "../crypto.js";
import { requireAuth } from "../middleware/requireAuth.js";
import {
evictSshPoolHost,
testSshConnection,
deployOrSyncVless,
installXrayIfMissing,VPNPANEL_XRAY_CONFIG_PATH,
type SshLog
} from "../ssh.js";
import { clearXrayLogFiles,fetchXrayLogsSnapshot,setXrayLogLevel } from "../xrayLogsService.js";
import { isXrayLogLevel } from "../xrayLogUtil.js";
import { initNdjsonStream,ndjsonLine,wantsNdjsonStream } from "../streamUtil.js";
import {
clearPendingHostKey,
getPendingHostKey,
listPendingHostKeys,
} from "../pendingHostKeys.js";
import { normalizeHostKeySha256 } from "../sshHostKey.js";
import {
subscriptionSettingsFromLegacyServer,subscriptionSettingsToApi
} from "../serverSubscriptionSettings.js";

import { registerServerSubscriptionAndScanRoutes } from "./serverSubscriptionAndScanRoutes.js";

const router = Router();
router.use(requireAuth);

function sshCfg(row: ServerRow) {
  return {
    host: row.host,
    port: row.ssh_port,
    username: row.ssh_user,
    passwordEnc: row.ssh_password_enc ?? "",
    privateKeyEnc: row.ssh_key_enc,
    authMethod: row.ssh_auth_method,
    hostKeySha256: row.ssh_host_key_sha256 ?? "",
    serverId: row.id,
  };
}

function serverToJson(r: ServerRow, covOverride?: ServerSubscriptionCoverage) {
  const cov = covOverride ?? getServerSubscriptionCoverage(r.id);
  return {
    id: r.id,
    name: r.name,
    country_code: r.country_code,
    country_flag: countryFlagEmoji(r.country_code),
    host: r.host,
    ssh_port: r.ssh_port,
    ssh_user: r.ssh_user,
    ssh_auth_method: r.ssh_auth_method ?? (r.ssh_password_enc ? "password" : "key"),
    has_ssh_key: Boolean(r.ssh_key_enc),
    ssh_host_key_pinned: Boolean(r.ssh_host_key_sha256),
    ssh_host_key_sha256_prefix: r.ssh_host_key_sha256 ? String(r.ssh_host_key_sha256).slice(0, 12) : "",
    ssh_host_key_pending_sha256: getPendingHostKey(r.id),
    vless_port: r.vless_port,
    vless_uuid: r.vless_uuid,
    xray_config_path: r.xray_config_path,
    sub_port: r.sub_port,
    sub_network: r.sub_network,
    sub_security: r.sub_security,
    sub_type: r.sub_type,
    sub_host: r.sub_host,
    sub_path: r.sub_path,
    sub_sni: r.sub_sni,
    sub_fp: r.sub_fp,
    sub_alpn: r.sub_alpn,
    sub_allow_insecure: r.sub_allow_insecure,
    sub_reality_pbk: r.sub_reality_pbk,
    sub_reality_sid: r.sub_reality_sid,
    sub_reality_spx: r.sub_reality_spx,
    subscription_settings: subscriptionSettingsToApi(getServerSubscriptionSettings(r)),
    subscription_settings_custom: Boolean(r.subscription_settings_custom),
    vless_deployed: Boolean(r.vless_deployed),
    vless_in_subscriptions: Boolean(r.vless_in_subscriptions),
    exclude_from_new_subscriptions: Boolean(r.exclude_from_new_subscriptions),
    cascade_via_bridge: Boolean(r.cascade_via_bridge),
    hysteria2_deployed: Boolean(r.hysteria2_deployed),
    hysteria2_in_subscriptions: Boolean(r.hysteria2_in_subscriptions),
    hysteria2_port: r.hysteria2_port,
    hysteria2_sni: r.hysteria2_sni,
    hysteria2_obfs_enabled: Boolean(r.hysteria2_obfs_enabled),
    hysteria2_obfs_password: r.hysteria2_obfs_password ?? "",
    hysteria2_up_mbps: r.hysteria2_up_mbps ?? 0,
    hysteria2_down_mbps: r.hysteria2_down_mbps ?? 0,
    hysteria2_masquerade_url: r.hysteria2_masquerade_url ?? "",
    hysteria2_port_range: r.hysteria2_port_range ?? "",
    wg_deployed: Boolean(r.wg_deployed),
    wg_interface: r.wg_interface ?? "wg0",
    wg_port: r.wg_port ?? 51820,
    wg_subnet: r.wg_subnet ?? "10.66.66.0/24",
    wg_ext_iface: r.wg_ext_iface ?? "",
    wg_server_public_key: r.wg_server_public_key ?? "",
    wg_dns: r.wg_dns ?? "1.1.1.1, 8.8.8.8",
    wg_mtu: r.wg_mtu ?? 1420,
    ovpn_deployed: Boolean(r.ovpn_deployed),
    ovpn_port: r.ovpn_port ?? 1194,
    ovpn_subnet: r.ovpn_subnet ?? "10.67.67.0/24",
    ovpn_ext_iface: r.ovpn_ext_iface ?? "",
    ovpn_dns: r.ovpn_dns ?? "1.1.1.1, 8.8.8.8",
    experimental_only: Boolean(r.experimental_only),
    last_ssh_ok: Boolean(r.last_ssh_ok),
    last_error: r.last_error,
    updated_at: r.updated_at,
    in_all_subscriptions: cov.in_all_subscriptions,
    subscription_users_total: cov.users_total,
    subscription_users_missing: cov.users_missing,
  };
}

router.get("/", (_req, res) => {
  const servers = listServersOrdered();
  const covMap = getServerSubscriptionCoverageMap(servers);
  res.json(servers.map((r) => serverToJson(r, covMap.get(r.id))));
});

/**
 * Confirm all (or listed) pending host keys in one shot.
 * Body optional: `{ items: [{ id, sha256 }] }` — if omitted, confirms every pending entry.
 */
router.post("/confirm-all-pending-host-keys", (req, res) => {
  const body = (req.body ?? {}) as { items?: { id?: unknown; sha256?: unknown }[] };
  const explicit = Array.isArray(body.items) ? body.items : null;
  const targets =
    explicit && explicit.length > 0
      ? explicit
          .map((it) => ({
            id: Math.floor(Number(it.id)),
            sha256: normalizeHostKeySha256(String(it.sha256 ?? "")) || getPendingHostKey(Math.floor(Number(it.id))) || "",
          }))
          .filter((it) => Number.isFinite(it.id) && it.id > 0 && it.sha256.length === 64)
      : listPendingHostKeys().map(({ serverId, sha256 }) => ({ id: serverId, sha256 }));

  const confirmed: number[] = [];
  const skipped: { id: number; reason: string }[] = [];
  for (const t of targets) {
    const row = getServer(t.id);
    if (!row) {
      skipped.push({ id: t.id, reason: "not_found" });
      continue;
    }
    const pending = getPendingHostKey(t.id);
    if (pending && pending !== t.sha256) {
      skipped.push({ id: t.id, reason: "host_key_mismatch" });
      continue;
    }
    if (!pending && !t.sha256) {
      skipped.push({ id: t.id, reason: "missing_host_key" });
      continue;
    }
    updateServer(t.id, { ssh_host_key_sha256: t.sha256 });
    clearPendingHostKey(t.id);
    confirmed.push(t.id);
  }
  const servers = listServersOrdered();
  const covMap = getServerSubscriptionCoverageMap(servers);
  res.json({
    ok: true,
    confirmed_ids: confirmed,
    skipped,
    servers: servers.map((r) => serverToJson(r, covMap.get(r.id))),
  });
});

router.post("/", (req, res) => {
  const {
    name,
    host,
    ssh_user,
    ssh_password,
    ssh_port,
    vless_port,
    country_code,
    ssh_auth_method,
    ssh_key,
    ssh_host_key_sha256,
  } = req.body as {
    name?: string;
    host?: string;
    ssh_user?: string;
    ssh_password?: string;
    ssh_port?: number;
    vless_port?: number;
    country_code?: string;
    ssh_auth_method?: "password" | "key";
    ssh_key?: string;
    ssh_host_key_sha256?: string;
  };
  const isKeyAuth = ssh_auth_method === "key" || (!ssh_password && (Boolean(ssh_key) || ssh_auth_method !== "password"));
  if (!host || !ssh_user || (!ssh_password && !isKeyAuth)) {
    res.status(400).json({ error: "host_ssh_user_required" });
    return;
  }
  const pin = normalizeHostKeySha256(ssh_host_key_sha256);
  if (ssh_host_key_sha256 != null && String(ssh_host_key_sha256).trim() && pin.length !== 64) {
    res.status(400).json({ error: "invalid_ssh_host_key_sha256", message: "Ожидается SHA-256 hex (64 символа)." });
    return;
  }
  const enc = encryptSecret(ssh_password ?? "");
  const keyEnc = ssh_key ? encryptSecret(ssh_key.trim()) : undefined;
  const authMethod: "password" | "key" = isKeyAuth ? "key" : "password";
  const sp = Number(ssh_port) > 0 ? Number(ssh_port) : 22;
  const vp = Number(vless_port) > 0 ? Number(vless_port) : 8443;
  const nm = (name && String(name).trim()) || host;
  const cc = String(country_code ?? "")
    .toUpperCase()
    .replace(/[^A-Z]/g, "")
    .slice(0, 2);
  const id = createServer({
    name: nm,
    country_code: cc.length === 2 ? cc : "",
    host,
    ssh_port: sp,
    ssh_user,
    ssh_password_enc: enc,
    ssh_auth_method: authMethod,
    ...(keyEnc ? { ssh_key_enc: keyEnc } : {}),
    ssh_host_key_sha256: pin.length === 64 ? pin : "",
    vless_port: vp,
    vless_uuid: null,
    xray_config_path: null,
    sub_port: vp,
    sub_network: "",
    sub_security: "",
    sub_type: "",
    sub_host: "",
    sub_path: "",
    sub_sni: "",
    sub_fp: "",
    sub_alpn: "",
    sub_allow_insecure: 0,
    sub_reality_pbk: "",
    sub_reality_sid: "",
    sub_reality_spx: "",
    subscription_settings: null,
    subscription_settings_custom: 0,
    vless_deployed: 0,
    vless_in_subscriptions: 0,
    hysteria2_deployed: 0,
    hysteria2_in_subscriptions: 0,
    hysteria2_port: 36712,
    hysteria2_sni: "www.cloudflare.com",
    hysteria2_stats_secret: "",
    hysteria2_config_path: null,
    hysteria2_cert_sha256: "",
    experimental_only: 0,
    last_ssh_ok: 0,
    last_error: null,
  });
  res.json({ id });
});

router.patch("/:id(\\d+)", (req, res) => {
  const id = Number(req.params.id);
  const row = getServer(id);
  if (!row) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  const b = req.body as {
    name?: string;
    host?: string;
    country_code?: string | null;
    experimental_only?: boolean;
    cascade_via_bridge?: boolean | number | string;
    ssh_host_key_sha256?: string | null;
    hysteria2_port?: number;
    hysteria2_sni?: string;
    hysteria2_obfs_enabled?: boolean | number;
    hysteria2_obfs_password?: string;
    hysteria2_up_mbps?: number;
    hysteria2_down_mbps?: number;
    hysteria2_masquerade_url?: string;
    hysteria2_port_range?: string;
  };
  const patch: Partial<ServerRow> = {};
  if (b.ssh_host_key_sha256 !== undefined) {
    const raw = b.ssh_host_key_sha256;
    if (raw === null || String(raw).trim() === "") {
      patch.ssh_host_key_sha256 = "";
      clearPendingHostKey(id);
    } else {
      const pin = normalizeHostKeySha256(raw);
      if (pin.length !== 64) {
        res.status(400).json({ error: "invalid_ssh_host_key_sha256", message: "Ожидается SHA-256 hex (64 символа)." });
        return;
      }
      patch.ssh_host_key_sha256 = pin;
      clearPendingHostKey(id);
    }
  }
  if (b.host !== undefined) {
    const h = String(b.host).trim();
    if (!h) {
      res.status(400).json({ error: "host_required" });
      return;
    }
    patch.host = h;
  }
  if (b.name !== undefined) {
    const nm = String(b.name).trim();
    patch.name = nm || (patch.host ?? row.host);
  }
  if (b.country_code !== undefined) {
    const cc = String(b.country_code ?? "")
      .toUpperCase()
      .replace(/[^A-Z]/g, "")
      .slice(0, 2);
    patch.country_code = cc.length === 2 ? cc : "";
  }
  if (b.experimental_only !== undefined) {
    patch.experimental_only = b.experimental_only ? 1 : 0;
  }
  if (b.hysteria2_port !== undefined) {
    const p = Math.floor(Number(b.hysteria2_port) || 0);
    if (p >= 1 && p <= 65535) patch.hysteria2_port = p;
  }
  if (b.hysteria2_sni !== undefined) patch.hysteria2_sni = String(b.hysteria2_sni).trim() || "www.cloudflare.com";
  if (b.hysteria2_obfs_enabled !== undefined) patch.hysteria2_obfs_enabled = b.hysteria2_obfs_enabled ? 1 : 0;
  if (b.hysteria2_obfs_password !== undefined) patch.hysteria2_obfs_password = String(b.hysteria2_obfs_password).trim();
  if (b.hysteria2_up_mbps !== undefined) patch.hysteria2_up_mbps = Math.max(0, Math.floor(Number(b.hysteria2_up_mbps) || 0));
  if (b.hysteria2_down_mbps !== undefined) patch.hysteria2_down_mbps = Math.max(0, Math.floor(Number(b.hysteria2_down_mbps) || 0));
  if (b.hysteria2_masquerade_url !== undefined) {
    let mUrl = String(b.hysteria2_masquerade_url).trim();
    if (mUrl && !/^https?:\/\//i.test(mUrl)) mUrl = "https://" + mUrl;
    patch.hysteria2_masquerade_url = mUrl;
  }
  if (b.hysteria2_port_range !== undefined) patch.hysteria2_port_range = String(b.hysteria2_port_range).trim();
  const cascadeFlagChanged = b.cascade_via_bridge !== undefined;
  if (cascadeFlagChanged) {
    patch.cascade_via_bridge = b.cascade_via_bridge === true || b.cascade_via_bridge === 1 || b.cascade_via_bridge === "1" ? 1 : 0;
  }
  if (Object.keys(patch).length === 0) {
    res.status(400).json({ error: "no_fields" });
    return;
  }
  const prev = getServer(id);
  updateServer(id, patch);
  if (prev && (patch.host !== undefined || patch.ssh_host_key_sha256 !== undefined)) {
    evictSshPoolHost(prev.host, prev.ssh_port);
  }
  const next = getServer(id);
  if (cascadeFlagChanged) {
    void import("../configVaultCascade.js")
      .then((m) => m.syncCascadeToBridgeServer({ force: true }))
      .catch(() => {});
  }
  res.json({ server: next ? serverToJson(next) : null });
});

router.delete("/:id", (req, res) => {
  const id = Number(req.params.id);
  const existing = getServer(id);
  deleteServer(id);
  if (existing) {
    evictSshPoolHost(existing.host, existing.ssh_port);
  }
  res.json({ ok: true });
});

router.post("/:id(\\d+)/add-to-all-subscriptions", async (req, res) => {
  const id = Number(req.params.id);
  const row = getServer(id);
  if (!row) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  try {
    const { updated_users } = addServerToAllSubscriptions(id);
    await pushClientListToAllDeployedServers();
    const next = getServer(id);
    res.json({
      ok: true,
      updated_users,
      server: next ? serverToJson(next) : null,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const code = msg === "server_not_deployed" ? 400 : 500;
    res.status(code).json({ error: msg });
  }
});

router.post("/:id(\\d+)/remove-from-all-subscriptions", async (req, res) => {
  const id = Number(req.params.id);
  const row = getServer(id);
  if (!row) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  try {
    const { updated_users } = removeServerFromAllSubscriptions(id);
    const next = getServer(id);
    res.json({
      ok: true,
      updated_users,
      server: next ? serverToJson(next) : null,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const code = msg === "server_not_deployed" ? 400 : 500;
    res.status(code).json({ error: msg });
  }
});

function mkLog(stream: boolean, res: import("express").Response): SshLog | undefined {
  if (!stream) return undefined;
  return (msg: string) => ndjsonLine(res, { type: "log", msg, t: Date.now() });
}

router.post("/:id/test", async (req, res) => {
  const id = Number(req.params.id);
  const stream = wantsNdjsonStream(req);
  if (stream) initNdjsonStream(res);
  const log = mkLog(stream, res);

  const row = getServer(id);
  if (!row) {
    if (stream) {
      ndjsonLine(res, { type: "error", message: "not_found" });
      return res.end();
    }
    return res.status(404).json({ error: "not_found" });
  }

  try {
    const r = await testSshConnection(
      sshCfg(row),
      log,
    );
    updateServer(id, {
      last_ssh_ok: r.ok ? 1 : 0,
      last_error: r.ok ? null : r.detail,
    });
    const pending = r.host_key_unconfirmed || getPendingHostKey(id);
    const payload = {
      ...r,
      ssh_host_key_pending_sha256: pending || null,
      ssh_host_key_pinned: Boolean(getServer(id)?.ssh_host_key_sha256),
      error: r.host_key_unconfirmed ? "host_key_unconfirmed" : undefined,
    };
    if (stream) {
      ndjsonLine(res, { type: "done", ...payload });
      return res.end();
    }
    res.json(payload);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (stream) {
      ndjsonLine(res, { type: "error", message });
      return res.end();
    }
    res.status(500).json({ error: message });
  }
});

/** Confirm observed SSH host key fingerprint (TOFU) — persists pin. */
router.post("/:id/confirm-host-key", (req, res) => {
  const id = Number(req.params.id);
  const row = getServer(id);
  if (!row) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  const bodySha = normalizeHostKeySha256((req.body as { sha256?: string })?.sha256);
  const pending = getPendingHostKey(id);
  const sha = bodySha || pending || "";
  if (!sha || sha.length !== 64) {
    res.status(400).json({
      error: "missing_host_key",
      message: "Нет fingerprint для подтверждения. Сначала выполните «Проверить SSH».",
    });
    return;
  }
  if (pending && bodySha && pending !== bodySha) {
    res.status(409).json({
      error: "host_key_mismatch",
      message: "Переданный fingerprint не совпадает с последним наблюдённым при SSH.",
      pending_prefix: pending.slice(0, 12),
    });
    return;
  }
  updateServer(id, { ssh_host_key_sha256: sha });
  evictSshPoolHost(row.host, row.ssh_port);
  clearPendingHostKey(id);
  const next = getServer(id);
  res.json({ ok: true, server: next ? serverToJson(next) : null });
});

/** Clear pinned host key after OS reinstall / intentional key rotation. */
router.post("/:id/clear-host-key-pin", (req, res) => {
  const id = Number(req.params.id);
  const row = getServer(id);
  if (!row) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  updateServer(id, { ssh_host_key_sha256: "" });
  evictSshPoolHost(row.host, row.ssh_port);
  clearPendingHostKey(id);
  const next = getServer(id);
  res.json({ ok: true, server: next ? serverToJson(next) : null });
});

router.post("/:id/connect-hysteria2", async (req, res) => {
  const id = Number(req.params.id);
  const stream = wantsNdjsonStream(req);
  if (stream) initNdjsonStream(res);
  const log = mkLog(stream, res);

  const row = getServer(id);
  if (!row) {
    if (stream) {
      ndjsonLine(res, { type: "error", message: "not_found" });
      return res.end();
    }
    return res.status(404).json({ error: "not_found" });
  }

  try {
    const b = req.body as {
      port?: number;
      sni?: string;
      obfs_enabled?: boolean | number;
      obfs_password?: string;
      up_mbps?: number;
      down_mbps?: number;
      masquerade_url?: string;
      port_range?: string;
      rotatePort?: boolean;
    } | undefined;
    const patch: Partial<ServerRow> = {};
    if (b?.port !== undefined) {
      const p = Math.floor(Number(b.port) || 0);
      if (p >= 1 && p <= 65535) patch.hysteria2_port = p;
    }
    if (b?.sni !== undefined) patch.hysteria2_sni = String(b.sni).trim() || "www.cloudflare.com";
    if (b?.obfs_enabled !== undefined) patch.hysteria2_obfs_enabled = b.obfs_enabled ? 1 : 0;
    if (b?.obfs_password !== undefined) patch.hysteria2_obfs_password = String(b.obfs_password).trim();
    if (b?.up_mbps !== undefined) patch.hysteria2_up_mbps = Math.max(0, Math.floor(Number(b.up_mbps) || 0));
    if (b?.down_mbps !== undefined) patch.hysteria2_down_mbps = Math.max(0, Math.floor(Number(b.down_mbps) || 0));
    if (b?.masquerade_url !== undefined) {
      let mUrl = String(b.masquerade_url).trim();
      if (mUrl && !/^https?:\/\//i.test(mUrl)) mUrl = "https://" + mUrl;
      patch.hysteria2_masquerade_url = mUrl;
    }
    if (b?.port_range !== undefined) patch.hysteria2_port_range = String(b.port_range).trim();
    if (Object.keys(patch).length > 0) {
      updateServer(id, patch);
    }
    const currentRow = getServer(id) ?? row;
    const alreadyDeployed = currentRow.hysteria2_deployed === 1;
    const rotatePort = b?.rotatePort !== undefined ? b.rotatePort : (b?.port !== undefined ? false : alreadyDeployed);
    const dep = await deployOrSyncHysteria2(sshCfg(currentRow), currentRow, log, {
      rotatePort,
      forceRedeploy: alreadyDeployed,
    });
    if (!dep.ok) {
      updateServer(id, { last_error: dep.detail });
      if (stream) {
        ndjsonLine(res, { type: "done", ok: false, detail: dep.detail });
        return res.end();
      }
      return res.status(400).json(dep);
    }
    updateServer(id, {
      hysteria2_deployed: 1,
      hysteria2_port: dep.port,
      hysteria2_sni: dep.sni,
      hysteria2_stats_secret: dep.statsSecret,
      hysteria2_config_path: HYSTERIA2_CONFIG_PATH,
      hysteria2_cert_sha256: dep.certSha256,
      last_ssh_ok: 1,
      last_error: null,
    });
    const payload = {
      ok: true,
      detail: rotatePort
        ? `Hysteria2 обновлён: новый порт UDP ${dep.port}`
        : `Hysteria2 на порту UDP ${dep.port}`,
      port: dep.port,
    };
    if (stream) {
      ndjsonLine(res, { type: "done", ...payload });
      return res.end();
    }
    res.json(payload);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (stream) {
      ndjsonLine(res, { type: "error", message });
      return res.end();
    }
    res.status(500).json({ error: message });
  }
});

router.post("/:id(\\d+)/hysteria2-subscriptions", (req, res) => {
  const id = Number(req.params.id);
  const row = getServer(id);
  if (!row) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  if (row.hysteria2_deployed !== 1) {
    res.status(400).json({ error: "hysteria2_not_deployed" });
    return;
  }
  const body = (req.body ?? {}) as { enabled?: unknown };
  const enabled = body.enabled === true || body.enabled === 1 || body.enabled === "1";
  updateServer(id, { hysteria2_in_subscriptions: enabled ? 1 : 0 });
  const next = getServer(id);
  res.json({ ok: true, server: next ? serverToJson(next) : null });
});

router.post("/:id(\\d+)/vless-subscriptions", (req, res) => {
  const id = Number(req.params.id);
  const row = getServer(id);
  if (!row) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  if (row.vless_deployed !== 1) {
    res.status(400).json({ error: "vless_not_deployed" });
    return;
  }
  const body = (req.body ?? {}) as { enabled?: unknown };
  const enabled = body.enabled === true || body.enabled === 1 || body.enabled === "1";
  updateServer(id, { vless_in_subscriptions: enabled ? 1 : 0 });
  const next = getServer(id);
  res.json({ ok: true, server: next ? serverToJson(next) : null });
});

router.post("/:id/install-xray", async (req, res) => {
  const id = Number(req.params.id);
  const stream = wantsNdjsonStream(req);
  if (stream) initNdjsonStream(res);
  const log = mkLog(stream, res);

  const row = getServer(id);
  if (!row) {
    if (stream) {
      ndjsonLine(res, { type: "error", message: "not_found" });
      return res.end();
    }
    return res.status(404).json({ error: "not_found" });
  }

  try {
    const r = await installXrayIfMissing(
      sshCfg(row),
      log,
    );
    if (stream) {
      ndjsonLine(res, { type: "done", ...r });
      return res.end();
    }
    res.json(r);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (stream) {
      ndjsonLine(res, { type: "error", message });
      return res.end();
    }
    res.status(500).json({ error: message });
  }
});

router.post("/:id/deploy-vless", async (req, res) => {
  const id = Number(req.params.id);
  const stream = wantsNdjsonStream(req);
  if (stream) initNdjsonStream(res);
  const log = mkLog(stream, res);

  const row = getServer(id);
  if (!row) {
    if (stream) {
      ndjsonLine(res, { type: "error", message: "not_found" });
      return res.end();
    }
    return res.status(404).json({ error: "not_found" });
  }

  const uuid = row.vless_uuid ?? uuidv4();
  const pathToUse = VPNPANEL_XRAY_CONFIG_PATH;
  const clientUuids = clientUuidsForServer(uuid);

  try {
    const dep = await deployOrSyncVless(
      sshCfg(row),
      {
        clientUuids,
        vlessPort: row.vless_port,
        configPath: pathToUse,
      },
      log,
    );

    if (!dep.ok) {
      updateServer(id, { last_error: dep.detail });
      if (stream) {
        ndjsonLine(res, { type: "done", ok: false, detail: dep.detail });
        return res.end();
      }
      return res.status(400).json(dep);
    }

    updateServer(id, {
      vless_uuid: uuid,
      vless_deployed: 1,
      vless_in_subscriptions: 1,
      last_ssh_ok: 1,
      last_error: null,
      xray_config_path: pathToUse,
      ...(dep.hints
        ? {
            sub_network: dep.hints.sub_network,
            sub_port: dep.hints.sub_port || row.vless_port,
            sub_security: dep.hints.sub_security,
            sub_type: dep.hints.sub_type,
            sub_host: dep.hints.sub_host,
            sub_path: dep.hints.sub_path,
            sub_sni: dep.hints.sub_sni,
            sub_fp: dep.hints.sub_fp,
            sub_alpn: dep.hints.sub_alpn,
            sub_allow_insecure: dep.hints.sub_allow_insecure,
            sub_reality_pbk: dep.hints.sub_reality_pbk,
            sub_reality_sid: dep.hints.sub_reality_sid,
            sub_reality_spx: dep.hints.sub_reality_spx,
          }
        : {}),
    });

    const afterHints = getServer(id);
    if (afterHints && !afterHints.subscription_settings_custom) {
      updateServer(id, {
        subscription_settings: subscriptionSettingsFromLegacyServer(afterHints),
      });
    }

    const payload = {
      ok: true,
      uuid,
      configPath: pathToUse,
      detail: dep.detail,
      hints: dep.hints,
    };
    if (stream) {
      ndjsonLine(res, { type: "done", ...payload });
      return res.end();
    }
    res.json(payload);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (stream) {
      ndjsonLine(res, { type: "error", message });
      return res.end();
    }
    res.status(500).json({ error: message });
  }
});

router.get("/:id(\\d+)/xray-logs", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id) || id <= 0) {
    res.status(400).json({ error: "bad_id" });
    return;
  }
  try {
    const lines = Math.min(500, Math.max(50, Number(req.query.lines) || 300));
    const streamRaw = String(req.query.stream ?? "both").trim().toLowerCase();
    const includeAccess = streamRaw === "both" || streamRaw === "access";
    const includeError = streamRaw === "both" || streamRaw === "error";
    if (!includeAccess && !includeError) {
      res.status(400).json({ error: "bad_stream" });
      return;
    }
    const snapshot = await fetchXrayLogsSnapshot(id, { lines, includeAccess, includeError });
    res.json(snapshot);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    res.status(msg === "server_not_found" ? 404 : 500).json({ error: msg });
  }
});

router.patch("/:id(\\d+)/xray-logs/loglevel", async (req, res) => {
  const id = Number(req.params.id);
  const level = String((req.body as { loglevel?: unknown })?.loglevel ?? "").trim().toLowerCase();
  if (!Number.isFinite(id) || id <= 0 || !isXrayLogLevel(level)) {
    res.status(400).json({ error: "bad_payload" });
    return;
  }
  try {
    const snapshot = await setXrayLogLevel(id, level);
    res.json(snapshot);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    res.status(msg === "server_not_found" ? 404 : 500).json({ error: msg });
  }
});

registerServerSubscriptionAndScanRoutes(router, { sshCfg, serverToJson });

router.post("/:id(\\d+)/xray-logs/clear", async (req, res) => {
  const id = Number(req.params.id);
  const raw = (req.body as { targets?: unknown })?.targets;
  const targets = Array.isArray(raw)
    ? raw.filter((t): t is "access" | "error" => t === "access" || t === "error")
    : (["access", "error"] as const);
  if (!Number.isFinite(id) || id <= 0) {
    res.status(400).json({ error: "bad_id" });
    return;
  }
  try {
    const result = await clearXrayLogFiles(id, [...targets]);
    const snapshot = await fetchXrayLogsSnapshot(id);
    res.json({ ...result, snapshot });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    res.status(msg === "server_not_found" ? 404 : 500).json({ error: msg });
  }
});

export default router;
