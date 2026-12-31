import { listUsers, userHasActiveSubscription, type UserRow } from "./db.js";
import {
  backfillAdminRenewalsFromCommunicationLog,
  listPaymentSessionReport,
} from "./paymentSessionLogService.js";
import type { PaymentSessionLogRow } from "./paymentSessionLogStore.js";
import { localYmdInTz, projectTimezone } from "./projectTime.js";
import { readStatisticsStore, type DailyVisitBucket, type TgVisitorRecord } from "./statisticsStore.js";

export type StatsPeriod = "today" | "7d" | "30d" | "all";

export function normalizeStatsPeriod(raw: unknown): StatsPeriod {
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "today" || s === "7d" || s === "30d" || s === "all") return s;
  return "7d";
}

function shiftYmd(baseYmd: string, deltaDays: number): string {
  const [y, m, d] = baseYmd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function buildDateRange(endYmd: string, days: number): string[] {
  const out: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    out.push(shiftYmd(endYmd, -i));
  }
  return out;
}

function formatShortRuDate(ymd: string): string {
  const [, m, d] = ymd.split("-");
  return `${d}.${m}`;
}

function revenueExcludedLookup(users: UserRow[]): { byId: Set<number>; byTg: Set<number> } {
  const byId = new Set<number>();
  const byTg = new Set<number>();
  for (const u of users) {
    if (u.exclude_from_revenue !== 1) continue;
    byId.add(u.id);
    const tg = Math.floor(Number(String(u.tg_id ?? "").trim()));
    if (Number.isFinite(tg) && tg > 0) byTg.add(tg);
  }
  return { byId, byTg };
}

function revenueRowExcluded(
  row: PaymentSessionLogRow,
  lookup: { byId: Set<number>; byTg: Set<number> },
): boolean {
  if (row.target_user_id != null && row.target_user_id > 0) {
    return lookup.byId.has(row.target_user_id);
  }
  return lookup.byTg.has(row.tg_user_id) || lookup.byTg.has(row.tg_chat_id);
}

function paymentRowYmd(row: PaymentSessionLogRow, tz: string): string {
  const iso = String(row.completed_at || row.created_at || "").trim();
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  return localYmdInTz(ms, tz);
}

const KIND_LABELS: Record<string, string> = {
  subscription: "Подписка / продление",
  topup: "Докупка ГБ",
  test: "Тестовая подписка",
  white_lists: "Белые списки",
  device_slot: "Слот устройства",
  combo: "Комбо-тариф",
  bulk_subscription_renewal: "Массовое продление",
};

function kindLabel(kind: string): string {
  return KIND_LABELS[kind] ?? kind;
}

function aggregateVisitsRange(daily: Record<string, DailyVisitBucket>, dates: string[]) {
  let botOpens = 0;
  let webappOpens = 0;
  const botSet = new Set<number>();
  const webappSet = new Set<number>();
  const totalSet = new Set<number>();
  for (const ymd of dates) {
    const b = daily[ymd];
    if (!b) continue;
    botOpens += b.bot_opens;
    webappOpens += b.webapp_opens;
    for (const id of b.bot_unique_tg_ids) {
      botSet.add(id);
      totalSet.add(id);
    }
    for (const id of b.webapp_unique_tg_ids) {
      webappSet.add(id);
      totalSet.add(id);
    }
  }
  return {
    botOpens,
    webappOpens,
    botUnique: botSet.size,
    webappUnique: webappSet.size,
    totalUnique: totalSet.size,
    totalSet,
  };
}

