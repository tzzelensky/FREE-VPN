import { useCallback, useEffect, useRef, useState } from "react";
import type { MySubWebAppController } from "../types";
import Card from "./Card";
import { useWebAppI18n } from "../../i18n/webappI18n";

export function PayTabPromoCard(props: {
  promoCodeInput: string;
  setPromoCodeInput: (v: string) => void;
  promoApplied: MySubWebAppController["promoApplied"];
  promoFeedback: MySubWebAppController["promoFeedback"];
  setPromoFeedback: MySubWebAppController["setPromoFeedback"];
  applyPromoCode: () => Promise<void>;
  busyPay: boolean;
  autoDiscountPercent: number;
  finalPrice: number;
}) {
  const {
    promoCodeInput,
    setPromoCodeInput,
    promoApplied,
    promoFeedback,
    setPromoFeedback,
    applyPromoCode,
    busyPay,
    autoDiscountPercent,
    finalPrice,
  } = props;
  const { t } = useWebAppI18n();

  const [promoShakeKey, setPromoShakeKey] = useState(0);
  const [isPromoShaking, setIsPromoShaking] = useState(false);
  const [promoErrorFading, setPromoErrorFading] = useState(false);
  const [activeErrorFeedback, setActiveErrorFeedback] = useState<{ type: "err"; text: string } | null>(null);
  const promoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const promoFadeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dismissPromoError = useCallback(
    (immediate = true) => {
      if (promoTimerRef.current) {
        clearTimeout(promoTimerRef.current);
        promoTimerRef.current = null;
      }
      if (promoFadeTimerRef.current) {
        clearTimeout(promoFadeTimerRef.current);
        promoFadeTimerRef.current = null;
      }

      if (immediate) {
        setActiveErrorFeedback(null);
        setPromoErrorFading(false);
        setIsPromoShaking(false);
        setPromoFeedback?.(null);
      } else {
        setPromoErrorFading(true);
        promoFadeTimerRef.current = setTimeout(() => {
          setActiveErrorFeedback(null);
          setPromoErrorFading(false);
          setIsPromoShaking(false);
          setPromoFeedback?.(null);
        }, 850);
      }
    },
    [setPromoFeedback],
  );

  useEffect(() => {
    if (promoFeedback?.type === "err") {
      setActiveErrorFeedback({ type: "err", text: promoFeedback.text });
      setPromoErrorFading(false);
      setIsPromoShaking(true);
      setPromoShakeKey((k) => k + 1);

      try {
        (
          window as unknown as {
            Telegram?: { WebApp?: { HapticFeedback?: { notificationOccurred?: (type: string) => void } } };
          }
        ).Telegram?.WebApp?.HapticFeedback?.notificationOccurred?.("error");
      } catch {}

      if (promoTimerRef.current) clearTimeout(promoTimerRef.current);
      if (promoFadeTimerRef.current) clearTimeout(promoFadeTimerRef.current);

      const shakeTimeout = setTimeout(() => {
        setIsPromoShaking(false);
      }, 520);

      promoTimerRef.current = setTimeout(() => {
        setPromoErrorFading(true);
        promoFadeTimerRef.current = setTimeout(() => {
          setActiveErrorFeedback(null);
          setPromoErrorFading(false);
          setIsPromoShaking(false);
          setPromoFeedback?.(null);
        }, 850);
      }, 5000);

      return () => {
        clearTimeout(shakeTimeout);
      };
    } else if (promoFeedback?.type === "ok") {
      if (promoTimerRef.current) clearTimeout(promoTimerRef.current);
      if (promoFadeTimerRef.current) clearTimeout(promoFadeTimerRef.current);
      setActiveErrorFeedback(null);
      setPromoErrorFading(false);
      setIsPromoShaking(false);
    }
  }, [promoFeedback, setPromoFeedback]);

  useEffect(() => {
    return () => {
      if (promoTimerRef.current) clearTimeout(promoTimerRef.current);
      if (promoFadeTimerRef.current) clearTimeout(promoFadeTimerRef.current);
    };
  }, []);

  const isAppliedCurrent = Boolean(
    promoApplied && promoCodeInput.trim().toUpperCase() === promoApplied.code.toUpperCase(),
  );

  const handleApplyPromo = useCallback(async () => {
    if (!promoCodeInput.trim() || busyPay || isAppliedCurrent) return;
    dismissPromoError(true);
    await applyPromoCode();
  }, [promoCodeInput, busyPay, isAppliedCurrent, dismissPromoError, applyPromoCode]);

  return (
    <Card className={`mn-pay-promo${isPromoShaking ? " is-shaking" : ""}`}>
      <div className="mn-pay-promo__header">
        <h3 className="mn-card-title">{t("Промокод на скидку")}</h3>
      </div>

      <div
        key={promoShakeKey > 0 ? `voucher-${promoShakeKey}` : "voucher-idle"}
        className={`mn-promo-voucher${activeErrorFeedback ? " is-error" : ""}${
          promoErrorFading ? " is-fading-out" : ""
        }${isPromoShaking ? " is-shaking" : ""}${isAppliedCurrent ? " is-applied" : ""}`}
      >
        <div className="mn-promo-voucher__field">
          <span className="mn-promo-voucher__icon" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              width="18"
              height="18"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z" />
              <circle cx="7" cy="7" r="1.5" fill="currentColor" stroke="none" />
            </svg>
          </span>
          <input
            className="mn-promo-voucher__input"
            value={promoCodeInput}
            onFocus={() => {
              if (activeErrorFeedback) dismissPromoError(true);
            }}
            onClick={() => {
              if (activeErrorFeedback) dismissPromoError(true);
            }}
            onChange={(e) => {
              if (activeErrorFeedback) dismissPromoError(true);
              setPromoCodeInput(e.target.value.replace(/\s+/g, "").toLocaleUpperCase("ru-RU"));
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && promoCodeInput.trim() && !busyPay && !isAppliedCurrent) {
                e.preventDefault();
                void handleApplyPromo();
              }
            }}
            placeholder={t("Промокод")}
            maxLength={40}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
          />
          {promoCodeInput ? (
            <button
              type="button"
              className="mn-promo-voucher__clear"
              onClick={() => {
                if (activeErrorFeedback) dismissPromoError(true);
                setPromoCodeInput("");
              }}
              aria-label={t("Очистить поле")}
            >
              ✕
            </button>
          ) : null}
        </div>

        <button
          type="button"
          className={`mn-promo-voucher__btn${isAppliedCurrent ? " is-applied" : ""}`}
          disabled={!promoCodeInput.trim() || busyPay || isAppliedCurrent}
          onClick={() => void handleApplyPromo()}
        >
          {isAppliedCurrent ? t("✓ Применён") : t("Применить")}
        </button>
      </div>
      {promoApplied ? (
        <div className="mn-promo-rewards">
          {promoApplied.discount_rub > 0 ? (
            <div className="mn-promo-reward-card">
              <span className="mn-promo-reward-card__label">{t("Скидка")}</span>
              <span className="mn-promo-reward-card__value">
                {promoApplied.type === "percent"
                  ? `−${promoApplied.discount_percent}%`
                  : `−${promoApplied.discount_rub} ₽`}
              </span>
              <span className="mn-promo-reward-card__hint">{t("К оплате {price} ₽", { price: finalPrice })}</span>
            </div>
          ) : null}
          {promoApplied.bonus_gb > 0 ? (
            <div className="mn-promo-reward-card mn-promo-reward-card--gift">
              <span className="mn-promo-reward-card__label">{t("Подарок")}</span>
              <span className="mn-promo-reward-card__value">+{promoApplied.bonus_gb} {t("ГБ")}</span>
              <span className="mn-promo-reward-card__hint">{t("После оплаты")}</span>
            </div>
          ) : null}
          {promoApplied.bonus_days > 0 ? (
            <div className="mn-promo-reward-card mn-promo-reward-card--gift">
              <span className="mn-promo-reward-card__label">{t("Подарок")}</span>
              <span className="mn-promo-reward-card__value">+{promoApplied.bonus_days} {t("дн.")}</span>
              <span className="mn-promo-reward-card__hint">{t("После оплаты")}</span>
            </div>
          ) : null}
          {promoApplied.discount_rub <= 0 && promoApplied.bonus_gb <= 0 && promoApplied.bonus_days <= 0 ? (
            <p className="mn-feedback ok">{t("Промокод {code} применён", { code: promoApplied.code })}</p>
          ) : null}
        </div>
      ) : autoDiscountPercent > 0 ? (
        <p className="mn-feedback ok">{t("Скидка за игру {percent}%. К оплате {price} ₽", { percent: autoDiscountPercent, price: finalPrice })}</p>
      ) : null}
      {activeErrorFeedback ? (
        <div className={`mn-promo-error-badge${promoErrorFading ? " is-fading-out" : ""}`} role="alert">
          <svg
            viewBox="0 0 24 24"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
          <span>{activeErrorFeedback.text}</span>
        </div>
      ) : promoFeedback?.type === "ok" ? (
        <div className="mn-promo-success-badge" role="status">
          <svg
            viewBox="0 0 24 24"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <polyline points="20 6 9 17 4 12" />
          </svg>
          <span>{promoFeedback.text}</span>
        </div>
      ) : null}
    </Card>
  );
}
