import { getConfigVaultSettings } from "./configVaultDb.js";
import { isConfigVaultCheckAllRunning, runConfigVaultCheckAll } from "./configVaultService.js";
import { workerRegistry } from "./workerRegistry.js";

let timer: ReturnType<typeof setInterval> | null = null;
let running = false;

export async function runConfigVaultAutoCheckOnce(): Promise<void> {
  if (running || isConfigVaultCheckAllRunning()) return;
  const settings = getConfigVaultSettings();
  if (!settings.auto_check_enabled && !settings.auto_fastest_enabled) return;
  const intervalMs = Math.max(60_000, settings.interval_minutes * 60_000);
  if (settings.last_auto_run_at) {
    const last = Date.parse(settings.last_auto_run_at);
    if (Number.isFinite(last) && Date.now() - last < intervalMs) return;
  }
  running = true;
  try {
    await runConfigVaultCheckAll("auto");
  } finally {
    running = false;
  }
}

export function startConfigVaultAutoCheckLoop(): void {
  if (timer) return;
  const tick = () => {
    void workerRegistry
      .wrapTick("configVaultAutoCheck", () => runConfigVaultAutoCheckOnce())
      .catch((e) => console.error("[config-vault] auto-check failed:", e instanceof Error ? e.message : e));
  };
  timer = setInterval(tick, 60_000);
  console.log("[config-vault] auto-check loop started (tick every 60s)");
}
