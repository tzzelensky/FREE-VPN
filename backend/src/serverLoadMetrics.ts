import fs from "node:fs";
import os from "node:os";
import v8 from "node:v8";
import { monitorEventLoopDelay, performance, type EventLoopUtilization, type IntervalHistogram } from "node:perf_hooks";
import type { NextFunction, Request, Response } from "express";
import { dataDir } from "./documentStorage.js";

export const SERVER_LOAD_SAMPLE_INTERVAL_MS = 5_000;
export const SERVER_LOAD_MAX_POINTS = 180; // 15 минут при шаге 5 с
const SERVER_LOAD_WINDOW_MS = SERVER_LOAD_SAMPLE_INTERVAL_MS * SERVER_LOAD_MAX_POINTS;
const MAX_BUCKET_LATENCIES = 500;
const MAX_ROLLING_LATENCIES = 500;

export type ServerLoadPointDto = {
  ts: number;
  cpuPct: number;
  procCpuPct: number;
  load1: number;
  ramPct: number;
  rssMb: number;
  heapUsedMb: number;
  rps: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  http2xx: number;
  http3xx: number;
  http4xx: number;
  http5xx: number;
  errorRatePct: number;
  inFlight: number;
  inFlightPeak: number;
  eventLoopLagP99Ms: number;
  eluPct: number;
  netRxBps: number;
  netTxBps: number;
};

export type ServerLoadSnapshotDto = {
  ok: true;
  timestamp: string;
  intervalSec: number;
  uptimeSec: number;
  platform: string;
  netSource: "proc_net_dev" | "http_bytes";
  current: {
    cpu: {
      totalPct: number;
      processPct: number;
      cores: number;
      loadAvg: [number, number, number];
    };
    memory: {
      totalMb: number;
      usedMb: number;
      freeMb: number;
      usedPct: number;
      rssMb: number;
      heapUsedMb: number;
      heapTotalMb: number;
      heapLimitMb: number;
    };
    rps: {
      current: number;
      peak: number;
      totalWindowRequests: number;
    };
    latency: {
      p50Ms: number;
      p95Ms: number;
      p99Ms: number;
      avgMs: number;
      sampleCount: number;
    };
    httpCodes: {
      c2xx: number;
      c3xx: number;
      c4xx: number;
      c5xx: number;
      total: number;
      errorRatePct: number;
      serverErrorRatePct: number;
    };
    connections: {
      inFlight: number;
      peak: number;
    };
    eventLoop: {
      lagP50Ms: number;
      lagP99Ms: number;
      lagMaxMs: number;
      eluPct: number;
    };
    network: {
      rxBps: number;
      txBps: number;
      source: "proc_net_dev" | "http_bytes";
    };
    disk: {
      available: boolean;
      path: string;
      totalGb: number;
      usedGb: number;
      freeGb: number;
      usedPct: number;
    };
  };
  history: ServerLoadPointDto[];
};

type CpuTimesTotals = {
  idle: number;
  total: number;
};

type NetByteCounters = {
  rxBytes: number;
  txBytes: number;
  source: "proc_net_dev" | "http_bytes";
};

function round1(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 10) / 10;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function computePercentile(sortedValues: readonly number[], percentile: number): number {
  if (sortedValues.length === 0) return 0;
  if (sortedValues.length === 1) return sortedValues[0];
  const p = clamp(percentile, 0, 100);
  const idx = Math.ceil((p / 100) * sortedValues.length) - 1;
  return sortedValues[Math.max(0, Math.min(sortedValues.length - 1, idx))];
}

export function parseProcNetDev(content: string): { rxBytes: number; txBytes: number } | null {
  const lines = content.split("\n");
  let rxBytes = 0;
  let txBytes = 0;
  let found = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) continue;
    const iface = line.slice(0, colonIdx).trim();
    if (!iface || iface === "lo") continue;
    const cols = line
      .slice(colonIdx + 1)
      .trim()
      .split(/\s+/);
    if (cols.length < 9) continue;
    const rx = Number(cols[0]);
    const tx = Number(cols[8]);
    if (!Number.isFinite(rx) || !Number.isFinite(tx)) continue;
    rxBytes += rx;
    txBytes += tx;
    found = true;
  }
  return found ? { rxBytes, txBytes } : null;
}

/**
 * Разбирает `/proc/meminfo` (Linux) и возвращает `MemTotal` и `MemAvailable` в байтах.
 * Использование `MemAvailable` вместо `os.freemem()` (`MemFree`) исключает Linux Page Cache
 * из «занятой» RAM — результат совпадает с `free -h` и `htop`.
 */
