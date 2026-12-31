import type { TriggerButtonDto } from "../../api";
import { CALLBACK_PRESETS } from "./triggerMailingMeta";

export function TriggerInlineButtonsCard(props: {
  buttons: TriggerButtonDto[];
  onAddButton: () => void;
  onUpdateButton: (index: number, patch: Partial<TriggerButtonDto>) => void;
  onRemoveButton: (index: number) => void;
}) {
  const { buttons, onAddButton, onUpdateButton, onRemoveButton } = props;

  return (
    <section className="panel trigger-card-bento">
      <div className="trigger-card-bento-head">
        <div>
          <h3 className="trigger-card-bento-title">Инлайн-кнопки Telegram</h3>
          <p className="field-hint" style={{ margin: "0.2rem 0 0" }}>
            Кнопки под сообщением (переход к оплате, в профиль или на внешний сайт)
          </p>
        </div>
        <button type="button" className="ghost trigger-add-btn" onClick={onAddButton}>
          + Добавить кнопку
        </button>
      </div>

      <div className="trigger-buttons-list-bento">
        {buttons.map((b, i) => (
          <div key={i} className="trigger-button-row-bento">
            <div className="trigger-btn-field trigger-btn-field--text">
              <span className="trigger-mini-label">Название кнопки</span>
              <input
                className="input"
                value={b.text}
                onChange={(e) => onUpdateButton(i, { text: e.target.value })}
                placeholder="Текст на кнопке"
              />
            </div>
            <div className="trigger-btn-field trigger-btn-field--kind">
              <span className="trigger-mini-label">Тип действия</span>
              <select
                className="input"
                value={b.kind}
                onChange={(e) => onUpdateButton(i, { kind: e.target.value as "callback" | "url" })}
              >
                <option value="callback">Действие в боте (Callback)</option>
                <option value="url">Внешняя ссылка (URL)</option>
              </select>
            </div>
            <div className="trigger-btn-field trigger-btn-field--target">
              <span className="trigger-mini-label">
                {b.kind === "url" ? "Ссылка (URL)" : "Команда бота"}
              </span>
              {b.kind === "url" ? (
                <input
                  className="input"
                  value={b.url ?? ""}
                  onChange={(e) => onUpdateButton(i, { url: e.target.value })}
                  placeholder="https://example.com"
                />
              ) : (
                <select
                  className="input"
                  value={b.callback ?? "pay"}
                  onChange={(e) => onUpdateButton(i, { callback: e.target.value })}
                >
                  {CALLBACK_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <button
              type="button"
              className="ghost trigger-btn-delete"
              title="Удалить кнопку"
              onClick={() => onRemoveButton(i)}
            >
              ✕
            </button>
          </div>
        ))}

        {buttons.length === 0 ? (
          <div className="trigger-buttons-empty">
            У этого шага нет инлайн-кнопок. Добавьте кнопку «Оплатить» или «Моя подписка», чтобы повысить конверсию.
          </div>
        ) : null}
      </div>
    </section>
  );
}
