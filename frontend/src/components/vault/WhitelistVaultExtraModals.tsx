import type { UserDto } from "../../api";

function formatSubExpiry(expiryTime: number | undefined | null): string {
  const t = Number(expiryTime) || 0;
  if (t <= 0) return "без срока";
  return new Date(t).toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export interface WhitelistVaultExtraModalsProps {
  busy: boolean;
  bsUsersModalOpen: boolean;
  bsUserQuery: string;
  setBsUserQuery: (v: string) => void;
  bsPickUserId: number;
  setBsPickUserId: (v: number) => void;
  bsAvailableUsers: UserDto[];
  bsUserRows: UserDto[];
  whitelistSourceLabel: (u: UserDto) => string;
  onAddBsUserFromPick: () => void;
  onRemoveBsUserRow: (id: number) => void;
  onCloseBsUsersModal: () => void;
  onSaveBsUsersModal: () => void;
}

export function WhitelistVaultExtraModals({
  busy,
  bsUsersModalOpen,
  bsUserQuery,
  setBsUserQuery,
  bsPickUserId,
  setBsPickUserId,
  bsAvailableUsers,
  bsUserRows,
  whitelistSourceLabel,
  onAddBsUserFromPick,
  onRemoveBsUserRow,
  onCloseBsUsersModal,
  onSaveBsUsersModal,
}: WhitelistVaultExtraModalsProps) {
  if (!bsUsersModalOpen) return null;
  return (
    <div className="modal-backdrop">
      <div className="modal modal--sm vault-modal">
        <div className="modal-head">
          <h3>Добавить БС пользователю</h3>
          <button type="button" className="modal-close" onClick={onCloseBsUsersModal}>
            ×
          </button>
        </div>
        <div className="modal-body">
          <p className="vault-hint" style={{ marginTop: 0 }}>
            Выберите пользователя и нажмите «Добавить» — БС подключатся сразу (все активные ключи).
          </p>

          <div className="field">
            <span style={{ fontWeight: 600 }}>Кого добавить</span>
            <input
              className="input"
              type="search"
              placeholder="Поиск: имя, tg, id…"
              value={bsUserQuery}
              onChange={(e) => setBsUserQuery(e.target.value)}
              style={{ marginBottom: "0.5rem" }}
            />
            <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
              <select
                className="input"
                value={bsPickUserId || ""}
                onChange={(e) => setBsPickUserId(Number(e.target.value) || 0)}
                style={{ flex: "1 1 16rem" }}
              >
                <option value="">
                  {bsAvailableUsers.length === 0
                    ? "Нет подходящих пользователей"
                    : "Выберите пользователя"}
                </option>
                {bsAvailableUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    #{u.id} {(u.name || u.email || "Пользователь").trim()}
                    {" · до "}
                    {formatSubExpiry(u.expiry_time)}
                    {u.whitelist_purchased ? " · купил в боте" : ""}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn primary"
                disabled={!bsPickUserId || busy}
                onClick={onAddBsUserFromPick}
              >
                Добавить
              </button>
            </div>
          </div>

          <div className="field" style={{ marginTop: "0.75rem" }}>
            <span style={{ fontWeight: 600, display: "block", marginBottom: "0.4rem" }}>
              Пользователи с подключенными БС: {bsUserRows.length}
            </span>
            {bsUserRows.length === 0 ? (
              <p className="vault-hint">Пока никого не добавлено.</p>
            ) : (
              <div className="table-wrap" style={{ maxHeight: "14rem", overflow: "auto" }}>
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Пользователь</th>
                      <th>Подписка до</th>
                      <th>Источник</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {bsUserRows.map((u) => (
                      <tr key={u.id}>
                        <td>
                          #{u.id} {u.name || u.email || "Пользователь"}
                        </td>
                        <td>{formatSubExpiry(u.expiry_time)}</td>
                        <td>{whitelistSourceLabel(u)}</td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-sm danger"
                            onClick={() => onRemoveBsUserRow(u.id)}
                          >
                            Убрать
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
        <div className="modal-footer">
          <button type="button" className="btn" onClick={onCloseBsUsersModal}>
            Закрыть
          </button>
          <button type="button" className="btn" disabled={busy} onClick={onSaveBsUsersModal}>
            Сохранить изменения
          </button>
        </div>
      </div>
    </div>
  );
}
