import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;
import {
  fetchSubscriptionDevices,
  removeAdminDevice,
  type DeviceLimitSubscriptionRowDto,
  type UserDto,
} from "../../api";
import { computeFloatingPopoverPos, type FloatingPopoverPos } from "../../lib/floatingPopover";
import { formatTimeAgo } from "../../lib/timeAgo";
import Spinner from "../Spinner";
import { adminT, getAdminLanguage, useAdminI18n } from "../../i18n/adminI18n";
import { dateLocaleForLang } from "../../i18n/types";

const MAX_POPOVER_WIDTH = 360;

export type UserDevicesPopoverCellProps = {
  user: UserDto;
  onUserDevicesChanged?: (userId: number, row: DeviceLimitSubscriptionRowDto) => void;
  mobile?: boolean;
};

/** Форматирует точную дату/время последнего онлайн-подключения устройства. */
export function formatDeviceLastOnline(iso: string | null | undefined): string {
  const raw = String(iso ?? "").trim();
  if (!raw) return adminT("Нет данных");
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts) || ts <= 0) return adminT("Нет данных");
  const rel = formatTimeAgo(ts);
  const exact = new Date(ts).toLocaleString(dateLocaleForLang(getAdminLanguage()), {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  return rel ? `${rel} · ${exact}` : exact;
}

function resolveDeviceFallbackIcon(type?: string, name?: string): string {
  const t = (type || "").toLowerCase();
  const n = (name || "").toLowerCase();
  if (
    t === "windows" ||
    t === "mac" ||
    t === "linux" ||
    n.includes("windows") ||
    n.includes("mac") ||
    n.includes("pc") ||
    n.includes("linux")
  ) {
    return "💻";
  }
  return "📱";
}

export function UserDevicesPopoverCell({
  user,
  onUserDevicesChanged,
  mobile = false,
}: UserDevicesPopoverCellProps) {
  const { t } = useAdminI18n();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<FloatingPopoverPos | null>(null);
  const [row, setRow] = useState<DeviceLimitSubscriptionRowDto | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const id = useId();
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  const loadDevices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const next = await fetchSubscriptionDevices(user.id);
      setRow(next);
      onUserDevicesChanged?.(user.id, next);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Не удалось загрузить устройства"));
    } finally {
      setLoading(false);
    }
  }, [user.id, onUserDevicesChanged]);

  useEffect(() => {
    setRow(null);
    setError(null);
    setOpen(false);
  }, [user.id]);

  useIsomorphicLayoutEffect(() => {
    if (!open || !btnRef.current) {
      setPos(null);
      return;
    }

    const update = () => {
      if (!btnRef.current) return;
      const measured = popRef.current?.offsetHeight ?? 200;
      setPos(computeFloatingPopoverPos(btnRef.current, measured, MAX_POPOVER_WIDTH));
    };

    update();
    requestAnimationFrame(update);

    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, row, loading, error]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      const t = e.target;
      if (t instanceof Node && btnRef.current?.contains(t)) return;
      const pop = popRef.current ?? document.getElementById(id);
      if (pop && t instanceof Node && pop.contains(t)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, id]);

  const limitTotal = row?.device_limit ?? (user.device_limit_active ? (user.device_limit_total ?? user.device_limit_count) : null);
  const usedCount = row ? row.devices_used : user.device_limit_active ? (user.devices_registered ?? 0) : user.online_devices;
  const isLimited = Boolean(user.device_limit_active || row?.device_limit != null);
  const isFull = isLimited && limitTotal != null && usedCount >= limitTotal && limitTotal > 0;
  const freeSlots = isLimited && limitTotal != null ? Math.max(0, limitTotal - usedCount) : null;

  const sortedDevices = [...(row?.devices ?? [])].sort((a, b) => {
    const ta = Date.parse(a.last_seen_at || a.first_seen_at || a.created_at) || 0;
    const tb = Date.parse(b.last_seen_at || b.first_seen_at || b.created_at) || 0;
    return tb - ta;
  });

  async function handleRemoveDevice(deviceId: string, deviceLabel: string) {
    if (!window.confirm(t("Удалить устройство «{name}» и освободить слот?", { name: deviceLabel }))) return;
    setRemovingId(deviceId);
    setError(null);
    try {
      const res = await removeAdminDevice(user.id, deviceId);
      setRow(res.row);
      onUserDevicesChanged?.(user.id, res.row);
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Не удалось удалить устройство"));
    } finally {
      setRemovingId(null);
    }
  }

  const badgeLabel = isLimited && limitTotal != null ? `${usedCount} / ${limitTotal}` : String(usedCount);
  const pillTitle = isLimited && limitTotal != null
    ? t("Подключено устройств: {used} из {total} (нажмите, чтобы открыть список)", { used: usedCount, total: limitTotal })
    : t("Подключённые устройства (нажмите, чтобы открыть список)");

  const popover =
    open && pos
      ? createPortal(
          <div
            ref={popRef}
            id={id}
            className={`user-online-popover user-devices-popover user-online-popover--${pos.placement}`}
            role="dialog"
            aria-label={t("Устройства клиента {name}", { name: user.name })}
            style={{
              position: "fixed",
              top: pos.top,
              left: pos.left,
              width: pos.width,
              ["--user-online-arrow-left" as string]: `${pos.arrowLeft}px`,
            }}
          >
            <span className="user-online-popover__arrow" aria-hidden />

            <div className="user-online-popover__head">
              <div className="user-online-popover__badge-wrap">
                <span className="ud-devices-pop__title">{t("Устройства")}</span>
                <span className={`ud-devices-pop__counter${isFull ? " is-full" : ""}`}>
                  {isLimited && limitTotal != null ? `${usedCount} / ${limitTotal}` : t("{count} устр.", { count: usedCount })}
                </span>
                {freeSlots != null ? (
                  <span className="ud-devices-pop__free">{t("Свободно: {n}", { n: freeSlots })}</span>
                ) : null}
              </div>
              <button
                type="button"
                className="user-online-popover__close"
                onClick={() => setOpen(false)}
                aria-label={t("Закрыть список устройств")}
                title={t("Закрыть (Esc)")}
              >
                ✕
              </button>
            </div>

            <div className="user-online-popover__body">
              {loading && !row ? (
                <div className="ud-devices-pop__loading">
                  <Spinner />
                  <span>{t("Загрузка устройств…")}</span>
                </div>
              ) : null}

              {error ? (
                <div className="ud-devices-pop__error" role="alert">
                  <span>{error}</span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={loading}
                    onClick={() => void loadDevices()}
                  >
                    {t("Повторить")}
                  </button>
                </div>
              ) : null}

              {!loading && row && sortedDevices.length === 0 ? (
                <div className="user-online-popover__empty-box">
                  <div className="user-online-popover__empty-title">{t("Подключённых устройств пока нет")}</div>
                  <div className="user-online-popover__empty-text">
                    {isLimited
                      ? t("Устройство появится здесь, когда клиент откроет ссылку подписки на новом устройстве.")
                      : t("Слоты устройств появятся, когда подписка будет привязана к устройствам.")}
                  </div>
                </div>
              ) : null}

              {sortedDevices.length > 0 ? (
                <div className="ud-devices-pop__list">
                  {sortedDevices.map((d) => {
                    const name = d.device_name || d.label || t("Устройство");
                    const icon = d.device_icon || resolveDeviceFallbackIcon(d.device_type, name);
                    const seenAt = formatDeviceLastOnline(d.last_seen_at || d.first_seen_at || d.created_at);
                    const busy = removingId === d.id;
                    return (
                      <div key={d.id} className="ud-devices-pop__item">
                        <span className="ud-devices-pop__icon" aria-hidden>
                          {icon}
                        </span>
                        <div className="ud-devices-pop__info">
                          <div className="ud-devices-pop__name-row">
                            <span className="ud-devices-pop__name" title={name}>
                              {name}
                            </span>
                            {d.last_ip ? (
                              <span className="ud-devices-pop__ip" title={`IP: ${d.last_ip}`}>
                                {d.last_ip}
                              </span>
                            ) : null}
                          </div>
                          <div className="ud-devices-pop__meta">
                            {t("Онлайн:")} {seenAt}
                          </div>
                          {d.device_id_masked ? (
                            <div className="ud-devices-pop__id">{d.device_id_masked}</div>
                          ) : null}
                        </div>
                        <button
                          type="button"
                          className="ud-devices-pop__del"
                          disabled={removingId !== null}
                          onClick={() => void handleRemoveDevice(d.id, name)}
                          aria-label={t("Удалить устройство {name}", { name })}
                          title={t("Удалить устройство и освободить место")}
                        >
                          {busy ? <Spinner /> : "✕"}
                        </button>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>

            {sortedDevices.length > 0 ? (
              <div className="user-online-popover__footer">
                {t("Нажмите ✕, чтобы удалить устройство и освободить место")}
              </div>
            ) : null}
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`ud-pill ud-pill-btn ud-pill-total ud-devices-pill-btn${open ? " is-active" : ""}${
          isFull ? " ud-devices-pill--full" : ""
        }${mobile ? " ud-devices-pill-btn--mobile" : ""}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        title={pillTitle}
        onClick={() => {
          const nextOpen = !open;
          setOpen(nextOpen);
          if (nextOpen) {
            void loadDevices();
          }
        }}
      >
        {mobile ? <span className="ud-devices-pill-btn__prefix">{t("Устройства:")} </span> : null}
        <span>{badgeLabel}</span>
      </button>
      {popover}
    </>
  );
}
