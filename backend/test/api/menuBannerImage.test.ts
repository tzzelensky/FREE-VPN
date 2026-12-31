import { describe, expect, it } from "vitest";
import sharp from "sharp";
import {
  buildMenuBannerSvg,
  renderMenuBannerForUser,
  renderMenuBannerPng,
  profileBannerLabel,
  welcomeBannerLabel,
  type MenuBannerKind,
} from "../../src/telegram/menuBannerImage.js";

describe("menuBannerImage (Glass Aurora)", () => {
  const allKinds: MenuBannerKind[] = [
    "profile",
    "welcome",
    "subscription_pay",
    "shop",
    "support",
    "appeals",
    "buy_gb",
    "buy_device",
    "referral",
    "ask_ai",
    "whitelist",
    "daily_gift",
    "roulette",
  ];

  it("buildMenuBannerSvg produces valid SVG with dimensions 1280x720", () => {
    const svg = buildMenuBannerSvg("profile", undefined, { username: "tester" });
    expect(svg).toContain('width="1280"');
    expect(svg).toContain('height="720"');
    expect(svg).toContain(">VPN<");
    expect(svg).not.toContain("PrivateBrand");
    expect(svg).toContain("Ваш профиль");
    expect(svg).toContain("@tester · всё работает стабильно");
  });

  it("uses Glass Aurora blue/cyan accents and avoids green/lime accents", () => {
    for (const kind of allKinds) {
      const svg = buildMenuBannerSvg(kind);
      expect(svg).toContain("#38bdf8");
      expect(svg).not.toContain("#bbf351");
      expect(svg).not.toContain("#10b981");
      expect(svg).not.toContain("#22c55e");
      expect(svg).not.toContain("#16a34a");
    }
  });

  it("does not display protocol or encryption jargon on any section banner", () => {
    for (const kind of allKinds) {
      const svg = buildMenuBannerSvg(kind);
      expect(svg).not.toMatch(/VLESS|REALITY|CHACHA20|CIPHER|ПРОТОКОЛ|ШИФРОВАНИЕ/i);
    }
  });

  it("verifies distinct titles and badges for every bot section", () => {
    const expectedSections: Record<string, { title: string; badge: string }> = {
      profile: { title: "Ваш профиль", badge: "ПРОФИЛЬ" },
      welcome: { title: ">VPN<", badge: "СТАРТ" },
      subscription_pay: { title: "Оплата подписки", badge: "ОПЛАТА" },
      shop: { title: "Оплата подписки", badge: "ОПЛАТА" },
      support: { title: "Служба заботы", badge: "ПОДДЕРЖКА" },
      appeals: { title: "Служба заботы", badge: "ПОДДЕРЖКА" },
      buy_gb: { title: "Докупить трафик", badge: "ТРАФИК" },
      buy_device: { title: "Устройства", badge: "УСТРОЙСТВА" },
      referral: { title: "Рефералы", badge: "РЕФЕРАЛЫ" },
      ask_ai: { title: "AI-ассистент", badge: "AI-ЧАТ" },
      whitelist: { title: "Белые списки", badge: "СПИСКИ" },
      daily_gift: { title: "Колесо удачи", badge: "ПОДАРОК" },
      roulette: { title: "Колесо удачи", badge: "ПОДАРОК" },
    };

    for (const [kind, expected] of Object.entries(expectedSections)) {
      const svg = buildMenuBannerSvg(kind as MenuBannerKind);
      expect(svg).toContain(expected.title);
      expect(svg).toContain(expected.badge);
    }
  });

  it("renders PNG buffers for all section kinds via sharp", async () => {
    for (const kind of allKinds) {
      const png = await renderMenuBannerForUser({ username: "testuser" }, kind);
      expect(Buffer.isBuffer(png)).toBe(true);
      expect(png.length).toBeGreaterThan(5000);

      const metadata = await sharp(png).metadata();
      expect(metadata.width).toBe(1280);
      expect(metadata.height).toBe(720);
      expect(metadata.format).toBe("png");
    }
  });

  it("handles empty/null users and custom labels gracefully", async () => {
    const pngNull = await renderMenuBannerForUser(null, "welcome");
    expect(Buffer.isBuffer(pngNull)).toBe(true);

    const pngCustom = await renderMenuBannerPng("custom label test", "subscription_pay");
    expect(Buffer.isBuffer(pngCustom)).toBe(true);

    const veryLongName = "A".repeat(100);
    const pngLong = await renderMenuBannerForUser({ username: veryLongName }, "profile");
    expect(Buffer.isBuffer(pngLong)).toBe(true);
  });

  it("profileBannerLabel and welcomeBannerLabel format names correctly", () => {
    expect(profileBannerLabel({ username: "john" })).toBe("@john, ваш профиль");
    expect(profileBannerLabel({ first_name: "Иван" })).toBe("Иван, ваш профиль");
    expect(profileBannerLabel(null)).toBe("друг, ваш профиль");

    expect(welcomeBannerLabel({ username: "john" })).toBe("Добро пожаловать, @john");
    expect(welcomeBannerLabel({ first_name: "Иван" })).toBe("Добро пожаловать, Иван");
    expect(welcomeBannerLabel(null)).toBe("Добро пожаловать, друг");
  });
});
