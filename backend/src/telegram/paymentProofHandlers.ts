import { triggerOnPaymentReject } from "../triggerMailingsService.js";
import {
  claimAwaitingSessionAndPdfTx,
  claimPaymentSessionForProcessing,
  findAwaitingProofSessionByChat,
  findPendingAdminSessionByChat,
  findUsersByTelegramChatId,
  getPaymentSession,
  getReferralReward,
  getSubscriptionShop,
  getUser,
  markPaymentSessionPendingAdmin,
  patchPaymentSessionMeta,
  releasePdfTxClaim,
  revertConfirmingSessionToAwaiting,
  revertConfirmingSessionToStatus,
} from "../db.js";
import { logCommunicationMessage, recipientFromChatId, stripHtmlPreview } from "../communicationLog.js";
import {
  adminPaymentRejectFeedback,
  finalizeAdminPaymentReceipt,
  getPaymentSessionPricing,
  isPdfProofBytes,
  sendAdminPaymentReceiptToAdmins,
  type AdminPaymentReceiptMessage,
} from "../adminPaymentReceipt.js";
import {
  answerCallbackQuery,
  deleteTelegramMessage,
  downloadTelegramFile,
  sendTelegramDocument,
  sendTelegramDocumentBinary,
  sendTelegramHtml,
  sendTelegramHtmlKeep,
  sendTelegramPhoto,
  sendTelegramPhotoBinary,
} from "./api.js";
import { escHtml } from "./format.js";
import { backHomeRow, paymentRejectedKeyboard } from "./keyboards.js";
import { isSupportAppealsEnabled } from "./supportAppealsFlow.js";
import { getTelegramPaymentNotifyChatIds } from "./env.js";
import { sendWhitelistInstructionToChat } from "../whitelistPurchaseService.js";
import {
  archiveAndDeletePaymentSession,
  logPaymentBotMessage,
  logPaymentUserMessage,
  trackPaymentSessionPendingAdmin,
} from "../paymentSessionLogService.js";
import { getPaymentSessionLog } from "../paymentSessionLogStore.js";
import { applyConfirmedPaymentSession } from "../services/paymentService.js";
import { isAdminTg } from "./handlers/keyboardsAndCards.js";
import { bankLabelRu, verifyReceiptBytesForSession, type PdfVerifyResult } from "../pdfReceiptVerify.js";
import { recordSystemLog } from "../systemLogsStore.js";
import { isGeminiVisionConfigured } from "./geminiAi.js";
import type { TgDocument } from "./handlers/menuHelpers.js";
import type { PaymentSessionRow, SubscriptionShopConfig } from "../db.js";

export async function sendWhitelistInstructionMenu(chatId: number): Promise<void> {
  await sendWhitelistInstructionToChat(chatId);
}

export type PhotoMsg = {
  message_id: number;
  chat: { id: number };
  from?: { id: number };
  photo?: { file_id: string }[];
};

export type DocumentMsg = {
  message_id: number;
  chat: { id: number };
  from?: { id: number; username?: string; first_name?: string };
  document?: TgDocument;
};

