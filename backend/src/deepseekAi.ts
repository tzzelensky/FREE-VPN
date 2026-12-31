import { getPanelDeepseekApiKey, getPanelSettings } from "./panelSettings.js";

export type DeepseekChatTurn = {
  role: "system" | "user" | "assistant";
  content: string;
};

export const DEFAULT_DEEPSEEK_MODEL = "deepseek-chat";
export const DEFAULT_DEEPSEEK_BASE_URL = "https://api.deepseek.com";

export const DEFAULT_DEEPSEEK_SUPPORT_PROMPT =
  "Ты — профессиональный, дружелюбный и заботливый помощник службы поддержки VPN-сервиса. " +
  "Твоя аудитория — обычные клиенты, которые ценят простоту и заботу.\n\n" +
  "Правила общения:\n" +
  "1. Отвечай максимально просто, понятно, вежливо и кратко (2-4 предложения), без сложных терминов (не упоминай порты, протоколы, сложные конфигурации, если пользователь просто не может подключиться).\n" +
  "2. Пошагово подскажи базовые действия: проверить, работает ли интернет без VPN, сменить локацию/сервер в приложении, перезапустить приложение или проверить срок действия подписки.\n" +
  "3. Тон — спокойный, уважительный и помогающий.\n" +
  "4. Не обещай того, что требует ручного вмешательства администратора (например, возврат средств или смена реквизитов). В таких случаях скажи, что вопрос передан специалисту.";

export const DEEPSEEK_SUPPORT_GUARDRAILS =
  "\n\nКРИТИЧЕСКИ ВАЖНЫЕ ТЕХНИЧЕСКИЕ ПРАВИЛА И ЗАЩИТА ОТ ТРОЛЛИНГА/АБСУРДА:\n" +
  "- VPN — это исключительно программное обеспечение (сетевой шифрованный туннель). Приложение физически НЕ МОЖЕТ вызывать искры, короткие замыкания, удары током, перегрев аккумулятора до возгорания, дым, взрывы или физические повреждения телефона.\n" +
  "- Категорически ЗАПРЕЩЕНО подыгрывать небылицам и устраивать панику («немедленно выключите телефон», «это опасно, берегите себя»)! Если пользователь заявляет, что телефон или зарядка «искрят» из-за VPN:\n" +
  "  1. Спокойно и вежливо разъясни факт: VPN — это программное сетевое приложение, оно никак физически не может влиять на искры или электричество.\n" +
  "  2. Если устройство действительно искрит — это аппаратный дефект телефона, зарядного устройства или розетки, не связанный с VPN, и посоветуй проверить кабель/зарядку или обратиться в сервисный центр.\n" +
  "- На явный троллинг, абсурд, мат, нелепые провокации или бессмыслицу отвечай максимально сдержанно и кратко в 1 предложение: «Служба поддержки консультирует по вопросам настройки и работы VPN. Чем я могу помочь по вашей подписке или подключению?»";

export function getEffectiveDeepseekSettings(): {
  apiKey: string;
  model: string;
  baseUrl: string;
  prompt: string;
  enabled: boolean;
} {
  const settings = getPanelSettings();
  const apiKey = getPanelDeepseekApiKey();
  const aiAgents = settings.aiAgents;
  const model = String(aiAgents?.deepseekModel ?? "").trim() || DEFAULT_DEEPSEEK_MODEL;
  const rawBase = String(aiAgents?.deepseekBaseUrl ?? "").trim() || DEFAULT_DEEPSEEK_BASE_URL;
  const baseUrl = rawBase.replace(/\/+$/, "").replace(/\/v1$/, "");
  const prompt = String(aiAgents?.deepseekPrompt ?? "").trim() || DEFAULT_DEEPSEEK_SUPPORT_PROMPT;
  const enabled = Boolean(apiKey);

  return { apiKey, model, baseUrl, prompt, enabled };
}

/** Ключ DeepSeek есть (для генерации промптов баннеров, без привязки к support chat). */
export function isDeepseekApiKeyConfigured(): boolean {
  return Boolean(getEffectiveDeepseekSettings().apiKey);
}

const BANNER_PROMPT_SYSTEM =
  "Ты — эксперт по промптам для Midjourney и аналогичных генераторов изображений. " +
  "Пиши один готовый англоязычный промпт (можно с короткими параметрами Midjourney в конце). " +
  "Без кавычек вокруг всего текста, без пояснений до/после — только сам промпт. " +
  `Всегда явно указывай размер баннера ${720}x${168} px (wide horizontal strip / banner), ` +
  "чистую композицию без мелкого нечитаемого текста, high quality, suitable for mobile VPN mini-app promo banner.";

