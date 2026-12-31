import { beforeEach, describe, expect, it } from "vitest";
import {
  getSystemLogsStats,
  parseSystemLogQuery,
  querySystemLogs,
  recordSystemLog,
  resetSystemLogsMemoryForTests,
} from "../../src/systemLogsStore.js";

describe("systemLogsStore query & stats (in-memory)", () => {
  beforeEach(() => {
    resetSystemLogsMemoryForTests();
  });

  it("parses KQL-like tokens and free text", () => {
    const q = parseSystemLogQuery('level:error category:payments,auth status:>=400 method:post "чек не найден"');
    expect(q.levels).toEqual(["error"]);
    expect(q.categories).toEqual(["payments", "auth"]);
    expect(q.methods).toEqual(["POST"]);
    expect(q.statusRules).toEqual([{ op: ">=", code: 400 }]);
    expect(q.freeText).toEqual(["чек не найден"]);
  });

  it("filters logs, builds histogram buckets and facets", async () => {
    recordSystemLog({
      level: "info",
      category: "users",
      source: "api",
      action: "post.users",
      method: "POST",
      path: "/api/users",
      statusCode: 201,
      durationMs: 42,
      message: "Создана подписка",
    });
    recordSystemLog({
      level: "error",
      category: "payments",
      source: "payment",
      action: "receipt.auto_check_error",
      statusCode: 502,
      message: "Ошибка распознавания чека Gemini",
      meta: { secretToken: "hide-me", sessionId: "abc" },
    });

    const all = await querySystemLogs({ limit: 50 });
    expect(all.items.length).toBe(2);

    const onlyErr = await querySystemLogs({ q: "level:error category:payments status:>=500" });
    expect(onlyErr.items.length).toBe(1);
    expect(onlyErr.items[0]!.message).toContain("Gemini");
    expect((onlyErr.items[0]!.meta as Record<string, unknown>).secretToken).toBe("[REDACTED]");

    const stats = await getSystemLogsStats({});
    expect(stats.totalInRange).toBe(2);
    expect(stats.histogram.length).toBeGreaterThan(0);
    expect(stats.facets.category.find((c) => c.value === "payments")?.count).toBe(1);
    expect(stats.facets.level.find((c) => c.value === "error")?.count).toBe(1);
  });
});
