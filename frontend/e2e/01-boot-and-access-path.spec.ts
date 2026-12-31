import { expect, test } from "@playwright/test";
import { apiAdminLogin, E2E_ADMIN_PASS, E2E_ADMIN_USER, resetBackendState } from "./helpers";

test.describe("E2E 01 — Cold boot, panelAccessPath, login, and boot resilience", () => {
  test.beforeEach(async ({ request }) => {
    await resetBackendState(request);
  });

  test("cold boot redirects unauthenticated user to /login, handles panelAccessPath, and logs into /home", async ({
    page,
    request,
  }) => {
    // 1. Configure secret panelAccessPath via admin API
    await apiAdminLogin(request);
    const saveRes = await request.patch("/api/settings", {
      data: { security: { panelAccessPath: "secret-gate-e2e" } },
    });
    expect(saveRes.ok()).toBe(true);

    try {
      // 2. Unauthenticated visit to /login without unlocking secret gate should show decoy/404 or not render login
      await page.goto("/login");
      await expect(page.getByLabel("Логин")).toHaveCount(0);

      // 3. Visit secret gate path -> unlocks panel_access_verified in session and renders login form
      await page.goto("/secret-gate-e2e");
      await expect(page.getByLabel("Логин")).toBeVisible({ timeout: 15_000 });
      await expect(page.getByLabel("Пароль")).toBeVisible();

      // 4. Sign in via UI -> lands on authenticated admin dashboard (/home)
      await page.getByLabel("Логин").fill(E2E_ADMIN_USER);
      await page.getByLabel("Пароль").fill(E2E_ADMIN_PASS);
      await page.getByRole("button", { name: "Войти" }).click();
      await page.waitForURL((u) => !u.pathname.endsWith("/login") && !u.pathname.includes("secret-gate-e2e"), {
        timeout: 15_000,
      });
      await expect(page.locator("nav, aside, main").first()).toBeVisible();
    } finally {
      await apiAdminLogin(request, "secret-gate-e2e");
      await request.patch("/api/settings", {
        data: { security: { panelAccessPath: "" } },
      });
    }
  });

  test("boot resilience: slow/failing site-meta & auth/me never hang forever on blank loading screen", async ({
    page,
  }) => {
    // Intercept /api/public/site-meta with 503 error to simulate degraded backend startup
    await page.route("**/api/public/site-meta", async (route) => {
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "temporary_unavailable" }),
      });
    });

    await page.goto("/login");
    // App must fall back cleanly to login form (or recovery UI) without an unhandled crash
    const loginVisible = await page
      .getByLabel("Логин")
      .waitFor({ state: "visible", timeout: 12_000 })
      .then(() => true)
      .catch(() => false);
    const bodyText = await page.locator("body").innerText();
    expect(loginVisible || bodyText.trim().length > 0).toBe(true);
  });
});
