import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { ServerLoadSnapshotDto } from "../../api";
import { ServerLoadBentoView } from "./ServerLoadSection";
import { DualLineChart, SparklineChart, StepLineChart } from "./serverLoadCharts";

function makeSampleSnapshot(overrides?: Partial<ServerLoadSnapshotDto>): ServerLoadSnapshotDto {
  const baseTs = 1_764_000_000_000;
  return {
    ok: true,
    timestamp: new Date(baseTs).toISOString(),
    intervalSec: 5,
    uptimeSec: 3600,
    platform: "linux",
    netSource: "proc_net_dev",
    current: {
      cpu: { totalPct: 24.4, processPct: 4.2, cores: 4, loadAvg: [0.42, 0.38, 0.35] },
      memory: {
        totalMb: 8192,
        usedMb: 4997,
        freeMb: 3195,
        usedPct: 61,
        rssMb: 210,
        heapUsedMb: 92,
        heapTotalMb: 140,
        heapLimitMb: 4096,
      },
      rps: { current: 42.3, peak: 68.5, totalWindowRequests: 1200 },
      latency: { p50Ms: 14, p95Ms: 48, p99Ms: 112, avgMs: 22.4, sampleCount: 250 },
      httpCodes: {
        c2xx: 984,
        c3xx: 0,
        c4xx: 14,
        c5xx: 2,
        total: 1000,
        errorRatePct: 1.6,
        serverErrorRatePct: 0.2,
      },
      connections: { inFlight: 18, peak: 45 },
      eventLoop: { lagP50Ms: 0.8, lagP99Ms: 2.4, lagMaxMs: 9.1, eluPct: 11 },
      network: { rxBps: 1_887_436, txBps: 2_516_582, source: "proc_net_dev" },
      disk: { available: true, path: "/opt/vpn-admin/data", totalGb: 100, usedGb: 48.2, freeGb: 51.8, usedPct: 48.2 },
    },
    history: Array.from({ length: 12 }, (_, idx) => ({
      ts: baseTs + idx * 5_000,
      cpuPct: 15 + idx * 2,
      procCpuPct: 3 + idx * 0.2,
      load1: 0.4,
      ramPct: 60 + (idx % 3),
      rssMb: 205 + idx,
      heapUsedMb: 90 + idx,
      rps: 20 + idx * 2,
      p50Ms: 12 + idx,
      p95Ms: 40 + idx * 2,
      p99Ms: 90 + idx * 3,
      http2xx: 80,
      http3xx: 0,
      http4xx: 1,
      http5xx: idx % 5 === 0 ? 1 : 0,
      errorRatePct: idx % 5 === 0 ? 2.4 : 1.2,
      inFlight: 10 + (idx % 6),
      inFlightPeak: 18 + (idx % 8),
      eventLoopLagP99Ms: 1.2 + idx * 0.1,
      eluPct: 8 + (idx % 5),
      netRxBps: 1_200_000 + idx * 50_000,
      netTxBps: 1_900_000 + idx * 70_000,
    })),
    ...overrides,
  };
}

