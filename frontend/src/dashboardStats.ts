import type { UserDto } from "./api";

const BYTES_PER_GB = 1073741824;
const DAY_MS = 86_400_000;
/** Календарные сутки до даты окончания (как в колонке «Дата окончания»). */
const EXPIRY_SOON_DAYS = 3;
const TRAFFIC_LOW_GB = 30;

export type DashboardStats = {
  totalClients: number;
  onlineCount: number;
  expiringSoonCount: number;
};

export function usedBytes(u: UserDto): number {
  return (Number(u.traffic_up) || 0) + (Number(u.traffic_down) || 0);
}

export function sumTrafficBytes(users: UserDto[]): { up: number; down: number; total: number } {
  let up = 0;
  let down = 0;
  for (const u of users) {
    up += Number(u.traffic_up) || 0;
    down += Number(u.traffic_down) || 0;
  }
  return { up, down, total: up + down };
}

export function formatTrafficAmount(bytes: number): string {
  const n = Math.max(0, Number(bytes) || 0);
  const units = [
    { size: 1024 ** 4, label: "ТБ" },
    { size: 1024 ** 3, label: "ГБ" },
    { size: 1024 ** 2, label: "МБ" },
    { size: 1024, label: "КБ" },
  ];
  for (const u of units) {
    if (n >= u.size) {
      const v = n / u.size;
      const digits = v >= 100 ? 0 : v >= 10 ? 1 : 2;
      const raw = v.toFixed(digits).replace(/\.?0+$/, "");
      return `${raw} ${u.label}`;
    }
  }
  return `${Math.round(n)} Б`;
}

function startOfLocalDay(ts: number): number {
  const d = new Date(ts);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Полных календарных суток до даты окончания (0 = сегодня). −1 если срока нет. */
export function calendarDaysUntilExpiry(expiryTime: number, now = Date.now()): number {
  if (!expiryTime || expiryTime <= 0) return -1;
  if (expiryTime <= now) return 0;
  return Math.floor((startOfLocalDay(expiryTime) - startOfLocalDay(now)) / DAY_MS);
}

export function isExpirySoon(u: UserDto, now: number): boolean {
  if (!u.expiry_time || u.expiry_time <= 0) return false;
  if (u.expiry_time <= now) return false;
  const days = calendarDaysUntilExpiry(u.expiry_time, now);
  return days >= 0 && days <= EXPIRY_SOON_DAYS;
}

export function isTrafficSoon(u: UserDto): boolean {
  const totalGb = Number(u.total_gb) || 0;
  if (totalGb <= 0) return false;
  const remainGb = totalGb - usedBytes(u) / BYTES_PER_GB;
  return remainGb <= TRAFFIC_LOW_GB;
}

export function remainingTrafficGb(u: UserDto): number | null {
  const totalGb = Number(u.total_gb) || 0;
  if (totalGb <= 0) return null;
  return Math.max(0, Number((totalGb - usedBytes(u) / BYTES_PER_GB).toFixed(2)));
}

export function computeDashboardStats(users: UserDto[]): DashboardStats {
  const now = Date.now();
  let onlineCount = 0;
  let expiringSoonCount = 0;
  for (const u of users) {
    if (u.online) onlineCount++;
    if (!u.enable) continue;
    if (isExpirySoon(u, now) || isTrafficSoon(u)) expiringSoonCount++;
  }
  return {
    totalClients: users.length,
    onlineCount,
    expiringSoonCount,
  };
}
