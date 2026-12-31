// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MySubProfileDto } from "../../api";
import type { MySubWebAppController } from "../types";
import PayTabNew from "./PayTabNew";
import DevicesTabNew from "./DevicesTabNew";
import FriendsTabNew from "./FriendsTabNew";
import GameTabNew from "./GameTabNew";
import MoreTabNew from "./MoreTabNew";
import SupportTabNew from "./SupportTabNew";
import { estimatePayTabStarsPricing } from "../lib/payTabPricing";
import { buildMySubCheckoutBasePayload, validateMySubCheckout } from "../lib/mySubCheckoutHelpers";

vi.mock("../../api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api")>();
  return {
    ...actual,
    loadMySubRouletteHistory: vi.fn(async () => ({ ok: true, history: [], ticket_purchase_history: [] })),
    mySubRenameDevice: vi.fn(async () => ({ devices: {} })),
    mySubRemoveDevice: vi.fn(async () => ({ devices: {} })),
  };
});

// jsdom polyfill for ResizeObserver used by PaySegment / RouletteGame
if (typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}

afterEach(() => {
  cleanup();
});

function makeProfile(overrides: Partial<MySubProfileDto> = {}): MySubProfileDto {
  const sub = {
    id: 1,
    name: "Основная",
    subscription_url: "https://vpn.example.com/sub/tok1",
    enable: true,
    allowed: true,
    is_test_subscription: false,
    total_gb: 50,
    traffic_up: 1000,
    traffic_down: 5000,
    used_text: "6 КБ",
    total_text: "50 ГБ",
    expiry_time: Date.now() + 20 * 86400_000,
    stats: {
      subscription_active: true,
      access_ok: true,
      unlimited_time: false,
      unlimited_traffic: false,
      remaining_ms: 20 * 86400_000,
      remaining_days: 20,
      traffic_percent: 1,
      remaining_gb: 49.9,
      time_progress: 66,
      expiry_label: "10.01.2027",
    },
    devices: {
      enabled: true,
      used: 1,
      limit: 2,
      free_slots: 1,
      over_limit: 0,
      base_limit: 2,
      extra_slots: 0,
      can_buy_slot: true,
      purchase_enabled: true,
      purchase_price_rub: 99,
      purchase_price_stars: 50,
      devices: [
        {
          id: "dev_1",
          device_name: "iPhone 15",
          subscription_url: "https://vpn.example.com/sub/tok1?d=dev_1",
          created_at: new Date().toISOString(),
          last_seen_at: new Date().toISOString(),
          online: true,
        },
      ],
    },
  } as unknown as MySubProfileDto["subscriptions"][number];

  return {
    ok: true,
    tg_id: 123456,
    display_name: "Иван",
    avatar_url: null,
    brand_name: "Сервис",
    support_enabled: true,
    payment_url: "https://pay.example.com/bill",
    stars: { enabled: true, rub_per_star: 2, discount_percent: 10 },
    plans: [
      { id: 1, title: "Базовый 50 ГБ", total_gb: 50, days: 30, price_rub: 300, price_stars: 150, device_limit_count: 2 },
      { id: 2, title: "Безлимит", total_gb: 0, days: 30, price_rub: 500, price_stars: 250, device_limit_count: 3 },
    ],
    topup_plans: [{ id: 1, title: "+25 ГБ", add_gb: 25, price_rub: 150, price_stars: 75 }],
    subscriptions: [sub],
    referral: {
      enabled: true,
      invite_link: "https://t.me/testbot?start=ref_1",
      invited_discount_percent: 15,
      reward_days: 7,
      reward_gb: 10,
      invited_count: 3,
      confirmed_count: 2,
      invited_friends: [],
      rewards: [],
    },
    roulette: {
      enabled: true,
      tickets: 2,
      tickets_per_purchase: 1,
      ui_mode: "wheel",
      prizes: [{ id: "p1", title: "+1 день", type: "days", value: "1", color: "#22c55e" }],
      history: [],
      subscriptions: [{ id: 1, name: "Основная", tickets: 2, gb_piggy: null }],
    },
    game_tab_visible: true,
    active_game: "roulette",
    ...overrides,
  } as unknown as MySubProfileDto;
}

