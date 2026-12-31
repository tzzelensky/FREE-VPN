import type { Router } from "express";
import { parseDataUrl } from "../../lib/dataUrl.js";
import {
  claimAwaitingSessionAndPdfTx,
  claimPaymentSessionForProcessing,
  findUsersByTelegramChatId,
  getPaymentSession,
  getSubscriptionShop,
  markPaymentSessionPendingAdmin,
  patchPaymentSessionMeta,
  releasePdfTxClaim,
  revertConfirmingSessionToAwaiting,
  revertConfirmingSessionToStatus,
} from "../../db.js";
import { recordSystemLog } from "../../systemLogsStore.js";
import {
  applyConfirmedPaymentSession,
  createWebappPaymentSession,
  parseWebappPayKind,
} from "../../services/paymentService.js";
import {
  allowLocalDevWebAppBypass,
  parseTgId,
  verifyTelegramWebAppInitData,
} from "../../telegram/webAppInitData.js";
import {
  activateGiftAfterPayment,
  giftPublicDto,
  giftReadyBuyerTelegramHtml,
  giftReadyShareUrl,
  isGiftSubscriptionEnabled,
} from "../../giftSubscriptionService.js";
import { backHomeRow } from "../../telegram/keyboards.js";
import { getGiftByToken } from "../../giftSubscriptionStore.js";
import { sendTelegramHtml } from "../../telegram/api.js";
import { sendAdminPaymentReceiptToAdmins } from "../../adminPaymentReceipt.js";
import {
  archiveAndDeletePaymentSession,
  trackPaymentSessionPendingAdmin,
  trackPaymentSessionStart,
} from "../../paymentSessionLogService.js";
import { getPaymentSessionLog, listPaymentSessionLogs } from "../../paymentSessionLogStore.js";
import { verifyReceiptBytesForSession } from "../../pdfReceiptVerify.js";
import {
  buildAdminAutoCheckFallbackNote,
  isRecoverableReceiptError,
  MAX_RECEIPT_RETRIES,
  notifyAdminsAutoConfirmedSession,
  receiptRetryHintRu,
} from "../../telegram/paymentProofHandlers.js";
import { escHtml } from "../../telegram/format.js";
import {
  createStarsInvoiceLinkForSession,
  resolveStarsCheckoutForSession,
  sendStarsInvoiceForSession,
} from "../../telegramStars.js";

type SendProofBody = {
  init_data?: unknown;
  pay_kind?: unknown;
  user_id?: unknown;
  user_ids?: unknown;
  plan_id?: unknown;
  photo_base64?: unknown;
  photo_mime?: unknown;
  photo_name?: unknown;
  new_subscription_name?: unknown;
  promo_code?: unknown;
  combo_offer_id?: unknown;
  duration_months?: unknown;
  /** Подарок другу — не создаём подписку покупателю. */
  is_gift?: unknown;
  /** Предпочитать createInvoiceLink для openInvoice внутри WebApp (false → отправить счёт в чат). */
  prefer_invoice_link?: unknown;
};

async function notifyAdminsPaymentProof(
  sessionId: string,
  proofBytes: Uint8Array,
  proofMime?: string,
  noteHtml?: string,
): Promise<boolean> {
  const sess = getPaymentSession(sessionId);
  if (!sess) return false;
  return sendAdminPaymentReceiptToAdmins(
    sess,
    { type: "bytes", bytes: proofBytes, mime: proofMime },
    noteHtml ? { noteHtml } : undefined,
  );
}

function trackWebappPaymentSession(sessionId: string): void {
  trackPaymentSessionStart(sessionId, "webapp");
  trackPaymentSessionPendingAdmin(sessionId, "webapp", { text: "Чек из WebApp", hasPhoto: true });
}

