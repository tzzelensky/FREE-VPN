import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { MySubProfileDto } from "../api";
import { getVisibleSubscriptions } from "./subscriptionVisibility";
import type { MySubNavTabId, MySubTheme, MySubWebAppController, PayProduct } from "./types";

function NavIcon({ tab }: { tab: MySubNavTabId }) {
  if (tab === "home") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 10.5L12 4l8 6.5V20a1 1 0 0 1-1 1h-4.8v-5.5h-4.4V21H5a1 1 0 0 1-1-1z" />
      </svg>
    );
  }
  if (tab === "subscription") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="3" y="7.5" width="18" height="11.5" rx="2.4" ry="2.4" />
        <path d="M9 7.5V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.5" />
        <path d="M3 12h18" />
      </svg>
    );
  }
  if (tab === "activities") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3.5 14.2 8l4.8.7-3.5 3.4.8 4.8L12 14.6 7.7 16.9l.8-4.8L5 8.7 9.8 8z" />
        <path d="M5 19.5h14" />
      </svg>
    );
  }
  if (tab === "devices") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="2.5" y="5" width="14" height="10" rx="2" ry="2" />
        <path d="M6 19h7" />
        <rect x="17.5" y="10" width="4.5" height="9" rx="1.4" ry="1.4" />
      </svg>
    );
  }
  if (tab === "more") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="4" y="4" width="6.4" height="6.4" rx="1.8" ry="1.8" />
        <rect x="13.6" y="4" width="6.4" height="6.4" rx="1.8" ry="1.8" />
        <rect x="4" y="13.6" width="6.4" height="6.4" rx="1.8" ry="1.8" />
        <rect x="13.6" y="13.6" width="6.4" height="6.4" rx="1.8" ry="1.8" />
      </svg>
    );
  }
  if (tab === "friends") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="8" cy="8" r="3.2" />
        <circle cx="16.5" cy="9" r="2.7" />
        <path d="M3.7 19.3c0-2.8 2.4-4.9 5.3-4.9s5.3 2.1 5.3 4.9" />
        <path d="M13.2 19.3c.2-2.1 1.9-3.7 4.1-3.7 2.3 0 4.2 1.7 4.2 3.7" />
      </svg>
    );
  }
  if (tab === "game") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="4" y="8" width="16" height="9" rx="2" />
        <path d="M8 12h2.5v2H8zM13.5 12H16v2h-2.5z" fill="currentColor" stroke="none" />
        <path d="M4 14h16" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="8" r="3.4" />
      <path d="M5 20c0-3.2 2.8-5.6 7-5.6s7 2.4 7 5.6" />
    </svg>
  );
}

type Args = {
  profile: MySubProfileDto;
  theme: MySubTheme;
  onRefresh: () => Promise<void>;
  onThemeChange?: (theme: MySubTheme) => void;
};

