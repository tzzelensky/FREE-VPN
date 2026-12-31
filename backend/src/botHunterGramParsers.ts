// Regex patterns for matching trial triggers in buttons
export const TRIAL_BUTTON_REGEX =
  /(?:пробн|тест|бесплатн|попробовать|получить|free|trial|начать|start|подключ|активир|забрать|ключ|доступ|подписк|открыть|vpn)/i;
export const TRIAL_ACTIVATION_BUTTON_REGEX =
  /(?:пробн|тест|бесплатн|попробовать|free\s*trial|\btrial\b|начать\s+подключ|активир\S*\s+(?:пробн|триал|тест|доступ)|забрать\s+(?:пробн|триал|тест|подарок))/i;
export const PROTOCOL_BUTTON_REGEX = /(?:vless|reality|троян|trojan|hysteria|xray)/i;
export const SUB_BUTTON_LABEL_REGEX =
  /(?:открыть\s+подписк|моя\s+подписк|ссылк\S*\s+на\s+подписк|подписк|ключ|конфиг|subscription|open\s+sub|my\s+sub|config|vless)/i;
export const SKIP_BUTTON_REGEX =
  /(?:купить|оплат|пополн|баланс|поддержк|support|правил|rules|партн|реферал|подарить|отзыв|faq|соглашен|оферт|услов|политик|конфиденц|инструкц|помощ|скачать|приложен|download|app\s*store|google\s*play|войти\s+на\s+сайт|наш\s+сайт|наш\s+канал|новости|пригласить|друз|тариф|продл)/i;
export const CHANNEL_JOIN_REGEX = /(?:подпишитесь|вступите|канал|групп)/i;
export const CARD_OR_CAPTCHA_REGEX = /(?:привяжите\s+карту|1\s*руб|списание|капч|captcha|номер\s+телефона)/i;

export const LANGUAGE_BUTTON_REGEX = /(?:🇷🇺|русский|\brussian\b)/i;
export const LANGUAGE_PROMPT_REGEX =
  /(?:выберите\s+язык|choose\s+(?:your\s+)?language|select\s+language|язык\s*\/\s*language|language\b)/i;

export const CHECK_SUBSCRIBE_BUTTON_REGEX =
  /(?:я\s+подписался|я\s+вступил|подписка\s+оформлена|проверить\s+подписк|проверить|готово|продолжить|check\s+(?:my\s+)?subscri|verify\s+subscri|i\s+subscribed|i\s+joined)/i;

/** Извлекает дату окончания или длительность триала из текста сообщения */
export function parseTrialExpiryFromText(text: string): {
  expiryDateStr: string | null;
  durationHuman: string;
  trafficBytes?: number | null;
} {
  const t = String(text ?? "");

  let trafficBytes: number | null = null;
  const trafficMatch =
    /(?:трафик|лимит|объем|трафика)?[:\s]*(\d+(?:[.,]\d+)?)\s*(гб|gb|гигабайт|мб|mb|мегабайт)/i.exec(t);
  if (trafficMatch) {
    const val = parseFloat(trafficMatch[1]!.replace(",", "."));
    if (Number.isFinite(val) && val > 0) {
      const unit = (trafficMatch[2] || "").toLowerCase();
      const mult = unit.startsWith("м") || unit.startsWith("m") ? 1048576 : 1073741824;
      trafficBytes = Math.round(val * mult);
    }
  }

  const dateMatch = /до\s+(\d{1,2})[./-](\d{1,2})(?:[./-](\d{2,4}))?/i.exec(t);
  if (dateMatch) {
    const day = dateMatch[1]!.padStart(2, "0");
    const month = dateMatch[2]!.padStart(2, "0");
    const year = dateMatch[3]
      ? dateMatch[3].length === 2
        ? `20${dateMatch[3]}`
        : dateMatch[3]
      : `${new Date().getFullYear()}`;
    const isoDate = `${year}-${month}-${day}T23:59:59.000Z`;
    return {
      expiryDateStr: isoDate,
      durationHuman: `до ${day}.${month}.${year}`,
      trafficBytes,
    };
  }

  const daysMatch = /(?:на\s+)?(\d+)\s*(?:день|дня|дней|дн)/i.exec(t);
  if (daysMatch) {
    const days = parseInt(daysMatch[1]!, 10);
    const target = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    return {
      expiryDateStr: target.toISOString(),
      durationHuman: `${days} дн.`,
      trafficBytes,
    };
  }

  const hoursMatch = /(?:на\s+)?(\d+)\s*(?:час|часа|часов|ч)/i.exec(t);
  if (hoursMatch) {
    const hours = parseInt(hoursMatch[1]!, 10);
    const target = new Date(Date.now() + hours * 60 * 60 * 1000);
    return {
      expiryDateStr: target.toISOString(),
      durationHuman: `${hours} ч.`,
      trafficBytes,
    };
  }

  const fallback = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000);
  return {
    expiryDateStr: fallback.toISOString(),
    durationHuman: "3 дня",
    trafficBytes,
  };
}

