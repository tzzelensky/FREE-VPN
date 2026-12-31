import type { UserDto } from "../../api";
import { subscriptionLabel } from "../../subscriptionLabel";
import Spinner from "../Spinner";
import { useAdminI18n } from "../../i18n/adminI18n";

export const DEFAULT_INACTIVE_DELETE_MESSAGE =
  "Ваша подписка истекла и была удалена. При необходимости оформите новую.";

export interface InactiveDeleteModalsProps {
  inactiveDeleteOpen: boolean;
  inactiveDeleteWarnOpen: boolean;
  inactiveDeleteBusy: boolean;
  inactiveFlash: { type: "ok" | "err"; text: string } | null;
  inactiveUsers: UserDto[];
  inactiveSelectedIds: number[];
  setInactiveSelectedIds: React.Dispatch<React.SetStateAction<number[]>>;
  inactiveDeleteSendMessage: boolean;
  setInactiveDeleteSendMessage: React.Dispatch<React.SetStateAction<boolean>>;
  inactiveDeleteMessage: string;
  setInactiveDeleteMessage: (v: string) => void;
  inactiveMissingTgUsers: UserDto[];
  inactiveDeletePendingIds: number[];
  onCloseDeleteModal: () => void;
  onDeleteInactiveSelected: () => void;
  onCloseWarnModal: () => void;
  onConfirmWarnDelete: (ids: number[]) => void;
}

