import { afterEach, describe, expect, it, vi } from "vitest";
import { login, LOGIN_FETCH_TIMEOUT_MS, loginVerifyCode } from "./auth";

describe("api/auth login timeout & error handling", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("aborts login and throws login_timeout when server hangs past LOGIN_FETCH_TIMEOUT_MS", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const pending = login("vpnpanel", "secret");
    const assertion = expect(pending).rejects.toThrow("login_timeout");
    await vi.advanceTimersByTimeAsync(LOGIN_FETCH_TIMEOUT_MS + 10);
    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("aborts loginVerifyCode and throws login_timeout on stall", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const pending = loginVerifyCode("123456");
    const assertion = expect(pending).rejects.toThrow("login_timeout");
    await vi.advanceTimersByTimeAsync(LOGIN_FETCH_TIMEOUT_MS + 10);
    await assertion;
  });

  it("returns ok response on successful login", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await login("vpnpanel", "secret", "my-path");
    expect(res).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/auth/login",
      expect.objectContaining({
        method: "POST",
        credentials: "include",
        body: JSON.stringify({ username: "vpnpanel", password: "secret", accessPath: "my-path" }),
      }),
    );
  });
});
