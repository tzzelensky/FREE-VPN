import type { ConfigVaultKeyDto, ConfigVaultOverviewDto, VlessCheckStatusDto } from "../../api";
import type { VaultSortKey } from "../../lib/vaultUtils";

export type ConfigVaultFilterKey =
  | "all"
  | "whitelist_only"
  | "normal"
  | "in_subs"
  | "not_in_subs"
  | "available"
  | "unavailable"
  | "unstable"
  | "never";

export type CheckRunState = {
  startedAt: number;
  alreadyRunning?: boolean;
  phase: "running" | "done" | "error";
  error?: string;
  title: string;
  total: number;
  done: number;
  remaining: number;
  success: number;
  failures: Pick<ConfigVaultKeyDto, "id" | "name" | "country_code" | "last_check_status" | "last_error">[];
  keysTotal?: number;
  serversTotal?: number;
  subscriptionRefresh?: {
    ok: boolean;
    status_code?: number | null;
    error?: string | null;
    user_found?: boolean;
    via_tunnel?: boolean;
  } | null;
};

export function summarizeCheckRun(
  checkKeys: ConfigVaultKeyDto[],
  targetIds: Set<number>,
  baseline: Map<number, string | null>,
  total: number,
) {
  let done = 0;
  let success = 0;
  const failures: CheckRunState["failures"] = [];
  for (const k of checkKeys) {
    if (!targetIds.has(k.id)) continue;
    if (k.last_check_status === "checking") continue;
    if (k.last_check_at === baseline.get(k.id)) continue;
    done += 1;
    if (k.last_check_status === "available") {
      success += 1;
    } else if (k.last_check_status === "unavailable" || k.last_check_status === "unstable") {
      failures.push(k);
    }
  }
  return {
    done,
    remaining: Math.max(0, total - done),
    success,
    failures,
  };
}

export function isConfigVaultKeyInSubs(k: ConfigVaultKeyDto): boolean {
  return Boolean(
    k.is_in_subscriptions ??
      (k.added_to_subscriptions && k.active !== false && k.last_check_status === "available"),
  );
}

export function filterAndSortConfigVaultKeys(
  list: ConfigVaultKeyDto[],
  search: string,
  filter: ConfigVaultFilterKey,
  sortBy: VaultSortKey,
): ConfigVaultKeyDto[] {
  const q = search.trim().toLowerCase();
  let out = list.filter((k) => {
    if (!q) return true;
    return k.name.toLowerCase().includes(q) || k.masked_uri.toLowerCase().includes(q);
  });

  if (filter === "whitelist_only") out = out.filter((k) => Boolean(k.whitelist_only));
  else if (filter === "normal") out = out.filter((k) => !k.whitelist_only);
  else if (filter === "in_subs") out = out.filter(isConfigVaultKeyInSubs);
  else if (filter === "not_in_subs") out = out.filter((k) => !isConfigVaultKeyInSubs(k));
  else if (filter === "available") out = out.filter((k) => k.last_check_status === "available");
  else if (filter === "unavailable") out = out.filter((k) => k.last_check_status === "unavailable");
  else if (filter === "unstable") out = out.filter((k) => k.last_check_status === "unstable");
  else if (filter === "never") out = out.filter((k) => k.last_check_status === "never");

  const statusOrder: Record<VlessCheckStatusDto, number> = {
    unavailable: 0,
    unstable: 1,
    checking: 2,
    never: 3,
    available: 4,
  };
  return [...out].sort((a, b) => {
    if (sortBy === "old") return a.id - b.id;
    if (sortBy === "status") return statusOrder[a.last_check_status] - statusOrder[b.last_check_status];
    if (sortBy === "last_check") {
      const ta = a.last_check_at ? Date.parse(a.last_check_at) : 0;
      const tb = b.last_check_at ? Date.parse(b.last_check_at) : 0;
      return tb - ta;
    }
    return b.id - a.id;
  });
}

export function startAutoSpeedProbePoll(opts: {
  load: () => Promise<ConfigVaultOverviewDto>;
  onUpdate: (latest: ConfigVaultOverviewDto) => void;
  onFinish: (completed: boolean) => void;
}): () => void {
  let cancelled = false;
  let ticks = 0;
  const id = window.setInterval(() => {
    if (cancelled) return;
    ticks += 1;
    void opts
      .load()
      .then((latest) => {
        if (cancelled) return;
        opts.onUpdate(latest);
        if (!latest.check_all_running || ticks >= 45) {
          opts.onFinish(!latest.check_all_running);
        }
      })
      .catch(() => {
        if (!cancelled && ticks >= 45) opts.onFinish(false);
      });
  }, 1500);
  return () => {
    cancelled = true;
    window.clearInterval(id);
  };
}