export function InactiveDeleteModals({
  inactiveDeleteOpen,
  inactiveDeleteWarnOpen,
  inactiveDeleteBusy,
  inactiveFlash,
  inactiveUsers,
  inactiveSelectedIds,
  setInactiveSelectedIds,
  inactiveDeleteSendMessage,
  setInactiveDeleteSendMessage,
  inactiveDeleteMessage,
  setInactiveDeleteMessage,
  inactiveMissingTgUsers,
  inactiveDeletePendingIds,
  onCloseDeleteModal,
  onDeleteInactiveSelected,
  onCloseWarnModal,
  onConfirmWarnDelete,
}: InactiveDeleteModalsProps) {
  const { t, dateLocale } = useAdminI18n();
  return (
    <>
      {inactiveDeleteOpen ? (
        <div className="modal-backdrop">
          <div className="modal users-inactive-delete-modal">
            <div className="modal-head">
              <h2>{t("Удаление неактивных подписок")}</h2>
              <button
                type="button"
                className="ghost modal-close"
                onClick={onCloseDeleteModal}
                disabled={inactiveDeleteBusy}
                aria-label={t("Закрыть")}
              >
                ×
              </button>
            </div>
            <div className="modal-body users-inactive-delete-body">
              <p className="sub" style={{ marginTop: 0, marginBottom: "0.8rem" }}>
                {t("Выберите истёкшие подписки для удаления. При желании можно отправить Telegram-сообщение перед удалением.")}
              </p>
              {inactiveFlash ? (
                <div className={`flash ${inactiveFlash.type === "ok" ? "ok" : "err"}`} role="status">
                  {inactiveFlash.text}
                </div>
              ) : null}
              <div className="users-inactive-delete-tools">
                <button
                  type="button"
                  className="ghost"
                  disabled={inactiveDeleteBusy || inactiveUsers.length === 0}
                  onClick={() => setInactiveSelectedIds(inactiveUsers.map((u) => u.id))}
                >
                  {t("Выбрать все")}
                </button>
                <button
                  type="button"
                  className="ghost"
                  disabled={inactiveDeleteBusy || inactiveSelectedIds.length === 0}
                  onClick={() => setInactiveSelectedIds([])}
                >
                  {t("Снять выбор")}
                </button>
                <span className="field-hint">
                  {t("Выбрано: {selected} из {total}", {
                    selected: inactiveSelectedIds.length,
                    total: inactiveUsers.length,
                  })}
                </span>
              </div>
              <div className="users-inactive-delete-list">
                {inactiveUsers.map((u) => {
                  const checked = inactiveSelectedIds.includes(u.id);
                  return (
                    <label key={u.id} className="users-inactive-delete-item">
                      <span className="users-inactive-delete-check">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={inactiveDeleteBusy}
                          onChange={() =>
                            setInactiveSelectedIds((cur) =>
                              checked ? cur.filter((id) => id !== u.id) : [...cur, u.id].sort((a, b) => a - b),
                            )
                          }
                        />
                      </span>
                      <span className="users-inactive-delete-item-main">
                        <span className="users-inactive-delete-item-name">
                          {subscriptionLabel(u)}
                        </span>
                        <span className="users-inactive-delete-item-meta">
                          {u.expiry_time > 0 ? new Date(u.expiry_time).toLocaleString(dateLocale) : t("Без даты")}
                          {u.tg_id ? ` · TG ${u.tg_id}` : ` · ${t("без Telegram")}`}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
              <div className="users-inactive-delete-message-row">
                <div className="users-inactive-delete-message-copy">
                  <span className="users-inactive-delete-message-title">{t("Отправить сообщение")}</span>
                  <span className="field-hint">{t("Telegram перед удалением")}</span>
                </div>
                <button
                  type="button"
                  className={`toggle ${inactiveDeleteSendMessage ? "on" : ""}`}
                  disabled={inactiveDeleteBusy}
                  aria-pressed={inactiveDeleteSendMessage}
                  aria-label={t("Отправить сообщение перед удалением")}
                  onClick={() => setInactiveDeleteSendMessage((v) => !v)}
                />
              </div>
              {inactiveDeleteSendMessage ? (
                <div className="form-field users-inactive-delete-message-field">
                  <label htmlFor="inactive-delete-message">{t("Текст сообщения")}</label>
                  <textarea
                    id="inactive-delete-message"
                    className="users-inactive-delete-message-input"
                    value={inactiveDeleteMessage}
                    disabled={inactiveDeleteBusy}
                    onChange={(e) => setInactiveDeleteMessage(e.target.value)}
                    placeholder={`${t("Например:")} ${DEFAULT_INACTIVE_DELETE_MESSAGE}`}
                    rows={4}
                  />
                </div>
              ) : null}
            </div>
            <div className="modal-footer users-inactive-modal-footer">
              <button
                type="button"
                className="ghost"
                onClick={onCloseDeleteModal}
                disabled={inactiveDeleteBusy}
              >
                {t("Отмена")}
              </button>
              <button
                type="button"
                className="danger"
                disabled={
                  inactiveDeleteBusy ||
                  inactiveSelectedIds.length === 0 ||
                  (inactiveDeleteSendMessage && !inactiveDeleteMessage.trim())
                }
                onClick={onDeleteInactiveSelected}
              >
                {inactiveDeleteBusy ? (
                  <>
                    <Spinner /> {t("Удаление…")}
                  </>
                ) : inactiveDeleteSendMessage ? (
                  t("Отправить и удалить")
                ) : (
                  t("Удалить")
                )}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {inactiveDeleteWarnOpen ? (
        <div className="modal-backdrop">
          <div className="modal users-inactive-warn-modal">
            <div className="modal-head">
              <h2>{t("Не у всех есть Telegram ID")}</h2>
              <button
                type="button"
                className="ghost modal-close"
                onClick={onCloseWarnModal}
                disabled={inactiveDeleteBusy}
                aria-label={t("Закрыть")}
              >
                ×
              </button>
            </div>
            <div className="modal-body">
              <p className="sub" style={{ marginTop: 0, marginBottom: "0.8rem" }}>
                {t("У этих пользователей нет `tg_id`, поэтому сообщение им не отправится. Подписки всё равно можно удалить.")}
              </p>
              <div className="users-inactive-warn-list">
                {inactiveMissingTgUsers.map((u) => (
                  <div key={u.id} className="users-inactive-warn-item">
                    {subscriptionLabel(u)}
                  </div>
                ))}
              </div>
            </div>
            <div className="modal-footer users-inactive-modal-footer">
              <button
                type="button"
                className="ghost"
                disabled={inactiveDeleteBusy}
                onClick={onCloseWarnModal}
              >
                {t("Отмена")}
              </button>
              <button
                type="button"
                className="danger"
                disabled={inactiveDeleteBusy}
                onClick={() => onConfirmWarnDelete(inactiveDeletePendingIds)}
              >
                {t("Продолжить удаление")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
