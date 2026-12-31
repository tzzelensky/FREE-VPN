import React from "react";
import type { ConfigVaultKeyDto, VlessCheckStatusDto } from "../../api";
import VaultKeyJsonPanel from "../VaultKeyJsonPanel";
import VaultCopyBtn from "./VaultCopyBtn";
import { VAULT_STATUS_LABEL, formatVaultDt } from "../../lib/vaultUtils";

function maskSecretUri(s: string): string {
  const t = String(s ?? "").trim();
  if (t.length <= 16) return "••••••••";
  return `${t.slice(0, 8)}••••••••${t.slice(-8)}`;
}

type SubscriptionTargetsModalProps = {
  open: boolean;
  assignKey: ConfigVaultKeyDto | null;
  busy: boolean;
  renderSubscriptionTargetFields: () => React.ReactNode;
  onClose: () => void;
  onSave: () => void;
};

export function ConfigVaultSubscriptionTargetsModal({
  open,
  assignKey,
  busy,
  renderSubscriptionTargetFields,
  onClose,
  onSave,
}: SubscriptionTargetsModalProps) {
  if (!open || !assignKey) return null;
  return (
    <div className="modal-backdrop">
      <div className="modal modal--sm vault-modal">
        <div className="modal-head">
          <h2>Кому в подписках: {assignKey.name}</h2>
          <button type="button" className="modal-close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="modal-body">{renderSubscriptionTargetFields()}</div>
        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            Отмена
          </button>
          <button type="button" className="btn primary" disabled={busy} onClick={onSave}>
            Сохранить
          </button>
        </div>
      </div>
    </div>
  );
}

type ViewKeyModalProps = {
  viewKey: ConfigVaultKeyDto | null;
  viewTab: "overview" | "json";
  setViewTab: (t: "overview" | "json") => void;
  viewFullUri: boolean;
  viewRawUri: string | null;
  viewProfileJson: Record<string, unknown> | null;
  viewJsonLoading: boolean;
  busy: boolean;
  onClose: () => void;
  onRevealFull: () => void;
  onCopyUri: (uri: string) => void;
  onShowToast: (kind: "ok" | "err", text: string) => void;
  onCheckOne: (k: ConfigVaultKeyDto) => void;
  onToggleSubs: (k: ConfigVaultKeyDto, next: boolean) => void;
  onOpenSubscriptionTargets: (k: ConfigVaultKeyDto) => void;
  onOpenEdit: (k: ConfigVaultKeyDto, rawUri: string) => void;
  onDelete: (k: ConfigVaultKeyDto) => void;
};

