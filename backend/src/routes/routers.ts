import { Router } from "express";
import {
  allocateNextWgClientIp,
  createOvpnClientRecord,
  createWgPeerRecord,
  DEFAULT_OVPN_DNS,
  DEFAULT_OVPN_PORT,
  DEFAULT_OVPN_SUBNET,
  DEFAULT_WG_ALLOWED_IPS,
  DEFAULT_WG_DNS,
  DEFAULT_WG_INTERFACE,
  DEFAULT_WG_KEEPALIVE,
  DEFAULT_WG_MTU,
  DEFAULT_WG_PORT,
  DEFAULT_WG_SUBNET,
  deleteOvpnClientRecord,
  deleteOvpnClientsForServer,
  deleteWgPeerRecord,
  deleteWgPeersForServer,
  getOvpnClient,
  getServer,
  getUser,
  getWgPeer,
  listOvpnClients,
  listServersOrdered,
  listWgPeers,
  makeOvpnCommonName,
  normalizeRouterDns,
  normalizeRouterMtu,
  normalizeRouterPort,
  normalizeWgInterface,
  parseIpv4Slash24,
  updateOvpnClientRecord,
  updateServer,
  updateWgPeerRecord,
  detectWgRoutingMode,
  WG_ALLOWED_IPS_BYPASS_TELEGRAM,
  WG_ALLOWED_IPS_SERVICES_ONLY,
  type OvpnClientRow,
  type ServerRow,
  type WgPeerRow,
} from "../db.js";
import { countryFlagEmoji } from "../serverDisplay.js";
import { decryptSecret, encryptSecret } from "../crypto.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { serverToSshConfig } from "../ssh.js";
import {
  buildWgClientConfig,
  deployWireguardOnServer,
  generateWgKeypair,
  generateWgPresharedKey,
  getWireguardStatus,
  syncWgPeerHot,
  uninstallWireguardOnServer,
} from "../sshWireguard.js";
import {
  applyOvpnTelegramBypass,
  deployOpenvpnTcpOnServer,
  getOpenvpnTcpStatus,
  issueOpenvpnClientOnServer,
  patchOvpnRemote,
  revokeOpenvpnClientOnServer,
  uninstallOpenvpnTcpOnServer,
} from "../sshOpenvpn.js";

const router = Router();
router.use(requireAuth);

function parseServerId(raw: string): number | null {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) return null;
  return n;
}

function safeDecrypt(enc: string): string {
  if (!enc) return "";
  try {
    return decryptSecret(enc);
  } catch {
    return "";
  }
}

