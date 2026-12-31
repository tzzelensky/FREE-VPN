import { resolveDataPath } from "./runtimePaths.js";
import path from "node:path";
import { SplitStore } from "./splitStore.js";
import {
  GIFT_CLAIM_TTL_MS,
  newGiftId,
  newGiftToken,
  normalizeGiftSubscription,
  type GiftSubscriptionRow,
  type GiftSubscriptionStoreFile,
} from "./giftSubscriptionTypes.js";

const dataPath = resolveDataPath();

function storePath(): string {
  return process.env.GIFT_SUBSCRIPTION_STORE_PATH ?? path.join(path.dirname(dataPath), "gift_subscription_store.json");
}

function emptyFile(): GiftSubscriptionStoreFile {
  return { gifts: [] };
}

function parseFile(raw: Record<string, unknown> | null): GiftSubscriptionStoreFile {
  if (!raw) return emptyFile();
  const giftsIn = Array.isArray(raw.gifts) ? raw.gifts : [];
  return {
    gifts: giftsIn
      .map((g) => normalizeGiftSubscription(g))
      .filter((g): g is GiftSubscriptionRow => g != null),
  };
}

const store = new SplitStore<GiftSubscriptionStoreFile>({
  doc: "gift_subscription_store",
  filePath: storePath,
  parse: parseFile,
});

function mutate(fn: (s: GiftSubscriptionStoreFile) => void): void {
  store.mutate((s) => {
    fn(s);
  });
}

export function listGiftSubscriptions(): GiftSubscriptionRow[] {
  return store.read().gifts.slice();
}

export function getGiftByToken(token: string): GiftSubscriptionRow | undefined {
  const t = String(token ?? "").trim().toLowerCase();
  if (!t) return undefined;
  return store.read().gifts.find((g) => g.token === t);
}

export function getGiftById(id: string): GiftSubscriptionRow | undefined {
  const key = String(id ?? "").trim();
  if (!key) return undefined;
  return store.read().gifts.find((g) => g.id === key);
}

export function getGiftByPaymentSessionId(sessionId: string): GiftSubscriptionRow | undefined {
  const sid = String(sessionId ?? "").trim();
  if (!sid) return undefined;
  return store.read().gifts.find((g) => g.payment_session_id === sid);
}

export function listReadyGiftsForBuyer(tgId: number): GiftSubscriptionRow[] {
  const tg = Math.floor(Number(tgId));
  if (!Number.isFinite(tg) || tg <= 0) return [];
  const now = Date.now();
  return store
    .read()
    .gifts.filter((g) => {
      if (g.buyer_tg_id !== tg) return false;
      if (g.status !== "ready") return false;
      if (Date.parse(g.expires_at) <= now) return false;
      return true;
    })
    .sort((a, b) => Date.parse(b.ready_at || b.created_at) - Date.parse(a.ready_at || a.created_at));
}

export function createPendingGift(input: {
  buyer_tg_id: number;
  buyer_username?: string | null;
  buyer_first_name?: string | null;
  plan_id: GiftSubscriptionRow["plan_id"];
  plan_title: string;
  duration_months: 1 | 3 | 6 | 12;
  total_gb: number;
  days: number;
  device_limit_count: number;
  price_rub: number;
  payment_session_id: string;
}): GiftSubscriptionRow {
  const now = new Date().toISOString();
  const row: GiftSubscriptionRow = {
    id: newGiftId(),
    token: newGiftToken(),
    buyer_tg_id: Math.floor(input.buyer_tg_id),
    buyer_username: input.buyer_username ? String(input.buyer_username).trim().replace(/^@/, "") : null,
    buyer_first_name: input.buyer_first_name ? String(input.buyer_first_name).trim() : null,
    plan_id: input.plan_id,
    plan_title: String(input.plan_title).trim().slice(0, 80) || "Подписка",
    duration_months: input.duration_months,
    total_gb: Math.max(0, Math.floor(input.total_gb)),
    days: Math.max(1, Math.floor(input.days)),
    device_limit_count: Math.max(1, Math.min(50, Math.floor(input.device_limit_count))),
    price_rub: Math.max(0, Math.floor(input.price_rub)),
    payment_session_id: String(input.payment_session_id).trim(),
    status: "pending_payment",
    created_at: now,
    expires_at: new Date(Date.now() + GIFT_CLAIM_TTL_MS).toISOString(),
  };
  mutate((s) => {
    s.gifts.unshift(row);
  });
  return row;
}

