import { handle, jsonHeaders } from "./client";

export type MySubRoulettePrizeDto = {
  id: string;
  title: string;
  type: string;
  value: number;
  color: string;
  icon: string;
  win_text: string;
};

export type RouletteGbPiggyDto = {
  accumulated_gb: number;
  exchange_threshold: number;
  can_exchange: boolean;
};

export async function spinMySubRoulette(
  initData: string,
  userId: number,
  opts?: { signal?: AbortSignal },
): Promise<{
  ok: boolean;
  prize?: MySubRoulettePrizeDto;
  prize_index?: number;
  tickets_remaining?: number;
  user_id?: number;
  gb_piggy?: RouletteGbPiggyDto;
  spin?: {
    id: number;
    prize_title?: string;
    prize_display_message?: string | null;
  };
}> {
  const res = await fetch("/api/mysub/webapp/roulette/spin", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ init_data: initData, user_id: userId }),
    signal: opts?.signal,
  });
  return handle(res);
}

export async function exchangeMySubRoulettePiggy(initData: string, userId: number): Promise<{
  ok: boolean;
  tickets_remaining: number;
  gb_piggy: RouletteGbPiggyDto;
}> {
  const res = await fetch("/api/mysub/webapp/roulette/exchange-piggy", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ init_data: initData, user_id: userId }),
  });
  return handle(res);
}

export async function notifyMySubRouletteSpin(initData: string, spinId: number): Promise<{ ok: boolean }> {
  const res = await fetch("/api/mysub/webapp/roulette/notify", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ init_data: initData, spin_id: spinId }),
  });
  return handle(res);
}

export type WebAppActiveGame = "none" | "roulette";

export type RouletteTicketShopConfigDto = {
  enabled: boolean;
  price_days_per_ticket: number;
  price_gb_per_ticket: number;
  min_tickets: number;
  max_tickets: number;
  allow_days: boolean;
  allow_gb: boolean;
  notify_telegram_on_purchase: boolean;
};

export type RouletteTicketShopPublicDto = {
  enabled: boolean;
  visible: boolean;
  price_days_per_ticket: number;
  price_gb_per_ticket: number;
  min_tickets: number;
  max_tickets: number;
  allow_days: boolean;
  allow_gb: boolean;
  balances: {
    remaining_days: number | null;
    remaining_gb: number | null;
    unlimited_traffic: boolean;
    unlimited_time: boolean;
    has_active_subscription: boolean;
  };
};

export type RouletteUiMode = "wheel" | "case";

export type GameSettingsDto = {
  active_game: WebAppActiveGame;
  tickets_per_purchase: number;
  roulette_enabled: boolean;
  ui_mode?: RouletteUiMode;
  chance_sum: number;
  prizes: RoulettePrizeAdminDto[];
  ticket_shop?: RouletteTicketShopConfigDto;
};

export type RouletteTicketPurchaseRowDto = {
  id: string;
  user_id: number;
  tg_user_id: number;
  user_name: string;
  tg_username: string;
  tickets_amount: number;
  payment_type: "subscription_days" | "traffic_gb";
  spent_amount: number;
  status: string;
  error_message: string | null;
  created_at: string;
};

export type RoulettePrizeAdminDto = {
  id: string;
  title: string;
  type: string;
  value: number;
  chance_percent: number;
  active: boolean;
  color: string;
  icon: string;
  win_text: string;
  sort_order: number;
  archived?: boolean;
  created_at?: string;
  updated_at?: string;
};

export type RouletteStatsDto = {
  total_spins: number;
  spins_today: number;
  subscription_days_given: number;
  traffic_gb_given: number;
  tariff_upgrades: number;
  top_prize: string;
};

export type RouletteReportRowDto = {
  id: number;
  user_id: number;
  tg_user_id: number;
  user_name: string;
  tg_username: string;
  prize_id: string;
  prize_title: string;
  ticket_spent: boolean;
  result_type: string;
  result_value: number;
  status: string;
  error_message: string | null;
  created_at: string;
};

export async function loadGameSettings(): Promise<GameSettingsDto> {
  const res = await fetch("/api/roulette-game/settings", { credentials: "include" });
  return handle(res);
}

export async function saveGameSettings(body: {
  active_game?: WebAppActiveGame;
  tickets_per_purchase?: number;
  ui_mode?: RouletteUiMode;
  ticket_shop?: Partial<RouletteTicketShopConfigDto>;
}): Promise<GameSettingsDto> {
  const res = await fetch("/api/roulette-game/settings", {
    method: "PUT",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify(body),
  });
  return handle(res);
}

export async function saveRoulettePrizes(prizes: RoulettePrizeAdminDto[]): Promise<{ prizes: RoulettePrizeAdminDto[]; chance_sum: number }> {
  const res = await fetch("/api/roulette-game/prizes", {
    method: "PUT",
    credentials: "include",
    headers: jsonHeaders,
    body: JSON.stringify({ prizes }),
  });
  return handle(res);
}

export async function normalizeRouletteChances(): Promise<{ prizes: RoulettePrizeAdminDto[]; chance_sum: number }> {
  const res = await fetch("/api/roulette-game/prizes/normalize-chances", {
    method: "POST",
    credentials: "include",
  });
  return handle(res);
}

export async function loadRouletteStats(): Promise<RouletteStatsDto> {
  const res = await fetch("/api/roulette-game/stats", { credentials: "include" });
  return handle(res);
}

export async function loadRouletteReport(params?: Record<string, string>): Promise<{ rows: RouletteReportRowDto[]; total: number }> {
  const qs = params ? `?${new URLSearchParams(params).toString()}` : "";
  const res = await fetch(`/api/roulette-game/report${qs}`, { credentials: "include" });
  return handle(res);
}

export async function testRouletteSpin(): Promise<{ ok: boolean; prize?: RoulettePrizeAdminDto; prize_index?: number }> {
  const res = await fetch("/api/roulette-game/test-spin", { method: "POST", credentials: "include" });
  return handle(res);
}

export async function loadRouletteTicketPurchases(
  params?: Record<string, string>,
): Promise<{ rows: RouletteTicketPurchaseRowDto[]; total: number }> {
  const qs = params ? `?${new URLSearchParams(params).toString()}` : "";
  const res = await fetch(`/api/roulette-game/ticket-purchases${qs}`, { credentials: "include" });
  return handle(res);
}

export function rouletteTicketPurchasesExportCsvUrl(params?: Record<string, string>): string {
  const qs = params ? `?${new URLSearchParams(params).toString()}` : "";
  return `/api/roulette-game/ticket-purchases/export.csv${qs}`;
}

export type BuyRouletteTicketsResultDto = {
  ok: boolean;
  tickets_count: number;
  tickets_added: number;
  cost: number;
  payment_type: "subscription_days" | "traffic_gb";
  remaining_days: number | null;
  remaining_gb: number | null;
  error?: string;
};

export async function buyMySubRouletteTickets(
  initData: string,
  paymentType: "subscription_days" | "traffic_gb",
  tickets: number,
  userId: number,
): Promise<BuyRouletteTicketsResultDto> {
  const res = await fetch("/api/mysub/webapp/roulette/buy-tickets", {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ init_data: initData, paymentType, tickets, user_id: userId }),
  });
  return handle(res);
}
