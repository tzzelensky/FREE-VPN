import { useContext, useEffect, useRef } from "react";
import type { ConfigVaultOverviewDto } from "../api";
import { ConfigVaultCheckContext } from "../components/vault/ConfigVaultCheckProvider";

export function useConfigVaultChecks(params: {
  data: ConfigVaultOverviewDto | null;
  setData: (data: ConfigVaultOverviewDto) => void;
  reload: () => Promise<ConfigVaultOverviewDto | undefined>;
  showToast: (type: "ok" | "err", text: string) => void;
}) {
  const { data, setData, reload, showToast } = params;
  const monitor = useContext(ConfigVaultCheckContext);
  const latest = monitor?.latest;

  useEffect(() => {
    if (latest) setData(latest);
  }, [latest, setData]);

  // AI Check (sync-gemini) работает в фоне на бэке — поллим прогресс
  const geminiSync = data?.gemini_sync;
  const geminiWasRunning = useRef(false);
  useEffect(() => {
    if (!geminiSync?.running) {
      if (geminiWasRunning.current) {
        geminiWasRunning.current = false;
        showToast(
          "ok",
          `AI Check завершён: проверено ${geminiSync?.done ?? "?"}/${geminiSync?.total ?? "?"}, обновлено меток +AI: ${geminiSync?.updated ?? 0}`,
        );
        void reload().catch(() => undefined);
      }
      return;
    }
    geminiWasRunning.current = true;
    const t = window.setInterval(() => {
      void reload().catch(() => undefined);
    }, 2000);
    return () => window.clearInterval(t);
  }, [geminiSync?.running, geminiSync?.done, geminiSync?.total, geminiSync?.updated, reload, showToast]);

  return {
    checkRunning: monitor?.running ?? false,
    runBulkVaultCheck: () => void monitor?.start(data?.keys ?? []),
    geminiSync,
  };
}
