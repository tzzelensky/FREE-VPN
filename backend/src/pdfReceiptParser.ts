import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

const require = createRequire(import.meta.url);

let cachedAssetUrls: { cMapUrl: string; standardFontDataUrl: string } | null = null;
function pdfjsAssetUrls(): { cMapUrl: string; standardFontDataUrl: string } {
  if (cachedAssetUrls) return cachedAssetUrls;
  const pkgJson = require.resolve("pdfjs-dist/package.json");
  const root = path.dirname(pkgJson);
  cachedAssetUrls = {
    cMapUrl: pathToFileURL(path.join(root, "cmaps") + path.sep).href,
    standardFontDataUrl: pathToFileURL(path.join(root, "standard_fonts") + path.sep).href,
  };
  return cachedAssetUrls;
}

export type PdfReceiptBank = string;

export type PdfReceiptSource = "pdf" | "screenshot" | "pdf_vision";

export type PdfReceiptDateParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  tzOffsetMinutes: number | null;
};

export type ParsedPdfReceipt = {
  bank: PdfReceiptBank | null;
  bankName?: string;
  source?: PdfReceiptSource;
  isReceipt?: boolean;
  statusOk: boolean;
  statusReason?: string;
  amountRub: number | null;
  dateRaw: string | null;
  dateParts: PdfReceiptDateParts | null;
  recipientPhones: string[];
  recipientNames: string[];
  recipientCardLast4: string[];
  txId: string | null;
  txKey: string | null;
  rawLines: string[];
};

const MAX_PDF_PAGES = 5;

export function hasPdfMagicHeader(bytes: Uint8Array): boolean {
  if (!bytes || bytes.length < 5) return false;
  const head = Buffer.from(bytes.subarray(0, Math.min(1024, bytes.length))).toString("latin1");
  return head.includes("%PDF-");
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function cleanSpaces(s: string): string {
  return s
    .replace(/\u0000|\u00ad/g, "")
    .replace(/[\u200b-\u200d\ufeff]/g, "")
    .replace(/[\u00a0\u202f\u2009\u2007]/g, " ")
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g, "-")
    .replace(/[ \t]+/g, " ")
    .trim();
}

type TextRun = { x: number; y: number; width: number; str: string; isSpaceOnly?: boolean };

function reconstructPageLines(items: Array<{ str?: unknown; transform?: unknown; width?: unknown }>): string[] {
  const runs: TextRun[] = [];
  for (const raw of items) {
    if (typeof raw?.str !== "string") continue;
    const str = raw.str
      .replace(/\u0000|\u00ad/g, "")
      .replace(/[\u200b-\u200d\ufeff]/g, "")
      .replace(/[\u00a0\u202f\u2009\u2007]/g, " ")
      .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015\u2212]/g, "-");
    if (!str) continue;
    const isSpaceOnly = !str.trim();
    const tr = Array.isArray(raw.transform) ? raw.transform : null;
    const x = tr && typeof tr[4] === "number" && Number.isFinite(tr[4]) ? tr[4] : 0;
    const y = tr && typeof tr[5] === "number" && Number.isFinite(tr[5]) ? tr[5] : 0;
    const width = typeof raw.width === "number" && Number.isFinite(raw.width) && raw.width >= 0 ? raw.width : 0;
    runs.push({ x, y, width, str, isSpaceOnly });
  }
  if (runs.length === 0) return [];

  // Группируем элементы с близкой Y-координатой (табличные пары «лейбл | значение»)
  runs.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Array<{ y: number; items: TextRun[] }> = [];
  for (const r of runs) {
    const last = rows[rows.length - 1];
    if (last && Math.abs(last.y - r.y) <= 2.8) {
      last.items.push(r);
    } else {
      rows.push({ y: r.y, items: [r] });
    }
  }

  const lines: string[] = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
    let line = "";
    let prevEnd = -Infinity;
    let prevCharWidth = 0;
    let pendingSpace = false;
    for (const item of row.items) {
      if (item.isSpaceOnly) {
        if (line) pendingSpace = true;
        continue;
      }
      const text = item.str;
      if (!line) {
        line = text.trimStart();
      } else {
        const gap = item.x - prevEnd;
        const threshold = Math.max(1.4, prevCharWidth * 0.25);
        const alreadySpaced = /\s$/.test(line) || /^\s/.test(text);
        if (!alreadySpaced && (pendingSpace || gap > threshold || prevCharWidth === 0)) {
          line += " ";
        }
        line += text;
      }
      pendingSpace = false;
      const len = Math.max(1, text.length);
      prevEnd = item.x + item.width;
      prevCharWidth = item.width > 0 ? item.width / len : 4;
    }
    const cleaned = cleanSpaces(line);
    if (cleaned) lines.push(cleaned);
  }
  return lines;
}

