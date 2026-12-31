import { getPanelSettings } from "./panelSettings.js";

/**
 * Палитры синхронизированы с клиентским WebApp (frontend/src/mysub-new/styles/base.css),
 * чтобы рекламный баннер в Telegram совпадал именно с цветами нашего VPN, а не только админки.
 */
const WEBAPP_ACCENT_VISUAL_HINTS: Record<string, string> = {
  crimson:
    "deep obsidian-black background tinted with dark burgundy (#140b11), vivid glowing neon crimson-red (#ff1e4a) and bright coral-pink (#ff5c7a) energy waves, light flares and rim lighting, crisp white typography",
  blue:
    "deep obsidian-black background tinted with dark navy (#0b1220), vivid glowing electric blue (#2563eb) and bright sky-cyan (#38bdf8) energy waves, light flares and rim lighting, crisp white typography",
  violet:
    "deep obsidian-black background tinted with dark indigo (#120e1f), vivid glowing neon violet (#7c3aed) and bright lavender (#a78bfa) energy waves, light flares and rim lighting, crisp white typography",
  emerald:
    "deep obsidian-black background tinted with dark emerald (#07160f), vivid glowing neon emerald green (#059669) and bright mint (#34d399) energy waves, light flares and rim lighting, crisp white typography",
  amber:
    "deep obsidian-black background tinted with dark espresso-charcoal (#170f06), vivid glowing neon orange (#f97316) and bright golden amber (#fbbf24) energy waves, light flares and rim lighting, crisp white typography",
  cyan:
    "deep obsidian-black background tinted with dark teal-obsidian (#07151a), vivid glowing neon cyan (#0891b2) and bright aqua (#22d3ee) energy waves, light flares and rim lighting, crisp white typography",
};

const ALLOWED_ASPECT_RATIOS = new Set(["16:9", "2:1", "4:3", "1:1", "4:5"]);

export const MAIL_IMAGE_PROMPT_SYSTEM =
  "Ты — арт-директор performance-маркетинга и эксперт по промптам для современных генераторов изображений с поддержкой текста (ChatGPT / GPT-Image, Gemini Imagen, Ideogram, Flux, Midjourney). " +
  "По тексту рекламной рассылки VPN-сервиса составь ОДИН мощный, продающий промпт на АНГЛИЙСКОМ языке для создания яркого коммерческого рекламного баннера для поста в Telegram.\n\n" +
  "Эталон композиции (строго придерживайся этой структуры!):\n" +
  "- Формат: широкий горизонтальный рекламный баннер (aspect ratio 16:9).\n" +
  "- Фон: глубокий чёрный/обсидиановый фон с едва заметной тёмной цифровой сеткой/полутонами, прорезанный динамичными светящимися неоновыми энергетическими волнами, бликами и световыми дугами в ФИРМЕННОМ ЦВЕТЕ НАШЕГО VPN.\n" +
  "- ЛЕВАЯ ЧАСТЬ (~55% ширины) — бренд и оффер:\n" +
  "  1) Сверху слева: компактный светящийся логотип-щит в фирменном цвете и рядом название бренда VPN (жирный гротеск: часть названия в акцентном неоновом цвете, часть — чистым белым). Если бренд не задан — просто логотип-щит и аккуратное название 'VPN'.\n" +
  "  2) Чуть ниже: тонкая светящаяся капсула-бейдж (outlined pill badge) с маленькой иконкой молнии/звезды/подарка и коротким точным текстом на русском в кавычках (например, promo code \"Промокод: НГ26\" или повод \"Новогодняя акция\" или \"Только в <Бренд>\").\n" +
  "  3) В центре слева: КРУПНЫЙ, жирный, слегка наклонённый (bold italic) рекламный заголовок на русском в 2–4 слова (ключевое слово залито ярким неоновым градиентом фирменного цвета, остальные слова — контрастно-белые; обязательно укажи точный текст в кавычках, например: \"VPN\" in glowing neon accent gradient next to \"со скидкой\" in crisp bold white italic).\n" +
  "  4) Под заголовком: лаконичный подзаголовок в 1–2 короткие строки на русском (4–8 слов), главная выгода или условие выделено акцентным цветом, остальное белым (например: \"Год всего за 828 ₽ —\" in white, \"выгоднее помесячно\" in neon accent color).\n" +
  "- ПРАВАЯ ЧАСТЬ (~45% ширины) — главный 3D-акцент:\n" +
  "  Крупный светящийся неоновый 3D-щит, обмотанный динамичными орбитальными световыми кольцами. Поверх щита эффектно выступает ГИГАНТСКИЙ объёмный глянцевый 3D-символ главного оффера из текста рассылки (например, массивные наклонённые 3D-цифры скидки \"-20%\" или \"50%\", \"828 ₽\", \"365\", \"+50 ГБ\" — с неоновой подсветкой и мягкими бликами; если в тексте нет числа — крупная светящаяся 3D-молния, ракета или иконка щита/подарка).\n" +
  "- ТЕМАТИЧЕСКИЙ ДЕКОР:\n" +
  "  Добавь 4–6 небольших парящих динамичных деталей строго по теме рассылки (например: для Нового года — аккуратные светящиеся снежинки и искры; для скорости — энергетические стрелки/молнии; для бонусов — стеклянные искры/звёзды; для безопасности — тонкие цифровые узлы). Никакого визуального мусора и детского клипарта.\n\n" +
  "ЖЁСТКИЕ ПРАВИЛА ПО ТЕКСТУ:\n" +
  "- НЕ пиши 'no text, no words, no letters'! На баннере ОБЯЗАТЕЛЬНО должен быть чёткий, читаемый русский рекламный текст из рассылки.\n" +
  "- Бери ТОЛЬКО короткие точные фразы на русском прямо в двойных кавычках — без ошибок, без выдуманных цен и процентов! Все числа, скидки, цены и промокоды бери СТРОГО из входного текста рассылки.\n" +
  "- Обязательно добавь требование: crisp accurate Cyrillic Russian typography, exact spelling, no extra random text, no watermarks, high-contrast commercial VPN promo banner, glossy neon lighting, razor-sharp 4K render.\n\n" +
  "Верни СТРОГО JSON без markdown-обёрток и лишних пояснений:\n" +
  '{"prompt":"<готовый промпт на английском с точными русскими текстами в кавычках>","aspectRatio":"16:9","tip":"<1-2 коротких предложения по-русски: какой акцент, цифры и фирменный цвет попадут на баннер>"}';

