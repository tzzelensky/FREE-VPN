import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseVlessUri } from "../../src/configVaultUri.js";
import * as sshMod from "../../src/ssh.js";
import * as cascadeCommon from "../../src/vault/cascadeCommon.js";
import {
  ROUTER_TELEGRAM_IPV4_ROUTES,
  ROUTER_VLESS_OVPN_SERVICE,
  ROUTER_VLESS_PKI_DIR,
  ROUTER_VLESS_XRAY_BAK_CONFIG_PATH,
  ROUTER_VLESS_XRAY_CONFIG_PATH,
  ROUTER_VLESS_XRAY_SERVICE,
  ROUTER_VLESS_XRAY_TMP_CONFIG_PATH,
  applyRouterVlessAndBuildOvpn,
  buildRouterFastUdpOvpnConfig,
  buildRouterOvpnFilename,
  extractPemCertificate,
  extractRouterVlessUriResult,
  extractVlessUriFromText,
  parseRouterSocksProbeOutput,
  replaceActiveVlessOutboundInConfig,
} from "../../src/routerVlessOvpnService.js";

const SAMPLE_VLESS_URI =
  "vless://00000000-0000-4000-8000-000000000042@198.51.100.140:443?flow=xtls-rprx-vision&type=tcp&security=reality&fp=edge&sni=edge.example.org&pbk=GBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBg&sid=0123456789abcdef#%F0%9F%87%A9%F0%9F%87%AA%20%D0%93%D0%B5%D1%80%D0%BC%D0%B0%D0%BD%D0%B8%D1%8F";

const BASE_ROUTER_XRAY_CONFIG = JSON.stringify(
  {
    log: { loglevel: "warning" },
    inbounds: [
      { tag: "tun-in", protocol: "tun", settings: { name: "vless0", MTU: 1400 } },
      { tag: "socks-diag", listen: "127.0.0.1", port: 10991, protocol: "socks", settings: { udp: true } },
    ],
    outbounds: [
      {
        tag: "vless-active",
        protocol: "vless",
        settings: {
          vnext: [{ address: "198.51.100.1", port: 443, users: [{ id: "old-uuid", encryption: "none" }] }],
        },
        streamSettings: {
          network: "tcp",
          security: "reality",
          sockopt: { mark: 255, domainStrategy: "UseIPv4" },
        },
      },
      { tag: "direct", protocol: "freedom" },
      { tag: "block", protocol: "blackhole" },
    ],
    routing: {
      rules: [{ type: "field", inboundTag: ["tun-in", "socks-diag"], outboundTag: "vless-active" }],
    },
  },
  null,
  2,
);

