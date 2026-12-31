import type { SVGProps } from "react";
import type { UserDto } from "../../api";
import { adminT, getAdminLanguage } from "../../i18n/adminI18n";
import { pluralForm } from "../../i18n/translate";
import { dateLocaleForLang } from "../../i18n/types";

export const BYTES_PER_GB = 1073741824;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const PREVIEW_CONCURRENCY = 2;
export const PREVIEW_TIMEOUT_MS = 12_000;

export type SortTri = 0 | 1 | 2;

export function startOfLocalDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function usedBytes(u: UserDto): number {
  return (Number(u.traffic_up) || 0) + (Number(u.traffic_down) || 0);
}

export function formatUsedGb(u: UserDto): string {
  return `${(usedBytes(u) / BYTES_PER_GB).toFixed(2)} GB`;
}

export function ruDaysWord(n: number): string {
  return pluralForm(getAdminLanguage(), Math.abs(Math.floor(n)), {
    ru: ["день", "дня", "дней"],
    en: ["day", "days"],
    de: ["Tag", "Tage"],
  });
}

export function clientAlive(u: UserDto): boolean {
  if (!u.enable) return false;
  if (u.expiry_time > 0 && u.expiry_time <= Date.now()) return false;
  if (u.total_gb > 0) {
    const lim = u.total_gb * BYTES_PER_GB;
    if (usedBytes(u) >= lim) return false;
  }
  return true;
}

export function nodesCountLabel(u: UserDto, previewCount: number | undefined, deployedTotal: number): string {
  if (!clientAlive(u)) return "0";
  const base = u.subscription_nodes_count;
  if (base != null) {
    if (previewCount != null && previewCount > base) return String(previewCount);
    return String(base);
  }
  if (previewCount != null) return String(previewCount);
  const servers = u.subscription_server_ids?.length ?? 0;
  const vault = u.config_vault_links_count ?? u.config_vault_links?.length ?? 0;
  const manual = u.extra_vless_links?.length ?? 0;
  if (servers + vault + manual > 0) return String(servers + vault + manual);
  if (servers > 0) return String(servers);
  if (u.subscription_server_count > 0) return String(u.subscription_server_count);
  if (deployedTotal > 0) return String(deployedTotal + vault);
  return "—";
}

export function nodesSubLabel(u: UserDto): string {
  if (!clientAlive(u)) return adminT("неактивна");
  const servers = u.subscription_server_ids?.length ?? 0;
  const vault = u.config_vault_links_count ?? u.config_vault_links?.length ?? 0;
  if (servers > 0 && vault > 0) return adminT("{servers} + {vault} хран.", { servers, vault });
  if (servers > 0) {
    return u.subscription_server_count === 0
      ? adminT("все ({servers})", { servers })
      : adminT("{servers} узл.", { servers });
  }
  if (u.subscription_server_count > 0) return `≤ ${u.subscription_server_count}`;
  return vault > 0 ? adminT("+{vault} хран.", { vault }) : adminT("все");
}

export function trafficPercent(u: UserDto): number {
  if (!u.total_gb || u.total_gb <= 0) return 0;
  const lim = u.total_gb * BYTES_PER_GB;
  return Math.min(100, (usedBytes(u) / lim) * 100);
}

export function isBotAutoEmail(email: string): boolean {
  return /@tg\.vpn$/i.test((email ?? "").trim());
}

export function expiryPill(u: UserDto): { text: string; variant: "ok" | "bad" | "muted" } {
  if (!u.expiry_time) return { text: adminT("без срока"), variant: "muted" };
  const now = Date.now();
  if (u.expiry_time <= now) return { text: adminT("истёк"), variant: "bad" };
  const days = Math.floor((startOfLocalDay(u.expiry_time) - startOfLocalDay(now)) / DAY_MS);
  if (days <= 0) return { text: adminT("сегодня"), variant: "ok" };
  if (days === 1) return { text: adminT("1 день"), variant: "ok" };
  return { text: adminT("через {days} {unit}", { days, unit: ruDaysWord(days) }), variant: "ok" };
}

export function expirySortKeyNearest(u: UserDto): number {
  return u.expiry_time > 0 ? u.expiry_time : Number.POSITIVE_INFINITY;
}

export function expirySortKeyFurthest(u: UserDto): number {
  return u.expiry_time > 0 ? u.expiry_time : Number.MAX_SAFE_INTEGER;
}

/** Последнее известное время онлайна клиента (Unix ms, 0 — нет данных). */
export function userLastOnlineAt(u: Pick<UserDto, "last_online_at" | "last_seen_server" | "online_servers">): number {
  let maxTs = Number(u.last_online_at) || 0;
  const fromLastSeen = Number(u.last_seen_server?.last_seen) || 0;
  if (fromLastSeen > maxTs) maxTs = fromLastSeen;
  if (Array.isArray(u.online_servers)) {
    for (const s of u.online_servers) {
      const ts = Number(s?.last_seen) || 0;
      if (ts > maxTs) maxTs = ts;
    }
  }
  return maxTs > 0 ? maxTs : 0;
}

