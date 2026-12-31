import type { MySubDevicesInfoDto } from "../../api";
import SecondaryButton from "./SecondaryButton";
import PrimaryButton from "./PrimaryButton";
import Card from "./Card";
import { useWebAppI18n } from "../../i18n/webappI18n";

type Device = MySubDevicesInfoDto["devices"][number];

type Props = {
  device: Device;
  purchasePriceRub?: number;
  /** Круглые иконки вместо текстовых кнопок. */
  iconActions?: boolean;
  onRename: () => void;
  onRemove: () => void;
  onAddSlot?: () => void;
};

function IconPencil() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17z" />
      <path d="M13.5 6.5l3 3" />
    </svg>
  );
}

function IconTrash() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 8h14" />
      <path d="M9 8V6.5A1.5 1.5 0 0 1 10.5 5h3A1.5 1.5 0 0 1 15 6.5V8" />
      <path d="M7.5 8l.7 11.2A1.5 1.5 0 0 0 9.7 20.5h4.6a1.5 1.5 0 0 0 1.5-1.3L16.5 8" />
    </svg>
  );
}

function formatLastSeen(iso: string, todayLabel: string, locale: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const now = new Date();
  const sameDay =
    d.getDate() === now.getDate() && d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear();
  if (sameDay) return todayLabel;
  return d.toLocaleDateString(locale);
}

export default function DeviceCard({ device, purchasePriceRub, iconActions, onRename, onRemove, onAddSlot }: Props) {
  const { t, dateLocale } = useWebAppI18n();
  const disabled = device.status === "over_limit";

  if (iconActions) {
    return (
      <div className={`mn-device-row${disabled ? " is-disabled" : ""}`}>
        <span className="mn-device-row__icon" aria-hidden>
          {device.device_icon || "📱"}
        </span>
        <span className="mn-device-row__meta">
          <strong>{device.device_name}</strong>
          <span>{disabled ? t("отключено · лимит") : device.device_type || t("устройство")}</span>
        </span>
        {!disabled ? (
          <button type="button" className="mn-device-row__btn" aria-label={t("Переименовать")} onClick={onRename}>
            <IconPencil />
          </button>
        ) : null}
        <button type="button" className="mn-device-row__btn mn-device-row__btn--danger" aria-label={t("Удалить")} onClick={onRemove}>
          <IconTrash />
        </button>
      </div>
    );
  }

  if (disabled) {
    return (
      <Card className="mn-device-card mn-device-card--disabled" padding="compact">
        <div className="mn-device-card__status-row">
          <span className="mn-device-card__badge mn-device-card__badge--warn">{t("Отключено")}</span>
          <span className="mn-device-card__status-hint">{t("Превышен лимит")}</span>
        </div>
        <div className="mn-device-card__head">
          <span className="mn-device-card__icon mn-device-card__icon--muted">{device.device_icon || "📱"}</span>
          <div>
            <strong className="mn-device-card__name--muted">{device.device_name}</strong>
            <p className="mn-muted">{t("Последняя активность: {date}", { date: formatLastSeen(device.last_seen_at, t("сегодня"), dateLocale) })}</p>
          </div>
        </div>
        <p className="mn-device-card__disabled-text">
          {t("Это устройство отключено из‑за снижения лимита. Удалите его или добавьте место, чтобы снова подключиться.")}
        </p>
        <div className="mn-device-card__actions mn-device-card__actions--disabled">
          <button type="button" className="mn-link-danger" onClick={onRemove}>
            {t("Удалить устройство")}
          </button>
          {onAddSlot && purchasePriceRub ? (
            <PrimaryButton fullWidth onClick={onAddSlot}>
              {t("Добавить место · {price} ₽", { price: purchasePriceRub })}
            </PrimaryButton>
          ) : null}
        </div>
      </Card>
    );
  }

  return (
    <Card className="mn-device-card" padding="compact">
      <div className="mn-device-card__head">
        <span className="mn-device-card__icon">{device.device_icon || "📱"}</span>
        <div>
          <strong>{device.device_name}</strong>
          <p className="mn-muted">{t("Последняя активность: {date}", { date: formatLastSeen(device.last_seen_at, t("сегодня"), dateLocale) })}</p>
        </div>
      </div>
      <div className="mn-device-card__actions">
        <SecondaryButton fullWidth onClick={onRename}>
          {t("Переименовать")}
        </SecondaryButton>
        <button type="button" className="mn-link-danger" onClick={onRemove}>
          {t("Удалить")}
        </button>
      </div>
    </Card>
  );
}
