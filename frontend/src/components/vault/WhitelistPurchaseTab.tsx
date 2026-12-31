import type { Dispatch, SetStateAction } from "react";
import {
  patchWhitelistPurchaseSettings,
  patchWhitelistVaultSettings,
  type WhitelistVaultOverviewDto,
  type WhitelistVaultSettingsDto,
} from "../../api";

type PurchaseForm = WhitelistVaultSettingsDto["purchase"];

type Props = {
  data: WhitelistVaultOverviewDto | null;
  setData: Dispatch<SetStateAction<WhitelistVaultOverviewDto | null>>;
  purchaseForm: PurchaseForm;
  setPurchaseForm: Dispatch<SetStateAction<PurchaseForm | null>>;
  busy: boolean;
  usersLoading: boolean;
  embeddedTab?: boolean;
  onOpenBsUsersModal: () => void;
  onWhitelistEnabledChange?: (enabled: boolean) => void;
  runBusy: (fn: () => Promise<void>) => Promise<void>;
  showToast: (type: "ok" | "err", text: string) => void;
};

export default function WhitelistPurchaseTab({
  data,
  setData,
  purchaseForm,
  setPurchaseForm,
  busy,
  usersLoading,
  embeddedTab,
  onOpenBsUsersModal,
  onWhitelistEnabledChange,
  runBusy,
  showToast,
}: Props) {
  return (
    <div className="vault-purchase-studio">
      {embeddedTab && (
        <div
          className="vault-card-section"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: "1rem",
            flexWrap: "wrap",
            marginBottom: "1rem",
          }}
        >
          <div className="vault-master-widget-lead">
            <span className={`vault-status-beacon ${data?.settings.enabled ? "is-online" : ""}`} aria-hidden />
            <div>
              <div className="vault-master-widget-title">
                {data?.settings.enabled ? "Белые списки (БС) активны" : "Белые списки (БС) отключены"}
              </div>
              <div className="vault-master-widget-sub">
                {data?.settings.enabled
                  ? "Конфиги с флагом «Только для БС» выдаются клиентам с БС"
                  : "Включите, чтобы выдавать БС-конфиги и показывать покупку в боте/Mini App"}
              </div>
            </div>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "0.75rem", flexWrap: "wrap" }}>
            <button
              type="button"
              className="btn vault-btn-icon"
              disabled={busy || usersLoading}
              onClick={onOpenBsUsersModal}
            >
              <span>Доступ клиентам (БС)</span>
            </button>
            <button
              type="button"
              className={`toggle ${data?.settings.enabled ? "on" : ""}`}
              disabled={busy || !data}
              aria-pressed={data?.settings.enabled ?? false}
              title={data?.settings.enabled ? "Отключить белые списки" : "Включить белые списки"}
              onClick={() =>
                void runBusy(async () => {
                  if (!data) return;
                  const next = !data.settings.enabled;
                  const r = await patchWhitelistVaultSettings({ enabled: next });
                  setData((d) => (d ? { ...d, settings: r.settings, disabled_warning: r.disabled_warning } : d));
                  onWhitelistEnabledChange?.(next);
                  showToast("ok", next ? "Белые списки включены" : "Белые списки выключены");
                })
              }
            />
          </div>
        </div>
      )}
      <div className="vault-studio-grid">
        {/* Column 1: Config Form */}
        <div className="vault-card-section">
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <h2 className="vault-section-title" style={{ margin: 0 }}>
              Параметры продажи БС
            </h2>
            {data?.sale_keys_count != null && (
              <span className="vault-badge vault-badge--sale">
                В продаже: {data.sale_keys_count} ключей
              </span>
            )}
          </div>

          <p className="vault-hint" style={{ margin: 0 }}>
            После успешной оплаты VLESS-ключи белого списка будут автоматически добавлены в подписку клиента.
          </p>

          {data?.purchase_warning && (
            <div className="vault-warn" role="status">
              <svg viewBox="0 0 20 20" width="18" height="18" fill="currentColor" style={{ flexShrink: 0 }} aria-hidden>
                <path fillRule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 1 1-2 0 1 1 0 0 1 2 0zm-1-8a1 1 0 0 0-1 1v3a1 1 0 0 0 2 0V6a1 1 0 0 0-1-1z" clipRule="evenodd" />
              </svg>
              <span>{data.purchase_warning}</span>
            </div>
          )}

          <div
            className={`vault-master-banner ${
              purchaseForm.sale_enabled && data?.settings.enabled ? "is-enabled" : ""
            }`}
          >
            <div className="vault-master-info">
              <span
                className={`vault-status-beacon ${
                  purchaseForm.sale_enabled && data?.settings.enabled ? "is-online" : ""
                }`}
                aria-hidden
              />
              <div>
                <div className="vault-master-title">Продажа белых списков</div>
                <div className="vault-master-sub">
                  {purchaseForm.sale_enabled
                    ? "Отображается в магазине Telegram Mini App и боте"
                    : "Скрыто из каталога товаров"}
                </div>
              </div>
            </div>
            <button
              type="button"
              className={`toggle ${
                purchaseForm.sale_enabled && data?.settings.enabled ? "on" : ""
              }`}
              disabled={busy || !data?.settings.enabled}
              onClick={() =>
                setPurchaseForm((p) => (p ? { ...p, sale_enabled: !p.sale_enabled } : p))
              }
            />
          </div>

          {/* Price */}
          <div className="field">
            <label>
              <span style={{ fontWeight: 600 }}>Стоимость, ₽</span>
              <input
                className="input"
                type="number"
                min={0}
                value={purchaseForm.price_rub}
                onChange={(e) =>
                  setPurchaseForm((p) =>
                    p
                      ? {
                          ...p,
                          price_rub: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                        }
                      : p,
                  )
                }
                style={{ fontSize: "1.15rem", fontWeight: 700 }}
              />
            </label>
            <label>
              <span style={{ fontWeight: 600 }}>Стоимость в ⭐</span>
              <input
                className="input"
                type="number"
                min={0}
                value={purchaseForm.price_stars ?? 0}
                onChange={(e) =>
                  setPurchaseForm((p) =>
                    p
                      ? {
                          ...p,
                          price_stars: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                        }
                      : p,
                  )
                }
                style={{ fontSize: "1.15rem", fontWeight: 700 }}
              />
              <span className="field-hint" style={{ display: "block", marginTop: "0.3rem" }}>
                0 — покупка белых списков недоступна для оплаты Stars.
              </span>
            </label>
            <div className="vault-preset-chips">
              {[100, 150, 200, 300, 500].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="vault-preset-chip"
                  onClick={() =>
                    setPurchaseForm((p) => (p ? { ...p, price_rub: preset } : p))
                  }
                >
                  {preset} ₽
                </button>
              ))}
            </div>
          </div>

          {/* Duration */}
          <div className="field">
            <span style={{ fontWeight: 600, display: "block", marginBottom: "0.4rem" }}>
              Срок действия покупки
            </span>
            <div className="vault-duration-options">
              <div
                className={`vault-duration-card ${
                  purchaseForm.duration === "subscription_end" ? "is-active" : ""
                }`}
                onClick={() =>
                  setPurchaseForm((p) =>
                    p ? { ...p, duration: "subscription_end" } : p,
                  )
                }
              >
                <span className="vault-duration-icon">📅</span>
                <span className="vault-duration-label">До конца подписки</span>
                <span className="vault-hint" style={{ margin: 0, fontSize: "0.74rem" }}>
                  Синхронно с клиентом
                </span>
              </div>

              <div
                className={`vault-duration-card ${
                  purchaseForm.duration === "30_days" ? "is-active" : ""
                }`}
                onClick={() =>
                  setPurchaseForm((p) => (p ? { ...p, duration: "30_days" } : p))
                }
              >
                <span className="vault-duration-icon">⏱</span>
                <span className="vault-duration-label">30 дней</span>
                <span className="vault-hint" style={{ margin: 0, fontSize: "0.74rem" }}>
                  Фиксированный месяц
                </span>
              </div>

              <div
                className={`vault-duration-card ${
                  purchaseForm.duration === "forever" ? "is-active" : ""
                }`}
                onClick={() =>
                  setPurchaseForm((p) => (p ? { ...p, duration: "forever" } : p))
                }
              >
                <span className="vault-duration-icon">♾</span>
                <span className="vault-duration-label">Бессрочно</span>
                <span className="vault-hint" style={{ margin: 0, fontSize: "0.74rem" }}>
                  Без ограничения срока
                </span>
              </div>
            </div>
          </div>

          {/* Descriptions */}
          <label className="field">
            <span style={{ fontWeight: 600 }}>Описание для Telegram Mini App</span>
            <textarea
              className="input"
              rows={3}
              value={purchaseForm.miniapp_description}
              onChange={(e) =>
                setPurchaseForm((p) =>
                  p ? { ...p, miniapp_description: e.target.value } : p,
                )
              }
              placeholder="Например: Дополнительные VLESS-ключи для резервных узлов обхода блокировок."
            />
          </label>

          <label className="field">
            <span style={{ fontWeight: 600 }}>Описание для Telegram-бота</span>
            <textarea
              className="input"
              rows={3}
              value={purchaseForm.bot_description}
              onChange={(e) =>
                setPurchaseForm((p) => (p ? { ...p, bot_description: e.target.value } : p))
              }
              placeholder="Текст карточки в меню покупок бота."
            />
          </label>

          <button
            type="button"
            className="btn primary"
            disabled={busy}
            style={{ alignSelf: "flex-start", marginTop: "0.5rem" }}
            onClick={() =>
              void runBusy(async () => {
                const r = await patchWhitelistPurchaseSettings(purchaseForm);
                setData((d) =>
                  d ? { ...d, ...r, settings: { ...r.settings, purchase: r.settings.purchase } } : d,
                );
                setPurchaseForm(r.settings.purchase);
                showToast("ok", "Настройки покупки сохранены");
              })
            }
          >
            Сохранить настройки
          </button>
        </div>

        {/* Column 2: Live Client Preview */}
        <div className="vault-tg-preview-container">
          <span className="vault-tg-preview-header">
            <svg viewBox="0 0 20 20" width="16" height="16" fill="currentColor">
              <path d="M10 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" />
              <path fillRule="evenodd" d="M.664 10.59a1.651 1.651 0 0 1 0-1.186A10.004 10.004 0 0 1 10 3c4.257 0 7.893 2.66 9.336 6.41.147.381.146.804 0 1.186A10.004 10.004 0 0 1 10 17c-4.257 0-7.893-2.66-9.336-6.41zM14 10a4 4 0 1 1-8 0 4 4 0 0 1 8 0z" clipRule="evenodd" />
            </svg>
            <span>Превью в Telegram Mini App</span>
          </span>

          <div className="vault-miniapp-mockup-card">
            <div className="vault-miniapp-card-head">
              <div>
                <span className="vault-badge vault-badge--sale" style={{ marginBottom: "0.35rem" }}>
                  Дополнение
                </span>
                <h3 className="vault-miniapp-card-title">Белые списки (БС)</h3>
              </div>
              <div className="vault-miniapp-price-badge">
                <span>{purchaseForm.price_rub}</span>
                <span style={{ fontSize: "0.82rem" }}>₽</span>
              </div>
            </div>

            <p className="vault-miniapp-card-desc">
              {purchaseForm.miniapp_description ||
                "Дополнительные резервные узлы и ключи для стабильного соединения."}
            </p>

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingTop: "0.5rem", borderTop: "1px solid var(--border)" }}>
              <span className="vault-hint" style={{ margin: 0 }}>
                Срок:{" "}
                {purchaseForm.duration === "subscription_end"
                  ? "До конца основной подписки"
                  : purchaseForm.duration === "30_days"
                    ? "30 дней"
                    : "Бессрочно"}
              </span>
              <button type="button" className="btn btn-sm primary" disabled style={{ pointerEvents: "none" }}>
                Купить
              </button>
            </div>
          </div>

          <span className="vault-tg-preview-header" style={{ marginTop: "1rem" }}>
            <span>Превью в боте Telegram</span>
          </span>

          <div className="vault-tg-mockup">
            <div className="vault-tg-chat-bubble">
              <strong style={{ fontSize: "0.95rem" }}>🛡 Белые списки (БС)</strong>
              <p className="vault-tg-bubble-text">
                {purchaseForm.bot_description ||
                  "Ключи белого списка для обхода глушилок. Будут добавлены прямо в вашу подписку."}
              </p>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "0.25rem" }}>
                <span style={{ fontWeight: 700, color: "var(--accent)" }}>
                  {purchaseForm.price_rub} ₽
                </span>
                <span className="vault-tg-bubble-time">12:00</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
