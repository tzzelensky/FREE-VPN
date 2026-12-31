import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  generateRuVpnForUser,
  buildRuVpnVlessUri,
  formatRuVpnTelegramMessage,
  buildRuVpnKeyboard,
  assertRuVpnConfigured,
} from "../../src/ruVpnService.js";

const RU_VPN_TEST_ENV = {
  RU_VPN_SERVER_IP: "198.51.100.10",
  RU_VPN_SERVER_PORT: "8443",
  RU_VPN_REALITY_PBK: "test-pbk-not-production-aaaaaaaaaaaaaaaaaaaa",
  RU_VPN_REALITY_SNI: "example.com",
  RU_VPN_REALITY_SID: "abcdef01",
  RU_VPN_SSH_USER: "root",
  RU_VPN_SSH_PASS: "test-pass-not-real",
  RU_VPN_SSH_PORT: "22",
  RU_VPN_SSH_HOSTKEY_SHA256: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
} as const;

function applyRuVpnTestEnv() {
  for (const [k, v] of Object.entries(RU_VPN_TEST_ENV)) {
    process.env[k] = v;
  }
}
import {
  resetRuVpnStoreForTests,
  getRuVpnUsageToday,
  canRequestRuVpn,
} from "../../src/ruVpnStore.js";
import {
  parseStartArg,
  isRuVpnStartArg,
  isRuVpnCommand,
  handleTelegramUpdate,
} from "../../src/telegram/handleUpdate.js";
import { sendTelegramHtml, answerCallbackQuery } from "../../src/telegram/api.js";
import { initPanelSettings } from "../../src/panelSettings.js";
import { initDb, resetStoreForTests } from "../../src/db.js";

vi.mock("../../src/telegram/api.js", () => ({
  sendTelegramHtml: vi.fn(),
  answerCallbackQuery: vi.fn(),
}));

const htmlMock = vi.mocked(sendTelegramHtml);
const answerCbMock = vi.mocked(answerCallbackQuery);

