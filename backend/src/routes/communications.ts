import { Router } from "express";
import surveysRouter from "./surveys.js";
import { buildSegmentRows, toChatId } from "../communicationTargets.js";
import { readCommunicationPhoto, deleteCommunicationPhoto } from "../communicationMediaFiles.js";
import {
  createCommunicationSegment,
  deleteCommunicationSegment,
  ensureAbandonedTestPaymentSegment,
  ensureFormerClientsSegment,
  ensureMultiSubscriptionsSegment,
  ensureOpenedNoPurchaseSegment,
  ensureTestSubscriptionSegment,
  ensureWhitelistConnectedSegment,
  ABANDONED_TEST_PAYMENT_SEGMENT_NAME,
  FORMER_CLIENTS_SEGMENT_NAME,
  MULTI_SUBSCRIPTIONS_SEGMENT_NAME,
  OPENED_NO_PURCHASE_SEGMENT_NAME,
  getCommunicationMessageLogById,
  deleteCommunicationMessageLog,
  isAbandonedTestPaymentSystemSegment,
  isFormerClientsSystemSegment,
  isMultiSubscriptionsSystemSegment,
  isOpenedNoPurchaseSystemSegment,
  isSystemCommunicationSegment,
  isTestSubscriptionSystemSegment,
  isWhitelistConnectedSystemSegment,
  listAbandonedTestPaymentSegmentUserIds,
  listCommunicationMessageLog,
  listCommunicationSegments,
  listFormerClientsSegmentUserIds,
  listMultiSubscriptionsSegmentUserIds,
  listOpenedNoPurchaseSegmentUserIds,
  listTestSubscriptionSegmentUserIds,
  listUsers,
  listWhitelistConnectedSegmentUserIds,
  refreshAbandonedTestPaymentSegment,
  refreshFormerClientsSegment,
  refreshMultiSubscriptionsSegment,
  refreshOpenedNoPurchaseSegment,
  refreshTestSubscriptionSegment,
  refreshWhitelistConnectedSegment,
  updateCommunicationSegment,
  WHITELIST_CONNECTED_SEGMENT_NAME,
  type CommunicationSegmentRow,
} from "../db.js";
import { sweepExpiredManualWhitelistGrants } from "../whitelistVaultDb.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { getAutoCommunicationsConfig, setAutoCommunicationsConfig } from "../autoCommunicationsStore.js";
import { normalizeAutoCommunicationsConfig } from "../autoCommunicationsTypes.js";
import { getTelegramBotToken } from "../telegram/env.js";
import { telegramHasDialog } from "../telegram/api.js";
import { runAutoExpiryNotificationsOnce } from "../telegram/expiryNotify.js";
import triggerMailingsRouter from "./triggerMailings.js";
import {
  CommunicationSendError,
  executeCommunicationSend,
  normalizeScheduledPayload,
  type CommunicationSendPayload,
} from "../communicationSend.js";
import {
  addScheduledMailing,
  cancelScheduledMailing,
  listScheduledMailings,
} from "../scheduledMailingsStore.js";
import { getUserSettings } from "../userSettingsStore.js";
import { getUserMeta as getTriggerUserMeta } from "../triggerMailingsStore.js";
import { friendlyGeminiError, generateGeminiText, isGeminiConfigured } from "../telegram/geminiAi.js";
import {
  buildImagePromptUserMessage,
  MAIL_IMAGE_PROMPT_SYSTEM,
  parseImagePromptAiOutput,
} from "../communicationImagePrompt.js";

const MAIL_IMPROVE_INSTRUCTION =
  "Ты — опытный копирайтер и редактор маркетинговых рассылок и уведомлений VPN-сервиса для Telegram. " +
  "Улучши черновик пользователя: сделай текст живым, понятным, убедительным и аккуратным, сохранив смысл и все факты. " +
  "Пиши строго по-русски. Если в тексте есть переменные вроде {{username}}, {days_before_end}, {gb_before_end} или промокоды — обязательно сохрани их без изменений. " +
  "Разрешены только базовые Telegram HTML-теги <b>, <i>, <code>, <a href=\"...\">, без Markdown (** __ `). " +
  "Не отвечай от лица службы поддержки и не выдумывай цены, тарифы, сроки или фейковые кнопки вроде [Подписка]. " +
  "Держи компактный, читаемый объём. Верни только готовый улучшенный текст сообщения, без пояснений и кавычек вокруг.";

