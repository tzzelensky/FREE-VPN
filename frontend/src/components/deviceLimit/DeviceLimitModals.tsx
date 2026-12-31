import type { Dispatch, SetStateAction } from "react";
import AdminModalBackdrop from "../AdminModalBackdrop";
import {
  removeAdminDevice,
  renameAdminDevice,
  resetAdminDevices,
  setAdminDeviceLimitTotal,
  type DeviceLimitSettingsDto,
  type DeviceLimitSubscriptionRowDto,
} from "../../api";

export type DeviceLimitModalsProps = {
  atLimitModalOpen: boolean;
  setAtLimitModalOpen: (v: boolean) => void;
  usersAtLimit: DeviceLimitSubscriptionRowDto[];
  devicesModal: DeviceLimitSubscriptionRowDto | null;
  setDevicesModal: Dispatch<SetStateAction<DeviceLimitSubscriptionRowDto | null>>;
  settings: DeviceLimitSettingsDto | null;
  limitEditBusy: boolean;
  setLimitEditBusy: (v: boolean) => void;
  setRows: Dispatch<SetStateAction<DeviceLimitSubscriptionRowDto[]>>;
  modalToast: { type: "ok" | "err"; text: string } | null;
  setModalToast: Dispatch<SetStateAction<{ type: "ok" | "err"; text: string } | null>>;
  fmtDate: (iso: string | number | null | undefined) => string;
};

