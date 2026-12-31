import { beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import { resetServerLoadMetricsForTests } from "../../src/serverLoadMetrics.js";

describe("GET /api/health/load", () => {
  beforeEach(() => {
    resetTestData();
    resetServerLoadMetricsForTests();
  });

  it("requires admin auth (401 when unauthenticated)", async () => {
    const app = getTestApp();
    await request(app).get("/api/health/load").expect(401);
  });

  it("returns all 9 load-testing metric groups with Cache-Control: no-store", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    const res = await agent.get("/api/health/load").expect(200);
    expect(res.headers["cache-control"]).toContain("no-store");
    expect(res.body.ok).toBe(true);
    expect(res.body.intervalSec).toBe(5);
    expect(typeof res.body.uptimeSec).toBe("number");
    expect(Array.isArray(res.body.history)).toBe(true);
    expect(res.body.history.length).toBeGreaterThanOrEqual(1);

    const c = res.body.current;
    expect(c.cpu.cores).toBeGreaterThanOrEqual(1);
    expect(c.cpu.loadAvg).toHaveLength(3);
    expect(c.memory.totalMb).toBeGreaterThan(0);
    expect(c.memory.rssMb).toBeGreaterThan(0);
    expect(c.memory.heapLimitMb).toBeGreaterThan(0);
    expect(typeof c.rps.current).toBe("number");
    expect(typeof c.rps.peak).toBe("number");
    expect(typeof c.latency.p50Ms).toBe("number");
    expect(typeof c.latency.p95Ms).toBe("number");
    expect(typeof c.latency.p99Ms).toBe("number");
    expect(typeof c.httpCodes.errorRatePct).toBe("number");
    expect(c.connections.inFlight).toBe(0);
    expect(typeof c.eventLoop.eluPct).toBe("number");
    expect(["proc_net_dev", "http_bytes"]).toContain(c.network.source);
    expect(typeof c.disk.available).toBe("boolean");
    expect(c.disk.totalGb).toBeGreaterThanOrEqual(0);
  });

  it("tracks non-health HTTP traffic and ignores /api/health/* polling", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);

    // Baseline after login
    const before = await agent.get("/api/health/load").expect(200);
    const baselineTotal = before.body.current.httpCodes.total;

    // Health endpoints must NOT increment counters
    await request(app).get("/api/health").expect(200);
    await agent.get("/api/health/detailed").expect(200);
    const afterHealth = await agent.get("/api/health/load").expect(200);
    expect(afterHealth.body.current.httpCodes.total).toBe(baselineTotal);

    // Non-health endpoints MUST increment 2xx and 4xx counters
    await agent.get("/api/auth/me").expect(200);
    await agent.get("/api/non-existent-route-for-load-test").expect(404);

    const afterTraffic = await agent.get("/api/health/load").expect(200);
    expect(afterTraffic.body.current.httpCodes.total).toBe(baselineTotal + 2);
    expect(afterTraffic.body.current.httpCodes.c2xx).toBeGreaterThanOrEqual(1);
    expect(afterTraffic.body.current.httpCodes.c4xx).toBeGreaterThanOrEqual(1);
    expect(afterTraffic.body.current.latency.sampleCount).toBeGreaterThanOrEqual(2);
    expect(afterTraffic.body.current.connections.inFlight).toBe(0);
  });
});
