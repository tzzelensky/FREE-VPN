import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import BottomNavNew from "./BottomNavNew";
import type { BottomNavHandle } from "./bottomNavHandle";
import { useWebAppI18n } from "../../i18n/webappI18n";
import PullToRefresh from "./PullToRefresh";
import UserHeaderNew from "./UserHeaderNew";
import Toast from "./Toast";
import HomeTabNew from "../tabs/HomeTabNew";
import type { MySubProfileDto } from "../../api";
import type { MySubNavTabId, MySubTheme, MySubWebAppController } from "../types";
import type { NameHoldBinding } from "../useWebAppAdminPanelEntry";
import type { WebAppAccentId } from "../../webAppAccents";
import NewYearSnowOverlay from "./NewYearSnowOverlay";

const PC_MIN_WIDTH = 740;

export type PcLayoutVariant = 1 | 2 | 3 | 4;

export function resolvePcVariant(fromDto?: number): PcLayoutVariant {
  if (typeof window !== "undefined") {
    try {
      const q = Number(new URLSearchParams(window.location.search).get("pc_variant"));
      if (q === 1 || q === 2 || q === 3 || q === 4) return q;
    } catch {
      /* ignore */
    }
  }
  if (fromDto === 1 || fromDto === 2 || fromDto === 3 || fromDto === 4) return fromDto;
  return 1;
}

type NavItem = {
  id: MySubNavTabId;
  label: string;
  icon: ReactNode;
};

type Props = {
  theme: MySubTheme;
  accent?: WebAppAccentId;
  data: MySubProfileDto;
  subscription: MySubProfileDto["subscriptions"][number] | null;
  tab: MySubNavTabId;
  /** Подсветка нижнего меню, если открыт внутренний экран. */
  navTab?: MySubNavTabId;
  hideNav?: boolean;
  toast?: string;
  toastTone?: "ok" | "err";
  onToastDismiss?: () => void;
  navItems: NavItem[];
  onTabChange: (tab: MySubNavTabId) => void;
  onRefresh?: () => Promise<void>;
  refreshDisabled?: boolean;
  navRef?: React.RefObject<BottomNavHandle | null>;
  headerShellRef?: React.MutableRefObject<HTMLDivElement | null>;
  contentRef?: React.MutableRefObject<HTMLDivElement | null>;
  portalMountRef?: (el: HTMLDivElement | null) => void;
  adminNameHold?: NameHoldBinding;
  onOpenSettings?: () => void;
  onPcLayoutChange?: (pc: boolean) => void;
  pcVariant?: PcLayoutVariant;
  ctrl?: MySubWebAppController;
  newYearTheme?: boolean;
  embedInAdmin?: boolean;
  children: ReactNode;
};

