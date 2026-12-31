import { createContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  checkAllConfigVaultKeys,
  loadConfigVault,
  pollUntilVaultChecksDone,
  type ConfigVaultKeyDto,
  type ConfigVaultOverviewDto,
} from "../../api";
import { parseVaultErr } from "../../lib/vaultUtils";
import { ConfigVaultCheckRunModal } from "./ConfigVaultCheckModals";
import { summarizeCheckRun, type CheckRunState } from "./configVaultCheckHelpers";

type CheckContext = {
  running: boolean;
  latest: ConfigVaultOverviewDto | null;
  start: (keys: ConfigVaultKeyDto[]) => Promise<void>;
};

export const ConfigVaultCheckContext = createContext<CheckContext | null>(null);

type StartResult = Awaited<ReturnType<typeof checkAllConfigVaultKeys>> & {
  keys_total?: number;
  servers_targets?: number;
  subscription_refresh?: CheckRunState["subscriptionRefresh"];
};

export function ConfigVaultCheckProvider({ children }: { children: ReactNode }) {
  const [run, setRun] = useState<CheckRunState | null>(null);
  const [latest, setLatest] = useState<ConfigVaultOverviewDto | null>(null);
  const [minimized, setMinimized] = useState(false);
  const active = useRef(false);

  useEffect(() => {
    return () => {
      active.current = false;
    };
  }, []);

  async function start(keys: ConfigVaultKeyDto[]) {
    if (active.current) return;
    active.current = true;
    const baseline = new Map(keys.filter((key) => key.active).map((key) => [key.id, key.last_check_at]));
    const targets = new Set(baseline.keys());
    const initial: CheckRunState = {
      startedAt: Date.now(),
      title: "Проверка всех ключей",
      phase: "running",
      total: targets.size,
      done: 0,
      remaining: targets.size,
      success: 0,
      failures: [],
    };
    setMinimized(false);
    setLatest(null);
    setRun(initial);

    try {
      const result: StartResult = await checkAllConfigVaultKeys();
      if (!active.current) return;
      const total = result.total ?? targets.size;
      const started = {
        ...initial,
        total,
        alreadyRunning: result.already_running,
        remaining: total,
        keysTotal: result.keys_total,
        serversTotal: result.servers_targets,
        subscriptionRefresh: result.subscription_refresh,
      };
      setRun(started);

      let finished = false;
      await pollUntilVaultChecksDone(
        async () => {
          if (!active.current) throw new Error("Сеанс завершён");
          const overview = await loadConfigVault();
          if (!active.current) throw new Error("Сеанс завершён");
          const progress = summarizeCheckRun(overview.keys, targets, baseline, total);
          // When joining an existing run, some keys predate our local snapshot.
          finished = overview.check_all_running === undefined
            ? progress.done >= total && !overview.keys.some((key) => key.last_check_status === "checking")
            : !overview.check_all_running;
          setLatest(overview);
          setRun({ ...started, ...progress, phase: finished ? "done" : "running" });
          return overview;
        },
        total,
        { isDone: () => finished },
      );
      if (!finished) throw new Error("Истекло время ожидания результатов проверки.");
    } catch (error) {
      if (active.current) {
        setRun((current) => current && { ...current, phase: "error", error: parseVaultErr(error) });
      }
    } finally {
      active.current = false;
    }
  }

  function dismiss() {
    setRun(null);
    setLatest(null);
  }

  return (
    <ConfigVaultCheckContext.Provider value={{ running: run?.phase === "running", latest, start }}>
      {children}
      {run && (
        <ConfigVaultCheckRunModal
          key={run.startedAt}
          checkRun={run}
          minimized={minimized}
          setMinimized={setMinimized}
          onClose={dismiss}
        />
      )}
    </ConfigVaultCheckContext.Provider>
  );
}
