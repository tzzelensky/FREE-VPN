import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetTestData } from "../helpers/app.js";
import { applyUsersTrafficSnapshot, createUser, getUser, type ServerRow } from "../../src/db.js";
import {
  enforceExpiredSubscriptionAccessOnce,
  runExpiredSubscriptionAccessTick,
} from "../../src/expiryAccessEnforce.js";
import * as testFeedbackService from "../../src/testFeedbackService.js";
import { pushClientListToAllDeployedServers } from "../../src/userSync.js";
import { applyUserTrafficUsedBytesWithSnapshot } from "../../src/trafficReset.js";
import {
  buildStatKeyToUuidMap,
  parseStatsQueryStdout,
  parseXrayApiServerForStatsQuery,
} from "../../src/xrayStatsPull.js";
import {
  parseHysteria2OnlineStdout,
  pullHysteria2TrafficFromServer,
} from "../../src/hysteria2TrafficPull.js";
import * as sshModule from "../../src/ssh.js";

describe("Traffic accounting, Xray/Hysteria2 parsers, and expiry access enforcement", () => {
  beforeEach(() => {
    resetTestData();
    vi.mocked(pushClientListToAllDeployedServers).mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("enforceExpiredSubscriptionAccessOnce disables only expired users and is idempotent", async () => {
    const active = createUser({
      name: "ActiveUser",
      expiry_time: Date.now() + 10 * 86400_000,
      enable: 1,
    });
    const unlimited = createUser({
      name: "UnlimTime",
      expiry_time: 0,
      enable: 1,
    });
    const expired = createUser({
      name: "ExpiredUser",
      expiry_time: Date.now() - 2 * 86400_000,
      enable: 1,
    });

    const first = await enforceExpiredSubscriptionAccessOnce();
    expect(first.disabled).toBe(1);
    expect(first.synced).toBe(true);
    expect(getUser(active.id)!.enable).toBe(1);
    expect(getUser(unlimited.id)!.enable).toBe(1);
    expect(getUser(expired.id)!.enable).toBe(0);

    // Second pass does not re-disable already disabled expired user
    const second = await enforceExpiredSubscriptionAccessOnce();
    expect(second.disabled).toBe(0);
    expect(getUser(expired.id)!.enable).toBe(0);
  });

  it("runExpiredSubscriptionAccessTick triggers testFeedback for users expiring after boot", async () => {
    const feedbackSpy = vi
      .spyOn(testFeedbackService, "processTestFeedbackForExpiredUsers")
      .mockResolvedValue(undefined);
    const followUpSpy = vi
      .spyOn(testFeedbackService, "processPendingTestFeedbackFollowUps")
      .mockResolvedValue(undefined);

    // Boot tick (completes bootSyncDone)
    await runExpiredSubscriptionAccessTick();

    // Now a test user expires after boot
    const newlyExpired = createUser({
      name: "ExpiredTestSub",
      tg_id: "990011",
      expiry_time: Date.now() - 2 * 86400_000,
      enable: 1,
      is_test_subscription: 1,
    });

    await runExpiredSubscriptionAccessTick();

    expect(getUser(newlyExpired.id)!.enable).toBe(0);
    expect(feedbackSpy).toHaveBeenCalled();
    const calledWith = feedbackSpy.mock.calls.at(-1)?.[0] ?? [];
    expect(calledWith.some((u) => u.id === newlyExpired.id)).toBe(true);
    expect(followUpSpy).toHaveBeenCalled();
  });

  it("applyUsersTrafficSnapshot computes monotonic deltas across node counter resets (candUp < prevRawUp)", () => {
    const user = createUser({ name: "TrafficUser", total_gb: 100 });
    const t1 = Date.now();

    // 1. Initial snapshot (no raw baseline yet)
    applyUsersTrafficSnapshot(
      [{ vless_uuid: user.vless_uuid, traffic_up: 1000, traffic_down: 5000, online_count: 1 }],
      t1,
    );
    let u = getUser(user.id)!;
    expect(u.traffic_up).toBe(1000);
    expect(u.traffic_down).toBe(5000);
    expect(u.stats_raw_up).toBe(1000);
    expect(u.stats_raw_down).toBe(5000);

    // 2. Normal monotonic increase (+400 up, +1500 down)
    applyUsersTrafficSnapshot(
      [{ vless_uuid: user.vless_uuid, traffic_up: 1400, traffic_down: 6500, online_count: 2 }],
      t1 + 60_000,
    );
    u = getUser(user.id)!;
    expect(u.traffic_up).toBe(1400);
    expect(u.traffic_down).toBe(6500);
    expect(u.online_devices).toBe(2);

    // 3. Node restarted -> raw counters reset below prevRaw (300 < 1400, 700 < 6500)
    // Must ADD full new counter values instead of losing traffic or subtracting!
    applyUsersTrafficSnapshot(
      [{ vless_uuid: user.vless_uuid, traffic_up: 300, traffic_down: 700, online_count: 1 }],
      t1 + 120_000,
    );
    u = getUser(user.id)!;
    expect(u.traffic_up).toBe(1700);
    expect(u.traffic_down).toBe(7200);
    expect(u.stats_raw_up).toBe(300);
    expect(u.stats_raw_down).toBe(700);

    // 4. Hysteria2 source uses independent hy2_stats_raw baseline and merges online servers
    applyUsersTrafficSnapshot(
      [
        {
          vless_uuid: user.vless_uuid,
          traffic_up: 200,
          traffic_down: 800,
          online_count: 1,
          online_servers: [{ id: 10, name: "DE-HY2", country_code: "DE", host: "198.51.100.1", protocol: "Hysteria2", last_seen: t1 + 130_000 }],
        },
      ],
      t1 + 130_000,
      { source: "hysteria2" },
    );
    u = getUser(user.id)!;
    expect(u.traffic_up).toBe(1900);
    expect(u.traffic_down).toBe(8000);
    expect(u.hy2_stats_raw_up).toBe(200);
    expect(u.hy2_stats_raw_down).toBe(800);
    expect(u.online_servers?.some((s) => s.protocol === "Hysteria2")).toBe(true);
  });

  it("applyUserTrafficUsedBytesWithSnapshot rebases node counters and splits traffic proportionally", () => {
    const user = createUser({
      name: "RebaseUser",
      total_gb: 50,
      traffic_up: 250,
      traffic_down: 750,
    });
    const snapshot = {
      xrayByUuid: new Map([[user.vless_uuid.toLowerCase(), { up: 9000, down: 18000 }]]),
      hy2ByUuid: new Map([[user.vless_uuid.toLowerCase(), { up: 100, down: 200 }]]),
    };

    const resized = applyUserTrafficUsedBytesWithSnapshot(user, 400, snapshot)!;
    expect(resized.traffic_up).toBe(100); // 25% of 400
    expect(resized.traffic_down).toBe(300); // 75% of 400
    expect(resized.stats_raw_up).toBe(9000);
    expect(resized.stats_raw_down).toBe(18000);
    expect(resized.hy2_stats_raw_up).toBe(100);
    expect(resized.hy2_stats_raw_down).toBe(200);

    const cleared = applyUserTrafficUsedBytesWithSnapshot(resized, 0, snapshot)!;
    expect(cleared.traffic_up).toBe(0);
    expect(cleared.traffic_down).toBe(0);
    expect(cleared.online_snapshot).toBe(0);
    expect(cleared.online_servers).toEqual([]);
  });

  it("parses Xray API server address, stat key map, and statsquery counters (number, int64 string, Long object)", () => {
    expect(
      parseXrayApiServerForStatsQuery({
        inbounds: [{ tag: "api", listen: "0.0.0.0", port: 10085 }],
      }),
    ).toBe("127.0.0.1:10085");
    expect(
      parseXrayApiServerForStatsQuery({
        inbounds: [{ tag: "api", listen: "::1", port: 10086 }],
      }),
    ).toBe("[::1]:10086");
    expect(parseXrayApiServerForStatsQuery({ api: { listen: "127.0.0.1:10087" } })).toBe("127.0.0.1:10087");
    expect(parseXrayApiServerForStatsQuery({})).toBeNull();

    const uuid1 = "11111111-1111-1111-1111-111111111111";
    const map = buildStatKeyToUuidMap({
      inbounds: [
        {
          tag: sshModule.VPNPANEL_VLESS_TAG,
          protocol: "vless",
          settings: { clients: [{ id: uuid1, email: "Alice@Example.com" }] },
        },
        {
          tag: "other-vless",
          protocol: "vless",
          settings: { clients: [{ id: "22222222-2222-2222-2222-222222222222", email: "ignored@ex" }] },
        },
      ],
    });
    expect(map.get("alice@example.com")).toBe(uuid1);
    expect(map.get(uuid1)).toBe(uuid1);
    expect(map.has("ignored@ex")).toBe(false);

    const parsed = parseStatsQueryStdout(
      `prefix noise ${JSON.stringify({
        stat: [
          { name: `user>>>${uuid1}>>>traffic>>>uplink`, value: "123456789012" },
          { name: `user>>>${uuid1}>>>traffic>>>downlink`, value: { low: 4096, high: 0, unsigned: true } },
          { name: `user>>>${uuid1}>>>online`, value: 2 },
        ],
      })}`,
    );
    expect(parsed.get(uuid1)).toEqual({ up: 123456789012, down: 4096, online: 2 });
  });

  it("parses Hysteria2 /online and pulls traffic via mocked SSH (tx->down, rx->up)", async () => {
    const online = parseHysteria2OnlineStdout(
      `{"User-A": 2, "__placeholder__": 5, "zero": 0}`,
    );
    expect(online.get("user-a")).toBe(2);
    expect(online.has("__placeholder__")).toBe(false);
    expect(online.has("zero")).toBe(false);
    expect(parseHysteria2OnlineStdout("not json").size).toBe(0);

    const fakeServer = {
      id: 1,
      name: "HY2-Node",
      host: "198.51.100.55",
      ssh_port: 22,
      ssh_user: "root",
      hysteria2_stats_secret: "",
    } as unknown as ServerRow;

    const noSecret = await pullHysteria2TrafficFromServer(fakeServer);
    expect(noSecret.warn).toContain("hysteria2_stats_secret");

    fakeServer.hysteria2_stats_secret = "hy2-sec";
    vi.spyOn(sshModule, "sshExecCommand").mockResolvedValueOnce({
      code: 0,
      stderr: "",
      stdout: `{"u-uuid-1":{"tx":9000,"rx":1500},"__placeholder__":{"tx":99,"rx":99}}\n___HY2_ONLINE_SEP___\n{"u-uuid-1":3}`,
    });

    const pulled = await pullHysteria2TrafficFromServer(fakeServer);
    expect(pulled.warn).toBeUndefined();
    expect(pulled.byUuid.get("u-uuid-1")).toEqual({ up: 1500, down: 9000, online: 3 });
    expect(pulled.byUuid.has("__placeholder__")).toBe(false);
  });
});
