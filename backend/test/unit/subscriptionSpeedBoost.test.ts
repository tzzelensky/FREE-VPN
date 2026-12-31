import { afterEach, describe, expect, it, vi } from "vitest";
import { buildMinimalConfig, ensureXrayStatsPolicyApi } from "../../src/sshXrayConfig.ts";
import { fetchTrafficBaselineSnapshot } from "../../src/trafficReset.ts";
import * as xrayStatsPull from "../../src/xrayStatsPull.ts";
import * as hysteria2TrafficPull from "../../src/hysteria2TrafficPull.ts";
import { createReferralReward, createUser, getUser } from "../../src/db.ts";
import { settlePendingReferralRewards } from "../../src/referralRewardOffer.ts";
import * as userSync from "../../src/userSync.ts";

describe("Subscription speed boost optimizations", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("ensureXrayStatsPolicyApi and buildMinimalConfig include HandlerService alongside StatsService", () => {
    const cfg: Record<string, unknown> = { api: { services: ["StatsService"] }, inbounds: [] };
    ensureXrayStatsPolicyApi(cfg);
    const services = (cfg.api as { services: string[] }).services;
    expect(services).toContain("StatsService");
    expect(services).toContain("HandlerService");

    const minCfg = buildMinimalConfig([{ id: "11111111-1111-1111-1111-111111111111" }], 443);
    const minServices = (minCfg.api as { services: string[] }).services;
    expect(minServices).toContain("StatsService");
    expect(minServices).toContain("HandlerService");
  });

  it("fetchTrafficBaselineSnapshot pulls Xray and Hysteria2 in parallel and handles partial failure", async () => {
    const xrayMap = new Map([["UUID-1", { up: 100, down: 200, online: 0 }]]);
    vi.spyOn(xrayStatsPull, "pullTrafficFromAllDeployedServers").mockResolvedValue({
      byUuid: xrayMap,
      serversByUuid: new Map(),
      errors: [],
      warns: [],
      cascadeUnavailable: false,
    });
    vi.spyOn(hysteria2TrafficPull, "pullHysteria2TrafficFromAllServers").mockRejectedValue(
      new Error("hy2 unreachable"),
    );

    const snap = await fetchTrafficBaselineSnapshot();
    expect(snap.xrayByUuid.get("uuid-1")).toEqual({ up: 100, down: 200 });
    expect(snap.hy2ByUuid.size).toBe(0);
  });

  it("creditReferralDays triggers server push when inviter is enabled=1 but expired", async () => {
    const inviter = createUser({
      name: `expired-inviter-${Date.now()}`,
      total_gb: 100,
      expiry_time: Date.now() - 86_400_000,
      enable: 1,
    });
    createReferralReward({
      inviter_user_id: inviter.id,
      inviter_tg_user_id: 1001,
      invitee_tg_user_id: 2002,
      invitee_name: "Invitee",
      reward_days: 7,
      reward_rub: 100,
    });
    const pushSpy = vi
      .spyOn(userSync, "pushClientListToAllDeployedServers")
      .mockResolvedValue(undefined);

    await settlePendingReferralRewards();
    expect(pushSpy).toHaveBeenCalledTimes(1);
    expect(pushSpy).toHaveBeenCalledWith(undefined, { awaitSecondary: false });
    const updated = getUser(inviter.id)!;
    expect(updated.expiry_time).toBeGreaterThan(Date.now());
  });
});
