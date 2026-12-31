import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../components/AdminModalBackdrop", () => ({
  default: ({ children }: { children: ReactNode }) => <div data-testid="modal-backdrop">{children}</div>,
}));

import DailyGiftPrizeModal from "../components/dailyGift/DailyGiftPrizeModal";
import DeviceLimitModals from "../components/deviceLimit/DeviceLimitModals";
import RouletteBuyTicketsTab from "../components/roulette/RouletteBuyTicketsTab";
import RouletteAdminTicketsAndReportsTabs from "../components/roulette/RouletteAdminTicketsAndReportsTabs";
import { MySubNavIcon } from "../mysub-new/mySubPageHelpers";
import type { DeviceLimitSubscriptionRowDto, RouletteTicketShopPublicDto, UserDto } from "../api";

describe("Split frontend components SSR smoke render", () => {
  it("renders DailyGiftPrizeModal for new prize and confirm-close state", () => {
    const html = renderToStaticMarkup(
      <DailyGiftPrizeModal
        editPrize={{ title: "3 ГБ", type: "gb", value: "3", weight: 10 }}
        setEditPrize={() => {}}
        prizeErrors={{}}
        showAdvanced={true}
        setShowAdvanced={() => {}}
        prizeSaving={false}
        confirmClose={true}
        setConfirmClose={() => {}}
        previewIcon={<span>🎁</span>}
        previewTitle="3 ГБ"
        previewDesc="Описание подарка"
        requestCloseModal={() => {}}
        onSavePrize={async () => {}}
      />,
    );
    expect(html).toContain("Новый подарок");
    expect(html).toContain("3 ГБ");
    expect(html).toContain("Описание подарка");
  });

  it("renders DeviceLimitModals at-limit list and devices quota modal", () => {
    const row = {
      subscription_id: 7,
      user_name: "Alice",
      subscription_name: "AliceSub",
      devices_used: 2,
      device_limit: 2,
      device_default_limit: 2,
      device_extra_slots: 0,
      tg_id: 999,
      devices: [
        {
          id: "dev-1",
          hwid: "abc",
          label: "iPhone",
          model: "iPhone 15",
          os: "iOS",
          app: "Happ",
          first_seen_at: "2026-01-01T00:00:00Z",
          last_seen_at: "2026-01-02T00:00:00Z",
        },
      ],
    } as unknown as DeviceLimitSubscriptionRowDto;

    const html = renderToStaticMarkup(
      <DeviceLimitModals
        atLimitModalOpen={true}
        setAtLimitModalOpen={() => {}}
        usersAtLimit={[row]}
        devicesModal={row}
        setDevicesModal={() => {}}
        settings={null}
        limitEditBusy={false}
        setLimitEditBusy={() => {}}
        setRows={() => {}}
        modalToast={null}
        setModalToast={() => {}}
        fmtDate={() => "01.01.2026"}
      />,
    );
    expect(html).toContain("Пользователи на лимите");
    expect(html).toContain("AliceSub");
    expect(html).toContain("Базовый лимит");
  });

  it("renders RouletteBuyTicketsTab", () => {
    const sub = {
      id: 1,
      name: "SubA",
      tickets: 5,
      expiry_time: Date.now() + 86_400_000 * 10,
      stats: { remaining_days: 10 },
    } as unknown as Parameters<typeof RouletteBuyTicketsTab>[0]["selectedSub"];
    const shop = {
      enabled: true,
      price_rub_per_ticket: 50,
      price_days_per_ticket: 1,
      min_tickets: 1,
      max_tickets_per_purchase: 10,
      allow_rub: true,
      allow_days: true,
    } as unknown as RouletteTicketShopPublicDto;

    const html = renderToStaticMarkup(
      <RouletteBuyTicketsTab
        shop={shop}
        subscriptions={[sub]}
        selectedSubId={1}
        setSelectedSubId={() => {}}
        selectedSub={sub}
        ticketCount={5}
        maxBuyTicketsDays={10}
        minTickets={1}
        previewMode={false}
        openBuyModal={() => {}}
        setTicketsHelpOpen={() => {}}
      />,
    );
    expect(html).toContain("Билетов:");
    expect(html).toContain("5");
  });

  it("renders RouletteAdminTicketsAndReportsTabs for tickets and reports tabs", () => {
    const user = { id: 1, name: "Bob", roulette_tickets: 3 } as unknown as UserDto;
    const baseProps = {
      ticketsMsg: null,
      ticketsListSearch: "",
      setTicketsListSearch: () => {},
      filteredTicketRows: [user],
      pagedTicketRows: [user],
      ticketsEditUserId: null,
      setTicketsEditUserId: () => {},
      ticketsEditDraft: "",
      setTicketsEditDraft: () => {},
      ticketsSaving: false,
      saveEditedTickets: async () => {},
      ticketsPage: 1,
      setTicketsPage: () => {},
      ticketsPageSize: 10,
      setTicketsPageSize: () => {},
      userOptions: [user],
      selectedUserIds: [],
      setSelectedUserIds: () => {},
      grantTickets: 1,
      setGrantTickets: () => {},
      granting: false,
      resettingTickets: false,
      onGrant: async () => {},
      onResetAllTickets: async () => {},
      rouletteReportUser: "",
      setRouletteReportUser: () => {},
      rouletteReportLoading: false,
      rouletteReport: {
        total: 1,
        rows: [
          {
            id: 1,
            created_at: "2026-01-01T00:00:00Z",
            user_name: "Bob",
            tg_username: "bob",
            prize_title: "5 ГБ",
            status: "ok",
          },
        ],
      },
      rouletteReportPage: 1,
      rouletteReportPageSize: 20,
      setRouletteReportPageSize: () => {},
      refreshRouletteReport: async () => {},
    };

    const ticketsHtml = renderToStaticMarkup(
      <RouletteAdminTicketsAndReportsTabs {...baseProps} adminTab="tickets" />,
    );
    expect(ticketsHtml).toContain("Bob");

    const reportsHtml = renderToStaticMarkup(
      <RouletteAdminTicketsAndReportsTabs {...baseProps} adminTab="reports" />,
    );
    expect(reportsHtml).toContain("5 ГБ");
  });

  it("renders MySubNavIcon for all tabs", () => {
    for (const tab of ["home", "subscription", "activities", "devices", "more", "friends", "game", "profile"] as const) {
      const html = renderToStaticMarkup(<MySubNavIcon tab={tab} />);
      expect(html).toContain("<svg");
    }
  });
});
