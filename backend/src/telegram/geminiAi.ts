import { getPanelDeepseekApiKey, getPanelGeminiApiKey, getPanelSettings } from "../panelSettings.js";
import { appendAiLog } from "../aiLogStore.js";
import { generateDeepseekSupportReply } from "../deepseekAi.js";
import { geminiFetchViaSshHop, resolveGeminiSshHopHost } from "./geminiSshHop.js";

export type GeminiChatTurn = { role: "user" | "model"; text: string };

export type GeminiGenerateMeta = {
  chatId: number;
  tgUserId: number;
  username?: string;
};

/** Устаревшие/переименованные id моделей перенаправляем на актуальные рабочие модели v1beta. */
const RETIRED_GEMINI_MODELS: Record<string, string> = {
  "gemini-2.5-flash-lite": "gemini-3.1-flash-lite-preview",
  "gemini-2.5-flash": "gemini-3-flash-preview",
  "gemini-2.0-flash-lite": "gemini-3.1-flash-lite-preview",
  "gemini-2.0-flash": "gemini-3-flash-preview",
  "gemini-3.5-flash-lite": "gemini-3.1-flash-lite-preview",
  "gemini-3.6-flash": "gemini-3-flash-preview",
  "gemini-3.1-flash-lite": "gemini-3.1-flash-lite-preview",
};

const FALLBACK_MODELS = [
  "gemini-3.1-flash-lite-preview",
  "gemini-3-flash-preview",
  "gemini-flash-lite-latest",
  "gemini-flash-latest",
];

const DEFAULT_GEMINI_MODEL = "gemini-3.1-flash-lite-preview";
/** Если Google не дал Retry-After — не долбим модель час. */
const DEFAULT_QUOTA_COOLDOWN_MS = 60 * 60 * 1000;

type ExhaustedEntry = { until: number; reason: string };

/** Модели с исчерпанной квотой (до until). */
const exhaustedModels = new Map<string, ExhaustedEntry>();

/**
 * Последняя успешно ответившая модель.
 * Пока в настройках та же preferred — следующие запросы идут сюда,
 * а не снова в выбитую по лимиту.
 */
let stickyWorkingModel: string | null = null;
let stickyForSettingsModel: string | null = null;

function uniqueModels(ordered: Array<string | null | undefined>): string[] {
  return ordered.filter((m, i, arr): m is string => Boolean(m) && arr.indexOf(m) === i);
}

function settingsPreferredModel(): string {
  const raw = String(getPanelSettings().telegram.geminiModel ?? "").trim() || DEFAULT_GEMINI_MODEL;
  return RETIRED_GEMINI_MODELS[raw] ?? raw;
}

function isModelExhausted(model: string): boolean {
  const entry = exhaustedModels.get(model);
  if (!entry) return false;
  if (Date.now() >= entry.until) {
    exhaustedModels.delete(model);
    return false;
  }
  return true;
}

