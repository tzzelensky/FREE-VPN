import { resolveDataPath } from "../../src/runtimePaths.js";
import { publicBrandName, isServiceLabel } from "../../src/publicBrand.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import { resolvePublicBaseUrl } from "../../src/publicUrl.js";
import { resolveSubscriptionRefreshTgChatId } from "../../src/configVaultViaProbes.js";
import { getHappWhitelistSubscriptionLine } from "../../src/happWhitelistLine.js";
import { getPanelSettings, savePanelSettings, setPanelHappWhitelistLine } from "../../src/panelSettings.js";
import { resolveGeminiSshHopHost } from "../../src/telegram/geminiSshHop.js";
import { friendlyGeminiError } from "../../src/telegram/geminiAi.js";
import { generateSubscriptionName } from "../../src/subscriptionNaming.js";
import { formatSubscriptionNodeName } from "../../src/subscriptionNodeName.js";

describe("Parameterized configuration & zero-hardcode fallbacks", () => {
  const app = getTestApp();
  const prevEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    resetTestData();
    for (const k of [
      "DATA_PATH",
      "XDG_STATE_HOME",
      "PUBLIC_API_URL",
      "TELEGRAM_WEBAPP_URL",
      "FRONTEND_ORIGIN",
      "PORT",
      "SUBSCRIPTION_REFRESH_TG_CHAT_ID",
      "HAPP_WHITELIST_CRYPT_LINE",
      "GEMINI_SSH_HOST",
    ]) {
      prevEnv[k] = process.env[k];
    }
  });

  afterEach(() => {
    setPanelHappWhitelistLine(null);
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it("keeps state outside the checkout and respects explicit overrides", () => {
    process.env.DATA_PATH = "";
    process.env.XDG_STATE_HOME = "/tmp/example-state";
    expect(resolveDataPath()).toBe("/tmp/example-state/vpn-admin/data.json");
    process.env.DATA_PATH = "/tmp/second-example/custom.json";
    expect(resolveDataPath()).toBe("/tmp/second-example/custom.json");
  });

  it("uses only the current brand and public origin", () => {
    for (const [brandName, url] of [["Север", "https://a.example"], ["Юг", "https://b.example"]]) {
      const current = getPanelSettings();
      savePanelSettings({ ...current, panel: { ...current.panel, brandName } });
      process.env.PUBLIC_API_URL = url;
      expect(publicBrandName()).toBe(brandName);
      expect(isServiceLabel("KK-" + brandName + " 01")).toBe(true);
      expect(resolvePublicBaseUrl()).toBe(url);
    }
    expect(isServiceLabel("Север 01")).toBe(false);
  });

  it("resolvePublicBaseUrl ignores empty strings and falls back cleanly", () => {
    process.env.PUBLIC_API_URL = "";
    process.env.TELEGRAM_WEBAPP_URL = "https://panel.example.test/mysub";
    process.env.FRONTEND_ORIGIN = "https://front.example.test";
    expect(resolvePublicBaseUrl()).toBe("https://panel.example.test");

    process.env.TELEGRAM_WEBAPP_URL = "";
    expect(resolvePublicBaseUrl()).toBe("https://front.example.test");

    process.env.FRONTEND_ORIGIN = "";
    process.env.PORT = "4567";
    expect(resolvePublicBaseUrl()).toBe("http://localhost:4567");
  });

  it("persists, masks and clears happWhitelistCryptLine via /api/settings", async () => {
    delete process.env.HAPP_WHITELIST_CRYPT_LINE;
    const agent = await loginAsAdmin(app);

    const sampleLine = "happ://crypt5/sample-test-payload-000000123456";
    const patchRes = await agent
      .patch("/api/settings")
      .send({ happWhitelistCryptLine: sampleLine })
      .expect(200);

    expect(patchRes.body.happWhitelistCryptLineConfigured).toBe(true);
    expect(patchRes.body.happWhitelistCryptLineMasked).not.toBe(sampleLine);
    expect(patchRes.body.happWhitelistCryptLineMasked).toContain("123456");
    expect(getHappWhitelistSubscriptionLine()).toBe(sampleLine);

    const getRes = await agent.get("/api/settings").expect(200);
    expect(getRes.body.happWhitelistCryptLineConfigured).toBe(true);

    const clearRes = await agent
      .patch("/api/settings")
      .send({ clearHappWhitelistCryptLine: true })
      .expect(200);
    expect(clearRes.body.happWhitelistCryptLineConfigured).toBe(false);
    expect(clearRes.body.happWhitelistCryptLineMasked).toBe("");
    expect(getHappWhitelistSubscriptionLine()).toBe("");
  });

  it("resolveSubscriptionRefreshTgChatId prefers override, then env, else null", () => {
    delete process.env.SUBSCRIPTION_REFRESH_TG_CHAT_ID;
    expect(resolveSubscriptionRefreshTgChatId()).toBeNull();

    process.env.SUBSCRIPTION_REFRESH_TG_CHAT_ID = "123456789";
    expect(resolveSubscriptionRefreshTgChatId()).toBe(123456789);
    expect(resolveSubscriptionRefreshTgChatId(987654321)).toBe(987654321);
  });

  it("resolveGeminiSshHopHost returns empty string when unset without real IP fallback", () => {
    delete process.env.GEMINI_SSH_HOST;
    const prev = getPanelSettings();
    savePanelSettings({ ...prev, telegram: { ...prev.telegram, geminiSshHost: "" } });
    try {
      expect(resolveGeminiSshHopHost()).toBe("");
      const panelMsg = friendlyGeminiError("gemini_ssh_hop_not_configured", "panel");
      expect(panelMsg).toContain("GEMINI_SSH_HOST");
      expect(panelMsg).not.toMatch(/\b\d{1,3}(?:\.\d{1,3}){3}\b/);
    } finally {
      savePanelSettings(prev);
    }
  });

  it("uses neutral VPN fallback when brandName is empty and respects custom brandName", () => {
    const prev = getPanelSettings();
    savePanelSettings({ ...prev, panel: { ...prev.panel, brandName: "" } });
    try {
      expect(generateSubscriptionName({ tariff: "Базовый" })).toBe("VPN - Базовый");
      expect(formatSubscriptionNodeName("??", "alice")).toBe("🇪🇺 VPN · alice");

      savePanelSettings({ ...prev, panel: { ...prev.panel, brandName: "Orbit" } });
      expect(generateSubscriptionName({ tariff: "Базовый" })).toBe("Orbit - Базовый");
      expect(formatSubscriptionNodeName("??", "alice")).toBe("🇪🇺 Orbit · alice");
    } finally {
      savePanelSettings(prev);
    }
  });
});
