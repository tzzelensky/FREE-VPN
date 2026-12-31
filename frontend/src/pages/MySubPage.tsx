import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "../mysub-new/mysubNew.css";
import MySubLoadingScreen from "../mysub-new/components/MySubLoadingScreen";
import { cacheWebAppAccent, cachedWebAppAccent, fetchPublicWebAppTheme } from "../webAppAccents";
import {
  NEW_YEAR_PREF_EVENT,
  cacheWebAppNewYearTheme,
  cachedWebAppNewYearTheme,
  resolveNewYearThemeActive,
} from "../webAppNewYear";
import { prefetchDailyGiftImages } from "../mysub-new/dailyGiftPrefetch";
import MySubWebAppNew from "../mysub-new/MySubWebAppNew";
import { getVisibleSubscriptions } from "../mysub-new/subscriptionVisibility";
import type { MySubNavTabId, MySubWebAppController } from "../mysub-new/types";
import {
  claimMySubFreeTest,
  loadMySubPaymentStatus,
  loadMySubWebAppProfile,
  previewMySubPromoCode,
  mySubStarsCheckout,
  sendMySubPaymentProof,
  sendMySubSupportAppeal,
  type MySubProfileDto,
} from "../api";
import { getTelegramWebApp, loadTelegramWebAppScript, startTelegramWebAppMaximize } from "../lib/telegramWebApp";
import { openExternalUrl } from "../lib/openExternalUrl";
import { calculatePeriodPricing } from "../lib/periodPricing";
import {
  MYSUB_THEME_KEY,
  MySubNavIcon,
  compressImage,
  detectInitialMySubTab,
  formatPromoApplyError,
  formatPromoDurationNotAllowed,
  openTelegramReferralShare,
  readMySubTheme,
  resolveLocalDevInitData,
  type MySubTheme,
} from "../mysub-new/mySubPageHelpers";
import { cacheWebAppLanguage, cachedWebAppLanguage, webappT } from "../i18n/webappI18n";
import { normalizeAppLanguage } from "../i18n/types";
import {
  buildMySubCheckoutBasePayload,
  readPayDraft,
  validateMySubCheckout,
  writePayDraft,
} from "../mysub-new/lib/mySubCheckoutHelpers";

type Tab = MySubNavTabId;

