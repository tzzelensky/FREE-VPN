import { useEffect, useRef, useCallback, useLayoutEffect, useMemo, useState } from "react";
import WebAppLayoutNew, { resolvePcVariant } from "./components/WebAppLayoutNew";
import TabSwipeViews from "./components/TabSwipeViews";
import type { BottomNavHandle } from "./components/bottomNavHandle";
import { computeGameHeaderCollapse, type SwipeVisualState } from "./headerCollapse";
import InstructionModal from "./components/InstructionModal";
import MySubTabPanel from "./components/MySubTabPanel";
import PrimaryButton from "./components/PrimaryButton";
import MySubModalBackdrop from "./components/MySubModalBackdrop";
import PickSubscriptionModal from "./components/PickSubscriptionModal";
import WebAppAdminPanelModal from "./components/WebAppAdminPanelModal";
import type { MySubNavTabId, MySubWebAppController } from "./types";
import { MySubPortalProvider } from "./portalContext";
import { useWebAppAdminPanelEntry } from "./useWebAppAdminPanelEntry";
import WebAppOnboarding, {
  isOnboardingDone,
  markOnboardingDone,
  ONBOARDING_RESTART_EVENT,
} from "./components/WebAppOnboarding";
import UserSettingsModal from "./components/UserSettingsModal";
import { getVisibleSubscriptions, isExpiredTestSubscription } from "./subscriptionVisibility";
import { cacheWebAppAccent, cachedWebAppAccent, webAppAccent } from "../webAppAccents";
import {
  NEW_YEAR_PREF_EVENT,
  cacheWebAppNewYearTheme,
  resolveNewYearThemeActive,
} from "../webAppNewYear";
import {
  WebAppI18nProvider,
  cacheWebAppLanguage,
  cachedWebAppLanguage,
  useWebAppI18n,
} from "../i18n/webappI18n";
import { normalizeAppLanguage } from "../i18n/types";

type Props = { ctrl: MySubWebAppController; embedInAdmin?: boolean };

export default function MySubWebAppNew(props: Props) {
  const [portalMount, setPortalMount] = useState<HTMLElement | null>(null);
  const lang = props.ctrl.data?.settings?.language
    ? normalizeAppLanguage(props.ctrl.data.settings.language)
    : cachedWebAppLanguage();
  useEffect(() => {
    if (props.ctrl.data?.settings?.language) {
      cacheWebAppLanguage(normalizeAppLanguage(props.ctrl.data.settings.language));
    }
  }, [props.ctrl.data?.settings?.language]);
  return (
    <WebAppI18nProvider lang={lang}>
      <MySubPortalProvider root={portalMount}>
        <MySubWebAppNewBody {...props} portalMountRef={setPortalMount} />
      </MySubPortalProvider>
    </WebAppI18nProvider>
  );
}