/** Извлекает читаемые строки из PDF-байтов через Mozilla pdfjs-dist (поддерживает FlateDecode и ToUnicode CMap). */
export async function extractPdfTextLines(bytes: Uint8Array): Promise<string[]> {
  if (!hasPdfMagicHeader(bytes)) return [];
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { cMapUrl, standardFontDataUrl } = pdfjsAssetUrls();
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    cMapUrl,
    cMapPacked: true,
    standardFontDataUrl,
    verbosity: 0,
    disableFontFace: true,
    useSystemFonts: false,
    isEvalSupported: false,
  });
  const doc = await loadingTask.promise;
  try {
    const allLines: string[] = [];
    const pages = Math.min(doc.numPages, MAX_PDF_PAGES);
    for (let p = 1; p <= pages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const lines = reconstructPageLines(
        content.items as Array<{ str?: unknown; transform?: unknown; width?: unknown }>,
      );
      allLines.push(...lines);
    }
    return allLines;
  } finally {
    await doc.destroy();
  }
}

export function normalizeRuPhoneToCanonical(raw: string): string {
  const digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.length === 10 && digits.startsWith("9")) return `+7${digits}`;
  if (digits.length === 11 && (digits.startsWith("79") || digits.startsWith("89"))) {
    return `+7${digits.slice(1)}`;
  }
  return "";
}

function detectBank(lines: string[]): PdfReceiptBank | null {
  const nonRecipientBankLines = lines.filter(
    (l) => !/^\s*(?:банк\s+получател|получатель|кому|куда|карта\s+получател|сч[её]т\s+получател)/i.test(l),
  );
  const body = nonRecipientBankLines.join("\n").toLowerCase();
  const head = nonRecipientBankLines.slice(0, 8).join("\n").toLowerCase();

  const isStrongSber = (s: string) =>
    /сбербанк\s*онлайн|пао\s+сбербанк|чек\s+по\s+операции[^.\n]{0,40}сбер|sberbank/i.test(s);
  const isStrongTbank = (s: string) =>
    /ао\s*[«"]?\s*т-?банк\s*[»"]?|ао\s*[«"]?\s*тинькофф\s+банк\s*[»"]?|tbank\.ru|tinkoff\.ru|т-банк\s+онлайн|t-bank/i.test(
      s,
    );

  // Сначала проверяем явные юридические/эмитентские маркеры по всему чеку (часто логотип вверху — картинка, а ПАО/АО внизу)
  const strongSber = isStrongSber(body);
  const strongTbank = isStrongTbank(body);
  if (strongSber && !strongTbank) return "sber";
  if (strongTbank && !strongSber) return "tbank";

  // Затем проверяем шапку чека (без строк получателя)
  const headSber = /сбербанк|сбер\s*банк|sber/i.test(head);
  const headTbank = /т-банк|т\s+банк|тинькофф|tbank|tinkoff/i.test(head);
  if (headSber && !headTbank) return "sber";
  if (headTbank && !headSber) return "tbank";

  const anySber = /сбербанк|сбер\s*банк|sberbank/i.test(body);
  const anyTbank = /т-банк|тинькофф|tbank|tinkoff|t-bank/i.test(body);
  if (anySber && !anyTbank) return "sber";
  if (anyTbank && !anySber) return "tbank";

  // Если оба упоминаются в прочих строках — смотрим, кто встретился раньше в тексте
  if (anySber && anyTbank) {
    const sIdx = body.search(/сбербанк|сбер\s*банк|sberbank/i);
    const tIdx = body.search(/т-банк|тинькофф|tbank|tinkoff|t-bank/i);
    if (sIdx >= 0 && tIdx >= 0) return sIdx <= tIdx ? "sber" : "tbank";
  }

  // Другие крупные российские банки и СБП (без срабатывания на «Банк получателя» — строки получателя уже отфильтрованы выше)
  const otherBankPatterns: Array<[string, RegExp]> = [
    ["alfa", /ао\s*[«"]?\s*альфа-?банк|альфа-?банк|alfa-?bank|alfabank/i],
    ["vtb", /банк\s+втб|пао\s+втб|втб\s*онлайн|vtb/i],
    ["ozon", /озон\s*банк|ozon\s*банк|ozon\s*bank/i],
    ["yandex", /яндекс\s*(?:банк|пэй)|yandex\s*(?:bank|pay)/i],
    ["raiffeisen", /райффайзен|raiffeisen/i],
    ["gazprombank", /газпромбанк|gazprombank/i],
    ["sovcombank", /совкомбанк|халва|sovcombank/i],
    ["mts", /мтс[\s-]*банк|mts[\s-]*bank/i],
    ["psb", /промсвязьбанк|пао\s+псб|psbank/i],
    ["pochtabank", /почта\s*банк|pochtabank/i],
    ["sbp", /система\s+быстрых\s+платежей|сбп\s*(?:нспк|qr)|qr\.nspk\.ru|нспк/i],
  ];
  for (const [code, re] of otherBankPatterns) {
    if (re.test(body)) return code;
  }
  return null;
}

function detectStatus(lines: string[]): { statusOk: boolean; statusReason?: string } {
  if (lines.length === 0) {
    return { statusOk: false, statusReason: "В PDF отсутствует текстовый слой" };
  }
  const badRe =
    /(?:статус(?:\s+операции)?\s*[:\-]?\s*)?(?:операция\s+)?(?:не\s+выполнена|не\s+исполнена|отклонен[ао]?|отменен[ао]?|ошибка\s+операции|в\s+обработке|ожидает\s+подтверждения|неуспешно|declined|failed|cancelled|rejected)(?=$|[^\p{L}\p{N}_])/iu;
  const badLine = lines.find((l) => badRe.test(l));
  if (badLine) {
    return { statusOk: false, statusReason: badLine.slice(0, 80) };
  }
  const okStatusRe = /выполнен|исполнен|успешн|проведен|оплачен|заверш/i;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    if (/^\s*статус(?:\s+операции)?\s*[:\-]/i.test(l)) {
      if (!okStatusRe.test(l)) {
        return { statusOk: false, statusReason: l.slice(0, 80) };
      }
    } else if (/^\s*статус(?:\s+операции)?\s*$/i.test(l) && i + 1 < lines.length) {
      const next = lines[i + 1]!;
      if (!okStatusRe.test(next)) {
        return { statusOk: false, statusReason: `${l}: ${next}`.slice(0, 80) };
      }
    }
  }
  return { statusOk: true };
}

function parseRubNumber(raw: string): number | null {
  const cleaned = raw.replace(/\s+/g, "").replace(",", ".");
  const n = Number(cleaned);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n * 100) / 100;
}

