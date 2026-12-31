import { execFileSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { x25519 } from "@noble/curves/ed25519";
import {
  allocateNextWgClientIp,
  makeOvpnCommonName,
  normalizeRouterDns,
  normalizeRouterMtu,
  normalizeRouterPort,
  normalizeWgInterface,
  parseIpv4Slash24,
} from "../../src/db/routers.ts";
import * as sshMod from "../../src/ssh.ts";
import {
  buildWgClientConfig,
  buildWgServerConfig,
  generateWgKeypair,
  generateWgPresharedKey,
  openRouterFirewallPort,
  parseDefaultInterface,
  parseListeningPortConflict,
  parseWgDumpOutput,
  preflightRouterServer,
} from "../../src/sshWireguard.ts";
import {
  applyOvpnTelegramBypass,
  buildInlineOvpnClientConfig,
  buildOvpnIssueClientCommand,
  buildOvpnPkiInitCommand,
  buildOvpnRevokeClientCommand,
  buildOvpnServerConfig,
  parseOvpnStatusV2,
  patchOvpnRemote,
} from "../../src/sshOpenvpn.ts";

describe("WireGuard & OpenVPN router helpers (unit)", () => {
  it("generateWgKeypair produces valid X25519 WireGuard base64 keys matching @noble/curves", () => {
    const kp = generateWgKeypair();
    const privBytes = Buffer.from(kp.privateKey, "base64");
    const pubBytes = Buffer.from(kp.publicKey, "base64");
    expect(privBytes.length).toBe(32);
    expect(pubBytes.length).toBe(32);
    const derived = Buffer.from(x25519.getPublicKey(privBytes)).toString("base64");
    expect(derived).toBe(kp.publicKey);
    const psk = generateWgPresharedKey();
    expect(Buffer.from(psk, "base64").length).toBe(32);
  });

  it("allocateNextWgClientIp allocates .2..254 sequentially, skips used IPs and rejects exhausted/invalid subnets", () => {
    expect(allocateNextWgClientIp("10.66.66.0/24", [])).toBe("10.66.66.2/32");
    expect(allocateNextWgClientIp("10.66.66.0/24", ["10.66.66.2/32", "10.66.66.4/32"])).toBe("10.66.66.3/32");
    // Игнорирует адреса из других подсетей
    expect(allocateNextWgClientIp("10.66.66.0/24", ["10.99.99.2/32"])).toBe("10.66.66.2/32");

    // Переполнение подсети (все 253 слота .2..254 заняты)
    const full: string[] = [];
    for (let i = 2; i <= 254; i++) full.push(`10.66.66.${i}/32`);
    expect(() => allocateNextWgClientIp("10.66.66.0/24", full)).toThrow(/закончились свободные IP/);

    // Некорректные подсети
    expect(() => allocateNextWgClientIp("127.0.0.0/24", [])).toThrow();
    expect(() => allocateNextWgClientIp("10.66.66.0/16", [])).toThrow();
    expect(() => allocateNextWgClientIp("not-a-subnet", [])).toThrow();
  });

  it("normalizes router params safely", () => {
    expect(normalizeWgInterface("wg0")).toBe("wg0");
    expect(normalizeWgInterface("bad;rm -rf")).toBe("wg0");
    expect(normalizeRouterPort(51820, 51820)).toBe(51820);
    expect(normalizeRouterPort(0, 51820)).toBe(51820);
    expect(normalizeRouterPort(99999, 1194)).toBe(1194);
    expect(normalizeRouterMtu(1280, 1420)).toBe(1280);
    expect(normalizeRouterMtu(500, 1420)).toBe(1420);
    expect(normalizeRouterDns("1.1.1.1, bad, 8.8.8.8", "1.1.1.1")).toBe("1.1.1.1, 8.8.8.8");
    expect(parseIpv4Slash24("10.66.66.0/24")).toEqual({
      prefix: "10.66.66",
      cidr: "10.66.66.0/24",
      serverIp: "10.66.66.1",
    });
  });

  it("parseWgDumpOutput parses interface + peers with handshake online threshold (180s)", () => {
    const now = 1_700_000_500;
    const dump = [
      "SERVERPRIVKEY=\tSERVERPUBKEY=\t51820\toff",
      `PEER1PUB=\tPSK1=\t198.51.100.146:41234\t10.66.66.2/32\t${now - 45}\t123456\t654321\t25`,
      `PEER2PUB=\t(none)\t198.51.100.147:51234\t10.66.66.3/32\t${now - 181}\t1000\t2000\toff`,
      "PEER3PUB=\t(none)\t(none)\t10.66.66.4/32\t0\t0\t0\t25",
    ].join("\n");

    const parsed = parseWgDumpOutput(dump, "wg0", now);
    expect(parsed.active).toBe(true);
    expect(parsed.server_public_key).toBe("SERVERPUBKEY=");
    expect(parsed.listen_port).toBe(51820);
    expect(parsed.peers).toHaveLength(3);

    expect(parsed.peers[0]).toMatchObject({
      public_key: "PEER1PUB=",
      has_preshared_key: true,
      endpoint: "198.51.100.146:41234",
      handshake_age_sec: 45,
      rx_bytes: 123456,
      tx_bytes: 654321,
      persistent_keepalive: 25,
      online: true,
    });
    expect(parsed.peers[1]).toMatchObject({
      public_key: "PEER2PUB=",
      has_preshared_key: false,
      handshake_age_sec: 181,
      persistent_keepalive: null,
      online: false,
    });
    expect(parsed.peers[2]).toMatchObject({
      public_key: "PEER3PUB=",
      endpoint: null,
      latest_handshake: 0,
      handshake_age_sec: null,
      online: false,
    });

    expect(parseWgDumpOutput("", "wg0", now).active).toBe(false);
  });

  it("buildWgServerConfig emits scoped NAT/FORWARD rules and never flushes iptables", () => {
    const conf = buildWgServerConfig({
      serverPrivateKey: "SRV_PRIV",
      subnet: "10.66.66.0/24",
      port: 51820,
      extIface: "eth0",
      mtu: 1360,
      peers: [
        { public_key: "PUB1", preshared_key: "PSK1", client_ip: "10.66.66.2/32", enabled: true },
        { public_key: "PUB_DISABLED", client_ip: "10.66.66.3/32", enabled: false },
      ],
    });
    expect(conf).toContain("Address = 10.66.66.1/24");
    expect(conf).toContain("ListenPort = 51820");
    expect(conf).toContain("MTU = 1360");
    expect(conf).toContain("POSTROUTING -s 10.66.66.0/24 -o eth0 -j MASQUERADE");
    expect(conf).not.toContain("iptables -F");
    expect(conf).toContain("PublicKey = PUB1");
    expect(conf).toContain("PresharedKey = PSK1");
    expect(conf).not.toContain("PUB_DISABLED");
  });

  it("buildWgClientConfig generates standard .conf and structured Cudy fields", () => {
    const res = buildWgClientConfig({
      privateKey: "CLI_PRIV",
      clientIp: "10.66.66.2/32",
      dns: "1.1.1.1, 8.8.8.8",
      mtu: 1280,
      serverPublicKey: "SRV_PUB",
      serverHost: "203.0.113.5",
      serverPort: 51820,
      allowedIps: "0.0.0.0/0",
      persistentKeepalive: 25,
      presharedKey: "PSK_VAL",
    });

    expect(res.conf).toContain("[Interface]");
    expect(res.conf).toContain("PrivateKey = CLI_PRIV");
    expect(res.conf).toContain("Address = 10.66.66.2/32");
    expect(res.conf).toContain("MTU = 1280");
    expect(res.conf).toContain("PresharedKey = PSK_VAL");
    expect(res.conf).toContain("Endpoint = 203.0.113.5:51820");
    expect(res.conf).toContain("PersistentKeepalive = 25");

    expect(res.cudy).toEqual({
      privateKey: "CLI_PRIV",
      address: "10.66.66.2/32",
      dns: "1.1.1.1, 8.8.8.8",
      mtu: 1280,
      serverPublicKey: "SRV_PUB",
      endpoint: "203.0.113.5:51820",
      allowedIps: "0.0.0.0/0",
      persistentKeepalive: 25,
      presharedKey: "PSK_VAL",
    });
  });

  it("parseDefaultInterface and parseListeningPortConflict detect iface and busy ports", () => {
    expect(parseDefaultInterface("default via 192.0.2.1 dev ens3 proto static onlink\n")).toBe("ens3");
    expect(parseDefaultInterface("")).toBe("");

    const ssUdp = [
      'UNCONN 0 0 0.0.0.0:36712 0.0.0.0:* users:(("hysteria",pid=101,fd=5))',
      'UNCONN 0 0 0.0.0.0:51820 0.0.0.0:* users:(("custom-daemon",pid=202,fd=3))',
    ].join("\n");
    expect(parseListeningPortConflict(ssUdp, 51820)).toContain("custom-daemon");
    expect(parseListeningPortConflict(ssUdp, 51820, ["custom-daemon"])).toBeNull();
    expect(parseListeningPortConflict(ssUdp, 51821)).toBeNull();
  });

  it("builds OpenVPN TCP server & inline .ovpn client configs and parses status-v2", () => {
    const srv = buildOvpnServerConfig({ port: 1194, subnet: "10.67.67.0/24", dns: "1.1.1.1, 8.8.8.8" });
    expect(srv).toContain("port 1194");
    expect(srv).toContain("proto tcp-server");
    expect(srv).toContain("cipher AES-128-GCM");
    expect(srv).toContain("server 10.67.67.0 255.255.255.0");
    expect(srv).toContain('push "dhcp-option DNS 1.1.1.1"');

    const ovpn = buildInlineOvpnClientConfig({
      serverHost: "203.0.113.5",
      serverPort: 1194,
      caCert: "-----BEGIN CERTIFICATE-----\nCA\n-----END CERTIFICATE-----",
      clientCert: "-----BEGIN CERTIFICATE-----\nCERT\n-----END CERTIFICATE-----",
      clientKey: "-----BEGIN " + "PRIVATE KEY-----\nKEY\n-----END PRIVATE KEY-----",
      tlsCryptKey: "-----BEGIN OpenVPN Static key V1-----\nTA\n-----END OpenVPN Static key V1-----",
    });
    expect(ovpn).toContain("proto tcp-client");
    expect(ovpn).toContain("remote 203.0.113.5 1194");
    expect(ovpn).toContain("<ca>");
    expect(ovpn).toContain("<cert>");
    expect(ovpn).toContain("<key>");
    expect(ovpn).toContain("<tls-crypt>");

    const statusRaw = [
      "TITLE,OpenVPN 2.6",
      "HEADER,CLIENT_LIST,Common Name,Real Address,Virtual Address,Virtual IPv6 Address,Bytes Received,Bytes Sent,Connected Since,Connected Since (time_t)",
      "CLIENT_LIST,panel-cudy-1a2b,198.51.100.146:55000,10.67.67.2,,50000,120000,2026-11-30 12:00:00,1796040000",
      "CLIENT_LIST,UNDEF,1.2.3.4:1234,,,0,0,2026-11-30 12:00:00,1796040000",
    ].join("\n");
    const clients = parseOvpnStatusV2(statusRaw);
    expect(clients).toHaveLength(1);
    expect(clients[0]).toEqual({
      common_name: "panel-cudy-1a2b",
      real_address: "198.51.100.146:55000",
      virtual_address: "10.67.67.2",
      rx_bytes: 50000,
      tx_bytes: 120000,
      connected_since: "2026-11-30 12:00:00",
    });

    const cn = makeOvpnCommonName("Cudy Дом #1!", []);
    expect(cn).toMatch(/^[a-z0-9-]+$/);
    expect(cn.length).toBeLessThanOrEqual(48);

    const patched = patchOvpnRemote(ovpn, "198.51.100.7", 8443);
    expect(patched).toContain("remote 198.51.100.7 8443");
    expect(patched).not.toContain("remote 203.0.113.5 1194");

    const ovpnTg = buildInlineOvpnClientConfig({
      serverHost: "203.0.113.5",
      serverPort: 1195,
      caCert: "-----BEGIN CERTIFICATE-----\nCA\n-----END CERTIFICATE-----",
      clientCert: "-----BEGIN CERTIFICATE-----\nCERT\n-----END CERTIFICATE-----",
      clientKey: "-----BEGIN " + "PRIVATE KEY-----\nKEY\n-----END PRIVATE KEY-----",
      tlsCryptKey: "-----BEGIN OpenVPN Static key V1-----\nTA\n-----END OpenVPN Static key V1-----",
      telegramBypass: true,
    });
    expect(ovpnTg).toContain("route-nopull");
    expect(ovpnTg).toContain("route 91.108.4.0 255.255.252.0");
    expect(ovpnTg).toContain("route 95.161.64.0 255.255.240.0");
    expect(ovpnTg).toContain("tcp-nodelay");
    expect(applyOvpnTelegramBypass(ovpn, true)).toContain("route-nopull");
    const stripped = applyOvpnTelegramBypass(ovpnTg, false);
    expect(stripped).not.toContain("route-nopull");
    expect(stripped).toContain("<ca>");
    expect(stripped).toContain("<tls-crypt>");
  });

  it("all generated OpenVPN shell scripts pass POSIX sh -n syntax validation", () => {
    const scripts = [
      buildOvpnPkiInitCommand(),
      buildOvpnIssueClientCommand("panel-cudy-1a2b3c"),
      buildOvpnRevokeClientCommand("panel-cudy-1a2b3c"),
    ];
    for (const script of scripts) {
      expect(() => execFileSync("sh", ["-n"], { input: script, stdio: ["pipe", "pipe", "pipe"] })).not.toThrow();
      expect(script).not.toContain("then &&");
      expect(script).not.toContain("&& fi");
    }
  });

  it("buildWgServerConfig inserts scoped FORWARD rules at position 1", () => {
    const conf = buildWgServerConfig({
      serverPrivateKey: "SRV_PRIV",
      subnet: "10.66.66.0/24",
      port: 51820,
      extIface: "eth0",
    });
    expect(conf).toContain("iptables -I FORWARD 1 -i %i -j ACCEPT");
    expect(conf).toContain("iptables -I FORWARD 1 -o %i -m conntrack --ctstate RELATED,ESTABLISHED -j ACCEPT");
  });

  it("openRouterFirewallPort NEVER enables inactive ufw and preflight ignores own kernel wg0 UDP socket", async () => {
    const executed: string[] = [];
    const spy = vi.spyOn(sshMod, "sshExecCommand").mockImplementation(async (_cfg, cmd) => {
      executed.push(cmd);
      if (cmd.includes("ufw status")) return { stdout: "Status: inactive\n", stderr: "", code: 0 };
      if (cmd.includes("firewall-cmd --state")) return { stdout: "", stderr: "", code: 0 };
      if (cmd.includes("iptables -L INPUT")) {
        return { stdout: "Chain INPUT (policy ACCEPT)\n", stderr: "", code: 0 };
      }
      if (cmd.includes("cat /etc/os-release")) return { stdout: 'ID=ubuntu\nPRETTY_NAME="Ubuntu 24.04"\n', stderr: "", code: 0 };
      if (cmd.includes("ip -4 route show default")) return { stdout: "default via 192.0.2.1 dev eth0\n", stderr: "", code: 0 };
      if (cmd.includes("ss -Hlunp")) return { stdout: "UNCONN 0 0 0.0.0.0:51820 0.0.0.0:*\n", stderr: "", code: 0 };
      if (cmd.includes("wg show 'wg0' listen-port")) return { stdout: "51820\n", stderr: "", code: 0 };
      if (cmd.includes("systemctl is-active")) return { stdout: "active\n", stderr: "", code: 0 };
      return { stdout: "", stderr: "", code: 0 };
    });

    try {
      const dummyCfg = { host: "203.0.113.1", port: 22, username: "root" } as sshMod.SshConfig;

      const fw = await openRouterFirewallPort(dummyCfg, 51820, "udp");
      expect(fw.opened).toBe(true);
      expect(fw.already_open).toBe(true);
      expect(fw.kind).toBe("iptables");
      expect(executed.some((c) => c.includes("ufw --force enable") || c.includes("ufw allow"))).toBe(false);

      const pf = await preflightRouterServer(dummyCfg, "udp", 51820, ["wireguard", "wg0"], "wg0");
      expect(pf.port_conflict).toBeNull();
      expect(pf.ext_iface).toBe("eth0");
      expect(pf.firewall).toBe("iptables");
    } finally {
      spy.mockRestore();
    }
  });
});
