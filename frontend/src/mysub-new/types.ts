import type { Dispatch, ReactNode, SetStateAction } from "react";
import type { MySubProfileDto } from "../api";

/**
 * В нижнем меню: `home` | `subscription` | `devices` | `more`.
 * Остальные — внутренние экраны: друзья/игра/поддержка/профиль из вкладок и баннеров.
 */
export type MySubNavTabId =
  | "home"
  | "subscription"
  | "activities"
  | "devices"
  | "more"
  | "game"
  | "friends"
  | "profile"
  | "support";

export type MySubNavItem = {
  id: MySubNavTabId;
  label: string;
  icon: ReactNode;
  gameTickets?: number;
  gameEnabled?: boolean;
};

export type MySubTheme = "dark" | "light";
export type MySubTab = MySubNavTabId;
export type PayProduct = "subscription" | "topup" | "white_lists" | "device_slot" | "combo";

export type MySubWebAppController = {
  data: MySubProfileDto;
  err: string;
  msg: string;
  setMsg: (msg: string) => void;
  tab: MySubTab;
  setTab: (tab: MySubTab) => void;
  theme: MySubTheme;
  applyMySubTheme: (theme: MySubTheme) => void;
  initData: string;
  setData: Dispatch<SetStateAction<MySubProfileDto | null>>;
  /** Режим просмотра в админке: мутации отключены. */
  previewMode?: boolean;
  /** Активен ли экран пошагового обучения. */
  onboardingOpen?: boolean;

  homeSub: MySubProfileDto["subscriptions"][number] | null;
  homeSubId: number;
  setHomeSubId: (id: number) => void;
  pickedSubId: number;
  setPickedSubId: (id: number) => void;
  profileSub: MySubProfileDto["subscriptions"][number] | undefined;
  hasActiveSubscription: boolean;

  showInstruction: boolean;
  setShowInstruction: (v: boolean) => void;
  showWhitelistInstruction: boolean;
  setShowWhitelistInstruction: (v: boolean) => void;
  showPickModal: boolean;
  setShowPickModal: (v: boolean) => void;

  payProduct: PayProduct;
  switchPayProduct: (next: PayProduct) => void;
  payComboOfferId: string;
  setPayComboOfferId: (id: string) => void;
  selectedComboOffer: import("../api").ComboOfferPublicDto | null;
  selectComboOffer: (id: string) => void;
  payPlanId: number;
  setPayPlanId: (id: number) => void;
  payIsTest: boolean;
  setPayIsTest: (v: boolean) => void;
  /** Подарок другу: оплата как подписка, без привязки к своей. */
  payIsGift: boolean;
  setPayIsGift: (v: boolean) => void;
  readyGiftShare: import("../api").MySubGiftSubscriptionDto | null;
  setReadyGiftShare: (g: import("../api").MySubGiftSubscriptionDto | null) => void;
  payPhoto: File | null;
  setPayPhoto: (f: File | null) => void;
  busyPay: boolean;
  payTargetId: number;
  setPayTargetId: (id: number) => void;
  payTargetSub: MySubProfileDto["subscriptions"][number] | null;
  /** Массовое продление всех подписок (когда подписок >= 2). */
  bulkPayMode: boolean;
  setBulkPayMode: (v: boolean) => void;
  selectedBulkSubIds: number[];
  setSelectedBulkSubIds: Dispatch<SetStateAction<number[]>>;
  toggleBulkSubId: (id: number) => void;
  selectAllBulkSubs: () => void;
  payDurationMonths: 1 | 3 | 6 | 12;
  setPayDurationMonths: (m: 1 | 3 | 6 | 12) => void;
  confirmNewSubModalOpen: boolean;
  setConfirmNewSubModalOpen: (open: boolean) => void;
  selectedPlan: MySubProfileDto["plans"][number] | null;
  selectedTopUpPlan: MySubProfileDto["topup_plans"][number] | null;
  testPlanAvailable: boolean;
  salesDisabledForNew: boolean;
  submitPaymentProof: () => Promise<void>;
  submitStarsCheckout: () => Promise<void>;
  claimFreeTest: () => Promise<void>;

  promoCodeInput: string;
  setPromoCodeInput: (v: string) => void;
  promoApplied: {
    code: string;
    type: "percent" | "rub" | "gb" | "days";
    discount_percent: number;
    discount_rub: number;
    bonus_gb: number;
    bonus_days: number;
    final_price_rub: number;
    original_price_rub: number;
    apply_plan_ids?: number[];
    apply_duration_months?: Array<1 | 3 | 6 | 12>;
  } | null;
  promoFeedback: { type: "ok" | "err"; text: string } | null;
  setPromoFeedback?: (v: { type: "ok" | "err"; text: string } | null) => void;
  applyPromoCode: () => Promise<void>;
  activeDiscountPercent: number;
  autoDiscountPercent: number;
  discountedPriceForPlan: (priceRub: number) => number;

  copySubscription: (url: string) => Promise<boolean>;
  openPickForCopy: () => void;

  openDeviceSlotPay: (subId: number) => void;
  refreshProfile: () => Promise<void>;

  shareReferralInTelegram: () => void;

  supportText: string;
  setSupportText: (v: string) => void;
  supportPhotos: File[];
  setSupportPhotos: Dispatch<SetStateAction<File[]>>;
  supportBusy: boolean;
  submitSupportAppeal: () => Promise<void>;

  gameVisible: boolean;
  activeGame: "none" | "roulette";
  gameTickets: number;

  bottomNavItems: MySubNavItem[];
};