describe("ServerLoadBentoView SSR render", () => {
  it("renders loading skeleton state", () => {
    const html = renderToStaticMarkup(
      <ServerLoadBentoView
        data={null}
        loading={true}
        error={null}
        windowKey="5m"
        onWindowChange={() => {}}
        onRefresh={() => {}}
      />,
    );
    expect(html).toContain("Нагрузка на сервер");
    expect(html).toContain("Загрузка…");
    expect(html).toContain("srv-load__skeleton");
  });

  it("renders Russian error alert state", () => {
    const html = renderToStaticMarkup(
      <ServerLoadBentoView
        data={null}
        loading={false}
        error="Таймаут запроса"
        windowKey="5m"
        onWindowChange={() => {}}
        onRefresh={() => {}}
      />,
    );
    expect(html).toContain("Не удалось загрузить метрики нагрузки");
    expect(html).toContain("Таймаут запроса");
    expect(html).toContain("Повторить");
  });

  it("renders all 9 load-testing metrics and SVG diagrams in Bento Modern layout", () => {
    const html = renderToStaticMarkup(
      <ServerLoadBentoView
        data={makeSampleSnapshot()}
        loading={false}
        error={null}
        windowKey="5m"
        onWindowChange={() => {}}
        onRefresh={() => {}}
      />,
    );

    expect(html).toContain("Нагрузка на сервер");
    expect(html).toContain("Онлайн");
    expect(html).toContain("1м");
    expect(html).toContain("5м");
    expect(html).toContain("15м");

    // All 8 bento card headings covering all 9 metrics
    expect(html).toContain("CPU и RPS");
    expect(html).toContain("Задержка ответов (Latency)");
    expect(html).toContain("Память RAM и V8 Heap");
    expect(html).toContain("Event Loop (Задержка и ELU)");
    expect(html).toContain("Ошибки и коды (2xx–5xx)");
    expect(html).toContain("Активные соединения");
    expect(html).toContain("Сетевой трафик RX / TX");
    expect(html).toContain("Диск (Хранилище)");

    // Key formatted Russian values
    expect(html).toContain("24%");
    expect(html).toContain("запр/с");
    expect(html).toContain("14 мс");
    expect(html).toContain("48 мс");
    expect(html).toContain("112 мс");
    expect(html).toContain("61%");
    expect(html).toContain("11%");
    expect(html).toContain("98.4% 2xx");
    expect(html).toContain("в обработке");
    expect(html).toContain("Пик: 45");
    expect(html).toContain("48.2 / 100.0 ГБ");

    // Multiple pure SVG charts rendered cleanly
    const svgCount = (html.match(/<svg\b/g) ?? []).length;
    expect(svgCount).toBeGreaterThanOrEqual(8);
    expect(html).not.toContain("NaN");
    expect(html).not.toContain("Infinity");
  });

  it("handles zero-traffic and unavailable-disk edge cases without NaN", () => {
    const emptySnap = makeSampleSnapshot({
      netSource: "http_bytes",
      current: {
        cpu: { totalPct: 0, processPct: 0, cores: 1, loadAvg: [0, 0, 0] },
        memory: {
          totalMb: 1024,
          usedMb: 0,
          freeMb: 1024,
          usedPct: 0,
          rssMb: 50,
          heapUsedMb: 20,
          heapTotalMb: 40,
          heapLimitMb: 512,
        },
        rps: { current: 0, peak: 0, totalWindowRequests: 0 },
        latency: { p50Ms: 0, p95Ms: 0, p99Ms: 0, avgMs: 0, sampleCount: 0 },
        httpCodes: { c2xx: 0, c3xx: 0, c4xx: 0, c5xx: 0, total: 0, errorRatePct: 0, serverErrorRatePct: 0 },
        connections: { inFlight: 0, peak: 0 },
        eventLoop: { lagP50Ms: 0, lagP99Ms: 0, lagMaxMs: 0, eluPct: 0 },
        network: { rxBps: 0, txBps: 0, source: "http_bytes" },
        disk: { available: false, path: "/tmp", totalGb: 0, usedGb: 0, freeGb: 0, usedPct: 0 },
      },
      history: [
        {
          ts: 1_764_000_000_000,
          cpuPct: 0,
          procCpuPct: 0,
          load1: 0,
          ramPct: 0,
          rssMb: 50,
          heapUsedMb: 20,
          rps: 0,
          p50Ms: 0,
          p95Ms: 0,
          p99Ms: 0,
          http2xx: 0,
          http3xx: 0,
          http4xx: 0,
          http5xx: 0,
          errorRatePct: 0,
          inFlight: 0,
          inFlightPeak: 0,
          eventLoopLagP99Ms: 0,
          eluPct: 0,
          netRxBps: 0,
          netTxBps: 0,
        },
      ],
    });

    const html = renderToStaticMarkup(
      <ServerLoadBentoView
        data={emptySnap}
        loading={false}
        error={null}
        windowKey="1m"
        onWindowChange={() => {}}
        onRefresh={() => {}}
      />,
    );
    expect(html).toContain("HTTP-трафик");
    expect(html).toContain("Недоступно");
    expect(html).not.toContain("NaN");
    expect(html).not.toContain("Infinity");
  });

  it("shows stale-data error status and warning banner instead of green Online when refresh fails", () => {
    const snapWith3xx = makeSampleSnapshot();
    snapWith3xx.current.httpCodes = {
      c2xx: 800,
      c3xx: 150,
      c4xx: 40,
      c5xx: 10,
      total: 1000,
      errorRatePct: 5,
      serverErrorRatePct: 1,
    };

    const html = renderToStaticMarkup(
      <ServerLoadBentoView
        data={snapWith3xx}
        loading={false}
        error="502 Bad Gateway"
        windowKey="5m"
        onWindowChange={() => {}}
        onRefresh={() => {}}
      />,
    );

    expect(html).toContain("Ошибка обновления");
    expect(html).not.toContain(">Онлайн<");
    expect(html).toContain("Показаны последние данные");
    expect(html).toContain("502 Bad Gateway");
    expect(html).toContain("15.0% 3xx");
    expect(html).toContain("CPU и RPS");
  });

  it("sanitizes single-element NaN and negative values in SVG mini charts", () => {
    const html = renderToStaticMarkup(
      <div>
        <StepLineChart values={[Number.NaN]} ariaLabel="step" />
        <DualLineChart primaryValues={[-5]} secondaryValues={[Number.NaN]} ariaLabel="dual" />
        <SparklineChart values={[Number.NaN]} ariaLabel="spark" />
      </div>,
    );
    expect(html).not.toContain("NaN");
    expect(html).not.toContain("Infinity");
  });
});