export function ConfigVaultViewKeyModal({
  viewKey,
  viewTab,
  setViewTab,
  viewFullUri,
  viewRawUri,
  viewProfileJson,
  viewJsonLoading,
  busy,
  onClose,
  onRevealFull,
  onCopyUri,
  onShowToast,
  onCheckOne,
  onToggleSubs,
  onOpenSubscriptionTargets,
  onOpenEdit,
  onDelete,
}: ViewKeyModalProps) {
  if (!viewKey) return null;
  return (
    <div className="modal-backdrop">
      <div className="modal vault-modal">
        <div className="modal-head">
          <h2>{viewKey.name}</h2>
          <button type="button" className="modal-close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="modal-body">
          <div className="vault-view-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={viewTab === "overview"}
              className={viewTab === "overview" ? "active" : ""}
              onClick={() => setViewTab("overview")}
            >
              Обзор
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewTab === "json"}
              className={viewTab === "json" ? "active" : ""}
              onClick={() => setViewTab("json")}
            >
              JSON
            </button>
          </div>
          {viewTab === "overview" ? (
            <>
              <div className="vault-uri-capsule" style={{ marginBottom: "0.75rem" }}>
                <code className="vault-uri">
                  {viewFullUri && viewRawUri ? viewRawUri : maskSecretUri(viewKey.masked_uri)}
                </code>
                {viewRawUri && <VaultCopyBtn onCopy={() => onCopyUri(viewRawUri)} />}
              </div>

              {!viewFullUri && (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{ alignSelf: "flex-start", marginBottom: "0.5rem" }}
                  onClick={onRevealFull}
                >
                  Показать ключ полностью
                </button>
              )}

              <dl className="vault-dl">
                <dt>Статус</dt>
                <dd>{VAULT_STATUS_LABEL[viewKey.last_check_status as VlessCheckStatusDto] ?? viewKey.last_check_status}</dd>
                <dt>Последняя проверка</dt>
                <dd>{formatVaultDt(viewKey.last_check_at)}</dd>
                <dt>Задержка</dt>
                <dd>{viewKey.last_check_latency_ms != null ? `${viewKey.last_check_latency_ms} мс` : "—"}</dd>
                <dt>Ошибка</dt>
                <dd>{viewKey.last_error ?? "—"}</dd>
                <dt>В подписках</dt>
                <dd>
                  {viewKey.is_in_subscriptions
                    ? "Да (раздаётся клиентам)"
                    : viewKey.added_to_subscriptions && viewKey.last_check_status === "available"
                      ? "В резерве (доступен, но не вошёл в лимит быстрых конфигов)"
                      : viewKey.added_to_subscriptions && viewKey.last_check_status !== "available"
                        ? viewKey.last_check_status === "never"
                          ? "Ожидает первой проверки"
                          : "Исключён из-за недоступности"
                        : "Нет (только в хранилище)"}
                </dd>
                {viewKey.is_in_subscriptions && (
                  <>
                    <dt>Кому в подписках</dt>
                    <dd>{viewKey.subscription_label ?? "Всем подпискам"}</dd>
                  </>
                )}
                <dt>Активен</dt>
                <dd>{viewKey.active ? "Да" : "Нет"}</dd>
                <dt>Уведомления</dt>
                <dd>{viewKey.notify_on_fail ? "Включены" : "Выключены"}</dd>
              </dl>
            </>
          ) : (
            <VaultKeyJsonPanel
              profileJson={viewProfileJson}
              loading={viewJsonLoading}
              onCopied={() => onShowToast("ok", "JSON скопирован")}
              onCopyError={() => onShowToast("err", "Не удалось скопировать")}
            />
          )}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn" disabled={busy} onClick={() => onCheckOne(viewKey)}>
            Проверить сейчас
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => onToggleSubs(viewKey, !viewKey.added_to_subscriptions)}
          >
            {viewKey.added_to_subscriptions ? "Убрать из подписок" : "Добавить в подписки"}
          </button>
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => {
              onClose();
              onOpenSubscriptionTargets(viewKey);
            }}
          >
            Кому в подписках
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => {
              onClose();
              onOpenEdit(viewKey, viewRawUri ?? "");
            }}
          >
            Редактировать
          </button>
          <button type="button" className="btn danger" onClick={() => onDelete(viewKey)}>
            Удалить
          </button>
          <button type="button" className="btn" onClick={onClose}>
            Закрыть
          </button>
        </div>
      </div>
    </div>
  );
}

type JsonImportModalProps = {
  open: boolean;
  formName: string;
  setFormName: (v: string) => void;
  jsonText: string;
  setJsonText: (v: string) => void;
  busy: boolean;
  renderWhitelistOnlyToggleCard: (id: string) => React.ReactNode;
  onClose: () => void;
  onImport: () => void;
};

export function ConfigVaultJsonImportModal({
  open,
  formName,
  setFormName,
  jsonText,
  setJsonText,
  busy,
  renderWhitelistOnlyToggleCard,
  onClose,
  onImport,
}: JsonImportModalProps) {
  if (!open) return null;
  return (
    <div className="modal-backdrop">
      <div className="modal modal-import vault-modal">
        <div className="modal-head">
          <h2>Импорт из JSON</h2>
          <button type="button" className="modal-close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="modal-body">
          <label className="field">
            <span>Название (опционально)</span>
            <input className="input" value={formName} onChange={(e) => setFormName(e.target.value)} />
          </label>
          <label className="field">
            <span>JSON-конфиг Xray/Happ или экспорт хранилища</span>
            <textarea className="input" rows={12} value={jsonText} onChange={(e) => setJsonText(e.target.value)} />
          </label>
          <p className="vault-hint">
            Поддерживаются конфиги Happ/Xray (routing/dns сохраняются в подписке) и JSON-экспорт с полем keys.
            Повторный импорт того же узла обновит полный JSON-профиль.
          </p>
          {renderWhitelistOnlyToggleCard("json-cfg")}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn" onClick={onClose}>
            Отмена
          </button>
          <button type="button" className="btn primary" disabled={busy} onClick={onImport}>
            Импортировать
          </button>
        </div>
      </div>
    </div>
  );
}
