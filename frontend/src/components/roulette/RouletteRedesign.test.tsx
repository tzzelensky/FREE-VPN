import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("react-dom", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react-dom")>();
  return {
    ...actual,
    createPortal: (node: ReactNode) => node,
  };
});

import RouletteGame from "../RouletteGame";
import { RouletteGameModals } from "./RouletteGameModals";
import { RoulettePiggySection } from "./RoulettePiggySection";
import RouletteBuyTicketsTab from "./RouletteBuyTicketsTab";
import type { MySubRoulettePrizeDto, RouletteTicketShopPublicDto } from "../../api";
import type { RouletteSubscriptionDto } from "./rouletteGameHelpers";

const EMOJI_RE = /[🎁🎲🎉🐷📶💎]/u;

const SAMPLE_PRIZES: MySubRoulettePrizeDto[] = [
  { id: "p1", title: "+1 день", type: "subscription_days", value: 1, icon: "", win_text: "+1 день", color: "#22c55e" },
  { id: "p2", title: "+5 ГБ", type: "traffic_gb", value: 5, icon: "", win_text: "+5 ГБ", color: "#3b82f6" },
  { id: "p3", title: "Мимо", type: "no_prize", value: 0, icon: "", win_text: "Мимо", color: "#64748b" },
];

const SAMPLE_SUBS: RouletteSubscriptionDto[] = [
  {
    id: 10,
    name: "MainSub",
    tickets: 8,
    total_gb: 50,
    expiry_time: Date.now() + 86_400_000 * 15,
    gb_piggy: {
      accumulated_gb: 6,
      exchange_threshold: 10,
      can_exchange: false,
    },
    stats: {
      remaining_days: 15,
      remaining_gb: 40,
      unlimited_traffic: false,
      unlimited_time: false,
    },
  },
  {
    id: 11,
    name: "SecondSub",
    tickets: 2,
    total_gb: 20,
    expiry_time: Date.now() + 86_400_000 * 5,
    stats: {
      remaining_days: 5,
      remaining_gb: 12,
      unlimited_traffic: false,
      unlimited_time: false,
    },
  },
];

const SAMPLE_SHOP: RouletteTicketShopPublicDto = {
  enabled: true,
  visible: true,
  allow_days: true,
  allow_gb: true,
  price_days_per_ticket: 2,
  price_gb_per_ticket: 5,
  min_tickets: 1,
  max_tickets: 10,
  balances: {
    remaining_days: 15,
    remaining_gb: 40,
    unlimited_traffic: false,
    unlimited_time: false,
    has_active_subscription: true,
  },
};