export async function onPaymentProofText(chatId: number, text: string): Promise<boolean> {
  if (findPendingAdminSessionByChat(chatId)) {
    logPaymentUserMessage(chatId, text);
    const pendingMsg = "<b>Заявка уже у администратора.</b> Дождитесь подтверждения или ответа.";
    logPaymentBotMessage(chatId, pendingMsg);
    await sendTelegramHtml(chatId, pendingMsg, backHomeRow());
    return true;
  }
  const sess = findAwaitingProofSessionByChat(chatId);
  if (!sess) return false;

  logPaymentUserMessage(chatId, text);

  const normalized = text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (normalized === "отмена" || normalized === "cancel") {
    archiveAndDeletePaymentSession(sess.id, "cancelled");
    const cancelBody =
      "<b>Оплата отменена.</b>\n\nЕсли передумали — снова выберите тариф в разделе «Оплата подписки» или «Докупить ГБ».";
    logPaymentBotMessage(chatId, cancelBody);
    await sendTelegramHtml(chatId, cancelBody, backHomeRow());
    return true;
  }

  const pdfEnabled = Boolean(getSubscriptionShop().pdf_auto_check?.enabled);
  const screenshotsOn =
    pdfEnabled && getSubscriptionShop().pdf_auto_check?.screenshots_enabled !== false && isGeminiVisionConfigured();
  const reminderBody = pdfEnabled
    ? screenshotsOn
      ? "<b>Нужен скриншот перевода или PDF-чек из банка.</b>\n\n" +
        "Отправьте скриншот подтверждения оплаты или PDF-квитанцию в этот чат — бот проверит чек автоматически.\n\n" +
        "Чтобы отменить заявку, напишите: <b>отмена</b>"
      : "<b>Нужен PDF-чек из банка или скриншот оплаты.</b>\n\n" +
        "Отправьте PDF-квитанцию для мгновенной проверки либо изображение подтверждения оплаты в этот чат.\n\n" +
        "Чтобы отменить заявку, напишите: <b>отмена</b>"
    : "<b>Нужен скриншот или фото чека.</b>\n\n" +
      "Отправьте изображение подтверждения оплаты в этот чат.\n\n" +
      "Чтобы отменить заявку, напишите: <b>отмена</b>";
  logPaymentBotMessage(chatId, reminderBody);
  await sendTelegramHtml(chatId, reminderBody);
  return true;
}

export function buildAdminAutoCheckFallbackNote(
  verifyRes: Extract<PdfVerifyResult, { ok: false }>,
  isScreenshot: boolean,
): string {
  const label = isScreenshot ? "скриншота" : "PDF";
  if (verifyRes.reasonCode === "duplicate_tx") {
    return `🚨 <b>ПОВТОРНЫЙ ЧЕК (${isScreenshot ? "скриншот" : "PDF"})</b>\n${escHtml(verifyRes.reasonText)}`;
  }
  const parts: string[] = [];
  const p = verifyRes.parsed;
  if (p) {
    if (p.bank) parts.push(bankLabelRu(p.bank, p.bankName));
    if (p.amountRub != null) parts.push(`${p.amountRub} ₽`);
    if (p.recipientPhones.length > 0) parts.push(p.recipientPhones[0]!);
    else if (p.recipientNames.length > 0) parts.push(p.recipientNames[0]!);
    if (p.txId) parts.push(`№ ${p.txId}`);
  }
  const summaryLine = parts.length > 0 ? `\nРаспознано: <i>${escHtml(parts.join(" · "))}</i>` : "";
  return `⚠️ <b>Автопроверка ${label} не пройдена</b>\n${escHtml(verifyRes.reasonText)}${summaryLine}`;
}

export type AutoConfirmProofMedia =
  | { type: "file_id"; fileId: string }
  | { type: "document_file_id"; fileId: string }
  | { type: "bytes"; bytes: Uint8Array; mime?: string };

