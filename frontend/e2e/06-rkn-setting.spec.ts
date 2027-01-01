import { expect, test } from "@playwright/test";
import { resetBackendState, uiAdminLogin } from "./helpers";

test("the IP switch controls requests and hides the entire indicator after reload", async ({ page, request }) => {
  await resetBackendState(request);
  let checks = 0;
  await page.route("**/api/health/rkn-check*", async route => {
    checks++;
    await route.fulfill({ json: { status: "ok", ok: true, summary: "OK" } });
  });
  await uiAdminLogin(page);
  const indicator = page.locator(".home-rkn-indicator");
  await expect(page.locator(".home-hero")).toBeVisible();
  await expect(indicator).toHaveCount(0);
  expect(checks).toBe(0);
  for (const enabled of [true, false]) {
    await page.locator(".admin-settings-btn:visible").first().click();
    await page.locator(".panel-settings-nav__item:visible").filter({ hasText: "Система" }).click();
    const toggle = page.locator("#setting-rknCheckEnabled .ios-switch");
    await expect(toggle).toHaveAttribute("aria-pressed", String(!enabled));
    await toggle.click();
    const saved = page.waitForResponse(r => r.url().endsWith("/api/settings") && r.request().method() === "PATCH");
    await page.locator(".btn-apple-done").click();
    expect((await saved).ok()).toBe(true);
    await expect(indicator).toHaveCount(enabled ? 1 : 0);
    if (enabled) await expect.poll(() => checks).toBeGreaterThan(0);
    const previous = checks;
    await page.reload();
    await expect(page.locator(".home-hero")).toBeVisible();
    await expect(indicator).toHaveCount(enabled ? 1 : 0);
    if (!enabled) expect(checks).toBe(previous);
  }
});
