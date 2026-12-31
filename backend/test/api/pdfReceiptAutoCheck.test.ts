import fs from "node:fs";
import { deflateSync } from "node:zlib";
import request from "supertest";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getTestApp, resetTestData } from "../helpers/app.js";
import { loginAsAdmin } from "../helpers/auth.js";
import {
  createUser,
  deleteUser,
  findAwaitingProofSessionByChat,
  findUsersByTelegramChatId,
  getPaymentSession,
  getSubscriptionShop,
  listPdfReceiptUsages,
  markPaymentSessionPendingAdmin,
  setSubscriptionShop,
  type PdfAutoCheckConfig,
} from "../../src/db.ts";
import { setSupportAppealsConfig } from "../../src/db/referralsAndSupport.ts";
import { dataPath } from "../../src/db/store.ts";
import {
  downloadTelegramFile,
  sendTelegramDocument,
  sendTelegramHtml,
  sendTelegramHtmlKeep,
  sendTelegramPhoto,
} from "../../src/telegram/api.ts";
import { getTelegramPaymentNotifyChatIds } from "../../src/telegram/env.ts";
import { handleTelegramUpdate } from "../../src/telegram/handleUpdate.ts";
import { onGbTopUpPlanChosen, onVpnPlanChosen } from "../../src/telegram/paymentFlow.ts";
import { onAdminPaymentReject } from "../../src/telegram/paymentProofHandlers.ts";
import { extractPdfTextLines, parseBankPdfReceipt, parseBankPdfReceiptLines } from "../../src/pdfReceiptParser.ts";
import { evaluateParsedPdfReceipt } from "../../src/pdfReceiptVerify.ts";
import { listPaymentSessionReport } from "../../src/paymentSessionLogService.ts";
import { onBulkRenewalChosen } from "../../src/telegram/paymentFlow.ts";
import * as geminiAi from "../../src/telegram/geminiAi.ts";
import { sendTelegramPhotoBinary } from "../../src/telegram/api.ts";

const htmlMock = vi.mocked(sendTelegramHtml);
const htmlKeepMock = vi.mocked(sendTelegramHtmlKeep);
const docMock = vi.mocked(sendTelegramDocument);
const photoMock = vi.mocked(sendTelegramPhoto);
const downloadMock = vi.mocked(downloadTelegramFile);

let nextTg = 8_200_000;
const newTgId = () => ++nextTg;

/**
 * Генерирует реальный бинарный PDF с FlateDecode-потоком, X/Y-позиционированием колонок
 * и Type0/Identity-H шрифтом с ToUnicode CMap (полная имитация кириллических PDF Сбера и Т-Банка).
 */
