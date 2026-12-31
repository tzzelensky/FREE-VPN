import { beforeEach, describe, expect, it } from "vitest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import { createServer, createUser, type ServerRow } from "../../src/db.ts";

const PBK = "Z84J2IelR9ch3k8VtlVhhs5ycBUlXA7wHBWcBrjqnAw";
const SID = "6ba85179e30d4fc2";

function addServer(countryCode: string): number {
  return createServer({
    name: "Node",
    country_code: countryCode,
    host: "203.0.113.10",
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
    sub_reality_pbk: PBK,
    sub_reality_sid: SID,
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

function uriLabel(uri: string): string {
  return decodeURIComponent(uri.slice(uri.indexOf("#") + 1));
}

describe("servers subscription-settings preview", () => {
  beforeEach(() => {
    resetTestData();
    createUser({ name: "Alice" } as Parameters<typeof createUser>[0]);
  });

  it("test_label names the node '<flag> TEST' in JSON and VLESS", async () => {
    const id = addServer("PL");
    const agent = await loginAsAdmin(getTestApp());
    const res = await agent
      .post(`/api/servers/${id}/subscription-settings/preview`)
      .send({ test_label: true })
      .expect(200);
    expect(res.body.json.remarks).toBe("🇵🇱 TEST");
    expect(uriLabel(res.body.vless_uri)).toBe("🇵🇱 TEST");
  });

  it("test_label without a country gives plain TEST", async () => {
    const id = addServer("");
    const agent = await loginAsAdmin(getTestApp());
    const res = await agent
      .post(`/api/servers/${id}/subscription-settings/preview`)
      .send({ test_label: true })
      .expect(200);
    expect(res.body.json.remarks).toBe("TEST");
    expect(uriLabel(res.body.vless_uri)).toBe("TEST");
  });

  it("without test_label keeps the real node name", async () => {
    const id = addServer("PL");
    const agent = await loginAsAdmin(getTestApp());
    const res = await agent.post(`/api/servers/${id}/subscription-settings/preview`).send({}).expect(200);
    expect(res.body.json.remarks).not.toContain("TEST");
    expect(uriLabel(res.body.vless_uri)).not.toContain("TEST");
  });
});