export async function notifyAdminsAutoConfirmedSession(
  sess: PaymentSessionRow,
  verifyRes: Extract<PdfVerifyResult, { ok: true }>,
  shop = getSubscriptionShop(),
  proof?: AutoConfirmProofMedia,
): Promise<void> {
  const needsReview = verifyRes.needsAdminReview;
  if (!needsReview && shop.pdf_auto_check?.notify_admin_on_auto_confirm === false) return;

  const pricing = getPaymentSessionPricing(sess);
  const payerTag = sess.tg_username
    ? `@${escHtml(sess.tg_username)}`
    : sess.tg_first_name
      ? escHtml(sess.tg_first_name)
      : `<code>${sess.tg_user_id}</code>`;
  const sourceBadge = verifyRes.source === "screenshot" ? "скриншота (AI)" : "PDF-чека";
  const reasonLine =
    needsReview && verifyRes.reviewReasons.length > 0
      ? `Причина: <i>${escHtml(verifyRes.reviewReasons.join(", "))}</i>\n\n`
      : "";
  const adminText = needsReview
    ? `🤖⚠️ <b>Автоподтверждено — ПЕРЕПРОВЕРЬТЕ ЧЕК</b>\n` +
      reasonLine +
      `Банк: <b>${escHtml(verifyRes.bankLabel)}</b>\n` +
      `Сумма: <b>${verifyRes.amountRub} ₽</b>\n` +
      `Тариф: ${escHtml(pricing.planTitle)}\n` +
      `Чек ID: <code>${escHtml(verifyRes.txId)}</code>\n` +
      `Клиент: ${payerTag} (<code>${sess.tg_user_id}</code>)\n` +
      `Сессия: <code>${escHtml(sess.id)}</code>\n\n` +
      `❗ Доступ уже активирован автоматически. Сверьте поступление в банке.`
    : `🤖✅ <b>Автоподтверждение ${sourceBadge}</b>\n\n` +
      `Банк: <b>${escHtml(verifyRes.bankLabel)}</b>\n` +
      `Сумма: <b>${verifyRes.amountRub} ₽</b>\n` +
      `Тариф: ${escHtml(pricing.planTitle)}\n` +
      `Транзакция: <code>${escHtml(verifyRes.txId)}</code>\n` +
      `Клиент: ${payerTag} (<code>${sess.tg_user_id}</code>)\n` +
      `Сессия: <code>${escHtml(sess.id)}</code>`;

  const caption = adminText.length > 1024 ? `${adminText.slice(0, 1023)}…` : adminText;
  for (const adminId of getTelegramPaymentNotifyChatIds()) {
    if (needsReview && proof) {
      try {
        if (proof.type === "file_id") {
          await sendTelegramPhoto(adminId, proof.fileId, caption, { parse_mode: "HTML" });
          continue;
        }
        if (proof.type === "document_file_id") {
          await sendTelegramDocument(adminId, proof.fileId, { caption, parse_mode: "HTML" });
          continue;
        }
        if (isPdfProofBytes(proof.bytes, proof.mime)) {
          await sendTelegramDocumentBinary(adminId, proof.bytes, {
            caption,
            parse_mode: "HTML",
            filename: "check.pdf",
            mimeType: "application/pdf",
          });
          continue;
        }
        const mime = (proof.mime ?? "image/jpeg").trim() || "image/jpeg";
        await sendTelegramPhotoBinary(adminId, proof.bytes, {
          caption,
          parse_mode: "HTML",
          filename: mime.includes("png") ? "check.png" : "check.jpg",
          mimeType: mime,
        });
        continue;
      } catch {
        // Fallback на текстовое уведомление ниже, если не удалось отправить медиа
      }
    }
    await sendTelegramHtmlKeep(adminId, adminText).catch(() => undefined);
  }
}

async function forwardProofToAdminsFallback(opts: {
  chatId: number;
  sessionId: string;
  proof: { type: "file_id"; fileId: string } | { type: "document_file_id"; fileId: string };
  noteHtml?: string;
  logText: string;
  userReplyHtml: string;
}): Promise<boolean> {
  const admins = getTelegramPaymentNotifyChatIds();
  if (admins.length === 0) {
    await sendTelegramHtml(
      opts.chatId,
      "Не удалось передать чек администратору. Напишите администратору вручную или попробуйте позже.",
      backHomeRow(),
    );
    return true;
  }
  const sess = findAwaitingProofSessionByChat(opts.chatId);
  if (!sess || sess.id !== opts.sessionId) return true;
  const anyOk = await sendAdminPaymentReceiptToAdmins(
    sess,
    opts.proof,
    opts.noteHtml ? { noteHtml: opts.noteHtml } : undefined,
  );
  if (!anyOk) {
    await sendTelegramHtml(
      opts.chatId,
      "Не удалось передать чек администратору. Напишите администратору вручную или попробуйте позже.",
      backHomeRow(),
    );
    return true;
  }
  markPaymentSessionPendingAdmin(sess.id, opts.proof.fileId);
  trackPaymentSessionPendingAdmin(sess.id, "chat", { text: opts.logText, hasPhoto: true });
  logPaymentBotMessage(opts.chatId, opts.userReplyHtml);
  await sendTelegramHtml(opts.chatId, opts.userReplyHtml, backHomeRow());
  return true;
}

