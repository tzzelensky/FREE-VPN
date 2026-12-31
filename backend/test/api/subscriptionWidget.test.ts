import { describe, it, expect, vi, beforeEach } from "vitest";
import zlib from "node:zlib";
import {
  buildSubscriptionWidgetHtml,
  buildSubscriptionChatData,
  sendSubscriptionWidget,
  subscriptionWidgetMarkup,
  isSubscriptionWidgetQuery,
  handleSubscriptionWidgetQuery,
} from "../../src/telegram/subscriptionWidget.js";
import { subscriptionActionsKeyboard } from "../../src/telegram/keyboards.js";
import type { UserRow } from "../../src/db.js";
import * as db from "../../src/db.js";
import * as api from "../../src/telegram/api.js";
import * as env from "../../src/telegram/env.js";
import * as mainMenuSend from "../../src/telegram/mainMenuSend.js";
import { getPanelSettings, savePanelSettings } from "../../src/panelSettings.js";

function makeMockUser(overrides: Partial<UserRow> = {}): UserRow {
  return {
    id: 42,
    name: "Alex",
    email: "alex@example.com",
    vless_uuid: "uuid-1234-5678",
    sub_token: "sub-token-xyz",
    flow: "xtls-rprx-vision",
    total_gb: 50,
    expiry_time: Date.now() + 25 * 86400000, // 25 days left
    enable: 1,
    tg_id: "10001",
    comment: "",
    traffic_up: 2 * 1024 * 1024 * 1024,   // 2 GB
    traffic_down: 8 * 1024 * 1024 * 1024, // 8 GB = 10 GB total
    remote_port: 443,
    reality_pbk: "pbk-key",
    reality_fp: "chrome",
    reality_sni: "apple.com",
    reality_sid: "sid1",
    reality_spx: "/",
    subscription_server_count: 1,
    subscription_server_ids: [1],
    subscription_entry_order: [],
    online_snapshot: 1,
    ...overrides,
  };
}

