import { getPaymentSessionPricing } from "./adminPaymentReceipt.js";
import {
  findPdfReceiptUsage,
  getSubscriptionShop,
  isValidPaymentPhone,
  normalizePaymentPhone,
  type PaymentSessionRow,
  type PdfReceiptUsageRow,
  type SubscriptionShopConfig,
} from "./db.js";
import {
  buildReceiptTxKey,
  normalizeRuPhoneToCanonical,
  parseBankPdfReceipt,
  sha256Hex,
  type ParsedPdfReceipt,
  type PdfReceiptBank,
  type PdfReceiptDateParts,
} from "./pdfReceiptParser.js";
import { projectTimezone } from "./projectTime.js";
import { detectMediaKindAndMime, extractReceiptViaGeminiVision } from "./receiptVisionExtractor.js";
import { isGeminiVisionConfigured } from "./telegram/geminiAi.js";

export type PdfVerifyFailureCode =
  | "disabled"
  | "screenshots_disabled"
  | "vision_not_configured"
  | "unsupported_format"
  | "not_a_receipt"
  | "no_text"
  | "unsupported_bank"
  | "bad_status"
  | "missing_tx_id"
  | "amount_mismatch"
  | "missing_date"
  | "date_future"
  | "date_expired"
  | "not_configured_recipient"
  | "recipient_mismatch"
  | "duplicate_tx"
  | "zero_amount";

export type PdfVerifyResult =
  | {
      ok: true;
      bank: PdfReceiptBank;
      bankLabel: string;
      source: "pdf" | "screenshot";
      amountRub: number;
      txId: string;
      txKey: string;
      fileSha256: string;
      receiptAtIso: string;
      matchedRecipient: string;
      needsAdminReview: boolean;
      reviewReasons: string[];
      parsed: ParsedPdfReceipt;
    }
  | {
      ok: false;
      reasonCode: PdfVerifyFailureCode;
      reasonText: string;
      parsed?: ParsedPdfReceipt;
      duplicateExisting?: PdfReceiptUsageRow;
    };

const FUTURE_GRACE_MS = 10 * 60_000;

const BANK_LABELS_RU: Record<string, string> = {
  sber: "Сбер",
  tbank: "Т-Банк",
  alfa: "Альфа-Банк",
  vtb: "ВТБ",
  ozon: "Озон Банк",
  yandex: "Яндекс Пэй",
  raiffeisen: "Райффайзенбанк",
  gazprombank: "Газпромбанк",
  sovcombank: "Совкомбанк",
  mts: "МТС Банк",
  psb: "ПСБ",
  pochtabank: "Почта Банк",
  sbp: "СБП",
};

export function bankLabelRu(bank: PdfReceiptBank | null | undefined, customName?: string | null): string {
  const key = String(bank ?? "").trim().toLowerCase();
  if (key && BANK_LABELS_RU[key]) return BANK_LABELS_RU[key]!;
  const custom = String(customName ?? "").trim();
  if (custom) return custom;
  if (key === "other") return "Банк";
  return "Неизвестный банк";
}

/** Собирает все ожидаемые получатели: явный список из pdf_auto_check + активные телефоны из payment_methods. */
export function resolveExpectedPdfRecipients(shop: SubscriptionShopConfig = getSubscriptionShop()): {
  explicit: string[];
  fromPaymentMethods: string[];
  all: string[];
} {
  const explicit = (shop.pdf_auto_check?.recipients ?? []).map((x) => x.trim()).filter(Boolean);
  const fromPaymentMethods: string[] = [];
  const seen = new Set(explicit.map((x) => x.toLowerCase()));
  for (const m of shop.payment_methods?.custom ?? []) {
    if (m.kind !== "phone" || m.enabled === false) continue;
    if (!isValidPaymentPhone(m.phone)) continue;
    const canon = normalizePaymentPhone(m.phone);
    if (!canon || seen.has(canon.toLowerCase())) continue;
    seen.add(canon.toLowerCase());
    fromPaymentMethods.push(canon);
  }
  return {
    explicit,
    fromPaymentMethods,
    all: [...explicit, ...fromPaymentMethods],
  };
}