export function getStatisticsOverview(period: StatsPeriod, nowMs = Date.now()) {
  try {
    backfillAdminRenewalsFromCommunicationLog();
  } catch {
    /* ignore */
  }

  const tz = projectTimezone();
  const todayYmd = localYmdInTz(nowMs, tz);
  const store = readStatisticsStore();
  const allVisitors = Object.values(store.visitors);

  const datesToday = [todayYmd];
  const dates7d = buildDateRange(todayYmd, 7);
  const dates30d = buildDateRange(todayYmd, 30);

  const aggToday = aggregateVisitsRange(store.daily, datesToday);
  const agg7d = aggregateVisitsRange(store.daily, dates7d);
  const agg30d = aggregateVisitsRange(store.daily, dates30d);

  let allBotOpens = 0;
  let allWebappOpens = 0;
  let allBotUnique = 0;
  let allWebappUnique = 0;
  let botOnly = 0;
  let webappOnly = 0;
  let both = 0;

  for (const v of allVisitors) {
    allBotOpens += v.bot_opens;
    allWebappOpens += v.webapp_opens;
    const hasBot = v.bot_opens > 0 || v.last_bot_at !== null;
    const hasWeb = v.webapp_opens > 0 || v.last_webapp_at !== null;
    if (hasBot) allBotUnique += 1;
    if (hasWeb) allWebappUnique += 1;
    if (hasBot && hasWeb) both += 1;
    else if (hasBot) botOnly += 1;
    else if (hasWeb) webappOnly += 1;
  }

  const periodDates =
    period === "today"
      ? datesToday
      : period === "7d"
        ? dates7d
        : period === "30d"
          ? dates30d
          : null;

  const periodAgg = periodDates ? aggregateVisitsRange(store.daily, periodDates) : null;

  const chartDays = period === "today" ? 7 : period === "7d" ? 7 : 30;
  const chartDates = buildDateRange(todayYmd, chartDays);

  const dailyVisits = chartDates.map((ymd) => {
    const b = store.daily[ymd];
    return {
      date: ymd,
      label: formatShortRuDate(ymd),
      bot_opens: b?.bot_opens ?? 0,
      bot_unique: b?.bot_unique_tg_ids.length ?? 0,
      webapp_opens: b?.webapp_opens ?? 0,
      webapp_unique: b?.webapp_unique_tg_ids.length ?? 0,
    };
  });

  // Выручка и платежи
  const users = listUsers();
  const excludedLookup = revenueExcludedLookup(users);
  const confirmedPayments = listPaymentSessionReport({ status: "confirmed", limit: 5000 })
    .filter((r) => r.status === "confirmed")
    .filter((r) => !revenueRowExcluded(r, excludedLookup));

  const set7d = new Set(dates7d);
  const set30d = new Set(dates30d);
  const setPeriod = periodDates ? new Set(periodDates) : null;

  let revToday = 0;
  let rev7d = 0;
  let rev30d = 0;
  let revAll = 0;

  let periodRub = 0;
  let periodCount = 0;
  const payersInPeriod = new Set<string>();

  const byChannel = {
    chat: { amount_rub: 0, count: 0 },
    webapp: { amount_rub: 0, count: 0 },
    admin: { amount_rub: 0, count: 0 },
  };
  const byKindMap = new Map<string, { kind: string; label: string; amount_rub: number; count: number }>();
  const byPlanMap = new Map<string, { plan_title: string; amount_rub: number; count: number }>();
  const dailyRevMap = new Map<string, { amount_rub: number; count: number }>();
  let renewalsInPeriod = 0;

  for (const row of confirmedPayments) {
    const amount = Math.max(0, Math.round(Number(row.amount_rub) || 0));
    const ymd = paymentRowYmd(row, tz);

    revAll += amount;
    if (ymd === todayYmd) revToday += amount;
    if (set7d.has(ymd)) rev7d += amount;
    if (set30d.has(ymd)) rev30d += amount;

    if (ymd) {
      const dCur = dailyRevMap.get(ymd) ?? { amount_rub: 0, count: 0 };
      dCur.amount_rub += amount;
      dCur.count += 1;
      dailyRevMap.set(ymd, dCur);
    }

    const inPeriod = setPeriod === null || setPeriod.has(ymd);
    if (!inPeriod) continue;

    periodRub += amount;
    periodCount += 1;

    if (row.tg_user_id > 0) payersInPeriod.add(`tg:${row.tg_user_id}`);
    else if (row.tg_chat_id > 0) payersInPeriod.add(`tg:${row.tg_chat_id}`);
    else if (row.target_user_id) payersInPeriod.add(`u:${row.target_user_id}`);

    if (row.channel === "webapp") {
      byChannel.webapp.amount_rub += amount;
      byChannel.webapp.count += 1;
    } else if (row.channel === "admin") {
      byChannel.admin.amount_rub += amount;
      byChannel.admin.count += 1;
    } else {
      byChannel.chat.amount_rub += amount;
      byChannel.chat.count += 1;
    }

    const k = String(row.kind || "other");
    if (k === "subscription" || k === "bulk_subscription_renewal") {
      renewalsInPeriod += 1;
    }
    const kEntry = byKindMap.get(k) ?? { kind: k, label: kindLabel(k), amount_rub: 0, count: 0 };
    kEntry.amount_rub += amount;
    kEntry.count += 1;
    byKindMap.set(k, kEntry);

    const planKey = String(row.plan_title || row.tariff_line || kindLabel(k)).trim() || "Прочее";
    const pEntry = byPlanMap.get(planKey) ?? { plan_title: planKey, amount_rub: 0, count: 0 };
    pEntry.amount_rub += amount;
    pEntry.count += 1;
    byPlanMap.set(planKey, pEntry);
  }

  const dailyRevenue = chartDates.map((ymd) => {
    const d = dailyRevMap.get(ymd);
    return {
      date: ymd,
      label: formatShortRuDate(ymd),
      amount_rub: d?.amount_rub ?? 0,
      count: d?.count ?? 0,
    };
  });

  const periodVisitorsCount = periodAgg ? periodAgg.totalUnique : allVisitors.length;
  const conversionPct =
    periodVisitorsCount > 0
      ? Math.min(100, Math.round((payersInPeriod.size / periodVisitorsCount) * 1000) / 10)
      : 0;

  // Подписки и клиенты
  let subTotal = 0;
  let subActive = 0;
  let subExpired = 0;
  let subDisabled = 0;
  let subOnlineNow = 0;
  let subExpiringSoon = 0;
  let testTotal = 0;
  let testActive = 0;
  let newUsersInPeriod = 0;

  const SOON_MS = 3 * 86_400_000;
  for (const u of users) {
    const isTest = u.is_test_subscription === 1;
    const active = userHasActiveSubscription(u);
    if (isTest) {
      testTotal += 1;
      if (active) testActive += 1;
      continue;
    }
    subTotal += 1;
    if (u.enable !== 1) {
      subDisabled += 1;
    } else if (u.expiry_time > 0 && u.expiry_time <= nowMs) {
      subExpired += 1;
    } else {
      subActive += 1;
      if (u.expiry_time > nowMs && u.expiry_time - nowMs <= SOON_MS) {
        subExpiringSoon += 1;
      }
    }
    if (u.online_snapshot === 1) {
      subOnlineNow += 1;
    }
    const createdMs = Date.parse(String(u.created_at || ""));
    if (Number.isFinite(createdMs)) {
      const createdYmd = localYmdInTz(createdMs, tz);
      if (setPeriod === null || setPeriod.has(createdYmd)) {
        newUsersInPeriod += 1;
      }
    }
  }

  return {
    period,
    timezone: tz,
    generated_at: new Date(nowMs).toISOString(),
    visits: {
      bot_opens: {
        today: aggToday.botOpens,
        d7: agg7d.botOpens,
        d30: agg30d.botOpens,
        all: allBotOpens,
        period: periodAgg ? periodAgg.botOpens : allBotOpens,
      },
      bot_unique: {
        today: aggToday.botUnique,
        d7: agg7d.botUnique,
        d30: agg30d.botUnique,
        all: allBotUnique,
        period: periodAgg ? periodAgg.botUnique : allBotUnique,
      },
      webapp_opens: {
        today: aggToday.webappOpens,
        d7: agg7d.webappOpens,
        d30: agg30d.webappOpens,
        all: allWebappOpens,
        period: periodAgg ? periodAgg.webappOpens : allWebappOpens,
      },
      webapp_unique: {
        today: aggToday.webappUnique,
        d7: agg7d.webappUnique,
        d30: agg30d.webappUnique,
        all: allWebappUnique,
        period: periodAgg ? periodAgg.webappUnique : allWebappUnique,
      },
      total_unique_visitors: {
        today: aggToday.totalUnique,
        d7: agg7d.totalUnique,
        d30: agg30d.totalUnique,
        all: allVisitors.length,
        period: periodVisitorsCount,
      },
      channel_split: {
        bot_only: botOnly,
        webapp_only: webappOnly,
        both,
      },
      daily: dailyVisits,
    },
    revenue: {
      today_rub: revToday,
      d7_rub: rev7d,
      d30_rub: rev30d,
      all_rub: revAll,
      period_rub: periodRub,
      period_count: periodCount,
      avg_check_rub: periodCount > 0 ? Math.round(periodRub / periodCount) : 0,
      paying_users_period: payersInPeriod.size,
      conversion_pct: conversionPct,
      by_channel: byChannel,
      by_kind: [...byKindMap.values()].sort((a, b) => b.amount_rub - a.amount_rub),
      by_plan: [...byPlanMap.values()].sort((a, b) => b.amount_rub - a.amount_rub).slice(0, 10),
      daily: dailyRevenue,
    },
    subscriptions: {
      total: subTotal,
      active: subActive,
      expired: subExpired,
      disabled: subDisabled,
      online_now: subOnlineNow,
      expiring_soon: subExpiringSoon,
      test_total: testTotal,
      test_active: testActive,
      new_in_period: newUsersInPeriod,
      renewals_in_period: renewalsInPeriod,
    },
  };
}