const SKIP_AMOUNT_LINE_RE =
  /комисси|остаток|баланс|кэшбэк|кешбэк|бонус|лимит|сумма\s+с\s+комисси|с\s+учётом\s+комиссии|с\s+учетом\s+комиссии/i;

function extractAmount(lines: string[]): number | null {
  const cur = "(?:₽|руб\\.?|rub|rur|р\\.?)";
  const amtNum = "([0-9][0-9\\s]{0,9}(?:[.,]\\d{1,2})?)";
  const labelPatterns: RegExp[] = [
    new RegExp(
      `(?:сумма\\s+операции|сумма\\s+перевода|сумма\\s+платежа|сумма\\s+зачисления|сумма\\s+списания|сумма\\s+пополнения|сумма\\s+без\\s+комиссии|всего\\s+списано|к\\s+зачислению)\\s*[:\\-]?\\s*[-−+]?\\s*${amtNum}\\s*${cur}(?:\\s|$|\\(|,)`,
      "i",
    ),
    new RegExp(`(?:^|\\s)сумма\\s*[:\\-]?\\s*[-−+]?\\s*${amtNum}\\s*${cur}(?:\\s|$|\\(|,)`, "i"),
    new RegExp(`(?:^|\\s)итого\\s*[:\\-]?\\s*[-−+]?\\s*${amtNum}\\s*${cur}(?:\\s|$|\\(|,)`, "i"),
  ];
  const badPrefixRe = /^\s*(?:комисси|остаток|баланс|кэшбэк|кешбэк|бонус|лимит|сумма\s+с\s+комисси|с\s+уч[её]том\s+комиссии|итого\s+с\s+комисси)/i;

  for (const re of labelPatterns) {
    for (const line of lines) {
      if (badPrefixRe.test(line)) continue;
      const m = re.exec(line);
      if (m?.[1]) {
        const v = parseRubNumber(m[1]);
        if (v != null) return v;
      }
    }
  }

  // Лейбл на строке i, значение суммы на строке i + 1
  const standaloneLabelRe =
    /^(?:сумма\s+операции|сумма\s+перевода|сумма\s+платежа|сумма\s+зачисления|сумма\s+списания|сумма\s+без\s+комиссии|всего\s+списано|к\s+зачислению|сумма|итого)\s*[:\-]?$/i;
  const pureAmountRe = new RegExp(
    `^\\s*[-−+]?\\s*${amtNum}\\s*${cur}(?:\\s*\\(\\s*без\\s+комиссии\\s*\\))?\\s*$`,
    "i",
  );
  for (let i = 0; i < lines.length - 1; i++) {
    if (!standaloneLabelRe.test(lines[i]!)) continue;
    const next = lines[i + 1]!;
    if (/^\s*(?:комисси|остаток|баланс|кэшбэк|кешбэк|бонус|лимит)/i.test(next)) continue;
    const m = pureAmountRe.exec(next);
    if (m?.[1]) {
      const v = parseRubNumber(m[1]);
      if (v != null) return v;
    }
  }

  // Крупная сумма отдельной строкой (часто в шапке чека Т-Банка / Сбера: "− 115 ₽" или "115,00 ₽")
  for (const line of lines) {
    if (SKIP_AMOUNT_LINE_RE.test(line)) continue;
    const m = pureAmountRe.exec(line);
    if (m?.[1]) {
      const v = parseRubNumber(m[1]);
      if (v != null) return v;
    }
  }

  return null;
}