export async function generateDeepseekMidjourneyBannerPrompt(brief: string): Promise<string> {
  const config = getEffectiveDeepseekSettings();
  if (!config.apiKey) {
    throw new Error("deepseek_api_key_not_configured");
  }
  const userBrief = String(brief ?? "").trim().slice(0, 2000);
  if (!userBrief) throw new Error("brief_required");

  const endpoint = `${config.baseUrl}/chat/completions`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: "system", content: BANNER_PROMPT_SYSTEM },
        {
          role: "user",
          content:
            `Write a Midjourney prompt for this VPN mini-app home banner (exact size ${720}x${168} px).\n\nBrief:\n${userBrief}`,
        },
      ],
      temperature: 0.7,
      max_tokens: 500,
    }),
    signal: AbortSignal.timeout(30_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`DeepSeek API error HTTP ${res.status}: ${errText.slice(0, 300)}`);
  }

  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const reply = data?.choices?.[0]?.message?.content?.trim();
  if (!reply) throw new Error("empty_deepseek_reply");
  return reply.replace(/^["']|["']$/g, "").trim();
}

export async function testDeepseekConnection(
  apiKey: string,
  model = DEFAULT_DEEPSEEK_MODEL,
  baseUrl = DEFAULT_DEEPSEEK_BASE_URL,
): Promise<{ ok: true; model: string; latencyMs: number } | { ok: false; error: string }> {
  const key = String(apiKey ?? "").trim();
  if (!key) return { ok: false, error: "empty_api_key" };

  const cleanBase = String(baseUrl ?? "").trim().replace(/\/+$/, "").replace(/\/v1$/, "") || DEFAULT_DEEPSEEK_BASE_URL;
  const endpoint = `${cleanBase}/chat/completions`;
  const { assertPublicHttpUrl } = await import("./net/safeFetch.js");
  try {
    await assertPublicHttpUrl(endpoint);
  } catch (e) {
    return { ok: false, error: `Недопустимый URL DeepSeek API: ${e instanceof Error ? e.message : String(e)}` };
  }
  const t0 = Date.now();

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: model || DEFAULT_DEEPSEEK_MODEL,
        messages: [
          { role: "system", content: "You are a health-check responder. Reply with only one word: OK" },
          { role: "user", content: "ping" },
        ],
        max_tokens: 10,
        temperature: 0.1,
      }),
      signal: AbortSignal.timeout(15_000),
    });

    const latencyMs = Date.now() - t0;
    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      let parsedErr = "";
      try {
        const j = JSON.parse(errText) as { error?: { message?: string } };
        parsedErr = j?.error?.message ?? "";
      } catch {
        /* ignore */
      }
      return {
        ok: false,
        error: parsedErr || `HTTP ${res.status}: ${errText.slice(0, 200)}`,
      };
    }

    const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    if (!data?.choices?.[0]?.message?.content) {
      return { ok: false, error: "Пустой ответ от DeepSeek API" };
    }

    return { ok: true, model, latencyMs };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, error: msg };
  }
}

/** Низкоуровневый вызов DeepSeek chat/completions для внутренних задач (не support-чат). */
export async function callDeepseekChatCompletion(params: {
  system: string;
  user: string;
  maxTokens?: number;
  temperature?: number;
}): Promise<string> {
  const config = getEffectiveDeepseekSettings();
  if (!config.apiKey) {
    throw new Error("deepseek_api_key_not_configured");
  }
  const endpoint = `${config.baseUrl}/chat/completions`;
  const { assertPublicHttpUrl } = await import("./net/safeFetch.js");
  await assertPublicHttpUrl(endpoint);
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: "system", content: params.system },
        { role: "user", content: params.user },
      ],
      temperature: params.temperature ?? 0.2,
      max_tokens: params.maxTokens ?? 400,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`DeepSeek API error HTTP ${res.status}: ${errText.slice(0, 300)}`);
  }
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const reply = data?.choices?.[0]?.message?.content?.trim();
  if (!reply) throw new Error("empty_deepseek_reply");
  return reply;
}

export async function generateDeepseekSupportReply(params: {
  userMessage: string;
  conversationHistory?: Array<{ role: "user" | "assistant"; content: string }>;
  customPrompt?: string;
  skipSupportGuardrails?: boolean;
  photoCount?: number;
}): Promise<string> {
  const config = getEffectiveDeepseekSettings();
  if (!config.apiKey) {
    throw new Error("deepseek_api_key_not_configured");
  }

  const endpoint = `${config.baseUrl}/chat/completions`;
  const basePrompt = params.customPrompt?.trim() || config.prompt;
  const fullSystemPrompt =
    params.skipSupportGuardrails || basePrompt.includes("ТЕХНИЧЕСКИЕ ПРАВИЛА")
      ? basePrompt
      : `${basePrompt}${DEEPSEEK_SUPPORT_GUARDRAILS}`;

  const messages: DeepseekChatTurn[] = [
    { role: "system", content: fullSystemPrompt },
  ];

  if (params.conversationHistory && params.conversationHistory.length > 0) {
    const recent = params.conversationHistory.slice(-8);
    for (const item of recent) {
      messages.push({
        role: item.role,
        content: item.content,
      });
    }
  }

  let userText = params.userMessage.trim();
  if (params.photoCount && params.photoCount > 0) {
    userText += `\n[Пользователь прикрепил скриншотов/фото: ${params.photoCount}]`;
  }

  messages.push({ role: "user", content: userText });

  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      messages,
      temperature: 0.6,
      max_tokens: 1024,
    }),
    signal: AbortSignal.timeout(30_000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`DeepSeek API error HTTP ${res.status}: ${errText.slice(0, 300)}`);
  }

  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  const reply = data?.choices?.[0]?.message?.content?.trim();
  if (!reply) {
    throw new Error("empty_deepseek_reply");
  }

  return reply;
}
