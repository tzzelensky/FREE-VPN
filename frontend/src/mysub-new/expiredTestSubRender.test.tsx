import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import HomeTabNew from "./tabs/HomeTabNew";
import ProfileTabNew from "./tabs/ProfileTabNew";
import type { MySubProfileDto } from "../api";
import type { MySubWebAppController } from "./types";

type Sub = MySubProfileDto["subscriptions"][number];

function makeSub(overrides: Partial<Sub> & { subscription_active?: boolean } = {}): Sub {
  const { subscription_active = true, ...rest } = overrides;
  return {
    id: 1,
    name: "TestSub",
    subscription_url: "https://example.com/sub/1",
    enable: true,
    allowed: subscription_active,
    is_test_subscription: false,
    total_gb: 50,
    traffic_up: 0,
    traffic_down: 0,
    used_text: "0 Б",
    total_text: "50 ГБ",
    expiry_time: Date.now() + 86_400_000,
    stats: {
      subscription_active,
      access_ok: subscription_active,
      unlimited_time: false,
      unlimited_traffic: false,
      remaining_ms: subscription_active ? 86_400_000 : 0,
      remaining_days: subscription_active ? 1 : 0,
      remaining_gb: 50,
      time_progress: subscription_active ? 10 : 0,
      traffic_percent: 0,
      expiry_label: "01 января 2030",
    },
    ...rest,
  };
}

function makeController(subs: Sub[]): MySubWebAppController {
  const data = {
    tg_id: 123456,
    name: "Tester",
    avatar_url: null,
    stats_html: "",
    subscriptions: subs,
    payment_url: "",
    plans: [],
    topup_plans: [],
    referral_program: { enabled: false, bonus_days: 0, bonus_gb: 0 },
    invite_link: "",
    referral_rewards: [],
    home_banners: [],
  } as unknown as MySubProfileDto;

  return {
    data,
    err: "",
    msg: "",
    setMsg: () => {},
    tab: "home",
    setTab: () => {},
    theme: "dark",
    applyMySubTheme: () => {},
    initData: "",
    setData: () => {},
    homeSub: subs[0] ?? null,
    homeSubId: subs[0]?.id ?? 0,
    setHomeSubId: () => {},
    pickedSubId: subs[0]?.id ?? 0,
    setPickedSubId: () => {},
    profileSub: subs[0],
    hasActiveSubscription: subs.some((s) => s.allowed),
    showInstruction: false,
    setShowInstruction: () => {},
    showWhitelistInstruction: false,
    setShowWhitelistInstruction: () => {},
    showPickModal: false,
    setShowPickModal: () => {},
    payProduct: "subscription",
    switchPayProduct: () => {},
    payComboOfferId: "",
    setPayComboOfferId: () => {},
    selectedComboOffer: null,
    selectComboOffer: () => {},
    payPlanId: 0,
    setPayPlanId: () => {},
    payIsTest: false,
    setPayIsTest: () => {},
    payIsGift: false,
    setPayIsGift: () => {},
    readyGiftShare: null,
    setReadyGiftShare: () => {},
    payPhoto: null,
    setPayPhoto: () => {},
    busyPay: false,
    payTargetId: subs[0]?.id ?? 0,
    setPayTargetId: () => {},
    payTargetSub: subs[0] ?? null,
    bulkPayMode: false,
    setBulkPayMode: () => {},
    selectedBulkSubIds: [],
    setSelectedBulkSubIds: () => {},
    toggleBulkSubId: () => {},
    selectAllBulkSubs: () => {},
    payDurationMonths: 1,
    setPayDurationMonths: () => {},
    confirmNewSubModalOpen: false,
    setConfirmNewSubModalOpen: () => {},
    selectedPlan: null,
    selectedTopUpPlan: null,
    testPlanAvailable: false,
    salesDisabledForNew: false,
    submitPaymentProof: async () => {},
    submitStarsCheckout: async () => {},
    claimFreeTest: async () => {},
    promoCodeInput: "",
    setPromoCodeInput: () => {},
    promoApplied: null,
    promoFeedback: null,
    setPromoFeedback: () => {},
    applyPromoCode: async () => {},
    activeDiscountPercent: 0,
    autoDiscountPercent: 0,
    discountedPriceForPlan: (p: number) => p,
    copySubscription: async () => true,
    openPickForCopy: () => {},
    openDeviceSlotPay: () => {},
    refreshProfile: async () => {},
    shareReferralInTelegram: () => {},
    supportText: "",
    setSupportText: () => {},
    supportBusy: false,
    submitSupportAppeal: async () => {},
    copyText: async () => {},
    navItems: [],
  } as unknown as MySubWebAppController;
}

describe("HomeTabNew & ProfileTabNew expired test subscription rendering", () => {
  it("renders 'Нет подписки' and 'Подписок пока нет.' when only expired test subscription is present", () => {
    const expiredTest = makeSub({
      id: 101,
      name: "ExpiredTestSub",
      is_test_subscription: true,
      subscription_active: false,
    });
    const ctrl = makeController([expiredTest]);

    const homeHtml = renderToStaticMarkup(<HomeTabNew ctrl={ctrl} />);
    expect(homeHtml).toContain("Нет подписки");
    expect(homeHtml).toContain("Подписка не активна");
    expect(homeHtml).not.toContain("ExpiredTestSub");

    const profileHtml = renderToStaticMarkup(<ProfileTabNew ctrl={ctrl} />);
    expect(profileHtml).toContain("Подписок пока нет.");
    expect(profileHtml).not.toContain("ExpiredTestSub");
  });

  it("renders regular subscription normally when mixed with expired test subscription", () => {
    const expiredTest = makeSub({
      id: 101,
      name: "ExpiredTestSub",
      is_test_subscription: true,
      subscription_active: false,
    });
    const regular = makeSub({
      id: 202,
      name: "MyRegularSub",
      is_test_subscription: false,
      subscription_active: true,
    });
    const ctrl = makeController([expiredTest, regular]);

    const homeHtml = renderToStaticMarkup(<HomeTabNew ctrl={ctrl} />);
    expect(homeHtml).toContain("MyRegularSub");
    expect(homeHtml).not.toContain("Нет подписки");
    expect(homeHtml).not.toContain("ExpiredTestSub");

    const profileHtml = renderToStaticMarkup(<ProfileTabNew ctrl={ctrl} />);
    expect(profileHtml).toContain("MyRegularSub");
    expect(profileHtml).not.toContain("Подписок пока нет.");

    expect(homeHtml).toContain("mn-sub-dock__client-nudge");
    expect(homeHtml).toContain("mn-sub-dock__swipe-chevrons");
    expect(homeHtml).toContain("Инструкция по подключению");
    expect(homeHtml).not.toContain("mn-sub-dock__swipe-hint");
  });
});