export default function DeviceLimitModals({
  atLimitModalOpen,
  setAtLimitModalOpen,
  usersAtLimit,
  devicesModal,
  setDevicesModal,
  settings,
  limitEditBusy,
  setLimitEditBusy,
  setRows,
  modalToast,
  setModalToast,
  fmtDate,
}: DeviceLimitModalsProps) {
  return (
    <>
      {atLimitModalOpen ? (
        <AdminModalBackdrop className="device-limit-modal-backdrop" onClose={() => setAtLimitModalOpen(false)}>
          <div className="modal card device-limit-modal device-limit-at-limit-modal" onClick={(e) => e.stopPropagation()}>
            <div className="device-limit-modal__head">
              <h3>Пользователи на лимите</h3>
              <p className="sub">
                Подписки, у которых зарегистрировано устройств не меньше разрешённого лимита ({usersAtLimit.length}).
              </p>
            </div>
            <div className="device-limit-modal__body">
              {usersAtLimit.length === 0 ? (
                <p className="sub device-limit-empty">Сейчас никто не достиг лимита устройств.</p>
              ) : (
                <div className="card device-limit-table-wrap table-wrap">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Пользователь</th>
                        <th>Подписка</th>
                        <th>Устройства</th>
                        <th>Telegram</th>
                        <th />
                      </tr>
                    </thead>
                    <tbody>
                      {usersAtLimit.map((r) => (
                        <tr key={r.subscription_id}>
                          <td>{r.user_name}</td>
                          <td>{r.subscription_name}</td>
                          <td>
                            <strong>
                              {r.devices_used}/{r.device_limit}
                            </strong>
                            {r.device_extra_slots > 0 ? ` · +${r.device_extra_slots}` : ""}
                          </td>
                          <td>{r.tg_id ? r.tg_id : "—"}</td>
                          <td>
                            <button
                              type="button"
                              className="ghost"
                              onClick={() => {
                                setAtLimitModalOpen(false);
                                setDevicesModal(r);
                              }}
                            >
                              Устройства
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
            <div className="device-limit-modal__footer">
              <button type="button" className="ghost" onClick={() => setAtLimitModalOpen(false)}>
                Закрыть
              </button>
            </div>
          </div>
        </AdminModalBackdrop>
      ) : null}

      {devicesModal ? (
        <AdminModalBackdrop className="device-limit-modal-backdrop" onClose={() => setDevicesModal(null)}>
          <div className="modal card device-limit-modal" onClick={(e) => e.stopPropagation()}>
            <div className="device-limit-modal__head">
              <h3>{devicesModal.subscription_name}</h3>
              {devicesModal.device_limit != null ? (
                <div className="device-limit-quota">
                  <div className="device-limit-quota__row">
                    <div className="device-limit-quota__copy">
                      <span className="device-limit-quota__label">Базовый лимит</span>
                      <span className="device-limit-quota__meta">
                        занято {devicesModal.devices_used} из {devicesModal.device_limit}
                        {devicesModal.device_extra_slots > 0
                          ? ` · докуплено +${devicesModal.device_extra_slots}`
                          : ""}
                      </span>
                    </div>
                    <div className="device-limit-quota__stepper" role="group" aria-label="Изменить базовый лимит">
                      <button
                        type="button"
                        className="device-limit-quota__btn"
                        disabled={
                          limitEditBusy ||
                          (devicesModal.device_default_limit ?? settings?.default_slots ?? 1) <= 1
                        }
                        onClick={() => {
                          const base = devicesModal.device_default_limit ?? settings?.default_slots ?? 1;
                          const next = Math.max(1, base - 1);
                          if (next === base) return;
                          setLimitEditBusy(true);
                          void setAdminDeviceLimitTotal(devicesModal.subscription_id, next)
                            .then((r) => {
                              setDevicesModal(r.row);
                              setRows((prev) =>
                                prev.map((x) => (x.subscription_id === r.row.subscription_id ? r.row : x)),
                              );
                            })
                            .catch((e) => setModalToast({ type: "err", text: e instanceof Error ? e.message : "Ошибка" }))
                            .finally(() => setLimitEditBusy(false));
                        }}
                        aria-label="Уменьшить базовый лимит"
                      >
                        −
                      </button>
                      <strong className="device-limit-quota__value">
                        {limitEditBusy
                          ? "…"
                          : (devicesModal.device_default_limit ?? settings?.default_slots ?? 1)}
                      </strong>
                      <button
                        type="button"
                        className="device-limit-quota__btn"
                        disabled={
                          limitEditBusy ||
                          (devicesModal.device_default_limit ?? settings?.default_slots ?? 1) >= 50
                        }
                        onClick={() => {
                          const base = devicesModal.device_default_limit ?? settings?.default_slots ?? 1;
                          const next = Math.min(50, base + 1);
                          if (next === base) return;
                          setLimitEditBusy(true);
                          void setAdminDeviceLimitTotal(devicesModal.subscription_id, next)
                            .then((r) => {
                              setDevicesModal(r.row);
                              setRows((prev) =>
                                prev.map((x) => (x.subscription_id === r.row.subscription_id ? r.row : x)),
                              );
                            })
                            .catch((e) => setModalToast({ type: "err", text: e instanceof Error ? e.message : "Ошибка" }))
                            .finally(() => setLimitEditBusy(false));
                        }}
                        aria-label="Увеличить базовый лимит"
                      >
                        +
                      </button>
                    </div>
                  </div>
                  <p className="device-limit-quota__hint">
                    Итого {devicesModal.device_limit} = база{" "}
                    {devicesModal.device_default_limit ?? settings?.default_slots ?? 1}
                    {" + докупка "}
                    {devicesModal.device_extra_slots}
                    {" · «+ слот» / покупка добавляют докупку"}
                  </p>
                </div>
              ) : (
                <p className="sub">
                  Лимит: без ограничений · докуплено: {devicesModal.device_extra_slots}
                </p>
              )}
            </div>
            <div className="device-limit-modal__body">
              {modalToast ? (
                <div className={`flash ${modalToast.type === "ok" ? "ok" : "err"}`} role="status">
                  {modalToast.text}
                </div>
              ) : null}
              <ul className="device-slot-list">
                {devicesModal.devices.map((d) => (
                  <li key={d.id} className="device-slot-card">
                    <div className="device-slot-head">
                      <span className="device-slot-icon">{d.device_icon}</span>
                      <div className="device-slot-title">
                        <b>{d.device_name}</b>
                        <div className="device-slot-meta">{d.device_id_masked ?? d.id}</div>
                      </div>
                    </div>
                    <div className="device-slot-meta">
                      Первое подключение: {fmtDate(d.first_seen_at ?? d.created_at)}
                      <br />
                      Последняя активность: {fmtDate(d.last_seen_at)}
                      {d.last_ip ? (
                        <>
                          <br />
                          IP: {d.last_ip}
                        </>
                      ) : null}
                    </div>
                    <code className="device-slot-url">{d.subscription_url}</code>
                    <div className="device-slot-actions device-slot-actions--3">
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => {
                          void navigator.clipboard.writeText(d.subscription_url).then(
                            () => setModalToast({ type: "ok", text: "Скопировано." }),
                            () => setModalToast({ type: "err", text: "Не удалось скопировать." }),
                          );
                        }}
                      >
                        Копировать
                      </button>
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => {
                          const name = window.prompt("Название", d.device_name);
                          if (!name) return;
                          void renameAdminDevice(devicesModal.subscription_id, d.id, name)
                            .then((r) => {
                              setDevicesModal(r.row);
                              setModalToast({ type: "ok", text: "Устройство переименовано." });
                            })
                            .catch((e) => setModalToast({ type: "err", text: e instanceof Error ? e.message : "Ошибка" }));
                        }}
                      >
                        Переименовать
                      </button>
                      <button
                        type="button"
                        className="ghost"
                        onClick={() => {
                          if (!window.confirm(`Удалить ${d.device_name}?`)) return;
                          void removeAdminDevice(devicesModal.subscription_id, d.id)
                            .then((r) => {
                              setDevicesModal(r.row);
                              setModalToast({ type: "ok", text: "Устройство удалено." });
                            })
                            .catch((e) => setModalToast({ type: "err", text: e instanceof Error ? e.message : "Ошибка" }));
                        }}
                      >
                        Удалить
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              {devicesModal.devices.length === 0 ? (
                <p className="sub device-limit-empty">Устройства не привязаны.</p>
              ) : null}
            </div>
            <div className="device-limit-modal__footer">
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  if (!window.confirm("Сбросить все устройства этой подписки?")) return;
                  void resetAdminDevices(devicesModal.subscription_id)
                    .then((r) => {
                      setDevicesModal(r.row);
                      setModalToast({ type: "ok", text: "Устройства сброшены." });
                    })
                    .catch((e) => setModalToast({ type: "err", text: e instanceof Error ? e.message : "Ошибка" }));
                }}
              >
                Сбросить устройства
              </button>
              <button type="button" className="primary" onClick={() => setDevicesModal(null)}>
                Закрыть
              </button>
            </div>
          </div>
        </AdminModalBackdrop>
      ) : null}
    </>
  );
}