describe("Roulette Atmospheric Glass redesign", () => {
  it("renders RouletteGame in case mode with mn-switch, center-lens, and zero emojis or legacy classes", () => {
    const html = renderToStaticMarkup(
      <RouletteGame
        initData="test"
        subscriptions={SAMPLE_SUBS}
        ticketsPerPurchase={1}
        prizes={SAMPLE_PRIZES}
        uiMode="case"
        ticketShop={SAMPLE_SHOP}
        history={[]}
        theme="dark"
        onBuyClick={() => {}}
        onRefreshProfile={() => {}}
      />,
    );

    expect(html).toContain("Кейс подарков");
    expect(html).toContain("roulette-case__center-lens");
    expect(html).not.toContain("roulette-case__center-line");
    expect(html).toContain("mn-switch");
    expect(html).toContain("mn-switch__slider");
    expect(html).not.toContain('class="toggle');
    expect(html).not.toContain('class="primary');
    expect(html).not.toContain('class="ghost');
    expect(html).not.toContain("form-field");
    expect(html).toContain("mn-input");
    expect(EMOJI_RE.test(html)).toBe(false);
  });

  it("renders RouletteGame in wheel mode without emojis", () => {
    const html = renderToStaticMarkup(
      <RouletteGame
        initData="test"
        subscriptions={[SAMPLE_SUBS[0]!]}
        ticketsPerPurchase={1}
        prizes={SAMPLE_PRIZES}
        uiMode="wheel"
        ticketShop={SAMPLE_SHOP}
        history={[]}
        theme="light"
        onBuyClick={() => {}}
        onRefreshProfile={() => {}}
      />,
    );

    expect(html).toContain("Рулетка подарков");
    expect(html).toContain("roulette-game__wheel-frame");
    expect(EMOJI_RE.test(html)).toBe(false);
  });

  it("renders RoulettePiggySection as glass cylinder without emojis", () => {
    const html = renderToStaticMarkup(
      <RoulettePiggySection
        localPiggy={{ accumulated_gb: 10, exchange_threshold: 10, can_exchange: true }}
        subscriptionsCount={1}
        selectedSub={SAMPLE_SUBS[0]}
        previewMode={false}
        piggyExchanging={false}
        spinBusy={false}
        onExchange={() => {}}
      />,
    );

    expect(html).toContain("Копилка ГБ");
    expect(html).toContain("roulette-piggy__jar");
    expect(html).toContain("mn-btn--primary");
    expect(html).toContain("<svg");
    expect(EMOJI_RE.test(html)).toBe(false);
  });

  it("renders RouletteBuyTicketsTab with mn-input selector for multiple subs", () => {
    const html = renderToStaticMarkup(
      <RouletteBuyTicketsTab
        shop={SAMPLE_SHOP}
        subscriptions={SAMPLE_SUBS}
        selectedSubId={10}
        setSelectedSubId={() => {}}
        selectedSub={SAMPLE_SUBS[0]!}
        ticketCount={8}
        maxBuyTicketsDays={7}
        minTickets={1}
        previewMode={false}
        openBuyModal={() => {}}
        setTicketsHelpOpen={() => {}}
      />,
    );

    expect(html).toContain("Билетов:");
    expect(html).toContain("mn-input");
    expect(html).not.toContain("form-field");
    expect(EMOJI_RE.test(html)).toBe(false);
  });

  it("renders all 5 modals in Atmospheric Glass bottom-sheet style without emojis or duplicate close button", () => {
    const fakePortal = {} as HTMLElement;
    const baseModalProps = {
      portalRoot: fakePortal,
      portalBackdropClass: "mn-modal-backdrop mn-modal-backdrop--portal mn-modal-backdrop--theme-dark roulette-modal-portal",
      ticketsHelpOpen: false,
      setTicketsHelpOpen: () => {},
      ticketsPerPurchase: 2,
      onBuyClick: () => {},
      historyOpen: false,
      setHistoryOpen: () => {},
      mergedHistory: [],
      catalog: SAMPLE_PRIZES,
      buyModalStep: null as "quantity" | "confirm" | null,
      setBuyModalStep: () => {},
      buyPaymentType: null as "subscription_days" | "traffic_gb" | null,
      shop: SAMPLE_SHOP,
      buySubmitting: false,
      buyQuantity: 1,
      minTickets: 1,
      buyTicketCap: 5,
      buyCost: 2,
      selectedSub: SAMPLE_SUBS[0],
      subscriptionsCount: 2,
      maxBuyTicketsDays: 5,
      buyError: null as string | null,
      canPayWithDays: true,
      canPayWithGb: true,
      holdDecBuyQty: {} as ReturnType<typeof import("../../lib/useHoldRepeat").useHoldRepeatHandlers>,
      holdIncBuyQty: {} as ReturnType<typeof import("../../lib/useHoldRepeat").useHoldRepeatHandlers>,
      closeBuyModal: () => {},
      confirmBuy: () => {},
      buySuccess: null,
      setBuySuccess: () => {},
      winModal: null,
      setWinModal: () => {},
      ticketCount: 5,
      requestSpin: () => {},
    };

    // 1. Tickets help modal
    const helpHtml = renderToStaticMarkup(<RouletteGameModals {...baseModalProps} ticketsHelpOpen={true} />);
    expect(helpHtml).toContain("Как получить билеты?");
    expect(helpHtml).toContain("roulette-sheet-backdrop");
    expect(helpHtml).toContain("roulette-glass-sheet");
    expect(helpHtml).toContain("roulette-glass-close");
    expect(helpHtml).not.toContain("mn-app--light");
    expect(helpHtml).not.toContain("mn-app--dark");
    expect(EMOJI_RE.test(helpHtml)).toBe(false);

    // 2. History modal
    const historyHtml = renderToStaticMarkup(
      <RouletteGameModals
        {...baseModalProps}
        historyOpen={true}
        mergedHistory={[
          {
            kind: "spin",
            key: "s1",
            date: "2026-12-16T10:00:00Z",
            spin: { id: 1, date: "2026-12-16T10:00:00Z", prize: "+1 день", status: "applied" },
          },
        ]}
      />,
    );
    expect(historyHtml).toContain("Мои выигрыши");
    expect(historyHtml).toContain("roulette-glass-sheet");
    expect(EMOJI_RE.test(historyHtml)).toBe(false);

    // 3. Buy modal (quantity + error)
    const buyHtml = renderToStaticMarkup(
      <RouletteGameModals
        {...baseModalProps}
        buyModalStep="quantity"
        buyPaymentType="subscription_days"
        buyError="Недостаточно дней"
      />,
    );
    expect(buyHtml).toContain("Покупка билетов");
    expect(buyHtml).toContain("roulette-glass-alert--err");
    expect(buyHtml).not.toContain("flash err");

    // 4. Buy success modal
    const successHtml = renderToStaticMarkup(
      <RouletteGameModals
        {...baseModalProps}
        buySuccess={{ tickets: 2, paymentType: "subscription_days", cost: 4 }}
      />,
    );
    expect(successHtml).toContain("Готово");
    expect(successHtml).not.toContain("Готово!");

    // 5. Win modal (win + lose)
    const winHtml = renderToStaticMarkup(
      <RouletteGameModals
        {...baseModalProps}
        winModal={{ prize: SAMPLE_PRIZES[0]!, lose: false, winText: "+1 день" }}
      />,
    );
    expect(winHtml).toContain("Поздравляем");
    expect(winHtml).not.toContain("Поздравляем!");
    expect(winHtml).toContain("Забрать");
    expect(winHtml).toContain("Мои выигрыши");
    expect(winHtml).not.toContain(">Закрыть<");
    expect(EMOJI_RE.test(winHtml)).toBe(false);

    const loseHtml = renderToStaticMarkup(
      <RouletteGameModals
        {...baseModalProps}
        winModal={{ prize: SAMPLE_PRIZES[2]!, lose: true }}
      />,
    );
    expect(loseHtml).toContain("Не повезло");
    expect(EMOJI_RE.test(loseHtml)).toBe(false);
  });
});
