import { Router } from "express";
import {
  completeSupportAppeal,
  deleteSupportAppeal,
  getSupportAppeal,
  getSupportAppealsConfig,
  countNewSupportAppeals,
  listSupportAppeals,
  normalizeSupportAppealsConfig,
  setSupportAppealsConfig,
  takeSupportAppealInWork,
  type SupportAppealRow,
  type SupportAppealsConfig,
} from "../db.js";
import { requireAuth } from "../middleware/requireAuth.js";
import { parseDataUrl } from "../lib/dataUrl.js";
import { deleteAppealFiles, saveAppealAdminReplyPhoto } from "../supportAppealFiles.js";
import {
  appealUserPhotoCount,
  loadAppealUserPhotoBytes,
  notifyUserAppealClosed,
  notifyUserAppealInProgress,
} from "../supportAppealsNotify.js";
import { readAppealStoredPhoto } from "../supportAppealFiles.js";
import { friendlyGeminiError, generateGeminiText, isGeminiConfigured } from "../telegram/geminiAi.js";

const SUPPORT_REPLY_IMPROVE_INSTRUCTION =
  "Ты редактор ответов службы поддержки VPN-сервиса в Telegram. " +
  "Улучши черновик ответа администратора пользователю, у которого возникла проблема с VPN. " +
  "Сохрани смысл и все факты черновика. Пиши по-русски обычным текстом от лица поддержки. " +
  "Тон: спокойный, эмпатичный, понятный, без канцелярита, без рекламы и продаж. " +
  "Не используй HTML и Markdown: никаких <b> </b> <i> ** __ ` и прочих тегов. " +
  "Не выдумывай цены, тарифы, сроки, промокоды и кнопки. Не пиши фейковые кнопки в квадратных скобках. " +
  "Не раздувай текст — держи примерно тот же объём или чуть короче, если черновик длинный. " +
  "Верни только готовый текст ответа, без пояснений и кавычек вокруг.";

function stripImproveMarkup(text: string): string {
  return String(text ?? "")
    .replace(/<\/?(?:b|strong|i|em|u|s|code|pre)(?:\s[^>]*)?>/gi, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/__(.+?)__/g, "$1")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const router = Router();
router.use(requireAuth);

router.get("/", (_req, res) => {
  const appeals = listSupportAppeals().map((a) => ({
    ...a,
    photo_count: appealUserPhotoCount(a),
    text_preview: a.text.length > 120 ? `${a.text.slice(0, 120)}…` : a.text,
  }));
  res.json({
    config: getSupportAppealsConfig(),
    appeals,
  });
});

/** Для мобильного приложения и бейджа в панели: число обращений со статусом «new». */
router.get("/badge", (_req, res) => {
  res.json({ new_count: countNewSupportAppeals() });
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
    const improved = stripImproveMarkup(await generateGeminiText(SUPPORT_REPLY_IMPROVE_INSTRUCTION, text));
    res.json({ improved });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    res.status(502).json({ error: friendlyGeminiError(msg, "panel") });
  }
});

router.put("/config", (req, res) => {
  try {
    const cur = getSupportAppealsConfig();
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const merged: SupportAppealsConfig = {
      enabled: body.enabled !== undefined ? Boolean(body.enabled) : cur.enabled,
      ai_first_line_enabled:
        body.ai_first_line_enabled !== undefined
          ? Boolean(body.ai_first_line_enabled)
          : Boolean(cur.ai_first_line_enabled),
    };
    const next = normalizeSupportAppealsConfig(merged);
    setSupportAppealsConfig(next);
    res.json(next);
  } catch (e) {
    res.status(400).json({ error: e instanceof Error ? e.message : String(e) });
  }
});

router.get("/:id/photo/:photoIndex", async (req, res) => {
  const id = String(req.params.id ?? "").trim();
  const index = Math.max(0, Math.floor(Number(req.params.photoIndex) || 0));
  const row = getSupportAppeal(id);
  if (!row) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  if (index >= appealUserPhotoCount(row)) {
    res.status(404).json({ error: "photo_not_found" });
    return;
  }
  try {
    const hit = await loadAppealUserPhotoBytes(row, index);
    if (!hit) {
      res.status(404).json({ error: "photo_unavailable" });
      return;
    }
    res.setHeader("Content-Type", hit.mime);
    res.setHeader("Cache-Control", "private, max-age=300");
    res.send(hit.bytes);
  } catch (e) {
    console.error("[support] photo:", e);
    res.status(502).json({ error: "photo_fetch_failed" });
  }
});

