import { Router } from "express";
import {
  claimPaymentSessionForAdminConfirm,
  deleteUser,
  findPdfReceiptUsage,
  getPaymentSession,
  getSubscriptionShop,
  getUser,
  listPdfReceiptUsages,
  listShopActivity,
  listUsers,
  normalizeSubscriptionShop,
  revertConfirmingSessionToStatus,
  setSubscriptionShop,
  type SubscriptionShopConfig,
} from "../db.js";
import { requireAuth } from "../middleware/requireAuth.js";
import {
  listPaymentSessionReport,
  payerDisplayName,
  clearPaymentSessionsReport,
  patchRevenueAmount,
  backfillAdminRenewalsFromCommunicationLog,
  createManualRevenueEntry,
  deleteRevenueEntry,
  syncActivePaymentSessionsToLog,
} from "../paymentSessionLogService.js";
import { applyConfirmedPaymentSession } from "../services/paymentService.js";
import type { PaymentSessionLogRow } from "../paymentSessionLogStore.js";
import { getPaymentSessionLog } from "../paymentSessionLogStore.js";
import { subscriptionPublicName } from "../telegram/format.js";
import { getTestPlanRuntimeMeta, resetAbandonedTestSubscriptionEligibility } from "../testSubscription.js";
import { refreshTestSubscriptionSegment } from "../db.js";
import { removeUserUuidFromAllServers, pushClientListToAllDeployedServers } from "../userSync.js";
import { resolveClientPaymentUrl } from "../paymentUrl.js";
import { localYmdInTz, projectTimezone } from "../projectTime.js";
import { getWhitelistPurchaseSettings } from "../whitelistPurchaseService.js";
import { saveWhitelistPurchaseSettings } from "../whitelistVaultDb.js";
import { sha256Hex } from "../pdfReceiptParser.js";
import {
  bankLabelRu,
  evaluateReceiptCore,
  matchParsedRecipient,
  parseReceiptBytesSmart,
  resolveExpectedPdfRecipients,
  resolveReceiptTimestampCandidates,
} from "../pdfReceiptVerify.js";
import { detectMediaKindAndMime } from "../receiptVisionExtractor.js";
import { isGeminiVisionConfigured } from "../telegram/geminiAi.js";

const router = Router();
router.use(requireAuth);

router.get("/", (_req, res) => {
  const shop = getSubscriptionShop();
  // Показываем только валидированную ссылку из магазина (без автоподстановок из env).
  res.json({ ...shop, payment_url: resolveClientPaymentUrl(shop.payment_url) });
});

router.get("/test-subscriptions", (_req, res) => {
  const meta = getTestPlanRuntimeMeta();
  const gb = meta.total_gb > 0 ? `${meta.total_gb} ГБ` : "безлимит";
  const now = Date.now();
  const entries = listUsers()
    .filter((u) => u.is_test_subscription === 1)
    .map((u) => {
      const enable = u.enable === 1 ? 1 : 0;
      const expiry_time = Number(u.expiry_time) || 0;
      const expired = expiry_time > 0 && expiry_time <= now;
      const active = enable === 1 && !expired;
      return {
        id: u.id,
        name: subscriptionPublicName(u),
        tg_id: String(u.tg_id ?? "").trim(),
        line: `${subscriptionPublicName(u)} — ${meta.title} (${gb} / ${meta.days} дн.)`,
        created_at: u.created_at,
        expiry_time,
        enable,
        active,
        status: active ? "active" : enable !== 1 ? "disabled" : "expired",
      };
    })
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  res.json({ entries });
});

