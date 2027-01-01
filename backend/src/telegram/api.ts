import dns from "node:dns";
import { getTelegramBotToken, telegramApiBase } from "./env.js";

try {
  dns.setDefaultResultOrder("ipv4first");
} catch {
  /* ignore on runtimes without setDefaultResultOrder */
}

type TelegramOk<T> =
  | { ok: true; result: T }
  | { ok: false; error_code?: number; description?: string; parameters?: { retry_after?: number } };

const RETRY_DELAYS_MS = [600, 1800];

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatFetchError(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  const cause = (e as Error & { cause?: unknown }).cause;
  if (cause && typeof cause === "object") {
    const c = cause as { code?: unknown; errno?: unknown; message?: unknown };
    const code = typeof c.code === "string" ? c.code : typeof c.errno === "string" ? c.errno : "";
    const detail = code || (typeof c.message === "string" ? c.message : "");
    if (detail && !e.message.includes(detail)) {
      return `${e.message} (${detail})`;
    }
  }
  return e.message;
}

function isRetryableHttpStatus(status: number): boolean {
  return status === 429 || status === 408 || (status >= 500 && status <= 599);
}

async function tgCall<T>(
  method: string,
  body: Record<string, unknown>,
  opts?: { timeoutMs?: number; maxAttempts?: number; signal?: AbortSignal },
): Promise<TelegramOk<T>> {
  const token = getTelegramBotToken();
  if (!token) return { ok: false, description: "no_token" };
  const url = `${telegramApiBase()}/bot${token}/${method}`;
  const timeoutMs = opts?.timeoutMs ?? (method === "getUpdates" ? 60_000 : 15_000);
  const isTest = Boolean(process.env.VITEST || process.env.NODE_ENV === "test");
  const maxAttempts =
    typeof opts?.maxAttempts === "number" && opts.maxAttempts >= 1
      ? Math.floor(opts.maxAttempts)
      : method === "getUpdates"
        ? 1
        : 1 + RETRY_DELAYS_MS.length;
  const payload = JSON.stringify(body);

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json; charset=utf-8" },
        signal: opts?.signal ? AbortSignal.any([opts.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
        body: payload,
      });
    } catch (e) {
      if (opts?.signal?.aborted) return { ok: false, description: "cancelled" };
      const msg = formatFetchError(e);
      if (attempt < maxAttempts) {
        const delayMs = isTest ? 10 : RETRY_DELAYS_MS[attempt - 1]!;
        console.warn(`[telegram] fetch ${method} attempt ${attempt}/${maxAttempts} failed (${msg}), retry in ${delayMs}ms`);
        await sleepMs(delayMs);
        continue;
      }
      console.error(`[telegram] fetch ${method}:`, msg);
      return { ok: false, description: `network: ${msg}` };
    }
    let data: TelegramOk<T>;
    try {
      data = (await res.json()) as TelegramOk<T>;
    } catch {
      if (opts?.signal?.aborted) return { ok: false, description: "cancelled" };
      if (attempt < maxAttempts && isRetryableHttpStatus(res.status)) {
        const delayMs = isTest ? 10 : RETRY_DELAYS_MS[attempt - 1]!;
        console.warn(`[telegram] ${method}: non-JSON HTTP ${res.status} (attempt ${attempt}/${maxAttempts}), retry in ${delayMs}ms`);
        await sleepMs(delayMs);
        continue;
      }
      console.error(`[telegram] ${method}: non-JSON response`, res.status);
      return { ok: false, description: "invalid_response" };
    }
    if (!data.ok) {
      const status = data.error_code ?? res.status;
      if (attempt < maxAttempts && isRetryableHttpStatus(status)) {
        const retryAfterSec = Number(data.parameters?.retry_after ?? 0);
        const delayMs = isTest
          ? 10
          : retryAfterSec > 0
            ? Math.min(retryAfterSec * 1000 + 200, 60_000)
            : RETRY_DELAYS_MS[attempt - 1]!;
        console.warn(
          `[telegram] ${method} transient ${status} (attempt ${attempt}/${maxAttempts}): ${data.description ?? ""}, retry in ${delayMs}ms`,
        );
        await sleepMs(delayMs);
        continue;
      }
      console.error(`[telegram] ${method} failed:`, data.description ?? res.status);
    }
    return data;
  }
  return { ok: false, description: "network: retries_exhausted" };
}

