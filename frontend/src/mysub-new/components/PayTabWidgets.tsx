import { lazy, Suspense, useLayoutEffect, useRef, useState } from "react";
import type { ClientPaymentMethodDto, MySubGiftSubscriptionDto } from "../../api";
import { clientPaymentBrand, clientPaymentKind } from "../../lib/shopPaymentMethods";
import { openExternalUrl } from "../../lib/openExternalUrl";
import { cachedWebAppLanguage, useWebAppI18n, webappT } from "../../i18n/webappI18n";
import { dateLocaleForLang } from "../../i18n/types";
import PaymentPhoneCard from "./PaymentPhoneCard";

export function giftPeriodLabel(months: number): string {
  if (months === 1) return webappT("1 месяц");
  if (months === 3) return webappT("3 месяца");
  if (months === 6) return webappT("6 месяцев");
  if (months === 12) return webappT("12 месяцев");
  return webappT("{n} мес.", { n: months });
}

export function shareGiftLink(gift: MySubGiftSubscriptionDto, brandName?: string) {
  const link = gift.claim_link || `gift_${gift.token}`;
  const brand = String(brandName ?? "").trim() || "VPN";
  const text = webappT("🎁 Тебе подарок — подписка {brand} ({plan}, {period})! Открой ссылку и активируй.", {
    brand,
    plan: gift.plan_title,
    period: giftPeriodLabel(gift.duration_months),
  });
  const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(text)}`;
  const tgWebApp = (window as unknown as { Telegram?: { WebApp?: { openTelegramLink?: (url: string) => void } } }).Telegram?.WebApp;
  if (tgWebApp?.openTelegramLink) tgWebApp.openTelegramLink(shareUrl);
  else window.open(shareUrl, "_blank", "noopener,noreferrer");
}

const PaymentQrCard = lazy(() => import("../components/PaymentQrCard"));

export function formatPlanMeta(
  p: { total_gb: number; days: number },
  devices?: number | null,
): string {
  const gb = p.total_gb > 0 ? webappT("{gb} ГБ", { gb: p.total_gb }) : webappT("безлимит");
  const base = `${gb} · ${webappT("{days} дн.", { days: p.days })}`;
  const n = devices != null ? Math.floor(Number(devices)) : 0;
  if (n < 1) return base;
  return `${base} · ${webappT("{n} устр.", { n })}`;
}

export function formatTopUpMeta(p: { add_gb: number }): string {
  return `+${p.add_gb} ${webappT("ГБ")}`;
}

export function priceCardProps(
  priceRub: number,
  activeDiscountPercent: number,
  discountedPriceForPlan: (priceRub: number) => number,
  discountRubLabel?: number,
) {
  const discounted = discountedPriceForPlan(priceRub);
  if (discounted >= priceRub && !activeDiscountPercent) return { price: `${priceRub} ₽` };
  if (discounted < priceRub) {
    return {
      price: `${discounted} ₽`,
      oldPrice: `${priceRub} ₽`,
      discountPercent: discountRubLabel && discountRubLabel > 0 ? undefined : activeDiscountPercent || undefined,
    };
  }
  return { price: `${priceRub} ₽` };
}

export function PlanArt({ kind }: { kind: "shield" | "crown" | "gb" | "list" }) {
  if (kind === "crown") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 16.5 6.2 8l3.3 4L12 6l2.5 6 3.3-4 2.2 8.5z" />
        <path d="M5 19h14" />
      </svg>
    );
  }
  if (kind === "gb") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3v12" />
        <path d="M7 11l5 5 5-5" />
        <path d="M5 20h14" />
      </svg>
    );
  }
  if (kind === "list") {
    return (
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M12 3 20 7v6c0 4.5-3.2 7.4-8 9-4.8-1.6-8-4.5-8-9V7z" />
        <path d="M9 12.2 11 14l4.2-4.5" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3 20 6.5v6.2c0 4.2-3 7-8 8.8-5-1.8-8-4.6-8-8.8V6.5z" />
      <path d="M12.4 8.2 9.2 13h2.2l-.6 3.6 3.6-5.2h-2.2z" />
    </svg>
  );
}

export function planArtKind(index: number): "shield" | "crown" {
  return index >= 2 ? "crown" : "shield";
}

export function formatUntil(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString(dateLocaleForLang(cachedWebAppLanguage()));
}

export type SegOption = { id: string; label: string; disabled?: boolean };

export function PaySegment({
  options,
  value,
  onChange,
}: {
  options: SegOption[];
  value: string;
  onChange: (id: string) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const btnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [pill, setPill] = useState({ x: 0, w: 0 });

  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    const idx = Math.max(0, options.findIndex((o) => o.id === value));
    const btn = btnRefs.current[idx];
    if (!wrap || !btn) return;
    const sync = () => {
      const wr = wrap.getBoundingClientRect();
      const br = btn.getBoundingClientRect();
      setPill({ x: br.left - wr.left, w: br.width });
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [options, value]);

  return (
    <div className="mn-pay-seg" ref={wrapRef} role="tablist">
      <span className="mn-pay-seg__pill" style={{ width: pill.w, transform: `translateX(${pill.x}px)` }} aria-hidden />
      {options.map((opt, i) => (
        <button
          key={opt.id}
          ref={(el) => {
            btnRefs.current[i] = el;
          }}
          type="button"
          role="tab"
          aria-selected={value === opt.id}
          disabled={opt.disabled}
          className={value === opt.id ? "is-active" : ""}
          onClick={() => onChange(opt.id)}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

export function MethodMark({ method, small }: { method: ClientPaymentMethodDto; small?: boolean }) {
  const brand = clientPaymentBrand(method);
  const cls = `mn-bank-mark mn-bank-mark--${brand}${small ? " mn-bank-mark--sm" : ""}`;
  if (brand === "sber") {
    return (
      <span className={cls} aria-hidden>
        <svg viewBox="0 0 24 24">
          <path d="M20 8.2A9 9 0 1 1 17.6 5" />
          <path d="M7.6 11.6 11 15l8.6-8.6" />
        </svg>
      </span>
    );
  }
  if (brand === "custom" && clientPaymentKind(method) === "phone") {
    return (
      <span className={`mn-bank-mark mn-bank-mark--phone${small ? " mn-bank-mark--sm" : ""}`} aria-hidden>
        <svg viewBox="0 0 24 24">
          <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
          <path d="M11 18.2h2" />
        </svg>
      </span>
    );
  }
  if (brand === "qr" || (brand === "custom" && clientPaymentKind(method) === "qr")) {
    return (
      <span className={`mn-bank-mark mn-bank-mark--qr${small ? " mn-bank-mark--sm" : ""}`} aria-hidden>
        <svg viewBox="0 0 24 24">
          <rect x="4" y="4" width="6" height="6" rx="1" />
          <rect x="14" y="4" width="6" height="6" rx="1" />
          <rect x="4" y="14" width="6" height="6" rx="1" />
          <path d="M14 14h2.5v2.5H14zM17.5 17.5H20V20h-2.5z" />
        </svg>
      </span>
    );
  }
  return (
    <span className={cls} aria-hidden>
      {brand === "tbank" ? "Т" : (method.label.trim()[0] ?? "₽").toUpperCase()}
    </span>
  );
}

export function payPageHint(method: ClientPaymentMethodDto): string {
  const brand = clientPaymentBrand(method);
  if (brand === "tbank") return webappT("Откроется страница T-Банка.");
  if (brand === "sber") return webappT("Откроется страница Сбера.");
  return webappT("Откроется страница оплаты «{label}».", { label: method.label });
}

export function PaymentMethodDetails({
  active,
  amountRub,
  disabled,
  onCopy,
}: {
  active: ClientPaymentMethodDto;
  amountRub: number;
  disabled: boolean;
  onCopy: (url: string) => void;
}) {
  const { t } = useWebAppI18n();
  const brand = clientPaymentBrand(active);

  return (
    <div className="mn-paymethods">
      {clientPaymentKind(active) === "phone" ? (
        <PaymentPhoneCard
          phone={active.phone ?? ""}
          note={active.note}
          amountRub={amountRub}
          bankAppsEnabled={active.bank_apps_enabled === true}
        />
      ) : clientPaymentKind(active) === "qr" ? (
        <>
          {brand === "custom" ? <p className="mn-paymethods__caption">{active.label}</p> : null}
          <Suspense fallback={null}>
            <PaymentQrCard url={active.url} onCopy={onCopy} />
          </Suspense>
        </>
      ) : (
        <>
          <button
            type="button"
            className={`mn-bank-btn mn-bank-btn--${brand}`}
            disabled={disabled}
            onClick={() => openExternalUrl(active.url)}
          >
            <MethodMark method={active} />
            <span className="mn-bank-btn__text">
              {brand === "custom" ? t("Оплатить: {label}", { label: active.label }) : t("Оплатить через {label}", { label: active.label })}
            </span>
            <span className="mn-bank-btn__arrow" aria-hidden>
              →
            </span>
          </button>
          <p className="mn-paymethods__hint">
            {payPageHint(active)}{" "}
            {t("Переведите {amount}\u00a0₽ и вернитесь сюда, чтобы прикрепить чек.", { amount: amountRub })}
          </p>
        </>
      )}
    </div>
  );
}

