import { useState } from "react";
import PrimaryButton from "./PrimaryButton";
import SecondaryButton from "./SecondaryButton";
import type { MySubTheme } from "../types";
import MySubModalBackdrop from "./MySubModalBackdrop";
import { useWebAppI18n } from "../../i18n/webappI18n";

type Props = {
  open: boolean;
  onClose: () => void;
  onCopyLink?: () => void;
  copyUrl?: string;
  theme: MySubTheme;
};

const STEPS = [
  { title: "Скопируйте ссылку", text: "Кнопка ниже или круглая кнопка на главной." },
  { title: "Откройте Happ или V2Ray", text: "Подойдут также V2rayTun и V2rayBox." },
  { title: "Добавьте подписку", text: "Вставьте ссылку в поле импорта подписки." },
  { title: "Обновите список", text: "Нажмите «Обновить», чтобы подтянуть серверы." },
  { title: "Подключитесь", text: "Выберите сервер и включите VPN." },
];

export default function InstructionModal({ open, onClose, onCopyLink, copyUrl, theme }: Props) {
  const { t } = useWebAppI18n();
  const [copied, setCopied] = useState(false);

  return (
    <MySubModalBackdrop open={open} theme={theme} onClose={onClose}>
      <div
        className="mn-modal mn-modal--solid mn-instruction"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t("Инструкция по подключению")}
      >
        <div className="mn-instruction__hero">
          <button type="button" className="mn-instruction__close" onClick={onClose} aria-label={t("Закрыть")}>
            ×
          </button>
          <span className="mn-instruction__kicker">{t("Подключение")}</span>
          <h2>{t("Как добавить подписку")}</h2>
          <p>{t("Пять шагов — и VPN работает в приложении.")}</p>
        </div>
        <ol className="mn-instruction__steps">
          {STEPS.map((step, i) => (
            <li key={step.title}>
              <span className="mn-instruction__num">{i + 1}</span>
              <span>
                <strong>{t(step.title)}</strong>
                <span className="mn-instruction__step-text">{t(step.text)}</span>
              </span>
            </li>
          ))}
        </ol>
        <div className="mn-modal__foot mn-modal__foot--stack">
          {copyUrl && onCopyLink ? (
            <SecondaryButton
              fullWidth
              onClick={() => {
                onCopyLink();
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1800);
              }}
            >
              {copied ? t("Ссылка скопирована") : t("Скопировать ссылку")}
            </SecondaryButton>
          ) : null}
          <PrimaryButton fullWidth onClick={onClose}>
            {t("Понятно")}
          </PrimaryButton>
        </div>
      </div>
    </MySubModalBackdrop>
  );
}