async function tgMultipartCall<T>(method: string, form: FormData): Promise<TelegramOk<T>> {
  const token = getTelegramBotToken();
  if (!token) return { ok: false, description: "no_token" };
  const url = `${telegramApiBase()}/bot${token}/${method}`;
  const isTest = Boolean(process.env.VITEST || process.env.NODE_ENV === "test");
  const maxAttempts = 1 + RETRY_DELAYS_MS.length;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        signal: AbortSignal.timeout(20_000),
        body: form,
      });
    } catch (e) {
      const msg = formatFetchError(e);
      if (attempt < maxAttempts) {
        const delayMs = isTest ? 10 : RETRY_DELAYS_MS[attempt - 1]!;
        console.warn(`[telegram] fetch ${method} attempt ${attempt}/${maxAttempts} failed (${msg}), retry in ${delayMs}ms`);
        await sleepMs(delayMs);
        continue;
      }
      console.error(`[telegram] fetch ${method}:`, msg);
      return { ok: false, description: `network: ${msg}` };
    }
    let data: TelegramOk<T>;
    try {
      data = (await res.json()) as TelegramOk<T>;
    } catch {
      if (attempt < maxAttempts && isRetryableHttpStatus(res.status)) {
        const delayMs = isTest ? 10 : RETRY_DELAYS_MS[attempt - 1]!;
        console.warn(`[telegram] ${method}: non-JSON HTTP ${res.status} (attempt ${attempt}/${maxAttempts}), retry in ${delayMs}ms`);
        await sleepMs(delayMs);
        continue;
      }
      console.error(`[telegram] ${method}: non-JSON response`, res.status);
      return { ok: false, description: "invalid_response" };
    }
    if (!data.ok) {
      const status = data.error_code ?? res.status;
      if (attempt < maxAttempts && isRetryableHttpStatus(status)) {
        const retryAfterSec = Number(data.parameters?.retry_after ?? 0);
        const delayMs = isTest
          ? 10
          : retryAfterSec > 0
            ? Math.min(retryAfterSec * 1000 + 200, 60_000)
            : RETRY_DELAYS_MS[attempt - 1]!;
        console.warn(
          `[telegram] ${method} transient ${status} (attempt ${attempt}/${maxAttempts}): ${data.description ?? ""}, retry in ${delayMs}ms`,
        );
        await sleepMs(delayMs);
        continue;
      }
      console.error(`[telegram] ${method} failed:`, data.description ?? res.status);
    }
    return data;
  }
  return { ok: false, description: "network: retries_exhausted" };
}

export async function sendTelegramMessage(
  chatId: number,
  text: string,
  opts?: { timeoutMs?: number; maxAttempts?: number },
): Promise<void> {
  const r = await tgCall<unknown>(
    "sendMessage",
    {
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
    },
    opts,
  );
  if (!r.ok) throw new Error(r.description ?? "sendMessage failed");
}

export async function sendTelegramHtml(
  chatId: number,
  text: string,
  reply_markup?: unknown,
): Promise<number | undefined> {
  const r = await tgCall<{ message_id: number }>("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...(reply_markup ? { reply_markup } : {}),
  });
  if (!r.ok) throw new Error(r.description ?? "sendMessage failed");
  const mid = r.result?.message_id;
  if (typeof mid === "number") pushBotScreenMessage(chatId, mid);
  return mid;
}

/** Как sendTelegramHtml, но сообщение не считается экраном меню — навигация его не удалит. */
export async function sendTelegramHtmlKeep(
  chatId: number,
  text: string,
  reply_markup?: unknown,
): Promise<number | undefined> {
  const r = await tgCall<{ message_id: number }>("sendMessage", {
    chat_id: chatId,
    text,
    parse_mode: "HTML",
    disable_web_page_preview: true,
    ...(reply_markup ? { reply_markup } : {}),
  });
  if (!r.ok) throw new Error(r.description ?? "sendMessage failed");
  return r.result?.message_id;
}