function makeCtrl(overrides: Partial<MySubWebAppController> = {}): MySubWebAppController {
  const data = overrides.data ?? makeProfile();
  const homeSub = data.subscriptions[0] ?? null;
  return {
    data,
    err: "",
    msg: "",
    setMsg: vi.fn(),
    tab: "subscription",
    setTab: vi.fn(),
    theme: "dark",
    applyMySubTheme: vi.fn(),
    initData: "local-dev:123456",
    setData: vi.fn(),
    homeSub,
    homeSubId: homeSub?.id ?? 0,
    setHomeSubId: vi.fn(),
    pickedSubId: homeSub?.id ?? 0,
    setPickedSubId: vi.fn(),
    profileSub: homeSub ?? undefined,
    hasActiveSubscription: Boolean(homeSub),
    showInstruction: false,
    setShowInstruction: vi.fn(),
    showWhitelistInstruction: false,
    setShowWhitelistInstruction: vi.fn(),
    showPickModal: false,
    setShowPickModal: vi.fn(),
    payProduct: "subscription",
    switchPayProduct: vi.fn(),
    payComboOfferId: "",
    setPayComboOfferId: vi.fn(),
    selectedComboOffer: null,
    selectComboOffer: vi.fn(),
    payPlanId: 1,
    setPayPlanId: vi.fn(),
    payIsTest: false,
    setPayIsTest: vi.fn(),
    payIsGift: false,
    setPayIsGift: vi.fn(),
    readyGiftShare: null,
    setReadyGiftShare: vi.fn(),
    payPhoto: null,
    setPayPhoto: vi.fn(),
    busyPay: false,
    payTargetId: homeSub?.id ?? 0,
    setPayTargetId: vi.fn(),
    payTargetSub: homeSub,
    bulkPayMode: false,
    setBulkPayMode: vi.fn(),
    selectedBulkSubIds: [],
    setSelectedBulkSubIds: vi.fn(),
    toggleBulkSubId: vi.fn(),
    selectAllBulkSubs: vi.fn(),
    payDurationMonths: 1,
    setPayDurationMonths: vi.fn(),
    confirmNewSubModalOpen: false,
    setConfirmNewSubModalOpen: vi.fn(),
    selectedPlan: data.plans[0] ?? null,
    selectedTopUpPlan: data.topup_plans[0] ?? null,
    testPlanAvailable: false,
    salesDisabledForNew: false,
    submitPaymentProof: vi.fn(async () => {}),
    submitStarsCheckout: vi.fn(async () => {}),
    claimFreeTest: vi.fn(async () => {}),
    promoCodeInput: "",
    setPromoCodeInput: vi.fn(),
    promoApplied: null,
    promoFeedback: null,
    setPromoFeedback: vi.fn(),
    applyPromoCode: vi.fn(async () => {}),
    activeDiscountPercent: 0,
    autoDiscountPercent: 0,
    discountedPriceForPlan: (p) => p,
    copySubscription: vi.fn(async () => true),
    openPickForCopy: vi.fn(),
    openDeviceSlotPay: vi.fn(),
    refreshProfile: vi.fn(async () => {}),
    shareReferralInTelegram: vi.fn(),
    supportText: "",
    setSupportText: vi.fn(),
    supportPhotos: [],
    setSupportPhotos: vi.fn(),
    supportBusy: false,
    submitSupportAppeal: vi.fn(async () => {}),
    gameVisible: true,
    activeGame: "roulette",
    gameTickets: 2,
    bottomNavItems: [],
    ...overrides,
  };
}

