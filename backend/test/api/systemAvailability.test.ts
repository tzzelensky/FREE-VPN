import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import {
  resetSystemAvailabilityMonitorForTests,
  runSystemAvailabilityCheckOnce,
} from "../../src/systemAvailabilityMonitor.js";

describe("System Availability Monitor & Alerts", () => {
  beforeEach(() => {
    resetTestData();
    resetSystemAvailabilityMonitorForTests();
  });

  it("требует авторизацию для /api/health/availability и связанных маршрутов", async () => {
    const app = getTestApp();
    await request(app).get("/api/health/availability").expect(401);
    await request(app).post("/api/health/availability/check").expect(401);
    await request(app).post("/api/health/availability/test-alert").expect(401);
  });

  it("отдаёт снимок проверок для авторизованного администратора", async () => {
    const app = getTestApp();
    const agent = await loginAsAdmin(app);
    const res = await agent.post("/api/health/availability/check").expect(200);
    expect(res.body).toHaveProperty("overall");
    expect(Array.isArray(res.body.checks)).toBe(true);
    expect(res.body.checks.some((c: { id: string }) => c.id === "system_workers_and_memory")).toBe(true);

    const getRes = await agent.get("/api/health/availability").expect(200);
    expect(getRes.body.checkedAt).toBeTruthy();
  });

  it("реализует anti-flap (4 ошибки подряд), cooldown и recovery-алерт после 2 успешных проверок", async () => {
    const prevPublic = process.env.PUBLIC_API_URL;
    process.env.PUBLIC_API_URL = "https://panel.example.com";
    try {
      const sentAlerts: string[] = [];
      const notify = vi.fn(async (html: string) => {
        sentAlerts.push(html);
        return true;
      });

      let now = 1_700_000_000_000;
      const nowMs = () => now;

      // 1–3 ошибки подряд: degraded, алерта ещё нет (anti-flap)
      for (let i = 1; i <= 3; i++) {
        const snap = await runSystemAvailabilityCheckOnce({
          sendAlerts: true,
          overrides: {
            httpProbe: async () => ({ ok: false, latencyMs: 5000, error: "Таймаут (15000 мс)" }),
            notify,
            nowMs,
          },
        });
        const p = snap.checks.find((c) => c.id === "public_panel_https");
        expect(p?.status).toBe("degraded");
        expect(sentAlerts).toHaveLength(0);
        now += 60_000;
      }

      // 4-я ошибка подряд: down, уходит красный алерт
      const s4 = await runSystemAvailabilityCheckOnce({
        sendAlerts: true,
        overrides: {
          httpProbe: async () => ({ ok: false, latencyMs: 5000, error: "HTTP 502" }),
          notify,
          nowMs,
        },
      });
      const p4 = s4.checks.find((c) => c.id === "public_panel_https");
      expect(p4?.status).toBe("down");
      expect(sentAlerts).toHaveLength(1);
      expect(sentAlerts[0]).toContain("Алерт доступности");
      expect(sentAlerts[0]).toContain("HTTP 502");

      // 5-я ошибка через 1 минуту: cooldown 60 мин, повторного спама нет
      now += 60_000;
      await runSystemAvailabilityCheckOnce({
        sendAlerts: true,
        overrides: {
          httpProbe: async () => ({ ok: false, latencyMs: 5000, error: "HTTP 502" }),
          notify,
          nowMs,
        },
      });
      expect(sentAlerts).toHaveLength(1);

      // 1-е восстановление: ждём подтверждения (anti-flap)
      now += 60_000;
      await runSystemAvailabilityCheckOnce({
        sendAlerts: true,
        overrides: {
          httpProbe: async () => ({ ok: true, latencyMs: 85 }),
          notify,
          nowMs,
        },
      });
      expect(sentAlerts).toHaveLength(1);

      // 2-е восстановление подряд: уходит зелёный recovery-алерт
      now += 60_000;
      const sOk = await runSystemAvailabilityCheckOnce({
        sendAlerts: true,
        overrides: {
          httpProbe: async () => ({ ok: true, latencyMs: 80 }),
          notify,
          nowMs,
        },
      });
      const pOk = sOk.checks.find((c) => c.id === "public_panel_https");
      expect(pOk?.status).toBe("ok");
      expect(sentAlerts).toHaveLength(2);
      expect(sentAlerts[1]).toContain("Восстановлено");
    } finally {
      if (prevPublic === undefined) delete process.env.PUBLIC_API_URL;
      else process.env.PUBLIC_API_URL = prevPublic;
    }
  });
});
