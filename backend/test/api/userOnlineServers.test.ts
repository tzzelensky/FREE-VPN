import { beforeEach, describe, expect, it } from "vitest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import {
  applyUsersTrafficSnapshot,
  createServer,
  createUser,
  getUser,
  updateUserRow,
} from "../../src/db.js";
import { CASCADE_VIRTUAL_SERVER_ID } from "../../src/configVaultCascade.js";
import { parseHysteria2OnlineStdout } from "../../src/hysteria2TrafficPull.js";

describe("User online servers tracking & API", () => {
  beforeEach(() => {
    resetTestData();
  });

  it("returns empty online_servers and null last_seen_server for new user", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const user = createUser({
      name: "TestUser",
      vless_uuid: "11111111-2222-3333-4444-555555555555",
    });

    const res = await agent.get("/api/users").expect(200);
    const target = res.body.find((u: { id: number }) => u.id === user.id);
    expect(target).toBeDefined();
    expect(target.online).toBe(false);
    expect(target.online_servers).toEqual([]);
    expect(target.last_seen_server).toBeNull();
  });

  it("updates online_servers and last_seen_server when user is active on server", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const srvId = createServer({
      name: "Германия Fast",
      country_code: "DE",
      host: "192.168.1.10",
      vless_deployed: 1,
    } as any);
    const srv = getUser(srvId) ? srvId : { id: srvId, name: "Германия Fast", country_code: "DE", host: "192.168.1.10" };

    const user = createUser({
      name: "Alice",
      vless_uuid: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
    });

    const now = Date.now();
    applyUsersTrafficSnapshot(
      [
        {
          vless_uuid: user.vless_uuid,
          traffic_up: 1000,
          traffic_down: 2000,
          online_count: 1,
          online_servers: [
            {
              id: srv.id,
              name: srv.name,
              country_code: srv.country_code,
              host: srv.host,
              protocol: "VLESS",
              last_seen: now,
            },
          ],
        },
      ],
      now,
    );

    const fresh = getUser(user.id);
    expect(fresh?.online_snapshot).toBe(1);
    expect(fresh?.online_servers).toHaveLength(1);
    expect(fresh?.last_seen_server?.id).toBe(srv.id);

    const res = await agent.get("/api/users").expect(200);
    const target = res.body.find((u: { id: number }) => u.id === user.id);
    expect(target.online).toBe(true);
    expect(target.online_servers).toHaveLength(1);
    expect(target.online_servers[0]).toMatchObject({
      id: srv.id,
      name: "Германия Fast",
      country_code: "DE",
      country_flag: "🇩🇪",
      protocol: "VLESS",
    });
    expect(target.last_seen_server).toMatchObject({
      id: srv.id,
      name: "Германия Fast",
      country_flag: "🇩🇪",
    });
  });

  it("preserves last_seen_server when user goes offline", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const srvId = createServer({
      name: "Нидерланды #1",
      country_code: "NL",
      host: "10.0.0.1",
      vless_deployed: 1,
    } as any);
    const srv = { id: srvId, name: "Нидерланды #1", country_code: "NL", host: "10.0.0.1" };

    const user = createUser({
      name: "Bob",
      vless_uuid: "bbbbbbbb-cccc-dddd-eeee-ffffffffffff",
    });

    const t1 = Date.now() - 30_000;
    applyUsersTrafficSnapshot(
      [
        {
          vless_uuid: user.vless_uuid,
          traffic_up: 500,
          traffic_down: 500,
          online_count: 1,
          online_servers: [
            {
              id: srv.id,
              name: srv.name,
              country_code: srv.country_code,
              host: srv.host,
              protocol: "VLESS",
              last_seen: t1,
            },
          ],
        },
      ],
      t1,
    );

    // User goes offline
    const t2 = Date.now();
    applyUsersTrafficSnapshot(
      [
        {
          vless_uuid: user.vless_uuid,
          traffic_up: 500,
          traffic_down: 500,
          online_count: 0,
          online_servers: [],
        },
      ],
      t2,
    );

    const res = await agent.get("/api/users").expect(200);
    const target = res.body.find((u: { id: number }) => u.id === user.id);
    expect(target.online).toBe(false);
    expect(target.online_servers).toEqual([]);
    expect(target.last_seen_server).toMatchObject({
      id: srv.id,
      name: "Нидерланды #1",
      country_flag: "🇳🇱",
      protocol: "VLESS",
    });
  });

  it("resolves online device name from device_slots for active server", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const srvId = createServer({
      name: "Швеция Fast",
      country_code: "SE",
      host: "10.0.0.5",
      vless_deployed: 1,
    } as any);

    const user = createUser({
      name: "Charlie",
      vless_uuid: "cccccccc-dddd-eeee-ffff-000000000000",
    });

    updateUserRow(user.id, {
      device_limit_enabled: 1,
      device_slots: [
        {
          id: "11111111-2222-4333-8444-555555555555",
          label: "iPhone 16 Pro",
          device_name: "iPhone 16 Pro",
          device_type: "iphone",
          user_agent: "Happ/1.0",
          created_at: new Date().toISOString(),
          first_seen_at: new Date().toISOString(),
          last_seen_at: new Date().toISOString(),
          last_ip: "198.51.100.1",
          active: 1,
          blocked: 0,
          deleted_at: "",
        },
      ],
    });

    const now = Date.now();
    applyUsersTrafficSnapshot(
      [
        {
          vless_uuid: user.vless_uuid,
          traffic_up: 100,
          traffic_down: 200,
          online_count: 1,
          online_servers: [
            {
              id: srvId,
              name: "Швеция Fast",
              country_code: "SE",
              host: "10.0.0.5",
              protocol: "VLESS",
              last_seen: now,
            },
          ],
        },
      ],
      now,
    );

    const res = await agent.get("/api/users").expect(200);
    const target = res.body.find((u: { id: number }) => u.id === user.id);
    expect(target.online).toBe(true);
    expect(target.online_device_name).toBe("iPhone 16 Pro");
    expect(target.online_servers[0].device_name).toBe("iPhone 16 Pro");
    expect(target.online_servers[0].device_type).toBe("iphone");

    // When user goes offline, online_device_name must become null
    applyUsersTrafficSnapshot(
      [
        {
          vless_uuid: user.vless_uuid,
          traffic_up: 100,
          traffic_down: 200,
          online_count: 0,
          online_servers: [],
        },
      ],
      now + 1000,
    );
    const resOffline = await agent.get("/api/users").expect(200);
    const targetOffline = resOffline.body.find((u: { id: number }) => u.id === user.id);
    expect(targetOffline.online).toBe(false);
    expect(targetOffline.online_device_name).toBeNull();
  });

  it("preserves negative CASCADE_VIRTUAL_SERVER_ID and merges hysteria2 online additively", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const user = createUser({
      name: "CascadeUser",
      vless_uuid: "cccccccc-dddd-4eee-8fff-111111111111",
    });

    const hy2Online = parseHysteria2OnlineStdout(JSON.stringify({ [user.vless_uuid]: 1, __placeholder__: 1 }));
    expect(hy2Online.get(user.vless_uuid)).toBe(1);

    const now = Date.now();
    // 1. Cascade Xray snapshot sets virtual server id (-100)
    applyUsersTrafficSnapshot(
      [
        {
          vless_uuid: user.vless_uuid,
          traffic_up: 500,
          traffic_down: 1500,
          online_count: 1,
          online_servers: [
            {
              id: CASCADE_VIRTUAL_SERVER_ID,
              name: "🇷🇺 ⚡ KK-DEMO-VPN",
              country_code: "RU",
              host: "203.0.113.10",
              protocol: "VLESS",
              last_seen: now,
            },
          ],
        },
      ],
      now,
      { source: "xray" },
    );

    // 2. Hysteria2 snapshot with 0 online must NOT wipe Xray cascade online
    applyUsersTrafficSnapshot(
      [
        {
          vless_uuid: user.vless_uuid,
          traffic_up: 100,
          traffic_down: 200,
          online_count: 0,
          online_servers: [],
        },
      ],
      now + 100,
      { source: "hysteria2" },
    );

    const res = await agent.get("/api/users").expect(200);
    const target = res.body.find((u: { id: number }) => u.id === user.id);
    expect(target.online).toBe(true);
    expect(target.online_devices).toBe(1);
    expect(target.online_servers[0]).toMatchObject({
      id: CASCADE_VIRTUAL_SERVER_ID,
      name: "🇷🇺 ⚡ KK-DEMO-VPN",
      protocol: "VLESS",
    });

    // 3. Hysteria2 snapshot with online_count: 1 adds to online_devices and online_servers
    applyUsersTrafficSnapshot(
      [
        {
          vless_uuid: user.vless_uuid,
          traffic_up: 300,
          traffic_down: 400,
          online_count: 1,
          online_servers: [
            {
              id: 77,
              name: "Финляндия HY2",
              country_code: "FI",
              host: "198.51.100.77",
              protocol: "Hysteria2",
              last_seen: now + 200,
            },
          ],
        },
      ],
      now + 200,
      { source: "hysteria2" },
    );

    const res2 = await agent.get("/api/users").expect(200);
    const target2 = res2.body.find((u: { id: number }) => u.id === user.id);
    expect(target2.online).toBe(true);
    expect(target2.online_devices).toBe(2);
    expect(target2.online_servers).toHaveLength(2);
  });
});