const TG_CHAT_MAP_MAX = 5000;
const lastBotMessageIdByChat = new Map<number, number>();
const botScreenStackByChat = new Map<number, number[]>();

function setBoundedMap<K, V>(map: Map<K, V>, key: K, value: V, max = TG_CHAT_MAP_MAX): void {
  if (map.size >= max && !map.has(key)) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
  map.set(key, value);
}

export function rememberLastBotMessageId(chatId: number, messageId: number): void {
  setBoundedMap(lastBotMessageIdByChat, chatId, messageId);
}

export function pushBotScreenMessage(chatId: number, messageId: number): void {
  rememberLastBotMessageId(chatId, messageId);
  const stack = botScreenStackByChat.get(chatId) ?? [];
  stack.push(messageId);
  if (stack.length > 20) stack.splice(0, stack.length - 20);
  setBoundedMap(botScreenStackByChat, chatId, stack);
}

export function getLastBotMessageId(chatId: number): number | undefined {
  const stack = botScreenStackByChat.get(chatId);
  if (stack && stack.length > 0) return stack[stack.length - 1];
  return lastBotMessageIdByChat.get(chatId);
}

export function forgetAllBotScreens(chatId: number): void {
  botScreenStackByChat.delete(chatId);
  lastBotMessageIdByChat.delete(chatId);
}

export function forgetBotScreenMessage(chatId: number, messageId: number): void {
  const stack = botScreenStackByChat.get(chatId) ?? [];
  const idx = stack.lastIndexOf(messageId);
  if (idx >= 0) stack.splice(idx, 1);
  if (stack.length > 0) lastBotMessageIdByChat.set(chatId, stack[stack.length - 1]!);
  else lastBotMessageIdByChat.delete(chatId);
}

export type TelegramScreenRef = { messageId: number; threadId?: number };

/** Заменяет текст экрана (fallback, если deleteMessage не сработал). */
export async function editTelegramMessageText(
  chatId: number,
  messageId: number,
  text: string,
  opts?: { reply_markup?: unknown; parseMode?: "HTML" | null; threadId?: number },
): Promise<boolean> {
  const body: Record<string, unknown> = {
    chat_id: chatId,
    message_id: messageId,
    text,
    disable_web_page_preview: true,
  };
  if (opts?.threadId != null) body.message_thread_id = opts.threadId;
  if (opts?.parseMode !== null) body.parse_mode = "HTML";
  if (opts?.reply_markup !== undefined) body.reply_markup = opts.reply_markup;

  const r = await tgCall<boolean>("editMessageText", body);
  if (!r.ok) {
    console.warn(
      "[telegram] editMessageText failed:",
      r.description ?? "unknown",
      "chat=",
      chatId,
      "msg=",
      messageId,
    );
    return false;
  }
  return true;
}

export async function editTelegramHtml(
  chatId: number,
  messageId: number,
  html: string,
  replyMarkup?: unknown,
  threadId?: number,
): Promise<boolean> {
  return editTelegramMessageText(chatId, messageId, html, {
    reply_markup: replyMarkup,
    parseMode: "HTML",
    threadId,
  });
}

export async function editTelegramReplyMarkup(
  chatId: number,
  messageId: number,
  reply_markup: unknown,
  threadId?: number,
): Promise<boolean> {
  const body: Record<string, unknown> = {
    chat_id: chatId,
    message_id: messageId,
    reply_markup,
  };
  if (threadId != null) body.message_thread_id = threadId;
  const r = await tgCall<boolean>("editMessageReplyMarkup", body);
  if (!r.ok) {
    console.warn(
      "[telegram] editMessageReplyMarkup failed:",
      r.description ?? "unknown",
      "chat=",
      chatId,
      "msg=",
      messageId,
    );
    return false;
  }
  return true;
}

