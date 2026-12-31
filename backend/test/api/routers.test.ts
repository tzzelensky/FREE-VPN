import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import { createServer, type ServerRow } from "../../src/db.ts";

// Мокаем только SSH-вызовы, оставляя чистые билдеры и парсеры настоящими
vi.mock("../../src/sshWireguard.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/sshWireguard.ts")>();
  return {
    ...actual,
    deployWireguardOnServer: vi.fn(async (_cfg, opts) => ({
      iface: opts?.iface ?? "wg0",
      port: opts?.port ?? 51820,
      subnet: opts?.subnet ?? "10.66.66.0/24",
      ext_iface: "eth0",
      server_public_key: "SRV_PUB_KEY_TEST_123456789012345678901234=",
      dns: opts?.dns ?? "1.1.1.1, 8.8.8.8",
      mtu: opts?.mtu ?? 1420,
      firewall: {
        kind: "ufw",
        opened: true,
        already_open: false,
        detail: "ok",
        manual_command: "ufw allow 51820/udp",
        cloud_security_group_hint: null,
      },
      preflight: {
        os_id: "debian",
        os_pretty: "Debian 12",
        ext_iface: "eth0",
        firewall: "ufw",
        port_conflict: null,
        xray_active_before: true,
      },
      xray_active_after: true,
    })),
    syncWgPeerHot: vi.fn(async () => undefined),
    getWireguardStatus: vi.fn(async () => ({
      active: true,
      iface: "wg0",
      server_public_key: "SRV_PUB_KEY_TEST_123456789012345678901234=",
      listen_port: 51820,
      peers: [],
    })),
    uninstallWireguardOnServer: vi.fn(async () => undefined),
  };
});

vi.mock("../../src/sshOpenvpn.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/sshOpenvpn.ts")>();
  return {
    ...actual,
    deployOpenvpnTcpOnServer: vi.fn(async (_cfg, opts) => ({
      port: opts?.port ?? 1194,
      subnet: opts?.subnet ?? "10.67.67.0/24",
      ext_iface: "eth0",
      dns: opts?.dns ?? "1.1.1.1, 8.8.8.8",
      firewall: {
        kind: "ufw",
        opened: true,
        already_open: false,
        detail: "ok",
        manual_command: "ufw allow 1194/tcp",
        cloud_security_group_hint: null,
      },
      preflight: {
        os_id: "debian",
        os_pretty: "Debian 12",
        ext_iface: "eth0",
        firewall: "ufw",
        port_conflict: null,
        xray_active_before: true,
      },
      xray_active_after: true,
    })),
    issueOpenvpnClientOnServer: vi.fn(async (_cfg, params) =>
      actual.buildInlineOvpnClientConfig({
        serverHost: params.serverHost,
        serverPort: params.serverPort,
        caCert: "-----BEGIN CERTIFICATE-----\nCA\n-----END CERTIFICATE-----",
        clientCert: "-----BEGIN CERTIFICATE-----\nCERT\n-----END CERTIFICATE-----",
        clientKey: "-----BEGIN PRIVATE KEY-----\nKEY\n-----END PRIVATE KEY-----",
        tlsCryptKey: "-----BEGIN OpenVPN Static key V1-----\nTA\n-----END OpenVPN Static key V1-----",
        telegramBypass: params.telegramBypass,
      }),
    ),
    revokeOpenvpnClientOnServer: vi.fn(async () => undefined),
    getOpenvpnTcpStatus: vi.fn(async () => ({
      active: true,
      clients: [],
    })),
    uninstallOpenvpnTcpOnServer: vi.fn(async () => undefined),
  };
});