function tokenizeName(raw: string): string[] {
  return String(raw ?? "")
    .toLowerCase()
    .replace(/ё/g, "е")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

function tokensCompatible(a: string, b: string): { ok: boolean; fullMatch: boolean } {
  if (a === b) return { ok: true, fullMatch: a.length >= 2 };
  if (a.length === 1 && b.length > 1 && b.startsWith(a)) return { ok: true, fullMatch: false };
  if (b.length === 1 && a.length > 1 && a.startsWith(b)) return { ok: true, fullMatch: false };
  return { ok: false, fullMatch: false };
}

export function matchRussianRecipientName(configuredName: string, extractedName: string): boolean {
  const cfg = tokenizeName(configuredName);
  const ext = tokenizeName(extractedName);
  if (cfg.length < 2 || ext.length < 2) return false;

  const shorter = cfg.length <= ext.length ? cfg : ext;
  const longer = cfg.length <= ext.length ? ext : cfg;
  const used = new Set<number>();

  // Сначала жадно сопоставляем полные совпадения слов, чтобы инициалы не «съели» нужное слово
  let matchedCount = 0;
  let fullWordMatched = false;
  const unmatchedShorter: number[] = [];

  for (let i = 0; i < shorter.length; i++) {
    const sTok = shorter[i]!;
    const exactIdx = longer.findIndex((lTok, j) => !used.has(j) && lTok === sTok);
    if (exactIdx !== -1) {
      used.add(exactIdx);
      matchedCount++;
      if (sTok.length >= 2) fullWordMatched = true;
    } else {
      unmatchedShorter.push(i);
    }
  }

  for (const i of unmatchedShorter) {
    const sTok = shorter[i]!;
    const idx = longer.findIndex((lTok, j) => !used.has(j) && tokensCompatible(sTok, lTok).ok);
    if (idx === -1) return false;
    used.add(idx);
    matchedCount++;
  }

  return matchedCount === shorter.length && fullWordMatched;
}

export function matchParsedRecipient(
  parsed: ParsedPdfReceipt,
  expectedRecipients: string[],
): { matched: boolean; matchedBy?: string } {
  for (const entry of expectedRecipients) {
    const raw = entry.trim();
    if (!raw) continue;

    // 1. Телефон
    const canonPhone = normalizeRuPhoneToCanonical(raw);
    if (canonPhone) {
      if (parsed.recipientPhones.includes(canonPhone)) {
        return { matched: true, matchedBy: canonPhone };
      }
      continue;
    }

    // 2. Маска карты (*1234 / •••• 1234 / просто 4 цифры после звёздочки)
    const cardMatch = /^[*•·xх]+\s*(\d{4})$/i.exec(raw);
    if (cardMatch?.[1]) {
      if (parsed.recipientCardLast4.includes(cardMatch[1])) {
        return { matched: true, matchedBy: `*${cardMatch[1]}` };
      }
      continue;
    }

    // 3. Имя / ФИО получателя
    for (const extName of parsed.recipientNames) {
      if (matchRussianRecipientName(raw, extName)) {
        return { matched: true, matchedBy: raw };
      }
    }
  }
  return { matched: false };
}

function localPartsToUtcMsInTz(p: PdfReceiptDateParts, timeZone: string): number {
  const naiveUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  try {
    const fmt = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    const readOffset = (utcGuess: number): number => {
      const parts = fmt.formatToParts(new Date(utcGuess));
      const num = (t: string) => Number(parts.find((x) => x.type === t)?.value ?? 0);
      const localAsUtc = Date.UTC(
        num("year"),
        num("month") - 1,
        num("day"),
        num("hour") % 24,
        num("minute"),
        num("second"),
      );
      return localAsUtc - utcGuess;
    };
    const off1 = readOffset(naiveUtc);
    const guess1 = naiveUtc - off1;
    const off2 = readOffset(guess1);
    return naiveUtc - off2;
  } catch {
    return naiveUtc;
  }
}

export function resolveReceiptTimestampCandidates(
  parts: PdfReceiptDateParts,
  panelTz = projectTimezone(),
): number[] {
  if (parts.tzOffsetMinutes != null) {
    const utc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
    return [utc - parts.tzOffsetMinutes * 60_000];
  }
  const primary = localPartsToUtcMsInTz(parts, panelTz);
  if (panelTz === "Europe/Moscow") return [primary];
  const msk = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - 180 * 60_000;
  return primary === msk ? [primary] : [primary, msk];
}

export function evaluateReceiptCore(params: {
  parsed: ParsedPdfReceipt;
  fileSha256: string;
  expectedAmountRub?: number | null;
  requireExpectedAmount: boolean;
  shop?: SubscriptionShopConfig;
  nowMs?: number;
  panelTz?: string;
}): PdfVerifyResult {
  const shop = params.shop ?? getSubscriptionShop();
  const cfg = shop.pdf_auto_check;
  if (!cfg?.enabled) {
    return { ok: false, reasonCode: "disabled", reasonText: "Автопроверка чеков выключена" };
  }

  const parsed = params.parsed;
  if (parsed.rawLines.length === 0) {
    return {
      ok: false,
      reasonCode: "no_text",
      reasonText: "В PDF нет читаемого текстового слоя (возможно, скан или картинка)",
      parsed,
    };
  }

  if (parsed.isReceipt === false) {
    return {
      ok: false,
      reasonCode: "not_a_receipt",
      reasonText: parsed.statusReason || "Изображение или файл не похож на банковский чек оплаты",
      parsed,
    };
  }

  const isScreenshot = parsed.source === "screenshot";
  if (!parsed.bank) {
    return {
      ok: false,
      reasonCode: "unsupported_bank",
      reasonText: "Не удалось определить банк в чеке",
      parsed,
    };
  }

  if (!parsed.statusOk) {
    return {
      ok: false,
      reasonCode: "bad_status",
      reasonText: `Статус операции в чеке не подтверждён (${parsed.statusReason ?? "отклонена/в обработке"})`,
      parsed,
    };
  }

  const reviewReasons: string[] = [];
  let effectiveTxId = parsed.txId;
  let effectiveTxKey = parsed.txKey;

  if (!effectiveTxId || !effectiveTxKey) {
    if (!isScreenshot) {
      return {
        ok: false,
        reasonCode: "missing_tx_id",
        reasonText: "Не найден номер транзакции или документа в чеке",
        parsed,
      };
    }
    reviewReasons.push("нет № транзакции на скрине");
    effectiveTxId = `NO-ID-${params.fileSha256.slice(0, 10).toUpperCase()}`;
    effectiveTxKey = `sha:${params.fileSha256}`;
  }

  if (params.requireExpectedAmount) {
    const expectedRub = Number(params.expectedAmountRub ?? 0);
    if (!Number.isFinite(expectedRub) || expectedRub <= 0) {
      return {
        ok: false,
        reasonCode: "zero_amount",
        reasonText: "Сумма заявки равна 0 ₽ — автоподтверждение не применяется",
        parsed,
      };
    }
    if (parsed.amountRub == null || Math.abs(parsed.amountRub - expectedRub) >= 0.01) {
      const got = parsed.amountRub != null ? `${parsed.amountRub} ₽` : "не распознана";
      return {
        ok: false,
        reasonCode: "amount_mismatch",
        reasonText: `Сумма в чеке (${got}) не совпадает с суммой к оплате (${expectedRub} ₽)`,
        parsed,
      };
    }
  } else if (parsed.amountRub == null) {
    return {
      ok: false,
      reasonCode: "amount_mismatch",
      reasonText: "Не удалось распознать сумму в чеке",
      parsed,
    };
  }

  const nowMs = params.nowMs ?? Date.now();
  const maxAgeMs = Math.max(5, Math.min(1440, Number(cfg.max_age_minutes) || 120)) * 60_000;
  const tz = params.panelTz ?? projectTimezone();
  let validTs: number | undefined;

  if (!parsed.dateParts) {
    if (!isScreenshot) {
      return {
        ok: false,
        reasonCode: "missing_date",
        reasonText: "Не удалось распознать дату и время операции в чеке",
        parsed,
      };
    }
    reviewReasons.push("нет даты/времени операции на скрине");
    validTs = nowMs;
  } else {
    const candidates = resolveReceiptTimestampCandidates(parsed.dateParts, tz);
    validTs = candidates.find((ts) => ts <= nowMs + FUTURE_GRACE_MS && nowMs - ts <= maxAgeMs);
    if (validTs == null) {
      const allFuture = candidates.every((ts) => ts > nowMs + FUTURE_GRACE_MS);
      return {
        ok: false,
        reasonCode: allFuture ? "date_future" : "date_expired",
        reasonText: allFuture
          ? `Дата операции (${parsed.dateRaw ?? "—"}) ещё не наступила`
          : `Чек слишком старый (${parsed.dateRaw ?? "—"}, допустимо до ${cfg.max_age_minutes} мин.)`,
        parsed,
      };
    }
  }

  const recipients = resolveExpectedPdfRecipients(shop);
  if (recipients.all.length === 0) {
    return {
      ok: false,
      reasonCode: "not_configured_recipient",
      reasonText: "Не заданы получатели для автопроверки чеков в настройках магазина",
      parsed,
    };
  }

  const recMatch = matchParsedRecipient(parsed, recipients.all);
  if (!recMatch.matched) {
    const gotRec =
      [...parsed.recipientPhones, ...parsed.recipientNames, ...parsed.recipientCardLast4.map((c) => `*${c}`)].join(
        ", ",
      ) || "не распознан";
    return {
      ok: false,
      reasonCode: "recipient_mismatch",
      reasonText: `Получатель в чеке (${gotRec}) не совпадает с настроенными реквизитами`,
      parsed,
    };
  }

  const existing = findPdfReceiptUsage({ txKey: effectiveTxKey, fileSha256: params.fileSha256 });
  if (existing) {
    return {
      ok: false,
      reasonCode: "duplicate_tx",
      reasonText: parsed.txId
        ? `Повторный чек: транзакция № ${parsed.txId} уже была использована (сессия ${existing.session_id})`
        : `Повторный скриншот: этот файл уже использовался (сессия ${existing.session_id})`,
      parsed,
      duplicateExisting: existing,
    };
  }

  return {
    ok: true,
    bank: parsed.bank,
    bankLabel: bankLabelRu(parsed.bank, parsed.bankName),
    source: isScreenshot ? "screenshot" : "pdf",
    amountRub: parsed.amountRub,
    txId: effectiveTxId,
    txKey: effectiveTxKey,
    fileSha256: params.fileSha256,
    receiptAtIso: new Date(validTs).toISOString(),
    matchedRecipient: recMatch.matchedBy ?? "",
    needsAdminReview: reviewReasons.length > 0,
    reviewReasons,
    parsed,
  };
}

export function evaluateParsedPdfReceipt(params: {
  parsed: ParsedPdfReceipt;
  fileSha256: string;
  sess: PaymentSessionRow;
  shop?: SubscriptionShopConfig;
  nowMs?: number;
  panelTz?: string;
}): PdfVerifyResult {
  const expectedRub = getPaymentSessionPricing(params.sess).finalRub;
  return evaluateReceiptCore({
    parsed: params.parsed,
    fileSha256: params.fileSha256,
    expectedAmountRub: expectedRub,
    requireExpectedAmount: true,
    shop: params.shop,
    nowMs: params.nowMs,
    panelTz: params.panelTz,
  });
}

function mergePdfAndVisionParsed(pdfParsed: ParsedPdfReceipt, visionParsed: ParsedPdfReceipt): ParsedPdfReceipt {
  if (pdfParsed.rawLines.length === 0) {
    return visionParsed;
  }
  const bank = pdfParsed.bank ?? visionParsed.bank;
  const txId = pdfParsed.txId ?? visionParsed.txId;
  const txKey = txId ? buildReceiptTxKey(bank, txId) : null;
  const phones = Array.from(new Set([...pdfParsed.recipientPhones, ...visionParsed.recipientPhones]));
  const names = Array.from(new Set([...pdfParsed.recipientNames, ...visionParsed.recipientNames]));
  const cards = Array.from(new Set([...pdfParsed.recipientCardLast4, ...visionParsed.recipientCardLast4]));
  return {
    bank,
    ...(pdfParsed.bankName || visionParsed.bankName ? { bankName: pdfParsed.bankName ?? visionParsed.bankName } : {}),
    source: "pdf_vision",
    isReceipt: visionParsed.isReceipt !== false || pdfParsed.bank != null,
    statusOk: pdfParsed.statusOk && (visionParsed.isReceipt === false ? pdfParsed.bank != null : visionParsed.statusOk),
    ...(pdfParsed.statusReason || visionParsed.statusReason
      ? { statusReason: pdfParsed.statusReason ?? visionParsed.statusReason }
      : {}),
    amountRub: pdfParsed.amountRub ?? visionParsed.amountRub,
    dateRaw: pdfParsed.dateRaw ?? visionParsed.dateRaw,
    dateParts: pdfParsed.dateParts ?? visionParsed.dateParts,
    recipientPhones: phones,
    recipientNames: names,
    recipientCardLast4: cards,
    txId,
    txKey,
    rawLines: pdfParsed.rawLines.length > 0 ? pdfParsed.rawLines : visionParsed.rawLines,
  };
}

export async function parseReceiptBytesSmart(
  bytes: Uint8Array,
  opts?: { mimeType?: string; allowVisionFallback?: boolean; nowMs?: number; panelTz?: string },
): Promise<{
  kind: "pdf" | "image";
  mimeType: string;
  parsed: ParsedPdfReceipt;
  visionUsed: boolean;
  visionError?: string;
}> {
  const detected = detectMediaKindAndMime(bytes, opts?.mimeType);
  if (!detected) {
    throw new Error("unsupported_receipt_format");
  }

  if (detected.kind === "image") {
    const parsed = await extractReceiptViaGeminiVision(bytes, detected.mimeType, {
      nowMs: opts?.nowMs,
      panelTz: opts?.panelTz,
      source: "screenshot",
    });
    return { kind: "image", mimeType: detected.mimeType, parsed, visionUsed: true };
  }

  let parsed = await parseBankPdfReceipt(bytes);
  const needsVision =
    parsed.rawLines.length === 0 ||
    !parsed.bank ||
    parsed.amountRub == null ||
    !parsed.txId ||
    !parsed.dateParts ||
    (parsed.recipientPhones.length === 0 && parsed.recipientNames.length === 0 && parsed.recipientCardLast4.length === 0);

  if (needsVision && opts?.allowVisionFallback !== false && isGeminiVisionConfigured()) {
    try {
      const vision = await extractReceiptViaGeminiVision(bytes, "application/pdf", {
        nowMs: opts?.nowMs,
        panelTz: opts?.panelTz,
        source: "pdf_vision",
      });
      parsed = mergePdfAndVisionParsed(parsed, vision);
      return { kind: "pdf", mimeType: detected.mimeType, parsed, visionUsed: true };
    } catch (e) {
      const visionError = e instanceof Error ? e.message : String(e);
      console.warn("[pdf-auto-check] Gemini vision PDF fallback skipped:", visionError);
      return { kind: "pdf", mimeType: detected.mimeType, parsed, visionUsed: false, visionError };
    }
  }

  return { kind: "pdf", mimeType: detected.mimeType, parsed, visionUsed: false };
}

/** Проверяет PDF-чек или скриншот для указанной платёжной сессии. */
export async function verifyReceiptBytesForSession(params: {
  bytes: Uint8Array;
  mimeType?: string;
  sess: PaymentSessionRow;
  shop?: SubscriptionShopConfig;
  nowMs?: number;
  panelTz?: string;
  allowVisionFallback?: boolean;
}): Promise<PdfVerifyResult> {
  const shop = params.shop ?? getSubscriptionShop();
  const cfg = shop.pdf_auto_check;
  if (!cfg?.enabled) {
    return { ok: false, reasonCode: "disabled", reasonText: "Автопроверка чеков выключена" };
  }

  const detected = detectMediaKindAndMime(params.bytes, params.mimeType);
  if (!detected) {
    return {
      ok: false,
      reasonCode: "unsupported_format",
      reasonText: "Неподдерживаемый формат файла (ожидается PDF, PNG, JPEG или WEBP)",
    };
  }

  if (detected.kind === "image") {
    if (cfg.screenshots_enabled === false) {
      return {
        ok: false,
        reasonCode: "screenshots_disabled",
        reasonText: "Распознавание скриншотов выключено в настройках",
      };
    }
    if (!isGeminiVisionConfigured()) {
      return {
        ok: false,
        reasonCode: "vision_not_configured",
        reasonText: "Не настроен Gemini API key для распознавания скриншотов",
      };
    }
  }

  const { parsed } = await parseReceiptBytesSmart(params.bytes, {
    mimeType: detected.mimeType,
    allowVisionFallback: params.allowVisionFallback,
    nowMs: params.nowMs,
    panelTz: params.panelTz,
  });
  const fileSha256 = sha256Hex(params.bytes);
  return evaluateParsedPdfReceipt({
    parsed,
    fileSha256,
    sess: params.sess,
    shop,
    nowMs: params.nowMs,
    panelTz: params.panelTz,
  });
}

export async function verifyPdfReceiptBytesForSession(params: {
  bytes: Uint8Array;
  sess: PaymentSessionRow;
  shop?: SubscriptionShopConfig;
  nowMs?: number;
  panelTz?: string;
}): Promise<PdfVerifyResult> {
  return verifyReceiptBytesForSession(params);
}
