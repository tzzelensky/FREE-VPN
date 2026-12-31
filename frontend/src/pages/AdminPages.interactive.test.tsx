// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "./LoginPage";
import UsersPage from "./UsersPage";
import SubscriptionShopPage from "./SubscriptionShopPage";
import PromoCodesPage from "./PromoCodesPage";

vi.mock("../components/AmbientThemeDock", () => ({
  default: () => <div data-testid="ambient-theme-dock" />,
}));

if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
  window.matchMedia = () =>
    ({
      matches: false,
      media: "",
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

function jsonResp(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Admin pages interactive DOM tests (LoginPage 2FA, UsersPage, SubscriptionShopPage, PromoCodesPage)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("LoginPage transitions to 2FA step on requires_code and submits 6-digit code", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/auth/login/verify")) {
        return jsonResp({ ok: true });
      }
      if (url.includes("/api/auth/login")) {
        return jsonResp({ ok: false, requires_code: true });
      }
      return jsonResp({ ok: true });
    });

    const onSuccess = vi.fn();
    render(
      <MemoryRouter initialEntries={["/login"]}>
        <LoginPage onSuccess={onSuccess} />
      </MemoryRouter>,
    );

    const userInput = screen.getByLabelText("Логин");
    const passInput = screen.getByLabelText("Пароль");
    fireEvent.change(userInput, { target: { value: "admin" } });
    fireEvent.change(passInput, { target: { value: "secret-pass" } });

    const submitBtn = screen.getByRole("button", { name: "Войти" });
    fireEvent.click(submitBtn);

    // Wait for 2FA code input step to appear
    const codeInput = await screen.findByLabelText(/Код авторизации/i, {}, { timeout: 3000 });
    expect(codeInput).toBeInTheDocument();

    fireEvent.change(codeInput, { target: { value: "123456" } });
    if (codeInput.closest("form")) {
      fireEvent.submit(codeInput.closest("form")!);
    }

    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith(
        "/api/auth/login/verify",
        expect.objectContaining({
          method: "POST",
          body: JSON.stringify({ code: "123456" }),
        }),
      );
    });
  });

  it("UsersPage loads users from API and filters by search query", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/users")) {
        return jsonResp([
          {
            id: 1,
            name: "AliceVPN",
            email: "alice@vpn",
            vless_uuid: "11111111-1111-4111-8111-111111111111",
            sub_token: "tok_alice",
            subscription_url: "https://example.com/sub/tok_alice",
            flow: "xtls-rprx-vision",
            total_gb: 50,
            expiry_time: Date.now() + 10 * 86400_000,
            enable: true,
            tg_id: "1001",
            comment: "",
            traffic_up: 0,
            traffic_down: 0,
            remote_port: null,
            reality_pbk: "",
            reality_fp: "chrome",
            reality_sni: "www.oracle.com",
            reality_sid: "a1",
            reality_spx: "/",
            subscription_server_count: 0,
            subscription_server_ids: [],
            device_limit_enabled: false,
            device_limit_count: 1,
            device_slots: [],
            whitelist_happ_enabled: false,
            online: true,
            online_devices: 1,
          },
          {
            id: 2,
            name: "BobVPN",
            email: "bob@vpn",
            vless_uuid: "22222222-2222-4222-8222-222222222222",
            sub_token: "tok_bob",
            subscription_url: "https://example.com/sub/tok_bob",
            flow: "xtls-rprx-vision",
            total_gb: 0,
            expiry_time: Date.now() + 20 * 86400_000,
            enable: true,
            tg_id: "1002",
            comment: "",
            traffic_up: 0,
            traffic_down: 0,
            remote_port: null,
            reality_pbk: "",
            reality_fp: "chrome",
            reality_sni: "www.oracle.com",
            reality_sid: "a2",
            reality_spx: "/",
            subscription_server_count: 0,
            subscription_server_ids: [],
            device_limit_enabled: false,
            device_limit_count: 1,
            device_slots: [],
            whitelist_happ_enabled: false,
            online: false,
            online_devices: 0,
          },
        ]);
      }
      if (url.includes("/api/servers")) return jsonResp([]);
      if (url.includes("/api/settings")) return jsonResp({ security: {}, ui: {}, panel: {}, telegram: {} });
      return jsonResp({ ok: true });
    });

    render(
      <MemoryRouter initialEntries={["/users"]}>
        <UsersPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText("AliceVPN")).toBeInTheDocument();
    expect(screen.getByText("BobVPN")).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText(/Поиск|имя|найти/i);
    fireEvent.change(searchInput, { target: { value: "Alice" } });
    expect(screen.getByText("AliceVPN")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText("BobVPN")).not.toBeInTheDocument();
    });
  });

  it("SubscriptionShopPage loads shop settings and renders tariff plans", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/subscription-shop/activity")) return jsonResp({ subscriptions: [], topups: [] });
      if (url.includes("/api/subscription-shop/payment-sessions")) return jsonResp({ entries: [], counts: {} });
      if (url.includes("/api/subscription-shop/revenue")) return jsonResp({ entries: [], summary: {} });
      if (url.includes("/api/subscription-shop/test-subscriptions")) return jsonResp({ entries: [] });
      if (url.includes("/api/whitelist-vault")) return jsonResp({ settings: { purchase: { price_rub: 199 } } });
      if (url.includes("/api/subscription-shop")) {
        return jsonResp({
          sales_disabled: false,
          payment_url: "https://pay.example.com",
          plans: [{ id: 1, title: "Тариф Старт", total_gb: 50, days: 30, price_rub: 299, price_stars: 150 }],
          topup_plans: [],
          test_plan: { enabled: true, title: "Тест", total_gb: 5, days: 3, price_rub: 0, is_free: true },
          combo_offers: [],
        });
      }
      return jsonResp({ ok: true, entries: [], users: [], promos: [] });
    });

    render(
      <MemoryRouter initialEntries={["/subscription-shop"]}>
        <SubscriptionShopPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText("Тариф Старт")).toBeInTheDocument();
  });

  it("PromoCodesPage renders promo list and opens create promo modal", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/promo-codes")) {
        return jsonResp({
          promos: [
            {
              id: "pr_1",
              name: "Весенняя скидка",
              code: "SPRING20",
              type: "percent",
              discount_percent: 20,
              discount_rub: 0,
              gift_gb: 0,
              gift_days: 0,
              active: true,
              status: "active",
              usages_count: 3,
              total_usages_count: 3,
              created_at: new Date().toISOString(),
            },
          ],
        });
      }
      if (url.includes("/api/subscription-shop")) return jsonResp({ plans: [] });
      return jsonResp({ ok: true });
    });

    render(
      <MemoryRouter initialEntries={["/promo-codes"]}>
        <PromoCodesPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText("SPRING20")).toBeInTheDocument();
    const addBtn = screen.getByRole("button", { name: /Создать|Добавить|Новый промокод/i });
    fireEvent.click(addBtn);
    expect(screen.getByText(/Новый промокод|Создать промокод/i)).toBeInTheDocument();
  });
});
