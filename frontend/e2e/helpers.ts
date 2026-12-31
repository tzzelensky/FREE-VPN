import crypto from "node:crypto";
import type { APIRequestContext, Page } from "@playwright/test";

export const E2E_ADMIN_USER = "admin";
export const E2E_ADMIN_PASS = "e2e-admin-pass";
export const E2E_BOT_TOKEN = "123456:E2E_PLAYWRIGHT_BOT_TOKEN";

/** Build a valid Telegram WebApp HMAC-SHA256 initData string. */
export function signWebAppInitData(
  user: { id: number; first_name?: string; username?: string },
  botToken = E2E_BOT_TOKEN,
): string {
  const authDate = Math.floor(Date.now() / 1000);
  const params = new URLSearchParams();
  params.set("auth_date", String(authDate));
  params.set(
    "user",
    JSON.stringify({
      id: user.id,
      first_name: user.first_name ?? "E2EUser",
      username: user.username ?? `e2e_${user.id}`,
    }),
  );
  params.set("query_id", `q_${user.id}`);
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");
  const secretKey = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = crypto.createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
  params.set("hash", hash);
  return params.toString();
}

/** Log in as admin via API on a Playwright APIRequestContext (cookie jar). */
export async function apiAdminLogin(request: APIRequestContext, accessPath?: string): Promise<void> {
  const res = await request.post("/api/auth/login", {
    data: {
      username: E2E_ADMIN_USER,
      password: E2E_ADMIN_PASS,
      ...(accessPath ? { accessPath } : {}),
    },
  });
  if (!res.ok()) {
    throw new Error(`Admin login failed (${res.status()}): ${await res.text()}`);
  }
}

/** Reset backend test state cleanly via PANEL_TEST_HOOKS. */
export async function resetBackendState(request: APIRequestContext): Promise<void> {
  await apiAdminLogin(request);
  const res = await request.post("/api/__test__/reset");
  if (!res.ok()) {
    throw new Error(`Reset failed (${res.status()}): ${await res.text()}`);
  }
}

/** Log in through the browser UI. */
export async function uiAdminLogin(page: Page, loginUrl = "/login"): Promise<void> {
  await page.goto(loginUrl);
  await page.getByLabel("Логин").fill(E2E_ADMIN_USER);
  await page.getByLabel("Пароль").fill(E2E_ADMIN_PASS);
  await page.getByRole("button", { name: "Войти" }).click();
  await page.waitForURL((u) => !u.pathname.endsWith("/login"), { timeout: 15_000 });
}

/** Inject a fake Telegram.WebApp object with valid signed initData before page load. */
export async function injectTelegramWebApp(
  page: Page,
  user: { id: number; first_name?: string; username?: string },
): Promise<string> {
  const initData = signWebAppInitData(user);
  await page.addInitScript((signed) => {
    (window as unknown as { Telegram?: unknown }).Telegram = {
      WebApp: {
        initData: signed,
        initDataUnsafe: {},
        platform: "ios",
        version: "7.0",
        colorScheme: "dark",
        ready() {},
        expand() {},
        setHeaderColor() {},
        setBackgroundColor() {},
        HapticFeedback: {
          impactOccurred() {},
          notificationOccurred() {},
          selectionChanged() {},
        },
        BackButton: { show() {}, hide() {}, onClick() {}, offClick() {} },
        MainButton: { show() {}, hide() {}, setText() {}, onClick() {}, offClick() {} },
      },
    };
  }, initData);
  return initData;
}

/** Minimal valid 1×1 PNG buffer for receipt upload testing. */
export const MINIMAL_PNG_BUFFER = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
