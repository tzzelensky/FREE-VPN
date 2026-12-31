import { useEffect, useState } from "react";
import type { ClientPaymentMethodDto } from "../../api";
import { openExternalUrl } from "../../lib/openExternalUrl";
import type { PeriodPricingResult } from "../../lib/periodPricing";
import Card from "./Card";
import PrimaryButton from "./PrimaryButton";
import SecondaryButton from "./SecondaryButton";
import { TransferSteps } from "./TransferSteps";
import { PaymentMethodDetails } from "./PayTabWidgets";
import { useWebAppI18n } from "../../i18n/webappI18n";

export const MAX_RECEIPT_BYTES = 8 * 1024 * 1024;

export function isPdfReceiptFile(file: Pick<File, "type" | "name"> | null | undefined): boolean {
  if (!file) return false;
  if (String(file.type ?? "").toLowerCase().includes("pdf")) return true;
  return /\.pdf$/i.test(String(file.name ?? "").trim());
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    if (typeof document === "undefined") return false;
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      ta.remove();
    }
  }
}

export interface PayTabCheckoutCardProps {
  previewMode: boolean;
  busyPay: boolean;
  testIsFree: boolean;
  salesDisabledForNew: boolean;
  visibleSubscriptionsCount: number;
  starsCfg: { enabled?: boolean; discount_percent?: number; rub_per_star?: number } | null;
  payMethodTab: "stars" | "ruble";
  setPayMethodTab: (tab: "stars" | "ruble") => void;
  starsGlobalPct: number;
  starsEstimate: number;
  starsBaseRaw: number;
  finalPrice: number;
  priceBase: number;
  payProduct: "subscription" | "topup" | "white_lists" | "device_slot" | "combo";
  payIsTest: boolean;
  payDurationMonths: number;
  payPlanId: number | string;
  payTargetId: number;
  isBulkActive: boolean;
  selectedBulkSubIdsCount: number;
  bulkBaseTotalRub: number;
  subPeriodPricing: PeriodPricingResult;
  comboDiscountPercent: number;
  comboOriginalPrice: number;
  selectedComboOffer: { title?: string; eligible?: boolean } | null;
  selectedTopUpPlanTitle?: string;
  limitedSubsCount: number;
  topupTargetUnlimited: boolean;
  wlTargetBlocked: boolean;
  rubDiscountLabel?: number;
  activeDiscountPercent: number;
  giftMode: boolean;
  paymentMethods: ClientPaymentMethodDto[] | null;
  paymentUrl?: string | null;
  receiptAutoCheckEnabled?: boolean;
  pdfAutoCheckEnabled?: boolean;
  screenshotAutoCheckEnabled?: boolean;
  payPhoto: File | null;
  payPhotoPreview: string | null;
  setPayPhoto: (file: File | null) => void;
  triggerHaptic: (style?: "light" | "medium" | "heavy") => void;
  onClaimFreeTest: () => void;
  onSubmitStarsCheckout: () => void;
  onSubmitPaymentProof: () => void;
  onCopyUrl: (url: string) => void;
  onSwitchToSubscription: () => void;
}