export default function MySubPage() {
  const initialDraft = useMemo(() => readPayDraft(), []);
  const [data, setData] = useState<MySubProfileDto | null>(null);
  const [bootReady, setBootReady] = useState(false);
  const [publicNewYearTheme, setPublicNewYearTheme] = useState<boolean>(() => cachedWebAppNewYearTheme());
  const [newYearPrefTick, setNewYearPrefTick] = useState(0);
  const [tab, setTab] = useState<Tab>(() => detectInitialMySubTab());
  const [pickedSubId, setPickedSubId] = useState<number>(0);
  const [msg, setMsgRaw] = useState<string>("");
  const [err, setErrRaw] = useState<string>("");
  const webAppLang = data?.settings?.language
    ? normalizeAppLanguage(data.settings.language)
    : cachedWebAppLanguage();
  const newYearTheme = useMemo(
    () => resolveNewYearThemeActive(data ? Boolean(data.webapp_new_year_theme) : publicNewYearTheme),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data?.webapp_new_year_theme, publicNewYearTheme, newYearPrefTick],
  );
  const t = useCallback(
    (ruText: string, params?: Record<string, string | number>) => webappT(ruText, params, webAppLang),
    [webAppLang],
  );
  const setMsg = useCallback((v: string) => setMsgRaw(v ? webappT(v, undefined, webAppLang) : ""), [webAppLang]);
  const setErr = useCallback((v: string) => setErrRaw(v ? webappT(v, undefined, webAppLang) : ""), [webAppLang]);
  const [initData, setInitData] = useState("");
  const [showInstruction, setShowInstruction] = useState(false);
  const [showWhitelistInstruction, setShowWhitelistInstruction] = useState(false);
  const [showPickModal, setShowPickModal] = useState(false);
  const [payProduct, setPayProduct] = useState<"subscription" | "topup" | "white_lists" | "device_slot" | "combo">(
    () => initialDraft.payProduct ?? "subscription",
  );
  const [payComboOfferId, setPayComboOfferId] = useState("");
  const [payPlanId, setPayPlanId] = useState<number>(() => {
    const n = Number(initialDraft.payPlanId);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1;
  });
  const [payIsTest, setPayIsTest] = useState(() => initialDraft.payIsTest === true);
  const [payIsGift, setPayIsGift] = useState(() => initialDraft.payIsGift === true);
  const [readyGiftShare, setReadyGiftShare] = useState<import("../api").MySubGiftSubscriptionDto | null>(null);
  const [payPhoto, setPayPhoto] = useState<File | null>(null);
  const [busyPay, setBusyPay] = useState(false);
  const [payTargetId, setPayTargetId] = useState<number>(0); // 0 = "Новая подписка"
  const [bulkPayMode, setBulkPayMode] = useState(false);
  const [selectedBulkSubIds, setSelectedBulkSubIds] = useState<number[]>([]);
  const [payDurationMonths, setPayDurationMonths] = useState<1 | 3 | 6 | 12>(() => {
    const m = Number(initialDraft.payDurationMonths);
    return m === 3 || m === 6 || m === 12 ? m : 1;
  });
  const [confirmNewSubModalOpen, setConfirmNewSubModalOpen] = useState(false);
  const [pollingTarget, setPollingTarget] = useState<{ sessionId: string | null; nonce: number } | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const startPaymentPolling = useCallback((sessionId?: string | null) => {
    setPollingTarget({ sessionId: sessionId?.trim() || null, nonce: Date.now() });
  }, []);

  const toggleBulkSubId = useCallback((id: number) => {
    setSelectedBulkSubIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }, []);

  const selectAllBulkSubs = useCallback(() => {
    if (!data?.subscriptions) return;
    setSelectedBulkSubIds((prev) =>
      prev.length === data.subscriptions.length ? [] : data.subscriptions.map((s) => s.id),
    );
  }, [data?.subscriptions]);

  const handleTabChange = useCallback((nextTab: Tab) => {
    if (payProduct === "device_slot") {
      setPayProduct("subscription");
    }
    setTab(nextTab);
  }, [payProduct]);
  const [homeSubId, setHomeSubId] = useState<number>(0);
  const [promoCodeInput, setPromoCodeInput] = useState(() => String(initialDraft.promoCodeInput ?? ""));
  const [promoApplied, setPromoApplied] = useState<{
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
  } | null>(null);
  const [promoFeedback, setPromoFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [theme, setTheme] = useState<MySubTheme>(() => readMySubTheme());
  const [supportText, setSupportText] = useState("");
  const [supportPhotos, setSupportPhotos] = useState<File[]>([]);
  const [supportBusy, setSupportBusy] = useState(false);

  function applyMySubTheme(next: MySubTheme) {
    setTheme(next);
    try {
      localStorage.setItem(MYSUB_THEME_KEY, next);
    } catch {
      /* ignore */
    }
  }

  useEffect(() => {
    const root = document.documentElement;
    const tg = (
      window as unknown as {
        Telegram?: {
          WebApp?: {
            setHeaderColor?: (c: string) => void;
            setBackgroundColor?: (c: string) => void;
          };
        };
      }
    ).Telegram?.WebApp;
    const tgBg = newYearTheme
      ? theme === "light"
        ? "#eef5ff"
        : "#080d1a"
      : theme === "light"
        ? "#ffffff"
        : "#0b1220";
    if (theme === "light") {
      root.classList.add("mysub-app-light");
      try {
        tg?.setHeaderColor?.(tgBg);
        tg?.setBackgroundColor?.(tgBg);
      } catch {
        /* ignore */
      }
    } else {
      root.classList.remove("mysub-app-light");
      try {
        tg?.setHeaderColor?.(tgBg);
        tg?.setBackgroundColor?.(tgBg);
      } catch {
        /* ignore */
      }
    }
    return () => {
      root.classList.remove("mysub-app-light");
    };
  }, [theme, newYearTheme]);

  function getInitData(): string {
    const tgWebApp = getTelegramWebApp();
    const direct = String(tgWebApp?.initData ?? "").trim();
    if (direct) return direct;
    const fromHash = new URLSearchParams(String(window.location.hash ?? "").replace(/^#/, "")).get("tgWebAppData");
    if (fromHash) return fromHash;
    const fromQuery = new URLSearchParams(window.location.search).get("tgWebAppData");
    if (fromQuery) return fromQuery;
    return resolveLocalDevInitData();
  }

  useEffect(() => {
    writePayDraft({
      payProduct,
      payPlanId,
      payDurationMonths,
      promoCodeInput,
      payIsTest,
      payIsGift,
    });
  }, [payProduct, payPlanId, payDurationMonths, promoCodeInput, payIsTest, payIsGift]);

  useEffect(() => {
    if (!pollingTarget) return;
    let cancelled = false;
    let attempts = 0;
    const MAX_ATTEMPTS = 30;
    const tick = async () => {
      if (cancelled) return;
      attempts += 1;
      const auth = getInitData() || initData;
      if (!auth || attempts > MAX_ATTEMPTS) {
        setPollingTarget(null);
        return;
      }
      try {
        const st = await loadMySubPaymentStatus(auth, pollingTarget.sessionId);
        if (cancelled) return;
        if (pollingTarget.sessionId && st.session_id && st.session_id !== pollingTarget.sessionId) {
          /* ignore unrelated session */
        } else if (st.status === "confirmed") {
          setPollingTarget(null);
          setMsg("Оплата подтверждена! Профиль обновлён.");
          void loadMySubWebAppProfile(auth).then(applyProfile).catch(() => undefined);
          return;
        } else if (st.status === "rejected") {
          setPollingTarget(null);
          setMsg("Чек отклонён. Проверьте данные и отправьте новый чек.");
          return;
        } else if (st.status === "cancelled") {
          setPollingTarget(null);
          return;
        }
      } catch {
        /* ignore transient polling errors */
      }
      if (!cancelled) {
        pollTimerRef.current = window.setTimeout(() => void tick(), 6000);
      }
    };
    pollTimerRef.current = window.setTimeout(() => void tick(), 6000);
    return () => {
      cancelled = true;
      if (pollTimerRef.current != null) {
        window.clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [pollingTarget, initData]);

  useEffect(() => {
    if (!data) return;
    return startTelegramWebAppMaximize({
      desktopFullscreen: data.webapp_desktop_fullscreen === true,
    });
  }, [data?.webapp_desktop_fullscreen]);

  useEffect(() => {
    const onPref = () => setNewYearPrefTick((n) => n + 1);
    window.addEventListener(NEW_YEAR_PREF_EVENT, onPref);
    return () => window.removeEventListener(NEW_YEAR_PREF_EVENT, onPref);
  }, []);

  useEffect(() => {
    void fetchPublicWebAppTheme().then((res) => {
      setPublicNewYearTheme(res.newYearTheme);
    });
    // SDK грузим параллельно с profile — initData чаще уже в hash/query.
    void loadTelegramWebAppScript().then((wa) => {
      try {
        wa?.ready?.();
      } catch {
        /* ignore */
      }
    });
    void (async () => {
      setErr("");
      let bootInitData = getInitData();
      if (!bootInitData) {
        await loadTelegramWebAppScript();
        bootInitData = getInitData();
      }
      setInitData(bootInitData);
      if (!bootInitData) {
        setErr("Требуется авторизация через тг.");
        return;
      }
      try {
        getTelegramWebApp()?.ready?.();
      } catch {
        /* ignore */
      }
      try {
        const rawProfile = await loadMySubWebAppProfile(bootInitData);
        const profile: MySubProfileDto = {
          ...rawProfile,
          subscriptions: getVisibleSubscriptions(rawProfile.subscriptions),
          support_appeals: rawProfile.support_appeals ?? { enabled: false },
        };
        if (profile.webapp_accent) {
          cacheWebAppAccent(profile.webapp_accent);
        }
        if (typeof profile.webapp_new_year_theme === "boolean") {
          cacheWebAppNewYearTheme(profile.webapp_new_year_theme);
          setPublicNewYearTheme(profile.webapp_new_year_theme);
        }
        if (profile.settings?.language) {
          cacheWebAppLanguage(normalizeAppLanguage(profile.settings.language));
        }
        const firstSubId = profile.subscriptions[0]?.id;
        prefetchDailyGiftImages(profile, firstSubId);
        setData(profile);
        if (profile.subscriptions.length > 0) {
          const firstSub = profile.subscriptions[0]!.id;
          setPickedSubId(firstSub);
          setHomeSubId(firstSub);
          setPayTargetId(firstSub);
          setSelectedBulkSubIds(profile.subscriptions.map((s) => s.id));
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.includes("tg_webapp_auth_required")) setErr("Требуется авторизация через тг.");
        else setErr(msg);
      }
    })();
  }, []);
  useEffect(() => {
    if (payTargetId > 0) setPickedSubId(payTargetId);
  }, [payTargetId]);
  useEffect(() => {
    setMsg("");
  }, [tab]);

  useEffect(() => {
    if (tab !== "profile") return;
    const id = getInitData() || initData;
    if (!id) return;
    void loadMySubWebAppProfile(id)
      .then((profile) => {
        setData((prev) =>
          prev
            ? {
                ...prev,
                support_appeals: profile.support_appeals ?? { enabled: false },
              }
            : {
                ...profile,
                support_appeals: profile.support_appeals ?? { enabled: false },
              },
        );
      })
      .catch(() => {});
  }, [tab, initData]);

  useEffect(() => {
    if (!data) return;
    const gameVisible = Boolean(data.game_tab_visible ?? data.roulette?.enabled);
    if (!gameVisible && tab === "game") setTab("more");
    if (tab === "devices" && !data.subscriptions.some((s) => s.devices?.enabled)) setTab("home");
    if (tab === "activities") setTab("home");
  }, [data, tab]);

  const homeSub = useMemo(() => {
    if (!data) return null;
    const targetId = homeSubId > 0 ? homeSubId : pickedSubId;
    return data.subscriptions.find((s) => s.id === targetId) ?? null;
  }, [data, homeSubId, pickedSubId]);
  /** Актуальный initData: state после boot + свежий read (после поздней загрузки TG SDK). */
  const effectiveInitData = () => getInitData() || initData;
  const hasActiveSubscription = useMemo(() => {
    return (data?.subscriptions ?? []).some((s) => s.allowed);
  }, [data]);
  const payTargetSub = useMemo(() => {
    if (!data || payTargetId <= 0) return null;
    return data.subscriptions.find((s) => s.id === payTargetId) ?? null;
  }, [data, payTargetId]);
  const selectedPlan = useMemo(() => {
    if (!data) return null;
    return data.plans.find((p) => p.id === payPlanId) ?? null;
  }, [data, payPlanId]);
  const selectedTopUpPlan = useMemo(() => {
    if (!data?.topup_plans?.length) return null;
    return data.topup_plans.find((p) => p.id === payPlanId) ?? null;
  }, [data, payPlanId]);
  const testPlanAvailable = data?.test_plan?.available === true;
  const salesDisabledForNew = data?.sales_disabled_for_new === true;

  function applyProfile(rawProfile: MySubProfileDto) {
    const profile: MySubProfileDto = {
      ...rawProfile,
      subscriptions: getVisibleSubscriptions(rawProfile.subscriptions),
      support_appeals: rawProfile.support_appeals ?? { enabled: false },
    };
    const first = profile.subscriptions[0]?.id ?? 0;
    const has = (id: number) => id > 0 && profile.subscriptions.some((s) => s.id === id);
    setData(profile);
    setHomeSubId((prev) => (has(prev) ? prev : first));
    setPickedSubId((prev) => (has(prev) ? prev : first));
    setPayTargetId((prev) => (has(prev) ? prev : first));
    setSelectedBulkSubIds((prev) => {
      const valid = new Set(profile.subscriptions.map((s) => s.id));
      const filtered = prev.filter((id) => valid.has(id));
      return filtered.length > 0 ? filtered : profile.subscriptions.map((s) => s.id);
    });
  }

  async function claimFreeTest() {
    if (busyPay) return;
    const auth = effectiveInitData();
    if (!auth) {
      setMsg("Откройте приложение из Telegram.");
      return;
    }
    if (!data?.test_plan?.available || data.test_plan.is_free !== true) {
      setMsg("Бесплатная тестовая подписка недоступна.");
      return;
    }
    setBusyPay(true);
    setMsg("");
    try {
      const r = await claimMySubFreeTest({ init_data: auth });
      if (r.profile) {
        applyProfile(r.profile);
      } else await refreshProfile();
      setPayIsTest(false);
      setTab("home");
      setMsg("Тестовая подписка активирована. Ссылка отправлена в чат Telegram.");
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (m.includes("not_eligible") || m.includes("test_not_available")) {
        setMsg("Тестовая подписка недоступна.");
      } else if (m.includes("not_free")) {
        setMsg("Тестовая подписка сейчас платная — оформите через оплату.");
      } else {
        setMsg(m.slice(0, 200));
      }
    } finally {
      setBusyPay(false);
    }
  }

  const selectedComboOffer = useMemo(() => {
    if (!data?.combo_offers?.length || !payComboOfferId) return null;
    return data.combo_offers.find((o) => o.id === payComboOfferId) ?? null;
  }, [data, payComboOfferId]);

  function selectComboOffer(id: string) {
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
    const offer = data?.combo_offers?.find((o) => o.id === id);
    const eligibleIds = offer?.eligible_subscription_ids ?? [];
    if (offer?.preferred_subscription_id) {
      setPayTargetId(offer.preferred_subscription_id);
    } else if (eligibleIds.length > 0) {
      if (payTargetId > 0 && eligibleIds.includes(payTargetId)) {
        // leave current
      } else {
        setPayTargetId(eligibleIds[0]!);
      }
    }
  }

  function switchPayProduct(next: "subscription" | "topup" | "white_lists" | "device_slot" | "combo") {
    if (next !== "combo") setPayComboOfferId("");
    setPayIsTest(false);
    const leavingGift = payIsGift && next !== "subscription";
    if (next !== "subscription") setPayIsGift(false);
    setPromoApplied(null);
    setPromoFeedback(null);
    setPromoCodeInput("");
    setPayPlanId(1);
    if ((next === "topup" || next === "white_lists" || next === "device_slot") && data?.subscriptions.length) {
      if (next === "white_lists") {
        const eligible = data.subscriptions.filter((s) => s.whitelist?.can_buy);
        const pick =
          payTargetId > 0 && eligible.some((s) => s.id === payTargetId)
            ? payTargetId
            : eligible[0]?.id ?? data.subscriptions[0]!.id;
        setPayTargetId(pick);
      } else if (next === "topup") {
        const limited = data.subscriptions.find((s) => s.total_gb > 0 && !s.stats.unlimited_traffic);
        setPayTargetId(limited?.id ?? data.subscriptions[0]!.id);
      } else if (next === "device_slot") {
        setPayTargetId(homeSubId > 0 ? homeSubId : data.subscriptions[0]!.id);
      } else setPayTargetId((prev) => (prev <= 0 ? data.subscriptions[0]!.id : prev));
    } else if (next === "subscription" && data?.subscriptions.length) {
      // После режима «Подарок» не оставляем payTargetId=0 («новая подписка»).
      setPayTargetId((prev) => {
        if (leavingGift || payIsGift) {
          if (homeSubId > 0 && data.subscriptions.some((s) => s.id === homeSubId)) return homeSubId;
          if (prev > 0 && data.subscriptions.some((s) => s.id === prev)) return prev;
          return data.subscriptions[0]!.id;
        }
        return prev === 0
          ? 0
          : prev > 0 && data.subscriptions.some((s) => s.id === prev)
            ? prev
            : homeSubId > 0
              ? homeSubId
              : data.subscriptions[0]!.id;
      });
    }
    setPayProduct(next);
  }

  function openDeviceSlotPay(subId: number) {
    const sub = data?.subscriptions.find((s) => s.id === subId);
    if (!sub?.devices?.enabled) return;
    setPayTargetId(subId);
    setPayIsTest(false);
    setPromoApplied(null);
    setPromoFeedback(null);
    setPromoCodeInput("");
    setPayPlanId(1);
    setPayProduct("device_slot");
    setTab("subscription");
  }

  useEffect(() => {
    // Если пользователь меняет введенный промокод после применения — снимаем скидку,
    // чтобы цена не расходилась с тем, что отправится в платеж.
    const normalizedInput = promoCodeInput.replace(/\s+/g, "").trim().toLocaleUpperCase("ru-RU");
    if (!promoApplied) return;
    if (!normalizedInput) {
      setPromoApplied(null);
      setPromoFeedback(null);
      return;
    }
    if (normalizedInput !== promoApplied.code) {
      setPromoApplied(null);
      setPromoFeedback(null);
    }
  }, [promoCodeInput, promoApplied]);

  useEffect(() => {
    if (!promoApplied?.apply_plan_ids?.length) return;
    if (payProduct !== "subscription" || payIsTest) {
      setPromoApplied(null);
      setPromoFeedback({ type: "err", text: "Промокод действует только для выбранных тарифов подписки." });
      return;
    }
    if (!promoApplied.apply_plan_ids.includes(payPlanId)) {
      setPromoApplied(null);
      setPromoFeedback({ type: "err", text: "Промокод нельзя применить к выбранному тарифу." });
    }
  }, [payPlanId, payProduct, payIsTest, promoApplied]);

  useEffect(() => {
    if (!promoApplied?.apply_duration_months?.length) return;
    if (payProduct !== "subscription" || payIsTest) {
      setPromoApplied(null);
      setPromoFeedback({ type: "err", text: formatPromoDurationNotAllowed(promoApplied.apply_duration_months) });
      return;
    }
    if (!promoApplied.apply_duration_months.includes(payDurationMonths as 1 | 3 | 6 | 12)) {
      setPromoApplied(null);
      setPromoFeedback({ type: "err", text: formatPromoDurationNotAllowed(promoApplied.apply_duration_months) });
    }
  }, [payDurationMonths, payProduct, payIsTest, promoApplied]);

  async function copySubscription(url: string): Promise<boolean> {
    setMsg("");
    try {
      await navigator.clipboard.writeText(url);
      setMsg("Ссылка скопирована.");
      return true;
    } catch {
      setMsg("Не удалось скопировать автоматически. Скопируйте вручную.");
      return false;
    }
  }

  async function submitPaymentProof() {
    const validation = validateMySubCheckout({
      mode: "proof",
      data,
      payPhoto,
      salesDisabledForNew,
      payProduct,
      payIsTest,
      payIsGift,
      payTargetId,
      payTargetSub,
      selectedPlan,
      selectedTopUpPlan,
      selectedComboOffer,
      testPlanAvailable,
      bulkPayMode,
      selectedBulkSubIds,
    });
    if (!validation.ok) {
      if ("action" in validation && validation.action === "claim_free_test") {
        await claimFreeTest();
      } else if ("message" in validation) {
        setMsg(validation.message);
      }
      return;
    }
    if (!data || !payPhoto) return;
    setBusyPay(true);
    setMsg("");
    try {
      const compressed = await compressImage(payPhoto);
      const { isBulk, giftMode, payload } = buildMySubCheckoutBasePayload({
        initData: effectiveInitData(),
        data,
        payProduct,
        payPlanId,
        payIsTest,
        payIsGift,
        payTargetId,
        bulkPayMode,
        selectedBulkSubIds,
        selectedComboOffer,
        payComboOfferId,
        payDurationMonths,
        promoCode: promoApplied?.code,
      });
      const proofRes = await sendMySubPaymentProof({
        ...payload,
        photo_base64: compressed.base64,
        photo_mime: compressed.mime,
        photo_name: compressed.name,
      });
      if (proofRes.auto_confirmed) {
        setMsg(
          giftMode
            ? "Чек подтверждён автоматически! Ссылка на подарок отправлена вам в чат."
            : "Чек подтверждён автоматически! Доступ активирован, детали отправлены в чат.",
        );
        const auth = effectiveInitData();
        if (auth) {
          void loadMySubWebAppProfile(auth).then(applyProfile).catch(() => undefined);
        }
      } else if (giftMode && proofRes.gift) {
        setReadyGiftShare(proofRes.gift);
        setData((prev) =>
          prev
            ? {
                ...prev,
                gift_subscriptions: [proofRes.gift!, ...(prev.gift_subscriptions ?? []).filter((g) => g.id !== proofRes.gift!.id)],
              }
            : prev,
        );
        setMsg(
          proofRes.local_auto_confirmed
            ? "Подарок готов! Отправьте ссылку другу."
            : "Подарок готов к отправке.",
        );
      } else {
        setMsg(
          giftMode
            ? "Чек получен. После подтверждения оплаты в чат придёт ссылка для друга."
            : isBulk
            ? t("Чек получен. После подтверждения будут продлены все выбранные подписки ({count} шт.).", {
                count: selectedBulkSubIds.length,
              })
            : payIsTest
            ? "Чек получен. Администратор проверит оплату и активирует тестовую подписку."
            : payProduct === "combo"
              ? "Чек получен. После подтверждения будут подключены подписка и все продукты из комбо."
            : payProduct === "device_slot"
              ? "Чек получен. После подтверждения оплаты место для устройства будет добавлено."
            : payProduct === "white_lists"
              ? "Чек получен. После подтверждения оплаты белые списки будут добавлены в подписку."
            : payProduct === "topup"
            ? "Чек получен. Администратор проверит оплату и начислит ГБ. Обычно это занимает немного времени."
            : "Чек получен. Администратор проверит оплату и примет решение. Обычно это занимает немного времени. После подтверждения подписка придет в чат",
        );
        startPaymentPolling(proofRes.session_id ?? null);
      }
      if (proofRes.promo_consumed) {
        setPromoApplied(null);
        setPromoFeedback(null);
        setPromoCodeInput("");
      }
      setPayPhoto(null);
      if (payIsTest) setPayIsTest(false);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (m.includes("promo_already_used") || m.includes("promo_user_limit_reached")) {
        setPromoApplied(null);
        setPromoFeedback(null);
        setPromoCodeInput("");
        setMsg("Этот промокод уже был использован вами.");
      } else if (m.includes("promo_limit_reached")) {
        setPromoApplied(null);
        setPromoFeedback(null);
        setPromoCodeInput("");
        setMsg("Лимит использований промокода исчерпан.");
      } else if (m.includes("tg_webapp_auth_required")) setMsg("Требуется авторизация через тг.");
      else setMsg(m);
    } finally {
      setBusyPay(false);
    }
  }


  /** Оплата Telegram Stars: сервер создаёт сессию и шлёт инвойс в чат бота. */
  async function submitStarsCheckout() {
    const validation = validateMySubCheckout({
      mode: "stars",
      data,
      payPhoto,
      salesDisabledForNew,
      payProduct,
      payIsTest,
      payIsGift,
      payTargetId,
      payTargetSub,
      selectedPlan,
      selectedTopUpPlan,
      selectedComboOffer,
      testPlanAvailable,
      bulkPayMode,
      selectedBulkSubIds,
    });
    if (!validation.ok) {
      if ("message" in validation) setMsg(validation.message);
      return;
    }
    if (!data) return;
    setBusyPay(true);
    setMsg("");
    try {
      const tgWebApp = getTelegramWebApp() as
        | { openInvoice?: (url: string, cb?: (status: string) => void) => void }
        | null;
      const canOpenInvoice = typeof tgWebApp?.openInvoice === "function";
      const { isBulk, giftMode, payload } = buildMySubCheckoutBasePayload({
        initData: effectiveInitData(),
        data,
        payProduct,
        payPlanId,
        payIsTest,
        payIsGift,
        payTargetId,
        bulkPayMode,
        selectedBulkSubIds,
        selectedComboOffer,
        payComboOfferId,
        payDurationMonths,
        promoCode: promoApplied?.code,
      });
      const res = await mySubStarsCheckout({
        ...payload,
        prefer_invoice_link: canOpenInvoice,
      });
      if (res.promo_consumed) {
        setPromoApplied(null);
        setPromoFeedback(null);
        setPromoCodeInput("");
      }
      const amount = res.stars_amount ? t(" на {amount} ⭐", { amount: res.stars_amount }) : "";
      if (res.invoice_url && canOpenInvoice && tgWebApp?.openInvoice) {
        tgWebApp.openInvoice(res.invoice_url, (status: string) => {
          if (status === "paid") {
            setMsg(t("Оплата{amount} прошла успешно! Обновляем подписку…", { amount }));
            void refreshProfile();
            startPaymentPolling(res.session_id ?? null);
          } else if (status === "cancelled") {
            setMsg(t("Оплата отменена."));
          } else if (status === "failed") {
            setMsg(t("Не удалось завершить оплату. Попробуйте ещё раз."));
          }
        });
      } else if (res.invoice_url) {
        openExternalUrl(res.invoice_url);
        setMsg(t("Открыли ссылку на оплату{amount} — завершите оплату в Telegram.", { amount }));
      } else {
        setMsg(
          giftMode
            ? t("Счёт{amount} отправлен в чат бота — оплатите его там, после оплаты подарок активируется.", { amount })
            : isBulk
              ? t("Счёт{amount} отправлен в чат бота — после оплаты все выбранные подписки ({count} шт.) будут продлены.", {
                  amount,
                  count: selectedBulkSubIds.length,
                })
              : t("Счёт{amount} отправлен в чат бота — оплатите его там, покупка активируется автоматически.", { amount }),
        );
      }
      if (payIsTest) setPayIsTest(false);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (m.includes("promo_already_used") || m.includes("promo_user_limit_reached")) {
        setPromoApplied(null);
        setPromoFeedback(null);
        setPromoCodeInput("");
        setMsg("Этот промокод уже был использован вами.");
      } else if (m.includes("promo_limit_reached")) {
        setPromoApplied(null);
        setPromoFeedback(null);
        setPromoCodeInput("");
        setMsg("Лимит использований промокода исчерпан.");
      } else if (m.includes("tg_webapp_auth_required")) setMsg("Требуется авторизация через тг.");
      else setMsg(m);
    } finally {
      setBusyPay(false);
    }
  }

  async function applyPromoCode() {
    if (payIsTest) {
      setPromoFeedback({ type: "err", text: "Промокод нельзя применить к тестовой подписке." });
      return;
    }
    const priceBase =
      payProduct === "topup"
        ? selectedTopUpPlan?.price_rub
        : calculatePeriodPricing(selectedPlan?.price_rub ?? 0, payDurationMonths).periodFinalRub;
    if (priceBase == null) {
      setPromoFeedback({ type: "err", text: payProduct === "topup" ? "Сначала выберите пакет ГБ." : "Сначала выберите тариф." });
      return;
    }
    const code = promoCodeInput.replace(/\s+/g, "").trim().toLocaleUpperCase("ru-RU");
    if (!code) {
      setPromoFeedback({ type: "err", text: "Введите промокод." });
      return;
    }
    try {
      const calc = await previewMySubPromoCode({
        init_data: effectiveInitData(),
        code,
        original_price_rub: priceBase,
        plan_id: payProduct === "topup" ? selectedTopUpPlan?.id : selectedPlan?.id,
        duration_months: payProduct === "subscription" ? payDurationMonths : undefined,
        purchase_kind: payProduct === "topup" ? "topup" : "subscription",
      });
      setPromoApplied({
        code: calc.promo.code,
        type: calc.promo.type,
        discount_percent: calc.discount_percent,
        discount_rub: calc.discount_rub,
        bonus_gb: calc.bonus_gb,
        bonus_days: calc.bonus_days,
        final_price_rub: calc.final_price_rub,
        original_price_rub: calc.original_price_rub,
        apply_plan_ids: calc.promo.apply_plan_ids,
        apply_duration_months: calc.promo.apply_duration_months,
      });
      setPromoFeedback(null);
    } catch (e) {
      setPromoApplied(null);
      setPromoFeedback({ type: "err", text: formatPromoApplyError(e) });
    }
  }

  const referralDiscountPercent =
    payProduct === "subscription" ? data?.referral_purchase_discount?.discount_percent ?? 0 : 0;
  const autoDiscountPercent =
    !payIsTest && !promoApplied
      ? data?.roulette_purchase_discount?.discount_percent ?? referralDiscountPercent
      : 0;
  const activeDiscountPercent = promoApplied
    ? promoApplied.type === "percent"
      ? promoApplied.discount_percent
      : promoApplied.discount_rub > 0 && promoApplied.original_price_rub > 0
        ? Math.round((promoApplied.discount_rub / promoApplied.original_price_rub) * 100)
        : 0
    : autoDiscountPercent;

  const discountedPriceForPlan = (priceRub: number) => {
    if (promoApplied) {
      if (promoApplied.type === "rub") {
        return Math.max(0, priceRub - promoApplied.discount_rub);
      }
      if (promoApplied.type === "percent") {
        return Math.max(0, Math.floor(priceRub - (priceRub * promoApplied.discount_percent) / 100));
      }
      return priceRub;
    }
    if (!activeDiscountPercent) return priceRub;
    return Math.max(0, Math.floor(priceRub - (priceRub * activeDiscountPercent) / 100));
  };

  function openPickForCopy() {
    if (!data) return;
    if (data.subscriptions.length === 0) {
      setTab("subscription");
      return;
    }
    const prefer = homeSubId > 0 && data.subscriptions.some((s) => s.id === homeSubId)
      ? homeSubId
      : (data.subscriptions[0]?.id ?? 0);
    setPickedSubId(prefer);
    if (data.subscriptions.length <= 1) return;
    setShowPickModal(true);
  }

  function shareReferralInTelegram() {
    if (!data?.referral?.invite_link) {
      setMsg("Реферальная ссылка недоступна.");
      return;
    }
    openTelegramReferralShare(data.referral);
  }

  async function submitSupportAppeal() {
    const text = supportText.trim();
    if (!text && supportPhotos.length === 0) {
      setMsg("Опишите проблему или приложите фото.");
      return;
    }
    setSupportBusy(true);
    setMsg("");
    try {
      const photos: Array<{ base64: string; mime?: string; name?: string }> = [];
      for (const f of supportPhotos.slice(0, 5)) {
        const c = await compressImage(f);
        photos.push({ base64: c.base64, mime: c.mime, name: c.name });
      }
      await sendMySubSupportAppeal({ init_data: effectiveInitData(), text, photos });
      setSupportText("");
      setSupportPhotos([]);
      setTab("more");
      setMsg("Сообщение отправлено. Результат ответа придёт в чат Telegram.");
      const tgWebApp = (window as unknown as { Telegram?: { WebApp?: { showAlert?: (m: string) => void } } }).Telegram
        ?.WebApp;
      tgWebApp?.showAlert?.("Сообщение отправлено. Ответ придёт в чат.");
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (m.includes("support_disabled")) setMsg("Поддержка временно недоступна.");
      else setMsg(m.slice(0, 200));
    } finally {
      setSupportBusy(false);
    }
  }

  const gameVisible = Boolean(data?.game_tab_visible ?? data?.roulette?.enabled);
  const activeGame = data?.active_game ?? (data?.roulette?.enabled ? "roulette" : "none");
  const gameTickets = data?.roulette?.tickets ?? 0;

  const profileSub = useMemo(() => {
    if (!data?.subscriptions.length) return undefined;
    const id = pickedSubId > 0 ? pickedSubId : data.subscriptions[0]!.id;
    return data.subscriptions.find((s) => s.id === id) ?? data.subscriptions[0];
  }, [data?.subscriptions, pickedSubId]);

  async function refreshProfile() {
    const auth = effectiveInitData();
    if (!auth) {
      if (!data) setErr("Требуется авторизация через тг.");
      else setMsg("Откройте приложение из Telegram.");
      return;
    }
    try {
      const profile = await loadMySubWebAppProfile(auth);
      setErr("");
      prefetchDailyGiftImages(profile, homeSubId > 0 ? homeSubId : profile.subscriptions[0]?.id);
      applyProfile(profile);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      if (!data) {
        setErr(m.includes("tg_webapp_auth_required") ? "Требуется авторизация через тг." : m);
      } else {
        setMsg(m);
      }
    }
  }

  useEffect(() => {
    if (!data || homeSubId <= 0) return;
    prefetchDailyGiftImages(data, homeSubId);
  }, [data, homeSubId]);

  const bottomNavItems = useMemo(() => {
    if (!data) return [];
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
      icon: <MySubNavIcon tab={row.id} />,
    }));
  }, [data]);

  if (!err && (!data || !bootReady)) {
    return (
      <div
        className={`mysub-wrap ${theme === "light" ? "mysub-wrap--light" : ""}${newYearTheme ? " mysub-wrap--new-year" : ""}`}
      >
        <MySubLoadingScreen
          theme={theme}
          ready={Boolean(data)}
          accent={data?.settings?.accent || cachedWebAppAccent() || data?.webapp_accent}
          newYearTheme={newYearTheme}
          onDone={() => setBootReady(true)}
        />
      </div>
    );
  }

  if (data) {
    const profile = data;
    const ctrl: MySubWebAppController = {
      data: profile,
      err,
      msg,
      setMsg,
      tab,
      setTab: handleTabChange,
      theme,
      applyMySubTheme,
      initData: effectiveInitData(),
      setData,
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
      busyPay,
      payTargetId,
      setPayTargetId,
      bulkPayMode,
      setBulkPayMode,
      selectedBulkSubIds,
      setSelectedBulkSubIds,
      toggleBulkSubId,
      selectAllBulkSubs,
      payTargetSub,
      payDurationMonths,
      setPayDurationMonths,
      confirmNewSubModalOpen,
      setConfirmNewSubModalOpen,
      selectedPlan,
      selectedTopUpPlan,
      testPlanAvailable,
      salesDisabledForNew,
      submitPaymentProof,
      submitStarsCheckout,
      claimFreeTest,
      promoCodeInput,
      setPromoCodeInput,
      promoApplied,
      promoFeedback,
      setPromoFeedback,
      applyPromoCode,
      activeDiscountPercent,
      autoDiscountPercent,
      discountedPriceForPlan,
      copySubscription,
      openPickForCopy,
      openDeviceSlotPay,
      refreshProfile,
      shareReferralInTelegram,
      supportText,
      setSupportText,
      supportPhotos,
      setSupportPhotos,
      supportBusy,
      submitSupportAppeal,
      gameVisible,
      activeGame,
      gameTickets,
      bottomNavItems,
    };
    return <MySubWebAppNew ctrl={ctrl} />;
  }

  return (
    <div className={`mysub-wrap ${theme === "light" ? "mysub-wrap--light" : ""}`}>
      {err ? <div className="flash err"><div>{err}</div><button type="button" className="primary" onClick={() => void refreshProfile()} style={{ marginTop: "0.6rem" }}>Повторить</button></div> : null}
    </div>
  );
}