function stripMailImproveMarkup(text: string): string {
  return String(text ?? "")
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/__(.+?)__/g, "<i>$1</i>")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const router = Router();
router.use(requireAuth);

type SendBody = CommunicationSendPayload & { send_at?: unknown };

type SegmentBody = {
  name?: unknown;
  user_ids?: unknown;
  days_mode?: unknown;
  days_exact?: unknown;
  days_from?: unknown;
  days_to?: unknown;
  gb_mode?: unknown;
  gb_exact?: unknown;
  gb_from?: unknown;
  gb_to?: unknown;
  preset_enabled?: unknown;
  preset_text?: unknown;
};

router.get("/targets", async (_req, res) => {
  const base = listUsers().map((u) => ({
    id: u.id,
    name: u.name,
    tg_id: u.tg_id,
    enable: u.enable === 1,
  }));
  const CONCURRENCY = 8;
  const users: Array<
    (typeof base)[number] & {
      has_chat: boolean;
      allow_broadcasts: boolean;
      bot_blocked: boolean;
    }
  > = new Array(base.length);
  let nextIdx = 0;
  const workers = Math.min(CONCURRENCY, base.length);
  await Promise.all(
    Array.from({ length: workers }, async () => {
      while (nextIdx < base.length) {
        const i = nextIdx++;
        const u = base[i]!;
        const chatId = toChatId(u.tg_id);
        const has_chat = chatId ? await telegramHasDialog(chatId) : false;
        const allow_broadcasts = chatId ? getUserSettings(chatId).allow_broadcasts !== false : true;
        const bot_blocked = chatId ? Boolean(getTriggerUserMeta(chatId).bot_blocked) : false;
        users[i] = { ...u, has_chat, allow_broadcasts, bot_blocked };
      }
    }),
  );
  res.json({ users });
});

router.get("/auto-broadcasts", (_req, res) => {
  res.json(getAutoCommunicationsConfig());
});

