import { expect, test } from "@playwright/test";
import { apiAdminLogin, resetBackendState, uiAdminLogin } from "./helpers";

test.describe("E2E 02 — Admin create/edit user and verify /sub/:token", () => {
  test.beforeEach(async ({ request }) => {
    await resetBackendState(request);
    // Seed a deployed server so /sub/:token returns a real VLESS subscription line
    await apiAdminLogin(request);
    const srv = await request.post("/api/__test__/servers", {
      data: {
        name: "NL-E2E-Node",
        country_code: "NL",
        host: "198.51.100.42",
        vless_port: 8443,
        reality_pbk: "TestPublicKeyForE2E1234567890",
        reality_sid: "a1b2c3d4",
      },
    });
    expect(srv.ok()).toBe(true);
  });

  test("creates user via Admin UI, edits user, and fetches valid /sub/:token", async ({ page, request }) => {
    await uiAdminLogin(page);
    await page.goto("/users");

    // Open New User creation UI
    const createBtn = page.getByRole("button", { name: /Новый клиент|Создать|Добавить/i }).first();
    await expect(createBtn).toBeVisible({ timeout: 15_000 });
    await createBtn.click();

    // Fill name in creation modal using its semantic aria-label
    const modal = page.locator(".modal-backdrop, .admin-modal, [role='dialog']").last();
    const nameInput = modal.getByLabel("Имя в подписке");
    await expect(nameInput).toBeVisible();
    await nameInput.fill("E2E_Browser_Client");

    const submitBtn = modal.locator("button[type='submit']").first();
    await expect(submitBtn).toBeVisible();
    await submitBtn.click();

    // Verify created user appears in the Users list
    await expect(page.getByText("E2E_Browser_Client").first()).toBeVisible({ timeout: 15_000 });

    // Edit the created user directly through the Admin UI edit modal
    const editBtn = page.getByRole("button", { name: "Изменить" }).first();
    await expect(editBtn).toBeVisible({ timeout: 10_000 });
    await editBtn.click();

    const editModal = page.locator(".modal-backdrop, .admin-modal, [role='dialog']").last();
    const editNameInput = editModal.getByLabel("Имя в подписке");
    await expect(editNameInput).toBeVisible({ timeout: 10_000 });
    await editNameInput.fill("E2E_Edited_Client");
    const saveEditBtn = editModal.locator("button[type='submit']").first();
    await expect(saveEditBtn).toBeVisible();
    await saveEditBtn.click();

    // Verify updated name renders in UI and persists across reload
    await expect(page.getByText("E2E_Edited_Client").first()).toBeVisible({ timeout: 15_000 });
    await page.reload();
    await expect(page.getByText("E2E_Edited_Client").first()).toBeVisible({ timeout: 15_000 });

    // Fetch created user's sub_token and verify /sub/:token returns real base64 VLESS URI
    await apiAdminLogin(request);
    const listRes = await request.get("/api/users");
    expect(listRes.ok()).toBe(true);
    const users = (await listRes.json()) as Array<{ id: number; name: string; sub_token: string }>;
    const edited = users.find((u) => u.name === "E2E_Edited_Client");
    expect(edited).toBeTruthy();

    // Fetch /sub/:token with a VPN client User-Agent (Happ/v2rayNG) and verify base64 VLESS URI
    const subRes = await request.get(`/sub/${edited!.sub_token}`, {
      headers: { "User-Agent": "v2rayNG/1.9.0" },
    });
    expect(subRes.status()).toBe(200);
    const body = (await subRes.text()).trim();
    expect(body.length).toBeGreaterThan(10);
    const decoded = body.startsWith("vless://") ? body : Buffer.from(body, "base64").toString("utf8");
    expect(decoded).toContain("vless://");
    expect(decoded).toContain("198.51.100.42");
  });
});
