import { describe, expect, it } from "vitest";
import { createConcurrencyLimiter } from "../../src/concurrency.js";

describe("ConcurrencyLimiter", () => {
  it("limits parallel execution to specified concurrency", async () => {
    const limit = createConcurrencyLimiter(2);
    let active = 0;
    let maxObservedActive = 0;

    const task = async () => {
      active++;
      if (active > maxObservedActive) {
        maxObservedActive = active;
      }
      await new Promise((r) => setTimeout(r, 20));
      active--;
    };

    await Promise.all([
      limit(task),
      limit(task),
      limit(task),
      limit(task),
      limit(task),
    ]);

    expect(maxObservedActive).toBe(2);
    expect(limit.activeCount).toBe(0);
    expect(limit.pendingCount).toBe(0);
  });

  it("handles errors without permanently locking the queue", async () => {
    const limit = createConcurrencyLimiter(1);

    await expect(
      limit(async () => {
        throw new Error("failed");
      }),
    ).rejects.toThrow("failed");

    expect(limit.activeCount).toBe(0);

    const result = await limit(async () => 123);
    expect(result).toBe(123);
  });
});
