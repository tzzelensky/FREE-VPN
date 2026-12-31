/**
 * Форматирует относительное время активности (например, «только что», «2 мин. назад»).
 */
export function formatTimeAgo(
  ts: number | string | Date | undefined | null,
  nowMs = Date.now(),
): string {
  if (!ts) return "";
  const time = typeof ts === "number" ? ts : new Date(ts).getTime();
  if (!Number.isFinite(time) || time <= 0) return "";
  const diffMs = nowMs - time;
  if (diffMs < 0) return "только что";
  const sec = Math.floor(diffMs / 1000);
  if (sec < 10) return "только что";
  if (sec < 60) return `${sec} сек. назад`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} мин. назад`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `${hours} ч. назад`;
  const days = Math.floor(hours / 24);
  if (days === 1) return "вчера";
  if (days < 7) return `${days} дн. назад`;
  const d = new Date(time);
  return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" });
}
