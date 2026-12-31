import { afterEach, describe, expect, it, vi } from "vitest";
import { detectMediaKindAndMime, extractReceiptViaGeminiVision } from "../../src/receiptVisionExtractor.js";
import * as geminiAi from "../../src/telegram/geminiAi.js";

describe("receiptVisionExtractor edge cases", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("detectMediaKindAndMime detects PDF, JPEG, PNG, WEBP, GIF and rejects corrupted/short headers", () => {
    expect(detectMediaKindAndMime(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).toEqual({
      kind: "pdf",
      mimeType: "application/pdf",
    });
    expect(detectMediaKindAndMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toEqual({
      kind: "image",
      mimeType: "image/jpeg",
    });
    expect(detectMediaKindAndMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]))).toEqual({
      kind: "image",
      mimeType: "image/png",
    });
    // RIFF....WEBP
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50]);
    expect(detectMediaKindAndMime(webp)).toEqual({
      kind: "image",
      mimeType: "image/webp",
    });
    // GIF89a
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
    expect(detectMediaKindAndMime(gif)).toEqual({
      kind: "image",
      mimeType: "image/gif",
    });
    // Short / invalid / RIFF without WEBP
    expect(detectMediaKindAndMime(new Uint8Array([0xff, 0xd8]))).toBeNull();
    expect(detectMediaKindAndMime(new Uint8Array([0x00, 0x01, 0x02, 0x03]))).toBeNull();
    expect(detectMediaKindAndMime(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x41, 0x56, 0x49, 0x20]))).toBeNull();
  });

  it("falls back normalizeVisionBankCode by bank_name when bank_code is unknown or missing", async () => {
    const samples: Array<[string, string]> = [
      ["СберБанк Онлайн", "sber"],
      ["Тинькофф Банк", "tbank"],
      ["Альфа-Банк", "alfa"],
      ["ВТБ Онлайн", "vtb"],
      ["Озон Банк", "ozon"],
      ["Яндекс Пэй", "yandex"],
      ["Райффайзенбанк", "raiffeisen"],
      ["Газпромбанк", "gazprombank"],
      ["Халва Совкомбанк", "sovcombank"],
      ["МТС Банк", "mts"],
      ["Система быстрых платежей НСПК", "sbp"],
      ["Неизвестный Банк XYZ", "other"],
    ];

    for (const [bankName, expectedCode] of samples) {
      vi.spyOn(geminiAi, "generateGeminiVisionJson").mockResolvedValueOnce({
        data: {
          is_receipt: true,
          bank_code: "unknown_xyz",
          bank_name: bankName,
          status_ok: true,
          amount_rub: 299,
          year: 2026,
          month: 5,
          day: 10,
          hour: 12,
          minute: 30,
        },
        rawText: "{}",
      });
      const parsed = await extractReceiptViaGeminiVision(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg");
      expect(parsed.bank, `for ${bankName}`).toBe(expectedCode);
    }
  });

  it("handles non-numeric amounts, comma strings, invalid calendar dates, and screenshot SBP fallback", async () => {
    vi.spyOn(geminiAi, "generateGeminiVisionJson").mockResolvedValueOnce({
      data: {
        is_receipt: true,
        bank_code: null,
        bank_name: null,
        status_ok: true,
        amount_rub: "499,50",
        year: 2026,
        month: 2,
        day: 30, // invalid calendar date
        hour: 14,
        minute: 10,
        recipient_phones: ["+7 (999) 123-45-67"],
        recipient_names: ["Иван П.", "12345"],
        recipient_card_last4: ["**** 4321"],
        tx_id: "A1234567890",
      },
      rawText: "{}",
    });
    const parsed = await extractReceiptViaGeminiVision(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), "image/png", {
      source: "screenshot",
    });
    expect(parsed.bank).toBe("sbp"); // fallback for screenshot with statusOk + amountRub
    expect(parsed.amountRub).toBe(499.5);
    expect(parsed.dateParts).toBeNull(); // Feb 30 rejected
    expect(parsed.recipientPhones).toEqual(["+79991234567"]);
    expect(parsed.recipientNames).toEqual(["Иван П."]);
    expect(parsed.recipientCardLast4).toEqual(["4321"]);
    expect(parsed.txId).toBe("A1234567890");
    expect(parsed.txKey).toBeTruthy();

    // Non-numeric amount -> null
    vi.spyOn(geminiAi, "generateGeminiVisionJson").mockResolvedValueOnce({
      data: {
        is_receipt: true,
        bank_code: "sber",
        status_ok: true,
        amount_rub: "бесплатно",
      },
      rawText: "{}",
    });
    const badAmt = await extractReceiptViaGeminiVision(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), "image/png");
    expect(badAmt.amountRub).toBeNull();
  });

  it("handles is_receipt: false and propagates Gemini API errors/timeouts", async () => {
    vi.spyOn(geminiAi, "generateGeminiVisionJson").mockResolvedValueOnce({
      data: {
        is_receipt: false,
        status_ok: true,
        summary: "Просто фото котика",
      },
      rawText: "{}",
    });
    const notReceipt = await extractReceiptViaGeminiVision(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg");
    expect(notReceipt.isReceipt).toBe(false);
    expect(notReceipt.statusOk).toBe(false);
    expect(notReceipt.bank).toBeNull();
    expect(notReceipt.statusReason).toContain("котика");

    vi.spyOn(geminiAi, "generateGeminiVisionJson").mockRejectedValueOnce(new Error("Gemini request timed out (25000ms)"));
    await expect(
      extractReceiptViaGeminiVision(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg"),
    ).rejects.toThrow(/timed out/);
  });
});