function nextUtcMidnightMs(): number {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

function markModelExhausted(model: string, error: string, retryAfterSec?: number): void {
  let until = Date.now() + DEFAULT_QUOTA_COOLDOWN_MS;
  if (typeof retryAfterSec === "number" && Number.isFinite(retryAfterSec) && retryAfterSec > 0) {
    until = Date.now() + Math.min(retryAfterSec, 86_400) * 1000;
  } else if (/per day|\/day|rpd|daily|free_tier.*requests/i.test(error)) {
    until = nextUtcMidnightMs();
  }
  exhaustedModels.set(model, { until, reason: error.slice(0, 240) });
  console.warn(
    `[gemini] model exhausted until ${new Date(until).toISOString()}:`,
    model,
    error.slice(0, 160),
  );
}

function clearModelExhausted(model: string): void {
  exhaustedModels.delete(model);
}

function resolveModelCandidates(): string[] {
  const fromSettings = settingsPreferredModel();
  const fromEnv = process.env.GEMINI_MODEL?.trim() || "";

  if (stickyForSettingsModel !== fromSettings) {
    stickyWorkingModel = null;
    stickyForSettingsModel = fromSettings;
  }

  const ordered = uniqueModels([stickyWorkingModel, fromSettings, fromEnv, ...FALLBACK_MODELS]);
  const ready = ordered.filter((m) => !isModelExhausted(m));
  const blocked = ordered.filter((m) => isModelExhausted(m));
  // Сначала живые; выбитые — в хвост на случай, если cooldown уже неактуален.
  return ready.length > 0 ? [...ready, ...blocked] : ordered;
}

function isQuotaLikeError(status: number, error: string): boolean {
  if (status === 429) return true;
  if (status === 403 && /quota|rate|limit|exhausted/i.test(error)) return true;
  return /quota|rate.?limit|resource.?exhausted|exceeded.?your.?current.?quota|free_tier/i.test(error);
}

function isLocationBlockedError(raw: string): boolean {
  return /user location is not supported|location is not supported for the api|not (?:available|supported) in (?:your|this) (?:country|region|location)|failed_precondition.*location/i.test(
    String(raw ?? ""),
  );
}

/** Ошибки, при которых имеет смысл пробовать другую модель. */
function shouldTryNextModel(status: number, error: string): boolean {
  if (isLocationBlockedError(error)) return false;
  if (status === 0) return false;
  if (status === 404 || status >= 500) return true;
  if (isQuotaLikeError(status, error)) return true;
  return /not found|model.+not.+supported|is not found/i.test(error);
}

const SYSTEM_INSTRUCTION =
  "Ты — помощник поддержки VPN-сервиса в Telegram-боте. Отвечай кратко и по делу на русском языке. " +
  "Помогай с подключением приложения Happ/v2ray, обновлением подписки, оплатой и типичными ошибками. " +
  "Белые списки (БС) — это платная опция: дополнительные ключи для обхода блокировок, их можно купить. " +
  "Не говори, что белые списки бесплатные или входят в стандартную подписку. " +
  "Цену белых списков не выдумывай — направь пользователя в раздел «Белые списки» (БС) в меню бота, там актуальная стоимость и покупка. " +
  "Можешь назвать разделы обычным текстом в кавычках («Подписка», «Белые списки», «Оплата подписки», «Сообщить о проблеме») — кнопки под сообщением добавит бот сам. " +
  "Никогда не пиши кнопки, меню или ссылки в квадратных скобках вроде [Подписка] или [Белые списки] — это выглядит как мусор. " +
  "Не выдумывай баланс, срок подписки и статусы оплаты — если нужны данные аккаунта, предложи открыть «Подписка» в меню или написать в «Сообщить о проблеме». " +
  "Не проси и не обрабатывай пароли, токены и полные ссылки подписки. Без воды и без Markdown-таблиц.";

/** Убрать фейковые «кнопки» вида [Подписка] [Белые списки], которые модель иногда дописывает. */
export function stripFakeMenuButtons(text: string): string {
  let s = String(text ?? "");
  // Строка целиком из [Кнопка] [Кнопка2] …
  s = s.replace(/(?:^|\n)\s*(?:\[[^\]\n]{1,40}\]\s*){1,8}\s*(?=\n|$)/g, "\n");
  // Хвост сообщения: перевод строки + ряд [Кнопка]
  s = s.replace(/\n(?:\s*\[[^\]\n]{1,40}\])+\s*$/g, "");
  // Одиночные известные ярлыки меню в []
  s = s.replace(
    /\[\s*(?:Подписка|Белые списки|Оплата подписки|Сообщить о проблеме|Докупить ГБ|Устройства|Купить устройство|В меню|Главное меню)\s*\]/gi,
    "",
  );
  return s.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function isGeminiConfigured(): boolean {
  return Boolean(getPanelDeepseekApiKey() || getPanelGeminiApiKey());
}

/** Ключ есть и в настройках включён AI-помощник. */
export function isAiAssistantEnabled(): boolean {
  const settings = getPanelSettings();
  if (settings.telegram.aiAssistantEnabled === false) return false;
  return isGeminiConfigured();
}

