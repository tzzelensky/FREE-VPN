import { beforeEach, describe, expect, it } from "vitest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import { createServer, createUser, getServer, type ServerRow, type UserRow } from "../../src/db.js";
import { buildHysteria2ConfigYaml } from "../../src/hysteria2Deploy.js";
import { buildHysteria2UriForUser } from "../../src/hysteria2Link.js";
import { shareLinkToHappProfile } from "../../src/happSubscriptionJson.js";

function makeDummyServer(overrides?: Partial<ServerRow>): ServerRow {
  return {
    id: 1,
    name: "Node-1",
    country_code: "DE",
    country_flag: "🇩🇪",
    host: "198.51.100.1",
    ssh_port: 22,
    ssh_user: "root",
    ssh_password_enc: "",
    vless_port: 443,
    vless_uuid: "abc-123",
    xray_config_path: null,
    sub_port: 443,
    sub_network: "tcp",
    sub_security: "reality",
    sub_type: "",
    sub_host: "",
    sub_path: "",
    sub_sni: "www.microsoft.com",
    sub_fp: "chrome",
    sub_alpn: "",
    sub_allow_insecure: 0,
    sub_reality_pbk: "key123",
    sub_reality_sid: "sid123",
    sub_reality_spx: "/",
    subscription_settings: null,
    subscription_settings_custom: 0,
    vless_deployed: 1,
    vless_in_subscriptions: 1,
    hysteria2_deployed: 1,
    hysteria2_in_subscriptions: 1,
    hysteria2_port: 36712,
    hysteria2_sni: "www.cloudflare.com",
    hysteria2_stats_secret: "secret",
    hysteria2_config_path: null,
    hysteria2_cert_sha256: "",
    hysteria2_obfs_enabled: 0,
    hysteria2_obfs_password: "",
    hysteria2_up_mbps: 0,
    hysteria2_down_mbps: 0,
    hysteria2_masquerade_url: "",
    hysteria2_port_range: "",
    experimental_only: 0,
    last_ssh_ok: 1,
    last_error: null,
    updated_at: new Date().toISOString(),
    ...overrides,
  };
}

const dummyUser: UserRow = {
  id: 1,
  name: "Ivan",
  tg_id: "123456",
  vless_uuid: "11111111-2222-3333-4444-555555555555",
  subscription_expires_at: null,
  subscription_traffic_limit_bytes: null,
  subscription_server_ids: null,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
};

describe("Advanced Protocol Settings: Hysteria 2 unit", () => {
  it("buildHysteria2ConfigYaml builds clean default config without obfs/bandwidth", () => {
    const yaml = buildHysteria2ConfigYaml({
      port: 36712,
      sni: "www.cloudflare.com",
      statsSecret: "sec123",
      userUuids: ["u1", "u2"],
    });

    expect(yaml).toContain("listen: :36712");
    expect(yaml).not.toContain("obfs:");
    expect(yaml).toContain("bandwidth:\n  up: 1 gbps\n  down: 1 gbps");
    expect(yaml).not.toContain("masquerade:");
    expect(yaml).toContain("sec123");
  });

  it("buildHysteria2ConfigYaml correctly renders Salamander obfs, bandwidth, and masquerade proxy", () => {
    const yaml = buildHysteria2ConfigYaml({
      port: 36712,
      sni: "www.cloudflare.com",
      statsSecret: "sec123",
      userUuids: ["u1"],
      obfs: {
        type: "salamander",
        password: "MySecretPassword123!",
      },
      bandwidth: {
        up: 100,
        down: 500,
      },
      masqueradeUrl: "https://www.apple.com",
    });

    expect(yaml).toContain("listen: :36712");
    expect(yaml).toContain("obfs:");
    expect(yaml).toContain("type: salamander");
    expect(yaml).toContain('password: "MySecretPassword123!"');
    expect(yaml).toContain("bandwidth:");
    expect(yaml).toContain("up: 100 mbps");
    expect(yaml).toContain("down: 500 mbps");
    expect(yaml).toContain("masquerade:");
    expect(yaml).toContain("type: proxy");
    expect(yaml).toContain('url: "https://www.apple.com"');
  });

  it("buildHysteria2UriForUser generates valid URI without obfs by default", () => {
    const server = makeDummyServer();
    const uri = buildHysteria2UriForUser(server, dummyUser);
    expect(uri).toContain("hysteria2://");
    expect(uri).toContain(":36712");
    expect(uri).not.toContain("obfs=salamander");
    expect(uri).not.toContain("mport=");
  });

  it("buildHysteria2ConfigYaml safely handles quotes, backslashes, numeric and boolean strings in password and masquerade", () => {
    const yaml = buildHysteria2ConfigYaml({
      port: 36712,
      sni: "www.cloudflare.com",
      statsSecret: "12345",
      userUuids: ["u1"],
      obfs: {
        type: "salamander",
        password: 'Pass"With"Quotes\\AndSpecial:123',
      },
      masqueradeUrl: "https://example.com/path?foo=bar",
    });

    expect(yaml).toContain('password: "Pass\\"With\\"Quotes\\\\AndSpecial:123"');
    expect(yaml).toContain('secret: "12345"');
    expect(yaml).toContain('url: "https://example.com/path?foo=bar"');
  });

  it("buildHysteria2UriForUser includes obfs and port hopping parameters when enabled", () => {
    const server = makeDummyServer({
      hysteria2_obfs_enabled: 1,
      hysteria2_obfs_password: "SalamanderSecretPass",
      hysteria2_port_range: "20000:50000",
    });
    const uri = buildHysteria2UriForUser(server, dummyUser);
    expect(uri).toContain("obfs=salamander");
    expect(uri).toContain("obfs-password=SalamanderSecretPass");
    expect(uri).toContain("mport=20000-50000");
  });
});

