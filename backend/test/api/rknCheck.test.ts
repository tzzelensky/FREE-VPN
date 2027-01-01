import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkPanelRknStatus,
  classifyEnternoRknResult,
  clearRknCheckCache,
  isPrivateIpv4,
  isValidIpv4,
  sanitizeRknTarget,
} from "../../src/rknCheckService.js";
import { loginAsAdmin } from "../helpers/auth.js";
import { defaultPanelSettings } from "../../src/panelSettingsTypes.js";
import { getPanelSettings, initPanelSettings } from "../../src/panelSettings.js";
import { getTestApp, resetTestData } from "../helpers/app.js";

describe("Panel RKN Check (enterno.io/rkn)", () => {
  beforeEach(() => {
    vi.stubEnv("RKN_CHECK_ENABLED", undefined);
    resetTestData();
    clearRknCheckCache();
  });

  afterEach(() => { vi.unstubAllEnvs(); });

  it("defaults to on and honors an explicit legacy opt-out", () => {
    expect(defaultPanelSettings().security.rknCheckEnabled).toBe(true);
    vi.stubEnv("RKN_CHECK_ENABLED", "0");
    expect(defaultPanelSettings().security.rknCheckEnabled).toBe(false);
  });

  it("persists the switch and skips even forced requests while off", async () => {
    const agent = await loginAsAdmin(getTestApp());
    await agent.patch("/api/settings").send({security: {rknCheckEnabled: false}}).expect(200);
    await agent.patch("/api/settings").send({security: {maskSecrets: true}}).expect(200);
    initPanelSettings();
    expect(getPanelSettings().security.rknCheckEnabled).toBe(false);
    const fetchImpl = vi.fn();
    const res = await checkPanelRknStatus({ target: "panel.example", force: true, fetchImpl });
    expect(res.error).toBe("disabled");
    expect(fetchImpl).not.toHaveBeenCalled();
    await agent.patch("/api/settings").send({security: {rknCheckEnabled: true}}).expect(200);
    initPanelSettings();
    expect(getPanelSettings().security.rknCheckEnabled).toBe(true);
  });

  it("validates and sanitizes targets safely", () => {
    expect(isValidIpv4("198.51.100.10")).toBe(true);
    expect(isValidIpv4("999.1.1.1")).toBe(false);
    expect(isPrivateIpv4("127.0.0.1")).toBe(true);
    expect(isPrivateIpv4("192.168.1.5")).toBe(true);
    expect(isPrivateIpv4("198.51.100.10")).toBe(false);

    expect(sanitizeRknTarget("https://198.51.100.10:443/path")).toBe("198.51.100.10");
    expect(sanitizeRknTarget("  Example.COM/foo ")).toBe("example.com");
    expect(sanitizeRknTarget("vpn.example.com, 10.0.0.1")).toBe("vpn.example.com");
    expect(sanitizeRknTarget("localhost")).toBe("");
    expect(sanitizeRknTarget("not a host; rm -rf /")).toBe("");
    expect(sanitizeRknTarget("")).toBe("");
  });

  it("classifies clean + reachable from RF as ok (green)", () => {
    const res = classifyEnternoRknResult(
      "198.51.100.10",
      { blocked: false, verdict: "clean", verdict_ru: "Блокировок не обнаружено" },
      {
        host: "198.51.100.10",
        regions: [{ region: "ru-msk", name: "Россия (Москва)", flag: "🇷🇺", is_up: 1, status_code: 200, response_time_ms: 64 }],
      },
    );
    expect(res.status).toBe("ok");
    expect(res.blocked).toBe(false);
    expect(res.reachableFromRu).toBe(true);
    expect(res.http404Fallback).toBe(false);
    expect(res.httpStatusCode).toBe(200);
    expect(res.responseTimeMs).toBe(64);
  });

  it("classifies clean + Moscow HTTP 404 response from nginx bare IP as ok with http404Fallback", () => {
    const res = classifyEnternoRknResult(
      "198.51.100.10",
      { blocked: false, verdict: "clean", verdict_ru: "Блокировок не обнаружено" },
      {
        host: "198.51.100.10",
        regions: [
          {
            region: "ru-msk",
            name: "Россия (Москва)",
            flag: "🇷🇺",
            is_up: 0,
            status_code: 404,
            response_time_ms: 80,
            error: "Not Found",
          },
        ],
      },
    );
    expect(res.status).toBe("ok");
    expect(res.blocked).toBe(false);
    expect(res.reachableFromRu).toBe(true);
    expect(res.http404Fallback).toBe(true);
    expect(res.httpStatusCode).toBe(404);
    expect(res.responseTimeMs).toBe(80);
  });

  it("classifies clean + no response from RF as unreachable (yellow)", () => {
    const res = classifyEnternoRknResult(
      "198.51.100.10",
      { blocked: false, verdict: "clean", verdict_ru: "Блокировок не обнаружено" },
      {
        host: "198.51.100.10",
        regions: [
          {
            region: "ru-msk",
            name: "Россия (Москва)",
            flag: "🇷🇺",
            is_up: 0,
            status_code: null,
            response_time_ms: null,
            error: "Connection timed out",
          },
        ],
      },
    );
    expect(res.status).toBe("unreachable");
    expect(res.blocked).toBe(false);
    expect(res.reachableFromRu).toBe(false);
    expect(res.http404Fallback).toBe(false);
  });

  it("classifies blocked in RKN registry as blocked (red)", () => {
    const res = classifyEnternoRknResult(
      "1.2.3.4",
      {
        blocked: true,
        verdict: "blocked",
        verdict_ru: "Заблокирован",
        authority: "Генпрокуратура",
        date_added: "2026-01-15",
      },
      {
        host: "1.2.3.4",
        regions: [{ region: "ru-msk", name: "Россия (Москва)", flag: "🇷🇺", is_up: 0, status_code: null, response_time_ms: null }],
      },
    );
    expect(res.status).toBe("blocked");
    expect(res.blocked).toBe(true);
    expect(res.authority).toBe("Генпрокуратура");
    expect(res.dateAdded).toBe("2026-01-15");
  });

  it("classifies missing upstream data as unknown", () => {
    const res = classifyEnternoRknResult("198.51.100.10", null, null);
    expect(res.status).toBe("unknown");
    expect(res.ok).toBe(false);
  });

  it("does NOT falsely report ok/clean when rkn.php failed (rknData is null) even if availability is up", () => {
    const res = classifyEnternoRknResult("198.51.100.10", null, {
      host: "198.51.100.10",
      regions: [{ region: "ru-msk", name: "Россия (Москва)", flag: "🇷🇺", is_up: 1, status_code: 200, response_time_ms: 55 }],
    });
    expect(res.status).toBe("unknown");
    expect(res.ok).toBe(false);
    expect(res.reachableFromRu).toBe(true);
    expect(res.registryVerdict).toBeNull();
  });

  it("evaluates RU regions specifically when non-RU regions are also returned", () => {
    const res = classifyEnternoRknResult(
      "198.51.100.10",
      { blocked: false, verdict: "clean", verdict_ru: "Блокировок не обнаружено" },
      {
        host: "198.51.100.10",
        regions: [
          { region: "eu-de", name: "Германия", flag: "🇩🇪", is_up: 1, status_code: 200, response_time_ms: 18 },
          { region: "ru-msk", name: "Россия (Москва)", flag: "🇷🇺", is_up: 0, status_code: null, response_time_ms: null, error: "Connection timed out" },
        ],
      },
    );
    expect(res.status).toBe("unreachable");
    expect(res.reachableFromRu).toBe(false);
    expect(res.httpStatusCode).toBeNull();
    expect(res.detail).toContain("Connection timed out");
  });

  it("does not cache partial-failure unknown results", async () => {
    let calls = 0;
    const partialFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://enterno.io/rkn") {
        calls += 1;
        return new Response('<input type="hidden" id="rknToken" value="tok123" />', { status: 200 });
      }
      if (url === "https://enterno.io/api/rkn.php") {
        return new Response(JSON.stringify({ status: "success", data: { blocked: false, verdict: "clean" } }), { status: 200 });
      }
      if (url === "https://enterno.io/api/rkn-availability.php") {
        throw new Error("availability timeout");
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;

    const first = await checkPanelRknStatus({ target: "198.51.100.10", fetchImpl: partialFetch });
    expect(first.status).toBe("unknown");
    expect(calls).toBe(1);

    const second = await checkPanelRknStatus({ target: "198.51.100.10", fetchImpl: partialFetch });
    expect(second.status).toBe("unknown");
    expect(second.cached).toBe(false);
    expect(calls).toBe(2);
  });

  it("fetches CSRF token, queries both enterno endpoints, caches result, and supports force refresh", async () => {
    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "https://enterno.io/rkn") {
        return new Response('<input type="hidden" id="rknToken" value="tok123" />', {
          status: 200,
          headers: { "set-cookie": "PHPSESSID=abc; path=/" },
        });
      }
      if (url === "https://enterno.io/api/rkn.php") {
        return new Response(
          JSON.stringify({ status: "success", data: { blocked: false, verdict: "clean", verdict_ru: "Чисто" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (url === "https://enterno.io/api/rkn-availability.php") {
        return new Response(
          JSON.stringify({
            status: "success",
            data: {
              host: "198.51.100.10",
              regions: [{ region: "ru-msk", name: "Россия (Москва)", flag: "🇷🇺", is_up: 1, status_code: 200, response_time_ms: 42 }],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;

    const first = await checkPanelRknStatus({ target: "198.51.100.10", fetchImpl: mockFetch });
    expect(first.ok).toBe(true);
    expect(first.status).toBe("ok");
    expect(first.cached).toBe(false);
    expect(mockFetch).toHaveBeenCalledTimes(3);

    const second = await checkPanelRknStatus({ target: "198.51.100.10", fetchImpl: mockFetch });
    expect(second.cached).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(3);

    const forced = await checkPanelRknStatus({ target: "198.51.100.10", force: true, fetchImpl: mockFetch });
    expect(forced.cached).toBe(false);
    expect(mockFetch).toHaveBeenCalledTimes(6);
  });

  it("handles upstream errors gracefully without throwing", async () => {
    const failingFetch = vi.fn(async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;

    const res = await checkPanelRknStatus({ target: "198.51.100.10", fetchImpl: failingFetch });
    expect(res.ok).toBe(false);
    expect(res.status).toBe("unknown");
    expect(res.error).toContain("network down");
  });

  it("GET /api/health/rkn-check requires authentication", async () => {
    const app = getTestApp();
    const request = (await import("supertest")).default;
    await request(app).get("/api/health/rkn-check").expect(401);
  });
});