export function friendlyGeminiError(raw: string, audience: "bot" | "panel" = "bot"): string {
  const m = String(raw ?? "").toLowerCase();
  const forPanel = audience === "panel";
  const hopHost = resolveGeminiSshHopHost() || "SSH-узел";
  if (m.includes("gemini_ssh_hop_not_configured")) {
    return forPanel
      ? "Не задан SSH-узел для Gemini (укажите его в настройках бота или GEMINI_SSH_HOST в .env)."
      : "AI временно недоступен. Попробуйте позже.";
  }
  if (m.includes("gemini_ssh_hop_not_found")) {
    return forPanel
      ? `В панели нет сервера ${hopHost}. Без него Gemini недоступен из региона панели.`
      : "AI временно недоступен. Попробуйте позже.";
  }
  if (m.includes("gemini_ssh_hop") || m.includes("ssh_forward") || m.includes("timed out") || m.includes("all configured authentication")) {
    return forPanel
      ? `Не удалось выйти в Gemini через ${hopHost}. Проверьте SSH этого сервера в панели.`
      : "AI временно недоступен. Попробуйте позже.";
  }
  if (isLocationBlockedError(raw)) {
    return forPanel
      ? `Gemini всё ещё отклоняет регион даже через ${hopHost}. Проверьте, что этот узел в стране, где Google разрешает API.`
      : "AI временно недоступен. Попробуйте позже.";
  }
  if (m.includes("quota") || m.includes("rate-limit") || m.includes("rate limit") || m.includes("429")) {
    return forPanel
      ? "Не удалось обратиться к Gemini: исчерпана квота. Попробуйте позже или включите billing в Google AI Studio."
      : "AI временно недоступен: исчерпана квота у всех запасных моделей Gemini. Попробуйте позже или включите billing в Google AI Studio.";
  }
  if (m.includes("hang up") || m.includes("econnreset") || m.includes("econnrefused")) {
    return forPanel
      ? `Не удалось выйти в Gemini через ${hopHost}. Проверьте SSH и python3 на этом сервере.`
      : "AI временно недоступен. Попробуйте позже.";
  }
  if (m.includes("api key") || m.includes("permission") || m.includes("401") || m.includes("403")) {
    return forPanel
      ? "Gemini недоступен: проверьте API key в настройках панели."
      : "AI недоступен: проверьте Gemini API key в настройках панели.";
  }
  if (m.includes("gemini_not_configured") || m.includes("deepseek_api_key_not_configured") || m.includes("ai_not_configured")) {
    return forPanel ? "Нет API-ключа DeepSeek в настройках панели." : "AI-помощник не настроен (нет API-ключа DeepSeek в панели).";
  }
  return forPanel
    ? "Не удалось обратиться к Gemini. Попробуйте ещё раз чуть позже."
    : "Не удалось получить ответ AI. Попробуйте ещё раз чуть позже или напишите в «Сообщить о проблеме».";
}

export type GeminiPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

export type GeminiContentTurn = {
  role: "user" | "model";
  parts: GeminiPart[];
};

type GeminiCallOpts = {
  temperature?: number;
  maxOutputTokens?: number;
  responseMimeType?: string;
  timeoutMs?: number;
};

function geminiProxyUrl(): string {
  const fromSettings = String(getPanelSettings().telegram.geminiHttpsProxy ?? "").trim();
  return fromSettings || String(process.env.GEMINI_HTTPS_PROXY ?? "").trim();
}

let cachedProxyAgent: { url: string; agent: import("undici").ProxyAgent } | null = null;

async function getGeminiProxyAgent(proxyUrl: string): Promise<{
  dispatcher: import("undici").ProxyAgent;
  fetchFn: typeof import("undici").fetch;
}> {
  const undici = await import("undici");
  if (!cachedProxyAgent || cachedProxyAgent.url !== proxyUrl) {
    if (cachedProxyAgent) {
      void cachedProxyAgent.agent.close().catch(() => undefined);
    }
    cachedProxyAgent = { url: proxyUrl, agent: new undici.ProxyAgent(proxyUrl) };
  }
  return { dispatcher: cachedProxyAgent.agent, fetchFn: undici.fetch };
}

