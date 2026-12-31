import QRCode from "qrcode";
import { findAwaitingProofSessionByChat, getSubscriptionShop, type PaymentSessionRow } from "../db.js";
import { getPaymentSessionPricing } from "../adminPaymentReceipt.js";
import { formatPaymentPhone, resolveClientPaymentMethods, resolveClientPaymentUrl, type ClientPaymentMethod } from "../paymentUrl.js";
import { logPaymentBotMessage } from "../paymentSessionLogService.js";
import { resolvePublicBaseUrl } from "../publicUrl.js";
import { sendTelegramHtml, sendTelegramPhotoBinary } from "./api.js";
import { escHtml } from "./format.js";
import { isGeminiVisionConfigured } from "./geminiAi.js";
import { backHomeRow } from "./keyboards.js";
import {
  inlineBtn,
  inlineBtnPlain,
  inlineCopyBtn,
  inlineUrlBtn,
  type StyledInlineButton,
  type StyledUrlButton,
} from "./inlineButtonStyles.js";

export const PAYMENT_QR_CALLBACK = "payqr";

/** Кнопка «Оплатить Stars» — нативный инвойс Telegram (XTR). */
export const PAYMENT_STARS_CALLBACK = "paystars";

function starsEnabled(): boolean {
  return !!getSubscriptionShop().stars?.enabled;
}

type PaymentKeyboard = { inline_keyboard: Array<Array<StyledInlineButton | StyledUrlButton>> };

export function paymentQrCallbackData(methodId: string): string {
  return methodId === "qr" ? PAYMENT_QR_CALLBACK : `${PAYMENT_QR_CALLBACK}:${methodId}`;
}

/** `payqr` → встроенный QR, `payqr:<id>` → свой QR-способ; иначе `null`. */
export function parsePaymentQrCallback(data: string): string | null {
  if (data === PAYMENT_QR_CALLBACK) return "qr";
  const prefix = `${PAYMENT_QR_CALLBACK}:`;
  if (!data.startsWith(prefix)) return null;
  const id = data.slice(prefix.length).trim();
  return id || null;
}

export const PAYMENT_PHONE_CALLBACK = "payphone";

/** `payphone:<id>` → id способа «по номеру телефона»; иначе `null`. */
export function parsePaymentPhoneCallback(data: string): string | null {
  const prefix = `${PAYMENT_PHONE_CALLBACK}:`;
  if (!data.startsWith(prefix)) return null;
  const id = data.slice(prefix.length).trim();
  return id || null;
}

function methodButton(m: ClientPaymentMethod): StyledInlineButton | StyledUrlButton {
  if (m.brand === "tbank") return inlineUrlBtn("🟡 T-Банк", m.url, "primary");
  if (m.brand === "sber") return inlineUrlBtn("🟢 Сбер", m.url, "success");
  if (m.kind === "qr") return inlineBtnPlain(`📷 ${m.label}`, paymentQrCallbackData(m.id));
  if (m.kind === "phone") return inlineBtnPlain(`📱 ${m.label}`, `${PAYMENT_PHONE_CALLBACK}:${m.id}`);
  return inlineUrlBtn(`🔗 ${m.label}`, m.url);
}

function pairs<T>(items: T[]): T[][] {
  const rows: T[][] = [];
  for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2));
  return rows;
}

function paymentMethodsKeyboard(methods: ClientPaymentMethod[]): PaymentKeyboard {
  const links = methods.filter((m) => m.kind === "link").map(methodButton);
  const qrs = methods.filter((m) => m.kind === "qr").map(methodButton);
  const phones = methods.filter((m) => m.kind === "phone").map(methodButton);
  const rows = [...pairs(links), ...pairs(qrs), ...pairs(phones)];
  if (starsEnabled()) {
    rows.push([inlineBtnPlain("⭐ Оплатить Telegram Stars", PAYMENT_STARS_CALLBACK)]);
  }
  rows.push([inlineBtn("« В меню", "home", "menuHome")]);
  return { inline_keyboard: rows };
}

