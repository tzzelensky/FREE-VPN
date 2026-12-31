import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import { resetSystemLogsMemoryForTests, recordSystemLog } from "../../src/systemLogsStore.js";
import * as deepseekAi from "../../src/deepseekAi.js";

describe("API /api/system-logs", () => {
  const app = getTestApp();

  beforeEach(() => {
    resetTestData();
    resetSystemLogsMemoryForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("requires authentication for all endpoints", async () => {
    const r1 = await request(app).get("/api/system-logs");
    expect(r1.status).toBe(401);
    const r2 = await request(app).get("/api/system-logs/stats");
    expect(r2.status).toBe(401);
    const r3 = await request(app).post("/api/system-logs/1/explain");
    expect(r3.status).toBe(401);
    const r4 = await request(app).delete("/api/system-logs");
    expect(r4.status).toBe(401);
  });

  it("returns logs, stats, caches DeepSeek explanation and clears logs", async () => {
    const agent = await loginAsAdmin(app);

    recordSystemLog({
      level: "error",
      category: "payments",
      source: "payment",
      action: "receipt.auto_check_error",
      message: "Тестовая ошибка распознавания чека",
      meta: { password: "must-be-redacted" },
    });

    const listRes = await agent.get("/api/system-logs?q=level:error");
    expect(listRes.status).toBe(200);
    expect(listRes.body.items.length).toBeGreaterThanOrEqual(1);
    const target = listRes.body.items[0];
    expect(target.meta.password).toBe("[REDACTED]");

    const statsRes = await agent.get("/api/system-logs/stats");
    expect(statsRes.status).toBe(200);
    expect(statsRes.body.totalInRange).toBeGreaterThanOrEqual(1);
    expect(Array.isArray(statsRes.body.histogram)).toBe(true);

    // Without DeepSeek key returns 400 with friendly code
    vi.spyOn(deepseekAi, "getEffectiveDeepseekSettings").mockReturnValue({
      apiKey: "",
      model: "deepseek-chat",
      baseUrl: "https://api.deepseek.com",
      prompt: "",
      enabled: false,
    });
    const noKeyRes = await agent.post(`/api/system-logs/${target.id}/explain`).send({});
    expect(noKeyRes.status).toBe(400);
    expect(noKeyRes.body.code).toBe("deepseek_not_configured");

    // With DeepSeek key: first call hits API, second returns cached
    vi.spyOn(deepseekAi, "getEffectiveDeepseekSettings").mockReturnValue({
      apiKey: "test-key",
      model: "deepseek-chat",
      baseUrl: "https://api.deepseek.com",
      prompt: "",
      enabled: true,
    });
    const dsSpy = vi
      .spyOn(deepseekAi, "callDeepseekChatCompletion")
      .mockResolvedValue("• Что произошло: сбой проверки чека.\n• Серьёзность: Внимание.");

    const exp1 = await agent.post(`/api/system-logs/${target.id}/explain`).send({});
    expect(exp1.status).toBe(200);
    expect(exp1.body.cached).toBe(false);
    expect(exp1.body.explanation).toContain("сбой проверки чека");
    expect(dsSpy).toHaveBeenCalledTimes(1);

    const exp2 = await agent.post(`/api/system-logs/${target.id}/explain`).send({});
    expect(exp2.status).toBe(200);
    expect(exp2.body.cached).toBe(true);
    expect(dsSpy).toHaveBeenCalledTimes(1);

    const delRes = await agent.delete("/api/system-logs");
    expect(delRes.status).toBe(200);
    expect(delRes.body.deleted).toBeGreaterThanOrEqual(1);
  });
});