export type VisitorsQuery = {
  search?: string;
  channel?: "all" | "bot" | "webapp" | "both";
  status?: "all" | "active" | "expired" | "disabled" | "test" | "none";
  sort?: "last_seen" | "opens" | "paid" | "first_seen";
  page?: number;
  limit?: number;
};

export type VisitorSubscriptionStatus = "active" | "expired" | "disabled" | "test" | "none";

export type VisitorListItem = TgVisitorRecord & {
  channel: "bot" | "webapp" | "both";
  total_opens: number;
  linked_user_id: number | null;
  linked_user_name: string | null;
  linked_user_enable: boolean;
  subscriptions_count: number;
  subscription_status: VisitorSubscriptionStatus;
  total_paid_rub: number;
  payments_count: number;
};

function resolveVisitorChannel(v: TgVisitorRecord): "bot" | "webapp" | "both" {
  const hasBot = v.bot_opens > 0 || v.last_bot_at !== null;
  const hasWeb = v.webapp_opens > 0 || v.last_webapp_at !== null;
  if (hasBot && hasWeb) return "both";
  if (hasWeb) return "webapp";
  return "bot";
}

function resolveUserSubStatus(users: UserRow[], nowMs: number): {
  status: VisitorSubscriptionStatus;
  primary: UserRow | null;
} {
  if (users.length === 0) return { status: "none", primary: null };
  const nonTest = users.filter((u) => u.is_test_subscription !== 1);
  if (nonTest.length === 0) {
    return { status: "test", primary: users[0]! };
  }
  const active = nonTest.find((u) => userHasActiveSubscription(u));
  if (active) return { status: "active", primary: active };
  const expired = nonTest.find((u) => u.enable === 1 && u.expiry_time > 0 && u.expiry_time <= nowMs);
  if (expired) return { status: "expired", primary: expired };
  return { status: "disabled", primary: nonTest[0]! };
}

