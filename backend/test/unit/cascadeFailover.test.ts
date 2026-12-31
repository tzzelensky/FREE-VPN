import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  CASCADE_FAILOVER_COOLDOWN_MS,
  resetCascadeFailoverStateForTest,
  runCascadeFailoverTick,
} from "../../src/vault/cascadeFailover.js";
import type { CascadeServerProfile } from "../../src/configVaultTypes.js";

function makeServer(id: number, name: string, host: string): CascadeServerProfile {
  return {
    id,
    name,
    note: "",
    server_id: null,
    host,
    ssh_port: 22,
    ssh_user: "root",
    ssh_password_enc: "",
    ssh_host_key_sha256: "",
    auto_port: 8442,
    main_port: 8443,
    ai_port: 8444,
    api_port: 10089,
    sni: "example.com",
    reality_private_key: "",
    reality_public_key: "",
    reality_short_id: "",
    fingerprint: "firefox",
    memory_limit_mb: 256,
    last_synced_at: null,
    last_sync_status: null,
    last_sync_error: null,
    last_synced_outbounds_count: 0,
    last_synced_ai_outbounds_count: 0,
    last_synced_users_count: 0,
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z",
    last_check_at: null,
    last_check_ok: null,
    last_check_error: null,
    last_check_latency_ms: null,
    last_check_info: null,
  };
}

