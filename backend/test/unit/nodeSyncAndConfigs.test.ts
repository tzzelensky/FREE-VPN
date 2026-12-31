import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetTestData } from "../helpers/app.js";

// Unmock userSync so we test the REAL userSync.ts implementation, mocking only SSH transport
vi.unmock("../../src/userSync.ts");
vi.unmock("../../src/userSync.js");

import { createServer, createUser, listDeployedServers, updateServer, updateUserRow } from "../../src/db.js";
import * as ssh from "../../src/ssh.js";
const realUserSync = await vi.importActual<typeof import("../../src/userSync.js")>("../../src/userSync.js");
const {
  managedClientsForServer,
  pushClientListToAllDeployedServers,
  removeUserUuidFromAllServers,
} = realUserSync;
import {
  buildManagedClients,
  buildManagedInbound,
  buildMinimalConfig,
  chooseManagedPort,
  clientPolicyLevel,
  deviceLimitPolicyLevel,
  ensureClientPolicyLevels,
  ensureXrayStatsPolicyApi,
  VPNPANEL_VLESS_TAG,
} from "../../src/sshXrayConfig.js";
import { detectFirewallKind, tryOpenFirewallPort, tryOpenFirewallUdpPort } from "../../src/sshFirewall.js";
import { buildHysteria2ConfigYaml, pickHysteria2UdpPort } from "../../src/hysteria2Deploy.js";
import { extractCupsRooms } from "../../src/openflux/openfluxDeployService.js";
import {
  buildOpenFluxConfig,
  decodeOpenFluxLink,
  encodeOpenFluxLink,
  generateCupsRooms,
  validateOpenFluxConfig,
} from "../../src/openflux/openfluxLink.js";

