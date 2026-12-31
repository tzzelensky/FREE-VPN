import { listUsers, updateUserRow } from "../db.js";
import type { WhiteListPurchaseRow, WhiteListPurchaseStatus } from "../whitelistVaultTypes.js";
import { mutateVault, readVault } from "./whitelistVaultStore.js";

export function listWhitelistPurchases(limit = 200): WhiteListPurchaseRow[] {
  return [...readVault().purchases]
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .slice(0, Math.min(500, Math.max(1, limit)));
}

export function getLatestPaidWhitelistPurchase(userId: number): WhiteListPurchaseRow | undefined {
  let latest: WhiteListPurchaseRow | undefined;
  for (const p of readVault().purchases) {
    if (p.user_id !== userId || p.status !== "paid") continue;
    if (!latest || p.created_at > latest.created_at) {
      latest = p;
    }
  }
  return latest;
}

export function createWhitelistPurchase(input: {
  user_id: number;
  user_name: string;
  tg_id: string;
  payment_id: string;
  amount: number;
  status?: WhiteListPurchaseStatus;
  activated_at?: string | null;
  expires_at?: string | null;
}): WhiteListPurchaseRow {
  let created!: WhiteListPurchaseRow;
  const now = new Date().toISOString();
  mutateVault((v) => {
    const id = `wl${v.next_purchase_id++}`;
    created = {
      id,
      user_id: input.user_id,
      user_name: input.user_name,
      tg_id: input.tg_id,
      payment_id: input.payment_id,
      amount: Math.max(0, Math.floor(input.amount || 0)),
      status: input.status ?? "pending",
      activated_at: input.activated_at ?? null,
      expires_at: input.expires_at ?? null,
      instruction_sent: false,
      instruction_error: null,
      activation_error: null,
      created_at: now,
      updated_at: now,
    };
    v.purchases.unshift(created);
    if (v.purchases.length > 2000) v.purchases.length = 2000;
  });
  return created!;
}

/**
 * Сбрасывает все оплаченные/ожидающие покупки БС и снимает доступы у пользователей,
 * чтобы можно было купить белые списки заново (и узел пропал из подписки сразу).
 */
export function resetAllWhitelistPurchases(): {
  reset_purchases: number;
  reset_users: number;
  cleared_assignments: number;
  users: Array<{ id: number; name: string; purchase_ids: string[] }>;
} {
  const now = new Date().toISOString();
  const purchaseIdsByUser = new Map<number, string[]>();
  let reset_purchases = 0;
  let cleared_assignments = 0;

  mutateVault((v) => {
    for (const p of v.purchases) {
      if (p.status === "paid" || p.status === "pending") {
        p.status = "refunded";
        p.updated_at = now;
        p.activation_error = p.activation_error ?? "admin_reset";
        reset_purchases++;
      }
      const list = purchaseIdsByUser.get(p.user_id) ?? [];
      if (!list.includes(p.id)) list.push(p.id);
      purchaseIdsByUser.set(p.user_id, list);
    }

    // Ключи «в продажу» больше не выдаём через ручное назначение после сброса —
    // иначе БС остаётся в подписке без оплаты.
    for (const k of v.keys) {
      if (!k.include_in_sale) continue;
      if (k.assignment_mode === "all") {
        k.assignment_mode = "none";
        k.assigned_user_ids = [];
        k.updated_at = now;
        cleared_assignments++;
        continue;
      }
      if (k.assignment_mode === "selected" && k.assigned_user_ids.length > 0) {
        cleared_assignments += k.assigned_user_ids.length;
        k.assigned_user_ids = [];
        k.assignment_mode = "none";
        k.updated_at = now;
      }
    }
  });

  const usersOut: Array<{ id: number; name: string; purchase_ids: string[] }> = [];
  let reset_users = 0;
  const seenUser = new Set<number>();

  for (const u of listUsers()) {
    const fromPurchases = purchaseIdsByUser.get(u.id) ?? [];
    const hasFlags =
      u.whitelist_happ_enabled === 1 ||
      u.whitelist_active_until > 0 ||
      Boolean(String(u.whitelist_purchase_id ?? "").trim());
    if (fromPurchases.length === 0 && !hasFlags) continue;
    if (seenUser.has(u.id)) continue;
    seenUser.add(u.id);

    updateUserRow(u.id, {
      whitelist_happ_enabled: 0,
      whitelist_active_until: 0,
      whitelist_purchase_id: "",
    });
    reset_users++;
    usersOut.push({
      id: u.id,
      name: u.name,
      purchase_ids: fromPurchases,
    });
  }

  return {
    reset_purchases,
    reset_users,
    cleared_assignments,
    users: usersOut,
  };
}

export function patchWhitelistPurchase(
  id: string,
  patch: Partial<
    Pick<
      WhiteListPurchaseRow,
      | "status"
      | "activated_at"
      | "expires_at"
      | "amount"
      | "instruction_sent"
      | "instruction_error"
      | "activation_error"
    >
  >,
): WhiteListPurchaseRow | undefined {
  let updated: WhiteListPurchaseRow | undefined;
  mutateVault((v) => {
    const idx = v.purchases.findIndex((p) => p.id === id);
    if (idx < 0) return;
    updated = {
      ...v.purchases[idx]!,
      ...patch,
      updated_at: new Date().toISOString(),
    };
    v.purchases[idx] = updated;
  });
  return updated;
}

export function markWhitelistPurchaseActivated(id: string): void {
  patchWhitelistPurchase(id, { activated_at: new Date().toISOString(), status: "paid", activation_error: null });
}

export function markWhitelistPurchaseInstruction(id: string, sent: boolean, error: string | null): void {
  patchWhitelistPurchase(id, { instruction_sent: sent, instruction_error: error });
}