export function parseProcMeminfo(
  content: string,
): { totalBytes: number; availableBytes: number } | null {
  let memTotalKb = 0;
  let memAvailableKb: number | null = null;
  let memFreeKb = 0;
  let buffersKb = 0;
  let cachedKb = 0;
  let sReclaimableKb = 0;

  for (const rawLine of content.split(/\r?\n/)) {
    const match = /^([A-Za-z0-9_()]+):\s+(\d+)\s*kB/i.exec(rawLine.trim());
    if (!match) continue;
    const key = match[1];
    const kb = Number(match[2]);
    if (!Number.isFinite(kb)) continue;
    if (key === "MemTotal") memTotalKb = kb;
    else if (key === "MemAvailable") memAvailableKb = kb;
    else if (key === "MemFree") memFreeKb = kb;
    else if (key === "Buffers") buffersKb = kb;
    else if (key === "Cached") cachedKb = kb;
    else if (key === "SReclaimable") sReclaimableKb = kb;
  }

  if (memTotalKb <= 0) return null;
  const availKb =
    memAvailableKb !== null
      ? memAvailableKb
      : memFreeKb + buffersKb + cachedKb + sReclaimableKb;
  const totalBytes = memTotalKb * 1024;
  const availableBytes = clamp(availKb * 1024, 0, totalBytes);
  return { totalBytes, availableBytes };
}

function readHostMemoryBytes(): { totalBytes: number; freeBytes: number; usedBytes: number } {
  if (process.platform === "linux") {
    try {
      const content = fs.readFileSync("/proc/meminfo", "utf8");
      const parsed = parseProcMeminfo(content);
      if (parsed) {
        return {
          totalBytes: parsed.totalBytes,
          freeBytes: parsed.availableBytes,
          usedBytes: Math.max(0, parsed.totalBytes - parsed.availableBytes),
        };
      }
    } catch {
      /* fallback на os.totalmem/os.freemem */
    }
  }
  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  return {
    totalBytes,
    freeBytes,
    usedBytes: Math.max(0, totalBytes - freeBytes),
  };
}

