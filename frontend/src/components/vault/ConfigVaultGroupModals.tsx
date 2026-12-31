import type { ConfigVaultGroupDto } from "../../api/vault";
import { formatVaultSubscriptionDays, formatVaultSubscriptionTraffic } from "../../lib/vaultUtils";

export interface ConfigVaultGroupModalsProps {
  busy: boolean;
  selectedCount: number;
  groups: ConfigVaultGroupDto[];

  bulkRenameOpen: boolean;
  bulkRemark: string;
  setBulkRemark: (v: string) => void;
  onCloseBulkRename: () => void;
  onBulkRename: () => void;

  groupMergeOpen: boolean;
  groupMergeName: string;
  setGroupMergeName: (v: string) => void;
  groupMergeCascadeOnly: boolean;
  setGroupMergeCascadeOnly: (v: boolean) => void;
  onCloseGroupMerge: () => void;
  onCreateGroup: () => void;

  addToGroupOpen: boolean;
  onCloseAddToGroup: () => void;
  onAddToGroup: (groupId: number) => void;

  editGroup: ConfigVaultGroupDto | null;
  formGroupName: string;
  setFormGroupName: (v: string) => void;
  formGroupSourceUrl: string;
  setFormGroupSourceUrl: (v: string) => void;
  formGroupNotifyOnExpiry: boolean;
  setFormGroupNotifyOnExpiry: (v: boolean) => void;
  formGroupCascadeOnly: boolean;
  setFormGroupCascadeOnly: (v: boolean) => void;
  formGroupExpiryDate: string;
  setFormGroupExpiryDate: (v: string) => void;
  onCloseEditGroup: () => void;
  onSaveGroupEdit: () => void;
}

