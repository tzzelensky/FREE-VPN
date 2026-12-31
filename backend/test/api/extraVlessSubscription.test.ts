import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import {
  createServer,
  createUser,
  updateUserRow,
  type ServerRow,
} from "../../src/db.js";
import { buildHappJsonSubscriptionBody } from "../../src/happSubscriptionJson.js";
import { subscriptionVlessLinksForUser } from "../../src/subscriptionLinks.js";
import {
  listVpnDisplayAvailableKeysForUser,
  resolveVpnDisplayEntryOrderForUser,
} from "../../src/vpnDisplayCatalog.js";
import { makeVpnEntryKey, parseVpnEntryKey } from "../../src/vpnDisplayOrder.js";
import { getPanelSettings, savePanelSettings } from "../../src/panelSettings.js";

const EXTRA_URI =
  "vless://00000000-0000-4000-8000-000000000042@198.51.100.144:443?flow=xtls-rprx-vision&type=tcp&security=reality&fp=edge&sni=edge.example.org&pbk=FhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhY&sid=0123456789abcdef#%D0%9A%D0%BB%D0%BE%D0%B4";

function addServer(): number {
  return createServer({
    name: "Node-DE",
    country_code: "DE",
    country_flag: "🇩🇪",
    host: "198.51.100.10",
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
    sub_sni: "www.example.com",
    sub_fp: "chrome",
    sub_alpn: "",
    sub_allow_insecure: 0,
    sub_reality_pbk: "Z84J2IelR9ch3k8VtlVhhs5ycBUlXA7wHBWcBrjqnAw",
    sub_reality_sid: "6ba85179e30d4fc2",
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

describe("extra_vless_links in subscription and vpn display", () => {
  beforeEach(() => {
    resetTestData();
  });

  it("parses extra:<uuid> entry keys", () => {
    const p = parseVpnEntryKey("extra:00000000-0000-4000-8000-000000000042");
    expect(p).toEqual({
      kind: "extra",
      id: "00000000-0000-4000-8000-000000000042",
      key: "extra:00000000-0000-4000-8000-000000000042",
    });
    expect(makeVpnEntryKey("extra", "abc-1")).toBe("extra:abc-1");
  });

  it("lists extra keys in user vpn display catalog and honors custom order", () => {
    const serverId = addServer();
    const user = createUser({
      name: "Клод-юзер",
      expiry_time: Date.now() + 10 * 86400000,
      subscription_server_ids: [serverId],
      extra_vless_links: [{ id: "extra-uuid-1", uri: EXTRA_URI, label: "Клод" }],
    });

    const available = listVpnDisplayAvailableKeysForUser(user);
    expect(available).toContain(`vless:${serverId}`);
    expect(available).toContain("extra:extra-uuid-1");

    const updated = updateUserRow(user.id, {
      subscription_entry_order: [`extra:extra-uuid-1`, `vless:${serverId}`],
    })!;
    const order = resolveVpnDisplayEntryOrderForUser(updated);
    // Серверы панели (vless/hy2) всегда закреплены первыми, доп. ключ идёт сразу за ними
    expect(order[0]).toBe(`vless:${serverId}`);
    expect(order[1]).toBe("extra:extra-uuid-1");

    const links = subscriptionVlessLinksForUser(updated);
    expect(links.length).toBeGreaterThanOrEqual(2);
    expect(links[1]).toContain("198.51.100.144");
    expect(decodeURIComponent(links[1]!.slice(links[1]!.indexOf("#") + 1))).toMatch(/Клод/);
  });

  it("includes manual extra in Happ JSON even when entryOrder is non-empty", () => {
    const serverId = addServer();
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
      name: "HappClient",
      expiry_time: Date.now() + 10 * 86400000,
      subscription_server_ids: [serverId],
      extra_vless_links: [{ id: "extra-uuid-2", uri: EXTRA_URI, label: "Клод" }],
    });

    const shareLinks = subscriptionVlessLinksForUser(user);
    expect(shareLinks.some((u) => u.includes("198.51.100.144"))).toBe(true);

    const happ = buildHappJsonSubscriptionBody(user, shareLinks);
    expect(happ).not.toBeNull();
    const profiles = JSON.parse(happ!.body) as Array<{ remarks?: string }>;
    expect(profiles.length).toBeGreaterThanOrEqual(2);
    expect(profiles.some((p) => String(p.remarks ?? "").includes("Клод"))).toBe(true);
  });

  it("serves Happ JSON with manual extra over HTTP", async () => {
    const serverId = addServer();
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
      name: "HttpHapp",
      sub_token: "extra-happ-token",
      expiry_time: Date.now() + 10 * 86400000,
      subscription_server_ids: [serverId],
      extra_vless_links: [{ id: "extra-uuid-3", uri: EXTRA_URI, label: "Клод" }],
    });

    const res = await request(getTestApp())
      .get(`/goods/${user.sub_token}`)
      .set("User-Agent", "Happ/3.2.0 (iPhone; iOS 17.5.1)");

    expect(res.status).toBe(200);
    expect(String(res.headers["content-type"] ?? "")).toContain("application/json");
    const profiles = JSON.parse(res.text) as Array<{ remarks?: string }>;
    expect(profiles.some((p) => String(p.remarks ?? "").includes("Клод"))).toBe(true);
  });
});