describe("Subscription Bento Grid HTML Widget (Variant 3)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe("HTML Template & Size Constraints", () => {
    it("satisfies Telegram Bot API 10.4 size constraints (< 32KB raw, < 4KB compressed)", () => {
      const html = buildSubscriptionWidgetHtml();
      const rawBytes = Buffer.byteLength(html, "utf8");
      const compressed = zlib.deflateSync(Buffer.from(html, "utf8"), { level: 9 });

      expect(rawBytes).toBeLessThan(32_768);
      expect(compressed.length).toBeLessThan(4_096);
    });

    it("has zero raw unescaped Cyrillic characters in the template to avoid QuickJS charset corruption", () => {
      const html = buildSubscriptionWidgetHtml();
      // Cyrillic unicode block: U+0400 to U+04FF
      const cyrillicMatches = html.match(/[\u0400-\u04FF]/g) || [];
      expect(cyrillicMatches).toHaveLength(0);
    });

    it("contains all Bento Grid components and TelegramWidget bindings", () => {
      const html = buildSubscriptionWidgetHtml();

      // Bento components
      expect(html).toContain("bento-card");
      expect(html).toContain("bento-grid");
      expect(html).toContain("box-traffic");
      expect(html).toContain("badge-status");
      expect(html).toContain("btn-copy");
      expect(html).toContain("btn-refresh");

      // Telegram Widget API
      expect(html).toContain("TelegramWidget");
      expect(html).toContain("chatDataChanged");
      expect(html).toContain("window.TelegramWidget.request");
      expect(html).toContain("copySubscriptionUrl");
      expect(html).toContain("triggerRefresh");
    });
  });

  describe("buildSubscriptionChatData", () => {
    it("correctly computes metrics for active user with traffic quota", () => {
      const user = makeMockUser({
        total_gb: 50,
        traffic_up: 2 * 1024 * 1024 * 1024,
        traffic_down: 8 * 1024 * 1024 * 1024,
      });

      const data = buildSubscriptionChatData(user);

      expect(data.ok).toBe(true);
      expect(data.userId).toBe(42);
      expect(data.status).toBe("active");
      expect(data.statusText).toBe("ACTIVE");
      expect(data.usedGb).toBe(10);
      expect(data.totalGb).toBe(50);
      expect(data.isUnlimitedTraffic).toBe(false);
      expect(data.trafficPct).toBe(20);
      expect(data.daysLeft).toBe(25);
      expect(data.node).toBe("VPN");
      expect(data.protocol).toBe("VLESS & Reality");

      const prev = getPanelSettings();
      savePanelSettings({ ...prev, panel: { ...prev.panel, brandName: "AcmeVPN" } });
      try {
        expect(buildSubscriptionChatData(user).node).toBe("AcmeVPN");
        const customHtml = buildSubscriptionWidgetHtml();
        expect(customHtml).toContain("AcmeVPN");
        expect(customHtml).not.toContain("PrivateBrand");
      } finally {
        savePanelSettings(prev);
      }
    });

    it("correctly computes metrics for unlimited traffic user", () => {
      const user = makeMockUser({
        total_gb: 0,
        traffic_up: 5 * 1024 * 1024 * 1024,
        traffic_down: 5 * 1024 * 1024 * 1024,
      });

      const data = buildSubscriptionChatData(user);

      expect(data.isUnlimitedTraffic).toBe(true);
      expect(data.totalGb).toBeNull();
      expect(data.trafficTotalText).toBe("Безлимитный");
      expect(data.usedGb).toBe(10);
    });

    it("identifies expired subscriptions", () => {
      const user = makeMockUser({
        expiry_time: Date.now() - 1000, // expired 1s ago
      });

      const data = buildSubscriptionChatData(user);

      expect(data.status).toBe("expired");
      expect(data.statusText).toBe("EXPIRED");
      expect(data.daysLeft).toBe(0);
    });

    it("handles null / undefined numeric fields without producing NaN", () => {
      const user = makeMockUser({
        total_gb: undefined as unknown as number,
        traffic_up: null as unknown as number,
        traffic_down: undefined as unknown as number,
        expiry_time: null as unknown as number,
      });

      const data = buildSubscriptionChatData(user);

      expect(data.usedGb).toBe(0);
      expect(data.isUnlimitedTraffic).toBe(true);
      expect(data.trafficPct).toBe(0);
      expect(data.daysLeft).toBeNull();
      expect(data.daysText).toBe("Безлимит");
      expect(Number.isNaN(data.usedGb)).toBe(false);
      expect(Number.isNaN(data.trafficPct)).toBe(false);
    });
  });

  describe("sendSubscriptionWidget", () => {
    it("sends widget via sendTelegramWidget with chat_data and reply_markup", async () => {
      const sendWidgetSpy = vi.spyOn(api, "sendTelegramWidget").mockResolvedValue(991);
      const removeKbSpy = vi.spyOn(mainMenuSend, "ensureReplyKeyboardRemoved").mockResolvedValue();

      const user = makeMockUser();
      const mid = await sendSubscriptionWidget(12345, user, { replyMarkup: { inline_keyboard: [] } });

      expect(removeKbSpy).toHaveBeenCalledWith(12345);
      expect(mid).toBe(991);
      expect(sendWidgetSpy).toHaveBeenCalledWith(
        12345,
        expect.stringContaining("bento-card"),
        expect.objectContaining({
          allow_queries: true,
          chat_data: expect.stringContaining('"userId":42'),
          reply_markup: { inline_keyboard: [] },
        }),
      );
    });

    it("gracefully falls back to sendBotMenuMessage if sendTelegramWidget fails and includes Happ/INCY buttons", async () => {
      const prevPublicUrl = process.env.PUBLIC_API_URL;
      process.env.PUBLIC_API_URL = "https://vpn.example.com";
      try {
        vi.spyOn(api, "sendTelegramWidget").mockRejectedValue(new Error("Telegram client too old"));
        vi.spyOn(mainMenuSend, "ensureReplyKeyboardRemoved").mockResolvedValue();
        const fallbackSpy = vi.spyOn(mainMenuSend, "sendBotMenuMessage").mockResolvedValue();

        const user = makeMockUser();
        const mid = await sendSubscriptionWidget(12345, user);

        expect(mid).toBeUndefined();
        expect(fallbackSpy).toHaveBeenCalledWith(
          12345,
          expect.stringContaining("Ссылка на подписку"),
          expect.objectContaining({
            inline_keyboard: expect.arrayContaining([
              [
                expect.objectContaining({
                  text: "Добавить в Happ",
                  url: "https://vpn.example.com/api/mysub/happ-open?url=https%3A%2F%2Fvpn.example.com%2Fgoods%2Fsub-token-xyz",
                }),
                expect.objectContaining({
                  text: "Добавить в INCY",
                  url: "https://vpn.example.com/api/mysub/incy-open?url=https%3A%2F%2Fvpn.example.com%2Fgoods%2Fsub-token-xyz",
                }),
              ],
              [expect.objectContaining({ text: "📋 Скопировать ссылку" })],
            ]),
          }),
          undefined,
          "profile",
        );

        const kb = subscriptionActionsKeyboard("https://vpn.example.com/goods/sub-token-xyz");
        expect(kb.inline_keyboard[0]).toHaveLength(2);
        expect((kb.inline_keyboard[0]![0] as { text: string }).text).toBe("Добавить в Happ");
        expect((kb.inline_keyboard[0]![1] as { text: string }).text).toBe("Добавить в INCY");
      } finally {
        if (prevPublicUrl === undefined) delete process.env.PUBLIC_API_URL;
        else process.env.PUBLIC_API_URL = prevPublicUrl;
      }
    });

    it("includes Happ & INCY buttons in subscriptionWidgetMarkup when baseMarkup has rows", () => {
      const prevPublicUrl = process.env.PUBLIC_API_URL;
      process.env.PUBLIC_API_URL = "https://vpn.example.com";
      try {
        const subUrl = "https://vpn.example.com/goods/tok123";
        const markup = subscriptionWidgetMarkup(subUrl, {
          inline_keyboard: [[{ text: "« В меню", callback_data: "home" }]],
        }) as { inline_keyboard: Array<Array<{ text: string; url?: string }>> };
        expect(markup.inline_keyboard[0]!.map((b) => b.text)).toEqual(["Добавить в Happ", "Добавить в INCY"]);
        expect(markup.inline_keyboard[0]![0]!.url).toContain("/api/mysub/happ-open?url=");
        expect(markup.inline_keyboard[0]![1]!.url).toContain("/api/mysub/incy-open?url=");
      } finally {
        if (prevPublicUrl === undefined) delete process.env.PUBLIC_API_URL;
        else process.env.PUBLIC_API_URL = prevPublicUrl;
      }
    });
  });

  describe("isSubscriptionWidgetQuery", () => {
    it("recognizes explicit copy and refresh actions, including for admin users", () => {
      vi.spyOn(env, "getTelegramAdminIds").mockReturnValue([10001]);

      expect(isSubscriptionWidgetQuery({ id: "q1", from: { id: 10001 }, data: "copy" })).toBe(true);
      expect(isSubscriptionWidgetQuery({ id: "q2", from: { id: 10001 }, data: "refresh" })).toBe(true);
      expect(isSubscriptionWidgetQuery({ id: "q2b", from: { id: 10001 }, data: "sub_refresh" })).toBe(true);
      expect(isSubscriptionWidgetQuery({ id: "q2c", from: { id: 10001 }, data: "sub:refresh:42" })).toBe(true);
      expect(
        isSubscriptionWidgetQuery({
          id: "q3",
          from: { id: 10001 },
          data: JSON.stringify({ type: "subscription", action: "refresh" }),
        }),
      ).toBe(true);
      expect(
        isSubscriptionWidgetQuery({
          id: "q4",
          from: { id: 10001 },
          data: JSON.stringify({ action: "copy", userId: 42 }),
        }),
      ).toBe(true);
      expect(
        isSubscriptionWidgetQuery({
          id: "q4b",
          from: { id: 10001 },
          data: JSON.stringify({ action: "refresh" }),
        }),
      ).toBe(true);
    });

    it("rejects node monitor ping and admin refresh queries", () => {
      expect(isSubscriptionWidgetQuery({ id: "q5", from: { id: 100 }, data: "ping" })).toBe(false);
      expect(isSubscriptionWidgetQuery({ id: "q6", from: { id: 100 }, data: "node_ping" })).toBe(false);
      expect(isSubscriptionWidgetQuery({ id: "q7", from: { id: 100 }, data: "node_refresh" })).toBe(false);
      expect(isSubscriptionWidgetQuery({ id: "q8", from: { id: 100 }, data: "admin_refresh" })).toBe(false);
    });
  });

  describe("handleSubscriptionWidgetQuery", () => {
    it("handles action === 'copy' with confirmation, returns subscription url, and does not send extra message to chat", async () => {
      const user = makeMockUser({ id: 42, sub_token: "test-token" });
      vi.spyOn(db, "getUser").mockReturnValue(user);
      const answerSpy = vi.spyOn(api, "answerWidgetQuery").mockResolvedValue(true);
      const sendHtmlSpy = vi.spyOn(api, "sendTelegramHtml").mockResolvedValue(99);

      const query: WidgetQueryUpdate = {
        id: "q_copy_1",
        from: { id: 10001 },
        chat: { id: 10001 },
        data: JSON.stringify({ action: "copy", userId: 42 }),
      };

      const res = await handleSubscriptionWidgetQuery(query);

      expect(res).toBe(true);
      expect(answerSpy).toHaveBeenCalledWith(
        "q_copy_1",
        expect.stringContaining('"copied":true'),
      );
      expect(answerSpy).toHaveBeenCalledWith(
        "q_copy_1",
        expect.stringContaining("test-token"),
      );
      expect(sendHtmlSpy).not.toHaveBeenCalled();
    });

    it("handles short command format sub:refresh:42", async () => {
      const user = makeMockUser({ id: 42 });
      vi.spyOn(db, "getUser").mockReturnValue(user);
      const answerSpy = vi.spyOn(api, "answerWidgetQuery").mockResolvedValue(true);

      const query: WidgetQueryUpdate = {
        id: "q_sub_ref",
        from: { id: 10001 },
        data: "sub:refresh:42",
      };

      const res = await handleSubscriptionWidgetQuery(query);

      expect(res).toBe(true);
      expect(answerSpy).toHaveBeenCalledWith("q_sub_ref", expect.stringContaining('"userId":42'));
    });

    it("updates inline message when chat and message_id are not present", async () => {
      const user = makeMockUser({ id: 42 });
      vi.spyOn(db, "getUser").mockReturnValue(user);
      vi.spyOn(api, "answerWidgetQuery").mockResolvedValue(true);
      const editSpy = vi.spyOn(api, "editMessageWidgetData").mockResolvedValue(true);

      const query: WidgetQueryUpdate = {
        id: "q_inline",
        from: { id: 10001 },
        inline_message_id: "inl_msg_777",
        data: JSON.stringify({ action: "refresh", userId: 42 }),
      };

      const res = await handleSubscriptionWidgetQuery(query);

      expect(res).toBe(true);
      expect(editSpy).toHaveBeenCalledWith({
        inline_message_id: "inl_msg_777",
        chat_data: expect.stringContaining('"userId":42'),
      });
    });

    it("handles action === 'refresh': recalculates metrics and updates widget chat_data", async () => {
      const user = makeMockUser({ id: 42, tg_id: "10001" });
      vi.spyOn(db, "getUser").mockReturnValue(user);

      const answerSpy = vi.spyOn(api, "answerWidgetQuery").mockResolvedValue(true);
      const editSpy = vi.spyOn(api, "editMessageWidgetData").mockResolvedValue(true);

      const query: WidgetQueryUpdate = {
        id: "q_ref_1",
        from: { id: 10001 },
        chat: { id: 10001 },
        message_id: 55,
        data: JSON.stringify({ action: "refresh", userId: 42 }),
      };

      const res = await handleSubscriptionWidgetQuery(query);

      expect(res).toBe(true);
      expect(answerSpy).toHaveBeenCalledWith(
        "q_ref_1",
        expect.stringContaining('"userId":42'),
      );
      expect(editSpy).toHaveBeenCalledWith({
        chat_id: 10001,
        message_id: 55,
        chat_data: expect.stringContaining('"userId":42'),
      });
    });

    it("returns error if user does not exist", async () => {
      vi.spyOn(db, "getUser").mockReturnValue(undefined);
      vi.spyOn(db, "findUsersByTelegramChatId").mockReturnValue([]);
      const answerSpy = vi.spyOn(api, "answerWidgetQuery").mockResolvedValue(true);

      const query: WidgetQueryUpdate = {
        id: "q_ref_err",
        from: { id: 99999 },
        data: JSON.stringify({ action: "refresh", userId: 99999 }),
      };

      const res = await handleSubscriptionWidgetQuery(query);

      expect(res).toBe(false);
      expect(answerSpy).toHaveBeenCalledWith(
        "q_ref_err",
        expect.stringContaining("User not found"),
      );
    });
  });
});