async function geminiFetch(url: string, init: RequestInit, timeoutMs?: number): Promise<Response> {
  const proxy = geminiProxyUrl();
  if (proxy) {
    try {
      const { dispatcher, fetchFn } = await getGeminiProxyAgent(proxy);
      const signal = timeoutMs ? AbortSignal.timeout(timeoutMs) : init.signal;
      return (await fetchFn(url, { ...init, signal, dispatcher } as Parameters<typeof fetchFn>[1])) as unknown as Response;
    } catch (proxyErr) {
      console.warn("[gemini] proxy fetch failed, falling back:", proxyErr instanceof Error ? proxyErr.message : proxyErr);
    }
  }

  // Прямой запрос (быстро работает с серверов без геоблока); при геоблоке или сетевом сбое — SSH-хоп.
  try {
    const signal = timeoutMs ? AbortSignal.timeout(timeoutMs) : init.signal;
    const directRes = await fetch(url, { ...init, signal });
    if (directRes.status === 400 || directRes.status === 403) {
      const cloneText = await directRes.clone().text().catch(() => "");
      if (!isLocationBlockedError(cloneText)) {
        return directRes;
      }
      console.warn("[gemini] direct fetch location blocked, trying SSH hop");
    } else {
      return directRes;
    }
  } catch (directErr) {
    console.warn(
      "[gemini] direct fetch failed, trying SSH hop:",
      directErr instanceof Error ? directErr.message : directErr,
    );
  }
  return geminiFetchViaSshHop(url, init, timeoutMs);
}

async function callGeminiModel(
  model: string,
  apiKey: string,
  contents: GeminiContentTurn[],
  systemInstruction = SYSTEM_INSTRUCTION,
  opts?: GeminiCallOpts,
): Promise<{ text: string } | { error: string; status: number; retryAfterSec?: number }> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const generationConfig: Record<string, unknown> = {
    temperature: opts?.temperature ?? 0.6,
    maxOutputTokens: opts?.maxOutputTokens ?? 1024,
  };
  if (opts?.responseMimeType) {
    generationConfig.responseMimeType = opts.responseMimeType;
  }
  let res: Response;
  try {
    res = await geminiFetch(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemInstruction }] },
          contents,
          generationConfig,
        }),
      },
      opts?.timeoutMs,
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { error: msg || "gemini_fetch_failed", status: 0 };
  }
  const raw = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const errObj = raw && typeof raw === "object" ? (raw.error as { message?: string } | undefined) : undefined;
    const retryRaw = res.headers.get("retry-after");
    const retryAfterSec = retryRaw ? Number(retryRaw) : undefined;
    return {
      error: errObj?.message || `HTTP ${res.status}`,
      status: res.status,
      retryAfterSec: Number.isFinite(retryAfterSec) ? retryAfterSec : undefined,
    };
  }
  const candidates = Array.isArray(raw?.candidates) ? (raw!.candidates as unknown[]) : [];
  const first = candidates[0] as { content?: { parts?: Array<{ text?: string }> } } | undefined;
  const parts = first?.content?.parts ?? [];
  const text = parts
    .map((p) => String(p?.text ?? ""))
    .join("")
    .trim();
  if (!text) return { error: "empty_gemini_response", status: 200 };
  return { text: text.slice(0, 6000) };
}

async function runGeminiWithModelFallback(
  contents: GeminiContentTurn[],
  systemInstruction: string,
  opts?: GeminiCallOpts,
): Promise<{ text: string; model: string }> {
  const apiKey = getPanelGeminiApiKey();
  if (!apiKey) throw new Error("gemini_not_configured");

  let lastError = "unknown";
  const preferred = settingsPreferredModel();
  const models = resolveModelCandidates();
  const tried: string[] = [];

  for (const model of models) {
    tried.push(model);
    const result = await callGeminiModel(model, apiKey, contents, systemInstruction, opts);
    if ("text" in result) {
      clearModelExhausted(model);
      stickyWorkingModel = model;
      stickyForSettingsModel = preferred;
      if (tried.length > 1 || model !== preferred) {
        console.info(`[gemini] using model ${model} (tried: ${tried.join(" → ")})`);
      }
      return { text: result.text, model };
    }
    lastError = result.error;
    console.error("[gemini] generateContent failed:", model, result.status, result.error);
    if (isQuotaLikeError(result.status, result.error)) {
      markModelExhausted(model, result.error, result.retryAfterSec);
    }
    if (!shouldTryNextModel(result.status, result.error)) {
      break;
    }
    console.info(`[gemini] switching model after ${model} → next candidate`);
  }
  console.error("[gemini] all candidates failed:", tried.join(" → "), lastError);
  throw new Error(lastError);
}