export function stripHtmlToPlain(raw: string): string {
  return String(raw ?? "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function resolveWebAppAccentKey(
  webAppAccent?: string,
  panelAccentColor?: string,
): string {
  const wa = String(webAppAccent ?? "").trim().toLowerCase();
  if (wa && WEBAPP_ACCENT_VISUAL_HINTS[wa]) return wa;

  const fallback = String(panelAccentColor ?? "").trim().toLowerCase();
  if (fallback === "green") return "emerald";
  if (fallback === "purple") return "violet";
  if (fallback === "orange") return "amber";
  if (fallback === "red") return "crimson";
  if (fallback === "blue") return "blue";
  return "crimson";
}

export function buildImagePromptUserMessage(input: {
  text?: string;
  title?: string;
  markText?: string;
}): string {
  const settings = getPanelSettings();
  const brandName = settings.panel.brandName.trim() || settings.panel.title.trim() || "VPN";
  const accentKey = resolveWebAppAccentKey(settings.ui.webAppAccent, settings.ui.accentColor);
  const paletteHint = WEBAPP_ACCENT_VISUAL_HINTS[accentKey] ?? WEBAPP_ACCENT_VISUAL_HINTS.crimson;

  const lines: string[] = [
    `Бренд VPN: ${brandName}`,
    `Фирменная палитра нашего VPN (из WebApp, цвет "${accentKey}"): ${paletteHint}`,
    "Важно: используй именно эту фирменную неоновую палитру и название бренда (НЕ зелёный и НЕ чужой цвет, если он не указан выше).",
  ];

  const title = stripHtmlToPlain(input.title ?? "").slice(0, 200);
  const markText = stripHtmlToPlain(input.markText ?? "").slice(0, 200);
  const body = stripHtmlToPlain(input.text ?? "").slice(0, 4000);

  if (title) lines.push(`Тема рассылки: ${title}`);
  if (markText) lines.push(`Заголовок сообщения: ${markText}`);
  if (body) lines.push(`Текст рассылки:\n${body}`);

  return lines.join("\n\n");
}

function stripOuterQuotes(s: string): string {
  return s.replace(/^["'`]+|["'`]+$/g, "").trim();
}

export function parseImagePromptAiOutput(raw: string): {
  prompt: string;
  aspectRatio: string;
  tip: string;
} {
  const cleaned = String(raw ?? "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  if (cleaned) {
    try {
      const jsonStart = cleaned.indexOf("{");
      const jsonEnd = cleaned.lastIndexOf("}");
      if (jsonStart !== -1 && jsonEnd > jsonStart) {
        const parsed = JSON.parse(cleaned.slice(jsonStart, jsonEnd + 1)) as {
          prompt?: unknown;
          aspectRatio?: unknown;
          aspect_ratio?: unknown;
          tip?: unknown;
        };
        const prompt = stripOuterQuotes(String(parsed.prompt ?? "")).slice(0, 2500);
        if (prompt) {
          const rawRatio = String(parsed.aspectRatio ?? parsed.aspect_ratio ?? "16:9").trim();
          const aspectRatio = ALLOWED_ASPECT_RATIOS.has(rawRatio) ? rawRatio : "16:9";
          const tip = String(parsed.tip ?? "").trim().slice(0, 400);
          return { prompt, aspectRatio, tip };
        }
      }
    } catch {
      /* fallback к обычному тексту ниже */
    }
  }

  return {
    prompt: stripOuterQuotes(cleaned).slice(0, 2500),
    aspectRatio: "16:9",
    tip: "",
  };
}
