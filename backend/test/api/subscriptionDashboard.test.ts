import { describe, it, expect } from "vitest";
import { renderSubscriptionDashboardHtml } from "../../src/subscriptionDashboard.js";
import { getPanelSettings, savePanelSettings } from "../../src/panelSettings.js";
import type { UserRow } from "../../src/db.js";

describe("subscriptionDashboard", () => {
  const mockUser: UserRow = {
    id: 1,
    tg_id: 123456,
    sub_token: "test-token-123",
    name: "Константин",
    created_at: Date.now() - 100000,
    expiry_time: Date.now() + 15 * 86400000, // 15 days
    traffic_up: 500 * 1024 * 1024,
    traffic_down: 1500 * 1024 * 1024, // total 2000 MB ~ 1.95 GB
    total_gb: 50,
  };

  it("renders active user dashboard with correct name, metrics and links", async () => {
    const subUrl = "https://example.com/goods/test-token-123";
    const html = await renderSubscriptionDashboardHtml({
      user: mockUser,
      subUrl,
    });

    expect(html).toContain("Константин");
    expect(html).toContain("VPN");
    expect(html).not.toContain("PrivateBrand");
    expect(html).toContain("Активна");

    const cur = getPanelSettings();
    savePanelSettings({ ...cur, panel: { ...cur.panel, brandName: "CustomBrand VPN" } });
    try {
      const customHtml = await renderSubscriptionDashboardHtml({ user: mockUser, subUrl });
      expect(customHtml).toContain("CustomBrand VPN");
    } finally {
      savePanelSettings(cur);
    }
    expect(html).toContain("15 дней");
    expect(html).toContain("50 ГБ");
    expect(html).toContain("Устройства");
    expect(html).toContain("https://example.com/goods/test-token-123");
    expect(html).toContain("happ://add/https://example.com/goods/test-token-123");
    expect(html).toContain("incy://add/https://example.com/goods/test-token-123");
    expect(html).toContain("btn-copy-icon");
    expect(html).toContain("themeToggleBtn");
    expect(html).toContain("<svg"); // QR code svg
  });

  it("handles expired user properly", async () => {
    const expiredUser: UserRow = {
      ...mockUser,
      expiry_time: Date.now() - 86400000, // expired yesterday
    };
    const html = await renderSubscriptionDashboardHtml({
      user: expiredUser,
      subUrl: "https://example.com/goods/expired",
    });

    expect(html).toContain("Истекла");
  });

  it("handles unlimited user properly", async () => {
    const unlimitedUser: UserRow = {
      ...mockUser,
      expiry_time: 0,
      total_gb: 0,
    };
    const html = await renderSubscriptionDashboardHtml({
      user: unlimitedUser,
      subUrl: "https://example.com/goods/unlimited",
    });

    expect(html).toContain("Бессрочно");
    expect(html).toContain("Без ограничений");
  });
});
