// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { calculatePeriodPricing } from "../lib/periodPricing";
import {
  isPdfReceiptFile,
  MAX_RECEIPT_BYTES,
  PayTabCheckoutCard,
  type PayTabCheckoutCardProps,
} from "./components/PayTabCheckoutCard";
import PaymentPhoneCard from "./components/PaymentPhoneCard";
import PaymentQrCard from "./components/PaymentQrCard";
import { POPULAR_SBP_BANKS, sbpOpenBridgeUrl } from "./components/SbpBankPickerSheet";

function makeCheckoutProps(overrides: Partial<PayTabCheckoutCardProps> = {}): PayTabCheckoutCardProps {
  return {
    previewMode: false,
    busyPay: false,
    testIsFree: false,
    salesDisabledForNew: false,
    visibleSubscriptionsCount: 1,
    starsCfg: { enabled: false },
    payMethodTab: "ruble",
    setPayMethodTab: () => {},
    starsGlobalPct: 0,
    starsEstimate: 0,
    starsBaseRaw: 0,
    finalPrice: 350,
    priceBase: 350,
    payProduct: "subscription",
    payIsTest: false,
    payDurationMonths: 1,
    payPlanId: 2,
    payTargetId: 1,
    isBulkActive: false,
    selectedBulkSubIdsCount: 0,
    bulkBaseTotalRub: 350,
    subPeriodPricing: calculatePeriodPricing(350, 1),
    comboDiscountPercent: 0,
    comboOriginalPrice: 0,
    selectedComboOffer: null,
    limitedSubsCount: 1,
    topupTargetUnlimited: false,
    wlTargetBlocked: false,
    activeDiscountPercent: 0,
    giftMode: false,
    paymentMethods: null,
    paymentUrl: "https://example.com/pay",
    receiptAutoCheckEnabled: false,
    pdfAutoCheckEnabled: false,
    screenshotAutoCheckEnabled: false,
    payPhoto: null,
    payPhotoPreview: null,
    setPayPhoto: () => {},
    triggerHaptic: () => {},
    onClaimFreeTest: () => {},
    onSubmitStarsCheckout: () => {},
    onSubmitPaymentProof: () => {},
    onCopyUrl: () => {},
    onSwitchToSubscription: () => {},
    ...overrides,
  };
}

afterEach(cleanup);

function renderStep(props: PayTabCheckoutCardProps, step: 2 | 3) {
  const view = render(<PayTabCheckoutCard {...props} />);
  fireEvent.click(view.getByRole("button", { name: "Банковский перевод" }));
  if (step === 3) fireEvent.click(view.getByRole("button", { name: /Я оплатил/ }));
  return view.container.innerHTML;
}

describe("PayTabCheckoutCard payment speedup features", () => {
  it("uses 8 MB receipt size limit and accepts images + PDF", () => {
    expect(MAX_RECEIPT_BYTES).toBe(8 * 1024 * 1024);
    const html = renderStep(makeCheckoutProps(), 3);
    expect(html).toContain('accept="image/*,application/pdf"');
    expect(html).toContain("до 8 МБ");
  });

  it("renders the amount copy button without a transfer comment", () => {
    const html = renderStep(makeCheckoutProps({ finalPrice: 350, payPlanId: 2 }), 2);
    expect(html).toContain("Копировать сумму");
    expect(html).not.toMatch(/комментари/i);
  });

  it("renders PDF preview badge and metadata when a PDF file is selected", () => {
    const pdfFile = new File(["%PDF-1.7"], "sber-receipt.pdf", { type: "application/pdf" });
    expect(isPdfReceiptFile(pdfFile)).toBe(true);
    expect(isPdfReceiptFile({ name: "photo.jpg", type: "image/jpeg" })).toBe(false);
    const html = renderStep(makeCheckoutProps({ payPhoto: pdfFile }), 3);
    expect(html).toContain("mn-receipt-card__pdf-badge");
    expect(html).toContain("sber-receipt.pdf");
    expect(html).toContain("PDF готов к отправке");
  });

  it("shows PDF-specific auto-check hint when only PDF auto-check is enabled", () => {
    const html = renderStep(makeCheckoutProps({ pdfAutoCheckEnabled: true }), 2);
    expect(html).toContain("Для автоматической проверки нужен PDF-чек.");
  });

  it("updates Stars checkout hint for in-app openInvoice", () => {
    const html = renderToStaticMarkup(
      <PayTabCheckoutCard
        {...makeCheckoutProps({
          starsCfg: { enabled: true },
          payMethodTab: "stars",
          starsEstimate: 150,
          starsBaseRaw: 150,
        })}
      />,
    );
    expect(html).toContain("Окно оплаты откроется прямо здесь");
  });
});

describe("PaymentPhoneCard", () => {
  it("renders phone and amount copy controls", () => {
    const html = renderToStaticMarkup(
      <PaymentPhoneCard phone="+79991234567" amountRub={420} bankAppsEnabled />,
    );
    expect(html).toContain("Скопировать номер");
    expect(html).toContain("Сумма: 420 ₽");
    expect(html).not.toMatch(/комментари/i);
    expect(html).toContain("Открыть приложение банка");
  });
});

describe("SbpBankPickerSheet helpers", () => {
  it("defines 5 popular bank chips", () => {
    const labels = POPULAR_SBP_BANKS.map((b) => b.label);
    expect(labels).toEqual(["Т-Банк", "Сбер", "Альфа", "ВТБ", "Озон"]);
  });

  it("includes phone and positive amount in bridge URL", () => {
    const url = sbpOpenBridgeUrl({ schema: "bank100000000004" }, "+79991234567", 499.5);
    expect(url).toContain("/api/mysub/sbp-open?");
    expect(url).toContain("bank=bank100000000004");
    expect(url).toContain("phone=%2B79991234567");
    expect(url).toContain("amount=499.5");
  });

  it("omits non-positive amount from bridge URL", () => {
    const url = sbpOpenBridgeUrl({ schema: "bank100000000004" }, "+79991234567", 0);
    expect(url).not.toContain("amount=");
  });
});

describe("PaymentQrCard", () => {
  it("renders save/share button and copy link button", () => {
    const html = renderToStaticMarkup(<PaymentQrCard url="https://qr.nspk.ru/test" onCopy={() => {}} />);
    expect(html).toContain("Сохранить / Поделиться QR");
    expect(html).toContain("Скопировать");
  });
});
