import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { handle, UNAUTHORIZED_EVENT } from "./client";

describe("api/client 401 unauthorized handling", () => {
  const target = new EventTarget();
  const prevWindow = (globalThis as { window?: unknown }).window;

  beforeEach(() => {
    vi.restoreAllMocks();
    (globalThis as { window?: unknown }).window = target;
  });

  afterEach(() => {
    if (prevWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  });

  it("dispatches vpn:unauthorized when requireAuth returns 401 unauthorized", async () => {
    const spy = vi.fn();
    target.addEventListener(UNAUTHORIZED_EVENT, spy);
    try {
      const res = new Response(JSON.stringify({ error: "unauthorized" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
      await expect(handle(res)).rejects.toThrow("unauthorized");
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      target.removeEventListener(UNAUTHORIZED_EVENT, spy);
    }
  });

  it("does NOT dispatch vpn:unauthorized on password validation 401 errors", async () => {
    const spy = vi.fn();
    target.addEventListener(UNAUTHORIZED_EVENT, spy);
    try {
      const res1 = new Response(JSON.stringify({ error: "invalid_old_password" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
      await expect(handle(res1)).rejects.toThrow("invalid_old_password");

      const res2 = new Response(JSON.stringify({ error: "invalid_password", message: "Неверный пароль" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
      await expect(handle(res2)).rejects.toThrow("invalid_password");

      expect(spy).not.toHaveBeenCalled();
    } finally {
      target.removeEventListener(UNAUTHORIZED_EVENT, spy);
    }
  });
});
