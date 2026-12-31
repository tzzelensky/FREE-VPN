import { describe, expect, it, beforeEach } from "vitest";
import { workerRegistry } from "../../src/workerRegistry.js";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";

describe("WorkerRegistry & Health Endpoints", () => {
  beforeEach(() => {
    resetTestData();
    workerRegistry.reset();
  });

  it("registers workers and tracks ticks accurately", async () => {
    workerRegistry.register("testWorker", {
      name: "Тестовый воркер",
      intervalMs: 10_000,
    });

    const statusInitial = workerRegistry.getStatus("testWorker");
    expect(statusInitial).toBeDefined();
    expect(statusInitial?.status).toBe("idle");
    expect(statusInitial?.runCount).toBe(0);

    // Run successful tick
    await workerRegistry.wrapTick("testWorker", async () => {
      await new Promise((r) => setTimeout(r, 10));
      return 42;
    });

    const statusAfterSuccess = workerRegistry.getStatus("testWorker");
    expect(statusAfterSuccess?.runCount).toBe(1);
    expect(statusAfterSuccess?.successCount).toBe(1);
    expect(statusAfterSuccess?.failureCount).toBe(0);
    expect(statusAfterSuccess?.consecutiveFailures).toBe(0);
    expect(statusAfterSuccess?.lastSuccessAt).toBeDefined();
    expect(statusAfterSuccess?.lastDurationMs).toBeGreaterThanOrEqual(5);

    // Run failing tick
    await expect(
      workerRegistry.wrapTick("testWorker", async () => {
        throw new Error("fail error");
      }),
    ).rejects.toThrow("fail error");

    const statusAfterFail = workerRegistry.getStatus("testWorker");
    expect(statusAfterFail?.runCount).toBe(2);
    expect(statusAfterFail?.failureCount).toBe(1);
    expect(statusAfterFail?.consecutiveFailures).toBe(1);
    expect(statusAfterFail?.lastError).toContain("fail error");
    expect(statusAfterFail?.status).toBe("error");
  });

  it("calculates summary statistics correctly", () => {
    const summary = workerRegistry.getSummary();
    expect(summary.total).toBeGreaterThanOrEqual(11);
    expect(summary.allHealthy).toBe(true);

    // Induce 3 consecutive failures
    for (let i = 0; i < 3; i++) {
      workerRegistry.failure("trafficFill", new Error("timeout"));
    }

    const summaryAfter = workerRegistry.getSummary();
    expect(summaryAfter.failing).toBe(1);
    expect(summaryAfter.allHealthy).toBe(false);
  });

  it("GET /api/health returns ok and workers status", async () => {
    const app = getTestApp();
    const request = (await import("supertest")).default;
    const res = await request(app).get("/api/health").expect(200);

    expect(res.body.ok).toBe(true);
    expect(res.body.workersHealthy).toBe(true);
    expect(typeof res.body.uptime).toBe("number");
  });

  it("GET /api/health/detailed requires auth and returns process & workers data", async () => {
    const app = getTestApp();
    const request = (await import("supertest")).default;

    // Unauthenticated: 401
    await request(app).get("/api/health/detailed").expect(401);

    // Authenticated: 200 with full metrics
    const agent = await loginAsAdmin(app);
    const res = await agent.get("/api/health/detailed").expect(200);

    expect(res.body.ok).toBe(true);
    expect(res.body.process).toBeDefined();
    expect(res.body.process.memoryUsage).toBeDefined();
    expect(Array.isArray(res.body.workers)).toBe(true);
    expect(res.body.summary).toBeDefined();
  });
});
