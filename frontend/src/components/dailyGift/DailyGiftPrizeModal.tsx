import type { Dispatch, ReactNode, SetStateAction } from "react";
import type { DailyGiftPrizeDto, DailyGiftPrizeType } from "../../api";

export const PRIZE_TYPE_OPTIONS: { id: DailyGiftPrizeType; label: string }[] = [
  { id: "gb", label: "ГБ трафика" },
  { id: "days", label: "Дни подписки" },
  { id: "promo", label: "Промокод" },
  { id: "discount", label: "Скидка" },
];

export const DEFAULT_DESCRIPTION: Record<DailyGiftPrizeType, string> = {
  gb: "Дополнительный трафик уже начислен на ваш аккаунт.",
  days: "День подписки уже добавлен к вашему тарифу.",
  promo: "Персональный промокод со скидкой. Код генерируется автоматически при получении подарка.",
  discount: "Скидка будет доступна при следующей оплате.",
};

export function valueLabel(type: DailyGiftPrizeType): string {
  if (type === "gb") return "Количество ГБ *";
  if (type === "days") return "Количество дней *";
  if (type === "promo") return "Процент скидки *";
  return "Размер скидки, % *";
}

export function valuePlaceholder(type: DailyGiftPrizeType): string {
  if (type === "gb") return "Например: 3";
  if (type === "days") return "Например: 7";
  if (type === "promo") return "Например: 15";
  return "Например: 15";
}

export type DailyGiftPrizeModalProps = {
  editPrize: Partial<DailyGiftPrizeDto> | null;
  setEditPrize: Dispatch<SetStateAction<Partial<DailyGiftPrizeDto> | null>>;
  prizeErrors: Record<string, string>;
  showAdvanced: boolean;
  setShowAdvanced: Dispatch<SetStateAction<boolean>>;
  prizeSaving: boolean;
  confirmClose: boolean;
  setConfirmClose: Dispatch<SetStateAction<boolean>>;
  previewIcon: ReactNode;
  previewTitle: string;
  previewDesc: string;
  requestCloseModal: () => void;
  onSavePrize: () => Promise<void>;
};

