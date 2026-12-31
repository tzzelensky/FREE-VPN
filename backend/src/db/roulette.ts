import { randomBytes } from "node:crypto";
import {
  mutate,
  normalizeGameTicketsPerPurchase,
  normalizeRoulettePrize,
  normalizeRoulettePrizes,
  normalizeRouletteTicketShop,
  normalizeRouletteUiMode,
  normalizeUser,
  normalizeWebAppActiveGame,
  readStore,
} from "./store.js";
import { normalizeRouletteSpin, snapExpiryTimeToNoonLocal } from "./store.js";
import { findUsersByTelegramChatId, getUser, userHasActiveSubscription } from "./users.js";
import { createPromoCode } from "./promos.js";
import { ROULETTE_GB_PIGGY_EXCHANGE_THRESHOLD } from "./types.js";
import type {
  AtomicRouletteTicketPurchaseInput,
  AtomicRouletteTicketPurchaseResult,
  GameTicketTransactionRow,
  RoulettePrizeRow,
  RoulettePurchaseDiscountRow,
  RouletteSpinRow,
  RouletteTicketShopConfig,
  RouletteTicketShopValidationErrors,
  RouletteUiMode,
  UserRow,
  PromoCodeRow,
  PromoCodeSource,
  PurchaseDiscountSource,
  WebAppActiveGame,
} from "./types.js";

export function sumDropperTicketsForTgUser(tgUserId: number): number {
  const key = String(tgUserId).trim();
  if (!key) return 0;
  return readStore()
    .users.filter((u) => String(u.tg_id).trim() === key)
    .reduce((s, u) => s + u.dropper_tickets, 0);
}

/** Начислить билеты выбранным подпискам: +n на каждую выбранную строку. */
export function grantDropperTicketsToUserIds(
  userIds: number[],
  tickets: number,
): { uniquePools: number; tgChatIds: number[] } {
  const n = Math.max(0, Math.floor(Number(tickets) || 0));
  if (n <= 0 || userIds.length === 0) return { uniquePools: 0, tgChatIds: [] };
  const idSet = new Set(userIds.map((x) => Math.floor(Number(x))).filter((x) => Number.isFinite(x) && x > 0));
  const tgChatIds = new Set<number>();
  let granted = 0;
  mutate((store) => {
    for (const uid of idSet) {
      const idx = store.users.findIndex((u) => u.id === uid);
      if (idx === -1) continue;
      const row = store.users[idx]!;
      store.users[idx] = normalizeUser({ ...row, dropper_tickets: row.dropper_tickets + n });
      granted++;
      const tgKey = String(row.tg_id ?? "").trim();
      const chatId = Math.floor(Number(tgKey));
      if (tgKey && Number.isFinite(chatId) && chatId > 0) tgChatIds.add(chatId);
    }
  });
  return { uniquePools: granted, tgChatIds: [...tgChatIds] };
}

/** Обнулить билеты «Дроппер» у всех клиентов. */
export function resetAllDropperTickets(): void {
  mutate((store) => {
    for (let i = 0; i < store.users.length; i++) {
      const u = store.users[i]!;
      store.users[i] = normalizeUser({ ...u, dropper_tickets: 0 });
    }
  });
}

/** Задать число билетов для конкретной подписки (строки клиента). */
export function setDropperTicketsPoolForClientRow(
  anchorUserId: number,
  totalTickets: number,
): { ok: true; tickets: number } | { ok: false; error: string } {
  const t = Math.max(0, Math.floor(Number(totalTickets) || 0));
  let err: string | null = null;
  mutate((store) => {
    const idx = store.users.findIndex((u) => u.id === anchorUserId);
    if (idx === -1) {
      err = "user_not_found";
      return;
    }
    store.users[idx] = normalizeUser({ ...store.users[idx]!, dropper_tickets: t });
  });
  if (err) return { ok: false, error: err };
  return { ok: true, tickets: t };
}

/**
 * Начисление билетов на подписку после покупки.
 * targetUserId — продлённая/новая подписка; иначе первая привязанная строка.
 */