function readCpuTotals(): CpuTimesTotals {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

function readDiskStats(): ServerLoadSnapshotDto["current"]["disk"] {
  const targetPath = dataDir();
  try {
    const stat = fs.statfsSync(targetPath);
    const blockSize = Number(stat.bsize) || 0;
    const totalBytes = Number(stat.blocks) * blockSize;
    const freeBytes = Number(stat.bavail) * blockSize;
    const allFreeBytes = Number(stat.bfree) * blockSize;
    const usedBytes = Math.max(0, totalBytes - allFreeBytes);
    const gbDiv = 1024 ** 3;
    const totalGb = round1(totalBytes / gbDiv);
    const usedGb = round1(usedBytes / gbDiv);
    const freeGb = round1(freeBytes / gbDiv);
    const usedPct = totalBytes > 0 ? round1(clamp((usedBytes / totalBytes) * 100, 0, 100)) : 0;
    return {
      available: totalBytes > 0,
      path: targetPath,
      totalGb,
      usedGb,
      freeGb,
      usedPct,
    };
  } catch {
    return {
      available: false,
      path: targetPath,
      totalGb: 0,
      usedGb: 0,
      freeGb: 0,
      usedPct: 0,
    };
  }
}

// Состояние сборщика метрик в памяти (один экземпляр на процесс Node.js)
const history: ServerLoadPointDto[] = [];
let samplerTimer: NodeJS.Timeout | null = null;
let eventLoopHistogram: IntervalHistogram | null = null;

let prevCpuTotals: CpuTimesTotals | null = null;
let prevProcCpu: NodeJS.CpuUsage | null = null;
let prevElu: EventLoopUtilization | null = null;
let prevNetCounters: NetByteCounters | null = null;
let lastSampleAtMs = Date.now();

// Счётчики текущего 5-секундного бакета
let bucketReqCount = 0;
let bucket2xx = 0;
let bucket3xx = 0;
let bucket4xx = 0;
let bucket5xx = 0;
let bucketLatencies: number[] = [];
let bucketInFlightPeak = 0;

// Текущее состояние и скользящее окно
let inFlightCount = 0;
let rollingLatencies: Array<{ ts: number; ms: number }> = [];
let httpRxBytesTotal = 0;
let httpTxBytesTotal = 0;
let lastLagP50Ms = 0;
let lastLagP99Ms = 0;
let lastLagMaxMs = 0;

function readNetCounters(): NetByteCounters {
  if (process.platform === "linux") {
    try {
      const content = fs.readFileSync("/proc/net/dev", "utf8");
      const parsed = parseProcNetDev(content);
      if (parsed) {
        return {
          rxBytes: parsed.rxBytes,
          txBytes: parsed.txBytes,
          source: "proc_net_dev",
        };
      }
    } catch {
      /* fallback на счётчик байт HTTP */
    }
  }
  return {
    rxBytes: httpRxBytesTotal,
    txBytes: httpTxBytesTotal,
    source: "http_bytes",
  };
}

function isExcludedHealthPath(req: Request): boolean {
  const raw = req.path || req.originalUrl || "";
  const clean = raw.split("?")[0].toLowerCase();
  return clean === "/api/health" || clean.startsWith("/api/health/");
}

function pushBounded(arr: number[], value: number, limit: number): void {
  if (arr.length >= limit) {
    arr.shift();
  }
  arr.push(value);
}

function pushRollingLatency(ts: number, ms: number): void {
  if (rollingLatencies.length >= MAX_ROLLING_LATENCIES) {
    rollingLatencies.shift();
  }
  rollingLatencies.push({ ts, ms });
}

function pruneRollingLatencies(nowMs: number): void {
  const cutoff = nowMs - SERVER_LOAD_WINDOW_MS;
  let firstValid = 0;
  while (firstValid < rollingLatencies.length && rollingLatencies[firstValid].ts < cutoff) {
    firstValid += 1;
  }
  if (firstValid > 0) {
    rollingLatencies.splice(0, firstValid);
  }
}

function measureChunkBytes(chunk: unknown, encoding?: unknown): number {
  if (chunk == null) return 0;
  if (Buffer.isBuffer(chunk)) return chunk.length;
  if (chunk instanceof Uint8Array) return chunk.byteLength;
  if (typeof chunk === "string") {
    const enc = typeof encoding === "string" ? (encoding as BufferEncoding) : "utf8";
    try {
      return Buffer.byteLength(chunk, enc);
    } catch {
      return Buffer.byteLength(chunk, "utf8");
    }
  }
  return 0;
}

/**
 * Express-middleware для подсчёта RPS, задержек, кодов ответов, in-flight и HTTP-трафика.
 * Исключает `/api/health` и `/api/health/*`, чтобы сам поллинг дашборда не искажал метрики.
 */
export function serverLoadMiddleware() {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (isExcludedHealthPath(req)) {
      next();
      return;
    }

    const startNs = process.hrtime.bigint();
    inFlightCount += 1;
    if (inFlightCount > bucketInFlightPeak) {
      bucketInFlightPeak = inFlightCount;
    }

    const reqLen = Number(req.headers["content-length"]);
    if (Number.isFinite(reqLen) && reqLen > 0) {
      httpRxBytesTotal += reqLen;
    }

    let countedTxBytes = 0;
    if (typeof res.write === "function" && typeof res.end === "function") {
      const origWrite = res.write.bind(res);
      const origEnd = res.end.bind(res);
      res.write = ((...args: unknown[]) => {
        if (args.length > 0 && typeof args[0] !== "function") {
          countedTxBytes += measureChunkBytes(args[0], args[1]);
        }
        return (origWrite as (...a: unknown[]) => boolean)(...args);
      }) as typeof res.write;
      res.end = ((...args: unknown[]) => {
        if (args.length > 0 && typeof args[0] !== "function") {
          countedTxBytes += measureChunkBytes(args[0], args[1]);
        }
        return (origEnd as (...a: unknown[]) => Response)(...args);
      }) as typeof res.end;
    }

    let finalized = false;
    const finalize = (finished: boolean) => {
      if (finalized) return;
      finalized = true;
      inFlightCount = Math.max(0, inFlightCount - 1);

      if (!finished) return;

      const durationMs = Number(process.hrtime.bigint() - startNs) / 1e6;
      const safeDuration = Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : 0;
      bucketReqCount += 1;
      pushBounded(bucketLatencies, safeDuration, MAX_BUCKET_LATENCIES);
      pushRollingLatency(Date.now(), safeDuration);

      const status = res.statusCode || 200;
      if (status >= 500) bucket5xx += 1;
      else if (status >= 400) bucket4xx += 1;
      else if (status >= 300) bucket3xx += 1;
      else if (status >= 200) bucket2xx += 1;

      const resLen = Number(res.getHeader("content-length"));
      const txBytes = Number.isFinite(resLen) && resLen > 0 ? resLen : countedTxBytes;
      if (txBytes > 0) {
        httpTxBytesTotal += txBytes;
      }
    };

    res.once("finish", () => finalize(true));
    res.once("close", () => finalize(false));

    next();
  };
}