export default function DailyGiftPrizeModal({
  editPrize,
  setEditPrize,
  prizeErrors,
  showAdvanced,
  setShowAdvanced,
  prizeSaving,
  confirmClose,
  setConfirmClose,
  previewIcon,
  previewTitle,
  previewDesc,
  requestCloseModal,
  onSavePrize,
}: DailyGiftPrizeModalProps) {
  return (
    <>
      {editPrize ? (
        <div className="modal-backdrop daily-gift-modal-backdrop">
          <div className="daily-gift-modal" role="dialog" aria-modal="true">
            <header className="daily-gift-modal__header">
              <div>
                <h3>{editPrize.id ? "Редактировать подарок" : "Новый подарок"}</h3>
                <p className="daily-gift-modal__subtitle">
                  Настройте тип, значение, вес шанса и условия выпадения
                </p>
              </div>
              <button
                type="button"
                className="daily-gift-modal__close"
                aria-label="Закрыть"
                onClick={requestCloseModal}
              >
                ×
              </button>
            </header>

            <div className="daily-gift-modal__body">
              <div className="form-field">
                <label>Название подарка *</label>
                <input
                  placeholder="Например: 3 ГБ трафика"
                  value={editPrize.title ?? ""}
                  maxLength={60}
                  className={prizeErrors.title ? "field-error" : ""}
                  onChange={(e) => setEditPrize({ ...editPrize, title: e.target.value })}
                />
                {prizeErrors.title ? <p className="field-hint promo-field-error">{prizeErrors.title}</p> : null}
              </div>

              <div className="form-field">
                <label>Тип подарка *</label>
                <select
                  value={editPrize.type ?? "gb"}
                  onChange={(e) => {
                    const type = e.target.value as DailyGiftPrizeType;
                    setEditPrize({
                      ...editPrize,
                      type,
                      value: "",
                      description: editPrize.description || DEFAULT_DESCRIPTION[type],
                    });
                  }}
                >
                  {PRIZE_TYPE_OPTIONS.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-field">
                <label>{valueLabel(editPrize.type ?? "gb")}</label>
                <input
                  type={editPrize.type === "promo" || editPrize.type === "discount" ? "number" : "text"}
                  min={editPrize.type === "promo" || editPrize.type === "discount" ? 1 : undefined}
                  max={editPrize.type === "promo" || editPrize.type === "discount" ? 100 : undefined}
                  placeholder={valuePlaceholder(editPrize.type ?? "gb")}
                  value={editPrize.value ?? ""}
                  className={prizeErrors.value ? "field-error" : ""}
                  onChange={(e) => setEditPrize({ ...editPrize, value: e.target.value })}
                />
                {editPrize.type === "promo" ? (
                  <p className="field-hint">
                    Промокод генерируется автоматически: одноразовый, привязан к TG ID получателя.
                  </p>
                ) : null}
                {prizeErrors.value ? <p className="field-hint promo-field-error">{prizeErrors.value}</p> : null}
              </div>

              <div className="form-field">
                <label>Описание для клиента в WebApp</label>
                <textarea
                  rows={3}
                  maxLength={200}
                  placeholder="Например: Дополнительный трафик уже начислен на ваш аккаунт"
                  value={editPrize.description ?? ""}
                  className={prizeErrors.description ? "field-error" : ""}
                  onChange={(e) => setEditPrize({ ...editPrize, description: e.target.value })}
                />
                <p className="field-hint">{(editPrize.description ?? "").length} / 200 символов</p>
                {prizeErrors.description ? (
                  <p className="field-hint promo-field-error">{prizeErrors.description}</p>
                ) : null}
              </div>

              <div className="form-field">
                <label>Вес выпадения (шанс) *</label>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  value={editPrize.weight ?? 1}
                  className={prizeErrors.weight ? "field-error" : ""}
                  onChange={(e) => setEditPrize({ ...editPrize, weight: Number(e.target.value) || 1 })}
                />
                <p className="field-hint">
                  Чем больше вес относительно остальных призов, тем выше шанс выпадения.
                </p>
                {prizeErrors.weight ? <p className="field-hint promo-field-error">{prizeErrors.weight}</p> : null}
              </div>

              <div className="form-field shop-toggle-row">
                <div>
                  <label>Золотой подарок</label>
                  <p className="field-hint">Редкий подарок с золотым сиянием и праздничной анимацией в WebApp</p>
                </div>
                <button
                  type="button"
                  className={`toggle ${editPrize.golden === true ? "on" : ""}`}
                  onClick={() => setEditPrize({ ...editPrize, golden: !(editPrize.golden === true) })}
                />
              </div>

              <div className="form-field shop-toggle-row">
                <div>
                  <label>Подарок активен</label>
                  <p className="field-hint">Только активные призы участвуют в ежедневной раздаче</p>
                </div>
                <button
                  type="button"
                  className={`toggle ${editPrize.active !== false ? "on" : ""}`}
                  onClick={() => setEditPrize({ ...editPrize, active: !(editPrize.active !== false) })}
                />
              </div>

              <button
                type="button"
                className="ghost daily-gift-advanced-toggle"
                onClick={() => setShowAdvanced((v) => !v)}
              >
                {showAdvanced ? "Скрыть дополнительные лимиты" : "Дополнительные лимиты и даты"}
              </button>

              {showAdvanced ? (
                <div className="daily-gift-advanced">
                  <div className="form-field">
                    <label>Максимум выдач всего</label>
                    <input
                      type="number"
                      min={0}
                      placeholder="Без ограничений (∞)"
                      value={editPrize.max_total_claims ?? ""}
                      onChange={(e) =>
                        setEditPrize({
                          ...editPrize,
                          max_total_claims: e.target.value ? Math.floor(Number(e.target.value)) : null,
                        })
                      }
                    />
                  </div>
                  <div className="daily-gift-advanced-grid">
                    <div className="form-field">
                      <label>Дата начала</label>
                      <input
                        type="date"
                        value={editPrize.valid_from?.slice(0, 10) ?? ""}
                        onChange={(e) =>
                          setEditPrize({
                            ...editPrize,
                            valid_from: e.target.value ? `${e.target.value}T00:00:00.000Z` : null,
                          })
                        }
                      />
                    </div>
                    <div className="form-field">
                      <label>Дата окончания</label>
                      <input
                        type="date"
                        value={editPrize.valid_until?.slice(0, 10) ?? ""}
                        onChange={(e) =>
                          setEditPrize({
                            ...editPrize,
                            valid_until: e.target.value ? `${e.target.value}T23:59:59.999Z` : null,
                          })
                        }
                      />
                    </div>
                  </div>
                </div>
              ) : null}

              <div className="daily-gift-preview">
                <span className="daily-gift-preview__label">Предпросмотр: как увидит клиент</span>
                <div
                  className={`daily-gift-preview__card${
                    editPrize.golden === true ? " daily-gift-preview__card--golden" : ""
                  }`}
                >
                  <div className="daily-gift-preview__icon" aria-hidden>
                    {previewIcon}
                  </div>
                  <strong>{previewTitle}</strong>
                  <p>{previewDesc}</p>
                  {editPrize?.type === "promo" ? (
                    <div className="daily-gift-preview__promo-code">
                      <strong className="daily-gift-preview__promo-code-text">DG8F3A2B1C</strong>
                      <span className="daily-gift-preview__promo-copy" aria-hidden title="Скопировать">
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
                          <rect x="9" y="9" width="13" height="13" rx="2" />
                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                        </svg>
                      </span>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>

            <footer className="daily-gift-modal__footer">
              <button type="button" className="ghost" disabled={prizeSaving} onClick={requestCloseModal}>
                Отмена
              </button>
              <button type="button" className="primary" disabled={prizeSaving} onClick={() => void onSavePrize()}>
                {prizeSaving ? "Сохраняем…" : "Сохранить подарок"}
              </button>
            </footer>
          </div>
        </div>
      ) : null}

      {confirmClose ? (
        <div className="modal-backdrop daily-gift-modal-backdrop daily-gift-modal-backdrop--nested">
          <div className="daily-gift-confirm" onClick={(e) => e.stopPropagation()}>
            <h4>Закрыть без сохранения?</h4>
            <p>Все несохранённые изменения будут потеряны.</p>
            <div className="daily-gift-confirm__actions">
              <button type="button" className="ghost" onClick={() => setConfirmClose(false)}>
                Продолжить редактирование
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => {
                  setConfirmClose(false);
                  setEditPrize(null);
                }}
              >
                Закрыть
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
