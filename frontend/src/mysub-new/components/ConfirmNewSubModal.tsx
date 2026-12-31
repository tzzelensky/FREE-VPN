import PrimaryButton from "./PrimaryButton";
import SecondaryButton from "./SecondaryButton";
import MySubModalBackdrop from "./MySubModalBackdrop";
import type { MySubTheme } from "../types";
import { useWebAppI18n } from "../../i18n/webappI18n";

interface Props {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  theme: MySubTheme;
}

export default function ConfirmNewSubModal({ open, onClose, onConfirm, theme }: Props) {
  const { t } = useWebAppI18n();
  return (
    <MySubModalBackdrop open={open} theme={theme} onClose={onClose}>
      <div
        className="mn-modal mn-modal--solid mn-confirm-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label={t("Оформление дополнительной подписки")}
      >
        <div className="mn-confirm-modal__hero">
          <button
            type="button"
            className="mn-instruction__close"
            onClick={onClose}
            aria-label={t("Закрыть")}
          >
            ×
          </button>
          <div className="mn-confirm-modal__icon-wrap" aria-hidden>
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </div>
          <span className="mn-instruction__kicker">{t("Новая подписка")}</span>
          <h2 className="mn-confirm-modal__title">{t("Вы хотите оформить дополнительную подписку?")}</h2>
          <p className="mn-confirm-modal__desc">
            {t("Будет создана отдельная независимая подписка со своим подключением и трафиком.")}
          </p>
        </div>
        <div className="mn-modal__foot mn-modal__foot--stack">
          <PrimaryButton
            fullWidth
            onClick={() => {
              onConfirm();
              onClose();
            }}
          >
            {t("Да, оформить подписку")}
          </PrimaryButton>
          <SecondaryButton fullWidth onClick={onClose}>
            {t("Отмена")}
          </SecondaryButton>
        </div>
      </div>
    </MySubModalBackdrop>
  );
}