/** Контроллер WebApp для админ-превью: UI полный, мутации — no-op. */
export function useWebAppPreviewController({
  profile,
  theme,
  onRefresh,
  onThemeChange,
}: Args): MySubWebAppController {
  const visibleProfile = useMemo(
    () => ({
      ...profile,
      subscriptions: getVisibleSubscriptions(profile.subscriptions),
    }),
    [profile],
  );
  const [data, setData] = useState<MySubProfileDto>(visibleProfile);
  const [tab, setTab] = useState<MySubNavTabId>("home");
  const [msg, setMsg] = useState("");
  const [pickedSubId, setPickedSubId] = useState(() => visibleProfile.subscriptions[0]?.id ?? 0);
  const [homeSubId, setHomeSubId] = useState(() => visibleProfile.subscriptions[0]?.id ?? 0);
  const [showInstruction, setShowInstruction] = useState(false);
  const [showWhitelistInstruction, setShowWhitelistInstruction] = useState(false);
  const [showPickModal, setShowPickModal] = useState(false);
  const [payProduct, setPayProduct] = useState<PayProduct>("subscription");
  const [payComboOfferId, setPayComboOfferId] = useState("");
  const [payPlanId, setPayPlanId] = useState(1);
  const [payIsTest, setPayIsTest] = useState(false);
  const [payIsGift, setPayIsGift] = useState(false);
  const [readyGiftShare, setReadyGiftShare] = useState<import("../api").MySubGiftSubscriptionDto | null>(null);
  const [payPhoto, setPayPhoto] = useState<File | null>(null);
  const [payTargetId, setPayTargetId] = useState(0);
  const [payDurationMonths, setPayDurationMonths] = useState<1 | 3 | 6 | 12>(1);
  const [confirmNewSubModalOpen, setConfirmNewSubModalOpen] = useState(false);
  const [promoCodeInput, setPromoCodeInput] = useState("");
  const [promoApplied, setPromoApplied] = useState<MySubWebAppController["promoApplied"]>(null);
  const [promoFeedback, setPromoFeedback] = useState<MySubWebAppController["promoFeedback"]>(null);
  const [supportText, setSupportText] = useState("");
  const [supportPhotos, setSupportPhotos] = useState<File[]>([]);
  const [bulkPayMode, setBulkPayMode] = useState(false);
  const [selectedBulkSubIds, setSelectedBulkSubIds] = useState<number[]>(() =>
    visibleProfile.subscriptions.map((s) => s.id),
  );
  const toggleBulkSubId = useCallback((id: number) => {
    setSelectedBulkSubIds((prev) =>
      prev.includes(id) ? (prev.length > 1 ? prev.filter((x) => x !== id) : prev) : [...prev, id],
    );
  }, []);
  const selectAllBulkSubs = useCallback(() => {
    setSelectedBulkSubIds(visibleProfile.subscriptions.map((s) => s.id));
  }, [visibleProfile.subscriptions]);

  useEffect(() => {
    setData(visibleProfile);
    const first = visibleProfile.subscriptions[0]?.id ?? 0;
    setPickedSubId((prev) => (prev > 0 && visibleProfile.subscriptions.some((s) => s.id === prev) ? prev : first));
    setHomeSubId((prev) => (prev > 0 && visibleProfile.subscriptions.some((s) => s.id === prev) ? prev : first));
    setPayTargetId((prev) => (prev > 0 && visibleProfile.subscriptions.some((s) => s.id === prev) ? prev : first));
    setSelectedBulkSubIds(visibleProfile.subscriptions.map((s) => s.id));
    setTab("home");
    setMsg("");
    setShowInstruction(false);
    setShowWhitelistInstruction(false);
    setShowPickModal(false);
  }, [visibleProfile]);

  const previewBlock = useCallback(() => {
    setMsg("Превью — действия отключены");
  }, []);

  const homeSub = useMemo(() => {
    const targetId = homeSubId > 0 ? homeSubId : pickedSubId;
    return data.subscriptions.find((s) => s.id === targetId) ?? null;
  }, [data.subscriptions, homeSubId, pickedSubId]);

  const profileSub = useMemo(() => {
    if (!data.subscriptions.length) return undefined;
    const id = pickedSubId > 0 ? pickedSubId : data.subscriptions[0]!.id;
    return data.subscriptions.find((s) => s.id === id) ?? data.subscriptions[0];
  }, [data.subscriptions, pickedSubId]);

  const hasActiveSubscription = useMemo(
    () => data.subscriptions.some((s) => s.allowed),
    [data.subscriptions],
  );

  const payTargetSub = useMemo(() => {
    if (payTargetId <= 0) return null;
    return data.subscriptions.find((s) => s.id === payTargetId) ?? null;
  }, [data.subscriptions, payTargetId]);

  const selectedPlan = useMemo(() => data.plans.find((p) => p.id === payPlanId) ?? null, [data.plans, payPlanId]);
  const selectedTopUpPlan = useMemo(
    () => data.topup_plans?.find((p) => p.id === payPlanId) ?? null,
    [data.topup_plans, payPlanId],
  );
  const selectedComboOffer = useMemo(() => {
    if (!data.combo_offers?.length || !payComboOfferId) return null;
    return data.combo_offers.find((o) => o.id === payComboOfferId) ?? null;
  }, [data.combo_offers, payComboOfferId]);

  const referralDiscountPercent =
    payProduct === "subscription" ? data.referral_purchase_discount?.discount_percent ?? 0 : 0;
  const autoDiscountPercent =
    !payIsTest && !promoApplied
      ? data.roulette_purchase_discount?.discount_percent ?? referralDiscountPercent
      : 0;
  const activeDiscountPercent = promoApplied?.type === "percent" ? promoApplied.discount_percent : autoDiscountPercent;

  const discountedPriceForPlan = useCallback(
    (priceRub: number) => {
      if (promoApplied?.type === "rub") return Math.max(0, priceRub - promoApplied.discount_rub);
      if (activeDiscountPercent > 0) return Math.max(0, Math.round(priceRub * (1 - activeDiscountPercent / 100)));
      return priceRub;
    },
    [activeDiscountPercent, promoApplied],
  );

  const switchPayProduct = useCallback(
    (next: PayProduct) => {
      if (next !== "combo") setPayComboOfferId("");
      setPayIsTest(false);
      if (next !== "subscription") setPayIsGift(false);
      setPromoApplied(null);
      setPromoFeedback(null);
      setPromoCodeInput("");
      setPayPlanId(1);
      setPayProduct(next);
      if ((next === "topup" || next === "white_lists" || next === "device_slot") && data.subscriptions.length) {
        setPayTargetId(data.subscriptions[0]!.id);
      }
    },
    [data.subscriptions],
  );

  const selectComboOffer = useCallback(
    (id: string) => {
      if (payProduct === "combo" && payComboOfferId === id) {
        switchPayProduct("subscription");
        return;
      }
      setPayIsTest(false);
      setPromoApplied(null);
      setPromoFeedback(null);
      setPromoCodeInput("");
      setPayComboOfferId(id);
      setPayProduct("combo");
    },
    [payComboOfferId, payProduct, switchPayProduct],
  );

  const gameVisible = Boolean(data.game_tab_visible ?? data.roulette?.enabled);
  const activeGame = data.active_game ?? (data.roulette?.enabled ? "roulette" : "none");
  const gameTickets = data.roulette?.tickets ?? 0;

  useEffect(() => {
    if (!gameVisible && tab === "game") setTab("more");
    if (tab === "activities") setTab("home");
  }, [gameVisible, tab, setTab]);

  const bottomNavItems = useMemo(() => {
    const rows: Array<{ id: MySubNavTabId; label: string; gameTickets?: number; gameEnabled?: boolean }> = [
      { id: "home", label: "Главная" },
      { id: "subscription", label: "Магазин" },
    ];
    if (data.subscriptions.some((s) => s.devices?.enabled)) {
      rows.push({ id: "devices", label: "Устройства" });
    }
    rows.push({ id: "more", label: "Другое" });
    return rows.map((row) => ({
      ...row,
      icon: <NavIcon tab={row.id} /> as ReactNode,
    }));
  }, [data.subscriptions]);

  const applyMySubTheme = useCallback(
    (next: MySubTheme) => {
      onThemeChange?.(next);
    },
    [onThemeChange],
  );

  const refreshProfile = useCallback(async () => {
    await onRefresh();
  }, [onRefresh]);

  return {
    data,
    err: "",
    msg,
    setMsg,
    tab,
    setTab,
    theme,
    applyMySubTheme,
    initData: "",
    setData: setData as MySubWebAppController["setData"],
    previewMode: true,
    homeSub,
    homeSubId,
    setHomeSubId,
    pickedSubId,
    setPickedSubId,
    profileSub,
    hasActiveSubscription,
    showInstruction,
    setShowInstruction,
    showWhitelistInstruction,
    setShowWhitelistInstruction,
    showPickModal,
    setShowPickModal,
    payProduct,
    switchPayProduct,
    payComboOfferId,
    setPayComboOfferId,
    selectedComboOffer,
    selectComboOffer,
    payPlanId,
    setPayPlanId,
    payIsTest,
    setPayIsTest,
    payIsGift,
    setPayIsGift,
    readyGiftShare,
    setReadyGiftShare,
    payPhoto,
    setPayPhoto,
    busyPay: false,
    payTargetId,
    setPayTargetId,
    payTargetSub,
    bulkPayMode,
    setBulkPayMode,
    selectedBulkSubIds,
    setSelectedBulkSubIds,
    toggleBulkSubId,
    selectAllBulkSubs,
    payDurationMonths,
    setPayDurationMonths,
    confirmNewSubModalOpen,
    setConfirmNewSubModalOpen,
    selectedPlan,
    selectedTopUpPlan,
    testPlanAvailable: data.test_plan?.available === true,
    salesDisabledForNew: data.sales_disabled_for_new === true,
    submitPaymentProof: async () => previewBlock(),
    submitStarsCheckout: async () => previewBlock(),
    claimFreeTest: async () => previewBlock(),
    promoCodeInput,
    setPromoCodeInput,
    promoApplied,
    promoFeedback,
    setPromoFeedback,
    applyPromoCode: async () => previewBlock(),
    activeDiscountPercent,
    autoDiscountPercent,
    discountedPriceForPlan,
    copySubscription: async (url: string) => {
      try {
        await navigator.clipboard.writeText(url);
        setMsg("Ссылка скопирована");
        return true;
      } catch {
        setMsg("Не удалось скопировать");
        return false;
      }
    },
    openPickForCopy: () => setShowPickModal(true),
    openDeviceSlotPay: (subId: number) => {
      setPayTargetId(subId);
      setPayProduct("device_slot");
      setTab("subscription");
    },
    refreshProfile,
    shareReferralInTelegram: () => previewBlock(),
    supportText,
    setSupportText,
    supportPhotos,
    setSupportPhotos,
    supportBusy: false,
    submitSupportAppeal: async () => previewBlock(),
    gameVisible,
    activeGame,
    gameTickets,
    bottomNavItems,
  };
}