export function grantDropperTicketsForPurchaseChat(
  tgChatId: number,
  tickets: number,
  targetUserId?: number,
): number {
  const key = String(tgChatId).trim();
  const n = Math.max(0, Math.floor(Number(tickets) || 0));
  if (!key || n <= 0) return 0;
  let matched = 0;
  mutate((store) => {
    const members = store.users.filter((u) => String(u.tg_id ?? "").trim() === key).sort((a, b) => a.id - b.id);
    if (members.length === 0) return;
    const tid = Math.floor(Number(targetUserId));
    const target =
      Number.isFinite(tid) && tid > 0 ? members.find((u) => u.id === tid) : members.length === 1 ? members[0] : members[0];
    if (!target) return;
    matched = 1;
    const idx = store.users.findIndex((u) => u.id === target.id);
    if (idx === -1) return;
    const row = store.users[idx]!;
    store.users[idx] = normalizeUser({ ...row, dropper_tickets: row.dropper_tickets + n });
  });
  return matched;
}

/** Журнал из документа. Ошибка чтения пробрасывается: пустой журнал при сбое затёр бы историю. */

export function getRouletteSpinById(id: number): RouletteSpinRow | undefined {
  return (readStore().roulette_spins ?? []).find((s) => s.id === id);
}


export function getWebAppActiveGame(): WebAppActiveGame {
  return normalizeWebAppActiveGame(readStore().webapp_active_game);
}

export function setWebAppActiveGame(game: WebAppActiveGame): void {
  mutate((store) => {
    store.webapp_active_game = game === "roulette" ? "roulette" : "none";
  });
}

export function getGameTicketsPerPurchase(): number {
  return normalizeGameTicketsPerPurchase(readStore().game_tickets_per_purchase);
}

export function setGameTicketsPerPurchase(n: number): void {
  const v = Math.max(0, Math.floor(Number(n) || 0));
  mutate((store) => {
    store.game_tickets_per_purchase = v;
  });
}


export function validateRouletteTicketShop(cfg: RouletteTicketShopConfig): RouletteTicketShopValidationErrors {
  const errors: RouletteTicketShopValidationErrors = {};
  if (cfg.enabled) {
    if (!cfg.allow_days && !cfg.allow_gb) {
      errors.enabled = "Включите хотя бы один способ оплаты (дни или ГБ).";
    }
    if (cfg.allow_days && cfg.price_days_per_ticket <= 0) {
      errors.price_days_per_ticket = "Цена в днях должна быть больше 0.";
    }
    if (cfg.allow_gb && cfg.price_gb_per_ticket <= 0) {
      errors.price_gb_per_ticket = "Цена в ГБ должна быть больше 0.";
    }
  }
  if (cfg.max_tickets < cfg.min_tickets) {
    errors.max_tickets = "Максимум не может быть меньше минимума.";
  }
  return errors;
}

export function getRouletteTicketShop(): RouletteTicketShopConfig {
  return normalizeRouletteTicketShop(readStore().roulette_ticket_shop);
}

export function setRouletteTicketShop(cfg: RouletteTicketShopConfig): RouletteTicketShopConfig {
  const normalized = normalizeRouletteTicketShop(cfg);
  const errors = validateRouletteTicketShop(normalized);
  if (Object.keys(errors).length > 0) {
    const first = Object.values(errors)[0];
    throw new Error(first ?? "Некорректные настройки покупки билетов");
  }
  mutate((store) => {
    store.roulette_ticket_shop = normalized;
  });
  return normalized;
}

export function getRouletteUiMode(): RouletteUiMode {
  return normalizeRouletteUiMode(readStore().roulette_ui_mode);
}

export function setRouletteUiMode(mode: RouletteUiMode): RouletteUiMode {
  const next = normalizeRouletteUiMode(mode);
  mutate((store) => {
    store.roulette_ui_mode = next;
  });
  return next;
}

export function readRouletteConfig() {
  return {
    active_game: getWebAppActiveGame(),
    tickets_per_purchase: getGameTicketsPerPurchase(),
    roulette_enabled: getWebAppActiveGame() === "roulette",
    ui_mode: getRouletteUiMode(),
    ticket_shop: getRouletteTicketShop(),
  };
}

