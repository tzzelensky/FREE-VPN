import { beforeEach, describe, expect, it, vi } from "vitest";
import { initDb, resetStoreForTests } from "../../src/db.js";
import { initPanelSettings } from "../../src/panelSettings.js";
import * as routerService from "../../src/routerVlessOvpnService.js";
import {
  sendTelegramDocumentBinary,
  sendTelegramHtml,
  sendTelegramHtmlKeep,
  sendTelegramMessage,
} from "../../src/telegram/api.js";
import { handleTelegramUpdate } from "../../src/telegram/handleUpdate.js";
import { onAdminClearClientSession } from "../../src/telegram/handlers/giftAndRuVpn.js";
import { routerVlessAwaitByChat } from "../../src/telegram/handlers/menuHelpers.js";

const ADMIN_TG_ID = 777001;
const NON_ADMIN_TG_ID = 888002;

const SAMPLE_VLESS_URI =
  "vless://00000000-0000-4000-8000-000000000042@198.51.100.140:443?flow=xtls-rprx-vision&type=tcp&security=reality&fp=edge&sni=edge.example.org&pbk=GBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBgYGBg&sid=0123456789abcdef#%F0%9F%87%A9%F0%9F%87%AA%20%D0%93%D0%B5%D1%80%D0%BC%D0%B0%D0%BD%D0%B8%D1%8F";

const htmlMock = vi.mocked(sendTelegramHtml);
const htmlKeepMock = vi.mocked(sendTelegramHtmlKeep);
const msgMock = vi.mocked(sendTelegramMessage);
const docBinaryMock = vi.mocked(sendTelegramDocumentBinary);

function msgUpdate(tgId: number, text: string, updateId = 1) {
  return {
    update_id: updateId,
    message: {
      message_id: 100 + updateId,
      chat: { id: tgId, type: "private" },
      from: { id: tgId, is_bot: false, first_name: "Tester", username: "tester" },
      text,
      date: 1_700_000_000,
    },
  };
}