const dialogCache = new Map<number, { ok: boolean; expiresAt: number }>();

/**
 * Проверка, есть ли у бота доступ к чату (диалог начат и бот не заблокирован).
 * Возвращает false при любой ошибке/недоступности.
 * Кэширует результат (5 мин для успеха, 2 мин для ошибки) во избежание Telegram 429 rate limit.
 */
export async function telegramHasDialog(chatId: number): Promise<boolean> {
  const cached = dialogCache.get(chatId);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.ok;
  }
  const r = await tgCall<unknown>("getChat", { chat_id: chatId });
  const ttl = r.ok ? 5 * 60 * 1000 : 2 * 60 * 1000;
  setBoundedMap(dialogCache, chatId, { ok: r.ok, expiresAt: Date.now() + ttl });
  return r.ok;
}

/** Удаляет сообщение бота в чате (например, экран с inline-кнопкой «В меню»). */
export async function deleteTelegramMessage(
  chatId: number,
  messageId: number,
  threadId?: number,
): Promise<boolean> {
  forgetBotScreenMessage(chatId, messageId);
  const body: Record<string, unknown> = {
    chat_id: Number(chatId),
    message_id: Number(messageId),
  };
  if (threadId != null) body.message_thread_id = Number(threadId);
  const r = await tgCall<boolean>("deleteMessage", body);
  if (!r.ok) {
    console.error(
      "[telegram] deleteMessage failed:",
      r.description ?? "unknown",
      "chat=",
      chatId,
      "msg=",
      messageId,
      "thread=",
      threadId ?? "—",
    );
    return false;
  }
  return true;
}

export async function answerCallbackQuery(
  callbackQueryId: string,
  opts?: { text?: string; show_alert?: boolean },
): Promise<void> {
  const r = await tgCall("answerCallbackQuery", {
    callback_query_id: callbackQueryId,
    text: opts?.text,
    show_alert: opts?.show_alert ?? false,
  });
  if (!r.ok) {
    console.error("[telegram] answerCallbackQuery failed:", r.description);
  }
}

export type InlineQueryResultArticle = {
  type: "article";
  id: string;
  title: string;
  description?: string;
  input_message_content: {
    message_text: string;
    parse_mode?: "HTML";
    disable_web_page_preview?: boolean;
  };
  reply_markup?: {
    inline_keyboard: Array<Array<{ text: string; url?: string }>>;
  };
};

let cachedBotUsername: string | null = null;
let botUsernameInFlight: Promise<string> | null = null;
let lastBotUsernameAttemptAt = 0;
const BOT_USERNAME_RETRY_COOLDOWN_MS = 60_000;

/** Синхронно возвращает username бота из TELEGRAM_BOT_USERNAME или кэша getMe(). */
export function getCachedBotUsername(): string {
  const fromEnv = String(process.env.TELEGRAM_BOT_USERNAME ?? "").trim().replace(/^@/, "");
  if (fromEnv) return fromEnv;
  if (cachedBotUsername) return cachedBotUsername;
  // Если кэш холодный и токен настроен (вне Vitest), подогреваем getMe в фоне с троттлингом.
  if (
    cachedBotUsername === null &&
    !process.env.VITEST &&
    getTelegramBotToken() &&
    Date.now() - lastBotUsernameAttemptAt >= BOT_USERNAME_RETRY_COOLDOWN_MS
  ) {
    void resolveTelegramBotUsername().catch(() => {});
  }
  return "";
}

/** Явно обновляет кэш username бота (например, после успешного /getMe). */
export function setCachedBotUsername(username: string): void {
  const clean = String(username ?? "").trim().replace(/^@/, "");
  if (clean) cachedBotUsername = clean;
}

/** Сбрасывает кэш username бота (например, при смене токена или в тестах). */
export function clearCachedBotUsername(): void {
  cachedBotUsername = null;
  botUsernameInFlight = null;
  lastBotUsernameAttemptAt = 0;
}