function seedServer(): number {
  return createServer({
    name: "DE-Router-Node",
    country_code: "DE",
    host: "203.0.113.42",
    ssh_port: 22,
    ssh_user: "root",
    ssh_password_enc: "",
    vless_port: 443,
    vless_uuid: null,
    xray_config_path: null,
    sub_port: 443,
    sub_network: "tcp",
    sub_security: "reality",
    sub_type: "",
    sub_host: "",
    sub_path: "",
    sub_sni: "www.example.com",
    sub_fp: "chrome",
    sub_alpn: "",
    sub_allow_insecure: 0,
    sub_reality_pbk: "",
    sub_reality_sid: "",
    sub_reality_spx: "/",
    subscription_settings: null,
    subscription_settings_custom: 0,
    vless_deployed: 1,
    vless_in_subscriptions: 1,
    hysteria2_deployed: 0,
    hysteria2_in_subscriptions: 0,
    hysteria2_port: 36712,
    hysteria2_sni: "",
    hysteria2_stats_secret: "",
    hysteria2_config_path: null,
    hysteria2_cert_sha256: "",
    experimental_only: 0,
    last_ssh_ok: 1,
    last_error: null,
  } as Omit<ServerRow, "id" | "updated_at">);
}

describe("Routers API (/api/routers)", () => {
  beforeEach(() => {
    resetTestData();
  });

  it("rejects unauthenticated requests with 401", async () => {
    const app = getTestApp();
    expect((await request(app).get("/api/routers/servers")).status).toBe(401);
    expect((await request(app).post("/api/routers/1/wg/deploy")).status).toBe(401);
    expect((await request(app).get("/api/routers/1/wg/peers")).status).toBe(401);
    expect((await request(app).post("/api/routers/1/ovpn/deploy")).status).toBe(401);
  });

  it("handles WireGuard full lifecycle (deploy -> peers CRUD -> config -> status -> uninstall)", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);
    const serverId = seedServer();

    // Список серверов до деплоя
    const list0 = await agent.get("/api/routers/servers").expect(200);
    expect(list0.body.servers).toHaveLength(1);
    expect(list0.body.servers[0]).toMatchObject({
      id: serverId,
      wg_deployed: false,
      ovpn_deployed: false,
    });

    // Нельзя создать пир до деплоя WireGuard
    await agent
      .post(`/api/routers/${serverId}/wg/peers`)
      .send({ name: "Cudy Дом" })
      .expect(400);

    // Некорректная подсеть при деплое -> 400
    await agent
      .post(`/api/routers/${serverId}/wg/deploy`)
      .send({ subnet: "127.0.0.0/24" })
      .expect(400);

    // Деплой WireGuard
    const dep = await agent
      .post(`/api/routers/${serverId}/wg/deploy`)
      .send({ port: 51820, subnet: "10.66.66.0/24", dns: "1.1.1.1, 8.8.8.8", mtu: 1360 })
      .expect(200);
    expect(dep.body.ok).toBe(true);
    expect(dep.body.server.wg_deployed).toBe(true);
    expect(dep.body.server.wg_mtu).toBe(1360);
    expect(dep.body.xray_active_after).toBe(true);

    // Создание 2 пиров (проверяем авто-IP .2 и .3)
    const p1 = await agent
      .post(`/api/routers/${serverId}/wg/peers`)
      .send({ name: "Cudy Дом", use_preshared_key: true })
      .expect(201);
    expect(p1.body.peer.client_ip).toBe("10.66.66.2/32");
    expect(p1.body.peer.has_preshared_key).toBe(true);
    expect(p1.body.peer.private_key_enc).toBeUndefined();
    expect(p1.body.config.conf).toContain("Address = 10.66.66.2/32");
    expect(p1.body.config.cudy.endpoint).toBe("203.0.113.42:51820");
    expect(p1.body.config.cudy.mtu).toBe(1360);

    const p2 = await agent
      .post(`/api/routers/${serverId}/wg/peers`)
      .send({ name: "Keenetic Офис", mtu: 1280, use_preshared_key: false })
      .expect(201);
    expect(p2.body.peer.client_ip).toBe("10.66.66.3/32");
    expect(p2.body.peer.mtu).toBe(1280);

    // Пустое имя -> 400
    await agent.post(`/api/routers/${serverId}/wg/peers`).send({ name: "   " }).expect(400);

    // Список пиров не утекает приватные ключи
    const peersRes = await agent.get(`/api/routers/${serverId}/wg/peers`).expect(200);
    expect(peersRes.body.peers).toHaveLength(2);
    expect(peersRes.body.peers[0].private_key_enc).toBeUndefined();

    // PATCH: отключение и смена MTU
    const patchRes = await agent
      .patch(`/api/routers/${serverId}/wg/peers/${p1.body.peer.id}`)
      .send({ enabled: false, mtu: 1280, name: "Cudy Квартира" })
      .expect(200);
    expect(patchRes.body.peer.enabled).toBe(false);
    expect(patchRes.body.peer.mtu).toBe(1280);
    expect(patchRes.body.peer.name).toBe("Cudy Квартира");

    // Некорректный MTU -> 400
    await agent
      .patch(`/api/routers/${serverId}/wg/peers/${p1.body.peer.id}`)
      .send({ mtu: 900 })
      .expect(400);

    // GET config расшифровывает приватный ключ и отражает новый MTU
    const cfgRes = await agent
      .get(`/api/routers/${serverId}/wg/peers/${p1.body.peer.id}/config`)
      .expect(200);
    expect(cfgRes.body.conf).toContain("MTU = 1280");
    expect(cfgRes.body.cudy.privateKey.length).toBeGreaterThan(20);
    expect(cfgRes.body.cudy.presharedKey.length).toBeGreaterThan(20);

    // GET download отдаёт файл .conf как attachment
    const dlWg = await agent
      .get(`/api/routers/${serverId}/wg/peers/${p1.body.peer.id}/download`)
      .expect(200);
    expect(dlWg.headers["content-disposition"]).toMatch(/attachment; filename=".*\.conf"/);
    const wgText = Buffer.isBuffer(dlWg.body) ? dlWg.body.toString("utf8") : String(dlWg.text ?? "");
    expect(wgText).toContain("[Interface]");
    expect(wgText).toContain("MTU = 1280");

    // GET status
    const stRes = await agent.get(`/api/routers/${serverId}/wg/status`).expect(200);
    expect(stRes.body.status.active).toBe(true);

    // DELETE peer
    await agent.delete(`/api/routers/${serverId}/wg/peers/${p2.body.peer.id}`).expect(200);
    const peersAfter = await agent.get(`/api/routers/${serverId}/wg/peers`).expect(200);
    expect(peersAfter.body.peers).toHaveLength(1);

    // DELETE WireGuard
    const uninst = await agent.delete(`/api/routers/${serverId}/wg?purgePeers=1`).expect(200);
    expect(uninst.body.server.wg_deployed).toBe(false);
    expect(uninst.body.server.wg_peers_count).toBe(0);
  });

  it("handles OpenVPN TCP full lifecycle (deploy -> clients CRUD -> .ovpn -> status -> uninstall)", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);
    const serverId = seedServer();

    // До деплоя клиента создать нельзя
    await agent
      .post(`/api/routers/${serverId}/ovpn/clients`)
      .send({ name: "Cudy Резерв" })
      .expect(400);

    // Деплой OpenVPN TCP
    const dep = await agent
      .post(`/api/routers/${serverId}/ovpn/deploy`)
      .send({ port: 1194, subnet: "10.67.67.0/24", dns: "1.1.1.1" })
      .expect(200);
    expect(dep.body.server.ovpn_deployed).toBe(true);
    expect(dep.body.server.ovpn_port).toBe(1194);

    // Выпуск клиента без обхода TG
    const cl = await agent
      .post(`/api/routers/${serverId}/ovpn/clients`)
      .send({ name: "Cudy Резерв" })
      .expect(201);
    expect(cl.body.client.common_name).toMatch(/^panel-/);
    expect(cl.body.client.telegram_bypass).toBe(false);
    expect(cl.body.ovpn).toContain("proto tcp-client");
    expect(cl.body.ovpn).toContain("<tls-crypt>");
    expect(cl.body.ovpn).not.toContain("route-nopull");

    // Выпуск клиента с обходом только для TG
    const clTg = await agent
      .post(`/api/routers/${serverId}/ovpn/clients`)
      .send({ name: "Cudy TG", telegram_bypass: true })
      .expect(201);
    expect(clTg.body.client.telegram_bypass).toBe(true);
    expect(clTg.body.ovpn).toContain("route-nopull");
    expect(clTg.body.ovpn).toContain("route 91.108.4.0 255.255.252.0");
    expect(clTg.body.ovpn).toContain("route 95.161.64.0 255.255.240.0");

    // Переключение режима обхода TG через PATCH и проверка /config
    const patchedTg = await agent
      .patch(`/api/routers/${serverId}/ovpn/clients/${clTg.body.client.id}`)
      .send({ telegram_bypass: false })
      .expect(200);
    expect(patchedTg.body.client.telegram_bypass).toBe(false);
    const cfgAfterUnpatch = await agent
      .get(`/api/routers/${serverId}/ovpn/clients/${clTg.body.client.id}/config`)
      .expect(200);
    expect(cfgAfterUnpatch.body.ovpn).not.toContain("route-nopull");

    await agent
      .patch(`/api/routers/${serverId}/ovpn/clients/${cl.body.client.id}`)
      .send({ telegram_bypass: true })
      .expect(200);

    // Скачивание конфига
    const cfg = await agent
      .get(`/api/routers/${serverId}/ovpn/clients/${cl.body.client.id}/config`)
      .expect(200);
    expect(cfg.body.filename).toMatch(/\.ovpn$/);
    expect(cfg.body.ovpn).toContain("<ca>");
    expect(cfg.body.ovpn).toContain("remote 203.0.113.42 1194");

    // Редеплой OpenVPN на новый TCP-порт — скачиваемый .ovpn автоматически подтягивает новый порт
    await agent
      .post(`/api/routers/${serverId}/ovpn/deploy`)
      .send({ port: 8443, subnet: "10.67.67.0/24", dns: "1.1.1.1" })
      .expect(200);
    const cfgAfterPort = await agent
      .get(`/api/routers/${serverId}/ovpn/clients/${cl.body.client.id}/config`)
      .expect(200);
    expect(cfgAfterPort.body.ovpn).toContain("remote 203.0.113.42 8443");
    expect(cfgAfterPort.body.ovpn).not.toContain("remote 203.0.113.42 1194");

    // GET download отдаёт файл .ovpn как attachment с новым портом и сохранённым route-nopull
    const dlOvpn = await agent
      .get(`/api/routers/${serverId}/ovpn/clients/${cl.body.client.id}/download`)
      .expect(200);
    expect(dlOvpn.headers["content-disposition"]).toMatch(/attachment; filename=".*\.ovpn"/);
    const ovpnText = Buffer.isBuffer(dlOvpn.body) ? dlOvpn.body.toString("utf8") : String(dlOvpn.text ?? "");
    expect(ovpnText).toContain("remote 203.0.113.42 8443");
    expect(ovpnText).toContain("route-nopull");
    expect(ovpnText).toContain("<ca>");

    // Статус
    const st = await agent.get(`/api/routers/${serverId}/ovpn/status`).expect(200);
    expect(st.body.status.active).toBe(true);

    // Отзыв и удаление клиентов
    await agent.delete(`/api/routers/${serverId}/ovpn/clients/${cl.body.client.id}`).expect(200);
    await agent.delete(`/api/routers/${serverId}/ovpn/clients/${clTg.body.client.id}`).expect(200);
    const listAfter = await agent.get(`/api/routers/${serverId}/ovpn/clients`).expect(200);
    expect(listAfter.body.clients).toHaveLength(0);

    // Удаление OpenVPN TCP
    const uninst = await agent.delete(`/api/routers/${serverId}/ovpn`).expect(200);
    expect(uninst.body.server.ovpn_deployed).toBe(false);
  });

  it("returns 400/404 for invalid or unknown serverId", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);
    await agent.get("/api/routers/abc/wg/peers").expect(400);
    await agent.get("/api/routers/99999/wg/peers").expect(404);
    await agent.get("/api/routers/99999/ovpn/clients").expect(404);
  });
});
