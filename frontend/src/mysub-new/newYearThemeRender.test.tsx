import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-dom")>();
  return {
    ...actual,
    createPortal: (node: ReactNode) => node,
  };
});
import NewYearSnowOverlay from "./components/NewYearSnowOverlay";
import NewYearGarland from "./components/NewYearGarland";
import BottomNavNew from "./components/BottomNavNew";
import MySubLoadingScreen from "./components/MySubLoadingScreen";
import WebAppLayoutNew from "./components/WebAppLayoutNew";
import UserSettingsModal from "./components/UserSettingsModal";
import AppearanceTab from "../components/panel-settings/tabs/AppearanceTab";
import type { PanelSettings } from "../panelSettingsTypes";
import type { MySubProfileDto } from "../api";
import type { MySubWebAppController } from "./types";
import { settingDomId } from "../panelSettingsSearchCatalog";
import {
  cacheWebAppNewYearTheme,
  cachedWebAppNewYearTheme,
  isUserNewYearDisabled,
  resolveNewYearThemeActive,
  setUserNewYearDisabled,
} from "../webAppNewYear";

function makeDraft(webAppNewYearTheme: boolean): PanelSettings {
  return {
    panel: {
      title: "PANEL",
      subtitle: "VPN",
      avatarPath: null,
      brandName: "PANEL",
      telegramFooter: "",
      shopReviewKeyword: "",
      subscriptionBanner: {
        enabled: false,
        text: "",
        whitelistText: "",
        telegramUrl: "",
        telegramLinkText: "",
      },
      whitelistOffer: { enabled: false, text: "" },
      decoyShop: {
        title: "",
        brand: "",
        tagline: "",
        intro: [],
        items: [],
        note: "",
        footer: "",
      },
    },
    ui: {
      theme: "dark",
      language: "ru",
      accentColor: "blue",
      showHints: true,
      timezone: "Europe/Moscow",
      webAppPreviewEnabled: true,
      webAppDesktopFullscreen: false,
      webAppDesktopLayout: 1,
      webAppNewDesign: true,
      webAppAccent: "crimson",
      webAppNewYearTheme,
      showUserTraffic: true,
      showOnlineStatus: true,
      advancedProtocolSettings: false,
    },
    sections: {
      servers: true,
      users: true,
      logs: true,
      subscription_shop: true,
      communications: true,
      statistics: true,
      support_appeals: true,
      referral_program: true,
      promo_codes: true,
      config_vault: true,
      device_limit: true,
      webapp: true,
    } as PanelSettings["sections"],
    telegram: {
      adminIds: [],
      login2faEnabled: false,
      webAppAdminPanelEnabled: true,
      buttonColors: {} as PanelSettings["telegram"]["buttonColors"],
      aiAssistantEnabled: false,
      geminiModel: "gemini-2.5-flash",
      geminiHttpsProxy: "",
    },
    security: {
      rknCheckEnabled: true,
      maskSecrets: true,
      confirmDangerousActions: true,
      autoLogoutMinutes: null,
      manualTrafficAdjust: false,
      trafficFillEnabled: false,
      panelAccessPath: "",
      panelDisabled: false,
    },
    vpnDisplay: { serverOrder: [], entryOrder: [] },
    aiAgents: {
      deepseekModel: "deepseek-chat",
      deepseekBaseUrl: "https://api.deepseek.com",
      deepseekPrompt: "",
    },
    updatedAt: 0,
  };
}