router.get("/:id/reply-photo/:photoIndex", (req, res) => {
  const id = String(req.params.id ?? "").trim();
  const index = Math.max(0, Math.floor(Number(req.params.photoIndex) || 0));
  const row = getSupportAppeal(id);
  if (!row) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  const paths = row.admin_reply_photo_paths ?? [];
  if (index >= paths.length) {
    res.status(404).json({ error: "photo_not_found" });
    return;
  }
  const hit = readAppealStoredPhoto(paths[index]!);
  if (!hit) {
    res.status(404).json({ error: "photo_unavailable" });
    return;
  }
  res.setHeader("Content-Type", hit.mime);
  res.setHeader("Cache-Control", "private, max-age=300");
  res.send(hit.bytes);
});

router.post("/:id/take", async (req, res) => {
  const id = String(req.params.id ?? "").trim();
  if (!id) {
    res.status(400).json({ error: "bad_id" });
    return;
  }
  const cur = getSupportAppeal(id);
  if (!cur) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  if (cur.status !== "new") {
    res.status(409).json({ error: "already_handled", status: cur.status });
    return;
  }
  const next = takeSupportAppealInWork(id);
  if (!next) {
    res.status(409).json({ error: "take_failed" });
    return;
  }
  try {
    await notifyUserAppealInProgress(next);
  } catch (e) {
    console.error("[support] take notify user:", e);
  }
  res.json({ ok: true, appeal: enrichAppeal(next) });
});

router.delete("/:id", (req, res) => {
  const id = String(req.params.id ?? "").trim();
  if (!id) {
    res.status(400).json({ error: "bad_id" });
    return;
  }
  const cur = getSupportAppeal(id);
  if (!cur) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  if (!deleteSupportAppeal(id)) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  try {
    deleteAppealFiles(id);
  } catch (e) {
    console.error("[support] delete files:", e);
  }
  res.json({ ok: true });
});

router.post("/:id/complete", async (req, res) => {
  const id = String(req.params.id ?? "").trim();
  const replyText = String((req.body as { reply_text?: unknown })?.reply_text ?? "").trim();
  if (!id) {
    res.status(400).json({ error: "bad_id" });
    return;
  }
  if (!replyText) {
    res.status(400).json({ error: "reply_text_required" });
    return;
  }
  const cur = getSupportAppeal(id);
  if (!cur) {
    res.status(404).json({ error: "not_found" });
    return;
  }
  if (cur.status !== "in_progress") {
    res.status(409).json({ error: "not_in_progress", status: cur.status });
    return;
  }
  const photosRaw = Array.isArray((req.body as { photos?: unknown }).photos)
    ? (req.body as { photos: unknown[] }).photos
    : [];
  const replyPaths: string[] = [];
  for (let i = 0; i < Math.min(photosRaw.length, 5); i++) {
    const item = photosRaw[i];
    if (!item || typeof item !== "object") continue;
    const o = item as { base64?: unknown; mime?: unknown; name?: unknown };
    const b64 = String(o.base64 ?? "").trim();
    const parsed = parseDataUrl(b64.startsWith("data:") ? b64 : `data:image/jpeg;base64,${b64}`);
    if (!parsed) continue;
    replyPaths.push(saveAppealAdminReplyPhoto(id, i, parsed.bytes, parsed.mime));
  }
  const next = completeSupportAppeal(id, {
    admin_reply_text: replyText,
    admin_reply_photo_paths: replyPaths,
  });
  if (!next) {
    res.status(409).json({ error: "complete_failed" });
    return;
  }
  try {
    await notifyUserAppealClosed(next);
  } catch (e) {
    console.error("[support] complete notify user:", e);
  }
  res.json({ ok: true, appeal: enrichAppeal(next) });
});

function enrichAppeal(a: SupportAppealRow) {
  return {
    ...a,
    photo_count: appealUserPhotoCount(a),
    text_preview: a.text.length > 120 ? `${a.text.slice(0, 120)}…` : a.text,
  };
}

export default router;
