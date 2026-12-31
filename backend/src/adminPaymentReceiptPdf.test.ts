/**
 * Запуск: npx tsx src/adminPaymentReceiptPdf.test.ts
 */
import assert from "node:assert/strict";
import { isPdfProofBytes, sendAdminPaymentReceiptToAdmins } from "./adminPaymentReceipt.js";
import type { PaymentSessionRow } from "./db.js";

// 1. Unit tests for isPdfProofBytes
const pdfMagic = Buffer.from("%PDF-1.7\n%âãÏÓ\n", "latin1");
const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const jpgMagic = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

assert.equal(isPdfProofBytes(pdfMagic), true, "detects PDF by magic bytes without mime");
assert.equal(isPdfProofBytes(pdfMagic, "application/octet-stream"), true, "detects PDF by magic bytes with generic mime");
assert.equal(isPdfProofBytes(Buffer.from("not-a-pdf"), "application/pdf"), true, "detects PDF by mime");
assert.equal(isPdfProofBytes(Buffer.from("not-a-pdf"), "APPLICATION/PDF; charset=utf-8"), true, "case-insensitive PDF mime");
assert.equal(isPdfProofBytes(pngMagic, "image/png"), false, "PNG is not PDF");
assert.equal(isPdfProofBytes(jpgMagic, "image/jpeg"), false, "JPG is not PDF");
assert.equal(isPdfProofBytes(Buffer.alloc(0)), false, "empty buffer is not PDF");

// 2. Integration test: mock fetch to verify sendDocument vs sendPhoto and reply_markup
const prevToken = process.env.TELEGRAM_BOT_TOKEN;
const prevAdminIds = process.env.TELEGRAM_ADMIN_IDS;
const prevFetch = globalThis.fetch;

process.env.TELEGRAM_BOT_TOKEN = "123456:TESTTOKEN";
process.env.TELEGRAM_ADMIN_IDS = "999001";

const calls: Array<{ url: string; body: FormData }> = [];
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  if (init?.body instanceof FormData) {
    calls.push({ url, body: init.body });
  }
  return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}) as typeof fetch;

const dummySess = {
  id: "test-pdf-session",
  tg_chat_id: 111222,
  tg_user_id: 111222,
  plan_id: 1,
  kind: "subscription",
  status: "pending_admin",
  provider: "manual",
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
} as unknown as PaymentSessionRow;

async function main() {
  try {
    // PDF bytes -> sendDocument with check.pdf and reply_markup
    calls.length = 0;
    const pdfOk = await sendAdminPaymentReceiptToAdmins(dummySess, {
      type: "bytes",
      bytes: pdfMagic,
      mime: "application/pdf",
    });
    assert.equal(pdfOk, true, "sendAdminPaymentReceiptToAdmins returns true for PDF");
    assert.equal(calls.length, 1, "one Telegram API call for PDF");
    assert.ok(calls[0]!.url.endsWith("/sendDocument"), `PDF must use sendDocument, got ${calls[0]!.url}`);
    const pdfMarkup = calls[0]!.body.get("reply_markup");
    assert.ok(typeof pdfMarkup === "string" && pdfMarkup.includes("pok:test-pdf-session"), "PDF sendDocument must include approve reply_markup");
    assert.ok(typeof pdfMarkup === "string" && pdfMarkup.includes("pnx:test-pdf-session"), "PDF sendDocument must include reject reply_markup");
    const docEntry = calls[0]!.body.get("document");
    assert.ok(docEntry instanceof File && docEntry.name === "check.pdf", "PDF filename must be check.pdf");

    // PNG bytes -> sendPhoto with check.png and reply_markup
    calls.length = 0;
    const pngOk = await sendAdminPaymentReceiptToAdmins(dummySess, {
      type: "bytes",
      bytes: pngMagic,
      mime: "image/png",
    });
    assert.equal(pngOk, true, "sendAdminPaymentReceiptToAdmins returns true for PNG");
    assert.equal(calls.length, 1, "one Telegram API call for PNG");
    assert.ok(calls[0]!.url.endsWith("/sendPhoto"), `PNG must use sendPhoto, got ${calls[0]!.url}`);
    const pngMarkup = calls[0]!.body.get("reply_markup");
    assert.ok(typeof pngMarkup === "string" && pngMarkup.includes("pok:test-pdf-session"), "PNG sendPhoto must include reply_markup");

    console.log("adminPaymentReceiptPdf.test.ts: OK");
  } finally {
    globalThis.fetch = prevFetch;
    if (prevToken === undefined) delete process.env.TELEGRAM_BOT_TOKEN;
    else process.env.TELEGRAM_BOT_TOKEN = prevToken;
    if (prevAdminIds === undefined) delete process.env.TELEGRAM_ADMIN_IDS;
    else process.env.TELEGRAM_ADMIN_IDS = prevAdminIds;
  }
}

void main();
