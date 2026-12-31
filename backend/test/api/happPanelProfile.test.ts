import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import {
  createServer,
  createUser,
  getServerSubscriptionSettings,
  listDeployedServers,
  type ServerRow,
} from "../../src/db.js";
import { getPanelSettings, savePanelSettings } from "../../src/panelSettings.js";
import {
  happProfileForPanelServer,
  shareLinkToHappProfile,
  buildHappJsonSubscriptionBody,
} from "../../src/happSubscriptionJson.js";
import { HAPP_RU_DIRECT_DOMAINS } from "../../src/happClientRouting.js";

function addServer(host: string): number {
  return createServer({
    name: "Sweden",
    country_code: "SE",
    host,
    ssh_port: 22,
    ssh_user: "root",
    ssh_password_enc: "",
    vless_port: 443,
    vless_uuid: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    xray_config_path: null,
    sub_port: 443,
    sub_network: "tcp",
    sub_security: "reality",
    sub_type: "",
    sub_host: "",
    sub_path: "",
    sub_sni: "edge.example.org",
    sub_fp: "edge",
    sub_alpn: "",
    sub_allow_insecure: 0,
    sub_reality_pbk: "FxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxc",
    sub_reality_sid: "1234abcd",
    sub_reality_spx: "/",
    subscription_settings: null,
    subscription_settings_custom: 0,
    vless_deployed: 1,
    vless_in_subscriptions: 1,
    hysteria2_deployed: 0,
    hysteria2_in_subscriptions: 0,
    hysteria2_port: 0,
    hysteria2_sni: "",
    hysteria2_stats_secret: "",
    hysteria2_config_path: null,
    hysteria2_cert_sha256: "",
    experimental_only: 0,
    last_ssh_ok: 1,
    last_error: null,
  } as Omit<ServerRow, "id" | "updated_at">);
}

describe("Happ panel profile for YouTube-friendly routing", () => {
  beforeEach(() => {
    resetTestData();
  });

  it("shareLinkToHappProfile uses UseIP, blocks udp/443, and has RU direct", () => {
    const uri =
      "vless://11111111-2222-3333-4444-555555555555@198.51.100.142:443?encryption=none&flow=xtls-rprx-vision&type=tcp&security=reality&fp=edge&sni=edge.example.org&pbk=FxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxcXFxc&sid=1234abcd#SE";
    const profile = shareLinkToHappProfile(uri);
    expect(profile).not.toBeNull();
    expect((profile!.dns as { queryStrategy: string }).queryStrategy).toBe("UseIP");
    const rules = (profile!.routing as { rules: Array<Record<string, unknown>> }).rules;
    expect(rules.some((r) => r.network === "udp" && String(r.port) === "443" && r.outboundTag === "block")).toBe(
      true,
    );
    const ruRule = rules.find((r) => Array.isArray(r.domain) && r.outboundTag === "direct");
    expect(ruRule).toBeDefined();
    expect((ruRule!.domain as string[]).some((d) => HAPP_RU_DIRECT_DOMAINS.includes(d as never))).toBe(true);
    const outbound = (profile!.outbounds as Array<{ tag?: string; settings?: { vnext?: Array<{ address: string }> } }>).find(
      (o) => o.tag === "proxy",
    );
    expect(outbound?.settings?.vnext?.[0]?.address).toBe("198.51.100.142");
  });

  it("Happ subscription JSON for panel server includes host and UseIP", async () => {
    const serverId = addServer("198.51.100.142");
    const settings = getPanelSettings();
    savePanelSettings({
      ...settings,
      vpnDisplay: {
        ...settings.vpnDisplay,
        entryOrder: [`vless:${serverId}`],
        serverOrder: [serverId],
      },
    });
    const user = createUser({
      name: "Pixel",
      sub_token: "happ-sweden-token",
      expiry_time: Date.now() + 10 * 86400000,
      subscription_server_ids: [serverId],
    });

    const body = buildHappJsonSubscriptionBody(user, [
      `vless://${user.vless_uuid}@198.51.100.142:443?security=reality#x`,
    ]);
    expect(body).not.toBeNull();
    const profiles = JSON.parse(body!.body) as Array<Record<string, unknown>>;
    expect(profiles.length).toBeGreaterThanOrEqual(1);
    const se = profiles.find((p) => JSON.stringify(p).includes("198.51.100.142"));
    expect(se).toBeDefined();
    expect((se!.dns as { queryStrategy: string }).queryStrategy).toBe("UseIP");

    const res = await request(getTestApp())
      .get(`/goods/${user.sub_token}`)
      .set("User-Agent", "Happ/3.2.0 (Pixel 9)");
    expect(res.status).toBe(200);
    expect(String(res.headers["content-type"] ?? "")).toContain("application/json");
    expect(res.text).toContain("198.51.100.142");
    expect(res.text).toContain("UseIP");
    expect(res.text).toContain('"port":443');
  });

  it("happProfileForPanelServer prefers subscription remarks", () => {
    const serverId = addServer("198.51.100.142");
    const user = createUser({
      name: "Tim",
      expiry_time: Date.now() + 86400000,
      subscription_server_ids: [serverId],
    });
    const row = listDeployedServers().find((s) => s.id === serverId)!;
    const settings = getServerSubscriptionSettings(row);
    settings.remarks = "🇸🇪 Sweden YT";
    settings.dns.query_strategy = "UseIP";
    const profile = happProfileForPanelServer(row, user, settings);
    expect(profile?.remarks).toContain("Sweden");
    expect((profile?.dns as { queryStrategy: string }).queryStrategy).toBe("UseIP");
  });
});
