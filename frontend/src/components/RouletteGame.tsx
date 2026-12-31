import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./RouletteGame.css";
import { RouletteGameModals } from "./roulette/RouletteGameModals";
import { RouletteStage } from "./roulette/RouletteStage";
import Spinner from "./Spinner";
import TicketIcon from "./TicketIcon";
import { subscriptionLabel } from "../subscriptionLabel";
import {
  buyMySubRouletteTickets,
  exchangeMySubRoulettePiggy,
  notifyMySubRouletteSpin,
  spinMySubRoulette,
  type MySubRoulettePrizeDto,
  type RouletteGbPiggyDto,
  type RouletteTicketShopPublicDto,
  type RouletteUiMode,
} from "../api";
import { formatClientError } from "../lib/clientError";
import { playRouletteSpinSound, playRouletteWinChime } from "../lib/rouletteSpinSound";
import {
  canAffordRouletteDaysPurchase,
  maxRouletteTicketsWithDays,
} from "../lib/rouletteTicketPurchase";
import { useHoldRepeatHandlers } from "../lib/useHoldRepeat";
import {
  caseIdleOffset,
  caseSlotAtOffset,
  caseSpinTargetOffset,
  caseStripRepeats,
  wrapCaseOffsetToIdle,
} from "../lib/rouletteCaseReel";
import {
  rotationForPrizeIndex,
  segmentAngle as wheelSegmentAngle,
  wheelGradientCss,
} from "../lib/rouletteWheel";
import {
  getPrizeFullTitle,
  getPrizeSectorColor,
  getRouletteLoseMessage,
  isRouletteLosePrize,
} from "../roulettePrizeDisplay";
import { useMySubPortalRoot } from "../mysub-new/portalContext";
import { useWebAppI18n } from "../i18n/webappI18n";
import RouletteBuyTicketsTab from "./roulette/RouletteBuyTicketsTab";
import { RoulettePiggySection } from "./roulette/RoulettePiggySection";
import {
  BUY_API_TIMEOUT_MS,
  CASE_SPIN_CYCLES,
  SPIN_API_TIMEOUT_MS,
  SPIN_MS,
  WHEEL_SPIN_TURNS,
  spinEase,
  ticketsWord,
  toDisplayPrize,
  triggerTgHaptic,
  withTimeout,
  type BuyModalStep,
  type BuyPaymentType,
  type BuySuccessState,
  type RouletteGameTab,
  type RouletteSubscriptionDto,
  type TicketPurchaseHistoryItem,
  type WinModalState,
} from "./roulette/rouletteGameHelpers";

type Props = {
  initData: string;
  subscriptions: RouletteSubscriptionDto[];
  ticketsPerPurchase: number;
  prizes: MySubRoulettePrizeDto[];
  /** UI режим: колесо (по умолчанию) или CS-кейс. */
  uiMode?: RouletteUiMode;
  ticketShop?: RouletteTicketShopPublicDto;
  history: Array<{ id: number; date: string; prize: string; status: string }>;
  ticketPurchaseHistory?: TicketPurchaseHistoryItem[];
  theme?: "light" | "dark";
  onSubscriptionUpdate?: (
    subId: number,
    patch: {
      tickets?: number;
      gb_piggy?: RouletteGbPiggyDto | null;
      remaining_days?: number | null;
      remaining_gb?: number | null;
    },
  ) => void;
  onBuyClick: () => void;
  onRefreshProfile: () => void;
  /** Админ-превью: спин и покупка билетов отключены. */
  previewMode?: boolean;
};

