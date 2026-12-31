import { useMemo, useState } from "react";
import {
  grantWhitelistAccessToUser,
  listUsers,
  revokeWhitelistAccessFromUser,
  type UserDto,
  type WhitelistVaultOverviewDto,
} from "../api";
import { userHasActiveMainSub } from "../components/vault/whitelistVaultHelpers";

export function useWhitelistBsUsers(params: {
  users: UserDto[];
  setUsers: React.Dispatch<React.SetStateAction<UserDto[]>>;
  setUsersLoading: React.Dispatch<React.SetStateAction<boolean>>;
  usersWithWhitelist: UserDto[];
  reload: () => Promise<WhitelistVaultOverviewDto | undefined>;
  runBusy: <T>(fn: () => Promise<T>) => Promise<T | undefined>;
  showToast: (type: "ok" | "err", text: string) => void;
}) {
  const { users, setUsers, setUsersLoading, usersWithWhitelist, reload, runBusy, showToast } = params;

  const [bsUsersModalOpen, setBsUsersModalOpen] = useState(false);
  const [bsUserIds, setBsUserIds] = useState<number[]>([]);
  const [bsPickUserId, setBsPickUserId] = useState(0);
  const [bsUserQuery, setBsUserQuery] = useState("");

  function openBsUsersModal() {
    setBsUserIds(usersWithWhitelist.map((u) => u.id));
    setBsPickUserId(0);
    setBsUserQuery("");
    setBsUsersModalOpen(true);
  }

  const usersById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const bsUserRows = useMemo(
    () =>
      bsUserIds
        .map((id) => usersById.get(id))
        .filter((u): u is UserDto => !!u)
        .sort((a, b) => a.name.localeCompare(b.name, "ru")),
    [bsUserIds, usersById],
  );
  const bsAvailableUsers = useMemo(() => {
    const q = bsUserQuery.trim().toLowerCase();
    return users
      .filter((u) => !bsUserIds.includes(u.id) && userHasActiveMainSub(u))
      .filter((u) => {
        if (!q) return true;
        const hay = `${u.id} ${u.name || ""} ${u.email || ""} ${u.tg_id || ""}`.toLowerCase();
        return hay.includes(q);
      })
      .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  }, [users, bsUserIds, bsUserQuery]);

  function whitelistSourceLabel(u: UserDto): string {
    return u.whitelist_purchased ? "Купил в боте" : "Добавлено вручную";
  }

  async function reloadUsers() {
    setUsersLoading(true);
    try {
      const list = await listUsers();
      setUsers(list);
      return list;
    } catch {
      setUsers([]);
      return [] as UserDto[];
    } finally {
      setUsersLoading(false);
    }
  }

  async function handleAddBsUserFromPick() {
    const id = Math.floor(Number(bsPickUserId));
    if (!Number.isFinite(id) || id <= 0) {
      showToast("err", "Выберите пользователя в списке");
      return;
    }
    if (bsUserIds.includes(id)) {
      showToast("err", "Этот пользователь уже в списке");
      return;
    }
    await runBusy(async () => {
      await grantWhitelistAccessToUser(id);
      const list = await reloadUsers();
      setBsUserIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
      setBsPickUserId(0);
      await reload();
      const name = list.find((u) => u.id === id)?.name?.trim() || `#${id}`;
      showToast("ok", `БС добавлены: ${name}. Обновите подписку в приложении.`);
    });
  }

  async function handleSaveBsUsersModal() {
    const pendingId = Math.floor(Number(bsPickUserId));
    const nextIds = new Set(bsUserIds);
    if (Number.isFinite(pendingId) && pendingId > 0) nextIds.add(pendingId);

    const currentIds = new Set(usersWithWhitelist.map((u) => u.id));
    const toGrant = [...nextIds].filter((id) => !currentIds.has(id));
    const toRevoke = [...currentIds].filter((id) => !nextIds.has(id));
    if (toGrant.length === 0 && toRevoke.length === 0) {
      showToast("err", "Нечего сохранять: выберите пользователя и нажмите «Добавить»");
      return;
    }
    await runBusy(async () => {
      for (const id of toGrant) {
        await grantWhitelistAccessToUser(id);
      }
      for (const id of toRevoke) {
        await revokeWhitelistAccessFromUser(id);
      }
      await reloadUsers();
      await reload();
      setBsPickUserId(0);
      setBsUsersModalOpen(false);
      showToast(
        "ok",
        `БС обновлены: добавлено ${toGrant.length}, убрано ${toRevoke.length}. Пользователям доступны все активные ключи.`,
      );
    });
  }

  return {
    bsUsersModalOpen,
    setBsUsersModalOpen,
    setBsUserIds,
    bsPickUserId,
    setBsPickUserId,
    bsUserQuery,
    setBsUserQuery,
    openBsUsersModal,
    bsUserRows,
    bsAvailableUsers,
    whitelistSourceLabel,
    handleAddBsUserFromPick,
    handleSaveBsUsersModal,
  };
}