export function getRoulettePrizes(includeArchived = false): RoulettePrizeRow[] {
  const list = normalizeRoulettePrizes(readStore().roulette_prizes);
  const filtered = includeArchived ? list : list.filter((p) => !p.archived);
  return [...filtered].sort((a, b) => a.sort_order - b.sort_order || a.title.localeCompare(b.title));
}

export function saveRoulettePrizes(prizes: RoulettePrizeRow[]): RoulettePrizeRow[] {
  const now = new Date().toISOString();
  const normalized = prizes.map((p, i) => {
    const base = normalizeRoulettePrize({ ...p, sort_order: p.sort_order ?? i });
    if (!base) throw new Error("invalid_prize");
    return { ...base, updated_at: now };
  });
  mutate((store) => {
    store.roulette_prizes = normalized;
  });
  return getRoulettePrizes(true);
}

export function normalizeRoulettePrizeChances(): RoulettePrizeRow[] {
  const active = getRoulettePrizes(false).filter((p) => p.active);
  const sum = active.reduce((s, p) => s + (Number(p.chance_percent) || 0), 0);
  if (active.length === 0 || sum <= 0) return getRoulettePrizes(false);
  const all = getRoulettePrizes(true);
  const scaled = all.map((p) => {
    if (!p.active || p.archived) return p;
    const scaledChance = Math.round(((Number(p.chance_percent) || 0) / sum) * 10000) / 100;
    return { ...p, chance_percent: scaledChance, updated_at: new Date().toISOString() };
  });
  const activeScaled = scaled.filter((p) => p.active && !p.archived);
  const scaledSum = activeScaled.reduce((s, p) => s + p.chance_percent, 0);
  if (activeScaled.length > 0 && Math.abs(scaledSum - 100) > 0.01) {
    const last = activeScaled[activeScaled.length - 1]!;
    const idx = scaled.findIndex((p) => p.id === last.id);
    if (idx >= 0) scaled[idx] = { ...scaled[idx]!, chance_percent: scaled[idx]!.chance_percent + (100 - scaledSum) };
  }
  mutate((store) => {
    store.roulette_prizes = scaled;
  });
  return getRoulettePrizes(false);
}

export function insertRouletteSpin(input: Omit<RouletteSpinRow, "id" | "created_at">): RouletteSpinRow {
  let row: RouletteSpinRow | null = null;
  mutate((store) => {
    const id = Math.max(1, Math.floor(Number(store.next_roulette_spin_id) || 1));
    store.next_roulette_spin_id = id + 1;
    row = {
      ...input,
      id,
      created_at: new Date().toISOString(),
    };
    store.roulette_spins = [...(store.roulette_spins ?? []), row];
  });
  return row!;
}

export function updateRouletteSpin(id: number, patch: Partial<RouletteSpinRow>): RouletteSpinRow {
  let out: RouletteSpinRow | null = null;
  mutate((store) => {
    const list = store.roulette_spins ?? [];
    const idx = list.findIndex((s) => s.id === id);
    if (idx < 0) return;
    const merged = normalizeRouletteSpin({ ...list[idx], ...patch, id });
    if (!merged) return;
    list[idx] = merged;
    store.roulette_spins = list;
    out = merged;
  });
  if (!out) throw new Error("spin_not_found");
  return out;
}