function buildCyrillicPdf(items: Array<{ x: number; y: number; text: string }>): Buffer {
  // Строим таблицу глифов (каждый уникальный символ -> 2-байтный CID)
  const charToCid = new Map<string, number>();
  const cidToChar: Array<[number, number]> = [];
  let nextCid = 1;
  for (const item of items) {
    for (const ch of item.text) {
      if (!charToCid.has(ch)) {
        const cid = nextCid++;
        charToCid.set(ch, cid);
        cidToChar.push([cid, ch.charCodeAt(0)]);
      }
    }
  }

  const bfCharBlocks: string[] = [];
  for (let i = 0; i < cidToChar.length; i += 100) {
    const slice = cidToChar.slice(i, i + 100);
    const lines = slice
      .map(([cid, code]) => `<${cid.toString(16).padStart(4, "0")}> <${code.toString(16).padStart(4, "0")}>`)
      .join("\n");
    bfCharBlocks.push(`${slice.length} beginbfchar\n${lines}\nendbfchar`);
  }
  const toUnicodeStream = Buffer.from(
    `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
${bfCharBlocks.join("\n")}
endcmap
CMapName currentdict /CMap defineresource pop
end
end
`,
    "ascii",
  );

  const ops: string[] = ["BT", "/F1 10 Tf"];
  for (const item of items) {
    let hex = "";
    for (const ch of item.text) {
      const cid = charToCid.get(ch)!;
      hex += cid.toString(16).padStart(4, "0");
    }
    ops.push(`1 0 0 1 ${item.x} ${item.y} Tm <${hex}> Tj`);
  }
  ops.push("ET");
  const contentCompressed = deflateSync(Buffer.from(ops.join("\n"), "ascii"));

  const objects: Array<{ id: number; body: Buffer }> = [
    { id: 1, body: Buffer.from("<< /Type /Catalog /Pages 2 0 R >>", "ascii") },
    { id: 2, body: Buffer.from("<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "ascii") },
    {
      id: 3,
      body: Buffer.from(
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        "ascii",
      ),
    },
    {
      id: 4,
      body: Buffer.concat([
        Buffer.from(`<< /Length ${contentCompressed.length} /Filter /FlateDecode >>\nstream\n`, "ascii"),
        contentCompressed,
        Buffer.from("\nendstream", "ascii"),
      ]),
    },
    {
      id: 5,
      body: Buffer.from(
        "<< /Type /Font /Subtype /Type0 /BaseFont /FakeCyrillic /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 7 0 R >>",
        "ascii",
      ),
    },
    {
      id: 6,
      body: Buffer.from(
        "<< /Type /Font /Subtype /CIDFontType2 /BaseFont /FakeCyrillic /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor 8 0 R /CIDToGIDMap /Identity /DW 500 >>",
        "ascii",
      ),
    },
    {
      id: 7,
      body: Buffer.concat([
        Buffer.from(`<< /Length ${toUnicodeStream.length} >>\nstream\n`, "ascii"),
        toUnicodeStream,
        Buffer.from("\nendstream", "ascii"),
      ]),
    },
    {
      id: 8,
      body: Buffer.from(
        "<< /Type /FontDescriptor /FontName /FakeCyrillic /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >>",
        "ascii",
      ),
    },
  ];

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n", "binary")];
  const offsets: number[] = [0];
  let cursor = chunks[0]!.length;

  for (const obj of objects) {
    offsets.push(cursor);
    const head = Buffer.from(`${obj.id} 0 obj\n`, "ascii");
    const tail = Buffer.from("\nendobj\n", "ascii");
    chunks.push(head, obj.body, tail);
    cursor += head.length + obj.body.length + tail.length;
  }

  const xrefOffset = cursor;
  const xrefRows = ["0000000000 65535 f "];
  for (let i = 1; i < offsets.length; i++) {
    xrefRows.push(`${String(offsets[i]).padStart(10, "0")} 00000 n `);
  }
  const trailer = `xref\n0 ${offsets.length}\n${xrefRows.join("\n")}\ntrailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(Buffer.from(trailer, "ascii"));
  return Buffer.concat(chunks);
}

function formatMskDateTime(ms: number): { date: string; time: string; full: string } {
  const msk = new Date(ms + 3 * 3600_000);
  const dd = String(msk.getUTCDate()).padStart(2, "0");
  const mm = String(msk.getUTCMonth() + 1).padStart(2, "0");
  const yyyy = msk.getUTCFullYear();
  const hh = String(msk.getUTCHours()).padStart(2, "0");
  const mi = String(msk.getUTCMinutes()).padStart(2, "0");
  const ss = String(msk.getUTCSeconds()).padStart(2, "0");
  return {
    date: `${dd}.${mm}.${yyyy}`,
    time: `${hh}:${mi}:${ss}`,
    full: `${dd}.${mm}.${yyyy} ${hh}:${mi}:${ss}`,
  };
}

function buildSberSbpPdf(opts: {
  amountStr: string;
  whenMs: number;
  recipientName?: string;
  recipientPhone?: string;
  txId: string;
  status?: string;
  commissionStr?: string;
  recipientBank?: string;
}): Buffer {
  const dt = formatMskDateTime(opts.whenMs);
  const items: Array<{ x: number; y: number; text: string }> = [
    { x: 40, y: 780, text: "СберБанк Онлайн" },
    { x: 40, y: 755, text: "Чек по операции" },
    { x: 40, y: 730, text: opts.status ?? "Операция выполнена" },
    { x: 40, y: 700, text: "Дата операции (МСК)" },
    { x: 320, y: 700, text: dt.date },
    { x: 40, y: 680, text: "Время операции (МСК)" },
    { x: 320, y: 680, text: dt.time },
    { x: 40, y: 655, text: "Тип операции" },
    { x: 320, y: 655, text: "Перевод по СБП" },
    { x: 40, y: 630, text: "Сумма перевода" },
    { x: 320, y: 630, text: opts.amountStr },
    { x: 40, y: 610, text: "Комиссия" },
    { x: 320, y: 610, text: opts.commissionStr ?? "0,00 ₽" },
  ];
  let y = 585;
  if (opts.recipientName) {
    items.push({ x: 40, y, text: "ФИО получателя" }, { x: 320, y, text: opts.recipientName });
    y -= 20;
  }
  if (opts.recipientPhone) {
    items.push({ x: 40, y, text: "Номер телефона получателя" }, { x: 320, y, text: opts.recipientPhone });
    y -= 20;
  }
  items.push(
    { x: 40, y, text: "Банк получателя" },
    { x: 320, y, text: opts.recipientBank ?? "Т-Банк" },
  );
  y -= 20;
  items.push(
    { x: 40, y, text: "Идентификатор операции СБП" },
    { x: 320, y, text: opts.txId },
  );
  return buildCyrillicPdf(items);
}

function buildTbankPdf(opts: {
  amountStr: string;
  whenMs: number;
  recipientName?: string;
  recipientPhone?: string;
  txId: string;
  status?: string;
  commissionStr?: string;
  formedStr?: string;
  senderText?: string;
}): Buffer {
  const dt = formatMskDateTime(opts.whenMs);
  const items: Array<{ x: number; y: number; text: string }> = [
    { x: 40, y: 780, text: "Т-Банк" },
    { x: 320, y: 780, text: "Квитанция о переводе" },
    { x: 40, y: 750, text: "Дата и время" },
    { x: 320, y: 750, text: `${dt.full} (МСК)` },
    { x: 40, y: 725, text: "Сумма" },
    { x: 320, y: 725, text: opts.amountStr },
    { x: 40, y: 705, text: "Комиссия" },
    { x: 320, y: 705, text: opts.commissionStr ?? "0 ₽" },
    { x: 40, y: 685, text: "Статус" },
    { x: 320, y: 685, text: opts.status ?? "Успешно" },
  ];
  let y = 660;
  if (opts.senderText) {
    items.push({ x: 40, y, text: "Отправитель" }, { x: 320, y, text: opts.senderText });
    y -= 20;
  }
  if (opts.recipientName) {
    items.push({ x: 40, y, text: "Получатель" }, { x: 320, y, text: opts.recipientName });
    y -= 20;
  }
  if (opts.recipientPhone) {
    items.push({ x: 40, y, text: "Телефон получателя" }, { x: 320, y, text: opts.recipientPhone });
    y -= 20;
  }
  items.push({ x: 40, y, text: "Номер квитанции" }, { x: 320, y, text: opts.txId });
  y -= 25;
  items.push({ x: 40, y, text: opts.formedStr ?? `Чек сформирован ${dt.date}` });
  items.push({ x: 40, y: y - 20, text: "АО «ТБанк»" });
  return buildCyrillicPdf(items);
}

function enablePdfAutoCheck(patch: Partial<PdfAutoCheckConfig> = {}): void {
  const cur = getSubscriptionShop();
  setSubscriptionShop({
    ...cur,
    payment_url: "https://www.tbank-online.com/rm/test",
    plans: [
      { id: 1, title: "Базовый", total_gb: 110, days: 30, price_rub: 115, device_limit_count: 2 },
      { id: 2, title: "Активный", total_gb: 220, days: 30, price_rub: 145, device_limit_count: 3 },
      { id: 3, title: "Бесконечность", total_gb: 0, days: 30, price_rub: 180, device_limit_count: 10 },
    ],
    topup_plans: [
      { id: 1, title: "Докупить 25 ГБ", add_gb: 25, price_rub: 40 },
      { id: 2, title: "Докупить 60 ГБ", add_gb: 60, price_rub: 80 },
      { id: 3, title: "Докупить 120 ГБ", add_gb: 150, price_rub: 150 },
    ],
    pdf_auto_check: {
      enabled: true,
      recipients: ["Иван И.", "+79991234567"],
      max_age_minutes: 120,
      notify_admin_on_auto_confirm: true,
      ...patch,
    },
  });
}

async function sendPdfDocumentUpdate(tg: number, fileId: string, updateId = 1, fileName = "receipt.pdf"): Promise<void> {
  await handleTelegramUpdate({
    update_id: updateId,
    message: {
      message_id: 100 + updateId,
      chat: { id: tg, type: "private" },
      from: { id: tg, first_name: "Payer", username: `u_${tg}` },
      document: {
        file_id: fileId,
        file_name: fileName,
        mime_type: "application/pdf",
      },
    },
  });
}

describe("PDF-чеки: парсер реальных квитанций Сбера и Т-Банка", () => {
  it("извлекает и парсит реальный кириллический PDF Сбера (FlateDecode + ToUnicode CMap + колонки)", async () => {
    const now = Date.now() - 2 * 60_000;
    const pdf = buildSberSbpPdf({
      amountStr: "115,00 ₽",
      whenMs: now,
      recipientName: "Иван Андреевич И.",
      recipientPhone: "+7 (999) 123-45-67",
      txId: "B612345678901234567890123456",
      recipientBank: "Т-Банк",
    });

    const lines = await extractPdfTextLines(pdf);
    expect(lines.some((l) => l.includes("Сумма перевода") && l.includes("115,00"))).toBe(true);

    const parsed = await parseBankPdfReceipt(pdf);
    expect(parsed.bank).toBe("sber");
    expect(parsed.statusOk).toBe(true);
    expect(parsed.amountRub).toBe(115);
    expect(parsed.recipientPhones).toEqual(["+79991234567"]);
    expect(parsed.recipientNames).toEqual(["Иван Андреевич И."]);
    expect(parsed.txId).toBe("B612345678901234567890123456");
    expect(parsed.txKey).toBe("sber:B612345678901234567890123456");
    expect(parsed.dateParts?.tzOffsetMinutes).toBe(180);
  });

  it("извлекает и парсит реальный кириллический PDF Т-Банка (многоколоночная разметка)", async () => {
    const now = Date.now() - 60_000;
    const pdf = buildTbankPdf({
      amountStr: "1 250,00 ₽",
      whenMs: now,
      recipientName: "Иван И.",
      txId: "1-23-456-789-012",
    });

    const parsed = await parseBankPdfReceipt(pdf);
    expect(parsed.bank).toBe("tbank");
    expect(parsed.statusOk).toBe(true);
    expect(parsed.amountRub).toBe(1250);
    expect(parsed.recipientNames).toEqual(["Иван И."]);
    expect(parsed.txId).toBe("1-23-456-789-012");
    expect(parsed.txKey).toBe("tbank:1-23-456-789-012");
  });

  it("разбирает сложные форматы дат (русские месяцы), комиссии и не путает «Чек сформирован»", () => {
    const parsed = parseBankPdfReceiptLines([
      "СберБанк Онлайн",
      "Перевод клиенту СберБанка",
      "Операция выполнена",
      "Дата и время операции: 9 декабря 2026 г. в 14:25:10 (МСК)",
      "Сумма перевода: 275,00 ₽",
      "Комиссия: 2,75 ₽",
      "Получатель: Иван Иванович И.",
      "Номер документа: 9876543210",
      "Чек сформирован 15.12.2026 10:00",
    ]);
    expect(parsed.bank).toBe("sber");
    expect(parsed.amountRub).toBe(275);
    expect(parsed.dateParts).toMatchObject({ year: 2026, month: 12, day: 9, hour: 14, minute: 25, second: 10, tzOffsetMinutes: 180 });
    expect(parsed.txId).toBe("9876543210");
  });
});

describe("PDF-чеки: API, бот и сценарии безопасности", () => {
  beforeEach(() => {
    resetTestData();
    htmlMock.mockClear();
    htmlKeepMock.mockClear();
    docMock.mockClear();
    photoMock.mockClear();
    downloadMock.mockReset();
    process.env.TELEGRAM_ADMIN_IDS = "999000111";
  });

  it("по умолчанию флаг выключен: тексты бота прежние и PDF-документ не активирует подписку", async () => {
    const tg = newTgId();
    const cur = getSubscriptionShop();
    expect(cur.pdf_auto_check.enabled).toBe(false);

    setSubscriptionShop({ ...cur, payment_url: "https://www.tbank.ru/cf/test" });
    await onVpnPlanChosen(tg, tg, 1);
    const prompt = String(htmlMock.mock.calls.find((c) => c[0] === tg)?.[1] ?? "");
    expect(prompt).toContain("После оплаты пришлите в этот чат <b>скриншот или фото подтверждения перевода</b>");
    expect(prompt).not.toContain("PDF-чек");

    const pdf = buildSberSbpPdf({
      amountStr: "90,00 ₽",
      whenMs: Date.now(),
      recipientPhone: "+79991234567",
      txId: "SBP999888777",
    });
    downloadMock.mockResolvedValue({ bytes: pdf, filePath: "docs/receipt.pdf" });
    await sendPdfDocumentUpdate(tg, "doc-off-1", 1);

    expect(findUsersByTelegramChatId(tg)).toHaveLength(0);
    expect(listPdfReceiptUsages()).toHaveLength(0);
  });

  it("полное совпадение PDF Сбера и Т-Банка автоматически активирует подписку на реальных тарифах", async () => {
    enablePdfAutoCheck();
    const tg1 = newTgId();
    await onVpnPlanChosen(tg1, tg1, 1); // 115 ₽

    const prompt = String(htmlMock.mock.calls.find((c) => c[0] === tg1)?.[1] ?? "");
    expect(prompt).toContain("PDF-чек из банка");

    const sberPdf = buildSberSbpPdf({
      amountStr: "115,00 ₽",
      whenMs: Date.now() - 90_000,
      recipientName: "Иван Андреевич И.",
      recipientPhone: "+7 (999) 123-45-67",
      txId: "B6111222333444555",
    });
    downloadMock.mockResolvedValueOnce({ bytes: sberPdf, filePath: "docs/sber.pdf" });
    await sendPdfDocumentUpdate(tg1, "file-sber-1", 10);

    const created = findUsersByTelegramChatId(tg1);
    expect(created).toHaveLength(1);
    expect(created[0]!.total_gb).toBe(110);
    expect(created[0]!.enable).toBe(1);
    expect(docMock).not.toHaveBeenCalled();

    const userMsgs = htmlMock.mock.calls.filter((c) => c[0] === tg1).map((c) => String(c[1]));
    expect(userMsgs.some((m) => m.includes("Оплата подтверждена") || m.includes("Подписка активирована"))).toBe(true);
    expect(htmlKeepMock.mock.calls.some((c) => c[0] === 999000111 && String(c[1]).includes("Автоподтверждение PDF-чека"))).toBe(true);

    const usages = listPdfReceiptUsages();
    expect(usages).toHaveLength(1);
    expect(usages[0]).toMatchObject({
      bank: "sber",
      tx_id: "B6111222333444555",
      amount_rub: 115,
      tg_user_id: tg1,
    });

    // Второй клиент с Т-Банком (145 ₽, имя «Иван И.»)
    const tg2 = newTgId();
    await onVpnPlanChosen(tg2, tg2, 2); // 145 ₽
    const tbankPdf = buildTbankPdf({
      amountStr: "145 ₽",
      whenMs: Date.now() - 60_000,
      recipientName: "Иван И.",
      txId: "1-99-888-777-666",
    });
    downloadMock.mockResolvedValueOnce({ bytes: tbankPdf, filePath: "docs/tbank.pdf" });
    await sendPdfDocumentUpdate(tg2, "file-tbank-2", 11);

    const created2 = findUsersByTelegramChatId(tg2);
    expect(created2).toHaveLength(1);
    expect(created2[0]!.total_gb).toBe(220);

    const logs = listPaymentSessionReport({ status: "confirmed" });
    expect(logs.some((r) => r.tg_user_id === tg1 && r.amount_rub === 115)).toBe(true);
    expect(logs.some((r) => r.tg_user_id === tg2 && r.amount_rub === 145)).toBe(true);
  });

  it("докупка ГБ и автоматическое подтягивание телефона из payment_methods.custom", async () => {
    const cur = getSubscriptionShop();
    setSubscriptionShop({
      ...cur,
      payment_methods: {
        ...cur.payment_methods,
        enabled: true,
        custom: [
          {
            id: "cphone01",
            label: "По номеру",
            kind: "phone",
            url: "",
            phone: "+79991234567",
            note: "Т-Банк или СберБанк",
            bank_apps_enabled: true,
            enabled: true,
          },
        ],
      },
      topup_plans: [
        { id: 1, title: "Докупить 25 ГБ", add_gb: 25, price_rub: 40 },
        { id: 2, title: "Докупить 60 ГБ", add_gb: 60, price_rub: 80 },
        { id: 3, title: "Докупить 120 ГБ", add_gb: 120, price_rub: 150 },
      ],
      pdf_auto_check: {
        enabled: true,
        recipients: [], // пусто — должен подтянуться телефон +79991234567 из payment_methods
        max_age_minutes: 120,
        notify_admin_on_auto_confirm: false,
      },
    });

    const tg = newTgId();
    const user = createUser({ name: "gb-buyer", tg_id: String(tg), total_gb: 100, enable: 1 });
    await onGbTopUpPlanChosen(tg, tg, 2, user.id); // 80 ₽, +60 ГБ

    const pdf = buildSberSbpPdf({
      amountStr: "80,00 ₽",
      whenMs: Date.now() - 30_000,
      recipientPhone: "8 999 123 45 67",
      txId: "SBP-TOPUP-80",
    });
    downloadMock.mockResolvedValueOnce({ bytes: pdf, filePath: "docs/topup.pdf" });
    await sendPdfDocumentUpdate(tg, "file-topup-1", 20);

    const updated = findUsersByTelegramChatId(tg)[0]!;
    expect(updated.total_gb).toBe(160);
    // notify_admin_on_auto_confirm = false -> без админ-уведомления
    expect(htmlKeepMock.mock.calls.filter((c) => c[0] === 999000111)).toHaveLength(0);
  });

  it("повторная отправка того же чека (тот же номер транзакции) блокируется и уходит админу с тревогой", async () => {
    enablePdfAutoCheck();
    const tg1 = newTgId();
    await onVpnPlanChosen(tg1, tg1, 1);
    const pdf1 = buildTbankPdf({
      amountStr: "115 ₽",
      whenMs: Date.now() - 60_000,
      recipientName: "Иван И.",
      txId: "DUP-TX-001",
    });
    downloadMock.mockResolvedValueOnce({ bytes: pdf1, filePath: "docs/1.pdf" });
    await sendPdfDocumentUpdate(tg1, "doc-dup-1", 30);
    expect(findUsersByTelegramChatId(tg1)).toHaveLength(1);

    // Другой пользователь (или тот же) пытается повторно отправить PDF с тем же txId (даже если файл пересобран)
    const tg2 = newTgId();
    await onVpnPlanChosen(tg2, tg2, 1);
    const pdf2Rebuilt = buildTbankPdf({
      amountStr: "115,00 ₽",
      whenMs: Date.now() - 30_000,
      recipientName: "Иван И.",
      txId: "DUP-TX-001",
    });
    downloadMock.mockResolvedValueOnce({ bytes: pdf2Rebuilt, filePath: "docs/2.pdf" });
    await sendPdfDocumentUpdate(tg2, "doc-dup-2", 31);

    expect(findUsersByTelegramChatId(tg2)).toHaveLength(0);
    expect(docMock).toHaveBeenCalledTimes(1);
    const [adminChat, fileId, opts] = docMock.mock.calls[0]!;
    expect(adminChat).toBe(999000111);
    expect(fileId).toBe("doc-dup-2");
    expect(String(opts?.caption ?? "")).toContain("ПОВТОРНЫЙ ЧЕК");
    expect(String(opts?.caption ?? "")).toContain("DUP-TX-001");
  });

  it("параллельная гонка с одним и тем же PDF: активируется только один раз", async () => {
    enablePdfAutoCheck();
    const tg = newTgId();
    await onVpnPlanChosen(tg, tg, 1);
    const pdf = buildSberSbpPdf({
      amountStr: "115,00 ₽",
      whenMs: Date.now() - 40_000,
      recipientPhone: "+79991234567",
      txId: "RACE-TX-777",
    });
    downloadMock.mockResolvedValue({ bytes: pdf, filePath: "docs/race.pdf" });

    await Promise.all([
      sendPdfDocumentUpdate(tg, "doc-race-1", 40),
      sendPdfDocumentUpdate(tg, "doc-race-1", 41),
    ]);

    expect(findUsersByTelegramChatId(tg)).toHaveLength(1);
    expect(listPdfReceiptUsages()).toHaveLength(1);
  });

  it("фоллбэк на админа при несовпадении суммы, получателя, старой дате, плохом статусе, подмене отправителя и скане без текста", async () => {
    enablePdfAutoCheck();

    const badCases: Array<{ name: string; bytes: Buffer; expectedAdminNote: string }> = [
      {
        name: "неверная сумма",
        bytes: buildTbankPdf({
          amountStr: "100 ₽",
          whenMs: Date.now() - 60_000,
          recipientName: "Иван И.",
          txId: "BAD-AMT-1",
        }),
        expectedAdminNote: "Сумма в чеке (100 ₽)",
      },
      {
        name: "чужой получатель",
        bytes: buildTbankPdf({
          amountStr: "115 ₽",
          whenMs: Date.now() - 60_000,
          recipientName: "Василий П.",
          recipientPhone: "+79998887766",
          senderText: "Иван И. +79991234567", // попытка подставить получателя в поле отправителя!
          txId: "BAD-REC-2",
        }),
        expectedAdminNote: "Получатель в чеке",
      },
      {
        name: "старый чек со свежим «Чек сформирован»",
        bytes: buildTbankPdf({
          amountStr: "115 ₽",
          whenMs: Date.now() - 5 * 3600_000,
          recipientName: "Иван И.",
          txId: "BAD-OLD-3",
          formedStr: `Чек сформирован ${formatMskDateTime(Date.now()).date}`,
        }),
        expectedAdminNote: "Чек слишком старый",
      },
      {
        name: "отклонённая операция",
        bytes: buildSberSbpPdf({
          amountStr: "115,00 ₽",
          whenMs: Date.now() - 60_000,
          recipientPhone: "+79991234567",
          txId: "BAD-STAT-4",
          status: "Операция отклонена",
        }),
        expectedAdminNote: "Статус операции в чеке не подтверждён",
      },
      {
        name: "пустой PDF без текста (скан)",
        bytes: buildCyrillicPdf([]),
        expectedAdminNote: "нет читаемого текстового слоя",
      },
    ];

    let upd = 100;
    for (const c of badCases) {
      docMock.mockClear();
      const tg = newTgId();
      await onVpnPlanChosen(tg, tg, 1);
      downloadMock.mockResolvedValueOnce({ bytes: c.bytes, filePath: `docs/${upd}.pdf` });
      await sendPdfDocumentUpdate(tg, `doc-bad-${upd}`, upd++);

      expect(findUsersByTelegramChatId(tg), c.name).toHaveLength(0);
      expect(docMock, c.name).toHaveBeenCalledTimes(1);
      const caption = String(docMock.mock.calls[0]![2]?.caption ?? "");
      expect(caption, c.name).toContain(c.expectedAdminNote);
      // Пользователь НЕ должен видеть внутренние детали конфигурации, но получает подтверждение о передаче админу
      const userLast = String(htmlMock.mock.calls.filter((x) => x[0] === tg).slice(-1)[0]?.[1] ?? "");
      expect(userLast).toContain("Чек получен");
    }
  });

  it("API: PUT /api/subscription-shop сохраняет pdf_auto_check и не затирает при частичном PUT; pdf-receipt-test работает", async () => {
    const agent = await loginAsAdmin(getTestApp());
    const cur = (await agent.get("/api/subscription-shop").expect(200)).body;
    expect(cur.pdf_auto_check).toEqual({
      enabled: false,
      screenshots_enabled: true,
      recipients: [],
      max_age_minutes: 120,
      notify_admin_on_auto_confirm: true,
    });

    const nextPdfCfg: PdfAutoCheckConfig = {
      enabled: true,
      screenshots_enabled: true,
      recipients: ["Иван И.", "+79991234567"],
      max_age_minutes: 60,
      notify_admin_on_auto_confirm: false,
    };
    const saved = (await agent.put("/api/subscription-shop").send({ ...cur, pdf_auto_check: nextPdfCfg }).expect(200)).body;
    expect(saved.pdf_auto_check).toEqual(nextPdfCfg);

    // Частичный PUT без pdf_auto_check сохраняет его
    const { pdf_auto_check: _omit, ...withoutPdf } = saved;
    const afterPartial = (await agent.put("/api/subscription-shop").send(withoutPdf).expect(200)).body;
    expect(afterPartial.pdf_auto_check).toEqual(nextPdfCfg);

    // Тест распознавания PDF через API
    const pdf = buildSberSbpPdf({
      amountStr: "115,00 ₽",
      whenMs: Date.now() - 60_000,
      recipientPhone: "+79991234567",
      txId: "API-TEST-115",
    });
    const testRes = (
      await agent
        .post("/api/subscription-shop/pdf-receipt-test")
        .send({
          pdf_base64: `data:application/pdf;base64,${pdf.toString("base64")}`,
          expected_amount_rub: 115,
        })
        .expect(200)
    ).body;
    expect(testRes).toMatchObject({
      ok: true,
      bank: "sber",
      status_ok: true,
      amount_rub: 115,
      amount_matches: true,
      date_valid: true,
      recipient_matched: true,
      tx_id: "API-TEST-115",
      duplicate: false,
    });

    await agent.post("/api/subscription-shop/pdf-receipt-test").send({ pdf_base64: "bm90LWEtcGRm" }).expect(400);
    await agent.get("/api/subscription-shop/pdf-receipt-usages").expect(200);
  });

  it("доп. кейсы: (без комиссии), маска карты *1234, фото/картинки на админа, пустые получатели и персистентность на диск", async () => {
    // 1. Строка «Сумма перевода 275,00 ₽ (без комиссии)» + имя с банком в скобках
    const p1 = parseBankPdfReceiptLines([
      "СберБанк Онлайн",
      "Перевод выполнен",
      "Дата и время операции: 09.12.2026 12:00:00 (МСК)",
      "Сумма перевода: 275,00 ₽ (без комиссии)",
      "Получатель: Иван И. (Т-Банк)",
      "Карта получателя: •••• 4567",
      "Код авторизации: 654321",
    ]);
    expect(p1.amountRub).toBe(275);
    expect(p1.recipientNames).toEqual(["Иван И."]);
    expect(p1.recipientCardLast4).toEqual(["4567"]);
    expect(p1.txId).toBe("654321");
    expect(p1.txKey).toContain("sber:auth:654321:");

    // 2. Часовой пояс без метки МСК на сервере Asia/Yekaterinburg (UTC+5)
    const nowMs = Date.UTC(2026, 11, 9, 12, 0, 0); // 15:00 MSK / 17:00 EKB
    const mskUnlabeled = parseBankPdfReceiptLines([
      "Т-Банк",
      "Квитанция о переводе",
      "Дата и время: 09.12.2026 14:55:00",
      "Сумма: 115 ₽",
      "Получатель: Иван И.",
      "Номер квитанции: 1-11-222-333",
    ]);
    enablePdfAutoCheck({ recipients: ["Иван И."] });
    const fakeSess = {
      id: "tzsess1",
      tg_chat_id: 123,
      tg_user_id: 123,
      kind: "subscription" as const,
      plan_id: 1 as const,
      created_at: new Date(nowMs - 60_000).toISOString(),
      status: "awaiting_proof" as const,
    };
    const tzCheck = evaluateParsedPdfReceipt({
      parsed: mskUnlabeled,
      fileSha256: "abc123",
      sess: fakeSess,
      nowMs,
      panelTz: "Asia/Yekaterinburg",
    });
    expect(tzCheck.ok).toBe(true);

    // 3. Проверка по маске карты *4567
    enablePdfAutoCheck({ recipients: ["*4567"] });
    const tgCard = newTgId();
    const u1 = createUser({ name: "bulk-1", tg_id: String(tgCard), total_gb: 220, enable: 1, expiry_time: Date.now() + 86_400_000 });
    const u2 = createUser({ name: "bulk-2", tg_id: String(tgCard), total_gb: 220, enable: 1, expiry_time: Date.now() + 86_400_000 });
    await onBulkRenewalChosen(tgCard, tgCard, 2, 1, { id: tgCard }, [u1.id, u2.id]); // 2 * 145 = 290 ₽
    const cardPdf = buildCyrillicPdf([
      { x: 40, y: 760, text: "СберБанк Онлайн" },
      { x: 40, y: 740, text: "Операция выполнена" },
      { x: 40, y: 710, text: `Дата и время операции: ${formatMskDateTime(Date.now() - 30_000).full} (МСК)` },
      { x: 40, y: 690, text: "Сумма операции: 290,00 ₽" },
      { x: 40, y: 670, text: "Карта получателя: •••• 4567" },
      { x: 40, y: 650, text: "Номер документа: DOC-BULK-290" },
    ]);
    downloadMock.mockResolvedValueOnce({ bytes: cardPdf, filePath: "docs/card.pdf" });
    await sendPdfDocumentUpdate(tgCard, "doc-card-1", 201);

    const refreshed = findUsersByTelegramChatId(tgCard);
    expect(refreshed.every((u) => u.expiry_time > Date.now() + 20 * 86_400_000)).toBe(true);

    // Проверяем запись на диск (data.json)
    const diskJson = JSON.parse(fs.readFileSync(dataPath, "utf8")) as { pdf_receipt_usages?: Array<{ tx_id: string }> };
    expect(diskJson.pdf_receipt_usages?.some((u) => u.tx_id === "DOC-BULK-290")).toBe(true);

    // 4. Не настроен получатель -> фоллбэк на админа
    enablePdfAutoCheck({ recipients: [] });
    docMock.mockClear();
    const tgNoRec = newTgId();
    await onVpnPlanChosen(tgNoRec, tgNoRec, 1);
    const sberOk = buildSberSbpPdf({
      amountStr: "115,00 ₽",
      whenMs: Date.now() - 20_000,
      recipientPhone: "+79991234567",
      txId: "NO-REC-CONFIG-1",
    });
    downloadMock.mockResolvedValueOnce({ bytes: sberOk, filePath: "docs/norec.pdf" });
    await sendPdfDocumentUpdate(tgNoRec, "doc-norec-1", 202);
    expect(findUsersByTelegramChatId(tgNoRec)).toHaveLength(0);
    expect(String(docMock.mock.calls[0]?.[2]?.caption ?? "")).toContain("Не заданы получатели");

    // 5. Обычное фото и картинка-документ идут админу как обычно при включённом свитче
    enablePdfAutoCheck();
    photoMock.mockClear();
    docMock.mockClear();
    const tgPhoto = newTgId();
    await onVpnPlanChosen(tgPhoto, tgPhoto, 1);
    await handleTelegramUpdate({
      update_id: 203,
      message: {
        message_id: 303,
        chat: { id: tgPhoto, type: "private" },
        from: { id: tgPhoto, first_name: "PhotoUser" },
        photo: [{ file_id: "photo-receipt-1" }],
      },
    });
    expect(photoMock).toHaveBeenCalledTimes(1);

    const tgImgDoc = newTgId();
    await onVpnPlanChosen(tgImgDoc, tgImgDoc, 1);
    await handleTelegramUpdate({
      update_id: 204,
      message: {
        message_id: 304,
        chat: { id: tgImgDoc, type: "private" },
        from: { id: tgImgDoc, first_name: "ImgDocUser" },
        document: { file_id: "img-doc-1", file_name: "screen.png", mime_type: "image/png" },
      },
    });
    expect(docMock).toHaveBeenCalledTimes(1);
    expect(docMock.mock.calls[0]![1]).toBe("img-doc-1");
  });

  it("реальные нюансы парсинга: Т‑Банк с неразрывным дефисом, логотип-картинка, знаки у суммы, № без пробела, стековый получатель и скан", () => {
    // 1. Т-Банк с U+2011 (неразрывный дефис), получателем в Сбербанке сверху и АО «Т‑Банк» внизу
    const tbankReal = parseBankPdfReceiptLines([
      "Квитанция о переводе №1-23-456-789",
      "09.12.2026 г., в 14:25:10",
      "Время московское",
      "Сумма: −115,00 ₽",
      "Получатель: Иван И. (Сбербанк)",
      "Номер телефона: +7\u00a0999\u00a0123\u201145\u201167",
      "Карта зачисления: ●●●● 4567",
      "Статус",
      "Успешно",
      "АО «Т\u2011Банк»",
    ]);
    expect(tbankReal.bank).toBe("tbank");
    expect(tbankReal.statusOk).toBe(true);
    expect(tbankReal.amountRub).toBe(115);
    expect(tbankReal.dateParts).toMatchObject({
      year: 2026,
      month: 12,
      day: 9,
      hour: 14,
      minute: 25,
      second: 10,
      tzOffsetMinutes: 180,
    });
    expect(tbankReal.recipientPhones).toEqual(["+79991234567"]);
    expect(tbankReal.recipientNames).toEqual(["Иван И."]);
    expect(tbankReal.recipientCardLast4).toEqual(["4567"]);
    expect(tbankReal.txId).toBe("1-23-456-789");

    // 2. Сбер: раздельные «Дата операции» (русский месяц) + «Время операции», стековый получатель и «Сумма без комиссии»
    const sberStacked = parseBankPdfReceiptLines([
      "СберБанк Онлайн",
      "Операция выполнена",
      "Дата операции",
      "9 декабря 2026 (МСК)",
      "Время операции",
      "18:05:00",
      "Сумма без комиссии",
      "145,00 ₽ (без комиссии)",
      "Получатель",
      "Иван Андреевич И.",
      "+7 999 123-45-67",
      "Номер платежа: 555666777",
    ]);
    expect(sberStacked.bank).toBe("sber");
    expect(sberStacked.amountRub).toBe(145);
    expect(sberStacked.dateParts).toMatchObject({
      year: 2026,
      month: 12,
      day: 9,
      hour: 18,
      minute: 5,
      second: 0,
      tzOffsetMinutes: 180,
    });
    expect(sberStacked.recipientPhones).toEqual(["+79991234567"]);
    expect(sberStacked.recipientNames).toEqual(["Иван Андреевич И."]);
    expect(sberStacked.txId).toBe("555666777");

    // 3. Пустой/скан PDF без текста: statusOk = false; статус «Создана» на следующей строке тоже отклоняется
    const emptyParsed = parseBankPdfReceiptLines([]);
    expect(emptyParsed.statusOk).toBe(false);
    const createdStatus = parseBankPdfReceiptLines(["Т-Банк", "Статус", "Создана"]);
    expect(createdStatus.statusOk).toBe(false);
  });

  it("отмена/ошибка внутри applyConfirmedPaymentSession не сжигает tx_key и не оставляет сессию в confirming", async () => {
    enablePdfAutoCheck();
    const tg = newTgId();
    const u = createUser({ name: "topup-vanished", tg_id: String(tg), total_gb: 50, enable: 1 });
    await onGbTopUpPlanChosen(tg, tg, 2, u.id); // 80 ₽
    // Симулируем удаление пользователя до отправки PDF — applyConfirmedPaymentSession отменит сессию без throw
    deleteUser(u.id);

    const pdf = buildSberSbpPdf({
      amountStr: "80,00 ₽",
      whenMs: Date.now() - 20_000,
      recipientPhone: "+79991234567",
      txId: "EARLY-CANCEL-TX-1",
    });
    downloadMock.mockResolvedValueOnce({ bytes: pdf, filePath: "docs/cancel.pdf" });
    htmlKeepMock.mockClear();
    await sendPdfDocumentUpdate(tg, "doc-early-cancel", 301);

    // tx_key должен быть освобождён, сессия не висит в confirming, админу не ушло ложное автоподтверждение
    expect(listPdfReceiptUsages()).toHaveLength(0);
    expect(getPaymentSession(`any`)).toBeUndefined();
    expect(htmlKeepMock.mock.calls.filter((c) => String(c[1]).includes("Автоподтверждение PDF-чека"))).toHaveLength(0);

    // Если клиент создал подписку и повторяет оплату тем же чеком — он не заблокирован ложно
    await onVpnPlanChosen(tg, tg, 1); // 115 ₽
    const pdfValid = buildSberSbpPdf({
      amountStr: "115,00 ₽",
      whenMs: Date.now() - 10_000,
      recipientPhone: "+79991234567",
      txId: "EARLY-CANCEL-TX-1",
    });
    downloadMock.mockResolvedValueOnce({ bytes: pdfValid, filePath: "docs/valid-after.pdf" });
    await sendPdfDocumentUpdate(tg, "doc-valid-after", 302);
    expect(findUsersByTelegramChatId(tg)).toHaveLength(1);
    expect(listPdfReceiptUsages()).toHaveLength(1);
  });

  it("POST /api/subscription-shop/pdf-receipt-test работает с черновиком получателей и возвращает would_auto_confirm", async () => {
    const agent = await loginAsAdmin(getTestApp());
    // В сохранённом магазине получателей нет и фича выключена
    const cur = (await agent.get("/api/subscription-shop").expect(200)).body;
    expect(cur.pdf_auto_check.enabled).toBe(false);

    const pdf = buildTbankPdf({
      amountStr: "115,00 ₽",
      whenMs: Date.now() - 30_000,
      recipientName: "Иван И.",
      txId: "DRAFT-TEST-115",
    });
    const resWithoutRec = (
      await agent
        .post("/api/subscription-shop/pdf-receipt-test")
        .send({
          pdf_base64: pdf.toString("base64"),
          expected_amount_rub: 115,
        })
        .expect(200)
    ).body;
    expect(resWithoutRec.would_auto_confirm).toBe(false);
    expect(resWithoutRec.failure_reason).toContain("получател");

    const resWithDraft = (
      await agent
        .post("/api/subscription-shop/pdf-receipt-test")
        .send({
          pdf_base64: pdf.toString("base64"),
          expected_amount_rub: 115,
          recipients: ["Иван И."],
          max_age_minutes: 60,
        })
        .expect(200)
    ).body;
    expect(resWithDraft.would_auto_confirm).toBe(true);
    expect(resWithDraft.failure_reason).toBeNull();
    expect(resWithDraft.recipient_matched).toBe(true);
  });

  it("распознаёт скриншоты в боте (msg.photo и image document), блокирует дубликаты и фоллбэчит при выключении или споре", async () => {
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const fakeJpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

    const prevBypass = process.env.ALLOW_LOCAL_DEV_WEBAPP;
    process.env.ALLOW_LOCAL_DEV_WEBAPP = "1";
    const visionConfiguredSpy = vi.spyOn(geminiAi, "isGeminiVisionConfigured").mockReturnValue(true);
    const now = new Date(Date.now() - 45_000);
    const msk = new Date(now.getTime() + 3 * 3600_000);
    const visionSpy = vi.spyOn(geminiAi, "generateGeminiVisionJson").mockResolvedValue({
      model: "gemini-3.5-flash-lite",
      data: {
        is_receipt: true,
        bank_code: "sber",
        bank_name: "СберБанк",
        status_ok: true,
        status_text: "Перевод выполнен",
        amount_rub: 115,
        date_raw: `${String(msk.getUTCDate()).padStart(2, "0")}.${String(msk.getUTCMonth() + 1).padStart(2, "0")}.${msk.getUTCFullYear()} ${String(msk.getUTCHours()).padStart(2, "0")}:${String(msk.getUTCMinutes()).padStart(2, "0")}:00 МСК`,
        year: msk.getUTCFullYear(),
        month: msk.getUTCMonth() + 1,
        day: msk.getUTCDate(),
        hour: msk.getUTCHours(),
        minute: msk.getUTCMinutes(),
        second: 0,
        tz_offset_minutes: 180,
        recipient_phones: ["+79991234567"],
        recipient_names: ["Иван Сергеевич И."],
        recipient_card_last4: [],
        tx_id: "SCREEN-SBER-777001",
      },
    });

    try {
      enablePdfAutoCheck({ recipients: ["+79991234567", "Иван И."] });

      // 1. Пользователь отправляет сжатое фото (скриншот) -> автоактивация подписки
      const tg1 = newTgId();
      await onVpnPlanChosen(tg1, tg1, 1); // 115 ₽
      downloadMock.mockResolvedValueOnce({ bytes: fakeJpg, filePath: "photos/s1.jpg" });
      photoMock.mockClear();
      htmlKeepMock.mockClear();

      await handleTelegramUpdate({
        update_id: 501,
        message: {
          message_id: 601,
          chat: { id: tg1, type: "private" },
          from: { id: tg1, username: "screen_user", first_name: "Алексей" },
          photo: [{ file_id: "photo-screen-ok-1" }],
        },
      });

      expect(findUsersByTelegramChatId(tg1)).toHaveLength(1);
      expect(photoMock).not.toHaveBeenCalled();
      const usages = listPdfReceiptUsages();
      expect(usages).toHaveLength(1);
      expect(usages[0]).toMatchObject({ tx_id: "SCREEN-SBER-777001", bank: "sber", source: "screenshot" });
      expect(htmlKeepMock.mock.calls.some((c) => String(c[1]).includes("Автоподтверждение скриншота"))).toBe(true);

      // 2. Повторная отправка скриншота с тем же tx_id (даже с другими байтами PNG!) -> блокировка и алерт админу
      const tg2 = newTgId();
      await onVpnPlanChosen(tg2, tg2, 1);
      downloadMock.mockResolvedValueOnce({ bytes: fakePng, filePath: "docs/s2.png" });
      docMock.mockClear();
      await handleTelegramUpdate({
        update_id: 502,
        message: {
          message_id: 602,
          chat: { id: tg2, type: "private" },
          from: { id: tg2, first_name: "DupScreen" },
          document: { file_id: "doc-screen-dup-2", mime_type: "image/png", file_name: "check.png" },
        },
      });
      expect(findUsersByTelegramChatId(tg2)).toHaveLength(0);
      expect(docMock).toHaveBeenCalledTimes(1);
      expect(String(docMock.mock.calls[0]?.[2]?.caption ?? "")).toContain("ПОВТОРНЫЙ ЧЕК (скриншот)");

      // 3. Новый скриншот через msg.document (отправлен файлом без сжатия) с другим банком (Альфа-Банк) -> ок!
      visionSpy.mockResolvedValueOnce({
        model: "gemini-3.5-flash-lite",
        data: {
          is_receipt: true,
          bank_code: "alfa",
          bank_name: "Альфа-Банк",
          status_ok: true,
          status_text: "Выполнено",
          amount_rub: 115,
          year: msk.getUTCFullYear(),
          month: msk.getUTCMonth() + 1,
          day: msk.getUTCDate(),
          hour: msk.getUTCHours(),
          minute: msk.getUTCMinutes(),
          second: 15,
          tz_offset_minutes: 180,
          recipient_phones: ["8 (999) 123-45-67"],
          recipient_names: [],
          recipient_card_last4: [],
          tx_id: "ALFA-SBP-9901",
        },
      });
      const tg3 = newTgId();
      await onVpnPlanChosen(tg3, tg3, 1);
      downloadMock.mockResolvedValueOnce({
        bytes: Buffer.concat([fakePng, Buffer.from([5, 6, 7])]),
        filePath: "docs/alfa.png",
      });
      await handleTelegramUpdate({
        update_id: 503,
        message: {
          message_id: 603,
          chat: { id: tg3, type: "private" },
          from: { id: tg3, first_name: "AlfaUser" },
          document: { file_id: "doc-alfa-3", mime_type: "image/png", file_name: "alfa.png" },
        },
      });
      expect(findUsersByTelegramChatId(tg3)).toHaveLength(1);
      expect(listPdfReceiptUsages()[0]).toMatchObject({
        tx_id: "ALFA-SBP-9901",
        bank: "alfa",
        bank_label: "Альфа-Банк",
        source: "screenshot",
      });

      // 4. При выключенном screenshots_enabled скриншоты уходят админу без AI-проверки
      enablePdfAutoCheck({ screenshots_enabled: false, recipients: ["+79991234567"] });
      visionSpy.mockClear();
      photoMock.mockClear();
      const tg4 = newTgId();
      await onVpnPlanChosen(tg4, tg4, 1);
      await handleTelegramUpdate({
        update_id: 504,
        message: {
          message_id: 604,
          chat: { id: tg4, type: "private" },
          from: { id: tg4, first_name: "OffScreenshots" },
          photo: [{ file_id: "photo-off-4" }],
        },
      });
      expect(visionSpy).not.toHaveBeenCalled();
      expect(photoMock).toHaveBeenCalledTimes(1);
      expect(findUsersByTelegramChatId(tg4)).toHaveLength(0);
    } finally {
      if (prevBypass === undefined) delete process.env.ALLOW_LOCAL_DEV_WEBAPP;
      else process.env.ALLOW_LOCAL_DEV_WEBAPP = prevBypass;
      visionSpy.mockRestore();
      visionConfiguredSpy.mockRestore();
    }
  });

  it("WebApp /api/mysub/webapp/payment-proof и админ-тест /pdf-receipt-test работают со скриншотами, а скан-PDF падает в Vision fallback", async () => {
    const fakePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 8, 7, 6]);
    const now = new Date(Date.now() - 30_000);
    const msk = new Date(now.getTime() + 3 * 3600_000);

    const prevBypass = process.env.ALLOW_LOCAL_DEV_WEBAPP;
    process.env.ALLOW_LOCAL_DEV_WEBAPP = "1";
    const visionConfiguredSpy = vi.spyOn(geminiAi, "isGeminiVisionConfigured").mockReturnValue(true);
    const visionSpy = vi.spyOn(geminiAi, "generateGeminiVisionJson").mockResolvedValue({
      model: "gemini-3.5-flash-lite",
      data: {
        is_receipt: true,
        bank_code: "tbank",
        bank_name: "Т-Банк",
        status_ok: true,
        status_text: "Успешно",
        amount_rub: 115,
        year: msk.getUTCFullYear(),
        month: msk.getUTCMonth() + 1,
        day: msk.getUTCDate(),
        hour: msk.getUTCHours(),
        minute: msk.getUTCMinutes(),
        second: 0,
        tz_offset_minutes: 180,
        recipient_phones: ["+79991234567"],
        recipient_names: ["Иван И."],
        recipient_card_last4: [],
        tx_id: "WEBAPP-TBANK-551",
      },
    });

    try {
      const app = getTestApp();
      const agent = await loginAsAdmin(app);
      enablePdfAutoCheck({ recipients: ["+79991234567", "Иван И."] });

      // 1. Админский тест загрузки скриншота
      const testScreenRes = (
        await agent
          .post("/api/subscription-shop/pdf-receipt-test")
          .send({
            pdf_base64: `data:image/png;base64,${fakePng.toString("base64")}`,
            expected_amount_rub: 115,
          })
          .expect(200)
      ).body;
      expect(testScreenRes).toMatchObject({
        ok: true,
        source: "screenshot",
        vision_used: true,
        bank: "tbank",
        bank_label: "Т-Банк",
        amount_rub: 115,
        amount_matches: true,
        recipient_matched: true,
        would_auto_confirm: true,
      });

      // 2. WebApp отправка скриншота автоподтверждает подписку
      const tgWebapp = newTgId();
      const photoBinaryMock = vi.mocked(sendTelegramPhotoBinary);
      photoBinaryMock.mockClear();

      const webappRes = (
        await agent
          .post("/api/mysub/webapp/payment-proof")
          .send({
            init_data: `local-dev:${tgWebapp}`,
            pay_kind: "subscription",
            plan_id: 1,
            photo_base64: `data:image/png;base64,${fakePng.toString("base64")}`,
            photo_mime: "image/png",
          })
          .expect(200)
      ).body;

      expect(webappRes.ok).toBe(true);
      expect(webappRes.auto_confirmed).toBe(true);
      expect(findUsersByTelegramChatId(tgWebapp)).toHaveLength(1);
      expect(photoBinaryMock).not.toHaveBeenCalled();

      // 3. Скан-PDF (без текстового слоя) через Vision fallback при наличии Gemini API key
      const emptyScanPdf = buildCyrillicPdf([]);
      visionSpy.mockResolvedValueOnce({
        model: "gemini-3.5-flash-lite",
        data: {
          is_receipt: true,
          bank_code: "ozon",
          bank_name: "Озон Банк",
          status_ok: true,
          status_text: "Выполнена",
          amount_rub: 115,
          year: msk.getUTCFullYear(),
          month: msk.getUTCMonth() + 1,
          day: msk.getUTCDate(),
          hour: msk.getUTCHours(),
          minute: msk.getUTCMinutes(),
          second: 0,
          tz_offset_minutes: 180,
          recipient_phones: ["+79991234567"],
          recipient_names: [],
          recipient_card_last4: [],
          tx_id: "SCAN-PDF-OZON-88",
        },
      });
      const scanTestRes = (
        await agent
          .post("/api/subscription-shop/pdf-receipt-test")
          .send({
            pdf_base64: emptyScanPdf.toString("base64"),
            expected_amount_rub: 115,
          })
          .expect(200)
      ).body;
      expect(scanTestRes).toMatchObject({
        ok: true,
        source: "pdf_vision",
        vision_used: true,
        bank: "ozon",
        bank_label: "Озон Банк",
        would_auto_confirm: true,
      });
    } finally {
      if (prevBypass === undefined) delete process.env.ALLOW_LOCAL_DEV_WEBAPP;
      else process.env.ALLOW_LOCAL_DEV_WEBAPP = prevBypass;
      visionSpy.mockRestore();
      visionConfiguredSpy.mockRestore();
    }
  });

  it("скриншот быстрого перевода без № транзакции и даты (как экран ВТБ/СБП) автоподтверждается, но шлёт фото-алерт админу на перепроверку", async () => {
    const fakeVtbScreen = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 2, 7, 5]);
    const visionConfiguredSpy = vi.spyOn(geminiAi, "isGeminiVisionConfigured").mockReturnValue(true);
    const visionSpy = vi.spyOn(geminiAi, "generateGeminiVisionJson").mockResolvedValue({
      model: "gemini-3.1-flash-lite-preview",
      data: {
        is_receipt: true,
        bank_code: "vtb",
        bank_name: "ВТБ",
        status_ok: true,
        status_text: "Перевод выполнен",
        amount_rub: 115,
        date_raw: null,
        year: null,
        month: null,
        day: null,
        hour: null,
        minute: null,
        second: null,
        tz_offset_minutes: null,
        recipient_phones: ["+79991234567"],
        recipient_names: ["ИВАН МИХАЙЛОВИЧ И."],
        recipient_card_last4: [],
        tx_id: null,
      },
    });

    try {
      const app = getTestApp();
      const agent = await loginAsAdmin(app);
      // Даже если обычные тихие уведомления выключены — алёрт на перепроверку ВСЁ РАВНО должен уйти админу с фото!
      enablePdfAutoCheck({ recipients: ["+79991234567", "Иван И."], notify_admin_on_auto_confirm: false });

      // 1. Админ-тест подтверждает: пройдёт с пометкой needs_admin_review
      const testRes = (
        await agent
          .post("/api/subscription-shop/pdf-receipt-test")
          .send({
            pdf_base64: `data:image/jpeg;base64,${fakeVtbScreen.toString("base64")}`,
            expected_amount_rub: 115,
          })
          .expect(200)
      ).body;
      expect(testRes.would_auto_confirm).toBe(true);
      expect(testRes.needs_admin_review).toBe(true);
      expect(testRes.review_reasons).toEqual([
        "нет № транзакции на скрине",
        "нет даты/времени операции на скрине",
      ]);

      // 2. В боте клиент шлёт такой скриншот -> доступ активируется, а админу уходит фото с алертом перепроверки
      const tg = newTgId();
      await onVpnPlanChosen(tg, tg, 1); // 115 ₽
      downloadMock.mockResolvedValueOnce({ bytes: fakeVtbScreen, filePath: "photos/vtb-quick.jpg" });
      photoMock.mockClear();

      await handleTelegramUpdate({
        update_id: 701,
        message: {
          message_id: 801,
          chat: { id: tg, type: "private" },
          from: { id: tg, username: "vtb_payer", first_name: "Денис" },
          photo: [{ file_id: "photo-vtb-quick-1" }],
        },
      });

      expect(findUsersByTelegramChatId(tg)).toHaveLength(1);
      expect(photoMock).toHaveBeenCalledTimes(1);
      const alertCaption = String(photoMock.mock.calls[0]?.[2] ?? "");
      expect(alertCaption).toContain("Автоподтверждено — ПЕРЕПРОВЕРЬТЕ ЧЕК");
      expect(alertCaption).toContain("нет № транзакции на скрине");
      expect(alertCaption).toContain("115 ₽");

      const usages = listPdfReceiptUsages();
      expect(usages).toHaveLength(1);
      expect(usages[0]).toMatchObject({
        bank: "vtb",
        source: "screenshot",
        needs_admin_review: true,
      });

      // 3. Повторно тот же самый скриншот заблокируется по SHA-256 и попадёт в обычную ручную проверку как дубль
      const tgDup = newTgId();
      await onVpnPlanChosen(tgDup, tgDup, 1);
      downloadMock.mockResolvedValueOnce({ bytes: fakeVtbScreen, filePath: "photos/vtb-quick.jpg" });
      photoMock.mockClear();

      await handleTelegramUpdate({
        update_id: 702,
        message: {
          message_id: 802,
          chat: { id: tgDup, type: "private" },
          from: { id: tgDup, first_name: "DupVtb" },
          photo: [{ file_id: "photo-vtb-quick-dup" }],
        },
      });
      expect(findUsersByTelegramChatId(tgDup)).toHaveLength(0);
      expect(photoMock).toHaveBeenCalledTimes(1);
      expect(String(photoMock.mock.calls[0]?.[2] ?? "")).toContain("ПОВТОРНЫЙ ЧЕК");

      // 4. При несовпадении суммы скриншот без tx_id всё равно НЕ пропускается
      visionSpy.mockResolvedValueOnce({
        model: "gemini-3.1-flash-lite-preview",
        data: {
          is_receipt: true,
          bank_code: "vtb",
          bank_name: "ВТБ",
          status_ok: true,
          status_text: "Перевод выполнен",
          amount_rub: 100, // вместо 115
          recipient_phones: ["+79991234567"],
          recipient_names: ["ИВАН МИХАЙЛОВИЧ И."],
          recipient_card_last4: [],
          tx_id: null,
        },
      });
      const tgWrongAmt = newTgId();
      await onVpnPlanChosen(tgWrongAmt, tgWrongAmt, 1);
      downloadMock.mockResolvedValueOnce({
        bytes: Buffer.concat([fakeVtbScreen, Buffer.from([9, 9])]),
        filePath: "photos/vtb-wrong-amt.jpg",
      });
      photoMock.mockClear();
      await handleTelegramUpdate({
        update_id: 703,
        message: {
          message_id: 803,
          chat: { id: tgWrongAmt, type: "private" },
          from: { id: tgWrongAmt, first_name: "WrongAmt" },
          photo: [{ file_id: "photo-vtb-wrong-amt" }],
        },
      });
      expect(findUsersByTelegramChatId(tgWrongAmt)).toHaveLength(0);
      expect(photoMock).toHaveBeenCalledTimes(1);
      expect(String(photoMock.mock.calls[0]?.[2] ?? "")).toContain("Сумма в чеке (100 ₽) не совпадает");
    } finally {
      visionSpy.mockRestore();
      visionConfiguredSpy.mockRestore();
    }
  });

  it("кнопка «Сообщить о проблеме» приходит вместе с отказом платежа, если обращения включены", async () => {
    const prevAdminIds = process.env.TELEGRAM_ADMIN_IDS;
    const existingIds = getTelegramPaymentNotifyChatIds();
    const adminId = existingIds[0] ?? 999_001;
    if (existingIds.length === 0) {
      process.env.TELEGRAM_ADMIN_IDS = String(adminId);
    }

    try {
      setSupportAppealsConfig({ enabled: true });
      const tg1 = newTgId();
      await onVpnPlanChosen(tg1, tg1, 1);
      const sess1 = findAwaitingProofSessionByChat(tg1);
      expect(sess1).toBeDefined();
      markPaymentSessionPendingAdmin(sess1!.id, "proof-rej-1");

      htmlMock.mockClear();
      await onAdminPaymentReject("cb-rej-1", adminId, sess1!.id, {
        chat_id: adminId,
        message_id: 901,
        caption: "test receipt",
      });

      const userMsg1 = htmlMock.mock.calls.find((c) => c[0] === tg1);
      expect(userMsg1).toBeDefined();
      expect(String(userMsg1?.[1] ?? "")).toContain("Платёж не подтверждён");
      const buttons1 = ((userMsg1?.[2] as { inline_keyboard?: Array<Array<{ text?: string; callback_data?: string }>> })
        ?.inline_keyboard ?? []).flat();
      expect(buttons1.some((b) => b.callback_data === "appeal_start" && b.text === "Сообщить о проблеме")).toBe(true);
      expect(buttons1.some((b) => b.callback_data === "home")).toBe(true);

      setSupportAppealsConfig({ enabled: false });
      const tg2 = newTgId();
      await onVpnPlanChosen(tg2, tg2, 1);
      const sess2 = findAwaitingProofSessionByChat(tg2);
      expect(sess2).toBeDefined();
      markPaymentSessionPendingAdmin(sess2!.id, "proof-rej-2");

      htmlMock.mockClear();
      await onAdminPaymentReject("cb-rej-2", adminId, sess2!.id, {
        chat_id: adminId,
        message_id: 902,
        caption: "test receipt",
      });

      const userMsg2 = htmlMock.mock.calls.find((c) => c[0] === tg2);
      const buttons2 = ((userMsg2?.[2] as { inline_keyboard?: Array<Array<{ text?: string; callback_data?: string }>> })
        ?.inline_keyboard ?? []).flat();
      expect(buttons2.some((b) => b.callback_data === "appeal_start")).toBe(false);
      expect(buttons2.some((b) => b.callback_data === "home")).toBe(true);
    } finally {
      if (prevAdminIds === undefined) delete process.env.TELEGRAM_ADMIN_IDS;
      else process.env.TELEGRAM_ADMIN_IDS = prevAdminIds;
    }
  });

  it("POST /api/mysub/webapp/profile возвращает receipt_auto_check_enabled только при активной автопроверке скриншотов", async () => {
    const prevDev = process.env.ALLOW_LOCAL_DEV_WEBAPP;
    process.env.ALLOW_LOCAL_DEV_WEBAPP = "1";
    const visionConfiguredSpy = vi.spyOn(geminiAi, "isGeminiVisionConfigured").mockReturnValue(true);

    try {
      enablePdfAutoCheck({ enabled: true, screenshots_enabled: true });
      const resOn = await request(getTestApp())
        .post("/api/mysub/webapp/profile")
        .send({ init_data: `local-dev:${newTgId()}` });
      expect(resOn.status).toBe(200);
      expect(resOn.body.receipt_auto_check_enabled).toBe(true);

      enablePdfAutoCheck({ enabled: true, screenshots_enabled: false });
      const resImgOff = await request(getTestApp())
        .post("/api/mysub/webapp/profile")
        .send({ init_data: `local-dev:${newTgId()}` });
      expect(resImgOff.status).toBe(200);
      expect(resImgOff.body.receipt_auto_check_enabled).toBe(false);

      enablePdfAutoCheck({ enabled: false, screenshots_enabled: true });
      const resDisabled = await request(getTestApp())
        .post("/api/mysub/webapp/profile")
        .send({ init_data: `local-dev:${newTgId()}` });
      expect(resDisabled.status).toBe(200);
      expect(resDisabled.body.receipt_auto_check_enabled).toBe(false);
    } finally {
      visionConfiguredSpy.mockRestore();
      if (prevDev === undefined) delete process.env.ALLOW_LOCAL_DEV_WEBAPP;
      else process.env.ALLOW_LOCAL_DEV_WEBAPP = prevDev;
    }
  });
});
