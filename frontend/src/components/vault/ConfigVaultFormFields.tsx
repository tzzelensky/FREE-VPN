import type { ConfigVaultSubscriptionModeDto } from "../../api";

export function WhitelistOnlyToggleCard(props: {
  inputIdPrefix: string;
  value: boolean;
  onChange: (next: boolean) => void;
}) {
  const { inputIdPrefix, value, onChange } = props;
  return (
    <div
      className={`vault-toggle-card ${value ? "is-active" : ""}`}
      onClick={() => onChange(!value)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          onChange(!value);
        }
      }}
    >
      <div className="vault-toggle-card__meta">
        <div className="vault-toggle-card__title">
          <span>🛡 Только для БС</span>
          {value && <span className="vault-card-status-badge is-ok">Только БС</span>}
        </div>
        <span className="vault-toggle-card__desc">
          Конфиг будет выдаваться только пользователям с подключёнными Белыми списками (в обычную подписку не попадёт)
        </span>
      </div>
      <button
        id={`${inputIdPrefix}-wl-only`}
        type="button"
        className={`toggle${value ? " on" : ""}`}
        aria-checked={value}
        role="switch"
        onClick={(e) => {
          e.stopPropagation();
          onChange(!value);
        }}
        tabIndex={-1}
      />
    </div>
  );
}

export function SubscriptionTargetFields(props: {
  mode: ConfigVaultSubscriptionModeDto;
  userIds: number[];
  onModeChange: (mode: ConfigVaultSubscriptionModeDto) => void;
  onClearUsers: () => void;
  onOpenPicker: () => void;
}) {
  const { mode, userIds, onModeChange, onClearUsers, onOpenPicker } = props;
  return (
    <>
      <label className="field">
        <span>Кому добавлять в подписки</span>
        <select
          className="input"
          value={mode}
          onChange={(e) => {
            const next = e.target.value as ConfigVaultSubscriptionModeDto;
            onModeChange(next);
            if (next === "selected") {
              onOpenPicker();
            } else {
              onClearUsers();
            }
          }}
        >
          <option value="all">Всем подпискам</option>
          <option value="selected">Выбранным подпискам</option>
        </select>
      </label>
      {mode === "selected" && (
        <div className="field">
          <button type="button" className="btn" onClick={onOpenPicker}>
            Выбрать подписки
          </button>
          <span className="vault-hint">Выбрано: {userIds.length}</span>
        </div>
      )}
    </>
  );
}
