import { expect, test } from "@playwright/test";
import { injectTelegramWebApp, resetBackendState } from "./helpers";

test.describe("E2E 05 — Mobile viewport 390x844 in /mysub", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test.beforeEach(async ({ request }) => {
    await resetBackendState(request);
  });

  test("renders /mysub cleanly at 390x844 with zero horizontal overflow across tabs", async ({ page }) => {
    await injectTelegramWebApp(page, { id: 9092002, first_name: "MobileUser", username: "mobile_e2e" });

    await page.goto("/mysub");
    // Wait for bottom navigation to render
    const shopBtn = page.getByRole("button", { name: /Магазин|Купить|Оплата/i }).first();
    await expect(shopBtn).toBeVisible({ timeout: 15_000 });

    const assertNoHorizontalOverflow = async () => {
      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 2);
    };

    // Home tab
    await assertNoHorizontalOverflow();

    // Shop tab
    await shopBtn.click();
    await page.waitForTimeout(250);
    await assertNoHorizontalOverflow();

    // More / Menu tab
    const moreBtn = page.getByRole("button", { name: /Ещё|Другое|Меню/i }).first();
    if (await moreBtn.isVisible().catch(() => false)) {
      await moreBtn.click();
      await page.waitForTimeout(250);
      await assertNoHorizontalOverflow();
    }

    // Back to Home tab
    const homeBtn = page.getByRole("button", { name: /Главная|Подписка|Домой/i }).first();
    if (await homeBtn.isVisible().catch(() => false)) {
      await homeBtn.click();
      await page.waitForTimeout(250);
      await assertNoHorizontalOverflow();
    }
  });
});