const RU_MONTHS: Array<[RegExp, number]> = [
  [/^янв/i, 1],
  [/^фев/i, 2],
  [/^мар/i, 3],
  [/^апр/i, 4],
  [/^ма[йя]/i, 5],
  [/^июн/i, 6],
  [/^июл/i, 7],
  [/^авг/i, 8],
  [/^сен/i, 9],
  [/^окт/i, 10],
  [/^ноя/i, 11],
  [/^дек/i, 12],
];

function parseRuMonth(word: string): number | null {
  const clean = word.trim().toLowerCase().replace(/\.$/, "");
  for (const [re, num] of RU_MONTHS) {
    if (re.test(clean)) return num;
  }
  return null;
}

function extractTzOffsetMinutes(text: string): number | null {
  if (/мск|msk|московск/i.test(text)) return 180;
  const utc = /(?:utc|gmt)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?/i.exec(text);
  if (utc) {
    const sign = utc[1] === "-" ? -1 : 1;
    const h = Number(utc[2]);
    const m = utc[3] ? Number(utc[3]) : 0;
    if (Number.isFinite(h) && h <= 14 && Number.isFinite(m) && m < 60) {
      return sign * (h * 60 + m);
    }
  }
  return null;
}

export function validCalendarParts(p: PdfReceiptDateParts): boolean {
  if (p.year < 2020 || p.year > 2100) return false;
  if (p.month < 1 || p.month > 12) return false;
  if (p.day < 1 || p.day > 31) return false;
  if (p.hour < 0 || p.hour > 23) return false;
  if (p.minute < 0 || p.minute > 59) return false;
  if (p.second < 0 || p.second > 59) return false;
  const dt = new Date(Date.UTC(p.year, p.month - 1, p.day));
  return dt.getUTCFullYear() === p.year && dt.getUTCMonth() === p.month - 1 && dt.getUTCDate() === p.day;
}

const IGNORE_DATE_LINE_RE = /сформирован|формирования|выдачи|печати|действителен|выписк/i;
const LABELED_DATE_LINE_RE =
  /дата\s+и\s+время|дата\s+операции|дата\s+перевода|дата\s+платежа|дата\s+совершения|время\s+операции|^дата(?=$|[^\p{L}\p{N}_])/iu;

const RU_MONTH_PATTERN =
  "январ[ья]|феврал[ья]|марта?|апрел[ья]|ма[йя]|июн[ья]|июл[ья]|августа?|сентябр[ья]|октябр[ья]|ноябр[ья]|декабр[ья]|янв|фев|мар|апр|июн|июл|авг|сен|окт|ноя|дек";