function readEventLoopLagSnapshot(resetHistogram: boolean): { p50: number; p99: number; max: number } {
  if (!eventLoopHistogram) {
    return { p50: lastLagP50Ms, p99: lastLagP99Ms, max: lastLagMaxMs };
  }
  const hasData = eventLoopHistogram.count > 0;
  const p50 = hasData ? round2(Math.max(0, eventLoopHistogram.percentile(50) / 1e6)) : 0;
  const p99 = hasData ? round2(Math.max(0, eventLoopHistogram.percentile(99) / 1e6)) : 0;
  const max = hasData ? round2(Math.max(0, eventLoopHistogram.max / 1e6)) : 0;
  lastLagP50Ms = p50;
  lastLagP99Ms = p99;
  lastLagMaxMs = max;
  if (resetHistogram) {
    eventLoopHistogram.reset();
  }
  return { p50, p99, max };
}

/**
 * Снимает один сэмпл нагрузки, сбрасывает счётчики 5-секундного бакета и добавляет точку в ring buffer.
 */
export function recordServerLoadSample(nowMs = Date.now()): ServerLoadPointDto {
  const elapsedMs = Math.max(100, nowMs - lastSampleAtMs);
  const elapsedSec = elapsedMs / 1000;
  lastSampleAtMs = nowMs;

  const cores = Math.max(1, os.cpus().length);
  const curCpuTotals = readCpuTotals();
  let cpuPct = 0;
  if (prevCpuTotals) {
    const dTotal = curCpuTotals.total - prevCpuTotals.total;
    const dIdle = curCpuTotals.idle - prevCpuTotals.idle;
    if (dTotal > 0) {
      cpuPct = round1(clamp((1 - dIdle / dTotal) * 100, 0, 100));
    }
  } else {
    const load1 = os.loadavg()[0] || 0;
    cpuPct = round1(clamp((load1 / cores) * 100, 0, 100));
  }
  prevCpuTotals = curCpuTotals;

  const curProcCpu = process.cpuUsage();
  let procCpuPct = 0;
  if (prevProcCpu) {
    const dUser = Math.max(0, curProcCpu.user - prevProcCpu.user);
    const dSys = Math.max(0, curProcCpu.system - prevProcCpu.system);
    const elapsedUs = elapsedMs * 1000;
    procCpuPct = round1(clamp(((dUser + dSys) / (elapsedUs * cores)) * 100, 0, 100));
  }
  prevProcCpu = curProcCpu;

  const curElu = performance.eventLoopUtilization();
  let eluPct = 0;
  if (prevElu) {
    const diff = performance.eventLoopUtilization(curElu, prevElu);
    eluPct = round1(clamp((diff.utilization || 0) * 100, 0, 100));
  } else {
    eluPct = round1(clamp((curElu.utilization || 0) * 100, 0, 100));
  }
  prevElu = curElu;

  const lag = readEventLoopLagSnapshot(true);

  const curNet = readNetCounters();
  let netRxBps = 0;
  let netTxBps = 0;
  if (prevNetCounters && prevNetCounters.source === curNet.source) {
    const dRx = Math.max(0, curNet.rxBytes - prevNetCounters.rxBytes);
    const dTx = Math.max(0, curNet.txBytes - prevNetCounters.txBytes);
    netRxBps = Math.round(dRx / elapsedSec);
    netTxBps = Math.round(dTx / elapsedSec);
  }
  prevNetCounters = curNet;

  const hostMem = readHostMemoryBytes();
  const ramPct =
    hostMem.totalBytes > 0 ? round1(clamp((hostMem.usedBytes / hostMem.totalBytes) * 100, 0, 100)) : 0;
  const mem = process.memoryUsage();
  const rssMb = round1(mem.rss / 1024 / 1024);
  const heapUsedMb = round1(mem.heapUsed / 1024 / 1024);

  const sortedLat = [...bucketLatencies].sort((a, b) => a - b);
  const p50Ms = round1(computePercentile(sortedLat, 50));
  const p95Ms = round1(computePercentile(sortedLat, 95));
  const p99Ms = round1(computePercentile(sortedLat, 99));

  const bucketTotal = bucket2xx + bucket3xx + bucket4xx + bucket5xx;
  const errorRatePct = bucketTotal > 0 ? round2(((bucket4xx + bucket5xx) / bucketTotal) * 100) : 0;
  const rpsWindowSec = Math.max(1, elapsedSec);
  const rps = round2(bucketReqCount / rpsWindowSec);
  const load1 = round2(os.loadavg()[0] || 0);

  const point: ServerLoadPointDto = {
    ts: nowMs,
    cpuPct,
    procCpuPct,
    load1,
    ramPct,
    rssMb,
    heapUsedMb,
    rps,
    p50Ms,
    p95Ms,
    p99Ms,
    http2xx: bucket2xx,
    http3xx: bucket3xx,
    http4xx: bucket4xx,
    http5xx: bucket5xx,
    errorRatePct,
    inFlight: inFlightCount,
    inFlightPeak: Math.max(inFlightCount, bucketInFlightPeak),
    eventLoopLagP99Ms: lag.p99,
    eluPct,
    netRxBps,
    netTxBps,
  };

  history.push(point);
  if (history.length > SERVER_LOAD_MAX_POINTS) {
    history.splice(0, history.length - SERVER_LOAD_MAX_POINTS);
  }
  pruneRollingLatencies(nowMs);

  // Сброс счётчиков 5-секундного бакета
  bucketReqCount = 0;
  bucket2xx = 0;
  bucket3xx = 0;
  bucket4xx = 0;
  bucket5xx = 0;
  bucketLatencies = [];
  bucketInFlightPeak = inFlightCount;

  return point;
}

