import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import HomePage from "./HomePage";
import ServersPage from "./ServersPage";
import ConfigVaultPage from "./ConfigVaultPage";
import WhitelistVaultPage from "./WhitelistVaultPage";
import CascadeServersPage from "./CascadeServersPage";
import CommunicationsPage from "./CommunicationsPage";
import DailyGiftPage from "./DailyGiftPage";
import DeviceLimitPage from "./DeviceLimitPage";
import LogsPage from "./LogsPage";
import ReferralProgramPage from "./ReferralProgramPage";
import RouletteGamePage from "./RouletteGamePage";
import StatisticsPage from "./StatisticsPage";
import SupportAppealsPage from "./SupportAppealsPage";
import WebAppPage from "./WebAppPage";
import WebAppBannersPanel from "./WebAppBannersPanel";
import DecoyAuthCodePage from "./DecoyAuthCodePage";

vi.mock("../components/AdminModalBackdrop", () => ({
  default: ({ children }: { children: ReactNode }) => <div className="modal-backdrop">{children}</div>,
}));

function renderPage(node: ReactNode, initialEntry = "/"): string {
  return renderToStaticMarkup(<MemoryRouter initialEntries={[initialEntry]}>{node}</MemoryRouter>);
}

describe("All remaining pages SSR smoke suite", () => {
  const cases: Array<[string, () => ReactNode, string]> = [
    ["HomePage", () => <HomePage />, "/home"],
    ["ServersPage", () => <ServersPage />, "/servers"],
    ["ConfigVaultPage", () => <ConfigVaultPage />, "/config-vault"],
    ["WhitelistVaultPage", () => <WhitelistVaultPage />, "/whitelist-vault"],
    ["CascadeServersPage", () => <CascadeServersPage />, "/cascade-servers"],
    ["CommunicationsPage", () => <CommunicationsPage />, "/communications"],
    ["DailyGiftPage", () => <DailyGiftPage />, "/daily-gift"],
    ["DeviceLimitPage", () => <DeviceLimitPage />, "/device-limit"],
    ["LogsPage", () => <LogsPage />, "/logs"],
    ["ReferralProgramPage", () => <ReferralProgramPage />, "/referral-program"],
    ["RouletteGamePage", () => <RouletteGamePage />, "/roulette-game"],
    ["StatisticsPage", () => <StatisticsPage />, "/statistics"],
    ["SupportAppealsPage", () => <SupportAppealsPage />, "/support-appeals"],
    ["WebAppPage", () => <WebAppPage />, "/webapp"],
    ["WebAppBannersPanel", () => <WebAppBannersPanel />, "/webapp"],
    ["DecoyAuthCodePage", () => <DecoyAuthCodePage />, "/"],
  ];

  it.each(cases)("%s renders cleanly via SSR without crashing", (_name, factory, route) => {
    const html = renderPage(factory(), route);
    expect(typeof html).toBe("string");
    expect(html.length).toBeGreaterThan(20);
  });
});