export function listRouletteSpins(opts?: {
  limit?: number;
  offset?: number;
  tgUserId?: number;
  userQuery?: string;
  prizeType?: string;
  status?: string;
  errorsOnly?: boolean;
  dateFrom?: string;
  dateTo?: string;
}): { rows: RouletteSpinRow[]; total: number } {
  let rows = [...(readStore().roulette_spins ?? [])].sort((a, b) => b.id - a.id);
  if (opts?.tgUserId != null && opts.tgUserId > 0) {
    rows = rows.filter((s) => s.tg_user_id === opts.tgUserId);
  }
  const userQuery = String(opts?.userQuery ?? "").trim().toLowerCase();
  if (userQuery) {
    rows = rows.filter((s) => {
      const u = getUser(s.user_id);
      const name = (u?.name ?? "").toLowerCase();
      const tgId = (u?.tg_id ?? "").toLowerCase();
      const tgUser = String(s.tg_user_id);
      return (
        name.includes(userQuery) ||
        tgId.includes(userQuery) ||
        tgUser.includes(userQuery) ||
        String(s.user_id).includes(userQuery)
      );
    });
  }
  if (opts?.prizeType) rows = rows.filter((s) => s.result_type === opts.prizeType);
  if (opts?.status) rows = rows.filter((s) => s.status === opts.status);
  if (opts?.errorsOnly) rows = rows.filter((s) => s.status === "failed");
  if (opts?.dateFrom) rows = rows.filter((s) => s.created_at >= opts.dateFrom!);
  if (opts?.dateTo) rows = rows.filter((s) => s.created_at.slice(0, 10) <= opts.dateTo!);
  const total = rows.length;
  const offset = Math.max(0, Math.floor(Number(opts?.offset) || 0));
  const limit = Math.max(1, Math.min(100000, Math.floor(Number(opts?.limit) || 500)));
  return { rows: rows.slice(offset, offset + limit), total };
}


export function generateUniquePromoCodeText(prefix = "DG"): string {
  const codes = new Set((readStore().promo_codes ?? []).map((p) => p.code));
  for (let i = 0; i < 64; i++) {
    const code = `${prefix}${randomBytes(4).toString("hex").toUpperCase()}`;
    if (!codes.has(code)) return code;
  }
  throw new Error("promo_code_generate_failed");
}

export function createPersonalPromoCodeForUser(input: {
  tg_user_id: number;
  discount_percent: number;
  name: string;
  source?: PromoCodeSource;
  source_ref?: string;
}): PromoCodeRow {
  const percent = Math.min(100, Math.max(1, Math.floor(Number(input.discount_percent) || 0)));
  if (percent < 1) throw new Error("promo_discount_invalid");
  const code = generateUniquePromoCodeText("DG");
  return createPromoCode({
    name: String(input.name ?? "").trim() || `Подарок ${percent}%`,
    code,
    type: "percent",
    discount_percent: percent,
    one_time_per_user: true,
    max_uses_total: 1,
    max_uses_per_user: 1,
    active: true,
    bound_tg_user_id: Math.floor(input.tg_user_id),
    source: input.source ?? "daily_gift",
    source_ref: input.source_ref,
  });
}

export function grantRoulettePurchaseDiscount(
  tgUserId: number,
  discountPercent: number,
  spinId: number,
  opts?: { source?: PurchaseDiscountSource; source_label?: string },
): RoulettePurchaseDiscountRow {
  const row: RoulettePurchaseDiscountRow = {
    id: randomBytes(8).toString("hex"),
    tg_user_id: Math.floor(tgUserId),
    discount_percent: Math.min(100, Math.max(1, Math.floor(discountPercent))),
    spin_id: Math.floor(spinId),
    source: opts?.source ?? "roulette",
    ...(String(opts?.source_label ?? "").trim()
      ? { source_label: String(opts?.source_label ?? "").trim().slice(0, 120) }
      : {}),
    created_at: new Date().toISOString(),
  };
  mutate((store) => {
    store.roulette_purchase_discounts = [...(store.roulette_purchase_discounts ?? []), row];
  });
  return row;
}

export function getRoulettePurchaseDiscount(tgUserId: number): RoulettePurchaseDiscountRow | undefined {
  const uid = Math.floor(tgUserId);
  const rows = (readStore().roulette_purchase_discounts ?? [])
    .filter((d) => d.tg_user_id === uid)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  return rows[0];
}

export function countRoulettePurchaseDiscounts(tgUserId: number): number {
  const uid = Math.floor(tgUserId);
  return (readStore().roulette_purchase_discounts ?? []).filter((d) => d.tg_user_id === uid).length;
}

