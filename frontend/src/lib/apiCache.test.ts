import { describe, expect, it, beforeEach } from "vitest";
import { getCached, setCached, invalidateCache, fetchWithCache } from "./apiCache";

describe("apiCache", () => {
  beforeEach(() => {
    invalidateCache();
  });

  it("stores and retrieves cached data", () => {
    setCached("test_key", { count: 42 });
    const cached = getCached<{ count: number }>("test_key", 10_000);
    expect(cached).toEqual({ count: 42 });
  });

  it("respects maxAgeMs for stale data", async () => {
    setCached("expired_key", "old");
    const immediately = getCached<string>("expired_key", 50);
    expect(immediately).toBe("old");

    await new Promise((r) => setTimeout(r, 60));
    const expired = getCached<string>("expired_key", 50);
    expect(expired).toBeUndefined();
  });

  it("invalidates cache by prefix", () => {
    setCached("servers:1", "srv1");
    setCached("servers:2", "srv2");
    setCached("users:1", "usr1");

    invalidateCache("servers:");

    expect(getCached("servers:1")).toBeUndefined();
    expect(getCached("servers:2")).toBeUndefined();
    expect(getCached("users:1")).toBe("usr1");
  });

  it("fetchWithCache returns cached value and performs background update", async () => {
    let callCount = 0;
    const fetcher = async () => {
      callCount++;
      return `data_v${callCount}`;
    };

    // First call: fresh fetch
    const first = await fetchWithCache("swr_key", fetcher, { ttlMs: 10 });
    expect(first).toBe("data_v1");
    expect(callCount).toBe(1);

    await new Promise((r) => setTimeout(r, 20));

    // Second call: data is stale, returns cached immediately while revalidating
    let updatedData: string | null = null;
    const second = await fetchWithCache("swr_key", fetcher, {
      ttlMs: 10,
      onBackgroundUpdate: (fresh) => {
        updatedData = fresh;
      },
    });

    expect(second).toBe("data_v1"); // instant stale return
    await new Promise((r) => setTimeout(r, 20));
    expect(updatedData).toBe("data_v2");
    expect(callCount).toBe(2);
  });
});
