import {
  buildReceiptTxKey,
  hasPdfMagicHeader,
  isValidTxToken,
  normalizeRuPhoneToCanonical,
  validCalendarParts,
  type ParsedPdfReceipt,
  type PdfReceiptBank,
  type PdfReceiptDateParts,
} from "./pdfReceiptParser.js";
import { projectTimezone } from "./projectTime.js";
import { generateGeminiVisionJson } from "./telegram/geminiAi.js";

export type DetectedMediaKind =
  | { kind: "pdf"; mimeType: "application/pdf" }
  | { kind: "image"; mimeType: "image/jpeg" | "image/png" | "image/webp" | "image/gif" };

/** Определяет формат файла по магическим байтам (надёжнее mime_type клиента). */
export function detectMediaKindAndMime(bytes: Uint8Array, _hintMime?: string): DetectedMediaKind | null {
  if (!bytes || bytes.length < 4) return null;
  if (hasPdfMagicHeader(bytes)) {
    return { kind: "pdf", mimeType: "application/pdf" };
  }
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { kind: "image", mimeType: "image/jpeg" };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { kind: "image", mimeType: "image/png" };
  }
  // WEBP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { kind: "image", mimeType: "image/webp" };
  }
  // GIF: GIF87a / GIF89a
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return { kind: "image", mimeType: "image/gif" };
  }
  return null;
}

type RawVisionReceiptJson = {
  is_receipt?: unknown;
  bank_code?: unknown;
  bank_name?: unknown;
  status_ok?: unknown;
  status_text?: unknown;
  amount_rub?: unknown;
  date_raw?: unknown;
  year?: unknown;
  month?: unknown;
  day?: unknown;
  hour?: unknown;
  minute?: unknown;
  second?: unknown;
  tz_offset_minutes?: unknown;
  recipient_phones?: unknown;
  recipient_names?: unknown;
  recipient_card_last4?: unknown;
  tx_id?: unknown;
  summary?: unknown;
};

const KNOWN_BANK_CODES = new Set([
  "sber",
  "tbank",
  "alfa",
  "vtb",
  "ozon",
  "yandex",
  "raiffeisen",
  "gazprombank",
  "sovcombank",
  "mts",
  "psb",
  "pochtabank",
  "sbp",
  "other",
]);

function normalizeVisionBankCode(rawCode: unknown, rawName: unknown): PdfReceiptBank | null {
  const code = String(rawCode ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "");
  if (code && KNOWN_BANK_CODES.has(code)) return code;
  const name = String(rawName ?? "").trim().toLowerCase();
  if (!name) return null;
  if (/сбер|sber/i.test(name)) return "sber";
  if (/т-?банк|тинькофф|tbank|tinkoff|t-?bank/i.test(name)) return "tbank";
  if (/альфа|alfa/i.test(name)) return "alfa";
  if (/втб|vtb/i.test(name)) return "vtb";
  if (/озон|ozon/i.test(name)) return "ozon";
  if (/яндекс|yandex/i.test(name)) return "yandex";
  if (/райффайзен|raiffeisen/i.test(name)) return "raiffeisen";
  if (/газпром|gazprom/i.test(name)) return "gazprombank";
  if (/совком|халва|sovcom/i.test(name)) return "sovcombank";
  if (/мтс|mts/i.test(name)) return "mts";
  if (/сбп|быстрых платеж|нспк/i.test(name)) return "sbp";
  return "other";
}

