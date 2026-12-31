import { EventEmitter } from "node:events";
import type { Request, Response } from "express";
import { beforeEach, describe, expect, it } from "vitest";
import {
  computePercentile,
  getInFlightCountForTests,
  getServerLoadSnapshot,
  parseProcMeminfo,
  parseProcNetDev,
  recordServerLoadSample,
  resetServerLoadMetricsForTests,
  SERVER_LOAD_MAX_POINTS,
  serverLoadMiddleware,
} from "../../src/serverLoadMetrics.js";

function makeFakeReqRes(path: string, statusCode = 200, reqContentLength = 0, resContentLength = 0) {
  const req = {
    path,
    originalUrl: path,
    headers: reqContentLength > 0 ? { "content-length": String(reqContentLength) } : {},
  } as unknown as Request;

  const emitter = new EventEmitter();
  const res = Object.assign(emitter, {
    statusCode,
    getHeader(name: string) {
      if (name.toLowerCase() === "content-length" && resContentLength > 0) {
        return String(resContentLength);
      }
      return undefined;
    },
  }) as unknown as Response & EventEmitter;

  return { req, res };
}

describe("serverLoadMetrics unit", () => {
  beforeEach(() => {
    resetServerLoadMetricsForTests();
  });

  it("computes percentiles accurately including edge cases", () => {
    expect(computePercentile([], 50)).toBe(0);
    expect(computePercentile([42], 99)).toBe(42);

    const sorted = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(computePercentile(sorted, 0)).toBe(1);
    expect(computePercentile(sorted, 50)).toBe(50);
    expect(computePercentile(sorted, 95)).toBe(95);
    expect(computePercentile(sorted, 99)).toBe(99);
    expect(computePercentile(sorted, 100)).toBe(100);
  });

  it("parses Linux /proc/net/dev excluding loopback interface", () => {
    const sample = [
      "Inter-|   Receive                                                |  Transmit",
      " face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed",
      "    lo: 9999999     100    0    0    0     0          0         0  8888888     100    0    0    0     0       0          0",
      "  eth0: 1000000     500    0    0    0     0          0         0  2500000     400    0    0    0     0       0          0",
      "   wg0:  500000     200    0    0    0     0          0         0   750000     150    0    0    0     0       0          0",
    ].join("\n");

    expect(parseProcNetDev(sample)).toEqual({
      rxBytes: 1_500_000,
      txBytes: 3_250_000,
    });
    expect(parseProcNetDev("lo: 100 1 0 0 0 0 0 0 200 1 0 0 0 0 0 0")).toBeNull();
    expect(parseProcNetDev("")).toBeNull();
  });

  it("parses Linux /proc/meminfo using MemAvailable (and falls back on older kernels)", () => {
    const sample = [
      "MemTotal:        1887436 kB",
      "MemFree:          245760 kB",
      "MemAvailable:    1126400 kB",
      "Buffers:          102400 kB",
      "Cached:           716800 kB",
      "SReclaimable:      61440 kB",
    ].join("\n");

    expect(parseProcMeminfo(sample)).toEqual({
      totalBytes: 1_887_436 * 1024,
      availableBytes: 1_126_400 * 1024,
    });

    const olderKernel = [
      "MemTotal:        2000000 kB",
      "MemFree:          200000 kB",
      "Buffers:          100000 kB",
      "Cached:           500000 kB",
      "SReclaimable:      50000 kB",
    ].join("\n");

    expect(parseProcMeminfo(olderKernel)).toEqual({
      totalBytes: 2_000_000 * 1024,
      availableBytes: 850_000 * 1024,
    });

    expect(parseProcMeminfo("")).toBeNull();
  });

  it("caps ring buffer history at SERVER_LOAD_MAX_POINTS", () => {
    const base = 1_700_000_000_000;
    for (let i = 0; i < SERVER_LOAD_MAX_POINTS + 25; i++) {
      recordServerLoadSample(base + i * 5_000);
    }
    const snap = getServerLoadSnapshot();
    expect(snap.history.length).toBe(SERVER_LOAD_MAX_POINTS);
    expect(snap.history[0].ts).toBe(base + 25 * 5_000);
    expect(snap.history[snap.history.length - 1].ts).toBe(base + (SERVER_LOAD_MAX_POINTS + 24) * 5_000);
  });

  it("guards in-flight counter against double-decrement and aborted sockets", () => {
    const mw = serverLoadMiddleware();

    // 1. Normal request where both finish and close emit
    const r1 = makeFakeReqRes("/api/users", 200, 128, 1024);
    mw(r1.req, r1.res, () => {});
    expect(getInFlightCountForTests()).toBe(1);
    r1.res.emit("finish");
    r1.res.emit("close");
    expect(getInFlightCountForTests()).toBe(0);

    // 2. Aborted request where only close emits (never finish)
    const r2 = makeFakeReqRes("/api/servers", 200);
    mw(r2.req, r2.res, () => {});
    expect(getInFlightCountForTests()).toBe(1);
    r2.res.emit("close");
    r2.res.emit("close");
    expect(getInFlightCountForTests()).toBe(0);

    // Only r1 should be counted in HTTP codes
    const snap = getServerLoadSnapshot();
    expect(snap.current.httpCodes.c2xx).toBe(1);
    expect(snap.current.httpCodes.total).toBe(1);
  });

  it("excludes /api/health and /api/health/* from counters (case-insensitive)", () => {
    const mw = serverLoadMiddleware();

    for (const p of ["/api/health", "/api/health/load", "/api/health/detailed?x=1", "/API/HEALTH/load"]) {
      const { req, res } = makeFakeReqRes(p, 200);
      mw(req, res, () => {});
      expect(getInFlightCountForTests()).toBe(0);
      res.emit("finish");
    }

    const snap = getServerLoadSnapshot();
    expect(snap.current.httpCodes.total).toBe(0);
    expect(snap.current.rps.totalWindowRequests).toBe(0);
  });

  it("expires rolling latencies older than the 15-minute window", () => {
    const mw = serverLoadMiddleware();
    const { req, res } = makeFakeReqRes("/api/users", 200);
    mw(req, res, () => {});
    res.emit("finish");

    const now = Date.now();
    const immediate = getServerLoadSnapshot(now);
    expect(immediate.current.latency.sampleCount).toBe(1);

    // 16 minutes later with no new requests → rolling latency window must be empty
    const future = now + 16 * 60_000;
    const expired = getServerLoadSnapshot(future);
    expect(expired.current.latency.sampleCount).toBe(0);
    expect(expired.current.latency.p95Ms).toBe(0);
  });

  it("counts chunked response TX bytes via res.write/res.end when Content-Length is absent", () => {
    const mw = serverLoadMiddleware();
    const { req, res } = makeFakeReqRes("/api/stream", 200, 0, 0);
    const writes: unknown[] = [];
    (res as unknown as { write: (...a: unknown[]) => boolean }).write = (...a: unknown[]) => {
      writes.push(a[0]);
      return true;
    };
    (res as unknown as { end: (...a: unknown[]) => Response }).end = (...a: unknown[]) => {
      if (a.length > 0) writes.push(a[0]);
      return res;
    };

    const t0 = Date.now();
    recordServerLoadSample(t0);
    mw(req, res, () => {
      res.write("hello ");
      res.end(Buffer.from("world!", "utf8"));
      res.emit("finish");
    });

    const pt = recordServerLoadSample(t0 + 1_000);
    expect(writes).toHaveLength(2);
    if (process.platform !== "linux") {
      expect(pt.netTxBps).toBeGreaterThanOrEqual(12);
    }
  });
});
