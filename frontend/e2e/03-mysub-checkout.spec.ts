import { expect, test } from "@playwright/test";
import { apiAdminLogin, injectTelegramWebApp, MINIMAL_PNG_BUFFER, resetBackendState } from "./helpers";

test.describe("E2E 03 — Full /mysub WebApp checkout -> admin confirmation -> active subscription", () => {
  test.beforeEach(async ({ request }) => {
    await resetBackendState(request);
    await apiAdminLogin(request);
    // Ensure a deployed server exists
    const srv = await request.post("/api/__test__/servers", {
      data: { name: "DE-E2E", country_code: "DE", host: "198.51.100.77", vless_port: 8443 },
    });
    expect(srv.ok()).toBe(true);

    // Ensure subscription shop has an active plan and payment method configured
    const shopGet = await request.get("/api/subscription-shop");
    expect(shopGet.ok()).toBe(true);
    const shop = (await shopGet.json()) as Record<string, unknown>;
    const shopPut = await request.put("/api/subscription-shop", {
      data: {
        ...shop,
        sales_disabled: false,
        payment_url: "https://pay.example.test/sbp",
        plans: [
          {
            id: 1,
            title: "Старт E2E",
            total_gb: 50,
            days: 30,
            price_rub: 299,
            price_stars: 150,
          },
        ],
      },
    });
    expect(shopPut.ok()).toBe(true);
  });

  test("user completes checkout with receipt upload in /mysub and receives active subscription after confirmation", async ({
    page,
    request,
  }) => {
    const tgUserId = 9091001;
    await injectTelegramWebApp(page, { id: tgUserId, first_name: "BuyerE2E", username: "buyer_e2e" });

    await page.goto("/mysub");
    // Wait for profile to load and bottom nav to be visible
    await expect(page.getByRole("button", { name: /Магазин|Купить|Оплата/i }).first()).toBeVisible({
      timeout: 15_000,
    });

    // Navigate to Shop / Pay tab
    await page.getByRole("button", { name: /Магазин|Купить|Оплата/i }).first().click();
    await expect(page.getByText(/Старт E2E|50 ГБ/i).first()).toBeVisible({ timeout: 10_000 });

    // Select ruble payment method if Stars tab is active
    const rubBtn = page.getByRole("tab", { name: /СБП/i }).first();
    if (await rubBtn.isVisible().catch(() => false)) {
      await rubBtn.click();
    }

    await page.getByRole("button", { name: "Банковский перевод" }).click();
    await page.getByRole("button", { name: /Я оплатил/ }).click();

    // Upload a valid PNG receipt file
    const fileInput = page.locator("input[type='file']").first();
    await expect(fileInput).toBeAttached({ timeout: 10_000 });
    await fileInput.setInputFiles({
      name: "receipt.png",
      mimeType: "image/png",
      buffer: MINIMAL_PNG_BUFFER,
    });

    // Click submit proof button
    const submitBtn = page.getByRole("button", { name: /Отправить чек|Оплатил|Подтвердить оплату/i }).first();
    await expect(submitBtn).toBeEnabled({ timeout: 10_000 });
    await submitBtn.click();

    // Wait for payment session to appear in backend payment sessions report
    await apiAdminLogin(request);
    let sessionId: string | null = null;
    await expect
      .poll(
        async () => {
          const r = await request.get("/api/subscription-shop/payment-sessions");
          if (!r.ok()) return null;
          const body = (await r.json()) as {
            sessions?: Array<{
              id: string;
              status: string;
              can_confirm?: boolean;
              tg_chat_id?: number;
              tg_user_id?: number;
            }>;
          };
          const found = (body.sessions ?? []).find(
            (e) =>
              (String(e.tg_user_id ?? "") === String(tgUserId) || String(e.tg_chat_id ?? "") === String(tgUserId)) &&
              (e.can_confirm === true || e.status === "pending_admin" || e.status === "awaiting_proof"),
          );
          sessionId = found?.id ?? null;
          return sessionId;
        },
        { timeout: 15_000 },
      )
      .not.toBeNull();

    // Admin confirms the payment session
    const confirmRes = await request.post(`/api/subscription-shop/payment-sessions/${sessionId}/confirm`, {
      data: {},
    });
    const confirmBody = await confirmRes.text();
    expect(confirmRes.ok(), `confirm failed (${confirmRes.status()}): ${confirmBody}`).toBe(true);

    // Reload /mysub and verify active subscription now appears on the Home tab
    await page.goto("/mysub");
    await expect(page.getByText(/Активна|Подключить|50 ГБ/i).first()).toBeVisible({ timeout: 15_000 });

    // Confirm user exists in backend users API with matching tg_id
    const usersRes = await request.get("/api/users");
    const users = (await usersRes.json()) as Array<{ tg_id?: string; total_gb: number; enable: boolean }>;
    const buyer = users.find((u) => String(u.tg_id) === String(tgUserId));
    expect(buyer).toBeTruthy();
    expect(buyer!.enable).toBe(true);
    expect(buyer!.total_gb).toBeGreaterThanOrEqual(50);
  });
});
