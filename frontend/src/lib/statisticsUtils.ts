import type { StatsPeriod } from "../api";

export function formatRub(amount: number): string {
  const n = Math.round(Number(amount) || 0);
  return `${n.toLocaleString("ru-RU")} ₽`;
}

export function formatInt(value: number): string {
  return Math.round(Number(value) || 0).toLocaleString("ru-RU");
}

export function formatPercent(value: number): string {
  const n = Number(value) || 0;
  return `${n.toLocaleString("ru-RU", { maximumFractionDigits: 1 })}%`;
}

export function statsPeriodLabel(period: StatsPeriod): string {
  if (period === "today") return "Сегодня";
  if (period === "7d") return "За 7 дней";
  if (period === "30d") return "За 30 дней";
  return "За всё время";
}

export function formatVisitorDisplayName(v: {
  first_name?: string;
  last_name?: string;
  username?: string;
  tg_id: number;
}): string {
  const full = `${v.first_name ?? ""} ${v.last_name ?? ""}`.trim();
  if (full) return full;
  if (v.username) return `@${v.username.replace(/^@+/, "")}`;
  return `ID ${v.tg_id}`;
}

export function formatDateTimeRu(iso: string | null | undefined): string {
  if (!iso) return "—";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "—";
  return new Date(ms).toLocaleString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function computeBarHeightPct(value: number, maxValue: number): number {
  if (maxValue <= 0 || value <= 0) return 0;
  return Math.max(4, Math.min(100, Math.round((value / maxValue) * 100)));
}

export function channelBadgeLabel(channel: "bot" | "webapp" | "both"): string {
  if (channel === "both") return "Бот + WebApp";
  if (channel === "webapp") return "WebApp";
  return "Бот";
}

export function subStatusBadgeMeta(status: "active" | "expired" | "disabled" | "test" | "none"): {
  label: string;
  tone: "online" | "warn" | "danger" | "offline" | "accent";
} {
  if (status === "active") return { label: "Активна", tone: "online" };
  if (status === "expired") return { label: "Истекла", tone: "warn" };
  if (status === "disabled") return { label: "Отключена", tone: "danger" };
  if (status === "test") return { label: "Тестовая", tone: "accent" };
  return { label: "Нет подписки", tone: "offline" };
}