async function verifyAndProcessProofMedia(opts: {
  chatId: number;
  sess: PaymentSessionRow;
  shop: SubscriptionShopConfig;
  proof: { type: "file_id"; fileId: string } | { type: "document_file_id"; fileId: string };
  isScreenshot: boolean;
  mimeTypeHint?: string;
  fileNameHint?: string;
}): Promise<boolean> {
  const { chatId, sess, shop, proof, isScreenshot } = opts;
  const kindLabel = isScreenshot ? "Скриншот" : "PDF-чек";
  const defaultUserReply =
    "<b>Чек получен.</b> Администратор проверит оплату и примет решение. Обычно это занимает немного времени.";

  const downloaded = await downloadTelegramFile(proof.fileId, { maxBytes: 10 * 1024 * 1024 });
  if (!downloaded) {
    return forwardProofToAdminsFallback({
      chatId,
      sessionId: sess.id,
      proof,
      noteHtml: isScreenshot
        ? undefined
        : "⚠️ <b>Автопроверка PDF:</b> не удалось скачать файл из Telegram — проверьте вручную.",
      logText: `${kindLabel} (не удалось скачать для автопроверки)`,
      userReplyHtml: defaultUserReply,
    });
  }

  let verifyRes: PdfVerifyResult;
  try {
    verifyRes = await verifyReceiptBytesForSession({
      bytes: downloaded.bytes,
      mimeType: opts.mimeTypeHint,
      sess,
      shop,
    });
  } catch (e) {
    const errText = e instanceof Error ? e.message : String(e);
    console.error(`[receipt-auto-check] ${kindLabel} error:`, errText);
    recordSystemLog({
      level: "error",
      category: "payments",
      source: "payment",
      action: "receipt.auto_check_error",
      actorType: "telegram",
      actorId: String(chatId),
      message: `Ошибка автопроверки чека (${kindLabel}): ${errText}`,
      meta: { session_id: sess.id, kind: kindLabel, error: errText },
    });
    return forwardProofToAdminsFallback({
      chatId,
      sessionId: sess.id,
      proof,
      noteHtml: `⚠️ <b>Автопроверка ${isScreenshot ? "скриншота" : "PDF"}:</b> ошибка распознавания (${escHtml(errText.slice(0, 120))})`,
      logText: `${kindLabel} (ошибка распознавания)`,
      userReplyHtml: defaultUserReply,
    });
  }

  if (!verifyRes.ok) {
    const isDup = verifyRes.reasonCode === "duplicate_tx";
    const silentNote =
      verifyRes.reasonCode === "screenshots_disabled" || verifyRes.reasonCode === "disabled";
    const noteHtml = silentNote ? undefined : buildAdminAutoCheckFallbackNote(verifyRes, isScreenshot);
    let userReplyHtml = isDup
      ? "<b>Чек передан администратору на проверку.</b> Этот чек уже встречался ранее — администратор проверит платёж вручную."
      : defaultUserReply;
    if (!isDup && !silentNote && isRecoverableReceiptError(verifyRes.reasonCode)) {
      const nextRetry = (sess.receipt_retry_count ?? 0) + 1;
      patchPaymentSessionMeta(sess.id, {
        receipt_retry_count: nextRetry,
        last_error: verifyRes.reasonCode,
      });
      if (nextRetry <= MAX_RECEIPT_RETRIES) {
        userReplyHtml =
          `${defaultUserReply}\n\n<i>Подсказка для более быстрой автопроверки:</i> ${escHtml(receiptRetryHintRu(verifyRes.reasonCode))}`;
      }
    }
    return forwardProofToAdminsFallback({
      chatId,
      sessionId: sess.id,
      proof,
      noteHtml,
      logText: `${kindLabel} (${verifyRes.reasonText})`,
      userReplyHtml,
    });
  }

  const claim = claimAwaitingSessionAndPdfTx({
    sessionId: sess.id,
    proofFileId: proof.fileId,
    txKey: verifyRes.txKey,
    txId: verifyRes.txId,
    bank: verifyRes.bank,
    bankLabel: verifyRes.bankLabel,
    source: verifyRes.source,
    needsAdminReview: verifyRes.needsAdminReview,
    fileSha256: verifyRes.fileSha256,
    tgUserId: sess.tg_user_id,
    amountRub: verifyRes.amountRub,
    receiptAt: verifyRes.receiptAtIso,
  });

  if (!claim.ok) {
    if (claim.reason === "duplicate") {
      return forwardProofToAdminsFallback({
        chatId,
        sessionId: sess.id,
        proof,
        noteHtml: `🚨 <b>ПОВТОРНЫЙ ЧЕК (${isScreenshot ? "скриншот" : "PDF"})</b>\nТранзакция <code>${escHtml(verifyRes.txId)}</code> уже была использована (сессия <code>${escHtml(claim.existing?.session_id ?? "—")}</code>).`,
        logText: `${kindLabel} (дубликат № ${verifyRes.txId})`,
        userReplyHtml:
          "<b>Чек передан администратору на проверку.</b> Этот чек уже встречался ранее — администратор проверит платёж вручную.",
      });
    }
    if (claim.reason === "review_rate_limited") {
      return forwardProofToAdminsFallback({
        chatId,
        sessionId: sess.id,
        proof,
        noteHtml: `⚠️ <b>ЛИМИТ АВТОПОДТВЕРЖДЕНИЯ СКРИНШОТОВ БЕЗ №/ДАТЫ</b>\nУ клиента уже было автоподтверждение такого скриншота за последние 24 ч (сессия <code>${escHtml(claim.existing?.session_id ?? "—")}</code>) — проверьте перевод вручную.`,
        logText: `${kindLabel} (лимит автоподтверждения без №/даты)`,
        userReplyHtml:
          "<b>Чек передан администратору на проверку.</b> Администратор проверит платёж и активирует доступ вручную.",
      });
    }
    return true;
  }

  logPaymentUserMessage(
    chatId,
    `${kindLabel} (${verifyRes.bankLabel}, ${verifyRes.amountRub} ₽, № ${verifyRes.txId})`,
  );

  let formingMessageId: number | undefined;
  try {
    formingMessageId = await sendTelegramHtml(
      chatId,
      `⏳ <b>Чек проверен (${escHtml(verifyRes.bankLabel)}, ${verifyRes.amountRub} ₽)!</b>\nАктивируем доступ, пожалуйста, подождите...`,
    );
  } catch {
    // silent
  }

  try {
    await applyConfirmedPaymentSession(claim.session, sess.id, { formingMessageId });
  } catch (e) {
    const errText = e instanceof Error ? e.message : String(e);
    console.error("[receipt-auto-check] activation error:", errText);
    if (getPaymentSession(sess.id)?.status === "confirming") {
      revertConfirmingSessionToAwaiting(sess.id);
      releasePdfTxClaim(verifyRes.txKey, sess.id);
      if (formingMessageId) {
        await deleteTelegramMessage(chatId, formingMessageId).catch(() => undefined);
      }
      return forwardProofToAdminsFallback({
        chatId,
        sessionId: sess.id,
        proof,
        noteHtml: `⚠️ <b>Автопроверка:</b> ошибка автоактивации (${escHtml(errText.slice(0, 120))}) — проверьте вручную.`,
        logText: `${kindLabel} (ошибка автоактивации)`,
        userReplyHtml:
          "<b>Чек получен.</b> Администратор проверит оплату и активирует доступ вручную.",
      });
    }
    if (getPaymentSessionLog(sess.id)?.status !== "confirmed") {
      releasePdfTxClaim(verifyRes.txKey, sess.id);
      return true;
    }
  }

  if (getPaymentSessionLog(sess.id)?.status !== "confirmed") {
    releasePdfTxClaim(verifyRes.txKey, sess.id);
    await sendTelegramHtml(
      chatId,
      "<b>Не удалось автоматически активировать заказ по этой заявке.</b> Оформите заявку заново или обратитесь к администратору.",
      backHomeRow(),
    ).catch(() => undefined);
    return true;
  }

  await notifyAdminsAutoConfirmedSession(claim.session, verifyRes, shop, proof);

  return true;
}

