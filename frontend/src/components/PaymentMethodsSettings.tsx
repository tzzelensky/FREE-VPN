import { lazy, Suspense, type ReactNode } from "react";
import type { PaymentMethodKind, ShopCustomPaymentMethodDto, ShopPaymentMethodsDto } from "../api";
import { adminT, useAdminI18n } from "../i18n/adminI18n";
import {
  CUSTOM_PAYMENT_LABEL_MAX,
  CUSTOM_PAYMENT_METHODS_MAX,
  CUSTOM_PAYMENT_NOTE_MAX,
  formatPaymentPhone,
  isHttpUrl,
  isValidPaymentPhone,
  newCustomPaymentMethod,
  normalizePaymentPhone,
} from "../lib/shopPaymentMethods";

const PaymentQrUploader = lazy(() => import("./PaymentQrUploader"));

type Props = {
  value: ShopPaymentMethodsDto;
  paymentUrl: string;
  onChange: (next: ShopPaymentMethodsDto) => void;
  onPaymentUrlChange: (url: string) => void;
};

type PreviewChip = { key: string; label: string; kind: PaymentMethodKind };

const KIND_ICON: Record<PaymentMethodKind, string> = { link: "🔗", qr: "📷", phone: "📱" };

const KIND_SUBTITLE: Record<PaymentMethodKind, string> = {
  link: "ссылка",
  qr: "QR-код",
  phone: "по номеру телефона",
};

const CUSTOM_MARK_COLORS = ["#7c3aed", "#0ea5e9", "#f97316", "#db2777", "#0d9488", "#4f46e5", "#ca8a04", "#64748b"];

function customMarkColor(id: string): string {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return CUSTOM_MARK_COLORS[h % CUSTOM_MARK_COLORS.length]!;
}

function MethodStatus({ on, url }: { on: boolean; url: string }) {
  const { t } = useAdminI18n();
  if (!on) return <span className="shop-redesign-pill is-off">{t("скрыт")}</span>;
  if (!url.trim()) return <span className="shop-redesign-pill is-off">{t("не задано")}</span>;
  if (!isHttpUrl(url)) return <span className="shop-redesign-pill is-warn">{t("неверная ссылка")}</span>;
  return <span className="shop-redesign-pill is-on">{t("настроено")}</span>;
}

function PhoneStatus({ on, phone }: { on: boolean; phone: string }) {
  const { t } = useAdminI18n();
  if (!on) return <span className="shop-redesign-pill is-off">{t("скрыт")}</span>;
  if (!phone.trim()) return <span className="shop-redesign-pill is-off">{t("не задано")}</span>;
  if (!isValidPaymentPhone(phone)) return <span className="shop-redesign-pill is-warn">{t("неверный номер")}</span>;
  return <span className="shop-redesign-pill is-on">{t("настроено")}</span>;
}

function customConfigured(c: ShopCustomPaymentMethodDto): boolean {
  return c.kind === "phone" ? isValidPaymentPhone(c.phone) : isHttpUrl(c.url);
}

function MethodSwitch({ on, label, onToggle }: { on: boolean; label: string; onToggle: () => void }) {
  const { t } = useAdminI18n();
  return (
    <button
      type="button"
      className={`toggle toggle-sm ${on ? "on" : ""}`}
      title={on ? t("{label}: показывается клиенту", { label }) : t("{label}: скрыт от клиента", { label })}
      aria-label={t("Показывать «{label}» клиенту", { label })}
      aria-pressed={on}
      onClick={onToggle}
    />
  );
}

function QrMarkIcon() {
  return (
    <svg viewBox="0 0 24 24">
      <rect x="4" y="4" width="6" height="6" rx="1" />
      <rect x="14" y="4" width="6" height="6" rx="1" />
      <rect x="4" y="14" width="6" height="6" rx="1" />
      <path d="M14 14h2.5v2.5H14zM17.5 17.5H20V20h-2.5z" />
    </svg>
  );
}

function PhoneIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
      <path d="M11 18.2h2" />
    </svg>
  );
}

function LinkIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3a4.5 4.5 0 0 0-6.4-6.4l-1 1" />
      <path d="M14 10a4.5 4.5 0 0 0-6.4 0l-3 3a4.5 4.5 0 0 0 6.4 6.4l1-1" />
    </svg>
  );
}