export function listStatisticsVisitors(query: VisitorsQuery = {}, nowMs = Date.now()) {
  try {
    backfillAdminRenewalsFromCommunicationLog();
  } catch {
    /* ignore */
  }

  const store = readStatisticsStore();
  const users = listUsers();
  const excludedLookup = revenueExcludedLookup(users);
  const usersByTg = new Map<number, UserRow[]>();
  for (const u of users) {
    const tg = Math.floor(Number(String(u.tg_id ?? "").trim()));
    if (!Number.isFinite(tg) || tg <= 0) continue;
    const arr = usersByTg.get(tg);
    if (arr) arr.push(u);
    else usersByTg.set(tg, [u]);
  }

  const paidByTg = new Map<number, { rub: number; count: number }>();
  const payments = listPaymentSessionReport({ status: "confirmed", limit: 5000 })
    .filter((p) => p.status === "confirmed")
    .filter((p) => !revenueRowExcluded(p, excludedLookup));
  for (const p of payments) {
    const tg = p.tg_user_id > 0 ? p.tg_user_id : p.tg_chat_id;
    if (!tg || tg <= 0) continue;
    const cur = paidByTg.get(tg) ?? { rub: 0, count: 0 };
    cur.rub += Math.max(0, Math.round(Number(p.amount_rub) || 0));
    cur.count += 1;
    paidByTg.set(tg, cur);
  }

  const search = String(query.search ?? "").trim().toLowerCase().replace(/^@/, "");
  const channelFilter = query.channel ?? "all";
  const statusFilter = query.status ?? "all";
  const sort = query.sort ?? "last_seen";

  const items: VisitorListItem[] = [];
  for (const v of Object.values(store.visitors)) {
    const channel = resolveVisitorChannel(v);
    if (channelFilter !== "all" && channel !== channelFilter) continue;

    const linkedList = usersByTg.get(v.tg_id) ?? [];
    const { status, primary } = resolveUserSubStatus(linkedList, nowMs);
    if (statusFilter !== "all" && status !== statusFilter) continue;

    const paid = paidByTg.get(v.tg_id) ?? { rub: 0, count: 0 };
    const totalOpens = v.bot_opens + v.webapp_opens;

    if (search) {
      const hay = [
        String(v.tg_id),
        v.username.toLowerCase(),
        v.first_name.toLowerCase(),
        v.last_name.toLowerCase(),
        primary?.name?.toLowerCase() ?? "",
      ].join(" ");
      if (!hay.includes(search)) continue;
    }

    items.push({
      ...v,
      channel,
      total_opens: totalOpens,
      linked_user_id: primary?.id ?? null,
      linked_user_name: primary?.name ?? null,
      linked_user_enable: primary ? primary.enable === 1 : false,
      subscriptions_count: linkedList.length,
      subscription_status: status,
      total_paid_rub: paid.rub,
      payments_count: paid.count,
    });
  }

  items.sort((a, b) => {
    if (sort === "opens") return b.total_opens - a.total_opens || b.last_seen_at.localeCompare(a.last_seen_at);
    if (sort === "paid") return b.total_paid_rub - a.total_paid_rub || b.last_seen_at.localeCompare(a.last_seen_at);
    if (sort === "first_seen") return b.first_seen_at.localeCompare(a.first_seen_at);
    return b.last_seen_at.localeCompare(a.last_seen_at);
  });

  const page = Math.max(1, Math.floor(Number(query.page) || 1));
  const limit = Math.min(200, Math.max(1, Math.floor(Number(query.limit) || 50)));
  const total = items.length;
  const start = (page - 1) * limit;
  const paged = items.slice(start, start + limit);

  return {
    items: paged,
    total,
    page,
    limit,
  };
}
