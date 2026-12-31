import { afterEach, describe, expect, it, vi } from "vitest";
import { getTelegramWebAppTabUrl } from "../../src/telegram/env.js";
import { mainMenuInline } from "../../src/telegram/keyboards.js";

describe("bot Devices hub", () => {
  const prevUrl = process.env.TELEGRAM_WEBAPP_URL;

  afterEach(() => {
    if (prevUrl === undefined) delete process.env.TELEGRAM_WEBAPP_URL;
    else process.env.TELEGRAM_WEBAPP_URL = prevUrl;
    vi.restoreAllMocks();
  });

  it("labels main menu button as 'Устройства' with buydevice callback", () => {
    const kb = mainMenuInline(false, false, false, false, false, true, false, false);
    const flat = kb.inline_keyboard.flat();
    const btn = flat.find((b) => "callback_data" in b && b.callback_data === "buydevice");
    expect(btn).toBeDefined();
    expect(btn?.text).toBe("Устройства");
  });

  it("builds WebApp tab URL with ?tab=devices safely", () => {
    delete process.env.TELEGRAM_WEBAPP_URL;
    expect(getTelegramWebAppTabUrl("devices")).toBe("");

    process.env.TELEGRAM_WEBAPP_URL = "https://vpn.example.com/mysub";
    expect(getTelegramWebAppTabUrl("devices")).toBe("https://vpn.example.com/mysub?tab=devices");

    process.env.TELEGRAM_WEBAPP_URL = "https://vpn.example.com/mysub?v=2";
    expect(getTelegramWebAppTabUrl("devices")).toBe("https://vpn.example.com/mysub?v=2&tab=devices");
  });
});