describe("Russian VPN service & bot integration", () => {
  beforeEach(() => {
    applyRuVpnTestEnv();
    resetTestData();
    resetRuVpnStoreForTests();
    htmlMock.mockClear();
    answerCbMock.mockClear();
  });

  function resetTestData() {
    resetStoreForTests();
    initDb();
    initPanelSettings();
  }

  it("builds correct VLESS reality URI with TEST-NET IP and reality params", () => {
    const uuid = "12345678-1234-1234-1234-123456789abc";
    const uri = buildRuVpnVlessUri(uuid);
    expect(uri).toContain(`vless://${uuid}@${assertRuVpnConfigured().serverIp}:8443`);
    expect(uri).toContain("security=reality");
    expect(uri).toContain("sni=example.com");
    expect(uri).toContain("sid=abcdef01");
    expect(uri).toContain("flow=xtls-rprx-vision");
    expect(uri).toContain("pbk=test-pbk-not-production-aaaaaaaaaaaaaaaaaaaa");
  });

  it("fails closed when RU_VPN env is missing", async () => {
    delete process.env.RU_VPN_SSH_PASS;
    const res = await generateRuVpnForUser(11223344, "nouser");
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toBe("NOT_CONFIGURED");
  });

  it("enforces 5 configs per day rate limit strictly", async () => {
    const testTgId = 81000042;

    for (let i = 1; i <= 5; i++) {
      expect(canRequestRuVpn(testTgId)).toBe(true);
      const res = await generateRuVpnForUser(testTgId, "testuser");
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.count).toBe(i);
        expect(res.remaining).toBe(5 - i);
        expect(res.vlessUri).toContain("vless://");
      }
    }

    // 6th request must be rejected
    expect(canRequestRuVpn(testTgId)).toBe(false);
    expect(getRuVpnUsageToday(testTgId)).toBe(5);

    const overLimitRes = await generateRuVpnForUser(testTgId, "testuser");
    expect(overLimitRes.ok).toBe(false);
    if (!overLimitRes.ok) {
      expect(overLimitRes.error).toBe("LIMIT_EXCEEDED");
      expect(overLimitRes.count).toBe(5);
      expect(overLimitRes.remaining).toBe(0);
    }

    // Message shows limit exceeded
    const msg = formatRuVpnTelegramMessage(overLimitRes);
    expect(msg).toContain("Лимит исчерпан на сегодня");
    expect(msg).toContain("максимум <b>5 конфигураций</b>");
  });

  it("formats successful Telegram message with code block and copy hint", async () => {
    const testTgId = 112233;
    const res = await generateRuVpnForUser(testTgId, "tester");
    expect(res.ok).toBe(true);
    const msg = formatRuVpnTelegramMessage(res);
    expect(msg).toContain("Российский VPN готов");
    expect(msg).toContain("<code>vless://");
    expect(msg).toContain("Получено сегодня: <b>1 из 5</b>");
  });

  it("builds keyboard with copy button, refresh, and back to menu", () => {
    const resOk = {
      ok: true as const,
      uuid: "uuid-1",
      vlessUri: "vless://test-uri",
      count: 1,
      remaining: 4,
    };
    const kb = buildRuVpnKeyboard(resOk);
    expect(kb.inline_keyboard).toHaveLength(3);
    // Row 1: Copy button with copy_text
    expect(kb.inline_keyboard[0]![0]).toEqual({
      text: "📋 Скопировать ключ",
      copy_text: { text: "vless://test-uri" },
    });
    // Row 2: Refresh button
    expect(kb.inline_keyboard[1]![0]).toEqual({
      text: "🔄 Получить ещё один ключ (4/5)",
      callback_data: "get_ru_vpn",
    });
    // Row 3: Main menu button
    expect(kb.inline_keyboard[2]![0]).toEqual({
      text: "« Главное меню",
      callback_data: "home",
    });

    // When remaining is 0
    const resLimit = {
      ok: false as const,
      error: "LIMIT_EXCEEDED" as const,
      count: 5,
      remaining: 0 as const,
    };
    const kbLimit = buildRuVpnKeyboard(resLimit);
    expect(kbLimit.inline_keyboard).toEqual([
      [{ text: "« Главное меню", callback_data: "home" }],
    ]);
  });

  it("parses start arguments correctly and recognizes ru_vpn variations", () => {
    expect(parseStartArg("/start ru_vpn")).toBe("ru_vpn");
    expect(parseStartArg("/start   ru_vpn  ")).toBe("ru_vpn");
    expect(parseStartArg("/start=ru_vpn")).toBe("ru_vpn");
    expect(parseStartArg("/start?start=ru_vpn")).toBe("ru_vpn");
    expect(parseStartArg("/start ?start=ru_vpn")).toBe("ru_vpn");
    expect(parseStartArg("/start ru_vpn&ref=123")).toBe("ru_vpn");
    expect(parseStartArg("/start@test_vpn_bot ru_vpn")).toBe("ru_vpn");
    expect(parseStartArg("/start ruvpn")).toBe("ruvpn");
    expect(parseStartArg("/start ext_ru_vpn")).toBe("ext_ru_vpn");

    expect(isRuVpnStartArg("ru_vpn")).toBe(true);
    expect(isRuVpnStartArg("RU_VPN")).toBe(true);
    expect(isRuVpnStartArg("ruvpn")).toBe(true);
    expect(isRuVpnStartArg("ru-vpn")).toBe(true);
    expect(isRuVpnStartArg("ext_ru_vpn")).toBe(true);
    expect(isRuVpnStartArg("ext-ru-vpn")).toBe(true);
    expect(isRuVpnStartArg("ru")).toBe(true);
    expect(isRuVpnStartArg("russia")).toBe(true);
    expect(isRuVpnStartArg("rossiya")).toBe(true);
    expect(isRuVpnStartArg("ru_vpn_test")).toBe(true);
    expect(isRuVpnStartArg("random_arg")).toBe(false);
    expect(isRuVpnStartArg("")).toBe(false);
  });

  it("recognizes ruvpn command variations", () => {
    expect(isRuVpnCommand("/ruvpn")).toBe(true);
    expect(isRuVpnCommand("/ru_vpn")).toBe(true);
    expect(isRuVpnCommand("/ru-vpn")).toBe(true);
    expect(isRuVpnCommand("/ruvpn@test_vpn_bot")).toBe(true);
    expect(isRuVpnCommand("рувпн")).toBe(true);
    expect(isRuVpnCommand("ру впн")).toBe(true);
    expect(isRuVpnCommand("ру-впн")).toBe(true);
    expect(isRuVpnCommand("россия впн")).toBe(true);
    expect(isRuVpnCommand("россия vpn")).toBe(true);
    expect(isRuVpnCommand("русский впн")).toBe(true);
    expect(isRuVpnCommand("российский впн")).toBe(true);
    expect(isRuVpnCommand("российский vpn")).toBe(true);
    expect(isRuVpnCommand("ruvpn")).toBe(true);
    expect(isRuVpnCommand("ru vpn")).toBe(true);
    expect(isRuVpnCommand("🇷🇺 ru vpn")).toBe(true);
    expect(isRuVpnCommand("🇷🇺 рувпн")).toBe(true);
    expect(isRuVpnCommand("start ru_vpn")).toBe(true);
    expect(isRuVpnCommand("https://t.me/test_vpn_bot?start=ru_vpn")).toBe(true);
    expect(isRuVpnCommand("/start")).toBe(false);
    expect(isRuVpnCommand("/help")).toBe(false);
  });

  it("handles /start ru_vpn by sending waiting message first, then key with copy button", async () => {
    const tgId = 555001;
    await handleTelegramUpdate({
      update_id: 1,
      message: {
        message_id: 101,
        chat: { id: tgId, type: "private" },
        from: { id: tgId, is_bot: false, first_name: "Ivan", username: "ivan" },
        text: "/start ru_vpn",
        date: 1234567890,
      },
    });

    expect(htmlMock).toHaveBeenCalledTimes(2);
    // 1st message: waiting notice
    expect(htmlMock.mock.calls[0]![0]).toBe(tgId);
    expect(htmlMock.mock.calls[0]![1]).toContain("Формирую ваш персональный ключ");

    // 2nd message: key + instructions + buttons
    expect(htmlMock.mock.calls[1]![0]).toBe(tgId);
    expect(htmlMock.mock.calls[1]![1]).toContain("Российский VPN готов");
    expect(htmlMock.mock.calls[1]![1]).toContain("vless://");

    const markup = htmlMock.mock.calls[1]![2] as any;
    expect(markup?.inline_keyboard[0][0].text).toBe("📋 Скопировать ключ");
    expect(markup?.inline_keyboard[0][0].copy_text?.text).toContain("vless://");
    expect(markup?.inline_keyboard[2][0].text).toBe("« Главное меню");
  });

  it("handles /ruvpn text command similarly", async () => {
    const tgId = 555002;
    await handleTelegramUpdate({
      update_id: 2,
      message: {
        message_id: 102,
        chat: { id: tgId, type: "private" },
        from: { id: tgId, is_bot: false, first_name: "Petr", username: "petr" },
        text: "/ruvpn",
        date: 1234567890,
      },
    });

    expect(htmlMock).toHaveBeenCalledTimes(2);
    expect(htmlMock.mock.calls[0]![1]).toContain("Формирую ваш персональный ключ");
    expect(htmlMock.mock.calls[1]![1]).toContain("Российский VPN готов");
  });

  it("handles callback get_ru_vpn by sending waiting message then key", async () => {
    const tgId = 555003;
    await handleTelegramUpdate({
      update_id: 3,
      callback_query: {
        id: "cb_1",
        from: { id: tgId, is_bot: false, first_name: "Olga" },
        message: { message_id: 103, chat: { id: tgId, type: "private" }, date: 12345 },
        chat_instance: "ci_1",
        data: "get_ru_vpn",
      },
    });

    expect(answerCbMock).toHaveBeenCalledWith("cb_1");
    expect(htmlMock).toHaveBeenCalledTimes(2);
    expect(htmlMock.mock.calls[0]![1]).toContain("Формирую ваш персональный ключ");
    expect(htmlMock.mock.calls[1]![1]).toContain("Российский VPN готов");
  });

  it("directly sends limit exceeded message when 5 keys are exhausted", async () => {
    const tgId = 555004;
    // Generate 5 keys
    for (let i = 0; i < 5; i++) {
      await generateRuVpnForUser(tgId, "maxuser");
    }
    htmlMock.mockClear();

    await handleTelegramUpdate({
      update_id: 4,
      message: {
        message_id: 104,
        chat: { id: tgId, type: "private" },
        from: { id: tgId, is_bot: false, first_name: "Max", username: "maxuser" },
        text: "/start ru_vpn",
        date: 1234567890,
      },
    });

    // Should NOT send "Формирую", sends limit message directly (1 call)
    expect(htmlMock).toHaveBeenCalledTimes(1);
    expect(htmlMock.mock.calls[0]![1]).toContain("Лимит исчерпан на сегодня");
    expect(htmlMock.mock.calls[0]![1]).not.toContain("Формирую");
  });
});