export function isGeminiVisionConfigured(): boolean {
  return Boolean(getPanelGeminiApiKey());
}

/** Выполняет мультимодальный запрос в Gemini (картинка или PDF) с гарантированным JSON-ответом. */
export async function generateGeminiVisionJson<T = Record<string, unknown>>(
  systemInstruction: string,
  promptText: string,
  media: { mimeType: string; dataBase64: string },
  opts?: { maxOutputTokens?: number; timeoutMs?: number },
): Promise<{ data: T; model: string }> {
  const contents: GeminiContentTurn[] = [
    {
      role: "user",
      parts: [
        { text: promptText },
        {
          inlineData: {
            mimeType: media.mimeType,
            data: media.dataBase64,
          },
        },
      ],
    },
  ];
  const { text, model } = await runGeminiWithModelFallback(contents, systemInstruction, {
    temperature: 0.1,
    maxOutputTokens: opts?.maxOutputTokens ?? 1024,
    responseMimeType: "application/json",
    timeoutMs: opts?.timeoutMs ?? 45_000,
  });
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const parsed = JSON.parse(cleaned) as T;
  return { data: parsed, model };
}

export async function generateGeminiReply(
  history: GeminiChatTurn[],
  userText: string,
  meta?: GeminiGenerateMeta,
): Promise<string> {
  return generateGeminiText(SYSTEM_INSTRUCTION, userText, history, meta);
}

export async function generateGeminiText(
  systemInstruction: string,
  userText: string,
  history: GeminiChatTurn[] = [],
  meta?: GeminiGenerateMeta,
): Promise<string> {
  const deepseekKey = getPanelDeepseekApiKey();
  const apiKey = getPanelGeminiApiKey();

  if (deepseekKey) {
    const started = Date.now();
    try {
      const text = await generateDeepseekSupportReply({
        userMessage: userText,
        conversationHistory: history.map((h) => ({
          role: h.role === "user" ? ("user" as const) : ("assistant" as const),
          content: h.text,
        })),
        customPrompt: systemInstruction,
      });
      const cleaned = stripFakeMenuButtons(text) || text.trim();
      if (meta) {
        appendAiLog({
          chatId: meta.chatId,
          tgUserId: meta.tgUserId,
          username: meta.username,
          prompt: userText,
          reply: cleaned,
          ok: true,
          model: "deepseek",
          latencyMs: Date.now() - started,
        });
      }
      return cleaned;
    } catch (e) {
      if (!apiKey) throw e;
    }
  }

  if (!apiKey) throw new Error("gemini_not_configured");

  const started = Date.now();
  const contents: GeminiContentTurn[] = [
    ...history.map((t) => ({
      role: t.role,
      parts: [{ text: t.text }],
    })),
    { role: "user", parts: [{ text: userText }] },
  ];
  try {
    const { text, model } = await runGeminiWithModelFallback(contents, systemInstruction);
    const cleaned = stripFakeMenuButtons(text) || text.trim();
    if (meta) {
      appendAiLog({
        chatId: meta.chatId,
        tgUserId: meta.tgUserId,
        username: meta.username,
        prompt: userText,
        reply: cleaned,
        ok: true,
        model,
        latencyMs: Date.now() - started,
      });
    }
    return cleaned;
  } catch (e) {
    const lastError = e instanceof Error ? e.message : String(e);
    const usedModel = resolveModelCandidates()[0] ?? DEFAULT_GEMINI_MODEL;
    if (meta) {
      appendAiLog({
        chatId: meta.chatId,
        tgUserId: meta.tgUserId,
        username: meta.username,
        prompt: userText,
        ok: false,
        error: lastError,
        model: usedModel,
        latencyMs: Date.now() - started,
      });
    }
    throw e;
  }
}
