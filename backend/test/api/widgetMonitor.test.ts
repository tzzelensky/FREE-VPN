import { describe, it, expect, vi, beforeEach } from "vitest";
import zlib from "node:zlib";
import {
  buildNodeMonitorWidgetHtml,
  handleAdminWidgetQuery,
  type WidgetQueryUpdate,
} from "../../src/telegram/widgetMonitor.js";
import * as api from "../../src/telegram/api.js";
import * as env from "../../src/telegram/env.js";
import { getPanelSettings, savePanelSettings } from "../../src/panelSettings.js";

describe("HTML Widget Monitor (Telegram Bot API 10.4)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("HTML satisfies Telegram size constraints (< 32KB raw, < 4KB compressed)", () => {
    const html = buildNodeMonitorWidgetHtml();
    const rawBytes = Buffer.byteLength(html, "utf8");
    const compressed = zlib.deflateSync(html, { level: 9 });

    expect(rawBytes).toBeLessThan(32_768);
    expect(compressed.length).toBeLessThan(4_096);
    expect(html).toContain("TelegramWidget");
    expect(html).toContain("chatDataChanged");
    expect(html).not.toContain("PrivateBrand");

    const prev = getPanelSettings();
    savePanelSettings({ ...prev, panel: { ...prev.panel, brandName: "AcmeNet" } });
    try {
      const customHtml = buildNodeMonitorWidgetHtml();
      expect(customHtml).toContain("AcmeNet Node Live");
      expect(customHtml).toContain("AcmeNet (NL)");
    } finally {
      savePanelSettings(prev);
    }
  });

  it("handleAdminWidgetQuery denies access to non-admin", async () => {
    vi.spyOn(env, "getTelegramAdminIds").mockReturnValue([10001]);
    const answerSpy = vi.spyOn(api, "answerWidgetQuery").mockResolvedValue(true);
    const editSpy = vi.spyOn(api, "editMessageWidgetData").mockResolvedValue(true);

    const nonAdminQuery: WidgetQueryUpdate = {
      id: "q_123",
      from: { id: 99999, username: "intruder" },
      data: "ping",
    };

    await handleAdminWidgetQuery(nonAdminQuery);

    expect(answerSpy).toHaveBeenCalledWith("q_123", expect.stringContaining("Access denied"));
    expect(editSpy).not.toHaveBeenCalled();
  });

  it("handleAdminWidgetQuery answers and updates state for admin", async () => {
    vi.spyOn(env, "getTelegramAdminIds").mockReturnValue([10001]);
    const answerSpy = vi.spyOn(api, "answerWidgetQuery").mockResolvedValue(true);
    const editSpy = vi.spyOn(api, "editMessageWidgetData").mockResolvedValue(true);

    const adminQuery: WidgetQueryUpdate = {
      id: "q_456",
      from: { id: 10001, username: "admin" },
      message: {
        chat: { id: 10001 },
        message_id: 88,
      },
      data: "ping",
    };

    await handleAdminWidgetQuery(adminQuery);

    expect(answerSpy).toHaveBeenCalledWith("q_456", expect.stringContaining('"ok":true'));
    expect(editSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        chat_id: 10001,
        message_id: 88,
        chat_data: expect.stringContaining('"ping":'),
      }),
    );
  });
});