export async function onPaymentProofPhoto(msg: PhotoMsg): Promise<boolean> {
  const chatId = msg.chat.id;
  if (findPendingAdminSessionByChat(chatId)) {
    logPaymentUserMessage(chatId, "", { hasPhoto: true });
    const pendingMsg = "<b>Заявка уже у администратора.</b> Дождитесь подтверждения или ответа.";
    logPaymentBotMessage(chatId, pendingMsg);
    await sendTelegramHtml(chatId, pendingMsg, backHomeRow());
    return true;
  }
  const sess = findAwaitingProofSessionByChat(chatId);
  if (!sess) return false;
  const photos = msg.photo;
  if (!photos?.length) return false;
  const fileId = photos[photos.length - 1]!.file_id;

  const shop = getSubscriptionShop();
  if (shop.pdf_auto_check?.enabled && shop.pdf_auto_check?.screenshots_enabled !== false && isGeminiVisionConfigured()) {
    return verifyAndProcessProofMedia({
      chatId,
      sess,
      shop,
      proof: { type: "file_id", fileId },
      isScreenshot: true,
      mimeTypeHint: "image/jpeg",
    });
  }

  return forwardProofToAdminsFallback({
    chatId,
    sessionId: sess.id,
    proof: { type: "file_id", fileId },
    logText: "Фото чека",
    userReplyHtml:
      "<b>Чек получен.</b> Администратор проверит оплату и примет решение. Обычно это занимает немного времени.",
  });
}