function Tile({
  mark,
  title,
  subtitle,
  status,
  toggle,
  muted,
  off,
  wide,
  children,
}: {
  mark: ReactNode;
  title: ReactNode;
  subtitle: string;
  status: ReactNode;
  toggle: ReactNode;
  muted: boolean;
  off: boolean;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`pay-method-tile${wide ? " pay-method-tile--wide" : ""}${muted ? " is-muted" : ""}${off ? " is-off" : ""}`}>
      <div className="pay-method-tile__head">
        {mark}
        <div className="pay-method-tile__title">
          <strong>{title}</strong>
          <span>{subtitle}</span>
        </div>
        {status}
        {toggle}
      </div>
      <div className="pay-method-tile__body">{children}</div>
    </div>
  );
}

function previewChips(value: ShopPaymentMethodsDto, paymentUrl: string): PreviewChip[] {
  const out: PreviewChip[] = [];
  if (value.tbank_enabled && isHttpUrl(paymentUrl)) out.push({ key: "tbank", label: adminT("T-Банк"), kind: "link" });
  if (value.sber_enabled && isHttpUrl(value.sber_url)) out.push({ key: "sber", label: adminT("Сбер"), kind: "link" });
  if (value.qr_enabled && isHttpUrl(value.qr_url)) out.push({ key: "qr", label: "QR-code", kind: "qr" });
  for (const c of value.custom) {
    if (c.enabled && c.label.trim() && customConfigured(c)) out.push({ key: c.id, label: c.label.trim(), kind: c.kind });
  }
  return out;
}

