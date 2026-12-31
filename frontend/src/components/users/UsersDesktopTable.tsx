import type { ReactNode } from "react";
import {
  deleteUser,
  notifyUserExpired,
  notifyUserExpiring,
  patchUser,
  resetUserTraffic,
  type DeviceLimitSubscriptionRowDto,
  type ServerDto,
  type UserDto,
} from "../../api";
import {
  formatNotifyExpiredError,
  formatNotifyExpiryError,
  userExpiredNotifyEligible,
  userExpiryBellEligible,
} from "../../expiryNotify";
import Spinner from "../Spinner";
import { UserDevicesPopoverCell } from "./UserDevicesPopoverCell";
import { useAdminI18n } from "../../i18n/adminI18n";
import {
  clientAlive,
  expiryPill,
  formatUsedGb,
  IconBell,
  IconCopy,
  IconEye,
  IconPencil,
  IconResetTraffic,
  IconSync,
  IconTrash,
  isBotAutoEmail,
  nodesCountLabel,
  nodesSubLabel,
  type SortTri,
} from "./usersPageHelpers";

export function UsersDesktopTable(props: {
  filteredUsers: UserDto[];
  deployedServers: ServerDto[];
  previews: Record<number, { count: number; error?: string }>;
  showOnlineStatus: boolean;
  showUserTraffic: boolean;
  webAppPreviewEnabled: boolean;
  onlineSort: SortTri;
  setOnlineSort: React.Dispatch<React.SetStateAction<SortTri>>;
  onlineCountInVisible: number;
  trafficSort: SortTri;
  setTrafficSort: React.Dispatch<React.SetStateAction<SortTri>>;
  expirySort: SortTri;
  setExpirySort: React.Dispatch<React.SetStateAction<SortTri>>;
  renewBusyId: number | null;
  hiddenUserIdSet: Set<number>;
  showHiddenUsers: boolean;
  expandedInfoId: number | null;
  setExpandedInfoId: React.Dispatch<React.SetStateAction<number | null>>;
  tableLocked: boolean;
  syncBusy: boolean;
  resetBusyId: number | null;
  setResetBusyId: (id: number | null) => void;
  copyBusyId: number | null;
  setCopyBusyId: React.Dispatch<React.SetStateAction<number | null>>;
  notifyBusyId: number | null;
  setNotifyBusyId: (id: number | null) => void;
  deleteBusyId: number | null;
  setDeleteBusyId: (id: number | null) => void;
  toggleBusyId: number | null;
  setToggleBusyId: (id: number | null) => void;
  setMsg: (msg: { type: "ok" | "err"; text: string } | null) => void;
  refresh: () => Promise<void>;
  onEditUser: (userId: number) => void;
  openWebAppPreview: (u: UserDto) => void;
  onPushAll: () => Promise<void>;
  renderRenewInactiveButton: (u: UserDto) => ReactNode;
  renderUserOnlineStatus: (u: UserDto) => ReactNode;
  renderTrafficCell: (u: UserDto, opts?: { mobile?: boolean }) => ReactNode;
  renderExpiryControl: (u: UserDto, ex: ReturnType<typeof expiryPill>) => ReactNode;
  renderHideUserButton: (u: UserDto) => ReactNode;
  onUserDevicesChanged?: (userId: number, row: DeviceLimitSubscriptionRowDto) => void;
}) {
  const { t } = useAdminI18n();
  const {
    filteredUsers,
    deployedServers,
    previews,
    showOnlineStatus,
    showUserTraffic,
    webAppPreviewEnabled,
    onlineSort,
    setOnlineSort,
    onlineCountInVisible,
    trafficSort,
    setTrafficSort,
    expirySort,
    setExpirySort,
    renewBusyId,
    hiddenUserIdSet,
    showHiddenUsers,
    expandedInfoId,
    setExpandedInfoId,
    tableLocked,
    syncBusy,
    resetBusyId,
    setResetBusyId,
    copyBusyId,
    setCopyBusyId,
    notifyBusyId,
    setNotifyBusyId,
    deleteBusyId,
    setDeleteBusyId,
    toggleBusyId,
    setToggleBusyId,
    setMsg,
    refresh,
    onEditUser,
    openWebAppPreview,
    onPushAll,
    renderRenewInactiveButton,
    renderUserOnlineStatus,
    renderTrafficCell,
    renderExpiryControl,
    renderHideUserButton,
    onUserDevicesChanged,
  } = props;

  return (
    <div className="table-wrap admin-mobile-scroll-x users-dash-wrap">
      <table className="users-dash-table">
        <thead>
          <tr>
            <th className="ud-th-actions">{t("Действия")}</th>
            <th>{t("Включить")}</th>
            {showOnlineStatus ? (
              <th>
                <button
                  type="button"
                  className="ud-th-sort"
                  title={
                    onlineSort === 0
                      ? t("Нажмите: сначала кто сейчас онлайн и кто был недавно")
                      : onlineSort === 1
                        ? t("Сейчас: сначала онлайн и недавние. Нажмите: только онлайн")
                        : t("Сейчас: только кто онлайн. Нажмите: обычный порядок")
                  }
                  onClick={() => {
                    setTrafficSort(0);
                    setExpirySort(0);
                    setOnlineSort((s) => ((s + 1) % 3) as SortTri);
                  }}
                >
                  {t("Онлайн")}
                  {onlineSort === 1 ? <span className="ud-th-sort-mark"> ↓</span> : null}
                  {onlineSort === 2 ? (
                    <span className="ud-th-sort-mark ud-th-sort-mark--online"> • {onlineCountInVisible}</span>
                  ) : null}
                </button>
              </th>
            ) : null}
            <th>{t("Клиент")}</th>
            {showUserTraffic ? (
              <th>
                <button
                  type="button"
                  className="ud-th-sort"
                  title={
                    trafficSort === 0
                      ? t("Нажмите: сначала меньше израсходовано")
                      : trafficSort === 1
                        ? t("Нажмите: сначала больше израсходовано")
                        : t("Нажмите: обычный порядок")
                  }
                  onClick={() => {
                    setOnlineSort(0);
                    setExpirySort(0);
                    setTrafficSort((s) => ((s + 1) % 3) as SortTri);
                  }}
                >
                  {t("Трафик")}
                  {trafficSort === 1 ? <span className="ud-th-sort-mark"> ↑</span> : null}
                  {trafficSort === 2 ? <span className="ud-th-sort-mark"> ↓</span> : null}
                </button>
              </th>
            ) : null}
            {showUserTraffic ? (
              <th>
                <button
                  type="button"
                  className="ud-th-sort"
                  title={
                    trafficSort === 0
                      ? t("Нажмите: сначала меньше израсходовано")
                      : trafficSort === 1
                        ? t("Нажмите: сначала больше израсходовано")
                        : t("Нажмите: обычный порядок")
                  }
                  onClick={() => {
                    setOnlineSort(0);
                    setExpirySort(0);
                    setTrafficSort((s) => ((s + 1) % 3) as SortTri);
                  }}
                >
                  {t("Общий трафик")}
                  {trafficSort === 1 ? <span className="ud-th-sort-mark"> ↑</span> : null}
                  {trafficSort === 2 ? <span className="ud-th-sort-mark"> ↓</span> : null}
                </button>
              </th>
            ) : null}
            <th>
              <button
                type="button"
                className="ud-th-sort"
                title={
                  expirySort === 0
                    ? t("Нажмите: сначала ближайшая дата окончания")
                    : expirySort === 1
                      ? t("Нажмите: сначала самая дальняя дата окончания")
                      : t("Нажмите: обычный порядок")
                }
                onClick={() => {
                  setOnlineSort(0);
                  setTrafficSort(0);
                  setExpirySort((s) => ((s + 1) % 3) as SortTri);
                }}
              >
                {t("Дата окончания")}
                {expirySort === 1 ? <span className="ud-th-sort-mark"> ↑</span> : null}
                {expirySort === 2 ? <span className="ud-th-sort-mark"> ↓</span> : null}
              </button>
            </th>
            <th>{t("Устройства")}</th>
            <th className="ud-th-nodes">{t("Узлы")}</th>
          </tr>
        </thead>
        <tbody>
          {filteredUsers.map((u) => {
            const ex = expiryPill(u);
            const alive = clientAlive(u);
            const emailLine =
              !isBotAutoEmail(u.email) && u.email.trim() !== u.name.trim() ? (
                <span className="ud-client-email muted" title={u.email}>
                  {u.email}
                </span>
              ) : null;
            const infoOpen = expandedInfoId === u.id && Boolean((u.comment || "").trim());
            return (
              <tr
                key={u.id}
                className={`ud-row${renewBusyId === u.id ? " ud-row--renewing" : ""}${
                  hiddenUserIdSet.has(u.id) && showHiddenUsers ? " ud-row--hidden-preview" : ""
                }`}
              >
                <td className="ud-td-actions">
                  {renewBusyId === u.id ? <span className="ud-renew-fill-bar" aria-hidden="true" /> : null}
                  <div className="ud-toolbar" role="group" aria-label={t("Действия по клиенту")}>
                    {renderRenewInactiveButton(u)}
                    <button
                      type="button"
                      className="ud-tool"
                      title={t("Изменить")}
                      aria-label={t("Изменить")}
                      disabled={tableLocked}
                      onClick={() => onEditUser(u.id)}
                    >
                      <IconPencil />
                    </button>
                    {webAppPreviewEnabled ? (
                      <button
                        type="button"
                        className="ud-tool"
                        title={t("Превью WebApp")}
                        aria-label={t("Превью WebApp")}
                        disabled={!String(u.tg_id || "").trim()}
                        onClick={() => openWebAppPreview(u)}
                      >
                        <IconEye />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="ud-tool"
                      title={t("Отправить список UUID клиентов на все развёрнутые серверы")}
                      aria-label={t("Отправить UUID на серверы")}
                      disabled={syncBusy}
                      onClick={() => void onPushAll()}
                    >
                      <IconSync />
                    </button>
                    <button
                      type="button"
                      className="ud-tool"
                      title={t("Обнулить трафик")}
                      aria-label={t("Обнулить трафик")}
                      disabled={resetBusyId === u.id || tableLocked}
                      onClick={() => {
                        if (!confirm(t("Обнулить трафик у «{name}»?", { name: u.name }))) return;
                        void (async () => {
                          setResetBusyId(u.id);
                          setMsg(null);
                          try {
                            await resetUserTraffic(u.id);
                            setMsg({ type: "ok", text: t("Трафик «{name}» обнулён.", { name: u.name }) });
                            await refresh();
                          } catch (err) {
                            setMsg({ type: "err", text: String(err) });
                          } finally {
                            setResetBusyId(null);
                          }
                        })();
                      }}
                    >
                      {resetBusyId === u.id ? <Spinner /> : <IconResetTraffic />}
                    </button>
                    <button
                      type="button"
                      className="ud-tool"
                      title={t("Копировать URL подписки")}
                      aria-label={t("Копировать URL подписки")}
                      disabled={copyBusyId === u.id}
                      onClick={() => {
                        setCopyBusyId(u.id);
                        void navigator.clipboard.writeText(u.subscription_url).finally(() => {
                          window.setTimeout(() => setCopyBusyId((id) => (id === u.id ? null : id)), 500);
                        });
                      }}
                    >
                      <IconCopy />
                    </button>
                    {userExpiryBellEligible(u) ? (
                      <button
                        type="button"
                        className={`ud-tool${userExpiredNotifyEligible(u) ? " ud-tool-warn" : ""}`}
                        title={
                          userExpiredNotifyEligible(u)
                            ? t("Подписка истекла — отправить в Telegram")
                            : t("Напоминание в Telegram (истекает ≤ 3 суток)")
                        }
                        aria-label={
                          userExpiredNotifyEligible(u)
                            ? t("Уведомить об истечении подписки")
                            : t("Напоминание в Telegram")
                        }
                        disabled={notifyBusyId === u.id || tableLocked}
                        onClick={() => {
                          void (async () => {
                            setNotifyBusyId(u.id);
                            setMsg(null);
                            const expired = userExpiredNotifyEligible(u);
                            try {
                              if (expired) {
                                await notifyUserExpired(u.id);
                                setMsg({ type: "ok", text: t("Telegram: подписка «{name}» истекла.", { name: u.name }) });
                              } else {
                                await notifyUserExpiring(u.id);
                                setMsg({ type: "ok", text: t("Telegram: напоминание «{name}».", { name: u.name }) });
                              }
                            } catch (err) {
                              setMsg({
                                type: "err",
                                text: expired
                                  ? formatNotifyExpiredError(String(err))
                                  : formatNotifyExpiryError(String(err)),
                              });
                            } finally {
                              setNotifyBusyId(null);
                            }
                          })();
                        }}
                      >
                        {notifyBusyId === u.id ? <Spinner /> : <IconBell />}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="ud-tool ud-tool-danger"
                      title={t("Удалить клиента")}
                      aria-label={t("Удалить")}
                      disabled={tableLocked || deleteBusyId === u.id}
                      onClick={async () => {
                        if (!confirm(t("Удалить «{name}»?", { name: u.name }))) return;
                        setDeleteBusyId(u.id);
                        setMsg(null);
                        try {
                          await deleteUser(u.id);
                          await refresh();
                        } catch (err) {
                          setMsg({ type: "err", text: String(err) });
                        } finally {
                          setDeleteBusyId(null);
                        }
                      }}
                    >
                      {deleteBusyId === u.id ? <Spinner /> : <IconTrash />}
                    </button>
                  </div>
                </td>
                <td className="ud-td-toggle">
                  <div className="toggle-cell">
                    <button
                      type="button"
                      className={`toggle toggle-sm ${u.enable ? "on" : ""}`}
                      disabled={toggleBusyId === u.id || tableLocked}
                      title={u.enable ? t("Отключить") : t("Включить")}
                      aria-pressed={u.enable}
                      onClick={(e) => {
                        e.stopPropagation();
                        void (async () => {
                          setToggleBusyId(u.id);
                          setMsg(null);
                          try {
                            await patchUser(u.id, { enable: !u.enable });
                            await refresh();
                          } catch (err) {
                            setMsg({ type: "err", text: String(err) });
                          } finally {
                            setToggleBusyId(null);
                          }
                        })();
                      }}
                    />
                    {toggleBusyId === u.id ? (
                      <span className="cell-spinner" title={t("Сохранение…")}>
                        <Spinner />
                      </span>
                    ) : null}
                  </div>
                </td>
                {showOnlineStatus ? <td>{renderUserOnlineStatus(u)}</td> : null}
                <td className="ud-td-client">
                  <div className="ud-client-line">
                    <span className={`ud-client-dot ${alive ? "ud-client-dot-on" : "ud-client-dot-off"}`} aria-hidden />
                    <button
                      type="button"
                      className={`ud-client-name-btn ${infoOpen ? "open" : ""}`}
                      onClick={() =>
                        setExpandedInfoId((cur) => {
                          if (!(u.comment || "").trim()) return null;
                          return cur === u.id ? null : u.id;
                        })
                      }
                      title={
                        (u.comment || "").trim()
                          ? t("Показать/скрыть информацию о клиенте")
                          : t("Информация о клиенте не указана")
                      }
                    >
                      <span className="ud-client-name">{u.name}</span>
                    </button>
                    {emailLine}
                  </div>
                  {infoOpen ? <div className="ud-client-info-pop">{u.comment}</div> : null}
                </td>
                {showUserTraffic ? <td className="ud-td-traffic">{renderTrafficCell(u)}</td> : null}
                {showUserTraffic ? (
                  <td>
                    <span className="ud-pill ud-pill-total">{formatUsedGb(u)}</span>
                  </td>
                ) : null}
                <td className="ud-td-expiry">{renderExpiryControl(u, ex)}</td>
                <td>
                  <UserDevicesPopoverCell user={u} onUserDevicesChanged={onUserDevicesChanged} />
                </td>
                <td className="ud-td-nodes">
                  <div className="ud-nodes-cell">
                    <div className="ud-nodes-body">
                      <div className="ud-nodes-main">{nodesCountLabel(u, previews[u.id]?.count, deployedServers.length)}</div>
                      <div className="muted ud-nodes-sub">{nodesSubLabel(u)}</div>
                    </div>
                    {renderHideUserButton(u)}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function UsersMobileList(props: {
  filteredUsers: UserDto[];
  renewBusyId: number | null;
  hiddenUserIdSet: Set<number>;
  showHiddenUsers: boolean;
  showOnlineStatus: boolean;
  showUserTraffic: boolean;
  onlineSort: SortTri;
  setOnlineSort: React.Dispatch<React.SetStateAction<SortTri>>;
  onlineCountInVisible: number;
  trafficSort: SortTri;
  setTrafficSort: React.Dispatch<React.SetStateAction<SortTri>>;
  expirySort: SortTri;
  setExpirySort: React.Dispatch<React.SetStateAction<SortTri>>;
  renderHideUserButton: (u: UserDto, className?: string) => ReactNode;
  renderExpiryControl: (u: UserDto, ex: ReturnType<typeof expiryPill>, className?: string) => ReactNode;
  renderUserOnlineStatus: (u: UserDto) => ReactNode;
  renderTrafficCell: (u: UserDto, opts?: { mobile?: boolean }) => ReactNode;
  renderUserToolbar: (u: UserDto, opts?: { mobile?: boolean }) => ReactNode;
  onUserDevicesChanged?: (userId: number, row: DeviceLimitSubscriptionRowDto) => void;
}) {
  const { t } = useAdminI18n();
  const {
    filteredUsers,
    renewBusyId,
    hiddenUserIdSet,
    showHiddenUsers,
    showOnlineStatus,
    showUserTraffic,
    onlineSort,
    setOnlineSort,
    onlineCountInVisible,
    trafficSort,
    setTrafficSort,
    expirySort,
    setExpirySort,
    renderHideUserButton,
    renderExpiryControl,
    renderUserOnlineStatus,
    renderTrafficCell,
    renderUserToolbar,
    onUserDevicesChanged,
  } = props;

  return (
    <div className="users-mobile-list">
      <div className="users-mobile-sort-bar" role="group" aria-label={t("Сортировка и фильтр списка")}>
        {showOnlineStatus ? (
          <button
            type="button"
            className={`users-mobile-sort-btn${
              onlineSort === 2 ? " is-active-online" : onlineSort === 1 ? " is-active" : ""
            }`}
            onClick={() => {
              setTrafficSort(0);
              setExpirySort(0);
              setOnlineSort((s) => ((s + 1) % 3) as SortTri);
            }}
          >
            {t("Онлайн")}
            {onlineSort === 1 ? " ↓" : onlineSort === 2 ? ` • ${onlineCountInVisible}` : ""}
          </button>
        ) : null}
        {showUserTraffic ? (
          <button
            type="button"
            className={`users-mobile-sort-btn${trafficSort !== 0 ? " is-active" : ""}`}
            onClick={() => {
              setOnlineSort(0);
              setExpirySort(0);
              setTrafficSort((s) => ((s + 1) % 3) as SortTri);
            }}
          >
            {t("Трафик")}{trafficSort === 1 ? " ↑" : trafficSort === 2 ? " ↓" : ""}
          </button>
        ) : null}
        <button
          type="button"
          className={`users-mobile-sort-btn${expirySort !== 0 ? " is-active" : ""}`}
          onClick={() => {
            setOnlineSort(0);
            setTrafficSort(0);
            setExpirySort((s) => ((s + 1) % 3) as SortTri);
          }}
        >
          {t("Срок")}{expirySort === 1 ? " ↑" : expirySort === 2 ? " ↓" : ""}
        </button>
      </div>
      {filteredUsers.map((u) => {
        const ex = expiryPill(u);
        const alive = clientAlive(u);
        const emailLine =
          !isBotAutoEmail(u.email) && u.email.trim() !== u.name.trim() ? (
            <span className="ud-client-email muted" title={u.email}>
              {u.email}
            </span>
          ) : null;
        return (
          <article
            key={u.id}
            className={`users-mobile-card${renewBusyId === u.id ? " users-mobile-card--renewing" : ""}${
              hiddenUserIdSet.has(u.id) && showHiddenUsers ? " users-mobile-card--hidden-preview" : ""
            }`}
          >
            <div className="users-mobile-card-head">
              <div className="users-mobile-card-title-wrap">
                <div className="ud-client-line users-mobile-card-title">
                  <span
                    className={`ud-client-dot ${alive ? "ud-client-dot-on" : "ud-client-dot-off"}`}
                    aria-hidden
                  />
                  <span className="ud-client-name">{u.name}</span>
                  {emailLine}
                </div>
                {renderHideUserButton(u, "ud-hide-user-btn--mobile")}
              </div>
              {renderExpiryControl(u, ex, "users-mobile-card-expiry")}
              <div className="users-mobile-card-online">
                {showOnlineStatus ? renderUserOnlineStatus(u) : null}
                <UserDevicesPopoverCell user={u} onUserDevicesChanged={onUserDevicesChanged} mobile />
              </div>
            </div>

            {showUserTraffic ? (
              <div className="users-mobile-traffic">
                <div className="users-mobile-stat-label">{t("Трафик")}</div>
                {renderTrafficCell(u, { mobile: true })}
              </div>
            ) : null}

            {renderUserToolbar(u, { mobile: true })}
          </article>
        );
      })}
    </div>
  );
}