function sanitizeFilename(raw: string, ext: string): string {
  const base = String(raw ?? "")
    .trim()
    .replace(/[^a-zA-Z0-9а-яА-ЯёЁ._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 48);
  return `${base || "router"}.${ext}`;
}

function serverSummaryJson(s: ServerRow, wgCount: number, ovpnCount: number) {
  return {
    id: s.id,
    name: s.name,
    host: s.host,
    country_code: s.country_code,
    country_flag: countryFlagEmoji(s.country_code),
    last_ssh_ok: Boolean(s.last_ssh_ok),
    wg_deployed: Boolean(s.wg_deployed),
    wg_interface: s.wg_interface ?? DEFAULT_WG_INTERFACE,
    wg_port: s.wg_port ?? DEFAULT_WG_PORT,
    wg_subnet: s.wg_subnet ?? DEFAULT_WG_SUBNET,
    wg_ext_iface: s.wg_ext_iface ?? "",
    wg_server_public_key: s.wg_server_public_key ?? "",
    wg_dns: s.wg_dns ?? DEFAULT_WG_DNS,
    wg_mtu: s.wg_mtu ?? DEFAULT_WG_MTU,
    wg_peers_count: wgCount,
    ovpn_deployed: Boolean(s.ovpn_deployed),
    ovpn_port: s.ovpn_port ?? DEFAULT_OVPN_PORT,
    ovpn_subnet: s.ovpn_subnet ?? DEFAULT_OVPN_SUBNET,
    ovpn_ext_iface: s.ovpn_ext_iface ?? "",
    ovpn_dns: s.ovpn_dns ?? DEFAULT_OVPN_DNS,
    ovpn_clients_count: ovpnCount,
  };
}

function wgPeerToJson(p: WgPeerRow) {
  const user = p.user_id != null ? getUser(p.user_id) : undefined;
  return {
    id: p.id,
    server_id: p.server_id,
    user_id: p.user_id,
    user_name: user ? user.name : null,
    name: p.name,
    client_ip: p.client_ip,
    public_key: p.public_key,
    has_preshared_key: Boolean(p.preshared_key_enc),
    allowed_ips: p.allowed_ips,
    routing_mode: detectWgRoutingMode(p.allowed_ips),
    bypass_telegram: p.allowed_ips === WG_ALLOWED_IPS_BYPASS_TELEGRAM,
    keepalive: p.keepalive,
    dns: p.dns,
    mtu: p.mtu,
    enabled: p.enabled === 1,
    created_at: p.created_at,
    updated_at: p.updated_at,
  };
}

function ovpnClientToJson(c: OvpnClientRow) {
  const user = c.user_id != null ? getUser(c.user_id) : undefined;
  return {
    id: c.id,
    server_id: c.server_id,
    user_id: c.user_id,
    user_name: user ? user.name : null,
    name: c.name,
    common_name: c.common_name,
    telegram_bypass: c.telegram_bypass === 1,
    has_config: Boolean(c.config_enc),
    enabled: c.enabled === 1,
    created_at: c.created_at,
    updated_at: c.updated_at,
  };
}

// --- Общий список серверов со статусом WireGuard / OpenVPN TCP ---

router.get("/servers", (_req, res) => {
  const servers = listServersOrdered();
  const wgPeers = listWgPeers();
  const ovpnClients = listOvpnClients();
  const wgMap = new Map<number, number>();
  const ovpnMap = new Map<number, number>();
  for (const p of wgPeers) wgMap.set(p.server_id, (wgMap.get(p.server_id) ?? 0) + 1);
  for (const c of ovpnClients) ovpnMap.set(c.server_id, (ovpnMap.get(c.server_id) ?? 0) + 1);
  res.json({
    servers: servers.map((s) => serverSummaryJson(s, wgMap.get(s.id) ?? 0, ovpnMap.get(s.id) ?? 0)),
  });
});

// --- WireGuard (Основной протокол для роутеров) ---

router.post("/:serverId/wg/deploy", async (req, res) => {
  const serverId = parseServerId(req.params.serverId);
  if (!serverId) {
    res.status(400).json({ error: "Некорректный ID сервера" });
    return;
  }
  const server = getServer(serverId);
  if (!server) {
    res.status(404).json({ error: "Сервер не найден" });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const iface = normalizeWgInterface(body.iface ?? server.wg_interface ?? DEFAULT_WG_INTERFACE);
  const port = normalizeRouterPort(body.port ?? server.wg_port, DEFAULT_WG_PORT);
  const subnetRaw = String(body.subnet ?? server.wg_subnet ?? DEFAULT_WG_SUBNET).trim();
  if (!parseIpv4Slash24(subnetRaw)) {
    res.status(400).json({ error: "Некорректная подсеть WireGuard (ожидается формат X.Y.Z.0/24, например 10.66.66.0/24)" });
    return;
  }
  const dns = normalizeRouterDns(body.dns ?? server.wg_dns, DEFAULT_WG_DNS);
  const mtu = normalizeRouterMtu(body.mtu ?? server.wg_mtu, DEFAULT_WG_MTU);

  try {
    const existingPeers = listWgPeers(serverId)
      .filter((p) => p.enabled === 1)
      .map((p) => ({
        public_key: p.public_key,
        preshared_key: safeDecrypt(p.preshared_key_enc),
        client_ip: p.client_ip,
        keepalive: p.keepalive,
        enabled: true,
      }));

    const result = await deployWireguardOnServer(
      serverToSshConfig(server),
      { iface, port, subnet: subnetRaw, dns, mtu },
      existingPeers,
    );

    updateServer(serverId, {
      wg_deployed: 1,
      wg_interface: result.iface,
      wg_port: result.port,
      wg_subnet: result.subnet,
      wg_ext_iface: result.ext_iface,
      wg_server_public_key: result.server_public_key,
      wg_dns: result.dns,
      wg_mtu: result.mtu,
    });

    const updated = getServer(serverId)!;
    res.json({
      ok: true,
      server: serverSummaryJson(updated, listWgPeers(serverId).length, listOvpnClients(serverId).length),
      firewall: result.firewall,
      preflight: result.preflight,
      xray_active_after: result.xray_active_after,
    });
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.delete("/:serverId/wg", async (req, res) => {
  const serverId = parseServerId(req.params.serverId);
  if (!serverId) {
    res.status(400).json({ error: "Некорректный ID сервера" });
    return;
  }
  const server = getServer(serverId);
  if (!server) {
    res.status(404).json({ error: "Сервер не найден" });
    return;
  }
  const purgePeers = String(req.query.purgePeers ?? "").trim() === "1";

  try {
    await uninstallWireguardOnServer(serverToSshConfig(server), server.wg_interface ?? DEFAULT_WG_INTERFACE);
    updateServer(serverId, {
      wg_deployed: 0,
      wg_server_public_key: "",
    });
    if (purgePeers) {
      deleteWgPeersForServer(serverId);
    }
    const updated = getServer(serverId)!;
    res.json({
      ok: true,
      server: serverSummaryJson(updated, listWgPeers(serverId).length, listOvpnClients(serverId).length),
    });
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get("/:serverId/wg/status", async (req, res) => {
  const serverId = parseServerId(req.params.serverId);
  if (!serverId) {
    res.status(400).json({ error: "Некорректный ID сервера" });
    return;
  }
  const server = getServer(serverId);
  if (!server) {
    res.status(404).json({ error: "Сервер не найден" });
    return;
  }
  try {
    const status = await getWireguardStatus(
      serverToSshConfig(server),
      server.wg_interface ?? DEFAULT_WG_INTERFACE,
    );
    res.json({ ok: true, status });
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get("/:serverId/wg/peers", (req, res) => {
  const serverId = parseServerId(req.params.serverId);
  if (!serverId) {
    res.status(400).json({ error: "Некорректный ID сервера" });
    return;
  }
  const server = getServer(serverId);
  if (!server) {
    res.status(404).json({ error: "Сервер не найден" });
    return;
  }
  const peers = listWgPeers(serverId).map(wgPeerToJson);
  res.json({ peers });
});

router.post("/:serverId/wg/peers", async (req, res) => {
  const serverId = parseServerId(req.params.serverId);
  if (!serverId) {
    res.status(400).json({ error: "Некорректный ID сервера" });
    return;
  }
  const server = getServer(serverId);
  if (!server) {
    res.status(404).json({ error: "Сервер не найден" });
    return;
  }
  if (server.wg_deployed !== 1 || !server.wg_server_public_key) {
    res.status(400).json({ error: "Сначала разверните WireGuard на этом сервере" });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const name = String(body.name ?? "").trim();
  if (!name) {
    res.status(400).json({ error: "Укажите название пира (например, «Cudy Дом»)" });
    return;
  }

  const userIdRaw = body.user_id != null && body.user_id !== "" ? Math.floor(Number(body.user_id)) : null;
  const user_id = userIdRaw != null && Number.isFinite(userIdRaw) && userIdRaw > 0 ? userIdRaw : null;
  const routingModeRaw = String(body.routing_mode ?? "").trim();
  const bypassTelegram = body.bypass_telegram === true || body.bypass_telegram === 1 || body.bypass_telegram === "1";
  const allowed_ips =
    String(body.allowed_ips ?? "").trim() ||
    (routingModeRaw === "services"
      ? WG_ALLOWED_IPS_SERVICES_ONLY
      : routingModeRaw === "bypass_tg" || bypassTelegram
        ? WG_ALLOWED_IPS_BYPASS_TELEGRAM
        : DEFAULT_WG_ALLOWED_IPS);
  const keepaliveRaw = body.keepalive != null ? Math.floor(Number(body.keepalive)) : DEFAULT_WG_KEEPALIVE;
  const keepalive = Number.isFinite(keepaliveRaw) && keepaliveRaw >= 0 && keepaliveRaw <= 3600 ? keepaliveRaw : DEFAULT_WG_KEEPALIVE;
  const dns = String(body.dns ?? "").trim() ? normalizeRouterDns(body.dns, "") : "";
  const mtuRaw = body.mtu != null && body.mtu !== "" ? Math.floor(Number(body.mtu)) : null;
  const mtu = mtuRaw != null && mtuRaw >= 1200 && mtuRaw <= 1500 ? mtuRaw : null;
  const usePsk = body.use_preshared_key !== false;

  const existingIps = listWgPeers(serverId).map((p) => p.client_ip);
  let clientIp: string;
  try {
    clientIp = allocateNextWgClientIp(server.wg_subnet ?? DEFAULT_WG_SUBNET, existingIps);
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
    return;
  }

  const keypair = generateWgKeypair();
  const psk = usePsk ? generateWgPresharedKey() : "";

  try {
    await syncWgPeerHot(
      serverToSshConfig(server),
      server.wg_interface ?? DEFAULT_WG_INTERFACE,
      {
        public_key: keypair.publicKey,
        preshared_key: psk,
        client_ip: clientIp,
        keepalive,
      },
      "set",
    );
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
    return;
  }

  const peer = createWgPeerRecord({
    server_id: serverId,
    user_id,
    name: name.slice(0, 80),
    client_ip: clientIp,
    public_key: keypair.publicKey,
    private_key_enc: encryptSecret(keypair.privateKey),
    preshared_key_enc: psk ? encryptSecret(psk) : "",
    allowed_ips,
    keepalive,
    dns,
    mtu,
    enabled: 1,
  });

  const cfg = buildWgClientConfig({
    privateKey: keypair.privateKey,
    clientIp: peer.client_ip,
    dns: peer.dns || server.wg_dns || DEFAULT_WG_DNS,
    mtu: peer.mtu ?? server.wg_mtu ?? DEFAULT_WG_MTU,
    serverPublicKey: server.wg_server_public_key,
    serverHost: server.host,
    serverPort: server.wg_port ?? DEFAULT_WG_PORT,
    allowedIps: peer.allowed_ips,
    persistentKeepalive: peer.keepalive,
    presharedKey: psk,
  });

  res.status(201).json({
    ok: true,
    peer: wgPeerToJson(peer),
    config: {
      filename: sanitizeFilename(peer.name, "conf"),
      ...cfg,
    },
  });
});

router.patch("/:serverId/wg/peers/:peerId", async (req, res) => {
  const serverId = parseServerId(req.params.serverId);
  if (!serverId) {
    res.status(400).json({ error: "Некорректный ID сервера" });
    return;
  }
  const server = getServer(serverId);
  if (!server) {
    res.status(404).json({ error: "Сервер не найден" });
    return;
  }
  const existing = getWgPeer(req.params.peerId);
  if (!existing || existing.server_id !== serverId) {
    res.status(404).json({ error: "Пир WireGuard не найден" });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const patch: Partial<Pick<WgPeerRow, "name" | "user_id" | "enabled" | "mtu" | "dns" | "allowed_ips" | "keepalive">> = {};
  if (body.name !== undefined) {
    const n = String(body.name ?? "").trim();
    if (!n) {
      res.status(400).json({ error: "Название пира не может быть пустым" });
      return;
    }
    patch.name = n.slice(0, 80);
  }
  if (body.user_id !== undefined) {
    const u = body.user_id != null && body.user_id !== "" ? Math.floor(Number(body.user_id)) : null;
    patch.user_id = u != null && Number.isFinite(u) && u > 0 ? u : null;
  }
  if (body.enabled !== undefined) {
    patch.enabled = body.enabled === true || body.enabled === 1 || body.enabled === "1" ? 1 : 0;
  }
  if (body.mtu !== undefined) {
    if (body.mtu === null || body.mtu === "") {
      patch.mtu = null;
    } else {
      const m = Math.floor(Number(body.mtu));
      if (!Number.isFinite(m) || m < 1200 || m > 1500) {
        res.status(400).json({ error: "MTU должен быть от 1200 до 1500" });
        return;
      }
      patch.mtu = m;
    }
  }
  if (body.dns !== undefined) {
    const d = String(body.dns ?? "").trim();
    patch.dns = d ? normalizeRouterDns(d, "") : "";
  }
  if (body.allowed_ips !== undefined) {
    patch.allowed_ips = String(body.allowed_ips ?? "").trim() || DEFAULT_WG_ALLOWED_IPS;
  } else if (body.routing_mode !== undefined) {
    const mode = String(body.routing_mode ?? "").trim();
    patch.allowed_ips =
      mode === "services"
        ? WG_ALLOWED_IPS_SERVICES_ONLY
        : mode === "bypass_tg"
          ? WG_ALLOWED_IPS_BYPASS_TELEGRAM
          : DEFAULT_WG_ALLOWED_IPS;
  } else if (body.bypass_telegram !== undefined) {
    const bypass = body.bypass_telegram === true || body.bypass_telegram === 1 || body.bypass_telegram === "1";
    patch.allowed_ips = bypass ? WG_ALLOWED_IPS_BYPASS_TELEGRAM : DEFAULT_WG_ALLOWED_IPS;
  }
  if (body.keepalive !== undefined) {
    const k = Math.floor(Number(body.keepalive));
    if (Number.isFinite(k) && k >= 0 && k <= 3600) patch.keepalive = k;
  }

  const needRemoteSync = server.wg_deployed === 1 && patch.enabled !== undefined && patch.enabled !== existing.enabled;
  if (needRemoteSync) {
    try {
      await syncWgPeerHot(
        serverToSshConfig(server),
        server.wg_interface ?? DEFAULT_WG_INTERFACE,
        {
          public_key: existing.public_key,
          preshared_key: safeDecrypt(existing.preshared_key_enc),
          client_ip: existing.client_ip,
          keepalive: patch.keepalive ?? existing.keepalive,
        },
        patch.enabled === 1 ? "set" : "remove",
      );
    } catch (e) {
      res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
      return;
    }
  }

  const updated = updateWgPeerRecord(existing.id, patch);
  if (!updated) {
    res.status(404).json({ error: "Пир WireGuard не найден" });
    return;
  }
  res.json({ ok: true, peer: wgPeerToJson(updated) });
});

router.delete("/:serverId/wg/peers/:peerId", async (req, res) => {
  const serverId = parseServerId(req.params.serverId);
  if (!serverId) {
    res.status(400).json({ error: "Некорректный ID сервера" });
    return;
  }
  const server = getServer(serverId);
  if (!server) {
    res.status(404).json({ error: "Сервер не найден" });
    return;
  }
  const existing = getWgPeer(req.params.peerId);
  if (!existing || existing.server_id !== serverId) {
    res.status(404).json({ error: "Пир WireGuard не найден" });
    return;
  }

  if (server.wg_deployed === 1) {
    try {
      await syncWgPeerHot(
        serverToSshConfig(server),
        server.wg_interface ?? DEFAULT_WG_INTERFACE,
        {
          public_key: existing.public_key,
          client_ip: existing.client_ip,
        },
        "remove",
      );
    } catch (e) {
      res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
      return;
    }
  }

  deleteWgPeerRecord(existing.id);
  res.json({ ok: true });
});

router.get("/:serverId/wg/peers/:peerId/config", (req, res) => {
  const serverId = parseServerId(req.params.serverId);
  if (!serverId) {
    res.status(400).json({ error: "Некорректный ID сервера" });
    return;
  }
  const server = getServer(serverId);
  if (!server) {
    res.status(404).json({ error: "Сервер не найден" });
    return;
  }
  const peer = getWgPeer(req.params.peerId);
  if (!peer || peer.server_id !== serverId) {
    res.status(404).json({ error: "Пир WireGuard не найден" });
    return;
  }
  if (!server.wg_server_public_key) {
    res.status(400).json({ error: "На сервере отсутствует публичный ключ WireGuard — переустановите WireGuard" });
    return;
  }
  const privateKey = safeDecrypt(peer.private_key_enc);
  if (!privateKey) {
    res.status(500).json({ error: "Не удалось расшифровать приватный ключ пира" });
    return;
  }
  const presharedKey = safeDecrypt(peer.preshared_key_enc);
  const cfg = buildWgClientConfig({
    privateKey,
    clientIp: peer.client_ip,
    dns: peer.dns || server.wg_dns || DEFAULT_WG_DNS,
    mtu: peer.mtu ?? server.wg_mtu ?? DEFAULT_WG_MTU,
    serverPublicKey: server.wg_server_public_key,
    serverHost: server.host,
    serverPort: server.wg_port ?? DEFAULT_WG_PORT,
    allowedIps: peer.allowed_ips,
    persistentKeepalive: peer.keepalive,
    presharedKey,
  });

  res.json({
    ok: true,
    filename: sanitizeFilename(peer.name, "conf"),
    conf: cfg.conf,
    cudy: cfg.cudy,
  });
});

router.get("/:serverId/wg/peers/:peerId/download", (req, res) => {
  const serverId = parseServerId(req.params.serverId);
  if (!serverId) {
    res.status(400).json({ error: "Некорректный ID сервера" });
    return;
  }
  const server = getServer(serverId);
  if (!server) {
    res.status(404).json({ error: "Сервер не найден" });
    return;
  }
  const peer = getWgPeer(req.params.peerId);
  if (!peer || peer.server_id !== serverId) {
    res.status(404).json({ error: "Пир WireGuard не найден" });
    return;
  }
  if (!server.wg_server_public_key) {
    res.status(400).json({ error: "На сервере отсутствует публичный ключ WireGuard — переустановите WireGuard" });
    return;
  }
  const privateKey = safeDecrypt(peer.private_key_enc);
  if (!privateKey) {
    res.status(500).json({ error: "Не удалось расшифровать приватный ключ пира" });
    return;
  }
  const presharedKey = safeDecrypt(peer.preshared_key_enc);
  const cfg = buildWgClientConfig({
    privateKey,
    clientIp: peer.client_ip,
    dns: peer.dns || server.wg_dns || DEFAULT_WG_DNS,
    mtu: peer.mtu ?? server.wg_mtu ?? DEFAULT_WG_MTU,
    serverPublicKey: server.wg_server_public_key,
    serverHost: server.host,
    serverPort: server.wg_port ?? DEFAULT_WG_PORT,
    allowedIps: peer.allowed_ips,
    persistentKeepalive: peer.keepalive,
    presharedKey,
  });

  const filename = sanitizeFilename(peer.name, "conf");
  const asciiName = filename.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_") || "wireguard.conf";
  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
  );
  res.setHeader("Cache-Control", "no-store");
  res.send(cfg.conf);
});

// --- OpenVPN TCP (Резервный протокол при DPI-блокировке UDP) ---

router.post("/:serverId/ovpn/deploy", async (req, res) => {
  const serverId = parseServerId(req.params.serverId);
  if (!serverId) {
    res.status(400).json({ error: "Некорректный ID сервера" });
    return;
  }
  const server = getServer(serverId);
  if (!server) {
    res.status(404).json({ error: "Сервер не найден" });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const port = normalizeRouterPort(body.port ?? server.ovpn_port, DEFAULT_OVPN_PORT);
  const subnetRaw = String(body.subnet ?? server.ovpn_subnet ?? DEFAULT_OVPN_SUBNET).trim();
  if (!parseIpv4Slash24(subnetRaw)) {
    res.status(400).json({ error: "Некорректная подсеть OpenVPN (ожидается формат X.Y.Z.0/24, например 10.67.67.0/24)" });
    return;
  }
  const dns = normalizeRouterDns(body.dns ?? server.ovpn_dns, DEFAULT_OVPN_DNS);

  try {
    const result = await deployOpenvpnTcpOnServer(serverToSshConfig(server), {
      port,
      subnet: subnetRaw,
      dns,
    });

    updateServer(serverId, {
      ovpn_deployed: 1,
      ovpn_port: result.port,
      ovpn_subnet: result.subnet,
      ovpn_ext_iface: result.ext_iface,
      ovpn_dns: result.dns,
    });

    const updated = getServer(serverId)!;
    res.json({
      ok: true,
      server: serverSummaryJson(updated, listWgPeers(serverId).length, listOvpnClients(serverId).length),
      firewall: result.firewall,
      preflight: result.preflight,
      xray_active_after: result.xray_active_after,
    });
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.delete("/:serverId/ovpn", async (req, res) => {
  const serverId = parseServerId(req.params.serverId);
  if (!serverId) {
    res.status(400).json({ error: "Некорректный ID сервера" });
    return;
  }
  const server = getServer(serverId);
  if (!server) {
    res.status(404).json({ error: "Сервер не найден" });
    return;
  }

  try {
    await uninstallOpenvpnTcpOnServer(serverToSshConfig(server));
    updateServer(serverId, { ovpn_deployed: 0 });
    deleteOvpnClientsForServer(serverId);
    const updated = getServer(serverId)!;
    res.json({
      ok: true,
      server: serverSummaryJson(updated, listWgPeers(serverId).length, listOvpnClients(serverId).length),
    });
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get("/:serverId/ovpn/status", async (req, res) => {
  const serverId = parseServerId(req.params.serverId);
  if (!serverId) {
    res.status(400).json({ error: "Некорректный ID сервера" });
    return;
  }
  const server = getServer(serverId);
  if (!server) {
    res.status(404).json({ error: "Сервер не найден" });
    return;
  }
  try {
    const status = await getOpenvpnTcpStatus(serverToSshConfig(server));
    res.json({ ok: true, status });
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get("/:serverId/ovpn/clients", (req, res) => {
  const serverId = parseServerId(req.params.serverId);
  if (!serverId) {
    res.status(400).json({ error: "Некорректный ID сервера" });
    return;
  }
  const server = getServer(serverId);
  if (!server) {
    res.status(404).json({ error: "Сервер не найден" });
    return;
  }
  res.json({ clients: listOvpnClients(serverId).map(ovpnClientToJson) });
});

router.post("/:serverId/ovpn/clients", async (req, res) => {
  const serverId = parseServerId(req.params.serverId);
  if (!serverId) {
    res.status(400).json({ error: "Некорректный ID сервера" });
    return;
  }
  const server = getServer(serverId);
  if (!server) {
    res.status(404).json({ error: "Сервер не найден" });
    return;
  }
  if (server.ovpn_deployed !== 1) {
    res.status(400).json({ error: "Сначала разверните OpenVPN TCP на этом сервере" });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const name = String(body.name ?? "").trim();
  if (!name) {
    res.status(400).json({ error: "Укажите название клиента (например, «Cudy Резерв»)" });
    return;
  }
  const userIdRaw = body.user_id != null && body.user_id !== "" ? Math.floor(Number(body.user_id)) : null;
  const user_id = userIdRaw != null && Number.isFinite(userIdRaw) && userIdRaw > 0 ? userIdRaw : null;
  const telegramBypass =
    body.telegram_bypass === true || body.telegram_bypass === 1 || body.telegram_bypass === "1";

  const existingCns = listOvpnClients(serverId).map((c) => c.common_name);
  const commonName = makeOvpnCommonName(name, existingCns);

  let ovpnConfig: string;
  try {
    ovpnConfig = await issueOpenvpnClientOnServer(serverToSshConfig(server), {
      serverHost: server.host,
      serverPort: server.ovpn_port ?? DEFAULT_OVPN_PORT,
      commonName,
      telegramBypass,
    });
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
    return;
  }

  const client = createOvpnClientRecord({
    server_id: serverId,
    user_id,
    name: name.slice(0, 80),
    common_name: commonName,
    config_enc: encryptSecret(ovpnConfig),
    telegram_bypass: telegramBypass ? 1 : 0,
    enabled: 1,
  });

  res.status(201).json({
    ok: true,
    client: ovpnClientToJson(client),
    filename: sanitizeFilename(client.name, "ovpn"),
    ovpn: ovpnConfig,
  });
});

router.patch("/:serverId/ovpn/clients/:clientId", (req, res) => {
  const serverId = parseServerId(req.params.serverId);
  if (!serverId) {
    res.status(400).json({ error: "Некорректный ID сервера" });
    return;
  }
  const server = getServer(serverId);
  if (!server) {
    res.status(404).json({ error: "Сервер не найден" });
    return;
  }
  const existing = getOvpnClient(req.params.clientId);
  if (!existing || existing.server_id !== serverId) {
    res.status(404).json({ error: "Клиент OpenVPN не найден" });
    return;
  }

  const body = (req.body ?? {}) as Record<string, unknown>;
  const patch: Partial<Pick<OvpnClientRow, "name" | "config_enc" | "telegram_bypass">> = {};
  if (body.name !== undefined) {
    const trimmed = String(body.name ?? "").trim();
    if (!trimmed) {
      res.status(400).json({ error: "Название профиля не может быть пустым" });
      return;
    }
    patch.name = trimmed.slice(0, 80);
  }
  if (body.telegram_bypass !== undefined) {
    const bypass =
      body.telegram_bypass === true || body.telegram_bypass === 1 || body.telegram_bypass === "1";
    patch.telegram_bypass = bypass ? 1 : 0;
    const rawOvpn = safeDecrypt(existing.config_enc);
    if (rawOvpn) {
      patch.config_enc = encryptSecret(applyOvpnTelegramBypass(rawOvpn, bypass));
    }
  }

  const updated = updateOvpnClientRecord(existing.id, patch) ?? existing;
  res.json({ ok: true, client: ovpnClientToJson(updated) });
});

router.delete("/:serverId/ovpn/clients/:clientId", async (req, res) => {
  const serverId = parseServerId(req.params.serverId);
  if (!serverId) {
    res.status(400).json({ error: "Некорректный ID сервера" });
    return;
  }
  const server = getServer(serverId);
  if (!server) {
    res.status(404).json({ error: "Сервер не найден" });
    return;
  }
  const existing = getOvpnClient(req.params.clientId);
  if (!existing || existing.server_id !== serverId) {
    res.status(404).json({ error: "Клиент OpenVPN не найден" });
    return;
  }

  if (server.ovpn_deployed === 1) {
    try {
      await revokeOpenvpnClientOnServer(serverToSshConfig(server), existing.common_name);
    } catch (e) {
      res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
      return;
    }
  }

  deleteOvpnClientRecord(existing.id);
  res.json({ ok: true });
});

async function resolveOvpnClientConfigText(
  server: ServerRow,
  client: OvpnClientRow,
): Promise<string | null> {
  const bypass = client.telegram_bypass === 1;
  let ovpn = safeDecrypt(client.config_enc);
  if (!ovpn && server.ovpn_deployed === 1) {
    ovpn = await issueOpenvpnClientOnServer(serverToSshConfig(server), {
      serverHost: server.host,
      serverPort: server.ovpn_port ?? DEFAULT_OVPN_PORT,
      commonName: client.common_name,
      telegramBypass: bypass,
    });
  }
  if (!ovpn) return null;
  const patchedRemote = patchOvpnRemote(ovpn, server.host, server.ovpn_port ?? DEFAULT_OVPN_PORT);
  return applyOvpnTelegramBypass(patchedRemote, bypass);
}

router.get("/:serverId/ovpn/clients/:clientId/config", async (req, res) => {
  const serverId = parseServerId(req.params.serverId);
  if (!serverId) {
    res.status(400).json({ error: "Некорректный ID сервера" });
    return;
  }
  const server = getServer(serverId);
  if (!server) {
    res.status(404).json({ error: "Сервер не найден" });
    return;
  }
  const client = getOvpnClient(req.params.clientId);
  if (!client || client.server_id !== serverId) {
    res.status(404).json({ error: "Клиент OpenVPN не найден" });
    return;
  }

  let syncedOvpn: string | null;
  try {
    syncedOvpn = await resolveOvpnClientConfigText(server, client);
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
    return;
  }
  if (!syncedOvpn) {
    res.status(404).json({ error: "Профиль .ovpn недоступен — перевыпустите клиента" });
    return;
  }

  res.json({
    ok: true,
    filename: sanitizeFilename(client.name, "ovpn"),
    ovpn: syncedOvpn,
  });
});

router.get("/:serverId/ovpn/clients/:clientId/download", async (req, res) => {
  const serverId = parseServerId(req.params.serverId);
  if (!serverId) {
    res.status(400).json({ error: "Некорректный ID сервера" });
    return;
  }
  const server = getServer(serverId);
  if (!server) {
    res.status(404).json({ error: "Сервер не найден" });
    return;
  }
  const client = getOvpnClient(req.params.clientId);
  if (!client || client.server_id !== serverId) {
    res.status(404).json({ error: "Клиент OpenVPN не найден" });
    return;
  }

  let syncedOvpn: string | null;
  try {
    syncedOvpn = await resolveOvpnClientConfigText(server, client);
  } catch (e) {
    res.status(502).json({ error: e instanceof Error ? e.message : String(e) });
    return;
  }
  if (!syncedOvpn) {
    res.status(404).json({ error: "Профиль .ovpn недоступен — перевыпустите клиента" });
    return;
  }

  const filename = sanitizeFilename(client.name, "ovpn");
  const asciiName = filename.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_") || "openvpn.ovpn";
  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
  );
  res.setHeader("Cache-Control", "no-store");
  res.send(syncedOvpn);
});

export default router;