function matchDateOnlyInString(s: string): { year: number; month: number; day: number; raw: string } | null {
  const num = /(\d{1,2})\.(\d{2})\.(\d{4})/.exec(s);
  if (num) {
    const day = Number(num[1]);
    const month = Number(num[2]);
    const year = Number(num[3]);
    if (validCalendarParts({ year, month, day, hour: 0, minute: 0, second: 0, tzOffsetMinutes: null })) {
      return { year, month, day, raw: num[0] };
    }
  }
  const ru = new RegExp(`(\\d{1,2})\\s+(${RU_MONTH_PATTERN})\\.?\\s+(\\d{4})`, "i").exec(s);
  if (ru) {
    const month = parseRuMonth(ru[2]!);
    const day = Number(ru[1]);
    const year = Number(ru[3]);
    if (month && validCalendarParts({ year, month, day, hour: 0, minute: 0, second: 0, tzOffsetMinutes: null })) {
      return { year, month, day, raw: ru[0] };
    }
  }
  return null;
}

function matchDateTimeInString(
  s: string,
  inheritedTz: number | null,
): { raw: string; parts: PdfReceiptDateParts } | null {
  const sep = "(?:\\s*(?:г\\.?)?\\s*,?\\s*(?:в\\s*)?)";
  const num = new RegExp(
    `(\\d{1,2})\\.(\\d{2})\\.(\\d{4})${sep}(\\d{1,2}):(\\d{2})(?::(\\d{2}))?`,
    "i",
  ).exec(s);
  if (num) {
    const tz = extractTzOffsetMinutes(s) ?? inheritedTz;
    const parts: PdfReceiptDateParts = {
      day: Number(num[1]),
      month: Number(num[2]),
      year: Number(num[3]),
      hour: Number(num[4]),
      minute: Number(num[5]),
      second: num[6] ? Number(num[6]) : 0,
      tzOffsetMinutes: tz,
    };
    if (validCalendarParts(parts)) return { raw: num[0], parts };
  }

  const ru = new RegExp(
    `(\\d{1,2})\\s+(${RU_MONTH_PATTERN})\\.?\\s+(\\d{4})${sep}(\\d{1,2}):(\\d{2})(?::(\\d{2}))?`,
    "i",
  ).exec(s);
  if (ru) {
    const month = parseRuMonth(ru[2]!);
    if (month) {
      const tz = extractTzOffsetMinutes(s) ?? inheritedTz;
      const parts: PdfReceiptDateParts = {
        day: Number(ru[1]),
        month,
        year: Number(ru[3]),
        hour: Number(ru[4]),
        minute: Number(ru[5]),
        second: ru[6] ? Number(ru[6]) : 0,
        tzOffsetMinutes: tz,
      };
      if (validCalendarParts(parts)) return { raw: ru[0], parts };
    }
  }

  return null;
}