export function listPurchaseDiscountsGrouped(): {
  users: Array<{
    tg_user_id: number;
    user_name?: string;
    queue_count: number;
    next_percent?: number;
    discounts: RoulettePurchaseDiscountRow[];
  }>;
  total_discounts: number;
} {
  const list = [...(readStore().roulette_purchase_discounts ?? [])].sort(
    (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at),
  );
  const byUser = new Map<number, RoulettePurchaseDiscountRow[]>();
  for (const d of list) {
    const arr = byUser.get(d.tg_user_id) ?? [];
    arr.push(d);
    byUser.set(d.tg_user_id, arr);
  }
  const users = [...byUser.entries()]
    .map(([tg_user_id, discounts]) => {
      const linked = findUsersByTelegramChatId(tg_user_id);
      const u = linked.sort((a, b) => a.id - b.id)[0];
      return {
        tg_user_id,
        user_name: u?.name?.trim() || undefined,
        queue_count: discounts.length,
        next_percent: discounts[0]?.discount_percent,
        discounts,
      };
    })
    .sort((a, b) => b.queue_count - a.queue_count || b.tg_user_id - a.tg_user_id);
  return { users, total_discounts: list.length };
}

export function clearPurchaseDiscountsForUser(tgUserId: number): number {
  let removed = 0;
  mutate((store) => {
    const uid = Math.floor(tgUserId);
    const before = store.roulette_purchase_discounts ?? [];
    const after = before.filter((d) => d.tg_user_id !== uid);
    removed = before.length - after.length;
    store.roulette_purchase_discounts = after;
  });
  return removed;
}

export function deletePurchaseDiscount(id: string): boolean {
  const discountId = String(id ?? "").trim();
  if (!discountId) return false;
  let ok = false;
  mutate((store) => {
    const list = [...(store.roulette_purchase_discounts ?? [])];
    const idx = list.findIndex((d) => d.id === discountId);
    if (idx < 0) return;
    list.splice(idx, 1);
    store.roulette_purchase_discounts = list;
    ok = true;
  });
  return ok;
}


export function userHasUnlimitedTrafficForRoulette(userId: number): boolean {
  const u = getUser(userId);
  if (!u) return false;
  if (!u.enable) return false;
  const exp = Number(u.expiry_time) || 0;
  if (exp > 0 && exp <= Date.now()) return false;
  return u.total_gb <= 0;
}

export function getRouletteGbPiggy(userId: number): number {
  const id = Math.floor(userId);
  const row = (readStore().roulette_gb_piggy ?? []).find((p) => p.user_id === id);
  return row?.accumulated_gb ?? 0;
}

export function addRouletteGbToPiggy(userId: number, gb: number): number {
  const n = Math.max(1, Math.floor(Number(gb) || 0));
  const uid = Math.floor(userId);
  let newTotal = 0;
  mutate((store) => {
    const list = [...(store.roulette_gb_piggy ?? [])];
    const idx = list.findIndex((p) => p.user_id === uid);
    if (idx >= 0) {
      newTotal = list[idx]!.accumulated_gb + n;
      list[idx] = { ...list[idx]!, accumulated_gb: newTotal, updated_at: new Date().toISOString() };
    } else {
      newTotal = n;
      list.push({ user_id: uid, accumulated_gb: n, updated_at: new Date().toISOString() });
    }
    store.roulette_gb_piggy = list;
  });
  return newTotal;
}

export function exchangeRouletteGbPiggyForTicket(
  tgUserId: number,
  userId: number,
): { ok: true; accumulated_gb: number; tickets_remaining: number } | { ok: false; error: string } {
  const uid = Math.floor(userId);
  const key = String(tgUserId).trim();
  const row = getUser(uid);
  if (!row || String(row.tg_id ?? "").trim() !== key) {
    return { ok: false, error: "forbidden" };
  }
  if (!userHasUnlimitedTrafficForRoulette(uid)) {
    return { ok: false, error: "piggy_not_available" };
  }
  let ticketsRemaining = 0;
  let newAccum = 0;
  let err: string | null = null;
  mutate((store) => {
    const list = [...(store.roulette_gb_piggy ?? [])];
    const idx = list.findIndex((p) => p.user_id === uid);
    const current = idx >= 0 ? list[idx]!.accumulated_gb : 0;
    if (current < ROULETTE_GB_PIGGY_EXCHANGE_THRESHOLD) {
      err = "not_enough_gb";
      return;
    }
    newAccum = current - ROULETTE_GB_PIGGY_EXCHANGE_THRESHOLD;
    if (idx >= 0) {
      list[idx] = { ...list[idx]!, accumulated_gb: newAccum, updated_at: new Date().toISOString() };
    }
    store.roulette_gb_piggy = list;

    const uidx = store.users.findIndex((u) => u.id === uid);
    if (uidx === -1) {
      err = "no_subscription";
      return;
    }
    const urow = store.users[uidx]!;
    ticketsRemaining = urow.dropper_tickets + 1;
    store.users[uidx] = normalizeUser({ ...urow, dropper_tickets: ticketsRemaining });
  });
  if (err) return { ok: false, error: err };
  return { ok: true, accumulated_gb: newAccum, tickets_remaining: ticketsRemaining };
}