function isPdfDocument(doc: TgDocument): boolean {
  const mime = String(doc.mime_type ?? "").trim().toLowerCase();
  const name = String(doc.file_name ?? "").trim().toLowerCase();
  return mime === "application/pdf" || name.endsWith(".pdf");
}

function isImageDocument(doc: TgDocument): boolean {
  const mime = String(doc.mime_type ?? "").trim().toLowerCase();
  const name = String(doc.file_name ?? "").trim().toLowerCase();
  return mime.startsWith("image/") || /\.(png|jpe?g|webp|gif|bmp)$/i.test(name);
}

export async function onPaymentProofDocument(msg: DocumentMsg): Promise<boolean> {
  const shop = getSubscriptionShop();
  if (!shop.pdf_auto_check?.enabled) return false;

  const chatId = msg.chat.id;
  if (findPendingAdminSessionByChat(chatId)) {
    logPaymentUserMessage(chatId, "Документ чека", { hasPhoto: true });
    const pendingMsg = "<b>Заявка уже у администратора.</b> Дождитесь подтверждения или ответа.";
    logPaymentBotMessage(chatId, pendingMsg);
    await sendTelegramHtml(chatId, pendingMsg, backHomeRow());
    return true;
  }

  const sess = findAwaitingProofSessionByChat(chatId);
  if (!sess) return false;
  const doc = msg.document;
  if (!doc?.file_id) return false;

  const isPdf = isPdfDocument(doc);
  const isImg = !isPdf && isImageDocument(doc);

  if (!isPdf && !isImg) {
    const reminder =
      "<b>Нужен чек об оплате (скриншот или PDF).</b>\n\n" +
      "Пришлите скриншот перевода либо PDF-квитанцию из банка для автоматической проверки.\n\n" +
      "Чтобы отменить заявку, напишите: <b>отмена</b>";
    logPaymentBotMessage(chatId, reminder);
    await sendTelegramHtml(chatId, reminder);
    return true;
  }

  if (isImg && (shop.pdf_auto_check?.screenshots_enabled === false || !isGeminiVisionConfigured())) {
    return forwardProofToAdminsFallback({
      chatId,
      sessionId: sess.id,
      proof: { type: "document_file_id", fileId: doc.file_id },
      logText: `Файл чека (${doc.file_name || "изображение"})`,
      userReplyHtml:
        "<b>Чек получен.</b> Администратор проверит оплату и примет решение. Обычно это занимает немного времени.",
    });
  }

  return verifyAndProcessProofMedia({
    chatId,
    sess,
    shop,
    proof: { type: "document_file_id", fileId: doc.file_id },
    isScreenshot: isImg,
    mimeTypeHint: doc.mime_type,
    fileNameHint: doc.file_name,
  });
}

export const MAX_RECEIPT_RETRIES = 2;

const RECOVERABLE_RECEIPT_CODES = new Set([
  "no_text",
  "amount_mismatch",
  "missing_date",
  "missing_tx_id",
  "unsupported_format",
]);

export function isRecoverableReceiptError(reasonCode: string | undefined): boolean {
  return Boolean(reasonCode && RECOVERABLE_RECEIPT_CODES.has(reasonCode));
}

