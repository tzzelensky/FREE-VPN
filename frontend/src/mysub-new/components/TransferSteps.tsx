import { useEffect, useRef, useState, type ReactNode } from "react";
import type { ClientPaymentMethodDto } from "../../api";
import { useWebAppI18n } from "../../i18n/webappI18n";
import { MethodMark } from "./PayTabWidgets";
import PrimaryButton from "./PrimaryButton";

type Props = {
  methods: ClientPaymentMethodDto[] | null;
  hasPaymentUrl: boolean;
  triggerHaptic: (style: "light") => void;
  onPasteReceipt?: (file: File) => void;
  transfer: (method: ClientPaymentMethodDto | null) => ReactNode;
  children: ReactNode;
};

export function TransferSteps({ methods, hasPaymentUrl, triggerHaptic, onPasteReceipt, transfer, children }: Props) {
  const { t } = useWebAppI18n();
  const [step, setStep] = useState(1);
  const [method, setMethod] = useState<ClientPaymentMethodDto | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  useEffect(() => {
    if (moved.current) heading.current?.focus();
  }, [step]);

  useEffect(() => {
    if (step !== 3 || !onPasteReceipt) return;
    const paste = (event: ClipboardEvent) => {
      for (const item of Array.from(event.clipboardData?.items ?? [])) {
        if (!item.type.startsWith("image/") && item.type !== "application/pdf") continue;
        const file = item.getAsFile();
        if (file) { onPasteReceipt(file); break; }
      }
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [step, onPasteReceipt]);

  function go(next: number) {
    triggerHaptic("light");
    moved.current = true;
    setStep(next);
  }

  return (
    <section className="mn-transfer">
      <div className="mn-transfer__bar">
        <strong>{t("Шаг {n} из 3", { n: step })}</strong>
        {step > 1 && <button type="button" onClick={() => go(step - 1)}>← {t("Назад")}</button>}
      </div>
      <div className="mn-transfer__progress" aria-hidden="true">
        {[1, 2, 3].map(n => <i key={n} className={n <= step ? "is-filled" : ""} />)}
      </div>
      <div className="mn-transfer__pane" key={step}>
        <h4 className="mn-card-title" tabIndex={-1} ref={heading}>
          {step === 1 ? t("Выберите способ оплаты") : step === 2 ? (method?.label ?? t("Банковский перевод")) : t("Прикрепите чек")}
        </h4>
        {step === 1 && (methods?.length ? (
          <div className="mn-transfer__choices">
            {methods.map(m => (
              <button type="button" key={m.id} className="mn-paymethod-chip" onClick={() => { setMethod(m); go(2); }}>
                <MethodMark method={m} small />
                <span className="mn-paymethod-chip__label">{m.label}</span>
                <span aria-hidden="true" className="mn-transfer__arrow">›</span>
              </button>
            ))}
          </div>
        ) : hasPaymentUrl ? (
          <PrimaryButton fullWidth onClick={() => go(2)}>{t("Банковский перевод")}</PrimaryButton>
        ) : <p className="mn-muted">{t("Способы оплаты пока недоступны.")}</p>)}
        {step === 2 && <>
          {transfer(method)}
          <PrimaryButton fullWidth onClick={() => go(3)}>{t("Я оплатил · Прикрепить чек")}</PrimaryButton>
        </>}
        {step === 3 && children}
      </div>
    </section>
  );
}