export function consumeRoulettePurchaseDiscount(tgUserId: number, spinId?: number): boolean {
  let ok = false;
  mutate((store) => {
    const list = [...(store.roulette_purchase_discounts ?? [])];
    const uid = Math.floor(tgUserId);
    let idx = -1;
    if (spinId != null && spinId > 0) {
      idx = list.findIndex((d) => d.tg_user_id === uid && d.spin_id === Math.floor(spinId));
    }
    if (idx < 0) {
      const userRows = list
        .map((d, i) => ({ d, i }))
        .filter(({ d }) => d.tg_user_id === uid)
        .sort((a, b) => Date.parse(a.d.created_at) - Date.parse(b.d.created_at));
      idx = userRows[0]?.i ?? -1;
    }
    if (idx < 0) return;
    list.splice(idx, 1);
    store.roulette_purchase_discounts = list;
    ok = true;
  });
  return ok;
}

export function insertGameTicketTransaction(input: {
  user_id: number;
  tg_user_id: number;
  source: GameTicketTransactionRow["source"];
  amount: number;
  payment_id?: string | null;
  roulette_spin_id?: number | null;
  game_type?: GameTicketTransactionRow["game_type"];
  spent_resource_type?: GameTicketTransactionRow["spent_resource_type"];
  spent_resource_amount?: number | null;
  subscription_before?: number | null;
  subscription_after?: number | null;
  traffic_before?: number | null;
  traffic_after?: number | null;
  status?: GameTicketTransactionRow["status"];
  error_message?: string | null;
}): GameTicketTransactionRow {
  let row: GameTicketTransactionRow | null = null;
  mutate((store) => {
    row = {
      id: randomBytes(8).toString("hex"),
      user_id: input.user_id,
      tg_user_id: input.tg_user_id,
      source: input.source,
      payment_id: input.payment_id ?? null,
      amount: Math.floor(Number(input.amount) || 0),
      roulette_spin_id: input.roulette_spin_id ?? null,
      game_type: input.game_type ?? null,
      spent_resource_type: input.spent_resource_type ?? null,
      spent_resource_amount: input.spent_resource_amount ?? null,
      subscription_before: input.subscription_before ?? null,
      subscription_after: input.subscription_after ?? null,
      traffic_before: input.traffic_before ?? null,
      traffic_after: input.traffic_after ?? null,
      status: input.status ?? "success",
      error_message: input.error_message ?? null,
      created_at: new Date().toISOString(),
    };
    store.game_ticket_transactions = [...(store.game_ticket_transactions ?? []), row];
  });
  return row!;
}

export function listRouletteTicketPurchaseTransactions(opts?: {
  limit?: number;
  tgUserId?: number;
  userId?: number;
  paymentType?: "subscription_days" | "traffic_gb";
  status?: "success" | "failed";
  dateFrom?: string;
  dateTo?: string;
}): GameTicketTransactionRow[] {
  const limit = Math.min(5000, Math.max(1, Math.floor(Number(opts?.limit) || 500)));
  let rows = (readStore().game_ticket_transactions ?? []).filter(
    (t) =>
      t.game_type === "roulette" &&
      (t.source === "purchase_for_days" || t.source === "purchase_for_gb"),
  );
  if (opts?.tgUserId != null) {
    rows = rows.filter((t) => t.tg_user_id === opts.tgUserId);
  }
  if (opts?.userId != null) {
    rows = rows.filter((t) => t.user_id === opts.userId);
  }
  if (opts?.paymentType === "subscription_days") {
    rows = rows.filter((t) => t.source === "purchase_for_days");
  } else if (opts?.paymentType === "traffic_gb") {
    rows = rows.filter((t) => t.source === "purchase_for_gb");
  }
  if (opts?.status) {
    rows = rows.filter((t) => (t.status ?? "success") === opts.status);
  }
  if (opts?.dateFrom) {
    const from = Date.parse(opts.dateFrom);
    if (Number.isFinite(from)) rows = rows.filter((t) => Date.parse(t.created_at) >= from);
  }
  if (opts?.dateTo) {
    const to = Date.parse(opts.dateTo);
    if (Number.isFinite(to)) rows = rows.filter((t) => Date.parse(t.created_at) <= to + 86400000);
  }
  return rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).slice(0, limit);
}

