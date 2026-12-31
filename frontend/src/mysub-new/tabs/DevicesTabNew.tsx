import { useState } from "react";
import { mySubRemoveDevice, mySubRenameDevice } from "../../api";
import Card from "../components/Card";
import DeviceCard from "../components/DeviceCard";
import HeroCard from "../components/HeroCard";
import MySubModalBackdrop from "../components/MySubModalBackdrop";
import PrimaryButton from "../components/PrimaryButton";
import SecondaryButton from "../components/SecondaryButton";
import { formatMySubError } from "../formatMySubError";
import type { MySubWebAppController } from "../types";
import { useWebAppI18n } from "../../i18n/webappI18n";

type Props = { ctrl: MySubWebAppController };

export default function DevicesTabNew({ ctrl }: Props) {
  const { t } = useWebAppI18n();
  const {
    homeSub,
    initData,
    setMsg,
    refreshProfile,
    openDeviceSlotPay,
    setTab,
  } = ctrl;

  const [refreshing, setRefreshing] = useState(false);
  const [renameTarget, setRenameTarget] = useState<{ id: string; name: string } | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [removeTarget, setRemoveTarget] = useState<{ id: string; name: string } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const dev = homeSub?.devices;

  async function handleRefresh() {
    setRefreshing(true);
    try {
      await refreshProfile();
    } finally {
      setRefreshing(false);
    }
  }

  if (!homeSub || !dev?.enabled) {
    return (
      <div className="mn-devices">
        <HeroCard caption={t("ваш лимит устройств")} title="—" badges={[t("лимит не задан")]} />
        <Card>
          <h3 className="mn-card-title">{t("Устройства недоступны")}</h3>
          <p className="mn-muted">{t("Для вашей подписки лимит устройств не включён.")}</p>
          <PrimaryButton fullWidth onClick={() => setTab("subscription")} style={{ marginTop: "0.75rem" }}>
            {t("В магазин")}
          </PrimaryButton>
        </Card>
      </div>
    );
  }

  const usedN = dev.used;
  const limitN = dev.limit;
  const hasOverLimit = (dev.over_limit ?? 0) > 0;
  const canBuySlot = Boolean(dev.can_buy_slot && dev.purchase_enabled);

  return (
    <div className="mn-devices">
      <HeroCard
        caption={t("ваш лимит устройств")}
        title={`${usedN}/${limitN}`}
        badges={[
          hasOverLimit
            ? t("лимит исчерпан")
            : dev.free_slots > 0
              ? t("свободно: {count}", { count: dev.free_slots })
              : t("все места заняты"),
        ]}
        action={
          canBuySlot ? (
            <button
              type="button"
              className="mn-hero__plus"
              aria-label={t("Докупить устройство · {price} ₽", { price: dev.purchase_price_rub })}
              title={t("Докупить · {price} ₽", { price: dev.purchase_price_rub })}
              onClick={() => openDeviceSlotPay(homeSub.id)}
            >
              +
            </button>
          ) : undefined
        }
      />

      <div className="mn-section-head">
        <h2 className="mn-section-title">
          {t("Подключенные")}
          <br />
          {t("устройства")}
        </h2>
        <span className="mn-section-counter">
          {usedN}
          <span className="mn-section-counter__total">/{limitN}</span>
        </span>
      </div>

      {hasOverLimit ? (
        <div className="mn-device-limit-banner">
          <span className="mn-device-limit-banner__icon">⚠️</span>
          <p>{t("Лимит устройств снижен. Одно или несколько устройств отключены — удалите лишние или добавьте место.")}</p>
        </div>
      ) : null}

      {dev.devices.length === 0 ? (
        <Card>
          <p className="mn-empty">
            {t("Пока нет подключенных устройств.")}
            <br />
            {t("Первое устройство привяжется автоматически после обновления подписки.")}
          </p>
        </Card>
      ) : (
        <div className="mn-stack">
          {dev.devices.map((d) => (
            <DeviceCard
              key={d.id}
              device={d}
              iconActions
              purchasePriceRub={dev.purchase_price_rub}
              onAddSlot={canBuySlot ? () => openDeviceSlotPay(homeSub.id) : undefined}
              onRename={() => {
                setRenameTarget({ id: d.id, name: d.device_name });
                setRenameDraft(d.device_name);
              }}
              onRemove={() => {
                setRemoveTarget({ id: d.id, name: d.device_name });
              }}
            />
          ))}
        </div>
      )}

      {renameTarget && (
        <MySubModalBackdrop open theme={ctrl.theme} onClose={() => !actionBusy && setRenameTarget(null)}>
          <div className="mn-card" style={{ width: "min(92vw, 360px)", padding: "1.1rem" }} onClick={(e) => e.stopPropagation()}>
            <h3 className="mn-card-title" style={{ marginBottom: "0.5rem" }}>{t("Переименовать устройство")}</h3>
            <input
              type="text"
              value={renameDraft}
              maxLength={60}
              onChange={(e) => setRenameDraft(e.target.value)}
              placeholder={t("Название устройства")}
              style={{ width: "100%", padding: "0.6rem 0.75rem", borderRadius: "12px", border: "1px solid var(--mn-border, rgba(255,255,255,0.14))", background: "var(--mn-surface-2, rgba(255,255,255,0.06))", color: "inherit", fontSize: "0.95rem", boxSizing: "border-box" }}
            />
            <div style={{ display: "flex", gap: "0.5rem", marginTop: "0.9rem" }}>
              <SecondaryButton fullWidth disabled={actionBusy} onClick={() => setRenameTarget(null)}>
                {t("Отмена")}
              </SecondaryButton>
              <PrimaryButton
                fullWidth
                disabled={actionBusy || !renameDraft.trim()}
                onClick={async () => {
                  const name = renameDraft.trim();
                  if (!name || !renameTarget) return;
                  setActionBusy(true);
                  try {
                    await mySubRenameDevice({ init_data: initData, user_id: homeSub.id, device_id: renameTarget.id, name });
                    setRenameTarget(null);
                    await refreshProfile();
                  } catch (e) {
                    setMsg(formatMySubError(e instanceof Error ? e.message : String(e)));
                  } finally {
                    setActionBusy(false);
                  }
                }}
              >
                {t("Сохранить")}
              </PrimaryButton>
            </div>
          </div>
        </MySubModalBackdrop>
      )}

      {removeTarget && (
        <MySubModalBackdrop open theme={ctrl.theme} onClose={() => !actionBusy && setRemoveTarget(null)}>
          <div className="mn-card" style={{ width: "min(92vw, 360px)", padding: "1.1rem" }} onClick={(e) => e.stopPropagation()}>
            <h3 className="mn-card-title" style={{ marginBottom: "0.4rem" }}>{t("Удалить устройство?")}</h3>
            <p className="mn-muted" style={{ marginBottom: "0.9rem" }}>
              {t("Устройство «{name}» будет отвязано от подписки.", { name: removeTarget.name })}
            </p>
            <div style={{ display: "flex", gap: "0.5rem" }}>
              <SecondaryButton fullWidth disabled={actionBusy} onClick={() => setRemoveTarget(null)}>
                {t("Отмена")}
              </SecondaryButton>
              <PrimaryButton
                fullWidth
                disabled={actionBusy}
                onClick={async () => {
                  if (!removeTarget) return;
                  setActionBusy(true);
                  try {
                    await mySubRemoveDevice({ init_data: initData, user_id: homeSub.id, device_id: removeTarget.id });
                    setRemoveTarget(null);
                    await refreshProfile();
                  } catch (e) {
                    setMsg(formatMySubError(e instanceof Error ? e.message : String(e)));
                  } finally {
                    setActionBusy(false);
                  }
                }}
              >
                {t("Удалить")}
              </PrimaryButton>
            </div>
          </div>
        </MySubModalBackdrop>
      )}

      <SecondaryButton
        fullWidth
        className="mn-devices-refresh"
        disabled={refreshing}
        onClick={() => void handleRefresh()}
      >
        <span>{refreshing ? t("Обновляем…") : t("Обновить список")}</span>
        <span className="mn-devices-refresh__icon" aria-hidden>
          ↻
        </span>
      </SecondaryButton>

      {canBuySlot ? (
        <PrimaryButton fullWidth onClick={() => openDeviceSlotPay(homeSub.id)}>
          {t("Добавить место · {price} ₽", { price: dev.purchase_price_rub })}
        </PrimaryButton>
      ) : null}
    </div>
  );
}