export function markGiftReady(
  giftId: string,
  bonuses?: { bonusGb?: number; bonusDays?: number },
): GiftSubscriptionRow | undefined {
  let out: GiftSubscriptionRow | undefined;
  const now = new Date().toISOString();
  const bonusGb = Math.max(0, Math.floor(Number(bonuses?.bonusGb) || 0));
  const bonusDays = Math.max(0, Math.floor(Number(bonuses?.bonusDays) || 0));
  mutate((s) => {
    const i = s.gifts.findIndex((g) => g.id === giftId);
    if (i < 0) return;
    const cur = s.gifts[i]!;
    if (cur.status !== "pending_payment" && cur.status !== "ready") return;
    const isTransitionFromPending = cur.status === "pending_payment";
    const next: GiftSubscriptionRow = {
      ...cur,
      total_gb: isTransitionFromPending && bonusGb > 0 && cur.total_gb > 0 ? cur.total_gb + bonusGb : cur.total_gb,
      days: isTransitionFromPending && bonusDays > 0 && cur.days > 0 ? cur.days + bonusDays : cur.days,
      status: "ready",
      ready_at: now,
      expires_at: new Date(Date.now() + GIFT_CLAIM_TTL_MS).toISOString(),
    };
    s.gifts[i] = next;
    out = next;
  });
  return out;
}

export function markGiftCancelled(giftId: string): void {
  mutate((s) => {
    const i = s.gifts.findIndex((g) => g.id === giftId);
    if (i < 0) return;
    const cur = s.gifts[i]!;
    if (cur.status === "claimed") return;
    s.gifts[i] = { ...cur, status: "cancelled" };
  });
}

export function markGiftClaimed(
  giftId: string,
  claimer_tg_id: number,
  claimer_user_id: number,
): GiftSubscriptionRow | undefined {
  let out: GiftSubscriptionRow | undefined;
  const now = new Date().toISOString();
  mutate((s) => {
    const i = s.gifts.findIndex((g) => g.id === giftId);
    if (i < 0) return;
    const cur = s.gifts[i]!;
    if (cur.status !== "ready") return;
    if (Date.parse(cur.expires_at) <= Date.now()) {
      s.gifts[i] = { ...cur, status: "expired" };
      return;
    }
    const next: GiftSubscriptionRow = {
      ...cur,
      status: "claimed",
      claimer_tg_id: Math.floor(claimer_tg_id),
      claimer_user_id: Math.floor(claimer_user_id),
      claimed_at: now,
    };
    s.gifts[i] = next;
    out = next;
  });
  return out;
}

export function markGiftBuyerBonusApplied(
  giftId: string,
  input: { days: number; user_id: number },
): GiftSubscriptionRow | undefined {
  let out: GiftSubscriptionRow | undefined;
  const now = new Date().toISOString();
  mutate((s) => {
    const i = s.gifts.findIndex((g) => g.id === giftId);
    if (i < 0) return;
    const cur = s.gifts[i]!;
    if (cur.buyer_bonus_applied_at) {
      out = cur;
      return;
    }
    const next: GiftSubscriptionRow = {
      ...cur,
      buyer_bonus_days: Math.max(0, Math.floor(input.days)),
      buyer_bonus_user_id: Math.floor(input.user_id),
      buyer_bonus_applied_at: now,
    };
    s.gifts[i] = next;
    out = next;
  });
  return out;
}

export function expireStaleGifts(nowMs = Date.now()): number {
  let n = 0;
  mutate((s) => {
    for (let i = 0; i < s.gifts.length; i++) {
      const g = s.gifts[i]!;
      if (g.status !== "ready" && g.status !== "pending_payment") continue;
      if (Date.parse(g.expires_at) > nowMs) continue;
      s.gifts[i] = { ...g, status: "expired" };
      n += 1;
    }
  });
  return n;
}
