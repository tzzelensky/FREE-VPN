import MySubModalBackdrop from "./MySubModalBackdrop";
import PrimaryButton from "./PrimaryButton";
import SecondaryButton from "./SecondaryButton";
import type { MySubTheme } from "../types";
import { useWebAppI18n } from "../../i18n/webappI18n";

type Props = {
  open: boolean;
  busy: boolean;
  theme: MySubTheme;
  needsCode?: boolean;
  code?: string;
  codeError?: string;
  onCodeChange?: (value: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
};

export default function WebAppAdminPanelModal({
  open,
  busy,
  theme,
  needsCode = false,
  code = "",
  codeError = "",
  onCodeChange,
  onConfirm,
  onCancel,
}: Props) {
  const { t } = useWebAppI18n();
  return (
    <MySubModalBackdrop open={open} theme={theme} onClose={onCancel} closeOnBackdrop={!busy}>
      <div className="mn-modal mn-modal--solid" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="mn-modal__head">
          <h2>{t("Панель управления")}</h2>
        </div>
        <div className="mn-modal__body">
          {needsCode ? (
            <>
              <p className="mn-muted" style={{ margin: "0 0 10px" }}>
                {t("Введите код из Telegram, чтобы войти в панель.")}
              </p>
              <input
                className="mn-input"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={8}
                value={code}
                disabled={busy}
                placeholder={t("Код")}
                onChange={(e) => onCodeChange?.(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && code.trim() && !busy) onConfirm();
                }}
              />
              {codeError ? (
                <p className="mn-muted" style={{ margin: "8px 0 0", color: "var(--mn-danger, #c44)" }}>
                  {codeError}
                </p>
              ) : null}
            </>
          ) : (
            <p className="mn-muted" style={{ margin: 0 }}>
              {t("Перейти в панель управления?")}
            </p>
          )}
        </div>
        <div className="mn-modal__foot mn-modal__foot--split">
          <SecondaryButton disabled={busy} onClick={onCancel}>
            {t("Нет")}
          </SecondaryButton>
          <PrimaryButton disabled={busy || (needsCode && !code.trim())} onClick={onConfirm}>
            {busy ? t("Входим…") : needsCode ? t("Подтвердить") : t("Да")}
          </PrimaryButton>
        </div>
      </div>
    </MySubModalBackdrop>
  );
}