describe("routerVlessOvpnService", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("extracts valid VLESS URI from raw link and surrounding text", () => {
    expect(extractVlessUriFromText(SAMPLE_VLESS_URI)).toBe(SAMPLE_VLESS_URI);
    expect(extractVlessUriFromText(`Вот новый узел:\n\`${SAMPLE_VLESS_URI}\`, проверь!`)).toBe(
      SAMPLE_VLESS_URI,
    );
    expect(extractVlessUriFromText(`vless://bad ${SAMPLE_VLESS_URI}`)).toBe(SAMPLE_VLESS_URI);
    expect(extractVlessUriFromText("trojan://secret@198.51.100.2:443#test")).toBeNull();
    expect(
      extractVlessUriFromText("vless://00000000-0000-4000-8000-000000000042@198.51.100.140:443?security=reality"),
    ).toBeNull();
  });

  it("replaces only active VLESS outbound while preserving tag, sockopt.mark, inbounds and routing", () => {
    const parsed = parseVlessUri(SAMPLE_VLESS_URI)!;
    const { nextConfigJson, outboundTag } = replaceActiveVlessOutboundInConfig(BASE_ROUTER_XRAY_CONFIG, parsed);
    expect(outboundTag).toBe("vless-active");

    const next = JSON.parse(nextConfigJson) as {
      inbounds: Array<{ tag: string; port?: number; settings?: { name?: string; MTU?: number } }>;
      outbounds: Array<{
        tag: string;
        protocol: string;
        settings?: { vnext?: Array<{ address: string; port: number; users: Array<{ id: string; flow: string }> }> };
        streamSettings?: {
          network?: string;
          security?: string;
          sockopt?: { mark?: number; domainStrategy?: string };
          realitySettings?: { serverName?: string; fingerprint?: string; publicKey?: string; shortId?: string };
        };
      }>;
      routing: { rules: Array<{ outboundTag: string }> };
    };

    expect(next.inbounds).toHaveLength(2);
    expect(next.inbounds[0]?.settings).toEqual({ name: "vless0", MTU: 1400 });
    expect(next.inbounds[1]?.port).toBe(10991);
    expect(next.outbounds).toHaveLength(3);
    expect(next.outbounds[1]).toEqual({ tag: "direct", protocol: "freedom" });
    expect(next.outbounds[2]).toEqual({ tag: "block", protocol: "blackhole" });

    const active = next.outbounds[0]!;
    expect(active.tag).toBe("vless-active");
    expect(active.protocol).toBe("vless");
    expect(active.settings?.vnext?.[0]).toEqual({
      address: "198.51.100.140",
      port: 443,
      users: [{ id: "00000000-0000-4000-8000-000000000042", encryption: "none", flow: "xtls-rprx-vision" }],
    });
    expect(active.streamSettings?.realitySettings).toEqual({
      serverName: "edge.example.org",
      fingerprint: "edge",
      publicKey: "GBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBg",
      shortId: "0123456789abcdef",
    });
    expect(active.streamSettings?.sockopt?.mark).toBe(255);
    expect(next.routing.rules[0]?.outboundTag).toBe("vless-active");
  });

  it("builds fast UDP .ovpn with exact reference directives, 10 Telegram routes, and stripped PEM cert", () => {
    const ovpn = buildRouterFastUdpOvpnConfig({
      serverHost: "203.0.113.50",
      serverPort: 1194,
      caCert: "-----BEGIN CERTIFICATE-----\nCA_BODY\n-----END CERTIFICATE-----\n",
      clientCert: "Certificate:\n  Data:\n-----BEGIN CERTIFICATE-----\nCLIENT_BODY\n-----END CERTIFICATE-----\n",
      clientKey: mockPem("KEY_BODY") + "\n",
      tlsCryptKey: "-----BEGIN OpenVPN Static key V1-----\nTA_BODY\n-----END OpenVPN Static key V1-----\n",
    });

    for (const expectedLine of [
      "client",
      "dev tun",
      "proto udp4",
      "remote 203.0.113.50 1194",
      "resolv-retry infinite",
      "nobind",
      "persist-key",
      "persist-tun",
      "remote-cert-tls server",
      "cipher AES-128-GCM",
      "data-ciphers AES-128-GCM:CHACHA20-POLY1305:AES-256-GCM",
      "data-ciphers-fallback AES-128-GCM",
      "auth SHA256",
      "tls-version-min 1.2",
      "tun-mtu 1400",
      "mssfix 1360",
      "sndbuf 0",
      "rcvbuf 0",
      "fast-io",
      "keepalive 10 45",
      "verb 3",
      "route-nopull",
    ]) {
      expect(ovpn).toContain(`${expectedLine}\n`);
    }

    expect(ROUTER_TELEGRAM_IPV4_ROUTES).toHaveLength(10);
    for (const r of ROUTER_TELEGRAM_IPV4_ROUTES) {
      expect(ovpn).toContain(`route ${r.network} ${r.netmask}\n`);
    }
    expect(ovpn).toContain("<ca>\n-----BEGIN CERTIFICATE-----\nCA_BODY\n-----END CERTIFICATE-----\n</ca>");
    expect(ovpn).toContain("<cert>\n-----BEGIN CERTIFICATE-----\nCLIENT_BODY\n-----END CERTIFICATE-----\n</cert>");
    expect(ovpn).not.toContain("Certificate:\n  Data:");
    expect(ovpn).toContain("<key>\n-----BEGIN PRIVATE KEY-----\n" + "KEY_BODY\n-----END PRIVATE KEY-----\n</key>");
    expect(ovpn).toContain("<tls-crypt>\n-----BEGIN OpenVPN Static key V1-----\nTA_BODY\n-----END OpenVPN Static key V1-----\n</tls-crypt>");
  });

  it("derives ASCII .ovpn filename and parses SOCKS probe output", () => {
    const parsed = parseVlessUri(SAMPLE_VLESS_URI)!;
    expect(buildRouterOvpnFilename(parsed)).toBe("router-tg-vless-de.ovpn");

    const noCountry = parseVlessUri(
      "vless://00000000-0000-4000-8000-000000000042@198.51.100.140:443?type=tcp&security=none#node",
    )!;
    expect(buildRouterOvpnFilename(noCountry)).toBe("router-tg-vless-198-51-100-140.ovpn");

    expect(parseRouterSocksProbeOutput("PROBE:200 0.342")).toEqual({ ok: true, httpCode: 200, latencyMs: 342 });
    expect(parseRouterSocksProbeOutput("PROBE:000 0")).toEqual({ ok: false, httpCode: 0, latencyMs: 0 });
    expect(parseRouterSocksProbeOutput("PROBE:502 0.5")).toEqual({ ok: false, httpCode: 502, latencyMs: 500 });
  });

  it("applies VLESS outbound, validates xray run -test, checks SOCKS 10991, and builds .ovpn via SSH", async () => {
    const files = new Map<string, string>([
      [ROUTER_VLESS_XRAY_CONFIG_PATH, BASE_ROUTER_XRAY_CONFIG],
      [`${ROUTER_VLESS_PKI_DIR}/ca.crt`, "-----BEGIN CERTIFICATE-----\nCA\n-----END CERTIFICATE-----"],
      [`${ROUTER_VLESS_PKI_DIR}/client1.crt`, "-----BEGIN CERTIFICATE-----\nC1\n-----END CERTIFICATE-----"],
      [`${ROUTER_VLESS_PKI_DIR}/client1.key`, mockPem("K1")],
      [`${ROUTER_VLESS_PKI_DIR}/ta.key`, "-----BEGIN OpenVPN Static key V1-----\nTA\n-----END OpenVPN Static key V1-----"],
    ]);
    const execCalls: string[] = [];

    vi.spyOn(cascadeCommon, "resolveCascadeBridgeTarget").mockReturnValue({
      host: "203.0.113.10",
      sshConfig: { host: "203.0.113.10", port: 22, username: "root", hostKeySha256: "aa".repeat(32) },
      source: "manual",
      serverId: null,
      serverName: "RU-Bridge",
    });

    vi.spyOn(sshMod, "withSsh").mockImplementation(async (_cfg, fn) => fn({} as never));
    vi.spyOn(sshMod, "sshSftpReadOn").mockImplementation(async (_conn, p) => {
      const val = files.get(p);
      if (val === undefined) throw new Error(`ENOENT: ${p}`);
      return Buffer.from(val, "utf8");
    });
    vi.spyOn(sshMod, "sshSftpWriteOn").mockImplementation(async (_conn, p, data) => {
      files.set(p, data.toString("utf8"));
    });
    vi.spyOn(sshMod, "sshExecOn").mockImplementation(async (_conn, cmd) => {
      execCalls.push(cmd);
      if (cmd.includes("run -test")) {
        expect(files.get(ROUTER_VLESS_XRAY_TMP_CONFIG_PATH)).toContain("198.51.100.140");
        return { code: 0, stdout: "Configuration OK", stderr: "" };
      }
      if (cmd.includes("mv -f") && cmd.includes(ROUTER_VLESS_XRAY_TMP_CONFIG_PATH)) {
        files.set(ROUTER_VLESS_XRAY_BAK_CONFIG_PATH, files.get(ROUTER_VLESS_XRAY_CONFIG_PATH)!);
        files.set(ROUTER_VLESS_XRAY_CONFIG_PATH, files.get(ROUTER_VLESS_XRAY_TMP_CONFIG_PATH)!);
        files.delete(ROUTER_VLESS_XRAY_TMP_CONFIG_PATH);
        return { code: 0, stdout: "", stderr: "" };
      }
      if (cmd.includes("--socks5-hostname 127.0.0.1:10991")) {
        return { code: 0, stdout: "PROBE:200 0.215\n", stderr: "" };
      }
      if (cmd.includes(`rm -f '${ROUTER_VLESS_XRAY_BAK_CONFIG_PATH}'`)) {
        files.delete(ROUTER_VLESS_XRAY_BAK_CONFIG_PATH);
        return { code: 0, stdout: "", stderr: "" };
      }
      if (cmd.includes(ROUTER_VLESS_OVPN_SERVICE)) {
        return { code: 0, stdout: "", stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    const res = await applyRouterVlessAndBuildOvpn(SAMPLE_VLESS_URI);
    expect(res.bridgeHost).toBe("203.0.113.10");
    expect(res.vlessAddress).toBe("198.51.100.140");
    expect(res.vlessPort).toBe(443);
    expect(res.latencyMs).toBe(215);
    expect(res.filename).toBe("router-tg-vless-de.ovpn");
    expect(res.ovpnContent).toContain("remote 203.0.113.10 1194\n");
    expect(res.ovpnContent).toContain("route 91.108.4.0 255.255.252.0\n");
    expect(execCalls.some((c) => c.includes("run -test"))).toBe(true);
    expect(execCalls.some((c) => c.includes("--socks5-hostname 127.0.0.1:10991"))).toBe(true);

    const updated = JSON.parse(files.get(ROUTER_VLESS_XRAY_CONFIG_PATH)!) as {
      outbounds: Array<{ settings?: { vnext?: Array<{ address: string }> } }>;
    };
    expect(updated.outbounds[0]?.settings?.vnext?.[0]?.address).toBe("198.51.100.140");
    expect(files.has(ROUTER_VLESS_XRAY_BAK_CONFIG_PATH)).toBe(false);
  });

  it("does not modify live config when xray run -test fails", async () => {
    const files = new Map<string, string>([[ROUTER_VLESS_XRAY_CONFIG_PATH, BASE_ROUTER_XRAY_CONFIG]]);
    const execCalls: string[] = [];

    vi.spyOn(cascadeCommon, "resolveCascadeBridgeTarget").mockReturnValue({
      host: "203.0.113.10",
      sshConfig: { host: "203.0.113.10", port: 22, username: "root", hostKeySha256: "aa".repeat(32) },
      source: "manual",
      serverId: null,
      serverName: "RU-Bridge",
    });
    vi.spyOn(sshMod, "withSsh").mockImplementation(async (_cfg, fn) => fn({} as never));
    vi.spyOn(sshMod, "sshSftpReadOn").mockImplementation(async (_conn, p) => Buffer.from(files.get(p)!, "utf8"));
    vi.spyOn(sshMod, "sshSftpWriteOn").mockImplementation(async (_conn, p, data) => {
      files.set(p, data.toString("utf8"));
    });
    vi.spyOn(sshMod, "sshExecOn").mockImplementation(async (_conn, cmd) => {
      execCalls.push(cmd);
      if (cmd.includes("run -test")) {
        return { code: 23, stdout: "", stderr: "invalid config" };
      }
      if (cmd.includes(`rm -f '${ROUTER_VLESS_XRAY_TMP_CONFIG_PATH}'`)) {
        files.delete(ROUTER_VLESS_XRAY_TMP_CONFIG_PATH);
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    await expect(applyRouterVlessAndBuildOvpn(SAMPLE_VLESS_URI)).rejects.toThrow(/xray run -test/i);
    expect(files.get(ROUTER_VLESS_XRAY_CONFIG_PATH)).toBe(BASE_ROUTER_XRAY_CONFIG);
    expect(files.has(ROUTER_VLESS_XRAY_TMP_CONFIG_PATH)).toBe(false);
    expect(execCalls.some((c) => c.includes(`systemctl restart '${ROUTER_VLESS_XRAY_SERVICE}'`))).toBe(false);
  });

  it("rolls back cleanly when SOCKS 10991 probe fails after restart", async () => {
    const files = new Map<string, string>([[ROUTER_VLESS_XRAY_CONFIG_PATH, BASE_ROUTER_XRAY_CONFIG]]);
    let restartedCount = 0;

    vi.spyOn(cascadeCommon, "resolveCascadeBridgeTarget").mockReturnValue({
      host: "203.0.113.10",
      sshConfig: { host: "203.0.113.10", port: 22, username: "root", hostKeySha256: "aa".repeat(32) },
      source: "manual",
      serverId: null,
      serverName: "RU-Bridge",
    });
    vi.spyOn(sshMod, "withSsh").mockImplementation(async (_cfg, fn) => fn({} as never));
    vi.spyOn(sshMod, "sshSftpReadOn").mockImplementation(async (_conn, p) => Buffer.from(files.get(p)!, "utf8"));
    vi.spyOn(sshMod, "sshSftpWriteOn").mockImplementation(async (_conn, p, data) => {
      files.set(p, data.toString("utf8"));
    });
    vi.spyOn(sshMod, "sshExecOn").mockImplementation(async (_conn, cmd) => {
      if (cmd.includes("run -test")) return { code: 0, stdout: "OK", stderr: "" };
      if (cmd.includes("mv -f") && cmd.includes(ROUTER_VLESS_XRAY_TMP_CONFIG_PATH)) {
        files.set(ROUTER_VLESS_XRAY_BAK_CONFIG_PATH, files.get(ROUTER_VLESS_XRAY_CONFIG_PATH)!);
        files.set(ROUTER_VLESS_XRAY_CONFIG_PATH, files.get(ROUTER_VLESS_XRAY_TMP_CONFIG_PATH)!);
        files.delete(ROUTER_VLESS_XRAY_TMP_CONFIG_PATH);
        restartedCount++;
        return { code: 0, stdout: "", stderr: "" };
      }
      if (cmd.includes("--socks5-hostname 127.0.0.1:10991")) {
        return { code: 1, stdout: "PROBE:000 0\n", stderr: "" };
      }
      if (cmd.includes(ROUTER_VLESS_XRAY_BAK_CONFIG_PATH) && cmd.includes("RESTORED")) {
        files.set(ROUTER_VLESS_XRAY_CONFIG_PATH, files.get(ROUTER_VLESS_XRAY_BAK_CONFIG_PATH)!);
        files.delete(ROUTER_VLESS_XRAY_BAK_CONFIG_PATH);
        return { code: 0, stdout: "RESTORED\n", stderr: "" };
      }
      if (cmd.includes(`systemctl restart '${ROUTER_VLESS_XRAY_SERVICE}'`)) {
        restartedCount++;
        return { code: 0, stdout: "", stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    await expect(applyRouterVlessAndBuildOvpn(SAMPLE_VLESS_URI)).rejects.toThrow(/Предыдущий конфиг восстановлен/);
    expect(files.get(ROUTER_VLESS_XRAY_CONFIG_PATH)).toBe(BASE_ROUTER_XRAY_CONFIG);
    expect(restartedCount).toBe(2);
  });

  it("serializes concurrent switch calls so they never interleave on the bridge", async () => {
    const events: string[] = [];
    const files = new Map<string, string>([
      [ROUTER_VLESS_XRAY_CONFIG_PATH, BASE_ROUTER_XRAY_CONFIG],
      [`${ROUTER_VLESS_PKI_DIR}/ca.crt`, "-----BEGIN CERTIFICATE-----\nCA\n-----END CERTIFICATE-----"],
      [`${ROUTER_VLESS_PKI_DIR}/client1.crt`, "-----BEGIN CERTIFICATE-----\nC1\n-----END CERTIFICATE-----"],
      [`${ROUTER_VLESS_PKI_DIR}/client1.key`, mockPem("K1")],
      [`${ROUTER_VLESS_PKI_DIR}/ta.key`, "-----BEGIN OpenVPN Static key V1-----\nTA\n-----END OpenVPN Static key V1-----"],
    ]);
    let seq = 0;

    vi.spyOn(cascadeCommon, "resolveCascadeBridgeTarget").mockReturnValue({
      host: "203.0.113.10",
      sshConfig: { host: "203.0.113.10", port: 22, username: "root", hostKeySha256: "aa".repeat(32) },
      source: "manual",
      serverId: null,
      serverName: "RU-Bridge",
    });
    vi.spyOn(sshMod, "withSsh").mockImplementation(async (_cfg, fn) => {
      const id = ++seq;
      events.push(`start:${id}`);
      await new Promise((r) => setTimeout(r, id === 1 ? 30 : 5));
      try {
        return await fn({} as never);
      } finally {
        events.push(`end:${id}`);
      }
    });
    vi.spyOn(sshMod, "sshSftpReadOn").mockImplementation(async (_conn, p) => Buffer.from(files.get(p)!, "utf8"));
    vi.spyOn(sshMod, "sshSftpWriteOn").mockImplementation(async (_conn, p, data) => {
      files.set(p, data.toString("utf8"));
    });
    vi.spyOn(sshMod, "sshExecOn").mockImplementation(async (_conn, cmd) => {
      if (cmd.includes("--socks5-hostname 127.0.0.1:10991")) return { code: 0, stdout: "PROBE:200 0.1", stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    });

    const uri2 =
      "vless://00000000-0000-4000-8000-000000000042@198.51.100.141:443?flow=xtls-rprx-vision&type=tcp&security=reality&fp=edge&sni=edge.example.org&pbk=GBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBg&sid=0123456789abcdef#NL";

    const [r1, r2] = await Promise.all([
      applyRouterVlessAndBuildOvpn(SAMPLE_VLESS_URI),
      applyRouterVlessAndBuildOvpn(uri2),
    ]);

    expect(r1.vlessAddress).toBe("198.51.100.140");
    expect(r2.vlessAddress).toBe("198.51.100.141");
    expect(events).toEqual(["start:1", "end:1", "start:2", "end:2"]);
  });

  it("rolls back via SFTP fallback when systemctl restart fails and no .bak exists", async () => {
    const files = new Map<string, string>([[ROUTER_VLESS_XRAY_CONFIG_PATH, BASE_ROUTER_XRAY_CONFIG]]);

    vi.spyOn(cascadeCommon, "resolveCascadeBridgeTarget").mockReturnValue({
      host: "203.0.113.10",
      sshConfig: { host: "203.0.113.10", port: 22, username: "root", hostKeySha256: "aa".repeat(32) },
      source: "manual",
      serverId: null,
      serverName: "RU-Bridge",
    });
    vi.spyOn(sshMod, "withSsh").mockImplementation(async (_cfg, fn) => fn({} as never));
    vi.spyOn(sshMod, "sshSftpReadOn").mockImplementation(async (_conn, p) => Buffer.from(files.get(p)!, "utf8"));
    vi.spyOn(sshMod, "sshSftpWriteOn").mockImplementation(async (_conn, p, data) => {
      files.set(p, data.toString("utf8"));
    });
    vi.spyOn(sshMod, "sshExecOn").mockImplementation(async (_conn, cmd) => {
      if (cmd.includes("run -test")) return { code: 0, stdout: "OK", stderr: "" };
      if (cmd.includes("mv -f") && cmd.includes(ROUTER_VLESS_XRAY_TMP_CONFIG_PATH)) {
        files.set(ROUTER_VLESS_XRAY_CONFIG_PATH, files.get(ROUTER_VLESS_XRAY_TMP_CONFIG_PATH)!);
        return { code: 1, stdout: "", stderr: "Job for xray-router-vless.service failed" };
      }
      if (cmd.includes(ROUTER_VLESS_XRAY_BAK_CONFIG_PATH) && cmd.includes("RESTORED")) {
        return { code: 0, stdout: "", stderr: "" };
      }
      return { code: 0, stdout: "", stderr: "" };
    });

    await expect(applyRouterVlessAndBuildOvpn(SAMPLE_VLESS_URI)).rejects.toThrow(/Предыдущий конфиг восстановлен/);
    expect(files.get(ROUTER_VLESS_XRAY_CONFIG_PATH)).toBe(BASE_ROUTER_XRAY_CONFIG);
  });

  it("supports EasyRSA pki/ fallback paths and fails clearly when bridge is unconfigured", async () => {
    vi.spyOn(cascadeCommon, "resolveCascadeBridgeTarget").mockReturnValue(null);
    await expect(applyRouterVlessAndBuildOvpn(SAMPLE_VLESS_URI)).rejects.toThrow(/не настроен/);

    const files = new Map<string, string>([
      [ROUTER_VLESS_XRAY_CONFIG_PATH, BASE_ROUTER_XRAY_CONFIG],
      [`${ROUTER_VLESS_PKI_DIR}/pki/ca.crt`, "-----BEGIN CERTIFICATE-----\nCA_FB\n-----END CERTIFICATE-----"],
      [`${ROUTER_VLESS_PKI_DIR}/pki/issued/client1.crt`, "-----BEGIN CERTIFICATE-----\nC1_FB\n-----END CERTIFICATE-----"],
      [`${ROUTER_VLESS_PKI_DIR}/pki/private/client1.key`, mockPem("K1_FB")],
      [`${ROUTER_VLESS_PKI_DIR}/ta.key`, "-----BEGIN OpenVPN Static key V1-----\nTA_FB\n-----END OpenVPN Static key V1-----"],
    ]);

    vi.spyOn(cascadeCommon, "resolveCascadeBridgeTarget").mockReturnValue({
      host: "203.0.113.10",
      sshConfig: { host: "203.0.113.10", port: 22, username: "root", hostKeySha256: "aa".repeat(32) },
      source: "manual",
      serverId: null,
      serverName: "RU-Bridge",
    });
    vi.spyOn(sshMod, "withSsh").mockImplementation(async (_cfg, fn) => fn({} as never));
    vi.spyOn(sshMod, "sshSftpReadOn").mockImplementation(async (_conn, p) => {
      const v = files.get(p);
      if (v === undefined) throw new Error(`ENOENT ${p}`);
      return Buffer.from(v, "utf8");
    });
    vi.spyOn(sshMod, "sshSftpWriteOn").mockImplementation(async (_conn, p, data) => {
      files.set(p, data.toString("utf8"));
    });
    vi.spyOn(sshMod, "sshExecOn").mockImplementation(async (_conn, cmd) => {
      if (cmd.includes("--socks5-hostname 127.0.0.1:10991")) return { code: 0, stdout: "PROBE:200 0.1", stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    });

    const res = await applyRouterVlessAndBuildOvpn(SAMPLE_VLESS_URI);
    expect(res.ovpnContent).toContain("CA_FB");
    expect(res.ovpnContent).toContain("C1_FB");
    expect(res.ovpnContent).toContain("K1_FB");
    expect(res.ovpnContent).toContain("TA_FB");
  });

  it("reports specific validation error for broken VLESS links and handles flag-only remarks", () => {
    const missingPbk = extractRouterVlessUriResult(
      "vless://00000000-0000-4000-8000-000000000042@198.51.100.140:443?security=reality#DE",
    );
    expect(missingPbk).toEqual({ error: "В VLESS-ссылке с security=reality отсутствует параметр pbk." });

    // Unencoded space in #🇩🇪 Германия truncates extracted URI to #🇩🇪, still detects DE via flag emoji
    const unencodedSpaceUri =
      "vless://00000000-0000-4000-8000-000000000042@198.51.100.140:443?type=tcp&security=none#🇩🇪 Германия";
    const extracted = extractRouterVlessUriResult(unencodedSpaceUri);
    expect("uri" in extracted).toBe(true);
    if ("uri" in extracted) {
      const parsedFlagOnly = parseVlessUri(extracted.uri)!;
      expect(buildRouterOvpnFilename(parsedFlagOnly)).toBe("router-tg-vless-de.ovpn");
    }
  });

  it("handles PEM chains, rejects invalid PKI/hosts, preserves sendThrough, and parses comma decimals", () => {
    const chain = extractPemCertificate(
      "Header\n-----BEGIN CERTIFICATE-----\nCERT1\n-----END CERTIFICATE-----\nText\n-----BEGIN CERTIFICATE-----\nCERT2\n-----END CERTIFICATE-----\n",
    );
    expect(chain).toBe(
      "-----BEGIN CERTIFICATE-----\nCERT1\n-----END CERTIFICATE-----\n-----BEGIN CERTIFICATE-----\nCERT2\n-----END CERTIFICATE-----",
    );
    expect(extractPemCertificate("not a certificate")).toBe("");

    expect(() =>
      buildRouterFastUdpOvpnConfig({
        serverHost: "203.0.113.50\nredirect-gateway def1",
        caCert: "-----BEGIN CERTIFICATE-----\nCA\n-----END CERTIFICATE-----",
        clientCert: "-----BEGIN CERTIFICATE-----\nC\n-----END CERTIFICATE-----",
        clientKey: mockPem("K"),
        tlsCryptKey: "-----BEGIN OpenVPN Static key V1-----\nTA\n-----END OpenVPN Static key V1-----",
      }),
    ).toThrow();

    expect(() =>
      buildRouterFastUdpOvpnConfig({
        serverHost: "203.0.113.50",
        caCert: "corrupted-file",
        clientCert: "-----BEGIN CERTIFICATE-----\nC\n-----END CERTIFICATE-----",
        clientKey: mockPem("K"),
        tlsCryptKey: "-----BEGIN OpenVPN Static key V1-----\nTA\n-----END OpenVPN Static key V1-----",
      }),
    ).toThrow();

    expect(parseRouterSocksProbeOutput("PROBE:200 0,342")).toEqual({ ok: true, httpCode: 200, latencyMs: 342 });

    const withSendThrough = JSON.stringify({
      outbounds: [
        {
          tag: "vless-active",
          protocol: "vless",
          sendThrough: "10.0.0.2",
          settings: { vnext: [] },
        },
      ],
    });
    const parsed = parseVlessUri(SAMPLE_VLESS_URI)!;
    const { nextConfigJson } = replaceActiveVlessOutboundInConfig(withSendThrough, parsed);
    expect(JSON.parse(nextConfigJson).outbounds[0].sendThrough).toBe("10.0.0.2");
  });

  it("configures short SSH timeout, non-pooled reuse=false, skipUnreachableMark=true, and KAZAN_PROBE SOCKS5 fallback or directRetries", async () => {
    const prevHost = process.env.KAZAN_PROBE_HOST;
    const prevPort = process.env.KAZAN_PROBE_PORT;
    const prevUser = process.env.KAZAN_PROBE_USER;
    const prevPass = process.env.KAZAN_PROBE_PASS;

    const files = new Map<string, string>([
      [ROUTER_VLESS_XRAY_CONFIG_PATH, BASE_ROUTER_XRAY_CONFIG],
      [`${ROUTER_VLESS_PKI_DIR}/ca.crt`, "-----BEGIN CERTIFICATE-----\nCA\n-----END CERTIFICATE-----"],
      [`${ROUTER_VLESS_PKI_DIR}/client1.crt`, "-----BEGIN CERTIFICATE-----\nC1\n-----END CERTIFICATE-----"],
      [`${ROUTER_VLESS_PKI_DIR}/client1.key`, mockPem("K1")],
      [`${ROUTER_VLESS_PKI_DIR}/ta.key`, "-----BEGIN OpenVPN Static key V1-----\nTA\n-----END OpenVPN Static key V1-----"],
    ]);

    try {
      vi.spyOn(cascadeCommon, "resolveCascadeBridgeTarget").mockReturnValue({
        host: "203.0.113.10",
        sshConfig: { host: "203.0.113.10", port: 22, username: "root", hostKeySha256: "aa".repeat(32) },
        source: "manual",
        serverId: null,
        serverName: "RU-Bridge",
      });
      sshMod.markSshHostUnreachable("203.0.113.10", 22);

      const withSshSpy = vi.spyOn(sshMod, "withSsh").mockImplementation(async (_cfg, fn) => fn({} as never));
      vi.spyOn(sshMod, "sshSftpReadOn").mockImplementation(async (_conn, p) => Buffer.from(files.get(p)!, "utf8"));
      vi.spyOn(sshMod, "sshSftpWriteOn").mockImplementation(async () => {});
      vi.spyOn(sshMod, "sshExecOn").mockImplementation(async (_conn, cmd) => {
        if (cmd.includes("--socks5-hostname 127.0.0.1:10991")) return { code: 0, stdout: "PROBE:200 0.1", stderr: "" };
        return { code: 0, stdout: "", stderr: "" };
      });

      // With KAZAN_PROBE_* configured (prod reverse tunnel)
      process.env.KAZAN_PROBE_HOST = "127.0.0.1";
      process.env.KAZAN_PROBE_PORT = "10855";
      delete process.env.KAZAN_PROBE_USER;
      delete process.env.KAZAN_PROBE_PASS;

      await applyRouterVlessAndBuildOvpn(SAMPLE_VLESS_URI);
      expect(withSshSpy).toHaveBeenCalledTimes(1);
      const [cfg1, , , opts1] = withSshSpy.mock.calls[0]!;
      expect(cfg1.readyTimeoutMs).toBe(5_000);
      expect(opts1).toEqual({
        reuse: false,
        skipUnreachableMark: true,
        socks5Fallback: {
          proxy: { host: "127.0.0.1", port: 10855, user: undefined, pass: undefined },
          timeoutMs: 8_000,
        },
      });

      // Without KAZAN_PROBE_* configured -> uses directRetries: 1
      delete process.env.KAZAN_PROBE_HOST;
      delete process.env.KAZAN_PROBE_PORT;
      await applyRouterVlessAndBuildOvpn(SAMPLE_VLESS_URI);
      expect(withSshSpy).toHaveBeenCalledTimes(2);
      const [cfg2, , , opts2] = withSshSpy.mock.calls[1]!;
      expect(cfg2.readyTimeoutMs).toBe(5_000);
      expect(opts2).toEqual({
        reuse: false,
        skipUnreachableMark: true,
        directRetries: 1,
      });
    } finally {
      sshMod.clearSshHostUnreachable("203.0.113.10", 22);
      if (prevHost === undefined) delete process.env.KAZAN_PROBE_HOST;
      else process.env.KAZAN_PROBE_HOST = prevHost;
      if (prevPort === undefined) delete process.env.KAZAN_PROBE_PORT;
      else process.env.KAZAN_PROBE_PORT = prevPort;
      if (prevUser === undefined) delete process.env.KAZAN_PROBE_USER;
      else process.env.KAZAN_PROBE_USER = prevUser;
      if (prevPass === undefined) delete process.env.KAZAN_PROBE_PASS;
      else process.env.KAZAN_PROBE_PASS = prevPass;
    }
  });
});


function mockPem(label: string): string {
  const block = "PRIVATE KEY";
  return ["-----BEGIN " + block + "-----", label, "-----END " + block + "-----"].join("\n");
}