const NON_SUBSCRIPTION_HOST_REGEX =
  /(?:^|\.)(?:t\.me|telegram\.me|telegra\.ph|telegraph\.co|teletype\.in|github\.com|youtube\.com|youtu\.be|vk\.com|vk\.cc|instagram\.com|twitter\.com|x\.com|discord\.gg|discord\.com|reddit\.com|apps\.apple\.com|itunes\.apple\.com|play\.google\.com|microsoft\.com|apps\.microsoft\.com|rustore\.ru|f-droid\.org|dzen\.ru|habr\.com|docs\.google\.com|drive\.google\.com|notion\.so|notion\.site|happ\.su|v2raytun\.com|hiddify\.com)$/i;

const NON_SUBSCRIPTION_PATH_REGEX =
  /(?:^|\/)(?:terms|privacy|rules|offer|oferta|policy|agreement|user[-_]?agreement|tos|legal|eula|support|help|faq|docs|guide|instruction|instructions|how[-_]?to|login|signin|auth|register|signup|pay|payment|payments|prices|tariffs|pricing|download|install|about|contacts?|blog|news|promo)(?:[-_/.]|$|\?)/i;

const NON_SUBSCRIPTION_FILE_EXT_REGEX =
  /\.(?:pdf|png|jpe?g|gif|webp|svg|mp4|mov|zip|rar|apk|exe|dmg|msi)$/i;

export const EXPLICIT_SUB_URL_REGEX =
  /(?:sub|link|token|subscribe|clash|v2ray|singbox|happ|rem\/sub|marzban|xray|cfg|profile|config|client)/i;

