import { useRef, useState } from "react";
import {
  assignConfigVaultKeysToGroup,
  createConfigVaultGroup,
  deleteConfigVaultGroupWithKeys,
  dissolveConfigVaultGroup,
  setConfigVaultGroupSubscriptions,
  syncConfigVaultGroup,
  updateConfigVaultGroup,
  type ConfigVaultGroupDto,
  type ConfigVaultOverviewDto,
} from "../api";
import { parseVaultErr } from "../lib/vaultUtils";

export function useConfigVaultGroupHandlers(params: {
  selectedKeyIds: number[];
  clearKeySelection: () => void;
  setData: React.Dispatch<React.SetStateAction<ConfigVaultOverviewDto | null>>;
  reload: () => Promise<ConfigVaultOverviewDto | undefined>;
  runBusy: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
  showToast: (type: "ok" | "err", text: string) => void;
  confirmDangerous: (msg: string) => boolean | Promise<boolean>;
}) {
  const { selectedKeyIds, clearKeySelection, setData, reload, runBusy, showToast, confirmDangerous } = params;

  const [syncingGroupId, setSyncingGroupId] = useState<number | null>(null);
  const [groupMergeOpen, setGroupMergeOpen] = useState(false);
  const [groupMergeName, setGroupMergeName] = useState("");
  const [groupMergeCascadeOnly, setGroupMergeCascadeOnly] = useState(false);
  const [addToGroupOpen, setAddToGroupOpen] = useState(false);
  const [editGroup, setEditGroup] = useState<ConfigVaultGroupDto | null>(null);
  const [formGroupName, setFormGroupName] = useState("");
  const [formGroupSourceUrl, setFormGroupSourceUrl] = useState("");
  const [formGroupNotifyOnExpiry, setFormGroupNotifyOnExpiry] = useState(false);
  const [formGroupCascadeOnly, setFormGroupCascadeOnly] = useState(false);
  const [formGroupExpiryDate, setFormGroupExpiryDate] = useState("");
  const [renamingGroupId, setRenamingGroupId] = useState<number | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const [expandedGroupIds, setExpandedGroupIds] = useState<number[]>([]);

  async function handleSyncGroup(groupId: number) {
    setSyncingGroupId(groupId);
    try {
      await runBusy(async () => {
        try {
          const res = await syncConfigVaultGroup(groupId);
          setData(res);
          const sub = res.result;
          if (sub?.group_deleted) {
            showToast("err", "Лимит трафика подписки исчерпан: подписка и ключи удалены из хранилища");
          } else {
            showToast(
              "ok",
              `Синхронизация группы: добавлено +${sub.added}, обновлено ${sub.updated}, всего ${sub.total}`,
            );
          }
        } catch (e) {
          showToast("err", `Ошибка синхронизации: ${parseVaultErr(e)}`);
        }
      });
    } finally {
      setSyncingGroupId(null);
    }
  }

  function toggleGroupCollapsed(groupId: number) {
    setExpandedGroupIds((prev) =>
      prev.includes(groupId) ? prev.filter((id) => id !== groupId) : [...prev, groupId],
    );
  }

  function startInlineRename(group: ConfigVaultGroupDto) {
    setRenamingGroupId(group.id);
    setRenameDraft(group.name);
    window.setTimeout(() => renameInputRef.current?.focus(), 0);
  }

  function cancelInlineRename() {
    setRenamingGroupId(null);
    setRenameDraft("");
  }

  async function saveInlineRename(groupId: number) {
    const name = renameDraft.trim();
    if (!name) {
      showToast("err", "Укажите название группы");
      return;
    }
    await runBusy(async () => {
      await updateConfigVaultGroup(groupId, { name });
      await reload();
      cancelInlineRename();
      showToast("ok", "Группа переименована");
    });
  }

  function openGroupEdit(group: ConfigVaultGroupDto) {
    setEditGroup(group);
    setFormGroupName(group.name);
    setFormGroupSourceUrl(group.source_url ?? "");
    setFormGroupNotifyOnExpiry(Boolean(group.notify_on_expiry));
    setFormGroupCascadeOnly(Boolean(group.cascade_only));
    setFormGroupExpiryDate(group.expiry_notify_date || "");
  }

  async function handleCreateGroup() {
    if (selectedKeyIds.length < 2) return;
    const name = groupMergeName.trim();
    if (!name) {
      showToast("err", "Укажите название группы");
      return;
    }
    await runBusy(async () => {
      await createConfigVaultGroup({
        name,
        key_ids: selectedKeyIds,
        cascade_only: groupMergeCascadeOnly,
      });
      await reload();
      clearKeySelection();
      setGroupMergeOpen(false);
      setGroupMergeName("");
      setGroupMergeCascadeOnly(false);
      showToast("ok", "Группа создана");
    });
  }

  async function handleAddToGroup(groupId: number) {
    if (selectedKeyIds.length === 0) return;
    const count = selectedKeyIds.length;
    await runBusy(async () => {
      await assignConfigVaultKeysToGroup(groupId, { key_ids: selectedKeyIds });
      await reload();
      clearKeySelection();
      setAddToGroupOpen(false);
      showToast(
        "ok",
        count === 1 ? "Конфиг добавлен в группу" : `Конфигов добавлено в группу: ${count}`,
      );
    });
  }

  async function handleSaveGroupEdit() {
    if (!editGroup) return;
    const name = formGroupName.trim();
    if (!name) {
      showToast("err", "Укажите название группы");
      return;
    }
    if (formGroupNotifyOnExpiry && !formGroupExpiryDate.trim()) {
      showToast("err", "Укажите дату окончания");
      return;
    }
    const nextDate = formGroupNotifyOnExpiry ? formGroupExpiryDate.trim() : null;
    const dateChanged = (editGroup.expiry_notify_date || null) !== nextDate;
    await runBusy(async () => {
      const res = await updateConfigVaultGroup(editGroup.id, {
        name,
        source_url: formGroupSourceUrl.trim() || null,
        notify_on_expiry: formGroupNotifyOnExpiry,
        cascade_only: formGroupCascadeOnly,
        expiry_notify_date: nextDate,
        ...(dateChanged || !formGroupNotifyOnExpiry ? { expiry_notified_at: null } : {}),
      });
      await reload();
      setEditGroup(null);
      if (res && (res as Record<string, unknown>).group_deleted) {
        showToast("err", "Лимит трафика подписки исчерпан: подписка удалена из хранилища");
      } else {
        showToast("ok", "Подписка обновлена");
      }
    });
  }

  async function handleDissolveGroup(group: ConfigVaultGroupDto) {
    const ok = await confirmDangerous(
      `Расформировать «${group.name}»? Конфиги останутся в хранилище без группы.`,
    );
    if (!ok) return;
    await runBusy(async () => {
      await dissolveConfigVaultGroup(group.id);
      await reload();
      showToast("ok", "Группа расформирована");
    });
  }

  async function handleDeleteGroupWithKeys(group: ConfigVaultGroupDto) {
    const n = group.keys_count;
    const ok = await confirmDangerous(
      `Удалить группу «${group.name}» и все ${n} конфиг${n === 1 ? "" : "ов"} в ней? Это нельзя отменить.`,
    );
    if (!ok) return;
    await runBusy(async () => {
      const r = await deleteConfigVaultGroupWithKeys(group.id);
      await reload();
      clearKeySelection();
      showToast("ok", `Группа удалена вместе с конфигами (${r.deleted_keys})`);
    });
  }

  async function handleToggleGroupSubs(group: ConfigVaultGroupDto, added: boolean) {
    await runBusy(async () => {
      await setConfigVaultGroupSubscriptions(group.id, added);
      await reload();
      showToast(
        "ok",
        added ? "Все конфиги группы возвращены в подписку" : "Все конфиги группы убраны из подписки",
      );
    });
  }

  return {
    syncingGroupId,
    setGroupMergeOpen,
    setAddToGroupOpen,
    setEditGroup,
    renamingGroupId,
    renameDraft,
    setRenameDraft,
    renameInputRef,
    expandedGroupIds,
    handleSyncGroup,
    toggleGroupCollapsed,
    startInlineRename,
    cancelInlineRename,
    saveInlineRename,
    openGroupEdit,
    handleDissolveGroup,
    handleDeleteGroupWithKeys,
    handleToggleGroupSubs,
    groupModalProps: {
      groupMergeOpen,
      groupMergeName,
      setGroupMergeName,
      groupMergeCascadeOnly,
      setGroupMergeCascadeOnly,
      onCloseGroupMerge: () => setGroupMergeOpen(false),
      onCreateGroup: () => void handleCreateGroup(),
      addToGroupOpen,
      onCloseAddToGroup: () => setAddToGroupOpen(false),
      onAddToGroup: (groupId: number) => void handleAddToGroup(groupId),
      editGroup,
      formGroupName,
      setFormGroupName,
      formGroupSourceUrl,
      setFormGroupSourceUrl,
      formGroupNotifyOnExpiry,
      setFormGroupNotifyOnExpiry,
      formGroupCascadeOnly,
      setFormGroupCascadeOnly,
      formGroupExpiryDate,
      setFormGroupExpiryDate,
      onCloseEditGroup: () => setEditGroup(null),
      onSaveGroupEdit: () => void handleSaveGroupEdit(),
    },
  };
}