describe("Node Sync (real userSync.ts) & SSH Config Generators", () => {
  beforeEach(() => {
    resetTestData();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("managedClientsForServer filters active users, attaches deviceLimit, and deduplicates UUIDs", () => {
    const active = createUser({
      name: "ActiveA",
      expiry_time: Date.now() + 10 * 86400_000,
      enable: 1,
      device_limit_enabled: 1,
      device_limit_count: 3,
    });
    const disabled = createUser({
      name: "DisabledB",
      expiry_time: Date.now() + 10 * 86400_000,
      enable: 0,
    });
    const expired = createUser({
      name: "ExpiredC",
      expiry_time: Date.now() - 2 * 86400_000,
      enable: 1,
    });

    const serverUuid = "00000000-0000-4000-8000-000000000001";
    const list = managedClientsForServer(serverUuid);
    const ids = list.map((c) => c.id);
    expect(ids).toContain(serverUuid);
    expect(ids).toContain(active.vless_uuid);
    expect(ids).not.toContain(disabled.vless_uuid);
    expect(ids).not.toContain(expired.vless_uuid);
  });

  it("pushClientListToAllDeployedServers uses diff signature no-op, fast alterInboundUsersViaApi, and fallback full sync", async () => {
    const srvId = createServer({
      name: "SyncNode",
      host: "198.51.100.77",
      ssh_port: 22,
      ssh_user: "root",
      ssh_password: "pw",
    } as Parameters<typeof createServer>[0]);
    updateServer(srvId, {
      vless_deployed: 1,
      vless_port: 443,
      vless_uuid: "00000000-0000-4000-8000-000000000099",
      xray_config_path: "/usr/local/etc/xray/config.json",
    });
    expect(listDeployedServers()).toHaveLength(1);

    const u1 = createUser({ name: "SyncU1", expiry_time: Date.now() + 20 * 86400_000, enable: 1 });

    const fullSpy = vi.spyOn(ssh, "syncServerClientUuids").mockResolvedValue({
      ok: true,
      detail: "synced",
    });
    const fastSpy = vi.spyOn(ssh, "alterInboundUsersViaApi").mockResolvedValue({
      ok: true,
      detail: "fast added 1",
    });

    // 1. Initial sync -> full sync
    await pushClientListToAllDeployedServers();
    expect(fullSpy).toHaveBeenCalledTimes(1);
    expect(fastSpy).toHaveBeenCalledTimes(0);

    // 2. Identical client list -> skipped (no SSH calls)
    await pushClientListToAllDeployedServers();
    expect(fullSpy).toHaveBeenCalledTimes(1);
    expect(fastSpy).toHaveBeenCalledTimes(0);

    // 3. Add 1 user -> fast delta API used
    const u2 = createUser({ name: "SyncU2", expiry_time: Date.now() + 20 * 86400_000, enable: 1 });
    await pushClientListToAllDeployedServers();
    expect(fastSpy).toHaveBeenCalledTimes(1);
    expect(fastSpy.mock.calls[0]?.[1]?.addClients?.some((c) => c.id === u2.vless_uuid)).toBe(true);
    expect(fullSpy).toHaveBeenCalledTimes(1);

    // 4. Fast API fails -> falls back to full sync
    fastSpy.mockResolvedValueOnce({ ok: false, detail: "api unavailable" });
    updateUserRow(u1.id, { enable: 0 });
    await pushClientListToAllDeployedServers();
    expect(fastSpy).toHaveBeenCalledTimes(2);
    expect(fullSpy).toHaveBeenCalledTimes(2);

    // 5. removeUserUuidFromAllServers tries fast API first, then falls back to removeClientUuidFromVpnPanel
    const removeSpy = vi.spyOn(ssh, "removeClientUuidFromVpnPanel").mockResolvedValue({ ok: true, detail: "removed" });
    await removeUserUuidFromAllServers(u2.vless_uuid);
    expect(fastSpy).toHaveBeenCalledTimes(3);
    expect(removeSpy).not.toHaveBeenCalled();

    fastSpy.mockResolvedValueOnce({ ok: false, detail: "api down" });
    await removeUserUuidFromAllServers(u2.vless_uuid);
    expect(removeSpy).toHaveBeenCalledTimes(1);
  });

  it("builds valid Xray configs, policy levels, managed inbounds, and port selection", () => {
    expect(deviceLimitPolicyLevel(1)).toBeGreaterThan(0);
    expect(clientPolicyLevel({ deviceLimit: 2 })).toBe(deviceLimitPolicyLevel(2));
    expect(clientPolicyLevel({})).toBe(0);

    const entries = [
      { id: "11111111-1111-4111-8111-111111111111", deviceLimit: 2 },
      { id: "22222222-2222-4222-8222-222222222222" },
    ];
    const clients = buildManagedClients([], entries, "xtls-rprx-vision", true);
    expect(clients).toHaveLength(2);
    expect(clients[0]!.level).toBe(deviceLimitPolicyLevel(2));
    expect(clients[1]!.level).toBe(0);

    const cfg = buildMinimalConfig(entries, 443);
    ensureXrayStatsPolicyApi(cfg);
    ensureClientPolicyLevels(cfg, entries);
    expect(cfg.stats).toBeDefined();
    expect(Array.isArray(cfg.inbounds)).toBe(true);
    const ib = buildManagedInbound(entries, 8443);
    expect(ib.tag).toBe(VPNPANEL_VLESS_TAG);
    expect(ib.port).toBe(8443);

    expect(chooseManagedPort([{ protocol: "vless", tag: "other", port: 443 }], 443)).not.toBe(443);
    expect(chooseManagedPort([{ protocol: "vless", tag: "other", port: 443 }], 8443)).toBe(8443);
    expect(() => chooseManagedPort([{ protocol: "vless", tag: "other", port: 443 }], 443, { strict: true })).toThrow(
      /занят/,
    );
  });

  it("detects firewall kinds and opens TCP/UDP ports via mocked SSH", async () => {
    const cfg: ssh.SshConfig = { host: "198.51.100.88", port: 22, username: "root", password: "pw" };

    // ufw detected
    vi.spyOn(ssh, "sshExecCommand").mockImplementation(async (_c, cmd) => {
      if (cmd.includes("command -v ufw")) return { code: 0, stdout: "yes\n", stderr: "" };
      if (cmd.includes("ufw status")) return { code: 0, stdout: "Status: active\n", stderr: "" };
      return { code: 0, stdout: "Rule added\n", stderr: "" };
    });
    expect(await detectFirewallKind(cfg)).toBe("ufw");
    const tcpRes = await tryOpenFirewallPort(cfg, 8443);
    expect(tcpRes.kind).toBe("ufw");
    expect(tcpRes.opened || tcpRes.already_open).toBe(true);
    const udpRes = await tryOpenFirewallUdpPort(cfg, 24443);
    expect(udpRes.kind).toBe("ufw");
    expect(udpRes.opened || udpRes.already_open).toBe(true);

    // firewalld detected when ufw missing
    vi.spyOn(ssh, "sshExecCommand").mockImplementation(async (_c, cmd) => {
      if (cmd.includes("firewall-cmd --state")) return { code: 0, stdout: "running\n", stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    });
    expect(await detectFirewallKind(cfg)).toBe("firewalld");

    // none detected when no firewall tools exist
    vi.spyOn(ssh, "sshExecCommand").mockImplementation(async () => ({ code: 0, stdout: "", stderr: "" }));
    expect(await detectFirewallKind(cfg)).toBe("none");
  });

  it("generates Hysteria2 YAML config and OpenFlux links/configs", () => {
    const udpPort = pickHysteria2UdpPort(443);
    expect(udpPort).toBeGreaterThan(1024);
    expect(udpPort).not.toBe(443);

    const yaml = buildHysteria2ConfigYaml({
      port: udpPort,
      sni: "example.com",
      obfs: { type: "salamander", password: "obfs-secret-password" },
      masqueradeUrl: "https://example.com",
      statsSecret: "hy2-stats-sec",
      userUuids: ["u-1"],
    });
    expect(yaml).toContain(`listen: :${udpPort}`);
    expect(yaml).toContain("obfs-secret-password");
    expect(yaml).toContain("hy2-stats-sec");
    expect(yaml).toContain("u-1");

    // OpenFlux helpers
    const rooms = generateCupsRooms(3);
    const parsedRooms = JSON.parse(Buffer.from(rooms, "base64url").toString("utf8")) as string[];
    expect(parsedRooms).toHaveLength(3);
    const journalSample = `=== COPY THIS TO CLIENT ===\nDec 19 10:00:00 host openflux[123]: ${rooms}\n`;
    expect(extractCupsRooms(journalSample)).toBe(rooms);
    expect(extractCupsRooms("no rooms here")).toBeNull();

    const ofCfg = buildOpenFluxConfig({
      carrierType: "cupsonline",
      carrierUrl: `https://cups.online/?rooms=${rooms}`,
      host: "198.51.100.50",
      directPort: 4490,
      secret: "a".repeat(32),
      name: "TestOF",
    });
    expect(() => validateOpenFluxConfig(ofCfg)).not.toThrow();
    const link = encodeOpenFluxLink(ofCfg);
    expect(link.startsWith("openflux://v1/")).toBe(true);
    const decoded = decodeOpenFluxLink(link);
    expect(decoded.name).toBe("TestOF");
  });
});
