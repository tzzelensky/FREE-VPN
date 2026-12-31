import { useCallback, useEffect, useMemo, useState } from "react";
import OpenFluxVaultSection from "../components/vault/OpenFluxVaultSection";
import WhitelistPurchaseTab from "../components/vault/WhitelistPurchaseTab";
import WhitelistInstructionTab from "../components/vault/WhitelistInstructionTab";
import WhitelistHistoryTab from "../components/vault/WhitelistHistoryTab";
import { WhitelistVaultExtraModals } from "../components/vault/WhitelistVaultExtraModals";
import { parseVaultErr } from "../lib/vaultUtils";
import { usePanelSettings } from "../panelSettingsContext";
import { useModalEscape } from "../hooks/useModalEscape";
import { useWhitelistBsUsers } from "../hooks/useWhitelistBsUsers";
import {
  listUsers,
  listWhitelistPurchases,
  loadWhitelistVault,
  type UserDto,
  type WhitelistPurchaseRowDto,
  type WhitelistVaultOverviewDto,
  type WhitelistVaultSettingsDto,
} from "../api";

export type WhitelistEmbeddedTab = "openflux" | "purchase" | "instruction" | "history";

export default function WhitelistVaultPage({
  embeddedTab = "openflux",
  onToastExternal,
  onWhitelistEnabledChange,
}: {
  embeddedTab?: WhitelistEmbeddedTab;
  onToastExternal?: (type: "ok" | "err", text: string) => void;
  onWhitelistEnabledChange?: (enabled: boolean) => void;
} = {}) {
  const { confirmDangerous } = usePanelSettings();
  const [data, setData] = useState<WhitelistVaultOverviewDto | null>(null);
  const [users, setUsers] = useState<UserDto[]>([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  const [purchases, setPurchases] = useState<WhitelistPurchaseRowDto[]>([]);
  const [purchaseForm, setPurchaseForm] = useState<WhitelistVaultSettingsDto["purchase"] | null>(null);
  const [instructionForm, setInstructionForm] = useState<WhitelistVaultSettingsDto["instruction"] | null>(null);

  const showToast = useCallback(
    (type: "ok" | "err", text: string) => {
      if (onToastExternal) {
        onToastExternal(type, text);
        return;
      }
      setToast({ type, text });
      window.setTimeout(() => setToast(null), 4500);
    },
    [onToastExternal],
  );

  const reload = useCallback(async () => {
    const r = await loadWhitelistVault();
    setData(r);
    setPurchaseForm(r.settings.purchase);
    setInstructionForm(r.settings.instruction);
    return r;
  }, []);

  const runBusy = useCallback(
    async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
      setBusy(true);
      try {
        return await fn();
      } catch (e) {
        showToast("err", parseVaultErr(e));
        return undefined;
      } finally {
        setBusy(false);
      }
    },
    [showToast],
  );

  const usersWithWhitelist = useMemo(() => {
    const now = Date.now();
    return users
      .filter((u) => {
        if (u.whitelist_purchased) {
          const until = Number(u.whitelist_active_until ?? 0);
          return until <= 0 || until > now;
        }
        if (u.whitelist_happ_enabled) {
          if (!u.enable) return false;
          if (u.expiry_time > 0 && u.expiry_time <= now) return false;
          return true;
        }
        return false;
      })
      .sort((a, b) => a.name.localeCompare(b.name, "ru"));
  }, [users]);

  const {
    bsUsersModalOpen,
    setBsUsersModalOpen,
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
    setBsUserIds,
  } = useWhitelistBsUsers({
    users,
    setUsers,
    setUsersLoading,
    usersWithWhitelist,
    reload,
    runBusy,
    showToast,
  });

  useModalEscape(() => setBsUsersModalOpen(false), bsUsersModalOpen);

  useEffect(() => {
    if (embeddedTab !== "purchase" && embeddedTab !== "instruction") return;
    void reload().catch((e) => showToast("err", parseVaultErr(e)));
  }, [embeddedTab, reload, showToast]);

  useEffect(() => {
    if (embeddedTab !== "purchase") return;
    setUsersLoading(true);
    void listUsers()
      .then(setUsers)
      .catch(() => setUsers([]))
      .finally(() => setUsersLoading(false));
  }, [embeddedTab]);

  useEffect(() => {
    if (embeddedTab !== "history") return;
    void listWhitelistPurchases()
      .then((r) => setPurchases(r.purchases))
      .catch((e) => {
        setPurchases([]);
        showToast("err", parseVaultErr(e));
      });
  }, [embeddedTab, showToast]);

  return (
    <>
      {toast && (
        <div className={`vault-toast vault-toast--${toast.type}`} role="status">
          {toast.text}
        </div>
      )}

      {embeddedTab === "openflux" && <OpenFluxVaultSection onNotify={showToast} />}

      {embeddedTab === "purchase" && purchaseForm && (
        <WhitelistPurchaseTab
          data={data}
          setData={setData}
          purchaseForm={purchaseForm}
          setPurchaseForm={setPurchaseForm}
          busy={busy}
          usersLoading={usersLoading}
          embeddedTab
          onOpenBsUsersModal={openBsUsersModal}
          onWhitelistEnabledChange={onWhitelistEnabledChange}
          runBusy={runBusy}
          showToast={showToast}
        />
      )}

      {embeddedTab === "instruction" && instructionForm && (
        <WhitelistInstructionTab
          setData={setData}
          instructionForm={instructionForm}
          setInstructionForm={setInstructionForm}
          busy={busy}
          runBusy={runBusy}
          showToast={showToast}
        />
      )}

      {embeddedTab === "history" && (
        <WhitelistHistoryTab
          purchases={purchases}
          setPurchases={setPurchases}
          busy={busy}
          confirmDangerous={confirmDangerous}
          runBusy={runBusy}
          showToast={showToast}
        />
      )}

      <WhitelistVaultExtraModals
        busy={busy}
        bsUsersModalOpen={bsUsersModalOpen}
        bsUserQuery={bsUserQuery}
        setBsUserQuery={setBsUserQuery}
        bsPickUserId={bsPickUserId}
        setBsPickUserId={setBsPickUserId}
        bsAvailableUsers={bsAvailableUsers}
        bsUserRows={bsUserRows}
        whitelistSourceLabel={whitelistSourceLabel}
        onAddBsUserFromPick={() => void handleAddBsUserFromPick()}
        onRemoveBsUserRow={(id) => setBsUserIds((prev) => prev.filter((x) => x !== id))}
        onCloseBsUsersModal={() => setBsUsersModalOpen(false)}
        onSaveBsUsersModal={() => void handleSaveBsUsersModal()}
      />
    </>
  );
}