/**
 * Сообщение с инструкцией по оплате. Без новых способов — старый блок «Ссылка для оплаты»,
 * с ними — кнопки T-Банк / Сбер / QR-code под сообщением.
 */
export function buildPaymentMessage(
  before: string,
  after: string,
): { html: string; reply_markup: PaymentKeyboard | ReturnType<typeof backHomeRow> } {
  const methods = resolveClientPaymentMethods();
  if (!methods) {
    const linkEsc = escHtml(resolveClientPaymentUrl());
    const rows = backHomeRow().inline_keyboard;
    if (starsEnabled()) {
      rows.splice(rows.length - 1, 0, [inlineBtnPlain("⭐ Оплатить Telegram Stars", PAYMENT_STARS_CALLBACK)]);
    }
    return {
      html: `${before}<b>Ссылка для оплаты:</b>\n<a href="${linkEsc}">${linkEsc}</a>\n\n${after}`,
      reply_markup: { inline_keyboard: rows },
    };
  }
  return {
    html: `${before}<b>💳 Выберите способ оплаты</b> — кнопки ниже 👇\n\n${after}`,
    reply_markup: paymentMethodsKeyboard(methods),
  };
}

export async function renderPaymentQrPng(url: string): Promise<Buffer> {
  return QRCode.toBuffer(url, {
    type: "png",
    width: 720,
    margin: 2,
    errorCorrectionLevel: "M",
    color: { dark: "#0b1220", light: "#ffffff" },
  });
}

export function isScreenshotsAutoCheckActive(shop = getSubscriptionShop()): boolean {
  return (
    Boolean(shop.pdf_auto_check?.enabled) &&
    shop.pdf_auto_check?.screenshots_enabled !== false &&
    isGeminiVisionConfigured()
  );
}

/** Текст подсказки клиенту о том, какой чек прислать после перевода. */
export function buildProofPromptHint(opts?: { verb?: string; short?: boolean }): string {
  const shop = getSubscriptionShop();
  const pdfOn = Boolean(shop.pdf_auto_check?.enabled);
  const imgOn = isScreenshotsAutoCheckActive(shop);
  const verb = opts?.verb ?? "подключит";
  if (opts?.short) {
    if (pdfOn && imgOn) {
      return `<b>скриншот/фото перевода или PDF-чек</b> (проверяется автоматически)`;
    }
    if (pdfOn) {
      return `<b>PDF-чек из банка</b> (автопроверка) или <b>скриншот/фото чека</b>`;
    }
    return `<b>скриншот или фото чека</b>`;
  }
  if (pdfOn && imgOn) {
    return `После оплаты пришлите в этот чат <b>скриншот перевода или PDF-чек из банка</b> — бот проверит чек и ${verb} всё автоматически.`;
  }
  if (pdfOn) {
    return `После оплаты пришлите в этот чат <b>PDF-чек из банка</b> (${verb}ся сразу автоматически) или <b>скриншот/фото подтверждения перевода</b>.`;
  }
  return `После оплаты пришлите в этот чат <b>скриншот или фото подтверждения перевода</b> — мы проверим и ${verb} доступ.`;
}

/** Отправляет чистый QR-код оплаты со ссылкой в подписи. */
export async function sendPaymentQr(chatId: number, methodId = "qr"): Promise<void> {
  const qr = resolveClientPaymentMethods()?.find((m) => m.id === methodId && m.kind === "qr");
  if (!qr) {
    await sendTelegramHtml(chatId, "QR-код для оплаты сейчас недоступен. Выберите другой способ оплаты.", backHomeRow());
    return;
  }
  const png = await renderPaymentQrPng(qr.url);
  const linkEsc = escHtml(qr.url);
  const title = qr.brand === "qr" ? "Оплата по QR-коду" : `Оплата: ${escHtml(qr.label)}`;
  const proofAction = buildProofPromptHint({ short: true });
  const caption =
    `<b>📷 ${title}</b>\n\n` +
    `Отсканируйте код камерой или в приложении банка. Если бот открыт на этом же телефоне — нажмите «Открыть ссылку».\n\n` +
    `<b>Ссылка:</b>\n<a href="${linkEsc}">${linkEsc}</a>\n\n` +
    `После оплаты пришлите в этот чат ${proofAction}.`;
  await sendTelegramPhotoBinary(chatId, png, {
    caption,
    mimeType: "image/png",
    filename: "payment-qr.png",
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: [[inlineUrlBtn("Открыть ссылку", qr.url, "primary")]] },
  });
  logPaymentBotMessage(chatId, caption);
}