describe("Telegram /router admin OVPN configurator", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetStoreForTests();
    initDb();
    process.env.TELEGRAM_ADMIN_IDS = String(ADMIN_TG_ID);
    initPanelSettings();
    routerVlessAwaitByChat.clear();
    htmlMock.mockClear();
    htmlKeepMock.mockClear();
    msgMock.mockClear();
    docBinaryMock.mockClear();
  });

  it("ignores non-admin /router commands with complete silence (no reply or welcome menu)", async () => {
    const spyApply = vi.spyOn(routerService, "applyRouterVlessAndBuildOvpn");

    await handleTelegramUpdate(msgUpdate(NON_ADMIN_TG_ID, "/router", 1));
    await handleTelegramUpdate(msgUpdate(NON_ADMIN_TG_ID, `/router ${SAMPLE_VLESS_URI}`, 2));
    await handleTelegramUpdate(msgUpdate(NON_ADMIN_TG_ID, "/router@test_vpn_bot", 3));

    expect(spyApply).not.toHaveBeenCalled();
    expect(htmlMock).not.toHaveBeenCalled();
    expect(htmlKeepMock).not.toHaveBeenCalled();
    expect(msgMock).not.toHaveBeenCalled();
    expect(docBinaryMock).not.toHaveBeenCalled();
    expect(routerVlessAwaitByChat.has(NON_ADMIN_TG_ID)).toBe(false);
  });

  it("handles 1-step /router <vless://...> for admin and sends .ovpn document", async () => {
    const applySpy = vi.spyOn(routerService, "applyRouterVlessAndBuildOvpn").mockResolvedValue({
      ovpnContent: "client\nproto udp4\nremote 203.0.113.10 1194\n",
      filename: "router-tg-vless-de.ovpn",
      bridgeHost: "203.0.113.10",
      vlessAddress: "198.51.100.140",
      vlessPort: 443,
      remark: "🇩🇪 Германия & <test>",
      latencyMs: 148,
    });

    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, `/router@test_vpn_bot ${SAMPLE_VLESS_URI}`, 10));

    expect(applySpy).toHaveBeenCalledTimes(1);
    expect(applySpy).toHaveBeenCalledWith(SAMPLE_VLESS_URI);
    expect(htmlMock).toHaveBeenCalledTimes(1);
    expect(htmlMock.mock.calls[0]?.[1]).toContain("Настраиваю шлюз роутера");
    expect(docBinaryMock).toHaveBeenCalledTimes(1);
    const [chatId, bytes, opts] = docBinaryMock.mock.calls[0]!;
    expect(chatId).toBe(ADMIN_TG_ID);
    expect(Buffer.from(bytes).toString("utf8")).toContain("remote 203.0.113.10 1194");
    expect(opts?.filename).toBe("router-tg-vless-de.ovpn");
    expect(opts?.mimeType).toBe("application/x-openvpn-profile");
    expect(opts?.caption).toContain("🇩🇪 Германия &amp; &lt;test&gt;");
    expect(opts?.caption).toContain("148 мс");
  });

  it("handles 2-step /router -> invalid text -> valid link embedded in text", async () => {
    const applySpy = vi.spyOn(routerService, "applyRouterVlessAndBuildOvpn").mockResolvedValue({
      ovpnContent: "client\nproto udp4\n",
      filename: "router-tg-vless-de.ovpn",
      bridgeHost: "203.0.113.10",
      vlessAddress: "198.51.100.140",
      vlessPort: 443,
      remark: "🇩🇪 Германия",
      latencyMs: 120,
    });

    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, "/router", 20));
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(true);
    expect(htmlMock).toHaveBeenCalledTimes(1);
    expect(htmlMock.mock.calls[0]?.[1]).toContain("Отправьте ссылку");

    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, "не ссылка", 21));
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(true);
    expect(applySpy).not.toHaveBeenCalled();
    expect(htmlMock).toHaveBeenCalledTimes(2);
    expect(htmlMock.mock.calls[1]?.[1]).toContain("Не найдена корректная ссылка");

    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, `Держи: ${SAMPLE_VLESS_URI}`, 22));
    expect(applySpy).toHaveBeenCalledWith(SAMPLE_VLESS_URI);
    expect(docBinaryMock).toHaveBeenCalledTimes(1);
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(false);
  });

  it("clears /router await state on /cancel, /start, /help, home menu, and session clear", async () => {
    // /cancel
    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, "/router", 30));
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(true);
    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, "/cancel", 31));
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(false);

    // /start
    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, "/router", 32));
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(true);
    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, "/start", 33));
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(false);

    // /help
    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, "/router", 34));
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(true);
    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, "/help", 35));
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(false);

    // text "в меню"
    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, "/router", 36));
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(true);
    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, "в меню", 37));
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(false);

    // inline callback "home"
    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, "/router", 38));
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(true);
    await handleTelegramUpdate({
      update_id: 39,
      callback_query: {
        id: "cb_home",
        from: { id: ADMIN_TG_ID, is_bot: false, first_name: "Admin" },
        message: { chat: { id: ADMIN_TG_ID }, message_id: 999 },
        data: "home",
      },
    });
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(false);

    // session clear
    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, "/router", 40));
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(true);
    await onAdminClearClientSession(ADMIN_TG_ID, ADMIN_TG_ID);
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(false);
  });

  it("reports bridge/probe failure safely without sending .ovpn", async () => {
    vi.spyOn(routerService, "applyRouterVlessAndBuildOvpn").mockRejectedValue(
      new Error("Нет связи через SOCKS 127.0.0.1:10991 (<bad>). Предыдущий конфиг восстановлен."),
    );

    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, `/router ${SAMPLE_VLESS_URI}`, 50));

    expect(docBinaryMock).not.toHaveBeenCalled();
    expect(htmlMock).toHaveBeenCalledTimes(2);
    expect(htmlMock.mock.calls[1]?.[1]).toContain("Не удалось настроить роутер");
    expect(htmlMock.mock.calls[1]?.[1]).toContain("&lt;bad&gt;");
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(false);
  });

  it("handles /router <invalid> by entering await mode, Russian 'отмена', /plan clearing, and group silence", async () => {
    const applySpy = vi.spyOn(routerService, "applyRouterVlessAndBuildOvpn").mockResolvedValue({
      ovpnContent: "client\nproto udp4\n",
      filename: "router-tg-vless-de.ovpn",
      bridgeHost: "203.0.113.10",
      vlessAddress: "198.51.100.140",
      vlessPort: 443,
      remark: "DE",
      latencyMs: 99,
    });

    // /router with invalid arg prompts and sets await state
    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, "/router это не ссылка", 60));
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(true);
    expect(applySpy).not.toHaveBeenCalled();

    // Russian 'отмена' clears state
    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, "Отмена", 61));
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(false);

    // /plan clears state
    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, "/router", 62));
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(true);
    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, "/plan", 63));
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(false);

    // Group chat is ignored even for admin
    htmlMock.mockClear();
    await handleTelegramUpdate({
      update_id: 64,
      message: {
        message_id: 200,
        chat: { id: -100123456, type: "supergroup" },
        from: { id: ADMIN_TG_ID, is_bot: false, first_name: "Admin" },
        text: `/router ${SAMPLE_VLESS_URI}`,
        date: 1_700_000_000,
      },
    });
    expect(applySpy).not.toHaveBeenCalled();
    expect(htmlMock).not.toHaveBeenCalled();
    expect(docBinaryMock).not.toHaveBeenCalled();
  });

  it("silences non-admin /router in media caption, shows specific pbk error, handles /cancel@bot, clears await on inline callbacks, and caps caption remark", async () => {
    // Non-admin sending media with /router caption gets complete silence (no sendWelcome)
    await handleTelegramUpdate({
      update_id: 70,
      message: {
        message_id: 210,
        chat: { id: NON_ADMIN_TG_ID, type: "private" },
        from: { id: NON_ADMIN_TG_ID, is_bot: false, first_name: "User" },
        caption: `/router ${SAMPLE_VLESS_URI}`,
        photo: [{ file_id: "photo1" }],
      },
    });
    expect(htmlMock).not.toHaveBeenCalled();
    expect(docBinaryMock).not.toHaveBeenCalled();

    // Admin sending Reality link without pbk sees specific validation error
    await handleTelegramUpdate(
      msgUpdate(
        ADMIN_TG_ID,
        "/router vless://00000000-0000-4000-8000-000000000042@198.51.100.140:443?security=reality#DE",
        71,
      ),
    );
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(true);
    expect(htmlMock.mock.calls[0]?.[1]).toContain("отсутствует параметр pbk");

    // /cancel@test_vpn_bot cancels await mode
    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, "/cancel@test_vpn_bot", 72));
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(false);

    // Inline navigation callback (e.g. pay) clears await mode so subsequent messages aren't hijacked
    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, "/router", 73));
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(true);
    await handleTelegramUpdate({
      update_id: 74,
      callback_query: {
        id: "cb_pay",
        from: { id: ADMIN_TG_ID, is_bot: false, first_name: "Admin" },
        message: { chat: { id: ADMIN_TG_ID }, message_id: 1001 },
        data: "pay",
      },
    });
    expect(routerVlessAwaitByChat.has(ADMIN_TG_ID)).toBe(false);

    // Huge remark is truncated so Telegram caption limit (1024 chars) is respected
    vi.spyOn(routerService, "applyRouterVlessAndBuildOvpn").mockResolvedValue({
      ovpnContent: "client\nproto udp4\n",
      filename: "router-tg-vless-de.ovpn",
      bridgeHost: "203.0.113.10",
      vlessAddress: "198.51.100.140",
      vlessPort: 443,
      remark: "X".repeat(1200),
      latencyMs: 50,
    });
    await handleTelegramUpdate(msgUpdate(ADMIN_TG_ID, `/router ${SAMPLE_VLESS_URI}`, 75));
    const caption = docBinaryMock.mock.calls[0]?.[2]?.caption ?? "";
    expect(caption.length).toBeLessThan(1024);
  });
});