describe("New Year theme (Frosted Glass Winter Night) components", () => {
  it("renders NewYearSnowOverlay only when active and supports embedInAdmin", () => {
    expect(renderToStaticMarkup(<NewYearSnowOverlay active={false} />)).toBe("");

    const fullHtml = renderToStaticMarkup(<NewYearSnowOverlay active />);
    expect(fullHtml).toContain("mn-ny-snow");
    expect(fullHtml).not.toContain("mn-ny-snow--embedded");
    expect(fullHtml).toContain("mn-ny-flake--dot");
    expect(fullHtml).toContain("mn-ny-flake--crystal");

    const embeddedHtml = renderToStaticMarkup(<NewYearSnowOverlay active embedInAdmin />);
    expect(embeddedHtml).toContain("mn-ny-snow--embedded");
  });

  it("renders NewYearGarland only when active", () => {
    expect(renderToStaticMarkup(<NewYearGarland active={false} />)).toBe("");

    const html = renderToStaticMarkup(<NewYearGarland active />);
    expect(html).toContain("mn-ny-garland");
    expect(html).toContain("mn-ny-bulb--gold");
    expect(html).toContain("mn-ny-bulb--ice");
  });

  it("renders garland inside BottomNavNew when newYearTheme is true", () => {
    const items = [
      { id: "home" as const, label: "Главная", icon: <span /> },
      { id: "subscription" as const, label: "Магазин", icon: <span /> },
    ];

    const offHtml = renderToStaticMarkup(
      <BottomNavNew items={items} active="home" onChange={() => {}} newYearTheme={false} />,
    );
    expect(offHtml).not.toContain("mn-ny-garland");

    const onHtml = renderToStaticMarkup(
      <BottomNavNew items={items} active="home" onChange={() => {}} newYearTheme />,
    );
    expect(onHtml).toContain("mn-ny-garland");
  });

  it("renders New Year styling and snow in MySubLoadingScreen when newYearTheme is true", () => {
    const offHtml = renderToStaticMarkup(<MySubLoadingScreen theme="dark" newYearTheme={false} />);
    expect(offHtml).not.toContain("mysub-loading-screen--new-year");
    expect(offHtml).not.toContain("mn-ny-snow");

    const onHtml = renderToStaticMarkup(
      <MySubLoadingScreen theme="dark" newYearTheme embedInAdmin />,
    );
    expect(onHtml).toContain("mysub-loading-screen--new-year");
    expect(onHtml).toContain("mn-ny-snow--embedded");
  });

  it("renders webAppNewYearTheme toggle in AppearanceTab", () => {
    const offHtml = renderToStaticMarkup(
      <AppearanceTab draft={makeDraft(false)} patchDraft={() => {}} />,
    );
    expect(offHtml).toContain(settingDomId("webAppNewYearTheme"));
    expect(offHtml).toContain("Новогодняя тема WebApp");

    const onHtml = renderToStaticMarkup(
      <AppearanceTab draft={makeDraft(true)} patchDraft={() => {}} />,
    );
    expect(onHtml).toContain("toggle ios-switch on");
  });

  it("renders WebAppLayoutNew with mn-app--new-year and snow outside PullToRefresh", () => {
    const profile = {
      tg_id: 123,
      name: "Test",
      stats_html: "",
      subscriptions: [],
      device_limit: { enabled: false, default_limit: 0, max_slots: 0, slot_price_rub: 0 },
      payment_url: "",
      plans: [],
      topup_plans: [],
      webapp_desktop_layout: 1,
      webapp_new_year_theme: true,
    } as unknown as MySubProfileDto;
    const items = [
      { id: "home" as const, label: "Главная", icon: <span /> },
      { id: "subscription" as const, label: "Магазин", icon: <span /> },
    ];
    const html = renderToStaticMarkup(
      <WebAppLayoutNew
        theme="dark"
        accent="blue"
        data={profile}
        subscription={null}
        tab="home"
        navItems={items}
        onTabChange={() => {}}
        onRefresh={async () => {}}
        newYearTheme
        embedInAdmin
      >
        <div className="mn-card">card</div>
      </WebAppLayoutNew>,
    );
    expect(html).toContain("mn-app--new-year");
    expect(html).toContain("mn-ny-snow--embedded");
    // Snow overlay must be rendered before PullToRefresh (.mn-ptr) as a direct child of .mn-app
    const snowIdx = html.indexOf("mn-ny-snow");
    const ptrIdx = html.indexOf("mn-ptr");
    expect(snowIdx).toBeGreaterThan(-1);
    expect(ptrIdx).toBeGreaterThan(snowIdx);
  });

  it("renders local New Year toggle in UserSettingsModal only when global webapp_new_year_theme is enabled", () => {
    const makeCtrl = (enabled: boolean) =>
      ({
        data: {
          tg_id: 123,
          name: "Test",
          subscriptions: [],
          webapp_new_year_theme: enabled,
        } as unknown as MySubProfileDto,
        theme: "dark",
        applyMySubTheme: () => {},
        initData: "",
        setData: () => {},
      }) as unknown as MySubWebAppController;

    const offHtml = renderToStaticMarkup(
      <UserSettingsModal open onClose={() => {}} ctrl={makeCtrl(false)} />,
    );
    expect(offHtml).not.toContain("Новогодний режим");
    expect(offHtml).not.toContain("mn-settings-footer");

    const onHtml = renderToStaticMarkup(
      <UserSettingsModal open onClose={() => {}} ctrl={makeCtrl(true)} />,
    );
    expect(onHtml).not.toContain("Новогодний режим");
    expect(onHtml).not.toContain("mn-settings-footer");
    expect(onHtml).toContain("mn-settings-accent-grid");
  });
});

describe("webAppNewYear cache & user opt-out helpers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("caches global flag and respects local user opt-out", () => {
    const makeStorage = () => {
      const store = new Map<string, string>();
      return {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      };
    };
    vi.stubGlobal("localStorage", makeStorage());
    vi.stubGlobal("sessionStorage", makeStorage());

    expect(cachedWebAppNewYearTheme()).toBe(false);
    cacheWebAppNewYearTheme(true);
    expect(cachedWebAppNewYearTheme()).toBe(true);
    expect(resolveNewYearThemeActive(undefined)).toBe(true);
    expect(resolveNewYearThemeActive(false)).toBe(false);

    setUserNewYearDisabled(true);
    expect(isUserNewYearDisabled()).toBe(true);
    expect(resolveNewYearThemeActive(true)).toBe(true);

    setUserNewYearDisabled(false);
    expect(isUserNewYearDisabled()).toBe(false);
    expect(resolveNewYearThemeActive(true)).toBe(true);
  });
});