export default function WebAppLayoutNew({
  theme,
  accent,
  data,
  subscription,
  tab,
  navTab,
  hideNav,
  toast,
  toastTone = "ok",
  onToastDismiss,
  navItems,
  onTabChange,
  onRefresh,
  refreshDisabled,
  navRef: navRefProp,
  headerShellRef,
  contentRef,
  portalMountRef,
  adminNameHold,
  onOpenSettings,
  onPcLayoutChange,
  pcVariant: pcVariantProp,
  ctrl,
  newYearTheme = false,
  embedInAdmin = false,
  children,
}: Props) {
  const { t } = useWebAppI18n();
  const navRefLocal = useRef<BottomNavHandle | null>(null);
  const navRef = navRefProp ?? navRefLocal;
  const headerShellLocalRef = useRef<HTMLDivElement | null>(null);
  const contentLocalRef = useRef<HTMLDivElement | null>(null);
  const appRef = useRef<HTMLDivElement | null>(null);
  const [pc, setPc] = useState(false);
  const pcVariant = pcVariantProp ?? resolvePcVariant(data.webapp_desktop_layout);

  const bindHeaderShell = (el: HTMLDivElement | null) => {
    headerShellLocalRef.current = el;
    if (headerShellRef) headerShellRef.current = el;
  };

  const bindContent = (el: HTMLDivElement | null) => {
    contentLocalRef.current = el;
    if (contentRef) contentRef.current = el;
  };

  useLayoutEffect(() => {
    const el = appRef.current;
    if (!el) return;
    const apply = (width: number) => {
      const next = width >= PC_MIN_WIDTH;
      setPc((prev) => (prev === next ? prev : next));
      onPcLayoutChange?.(next);
    };
    apply(el.getBoundingClientRect().width);
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width ?? el.getBoundingClientRect().width;
      apply(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [onPcLayoutChange]);

  useEffect(() => {
    onPcLayoutChange?.(pc);
  }, [pc, onPcLayoutChange]);

  useLayoutEffect(() => {
    const shell = headerShellLocalRef.current;
    if (!shell) return;
    const inner = shell.querySelector(".mn-user-header") as HTMLElement | null;
    if (!inner) return;
    const h = `${inner.offsetHeight}px`;
    shell.style.setProperty("--mn-header-max", h);
    contentLocalRef.current?.style.setProperty("--mn-header-max", h);
  }, [data.name, data.avatar_url, subscription?.id, subscription?.stats.subscription_active, pc]);

  const isSplitMaster = pc && pcVariant === 3 && Boolean(ctrl);
  const isTopBarNav = pc && (pcVariant === 3 || pcVariant === 4);
  const isSidebarNav = pc && pcVariant === 2;

  const content = (
    <>
      <div className="mn-app__bg" aria-hidden />
      <div ref={bindContent} className="mn-app__content">
        <div ref={bindHeaderShell} className="mn-user-header-shell">
          <UserHeaderNew
            data={data}
            subscription={subscription}
            onOpenProfile={onOpenSettings}
            adminNameHold={adminNameHold}
          />
          {isTopBarNav && !hideNav ? (
            <BottomNavNew
              ref={navRef as React.Ref<BottomNavHandle>}
              items={navItems}
              active={navTab ?? tab}
              onChange={onTabChange}
              sidebar
              newYearTheme={newYearTheme}
            />
          ) : null}
        </div>
        {isSplitMaster && ctrl ? (
          <div className="mn-pc-split-shell">
            <aside className="mn-pc-split-master" aria-label={t("Активная подписка")}>
              <HomeTabNew ctrl={ctrl} />
            </aside>
            <main className="mn-main mn-pc-split-detail">{children}</main>
          </div>
        ) : (
          <main className="mn-main">{children}</main>
        )}
      </div>
    </>
  );

  const usePtr = Boolean(onRefresh) && !pc;

  return (
    <div
      ref={appRef}
      data-mn-accent={accent}
      data-pc-variant={pc ? pcVariant : undefined}
      className={`mn-app mn-app--${theme} mn-app-${theme} mn-app--v2${theme === "light" ? " mn-app--light mn-app-light mysub-wrap--light" : " mn-app--dark mn-app-dark"}${newYearTheme ? " mn-app--new-year" : ""}${pc ? ` mn-app--pc mn-app--pc-v${pcVariant}` : ""}${hideNav ? " mn-app--hide-nav" : ""}`}
    >
      <NewYearSnowOverlay active={Boolean(newYearTheme)} embedInAdmin={embedInAdmin} />
      {usePtr ? (
        <PullToRefresh onRefresh={onRefresh!} disabled={refreshDisabled}>
          {content}
        </PullToRefresh>
      ) : (
        content
      )}
      {!hideNav && !isTopBarNav ? (
        <BottomNavNew
          ref={navRef as React.Ref<BottomNavHandle>}
          items={navItems}
          active={navTab ?? tab}
          onChange={onTabChange}
          sidebar={isSidebarNav}
          newYearTheme={newYearTheme}
        />
      ) : null}
      {toast && onToastDismiss ? <Toast message={toast} tone={toastTone} onDismiss={onToastDismiss} /> : null}
      <div ref={portalMountRef} className="mn-portal-mount" aria-hidden="true" />
    </div>
  );
}