export function listRouletteTicketPurchasesForTgUser(tgUserId: number, limit = 20): GameTicketTransactionRow[] {
  return listRouletteTicketPurchaseTransactions({ tgUserId, limit, status: "success" });
}

/** Оставшиеся дни и ГБ по строке подписки (для покупки билетов рулетки). */
export function subscriptionResourceBalances(u: UserRow): {
  remaining_days: number | null;
  remaining_gb: number | null;
  unlimited_time: boolean;
  unlimited_traffic: boolean;
} {
  const now = Date.now();
  const unlimited_time = u.expiry_time <= 0;
  const unlimited_traffic = u.total_gb <= 0;
  let remaining_days: number | null = null;
  if (u.expiry_time > 0) {
    const remaining_ms = Math.max(0, u.expiry_time - now);
    remaining_days = remaining_ms > 0 ? Math.max(1, Math.ceil(remaining_ms / 86400000)) : 0;
  }
  let remaining_gb: number | null = null;
  if (u.total_gb > 0) {
    const usedGb = (u.traffic_up + u.traffic_down) / (1024 * 1024 * 1024);
    remaining_gb = Math.max(0, Math.round((u.total_gb - usedGb) * 100) / 100);
  }
  return { remaining_days, remaining_gb, unlimited_time, unlimited_traffic };
}

export function atomicRouletteTicketPurchase(
  input: AtomicRouletteTicketPurchaseInput,
): AtomicRouletteTicketPurchaseResult {
  let out: AtomicRouletteTicketPurchaseResult = { ok: false, error: "purchase_failed" };
  mutate((store) => {
    const primaryIdx = store.users.findIndex((u) => u.id === input.user_id);
    if (primaryIdx === -1) {
      out = { ok: false, error: "Подписка не найдена." };
      return;
    }
    const row = store.users[primaryIdx]!;
    if (!userHasActiveSubscription(row)) {
      out = { ok: false, error: "Для покупки билетов нужна активная подписка." };
      return;
    }

    const subBefore = row.expiry_time;
    const trafficBefore = row.total_gb > 0 ? subscriptionResourceBalances(row).remaining_gb : null;

    if (input.payment_type === "subscription_days") {
      if (row.expiry_time <= 0) {
        out = { ok: false, error: "Покупка за дни недоступна при подписке без срока." };
        return;
      }
      const subAfter = snapExpiryTimeToNoonLocal(row.expiry_time - input.cost * 86_400_000);
      if (subAfter < Date.now() || subAfter - Date.now() < 86_400_000) {
        out = { ok: false, error: "Недостаточно дней подписки для покупки билетов." };
        return;
      }
      store.users[primaryIdx] = normalizeUser({ ...row, expiry_time: subAfter });
    } else {
      if (row.total_gb <= 0) {
        out = { ok: false, error: "На безлимитном тарифе покупка за ГБ недоступна." };
        return;
      }
      const usedGb = (row.traffic_up + row.traffic_down) / (1024 * 1024 * 1024);
      const newTotal = row.total_gb - input.cost;
      if (newTotal < 1 || newTotal - usedGb < 1) {
        out = { ok: false, error: "Недостаточно ГБ трафика для покупки билетов (должен оставаться минимум 1 ГБ)." };
        return;
      }
      store.users[primaryIdx] = normalizeUser({ ...row, total_gb: newTotal });
    }

    const key = String(input.tg_user_id).trim();
    const members = store.users.filter((u) => String(u.tg_id ?? "").trim() === key).sort((a, b) => a.id - b.id);
    if (members.length === 0) {
      out = { ok: false, error: "Пользователь не найден." };
      return;
    }
    const ticketIdx = store.users.findIndex((u) => u.id === input.user_id);
    if (ticketIdx === -1) {
      out = { ok: false, error: "Подписка не найдена." };
      return;
    }
    const ticketRow = store.users[ticketIdx]!;
    const newTotalTickets = ticketRow.dropper_tickets + input.tickets;
    store.users[ticketIdx] = normalizeUser({ ...ticketRow, dropper_tickets: newTotalTickets });

    const updatedRow = store.users[primaryIdx]!;
    const bal = subscriptionResourceBalances(updatedRow);
    const txId = randomBytes(8).toString("hex");
    const tx: GameTicketTransactionRow = {
      id: txId,
      user_id: input.user_id,
      tg_user_id: input.tg_user_id,
      source: input.payment_type === "subscription_days" ? "purchase_for_days" : "purchase_for_gb",
      payment_id: null,
      amount: input.tickets,
      roulette_spin_id: null,
      game_type: "roulette",
      spent_resource_type: input.payment_type,
      spent_resource_amount: input.cost,
      subscription_before: subBefore,
      subscription_after: updatedRow.expiry_time,
      traffic_before: trafficBefore,
      traffic_after: bal.remaining_gb,
      status: "success",
      error_message: null,
      created_at: new Date().toISOString(),
    };
    store.game_ticket_transactions = [...(store.game_ticket_transactions ?? []), tx];

    out = {
      ok: true,
      transaction_id: txId,
      tickets_remaining: newTotalTickets,
      remaining_days: bal.remaining_days,
      remaining_gb: bal.remaining_gb,
      subscription_after: updatedRow.expiry_time,
      traffic_after: bal.remaining_gb,
    };
  });
  return out;
}