describe("WebApp PayTabNew & remaining 5 tabs interactive DOM tests", () => {
  it("PayTabNew: changes plan, duration, payment method (Stars/Ruble), promo code, and uploads receipt", () => {
    const ctrl = makeCtrl({ promoCodeInput: "SALE20" });
    const { container } = render(<PayTabNew ctrl={ctrl} />);

    // Select second tariff ("Безлимит")
    const unlimBtn = screen.getAllByText(/Безлимит/i)[0]!.closest("button");
    expect(unlimBtn).toBeTruthy();
    fireEvent.click(unlimBtn!);
    expect(ctrl.setPayPlanId).toHaveBeenCalledWith(2);

    // Switch duration to 3 months
    const dur3Btn = screen.getByText(/3 мес/i).closest("button");
    expect(dur3Btn).toBeTruthy();
    fireEvent.click(dur3Btn!);
    expect(ctrl.setPayDurationMonths).toHaveBeenCalledWith(3);

    // Enter promo code and click apply ("Применить")
    const promoInput = screen.getByPlaceholderText(/Промокод/i);
    expect(promoInput).toBeInTheDocument();
    fireEvent.change(promoInput, { target: { value: "NEWCODE" } });
    expect(ctrl.setPromoCodeInput).toHaveBeenCalledWith("NEWCODE");
    const applyPromoBtn = screen.getByRole("button", { name: /Применить/i });
    expect(applyPromoBtn).toBeEnabled();
    fireEvent.click(applyPromoBtn);
    expect(ctrl.applyPromoCode).toHaveBeenCalledTimes(1);

    // Switch to Ruble payment method (Stars is active by default when stars.enabled=true), then upload receipt
    const rubleTab = screen.getByText(/Картой|СБП|Рубл/i).closest("button");
    expect(rubleTab).toBeTruthy();
    fireEvent.click(rubleTab!);

    expect(container.querySelector('input[type="file"]')).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Банковский перевод" }));
    fireEvent.click(screen.getByRole("button", { name: /Я оплатил/ }));

    const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(fileInput).toBeTruthy();
    const pngFile = new File(["fake-png"], "receipt.png", { type: "image/png" });
    fireEvent.change(fileInput!, { target: { files: [pngFile] } });
    expect(ctrl.setPayPhoto).toHaveBeenCalledWith(pngFile);

    // Switch payment method back to Telegram Stars tab
    const starsBtn = screen.getByText(/Stars/i).closest("button");
    expect(starsBtn).toBeTruthy();
    fireEvent.click(starsBtn!);
    expect(container.textContent).toContain("⭐");
  });

  it("PayTab pricing and checkout helpers compute Stars pricing and validate payloads accurately", () => {
    const data = makeProfile();
    const stars = estimatePayTabStarsPricing({
      data,
      payProduct: "subscription",
      payIsTest: false,
      payDurationMonths: 6,
      selectedPlan: data.plans[0]!,
      selectedTopUpPlan: null,
      selectedComboOffer: null,
      payTargetSub: data.subscriptions[0]!,
      promoApplied: null,
      isBulkActive: false,
      selectedBulkCount: 1,
      periodFinalRub: 1620,
      priceBase: 1620,
    });
    // 150 stars * 6 = 900, 6-month 10% off = 810, global 10% off = 729
    expect(stars.starsBaseRaw).toBe(810);
    expect(stars.starsEstimate).toBe(729);

    const noPhoto = validateMySubCheckout({
      mode: "proof",
      data,
      payPhoto: null,
      salesDisabledForNew: false,
      payProduct: "subscription",
      payIsTest: false,
      payIsGift: false,
      payTargetId: 1,
      payTargetSub: data.subscriptions[0]!,
      selectedPlan: data.plans[0]!,
      selectedTopUpPlan: null,
      selectedComboOffer: null,
      testPlanAvailable: false,
      bulkPayMode: false,
      selectedBulkSubIds: [],
    });
    expect(noPhoto.ok).toBe(false);

    const built = buildMySubCheckoutBasePayload({
      initData: "auth",
      data,
      payProduct: "subscription",
      payPlanId: 2,
      payIsTest: false,
      payIsGift: false,
      payTargetId: 1,
      bulkPayMode: false,
      selectedBulkSubIds: [],
      selectedComboOffer: null,
      payComboOfferId: "",
      payDurationMonths: 3,
      promoCode: "PROMO10",
    });
    expect(built.payload.pay_kind).toBe("subscription");
    expect(built.payload.plan_id).toBe(2);
    expect(built.payload.duration_months).toBe(3);
    expect(built.payload.promo_code).toBe("PROMO10");
  });

  it("DevicesTabNew renders active devices and triggers buy-slot navigation", () => {
    const ctrl = makeCtrl({ tab: "devices" });
    render(<DevicesTabNew ctrl={ctrl} />);
    expect(screen.getByText(/iPhone 15/)).toBeInTheDocument();
    const buySlotBtn = screen.getAllByRole("button", { name: /Докупить|Добавить место|место|слот/i })[0];
    expect(buySlotBtn).toBeTruthy();
    fireEvent.click(buySlotBtn!);
    expect(ctrl.openDeviceSlotPay).toHaveBeenCalledWith(1);
  });

  it("FriendsTabNew renders referral link stats and triggers Telegram share", () => {
    const ctrl = makeCtrl({ tab: "friends" });
    render(<FriendsTabNew ctrl={ctrl} />);
    expect(screen.getByText(/Реферальная программа/i)).toBeInTheDocument();
    const shareBtn = screen.getByRole("button", { name: /Отправить|Пригласить|Поделиться/i });
    fireEvent.click(shareBtn);
    expect(ctrl.shareReferralInTelegram).toHaveBeenCalled();
  });

  it("GameTabNew renders RouletteGame when active and fallback when disabled", () => {
    // ResizeObserver mock for RouletteGame in jsdom
    if (typeof globalThis.ResizeObserver === "undefined") {
      globalThis.ResizeObserver = class {
        observe() {}
        unobserve() {}
        disconnect() {}
      } as unknown as typeof ResizeObserver;
    }
    const ctrl = makeCtrl({ tab: "game" });
    const { unmount } = render(<GameTabNew ctrl={ctrl} />);
    expect(screen.getByText(/Рулетка подарков/i)).toBeInTheDocument();
    unmount();

    const offCtrl = makeCtrl({ tab: "game", gameVisible: false, activeGame: "none" });
    render(<GameTabNew ctrl={offCtrl} />);
    expect(screen.getByText(/Игра/i)).toBeInTheDocument();
  });

  it("MoreTabNew navigates to friends tile on click", () => {
    const ctrl = makeCtrl({ tab: "more" });
    render(<MoreTabNew ctrl={ctrl} />);
    const friendsBtn = screen.getByText(/Друзья/i).closest("button");
    expect(friendsBtn).toBeTruthy();
    fireEvent.click(friendsBtn!);
    expect(ctrl.setTab).toHaveBeenCalledWith("friends");
  });

  it("SupportTabNew updates message text and calls submitSupportAppeal", () => {
    const ctrl = makeCtrl({ tab: "support", supportText: "Не подключается с мобильной сети" });
    render(<SupportTabNew ctrl={ctrl} />);
    const textarea = screen.getByPlaceholderText(/Что произошло/i);
    fireEvent.change(textarea, { target: { value: "Обновлённый текст" } });
    expect(ctrl.setSupportText).toHaveBeenCalledWith("Обновлённый текст");

    const submitBtn = screen.getByRole("button", { name: /Отправить/i });
    fireEvent.click(submitBtn);
    expect(ctrl.submitSupportAppeal).toHaveBeenCalled();
  });
});