describe("cascadeFailover", () => {
  beforeEach(() => {
    resetCascadeFailoverStateForTest();
  });

  it("возвращает single_server если настроен только 1 мост", async () => {
    const res = await runCascadeFailoverTick({
      enabledOverride: true,
      serversOverride: { servers: [makeServer(1, "RU-1", "1.1.1.1")], active_id: 1 },
    });
    expect(res.action).toBe("single_server");
  });

  it("после 3 сбоев переключает на резервный мост и соблюдает cooldown 1 ч", async () => {
    const s1 = makeServer(1, "RU-1", "1.1.1.1");
    const s2 = makeServer(2, "RU-2", "2.2.2.2");
    const activateFn = vi.fn(() => ({ previous_id: 1 }));
    const syncFn = vi.fn(async () => ({ ok: true }));
    const probeFn = vi.fn(async (host: string) => host === "2.2.2.2");
    const nowMs = Date.parse("2026-12-10T12:00:00.000Z");

    const r1 = await runCascadeFailoverTick({
      enabledOverride: true,
      serversOverride: { servers: [s1, s2], active_id: 1 },
      probeFn,
      activateFn,
      syncFn,
      nowMs,
      sendAlerts: false,
    });
    const r2 = await runCascadeFailoverTick({
      enabledOverride: true,
      serversOverride: { servers: [s1, s2], active_id: 1 },
      probeFn,
      activateFn,
      syncFn,
      nowMs: nowMs + 60_000,
      sendAlerts: false,
    });
    expect(r1.action).toBe("waiting_threshold");
    expect(r2.action).toBe("waiting_threshold");
    expect(activateFn).not.toHaveBeenCalled();

    const r3 = await runCascadeFailoverTick({
      enabledOverride: true,
      serversOverride: { servers: [s1, s2], active_id: 1 },
      probeFn,
      activateFn,
      syncFn,
      nowMs: nowMs + 120_000,
      sendAlerts: false,
    });
    expect(r3.action).toBe("switched");
    expect(r3.switchedFromId).toBe(1);
    expect(r3.switchedToId).toBe(2);
    expect(activateFn).toHaveBeenCalledWith(2);

    // Cooldown 1 ч — следующие 3 сбоя не вызывают повторное переключение
    const servers = { servers: [s1, s2], active_id: 2 };
    const downAll = vi.fn(async (host: string) => host === "1.1.1.1");
    await runCascadeFailoverTick({ enabledOverride: true, serversOverride: servers, probeFn: downAll, activateFn, syncFn, nowMs: nowMs + 180_000, sendAlerts: false });
    await runCascadeFailoverTick({ enabledOverride: true, serversOverride: servers, probeFn: downAll, activateFn, syncFn, nowMs: nowMs + 240_000, sendAlerts: false });
    const rCd = await runCascadeFailoverTick({
      enabledOverride: true,
      serversOverride: servers,
      probeFn: downAll,
      activateFn,
      syncFn,
      nowMs: nowMs + CASCADE_FAILOVER_COOLDOWN_MS - 10_000,
      sendAlerts: false,
    });
    expect(rCd.action).toBe("cooldown");
    expect(activateFn).toHaveBeenCalledTimes(1);
  });

  it("откатывается на прежний мост если sync резерва упал", async () => {
    const s1 = makeServer(1, "RU-1", "1.1.1.1");
    const s2 = makeServer(2, "RU-2", "2.2.2.2");
    const activateFn = vi.fn(() => ({ previous_id: 1 }));
    const syncFn = vi.fn(async () => ({ ok: false, error: "ssh_timeout" }));
    const probeFn = vi.fn(async (host: string) => host === "2.2.2.2");

    await runCascadeFailoverTick({ enabledOverride: true, serversOverride: { servers: [s1, s2], active_id: 1 }, probeFn, activateFn, syncFn, sendAlerts: false });
    await runCascadeFailoverTick({ enabledOverride: true, serversOverride: { servers: [s1, s2], active_id: 1 }, probeFn, activateFn, syncFn, sendAlerts: false });
    const r3 = await runCascadeFailoverTick({ enabledOverride: true, serversOverride: { servers: [s1, s2], active_id: 1 }, probeFn, activateFn, syncFn, sendAlerts: false });

    expect(r3.action).toBe("rollback_failed_sync");
    expect(activateFn).toHaveBeenNthCalledWith(1, 2);
    expect(activateFn).toHaveBeenNthCalledWith(2, 1);

    // После отката должен действовать cooldown 1 ч (защита от повторного шторма)
    const rRetry1 = await runCascadeFailoverTick({ enabledOverride: true, serversOverride: { servers: [s1, s2], active_id: 1 }, probeFn, activateFn, syncFn, sendAlerts: false });
    const rRetry2 = await runCascadeFailoverTick({ enabledOverride: true, serversOverride: { servers: [s1, s2], active_id: 1 }, probeFn, activateFn, syncFn, sendAlerts: false });
    const rRetry3 = await runCascadeFailoverTick({ enabledOverride: true, serversOverride: { servers: [s1, s2], active_id: 1 }, probeFn, activateFn, syncFn, sendAlerts: false });
    expect(rRetry1.action).toBe("waiting_threshold");
    expect(rRetry2.action).toBe("waiting_threshold");
    expect(rRetry3.action).toBe("cooldown");
    expect(activateFn).toHaveBeenCalledTimes(2);
  });

  it("откатывается при исключении внутри syncFn", async () => {
    const s1 = makeServer(1, "RU-1", "1.1.1.1");
    const s2 = makeServer(2, "RU-2", "2.2.2.2");
    const activateFn = vi.fn(() => ({ previous_id: 1 }));
    const syncFn = vi.fn(async () => {
      throw new Error("ssh_reset");
    });
    const probeFn = vi.fn(async (host: string) => host === "2.2.2.2");

    await runCascadeFailoverTick({ enabledOverride: true, serversOverride: { servers: [s1, s2], active_id: 1 }, probeFn, activateFn, syncFn, sendAlerts: false });
    await runCascadeFailoverTick({ enabledOverride: true, serversOverride: { servers: [s1, s2], active_id: 1 }, probeFn, activateFn, syncFn, sendAlerts: false });
    const r3 = await runCascadeFailoverTick({ enabledOverride: true, serversOverride: { servers: [s1, s2], active_id: 1 }, probeFn, activateFn, syncFn, sendAlerts: false });

    expect(r3.action).toBe("rollback_failed_sync");
    expect(r3.error).toContain("ssh_reset");
    expect(activateFn).toHaveBeenNthCalledWith(1, 2);
    expect(activateFn).toHaveBeenNthCalledWith(2, 1);
  });
});
