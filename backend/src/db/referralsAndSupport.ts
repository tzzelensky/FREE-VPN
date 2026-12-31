import { randomBytes } from "node:crypto";
import {
  appealsList,
  mutate,
  normalizeReferralProgram,
  normalizeSupportAppealsConfig,
  readStore,
  REFERRAL_FIELD_LABELS,
  referralFieldDisplay,
} from "./store.js";
import type {
  ReferralAdminGiftRow,
  ReferralInviteRow,
  ReferralProgramConfig,
  ReferralRewardRow,
  ReferralSettingsChangeRow,
  SupportAppealRow,
  SupportAppealsConfig,
  TelegramClientResetResult,
} from "./types.js";

export function getReferralProgram(): ReferralProgramConfig {
  return normalizeReferralProgram(readStore().referral_program);
}

export function setReferralProgram(config: ReferralProgramConfig, meta?: { changed_by?: string }): void {
  const next = normalizeReferralProgram(config);
  const copyTrim = String(next.invite_copy_text ?? "").trim();
  if (!copyTrim) {
    throw new Error("invite_copy_text_required");
  }
  next.invite_copy_text = copyTrim;
  mutate((store) => {
    const prev = normalizeReferralProgram(store.referral_program);
    const changedBy = String(meta?.changed_by ?? "Администратор").trim() || "Администратор";
    const history = store.referral_settings_history ?? [];
    const keys = Object.keys(REFERRAL_FIELD_LABELS) as (keyof ReferralProgramConfig)[];
    for (const key of keys) {
      const a = prev[key];
      const b = next[key];
      if (a === b) continue;
      if (key === "invite_copy_text" && String(a) === String(b)) continue;
      history.push({
        id: randomBytes(8).toString("hex"),
        changed_by: changedBy,
        field: key,
        field_label: REFERRAL_FIELD_LABELS[key],
        old_value: referralFieldDisplay(key, a),
        new_value: referralFieldDisplay(key, b),
        created_at: new Date().toISOString(),
      });
    }
    store.referral_settings_history = history.slice(-200);
    store.referral_program = next;
  });
}