router.put("/auto-broadcasts", (req, res) => {
  try {
    const next = setAutoCommunicationsConfig(normalizeAutoCommunicationsConfig(req.body));
    res.json(next);
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.post("/auto-broadcasts/run-expiry", async (_req, res) => {
  try {
    if (!getTelegramBotToken()) {
      res.status(503).json({ error: "telegram_not_configured" });
      return;
    }
    await runAutoExpiryNotificationsOnce({ force: true });
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

function parseSegmentBody(body: SegmentBody): Omit<CommunicationSegmentRow, "id" | "created_at" | "updated_at"> {
  return {
    name: String(body.name ?? "").trim().slice(0, 120),
    user_ids: Array.isArray(body.user_ids)
      ? [...new Set(body.user_ids.map((x) => Math.floor(Number(x))).filter((n) => Number.isFinite(n) && n > 0))]
      : [],
    days_mode:
      String(body.days_mode ?? "any").trim() === "exact" || String(body.days_mode ?? "any").trim() === "range"
        ? (String(body.days_mode ?? "any").trim() as "exact" | "range")
        : "any",
    days_exact: Math.max(0, Math.floor(Number(body.days_exact) || 0)),
    days_from: Math.max(0, Math.floor(Number(body.days_from) || 0)),
    days_to: Math.max(0, Math.floor(Number(body.days_to) || 0)),
    gb_mode:
      String(body.gb_mode ?? "any").trim() === "exact" || String(body.gb_mode ?? "any").trim() === "range"
        ? (String(body.gb_mode ?? "any").trim() as "exact" | "range")
        : "any",
    gb_exact: Math.max(0, Math.floor(Number(body.gb_exact) || 0)),
    gb_from: Math.max(0, Math.floor(Number(body.gb_from) || 0)),
    gb_to: Math.max(0, Math.floor(Number(body.gb_to) || 0)),
    preset_enabled:
      body.preset_enabled === true || body.preset_enabled === 1 || body.preset_enabled === "1",
    preset_text: String(body.preset_text ?? "").trim().slice(0, 4000),
  };
}

router.get("/segments", (_req, res) => {
  sweepExpiredManualWhitelistGrants();
  ensureTestSubscriptionSegment();
  refreshTestSubscriptionSegment();
  ensureWhitelistConnectedSegment();
  refreshWhitelistConnectedSegment();
  ensureFormerClientsSegment();
  refreshFormerClientsSegment();
  ensureAbandonedTestPaymentSegment();
  refreshAbandonedTestPaymentSegment();
  ensureMultiSubscriptionsSegment();
  refreshMultiSubscriptionsSegment();
  ensureOpenedNoPurchaseSegment();
  refreshOpenedNoPurchaseSegment();
  res.json({ segments: listCommunicationSegments() });
});

router.get("/history", (req, res) => {
  const limit = Number(req.query.limit);
  const from = String(req.query.from ?? "").trim();
  const to = String(req.query.to ?? "").trim();
  const manual =
    req.query.manual === "1" ||
    req.query.manual === "true" ||
    req.query.manual_only === "1" ||
    req.query.manual_only === "true";
  const rows = listCommunicationMessageLog(Number.isFinite(limit) ? limit : 200, {
    fromYmd: from || undefined,
    toYmd: to || undefined,
    manualOnly: manual,
  });
  res.json({ items: rows });
});

router.get("/history/:id", (req, res) => {
  const id = String(req.params.id ?? "").trim();
  const row = getCommunicationMessageLogById(id);
  if (!row) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.json(row);
});

router.get("/history/:id/photo", (req, res) => {
  const id = String(req.params.id ?? "").trim();
  const row = getCommunicationMessageLogById(id);
  if (!row?.photo_path) {
    res.status(404).json({ error: "photo_not_found" });
    return;
  }
  const photo = readCommunicationPhoto(row.photo_path);
  if (!photo) {
    res.status(404).json({ error: "photo_not_found" });
    return;
  }
  res.setHeader("Content-Type", photo.mime);
  res.setHeader(
    "Content-Disposition",
    `inline; filename="${encodeURIComponent(row.photo_name || photo.filename)}"`,
  );
  res.send(photo.bytes);
});

router.delete("/history/:id", (req, res) => {
  const id = String(req.params.id ?? "").trim();
  if (!id) {
    res.status(400).json({ error: "id_required" });
    return;
  }
  const removed = deleteCommunicationMessageLog(id);
  if (!removed) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  if (removed.photo_path) deleteCommunicationPhoto(removed.photo_path);
  res.json({ ok: true, id });
});

router.post("/segments", (req, res) => {
  try {
    const segment = createCommunicationSegment(parseSegmentBody((req.body ?? {}) as SegmentBody));
    res.status(201).json(segment);
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.patch("/segments/:id", (req, res) => {
  const id = String(req.params.id ?? "").trim();
  if (!id) {
    res.status(400).json({ error: "segment_id_required" });
    return;
  }
  const existing = listCommunicationSegments().find((s) => s.id === id);
  if (!existing) {
    res.status(404).json({ error: "segment_not_found" });
    return;
  }
  const body = parseSegmentBody((req.body ?? {}) as SegmentBody);
  if (isTestSubscriptionSystemSegment(existing)) {
    const updated = updateCommunicationSegment(id, {
      preset_enabled: body.preset_enabled,
      preset_text: body.preset_text,
      days_mode: "any",
      gb_mode: "any",
      user_ids: listTestSubscriptionSegmentUserIds(),
    });
    res.json(updated ?? refreshTestSubscriptionSegment());
    return;
  }
  if (isWhitelistConnectedSystemSegment(existing)) {
    sweepExpiredManualWhitelistGrants();
    const updated = updateCommunicationSegment(id, {
      name: WHITELIST_CONNECTED_SEGMENT_NAME,
      days_mode: "any",
      gb_mode: "any",
      user_ids: listWhitelistConnectedSegmentUserIds(),
      preset_enabled: false,
      preset_text: "",
    });
    res.json(updated ?? refreshWhitelistConnectedSegment());
    return;
  }
  if (isFormerClientsSystemSegment(existing)) {
    const updated = updateCommunicationSegment(id, {
      name: FORMER_CLIENTS_SEGMENT_NAME,
      days_mode: "any",
      gb_mode: "any",
      user_ids: listFormerClientsSegmentUserIds(),
      preset_enabled: false,
      preset_text: "",
    });
    res.json(updated ?? refreshFormerClientsSegment());
    return;
  }
  if (isAbandonedTestPaymentSystemSegment(existing)) {
    const updated = updateCommunicationSegment(id, {
      name: ABANDONED_TEST_PAYMENT_SEGMENT_NAME,
      days_mode: "any",
      gb_mode: "any",
      user_ids: listAbandonedTestPaymentSegmentUserIds(),
      preset_enabled: false,
      preset_text: "",
    });
    res.json(updated ?? refreshAbandonedTestPaymentSegment());
    return;
  }
  if (isMultiSubscriptionsSystemSegment(existing)) {
    const updated = updateCommunicationSegment(id, {
      name: MULTI_SUBSCRIPTIONS_SEGMENT_NAME,
      days_mode: "any",
      gb_mode: "any",
      user_ids: listMultiSubscriptionsSegmentUserIds(),
      preset_enabled: body.preset_enabled,
      preset_text: body.preset_text,
    });
    res.json(updated ?? refreshMultiSubscriptionsSegment());
    return;
  }
  if (isOpenedNoPurchaseSystemSegment(existing)) {
    const updated = updateCommunicationSegment(id, {
      name: OPENED_NO_PURCHASE_SEGMENT_NAME,
      days_mode: "any",
      gb_mode: "any",
      user_ids: listOpenedNoPurchaseSegmentUserIds(),
      preset_enabled: false,
      preset_text: "",
    });
    res.json(updated ?? refreshOpenedNoPurchaseSegment());
    return;
  }
  const updated = updateCommunicationSegment(id, body);
  if (!updated) {
    res.status(404).json({ error: "segment_not_found" });
    return;
  }
  res.json(updated);
});

router.delete("/segments/:id", (req, res) => {
  const id = String(req.params.id ?? "").trim();
  if (!id) {
    res.status(400).json({ error: "segment_id_required" });
    return;
  }
  const existing = listCommunicationSegments().find((s) => s.id === id);
  if (existing && isSystemCommunicationSegment(existing)) {
    res.status(403).json({ error: "system_segment_protected" });
    return;
  }
  const ok = deleteCommunicationSegment(id);
  if (!ok) {
    res.status(404).json({ error: "segment_not_found" });
    return;
  }
  res.json({ ok: true });
});

router.post("/segments/:id/refresh-test-subscriptions", (req, res) => {
  const id = String(req.params.id ?? "").trim();
  const existing = listCommunicationSegments().find((s) => s.id === id);
  if (!existing || !isSystemCommunicationSegment(existing)) {
    res.status(404).json({ error: "segment_not_found" });
    return;
  }
  if (isWhitelistConnectedSystemSegment(existing)) {
    sweepExpiredManualWhitelistGrants();
    const segment = refreshWhitelistConnectedSegment();
    res.json(segment);
    return;
  }
  if (isFormerClientsSystemSegment(existing)) {
    const segment = refreshFormerClientsSegment();
    res.json(segment);
    return;
  }
  if (isAbandonedTestPaymentSystemSegment(existing)) {
    const segment = refreshAbandonedTestPaymentSegment();
    res.json(segment);
    return;
  }
  if (isMultiSubscriptionsSystemSegment(existing)) {
    const segment = refreshMultiSubscriptionsSegment();
    res.json(segment);
    return;
  }
  if (isOpenedNoPurchaseSystemSegment(existing)) {
    const segment = refreshOpenedNoPurchaseSegment();
    res.json(segment);
    return;
  }
  const segment = refreshTestSubscriptionSegment();
  res.json(segment);
});

router.get("/segments/:id/users", async (req, res) => {
  const segmentId = String(req.params.id ?? "").trim();
  if (!segmentId) {
    res.status(400).json({ error: "segment_required" });
    return;
  }
  try {
    const rows = await buildSegmentRows(segmentId);
    res.json({
      users: rows.map((u) => ({ id: u.id, name: u.name, tg_id: u.tg_id })),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg === "segment_not_found") {
      res.status(404).json({ error: msg });
      return;
    }
    res.status(500).json({ error: msg });
  }
});


router.get("/scheduled", (_req, res) => {
  res.json({ items: listScheduledMailings("pending") });
});

router.delete("/scheduled/:id", (req, res) => {
  const id = String(req.params.id ?? "").trim();
  if (!id) {
    res.status(400).json({ error: "id_required" });
    return;
  }
  const job = cancelScheduledMailing(id);
  if (!job) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  res.json({ ok: true, id: job.id });
});

router.post("/improve-text", async (req, res) => {
  if (!isGeminiConfigured()) {
    res.status(503).json({ error: friendlyGeminiError("gemini_not_configured", "panel") });
    return;
  }
  const text = String((req.body as { text?: unknown } | undefined)?.text ?? "").trim();
  if (!text) {
    res.status(400).json({ error: "message_required" });
    return;
  }
  try {
    const improved = stripMailImproveMarkup(await generateGeminiText(MAIL_IMPROVE_INSTRUCTION, text));
    res.json({ improved });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    res.status(502).json({ error: friendlyGeminiError(msg, "panel") });
  }
});

router.post("/image-prompt", async (req, res) => {
  if (!isGeminiConfigured()) {
    res.status(503).json({ error: friendlyGeminiError("gemini_not_configured", "panel") });
    return;
  }
  const body = (req.body ?? {}) as { text?: unknown; title?: unknown; markText?: unknown };
  const text = String(body.text ?? "").trim().slice(0, 4000);
  const title = String(body.title ?? "").trim().slice(0, 200);
  const markText = String(body.markText ?? "").trim().slice(0, 200);
  if (!text && !title && !markText) {
    res.status(400).json({ error: "message_required" });
    return;
  }
  try {
    const userPayload = buildImagePromptUserMessage({ text, title, markText });
    const raw = await generateGeminiText(MAIL_IMAGE_PROMPT_SYSTEM, userPayload);
    const parsed = parseImagePromptAiOutput(raw);
    if (!parsed.prompt) {
      res.status(502).json({ error: "Не удалось сформировать промпт. Попробуйте ещё раз." });
      return;
    }
    res.json({
      ok: true,
      prompt: parsed.prompt,
      aspectRatio: parsed.aspectRatio,
      tip: parsed.tip,
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    res.status(502).json({ error: friendlyGeminiError(msg, "panel") });
  }
});

router.post("/send", async (req, res) => {
  if (!getTelegramBotToken()) {
    res.status(503).json({ error: "telegram_not_configured" });
    return;
  }

  const body = (req.body ?? {}) as SendBody;
  const sendAtRaw = String(body.send_at ?? "").trim();
  if (sendAtRaw) {
    const sendAtMs = Date.parse(sendAtRaw);
    if (!Number.isFinite(sendAtMs)) {
      res.status(400).json({ error: "invalid_send_at" });
      return;
    }
    if (sendAtMs > Date.now() + 15_000) {
      try {
        const payload = normalizeScheduledPayload(body);
        const job = addScheduledMailing(new Date(sendAtMs).toISOString(), payload);
        res.json({
          ok: true,
          scheduled: true,
          id: job.id,
          send_at: job.send_at,
          sent: 0,
          attempted: 0,
          failed: 0,
          failures: [],
        });
      } catch (e) {
        if (e instanceof CommunicationSendError) {
          res.status(e.status).json({ error: e.code });
          return;
        }
        res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
      }
      return;
    }
  }

  try {
    const result = await executeCommunicationSend(body);
    res.json(result);
  } catch (e) {
    if (e instanceof CommunicationSendError) {
      res.status(e.status).json({ error: e.code });
      return;
    }
    res.status(500).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.use("/surveys", surveysRouter);
router.use("/trigger-mailings", triggerMailingsRouter);

export default router;
