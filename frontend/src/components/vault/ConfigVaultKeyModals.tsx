import type { ReactNode } from "react";
import type { ConfigVaultKeyDto } from "../../api/vault";

export interface ConfigVaultKeyModalProps {
  mode: "add" | "edit";
  open: boolean;
  busy: boolean;
  formName: string;
  setFormName: (v: string) => void;
  formUri: string;
  setFormUri: (v: string) => void;
  formActive: boolean;
  setFormActive: (v: boolean) => void;
  formNotify: boolean;
  setFormNotify: (v: boolean) => void;
  formNotifyOnExpiry: boolean;
  setFormNotifyOnExpiry: (v: boolean) => void;
  formExpiryNotifyDate: string;
  setFormExpiryNotifyDate: (v: string) => void;
  renderWhitelistOnlyToggleCard: (inputIdPrefix: string) => ReactNode;
  renderSubscriptionTargetFields: () => ReactNode;
  onClose: () => void;
  onSubmit: () => void;
}

export function ConfigVaultKeyModal({
  mode,
  open,
  busy,
  formName,
  setFormName,
  formUri,
  setFormUri,
  formActive,
  setFormActive,
  formNotify,
  setFormNotify,
  formNotifyOnExpiry,
  setFormNotifyOnExpiry,
  formExpiryNotifyDate,
  setFormExpiryNotifyDate,
  renderWhitelistOnlyToggleCard,
  renderSubscriptionTargetFields,
  onClose,
  onSubmit,
}: ConfigVaultKeyModalProps) {
  if (!open) return null;

  const isAdd = mode === "add";
  const prefix = isAdd ? "cfg" : "edit-cfg";
  const titleId = isAdd ? "add-config-key-title" : "edit-config-key-title";

  return (
    <div className="modal-backdrop">
      <div className="modal modal--sm vault-modal vault-add-key-modal" role="dialog" aria-labelledby={titleId}>
        <div className="modal-head vault-key-modal-head">
          <div className="vault-key-modal-head__main">
            <div className="vault-key-modal-head__icon" aria-hidden>
              {isAdd ? (
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
                  <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                  <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
                </svg>
              )}
            </div>
            <div>
              <h2 id={titleId} className="vault-key-modal-head__title">
                {isAdd ? "Добавить ключ" : "Редактировать ключ"}
              </h2>
              <p className="vault-key-modal-head__sub">
                {isAdd
                  ? "Добавление конфигурации в хранилище (VLESS, Trojan, Hysteria2)"
                  : "Изменение параметров и привязки конфигурации"}
              </p>
            </div>
          </div>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Закрыть">
            ×
          </button>
        </div>

        <div className="modal-body vault-key-modal-body">
          <div className="vault-form-field">
            <div className="vault-form-field__label-row">
              <label htmlFor={`${prefix}-key-name`} className="vault-form-field__label">
                Название
              </label>
              {isAdd && <span className="vault-form-field__optional">опционально</span>}
            </div>
            <input
              id={`${prefix}-key-name`}
              className="input vault-form-input"
              value={formName}
              onChange={(e) => setFormName(e.target.value)}
              placeholder={isAdd ? "Например: [DE] Frankfurt VLESS" : undefined}
              autoFocus={isAdd}
            />
            {isAdd && (
              <p className="vault-form-field__hint">
                Отображаемое имя узла в хранилище и диагностике
              </p>
            )}
          </div>

          <div className="vault-form-field">
            <div className="vault-form-field__label-row">
              <label htmlFor={`${prefix}-key-uri`} className="vault-form-field__label">
                Ссылка <span className="vault-form-field__req">*</span>
              </label>
              <span className="vault-form-field__format">vless://, trojan://, hy2://</span>
            </div>
            <textarea
              id={`${prefix}-key-uri`}
              className="input vault-form-textarea"
              rows={4}
              value={formUri}
              onChange={(e) => setFormUri(e.target.value)}
              placeholder={isAdd ? "vless://… или trojan://… или hysteria2://…" : undefined}
              spellCheck={false}
            />
            {isAdd && (
              <p className="vault-form-field__hint">
                Одна ссылка или несколько — по одной на строку (импорт списком). Протокол распознаётся автоматически
              </p>
            )}
          </div>

          <div className="vault-toggle-cards">
            <div
              className={`vault-toggle-card ${formActive ? "is-active" : ""}`}
              onClick={() => setFormActive(!formActive)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === " " || e.key === "Enter") {
                  e.preventDefault();
                  setFormActive(!formActive);
                }
              }}
            >
              <div className="vault-toggle-card__meta">
                <div className="vault-toggle-card__title">
                  <span>Активен</span>
                  {formActive && <span className="vault-card-status-badge is-ok">Включен</span>}
                </div>
                <span className="vault-toggle-card__desc">
                  Ключ доступен для проверок и использования в подписках
                </span>
              </div>
              <button
                type="button"
                className={`toggle${formActive ? " on" : ""}`}
                aria-checked={formActive}
                role="switch"
                onClick={(e) => {
                  e.stopPropagation();
                  setFormActive(!formActive);
                }}
                tabIndex={-1}
              />
            </div>

            <div
              className={`vault-toggle-card ${formNotify ? "is-active" : ""}`}
              onClick={() => setFormNotify(!formNotify)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === " " || e.key === "Enter") {
                  e.preventDefault();
                  setFormNotify(!formNotify);
                }
              }}
            >
              <div className="vault-toggle-card__meta">
                <div className="vault-toggle-card__title">
                  <span>Уведомлять при недоступности</span>
                  {formNotify && <span className="vault-card-status-badge is-notify">Алерты</span>}
                </div>
                <span className="vault-toggle-card__desc">
                  Отправлять уведомление в бот при повторных ошибках проверки узла
                </span>
              </div>
              <button
                type="button"
                className={`toggle${formNotify ? " on" : ""}`}
                aria-checked={formNotify}
                role="switch"
                onClick={(e) => {
                  e.stopPropagation();
                  setFormNotify(!formNotify);
                }}
                tabIndex={-1}
              />
            </div>

            <div
              className={`vault-toggle-card ${formNotifyOnExpiry ? "is-active" : ""}`}
              onClick={() => setFormNotifyOnExpiry(!formNotifyOnExpiry)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === " " || e.key === "Enter") {
                  e.preventDefault();
                  setFormNotifyOnExpiry(!formNotifyOnExpiry);
                }
              }}
            >
              <div className="vault-toggle-card__meta">
                <div className="vault-toggle-card__title">
                  <span>🔔 Уведомление об окончании</span>
                  {formNotifyOnExpiry && formExpiryNotifyDate && (
                    <span className="vault-card-status-badge is-ok">{formExpiryNotifyDate} в 11:00</span>
                  )}
                </div>
                <span className="vault-toggle-card__desc">
                  В выбранную дату в 11:00 бот отправит администратору сообщение с напоминанием обновить ссылку
                </span>
              </div>
              <button
                type="button"
                className={`toggle${formNotifyOnExpiry ? " on" : ""}`}
                aria-checked={formNotifyOnExpiry}
                role="switch"
                onClick={(e) => {
                  e.stopPropagation();
                  setFormNotifyOnExpiry(!formNotifyOnExpiry);
                }}
                tabIndex={-1}
              />
            </div>
            {renderWhitelistOnlyToggleCard(isAdd ? "add-cfg" : "edit-cfg")}
          </div>

          {formNotifyOnExpiry && (
            <div className="vault-form-field" style={{ marginTop: "0.5rem" }}>
              <div className="vault-form-field__label-row">
                <label htmlFor={`${prefix}-expiry-date`} className="vault-form-field__label">
                  Дата окончания ссылки
                </label>
              </div>
              <input
                id={`${prefix}-expiry-date`}
                type="date"
                className="input vault-form-input"
                value={formExpiryNotifyDate}
                onChange={(e) => setFormExpiryNotifyDate(e.target.value)}
              />
            </div>
          )}

          {renderSubscriptionTargetFields()}
        </div>

        <div className="modal-footer vault-key-modal-footer">
          <button type="button" className="btn ghost" onClick={onClose}>
            Отмена
          </button>
          <button type="button" className="btn primary vault-save-btn" disabled={busy || !formUri.trim()} onClick={onSubmit}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <path d="M13.5 4.5 6 12 2.5 8.5" />
            </svg>
            <span>{isAdd ? "Сохранить ключ" : "Сохранить"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export type { ConfigVaultKeyDto };