export function PayTabCheckoutCard({
  previewMode,
  busyPay,
  testIsFree,
  salesDisabledForNew,
  visibleSubscriptionsCount,
  starsCfg,
  payMethodTab,
  setPayMethodTab,
  starsGlobalPct,
  starsEstimate,
  starsBaseRaw,
  finalPrice,
  priceBase,
  payProduct,
  payIsTest,
  payDurationMonths,
  payPlanId,
  payTargetId,
  isBulkActive,
  selectedBulkSubIdsCount,
  bulkBaseTotalRub,
  subPeriodPricing,
  comboDiscountPercent,
  comboOriginalPrice,
  selectedComboOffer,
  selectedTopUpPlanTitle,
  limitedSubsCount,
  topupTargetUnlimited,
  wlTargetBlocked,
  rubDiscountLabel,
  activeDiscountPercent,
  giftMode,
  paymentMethods,
  paymentUrl,
  receiptAutoCheckEnabled = false,
  pdfAutoCheckEnabled = false,
  screenshotAutoCheckEnabled,
  payPhoto,
  payPhotoPreview,
  setPayPhoto,
  triggerHaptic,
  onClaimFreeTest,
  onSubmitStarsCheckout,
  onSubmitPaymentProof,
  onCopyUrl,
  onSwitchToSubscription,
}: PayTabCheckoutCardProps) {
  const { t } = useWebAppI18n();
  const [amountCopied, setAmountCopied] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  const imgAutoOn = screenshotAutoCheckEnabled ?? receiptAutoCheckEnabled;
  const pdfAutoOn = pdfAutoCheckEnabled;
  const anyAutoOn = imgAutoOn || pdfAutoOn;
  const isPdfSelected = isPdfReceiptFile(payPhoto);

  useEffect(() => {
    if (!amountCopied) return;
    const timer = window.setTimeout(() => setAmountCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [amountCopied]);

  const handleSelectReceipt = (file: File | null) => {
    if (!file) {
      setFileError(null);
      setPayPhoto(null);
      return;
    }
    if (file.size > MAX_RECEIPT_BYTES) {
      setFileError(t("Файл слишком большой (макс. 8 МБ). Выберите файл меньшего размера."));
      return;
    }
    setFileError(null);
    setPayPhoto(file);
  };

  const handleCopyAmount = () => {
    triggerHaptic("light");
    void copyText(String(finalPrice)).then((ok) => {
      if (ok) setAmountCopied(true);
    });
  };

  const checkoutDisabled =
    previewMode ||
    busyPay ||
    (isBulkActive && selectedBulkSubIdsCount === 0) ||
    (salesDisabledForNew && visibleSubscriptionsCount === 0) ||
    topupTargetUnlimited ||
    wlTargetBlocked ||
    (payProduct === "device_slot" && payTargetId <= 0) ||
    (payProduct === "device_slot" && limitedSubsCount === 0) ||
    (payProduct === "white_lists" && payTargetId <= 0) ||
    (payProduct === "combo" && !selectedComboOffer) ||
    Boolean(payProduct === "combo" && selectedComboOffer && !selectedComboOffer.eligible);

  return (
    <Card className="mn-pay-checkout">
      <h3 className="mn-card-title">{testIsFree ? t("Получение") : t("Оплата")}</h3>
      {testIsFree ? (
        <>
          <p className="mn-price-total">
            {t("Итого:")} <strong>{t("Бесплатно")}</strong>
          </p>
          <p className="mn-muted">{t("Тестовая подписка активируется сразу. Ссылка придёт в чат Telegram.")}</p>
          <PrimaryButton
            fullWidth
            disabled={previewMode || busyPay || salesDisabledForNew}
            onClick={onClaimFreeTest}
            style={{ marginTop: "0.75rem" }}
          >
            {previewMode ? t("Превью — получение отключено") : busyPay ? t("Выдача…") : t("Получить")}
          </PrimaryButton>
        </>
      ) : (
        <>
          {starsCfg ? (
            <div className="mn-pay-methods-switch" role="tablist" aria-label={t("Способ оплаты")}>
              <button
                type="button"
                role="tab"
                aria-selected={payMethodTab === "stars"}
                className={`mn-pay-method-tab mn-pay-method-tab--stars${payMethodTab === "stars" ? " is-active" : ""}`}
                onClick={() => {
                  triggerHaptic("light");
                  setPayMethodTab("stars");
                }}
              >
                <span>⭐ Telegram Stars</span>
                {starsGlobalPct > 0 ? (
                  <span className="mn-pay-method-badge">−{starsGlobalPct}%</span>
                ) : (
                  <span className="mn-pay-method-badge">{t("Мгновенно")}</span>
                )}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={payMethodTab === "ruble"}
                className={`mn-pay-method-tab${payMethodTab === "ruble" ? " is-active" : ""}`}
                onClick={() => {
                  triggerHaptic("light");
                  setPayMethodTab("ruble");
                }}
              >
                <span>{t("💳 СБП и Карты")}</span>
                <span
                  className="mn-pay-method-badge"
                  style={{
                    background: "color-mix(in srgb, var(--mn-primary-solid, #3b82f6) 15%, transparent)",
                    color: "var(--mn-primary-solid, #3b82f6)",
                  }}
                >
                  {finalPrice} ₽
                </span>
              </button>
            </div>
          ) : null}

          {starsCfg && payMethodTab === "stars" ? (
            <div className="mn-stars-checkout-card">
              <div className="mn-stars-checkout-card__top">
                <span className="mn-stars-official-badge">
                  <span>⭐</span>
                  <span>Telegram Stars</span>
                </span>
                <span className="mn-stars-instant-badge">{t("⚡ Мгновенная активация")}</span>
              </div>

              <div className="mn-stars-price-hero">
                <span className="mn-stars-hero-number">
                  {starsEstimate > 0 ? `${starsEstimate} ⭐` : t("Не настроено")}
                </span>
                {starsEstimate > 0 && starsBaseRaw > starsEstimate ? (
                  <span className="mn-stars-old-number">{starsBaseRaw} ⭐</span>
                ) : null}
                {starsGlobalPct > 0 ? (
                  <span className="mn-stars-disc-tag">−{starsGlobalPct}%</span>
                ) : null}
              </div>

              {starsEstimate <= 0 ? (
                <p className="mn-stars-equiv-sub" style={{ color: "var(--mn-danger, #f87171)" }}>
                  {t("Для выбранного тарифа оплата звёздами не настроена. Выберите вкладку «СБП и Карты».")}
                </p>
              ) : (
                <div className="mn-stars-equiv-sub">
                  ≈ {finalPrice} ₽
                  {isBulkActive ? ` · ${t("{n} подп.", { n: selectedBulkSubIdsCount })}` : ""}
                  {payProduct === "subscription" && !payIsTest ? ` · ${t("{n} мес.", { n: payDurationMonths })}` : ""}
                  {payProduct === "topup" ? ` · ${selectedTopUpPlanTitle ?? t("пакет ГБ")}` : ""}
                  {payProduct === "white_lists" ? ` · ${t("Белые списки")}` : ""}
                  {payProduct === "device_slot" ? ` · ${t("Доп. устройство")}` : ""}
                  {payProduct === "combo" ? ` · ${selectedComboOffer?.title ?? t("комбо")}` : ""}
                </div>
              )}

              <div className="mn-stars-benefits-grid">
                <div className="mn-stars-benefit-item">
                  <span className="mn-stars-benefit-item__icon" aria-hidden="true">⚡</span>
                  <span className="mn-stars-benefit-item__title">{t("Мгновенно")}</span>
                  <span className="mn-stars-benefit-item__desc">{t("Выдача сразу в чат")}</span>
                </div>
                <div className="mn-stars-benefit-item">
                  <span className="mn-stars-benefit-item__icon" aria-hidden="true">🧾</span>
                  <span className="mn-stars-benefit-item__title">{t("Без чека")}</span>
                  <span className="mn-stars-benefit-item__desc">{t("Не нужно слать фото")}</span>
                </div>
                <div className="mn-stars-benefit-item">
                  <span className="mn-stars-benefit-item__icon" aria-hidden="true">🔒</span>
                  <span className="mn-stars-benefit-item__title">{t("В 1 клик")}</span>
                  <span className="mn-stars-benefit-item__desc">{t("Официально в Telegram")}</span>
                </div>
              </div>

              <button
                type="button"
                className="mn-stars-cta-btn"
                disabled={checkoutDisabled || starsEstimate <= 0}
                onClick={() => {
                  triggerHaptic("medium");
                  onSubmitStarsCheckout();
                }}
              >
                {previewMode
                  ? t("Превью — оплата отключена")
                  : busyPay
                    ? t("⏳ Создаём счёт...")
                    : isBulkActive && selectedBulkSubIdsCount === 0
                      ? t("Выберите подписки")
                      : starsEstimate <= 0
                        ? t("Оплата Stars недоступна")
                        : isBulkActive
                          ? t("⭐ Оплатить {count} подп. · {stars} ⭐", { count: selectedBulkSubIdsCount, stars: starsEstimate })
                          : t("⭐ Оплатить {stars} ⭐", { stars: starsEstimate })}
              </button>

              <p className="mn-stars-foot-hint">
                {t("Окно оплаты откроется прямо здесь — оплатите в один клик, и подписка активируется автоматически без проверки чека.")}
              </p>

              {payProduct === "device_slot" ? (
                <SecondaryButton fullWidth style={{ marginTop: "0.75rem" }} onClick={onSwitchToSubscription}>
                  {t("← Вернуться к тарифам подписки")}
                </SecondaryButton>
              ) : null}
            </div>
          ) : (
            <TransferSteps
              key={JSON.stringify([payProduct, payPlanId, payTargetId, payDurationMonths, payIsTest, giftMode, finalPrice, paymentUrl, paymentMethods])}
              methods={paymentMethods}
              hasPaymentUrl={Boolean(paymentUrl?.trim())}
              triggerHaptic={triggerHaptic}
              onPasteReceipt={previewMode ? undefined : handleSelectReceipt}
              transfer={(active) => (
                <>
                  <p className="mn-price-total">
                    {t("К переводу")}{" "}
                    {payProduct === "combo" && comboDiscountPercent > 0 ? (
                      <>
                        <s className="mn-price-old">{comboOriginalPrice} ₽</s> <strong>{finalPrice} ₽</strong>
                        <span className="mn-price-discount-tag">−{comboDiscountPercent}%</span>
                      </>
                    ) : isBulkActive && finalPrice < bulkBaseTotalRub ? (
                      <>
                        <s className="mn-price-old">{bulkBaseTotalRub} ₽</s> <strong>{finalPrice} ₽</strong>
                        <span className="mn-price-discount-tag">
                          −{Math.round(((bulkBaseTotalRub - finalPrice) / bulkBaseTotalRub) * 100)}%
                        </span>
                      </>
                    ) : !isBulkActive && payProduct === "subscription" && !payIsTest && finalPrice < subPeriodPricing.baseTotalRub ? (
                      <>
                        <s className="mn-price-old">{subPeriodPricing.baseTotalRub} ₽</s> <strong>{finalPrice} ₽</strong>
                        <span className="mn-price-discount-tag">
                          −{Math.round(((subPeriodPricing.baseTotalRub - finalPrice) / subPeriodPricing.baseTotalRub) * 100)}%
                        </span>
                      </>
                    ) : rubDiscountLabel ? (
                      <>
                        <s className="mn-price-old">{priceBase} ₽</s> <strong>{finalPrice} ₽</strong>
                        <span className="mn-price-discount-tag">−{rubDiscountLabel} ₽</span>
                      </>
                    ) : activeDiscountPercent ? (
                      <>
                        <s className="mn-price-old">{priceBase} ₽</s> <strong>{finalPrice} ₽</strong>
                        <span className="mn-price-discount-tag">−{activeDiscountPercent}%</span>
                      </>
                    ) : (
                      <strong>{finalPrice} ₽</strong>
                    )}
                    {finalPrice > 0 ? (
                      <button
                        type="button"
                        className={`mn-copy-inline-btn${amountCopied ? " is-done" : ""}`}
                        onClick={handleCopyAmount}
                      >
                        {amountCopied ? t("Скопировано ✓") : t("Копировать сумму")}
                      </button>
                    ) : null}
                  </p>
                  {payProduct === "subscription" && !payIsTest && (isBulkActive || payDurationMonths > 1) ? (
                    <div className="mn-checkout-period-info">
                      <span>
                        {isBulkActive ? `${t("Подписок: {count} шт.", { count: selectedBulkSubIdsCount })} · ` : ""}
                        {t("Срок: {months} мес.", { months: payDurationMonths })}
                      </span>
                      {subPeriodPricing.hasDiscount && (
                        <span className="mn-checkout-period-disc">{t("Скидка за период: −{percent}%", { percent: subPeriodPricing.periodDiscountPercent })}</span>
                      )}
                    </div>
                  ) : null}
                  {active ? (
                    <PaymentMethodDetails
                      active={active}
                      amountRub={finalPrice}
                      disabled={previewMode}
                      onCopy={onCopyUrl}
                    />
                  ) : (
                    <PrimaryButton
                      fullWidth
                      className={payProduct === "combo" ? "mn-combo-pay-btn" : undefined}
                      disabled={!String(paymentUrl ?? "").trim() || previewMode}
                      onClick={() => paymentUrl && openExternalUrl(paymentUrl)}
                    >
                      {payProduct === "combo" ? t("Оплатить комбо со скидкой") : t("Перейти к оплате")}
                    </PrimaryButton>
                  )}

                  <aside className="mn-transfer-note" role="note">
                    <div className="mn-transfer-note__intro">
                      <span className="mn-transfer-note__icon" aria-hidden="true">
                        <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M6 3h12v18l-3-2-3 2-3-2-3 2V3Z" />
                          <path d="M9 7h6M9 11h4" />
                        </svg>
                      </span>
                      <div>
                        <strong>{t("Сохраните чек")}</strong>
                        <p>{t("На следующем шаге прикрепите скриншот перевода или PDF из банка.")}</p>
                      </div>
                    </div>
                    {anyAutoOn && (
                      <div className="mn-transfer-note__auto">
                        <strong>
                          <svg aria-hidden="true" viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.6">
                            <circle cx="8" cy="8" r="6.2" /><path d="m5 8 2 2 4-4" />
                          </svg>
                          {t("Автоматическая выдача")}
                        </strong>
                        <p>{pdfAutoOn && imgAutoOn
                          ? t("Сверим сумму и реквизиты по скриншоту или PDF.")
                          : pdfAutoOn
                            ? t("Для автоматической проверки нужен PDF-чек.")
                            : t("Для автоматической проверки нужен скриншот.")}
                          {" "}{payProduct === "subscription" && !giftMode
                            ? t("Если данные совпадут, подписка активируется сразу.")
                            : t("Если данные совпадут, заказ будет выполнен сразу.")}
                        </p>
                      </div>
                    )}
                  </aside>
                </>
              )}
            >
              <div className="mn-upload-wrap" style={{ marginTop: "0.85rem" }}>
                {fileError ? (
                  <p className="mn-receipt-error" role="alert">
                    {fileError}
                  </p>
                ) : null}
                {!payPhoto ? (
                  <label className="mn-receipt-dropzone">
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      hidden
                      disabled={previewMode}
                      onChange={(e) => {
                        handleSelectReceipt(e.target.files?.[0] ?? null);
                        e.currentTarget.value = "";
                      }}
                    />
                    <div className="mn-receipt-dropzone__icon-circle" aria-hidden>
                      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
                        <circle cx="8.5" cy="8.5" r="1.5" />
                        <polyline points="21 15 16 10 5 21" />
                      </svg>
                    </div>
                    <div className="mn-receipt-dropzone__info">
                      <span className="mn-receipt-dropzone__cta">{t("Прикрепить чек об оплате")}</span>
                      <span className="mn-receipt-dropzone__hint">{t("Скриншот (PNG, JPG) или PDF-чек до 8 МБ")}</span>
                    </div>
                    <span className="mn-receipt-dropzone__btn-pill">{t("Выбрать")}</span>
                  </label>
                ) : (
                  <div className="mn-receipt-card">
                    <div className="mn-receipt-card__thumb">
                      {isPdfSelected ? (
                        <span className="mn-receipt-card__pdf-badge" aria-label="PDF">PDF</span>
                      ) : payPhotoPreview ? (
                        <img src={payPhotoPreview} alt={t("Превью чека")} className="mn-receipt-card__img" />
                      ) : (
                        <span className="mn-receipt-card__icon" aria-hidden>🧾</span>
                      )}
                    </div>
                    <div className="mn-receipt-card__content">
                      <div className="mn-receipt-card__filename" title={payPhoto.name}>
                        {payPhoto.name}
                      </div>
                      <div className="mn-receipt-card__meta">
                        <span className="mn-receipt-card__status-tag">
                          {isPdfSelected ? t("✓ PDF готов к отправке") : t("✓ Готов к отправке")}
                        </span>
                        <span className="mn-receipt-card__filesize">
                          {payPhoto.size >= 1024 * 1024
                            ? `${(payPhoto.size / (1024 * 1024)).toFixed(1)} ${t("МБ")}`
                            : `${(payPhoto.size / 1024).toFixed(0)} ${t("КБ")}`}
                        </span>
                      </div>
                    </div>
                    <div className="mn-receipt-card__actions">
                      <label className="mn-receipt-card__action-btn mn-receipt-card__action-btn--replace" title={t("Заменить чек")}>
                        <input
                          type="file"
                          accept="image/*,application/pdf"
                          hidden
                          disabled={previewMode}
                          onChange={(e) => {
                            if (e.target.files?.[0]) handleSelectReceipt(e.target.files[0]);
                            e.currentTarget.value = "";
                          }}
                        />
                        {t("Заменить")}
                      </label>
                      <button
                        type="button"
                        className="mn-receipt-card__action-btn mn-receipt-card__action-btn--delete"
                        onClick={() => handleSelectReceipt(null)}
                        title={t("Удалить чек")}
                        aria-label={t("Удалить")}
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <PrimaryButton
                fullWidth
                disabled={checkoutDisabled || !payPhoto}
                onClick={onSubmitPaymentProof}
                style={{ marginTop: "0.75rem" }}
                className={payProduct === "combo" ? "mn-combo-submit-btn" : undefined}
              >
                {previewMode
                  ? t("Превью — оплата отключена")
                  : busyPay
                    ? t("Отправка…")
                    : isBulkActive && selectedBulkSubIdsCount === 0
                      ? t("Выберите подписки")
                      : topupTargetUnlimited
                        ? t("Безлимит — докупка недоступна")
                        : giftMode
                          ? t("Оплатить подарок")
                          : isBulkActive
                            ? t("Отправить чек за {count} подп.", { count: selectedBulkSubIdsCount })
                            : payProduct === "combo"
                              ? t("Отправить чек за комбо")
                              : payProduct === "device_slot"
                                ? t("Отправить чек за место")
                                : t("Отправить чек на проверку")}
              </PrimaryButton>
              {payProduct === "device_slot" ? (
                <SecondaryButton fullWidth style={{ marginTop: "0.5rem" }} onClick={onSwitchToSubscription}>
                  {t("← Вернуться к тарифам подписки")}
                </SecondaryButton>
              ) : null}
            </TransferSteps>
          )}
        </>
      )}
    </Card>
  );
}
