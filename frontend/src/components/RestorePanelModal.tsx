import { useEffect, useState } from "react";
import AdminModalBackdrop from "./AdminModalBackdrop";
import { restorePanelDisable } from "../api";
import { invalidatePublicSiteMetaCache } from "../usePublicSiteMeta";
import { useAdminI18n } from "../i18n/adminI18n";

type Props = {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
};

export default function RestorePanelModal({ open, onClose, onSuccess }: Props) {
  const { t } = useAdminI18n();
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setPassword("");
    setShowPassword(false);
    setBusy(false);
    setError(null);
  }, [open]);

  if (!open) return null;

  async function handleSubmit() {
    if (!password.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await restorePanelDisable(password.trim());
      if (res.ok) {
        invalidatePublicSiteMetaCache();
        onSuccess();
        onClose();
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes("invalid_password")) {
        setError(t("Неверный пароль администратора."));
      } else {
        setError(msg);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <AdminModalBackdrop onClose={busy ? undefined : onClose} escapeEnabled={!busy}>
      <div className="modal-dialog restore-panel-modal" role="dialog" aria-modal="true">
        <div className="disable-panel-header">
          <div className="restore-panel-icon-wrap" aria-hidden="true">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M18.36 6.64a9 9 0 1 1-12.73 0" />
              <line x1="12" y1="2" x2="12" y2="12" />
            </svg>
          </div>
          <div className="disable-panel-header-text">
            <h3 className="disable-panel-title">{t("Включить панель VPN")}</h3>
            <p className="disable-panel-subtitle">
              {t("Восстановление работы Telegram-бота и клиентского WebApp")}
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

        {error ? (
          <div className="disable-panel-error" role="alert">
            <span className="disable-panel-error-dot" />
            <span>{error}</span>
          </div>
        ) : null}

        <p className="restore-panel-desc">
          {t("После включения Telegram-бот снова начнёт отвечать пользователям, клиентский WebApp возобновит работу в обычном режиме, а вход в панель станет доступен по стандартному адресу.")}
        </p>

        <div className="form-field form-field--spaced" style={{ marginTop: "1rem" }}>
          <label className="field-label" htmlFor="restore-panel-pwd-input">
            {t("Пароль администратора")}
          </label>
          <div className="disable-panel-pwd-wrap">
            <input
              id="restore-panel-pwd-input"
              className="input"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              autoFocus
              placeholder={t("Введите пароль для подтверждения")}
              value={password}
              disabled={busy}
              onChange={(e) => setPassword(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && password.trim() && !busy) {
                  void handleSubmit();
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
            className="primary restore-panel-btn"
            disabled={!password.trim() || busy}
            onClick={() => void handleSubmit()}
          >
            {busy ? t("Включение…") : t("Включить панель")}
          </button>
        </div>
      </div>
    </AdminModalBackdrop>
  );
}