export function registerMySubPaymentAndGiftRoutes(router: Router): void {
  router.post("/webapp/payment-proof", async (req, res) => {
    const body = (req.body ?? {}) as SendProofBody;
    const initData = String(body.init_data ?? "").trim();
    const ver = verifyTelegramWebAppInitData(initData);
    if (!ver.ok) {
      res.status(401).json({ error: "tg_webapp_auth_required", reason: ver.reason });
      return;
    }
    const tgId = parseTgId(String(ver.user.id ?? ""));
    const rawUserId = Number(body.user_id);
    const userId = Number.isFinite(rawUserId) && rawUserId > 0 ? Math.floor(rawUserId) : 0;
    const planId = Number(body.plan_id);
    const payKind = parseWebappPayKind(body.pay_kind);
    if (!tgId) {
      res.status(400).json({ error: "bad_payload" });
      return;
    }
    const comboOfferId = String(body.combo_offer_id ?? "").trim();
    if (
      payKind !== "test" &&
      payKind !== "white_lists" &&
      payKind !== "device_slot" &&
      payKind !== "combo" &&
      (!Number.isFinite(planId) || ![1, 2, 3].includes(planId))
    ) {
      res.status(400).json({ error: "bad_payload" });
      return;
    }
    const newSubscriptionName = String(body.new_subscription_name ?? "").trim().slice(0, 25);
    const promoCode = String(body.promo_code ?? "").trim().replace(/\s+/g, "");
    const tgProfile = {
      username: String(ver.user.username ?? "").trim() || undefined,
      first_name: String(ver.user.first_name ?? "").trim() || undefined,
    };
    const linked = findUsersByTelegramChatId(tgId);
    const target = userId > 0 ? linked.find((u) => u.id === userId) ?? null : null;
    if (userId > 0 && !target) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    const b64 = String(body.photo_base64 ?? "").trim();
    const parsed = parseDataUrl(b64);
    if (!parsed) {
      res.status(400).json({ error: "invalid_photo" });
      return;
    }
    const shop = getSubscriptionShop();
    if (linked.length === 0 && shop.sales_disabled) {
      res.status(403).json({ error: "sales_disabled" });
      return;
    }

    const isGift =
      body.is_gift === true || body.is_gift === 1 || body.is_gift === "1" || body.is_gift === "true";
    const rawUserIds = Array.isArray(body.user_ids)
      ? body.user_ids.map((x) => Math.floor(Number(x))).filter((x) => Number.isFinite(x) && x > 0)
      : [];

    const created = createWebappPaymentSession({
      tgId,
      tgProfile,
      linked,
      target,
      userId,
      planId,
      payKind,
      comboOfferId,
      newSubscriptionName,
      promoCode,
      isGift,
      rawUserIds,
      rawDurationMonths: Number(body.duration_months),
      mode: "proof",
    });
    if (!created.ok) {
      res.status(created.status).json(
        created.message ? { error: created.error, message: created.message } : { error: created.error },
      );
      return;
    }

    const { sessionId, promoConsumed } = created;
    let adminNoteHtml: string | undefined;
    let receiptRetryHint: string | undefined;
    let receiptRetryReason: string | undefined;
    let receiptRetryCount: number | undefined;

    const awaitingSess = getPaymentSession(sessionId);
    if (awaitingSess && shop.pdf_auto_check?.enabled) {
      try {
        const verifyRes = await verifyReceiptBytesForSession({
          bytes: parsed.bytes,
          mimeType: parsed.mime,
          sess: awaitingSess,
          shop,
        });
        if (verifyRes.ok) {
          const claim = claimAwaitingSessionAndPdfTx({
            sessionId,
            proofFileId: "webapp",
            txKey: verifyRes.txKey,
            txId: verifyRes.txId,
            bank: verifyRes.bank,
            bankLabel: verifyRes.bankLabel,
            source: verifyRes.source,
            needsAdminReview: verifyRes.needsAdminReview,
            fileSha256: verifyRes.fileSha256,
            tgUserId: awaitingSess.tg_user_id,
            amountRub: verifyRes.amountRub,
            receiptAt: verifyRes.receiptAtIso,
          });
          if (claim.ok) {
            trackPaymentSessionStart(sessionId, "webapp");
            try {
              await applyConfirmedPaymentSession(claim.session, sessionId);
            } catch (e) {
              const errText = e instanceof Error ? e.message : String(e);
              if (getPaymentSession(sessionId)?.status === "confirming") {
                revertConfirmingSessionToAwaiting(sessionId);
                releasePdfTxClaim(verifyRes.txKey, sessionId);
                adminNoteHtml = `⚠️ <b>Автопроверка:</b> ошибка автоактивации (${escHtml(errText.slice(0, 120))})`;
              }
            }
            if (getPaymentSessionLog(sessionId)?.status === "confirmed") {
              await notifyAdminsAutoConfirmedSession(claim.session, verifyRes, shop, {
                type: "bytes",
                bytes: parsed.bytes,
                mime: parsed.mime,
              });
              res.json({
                ok: true,
                auto_confirmed: true,
                ...(created.isGift ? { gift_pending: false } : {}),
                promo_consumed: promoConsumed,
              });
              return;
            }
            releasePdfTxClaim(verifyRes.txKey, sessionId);
            if (getPaymentSession(sessionId)?.status === "confirming") {
              revertConfirmingSessionToAwaiting(sessionId);
            }
          } else if (claim.reason === "duplicate") {
            const kindLabel = verifyRes.source === "pdf" ? "PDF-чек" : "скриншот";
            adminNoteHtml = `🚨 <b>ПОВТОРНЫЙ ЧЕК (${kindLabel})</b>\nТранзакция <code>${escHtml(verifyRes.txId)}</code> уже использована (сессия <code>${escHtml(claim.existing?.session_id ?? "—")}</code>).`;
          } else if (claim.reason === "review_rate_limited") {
            adminNoteHtml = `⚠️ <b>ЛИМИТ АВТОПОДТВЕРЖДЕНИЯ СКРИНШОТОВ БЕЗ №/ДАТЫ</b>\nУ клиента уже было автоподтверждение такого скриншота за последние 24 ч (сессия <code>${escHtml(claim.existing?.session_id ?? "—")}</code>) — проверьте перевод вручную.`;
          }
        } else if (
          verifyRes.reasonCode !== "disabled" &&
          verifyRes.reasonCode !== "screenshots_disabled" &&
          verifyRes.reasonCode !== "vision_not_configured"
        ) {
          adminNoteHtml = buildAdminAutoCheckFallbackNote(verifyRes, verifyRes.parsed?.source !== "pdf");
          if (isRecoverableReceiptError(verifyRes.reasonCode)) {
            const nextRetry = (awaitingSess.receipt_retry_count ?? 0) + 1;
            patchPaymentSessionMeta(sessionId, {
              receipt_retry_count: nextRetry,
              last_error: verifyRes.reasonCode,
            });
            receiptRetryCount = nextRetry;
            if (nextRetry <= MAX_RECEIPT_RETRIES) {
              receiptRetryReason = verifyRes.reasonCode;
              receiptRetryHint = receiptRetryHintRu(verifyRes.reasonCode);
            }
          }
        }
      } catch (e) {
        const errText = e instanceof Error ? e.message : String(e);
        console.warn("[webapp-receipt-auto-check] fallback:", errText);
      }
    }

    markPaymentSessionPendingAdmin(sessionId, "webapp");
    trackWebappPaymentSession(sessionId);

    const sent = (await notifyAdminsPaymentProof(sessionId, parsed.bytes, parsed.mime, adminNoteHtml)) ? 1 : 0;
    if (sent === 0) {
      if (created.isBulk && allowLocalDevWebAppBypass()) {
        const claimed = claimPaymentSessionForProcessing(sessionId);
        if (claimed) {
          try {
            await applyConfirmedPaymentSession(claimed, sessionId);
          } catch (e) {
            const errText = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
            revertConfirmingSessionToStatus(sessionId, "pending_admin", errText);
            recordSystemLog({
              level: "error",
              category: "payments",
              source: "payment",
              action: "webapp_dev_bypass_failed",
              message: `Ошибка dev-bypass активации ${sessionId}, откат в pending_admin`,
              meta: { session_id: sessionId, error: errText.slice(0, 300) },
            });
            res.status(500).json({ error: "activation_failed" });
            return;
          }
        }
        res.json({ ok: true, local_auto_confirmed: true, promo_consumed: promoConsumed });
        return;
      }
      if (created.isGift && payKind === "subscription" && allowLocalDevWebAppBypass()) {
        const claimed = claimPaymentSessionForProcessing(sessionId);
        let gift;
        try {
          gift = claimed ? activateGiftAfterPayment(sessionId) : undefined;
        } catch (e) {
          const errText = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
          revertConfirmingSessionToStatus(sessionId, "pending_admin", errText);
          recordSystemLog({
            level: "error",
            category: "payments",
            source: "payment",
            action: "webapp_gift_dev_bypass_failed",
            message: `Ошибка dev-bypass активации подарка ${sessionId}, откат в pending_admin`,
            meta: { session_id: sessionId, error: errText.slice(0, 300) },
          });
          res.status(500).json({ error: "activation_failed" });
          return;
        }
        if (gift) {
          archiveAndDeletePaymentSession(sessionId, "confirmed");
          try {
            const shareUrl = giftReadyShareUrl(gift);
            await sendTelegramHtml(
              tgId,
              giftReadyBuyerTelegramHtml(gift),
              shareUrl
                ? {
                    inline_keyboard: [
                      [{ text: "Отправить другу", url: shareUrl }],
                      ...backHomeRow().inline_keyboard,
                    ],
                  }
                : backHomeRow(),
            );
          } catch (e) {
            console.error("[gift] local ready notify:", e);
          }
          res.json({
            ok: true,
            gift: giftPublicDto(gift),
            local_auto_confirmed: true,
            promo_consumed: promoConsumed,
          });
          return;
        }
      }
      res.status(502).json({ error: "send_failed" });
      return;
    }

    const retryPayload = receiptRetryHint
      ? {
          receipt_retry_reason: receiptRetryReason,
          receipt_retry_hint: receiptRetryHint,
          receipt_retry_count: receiptRetryCount,
        }
      : {};
    if (payKind === "subscription" && !created.isBulk) {
      res.json({
        ok: true,
        session_id: sessionId,
        gift_pending: created.isGift,
        promo_consumed: promoConsumed,
        ...retryPayload,
      });
      return;
    }
    if (payKind === "topup" || created.isBulk) {
      res.json({ ok: true, session_id: sessionId, promo_consumed: promoConsumed, ...retryPayload });
      return;
    }
    res.json({ ok: true, session_id: sessionId, ...retryPayload });
    return;
  });

  /** Telegram Stars checkout: создаёт сессию и шлёт нативный инвойс (XTR) в чат пользователя. */
  router.post("/webapp/stars-checkout", async (req, res) => {
    const body = (req.body ?? {}) as SendProofBody;
    const initData = String(body.init_data ?? "").trim();
    const ver = verifyTelegramWebAppInitData(initData);
    if (!ver.ok) {
      res.status(401).json({ error: "tg_webapp_auth_required", reason: ver.reason });
      return;
    }
    const tgId = parseTgId(String(ver.user.id ?? ""));
    if (!tgId) {
      res.status(400).json({ error: "bad_payload" });
      return;
    }
    const shop = getSubscriptionShop();
    if (shop.stars?.enabled !== true) {
      res.status(403).json({ error: "stars_disabled" });
      return;
    }
    const rawUserId = Number(body.user_id);
    const userId = Number.isFinite(rawUserId) && rawUserId > 0 ? Math.floor(rawUserId) : 0;
    const planId = Number(body.plan_id);
    const payKind = parseWebappPayKind(body.pay_kind);
    const comboOfferId = String(body.combo_offer_id ?? "").trim();
    if (
      payKind !== "test" &&
      payKind !== "white_lists" &&
      payKind !== "device_slot" &&
      payKind !== "combo" &&
      (!Number.isFinite(planId) || ![1, 2, 3].includes(planId))
    ) {
      res.status(400).json({ error: "bad_payload" });
      return;
    }
    const newSubscriptionName = String(body.new_subscription_name ?? "").trim().slice(0, 25);
    const promoCode = String(body.promo_code ?? "").trim().replace(/\s+/g, "");
    const tgProfile = {
      username: String(ver.user.username ?? "").trim() || undefined,
      first_name: String(ver.user.first_name ?? "").trim() || undefined,
    };
    const linked = findUsersByTelegramChatId(tgId);
    const target = userId > 0 ? linked.find((u) => u.id === userId) ?? null : null;
    if (userId > 0 && !target) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    if (linked.length === 0 && shop.sales_disabled) {
      res.status(403).json({ error: "sales_disabled" });
      return;
    }

    const isGift =
      body.is_gift === true || body.is_gift === 1 || body.is_gift === "1" || body.is_gift === "true";
    const rawUserIds = Array.isArray(body.user_ids)
      ? body.user_ids.map((x) => Math.floor(Number(x))).filter((x) => Number.isFinite(x) && x > 0)
      : [];

    const created = createWebappPaymentSession({
      tgId,
      tgProfile,
      linked,
      target,
      userId,
      planId,
      payKind,
      comboOfferId,
      newSubscriptionName,
      promoCode,
      isGift,
      rawUserIds,
      rawDurationMonths: Number(body.duration_months),
      mode: "stars",
    });
    if (!created.ok) {
      res.status(created.status).json(
        created.message ? { error: created.error, message: created.message } : { error: created.error },
      );
      return;
    }

    const sess = getPaymentSession(created.sessionId);
    if (!sess) {
      res.status(500).json({ error: "session_failed" });
      return;
    }
    const checkout = resolveStarsCheckoutForSession(sess);
    if (!checkout || "error" in checkout) {
      archiveAndDeletePaymentSession(created.sessionId, "cancelled");
      res.status(400).json({
        error: "stars_price_unavailable",
        message: checkout && "error" in checkout ? checkout.error : "Оплата Stars недоступна.",
      });
      return;
    }
    const preferInvoiceLink = body.prefer_invoice_link !== false;
    if (preferInvoiceLink) {
      const link = await createStarsInvoiceLinkForSession(sess);
      if (link.ok && link.invoiceUrl) {
        res.json({
          ok: true,
          session_id: created.sessionId,
          stars_amount: link.stars,
          invoice_url: link.invoiceUrl,
          ...(created.promoConsumed ? { promo_consumed: true } : {}),
          ...(!created.promoConsumed && (payKind === "topup" || created.isBulk || payKind === "subscription")
            ? { promo_consumed: false }
            : {}),
        });
        return;
      }
    }
    const inv = await sendStarsInvoiceForSession(sess);
    if (!inv.ok) {
      archiveAndDeletePaymentSession(created.sessionId, "cancelled");
      res.status(502).json({ error: "invoice_failed", message: inv.error ?? "Не удалось создать счёт." });
      return;
    }
    if (created.promoConsumed) {
      res.json({ ok: true, session_id: created.sessionId, stars_amount: inv.stars, promo_consumed: true });
      return;
    }
    if (payKind === "topup" || created.isBulk || (payKind === "subscription" && !created.isBulk)) {
      res.json({ ok: true, session_id: created.sessionId, stars_amount: inv.stars, promo_consumed: false });
      return;
    }
    res.json({ ok: true, session_id: created.sessionId, stars_amount: inv.stars });
  });

  /** Read-only статус сессии оплаты пользователя (для polling в WebApp). */
  router.get("/webapp/payment-status", (req, res) => {
    const rawInitData =
      typeof req.query.init_data === "string"
        ? req.query.init_data
        : typeof req.headers["x-telegram-init-data"] === "string"
          ? req.headers["x-telegram-init-data"]
          : "";
    const initData = String(rawInitData ?? "").trim();
    const ver = verifyTelegramWebAppInitData(initData);
    if (!ver.ok) {
      res.status(401).json({ error: "tg_webapp_auth_required", reason: ver.reason });
      return;
    }
    const tgId = parseTgId(String(ver.user.id ?? ""));
    if (!tgId) {
      res.status(400).json({ error: "bad_payload" });
      return;
    }
    const requestedSessionId = typeof req.query.session_id === "string" ? req.query.session_id.trim() : "";
    const latest = requestedSessionId
      ? (() => {
          const row = getPaymentSessionLog(requestedSessionId);
          return row && row.tg_user_id === tgId ? row : null;
        })()
      : listPaymentSessionLogs({ tgUserId: tgId, limit: 1 })[0] ?? null;
    res.setHeader("Cache-Control", "no-store");
    res.json({
      ok: true,
      session_id: latest?.id ?? null,
      status: latest?.status ?? null,
      amount_rub: latest?.amount_rub ?? null,
      updated_at: latest?.updated_at ?? null,
    });
  });

  router.get("/webapp/gift/:token", (req, res) => {
    if (!isGiftSubscriptionEnabled()) {
      res.status(403).json({ error: "gift_disabled" });
      return;
    }
    const token = String(req.params.token ?? "").trim().toLowerCase();
    const gift = getGiftByToken(token);
    if (!gift) {
      res.status(404).json({ error: "not_found" });
      return;
    }
    res.json({
      ok: true,
      gift: {
        plan_title: gift.plan_title,
        duration_months: gift.duration_months,
        total_gb: gift.total_gb,
        days: gift.days,
        device_limit_count: gift.device_limit_count,
        status: gift.status,
        expires_at: gift.expires_at,
      },
    });
  });
}
