import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.unmock("../../src/telegram/api.js");
import {
  clearCachedBotUsername,
  getCachedBotUsername,
  resolveTelegramBotUsername,
  sendTelegramHtml,
} from "../../src/telegram/api.js";

describe("Telegram API retry & error diagnostics", () => {
  const prevToken = process.env.TELEGRAM_BOT_TOKEN;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.TELEGRAM_BOT_TOKEN = "123456:test-token";
  });

  afterEach(() => {
    globalThis.fetch = origFetch;
    if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevToken;
    vi.restoreAllMocks();
  });

  it("ретраит временный network fetch failed и успешно доставляет сообщение", async () => {
    let calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls++;
      if (calls === 1) {
        const err = new TypeError("fetch failed");
        (err as Error & { cause?: unknown }).cause = { code: "ECONNRESET" };
        throw err;
      }
      return new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const mid = await sendTelegramHtml(10001, "Hello");
    expect(mid).toBe(42);
    expect(calls).toBe(2);
  });

  it("ретраит HTTP 429 Too Many Requests и успешно завершается", async () => {
    let calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls++;
      if (calls === 1) {
        return new Response(
          JSON.stringify({
            ok: false,
            error_code: 429,
            description: "Too Many Requests: retry after 1",
            parameters: { retry_after: 1 },
          }),
          { status: 429, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ ok: true, result: { message_id: 77 } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const mid = await sendTelegramHtml(10002, "Hello 429");
    expect(mid).toBe(77);
    expect(calls).toBe(2);
  });

  it("НЕ ретраит 403 Forbidden (пользователь заблокировал бота)", async () => {
    let calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls++;
      return new Response(
        JSON.stringify({
          ok: false,
          error_code: 403,
          description: "Forbidden: bot was blocked by the user",
        }),
        { status: 403, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    await expect(sendTelegramHtml(10003, "Blocked")).rejects.toThrow(/blocked/i);
    expect(calls).toBe(1);
  });

  it("включает cause.code в текст ошибки после исчерпания всех попыток", async () => {
    let calls = 0;
    globalThis.fetch = vi.fn(async () => {
      calls++;
      const err = new TypeError("fetch failed");
      (err as Error & { cause?: unknown }).cause = { code: "UND_ERR_SOCKET" };
      throw err;
    }) as typeof fetch;

    await expect(sendTelegramHtml(10004, "Always fail")).rejects.toThrow(
      "network: fetch failed (UND_ERR_SOCKET)",
    );
    expect(calls).toBe(3);
  });

  it("кэширует username из getMe и объединяет параллельные вызовы resolveTelegramBotUsername", async () => {
    const prevBot = process.env.TELEGRAM_BOT_USERNAME;
    delete process.env.TELEGRAM_BOT_USERNAME;
    clearCachedBotUsername();
    try {
      let calls = 0;
      globalThis.fetch = vi.fn(async () => {
        calls++;
        return new Response(JSON.stringify({ ok: true, result: { username: "acme_vpn_bot" } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }) as typeof fetch;

      const [a, b] = await Promise.all([resolveTelegramBotUsername(), resolveTelegramBotUsername()]);
      expect(a).toBe("acme_vpn_bot");
      expect(b).toBe("acme_vpn_bot");
      expect(calls).toBe(1);
      expect(getCachedBotUsername()).toBe("acme_vpn_bot");
    } finally {
      clearCachedBotUsername();
      if (prevBot === undefined) delete process.env.TELEGRAM_BOT_USERNAME;
      else process.env.TELEGRAM_BOT_USERNAME = prevBot;
    }
  });
});