export function consumeGameTicketForUser(
  userId: number,
  tgUserId: number,
): { ok: true; user_id: number; tickets_remaining: number } | { ok: false; error: string } {
  const uid = Math.floor(userId);
  const key = String(tgUserId).trim();
  if (!key || uid <= 0) return { ok: false, error: "invalid_user" };
  let remaining = 0;
  let ok = false;
  mutate((store) => {
    const idx = store.users.findIndex((u) => u.id === uid);
    if (idx === -1) return;
    const row = store.users[idx]!;
    if (String(row.tg_id ?? "").trim() !== key) return;
    if (row.dropper_tickets < 1) return;
    remaining = row.dropper_tickets - 1;
    store.users[idx] = normalizeUser({ ...row, dropper_tickets: remaining });
    ok = true;
  });
  if (!ok) return { ok: false, error: "no_tickets" };
  return { ok: true, user_id: uid, tickets_remaining: remaining };
}

export function consumeGameTicketForTgUser(
  tgUserId: number,
): { ok: true; user_id: number; tickets_remaining: number } | { ok: false; error: string } {
  const key = String(tgUserId).trim();
  if (!key) return { ok: false, error: "invalid_user" };
  if (sumDropperTicketsForTgUser(tgUserId) < 1) return { ok: false, error: "no_tickets" };
  let userId = 0;
  let remaining = 0;
  mutate((store) => {
    const sorted = [...store.users].filter((u) => String(u.tg_id ?? "").trim() === key).sort((a, b) => a.id - b.id);
    for (const u of sorted) {
      const idx = store.users.findIndex((x) => x.id === u.id);
      if (idx === -1) continue;
      const row = store.users[idx]!;
      if (row.dropper_tickets > 0) {
        remaining = row.dropper_tickets - 1;
        store.users[idx] = normalizeUser({ ...row, dropper_tickets: remaining });
        userId = row.id;
        break;
      }
    }
  });
  if (!userId) return { ok: false, error: "no_tickets" };
  return { ok: true, user_id: userId, tickets_remaining: remaining };
}

export function listRouletteSpinsForTgUser(tgUserId: number, limit = 20): RouletteSpinRow[] {
  return listRouletteSpins({ tgUserId, limit }).rows;
}
