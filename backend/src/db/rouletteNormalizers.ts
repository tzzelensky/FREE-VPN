import { randomBytes } from "node:crypto";
import type {
  GameTicketTransactionRow,
  GameTicketTransactionSource,
  PurchaseDiscountSource,
  RouletteGbPiggyRow,
  RoulettePrizeRow,
  RoulettePurchaseDiscountRow,
  RouletteSpinRow,
  RouletteTicketShopConfig,
  UserRow,
  WebAppActiveGame,
} from "./types.js";

export function normalizeWebAppActiveGame(raw: unknown): WebAppActiveGame {
  const v = String(raw ?? "").trim();
  return v === "roulette" ? "roulette" : "none";
}

export function normalizeGameTicketsPerPurchase(raw: unknown): number {
  const n = Math.floor(Number(raw));
  if (Number.isFinite(n) && n >= 0) return n;
  return 1;
}

export function normalizeRoulettePrize(raw: unknown): RoulettePrizeRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? "").trim();
  const title = String(o.title ?? "").trim();
  if (!id || !title) return null;
  const now = new Date().toISOString();
  return {
    id,
    title,
    type: String(o.type ?? "custom").trim() || "custom",
    value: Math.max(0, Math.floor(Number(o.value) || 0)),
    chance_percent: Math.max(0, Math.min(100, Number(o.chance_percent) || 0)),
    active: o.active !== false,
    color: String(o.color ?? "#6366f1").trim() || "#6366f1",
    icon: String(o.icon ?? "🎁").trim() || "🎁",
    win_text: String(o.win_text ?? title).trim() || title,
    sort_order: Math.floor(Number(o.sort_order) || 0),
    archived: o.archived === true,
    created_at: String(o.created_at ?? now),
    updated_at: String(o.updated_at ?? now),
  };
}

export function normalizeRoulettePrizes(raw: unknown): RoulettePrizeRow[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((x) => normalizeRoulettePrize(x)).filter((x): x is RoulettePrizeRow => x != null);
}

export function normalizeRouletteSpin(raw: unknown): RouletteSpinRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = Math.floor(Number(o.id));
  if (!Number.isFinite(id) || id <= 0) return null;
  const statusRaw = String(o.status ?? "success");
  const status = statusRaw === "failed" || statusRaw === "pending" ? statusRaw : "success";
  return {
    id,
    user_id: Math.floor(Number(o.user_id) || 0),
    tg_user_id: Math.floor(Number(o.tg_user_id) || 0),
    prize_id: String(o.prize_id ?? "").trim(),
    prize_title: String(o.prize_title ?? "").trim() || "—",
    prize_display_message: o.prize_display_message != null ? String(o.prize_display_message) : null,
    ticket_spent: o.ticket_spent !== false,
    result_type: String(o.result_type ?? "").trim(),
    result_value: Math.floor(Number(o.result_value) || 0),
    status,
    error_message: o.error_message != null ? String(o.error_message) : null,
    user_notified: o.user_notified === true,
    created_at: String(o.created_at ?? new Date().toISOString()),
  };
}


export function normalizeRouletteSpins(raw: unknown): RouletteSpinRow[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((x) => normalizeRouletteSpin(x)).filter((x): x is RouletteSpinRow => x != null);
}

export function normalizeGameTicketTransactionSource(raw: unknown): GameTicketTransactionSource {
  const src = String(raw ?? "admin");
  if (
    src === "purchase" ||
    src === "roulette_prize" ||
    src === "compensation" ||
    src === "purchase_for_days" ||
    src === "purchase_for_gb"
  ) {
    return src;
  }
  return "admin";
}

export function normalizeGameTicketTransaction(raw: unknown): GameTicketTransactionRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = String(o.id ?? "").trim();
  if (!id) return null;
  const spentType = String(o.spent_resource_type ?? "");
  const spent_resource_type =
    spentType === "subscription_days" || spentType === "traffic_gb" || spentType === "none" ? spentType : null;
  const gameType = String(o.game_type ?? "");
  const game_type = gameType === "roulette" || gameType === "dropper" ? gameType : null;
  const st = String(o.status ?? "success");
  const status = st === "failed" ? "failed" : "success";
  return {
    id,
    user_id: Math.floor(Number(o.user_id) || 0),
    tg_user_id: Math.floor(Number(o.tg_user_id) || 0),
    source: normalizeGameTicketTransactionSource(o.source),
    payment_id: o.payment_id != null ? String(o.payment_id) : null,
    amount: Math.floor(Number(o.amount) || 0),
    roulette_spin_id: Number.isFinite(Number(o.roulette_spin_id)) ? Math.floor(Number(o.roulette_spin_id)) : null,
    game_type,
    spent_resource_type,
    spent_resource_amount: Number.isFinite(Number(o.spent_resource_amount))
      ? Math.floor(Number(o.spent_resource_amount))
      : null,
    subscription_before: Number.isFinite(Number(o.subscription_before)) ? Math.floor(Number(o.subscription_before)) : null,
    subscription_after: Number.isFinite(Number(o.subscription_after)) ? Math.floor(Number(o.subscription_after)) : null,
    traffic_before: Number.isFinite(Number(o.traffic_before)) ? Number(o.traffic_before) : null,
    traffic_after: Number.isFinite(Number(o.traffic_after)) ? Number(o.traffic_after) : null,
    status,
    error_message: o.error_message != null ? String(o.error_message) : null,
    created_at: String(o.created_at ?? new Date().toISOString()),
  };
}