describe("Advanced Protocol Settings: Happ JSON subscription profiles", () => {
  it("shareLinkToHappProfile correctly includes Salamander obfs and mport in Hysteria 2 profile", () => {
    const hyUri = "hysteria2://user:user@198.51.100.1:36712/?sni=www.cloudflare.com&obfs=salamander&obfs-password=MyPass123&mport=20000-50000#MyHy2Node";
    const profile = shareLinkToHappProfile(hyUri);
    expect(profile).not.toBeNull();
    const outbounds = profile?.outbounds as Array<Record<string, any>>;
    const hyOut = outbounds?.find((o) => o.protocol === "hysteria");
    expect(hyOut).toBeDefined();
    expect(hyOut?.settings?.ports).toBe("20000-50000");
    expect(hyOut?.streamSettings?.hysteriaSettings?.obfs).toBe("MyPass123");
    expect(hyOut?.streamSettings?.hysteriaSettings?.obfsType).toBe("salamander");
  });

  it("shareLinkToHappProfile correctly exports Trojan WS and gRPC profiles", () => {
    const wsUri = "trojan://pass123@198.51.100.1:8443?type=ws&path=%2Fcustom-ws&host=cdn.site.com&sni=cdn.site.com#TrojanWS";
    const wsProfile = shareLinkToHappProfile(wsUri);
    const wsOut = (wsProfile?.outbounds as Array<Record<string, any>>)?.find((o) => o.protocol === "trojan");
    expect(wsOut?.streamSettings?.network).toBe("ws");
    expect(wsOut?.streamSettings?.wsSettings?.path).toBe("/custom-ws");
    expect(wsOut?.streamSettings?.wsSettings?.headers?.Host).toBe("cdn.site.com");

    const grpcUri = "trojan://pass123@198.51.100.1:8443?type=grpc&serviceName=my-grpc&sni=grpc.site.com#TrojanGRPC";
    const grpcProfile = shareLinkToHappProfile(grpcUri);
    const grpcOut = (grpcProfile?.outbounds as Array<Record<string, any>>)?.find((o) => o.protocol === "trojan");
    expect(grpcOut?.streamSettings?.network).toBe("grpc");
    expect(grpcOut?.streamSettings?.grpcSettings?.serviceName).toBe("my-grpc");
    expect(grpcOut?.streamSettings?.grpcSettings?.multiMode).toBe(true);
  });
});

describe("Advanced Protocol Settings: API endpoints & zero-impact compatibility", () => {
  beforeEach(() => {
    resetTestData();
  });

  it("GET /api/settings defaults advancedProtocolSettings to false", async () => {
    const agent = await loginAsAdmin(getTestApp());
    const res = await agent.get("/api/settings").expect(200);
    expect(res.body.settings?.ui?.advancedProtocolSettings).toBe(false);
  });

  it("PATCH /api/settings allows toggling advancedProtocolSettings", async () => {
    const agent = await loginAsAdmin(getTestApp());
    const patchRes = await agent
      .patch("/api/settings")
      .send({ ui: { advancedProtocolSettings: true } })
      .expect(200);
    expect(patchRes.body.settings?.ui?.advancedProtocolSettings).toBe(true);

    const getRes = await agent.get("/api/settings").expect(200);
    expect(getRes.body.settings?.ui?.advancedProtocolSettings).toBe(true);
  });

  it("PATCH /api/servers/:id saves and retrieves advanced protocol settings including port 443 and auto-normalizations", async () => {
    const serverId = createServer({
      name: "Test Node",
      country_code: "FI",
      host: "198.51.100.2",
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
      sub_sni: "www.microsoft.com",
      sub_fp: "chrome",
      sub_alpn: "",
      sub_allow_insecure: 0,
      sub_reality_pbk: "pbk",
      sub_reality_sid: "sid",
      sub_reality_spx: "/",
      subscription_settings: null,
      subscription_settings_custom: 0,
      vless_deployed: 1,
      vless_in_subscriptions: 1,
      hysteria2_deployed: 1,
      hysteria2_in_subscriptions: 1,
      hysteria2_port: 36712,
      hysteria2_sni: "www.cloudflare.com",
      hysteria2_stats_secret: "secret",
      hysteria2_config_path: null,
      hysteria2_cert_sha256: "",
      experimental_only: 0,
      last_ssh_ok: 1,
      last_error: null,
    } as Omit<ServerRow, "id" | "updated_at">);

    const agent = await loginAsAdmin(getTestApp());

    const patchRes = await agent
      .patch(`/api/servers/${serverId}`)
      .send({
        hysteria2_port: 443,
        hysteria2_obfs_enabled: 1,
        hysteria2_obfs_password: "NewPassWord123!",
        hysteria2_up_mbps: 200,
        hysteria2_down_mbps: 1000,
        hysteria2_masquerade_url: "speedtest.net",
        hysteria2_port_range: "25000:45000",
      })
      .expect(200);

    const srv = patchRes.body.server;
    expect(srv.hysteria2_port).toBe(443);
    expect(srv.hysteria2_obfs_enabled).toBe(true);
    expect(srv.hysteria2_obfs_password).toBe("NewPassWord123!");
    expect(srv.hysteria2_up_mbps).toBe(200);
    expect(srv.hysteria2_down_mbps).toBe(1000);
    expect(srv.hysteria2_masquerade_url).toBe("https://speedtest.net");
    expect(srv.hysteria2_port_range).toBe("25000:45000");

    const dbRow = getServer(serverId);
    expect(dbRow?.hysteria2_port).toBe(443);
    expect(dbRow?.hysteria2_obfs_enabled).toBe(1);
    expect(dbRow?.hysteria2_obfs_password).toBe("NewPassWord123!");
  });
});