/** Сортировка: сначала кто сейчас онлайн, затем кто был онлайн недавно, в конце — без активности. */
export function compareUsersByOnlineRecency(
  a: Pick<UserDto, "id" | "online" | "online_devices" | "last_online_at" | "last_seen_server" | "online_servers">,
  b: Pick<UserDto, "id" | "online" | "online_devices" | "last_online_at" | "last_seen_server" | "online_servers">,
): number {
  const onlineDiff = (b.online ? 1 : 0) - (a.online ? 1 : 0);
  if (onlineDiff !== 0) return onlineDiff;
  if (a.online && b.online) {
    const devDiff = (Number(b.online_devices) || 0) - (Number(a.online_devices) || 0);
    if (devDiff !== 0) return devDiff;
  }
  const tsDiff = userLastOnlineAt(b) - userLastOnlineAt(a);
  if (tsDiff !== 0) return tsDiff;
  return a.id - b.id;
}

export function sortUsersList(
  users: UserDto[],
  opts: {
    onlineSort: SortTri;
    showOnlineStatus: boolean;
    expirySort: SortTri;
    trafficSort: SortTri;
    showUserTraffic: boolean;
  },
): UserDto[] {
  const arr = [...users];
  if (opts.showOnlineStatus && (opts.onlineSort === 1 || opts.onlineSort === 2)) {
    arr.sort(compareUsersByOnlineRecency);
  } else if (opts.expirySort === 1) {
    arr.sort((a, b) => expirySortKeyNearest(a) - expirySortKeyNearest(b) || a.id - b.id);
  } else if (opts.expirySort === 2) {
    arr.sort((a, b) => expirySortKeyFurthest(b) - expirySortKeyFurthest(a) || a.id - b.id);
  } else if (opts.showUserTraffic && opts.trafficSort === 1) {
    arr.sort((a, b) => usedBytes(a) - usedBytes(b) || a.id - b.id);
  } else if (opts.showUserTraffic && opts.trafficSort === 2) {
    arr.sort((a, b) => usedBytes(b) - usedBytes(a) || a.id - b.id);
  }
  return arr;
}

export function formatLastOnlineExact(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const locale = dateLocaleForLang(getAdminLanguage());
  return adminT("Последний раз онлайн: {dt}", {
    dt: new Date(ts).toLocaleString(locale, {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }),
  });
}

export function formatExpiryDetailText(u: UserDto): string {
  if (!u.expiry_time || u.expiry_time <= 0) return adminT("Подписка без ограничения по дате и времени.");
  const d = new Date(u.expiry_time);
  const locale = dateLocaleForLang(getAdminLanguage());
  return adminT("Действует до: {dt}", {
    dt: d.toLocaleString(locale, {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }),
  });
}

export function matchesUserSearch(u: UserDto, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return (
    String(u.id).includes(q) ||
    String(u.tg_id ?? "").toLowerCase().includes(q) ||
    String(u.name ?? "").toLowerCase().includes(q) ||
    String(u.raw_name ?? "").toLowerCase().includes(q)
  );
}

export function IconPencil(p: SVGProps<SVGSVGElement>) {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
    </svg>
  );
}

export function IconCopy(p: SVGProps<SVGSVGElement>) {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
      <rect x={9} y={9} width={13} height={13} rx={2} />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

export function IconTrash(p: SVGProps<SVGSVGElement>) {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
      <path d="M3 6h18" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
    </svg>
  );
}

export function IconSync(p: SVGProps<SVGSVGElement>) {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
      <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16M21 21v-5h-5" />
    </svg>
  );
}

export function IconBell(p: SVGProps<SVGSVGElement>) {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
      <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0" />
    </svg>
  );
}

export function IconResetTraffic(p: SVGProps<SVGSVGElement>) {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
      <path d="M3 12a9 9 0 1 0 3-6.7" />
      <path d="M3 4v5h5" />
      <path d="M9 12h6" />
    </svg>
  );
}

export function IconEye(p: SVGProps<SVGSVGElement>) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden {...p}>
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="12" cy="12" r="3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function IconPower(p: SVGProps<SVGSVGElement>) {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
      <path d="M12 2v10" />
      <path d="M18.36 6.64a9 9 0 1 1-12.72 0" />
    </svg>
  );
}

export function IconRenew(p: SVGProps<SVGSVGElement>) {
  return (
    <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
      <path d="M12 14v4M10 16h4" />
    </svg>
  );
}
