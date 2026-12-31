import { describe, expect, it, beforeEach, vi } from "vitest";
import { generateOpenFluxAiConfig } from "../../src/openflux/openfluxAiGenerator.js";
import { decodeOpenFluxLink, validateOpenFluxConfig } from "../../src/openflux/openfluxLink.js";
import { initDb, createServer } from "../../src/db.js";
import {
  createWhitelistVaultKey,
  getWhitelistVaultKey,
  processWhitelistAutoSubscriptionAfterCheck,
  listWhitelistVaultKeys,
} from "../../src/whitelistVaultDb.js";
import { handleTelegramUpdate } from "../../src/telegram/handleUpdate.js";

vi.mock("../../src/telegram/api.js", async (importOriginal) => {
  const actual = await importOriginal<any>();
  return {
    ...actual,
    sendTelegramHtml: vi.fn().mockResolvedValue({ message_id: 1 }),
    sendTelegramMessage: vi.fn().mockResolvedValue({ message_id: 1 }),
    sendTelegramHtmlKeep: vi.fn().mockResolvedValue({ message_id: 1 }),
    deleteTelegramMessage: vi.fn().mockResolvedValue(true),
    sendTelegramPhoto: vi.fn().mockResolvedValue(true),
    sendTelegramPhotoBinary: vi.fn().mockResolvedValue(true),
    answerCallbackQuery: vi.fn().mockResolvedValue(true),
  };
});

describe("OpenFlux AI Generator & Whitelist (БС) updates", () => {
  beforeEach(() => {
    initDb();
  });

  it("handles /plan and /boost telegram commands without errors", async () => {
    await expect(
      handleTelegramUpdate({
        update_id: 101,
        message: {
          message_id: 1,
          date: Date.now(),
          chat: { id: 777, type: "private" },
          from: { id: 777, is_bot: false, first_name: "Tester" },
          text: "/plan",
        },
      }),
    ).resolves.not.toThrow();

    await expect(
      handleTelegramUpdate({
        update_id: 102,
        message: {
          message_id: 2,
          date: Date.now(),
          chat: { id: 777, type: "private" },
          from: { id: 777, is_bot: false, first_name: "Tester" },
          text: "/boost",
        },
      }),
    ).resolves.not.toThrow();
  });

  it("rejects OpenFlux AI generation when no server is configured and succeeds when a server exists", async () => {
    await expect(
      generateOpenFluxAiConfig({
        prompt: "Собери быстрый туннель через Cups.online",
        carrier_type: "cupsonline",
        mode: "l3",
      }),
    ).rejects.toThrow("no_server_configured");

    createServer({
      name: "Test NL Exit",
      country_code: "NL",
      host: "203.0.113.50",
      ssh_port: 22,
      ssh_user: "root",
      ssh_password_enc: "",
      vless_port: 443,
      vless_uuid: null,
      xray_config_path: null,
      sub_port: 443,
      sub_network: "tcp",
      sub_security: "reality",
      sub_type: "",
      sub_host: "",
      sub_path: "",
      sub_sni: "example.com",
      sub_fp: "chrome",
      sub_alpn: "",
      sub_allow_insecure: 0,
      sub_reality_pbk: "test-pbk",
      sub_reality_sid: "test-sid",
      sub_reality_spx: "",
      subscription_settings: null,
      subscription_settings_custom: 0,
      vless_deployed: 1,
      vless_in_subscriptions: 1,
    });

    const res = await generateOpenFluxAiConfig({
      prompt: "Собери быстрый туннель через Cups.online",
      carrier_type: "cupsonline",
      mode: "l3",
    });

    expect(res.ok).toBe(true);
    expect(res.config).toBeDefined();
    expect(res.share_link).toMatch(/^openflux:\/\/v1\//);
    expect(res.qr_svg).toContain("<svg");
    expect(res.explanation).toBeTruthy();

    // Verify config passes upstream OpenFlux validation
    expect(() => validateOpenFluxConfig(res.config)).not.toThrow();

    // Verify link decodes cleanly
    const decoded = decodeOpenFluxLink(res.share_link);
    expect(decoded.negotiate).toBe(true);
    expect(decoded.transports.length).toBeGreaterThanOrEqual(1);
    expect(decoded.secret?.length).toBeGreaterThanOrEqual(16);
  });

  it("whitelist keys always have include_in_sale = true and remove_on_unavailable = false", () => {
    const key = createWhitelistVaultKey({
      name: "Тестовый БС",
      raw_uri: "vless://11111111-2222-4333-8444-555555555555@1.2.3.4:443?encryption=none&security=reality&sni=test.com&fp=chrome&pbk=1111111111111111111111111111111111111111111&sid=abcd#Test",
    });

    expect(key.include_in_sale).toBe(true);
    expect(key.remove_on_unavailable).toBe(false);
    expect(key.removed_from_subscriptions).toBe(false);

    // Repeated check failures should NEVER remove key from subscriptions
    const after1 = processWhitelistAutoSubscriptionAfterCheck(key.id, "unavailable");
    expect(after1.key.removed_from_subscriptions).toBe(false);

    const after2 = processWhitelistAutoSubscriptionAfterCheck(key.id, "unavailable");
    expect(after2.key.removed_from_subscriptions).toBe(false);

    const after3 = processWhitelistAutoSubscriptionAfterCheck(key.id, "unavailable");
    expect(after3.key.removed_from_subscriptions).toBe(false);
    expect(after3.action).toBe("none");

    const reloaded = getWhitelistVaultKey(key.id);
    expect(reloaded?.removed_from_subscriptions).toBe(false);
    expect(reloaded?.include_in_sale).toBe(true);
  });
});