/**
 * Запускает фоновый сборщик метрик каждые 5 секунд.
 * Вызывать только из `index.ts` после `app.listen()` — не в `createApp()`, чтобы тесты не держали таймер.
 */
export function startServerLoadSampler(): void {
  if (samplerTimer) return;
  if (!eventLoopHistogram) {
    try {
      eventLoopHistogram = monitorEventLoopDelay({ resolution: 20 });
      eventLoopHistogram.enable();
    } catch {
      eventLoopHistogram = null;
    }
  }
  // Первый сэмпл использует fallback (loadAvg / общую ELU) и сразу задаёт базовую точку для 5-секундных дельт
  recordServerLoadSample(Date.now());

  samplerTimer = setInterval(() => {
    recordServerLoadSample(Date.now());
  }, SERVER_LOAD_SAMPLE_INTERVAL_MS);
  samplerTimer.unref();
}

export function stopServerLoadSampler(): void {
  if (samplerTimer) {
    clearInterval(samplerTimer);
    samplerTimer = null;
  }
  if (eventLoopHistogram) {
    try {
      eventLoopHistogram.disable();
    } catch {
      /* ignore */
    }
    eventLoopHistogram = null;
  }
}

/**
 * Возвращает полный снимок нагрузки на сервер и историю ring buffer.
 * Если таймер не запущен (например, в тестах) или история пуста — снимает мгновенный сэмпл.
 */