function formatDateYmdInTz(ms: number, tz: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

const VISION_SYSTEM_INSTRUCTION = `Ты — строгий автоматический парсер банковских квитанций, чеков и скриншотов переводов (СберБанк Онлайн, Т-Банк / Тинькофф, Альфа-Банк, ВТБ, Озон Банк, Яндекс Пэй, Райффайзен, Газпромбанк, Совкомбанк, МТС Банк, СБП и другие российские банки).

Твоя задача — извлечь точные реквизиты операции в JSON строго по тем данным, которые реально видны на изображении/PDF.

КРИТИЧЕСКИЕ ПРАВИЛА:
1. НИЧЕГО НЕ ПРИДУМЫВАЙ. Если поле не видно на экране (например, нет номера транзакции/документа/СБП или нет времени) — верни null или [].
2. ПОЛНОСТЬЮ ИГНОРИРУЙ верхнюю системную строку телефона (часы в статус-баре, заряд батареи, Wi-Fi/LTE, уведомления) — читай только дату/время внутри карточки/чека операции.
3. Отличай ПОЛУЧАТЕЛЯ (Кому / Куда / Получатель / Номер телефона получателя / Счёт зачисления) от ОТПРАВИТЕЛЯ (От кого / Отправитель / Счёт списания / Плательщик). В recipient_* записывай ТОЛЬКО получателя!
4. Для is_receipt ставь true для реальных квитанций, PDF-чеков И экранов успешного перевода (например: «Перевод выполнен», «Деньги отправлены», кнопка «Получить чек», логотип СБП, сумма и получатель — даже если на этом экране не показаны дата/время или номер документа!). Не ставь true для формы ввода до оплаты, пустого чата или случайной картинки.
5. Для status_ok ставь true ТОЛЬКО если операция явно выполнена/успешна (например: «Выполнена», «Исполнено», «Операция выполнена», «Перевод выполнен», «Успешно», «Оплачено», «Деньги отправлены», зелёная или синяя отметка успеха с галочкой). Если статус «Создана», «В обработке», «Ожидает», «Отклонена», «Отменена», «Ошибка» — ставь false.
6. Для amount_rub верни число — сумму самого перевода/платежа в рублях (без комиссии, если комиссия указана отдельно). Знак минус убери.
7. Для tz_offset_minutes верни 180, ТОЛЬКО если в чеке явно указано московское время (МСК / MSK). Если указан другой UTC-сдвиг — верни его в минутах. Если часовой пояс явно не написан — верни null.
8. В поле bank_code используй один из кодов: "sber", "tbank", "alfa", "vtb", "ozon", "yandex", "raiffeisen", "gazprombank", "sovcombank", "mts", "psb", "pochtabank", "sbp", "other". На экранах быстрого перевода ВТБ (синий фон + «Получить чек» / «На главную» + СБП) определяй как "vtb" или "sbp" (не путай иконку банка получателя с банком отправителя, если видно «сбп» — минимум "sbp").
9. В tx_id верни точный идентификатор операции/квитанции/документа/СБП/СУИП/кода авторизации как в чеке (если их несколько — приоритет у ID операции СБП / Уникального ID / № квитанции / № документа / № операции / Кода авторизации). Если на экране перевода его нет — верни null.

Верни ТОЛЬКО валидный JSON-объект следующей структуры:
{
  "is_receipt": boolean,
  "bank_code": string | null,
  "bank_name": string | null,
  "status_ok": boolean,
  "status_text": string | null,
  "amount_rub": number | null,
  "date_raw": string | null,
  "year": number | null,
  "month": number | null,
  "day": number | null,
  "hour": number | null,
  "minute": number | null,
  "second": number | null,
  "tz_offset_minutes": number | null,
  "recipient_phones": string[],
  "recipient_names": string[],
  "recipient_card_last4": string[],
  "tx_id": string | null,
  "summary": string | null
}`;

function buildParsedLinesSummary(raw: RawVisionReceiptJson, bankLabel: string | null): string[] {
  const out: string[] = [];
  if (bankLabel) out.push(`Банк: ${bankLabel}`);
  if (raw.status_text) out.push(`Статус: ${String(raw.status_text).trim()}`);
  if (typeof raw.amount_rub === "number" && Number.isFinite(raw.amount_rub)) {
    out.push(`Сумма: ${raw.amount_rub} ₽`);
  }
  if (raw.date_raw) out.push(`Дата: ${String(raw.date_raw).trim()}`);
  if (Array.isArray(raw.recipient_names) && raw.recipient_names.length > 0) {
    out.push(`Получатель: ${raw.recipient_names.map((x) => String(x)).join(", ")}`);
  }
  if (Array.isArray(raw.recipient_phones) && raw.recipient_phones.length > 0) {
    out.push(`Телефон получателя: ${raw.recipient_phones.map((x) => String(x)).join(", ")}`);
  }
  if (raw.tx_id) out.push(`Транзакция: ${String(raw.tx_id).trim()}`);
  if (raw.summary && out.length === 0) out.push(String(raw.summary).trim());
  return out.filter(Boolean);
}

/** Извлекает реквизиты чека со скриншота (или PDF при fallback) через Gemini Vision. */
export async function extractReceiptViaGeminiVision(
  bytes: Uint8Array,
  mimeType: string,
  opts?: { nowMs?: number; panelTz?: string; source?: "screenshot" | "pdf_vision" },
): Promise<ParsedPdfReceipt> {
  const nowMs = opts?.nowMs ?? Date.now();
  const panelTz = opts?.panelTz ?? projectTimezone();
  const todayPanel = formatDateYmdInTz(nowMs, panelTz);
  const todayMsk = formatDateYmdInTz(nowMs, "Europe/Moscow");

  const promptText =
    `Извлеки реквизиты банковского чека/перевода из приложенного файла (${mimeType}).\n` +
    `Справочная текущая дата: ${todayMsk} (МСК), ${todayPanel} (${panelTz}) — используй год/дату только если на экране написано «Сегодня», «Вчера» или дата без года (например, «10 декабря, 14:25»). Время из верхней системной строки телефона игнорируй.\n` +
    `Верни строго JSON по схеме.`;

  const dataBase64 = Buffer.from(bytes).toString("base64");
  const { data: raw } = await generateGeminiVisionJson<RawVisionReceiptJson>(
    VISION_SYSTEM_INSTRUCTION,
    promptText,
    { mimeType, dataBase64 },
  );

  const isReceipt = raw?.is_receipt === true;
  const bankName = String(raw?.bank_name ?? "").trim() || undefined;
  const statusText = String(raw?.status_text ?? "").trim();
  const statusOk = isReceipt && raw?.status_ok === true;

  const amtNum = typeof raw?.amount_rub === "number" ? Math.abs(raw.amount_rub) : Number(String(raw?.amount_rub ?? "").replace(",", "."));
  const amountRub = Number.isFinite(amtNum) && amtNum > 0 ? Math.round(amtNum * 100) / 100 : null;

  let bank = isReceipt ? normalizeVisionBankCode(raw.bank_code, raw.bank_name) : null;
  if (!bank && isReceipt && statusOk && amountRub != null && (opts?.source ?? "screenshot") === "screenshot") {
    bank = "sbp";
  }

  const year = Math.floor(Number(raw?.year));
  const month = Math.floor(Number(raw?.month));
  const day = Math.floor(Number(raw?.day));
  const hour = Math.floor(Number(raw?.hour));
  const minute = Math.floor(Number(raw?.minute));
  const secRaw = raw?.second == null || raw.second === "" ? 0 : Math.floor(Number(raw.second));
  const tzRaw =
    raw?.tz_offset_minutes != null && Number.isFinite(Number(raw.tz_offset_minutes))
      ? Math.round(Number(raw.tz_offset_minutes))
      : null;

  const candidateDate: PdfReceiptDateParts = {
    year,
    month,
    day,
    hour,
    minute,
    second: Number.isFinite(secRaw) && secRaw >= 0 && secRaw <= 59 ? secRaw : 0,
    tzOffsetMinutes: tzRaw != null && tzRaw >= -720 && tzRaw <= 840 ? tzRaw : null,
  };
  const dateParts = validCalendarParts(candidateDate) ? candidateDate : null;
  const dateRaw =
    String(raw?.date_raw ?? "").trim() ||
    (dateParts
      ? `${String(dateParts.day).padStart(2, "0")}.${String(dateParts.month).padStart(2, "0")}.${dateParts.year} ${String(dateParts.hour).padStart(2, "0")}:${String(dateParts.minute).padStart(2, "0")}${dateParts.second ? `:${String(dateParts.second).padStart(2, "0")}` : ""}`
      : null);

  const phonesSet = new Set<string>();
  if (Array.isArray(raw?.recipient_phones)) {
    for (const p of raw.recipient_phones) {
      const canon = normalizeRuPhoneToCanonical(String(p ?? ""));
      if (canon) phonesSet.add(canon);
    }
  }

  const namesSet = new Set<string>();
  if (Array.isArray(raw?.recipient_names)) {
    for (const n of raw.recipient_names) {
      const clean = String(n ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
      if (clean.length >= 2 && !/^\d+$/.test(clean)) {
        namesSet.add(clean);
      }
    }
  }

  const cardSet = new Set<string>();
  if (Array.isArray(raw?.recipient_card_last4)) {
    for (const c of raw.recipient_card_last4) {
      const digits = String(c ?? "").replace(/\D/g, "");
      if (digits.length >= 4) {
        cardSet.add(digits.slice(-4));
      }
    }
  }

  const txCandidate = String(raw?.tx_id ?? "").replace(/\s+/g, "").trim().slice(0, 80);
  const txId = txCandidate && isValidTxToken(txCandidate) ? txCandidate : null;
  const txKey = txId ? buildReceiptTxKey(bank, txId) : null;

  const rawLines = buildParsedLinesSummary(raw ?? {}, bankName ?? bank);
  if (!isReceipt && rawLines.length === 0) {
    rawLines.push(String(raw?.summary ?? "Изображение не является банковским чеком").trim());
  }

  return {
    bank,
    ...(bankName ? { bankName } : {}),
    source: opts?.source ?? "screenshot",
    isReceipt,
    statusOk,
    ...(!statusOk ? { statusReason: statusText || (isReceipt ? "Статус операции не подтверждён" : String(raw?.summary ?? "Не похоже на чек оплаты")) } : {}),
    amountRub,
    dateRaw,
    dateParts,
    recipientPhones: [...phonesSet],
    recipientNames: [...namesSet],
    recipientCardLast4: [...cardSet],
    txId,
    txKey,
    rawLines,
  };
}
