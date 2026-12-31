import { describe, it, expect, beforeEach } from "vitest";
import request from "supertest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { createServer, createUser, getUser } from "../../src/db.js";
import { getRecentSubscriptionDeviceHit, invalidateDeviceLimitStoreCache, setDeviceLimitSettings } from "../../src/deviceLimitStore.js";

describe("Subscription Routes (/goods and /sub)", () => {
  beforeEach(() => {
    resetTestData();
  });

  it("serves Glassmorphism Aurora dashboard to browser UA for valid user token", async () => {
    const app = getTestApp();
    const user = createUser({
      name: "Дмитрий",
      sub_token: "browser-test-token",
      expiry_time: Date.now() + 10 * 86400000,
      total_gb: 30,
    });

    const res = await request(app)
      .get(`/goods/${user.sub_token}`)
      .set("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36");

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.text).toContain("Дмитрий");
    expect(res.text).toContain("VPN");
    expect(res.text).not.toContain("PrivateBrand");
    expect(res.text).toContain("btn-copy-icon");
    expect(res.text).toContain("Устройства");
    expect(res.text).toContain("happ://add/");
    expect(res.text).toContain("incy://add/");
    expect(res.text).toMatch(/1[01] дней/);
    expect(res.text).toContain("<svg");
  });

  it("serves decoy for unknown token in browser", async () => {
    const app = getTestApp();
    const res = await request(app)
      .get("/goods/non-existent-token")
      .set("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64)");

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.text).not.toContain("PrivateBrand");
    expect(res.text).not.toContain("btn-copy-icon");
  });

  it("serves base64 subscription payload to VPN client UA", async () => {
    const app = getTestApp();
    const user = createUser({
      name: "Иван",
      sub_token: "vpn-client-test-token",
      expiry_time: Date.now() + 10 * 86400000,
    });

    const res = await request(app)
      .get(`/goods/${user.sub_token}`)
      .set("User-Agent", "Happ/3.2.0 (iPhone; iOS 17.5.1)");

    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).not.toContain("text/html");
  });

  it("handles Happ JSON subscription refreshes with device limit without duplicating slots and still blocks excess devices", async () => {
    invalidateDeviceLimitStoreCache();
    setDeviceLimitSettings({ enabled: true, default_slots: 1 });
    const serverId = createServer({
      name: "🇩🇪 DE-1",
      country_code: "DE",
      host: "198.51.100.10",
      ssh_port: 22,
      ssh_user: "root",
      ssh_password_enc: "",
      vless_port: 443,
      vless_uuid: "00000000-0000-4000-8000-000000000010",
      vless_deployed: 1,
      last_ssh_ok: 1,
      sub_security: "reality",
      sub_sni: "www.microsoft.com",
      sub_reality_pbk: "testpbk1234567890",
      sub_reality_sid: "abcd",
    } as Parameters<typeof createServer>[0]);

    const app = getTestApp();
    const user = createUser({
      name: "ТестHapp",
      sub_token: "happ-device-limit-token",
      expiry_time: Date.now() + 10 * 86400000,
      device_limit_enabled: 1,
      device_limit_count: 1,
      subscription_server_ids: [serverId],
    });

    const dev1 = "11111111-1111-4111-8111-111111111111";
    const dev2 = "22222222-2222-4222-8222-222222222222";

    const first = await request(app)
      .get(`/sub/${user.sub_token}?did=${dev1}`)
      .set("User-Agent", "Happ/3.4.0 (iPhone; iOS 18.1)");
    expect(first.status).toBe(200);
    expect(first.headers["content-type"]).toContain("application/json");
    const firstJson = JSON.parse(first.text) as Array<Record<string, unknown>>;
    expect(firstJson.length).toBeGreaterThan(0);

    const second = await request(app)
      .get(`/sub/${user.sub_token}?did=${dev1}`)
      .set("User-Agent", "Happ/3.4.0 (iPhone; iOS 18.1)");
    expect(second.status).toBe(200);
    expect(JSON.parse(second.text)).toHaveLength(firstJson.length);

    const afterRefresh = getUser(user.id)!;
    expect(afterRefresh.device_slots).toHaveLength(1);
    expect(afterRefresh.device_slots?.[0]?.active).toBe(1);
    expect(getRecentSubscriptionDeviceHit(user.id)?.did).toBe(dev1);

    const blocked = await request(app)
      .get(`/sub/${user.sub_token}?did=${dev2}`)
      .set("User-Agent", "Happ/3.4.0 (Android 15; Pixel 9)");
    expect(blocked.status).toBe(200);
    expect(blocked.headers["content-type"]).toContain("text/plain");
    const decoded = Buffer.from(blocked.text, "base64").toString("utf8");
    expect(decoded).toContain("Лимит устройств исчерпан");
  });
});
