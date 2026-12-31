import { afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import { createUser, createServer, resetStoreForTests, getUser } from "../../src/db.js";
import { getPanelSettings, resetPanelSettings, savePanelSettings } from "../../src/panelSettings.js";
import {
  BYTES_PER_GB,
  MAX_DAILY_TRAFFIC_BYTES,
  pickDailyTargetBytes,
  runTrafficFillIteration,
  shouldFillTrafficForUser,
} from "../../src/trafficFillService.js";
import { resetTrafficFillStoreForTests, getUserTrafficFillState } from "../../src/trafficFillStore.js";

describe("Traffic Fill (Заполнение трафика)", () => {
  const app = getTestApp();

  beforeEach(() => {
    resetTestData();
    resetPanelSettings();
    resetTrafficFillStoreForTests();
  });

  afterEach(() => {
    resetStoreForTests();
    resetTrafficFillStoreForTests();
  });

  describe("pickDailyTargetBytes", () => {
    it("never exceeds 2.5 GB", () => {
      for (let i = 0; i < 100; i++) {
        const val = pickDailyTargetBytes();
        expect(val).toBeLessThanOrEqual(MAX_DAILY_TRAFFIC_BYTES);
        expect(val).toBeGreaterThan(0);
      }
    });

    it("returns exactly 2.5 GB when randomFn returns < 0.2", () => {
      const val = pickDailyTargetBytes(() => 0.1);
      expect(val).toBe(MAX_DAILY_TRAFFIC_BYTES);
    });

    it("returns variable amount between 0.3 GB and 2.45 GB when randomFn >= 0.2", () => {
      const low = pickDailyTargetBytes(() => 0.2);
      expect(low).toBeGreaterThanOrEqual(Math.floor(0.3 * BYTES_PER_GB));
      expect(low).toBeLessThanOrEqual(MAX_DAILY_TRAFFIC_BYTES);
    });
  });

  describe("shouldFillTrafficForUser", () => {
    it("returns true for active user with no servers in subscription", () => {
      const u = createUser({
        name: "Alice",
        enable: 1,
        expiry_time: Date.now() + 86400000,
        subscription_server_ids: [],
      });
      expect(shouldFillTrafficForUser(u)).toBe(true);
    });

    it("returns true even if user has active servers in subscription", () => {
      const s = createServer({
        name: "Node 1",
        host: "1.2.3.4",
        port: 443,
        vless_deployed: 1,
        vless_uuid: "11111111-2222-3333-4444-555555555555",
      });
      const u = createUser({
        name: "Bob",
        enable: 1,
        expiry_time: Date.now() + 86400000,
        subscription_server_ids: [s.id],
      });
      expect(shouldFillTrafficForUser(u)).toBe(true);
    });

    it("returns false if user is disabled", () => {
      const u = createUser({
        name: "Charlie",
        enable: 0,
        subscription_server_ids: [],
      });
      expect(shouldFillTrafficForUser(u)).toBe(false);
    });

    it("returns false if subscription is expired", () => {
      const u = createUser({
        name: "Dave",
        enable: 1,
        expiry_time: Date.now() - 86400000 * 2,
        subscription_server_ids: [],
      });
      expect(shouldFillTrafficForUser(u)).toBe(false);
    });

    it("returns false if user total_gb is exhausted", () => {
      const u = createUser({
        name: "Eve",
        enable: 1,
        expiry_time: Date.now() + 86400000,
        total_gb: 10,
        traffic_up: 2 * BYTES_PER_GB,
        traffic_down: 8 * BYTES_PER_GB,
        subscription_server_ids: [],
      });
      expect(shouldFillTrafficForUser(u)).toBe(false);
    });
  });

  describe("runTrafficFillIteration", () => {
    it("does nothing when trafficFillEnabled is false", () => {
      savePanelSettings({
        ...getPanelSettings(),
        security: { ...getPanelSettings().security, trafficFillEnabled: false },
      });

      createUser({ name: "User1", enable: 1, subscription_server_ids: [] });

      const res = runTrafficFillIteration(Date.now(), { force: true });
      expect(res.addedCount).toBe(0);
      expect(res.totalAddedBytes).toBe(0);
    });

    it("adds traffic when trafficFillEnabled is true and does not exceed target", () => {
      savePanelSettings({
        ...getPanelSettings(),
        security: { ...getPanelSettings().security, trafficFillEnabled: true },
      });

      const u = createUser({
        name: "User1",
        enable: 1,
        expiry_time: Date.now() + 86400000,
        subscription_server_ids: [],
        traffic_up: 0,
        traffic_down: 0,
      });

      const now = Date.now();
      const res = runTrafficFillIteration(now, { force: true });
      expect(res.processed).toBe(1);
      expect(res.addedCount).toBe(1);
      expect(res.totalAddedBytes).toBeGreaterThan(0);

      const after = getUser(u.id)!;
      const totalUsed = (after.traffic_up || 0) + (after.traffic_down || 0);
      expect(totalUsed).toBe(res.totalAddedBytes);
      expect(totalUsed).toBeLessThanOrEqual(MAX_DAILY_TRAFFIC_BYTES);

      const state = getUserTrafficFillState(u.id);
      expect(state).toBeDefined();
      expect(state?.added_bytes).toBe(totalUsed);
      expect(state?.target_bytes).toBeLessThanOrEqual(MAX_DAILY_TRAFFIC_BYTES);
    });

    it("resets added_bytes when date changes to a new day", () => {
      savePanelSettings({
        ...getPanelSettings(),
        security: { ...getPanelSettings().security, trafficFillEnabled: true },
      });

      const u = createUser({
        name: "User1",
        enable: 1,
        expiry_time: Date.now() + 86400000 * 5,
        subscription_server_ids: [],
        traffic_up: 0,
        traffic_down: 0,
      });

      const day1 = Date.parse("2026-10-15T12:00:00Z");
      const day2 = Date.parse("2026-10-16T12:00:00Z");

      runTrafficFillIteration(day1, { force: true });
      const stateDay1 = getUserTrafficFillState(u.id)!;
      expect(stateDay1.added_bytes).toBeGreaterThan(0);
      const day1Added = stateDay1.added_bytes;

      runTrafficFillIteration(day2, { force: true });
      const stateDay2 = getUserTrafficFillState(u.id)!;
      expect(stateDay2.day).not.toBe(stateDay1.day);
      expect(stateDay2.added_bytes).toBeGreaterThan(0);

      const userAfter = getUser(u.id)!;
      // Traffic on user is cumulative across days
      expect(userAfter.traffic_up + userAfter.traffic_down).toBe(day1Added + stateDay2.added_bytes);
    });
  });

  describe("Settings API", () => {
    it("can toggle trafficFillEnabled and configure trafficFillDailyGb via PATCH /api/settings", async () => {
      const agent = await loginAsAdmin(app);

      const getRes = await agent.get("/api/settings");
      expect(getRes.status).toBe(200);
      expect(getRes.body.settings.security.trafficFillEnabled).toBe(false);
      expect(getRes.body.settings.security.trafficFillDailyGb).toBe(2.5);

      const patchRes = await agent.patch("/api/settings").send({
        settings: {
          security: {
            ...getRes.body.settings.security,
            trafficFillEnabled: true,
            trafficFillDailyGb: 5.5,
          },
        },
      });
      expect(patchRes.status).toBe(200);
      expect(patchRes.body.settings.security.trafficFillEnabled).toBe(true);
      expect(patchRes.body.settings.security.trafficFillDailyGb).toBe(5.5);

      const verifyRes = await agent.get("/api/settings");
      expect(verifyRes.body.settings.security.trafficFillEnabled).toBe(true);
      expect(verifyRes.body.settings.security.trafficFillDailyGb).toBe(5.5);
    });
  });
});