export default function RouletteGame({
  initData,
  subscriptions,
  ticketsPerPurchase,
  prizes,
  uiMode = "wheel",
  ticketShop,
  history,
  ticketPurchaseHistory = [],
  theme = "light",
  onSubscriptionUpdate,
  onBuyClick,
  onRefreshProfile,
  previewMode = false,
}: Props) {
  const { t, lang } = useWebAppI18n();
  const portalRoot = useMySubPortalRoot();
  const wheelRef = useRef<HTMLDivElement>(null);
  const wheelPointerRef = useRef<HTMLDivElement>(null);
  const caseStageRef = useRef<HTMLDivElement>(null);
  const caseTrackRef = useRef<HTMLDivElement>(null);
  const caseViewportRef = useRef<HTMLDivElement>(null);
  const stopSoundRef = useRef<(() => void) | null>(null);
  const rotationRef = useRef(0);
  const caseOffsetRef = useRef(0);
  const spinInFlightRef = useRef(false);
  const pendingSpinRef = useRef(false);
  const autoSpinRef = useRef(false);
  const pendingSpinRafRef = useRef(0);
  const spinFinishTimerRef = useRef(0);
  const pointerTickTimerRef = useRef(0);
  const autoSpinTimerRef = useRef(0);
  const isMountedRef = useRef(true);
  const spinRef = useRef<((opts?: { fromAuto?: boolean }) => Promise<void>) | null>(null);
  const activeAbortRef = useRef<AbortController | null>(null);
  const uiModeRef = useRef(uiMode);
  const [wheelPx, setWheelPx] = useState(260);
  const [spinning, setSpinning] = useState(false);
  const [spinRequesting, setSpinRequesting] = useState(false);
  const [rotation, setRotation] = useState(0);
  const [caseOffset, setCaseOffset] = useState(0);
  const [winModal, setWinModal] = useState<WinModalState | null>(null);
  const [ticketsHelpOpen, setTicketsHelpOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedSubId, setSelectedSubId] = useState(() => subscriptions[0]?.id ?? 0);
  const [localTickets, setLocalTickets] = useState(() => subscriptions[0]?.tickets ?? 0);
  const [buyPaymentType, setBuyPaymentType] = useState<BuyPaymentType | null>(null);
  const [buyModalStep, setBuyModalStep] = useState<BuyModalStep>(null);
  const [buyQuantity, setBuyQuantity] = useState(1);
  const [buySubmitting, setBuySubmitting] = useState(false);
  const [buyError, setBuyError] = useState<string | null>(null);
  const [buySuccess, setBuySuccess] = useState<BuySuccessState | null>(null);
  const [gameTab, setGameTab] = useState<RouletteGameTab>("wheel");
  const [autoSpin, setAutoSpin] = useState(false);
  const [localPiggy, setLocalPiggy] = useState<RouletteGbPiggyDto | null>(
    () => subscriptions[0]?.gb_piggy ?? null,
  );
  const [piggyExchanging, setPiggyExchanging] = useState(false);
  const [autoSpinToast, setAutoSpinToast] = useState<string | null>(null);
  const [winnerIndex, setWinnerIndex] = useState<number | null>(null);
  const [winnerSlotIndex, setWinnerSlotIndex] = useState<number | null>(null);
  const [stageWinFlash, setStageWinFlash] = useState(false);

  useEffect(() => {
    autoSpinRef.current = autoSpin;
  }, [autoSpin]);

  const selectedSub = useMemo(
    () => subscriptions.find((s) => s.id === selectedSubId) ?? subscriptions[0],
    [subscriptions, selectedSubId],
  );

  useEffect(() => {
    if (!subscriptions.length) return;
    const sub = subscriptions.find((s) => s.id === selectedSubId) ?? subscriptions[0];
    if (!sub) return;
    if (sub.id !== selectedSubId) setSelectedSubId(sub.id);
    setLocalTickets(sub.tickets);
    setLocalPiggy(sub.gb_piggy ?? null);
  }, [subscriptions, selectedSubId]);

  const patchSelectedSub = useCallback(
    (patch: {
      tickets?: number;
      gb_piggy?: RouletteGbPiggyDto | null;
      remaining_days?: number | null;
      remaining_gb?: number | null;
    }) => {
      if (!selectedSub) return;
      if (patch.tickets != null) setLocalTickets(patch.tickets);
      if (patch.gb_piggy !== undefined) setLocalPiggy(patch.gb_piggy);
      onSubscriptionUpdate?.(selectedSub.id, patch);
    },
    [onSubscriptionUpdate, selectedSub],
  );

  const portalBackdropClass = useMemo(() => {
    return [
      "mn-modal-backdrop",
      "mn-modal-backdrop--portal",
      `mn-modal-backdrop--theme-${theme}`,
      "roulette-modal-portal",
    ].join(" ");
  }, [theme]);

  useEffect(() => {
    const el = wheelRef.current;
    if (!el) return;
    const measure = () => setWheelPx(el.getBoundingClientRect().width || 260);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const stopSpinSound = useCallback(() => {
    const stop = stopSoundRef.current;
    stopSoundRef.current = null;
    stop?.();
  }, []);

  const clearAutoSpinTimer = useCallback(() => {
    if (autoSpinTimerRef.current) {
      window.clearTimeout(autoSpinTimerRef.current);
      autoSpinTimerRef.current = 0;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopSpinSound();
      activeAbortRef.current?.abort();
      activeAbortRef.current = null;
      if (pendingSpinRafRef.current) window.cancelAnimationFrame(pendingSpinRafRef.current);
      if (spinFinishTimerRef.current) window.clearTimeout(spinFinishTimerRef.current);
      if (pointerTickTimerRef.current) window.clearTimeout(pointerTickTimerRef.current);
      if (autoSpinTimerRef.current) window.clearTimeout(autoSpinTimerRef.current);
      pendingSpinRafRef.current = 0;
      spinFinishTimerRef.current = 0;
      pointerTickTimerRef.current = 0;
      autoSpinTimerRef.current = 0;
      spinInFlightRef.current = false;
    };
  }, [stopSpinSound]);

  useEffect(() => {
    uiModeRef.current = uiMode;
  }, [uiMode]);

  useEffect(() => {
    if (spinning) return;
    rotationRef.current = rotation;
    const el = wheelRef.current;
    if (el) {
      el.style.transition = "none";
      el.style.transform = `rotate(${rotation}deg)`;
    }
  }, [rotation, spinning]);

  useEffect(() => {
    caseOffsetRef.current = caseOffset;
  }, [caseOffset]);

  const stopPendingWheelSpin = useCallback(() => {
    if (pendingSpinRafRef.current) {
      window.cancelAnimationFrame(pendingSpinRafRef.current);
      pendingSpinRafRef.current = 0;
    }
    if (spinFinishTimerRef.current) {
      window.clearTimeout(spinFinishTimerRef.current);
      spinFinishTimerRef.current = 0;
    }
  }, []);

  const applyCaseTransform = useCallback((offset: number) => {
    const el = caseTrackRef.current;
    if (!el) return;
    el.style.transition = "none";
    el.style.transform = `translate3d(${offset}px, 0, 0)`;
  }, []);

  const pulsePointerTick = useCallback(() => {
    caseStageRef.current?.classList.add("roulette-case--tick");
    wheelPointerRef.current?.classList.add("roulette-game__pointer-wrap--tick");
    if (pointerTickTimerRef.current) window.clearTimeout(pointerTickTimerRef.current);
    pointerTickTimerRef.current = window.setTimeout(() => {
      pointerTickTimerRef.current = 0;
      caseStageRef.current?.classList.remove("roulette-case--tick");
      wheelPointerRef.current?.classList.remove("roulette-game__pointer-wrap--tick");
    }, 85);
  }, []);

  /** RAF-анимация колеса ровно durationMs — одинаковая длительность на каждом спине. */
  const animateWheelToFinal = useCallback(
    (finalRotation: number, durationMs: number, segmentCount: number) => {
      return new Promise<void>((resolve) => {
        stopPendingWheelSpin();
        const startRot = rotationRef.current;
        const delta = finalRotation - startRot;
        const sectorDeg = segmentCount > 0 ? 360 / segmentCount : 45;
        let lastSector = Math.floor(startRot / sectorDeg);
        let lastHapticAt = 0;
        let t0: number | null = null;
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          stopPendingWheelSpin();
          rotationRef.current = finalRotation;
          const el = wheelRef.current;
          if (el) {
            el.style.transition = "none";
            el.style.transform = `rotate(${finalRotation}deg)`;
          }
          setRotation(finalRotation);
          resolve();
        };
        const tick = (now: number) => {
          if (settled) return;
          if (t0 === null) t0 = now;
          const t = Math.min(1, Math.max(0, (now - t0) / Math.max(1, durationMs)));
          const value = startRot + delta * spinEase(t);
          rotationRef.current = value;
          const el = wheelRef.current;
          if (el) {
            el.style.transition = "none";
            el.style.transform = `rotate(${value}deg)`;
          }
          const curSector = Math.floor(value / sectorDeg);
          if (curSector !== lastSector) {
            lastSector = curSector;
            if (now - lastHapticAt >= 65) {
              lastHapticAt = now;
              pulsePointerTick();
              triggerTgHaptic("tick");
            }
          }
          if (t < 1) {
            pendingSpinRafRef.current = window.requestAnimationFrame(tick);
          } else {
            done();
          }
        };
        pendingSpinRafRef.current = window.requestAnimationFrame(tick);
        spinFinishTimerRef.current = window.setTimeout(done, durationMs + 150);
      });
    },
    [stopPendingWheelSpin, pulsePointerTick],
  );

  /** RAF-анимация ленты (case) ровно durationMs — одинаковая длительность и плавное торможение. */
  const animateCaseToFinal = useCallback(
    (finalOffset: number, durationMs: number, viewportW: number) => {
      return new Promise<void>((resolve) => {
        stopPendingWheelSpin();
        const startOff = caseOffsetRef.current;
        const delta = finalOffset - startOff;
        let lastSlot = caseSlotAtOffset(startOff, viewportW);
        let lastHapticAt = 0;
        let t0: number | null = null;
        let settled = false;
        const done = () => {
          if (settled) return;
          settled = true;
          stopPendingWheelSpin();
          caseOffsetRef.current = finalOffset;
          applyCaseTransform(finalOffset);
          setCaseOffset(finalOffset);
          resolve();
        };
        const tick = (now: number) => {
          if (settled) return;
          if (t0 === null) t0 = now;
          const t = Math.min(1, Math.max(0, (now - t0) / Math.max(1, durationMs)));
          const value = startOff + delta * spinEase(t);
          caseOffsetRef.current = value;
          applyCaseTransform(value);
          const curSlot = caseSlotAtOffset(value, viewportW);
          if (curSlot !== lastSlot) {
            lastSlot = curSlot;
            if (now - lastHapticAt >= 65) {
              lastHapticAt = now;
              pulsePointerTick();
              triggerTgHaptic("tick");
            }
          }
          if (t < 1) {
            pendingSpinRafRef.current = window.requestAnimationFrame(tick);
          } else {
            done();
          }
        };
        pendingSpinRafRef.current = window.requestAnimationFrame(tick);
        spinFinishTimerRef.current = window.setTimeout(done, durationMs + 150);
      });
    },
    [stopPendingWheelSpin, applyCaseTransform, pulsePointerTick],
  );

  const ticketCount = Math.max(0, localTickets);
  const spinBusy = spinning || spinRequesting;
  const labelRadiusPx = Math.round(wheelPx * 0.34);
  const shop = ticketShop;
  const shopVisible = !!shop?.visible;
  const minTickets = shop?.min_tickets ?? 1;
  const maxTickets = shop?.max_tickets ?? 10;

  const buyCost = useMemo(() => {
    if (!shop || !buyPaymentType) return 0;
    const price =
      buyPaymentType === "subscription_days" ? shop.price_days_per_ticket : shop.price_gb_per_ticket;
    return buyQuantity * price;
  }, [shop, buyPaymentType, buyQuantity]);

  const maxBuyTicketsDays = useMemo(() => {
    if (!shop?.allow_days || !selectedSub) return 0;
    return maxRouletteTicketsWithDays(
      selectedSub.expiry_time,
      shop.price_days_per_ticket,
      maxTickets,
    );
  }, [shop, selectedSub, maxTickets]);

  const maxBuyTicketsGb = useMemo(() => {
    if (!shop?.allow_gb || !selectedSub?.stats || selectedSub.stats.unlimited_traffic) return 0;
    if (selectedSub.stats.remaining_gb == null || shop.price_gb_per_ticket <= 0) return 0;
    return Math.min(maxTickets, Math.floor(selectedSub.stats.remaining_gb / shop.price_gb_per_ticket));
  }, [shop, selectedSub, maxTickets]);

  const buyTicketCap = useMemo(() => {
    if (buyPaymentType === "subscription_days") return maxBuyTicketsDays;
    if (buyPaymentType === "traffic_gb") return maxBuyTicketsGb;
    return maxTickets;
  }, [buyPaymentType, maxBuyTicketsDays, maxBuyTicketsGb, maxTickets]);

  const decBuyQty = useCallback(() => {
    setBuyQuantity((q) => Math.max(minTickets, q - 1));
  }, [minTickets]);

  const incBuyQty = useCallback(() => {
    setBuyQuantity((q) => Math.min(buyTicketCap, q + 1));
  }, [buyTicketCap]);

  const holdDecBuyQty = useHoldRepeatHandlers({
    onTick: decBuyQty,
    disabled: buyQuantity <= minTickets,
  });

  const holdIncBuyQty = useHoldRepeatHandlers({
    onTick: incBuyQty,
    disabled: buyQuantity >= buyTicketCap,
  });

  const canPayWithDays = useMemo(() => {
    if (!shop?.allow_days || !selectedSub?.stats || selectedSub.stats.unlimited_time) return false;
    const cost = buyQuantity * shop.price_days_per_ticket;
    return canAffordRouletteDaysPurchase(selectedSub.expiry_time, cost);
  }, [shop, selectedSub, buyQuantity]);

  const canPayWithGb = useMemo(() => {
    if (!shop?.allow_gb || !selectedSub?.stats || selectedSub.stats.unlimited_traffic) return false;
    if (selectedSub.stats.remaining_gb == null) return false;
    const cost = buyQuantity * shop.price_gb_per_ticket;
    return selectedSub.stats.remaining_gb >= cost;
  }, [shop, selectedSub, buyQuantity]);

  const mergedHistory = useMemo(() => {
    const spins = history.map((h) => ({
      key: `spin-${h.id}`,
      kind: "spin" as const,
      date: h.date,
      spin: h,
    }));
    const purchases = ticketPurchaseHistory.map((p) => ({
      key: `buy-${p.id}`,
      kind: "ticket_purchase" as const,
      date: p.date,
      purchase: p,
    }));
    return [...spins, ...purchases].sort(
      (a, b) => new Date(b.date).getTime() - new Date(a.date).getTime(),
    );
  }, [history, ticketPurchaseHistory]);

  const openBuyModal = useCallback(
    (paymentType: BuyPaymentType) => {
      if (previewMode) {
        setError(t("Превью — покупка билетов отключена"));
        return;
      }
      setBuyPaymentType(paymentType);
      setBuyQuantity(minTickets);
      setBuyModalStep("quantity");
      setBuyError(null);
    },
    [minTickets, previewMode, t],
  );

  useEffect(() => {
    if (!buyModalStep || !buyPaymentType) return;
    setBuyQuantity((q) => {
      if (buyTicketCap < minTickets) return Math.max(0, buyTicketCap);
      return Math.min(Math.max(q, minTickets), buyTicketCap);
    });
  }, [buyModalStep, buyPaymentType, buyTicketCap, minTickets]);

  const closeBuyModal = useCallback(() => {
    if (buySubmitting) return;
    setBuyModalStep(null);
    setBuyPaymentType(null);
    setBuyError(null);
  }, [buySubmitting]);

  const confirmBuy = useCallback(async () => {
    if (!buyPaymentType || buySubmitting || !selectedSub) return;
    setBuySubmitting(true);
    setBuyError(null);
    try {
      const result = await withTimeout(
        buyMySubRouletteTickets(initData, buyPaymentType, buyQuantity, selectedSub.id),
        BUY_API_TIMEOUT_MS,
        t("Покупка билетов слишком долго не отвечает. Обновите страницу."),
      );
      if (!result.ok) {
        setBuyError(result.error?.trim() || t("Не удалось купить билеты."));
        return;
      }
      patchSelectedSub({
        tickets: result.tickets_count,
        remaining_days: result.remaining_days,
        remaining_gb: result.remaining_gb,
      });
      setBuyModalStep(null);
      setBuyPaymentType(null);
      setBuySuccess({
        tickets: result.tickets_added,
        cost: result.cost,
        paymentType: result.payment_type,
      });
      onRefreshProfile();
    } catch (e) {
      setBuyError(formatClientError(e));
    } finally {
      setBuySubmitting(false);
    }
  }, [buyPaymentType, buySubmitting, buyQuantity, initData, onRefreshProfile, patchSelectedSub, selectedSub, t]);

  const activePrizes = useMemo(() => [...prizes], [prizes]);
  const catalog = useMemo(() => activePrizes.map(toDisplayPrize), [activePrizes]);
  const segAngle = wheelSegmentAngle(activePrizes.length);
  const compactLabel = segAngle < 32;
  const caseStrip = useMemo(() => {
    if (activePrizes.length === 0) return [] as Array<{ key: string; prize: MySubRoulettePrizeDto; index: number }>;
    const repeats = caseStripRepeats(activePrizes.length);
    const out: Array<{ key: string; prize: MySubRoulettePrizeDto; index: number }> = [];
    for (let r = 0; r < repeats; r++) {
      for (let i = 0; i < activePrizes.length; i++) {
        const p = activePrizes[i]!;
        out.push({ key: `${p.id}-${r}-${i}`, prize: p, index: i });
      }
    }
    return out;
  }, [activePrizes]);

  useEffect(() => {
    if (uiMode !== "case" || activePrizes.length === 0) return;
    const measure = () => {
      const viewportW = caseViewportRef.current?.clientWidth || 320;
      const start = caseIdleOffset(activePrizes.length, viewportW, 0);
      setCaseOffset(start);
      caseOffsetRef.current = start;
      applyCaseTransform(start);
    };
    measure();
    // После layout viewport может стать шире
    const t = window.setTimeout(measure, 50);
    return () => window.clearTimeout(t);
  }, [uiMode, activePrizes.length, applyCaseTransform]);

  const wheelGradient = useMemo(() => {
    const colors = activePrizes.map((p, i) => getPrizeSectorColor(toDisplayPrize(p), i));
    return wheelGradientCss(colors);
  }, [activePrizes]);

  const applyPiggyFromResult = useCallback(
    (piggy?: RouletteGbPiggyDto) => {
      if (!piggy) return;
      patchSelectedSub({ gb_piggy: piggy });
    },
    [patchSelectedSub],
  );

  const exchangePiggy = useCallback(async () => {
    if (!selectedSub || !localPiggy?.can_exchange || piggyExchanging) return;
    setPiggyExchanging(true);
    setError(null);
    try {
      const result = await exchangeMySubRoulettePiggy(initData, selectedSub.id);
      patchSelectedSub({ tickets: result.tickets_remaining, gb_piggy: result.gb_piggy });
      onRefreshProfile();
    } catch (e) {
      setError(formatClientError(e));
    } finally {
      setPiggyExchanging(false);
    }
  }, [initData, localPiggy, onRefreshProfile, patchSelectedSub, piggyExchanging, selectedSub]);

  const resetSpinState = useCallback(
    (opts?: { stopAuto?: boolean }) => {
      stopPendingWheelSpin();
      clearAutoSpinTimer();
      stopSpinSound();
      spinInFlightRef.current = false;
      setSpinRequesting(false);
      setSpinning(false);
      if (opts?.stopAuto) {
        setAutoSpin(false);
        autoSpinRef.current = false;
        setAutoSpinToast(null);
      }
    },
    [stopPendingWheelSpin, clearAutoSpinTimer, stopSpinSound],
  );

  const spin = useCallback(async (opts?: { fromAuto?: boolean }) => {
    const fromAuto = opts?.fromAuto === true;
    if (fromAuto && !autoSpinRef.current) return;
    if (previewMode) {
      setError(t("Превью — кручение рулетки отключено"));
      return;
    }
    if (!selectedSub) {
      setError(t("Нет подписки для игры."));
      return;
    }
    if (spinInFlightRef.current) {
      if (fromAuto && autoSpinRef.current) {
        clearAutoSpinTimer();
        autoSpinTimerRef.current = window.setTimeout(() => {
          autoSpinTimerRef.current = 0;
          void spinRef.current?.({ fromAuto: true });
        }, 320);
      }
      return;
    }
    if (ticketCount <= 0 || activePrizes.length === 0) {
      if (fromAuto) resetSpinState({ stopAuto: true });
      return;
    }

    spinInFlightRef.current = true;
    setWinnerIndex(null);
    setWinnerSlotIndex(null);
    setStageWinFlash(false);
    setError(null);
    setSpinRequesting(true);
    setSpinning(false);
    triggerTgHaptic("light");
    if (fromAuto) {
      setAutoSpinToast(t("Автопрокрутка… билетов: {count}", { count: ticketCount }));
    }

    const abort = new AbortController();
    activeAbortRef.current = abort;
    let timedOut = false;
    const abortTimer = window.setTimeout(() => {
      timedOut = true;
      abort.abort();
    }, SPIN_API_TIMEOUT_MS);

    try {
      const result = await withTimeout(
        spinMySubRoulette(initData, selectedSub.id, { signal: abort.signal }),
        SPIN_API_TIMEOUT_MS + 500,
        t("Сервер не ответил вовремя. Попробуйте ещё раз."),
        abort.signal,
      );
      window.clearTimeout(abortTimer);
      if (activeAbortRef.current === abort) activeAbortRef.current = null;
      if (!isMountedRef.current) return;

      let idx = Math.max(0, Math.min(activePrizes.length - 1, result.prize_index ?? 0));
      if (result.prize?.id) {
        const found = activePrizes.findIndex((p) => p.id === result.prize!.id);
        if (found >= 0) idx = found;
      }
      const prizeDto = result.prize ?? activePrizes[idx];
      const prize = prizeDto ? toDisplayPrize(prizeDto) : catalog[idx]!;
      const lose = isRouletteLosePrize(prize);

      // Запускаем ровно SPIN_MS анимацию и звук синхронно — каждый прокрут всегда одинаковый по времени.
      setSpinRequesting(false);
      setSpinning(true);
      stopSpinSound();
      stopSoundRef.current = playRouletteSpinSound(SPIN_MS);

      if (uiModeRef.current === "case") {
        const viewportW = caseViewportRef.current?.clientWidth || 320;
        const n = activePrizes.length;
        // Бесшовно возвращаем стартовую позицию в домашний цикл — впереди всегда полный запас ленты
        const startOff = wrapCaseOffsetToIdle(caseOffsetRef.current, n, viewportW);
        caseOffsetRef.current = startOff;
        applyCaseTransform(startOff);
        const jitter = (Math.random() - 0.5) * 0.22;
        const finalOffset = caseSpinTargetOffset(startOff, idx, n, viewportW, CASE_SPIN_CYCLES, jitter);
        await animateCaseToFinal(finalOffset, SPIN_MS, viewportW);
        const settled = wrapCaseOffsetToIdle(finalOffset, n, viewportW);
        caseOffsetRef.current = settled;
        setCaseOffset(settled);
        applyCaseTransform(settled);
        setWinnerSlotIndex(caseSlotAtOffset(settled, viewportW));
      } else {
        const finalRotation = rotationForPrizeIndex(
          rotationRef.current,
          idx,
          activePrizes.length,
          WHEEL_SPIN_TURNS,
        );
        await animateWheelToFinal(finalRotation, SPIN_MS, activePrizes.length);
      }

      const appliedTitle = result.spin?.prize_title?.trim();
      const appliedMessage = result.spin?.prize_display_message?.trim();
      const remaining = result.tickets_remaining ?? Math.max(0, ticketCount - 1);
      const spinId = result.spin?.id;

      stopSpinSound();
      spinInFlightRef.current = false;
      setSpinning(false);
      setWinnerIndex(idx);
      triggerTgHaptic(lose ? "lose" : "win");
      if (!lose) {
        setStageWinFlash(true);
        window.setTimeout(() => setStageWinFlash(false), 1500);
      }
      setLocalTickets(remaining);
      patchSelectedSub({ tickets: remaining });
      if (result.gb_piggy) applyPiggyFromResult(result.gb_piggy);
      if (spinId) {
        void notifyMySubRouletteSpin(initData, spinId).catch(() => undefined);
      }
      const keepAuto = autoSpinRef.current;
      if (!lose) playRouletteWinChime();
      if (!keepAuto) {
        setWinModal({
          prize,
          lose,
          winText: lose
            ? getRouletteLoseMessage(lang)
            : appliedMessage
              ? appliedTitle || t("+7 дней в подарок")
              : prizeDto?.win_text ?? getPrizeFullTitle(prize, lang),
          winSub: lose
            ? t("Билет списан. Попробуйте ещё раз")
            : appliedMessage ?? t("Приз уже начислен в вашу подписку"),
        });
      } else if (appliedMessage && prize.type === "traffic_gb") {
        setAutoSpinToast(t("+{gb} ГБ в копилку · билетов: {count}", { gb: prize.value ?? 0, count: remaining }));
      } else {
        setAutoSpinToast(t("Билетов осталось: {count}", { count: remaining }));
      }
      onRefreshProfile();
      if (keepAuto && remaining > 0) {
        clearAutoSpinTimer();
        autoSpinTimerRef.current = window.setTimeout(() => {
          autoSpinTimerRef.current = 0;
          void spinRef.current?.({ fromAuto: true });
        }, 450);
      } else if (keepAuto && remaining <= 0) {
        resetSpinState({ stopAuto: true });
      }
    } catch (e) {
      window.clearTimeout(abortTimer);
      if (activeAbortRef.current === abort) activeAbortRef.current = null;
      abort.abort();
      if (!isMountedRef.current) return;
      resetSpinState({ stopAuto: fromAuto });
      if (timedOut || (e instanceof DOMException && e.name === "AbortError")) {
        setError(t("Сервер не ответил вовремя. Попробуйте ещё раз."));
      } else {
        setError(formatClientError(e));
      }
      // Синхронизируем баланс билетов на случай, если сервер успел обработать запрос до обрыва
      onRefreshProfile();
    }
  }, [
    ticketCount,
    activePrizes,
    initData,
    onRefreshProfile,
    catalog,
    applyPiggyFromResult,
    patchSelectedSub,
    selectedSub,
    animateWheelToFinal,
    animateCaseToFinal,
    applyCaseTransform,
    clearAutoSpinTimer,
    resetSpinState,
    previewMode,
    t,
    lang,
  ]);

  useEffect(() => {
    spinRef.current = spin;
  }, [spin]);

  const requestSpin = useCallback(() => {
    if (previewMode) {
      setError(t("Превью — кручение рулетки отключено"));
      return;
    }
    if (autoSpinRef.current) {
      clearAutoSpinTimer();
      setAutoSpin(false);
      autoSpinRef.current = false;
      setAutoSpinToast(null);
    }
    if (gameTab !== "wheel") {
      pendingSpinRef.current = true;
      setGameTab("wheel");
      return;
    }
    void spin();
  }, [gameTab, spin, clearAutoSpinTimer, previewMode, t]);

  const handleAutoSpinToggle = useCallback(
    (next: boolean) => {
      if (previewMode) {
        setError(t("Превью — кручение рулетки отключено"));
        return;
      }
      setAutoSpin(next);
      autoSpinRef.current = next;
      if (!next) {
        clearAutoSpinTimer();
        setAutoSpinToast(null);
      }
      if (next && !spinInFlightRef.current && ticketCount > 0) {
        void spin({ fromAuto: true });
      }
    },
    [ticketCount, spin, clearAutoSpinTimer, previewMode, t],
  );

  useEffect(() => {
    if (!pendingSpinRef.current || gameTab !== "wheel") return;
    pendingSpinRef.current = false;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        void spin();
      });
    });
  }, [gameTab, spin]);

  const buyTicketsPage =
    shopVisible && shop && selectedSub ? (
      <RouletteBuyTicketsTab
        shop={shop}
        subscriptions={subscriptions}
        selectedSubId={selectedSubId}
        setSelectedSubId={setSelectedSubId}
        selectedSub={selectedSub}
        ticketCount={ticketCount}
        maxBuyTicketsDays={maxBuyTicketsDays}
        minTickets={minTickets}
        previewMode={previewMode}
        openBuyModal={openBuyModal}
        setTicketsHelpOpen={setTicketsHelpOpen}
      />
    ) : null;

  return (
    <div className="roulette-game">
      {shopVisible ? (
        <div className="roulette-game__tabs" role="tablist" aria-label={t("Раздел игры")}>
          <button
            type="button"
            role="tab"
            aria-selected={gameTab === "wheel"}
            className={`roulette-game__tab ${gameTab === "wheel" ? "roulette-game__tab--active" : ""}`}
            onClick={() => setGameTab("wheel")}
          >
            {t("Рулетка")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={gameTab === "buy"}
            className={`roulette-game__tab ${gameTab === "buy" ? "roulette-game__tab--active" : ""}`}
            onClick={() => setGameTab("buy")}
          >
            {t("Купить билеты")}
          </button>
        </div>
      ) : null}

      {buyTicketsPage ? (
        <div className="roulette-game__panel" hidden={gameTab !== "buy"}>
          {buyTicketsPage}
        </div>
      ) : null}

      <div className="roulette-game__panel" hidden={gameTab === "buy"}>
      <header className="roulette-game__header">
        <div className="roulette-game__header-top">
          <div className="roulette-game__title-pill">
            <span className="roulette-game__title-icon" aria-hidden="true">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="8" width="18" height="4" rx="1" />
                <path d="M12 8v13" />
                <path d="M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7" />
                <path d="M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5" />
              </svg>
            </span>
            <h1 className="roulette-game__title-text">
              {uiMode === "case" ? t("Кейс подарков") : t("Рулетка подарков")}
            </h1>
          </div>

          <div className="roulette-game__balance-group">
            <div className="roulette-game__balance-pill" aria-label={`${ticketCount} ${ticketsWord(ticketCount, lang)}`}>
              <TicketIcon size={18} />
              <span className="roulette-game__balance-num">{ticketCount}</span>
              <span className="roulette-game__balance-word">{ticketsWord(ticketCount, lang)}</span>
            </div>
            <button
              type="button"
              className="roulette-game__help-circle"
              onClick={() => setTicketsHelpOpen(true)}
              aria-label={t("Как получить билеты?")}
              title={t("Как получить билеты?")}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
                <path d="M12 17h.01" />
              </svg>
            </button>
          </div>
        </div>

        {subscriptions.length > 1 ? (
          <div className="roulette-game__sub-picker">
            <label className="roulette-game__sub-picker-label">{t("Подписка для игры")}</label>
            <select
              className="mn-input roulette-game__sub-select"
              value={String(selectedSubId)}
              disabled={spinBusy}
              onChange={(e) => {
                const id = Number(e.target.value) || 0;
                setSelectedSubId(id);
                if (autoSpinRef.current) {
                  clearAutoSpinTimer();
                  setAutoSpin(false);
                  autoSpinRef.current = false;
                  setAutoSpinToast(null);
                }
              }}
            >
              {subscriptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {subscriptionLabel(s)} — {s.tickets} {ticketsWord(s.tickets, lang)}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </header>

      <RouletteStage
        uiMode={uiMode}
        stageWinFlash={stageWinFlash}
        winnerIndex={winnerIndex}
        winnerSlotIndex={winnerSlotIndex}
        spinning={spinning}
        spinRequesting={spinRequesting}
        caseStageRef={caseStageRef}
        caseViewportRef={caseViewportRef}
        caseTrackRef={caseTrackRef}
        caseStrip={caseStrip}
        wheelPointerRef={wheelPointerRef}
        wheelRef={wheelRef}
        wheelGradient={wheelGradient}
        activePrizes={activePrizes}
        segAngle={segAngle}
        labelRadiusPx={labelRadiusPx}
        compactLabel={compactLabel}
        lang={lang}
      />

      {error ? <div className="roulette-glass-alert roulette-glass-alert--err">{error}</div> : null}
      {autoSpinToast ? <div className="roulette-glass-alert roulette-glass-alert--ok roulette-game__autospin-toast">{autoSpinToast}</div> : null}

      {(ticketCount > 4 || autoSpin) && ticketCount > 0 ? (
        <div className="roulette-game__autospin-row">
          <div className="roulette-game__autospin-text">
            <p className="roulette-game__autospin-label">{t("Автопрокрутка")}</p>
            <p className="mn-muted">{t("Крутить автоматически, пока не кончатся билеты")}</p>
          </div>
          <label className="mn-switch">
            <input
              type="checkbox"
              checked={autoSpin}
              disabled={previewMode || (spinBusy && !autoSpin)}
              onChange={(e) => handleAutoSpinToggle(e.target.checked)}
              aria-label={t("Автопрокрутка")}
            />
            <span className="mn-switch__slider" />
          </label>
        </div>
      ) : null}

      <div className="roulette-game__actions">
        <button
          type="button"
          className="mn-btn mn-btn--primary mn-btn--full roulette-game__spin-btn"
          disabled={previewMode || spinBusy || ticketCount <= 0}
          onClick={() => {
            if (autoSpin) {
              handleAutoSpinToggle(false);
              return;
            }
            requestSpin();
          }}
        >
          {previewMode ? (
            t("Превью — спин отключён")
          ) : spinBusy ? (
            <>
              <Spinner /> {autoSpin ? t("Автокрутка…") : t("Крутим…")}
            </>
          ) : ticketCount <= 0 ? (
            t("Нет билетов")
          ) : autoSpin ? (
            t("Остановить автопрокрутку")
          ) : (
            t("Крутить рулетку")
          )}
        </button>
        {ticketCount <= 0 ? (
          <>
            <p className="mn-muted roulette-game__no-tickets-hint">{t("Билеты начисляются за покупки")}</p>
            {shopVisible ? (
              <button type="button" className="mn-btn mn-btn--secondary mn-btn--full" disabled={previewMode} onClick={() => setGameTab("buy")}>
                {t("Купить билеты за ресурсы")}
              </button>
            ) : null}
            <button type="button" className="mn-btn mn-btn--secondary mn-btn--full" disabled={previewMode} onClick={onBuyClick}>
              {t("Купить подписку и получить билеты")}
            </button>
          </>
        ) : null}
        <button type="button" className="mn-btn mn-btn--secondary mn-btn--full" onClick={() => setHistoryOpen(true)}>
          {t("Мои выигрыши")}
        </button>
      </div>

      {localPiggy ? (
        <RoulettePiggySection
          localPiggy={localPiggy}
          subscriptionsCount={subscriptions.length}
          selectedSub={selectedSub}
          previewMode={previewMode}
          piggyExchanging={piggyExchanging}
          spinBusy={spinBusy}
          onExchange={() => void exchangePiggy()}
        />
      ) : null}
      </div>

      <RouletteGameModals
        portalRoot={portalRoot}
        portalBackdropClass={portalBackdropClass}
        ticketsHelpOpen={ticketsHelpOpen}
        setTicketsHelpOpen={setTicketsHelpOpen}
        ticketsPerPurchase={ticketsPerPurchase}
        onBuyClick={onBuyClick}
        historyOpen={historyOpen}
        setHistoryOpen={setHistoryOpen}
        mergedHistory={mergedHistory}
        catalog={catalog}
        buyModalStep={buyModalStep}
        setBuyModalStep={setBuyModalStep}
        buyPaymentType={buyPaymentType}
        shop={shop}
        buySubmitting={buySubmitting}
        buyQuantity={buyQuantity}
        minTickets={minTickets}
        buyTicketCap={buyTicketCap}
        buyCost={buyCost}
        selectedSub={selectedSub}
        subscriptionsCount={subscriptions.length}
        maxBuyTicketsDays={maxBuyTicketsDays}
        buyError={buyError}
        canPayWithDays={canPayWithDays}
        canPayWithGb={canPayWithGb}
        holdDecBuyQty={holdDecBuyQty}
        holdIncBuyQty={holdIncBuyQty}
        closeBuyModal={closeBuyModal}
        confirmBuy={() => void confirmBuy()}
        buySuccess={buySuccess}
        setBuySuccess={setBuySuccess}
        winModal={winModal}
        setWinModal={setWinModal}
        ticketCount={ticketCount}
        requestSpin={requestSpin}
      />
    </div>
  );
}