export function getServerLoadSnapshot(nowMs = Date.now()): ServerLoadSnapshotDto {
  if (history.length === 0 || (!samplerTimer && bucketReqCount > 0)) {
    recordServerLoadSample(nowMs);
  }
  pruneRollingLatencies(nowMs);

  const latest = history[history.length - 1];
  const cores = Math.max(1, os.cpus().length);
  const loadRaw = os.loadavg();
  const loadAvg: [number, number, number] = [
    round2(loadRaw[0] || 0),
    round2(loadRaw[1] || 0),
    round2(loadRaw[2] || 0),
  ];

  const { totalBytes, freeBytes, usedBytes } = readHostMemoryBytes();
  const mbDiv = 1024 * 1024;
  const totalMb = round1(totalBytes / mbDiv);
  const usedMb = round1(usedBytes / mbDiv);
  const freeMb = round1(freeBytes / mbDiv);
  const usedPct = totalBytes > 0 ? round1(clamp((usedBytes / totalBytes) * 100, 0, 100)) : 0;

  const mem = process.memoryUsage();
  const heapStats = v8.getHeapStatistics();
  const rssMb = round1(mem.rss / mbDiv);
  const heapUsedMb = round1(mem.heapUsed / mbDiv);
  const heapTotalMb = round1(mem.heapTotal / mbDiv);
  const heapLimitMb = round1((heapStats.heap_size_limit || 0) / mbDiv);

  let peakRps = 0;
  let totalWindowRequests = 0;
  let c2xx = 0;
  let c3xx = 0;
  let c4xx = 0;
  let c5xx = 0;
  let peakInFlight = inFlightCount;

  for (const pt of history) {
    if (pt.rps > peakRps) peakRps = pt.rps;
    const ptTotal = pt.http2xx + pt.http3xx + pt.http4xx + pt.http5xx;
    totalWindowRequests += ptTotal;
    c2xx += pt.http2xx;
    c3xx += pt.http3xx;
    c4xx += pt.http4xx;
    c5xx += pt.http5xx;
    if (pt.inFlightPeak > peakInFlight) peakInFlight = pt.inFlightPeak;
  }

  // Учитываем ещё не сброшенные в бакет запросы для мгновенной актуальности
  c2xx += bucket2xx;
  c3xx += bucket3xx;
  c4xx += bucket4xx;
  c5xx += bucket5xx;
  totalWindowRequests += bucket2xx + bucket3xx + bucket4xx + bucket5xx;
  if (bucketInFlightPeak > peakInFlight) peakInFlight = bucketInFlightPeak;

  const totalCodes = c2xx + c3xx + c4xx + c5xx;
  const errorRatePct = totalCodes > 0 ? round2(((c4xx + c5xx) / totalCodes) * 100) : 0;
  const serverErrorRatePct = totalCodes > 0 ? round2((c5xx / totalCodes) * 100) : 0;

  const sortedRolling = rollingLatencies.map((item) => item.ms).sort((a, b) => a - b);
  const latAvg =
    sortedRolling.length > 0
      ? round1(sortedRolling.reduce((acc, v) => acc + v, 0) / sortedRolling.length)
      : 0;

  const netSource = prevNetCounters?.source ?? (process.platform === "linux" ? "proc_net_dev" : "http_bytes");
  const disk = readDiskStats();

  return {
    ok: true,
    timestamp: new Date().toISOString(),
    intervalSec: SERVER_LOAD_SAMPLE_INTERVAL_MS / 1000,
    uptimeSec: Math.floor(process.uptime()),
    platform: process.platform,
    netSource,
    current: {
      cpu: {
        totalPct: latest.cpuPct,
        processPct: latest.procCpuPct,
        cores,
        loadAvg,
      },
      memory: {
        totalMb,
        usedMb,
        freeMb,
        usedPct,
        rssMb,
        heapUsedMb,
        heapTotalMb,
        heapLimitMb,
      },
      rps: {
        current: latest.rps,
        peak: round2(peakRps),
        totalWindowRequests,
      },
      latency: {
        p50Ms: round1(computePercentile(sortedRolling, 50)),
        p95Ms: round1(computePercentile(sortedRolling, 95)),
        p99Ms: round1(computePercentile(sortedRolling, 99)),
        avgMs: latAvg,
        sampleCount: sortedRolling.length,
      },
      httpCodes: {
        c2xx,
        c3xx,
        c4xx,
        c5xx,
        total: totalCodes,
        errorRatePct,
        serverErrorRatePct,
      },
      connections: {
        inFlight: inFlightCount,
        peak: peakInFlight,
      },
      eventLoop: {
        lagP50Ms: lastLagP50Ms,
        lagP99Ms: lastLagP99Ms,
        lagMaxMs: lastLagMaxMs,
        eluPct: latest.eluPct,
      },
      network: {
        rxBps: latest.netRxBps,
        txBps: latest.netTxBps,
        source: netSource,
      },
      disk,
    },
    history: [...history],
  };
}

export function getInFlightCountForTests(): number {
  return inFlightCount;
}

export function resetServerLoadMetricsForTests(): void {
  stopServerLoadSampler();
  history.length = 0;
  prevCpuTotals = null;
  prevProcCpu = null;
  prevElu = null;
  prevNetCounters = null;
  lastSampleAtMs = Date.now();
  bucketReqCount = 0;
  bucket2xx = 0;
  bucket3xx = 0;
  bucket4xx = 0;
  bucket5xx = 0;
  bucketLatencies = [];
  bucketInFlightPeak = 0;
  inFlightCount = 0;
  rollingLatencies = [];
  httpRxBytesTotal = 0;
  httpTxBytesTotal = 0;
  lastLagP50Ms = 0;
  lastLagP99Ms = 0;
  lastLagMaxMs = 0;
}
