import crypto from "node:crypto";
import { getEffectiveDeepseekSettings } from "../deepseekAi.js";
import { listServersOrdered } from "../db.js";
import {
  buildOpenFluxConfig,
  encodeOpenFluxLink,
  generateCupsRooms,
  generateOpenFluxQrSvg,
  validateOpenFluxConfig,
} from "./openfluxLink.js";
import type {
  OpenFluxCarrierType,
  OpenFluxMode,
  OpenFluxShareConfig,
} from "./openfluxTypes.js";

export type OpenFluxAiGenerationRequest = {
  prompt?: string;
  server_id?: number;
  carrier_type?: OpenFluxCarrierType;
  mode?: OpenFluxMode;
};

export type OpenFluxAiGenerationResult = {
  ok: true;
  config: OpenFluxShareConfig;
  share_link: string;
  qr_svg: string;
  explanation: string;
  recommendation: string;
  model_used: string;
  source: "deepseek" | "canonical_engine";
};

const OPENFLUX_SYSTEM_PROMPT = `Ты — ведущий сетевой архитектор и специалист по протоколу OpenFlux (туннелирование через доверенные белые сервисы Cups.online, Яндекс.Документы, Mail.ru для полного обхода ТСПУ и белых списков РФ).
Твоя задача — по запросу администратора составить оптимальный клиентский конфигурационный файл OpenFlux v1.

Протокол OpenFlux спецификация:
1. Конфигурация OpenFluxShareConfig в JSON:
   - "name": понятное название канала (например "OpenFlux CUPS Turbo", "OpenFlux Yandex Shield")
   - "negotiate": true (обязательно при нескольких транспортах)
   - "codec": "batched" (рекомендуется для минимизации задержек) или "legacy"
   - "secret": стойкая строка секретного ключа (минимум 16 символов, hex или base64)
   - "context": строка контекста (для cupsonline "http://#", для яндекса URL документа)
   - "mode": "l3" (IP туннель TUN) или "l4" (SOCKS/TCP)
   - "transports": массив транспортов:
     - Первый транспорт — carrier:
       * type: "cupsonline" (url: base64url список 4 UUID комнат), "vyandex" (url: ссылка на сессию docx/yandex), или "mailru"
       * priority: 100 для vyandex, 90 для mailru, 70 для cupsonline
     * Второй транспорт (резервный/прямой):
       * type: "direct", name: "direct", priority: 50, dial: "IP_ИЛИ_HOST:PORT"

Отвечай строго валидным JSON без markdown-разметки (без \`\`\`json):
{
  "name": "...",
  "carrier_type": "cupsonline" | "vyandex" | "mailru",
  "carrier_url": "...",
  "direct_port": 4443,
  "codec": "batched",
  "explanation": "Подробное объяснение архитектуры и почему этот выбор защищен от ТСПУ...",
  "recommendation": "Практический совет по клиентскому приложению и использованию..."
}`;

export async function generateOpenFluxAiConfig(
  req: OpenFluxAiGenerationRequest,
): Promise<OpenFluxAiGenerationResult> {
  const servers = listServersOrdered();
  const selectedServer =
    (req.server_id ? servers.find((s) => s.id === Number(req.server_id)) : undefined) ??
    servers[0];
  const host = String(selectedServer?.host ?? "").trim();
  if (!host) {
    throw new Error("no_server_configured");
  }
  const directPort = 4443;

  const deepseek = getEffectiveDeepseekSettings();
  let aiResponse: any = null;
  let modelUsed = "canonical_engine";
  let source: "deepseek" | "canonical_engine" = "canonical_engine";

  if (deepseek.apiKey) {
    try {
      const userPrompt = String(req.prompt ?? "").trim() || "Собери самый надежный и быстрый аварийный туннель OpenFlux для обхода блокировок";
      const fullUserContent = `Запрос администратора: ${userPrompt}
Целевой сервер: ${host} (Порт direct: ${directPort})
Желаемый транспорт: ${req.carrier_type || "автовыбор"}
Желаемый режим: ${req.mode || "l3"}`;

      const res = await fetch(`${deepseek.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${deepseek.apiKey}`,
        },
        body: JSON.stringify({
          model: deepseek.model,
          messages: [
            { role: "system", content: OPENFLUX_SYSTEM_PROMPT },
            { role: "user", content: fullUserContent },
          ],
          temperature: 0.3,
          max_tokens: 1000,
        }),
        signal: AbortSignal.timeout(15_000),
      });

      if (res.ok) {
        const data = (await res.json()) as any;
        const text = data?.choices?.[0]?.message?.content?.trim() || "";
        const cleanJsonText = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
        try {
          aiResponse = JSON.parse(cleanJsonText);
          modelUsed = deepseek.model;
          source = "deepseek";
        } catch {
          // fallback to manual parsing if slight format glitch
        }
      }
    } catch (e) {
      console.warn("[openflux-ai] DeepSeek request failed, falling back to canonical generator:", e);
    }
  }

  // Canonical fallback or enriched structure
  const chosenCarrier: OpenFluxCarrierType =
    aiResponse?.carrier_type === "vyandex" || aiResponse?.carrier_type === "mailru"
      ? aiResponse.carrier_type
      : req.carrier_type || "cupsonline";

  const secret =
    typeof aiResponse?.secret === "string" && aiResponse.secret.length >= 16
      ? aiResponse.secret
      : crypto.randomBytes(16).toString("hex");

  const name =
    aiResponse?.name ||
    (chosenCarrier === "cupsonline"
      ? "OpenFlux CUPS Turbo"
      : chosenCarrier === "vyandex"
      ? "OpenFlux Yandex WhiteList"
      : "OpenFlux MailRu Tunnel");

  let carrierUrl = String(aiResponse?.carrier_url ?? "").trim();
  if (chosenCarrier === "cupsonline" && !carrierUrl) {
    carrierUrl = generateCupsRooms(4);
  } else if (!carrierUrl) {
    carrierUrl = chosenCarrier === "vyandex" ? "https://doc.yandex.ru" : "https://cloud.mail.ru";
  }

  const port = Number(aiResponse?.direct_port) || directPort;
  const config = buildOpenFluxConfig({
    name,
    host,
    directPort: port,
    carrierType: chosenCarrier,
    carrierUrl,
    secret,
  });

  if (aiResponse?.codec === "legacy" || aiResponse?.codec === "batched") {
    config.codec = aiResponse.codec;
  }

  validateOpenFluxConfig(config);
  const share_link = encodeOpenFluxLink(config);
  const qr_svg = await generateOpenFluxQrSvg(share_link);

  const explanation =
    aiResponse?.explanation ||
    (chosenCarrier === "cupsonline"
      ? "Сгенерирован двухуровневый туннель: транспорт Cups.online (белые списки РФ через WebSocket) и резервный direct dial для прямого выхода. Кодек batched гарантирует минимальную задержку при передаче пакетов."
      : "Сформирован канал на базе доверенного сервиса с шифрованием сессии и переговорным протоколом (negotiate). ТСПУ воспринимает трафик как легитимный обмен документами.");

  const recommendation =
    aiResponse?.recommendation ||
    "Используйте официальные клиенты OpenFlux для Android, iOS или Desktop. Ссылка openflux:// может быть скопирована в буфер или отсканирована через QR-код.";

  return {
    ok: true,
    config,
    share_link,
    qr_svg,
    explanation,
    recommendation,
    model_used: modelUsed,
    source,
  };
}
