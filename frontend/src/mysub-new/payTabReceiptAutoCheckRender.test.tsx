// @vitest-environment jsdom
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach } from "vitest";
import { describe, expect, it } from "vitest";
import { calculatePeriodPricing } from "../lib/periodPricing";
import { PayTabCheckoutCard, type PayTabCheckoutCardProps } from "./components/PayTabCheckoutCard";

function makeProps(overrides: Partial<PayTabCheckoutCardProps> = {}): PayTabCheckoutCardProps {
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
    finalPrice: 275,
    priceBase: 275,
    payProduct: "subscription",
    payIsTest: false,
    payDurationMonths: 1,
    payPlanId: 1,
    payTargetId: 1,
    isBulkActive: false,
    selectedBulkSubIdsCount: 0,
    bulkBaseTotalRub: 275,
    subPeriodPricing: calculatePeriodPricing(275, 1),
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

describe("PayTabCheckoutCard receipt auto-approve notice", () => {
  it("shows auto-approve notice when receiptAutoCheckEnabled is true", () => {
    const html = renderStep(makeProps({ receiptAutoCheckEnabled: true }), 2);
    expect(html).toContain("Автоматическая выдача");
    expect(html).toContain("подписка активируется сразу");
  });

  it("hides auto-approve notice when receiptAutoCheckEnabled is false", () => {
    const html = renderStep(makeProps({ receiptAutoCheckEnabled: false }), 2);
    expect(html).not.toContain("Автоматическая выдача");
  });
});