function MySubWebAppNewBody({
  ctrl,
  embedInAdmin = false,
  portalMountRef,
}: Props & { portalMountRef: (el: HTMLDivElement | null) => void }) {
  const {
    data,
    err,
    msg,
    setMsg,
    tab,
    setTab,
    theme,
    homeSub,
    showInstruction,
    setShowInstruction,
    showWhitelistInstruction,
    setShowWhitelistInstruction,
    showPickModal,
    setShowPickModal,
    pickedSubId,
    setPickedSubId,
    copySubscription,
    bottomNavItems,
    refreshProfile,
  } = ctrl;
  const { t } = useWebAppI18n();
  const adminGate = useWebAppAdminPanelEntry(ctrl.initData, embedInAdmin || Boolean(ctrl.previewMode));
  const visibleSubscriptions = getVisibleSubscriptions(data?.subscriptions);
  const activeHomeSub =
    homeSub && !isExpiredTestSubscription(homeSub)
      ? homeSub
      : (visibleSubscriptions[0] ?? null);
  const accent = webAppAccent(data?.settings?.accent || cachedWebAppAccent() || data?.webapp_accent);
  const [newYearPrefTick, setNewYearPrefTick] = useState(0);
  useEffect(() => {
    const onPref = () => setNewYearPrefTick((n) => n + 1);
    window.addEventListener(NEW_YEAR_PREF_EVENT, onPref);
    return () => window.removeEventListener(NEW_YEAR_PREF_EVENT, onPref);
  }, []);
  useEffect(() => {
    if (typeof data?.webapp_new_year_theme === "boolean") {
      cacheWebAppNewYearTheme(data.webapp_new_year_theme);
    }
  }, [data?.webapp_new_year_theme]);
  const newYearTheme = useMemo(
    () => resolveNewYearThemeActive(data?.webapp_new_year_theme),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data?.webapp_new_year_theme, newYearPrefTick],
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const onboardingAllowed = !embedInAdmin && !ctrl.previewMode;
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [onboardingSession, setOnboardingSession] = useState(0);
  const onToastDismiss = useCallback(() => setMsg(""), [setMsg]);
  const [pcLayout, setPcLayout] = useState(false);
  const headerShellRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const headerCollapseRef = useRef(-1);
  const headerDraggingRef = useRef(false);
  const headerSnapRafRef = useRef(0);
  const headerSlotRef = useRef(1);
  const HEADER_SNAP_MS = 260;
  const navRef = useRef<BottomNavHandle | null>(null);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const pcLayoutRef = useRef(false);
  pcLayoutRef.current = pcLayout;

  useEffect(() => {
    if (embedInAdmin) return;
    const root = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = root.style.overflowX;
    const prevBodyOverflow = body.style.overflowX;
    root.style.overflowX = "hidden";
    body.style.overflowX = "hidden";
    root.setAttribute("data-mn-accent", accent.id);
    cacheWebAppAccent(accent.id);
    const pageBg = newYearTheme
      ? theme === "light"
        ? "#eef5ff"
        : "#080d1a"
      : theme === "light"
        ? "#ffffff"
        : "#0b1220";
    const prevRootBg = root.style.background;
    const prevBodyBg = body.style.background;
    if (pageBg) {
      root.style.background = pageBg;
      body.style.background = pageBg;
    }

    const tg = (
      window as unknown as {
        Telegram?: { WebApp?: { setHeaderColor?: (c: string) => void; setBackgroundColor?: (c: string) => void } };
      }
    ).Telegram?.WebApp;
    if (theme === "light") {
      root.classList.add("mysub-app-light");
      try {
        tg?.setHeaderColor?.(pageBg);
        tg?.setBackgroundColor?.(pageBg);
      } catch {
        /* ignore */
      }
    } else {
      root.classList.remove("mysub-app-light");
      try {
        tg?.setHeaderColor?.(pageBg);
        tg?.setBackgroundColor?.(pageBg);
      } catch {
        /* ignore */
      }
    }
    return () => {
      root.classList.remove("mysub-app-light");
      root.removeAttribute("data-mn-accent");
      root.style.background = prevRootBg;
      body.style.background = prevBodyBg;
      root.style.overflowX = prevHtmlOverflow;
      body.style.overflowX = prevBodyOverflow;
    };
  }, [theme, embedInAdmin, accent, newYearTheme]);

  const computeSnapLift = useCallback((collapse: number, start: number, target: number, fromCollapsedSlot: boolean) => {
    const v = Math.max(0, Math.min(1, collapse));
    if (target >= 0.98) {
      if (start <= 0.02) return v;
      const span = 1 - start;
      return span > 0.02 ? Math.max(0, (v - start) / span) : v;
    }
    if (fromCollapsedSlot && start >= 0.98) return v;
    return 0;
  }, []);

  const cancelHeaderSnap = useCallback(() => {
    if (headerSnapRafRef.current) {
      window.cancelAnimationFrame(headerSnapRafRef.current);
      headerSnapRafRef.current = 0;
    }
  }, []);

  useEffect(() => () => cancelHeaderSnap(), [cancelHeaderSnap]);

  const skipAutoOnboardingRef = useRef(false);

  useEffect(() => {
    if (!onboardingAllowed || !data) return;
    if (skipAutoOnboardingRef.current) return;
    if (isOnboardingDone(data.tg_id)) return;
    if (tab !== "home") return;
    const id = window.setTimeout(() => {
      setOnboardingSession((n) => n + 1);
      setOnboardingOpen(true);
    }, 600);
    return () => window.clearTimeout(id);
  }, [onboardingAllowed, data?.tg_id, tab]);

  useEffect(() => {
    if (!onboardingAllowed) setOnboardingOpen(false);
  }, [onboardingAllowed]);

  useEffect(() => {
    if (!onboardingAllowed) return;
    const onRestart = () => {
      skipAutoOnboardingRef.current = true;
      setOnboardingOpen(false);
      setTab("home");
      setOnboardingSession((n) => n + 1);
      window.setTimeout(() => setOnboardingOpen(true), 480);
    };
    window.addEventListener(ONBOARDING_RESTART_EVENT, onRestart);
    return () => window.removeEventListener(ONBOARDING_RESTART_EVENT, onRestart);
  }, [onboardingAllowed, setTab]);

  const toastTone = /не удалось|ошиб|failed|error|fehler|fehlgeschlagen/i.test(msg) ? "err" : "ok";
  const gameIndex = bottomNavItems.findIndex((item) => item.id === "game");
  /** Экраны вне нижнего меню: открываются отдельной страницей с кнопкой назад. */
  const innerScreen = ((): { title: string; backTo: MySubNavTabId } | null => {
    if (bottomNavItems.some((item) => item.id === tab)) return null;
    if (tab === "profile") return { title: t("Профиль"), backTo: "home" };
    if (tab === "friends") return { title: t("Друзья"), backTo: "more" };
    if (tab === "game") return { title: t("Игра"), backTo: "more" };
    if (tab === "support") return { title: t("Сообщить о проблеме"), backTo: "more" };
    return null;
  })();
  const navTab: MySubNavTabId = bottomNavItems.some((item) => item.id === tab)
    ? tab
    : tab === "profile"
      ? "home"
      : "more";
  const handleTabChange = useCallback(
    (nextTab: MySubNavTabId) => {
      if (innerScreen && innerScreen.backTo === nextTab) {
        setTab(nextTab);
        return;
      }
      if (tab === nextTab) {
        contentRef.current?.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      setTab(nextTab);
    },
    [innerScreen, setTab, tab],
  );
  const hideNav = false;
  const swipeDisabled =
    pcLayout ||
    showPickModal ||
    showInstruction ||
    showWhitelistInstruction ||
    onboardingOpen ||
    adminGate.open;
  const refreshDisabled = swipeDisabled;

  const applyHeaderVisual = useCallback(
    (
      collapse: number,
      mode: "drag" | "snap",
      snap?: { start: number; target: number; fromCollapsedSlot: boolean },
    ) => {
      const shell = headerShellRef.current;
      const content = contentRef.current;
      if (!shell) return;
      const v = Math.max(0, Math.min(1, collapse));
      headerCollapseRef.current = v;
      shell.style.setProperty("--mn-header-collapse", String(v));
      shell.setAttribute("aria-hidden", v >= 0.98 ? "true" : "false");

      if (mode === "drag") {
        headerSlotRef.current = 1;
        shell.classList.add("is-header-dragging");
        shell.style.setProperty("--mn-header-slot", "1");
        content?.classList.remove("is-header-lifting");
        content?.style.removeProperty("--mn-header-lift");
        return;
      }

      headerSlotRef.current = 1;
      shell.classList.add("is-header-dragging");
      shell.style.setProperty("--mn-header-slot", "1");
      content?.classList.add("is-header-lifting");
      const lift = snap ? computeSnapLift(v, snap.start, snap.target, snap.fromCollapsedSlot) : v;
      content?.style.setProperty("--mn-header-lift", String(lift));
    },
    [computeSnapLift],
  );

  const finishHeaderSnap = useCallback(
    (target: number) => {
      cancelHeaderSnap();
      const shell = headerShellRef.current;
      const content = contentRef.current;
      if (!shell) return;

      const slot = target >= 0.98 ? 0 : 1;
      headerCollapseRef.current = target;
      headerSlotRef.current = slot;
      shell.style.setProperty("--mn-header-collapse", String(target));
      shell.style.setProperty("--mn-header-slot", String(slot));
      shell.setAttribute("aria-hidden", target >= 0.98 ? "true" : "false");
      shell.classList.remove("is-header-dragging");
      content?.classList.remove("is-header-lifting");
      content?.style.removeProperty("--mn-header-lift");
    },
    [cancelHeaderSnap],
  );

  const easeHeaderSnap = useCallback((t: number) => {
    const u = 1 - t;
    return 1 - u * u * u;
  }, []);

  const animateHeaderSnap = useCallback(
    (forceTab: MySubNavTabId, onComplete?: () => void) => {
      const target = forceTab === "game" ? 1 : 0;
      const start = headerCollapseRef.current < 0 ? target : headerCollapseRef.current;

      const done = () => {
        finishHeaderSnap(target);
        requestAnimationFrame(() => onComplete?.());
      };

      if (Math.abs(target - start) < 0.02) {
        done();
        return;
      }

      cancelHeaderSnap();

      const fromCollapsedSlot = headerSlotRef.current < 0.02;
      const snap = { start, target, fromCollapsedSlot };

      // С игры: слот схлопнут — разворачиваем shell + lift до первого кадра, иначе рывок.
      if (target < start && fromCollapsedSlot) {
        applyHeaderVisual(start, "snap", snap);
      }

      const t0 = performance.now();
      const tick = (now: number) => {
        const t = Math.min(1, (now - t0) / HEADER_SNAP_MS);
        applyHeaderVisual(start + (target - start) * easeHeaderSnap(t), "snap", snap);
        if (t < 1) {
          headerSnapRafRef.current = window.requestAnimationFrame(tick);
          return;
        }
        done();
      };
      headerSnapRafRef.current = window.requestAnimationFrame(tick);
    },
    [HEADER_SNAP_MS, applyHeaderVisual, cancelHeaderSnap, easeHeaderSnap, finishHeaderSnap],
  );

  const applyHeaderSettled = useCallback(
    (instant: boolean, forceTab?: MySubNavTabId) => {
      const tabId = forceTab ?? tabRef.current;
      const target = pcLayoutRef.current ? 0 : tabId === "game" ? 1 : 0;
      if (instant || pcLayoutRef.current) {
        finishHeaderSnap(target);
        return;
      }
      animateHeaderSnap(tabId);
    },
    [animateHeaderSnap, finishHeaderSnap],
  );

  const applyHeaderCollapse = useCallback(
    (visual: SwipeVisualState | null, dragging: boolean) => {
      if (pcLayoutRef.current) return;
      const shell = headerShellRef.current;
      if (!shell) return;

      headerDraggingRef.current = dragging;

      if (!dragging || !visual || visual.pageWidth <= 0 || visual.dragPx === 0) {
        return;
      }

      cancelHeaderSnap();

      const collapse = computeGameHeaderCollapse(gameIndex, tabRef.current, visual);
      const rounded = Math.max(0, Math.min(1, collapse));
      if (Math.abs(rounded - headerCollapseRef.current) < 0.004 && shell.classList.contains("is-header-dragging")) {
        return;
      }

      applyHeaderVisual(rounded, "drag");
    },
    [applyHeaderVisual, cancelHeaderSnap, gameIndex],
  );

  const onSwipeVisual = useCallback(
    (visual: SwipeVisualState) => {
      applyHeaderCollapse(visual, true);
    },
    [applyHeaderCollapse],
  );

  const onSwipeEnd = useCallback(() => {
    headerDraggingRef.current = false;
  }, []);

  const onTabTransitionStart = useCallback(
    (toIndex: number, fromIndex: number, onComplete?: () => void) => {
      if (pcLayoutRef.current) {
        onComplete?.();
        return;
      }
      const gameIdx = gameIndex;
      const id = bottomNavItems[toIndex]?.id;
      if (!id) {
        onComplete?.();
        return;
      }

      const involvesGame = gameIdx >= 0 && (toIndex === gameIdx || fromIndex === gameIdx);
      const snapBack = toIndex === fromIndex;
      if (involvesGame || snapBack) {
        animateHeaderSnap(id, onComplete);
        return;
      }
      onComplete?.();
    },
    [animateHeaderSnap, bottomNavItems, gameIndex],
  );

  useLayoutEffect(() => {
    applyHeaderSettled(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pcLayout]);

  const effectiveCtrl = useMemo(
    () => ({
      ...ctrl,
      onboardingOpen,
    }),
    [ctrl, onboardingOpen],
  );

  const pcVariant = resolvePcVariant(data?.webapp_desktop_layout);
  const splitMasterActive = pcLayout && pcVariant === 3;
  const effectiveBottomNavItems = useMemo(
    () => (splitMasterActive ? bottomNavItems.filter((item) => item.id !== "home") : bottomNavItems),
    [bottomNavItems, splitMasterActive],
  );
  const effectiveTab: MySubNavTabId = splitMasterActive && tab === "home" ? "subscription" : tab;

  const renderPanel = useCallback((id: MySubNavTabId) => <MySubTabPanel id={id} ctrl={effectiveCtrl} />, [effectiveCtrl]);

  if (err && !data) {
    const isMaintenance =
      err.includes("panel_disabled") ||
      err.includes("временно недоступен") ||
      err.includes("технические работы") ||
      err.includes("503");

    if (isMaintenance) {
      return (
        <div className="mn-app mn-app--dark mn-maintenance-screen">
          <div className="mn-maintenance-card">
            <div className="mn-maintenance-shield">
              <svg width="52" height="52" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                <path d="M12 8v4" />
                <path d="M12 16h.01" />
              </svg>
            </div>
            <h2 className="mn-maintenance-title">{t("Сервис временно недоступен")}</h2>
            <p className="mn-maintenance-desc">
              {t("В данный момент проводятся плановые технические работы. Приносим извинения за временные неудобства. Пожалуйста, возвращайтесь позже.")}
            </p>
            <div className="mn-maintenance-badge">
              <span className="mn-maintenance-dot" />
              {t("Техническое обслуживание")}
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="mn-app mn-app--light">
        <div className="mn-app__content">
          <div className="mn-error">{err}</div>
        </div>
      </div>
    );
  }

  if (!data) {
    return null;
  }

  return (
    <>
      <WebAppLayoutNew
        theme={theme}
        accent={accent.id}
        data={data}
        subscription={activeHomeSub}
        tab={effectiveTab}
        navTab={splitMasterActive && navTab === "home" ? "subscription" : navTab}
        headerShellRef={headerShellRef}
        contentRef={contentRef}
        hideNav={hideNav}
        toast={msg}
        toastTone={toastTone}
        onToastDismiss={onToastDismiss}
        navItems={effectiveBottomNavItems}
        onTabChange={handleTabChange}
        onRefresh={embedInAdmin ? undefined : refreshProfile}
        refreshDisabled={embedInAdmin ? true : refreshDisabled}
        navRef={navRef}
        portalMountRef={portalMountRef}
        adminNameHold={embedInAdmin || Boolean(ctrl.previewMode) ? undefined : adminGate.nameHold}
        onOpenSettings={() => setSettingsOpen(true)}
        onPcLayoutChange={setPcLayout}
        pcVariant={pcVariant}
        ctrl={effectiveCtrl}
        newYearTheme={newYearTheme}
        embedInAdmin={embedInAdmin}
      >
        {innerScreen ? (
          <div className="mn-inner-screen">
            <button type="button" className="mn-inner-screen__back" onClick={() => setTab(innerScreen.backTo)}>
              <span aria-hidden>←</span>
              {innerScreen.title}
            </button>
            <MySubTabPanel id={tab} ctrl={ctrl} />
          </div>
        ) : (
          <TabSwipeViews
            items={effectiveBottomNavItems}
            active={effectiveTab}
            onChange={setTab}
            disabled={swipeDisabled}
            navRef={navRef}
            gameIndex={gameIndex}
            onVisualUpdate={onSwipeVisual}
            onSwipeEnd={onSwipeEnd}
            onTabTransitionStart={onTabTransitionStart}
            renderPanel={renderPanel}
          />
        )}
      </WebAppLayoutNew>

      <WebAppOnboarding
        key={onboardingSession}
        open={onboardingOpen}
        hasDevicesTab={bottomNavItems.some((item) => item.id === "devices")}
        hasSubUrl={Boolean(activeHomeSub?.subscription_url?.trim())}
        theme={theme}
        accentId={accent.id}
        onFinish={() => {
          setOnboardingOpen(false);
          if (data) markOnboardingDone(data.tg_id);
        }}
      />

      <UserSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        ctrl={ctrl}
      />

      <WebAppAdminPanelModal
        open={adminGate.open}
        busy={adminGate.busy}
        theme={theme}
        needsCode={adminGate.needsCode}
        code={adminGate.code}
        codeError={adminGate.codeError}
        onCodeChange={adminGate.setCode}
        onConfirm={() => void adminGate.confirm()}
        onCancel={adminGate.cancel}
      />

      <InstructionModal
        open={showInstruction}
        onClose={() => setShowInstruction(false)}
        theme={theme}
        copyUrl={activeHomeSub?.subscription_url}
        onCopyLink={activeHomeSub ? () => void copySubscription(activeHomeSub.subscription_url) : undefined}
      />

      {showWhitelistInstruction && data.whitelist?.instruction ? (
        <MySubModalBackdrop open theme={theme} onClose={() => setShowWhitelistInstruction(false)}>
          <div className="mn-modal" onClick={(e) => e.stopPropagation()}>
            <div className="mn-modal__head">
              <h2>{data.whitelist.instruction.title || t("Как обновить подписку")}</h2>
              <button type="button" className="mn-modal__close" onClick={() => setShowWhitelistInstruction(false)}>
                ×
              </button>
            </div>
            <div className="mn-modal__body">
              {data.whitelist.instruction.photo_url ? (
                <img src={data.whitelist.instruction.photo_url} alt="" className="mn-modal__photo" />
              ) : null}
              <p className="mn-muted" style={{ whiteSpace: "pre-wrap" }}>
                {data.whitelist.instruction.text}
              </p>
            </div>
            <div className="mn-modal__foot">
              <PrimaryButton fullWidth onClick={() => setShowWhitelistInstruction(false)}>
                {t("Понятно")}
              </PrimaryButton>
            </div>
          </div>
        </MySubModalBackdrop>
      ) : null}

      <PickSubscriptionModal
        open={showPickModal}
        theme={theme}
        subscriptions={visibleSubscriptions}
        pickedSubId={pickedSubId}
        onPick={setPickedSubId}
        onClose={() => setShowPickModal(false)}
        onConfirm={() => {
          const sub = visibleSubscriptions.find((s) => s.id === pickedSubId);
          if (sub) void copySubscription(sub.subscription_url);
          setShowPickModal(false);
        }}
      />
    </>
  );
}