export default function PaymentMethodsSettings({ value, paymentUrl, onChange, onPaymentUrlChange }: Props) {
  const { t } = useAdminI18n();
  const patch = (p: Partial<ShopPaymentMethodsDto>) => onChange({ ...value, ...p });
  const patchCustom = (id: string, p: Partial<ShopCustomPaymentMethodDto>) =>
    patch({ custom: value.custom.map((c) => (c.id === id ? { ...c, ...p } : c)) });
  const removeCustom = (c: ShopCustomPaymentMethodDto) => {
    if ((c.url.trim() || c.phone.trim() || c.label.trim()) && !window.confirm(t("Удалить способ оплаты «{name}»?", { name: c.label.trim() || t("без названия") }))) return;
    patch({ custom: value.custom.filter((x) => x.id !== c.id) });
  };
  const muted = !value.enabled;
  const chips = previewChips(value, paymentUrl);
  const canAdd = value.custom.length < CUSTOM_PAYMENT_METHODS_MAX;

  return (
    <>
      <div className="shop-toggle-row shop-redesign-toggle pay-methods-card__toggle">
        <div>
          <label>{t("Включить новые способы оплаты")}</label>
          <p className="field-hint" style={{ marginTop: "0.25rem" }}>
            {value.enabled
              ? t("Клиент выбирает способ оплаты. Скрытые способы и способы без ссылки не показываются.")
              : t("Пока выключено — в боте и WebApp одна ссылка (T-Банк), как раньше.")}
          </p>
        </div>
        <button
          type="button"
          className={`toggle ${value.enabled ? "on" : ""}`}
          title={value.enabled ? t("Новые способы оплаты включены") : t("Новые способы оплаты выключены")}
          aria-label={t("Включить новые способы оплаты")}
          aria-pressed={value.enabled}
          onClick={() => patch({ enabled: !value.enabled })}
        />
      </div>

      <div className={`pay-methods-preview${muted ? " is-legacy" : ""}`} aria-live="polite">
        <span className="pay-methods-preview__label">{t("Клиент увидит:")}</span>
        {muted ? (
          <span className="pay-methods-preview__legacy">{t("одну кнопку «Перейти к оплате» (T-Банк)")}</span>
        ) : chips.length === 0 ? (
          <span className="pay-methods-preview__empty">{t("ничего — включите хотя бы один способ со ссылкой")}</span>
        ) : (
          chips.map((c) => (
            <span key={c.key} className={`pay-methods-preview__chip pay-methods-preview__chip--${c.kind}`}>
              {KIND_ICON[c.kind]} {c.label}
            </span>
          ))
        )}
      </div>

      <div className="pay-methods-grid">
        <Tile
          mark={
            <span className="pay-method-mark pay-method-mark--tbank" aria-hidden>
              Т
            </span>
          }
          title={t("T-Банк")}
          subtitle={t("Основная ссылка на оплату")}
          status={<MethodStatus on={value.tbank_enabled || muted} url={paymentUrl} />}
          toggle={<MethodSwitch on={value.tbank_enabled} label={t("T-Банк")} onToggle={() => patch({ tbank_enabled: !value.tbank_enabled })} />}
          muted={false}
          off={!value.tbank_enabled && !muted}
        >
          <div className="form-field">
            <label htmlFor="pay-url-tbank">{t("Ссылка на оплату")}</label>
            <input
              id="pay-url-tbank"
              value={paymentUrl}
              onChange={(e) => onPaymentUrlChange(e.target.value)}
              placeholder="https://…"
              autoComplete="off"
            />
            <p className="field-hint">{t("Если пусто — кнопка оплаты в боте скрыта. Тумблер действует только при новых способах.")}</p>
          </div>
        </Tile>

        <Tile
          mark={
            <span className="pay-method-mark pay-method-mark--sber" aria-hidden>
              <svg viewBox="0 0 24 24">
                <path d="M20 8.2A9 9 0 1 1 17.6 5" />
                <path d="M7.6 11.6 11 15l8.6-8.6" />
              </svg>
            </span>
          }
          title={t("Сбер")}
          subtitle={t("Вторая ссылка на оплату")}
          status={<MethodStatus on={value.sber_enabled} url={value.sber_url} />}
          toggle={<MethodSwitch on={value.sber_enabled} label={t("Сбер")} onToggle={() => patch({ sber_enabled: !value.sber_enabled })} />}
          muted={muted}
          off={!value.sber_enabled}
        >
          <div className="form-field">
            <label htmlFor="pay-url-sber">{t("Ссылка на оплату")}</label>
            <input
              id="pay-url-sber"
              value={value.sber_url}
              onChange={(e) => patch({ sber_url: e.target.value })}
              placeholder="https://…"
              autoComplete="off"
            />
            <p className="field-hint">{t("Пусто — вариант «Сбер» клиенту не показывается.")}</p>
          </div>
        </Tile>

        <Tile
          wide
          mark={
            <span className="pay-method-mark pay-method-mark--qr" aria-hidden>
              <QrMarkIcon />
            </span>
          }
          title="QR-code"
          subtitle={t("Загрузите фото QR — ссылка расшифруется автоматически")}
          status={<MethodStatus on={value.qr_enabled} url={value.qr_url} />}
          toggle={<MethodSwitch on={value.qr_enabled} label="QR-code" onToggle={() => patch({ qr_enabled: !value.qr_enabled })} />}
          muted={muted}
          off={!value.qr_enabled}
        >
          <Suspense fallback={null}>
            <PaymentQrUploader url={value.qr_url} onChange={(qr_url) => patch({ qr_url })} />
          </Suspense>
        </Tile>

        {value.custom.map((c, i) => {
          const name = c.label.trim() || t("Новый способ");
          return (
            <Tile
              key={c.id}
              wide
              mark={
                <span className="pay-method-mark pay-method-mark--custom" style={{ background: customMarkColor(c.id) }} aria-hidden>
                  {c.label.trim() ? c.label.trim()[0]!.toUpperCase() : "+"}
                </span>
              }
              title={name}
              subtitle={`${t("Свой способ")} · ${t(KIND_SUBTITLE[c.kind])}`}
              status={c.kind === "phone" ? <PhoneStatus on={c.enabled} phone={c.phone} /> : <MethodStatus on={c.enabled} url={c.url} />}
              toggle={<MethodSwitch on={c.enabled} label={name} onToggle={() => patchCustom(c.id, { enabled: !c.enabled })} />}
              muted={muted}
              off={!c.enabled}
            >
              <div className="pay-custom-row">
                <div className="form-field">
                  <label htmlFor={`pay-custom-label-${c.id}`}>{t("Название для клиента")}</label>
                  <input
                    id={`pay-custom-label-${c.id}`}
                    value={c.label}
                    maxLength={CUSTOM_PAYMENT_LABEL_MAX}
                    onChange={(e) => patchCustom(c.id, { label: e.target.value })}
                    placeholder={i === 0 ? t("Например, ЮMoney") : t("Название")}
                    autoComplete="off"
                    autoFocus={!c.label && !c.url && !c.phone}
                  />
                </div>
                <div className="form-field">
                  <span className="pay-custom-kind__label">{t("Тип")}</span>
                  <div className="pay-custom-kind" role="radiogroup" aria-label={t("Тип способа оплаты")}>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={c.kind === "link"}
                      className={c.kind === "link" ? "is-active" : ""}
                      onClick={() => patchCustom(c.id, { kind: "link" })}
                    >
                      <LinkIcon /> {t("Ссылка")}
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={c.kind === "qr"}
                      className={c.kind === "qr" ? "is-active" : ""}
                      onClick={() => patchCustom(c.id, { kind: "qr" })}
                    >
                      <QrMarkIcon /> QR-code
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={c.kind === "phone"}
                      className={c.kind === "phone" ? "is-active" : ""}
                      onClick={() => patchCustom(c.id, { kind: "phone" })}
                    >
                      <PhoneIcon /> {t("По телефону")}
                    </button>
                  </div>
                </div>
              </div>
              {c.kind === "qr" ? (
                <Suspense fallback={null}>
                  <PaymentQrUploader url={c.url} inputId={`pay-custom-qr-${c.id}`} onChange={(url) => patchCustom(c.id, { url })} />
                </Suspense>
              ) : c.kind === "phone" ? (
                <div className="pay-custom-phone">
                  <div className="form-field">
                    <label htmlFor={`pay-custom-phone-${c.id}`}>{t("Номер телефона")}</label>
                    <input
                      id={`pay-custom-phone-${c.id}`}
                      type="tel"
                      inputMode="tel"
                      value={c.phone}
                      onChange={(e) => patchCustom(c.id, { phone: e.target.value })}
                      onBlur={() => {
                        if (normalizePaymentPhone(c.phone)) patchCustom(c.id, { phone: formatPaymentPhone(c.phone) });
                      }}
                      placeholder="909 123-45-67"
                      autoComplete="off"
                    />
                    <p className="field-hint">
                      {t("Российский мобильный: 909…, 8909… или +7909… Клиент увидит номер крупно и сможет скопировать.")}
                      {c.phone.trim() && !isValidPaymentPhone(c.phone) ? (
                        <>
                          {" "}
                          <span className="pay-phone-invalid">{t("Сейчас номер не похож на РФ мобильный.")}</span>
                        </>
                      ) : null}
                    </p>
                  </div>
                  <div className="form-field">
                    <label htmlFor={`pay-custom-note-${c.id}`}>{t("Банк и получатель (необязательно)")}</label>
                    <input
                      id={`pay-custom-note-${c.id}`}
                      value={c.note}
                      maxLength={CUSTOM_PAYMENT_NOTE_MAX}
                      onChange={(e) => patchCustom(c.id, { note: e.target.value })}
                      placeholder={t("Например, Т-Банк · Иван И.")}
                      autoComplete="off"
                    />
                    <p className="field-hint">{t("Показывается под номером, чтобы клиент проверил получателя.")}</p>
                  </div>
                  <div className="shop-toggle-row pay-custom-bank-apps">
                    <div>
                      <label>{t("Кнопка выбора банка (СБП)")}</label>
                      <p className="field-hint" style={{ marginTop: "0.25rem" }}>
                        {t("Клиент сможет открыть список банков и перейти в приложение. По умолчанию выключено.")}
                      </p>
                    </div>
                    <button
                      type="button"
                      className={`toggle toggle-sm ${c.bank_apps_enabled ? "on" : ""}`}
                      title={c.bank_apps_enabled ? t("Выбор банка включён") : t("Выбор банка выключен")}
                      aria-label={t("Кнопка выбора банка СБП")}
                      aria-pressed={c.bank_apps_enabled === true}
                      onClick={() => patchCustom(c.id, { bank_apps_enabled: !c.bank_apps_enabled })}
                    />
                  </div>
                </div>
              ) : (
                <div className="form-field">
                  <label htmlFor={`pay-custom-url-${c.id}`}>{t("Ссылка на оплату")}</label>
                  <input
                    id={`pay-custom-url-${c.id}`}
                    value={c.url}
                    onChange={(e) => patchCustom(c.id, { url: e.target.value })}
                    placeholder="https://…"
                    autoComplete="off"
                  />
                </div>
              )}
              <div className="pay-custom-foot">
                <button type="button" className="ghost danger pay-custom-remove" onClick={() => removeCustom(c)}>
                  {t("Удалить способ")}
                </button>
              </div>
            </Tile>
          );
        })}

        <button
          type="button"
          className={`pay-method-add${muted ? " is-muted" : ""}`}
          disabled={!canAdd}
          onClick={() => patch({ custom: [...value.custom, newCustomPaymentMethod()] })}
        >
          <span className="pay-method-add__plus" aria-hidden>
            +
          </span>
          <span className="pay-method-add__text">
            <strong>{t("Добавить способ оплаты")}</strong>
            <span>
              {canAdd ? t("Своё название: ссылка, QR-код или номер телефона") : t("Максимум {count} своих способов", { count: CUSTOM_PAYMENT_METHODS_MAX })}
            </span>
          </span>
        </button>
      </div>
    </>
  );
}