export function receiptRetryHintRu(reasonCode: string | undefined): string {
  switch (reasonCode) {
    case "no_text":
      return "Не удалось прочитать текст чека. Пришлите, пожалуйста, оригинальный PDF-чек из приложения банка или более чёткий скриншот.";
    case "amount_mismatch":
      return "Сумма в чеке не совпала с суммой заявки. Проверьте сумму и при необходимости загрузите правильный PDF-чек.";
    case "missing_date":
      return "На чеке не видна дата и время операции. Пришлите, пожалуйста, полный PDF-чек или скриншот с датой.";
    case "missing_tx_id":
      return "На чеке не найден номер операции/транзакции. Пришлите, пожалуйста, PDF-чек из банка.";
    case "unsupported_format":
      return "Формат файла не распознан автоматически. Подойдёт PDF-чек или изображение JPG/PNG.";
    default:
      return "Пришлите, пожалуйста, оригинальный PDF-чек из приложения банка или более чёткий скриншот.";
  }
}

export async function onAdminPaymentConfirm(
  callbackQueryId: string,
  adminFromId: number,
  sessionId: string,
  adminMessage?: AdminPaymentReceiptMessage,
): Promise<void> {
  if (!isAdminTg(adminFromId)) {
    await answerCallbackQuery(callbackQueryId, { text: "Нет прав.", show_alert: true });
    return;
  }
  const sess = claimPaymentSessionForProcessing(sessionId);
  if (!sess) {
    await answerCallbackQuery(callbackQueryId, { text: "Заявка не найдена или уже обработана.", show_alert: true });
    return;
  }
  try {
    await applyConfirmedPaymentSession(sess, sessionId, { callbackQueryId, adminMessage });
  } catch (e) {
    const errText = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    console.error("[telegram] onAdminPaymentConfirm failed:", sessionId, errText);
    const reverted = revertConfirmingSessionToStatus(sessionId, "pending_admin", errText);
    recordSystemLog({
      level: "error",
      category: "payments",
      source: "payment",
      action: "admin_confirm_failed",
      actorType: "telegram",
      actorId: String(adminFromId),
      message: reverted
        ? `Ошибка подтверждения платежа ${sessionId}, статус возвращён в pending_admin`
        : `Ошибка подтверждения платежа ${sessionId} (сессия уже была удалена/изменена)`,
      meta: { session_id: sessionId, reverted, error: errText.slice(0, 400) },
    });
    await answerCallbackQuery(callbackQueryId, {
      text: reverted
        ? `Ошибка активации: ${errText.slice(0, 120)}. Заявка возвращена в ожидание.`
        : `Ошибка после активации: ${errText.slice(0, 120)}. Проверьте статус в панели.`,
      show_alert: true,
    }).catch(() => undefined);
    await sendTelegramHtmlKeep(
      adminFromId,
      reverted
        ? `⚠️ <b>Ошибка подтверждения заявки</b> <code>${escHtml(sessionId)}</code>\nСтатус возвращён в ожидание (<code>pending_admin</code>).\nПричина: <code>${escHtml(errText.slice(0, 200))}</code>`
        : `⚠️ <b>Ошибка после обработки заявки</b> <code>${escHtml(sessionId)}</code>\nСессия уже не в статусе <code>confirming</code> — проверьте подписку вручную.\nПричина: <code>${escHtml(errText.slice(0, 200))}</code>`,
    ).catch(() => undefined);
  }
}

export async function onReferralRewardChosen(
  callbackQueryId: string,
  tgFromId: number,
  rewardId: string,
  _kind: "gb" | "days",
): Promise<void> {
  const reward = getReferralReward(rewardId);
  if (!reward) {
    await answerCallbackQuery(callbackQueryId, { text: "Награда недоступна.", show_alert: true });
    return;
  }
  const inviter = getUser(reward.inviter_user_id);
  if (!inviter || String(inviter.tg_id || "").trim() !== String(tgFromId).trim()) {
    await answerCallbackQuery(callbackQueryId, { text: "Нет доступа к этой награде.", show_alert: true });
    return;
  }
  await answerCallbackQuery(callbackQueryId, {
    text: reward.status === "claimed" ? "Награда уже выдана днями." : "Награда начисляется днями автоматически.",
    show_alert: true,
  });
}

