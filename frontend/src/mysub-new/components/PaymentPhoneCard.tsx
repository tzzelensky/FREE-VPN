import { useEffect, useState } from "react";
import { formatPaymentPhone } from "../../lib/shopPaymentMethods";
import SbpBankPickerSheet from "./SbpBankPickerSheet";
import { useWebAppI18n } from "../../i18n/webappI18n";

type Props = {
  phone: string;
  note?: string;
  amountRub: number;
  bankAppsEnabled?: boolean;
};

type CopyField = "phone" | "amount";

function hapticLight(): void {
  try {
    (window as unknown as { Telegram?: { WebApp?: { HapticFeedback?: { impactOccurred: (s: string) => void } } } })
      ?.Telegram?.WebApp?.HapticFeedback?.impactOccurred?.("light");
  } catch {
    /* ignore */
  }
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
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

export default function PaymentPhoneCard({ phone, note, amountRub, bankAppsEnabled = false }: Props) {
  const { t } = useWebAppI18n();
  const [copied, setCopied] = useState<{ field: CopyField; status: "ok" | "err" } | null>(null);
  const [bankOpen, setBankOpen] = useState(false);
  const display = formatPaymentPhone(phone) || phone;

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(null), 2200);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const handleCopy = (field: CopyField, value: string) => {
    hapticLight();
    void copyToClipboard(value).then((ok) => setCopied({ field, status: ok ? "ok" : "err" }));
  };

  const phoneState = copied?.field === "phone" ? copied.status : "idle";
  const amountState = copied?.field === "amount" ? copied.status : "idle";

  return (
    <div className="mn-phonepay">
      <div className="mn-phonepay__card">
        <span className="mn-phonepay__icon" aria-hidden>
          <svg viewBox="0 0 24 24">
            <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
            <path d="M11 18.2h2" />
          </svg>
        </span>
        <div className="mn-phonepay__body">
          <span className="mn-phonepay__caption">{t("Номер для перевода")}</span>
          <span className="mn-phonepay__number">{display}</span>
          {note ? <span className="mn-phonepay__note">{note}</span> : null}
        </div>
      </div>
      <button
        type="button"
        className={`mn-phonepay__copy${phoneState === "ok" ? " is-done" : ""}`}
        onClick={() => handleCopy("phone", phone)}
      >
        {phoneState === "ok"
          ? t("Скопировано ✓")
          : phoneState === "err"
            ? t("Не удалось — скопируйте вручную")
            : t("Скопировать номер")}
      </button>
      {amountRub > 0 ? (
        <button
          type="button"
          className={`mn-phonepay__quick-btn${amountState === "ok" ? " is-done" : ""}`}
          onClick={() => handleCopy("amount", String(amountRub))}
        >
          {amountState === "ok"
            ? t("Скопировано ✓")
            : amountState === "err"
              ? t("Ошибка копирования")
              : t("Сумма: {amount} ₽", { amount: amountRub })}
        </button>
      ) : null}
      {bankAppsEnabled ? (
        <button type="button" className="mn-phonepay__banks" onClick={() => setBankOpen(true)}>
          {t("Открыть приложение банка")}
        </button>
      ) : null}
      <p className="mn-paymethods__hint">
        {t("Переведите {amount}\u00a0₽ по этому номеру в приложении банка и вернитесь сюда, чтобы прикрепить чек.", { amount: amountRub })}
      </p>
      {bankAppsEnabled ? (
        <SbpBankPickerSheet open={bankOpen} phone={phone} amount={amountRub} onClose={() => setBankOpen(false)} />
      ) : null}
    </div>
  );
}
