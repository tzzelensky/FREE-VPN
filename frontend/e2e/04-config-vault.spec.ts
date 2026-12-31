import { expect, test } from "@playwright/test";
import { resetBackendState, uiAdminLogin } from "./helpers";

test.describe("E2E 04 — ConfigVaultPage import and cascade modal", () => {
  test.beforeEach(async ({ request }) => {
    await resetBackendState(request);
  });

  test("imports a VLESS URI into Config Vault and opens Cascade configuration modal", async ({ page }) => {
    await uiAdminLogin(page);
    await page.goto("/config-vault");

    // Verify toolbar buttons are visible
    const addKeyBtn = page.getByRole("button", { name: /Добавить ключ/i }).first();
    await expect(addKeyBtn).toBeVisible({ timeout: 15_000 });
    await addKeyBtn.click();

    // Fill Name and VLESS URI in Add Key modal
    const dialog = page.getByRole("dialog", { name: /Добавить ключ/i });
    await expect(dialog).toBeVisible({ timeout: 10_000 });
    await dialog.getByLabel("Название").fill("E2E-Vault-Key");
    const testVless =
      "vless://11111111-2222-4333-8444-555555555555@198.51.100.88:443?encryption=none&security=reality&sni=www.oracle.com&fp=chrome&pbk=TestPbk1234567890&sid=abcd&type=tcp#E2E-Vault-Key";
    const uriInput = dialog.locator("textarea").first();
    await expect(uriInput).toBeVisible();
    await uriInput.fill(testVless);

    const saveBtn = dialog.getByRole("button", { name: /Сохранить ключ/i });
    await expect(saveBtn).toBeEnabled();
    const [createResp] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith("/api/config-vault") && r.request().method() === "POST"),
      saveBtn.click(),
    ]);
    const createBody = await createResp.text();
    expect(createResp.ok(), `createConfigVaultKey failed (${createResp.status()}): ${createBody}`).toBe(true);
    await expect(dialog).toBeHidden({ timeout: 15_000 });

    // Verify imported key appears in Config Vault list
    await expect(page.getByText(/E2E-Vault-Key|198\.51\.100\.88/).first()).toBeVisible({ timeout: 15_000 });

    // Open Cascade modal from toolbar and verify cascade controls render cleanly
    const cascadeBtn = page.getByRole("button", { name: /Каскад/i }).first();
    await expect(cascadeBtn).toBeEnabled({ timeout: 10_000 });
    await cascadeBtn.click();

    await expect(page.getByRole("dialog").first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/Каскад|Авто-Каскад|KK-Auto|Мост/i).first()).toBeVisible({ timeout: 10_000 });
  });
});
