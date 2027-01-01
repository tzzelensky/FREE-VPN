import { afterEach, describe, expect, it, vi } from "vitest";
import { miniAppRoute } from "../../src/managedPanel.js";
import { resolveMiniAppUrl } from "../../src/telegram/miniAppUrl.js";
import { newUserKeyboard, mainMenuInline } from "../../src/telegram/keyboards.js";

afterEach(() => vi.unstubAllEnvs());

describe("managed Telegram Mini App", () => {
  it("uses the managed HTTPS origin and offers a web_app to both audiences", () => {
    vi.stubEnv("FREE_VPN_RUNTIME", "/run/free-vpn");
    vi.stubEnv("TELEGRAM_WEBAPP_URL", "");
    vi.stubEnv("PUBLIC_API_URL", "https://panel.example.org:8443/");
    for (const kb of [newUserKeyboard(false), mainMenuInline()]) {
      expect(kb.inline_keyboard[0][0]).toMatchObject({web_app: {url:"https://panel.example.org:8443/mysub"}});
    }
    vi.stubEnv("TELEGRAM_WEBAPP_URL", "https://app.example.org/mysub?theme=dark");
    expect(resolveMiniAppUrl()).toBe("https://app.example.org/mysub?theme=dark");
  });
  it("keeps local URLs out of keyboards", () => {
    vi.stubEnv("FREE_VPN_RUNTIME", "/run/free-vpn");
    vi.stubEnv("TELEGRAM_WEBAPP_URL", "");
    vi.stubEnv("PUBLIC_API_URL", "http://127.0.0.1:4000");
    expect(resolveMiniAppUrl()).toBe("");
    expect(JSON.stringify(newUserKeyboard(false))).not.toContain("web_app");
  });
  it("keeps the admin and login routes off the dedicated listener", () => {
    for (const p of ["/", "/login", "/api/auth/login", "/api/settings", "/api/mysub/admin/webapp-profile/1",
      "/assets/../login", "/api/mysub/webapp/%2e%2e/admin", "//login"]) {
      expect(miniAppRoute("GET", p)).toBe(false);
    }
    expect(miniAppRoute("GET","/mysub?tab=pay")).toBe(true);
    expect(miniAppRoute("GET","/assets/index-test.js")).toBe(true);
    expect(miniAppRoute("POST","/api/mysub/webapp/profile")).toBe(true);
  });
});