export function ConfigVaultGroupModals({
  busy,
  selectedCount,
  groups,
  bulkRenameOpen,
  bulkRemark,
  setBulkRemark,
  onCloseBulkRename,
  onBulkRename,
  groupMergeOpen,
  groupMergeName,
  setGroupMergeName,
  groupMergeCascadeOnly,
  setGroupMergeCascadeOnly,
  onCloseGroupMerge,
  onCreateGroup,
  addToGroupOpen,
  onCloseAddToGroup,
  onAddToGroup,
  editGroup,
  formGroupName,
  setFormGroupName,
  formGroupSourceUrl,
  setFormGroupSourceUrl,
  formGroupNotifyOnExpiry,
  setFormGroupNotifyOnExpiry,
  formGroupCascadeOnly,
  setFormGroupCascadeOnly,
  formGroupExpiryDate,
  setFormGroupExpiryDate,
  onCloseEditGroup,
  onSaveGroupEdit,
}: ConfigVaultGroupModalsProps) {
  return (
    <>
      {bulkRenameOpen && (
        <div className="modal-backdrop">
          <div className="modal modal--sm vault-modal">
            <div className="modal-head">
              <h2>Переименовать ({selectedCount})</h2>
              <button type="button" className="modal-close" onClick={onCloseBulkRename}>
                ×
              </button>
            </div>
            <div className="modal-body">
              <label className="field">
                <span>Новое название в подписке</span>
                <input
                  className="input"
                  value={bulkRemark}
                  onChange={(e) => setBulkRemark(e.target.value)}
                  placeholder="Например: Gemini"
                />
              </label>
              <p className="vault-hint">
                Название попадёт в клиент (фрагмент ссылки #…) и в имя ключа. В Happ будет «Название (имя подписки)».
              </p>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn" onClick={onCloseBulkRename}>
                Отмена
              </button>
              <button type="button" className="btn primary" disabled={busy} onClick={onBulkRename}>
                Сохранить
              </button>
            </div>
          </div>
        </div>
      )}

      {groupMergeOpen && (
        <div className="modal-backdrop">
          <div className="modal modal--sm vault-modal">
            <div className="modal-head">
              <h2>Объединить в группу ({selectedCount})</h2>
              <button type="button" className="modal-close" onClick={onCloseGroupMerge}>
                ×
              </button>
            </div>
            <div className="modal-body">
              <p className="vault-hint" style={{ marginTop: 0 }}>
                Выбранные конфиги будут сгруппированы в списке хранилища.
              </p>
              <label className="field">
                <span>Название группы</span>
                <input
                  className="input"
                  value={groupMergeName}
                  onChange={(e) => setGroupMergeName(e.target.value)}
                  placeholder="Резервные обходы"
                />
              </label>
              <div className="vault-import-group-card" style={{ marginTop: "0.75rem" }}>
                <label className="vault-import-group-switch">
                  <input
                    type="checkbox"
                    checked={groupMergeCascadeOnly}
                    onChange={(e) => setGroupMergeCascadeOnly(e.target.checked)}
                  />
                  <div className="vault-import-group-switch__meta">
                    <div className="vault-import-group-switch__title-row">
                      <span className="vault-import-group-switch__title">Только каскад</span>
                    </div>
                    <span className="vault-import-group-switch__desc">
                      Конфиги этой группы идут только через каскад (KK-*) и не попадают в обычные подписки и Auto-Speed.
                    </span>
                  </div>
                </label>
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn" onClick={onCloseGroupMerge}>
                Отмена
              </button>
              <button type="button" className="btn primary" disabled={busy} onClick={onCreateGroup}>
                Создать группу
              </button>
            </div>
          </div>
        </div>
      )}

      {addToGroupOpen && (
        <div className="modal-backdrop">
          <div className="modal modal--sm vault-modal">
            <div className="modal-head">
              <h2>Добавить в группу</h2>
              <button type="button" className="modal-close" onClick={onCloseAddToGroup}>
                ×
              </button>
            </div>
            <div className="modal-body">
              <p className="vault-hint" style={{ marginTop: 0 }}>Выберите группу для выбранного конфига.</p>
              {groups.length === 0 ? (
                <p className="vault-hint">Групп пока нет. Сначала объедините 2+ конфига.</p>
              ) : (
                <div className="vault-list" style={{ maxHeight: "16rem", overflow: "auto" }}>
                  {groups.map((g) => (
                    <button
                      key={g.id}
                      type="button"
                      className="btn"
                      style={{ width: "100%", justifyContent: "space-between", marginBottom: "0.35rem" }}
                      disabled={busy}
                      onClick={() => onAddToGroup(g.id)}
                    >
                      <span>{g.name}</span>
                      <span className="vault-badge vault-badge--group">{g.keys_count} конфиг.</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn" onClick={onCloseAddToGroup}>
                Отмена
              </button>
            </div>
          </div>
        </div>
      )}

      {editGroup && (
        <div className="modal-backdrop">
          <div className="modal modal--sm vault-modal" role="dialog" aria-labelledby="edit-group-title">
            <div className="modal-head">
              <h2 id="edit-group-title">Редактировать подписку</h2>
              <button type="button" className="modal-close" onClick={onCloseEditGroup} aria-label="Закрыть">
                ×
              </button>
            </div>
            <div className="modal-body">
              <label className="field">
                <span>Название группы</span>
                <input
                  className="input"
                  value={formGroupName}
                  onChange={(e) => setFormGroupName(e.target.value)}
                  placeholder="Например: Внешняя подписка"
                />
              </label>
              <label className="field">
                <span>URL источника</span>
                <input
                  className="input"
                  type="url"
                  value={formGroupSourceUrl}
                  onChange={(e) => setFormGroupSourceUrl(e.target.value)}
                  placeholder="https://… (для авто-синхронизации)"
                />
              </label>
              <p className="vault-hint" style={{ marginTop: "-0.35rem" }}>
                Если указан URL, группа будет опрашиваться каждые 2 часа. Оставьте пустым, чтобы отключить авто-синк.
              </p>
              <div className="vault-import-group-card" style={{ marginTop: "0.75rem" }}>
                <label className="vault-import-group-switch">
                  <input
                    type="checkbox"
                    checked={formGroupCascadeOnly}
                    onChange={(e) => setFormGroupCascadeOnly(e.target.checked)}
                  />
                  <div className="vault-import-group-switch__meta">
                    <div className="vault-import-group-switch__title-row">
                      <span className="vault-import-group-switch__title">Только каскад</span>
                    </div>
                    <span className="vault-import-group-switch__desc">
                      Все конфиги этой подписки идут только через каскад (KK-*) и не попадают в обычные VLESS-подписки и Auto-Speed.
                    </span>
                  </div>
                </label>
              </div>
              <div className="vault-import-group-card" style={{ marginTop: "0.75rem" }}>
                <label className="vault-import-group-switch">
                  <input
                    type="checkbox"
                    checked={formGroupNotifyOnExpiry}
                    onChange={(e) => setFormGroupNotifyOnExpiry(e.target.checked)}
                  />
                  <div className="vault-import-group-switch__meta">
                    <div className="vault-import-group-switch__title-row">
                      <span className="vault-import-group-switch__title">🔔 Уведомление об окончании</span>
                      {formGroupNotifyOnExpiry && formGroupExpiryDate ? (
                        <span className="vault-badge vault-badge--auto">{formGroupExpiryDate} в 11:00</span>
                      ) : null}
                    </div>
                    <span className="vault-import-group-switch__desc">
                      В выбранную дату в 11:00 бот напомнит администратору, что ссылка возможно истекла.
                    </span>
                  </div>
                </label>
                {formGroupNotifyOnExpiry ? (
                  <div className="vault-import-group-name-wrap">
                    <label className="field" style={{ margin: 0 }}>
                      <span style={{ fontSize: "0.82rem", fontWeight: 600 }}>
                        Дата окончания ссылки <span style={{ color: "var(--accent, #e53935)" }}>*</span>
                      </span>
                      <input
                        className="input"
                        type="date"
                        min={new Date().toISOString().slice(0, 10)}
                        value={formGroupExpiryDate}
                        onChange={(e) => setFormGroupExpiryDate(e.target.value)}
                        required
                      />
                    </label>
                  </div>
                ) : null}
              </div>
              {(() => {
                const tInfo = formatVaultSubscriptionTraffic(editGroup);
                const dInfo = formatVaultSubscriptionDays(editGroup);
                if (!tInfo && !dInfo) return null;
                return (
                  <div style={{ marginTop: "0.75rem", display: "flex", gap: "0.5rem", flexWrap: "wrap", alignItems: "center" }}>
                    <span className="vault-hint" style={{ margin: 0, fontSize: "0.78rem" }}>Текущий статус:</span>
                    {tInfo ? (
                      <span className="vault-badge vault-badge--traffic" title={tInfo.tooltip}>
                        📊 {tInfo.label}
                      </span>
                    ) : null}
                    {dInfo ? (
                      <span
                        className={`vault-badge vault-badge--days ${
                          dInfo.status === "expired" ? "is-expired" : dInfo.status === "urgent" ? "is-urgent" : ""
                        }`}
                        title={dInfo.tooltip}
                      >
                        {dInfo.status === "expired" ? "⚠️ " : "⏳ "}
                        {dInfo.label}
                      </span>
                    ) : null}
                  </div>
                );
              })()}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn" onClick={onCloseEditGroup}>
                Отмена
              </button>
              <button
                type="button"
                className="btn primary"
                disabled={busy || (formGroupNotifyOnExpiry && !formGroupExpiryDate.trim())}
                onClick={onSaveGroupEdit}
              >
                Сохранить
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