export function normalizeGameTicketTransactions(raw: unknown): GameTicketTransactionRow[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((x) => normalizeGameTicketTransaction(x)).filter((x): x is GameTicketTransactionRow => x != null);
}


export function defaultRouletteTicketShop(): RouletteTicketShopConfig {
  return {
    enabled: false,
    price_days_per_ticket: 1,
    price_gb_per_ticket: 5,
    min_tickets: 1,
    max_tickets: 10,
    allow_days: true,
    allow_gb: true,
    notify_telegram_on_purchase: false,
  };
}

export function normalizeRouletteTicketShop(raw: unknown): RouletteTicketShopConfig {
  const d = defaultRouletteTicketShop();
  if (!raw || typeof raw !== "object") return d;
  const o = raw as Record<string, unknown>;
  return {
    enabled: o.enabled === true,
    price_days_per_ticket: Math.max(0, Math.floor(Number(o.price_days_per_ticket) || d.price_days_per_ticket)),
    price_gb_per_ticket: Math.max(0, Math.floor(Number(o.price_gb_per_ticket) || d.price_gb_per_ticket)),
    min_tickets: Math.max(1, Math.floor(Number(o.min_tickets) || d.min_tickets)),
    max_tickets: Math.max(1, Math.floor(Number(o.max_tickets) || d.max_tickets)),
    allow_days: o.allow_days !== false,
    allow_gb: o.allow_gb !== false,
    notify_telegram_on_purchase: o.notify_telegram_on_purchase === true,
  };
}


export function normalizeRoulettePurchaseDiscount(raw: unknown): RoulettePurchaseDiscountRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const tgUserId = Number(o.tg_user_id);
  const percent = Number(o.discount_percent);
  const spinId = Number(o.spin_id);
  if (!Number.isFinite(tgUserId) || tgUserId <= 0) return null;
  if (!Number.isFinite(percent) || percent < 1 || percent > 100) return null;
  if (!Number.isFinite(spinId) || spinId <= 0) return null;
  const sourceRaw = String(o.source ?? "").trim();
  const source: PurchaseDiscountSource =
    sourceRaw === "daily_gift" || sourceRaw === "admin" ? sourceRaw : "roulette";
  const id = String(o.id ?? "").trim() || randomBytes(8).toString("hex");
  return {
    id,
    tg_user_id: Math.floor(tgUserId),
    discount_percent: Math.floor(percent),
    spin_id: Math.floor(spinId),
    source,
    ...(String(o.source_label ?? "").trim()
      ? { source_label: String(o.source_label).trim().slice(0, 120) }
      : {}),
    created_at: String(o.created_at ?? new Date().toISOString()),
  };
}


export function normalizeRouletteGbPiggy(raw: unknown, users: UserRow[]): RouletteGbPiggyRow | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const gb = Number(o.accumulated_gb);
  if (!Number.isFinite(gb) || gb < 0) return null;
  let userId = Number(o.user_id);
  if (!Number.isFinite(userId) || userId <= 0) {
    const legacyTg = Number(o.tg_user_id);
    if (Number.isFinite(legacyTg) && legacyTg > 0) {
      userId =
        users
          .filter((u) => String(u.tg_id ?? "").trim() === String(Math.floor(legacyTg)))
          .sort((a, b) => a.id - b.id)[0]?.id ?? 0;
    }
  }
  if (!Number.isFinite(userId) || userId <= 0) return null;
  return {
    user_id: Math.floor(userId),
    accumulated_gb: Math.floor(gb),
    updated_at: String(o.updated_at ?? new Date().toISOString()),
  };
}

/** Обращения в порядке добавления — в документе data. */