export function listReferralInvites(): ReferralInviteRow[] {
  const rows = readStore().referral_invites ?? [];
  return [...rows].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

export function listReferralSettingsHistory(): ReferralSettingsChangeRow[] {
  const rows = readStore().referral_settings_history ?? [];
  return [...rows].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}


export function getSupportAppealsConfig(): SupportAppealsConfig {
  return normalizeSupportAppealsConfig(readStore().support_appeals_config);
}

export function setSupportAppealsConfig(config: SupportAppealsConfig): void {
  mutate((store) => {
    store.support_appeals_config = normalizeSupportAppealsConfig(config);
  });
}

export { appealsList };

function mutateAppeals(fn: (rows: SupportAppealRow[]) => SupportAppealRow[] | void): void {
  mutate((store) => {
    const rows = store.support_appeals ?? [];
    store.support_appeals = fn(rows) ?? rows;
  });
}

export function listSupportAppeals(): SupportAppealRow[] {
  return [...appealsList()].sort((a, b) => {
    const ta = Date.parse(a.created_at);
    const tb = Date.parse(b.created_at);
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });
}

export function countNewSupportAppeals(): number {
  return appealsList().filter((a) => a.status === "new").length;
}

export function recordSupportAppealAiReply(
  id: string,
  payload: { replyText: string; confidence: "resolved_candidate" | "needs_human" },
): SupportAppealRow | undefined {
  let out: SupportAppealRow | undefined;
  mutateAppeals((rows) => {
    const i = rows.findIndex((a) => a.id === id);
    if (i === -1) return;
    const cur = rows[i]!;
    const now = new Date().toISOString();
    const next: SupportAppealRow = {
      ...cur,
      status: payload.confidence === "resolved_candidate" ? "ai_answered" : cur.status,
      ai_reply_text: String(payload.replyText ?? "").trim().slice(0, 4000) || undefined,
      ai_replied_at: now,
      ai_confidence: payload.confidence,
      updated_at: now,
    };
    rows[i] = next;
    out = next;
  });
  return out;
}

export function closeSupportAppealByUser(id: string, tgUserId: number): SupportAppealRow | undefined {
  let out: SupportAppealRow | undefined;
  mutateAppeals((rows) => {
    const i = rows.findIndex((a) => a.id === id);
    if (i === -1) return;
    const cur = rows[i]!;
    if (cur.tg_user_id !== tgUserId || cur.status === "closed") return;
    const now = new Date().toISOString();
    const next: SupportAppealRow = { ...cur, status: "closed", closed_at: now, updated_at: now };
    rows[i] = next;
    out = next;
  });
  return out;
}

export function escalateSupportAppealToAdmin(id: string, tgUserId: number): SupportAppealRow | undefined {
  let out: SupportAppealRow | undefined;
  mutateAppeals((rows) => {
    const i = rows.findIndex((a) => a.id === id);
    if (i === -1) return;
    const cur = rows[i]!;
    if (
      cur.tg_user_id !== tgUserId ||
      cur.status === "closed" ||
      cur.status === "in_progress" ||
      (cur.status === "new" && cur.ai_confidence === "needs_human")
    ) {
      return;
    }
    const now = new Date().toISOString();
    const next: SupportAppealRow = { ...cur, status: "new", ai_confidence: "needs_human", updated_at: now };
    rows[i] = next;
    out = next;
  });
  return out;
}

export function getSupportAppeal(id: string): SupportAppealRow | undefined {
  const key = String(id ?? "").trim();
  if (!key) return undefined;
  return appealsList().find((a) => a.id === key);
}

export function createSupportAppeal(input: {
  tg_chat_id: number;
  tg_user_id: number;
  tg_username?: string;
  tg_first_name?: string;
  user_id?: number;
  text: string;
  photo_file_ids: string[];
  photo_paths?: string[];
  source: "bot" | "webapp";
}): SupportAppealRow {
  const now = new Date().toISOString();
  const row: SupportAppealRow = {
    id: randomBytes(8).toString("hex"),
    tg_chat_id: Math.floor(input.tg_chat_id),
    tg_user_id: Math.floor(input.tg_user_id),
    tg_username: String(input.tg_username ?? "").trim() || undefined,
    tg_first_name: String(input.tg_first_name ?? "").trim() || undefined,
    user_id:
      input.user_id != null && Number.isFinite(Number(input.user_id)) && Number(input.user_id) > 0
        ? Math.floor(Number(input.user_id))
        : undefined,
    text: String(input.text ?? "").trim().slice(0, 8000),
    photo_file_ids: (input.photo_file_ids ?? []).map((x) => String(x).trim()).filter(Boolean).slice(0, 10),
    photo_paths: (input.photo_paths ?? []).map((x) => String(x).trim()).filter(Boolean).slice(0, 10),
    status: "new",
    source: input.source === "webapp" ? "webapp" : "bot",
    created_at: now,
    updated_at: now,
  };
  mutateAppeals((rows) => [...rows, row]);
  return row;
}

export function takeSupportAppealInWork(id: string): SupportAppealRow | undefined {
  let out: SupportAppealRow | undefined;
  mutateAppeals((rows) => {
    const i = rows.findIndex((a) => a.id === id);
    if (i === -1) return;
    const cur = rows[i]!;
    if (cur.status !== "new" && cur.status !== "ai_answered") return;
    const now = new Date().toISOString();
    const next: SupportAppealRow = {
      ...cur,
      status: "in_progress",
      updated_at: now,
      taken_at: now,
    };
    rows[i] = next;
    out = next;
  });
  return out;
}

export function patchSupportAppealPhotoPaths(id: string, photo_paths: string[]): SupportAppealRow | undefined {
  let out: SupportAppealRow | undefined;
  mutateAppeals((rows) => {
    const i = rows.findIndex((a) => a.id === id);
    if (i === -1) return;
    const cur = rows[i]!;
    const next: SupportAppealRow = {
      ...cur,
      photo_paths: photo_paths.map((x) => String(x).trim()).filter(Boolean).slice(0, 10),
      updated_at: new Date().toISOString(),
    };
    rows[i] = next;
    out = next;
  });
  return out;
}

export function deleteSupportAppeal(id: string): boolean {
  const key = String(id ?? "").trim();
  if (!key) return false;
  let removed = false;
  mutateAppeals((rows) => {
    const next = rows.filter((a) => a.id !== key);
    removed = next.length < rows.length;
    return next;
  });
  return removed;
}

export function completeSupportAppeal(
  id: string,
  patch: { admin_reply_text: string; admin_reply_photo_paths?: string[] },
): SupportAppealRow | undefined {
  let out: SupportAppealRow | undefined;
  mutateAppeals((rows) => {
    const i = rows.findIndex((a) => a.id === id);
    if (i === -1) return;
    const cur = rows[i]!;
    if (cur.status !== "in_progress" && cur.status !== "ai_answered") return;
    const now = new Date().toISOString();
    const replyPaths = (patch.admin_reply_photo_paths ?? [])
      .map((x) => String(x).trim())
      .filter(Boolean)
      .slice(0, 5);
    const next: SupportAppealRow = {
      ...cur,
      status: "closed",
      updated_at: now,
      closed_at: now,
      admin_reply_text: String(patch.admin_reply_text ?? "").trim().slice(0, 8000) || undefined,
      admin_reply_photo_paths: replyPaths.length ? replyPaths : undefined,
    };
    rows[i] = next;
    out = next;
  });
  return out;
}

export function setReferralInvite(tgUserId: number, inviterUserId: number): void {
  mutate((store) => {
    const rows = store.referral_invites ?? [];
    const next = rows.filter((r) => r.tg_user_id !== tgUserId || r.consumed === 1);
    next.push({
      tg_user_id: Math.floor(tgUserId),
      inviter_user_id: Math.floor(inviterUserId),
      created_at: new Date().toISOString(),
      consumed: 0,
    });
    store.referral_invites = next;
  });
}

export function getReferralInviteByTgUser(tgUserId: number): ReferralInviteRow | undefined {
  return readStore().referral_invites.find((r) => r.tg_user_id === tgUserId && r.consumed === 0);
}

export function consumeReferralInviteByTgUser(tgUserId: number): void {
  mutate((store) => {
    const rows = store.referral_invites ?? [];
    const i = rows.findIndex((r) => r.tg_user_id === tgUserId && r.consumed === 0);
    if (i === -1) return;
    rows[i] = { ...rows[i]!, consumed: 1 };
  });
}

/** Удаляет активный (не consumed) инвайт — сброс статуса «ожидает покупки». */
export function deleteReferralInviteByTgUser(tgUserId: number): boolean {
  let removed = false;
  mutate((store) => {
    const rows = store.referral_invites ?? [];
    const next = rows.filter((r) => {
      if (r.tg_user_id === tgUserId && r.consumed === 0) {
        removed = true;
        return false;
      }
      return true;
    });
    store.referral_invites = next;
  });
  return removed;
}

export function resetTelegramClientData(tgUserId: number): TelegramClientResetResult {
  const tg = Math.floor(Number(tgUserId));
  const result: TelegramClientResetResult = {
    test_flag: false,
    referral_invites: 0,
    payment_sessions: 0,
    purchase_discounts: 0,
    promo_usages: 0,
  };
  if (!Number.isFinite(tg) || tg <= 0) return result;
  mutate((store) => {
    const testIds = store.test_subscription_used_tg_ids ?? [];
    result.test_flag = testIds.includes(tg);
    store.test_subscription_used_tg_ids = testIds.filter((id) => id !== tg);

    const invites = store.referral_invites ?? [];
    store.referral_invites = invites.filter((r) => r.tg_user_id !== tg);
    result.referral_invites = invites.length - store.referral_invites.length;

    const sessions = store.payment_sessions ?? [];
    store.payment_sessions = sessions.filter((s) => s.tg_user_id !== tg && s.tg_chat_id !== tg);
    result.payment_sessions = sessions.length - store.payment_sessions.length;

    const discounts = store.roulette_purchase_discounts ?? [];
    store.roulette_purchase_discounts = discounts.filter((d) => d.tg_user_id !== tg);
    result.purchase_discounts = discounts.length - store.roulette_purchase_discounts.length;

    const usages = store.promo_code_usages ?? [];
    store.promo_code_usages = usages.filter((u) => u.tg_user_id !== tg);
    result.promo_usages = usages.length - store.promo_code_usages.length;
  });
  return result;
}

export function createReferralReward(input: {
  inviter_user_id: number;
  invitee_tg_user_id: number;
  invitee_name: string;
  reward_gb: number;
  reward_days: number;
}): ReferralRewardRow {
  const row: ReferralRewardRow = {
    id: randomBytes(8).toString("hex"),
    inviter_user_id: Math.floor(input.inviter_user_id),
    invitee_tg_user_id: Math.floor(input.invitee_tg_user_id),
    invitee_name: String(input.invitee_name ?? "").trim(),
    reward_gb: Math.max(0, Math.floor(Number(input.reward_gb) || 0)),
    reward_days: Math.max(1, Math.floor(Number(input.reward_days) || 1)),
    status: "pending",
    created_at: new Date().toISOString(),
  };
  mutate((store) => {
    store.referral_rewards = [...(store.referral_rewards ?? []), row];
  });
  return row;
}

export function getReferralReward(id: string): ReferralRewardRow | undefined {
  return readStore().referral_rewards.find((r) => r.id === id);
}

export function claimReferralReward(id: string, kind?: "gb" | "days"): ReferralRewardRow | undefined {
  let out: ReferralRewardRow | undefined;
  mutate((store) => {
    const rows = store.referral_rewards ?? [];
    const i = rows.findIndex((r) => r.id === id && r.status === "pending");
    if (i === -1) return;
    const next: ReferralRewardRow = {
      ...rows[i]!,
      status: "claimed",
      ...(kind === "gb" || kind === "days" ? { claimed_kind: kind } : {}),
    };
    rows[i] = next;
    out = next;
  });
  return out;
}

/** Все реферальные награды (новые сверху) для админ-лога. */
export function listAllReferralRewards(): ReferralRewardRow[] {
  const rows = readStore().referral_rewards ?? [];
  return [...rows].sort((a, b) => {
    const ta = Date.parse(a.created_at);
    const tb = Date.parse(b.created_at);
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });
}

export function appendReferralAdminGift(input: {
  user_id: number;
  user_name: string;
  kind: "gb" | "days";
  amount: number;
  admin_comment?: string;
  granted_by?: string;
  telegram_sent?: boolean;
  telegram_text?: string;
}): ReferralAdminGiftRow {
  const admin_comment = String(input.admin_comment ?? "").trim() || undefined;
  const granted_by = String(input.granted_by ?? "Администратор").trim() || "Администратор";
  const telegram_text = String(input.telegram_text ?? "").trim() || undefined;
  const row: ReferralAdminGiftRow = {
    id: randomBytes(8).toString("hex"),
    user_id: Math.floor(input.user_id),
    user_name: String(input.user_name ?? "").trim() || `Клиент #${Math.floor(input.user_id)}`,
    kind: input.kind,
    amount: Math.max(1, Math.floor(Number(input.amount) || 1)),
    created_at: new Date().toISOString(),
    granted_by,
    ...(admin_comment ? { admin_comment } : {}),
    ...(input.telegram_sent === true || input.telegram_sent === false ? { telegram_sent: input.telegram_sent } : {}),
    ...(telegram_text ? { telegram_text } : {}),
  };
  mutate((store) => {
    const prev = store.referral_admin_gifts ?? [];
    store.referral_admin_gifts = [...prev, row].slice(-500);
  });
  return row;
}

export function listReferralAdminGifts(): ReferralAdminGiftRow[] {
  const rows = readStore().referral_admin_gifts ?? [];
  return [...rows].sort((a, b) => {
    const ta = Date.parse(a.created_at);
    const tb = Date.parse(b.created_at);
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
  });
}

export function listReferralRewardsForInviterUsers(inviterUserIds: number[]): ReferralRewardRow[] {
  const ids = new Set(
    inviterUserIds
      .map((n) => Math.floor(Number(n)))
      .filter((n) => Number.isFinite(n) && n > 0),
  );
  if (ids.size === 0) return [];
  return readStore().referral_rewards.filter((r) => ids.has(r.inviter_user_id));
}

