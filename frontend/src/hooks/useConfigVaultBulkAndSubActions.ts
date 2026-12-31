import { useMemo, useState } from "react";
import type { DualListItem } from "../components/DualListPicker";
import {
  bulkAssignConfigVaultKeys,
  bulkDeleteConfigVaultKeys,
  bulkRenameConfigVaultKeys,
  bulkSetConfigVaultWhitelistOnly,
  fetchConfigVaultKeyRaw,
  setConfigVaultSubscriptionTargets,
  type ConfigVaultKeyDto,
  type ConfigVaultOverviewDto,
  type ConfigVaultSubscriptionModeDto,
  type UserDto,
} from "../api";

export function useConfigVaultBulkAndSubActions(params: {
  data: ConfigVaultOverviewDto | null;
  keys: ConfigVaultKeyDto[];
  users: UserDto[];
  selectedKeyIds: number[];
  setSelectedKeyIds: React.Dispatch<React.SetStateAction<number[]>>;
  clearKeySelection: () => void;
  viewKey: ConfigVaultKeyDto | null;
  setViewKey: React.Dispatch<React.SetStateAction<ConfigVaultKeyDto | null>>;
  formSubscriptionMode: ConfigVaultSubscriptionModeDto;
  setFormSubscriptionMode: React.Dispatch<React.SetStateAction<ConfigVaultSubscriptionModeDto>>;
  formSubscriptionUserIds: number[];
  setFormSubscriptionUserIds: React.Dispatch<React.SetStateAction<number[]>>;
  reload: () => Promise<ConfigVaultOverviewDto | undefined>;
  runBusy: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
  showToast: (type: "ok" | "err", text: string) => void;
  confirmDangerous: (msg: string) => boolean | Promise<boolean>;
}) {
  const {
    data,
    keys,
    users,
    selectedKeyIds,
    setSelectedKeyIds,
    clearKeySelection,
    viewKey,
    setViewKey,
    formSubscriptionMode,
    setFormSubscriptionMode,
    formSubscriptionUserIds,
    setFormSubscriptionUserIds,
    reload,
    runBusy,
    showToast,
    confirmDangerous,
  } = params;

  const [usersPickerOpen, setUsersPickerOpen] = useState(false);
  const [usersPickerTitle, setUsersPickerTitle] = useState("");
  const [usersPickerPurpose, setUsersPickerPurpose] = useState<"form" | "assign-one" | "assign-bulk" | null>(null);
  const [assignKey, setAssignKey] = useState<ConfigVaultKeyDto | null>(null);
  const [subscriptionTargetsOpen, setSubscriptionTargetsOpen] = useState(false);
  const [bulkRenameOpen, setBulkRenameOpen] = useState(false);
  const [bulkRemark, setBulkRemark] = useState("");

  const configVaultUserPickerItems = useMemo((): DualListItem[] => {
    return users.map((u) => {
      const title = (u.name || u.email || `Подписка #${u.id}`).trim();
      return { id: u.id, label: `#${u.id} ${title}` };
    });
  }, [users]);

  function selectAllVaultKeys() {
    setSelectedKeyIds(keys.map((k) => k.id));
  }

  const allVaultSelected = keys.length > 0 && keys.every((k) => selectedKeyIds.includes(k.id));

  function toggleKeySelected(id: number) {
    setSelectedKeyIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function handleBulkDelete() {
    if (selectedKeyIds.length === 0) return;
    const ids = [...selectedKeyIds];
    const n = ids.length;
    const selected = (data?.keys ?? []).filter((k) => ids.includes(k.id));
    const inSubs = selected.some((k) => k.added_to_subscriptions);
    const msg = inSubs
      ? `Удалить выбранные ключи (${n})? Ключи из подписок также будут убраны у клиентов.`
      : `Удалить выбранные ключи (${n})?`;
    if (!(await confirmDangerous(msg))) return;
    await runBusy(async () => {
      const r = await bulkDeleteConfigVaultKeys({ ids });
      await reload();
      clearKeySelection();
      if (viewKey && ids.includes(viewKey.id)) setViewKey(null);
      showToast("ok", `Удалено ключей: ${r.deleted}`);
    });
  }

  async function handleBulkSetWhitelistOnly(whitelistOnly: boolean, idsOverride?: number[]) {
    const ids = idsOverride ?? selectedKeyIds;
    if (ids.length === 0) return;
    await runBusy(async () => {
      const r = await bulkSetConfigVaultWhitelistOnly({ ids, whitelist_only: whitelistOnly });
      await reload();
      if (!idsOverride) clearKeySelection();
      showToast(
        "ok",
        whitelistOnly
          ? `Переведено «Только для БС»: ${r.updated}`
          : `Снято «Только для БС» (обычные конфиги): ${r.updated}`,
      );
    });
  }

  async function handleDeleteAllKeys() {
    const total = data?.keys?.length ?? 0;
    if (total === 0) return;
    const msg = `Удалить все конфиги (${total})? Ключи будут убраны из подписок клиентов.`;
    if (!(await confirmDangerous(msg))) return;
    await runBusy(async () => {
      const ids = (data?.keys ?? []).map((k) => k.id);
      const r = await bulkDeleteConfigVaultKeys({ ids });
      await reload();
      clearKeySelection();
      setViewKey(null);
      showToast("ok", `Удалено конфигов: ${r.deleted}`);
    });
  }

  function openSubscriptionUsersPicker(
    title: string,
    purpose: "form" | "assign-one" | "assign-bulk",
    ids: number[],
  ) {
    setUsersPickerTitle(title);
    setUsersPickerPurpose(purpose);
    setFormSubscriptionUserIds(ids);
    setFormSubscriptionMode("selected");
    setUsersPickerOpen(true);
  }

  async function openSubscriptionTargets(k: ConfigVaultKeyDto) {
    setAssignKey(k);
    setFormSubscriptionMode(k.subscription_mode ?? "all");
    let ids = k.subscription_user_ids ?? [];
    if (ids.length === 0 && k.subscription_mode === "selected") {
      try {
        const { key } = await fetchConfigVaultKeyRaw(k.id);
        ids = key.subscription_user_ids ?? [];
      } catch {
        /* ignore */
      }
    }
    setFormSubscriptionUserIds(ids);
    setSubscriptionTargetsOpen(true);
  }

  async function handleSaveSubscriptionTargets() {
    if (!assignKey) return;
    if (formSubscriptionMode === "selected" && formSubscriptionUserIds.length === 0) {
      showToast("err", "Выберите хотя бы одну подписку");
      return;
    }
    await runBusy(async () => {
      await setConfigVaultSubscriptionTargets(
        assignKey.id,
        formSubscriptionMode,
        formSubscriptionMode === "selected" ? formSubscriptionUserIds : [],
      );
      await reload();
      setSubscriptionTargetsOpen(false);
      setAssignKey(null);
      showToast("ok", "Список подписок обновлён");
    });
  }

  async function handleSubscriptionUsersPickerSave(ids: number[]) {
    setFormSubscriptionUserIds(ids);
    setFormSubscriptionMode("selected");
    setUsersPickerOpen(false);
    const purpose = usersPickerPurpose;
    setUsersPickerPurpose(null);

    if (purpose === "assign-one" && assignKey) {
      await runBusy(async () => {
        await setConfigVaultSubscriptionTargets(assignKey.id, "selected", ids);
        await reload();
        setAssignKey(null);
        setSubscriptionTargetsOpen(false);
        showToast("ok", "Подписки обновлены");
      });
      return;
    }

    if (purpose === "assign-bulk") {
      if (selectedKeyIds.length === 0) return;
      await runBusy(async () => {
        const r = await bulkAssignConfigVaultKeys({
          ids: selectedKeyIds,
          subscription_mode: "selected",
          subscription_user_ids: ids,
        });
        await reload();
        clearKeySelection();
        showToast(
          "ok",
          `Назначено ключей: ${r.updated}${r.errors.length ? `, ошибок: ${r.errors.length}` : ""}`,
        );
      });
    }
  }

  async function handleBulkRename() {
    const name = bulkRemark.trim();
    if (!name) {
      showToast("err", "Укажите название");
      return;
    }
    if (selectedKeyIds.length === 0) return;
    await runBusy(async () => {
      const r = await bulkRenameConfigVaultKeys({ ids: selectedKeyIds, remark: name });
      await reload();
      clearKeySelection();
      setBulkRenameOpen(false);
      setBulkRemark("");
      showToast(
        "ok",
        `Переименовано: ${r.updated}${r.errors.length ? `, ошибок: ${r.errors.length}` : ""}`,
      );
    });
  }

  return {
    usersPickerOpen,
    setUsersPickerOpen,
    usersPickerTitle,
    setUsersPickerPurpose,
    assignKey,
    setAssignKey,
    subscriptionTargetsOpen,
    setSubscriptionTargetsOpen,
    bulkRenameOpen,
    setBulkRenameOpen,
    bulkRemark,
    setBulkRemark,
    configVaultUserPickerItems,
    selectAllVaultKeys,
    allVaultSelected,
    toggleKeySelected,
    handleBulkDelete,
    handleBulkSetWhitelistOnly,
    handleDeleteAllKeys,
    openSubscriptionUsersPicker,
    openSubscriptionTargets,
    handleSaveSubscriptionTargets,
    handleSubscriptionUsersPickerSave,
    handleBulkRename,
  };
}
