import type { RefObject } from "react";
import type { ConfigVaultGroupDto, ConfigVaultKeyDto } from "../../api";
import {
  formatVaultSubscriptionDays,
  formatVaultSubscriptionTraffic,
  pluralRu,
} from "../../lib/vaultUtils";
import VaultGroupCard from "./VaultGroupCard";
import { ConfigVaultKeyCard } from "./ConfigVaultKeyCard";
import {
  CheckMarkIcon,
  EditPencilIcon,
  LinkChainIcon,
  SettingsGearIcon,
  ShieldCheckIcon,
  SubscriptionToggleIcon,
  SyncRefreshIcon,
  TrashCanIcon,
  UngroupIcon,
} from "./VaultIcons";

export type ConfigVaultGroupBucket = {
  group: ConfigVaultGroupDto;
  keys: ConfigVaultKeyDto[];
};

export function ConfigVaultGroupList(props: {
  vaultGroups: ConfigVaultGroupBucket[];
  ungroupedKeys: ConfigVaultKeyDto[];
  expandedGroupIds: number[];
  renamingGroupId: number | null;
  renameDraft: string;
  renameInputRef: RefObject<HTMLInputElement>;
  syncingGroupId: number | null;
  busy: boolean;
  selectedKeyIds: number[];
  maskSecret: (v: string) => string;
  onToggleGroupCollapsed: (groupId: number) => void;
  onSetRenameDraft: (v: string) => void;
  onCancelInlineRename: () => void;
  onSaveInlineRename: (groupId: number) => void;
  onSyncGroup: (groupId: number) => void;
  onToggleGroupSubs: (group: ConfigVaultGroupDto, added: boolean) => void;
  onBulkSetWhitelistOnly: (wl: boolean, ids: number[]) => void;
  onStartInlineRename: (group: ConfigVaultGroupDto) => void;
  onOpenGroupEdit: (group: ConfigVaultGroupDto) => void;
  onDissolveGroup: (group: ConfigVaultGroupDto) => void;
  onDeleteGroupWithKeys: (group: ConfigVaultGroupDto) => void;
  onToggleKeySelect: (id: number) => void;
  onCopyUri: (uri: string) => Promise<boolean>;
  onShowToast: (type: "ok" | "err", text: string) => void;
  onToggleKeyWhitelistOnly: (item: ConfigVaultKeyDto) => void;
  onCheckOne: (item: ConfigVaultKeyDto) => void;
  onToggleKeySubs: (item: ConfigVaultKeyDto, next: boolean) => void;
  onOpenSubscriptionTargets: (item: ConfigVaultKeyDto) => void;
  onOpenView: (item: ConfigVaultKeyDto) => void;
  onOpenEdit: (item: ConfigVaultKeyDto) => void;
  onOpenHistory: (item: ConfigVaultKeyDto) => void;
  onDeleteKey: (item: ConfigVaultKeyDto) => void;
}) {
  const {
    vaultGroups,
    ungroupedKeys,
    expandedGroupIds,
    renamingGroupId,
    renameDraft,
    renameInputRef,
    syncingGroupId,
    busy,
    selectedKeyIds,
    maskSecret,
    onToggleGroupCollapsed,
    onSetRenameDraft,
    onCancelInlineRename,
    onSaveInlineRename,
    onSyncGroup,
    onToggleGroupSubs,
    onBulkSetWhitelistOnly,
    onStartInlineRename,
    onOpenGroupEdit,
    onDissolveGroup,
    onDeleteGroupWithKeys,
    onToggleKeySelect,
    onCopyUri,
    onShowToast,
    onToggleKeyWhitelistOnly,
    onCheckOne,
    onToggleKeySubs,
    onOpenSubscriptionTargets,
    onOpenView,
    onOpenEdit,
    onOpenHistory,
    onDeleteKey,
  } = props;

  const renderKeyCard = (k: ConfigVaultKeyDto, nested = false) => (
    <ConfigVaultKeyCard
      key={k.id}
      item={k}
      nested={nested}
      busy={busy}
      selected={selectedKeyIds.includes(k.id)}
      maskSecret={maskSecret}
      onToggleSelect={onToggleKeySelect}
      onCopyUri={onCopyUri}
      onShowToast={onShowToast}
      onToggleWhitelistOnly={onToggleKeyWhitelistOnly}
      onCheckOne={onCheckOne}
      onToggleSubs={onToggleKeySubs}
      onOpenSubscriptionTargets={onOpenSubscriptionTargets}
      onOpenView={onOpenView}
      onOpenEdit={onOpenEdit}
      onOpenHistory={onOpenHistory}
      onDelete={onDeleteKey}
    />
  );

  return (
    <div className="vault-list">
      {vaultGroups.map(({ group, keys: groupKeys }) => {
        const collapsed = !expandedGroupIds.includes(group.id);
        const inSubsCount = groupKeys.filter((k) =>
          Boolean(
            k.is_in_subscriptions ??
              (k.added_to_subscriptions && k.active !== false && k.last_check_status === "available"),
          ),
        ).length;
        const allInSubs = groupKeys.length > 0 && inSubsCount === groupKeys.length;
        const noneInSubs = inSubsCount === 0;
        const allWhitelistOnly = groupKeys.every((k) => k.whitelist_only);
        const trafficInfo = formatVaultSubscriptionTraffic(group);
        const daysInfo = formatVaultSubscriptionDays(group);

        return (
          <VaultGroupCard
            key={group.id}
            id={group.id}
            name={group.name}
            titleNode={
              renamingGroupId === group.id ? (
                <div
                  className="vault-group-inline-rename"
                  onClick={(e) => e.stopPropagation()}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.stopPropagation();
                      onCancelInlineRename();
                    }
                    if (e.key === "Enter") {
                      e.preventDefault();
                      onSaveInlineRename(group.id);
                    }
                  }}
                >
                  <input
                    ref={renameInputRef}
                    className="input vault-group-inline-rename__input"
                    value={renameDraft}
                    onChange={(e) => onSetRenameDraft(e.target.value)}
                    aria-label="Название группы"
                    disabled={busy}
                  />
                  <button
                    type="button"
                    className="vault-group-inline-rename__save"
                    disabled={busy}
                    title="Сохранить"
                    aria-label="Сохранить название"
                    onClick={() => onSaveInlineRename(group.id)}
                  >
                    <CheckMarkIcon size={15} />
                  </button>
                </div>
              ) : (
                <strong className="vault-group-title">{group.name}</strong>
              )
            }
            collapsed={collapsed}
            onToggleCollapse={() => {
              if (renamingGroupId === group.id) return;
              onToggleGroupCollapsed(group.id);
            }}
            count={groupKeys.length}
            countLabel={pluralRu(groupKeys.length, "конфиг", "конфига", "конфигов")}
            metaExtra={
              <div style={{ display: "flex", gap: "0.4rem", alignItems: "center", flexWrap: "wrap" }}>
                <span className="vault-badge vault-badge--subs">
                  {group.cascade_only
                    ? "Только каскад"
                    : inSubsCount === 0
                      ? "Убраны из подписки"
                      : inSubsCount === groupKeys.length
                        ? "Все в подписке"
                        : `В подписке: ${inSubsCount}/${groupKeys.length}`}
                </span>
                {group.source_url ? (
                  <span
                    className={`vault-badge ${
                      group.last_sync_status === "fail" ? "vault-badge--warn" : "vault-badge--auto"
                    }`}
                    title={`Источник: ${group.source_url}${
                      group.last_sync_error ? `\nОшибка: ${group.last_sync_error}` : ""
                    }`}
                  >
                    {group.last_sync_status === "fail" ? (
                      "⚠️ Ошибка синхр."
                    ) : (
                      <>
                        <LinkChainIcon size={12} style={{ marginRight: 4 }} />
                        {group.last_synced_at
                          ? `Синхр.: ${new Date(group.last_synced_at).toLocaleTimeString("ru-RU", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}`
                          : "Авто-обновление 2ч"}
                      </>
                    )}
                  </span>
                ) : null}
                {trafficInfo ? (
                  <span className="vault-badge vault-badge--traffic" title={trafficInfo.tooltip}>
                    📊 {trafficInfo.label}
                  </span>
                ) : null}
                {daysInfo ? (
                  <span
                    className={`vault-badge vault-badge--days ${
                      daysInfo.status === "expired"
                        ? "is-expired"
                        : daysInfo.status === "urgent"
                          ? "is-urgent"
                          : ""
                    }`}
                    title={
                      group.notify_on_expiry && group.expiry_notify_date
                        ? `${daysInfo.tooltip}\nУведомление в 11:00 ${group.expiry_notify_date}${
                            group.expiry_notified_at ? ` (отправлено ${group.expiry_notified_at})` : ""
                          }`
                        : daysInfo.tooltip
                    }
                  >
                    {daysInfo.status === "expired" ? "⚠️ " : "⏳ "}
                    {daysInfo.label}
                  </span>
                ) : group.notify_on_expiry && group.expiry_notify_date ? (
                  <span
                    className={`vault-badge ${
                      group.expiry_notified_at ? "vault-badge--warn" : "vault-badge--auto"
                    }`}
                    title={
                      group.expiry_notified_at
                        ? `Уведомление об истечении отправлено ${group.expiry_notified_at}`
                        : `Уведомление в 11:00 ${group.expiry_notify_date}`
                    }
                  >
                    🔔 {group.expiry_notified_at ? "Истекла" : `До ${group.expiry_notify_date}`}
                  </span>
                ) : null}
              </div>
            }
            actions={
              <>
                {group.source_url ? (
                  <button
                    type="button"
                    className="vault-action-btn vault-action-btn--chip vault-action-btn--sync"
                    disabled={busy}
                    data-syncing={syncingGroupId === group.id ? "true" : undefined}
                    onClick={() => onSyncGroup(group.id)}
                    title="Опросить источник подписки и загрузить новые/обновленные конфиги"
                    aria-label={syncingGroupId === group.id ? "Синхронизация…" : "Синхронизировать"}
                  >
                    <span className="vault-action-btn__ico">
                      <SyncRefreshIcon size={14} spin={syncingGroupId === group.id} />
                    </span>
                    <span className="vault-action-btn__label">
                      {syncingGroupId === group.id ? "Синхронизация…" : "Синхронизировать"}
                    </span>
                  </button>
                ) : null}
                {noneInSubs ? (
                  <button
                    type="button"
                    className="vault-action-btn vault-action-btn--chip vault-action-btn--primary"
                    disabled={busy}
                    onClick={() => onToggleGroupSubs(group, true)}
                    title="Вернуть в подписку"
                    aria-label="Вернуть в подписку"
                  >
                    <span className="vault-action-btn__ico">
                      <SubscriptionToggleIcon size={14} />
                    </span>
                    <span className="vault-action-btn__label">Вернуть в подписку</span>
                  </button>
                ) : allInSubs ? (
                  <button
                    type="button"
                    className="vault-action-btn vault-action-btn--chip vault-action-btn--subtle"
                    disabled={busy}
                    onClick={() => onToggleGroupSubs(group, false)}
                    title="Убрать из подписки"
                    aria-label="Убрать из подписки"
                  >
                    <span className="vault-action-btn__ico">
                      <SubscriptionToggleIcon size={14} />
                    </span>
                    <span className="vault-action-btn__label">Убрать из подписки</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      className="vault-action-btn vault-action-btn--chip vault-action-btn--primary"
                      disabled={busy}
                      onClick={() => onToggleGroupSubs(group, true)}
                      title="Вернуть все"
                      aria-label="Вернуть все"
                    >
                      <span className="vault-action-btn__ico">
                        <SubscriptionToggleIcon size={14} />
                      </span>
                      <span className="vault-action-btn__label">Вернуть все</span>
                    </button>
                    <button
                      type="button"
                      className="vault-action-btn vault-action-btn--chip vault-action-btn--subtle"
                      disabled={busy}
                      onClick={() => onToggleGroupSubs(group, false)}
                      title="Убрать все"
                      aria-label="Убрать все"
                    >
                      <span className="vault-action-btn__ico">
                        <SubscriptionToggleIcon size={14} />
                      </span>
                      <span className="vault-action-btn__label">Убрать все</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className={`vault-action-btn vault-action-btn--chip ${
                    allWhitelistOnly ? "vault-action-btn--primary" : "vault-action-btn--subtle"
                  }`}
                  disabled={busy || groupKeys.length === 0}
                  onClick={() =>
                    onBulkSetWhitelistOnly(
                      !allWhitelistOnly,
                      groupKeys.map((k) => k.id),
                    )
                  }
                  title={
                    allWhitelistOnly
                      ? "Снять «Только для БС» со всех конфигов группы"
                      : "Сделать все конфиги группы «Только для БС»"
                  }
                >
                  <span className="vault-action-btn__ico">
                    <ShieldCheckIcon size={14} />
                  </span>
                  <span className="vault-action-btn__label">{allWhitelistOnly ? "БС: Вкл" : "В БС"}</span>
                </button>
                <button
                  type="button"
                  className="vault-action-btn vault-action-btn--chip vault-action-btn--subtle"
                  disabled={busy || renamingGroupId === group.id}
                  onClick={() => onStartInlineRename(group)}
                  title="Переименовать"
                  aria-label="Переименовать"
                >
                  <span className="vault-action-btn__ico">
                    <EditPencilIcon size={14} />
                  </span>
                  <span className="vault-action-btn__label">Переименовать</span>
                </button>
                <button
                  type="button"
                  className="vault-action-btn vault-action-btn--chip vault-action-btn--subtle"
                  disabled={busy}
                  onClick={() => onOpenGroupEdit(group)}
                  title="Редактировать подписку"
                  aria-label="Редактировать подписку"
                >
                  <span className="vault-action-btn__ico">
                    <SettingsGearIcon size={14} />
                  </span>
                  <span className="vault-action-btn__label">Редактировать</span>
                </button>
                <button
                  type="button"
                  className="vault-action-btn vault-action-btn--chip vault-action-btn--warning"
                  disabled={busy}
                  onClick={() => onDissolveGroup(group)}
                  title="Расформировать группу"
                  aria-label="Расформировать группу"
                >
                  <span className="vault-action-btn__ico">
                    <UngroupIcon size={14} />
                  </span>
                  <span className="vault-action-btn__label">Расформировать</span>
                </button>
                <button
                  type="button"
                  className="vault-action-btn vault-action-btn--chip vault-action-btn--danger"
                  disabled={busy}
                  onClick={() => onDeleteGroupWithKeys(group)}
                  title="Удалить группу"
                  aria-label="Удалить группу"
                >
                  <span className="vault-action-btn__ico">
                    <TrashCanIcon size={14} />
                  </span>
                  <span className="vault-action-btn__label">Удалить группу</span>
                </button>
              </>
            }
          >
            {groupKeys.map((k) => renderKeyCard(k, true))}
          </VaultGroupCard>
        );
      })}
      {ungroupedKeys.map((k) => renderKeyCard(k))}
    </div>
  );
}