const BOT_USERNAME_FAIL_COOLDOWN_MS = 60_000;

/** Возвращает username бота из TELEGRAM_BOT_USERNAME или запрашивает getMe (с кэшем). */
export async function resolveTelegramBotUsername(): Promise<string> {
  const fromEnv = String(process.env.TELEGRAM_BOT_USERNAME ?? "").trim().replace(/^@/, "");
  if (fromEnv) return fromEnv;
  if (cachedBotUsername !== null) return cachedBotUsername;
  if (botUsernameInFlight) return botUsernameInFlight;
  if (lastBotUsernameAttemptAt > 0 && Date.now() - lastBotUsernameAttemptAt < BOT_USERNAME_FAIL_COOLDOWN_MS) {
    return "";
  }
  lastBotUsernameAttemptAt = Date.now();
  botUsernameInFlight = (async () => {
    try {
      const r = await tgCall<{ username?: string }>("getMe", {}, { maxAttempts: 1, timeoutMs: 4_000 });
      const resolved = r.ok ? String(r.result?.username ?? "").trim().replace(/^@/, "") : "";
      if (resolved) cachedBotUsername = resolved;
      return resolved;
    } finally {
      botUsernameInFlight = null;
    }
  })();
  return botUsernameInFlight;
}

export async function answerInlineQuery(
  inlineQueryId: string,
  results: InlineQueryResultArticle[],
  opts?: { cache_time?: number; is_personal?: boolean; next_offset?: string },
): Promise<boolean> {
  const r = await tgCall<boolean>("answerInlineQuery", {
    inline_query_id: inlineQueryId,
    results,
    cache_time: opts?.cache_time ?? 5,
    is_personal: opts?.is_personal ?? true,
    ...(opts?.next_offset ? { next_offset: opts.next_offset } : {}),
  });
  if (!r.ok) {
    console.error("[telegram] answerInlineQuery failed:", r.description);
    return false;
  }
  return true;
}

export async function configureMiniAppMenu(url: string): Promise<void> {
  const button = { type: "web_app", text: "Открыть приложение", web_app: { url } };
  const existing = await tgCall<{ type: string; text?: string; web_app?: { url?: string } }>("getChatMenuButton", {});
  if (!existing.ok) throw new Error("Cannot read Telegram menu");
  if (existing.result?.type === "web_app" && existing.result.web_app?.url === url && existing.result.text === button.text) return;
  const response = await tgCall<boolean>("setChatMenuButton", { menu_button: button });
  if (!response.ok || !response.result) throw new Error("Cannot set Telegram menu");
}

export async function telegramDeleteWebhook(): Promise<void> {
  const r = await tgCall<boolean>("deleteWebhook", { drop_pending_updates: false });
  if (!r.ok) throw new Error(r.description ?? "deleteWebhook failed");
}

export async function sendTelegramPhoto(
  chatId: number,
  photoFileId: string,
  caption: string,
  opts?: { reply_markup?: unknown; parse_mode?: "HTML"; reply_to_message_id?: number },
): Promise<void> {
  const r = await tgCall<unknown>("sendPhoto", {
    chat_id: chatId,
    photo: photoFileId,
    caption,
    parse_mode: opts?.parse_mode ?? "HTML",
    ...(opts?.reply_to_message_id ? { reply_to_message_id: opts.reply_to_message_id } : {}),
    ...(opts?.reply_markup ? { reply_markup: opts.reply_markup } : {}),
  });
  if (!r.ok) throw new Error(r.description ?? "sendPhoto failed");
}

export async function editMessageText(
  chatId: number,
  messageId: number,
  text: string,
  opts?: { parse_mode?: "HTML"; reply_markup?: unknown },
): Promise<boolean> {
  const r = await tgCall<unknown>("editMessageText", {
    chat_id: chatId,
    message_id: messageId,
    text,
    parse_mode: opts?.parse_mode ?? "HTML",
    disable_web_page_preview: true,
    ...(opts?.reply_markup !== undefined ? { reply_markup: opts.reply_markup } : {}),
  });
  if (!r.ok) {
    console.error("[telegram] editMessageText failed:", r.description);
    return false;
  }
  return true;
}

