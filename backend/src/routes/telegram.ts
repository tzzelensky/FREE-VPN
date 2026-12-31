import { Router, type Request, type Response } from "express";
import { timingSafeStringEqual } from "../adminCredentials.js";
import { getTelegramWebhookSecret, isTelegramWebhookEnabled } from "../telegram/env.js";
import { handleTelegramUpdate } from "../telegram/handleUpdate.js";

const router = Router();

async function handleWebhookRequest(req: Request, res: Response, providedSecret: string): Promise<void> {
  if (!isTelegramWebhookEnabled()) {
    res.status(404).end();
    return;
  }
  const want = getTelegramWebhookSecret();
  if (!want || !providedSecret || !timingSafeStringEqual(providedSecret, want)) {
    res.status(404).end();
    return;
  }
  try {
    await handleTelegramUpdate(req.body);
  } catch (e) {
    console.error("[telegram] webhook error:", e instanceof Error ? e.message : e);
  }
  // Всегда отвечаем 200 OK после валидации секрета, чтобы Telegram не ретраил битый апдейт 24 часа.
  res.sendStatus(200);
}

/**
 * Вебхук Telegram с передачей секрета в заголовке `X-Telegram-Bot-Api-Secret-Token`
 * (рекомендуемый способ, не оставляет секрет в URL/логах).
 */
router.post("/webhook", async (req, res) => {
  const headerSecret = String(req.get("x-telegram-bot-api-secret-token") ?? "").trim();
  await handleWebhookRequest(req, res, headerSecret);
});

/**
 * Legacy-вебхук Telegram с секретом в URL (сохранён для обратной совместимости).
 */
router.post("/webhook/:secret", async (req, res) => {
  const headerSecret = String(req.get("x-telegram-bot-api-secret-token") ?? "").trim();
  const provided = headerSecret || String(req.params.secret ?? "");
  await handleWebhookRequest(req, res, provided);
});

export default router;