router.delete("/test-subscriptions/:id(\\d+)", async (req, res) => {
  const id = Number(req.params.id);
  const row = getUser(id);
  if (!row || row.is_test_subscription !== 1) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  try {
    await removeUserUuidFromAllServers(row.vless_uuid);
    deleteUser(id);
    refreshTestSubscriptionSegment();
    void pushClientListToAllDeployedServers(undefined, { awaitSecondary: false }).catch(() => {});
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/test-subscriptions/reset", (_req, res) => {
  try {
    const result = resetAbandonedTestSubscriptionEligibility();
    refreshTestSubscriptionSegment();
    res.json({
      ok: true,
      ...result,
      message: `Сброшено ${result.cleared} из ${result.before}. Снова доступен тест тем, у кого нет подписки сейчас и не было за последний месяц.`,
    });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get("/activity", (_req, res) => {
  const rows = listShopActivity();
  const shop = getSubscriptionShop();
  const currentSubscriptions = listUsers()
    .filter((u) => u.enable === 1 && u.is_test_subscription !== 1)
    .map((u) => {
      const byGb = shop.plans.find((p) => p.total_gb === u.total_gb);
      const planLabel = byGb
        ? `${byGb.title} (${byGb.total_gb > 0 ? `${byGb.total_gb} ГБ` : "безлимит"} / ${byGb.days} дн.)`
        : `Индивидуальный (${u.total_gb > 0 ? `${u.total_gb} ГБ` : "безлимит"}, срок: ${u.expiry_time > 0 ? "есть" : "без срока"})`;
      return {
        line: `${subscriptionPublicName(u)} — ${planLabel}`,
        created_at: u.updated_at,
      };
    });
  const subscriptions = rows
    .filter((r) => r.kind === "subscription")
    .map((r) => ({
      line: `${r.user_name} — ${r.plan_title} (${r.total_gb && r.total_gb > 0 ? `${r.total_gb} ГБ` : "безлимит"} / ${r.days ?? 0} дн.)`,
      created_at: r.created_at,
    }));
  const topups = rows
    .filter((r) => r.kind === "topup")
    .map((r) => ({
      line: `${r.user_name} — докупка +${r.add_gb ?? 0} ГБ (${r.plan_title})`,
      created_at: r.created_at,
    }));
  res.json({ subscriptions: currentSubscriptions.length > 0 ? currentSubscriptions : subscriptions, topups });
});

function paymentSessionKindLabel(kind: PaymentSessionLogRow["kind"]): string {
  if (kind === "subscription") return "Подписка";
  if (kind === "topup") return "Докупка ГБ";
  if (kind === "test") return "Тестовая";
  if (kind === "white_lists") return "Белые списки";
  if (kind === "combo") return "Комбо";
  return "Доп. устройство";
}

function paymentSessionToDto(row: PaymentSessionLogRow) {
  const activeSess =
    row.status === "awaiting_proof" || row.status === "pending_admin" ? getPaymentSession(row.id) : undefined;
  const can_confirm =
    activeSess != null && (activeSess.status === "awaiting_proof" || activeSess.status === "pending_admin");
  return {
    id: row.id,
    status: row.status,
    can_confirm,
    kind: row.kind,
    kind_label: paymentSessionKindLabel(row.kind),
    channel: row.channel,
    payer_name: payerDisplayName(row),
    tg_chat_id: row.tg_chat_id,
    tg_user_id: row.tg_user_id,
    tg_username: row.tg_username ?? "",
    target_user_id: row.target_user_id ?? null,
    target_user_name: row.target_user_name ?? "",
    new_subscription_name: row.new_subscription_name ?? "",
    plan_id: row.plan_id,
    plan_title: row.plan_title,
    tariff_line: row.tariff_line,
    amount_rub: row.amount_rub,
    amount_original_rub: row.amount_original_rub ?? null,
    discount_label: row.discount_label ?? "",
    created_at: row.created_at,
    updated_at: row.updated_at,
    completed_at: row.completed_at ?? null,
    recent_messages: row.messages.slice(-5),
  };
}

router.get("/payment-sessions", (req, res) => {
  const from = String(req.query.from ?? "").trim();
  const to = String(req.query.to ?? "").trim();
  const status = String(req.query.status ?? "all").trim();
  const rows = listPaymentSessionReport({ from, to, status, limit: 500 });
  res.json({ sessions: rows.map(paymentSessionToDto) });
});

router.post("/payment-sessions/:id/confirm", async (req, res) => {
  const id = String(req.params.id ?? "").trim();
  if (!id) {
    res.status(400).json({ ok: false, error: "session_id_required", message: "Укажите ID сессии." });
    return;
  }
  const claimed = claimPaymentSessionForAdminConfirm(id);
  if (!claimed) {
    const logRow = getPaymentSessionLog(id);
    if (logRow?.status === "confirmed") {
      res.status(409).json({ ok: false, error: "already_confirmed", message: "Оплата уже подтверждена." });
      return;
    }
    res.status(404).json({
      ok: false,
      error: "session_not_found",
      message: "Активная сессия оплаты не найдена или уже обработана.",
    });
    return;
  }
  try {
    await applyConfirmedPaymentSession(claimed.session, id);
  } catch (e) {
    revertConfirmingSessionToStatus(id, claimed.previousStatus);
    syncActivePaymentSessionsToLog();
    res.status(500).json({
      ok: false,
      error: "confirm_failed",
      message: e instanceof Error ? e.message : String(e),
    });
    return;
  }
  const updatedLog = getPaymentSessionLog(id);
  if (updatedLog?.status === "cancelled") {
    res.status(409).json({
      ok: false,
      error: "activation_cancelled",
      message: "Не удалось активировать оплату (подписка или акция не найдена).",
      session: paymentSessionToDto(updatedLog),
    });
    return;
  }
  res.json({
    ok: true,
    session: updatedLog ? paymentSessionToDto(updatedLog) : null,
  });
});

router.post("/payment-sessions/clear", (req, res) => {
  const body = (req.body ?? {}) as { from?: unknown; to?: unknown; status?: unknown };
  const from = String(body.from ?? req.query.from ?? "").trim();
  const to = String(body.to ?? req.query.to ?? "").trim();
  const status = String(body.status ?? req.query.status ?? "all").trim();
  const result = clearPaymentSessionsReport({ from, to, status });
  res.json(result);
});

function revenueExcludedLookup(): { byId: Set<number>; byTg: Set<number> } {
  const byId = new Set<number>();
  const byTg = new Set<number>();
  for (const u of listUsers()) {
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

function revenueMonthKey(row: PaymentSessionLogRow, tz: string): string {
  const iso = String(row.completed_at || row.created_at || "").trim();
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  return localYmdInTz(ms, tz).slice(0, 7);
}

function parseMonthQuery(raw: unknown): string | null {
  const s = String(raw ?? "").trim();
  if (/^\d{4}-\d{2}$/.test(s)) return s;
  return null;
}

router.get("/revenue", (req, res) => {
  backfillAdminRenewalsFromCommunicationLog();
  const tz = projectTimezone();
  const nowMonth = localYmdInTz(Date.now(), tz).slice(0, 7);
  const month = parseMonthQuery(req.query.month) ?? nowMonth;
  const lookup = revenueExcludedLookup();
  const sessions = listPaymentSessionReport({ status: "confirmed", limit: 5000 });
  const filtered = sessions
    .filter((row) => row.status === "confirmed")
    .filter((row) => revenueMonthKey(row, tz) === month)
    .filter((row) => !revenueRowExcluded(row, lookup))
    .sort((a, b) => {
      const ta = Date.parse(String(a.completed_at || a.created_at));
      const tb = Date.parse(String(b.completed_at || b.created_at));
      return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
    });

  let totalRub = 0;
  const byChannel = { chat: 0, webapp: 0, admin: 0 };
  const rows = filtered.map((row) => {
    const amount = Math.max(0, Math.round(Number(row.amount_rub) || 0));
    totalRub += amount;
    if (row.channel === "webapp") byChannel.webapp += amount;
    else if (row.channel === "admin") byChannel.admin += amount;
    else byChannel.chat += amount;
    return {
      id: row.id,
      kind: row.kind,
      channel: row.channel,
      payer_name: payerDisplayName(row),
      target_user_id: row.target_user_id ?? null,
      target_user_name: row.target_user_name ?? "",
      plan_title: row.plan_title,
      tariff_line: row.tariff_line,
      amount_rub: amount,
      amount_original_rub: row.amount_original_rub ?? null,
      created_at: row.created_at,
      completed_at: row.completed_at ?? null,
    };
  });

  res.json({
    month,
    total_rub: totalRub,
    count: rows.length,
    by_channel: byChannel,
    rows,
  });
});

router.post("/revenue", (req, res) => {
  const body = (req.body ?? {}) as {
    user_id?: unknown;
    user_ids?: unknown;
    amount_rub?: unknown;
    completed_at?: unknown;
    plan_title?: unknown;
  };
  const idsRaw = Array.isArray(body.user_ids) ? body.user_ids : body.user_id != null ? [body.user_id] : [];
  const userIds = idsRaw
    .map((x) => Math.floor(Number(x)))
    .filter((n, i, arr) => Number.isFinite(n) && n > 0 && arr.indexOf(n) === i);
  if (userIds.length === 0) {
    res.status(400).json({ error: "user_id_required" });
    return;
  }
  const amount = Math.round(Number(body.amount_rub));
  if (!Number.isFinite(amount) || amount < 0) {
    res.status(400).json({ error: "invalid_amount_rub" });
    return;
  }
  const completedAt = String(body.completed_at ?? "").trim();
  const planTitle = String(body.plan_title ?? "").trim();
  const rows = [];
  const errors: { user_id: number; error: string }[] = [];
  for (const userId of userIds) {
    const user = getUser(userId);
    if (!user) {
      errors.push({ user_id: userId, error: "not_found" });
      continue;
    }
    if (user.exclude_from_revenue === 1) {
      errors.push({ user_id: userId, error: "user_excluded_from_revenue" });
      continue;
    }
    const created = createManualRevenueEntry({
      user,
      amount_rub: amount,
      ...(completedAt ? { completed_at: completedAt } : {}),
      ...(planTitle ? { plan_title: planTitle } : {}),
    });
    if (!created) {
      errors.push({ user_id: userId, error: "create_failed" });
      continue;
    }
    rows.push({
      id: created.id,
      kind: created.kind,
      channel: created.channel,
      payer_name: payerDisplayName(created),
      target_user_id: created.target_user_id ?? null,
      target_user_name: created.target_user_name ?? "",
      plan_title: created.plan_title,
      tariff_line: created.tariff_line,
      amount_rub: created.amount_rub,
      amount_original_rub: created.amount_original_rub ?? null,
      created_at: created.created_at,
      completed_at: created.completed_at ?? null,
    });
  }
  if (rows.length === 0) {
    res.status(400).json({ error: errors[0]?.error ?? "create_failed", errors });
    return;
  }
  res.json({
    ok: true,
    added: rows.length,
    rows,
    ...(rows[0] ? { row: rows[0] } : {}),
    ...(errors.length ? { errors } : {}),
  });
});

router.patch("/revenue/:id", (req, res) => {
  const id = String(req.params.id ?? "").trim();
  if (!id) {
    res.status(400).json({ error: "id_required" });
    return;
  }
  const body = (req.body ?? {}) as { amount_rub?: unknown };
  const amount = Math.round(Number(body.amount_rub));
  if (!Number.isFinite(amount) || amount < 0) {
    res.status(400).json({ error: "invalid_amount_rub" });
    return;
  }
  const updated = patchRevenueAmount(id, amount);
  if (!updated) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.json({
    ok: true,
    row: {
      id: updated.id,
      kind: updated.kind,
      channel: updated.channel,
      payer_name: payerDisplayName(updated),
      target_user_id: updated.target_user_id ?? null,
      target_user_name: updated.target_user_name ?? "",
      plan_title: updated.plan_title,
      tariff_line: updated.tariff_line,
      amount_rub: updated.amount_rub,
      amount_original_rub: updated.amount_original_rub ?? null,
      created_at: updated.created_at,
      completed_at: updated.completed_at ?? null,
    },
  });
});

router.delete("/revenue/:id", (req, res) => {
  const id = String(req.params.id ?? "").trim();
  if (!id) {
    res.status(400).json({ error: "id_required" });
    return;
  }
  const existing = getPaymentSessionLog(id);
  if (!existing) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  if (existing.channel !== "admin") {
    res.status(400).json({ error: "only_admin_rows_deletable" });
    return;
  }
  const removed = deleteRevenueEntry(id);
  if (!removed) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.json({ ok: true, id: removed.id });
});

router.put("/", (req, res) => {
  try {
    const body = (req.body ?? {}) as Partial<SubscriptionShopConfig>;
    const cur = getSubscriptionShop();
    const next = normalizeSubscriptionShop({
      ...cur,
      ...body,
      payment_methods: body.payment_methods ?? cur.payment_methods,
      pdf_auto_check: body.pdf_auto_check !== undefined ? body.pdf_auto_check : cur.pdf_auto_check,
      gift_subscription_enabled:
        body.gift_subscription_enabled !== undefined
          ? body.gift_subscription_enabled
          : cur.gift_subscription_enabled,
      gift_subscription_buyer_bonus_days:
        body.gift_subscription_buyer_bonus_days !== undefined
          ? body.gift_subscription_buyer_bonus_days
          : cur.gift_subscription_buyer_bonus_days,
    });
    setSubscriptionShop(next);
    res.json(next);
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/recalculate-stars", (req, res) => {
  try {
    const cur = getSubscriptionShop();
    const body = (req.body ?? {}) as {
      rub_per_star?: number;
      discount_percent?: number;
      mode?: "dynamic" | "fixed";
    };
    const rate =
      Number(body.rub_per_star) > 0
        ? Math.round(Number(body.rub_per_star) * 100) / 100
        : cur.stars.rub_per_star ?? 2.0;
    const discount =
      Number.isFinite(Number(body.discount_percent))
        ? Math.max(0, Math.min(90, Math.floor(Number(body.discount_percent))))
        : cur.stars.discount_percent ?? 0;
    const mode = body.mode === "fixed" ? "fixed" : "dynamic";

    const calcStars = (rub: number) => {
      if (!rub || rub <= 0) return 0;
      const base = rub / rate;
      const final = mode === "fixed" ? base * (1 - discount / 100) : base;
      return Math.max(1, Math.round(final));
    };

    const nextPlans = cur.plans.map((p) => ({
      ...p,
      price_stars: calcStars(p.price_rub),
    }));

    const nextTopups = cur.topup_plans.map((p) => ({
      ...p,
      price_stars: calcStars(p.price_rub),
    }));

    const nextTest = {
      ...cur.test_plan,
      price_stars:
        !cur.test_plan.is_free && cur.test_plan.price_rub > 0
          ? calcStars(cur.test_plan.price_rub)
          : cur.test_plan.price_stars,
    };

    const nextShop: SubscriptionShopConfig = {
      ...cur,
      stars: {
        ...cur.stars,
        enabled: true,
        rub_per_star: rate,
        discount_percent: mode === "fixed" ? 0 : discount,
      },
      plans: nextPlans,
      topup_plans: nextTopups,
      test_plan: nextTest,
    };

    setSubscriptionShop(nextShop);

    // Whitelist (БС) recalculation
    let wlUpdated = false;
    let wlPriceStars = 0;
    try {
      const wl = getWhitelistPurchaseSettings();
      if (wl.price_rub > 0) {
        wlPriceStars = calcStars(wl.price_rub);
        saveWhitelistPurchaseSettings({ price_stars: wlPriceStars });
        wlUpdated = true;
      }
    } catch (e) {
      console.warn("[subscriptionShop] whitelist stars recalculation failed:", e);
    }

    res.json({
      ok: true,
      shop: nextShop,
      whitelist: {
        updated: wlUpdated,
        price_stars: wlPriceStars,
      },
      mode,
      rub_per_star: rate,
      discount_percent: discount,
      updated_counts: {
        plans: nextPlans.length,
        topups: nextTopups.length,
        whitelist: wlUpdated ? 1 : 0,
      },
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get("/pdf-receipt-usages", (req, res) => {
  const limit = Math.max(1, Math.min(200, Math.floor(Number(req.query.limit) || 50)));
  res.json({ usages: listPdfReceiptUsages(limit), vision_configured: isGeminiVisionConfigured() });
});

router.post("/pdf-receipt-test", async (req, res) => {
  try {
    const body = (req.body ?? {}) as {
      pdf_base64?: unknown;
      file_base64?: unknown;
      expected_amount_rub?: unknown;
      recipients?: unknown;
      max_age_minutes?: unknown;
      screenshots_enabled?: unknown;
    };
    const raw = String(body.pdf_base64 ?? body.file_base64 ?? "").trim();
    if (!raw) {
      res.status(400).json({ error: "file_required" });
      return;
    }
    const mimeMatch = /^data:([^;,]+);base64,/i.exec(raw);
    const hintMime = mimeMatch?.[1]?.trim();
    const base64 = raw.replace(/^data:[^;,]+;base64,/i, "").trim();
    const bytes = Buffer.from(base64, "base64");
    if (!bytes.length || bytes.length > 10 * 1024 * 1024) {
      res.status(400).json({ error: "invalid_file_size" });
      return;
    }
    const detected = detectMediaKindAndMime(bytes, hintMime);
    if (!detected) {
      res.status(400).json({ error: "unsupported_receipt_format" });
      return;
    }

    const visionConfigured = isGeminiVisionConfigured();
    const savedShop = getSubscriptionShop();
    const draftScreenshotsEnabled =
      body.screenshots_enabled === undefined
        ? savedShop.pdf_auto_check?.screenshots_enabled !== false
        : Boolean(body.screenshots_enabled);

    if (detected.kind === "image" && (!visionConfigured || !draftScreenshotsEnabled)) {
      res.json({
        ok: true,
        source: "screenshot",
        vision_used: false,
        vision_configured: visionConfigured,
        bank: null,
        bank_label: "Неизвестный банк",
        status_ok: false,
        status_reason: !visionConfigured
          ? "Не настроен Gemini API key для распознавания скриншотов"
          : "Распознавание скриншотов выключено в настройках",
        amount_rub: null,
        amount_matches: null,
        date_raw: null,
        date_valid: false,
        recipient_phones: [],
        recipient_names: [],
        recipient_card_last4: [],
        recipient_matched: false,
        recipient_matched_by: null,
        tx_id: null,
        tx_key: null,
        duplicate: false,
        duplicate_session_id: null,
        lines_count: 0,
        would_auto_confirm: false,
        failure_reason: !visionConfigured
          ? "В настройках панели не задан Gemini API key (раздел «Бот» / AI)"
          : "Распознавание скриншотов выключено в настройках",
      });
      return;
    }

    const { parsed, visionUsed } = await parseReceiptBytesSmart(bytes, {
      mimeType: detected.mimeType,
      allowVisionFallback: true,
    });
    const fileSha256 = sha256Hex(bytes);
    const draftRecipients = Array.isArray(body.recipients)
      ? body.recipients.map((x) => String(x ?? "").replace(/\s+/g, " ").trim().slice(0, 120)).filter(Boolean).slice(0, 20)
      : null;
    const draftMaxAge =
      body.max_age_minutes != null && Number.isFinite(Number(body.max_age_minutes))
        ? Math.max(5, Math.min(1440, Math.floor(Number(body.max_age_minutes))))
        : null;
    const effectiveShop: SubscriptionShopConfig = {
      ...savedShop,
      pdf_auto_check: {
        ...savedShop.pdf_auto_check,
        enabled: true,
        screenshots_enabled: draftScreenshotsEnabled,
        ...(draftRecipients !== null ? { recipients: draftRecipients } : {}),
        ...(draftMaxAge !== null ? { max_age_minutes: draftMaxAge } : {}),
      },
    };
    const expectedRecipients = resolveExpectedPdfRecipients(effectiveShop);
    const recMatch = expectedRecipients.all.length > 0 ? matchParsedRecipient(parsed, expectedRecipients.all) : { matched: false };
    const existing = findPdfReceiptUsage({
      txKey: parsed.txKey ?? undefined,
      fileSha256,
    });
    const nowMs = Date.now();
    const maxAgeMs = Math.max(5, Math.min(1440, Number(effectiveShop.pdf_auto_check?.max_age_minutes) || 120)) * 60_000;
    const candidates = parsed.dateParts ? resolveReceiptTimestampCandidates(parsed.dateParts) : [];
    const dateValid = candidates.some((ts) => ts <= nowMs + 10 * 60_000 && nowMs - ts <= maxAgeMs);
    const expectedAmount = Number(body.expected_amount_rub);
    const hasExpectedAmount = Number.isFinite(expectedAmount) && expectedAmount > 0;
    const amountMatches =
      hasExpectedAmount && parsed.amountRub != null
        ? Math.abs(parsed.amountRub - expectedAmount) < 0.01
        : null;

    const evalRes = evaluateReceiptCore({
      parsed,
      fileSha256,
      expectedAmountRub: hasExpectedAmount ? expectedAmount : null,
      requireExpectedAmount: hasExpectedAmount,
      shop: effectiveShop,
      nowMs,
    });

    res.json({
      ok: true,
      source: parsed.source ?? (detected.kind === "image" ? "screenshot" : "pdf"),
      vision_used: visionUsed,
      vision_configured: visionConfigured,
      bank: parsed.bank,
      bank_label: bankLabelRu(parsed.bank, parsed.bankName),
      status_ok: parsed.statusOk,
      status_reason: parsed.statusReason ?? null,
      amount_rub: parsed.amountRub,
      amount_matches: amountMatches,
      date_raw: parsed.dateRaw,
      date_valid: dateValid,
      recipient_phones: parsed.recipientPhones,
      recipient_names: parsed.recipientNames,
      recipient_card_last4: parsed.recipientCardLast4,
      recipient_matched: recMatch.matched,
      recipient_matched_by: recMatch.matchedBy ?? null,
      tx_id: evalRes.ok ? evalRes.txId : parsed.txId,
      tx_key: evalRes.ok ? evalRes.txKey : parsed.txKey,
      duplicate: evalRes.ok ? false : evalRes.reasonCode === "duplicate_tx" || Boolean(existing),
      duplicate_session_id:
        (!evalRes.ok && evalRes.duplicateExisting?.session_id) || existing?.session_id || null,
      lines_count: parsed.rawLines.length,
      would_auto_confirm: evalRes.ok,
      needs_admin_review: evalRes.ok ? evalRes.needsAdminReview : false,
      review_reasons: evalRes.ok ? evalRes.reviewReasons : [],
      failure_reason: evalRes.ok ? null : evalRes.reasonText,
    });
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

export default router;
