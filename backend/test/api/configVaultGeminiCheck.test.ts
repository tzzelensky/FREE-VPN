import { beforeEach, describe, expect, it } from "vitest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import {
  createConfigVaultKey,
  deleteConfigVaultKey,
  listConfigVaultKeys,
  applyConfigVaultCheckResult,
  configVaultLinksForUser,
  syncConfigVaultGeminiTags,
  getConfigVaultKey,
} from "../../src/configVaultDb.ts";
import {
  isLocationBlockedByGemini,
  isLocationSupportedByGemini,
  formatKeyNameWithAi,
  checkGeminiAccessForKey,
  extractGoogleGeminiCountry,
  BLOCKED_GEMINI_COUNTRY_CODES,
  SUPPORTED_GEMINI_COUNTRY_CODES,
} from "../../src/configVaultGeminiChecker.ts";
import { createUser, type UserRow } from "../../src/db.js";
import { buildHappJsonSubscriptionBody } from "../../src/happSubscriptionJson.ts";
import { subscriptionVlessLinksForUser } from "../../src/subscriptionLinks.ts";

describe("Config Vault Gemini Check & +AI Tagging", () => {
  let user: UserRow;

  beforeEach(() => {
    resetTestData();
    for (const k of listConfigVaultKeys()) {
      deleteConfigVaultKey(k.id);
    }
    user = createUser({
      name: "GeminiUser",
      tg_id: "77889911",
      subscription_server_ids: [],
    });
  });

  describe("Unit heuristics for Gemini accessibility", () => {
    it("correctly flags Russian, Belarusian and restricted regions as blocked", () => {
      expect(isLocationBlockedByGemini("🚀 Москва (Каскад 4) 🇷🇺 [VLESS]")).toBe(true);
      expect(isLocationBlockedByGemini("🚀 СПБ (Каскад 1) 🇷🇺 [XHTTP]")).toBe(true);
      expect(isLocationBlockedByGemini("Казань Узел 1")).toBe(true);
      expect(isLocationBlockedByGemini("Минск 🇧🇾")).toBe(true);
      expect(isLocationBlockedByGemini("proxy.ru:443")).toBe(true);
      expect(isLocationBlockedByGemini("vless://uuid@server.ru:443")).toBe(true);
      expect(isLocationBlockedByGemini("node.su")).toBe(true);
      expect(isLocationBlockedByGemini("🇷🇺 DEMO-VPN")).toBe(true);
      expect(isLocationBlockedByGemini("🇷🇺 DEMO-VPN +AI · @demo_user")).toBe(true);
      expect(isLocationBlockedByGemini("[RU] Fast Server")).toBe(true);
      expect(isLocationBlockedByGemini("RU-Node-01")).toBe(true);
    });

    it("correctly identifies European and supported regions as Gemini-available", () => {
      expect(isLocationSupportedByGemini("🚀 Амстердам 🇳🇱 [VLESS]")).toBe(true);
      expect(isLocationSupportedByGemini("🚀 Польша 2 🇵🇱 [VLESS]")).toBe(true);
      expect(isLocationSupportedByGemini("🚀 Албания 🇦🇱 [VLESS]")).toBe(true);
      expect(isLocationSupportedByGemini("🇩🇪 Франкфурт Скоростной")).toBe(true);
      expect(isLocationSupportedByGemini("🇺🇸 USA Fast Node")).toBe(true);
      expect(isLocationSupportedByGemini("🇪🇺 DEMO-VPN")).toBe(true);
      expect(isLocationSupportedByGemini("Finland Helsinki 🇫🇮")).toBe(true);
    });

    it("formats key names with +AI properly without duplicates and strictly strips on Russian nodes", () => {
      expect(formatKeyNameWithAi("🇳🇱 DEMO-VPN", true)).toBe("🇳🇱 DEMO-VPN +AI");
      expect(formatKeyNameWithAi("🇳🇱 DEMO-VPN +AI", true)).toBe("🇳🇱 DEMO-VPN +AI");
      expect(formatKeyNameWithAi("🇳🇱 DEMO-VPN +AI", false)).toBe("🇳🇱 DEMO-VPN");
      expect(formatKeyNameWithAi("🇪🇺 DEMO-VPN", false)).toBe("🇪🇺 DEMO-VPN");

      // Strictly strips +AI from Russian nodes even if geminiAvailable is passed as true
      expect(formatKeyNameWithAi("🇷🇺 DEMO-VPN", true)).toBe("🇷🇺 DEMO-VPN");
      expect(formatKeyNameWithAi("🇷🇺 DEMO-VPN +AI", true)).toBe("🇷🇺 DEMO-VPN");
      expect(formatKeyNameWithAi("🚀 Москва (Каскад 4) 🇷🇺 [VLESS] +AI", true)).toBe(
        "🚀 Москва (Каскад 4) 🇷🇺 [VLESS]",
      );
    });

    it("extracts detected country code from Google Gemini WIZ_global_data bootstrap HTML", () => {
      // Real format observed from gemini.google.com/app
      const ruSnippet = `window.WIZ_global_data = {"vCjA5b":"","vXmutd":"%.@.\\"RU\\",\\"ZZ\\",\\"AhpcWw\\\\u003d\\\\u003d\\\"]","wM456":""};`;
      const plSnippet = `window.WIZ_global_data = {"vCjA5b":"","vXmutd":"%.@.\\"PL\\",\\"ZZ\\",\\"X1X+cg\\\\u003d\\\\u003d\\\"]","wM456":""};`;
      const frSnippet = `window.WIZ_global_data = {"vCjA5b":"","vXmutd":"%.@.\\"FR\\",\\"ZZ\\",\\"iLBDHw\\\\u003d\\\\u003d\\\"]","wM456":""};`;
      const fallbackSnippet = `some script ["EE","ZZ","token"] other script`;

      expect(extractGoogleGeminiCountry(ruSnippet)).toBe("RU");
      expect(extractGoogleGeminiCountry(plSnippet)).toBe("PL");
      expect(extractGoogleGeminiCountry(frSnippet)).toBe("FR");
      expect(extractGoogleGeminiCountry(fallbackSnippet)).toBe("EE");
      expect(extractGoogleGeminiCountry("<html><body>No country here</body></html>")).toBeNull();

      expect(BLOCKED_GEMINI_COUNTRY_CODES.has(extractGoogleGeminiCountry(ruSnippet)!)).toBe(true);
      expect(SUPPORTED_GEMINI_COUNTRY_CODES.has(extractGoogleGeminiCountry(plSnippet)!)).toBe(true);
      expect(SUPPORTED_GEMINI_COUNTRY_CODES.has(extractGoogleGeminiCountry(frSnippet)!)).toBe(true);
    });
  });

  describe("checkGeminiAccessForKey evaluation", () => {
    it("returns false for unavailable nodes regardless of location", async () => {
      const key = createConfigVaultKey({
        name: "🇳🇱 DEMO-VPN",
        raw_uri: "vless://aaaa-aaaa-aaaa-aaaa@198.51.100.143:443?type=tcp&security=reality#NL",
        active: true,
      });
      // status defaults to 'never'
      applyConfigVaultCheckResult(key.id, {
        status: "unavailable",
        attempts_total: 2,
        attempts_success: 0,
        attempts_failed: 2,
        avg_latency_ms: null,
        min_latency_ms: null,
        max_latency_ms: null,
        error_message: "Connection timed out",
        triggered_by: "manual",
        notification_sent: false,
      });
      const fresh = getConfigVaultKey(key.id)!;
      const res = await checkGeminiAccessForKey(fresh);
      expect(res).toBe(false);
    });

    it("returns false for Russian node with original_name containing Moscow/RU", async () => {
      const key = createConfigVaultKey({
        name: "🇪🇺 DEMO-VPN",
        raw_uri: "vless://bbbb-bbbb-bbbb-bbbb@198.51.100.145:443?type=tcp&security=reality#MSK",
        active: true,
      });
      applyConfigVaultCheckResult(key.id, {
        status: "available",
        attempts_total: 2,
        attempts_success: 2,
        attempts_failed: 0,
        avg_latency_ms: 18,
        min_latency_ms: 15,
        max_latency_ms: 20,
        error_message: null,
        triggered_by: "manual",
        notification_sent: false,
      });
      const fresh = getConfigVaultKey(key.id)!;
      fresh.original_name = "🚀 Москва (Каскад 4) 🇷🇺 [VLESS]";
      const res = await checkGeminiAccessForKey(fresh);
      expect(res).toBe(false);
    });

    it("returns true for European node in Netherlands or Poland", async () => {
      const key = createConfigVaultKey({
        name: "🇪🇺 DEMO-VPN",
        raw_uri: "vless://cccc-cccc-cccc-cccc@198.51.100.143:443?type=tcp&security=reality#NL",
        active: true,
      });
      applyConfigVaultCheckResult(key.id, {
        status: "available",
        attempts_total: 2,
        attempts_success: 2,
        attempts_failed: 0,
        avg_latency_ms: 65,
        min_latency_ms: 60,
        max_latency_ms: 70,
        error_message: null,
        triggered_by: "manual",
        notification_sent: false,
      });
      const fresh = getConfigVaultKey(key.id)!;
      fresh.original_name = "🚀 Амстердам 🇳🇱 [VLESS]";
      const res = await checkGeminiAccessForKey(fresh);
      expect(res).toBe(true);
    });

    it("does NOT falsely block European nodes that use Russian decoy SNI for Reality camouflage", async () => {
      const key = createConfigVaultKey({
        name: "🇪🇺 VPN",
        raw_uri:
          "vless://00000000-0000-4000-8000-000000000043@pl-node.example.com:443?encryption=none&type=tcp&security=reality&sni=decoy.example.ru&fp=chrome&pbk=testPublicKeyForUnitTestsOnly00000000000000&sid=964c5c30#%F0%9F%87%AA%F0%9F%87%BA%20VPN",
        active: true,
      });
      applyConfigVaultCheckResult(key.id, {
        status: "available",
        attempts_total: 2,
        attempts_success: 2,
        attempts_failed: 0,
        avg_latency_ms: 148,
        min_latency_ms: 140,
        max_latency_ms: 155,
        error_message: null,
        triggered_by: "manual",
        notification_sent: false,
      });
      const fresh = getConfigVaultKey(key.id)!;
      fresh.original_name = "🚀 Польша 2 🇵🇱 [VLESS]";
      expect(fresh.parsed_sni).toBe("decoy.example.ru");

      // Even with sni: "decoy.example.ru", European node in Poland must be supported
      const res = await checkGeminiAccessForKey(fresh);
      expect(res).toBe(true);
    });

    it("returns false by default for unknown nodes without explicit supported country confirmation", async () => {
      const key = createConfigVaultKey({
        name: "Custom-Node-Unknown",
        raw_uri: "vless://9999-9999-9999-9999@100.100.100.100:443?type=tcp&security=reality#Unknown",
        active: true,
      });
      applyConfigVaultCheckResult(key.id, {
        status: "available",
        attempts_total: 2,
        attempts_success: 2,
        attempts_failed: 0,
        avg_latency_ms: 100,
        min_latency_ms: 90,
        max_latency_ms: 110,
        error_message: null,
        triggered_by: "manual",
        notification_sent: false,
      });
      const fresh = getConfigVaultKey(key.id)!;
      const res = await checkGeminiAccessForKey(fresh, { skipTunnel: true });
      expect(res).toBe(false);
    });
  });

  describe("Integration with check result & +AI tagging", () => {
    it("appends +AI to config name and URI remark when gemini_available is true", () => {
      const key = createConfigVaultKey({
        name: "🇳🇱 DEMO-VPN",
        raw_uri: "vless://1111-1111-1111-1111@198.51.100.143:443?type=tcp&security=reality#Init",
        active: true,
        added_to_subscriptions: true,
      });

      const { key: updatedKey } = applyConfigVaultCheckResult(key.id, {
        status: "available",
        attempts_total: 2,
        attempts_success: 2,
        attempts_failed: 0,
        avg_latency_ms: 55,
        min_latency_ms: 50,
        max_latency_ms: 60,
        error_message: null,
        triggered_by: "manual",
        notification_sent: false,
        gemini_available: true,
      });

      expect(updatedKey.gemini_available).toBe(true);
      expect(updatedKey.name).toBe("🇳🇱 DEMO-VPN +AI");
      expect(updatedKey.raw_uri).toContain(encodeURIComponent("🇳🇱 DEMO-VPN +AI"));

      // User subscriptions receive +AI in display name and remark
      const links = configVaultLinksForUser(user);
      expect(links.length).toBe(1);
      expect(links[0]!.name).toBe("🇳🇱 DEMO-VPN +AI · GeminiUser");
      expect(links[0]!.uri).toContain(encodeURIComponent("🇳🇱 DEMO-VPN +AI · GeminiUser"));
    });

    it("ensures Russian nodes never receive +AI in subscription even if gemini_available was true in DB", () => {
      const key = createConfigVaultKey({
        name: "🇷🇺 DEMO-VPN",
        raw_uri: "vless://8888-8888-8888-8888@198.51.100.145:443?type=tcp&security=reality#RU",
        active: true,
        added_to_subscriptions: true,
      });
      applyConfigVaultCheckResult(key.id, {
        status: "available",
        attempts_total: 2,
        attempts_success: 2,
        attempts_failed: 0,
        avg_latency_ms: 15,
        min_latency_ms: 10,
        max_latency_ms: 20,
        error_message: null,
        triggered_by: "manual",
        notification_sent: false,
        gemini_available: true, // corrupted / legacy state
      });

      const links = configVaultLinksForUser(user);
      const ruLink = links.find((l) => l.name.includes("🇷🇺"));
      expect(ruLink).toBeDefined();
      expect(ruLink!.name).not.toContain("+AI");
      expect(ruLink!.uri).not.toContain("+AI");
    });

    it("does not duplicate username suffix when formatting key with +AI in subscriptions", () => {
      const key = createConfigVaultKey({
        name: "🇳🇱 DEMO-VPN · GeminiUser",
        raw_uri: "vless://1111-2222-3333-4444@198.51.100.143:443?type=tcp&security=reality#Init",
        active: true,
        added_to_subscriptions: true,
      });

      applyConfigVaultCheckResult(key.id, {
        status: "available",
        attempts_total: 2,
        attempts_success: 2,
        attempts_failed: 0,
        avg_latency_ms: 45,
        min_latency_ms: 40,
        max_latency_ms: 50,
        error_message: null,
        triggered_by: "manual",
        notification_sent: false,
        gemini_available: true,
      });

      const links = configVaultLinksForUser(user);
      expect(links[0]!.name).toBe("🇳🇱 DEMO-VPN +AI · GeminiUser");
      expect(links[0]!.name).not.toContain("GeminiUser · GeminiUser");
    });

    it("strips +AI from config name if node later becomes unavailable or restricted", () => {
      const key = createConfigVaultKey({
        name: "🇳🇱 DEMO-VPN +AI",
        raw_uri: "vless://2222-2222-2222-2222@198.51.100.143:443?type=tcp&security=reality#Node",
        active: true,
        added_to_subscriptions: true,
      });

      const { key: updatedKey } = applyConfigVaultCheckResult(key.id, {
        status: "unavailable",
        attempts_total: 2,
        attempts_success: 0,
        attempts_failed: 2,
        avg_latency_ms: null,
        min_latency_ms: null,
        max_latency_ms: null,
        error_message: "Connection refused",
        triggered_by: "manual",
        notification_sent: false,
        gemini_available: false,
      });

      expect(updatedKey.gemini_available).toBe(false);
      expect(updatedKey.name).toBe("🇳🇱 DEMO-VPN");
      expect(updatedKey.raw_uri).not.toContain("+AI");
    });

    it("includes +AI remark in Happ JSON subscription output", () => {
      const key = createConfigVaultKey({
        name: "🇩🇪 DEMO-VPN",
        raw_uri: "vless://3333-3333-3333-3333@1.2.3.4:443?type=tcp&security=reality#DE",
        active: true,
        added_to_subscriptions: true,
      });

      applyConfigVaultCheckResult(key.id, {
        status: "available",
        attempts_total: 2,
        attempts_success: 2,
        attempts_failed: 0,
        avg_latency_ms: 45,
        min_latency_ms: 40,
        max_latency_ms: 50,
        error_message: null,
        triggered_by: "manual",
        notification_sent: false,
        gemini_available: true,
      });

      const shareLinks = subscriptionVlessLinksForUser(user);
      const happRes = buildHappJsonSubscriptionBody(user, shareLinks);
      expect(happRes).not.toBeNull();
      const parsed = JSON.parse(happRes!.body);
      const deProfile = parsed.find((p: { remarks?: string }) => p.remarks?.includes("DEMO-VPN"));
      expect(deProfile).toBeDefined();
      expect(deProfile.remarks).toBe("🇩🇪 DEMO-VPN +AI · GeminiUser");
    });

    it("syncConfigVaultGeminiTags updates existing available nodes and skips Russian nodes", async () => {
      // European node
      const euKey = createConfigVaultKey({
        name: "🇪🇺 DEMO-VPN",
        raw_uri: "vless://4444-4444-4444-4444@198.51.100.143:443?type=tcp&security=reality#EU",
        active: true,
      });
      applyConfigVaultCheckResult(euKey.id, {
        status: "available",
        attempts_total: 2,
        attempts_success: 2,
        attempts_failed: 0,
        avg_latency_ms: 50,
        min_latency_ms: 45,
        max_latency_ms: 55,
        error_message: null,
        triggered_by: "manual",
        notification_sent: false,
      });
      const freshEu = getConfigVaultKey(euKey.id)!;
      freshEu.original_name = "🚀 Амстердам 🇳🇱 [VLESS]";

      // Russian node
      const ruKey = createConfigVaultKey({
        name: "🇪🇺 DEMO-VPN",
        raw_uri: "vless://5555-5555-5555-5555@198.51.100.145:443?type=tcp&security=reality#RU",
        active: true,
      });
      applyConfigVaultCheckResult(ruKey.id, {
        status: "available",
        attempts_total: 2,
        attempts_success: 2,
        attempts_failed: 0,
        avg_latency_ms: 12,
        min_latency_ms: 10,
        max_latency_ms: 15,
        error_message: null,
        triggered_by: "manual",
        notification_sent: false,
      });
      const freshRu = getConfigVaultKey(ruKey.id)!;
      freshRu.original_name = "🚀 Москва (Каскад 4) 🇷🇺 [VLESS]";

      await syncConfigVaultGeminiTags();

      const afterEu = getConfigVaultKey(euKey.id)!;
      const afterRu = getConfigVaultKey(ruKey.id)!;

      expect(afterEu.gemini_available).toBe(true);
      expect(afterEu.name).toBe("🇪🇺 DEMO-VPN +AI");

      expect(afterRu.gemini_available).toBe(false);
      expect(afterRu.name).not.toContain("+AI");
    });
  });

  describe("API responses", () => {
    it("returns gemini_available in GET /api/config-vault keys", async () => {
      const app = getTestApp();
      const agent = await loginAsAdmin(app);

      const key = createConfigVaultKey({
        name: "🇵🇱 DEMO-VPN",
        raw_uri: "vless://6666-6666-6666-6666@5.6.7.8:443?type=tcp&security=reality#PL",
        active: true,
      });
      applyConfigVaultCheckResult(key.id, {
        status: "available",
        attempts_total: 2,
        attempts_success: 2,
        attempts_failed: 0,
        avg_latency_ms: 70,
        min_latency_ms: 65,
        max_latency_ms: 75,
        error_message: null,
        triggered_by: "manual",
        notification_sent: false,
        gemini_available: true,
      });

      const res = await agent.get("/api/config-vault").expect(200);
      const found = res.body.keys.find((k: { id: number }) => k.id === key.id);
      expect(found).toBeDefined();
      expect(found.gemini_available).toBe(true);
      expect(found.name).toBe("🇵🇱 DEMO-VPN +AI");
    });
  });
});