export async function sendTelegramDocument(
  chatId: number,
  document: string,
  opts?: { caption?: string; parse_mode?: "HTML"; reply_to_message_id?: number; reply_markup?: unknown },
): Promise<void> {
  const r = await tgCall<unknown>("sendDocument", {
    chat_id: chatId,
    document,
    ...(opts?.caption ? { caption: opts.caption, parse_mode: opts?.parse_mode ?? "HTML" } : {}),
    ...(opts?.reply_to_message_id ? { reply_to_message_id: opts.reply_to_message_id } : {}),
    ...(opts?.reply_markup ? { reply_markup: opts.reply_markup } : {}),
  });
  if (!r.ok) throw new Error(r.description ?? "sendDocument failed");
}

const DEFAULT_MAX_DOWNLOAD_BYTES = 10 * 1024 * 1024;

export async function downloadTelegramFile(
  fileId: string,
  opts?: { maxBytes?: number },
): Promise<{ bytes: Buffer; filePath: string } | null> {
  const token = getTelegramBotToken();
  const id = String(fileId ?? "").trim();
  if (!token || !id) return null;
  const maxBytes = Math.max(1024, Math.floor(opts?.maxBytes ?? DEFAULT_MAX_DOWNLOAD_BYTES));
  const info = await tgCall<{ file_path?: string; file_size?: number }>("getFile", { file_id: id });
  if (!info.ok) return null;
  const filePath = String(info.result?.file_path ?? "").trim();
  if (!filePath) return null;
  if (typeof info.result?.file_size === "number" && info.result.file_size > maxBytes) {
    console.warn("[telegram] file too large to download:", info.result.file_size, id);
    return null;
  }
  const url = `${telegramApiBase()}/file/bot${token}/${filePath}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) {
        if (attempt === 0 && isRetryableHttpStatus(res.status)) continue;
        return null;
      }
      const cl = Number(res.headers.get("content-length") ?? 0);
      if (Number.isFinite(cl) && cl > maxBytes) {
        console.warn("[telegram] content-length too large:", cl, id);
        return null;
      }
      const ab = await res.arrayBuffer();
      if (ab.byteLength > maxBytes) {
        console.warn("[telegram] downloaded buffer exceeds maxBytes:", ab.byteLength, id);
        return null;
      }
      return { bytes: Buffer.from(ab), filePath };
    } catch (e) {
      if (attempt === 0) continue;
      console.error("[telegram] downloadTelegramFile failed:", formatFetchError(e));
      return null;
    }
  }
  return null;
}

export async function sendTelegramDocumentBinary(
  chatId: number,
  bytes: Uint8Array,
  opts?: {
    caption?: string;
    mimeType?: string;
    filename?: string;
    parse_mode?: "HTML";
    reply_markup?: unknown;
    reply_to_message_id?: number;
  },
): Promise<void> {
  const form = new FormData();
  form.set("chat_id", String(chatId));
  if (opts?.caption) {
    form.set("caption", opts.caption);
    form.set("parse_mode", opts?.parse_mode ?? "HTML");
  }
  if (opts?.reply_markup !== undefined) form.set("reply_markup", JSON.stringify(opts.reply_markup));
  if (opts?.reply_to_message_id) form.set("reply_to_message_id", String(opts.reply_to_message_id));
  const mime = (opts?.mimeType ?? "image/png").trim() || "image/png";
  const filename = (opts?.filename ?? "check.png").trim() || "check.png";
  form.set("document", new Blob([Buffer.from(bytes)], { type: mime }), filename);
  const r = await tgMultipartCall<unknown>("sendDocument", form);
  if (!r.ok) throw new Error(r.description ?? "sendDocument failed");
}

export async function editMessageCaption(
  chatId: number,
  messageId: number,
  caption: string,
  opts?: { parse_mode?: "HTML"; reply_markup?: unknown },
): Promise<boolean> {
  const r = await tgCall<unknown>("editMessageCaption", {
    chat_id: chatId,
    message_id: messageId,
    caption,
    parse_mode: opts?.parse_mode ?? "HTML",
    ...(opts?.reply_markup !== undefined ? { reply_markup: opts.reply_markup } : {}),
  });
  if (!r.ok) {
    console.error("[telegram] editMessageCaption failed:", r.description);
    return false;
  }
  return true;
}

export async function sendTelegramPhotoBinary(
  chatId: number,
  bytes: Uint8Array,
  opts?: {
    caption?: string;
    mimeType?: string;
    filename?: string;
    parse_mode?: "HTML";
    reply_markup?: unknown;
    reply_to_message_id?: number;
  },
): Promise<number | undefined> {
  const form = new FormData();
  form.set("chat_id", String(chatId));
  if (opts?.caption) form.set("caption", opts.caption);
  form.set("parse_mode", opts?.parse_mode ?? "HTML");
  if (opts?.reply_markup) form.set("reply_markup", JSON.stringify(opts.reply_markup));
  if (opts?.reply_to_message_id) form.set("reply_to_message_id", String(opts.reply_to_message_id));
  const mime = (opts?.mimeType ?? "image/jpeg").trim() || "image/jpeg";
  const filename = (opts?.filename ?? "photo.jpg").trim() || "photo.jpg";
  form.set("photo", new Blob([Buffer.from(bytes)], { type: mime }), filename);
  const r = await tgMultipartCall<{ message_id: number }>("sendPhoto", form);
  if (!r.ok) throw new Error(r.description ?? "sendPhoto failed");
  const mid = r.result?.message_id;
  if (typeof mid === "number") pushBotScreenMessage(chatId, mid);
  return mid;
}

export async function sendTelegramVideoBinary(
  chatId: number,
  bytes: Uint8Array,
  opts?: {
    caption?: string;
    mimeType?: string;
    filename?: string;
    parse_mode?: "HTML";
    reply_markup?: unknown;
    reply_to_message_id?: number;
  },
): Promise<number | undefined> {
  const form = new FormData();
  form.set("chat_id", String(chatId));
  if (opts?.caption) form.set("caption", opts.caption);
  form.set("parse_mode", opts?.parse_mode ?? "HTML");
  form.set("supports_streaming", "true");
  if (opts?.reply_markup) form.set("reply_markup", JSON.stringify(opts.reply_markup));
  if (opts?.reply_to_message_id) form.set("reply_to_message_id", String(opts.reply_to_message_id));
  const mime = (opts?.mimeType ?? "video/mp4").trim() || "video/mp4";
  const filename = (opts?.filename ?? "video.mp4").trim() || "video.mp4";
  form.set("video", new Blob([Buffer.from(bytes)], { type: mime }), filename);
  const r = await tgMultipartCall<{ message_id: number }>("sendVideo", form);
  if (!r.ok) throw new Error(r.description ?? "sendVideo failed");
  const mid = r.result?.message_id;
  if (typeof mid === "number") pushBotScreenMessage(chatId, mid);
  return mid;
}

export async function telegramGetUpdates(offset: number, signal?: AbortSignal): Promise<unknown[]> {
  const r = await tgCall<unknown[]>(
    "getUpdates",
    {
      ...(offset > 0 ? { offset } : {}),
      timeout: 45,
      limit: 100,
      allowed_updates: [
        "message",
        "edited_message",
        "callback_query",
        "inline_query",
        "widget_query",
        "shared_widget_query",
        "pre_checkout_query",
      ],
    },
    { timeoutMs: 55_000, signal },
  );
  if (!r.ok) throw new Error(r.description ?? "getUpdates failed");
  return Array.isArray(r.result) ? r.result : [];
}

export type TelegramInvoicePrice = { label: string; amount: number };

/** Нативный инвойс Telegram Stars (currency XTR, provider_token не нужен). */
export async function sendTelegramInvoice(
  chatId: number,
  params: {
    title: string;
    description: string;
    payload: string;
    currency?: string;
    prices: TelegramInvoicePrice[];
  },
): Promise<{ ok: boolean; description?: string }> {
  const r = await tgCall<unknown>("sendInvoice", {
    chat_id: chatId,
    title: params.title.slice(0, 32),
    description: params.description.slice(0, 255),
    payload: params.payload.slice(0, 256),
    currency: params.currency ?? "XTR",
    prices: params.prices.map((p) => ({
      label: String(p.label ?? "").slice(0, 32) || "Оплата",
      amount: Math.max(1, Math.floor(Number(p.amount) || 0)),
    })),
  });
  return { ok: r.ok, description: r.ok ? undefined : r.description };
}

/** Ссылка на инвойс Telegram Stars для открытия внутри WebApp через openInvoice(). */
export async function createTelegramInvoiceLink(params: {
  title: string;
  description: string;
  payload: string;
  currency?: string;
  prices: TelegramInvoicePrice[];
}): Promise<{ ok: boolean; url?: string; description?: string }> {
  const r = await tgCall<string>("createInvoiceLink", {
    title: params.title.slice(0, 32),
    description: params.description.slice(0, 255),
    payload: params.payload.slice(0, 256),
    currency: params.currency ?? "XTR",
    prices: params.prices.map((p) => ({
      label: String(p.label ?? "").slice(0, 32) || "Оплата",
      amount: Math.max(1, Math.floor(Number(p.amount) || 0)),
    })),
  });
  if (!r.ok) {
    return { ok: false, description: r.description ?? "createInvoiceLink failed" };
  }
  if (typeof r.result !== "string" || !r.result.trim()) {
    return { ok: false, description: "createInvoiceLink returned empty URL" };
  }
  return { ok: true, url: r.result.trim() };
}

/** Подтверждение pre_checkout_query перед списанием Stars. */
export async function answerPreCheckoutQuery(
  queryId: string,
  ok: boolean,
  errorMessage?: string,
): Promise<void> {
  const r = await tgCall<unknown>("answerPreCheckoutQuery", {
    pre_checkout_query_id: queryId,
    ok,
    ...(ok ? {} : { error_message: String(errorMessage ?? "Оплата недоступна").slice(0, 200) }),
  });
  if (!r.ok) {
    console.error("[telegram] answerPreCheckoutQuery failed:", r.description);
  }
}

/** Отправка интерактивного HTML-виджета (Telegram Bot API 10.4) */
export async function sendTelegramWidget(
  chatId: number,
  html: string,
  opts?: {
    chat_data?: string;
    allow_queries?: boolean;
    reply_markup?: unknown;
  },
): Promise<number | undefined> {
  const r = await tgCall<{ message_id: number }>("sendWidget", {
    chat_id: chatId,
    html,
    ...(opts?.chat_data ? { chat_data: opts.chat_data } : {}),
    ...(opts?.allow_queries !== undefined ? { allow_queries: opts.allow_queries } : { allow_queries: true }),
    ...(opts?.reply_markup ? { reply_markup: opts.reply_markup } : {}),
  });
  if (!r.ok) throw new Error(r.description ?? "sendWidget failed");
  const mid = r.result?.message_id;
  if (typeof mid === "number") pushBotScreenMessage(chatId, mid);
  return mid;
}

/** Ответ на запрос пользователя из HTML-виджета (TelegramWidget.request) */
export async function answerWidgetQuery(
  widgetQueryId: string,
  data?: string,
): Promise<boolean> {
  const r = await tgCall<boolean>("answerWidgetQuery", {
    widget_query_id: widgetQueryId,
    ...(data != null ? { data } : {}),
  });
  return r.ok;
}

/** Изменение данных состояния HTML-виджета в сообщении */
export async function editMessageWidgetData(params: {
  chat_id?: number | string;
  message_id?: number;
  inline_message_id?: string;
  chat_data?: string;
  public_data?: string;
}): Promise<boolean> {
  const r = await tgCall<boolean>("editMessageWidgetData", params as Record<string, unknown>);
  return r.ok;
}

