import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { usePanelSettings } from "../panelSettingsContext";
import type { ServerDto, UserDto, UserOnlineServerDto } from "../api";
import { countryFlagEmoji } from "../flagEmoji";
import { countryCodeLabel } from "../countryCodes";
import { formatTimeAgo } from "../lib/timeAgo";
import { computeFloatingPopoverPos, type FloatingPopoverPos } from "../lib/floatingPopover";
import { formatLastOnlineExact, userLastOnlineAt } from "./users/usersPageHelpers";
import { useAdminI18n } from "../i18n/adminI18n";

export type UserOnlineBadgeProps = {
  user: UserDto;
  deployedServers?: ServerDto[];
  className?: string;
};

const MAX_WIDTH = 320;

function getDeviceIcon(type?: string, name?: string): string {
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

export function UserOnlineBadge({ user, deployedServers, className }: UserOnlineBadgeProps) {
  const { settings } = usePanelSettings();
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<FloatingPopoverPos | null>(null);
  const id = useId();
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open || !btnRef.current) {
      setPos(null);
      return;
    }

    const update = () => {
      if (!btnRef.current) return;
      const measured = popRef.current?.offsetHeight ?? 160;
      setPos(computeFloatingPopoverPos(btnRef.current, measured, MAX_WIDTH));
    };

    update();
    requestAnimationFrame(update);

    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, user]);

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

  const serversMap = new Map<number, ServerDto>((deployedServers ?? []).map((s) => [s.id, s]));
  const { t } = useAdminI18n();

  const enrich = (s: UserOnlineServerDto): UserOnlineServerDto => {
    const live = serversMap.get(s.id);
    const cc = (live?.country_code ?? s.country_code ?? "").trim().toUpperCase();
    return {
      ...s,
      name: (live?.name ?? s.name ?? "").trim() || (live?.host ?? s.host ?? t("Сервер #{id}", { id: s.id })),
      country_code: cc,
      country_flag: s.country_flag || (cc ? countryFlagEmoji(cc) : ""),
      host: live?.host ?? s.host ?? "",
      protocol: s.protocol || "VLESS",
      device_name: s.device_name || user.online_device_name || undefined,
      device_type: s.device_type,
    };
  };

  const activeServers = (user.online_servers ?? []).map(enrich);
  const lastSeen = user.last_seen_server ? enrich(user.last_seen_server) : null;
  const isOnline = Boolean(user.online);
  const hasSync = Boolean(user.stats_synced_at);
  const lastOnlineTs = userLastOnlineAt(user);
  const lastOnlineAgo = !isOnline && lastOnlineTs > 0 ? formatTimeAgo(lastOnlineTs) : "";

  const statusTitle = isOnline
    ? t("В сети (кликните, чтобы посмотреть сервер)")
    : hasSync
      ? t("Не в сети (кликните, чтобы посмотреть детали)")
      : t("Ещё не было опроса узлов (кликните для справки)");

  const popover =
    open && pos
      ? createPortal(
          <div
            ref={popRef}
            id={id}
            className={`user-online-popover user-online-popover--${pos.placement}`}
            role="dialog"
            aria-label={t("Онлайн-статус клиента {name}", { name: user.name })}
            style={{
              position: "fixed",
              top: pos.top,
              left: pos.left,
              width: pos.width,
              ["--user-online-arrow-left" as string]: `${pos.arrowLeft}px`,
            }}
          >
            <span className="user-online-popover__arrow" aria-hidden />

            {/* Заголовок поповера */}
            <div className="user-online-popover__head">
              <div className="user-online-popover__badge-wrap">
                {isOnline ? (
                  <span className="user-online-popover__pill user-online-popover__pill--online">
                    <span className="ud-pill-dot ud-pill-dot--online" aria-hidden />
                    {t("Онлайн")}
                  </span>
                ) : hasSync ? (
                  <span className="user-online-popover__pill user-online-popover__pill--offline">
                    <span className="ud-pill-dot ud-pill-dot--offline" aria-hidden />
                    {t("Офлайн")}
                  </span>
                ) : (
                  <span className="user-online-popover__pill user-online-popover__pill--unknown">
                    —
                  </span>
                )}
                {isOnline && user.online_devices > 1 ? (
                  <span className="user-online-popover__dev-count">
                    {t("{count} устр.", { count: user.online_devices })}
                  </span>
                ) : null}
              </div>
              <button
                type="button"
                className="user-online-popover__close"
                onClick={() => setOpen(false)}
                aria-label={t("Закрыть подсказку")}
                title={t("Закрыть (Esc)")}
              >
                ✕
              </button>
            </div>

            {/* Содержимое поповера */}
            <div className="user-online-popover__body">
              {isOnline ? (
                activeServers.length > 0 ? (
                  <div className="user-online-popover__section">
                    <div className="user-online-popover__label">
                      {activeServers.length > 1 ? t("Активные серверы:") : t("Подключён через:")}
                    </div>
                    <div className="user-online-popover__list">
                      {activeServers.map((s) => {
                        const flag = s.country_flag || (s.country_code ? countryFlagEmoji(s.country_code) : "");
                        const loc = s.country_code ? countryCodeLabel(s.country_code) : s.host;
                        const devName = s.device_name || user.online_device_name;
                        return (
                          <div key={s.id} className="user-online-popover__item">
                            <span className="user-online-popover__flag" aria-hidden>
                              {flag || "🌐"}
                            </span>
                            <div className="user-online-popover__item-main">
                              <div className="user-online-popover__item-name" title={s.name}>
                                {s.name}
                              </div>
                              <div className="user-online-popover__item-sub">
                                {loc ? <span>{loc}</span> : null}
                                {loc && s.protocol ? <span className="user-online-popover__dot">•</span> : null}
                                {s.protocol ? (
                                  <span className="user-online-popover__proto">{s.protocol}</span>
                                ) : null}
                              </div>
                              {devName ? (
                                <div className="user-online-popover__item-device" title={t("Устройство: {name}", { name: devName })}>
                                  <span className="user-online-popover__device-icon" aria-hidden>
                                    {getDeviceIcon(s.device_type, devName)}
                                  </span>
                                  <span className="user-online-popover__device-name">{devName}</span>
                                </div>
                              ) : null}
                            </div>
                            <span className="user-online-popover__live-chip">{t("Активно")}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="user-online-popover__empty-box">
                    <div className="user-online-popover__empty-title">{t("Сессия активна")}</div>
                    <div className="user-online-popover__empty-text">
                      {t("По данным Xray есть трафик. Конкретный узел обновится при следующем опросе серверов.")}
                    </div>
                    {user.online_device_name ? (
                      <div className="user-online-popover__item-device" style={{ marginTop: "0.25rem" }}>
                        <span className="user-online-popover__device-icon" aria-hidden>
                          {getDeviceIcon(undefined, user.online_device_name)}
                        </span>
                        <span className="user-online-popover__device-name">{user.online_device_name}</span>
                      </div>
                    ) : null}
                  </div>
                )
              ) : hasSync ? (
                <div className="user-online-popover__section">
                  <div className="user-online-popover__empty-box">
                    <div className="user-online-popover__empty-title">{t("Нет активных сессий")}</div>
                    <div className="user-online-popover__empty-text">
                      {lastOnlineTs > 0 && !lastSeen
                        ? t("Был онлайн {ago}.", { ago: formatTimeAgo(lastOnlineTs) })
                        : t("В данный момент клиент отключён от VPN.")}
                    </div>
                  </div>

                  {lastSeen ? (
                    <div className="user-online-popover__last-seen-wrap">
                      <div className="user-online-popover__label">{t("Предыдущее подключение:")}</div>
                      <div className="user-online-popover__item user-online-popover__item--last">
                        <span className="user-online-popover__flag" aria-hidden>
                          {lastSeen.country_flag || (lastSeen.country_code ? countryFlagEmoji(lastSeen.country_code) : "🌐")}
                        </span>
                        <div className="user-online-popover__item-main">
                          <div className="user-online-popover__item-name" title={lastSeen.name}>
                            {lastSeen.name}
                          </div>
                          <div className="user-online-popover__item-sub">
                            {lastSeen.country_code ? (
                              <span>{countryCodeLabel(lastSeen.country_code)}</span>
                            ) : null}
                            {lastSeen.protocol ? (
                              <>
                                <span className="user-online-popover__dot">•</span>
                                <span className="user-online-popover__proto">{lastSeen.protocol}</span>
                              </>
                            ) : null}
                          </div>
                          {lastSeen.device_name || user.online_device_name ? (
                            <div
                              className="user-online-popover__item-device"
                              title={t("Устройство: {name}", { name: lastSeen.device_name || user.online_device_name || "" })}
                            >
                              <span className="user-online-popover__device-icon" aria-hidden>
                                {getDeviceIcon(lastSeen.device_type, lastSeen.device_name || user.online_device_name || undefined)}
                              </span>
                              <span className="user-online-popover__device-name">
                                {lastSeen.device_name || user.online_device_name}
                              </span>
                            </div>
                          ) : null}
                        </div>
                        {(lastSeen.last_seen || lastOnlineTs) > 0 ? (
                          <span
                            className="user-online-popover__time"
                            title={formatLastOnlineExact(lastSeen.last_seen || lastOnlineTs)}
                          >
                            {formatTimeAgo(lastSeen.last_seen || lastOnlineTs)}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="user-online-popover__empty-box">
                  <div className="user-online-popover__empty-title">{t("Опрос узлов не выполнялся")}</div>
                  <div className="user-online-popover__empty-text">
                    {t("Нажмите «Синхронизировать онлайн» вверху списка пользователей, чтобы получить статус.")}
                  </div>
                </div>
              )}
            </div>

            {/* Подвал с временем синхронизации */}
            {user.stats_synced_at > 0 ? (
              <div className="user-online-popover__footer">
                {t("Синхронизация узлов:")} {formatTimeAgo(user.stats_synced_at)}
              </div>
            ) : null}
          </div>,
          document.body,
        )
      : null;

  if (settings?.ui?.showOnlineStatus === false) {
    return null;
  }

  return (
    <div className="ud-online-cell">
      <button
        ref={btnRef}
        type="button"
        className={`ud-pill ud-pill-btn ${
          isOnline
            ? "ud-pill-online"
            : hasSync
              ? "ud-pill-offline"
              : "ud-pill-stats-unknown"
        } ${open ? "is-active" : ""} ${className ?? ""}`.trim()}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t("Онлайн статус: {status}", { status: isOnline ? t("Онлайн") : hasSync ? t("Офлайн") : t("неизвестно") })}
        title={lastOnlineTs > 0 && !isOnline ? `${statusTitle}\n${formatLastOnlineExact(lastOnlineTs)}` : statusTitle}
      >
        {hasSync ? (
          <>
            <span
              className={`ud-pill-dot ${isOnline ? "ud-pill-dot--online" : "ud-pill-dot--offline"}`}
              aria-hidden
            />
            <span className="ud-pill-text">{isOnline ? t("Онлайн") : t("Офлайн")}</span>
          </>
        ) : (
          <span className="ud-pill-text">—</span>
        )}
      </button>
      {hasSync && lastOnlineAgo ? (
        <span className="ud-online-last-seen" title={formatLastOnlineExact(lastOnlineTs)}>
          {lastOnlineAgo}
        </span>
      ) : null}
      {popover}
    </div>
  );
}