export async function onAdminPaymentReject(
  callbackQueryId: string,
  adminFromId: number,
  sessionId: string,
  adminMessage?: AdminPaymentReceiptMessage,
): Promise<void> {
  if (!isAdminTg(adminFromId)) {
    await answerCallbackQuery(callbackQueryId, { text: "Нет прав.", show_alert: true });
    return;
  }
  const sess = claimPaymentSessionForProcessing(sessionId);
  if (!sess) {
    await answerCallbackQuery(callbackQueryId, { text: "Заявка не найдена или уже обработана.", show_alert: true });
    return;
  }
  let deleted = false;
  try {
    if (sess.is_gift) {
      try {
        const { cancelGiftForPayment } = await import("../giftSubscriptionService.js");
        cancelGiftForPayment(sessionId);
      } catch (e) {
        console.error("[telegram] cancel gift on reject:", e);
      }
    }
    await answerCallbackQuery(callbackQueryId, { text: adminPaymentRejectFeedback(), show_alert: true });
    const rejectBody =
      "<b>Платёж не подтверждён.</b>\n\nЕсли вы уже оплатили, напишите администратору и приложите чек ещё раз через «Оплата подписки», «Докупить ГБ» или «Купить подписку».";
    logPaymentBotMessage(sess.tg_chat_id, rejectBody);
    archiveAndDeletePaymentSession(sessionId, "rejected");
    deleted = true;
    await finalizeAdminPaymentReceipt(adminMessage, "rejected", adminPaymentRejectFeedback());
    await sendTelegramHtml(sess.tg_chat_id, rejectBody, paymentRejectedKeyboard(isSupportAppealsEnabled()));
    const targetUser =
      sess.target_user_id != null && sess.target_user_id > 0
        ? getUser(sess.target_user_id)
        : findUsersByTelegramChatId(sess.tg_chat_id)[0];
    const rec = targetUser
      ? { user_id: targetUser.id, user_name: targetUser.name }
      : recipientFromChatId(sess.tg_chat_id);
    if (rec) {
      logCommunicationMessage({
        automatic: true,
        source_label: "Авто: платёж отклонён",
        text: stripHtmlPreview(rejectBody),
        has_photo: false,
        recipients: [rec],
        sent: 1,
        attempted: 1,
        failed: 0,
      });
    }
    triggerOnPaymentReject(sess.tg_chat_id, sess.tg_user_id);
  } catch (e) {
    const errText = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    console.error("[telegram] onAdminPaymentReject failed:", sessionId, errText);
    const reverted = deleted ? false : revertConfirmingSessionToStatus(sessionId, "pending_admin", errText);
    recordSystemLog({
      level: "error",
      category: "payments",
      source: "payment",
      action: deleted ? "admin_reject_post_notify_failed" : "admin_reject_failed",
      actorType: "telegram",
      actorId: String(adminFromId),
      message: reverted
        ? `Ошибка отклонения платежа ${sessionId}, статус возвращён в pending_admin`
        : `Заявка ${sessionId} отклонена и удалена, но уведомление завершилось ошибкой`,
      meta: { session_id: sessionId, deleted, reverted, error: errText.slice(0, 400) },
    });
    await answerCallbackQuery(callbackQueryId, {
      text: reverted
        ? `Ошибка отклонения: ${errText.slice(0, 120)}. Заявка возвращена в ожидание.`
        : `Заявка отклонена, но уведомление не доставлено: ${errText.slice(0, 90)}`,
      show_alert: true,
    }).catch(() => undefined);
    await sendTelegramHtmlKeep(
      adminFromId,
      reverted
        ? `⚠️ <b>Ошибка отклонения заявки</b> <code>${escHtml(sessionId)}</code>\nСтатус возвращён в ожидание (<code>pending_admin</code>).\nПричина: <code>${escHtml(errText.slice(0, 200))}</code>`
        : `⚠️ <b>Заявка отклонена, но ошибка уведомления</b> <code>${escHtml(sessionId)}</code>\nСессия уже закрыта (<code>rejected</code>).\nПричина: <code>${escHtml(errText.slice(0, 200))}</code>`,
    ).catch(() => undefined);
  }
}