const PROTO_URI_GLOBAL_REGEX = /((?:vless|trojan|hysteria2?|hy2|ss|vmess):\/\/[^\s<>"'`]+)/gi;
const HTTP_URL_GLOBAL_REGEX = /(https?:\/\/[^\s<>"'`]+)/gi;

export function cleanExtractedUrl(raw: string): string {
  return raw.trim().replace(/[.,;!?)\]}»"']+$/, "");
}

/** Определяет заведомо не-подписочные ссылки (сайты, правила, магазины приложений, соцсети) */
export function isLikelyNonSubscriptionUrl(rawUrl: string): boolean {
  const clean = cleanExtractedUrl(rawUrl);
  if (!/^https?:\/\//i.test(clean)) return false;
  try {
    const parsed = new URL(clean);
    const host = parsed.hostname.toLowerCase();
    if (NON_SUBSCRIPTION_HOST_REGEX.test(host)) return true;
    const pathname = parsed.pathname || "/";
    if (NON_SUBSCRIPTION_PATH_REGEX.test(pathname)) return true;
    if (NON_SUBSCRIPTION_FILE_EXT_REGEX.test(pathname)) return true;
    if ((pathname === "/" || pathname === "") && !parsed.search && !/^(?:sub|key)\./i.test(host)) {
      return true;
    }
    return false;
  } catch {
    return true;
  }
}

/** Извлекает ВСЕ кандидатные ссылки на подписку или ключи из текста в порядке приоритета */
export function extractAllSubscriptionUrlsFromText(
  text: string,
  opts?: { strict?: boolean },
): string[] {
  const t = String(text ?? "");
  const explicitSubs: string[] = [];
  const protoUris: string[] = [];
  const otherUrls: string[] = [];
  const seen = new Set<string>();

  const pushUnique = (arr: string[], raw: string) => {
    const val = cleanExtractedUrl(raw);
    if (!val) return;
    const key = val.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    arr.push(val);
  };

  HTTP_URL_GLOBAL_REGEX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = HTTP_URL_GLOBAL_REGEX.exec(t)) !== null) {
    const candidate = cleanExtractedUrl(m[1]!);
    if (!candidate || isLikelyNonSubscriptionUrl(candidate)) continue;
    if (EXPLICIT_SUB_URL_REGEX.test(candidate)) {
      pushUnique(explicitSubs, candidate);
    } else if (!opts?.strict) {
      pushUnique(otherUrls, candidate);
    }
  }

  PROTO_URI_GLOBAL_REGEX.lastIndex = 0;
  while ((m = PROTO_URI_GLOBAL_REGEX.exec(t)) !== null) {
    pushUnique(protoUris, m[1]!);
  }

  return [...explicitSubs, ...protoUris, ...otherUrls];
}

/** Извлекает ссылку на подписку или конфигурации из текста */
export function extractSubscriptionUrlFromText(text: string): string | null {
  return extractAllSubscriptionUrlsFromText(text)[0] ?? null;
}

export type ExtractedTelegramButton = {
  msgId: number;
  text: string;
  data?: Buffer;
  url?: string;
  copyText?: string;
  kind: "callback" | "url" | "webapp" | "copy" | "reply";
};

export type ExtractedTelegramMessage = {
  id: number;
  text: string;
  out: boolean;
  entityUrls: string[];
  buttons: ExtractedTelegramButton[];
};

/** Разбирает GramJS-сообщение: текст, скрытые ссылки (entities) и все типы кнопок (callback, url, webapp, copy, reply) */
export function extractTelegramMessageDetails(msg: any): ExtractedTelegramMessage {
  const id = Number(msg?.id ?? 0);
  const text = String(msg?.message ?? "");
  const out = Boolean(msg?.out);

  const entityUrls: string[] = [];
  const entities = Array.isArray(msg?.entities) ? msg.entities : [];
  for (const ent of entities) {
    const rawUrl = typeof ent?.url === "string" ? ent.url.trim() : "";
    if (rawUrl) entityUrls.push(rawUrl);
  }

  const buttons: ExtractedTelegramButton[] = [];
  const rows = Array.isArray(msg?.replyMarkup?.rows) ? msg.replyMarkup.rows : [];
  for (const row of rows) {
    for (const btn of row?.buttons || []) {
      const btnText = String(btn?.text ?? "").trim();
      const btnUrl = typeof btn?.url === "string" && btn.url.trim() ? btn.url.trim() : undefined;
      const copyText =
        typeof btn?.copyText === "string" && btn.copyText.trim() ? btn.copyText.trim() : undefined;
      const data = btn?.data ? Buffer.from(btn.data) : undefined;
      const cls = String(btn?.className ?? "");

      if (!btnText && !btnUrl && !copyText) continue;

      let kind: ExtractedTelegramButton["kind"] = "reply";
      if (copyText || cls === "KeyboardButtonCopy") {
        kind = "copy";
      } else if (
        cls === "KeyboardButtonWebView" ||
        cls === "KeyboardButtonSimpleWebView" ||
        cls === "KeyboardButtonWebApp"
      ) {
        kind = "webapp";
      } else if (btnUrl) {
        kind = "url";
      } else if (data) {
        kind = "callback";
      }

      buttons.push({
        msgId: id,
        text: btnText,
        data,
        url: btnUrl,
        copyText,
        kind,
      });
    }
  }

  return { id, text, out, entityUrls, buttons };
}

const EXPLICIT_OPEN_SUB_LABEL_REGEX = /(?:открыть\s+подписк|open\s+sub|ссылк\S*\s+на\s+подписк)/i;

/** Извлекает все кандидатные ссылки на подписку из сообщения: текст, entities, copyText и URL/WebApp-кнопки */
export function extractSubscriptionUrlsFromMessage(
  msg: ExtractedTelegramMessage,
  opts?: { allowGenericUrls?: boolean },
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    const clean = cleanExtractedUrl(raw);
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(clean);
  };

  const hasTrialActivationBtn = msg.buttons.some(
    (b) =>
      (b.kind === "callback" || b.kind === "reply") &&
      TRIAL_ACTIVATION_BUTTON_REGEX.test(b.text) &&
      !SKIP_BUTTON_REGEX.test(b.text),
  );
  const strictText = !opts?.allowGenericUrls;

  for (const u of extractAllSubscriptionUrlsFromText(msg.text, { strict: strictText })) {
    add(u);
  }

  for (const entUrl of msg.entityUrls) {
    for (const u of extractAllSubscriptionUrlsFromText(entUrl, { strict: true })) {
      add(u);
    }
  }

  for (const btn of msg.buttons) {
    if (btn.copyText) {
      for (const u of extractAllSubscriptionUrlsFromText(btn.copyText)) {
        add(u);
      }
    }
    if (btn.url) {
      if (SKIP_BUTTON_REGEX.test(btn.text)) continue;
      if (
        NON_SUBSCRIPTION_HOST_REGEX.test(
          (() => {
            try {
              return new URL(btn.url).hostname.toLowerCase();
            } catch {
              return "";
            }
          })(),
        )
      ) {
        continue;
      }
      if (hasTrialActivationBtn && !EXPLICIT_OPEN_SUB_LABEL_REGEX.test(btn.text)) {
        continue;
      }
      if (SUB_BUTTON_LABEL_REGEX.test(btn.text) && /^https?:\/\//i.test(btn.url)) {
        add(btn.url);
        continue;
      }
      if (!isLikelyNonSubscriptionUrl(btn.url) && EXPLICIT_SUB_URL_REGEX.test(btn.url)) {
        add(btn.url);
      }
    }
  }

  return out;
}

const TG_LINK_REGEX = /(?:https?:\/\/)?(?:www\.)?t\.me\/([A-Za-z0-9_+\/-]+)/gi;

export type JoinTarget = { key: string; kind: "invite" | "username"; value: string };

/** Проверяет, предлагает ли бот выбрать язык */
export function isLanguageSelectionPrompt(text: string, buttons: Array<{ text: string }>): boolean {
  if (LANGUAGE_PROMPT_REGEX.test(text)) return true;
  const hasRussian = buttons.some((b) => LANGUAGE_BUTTON_REGEX.test(b.text));
  const hasOther = buttons.some((b) => /(?:🇬🇧|🇺🇸|english|\ben\b|choose|select)/i.test(b.text));
  return hasRussian && hasOther;
}

/** Находит среди кнопок вариант выбора русского языка */
export function pickRussianLanguageButton<T extends { text: string }>(
  buttons: T[],
  promptText = "",
): T | null {
  if (
    !isLanguageSelectionPrompt(promptText, buttons) &&
    !buttons.some((b) => /^(?:🇷🇺|русский|russian)$/i.test(b.text.trim()))
  ) {
    return null;
  }
  const exact = buttons.find((b) =>
    /^(?:🇷🇺\s*русский|🇷🇺|русский|russian|🇷🇺\s*russian)$/i.test(b.text.trim()),
  );
  if (exact) return exact;
  return buttons.find((b) => LANGUAGE_BUTTON_REGEX.test(b.text)) ?? null;
}

/** Собирает из текста, скрытых ссылок (entities) и кнопок ссылки и @username на каналы/чаты для авто-вступления */
export function collectJoinTargets(
  text: string,
  buttons: Array<{ text: string; url?: string }>,
  currentBotUsername?: string,
  entityUrls: string[] = [],
): JoinTarget[] {
  const targets = new Map<string, JoinTarget>();
  const botSelf = (currentBotUsername || "").replace(/^@/, "").toLowerCase();

  const pushUsername = (rawName: string) => {
    const clean = rawName.replace(/^@/, "").trim();
    if (!clean || clean.length < 4 || /bot$/i.test(clean)) return;
    if (botSelf && clean.toLowerCase() === botSelf) return;
    targets.set(`user:${clean.toLowerCase()}`, {
      key: `user:${clean.toLowerCase()}`,
      kind: "username",
      value: clean,
    });
  };

  const pushLink = (raw: string) => {
    const link = raw.replace(/[.,;!?)]+$/, "");
    const direct = /t\.me\/([A-Za-z0-9_+\/-]+)/i.exec(link);
    const resolve = /tg:\/\/resolve\?domain=([A-Za-z0-9_]+)/i.exec(link);
    let segment = "";
    if (direct) segment = direct[1]!;
    else if (resolve) segment = resolve[1]!;
    else return;
    segment = segment.split("?")[0]!.replace(/\/+$/, "");
    if (!segment) return;
    if (segment.startsWith("+") || segment.startsWith("joinchat/")) {
      const hash = segment.replace(/^joinchat\//, "").replace(/^\+/, "");
      if (hash.length >= 8) {
        targets.set(`invite:${hash}`, { key: `invite:${hash}`, kind: "invite", value: hash });
      }
      return;
    }
    const name = segment.split("/")[0]!;
    pushUsername(name);
  };

  TG_LINK_REGEX.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = TG_LINK_REGEX.exec(text)) !== null) pushLink(m[0]);
  for (const entUrl of entityUrls) {
    pushLink(entUrl);
  }

  const atRegex = /(?:^|[\s(\[«"':])@([A-Za-z0-9_]{4,32})\b/gi;
  while ((m = atRegex.exec(text)) !== null) {
    pushUsername(m[1]!);
  }

  for (const b of buttons) {
    if (b.url) pushLink(b.url);
    if (b.text) {
      atRegex.lastIndex = 0;
      while ((m = atRegex.exec(b.text)) !== null) pushUsername(m[1]!);
    }
  }

  return [...targets.values()];
}
