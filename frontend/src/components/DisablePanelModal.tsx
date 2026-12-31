import { useEffect, useRef, useState, type KeyboardEvent, type ClipboardEvent } from "react";
import AdminModalBackdrop from "./AdminModalBackdrop";
import { confirmPanelDisable, requestPanelDisableCode } from "../api";
import { invalidatePublicSiteMetaCache } from "../usePublicSiteMeta";
import { useAdminI18n } from "../i18n/adminI18n";

type Props = {
  open: boolean;
  onClose: () => void;
  panelAccessPath?: string;
  onSuccess: () => void;
};

export default function DisablePanelModal({
  open,
  onClose,
  onSuccess,
}: Props) {
  const { t } = useAdminI18n();
  const [step, setStep] = useState<1 | 2>(1);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [digits, setDigits] = useState<string[]>(["", "", "", ""]);
  const [timeLeft, setTimeLeft] = useState(30);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const digitRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    setStep(1);
    setPassword("");
    setShowPassword(false);
    setDigits(["", "", "", ""]);
    setTimeLeft(30);
    setBusy(false);
    setError(null);
  }, [open]);

  useEffect(() => {
    if (!open || step !== 2 || timeLeft <= 0) return;
    const timer = window.setInterval(() => {
      setTimeLeft((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open, step, timeLeft]);

  useEffect(() => {
    if (step === 2 && open) {
      window.setTimeout(() => {
        digitRefs.current[0]?.focus();
      }, 80);
    }
  }, [step, open]);

  if (!open) return null;

  async function handleRequestCode() {
    if (!password.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await requestPanelDisableCode(password.trim());
      if (res.ok) {
        setStep(2);
        setTimeLeft(res.expires_in_seconds || 30);
        setDigits(["", "", "", ""]);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes("invalid_password")) {
        setError(t("Неверный пароль администратора."));
      } else if (msg.includes("no_panel_access_path")) {
        setError(t("Сначала укажите секретное слово доступа в настройках безопасности!"));
      } else if (msg.includes("no_telegram_admin")) {
        setError(t("Для отправки кода укажите токен бота и Telegram Admin ID в настройках."));
      } else if (msg.includes("tg_send_failed")) {
        setError(t("Не удалось отправить сообщение в Telegram. Проверьте подключение бота."));
      } else if (msg.includes("already_disabled")) {
        setError(t("Панель уже находится в режиме изоляции."));
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirm(codeToSubmit?: string) {
    const fullCode = codeToSubmit ?? digits.join("");
    if (fullCode.length !== 4 || busy || timeLeft <= 0) return;
    setBusy(true);
    setError(null);
    try {
      const res = await confirmPanelDisable(fullCode);
      if (res.ok) {
        invalidatePublicSiteMetaCache();
        onSuccess();
        onClose();
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes("code_expired")) {
        setError(t("Время действия кода (30 секунд) истекло. Запросите код заново."));
      } else if (msg.includes("code_invalid")) {
        setError(t("Неверный код подтверждения. Проверьте цифры."));
        setDigits(["", "", "", ""]);
        digitRefs.current[0]?.focus();
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  function handleDigitChange(index: number, val: string) {
    const char = val.replace(/\D/g, "").slice(-1);
    const next = [...digits];
    next[index] = char;
    setDigits(next);
    if (char && index < 3) {
      digitRefs.current[index + 1]?.focus();
    }
    if (char && index === 3 && next.every((d) => d.length === 1)) {
      void handleConfirm(next.join(""));
    }
  }

  function handleDigitKeyDown(index: number, e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Backspace") {
      if (!digits[index] && index > 0) {
        e.preventDefault();
        const next = [...digits];
        next[index - 1] = "";
        setDigits(next);
        digitRefs.current[index - 1]?.focus();
      }
    } else if (e.key === "ArrowLeft" && index > 0) {
      e.preventDefault();
      digitRefs.current[index - 1]?.focus();
    } else if (e.key === "ArrowRight" && index < 3) {
      e.preventDefault();
      digitRefs.current[index + 1]?.focus();
    }
  }

  function handlePaste(e: ClipboardEvent<HTMLInputElement>) {
    e.preventDefault();
    const pasted = e.clipboardData.getData("text").replace(/\D/g, "").slice(0, 4);
    if (!pasted) return;
    const next = [...digits];
    for (let i = 0; i < 4; i++) {
      next[i] = pasted[i] ?? "";
    }
    setDigits(next);
    const lastFilled = Math.min(3, pasted.length - 1);
    digitRefs.current[lastFilled >= 0 ? lastFilled : 0]?.focus();
    if (pasted.length === 4) {
      void handleConfirm(pasted);
    }
  }

  const isCodeComplete = digits.every((d) => d.length === 1);

  return (
    <AdminModalBackdrop onClose={busy ? undefined : onClose} escapeEnabled={!busy}>
      <div className="modal-dialog disable-panel-modal" role="dialog" aria-modal="true">
        <div className="disable-panel-header">
          <div className="disable-panel-icon-wrap" aria-hidden="true">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
              <path d="M12 8v4" />
              <path d="M12 16h.01" />
            </svg>
          </div>
          <div className="disable-panel-header-text">
            <h3 className="disable-panel-title">{t("Режим изоляции (Отключение панели)")}</h3>
            <p className="disable-panel-subtitle">
              {step === 1
                ? t("Шаг 1 из 2: Подтверждение паролем администратора")
                : t("Шаг 2 из 2: Одноразовый 4-значный код из Telegram")}
            </p>
          </div>
          <button
            type="button"
            className="ghost modal-close disable-panel-close-btn"
            onClick={onClose}
            disabled={busy}
            aria-label={t("Закрыть")}
          >
            ×
          </button>
        </div>

        <div className="disable-panel-step-pills">
          <span className={`disable-panel-step-pill ${step === 1 ? "is-active" : "is-done"}`}>
            {t("1. Пароль администратора")}
          </span>
          <span className={`disable-panel-step-pill ${step === 2 ? "is-active" : ""}`}>
            {t("2. 4-значный код из Telegram")}
          </span>
        </div>

        {error ? (
          <div className="disable-panel-error" role="alert">
            <span className="disable-panel-error-dot" />
            <span>{error}</span>
          </div>
        ) : null}

        {step === 1 ? (
          <div className="disable-panel-step-content">
            <div className="disable-panel-effects-box">
              <p className="disable-panel-effects-title">{t("Что произойдёт при отключении:")}</p>
              <ul className="disable-panel-effects-list">
                <li>
                  <span className="disable-panel-effect-badge disable-panel-effect-badge--off">✕</span>
                  <span><strong>{t("Telegram-бот:")}</strong> {t("перестанет отвечать на любые команды и сообщения")}</span>
                </li>
                <li>
                  <span className="disable-panel-effect-badge disable-panel-effect-badge--off">✕</span>
                  <span><strong>{t("Telegram WebApp:")}</strong> {t("клиенты увидят экран технических работ")}</span>
                </li>
                <li>
                  <span className="disable-panel-effect-badge disable-panel-effect-badge--key">🔑</span>
                  <span><strong>{t("Вход в панель:")}</strong> {t("доступен только администратору по адресу")} <code>/login</code></span>
                </li>
              </ul>
            </div>

            <div className="form-field form-field--spaced" style={{ marginTop: "1.1rem" }}>
              <label className="field-label" htmlFor="disable-panel-pwd-input">
                {t("Пароль администратора")}
              </label>
              <div className="disable-panel-pwd-wrap">
                <input
                  id="disable-panel-pwd-input"
                  className="input"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  autoFocus
                  placeholder={t("Введите пароль администратора")}
                  value={password}
                  disabled={busy}
                  onChange={(e) => setPassword(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && password.trim() && !busy) {
                      void handleRequestCode();
                    }
                  }}
                />
                <button
                  type="button"
                  className="ghost disable-panel-pwd-toggle"
                  onClick={() => setShowPassword((p) => !p)}
                  aria-label={showPassword ? t("Скрыть пароль") : t("Показать пароль")}
                  tabIndex={-1}
                >
                  {showPassword ? t("Скрыть") : t("Показать")}
                </button>
              </div>
            </div>

            <div className="modal-actions" style={{ marginTop: "1.4rem" }}>
              <button type="button" className="ghost" onClick={onClose} disabled={busy}>
                {t("Отмена")}
              </button>
              <button
                type="button"
                className="primary disable-panel-danger-btn"
                disabled={!password.trim() || busy}
                onClick={() => void handleRequestCode()}
              >
                {busy ? t("Отправка кода…") : t("Отправить код в Telegram →")}
              </button>
            </div>
          </div>
        ) : (
          <div className="disable-panel-step-content">
            <div className="disable-panel-tg-info">
              <div className="disable-panel-tg-icon" aria-hidden="true">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.64 6.8c-.15 1.58-.8 5.42-1.13 7.19-.14.75-.42 1-.68 1.03-.58.05-1.02-.38-1.58-.75-.88-.58-1.38-.94-2.23-1.5-.99-.65-.35-1.01.22-1.59.15-.15 2.71-2.48 2.76-2.69a.2.2 0 00-.05-.18c-.06-.05-.14-.03-.21-.02-.09.02-1.49.95-4.22 2.79-.4.27-.76.41-1.08.4-.36-.01-1.04-.2-1.55-.37-.63-.2-1.12-.31-1.08-.66.02-.18.27-.36.74-.55 2.92-1.27 4.86-2.11 5.83-2.51 2.78-1.16 3.35-1.36 3.73-1.36.08 0 .27.02.39.12.1.08.13.19.14.27-.01.06.01.24 0 .38z" />
                </svg>
              </div>
              <div className="disable-panel-tg-text">
                {t("Код отправлен администратору в Telegram.")}
                <br />
                <span className="disable-panel-tg-timer-hint">
                  {timeLeft > 0
                    ? t("Сообщение удалится через {seconds} сек.", { seconds: timeLeft })
                    : t("Сообщение в Telegram удалено.")}
                </span>
              </div>
            </div>

            <div className="disable-panel-timer-bar-wrap">
              <div
                className={`disable-panel-timer-bar${timeLeft <= 5 ? " is-critical" : ""}`}
                style={{ width: `${Math.max(0, (timeLeft / 30) * 100)}%` }}
              />
            </div>
            <div className="disable-panel-timer-clock">
              00:{timeLeft < 10 ? `0${timeLeft}` : timeLeft}
            </div>

            <div className="disable-panel-otp-grid" onPaste={handlePaste}>
              {digits.map((digit, idx) => (
                <input
                  key={idx}
                  ref={(el) => {
                    digitRefs.current[idx] = el;
                  }}
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  maxLength={1}
                  className={`disable-panel-otp-cell${digit ? " is-filled" : ""}${timeLeft <= 0 ? " is-expired" : ""}`}
                  value={digit}
                  disabled={busy || timeLeft <= 0}
                  onChange={(e) => handleDigitChange(idx, e.target.value)}
                  onKeyDown={(e) => handleDigitKeyDown(idx, e)}
                  aria-label={t("Цифра {n}", { n: idx + 1 })}
                />
              ))}
            </div>

            {timeLeft <= 0 ? (
              <p className="disable-panel-expired-note">
                {t("Время действия кода истекло. Запросите код заново.")}
              </p>
            ) : null}

            <div className="modal-actions" style={{ marginTop: "1.4rem" }}>
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  setStep(1);
                  setDigits(["", "", "", ""]);
                  setError(null);
                }}
                disabled={busy}
              >
                {timeLeft <= 0 ? t("← Запросить заново") : t("Назад")}
              </button>
              <button
                type="button"
                className="primary disable-panel-danger-btn"
                disabled={!isCodeComplete || busy || timeLeft <= 0}
                onClick={() => void handleConfirm()}
              >
                {busy ? t("Отключение…") : t("Подтвердить отключение")}
              </button>
            </div>
          </div>
        )}
      </div>
    </AdminModalBackdrop>
  );
}