function extractDateTime(lines: string[]): { dateRaw: string | null; dateParts: PdfReceiptDateParts | null } {
  const eligible = lines.filter((l) => !IGNORE_DATE_LINE_RE.test(l));
  const docMskHint = eligible.some((l) =>
    /московск(?:ому|ое)\s+времен|время\s+московск|\((?:мск|msk)\)|(?:^|[\s,])(?:мск|msk)(?:$|[\s,.])/i.test(l),
  )
    ? 180
    : null;

  // 1. Строки с явным лейблом даты/времени операции
  for (let i = 0; i < eligible.length; i++) {
    const line = eligible[i]!;
    if (!LABELED_DATE_LINE_RE.test(line)) continue;
    const hit = matchDateTimeInString(line, extractTzOffsetMinutes(line) ?? docMskHint);
    if (hit) return { dateRaw: hit.raw, dateParts: hit.parts };
    if (i + 1 < eligible.length) {
      const next = eligible[i + 1]!;
      const hitNext = matchDateTimeInString(next, extractTzOffsetMinutes(line) ?? docMskHint);
      if (hitNext) return { dateRaw: hitNext.raw, dateParts: hitNext.parts };
    }
  }

  // 2. Раздельные строки «Дата операции» и «Время операции» (типично для СберБанк Онлайн)
  let foundDate: { year: number; month: number; day: number; raw: string; tz: number | null } | null = null;
  let foundTime: { hour: number; minute: number; second: number; raw: string; tz: number | null } | null = null;
  for (let i = 0; i < eligible.length; i++) {
    const line = eligible[i]!;
    const next = eligible[i + 1] ?? "";
    if (!foundDate && /дата/i.test(line)) {
      const combo = `${line} ${next}`;
      const dm =
        matchDateOnlyInString(line) ??
        (!/время|сумма|статус|получател|отправител/i.test(next) ? matchDateOnlyInString(next) : null);
      if (dm) {
        foundDate = {
          ...dm,
          tz: extractTzOffsetMinutes(combo),
        };
      }
    }
    if (!foundTime && /время/i.test(line)) {
      const tm =
        /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(line) ??
        (!/дата|сумма|статус|получател|отправител/i.test(next) ? /(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(next) : null);
      if (tm) {
        foundTime = {
          hour: Number(tm[1]),
          minute: Number(tm[2]),
          second: tm[3] ? Number(tm[3]) : 0,
          raw: tm[0],
          tz: extractTzOffsetMinutes(`${line} ${next}`),
        };
      }
    }
  }
  if (foundDate && foundTime) {
    const parts: PdfReceiptDateParts = {
      year: foundDate.year,
      month: foundDate.month,
      day: foundDate.day,
      hour: foundTime.hour,
      minute: foundTime.minute,
      second: foundTime.second,
      tzOffsetMinutes: foundTime.tz ?? foundDate.tz ?? docMskHint,
    };
    if (validCalendarParts(parts)) {
      return { dateRaw: `${foundDate.raw} ${foundTime.raw}`, dateParts: parts };
    }
  }

  // 3. Первая не-служебная дата+время в документе (кроме строк «чек сформирован»)
  for (const line of eligible) {
    const hit = matchDateTimeInString(line, extractTzOffsetMinutes(line) ?? docMskHint);
    if (hit) return { dateRaw: hit.raw, dateParts: hit.parts };
  }

  return { dateRaw: null, dateParts: null };
}

const SENDER_LINE_RE = /отправител|плательщик|откуда|списания|сч[её]т\s+отправител|карта\s+отправител/i;
const RECIPIENT_FIELD_LABEL_RE =
  /^(?:фио\s+получател[яь]|имя(?:\s+и\s+фамилия)?\s+получател[яь]|(?:номер\s+)?телефона?\s+получател[яь]|(?:номер\s+)?телефона?|номер\s+получател[яь]|(?:номер\s+)?карт[аы]?\s+(?:получател[яь]|зачисления)|сч[её]т\s+(?:получател[яь]|зачисления)|на\s+(?:карту|сч[её]т)|реквизиты\s+получател[яь]|получатель(?:\s+(?:платежа|средств))?|кому|куда)(?=$|[^\p{L}\p{N}_])/iu;
const STOP_NEXT_LINE_LABEL_RE =
  /^(?:банк\s+получател|отправител|плательщик|сумма|комиссия|итого|статус|дата|время|номер\s+(?:квитанц|документ|операц|чека|транзакц|перевод|платеж)|идентификатор|код|сообщение|комментарий|назначение|чек\s+сформирован|описание)(?=$|[^\p{L}\p{N}_])/iu;

const PHONE_IN_TEXT_RE = /(?:\+7|8|7)[\s\-()]*9\d{2}[\s\-()]*\d{3}[\s\-()]*\d{2}[\s\-()]*\d{2}/g;
const CARD_MASK_RE = /(?:[*•·xх●⦁◦∙]{2,4}|\*{1,4})\s*(\d{4})\b/gi;

function extractRecipients(lines: string[]): {
  recipientPhones: string[];
  recipientNames: string[];
  recipientCardLast4: string[];
} {
  const phones = new Set<string>();
  const names = new Set<string>();
  const cards = new Set<string>();

  const collectFromSegment = (seg: string, kind: "phone" | "name" | "card" | "any") => {
    const phoneMatches = seg.match(PHONE_IN_TEXT_RE) ?? [];
    for (const pm of phoneMatches) {
      const canon = normalizeRuPhoneToCanonical(pm);
      if (canon) phones.add(canon);
    }
    let m: RegExpExecArray | null;
    const cardRe = new RegExp(CARD_MASK_RE.source, "gi");
    while ((m = cardRe.exec(seg)) !== null) {
      if (m[1]) cards.add(m[1]);
    }
    if (kind === "name" || kind === "any") {
      // Убираем телефон, маски карт, «СБП», скобки с банками вроде "(Т-Банк)"
      const nameCandidate = seg
        .replace(PHONE_IN_TEXT_RE, " ")
        .replace(CARD_MASK_RE, " ")
        .replace(/\([^)]*(?:банк|sber|tbank|t-bank|сбп)[^)]*\)/giu, " ")
        .replace(/(?:^|(?<=[^\p{L}\p{N}_]))(?:мир|mir|visa|mastercard|сбп|t-bank|tbank|т-банк|тинькофф|сбербанк|сбер)(?=$|[^\p{L}\p{N}_])/giu, " ")
        .replace(/[:;,•·]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (
        nameCandidate.length >= 3 &&
        /[\p{L}]{2,}/u.test(nameCandidate) &&
        !/^\d+$/.test(nameCandidate)
      ) {
        names.add(nameCandidate);
      }
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (SENDER_LINE_RE.test(line)) continue;
    if (/^\s*банк\s+получател/i.test(line)) continue;
    const labelMatch = RECIPIENT_FIELD_LABEL_RE.exec(line);
    if (!labelMatch) continue;

    const label = labelMatch[0]!.toLowerCase();
    const kind: "phone" | "name" | "card" | "any" = label.includes("телефон")
      ? "phone"
      : label.includes("фио") || label.includes("имя")
        ? "name"
        : label.includes("карт") || label.includes("счет") || label.includes("счёт")
          ? "card"
          : "any";

    const rest = line.slice(labelMatch[0]!.length).replace(/^[\s:\-]+/, "").trim();
    if (rest) {
      collectFromSegment(rest, kind);
    }
    // Если значение перенесено на следующие строки (например, «Получатель» -> «Имя» -> «+7...»)
    const maxLookahead = !rest ? 2 : kind === "any" ? 1 : 0;
    for (let offset = 1; offset <= maxLookahead && i + offset < lines.length; offset++) {
      const next = lines[i + offset]!;
      if (STOP_NEXT_LINE_LABEL_RE.test(next) || SENDER_LINE_RE.test(next) || RECIPIENT_FIELD_LABEL_RE.test(next)) {
        break;
      }
      if (/^\s*банк\s+получател/i.test(next)) break;
      if (!rest && offset === 1) {
        collectFromSegment(next, kind);
      } else if (PHONE_IN_TEXT_RE.test(next) || CARD_MASK_RE.test(next)) {
        PHONE_IN_TEXT_RE.lastIndex = 0;
        CARD_MASK_RE.lastIndex = 0;
        collectFromSegment(next, "phone");
      }
    }
  }

  return {
    recipientPhones: [...phones],
    recipientNames: [...names],
    recipientCardLast4: [...cards],
  };
}

export function isValidTxToken(token: string): boolean {
  const clean = token.trim();
  if (clean.length < 4) return false;
  if (!/\d/.test(clean)) return false;
  if (/^(?:операции|документа|квитанции|чека|перевода|сбп|платежа)$/i.test(clean)) return false;
  return true;
}

export function buildReceiptTxKey(bank: PdfReceiptBank | null, txId: string): string {
  const bankTag = String(bank ?? "").trim().toLowerCase() || "unknown";
  const norm = txId.trim().replace(/\s+/g, "").toUpperCase();
  return `${bankTag}:${norm}`;
}

function extractTransactionId(
  lines: string[],
  bank: PdfReceiptBank | null,
  dateRaw: string | null,
  amountRub: number | null,
): { txId: string | null; txKey: string | null } {
  const sep = "(?:\\s*[:#№]\\s*|\\s+)";
  const tiers: Array<{ tier: number; re: RegExp; labelOnlyRe: RegExp }> = [
    {
      tier: 1,
      re: new RegExp(
        `(?:идентификатор\\s+операции(?:\\s+в)?\\s+сбп|номер\\s+операции(?:\\s+в)?\\s+сбп|id\\s+операции\\s+сбп|идентификатор\\s+сбп|номер\\s+сбп)${sep}([A-Za-z0-9][A-Za-z0-9\\-_/]{4,63})`,
        "i",
      ),
      labelOnlyRe: /^(?:идентификатор\s+операции(?:\s+в)?\s+сбп|номер\s+операции(?:\s+в)?\s+сбп|id\s+операции\s+сбп|идентификатор\s+сбп|номер\s+сбп)(?:\s*[:#№\-])*$/i,
    },
    {
      tier: 2,
      re: new RegExp(
        `(?:уникальный\\s+(?:идентификатор|номер)\\s+операции|идентификатор\\s+(?:операции|платежа|транзакции)|номер\\s+транзакции|id\\s+(?:операции|транзакции|платежа)|суип)${sep}([A-Za-z0-9][A-Za-z0-9\\-_/]{4,63})`,
        "i",
      ),
      labelOnlyRe: /^(?:уникальный\s+(?:идентификатор|номер)\s+операции|идентификатор\s+(?:операции|платежа|транзакции)|номер\s+транзакции|id\s+(?:операции|транзакции|платежа)|суип)(?:\s*[:#№\-])*$/i,
    },
    {
      tier: 3,
      re: new RegExp(
        `(?:(?:номер\\s+квитанции|№\\s*квитанции|номер\\s+документа|№\\s*документа)${sep}|(?:квитанция(?:\\s+о\\s+переводе)?|документ)\\s*(?:№|#|:)\\s*)([A-Za-z0-9][A-Za-z0-9\\-_/]{3,63})`,
        "i",
      ),
      labelOnlyRe: /^(?:номер\s+квитанции|квитанция(?:\s+о\s+переводе)?\s*№?|№\s*квитанции|номер\s+документа|документ\s*№?|№\s*документа)(?:\s*[:#№\-])*$/i,
    },
    {
      tier: 4,
      re: new RegExp(
        `(?:(?:номер\\s+операции(?:\\s+в\\s+(?:сбербанке?(?:\\s+онлайн)?|т-?банке?))?|№\\s*операции|номер\\s+перевода|№\\s*перевода|номер\\s+платежа|№\\s*платежа|номер\\s+чека|№\\s*чека)${sep}|(?:операция|чек)\\s*(?:№|#|:)\\s*)([A-Za-z0-9][A-Za-z0-9\\-_/]{3,63})`,
        "i",
      ),
      labelOnlyRe: /^(?:номер\s+операции(?:\s+в\s+(?:сбербанке?(?:\s+онлайн)?|т-?банке?))?|№\s*операции|операция\s*№|номер\s+перевода|№\s*перевода|номер\s+платежа|№\s*платежа|номер\s+чека|№\s*чека|чек\s*№)(?:\s*[:#№\-])*$/i,
    },
    {
      tier: 5,
      re: new RegExp(`(?:код\\s+авторизации|код\\s+подтверждения)${sep}([A-Za-z0-9]{4,32})`, "i"),
      labelOnlyRe: /^(?:код\s+авторизации|код\s+подтверждения)(?:\s*[:#№\-])*$/i,
    },
  ];

  const bankTag = bank ?? "unknown";
  for (const { tier, re, labelOnlyRe } of tiers) {
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!;
      const m = re.exec(line);
      if (m?.[1] && isValidTxToken(m[1])) {
        const txId = m[1].trim();
        const norm = txId.replace(/\s+/g, "").toUpperCase();
        const txKey =
          tier === 5 && norm.length < 8
            ? `${bankTag}:auth:${norm}:${dateRaw ?? "nodate"}:${amountRub ?? 0}`
            : `${bankTag}:${norm}`;
        return { txId, txKey };
      }
      if (labelOnlyRe.test(line) && i + 1 < lines.length) {
        const next = lines[i + 1]!.trim();
        const tokenMatch = /^([A-Za-z0-9][A-Za-z0-9\-_/]{3,63})$/.exec(next);
        if (tokenMatch?.[1] && isValidTxToken(tokenMatch[1])) {
          const txId = tokenMatch[1].trim();
          const norm = txId.replace(/\s+/g, "").toUpperCase();
          const txKey =
            tier === 5 && norm.length < 8
              ? `${bankTag}:auth:${norm}:${dateRaw ?? "nodate"}:${amountRub ?? 0}`
              : `${bankTag}:${norm}`;
          return { txId, txKey };
        }
      }
    }
  }
  return { txId: null, txKey: null };
}

/** Разбирает уже извлечённый текст PDF-квитанции (используется и в тестах). */
export function parseBankPdfReceiptLines(rawLines: string[]): ParsedPdfReceipt {
  const lines = rawLines.map(cleanSpaces).filter(Boolean);
  const bank = detectBank(lines);
  const { statusOk, statusReason } = detectStatus(lines);
  const amountRub = extractAmount(lines);
  const { dateRaw, dateParts } = extractDateTime(lines);
  const { recipientPhones, recipientNames, recipientCardLast4 } = extractRecipients(lines);
  const { txId, txKey } = extractTransactionId(lines, bank, dateRaw, amountRub);

  return {
    bank,
    source: "pdf",
    ...(lines.length > 0 ? { isReceipt: true } : {}),
    statusOk,
    ...(statusReason ? { statusReason } : {}),
    amountRub,
    dateRaw,
    dateParts,
    recipientPhones,
    recipientNames,
    recipientCardLast4,
    txId,
    txKey,
    rawLines: lines,
  };
}

export async function parseBankPdfReceipt(bytes: Uint8Array): Promise<ParsedPdfReceipt> {
  const lines = await extractPdfTextLines(bytes);
  return parseBankPdfReceiptLines(lines);
}