function buildSessionPaymentComment(sess: PaymentSessionRow): string {
  switch (sess.kind) {
    case "device_slot":
      return "device_slot";
    case "combo":
      return "combo";
    case "topup":
      return String(sess.plan_id);
    case "test":
      return "тест";
    case "white_lists":
      return "";
    default: {
      const months = Number(sess.duration_months) || 1;
      if (months > 1) return `тариф ${sess.plan_id}, на ${months} мес.`;
      return String(sess.plan_id);
    }
  }
}

/** Отправляет номер телефона для перевода с кнопками копирования номера, суммы и комментария. */
export async function sendPaymentPhone(chatId: number, methodId: string): Promise<void> {
  const m = resolveClientPaymentMethods()?.find((x) => x.id === methodId && x.kind === "phone");
  if (!m?.phone) {
    await sendTelegramHtml(chatId, "Оплата по номеру телефона сейчас недоступна. Выберите другой способ оплаты.", backHomeRow());
    return;
  }
  const pretty = formatPaymentPhone(m.phone);
  const proofAction = buildProofPromptHint({ short: true });
  const sess = findAwaitingProofSessionByChat(chatId);
  const amountRub = sess ? Math.max(0, Math.round(getPaymentSessionPricing(sess).finalRub)) : 0;
  const comment = sess ? buildSessionPaymentComment(sess) : "";

  const extraLines: string[] = [];
  if (amountRub > 0) extraLines.push(`Сумма к переводу: <code>${amountRub}</code> ₽`);
  if (comment) extraLines.push(`Комментарий к переводу: <code>${escHtml(comment)}</code>`);

  const html =
    `<b>📱 ${escHtml(m.label)}</b>\n\n` +
    `Переведите сумму по номеру телефона:\n<code>${escHtml(pretty)}</code>\n` +
    (extraLines.length ? `${extraLines.join("\n")}\n` : "") +
    (m.note ? `${escHtml(m.note)}\n` : "") +
    (comment
      ? `\nНажмите на кнопку ниже, чтобы скопировать реквизиты.\n\n`
      : `\nНажмите на номер, чтобы скопировать. Комментарий к переводу — как в сообщении выше.\n\n`) +
    `После оплаты пришлите в этот чат ${proofAction}.`;

  const rows: Array<Array<StyledInlineButton | StyledUrlButton | ReturnType<typeof inlineCopyBtn>>> = [
    [inlineCopyBtn("📋 Скопировать номер", m.phone)],
  ];
  const quickCopyRow: Array<StyledInlineButton | StyledUrlButton | ReturnType<typeof inlineCopyBtn>> = [];
  if (amountRub > 0) {
    quickCopyRow.push(inlineCopyBtn(`💰 Сумма: ${amountRub} ₽`, String(amountRub)));
  }
  if (comment) {
    quickCopyRow.push(inlineCopyBtn("💬 Комментарий", comment));
  }
  if (quickCopyRow.length > 0) rows.push(quickCopyRow);

  const baseUrl = resolvePublicBaseUrl();
  // Telegram Bot API отклоняет inline URL-кнопки на http://localhost (fallback resolvePublicBaseUrl).
  if (m.bank_apps_enabled && /^https:\/\//i.test(baseUrl)) {
    const qs = new URLSearchParams({ bank: "bank100000000004", phone: m.phone });
    if (amountRub > 0) qs.set("amount", String(amountRub));
    rows.push([inlineUrlBtn("🏦 Открыть банк", `${baseUrl}/api/mysub/sbp-open?${qs.toString()}`, "primary")]);
  }

  await sendTelegramHtml(chatId, html, { inline_keyboard: rows });
  logPaymentBotMessage(chatId, html);
}
