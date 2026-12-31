import type { VlessCheckStatusDto } from "../api";

type VaultProtocol = "VLESS" | "TROJAN" | "HY2" | "CONFIG";
export type VaultSortKey = "new" | "old" | "status" | "last_check";

export const VAULT_STATUS_LABEL: Record<VlessCheckStatusDto, string> = {
  available: "Доступен",
  unavailable: "Недоступен",
  unstable: "Нестабильно",
  never: "Не проверялся",
  checking: "Проверяется",
};

export function formatVaultDt(iso: string | null): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("ru-RU", {
      dateStyle: "short",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

export function parseVaultErr(e: unknown): string {
  if (e instanceof Error) {
    try {
      const j = JSON.parse(e.message) as { error?: string };
      if (j.error) return j.error;
    } catch {
      /* ignore */
    }
    return e.message;
  }
  return String(e);
}

/**
 * Определение протокола из URI (VLESS, Trojan, Hysteria2 или generic Config).
 */
export function detectProtocol(uri: string | null | undefined): VaultProtocol {
  if (!uri) return "CONFIG";
  const s = uri.trim().toLowerCase();
  if (s.startsWith("vless://")) return "VLESS";
  if (s.startsWith("trojan://")) return "TROJAN";
  if (s.startsWith("hysteria2://") || s.startsWith("hysteria://") || s.startsWith("hy2://")) {
    return "HY2";
  }
  return "CONFIG";
}

/**
 * Русская плюрализация: pluralRu(5, "ключ", "ключа", "ключей") -> "ключей"
 */
export function pluralRu(n: number, one: string, two: string, five: string): string {
  const abs = Math.abs(n) % 100;
  const num = abs % 10;
  if (abs > 10 && abs < 20) return five;
  if (num > 1 && num < 5) return two;
  if (num === 1) return one;
  return five;
}

/**
 * Форматирование даты проверки/создания для карточек
 */
export function formatCardDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleString("ru-RU", {
      dateStyle: "short",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

/**
 * Тон бейджа задержки (мс)
 */
export function formatLatencyTone(ms: number | null | undefined): "ok" | "warn" | "bad" | null {
  if (ms == null || isNaN(ms)) return null;
  if (ms < 150) return "ok";
  if (ms < 350) return "warn";
  return "bad";
}

/**
 * Форматирование байт в человекочитаемый размер (Б, КБ, МБ, ГБ, ТБ)
 */
export function formatVaultBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return "0 Б";
  const units = ["Б", "КБ", "МБ", "ГБ", "ТБ"];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  const formatted = val >= 10 || idx === 0 ? Math.round(val).toString() : val.toFixed(1).replace(/\.0$/, "");
  return `${formatted} ${units[idx]}`;
}

/**
 * Форматирование байт строго в ГБ (для подписок VPN)
 */
export function formatVaultGb(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return "0 ГБ";
  const gb = bytes / 1073741824;
  if (gb < 0.05) return "< 0.1 ГБ";
  const formatted = gb >= 10 ? Math.round(gb).toString() : gb.toFixed(1).replace(/\.0$/, "");
  return `${formatted} ГБ`;
}

export type VaultTrafficBadgeInfo = {
  label: string;
  tooltip: string;
  usedBytes: number;
  totalBytes: number | null;
  remainingBytes: number | null;
  isUnlimited: boolean;
};

function formatUsedSubscriptionBytes(bytes: number): string {
  if (bytes <= 0) return "0 Б";
  if (bytes < 1073741824) return formatVaultBytes(bytes);
  return formatVaultGb(bytes);
}

/**
 * Разбор и форматирование информации о трафике подписки (subscription-userinfo)
 */
export function formatVaultSubscriptionTraffic(group: {
  sub_total_bytes?: number | null;
  sub_upload_bytes?: number | null;
  sub_download_bytes?: number | null;
}): VaultTrafficBadgeInfo | null {
  const total = group.sub_total_bytes;
  const up = group.sub_upload_bytes ?? 0;
  const down = group.sub_download_bytes ?? 0;
  const used = Math.max(0, up + down);

  if (total == null && used === 0) return null;

  const isUnlimited = total != null && (total <= 0 || total >= 9_000_000_000_000_000);

  if (isUnlimited) {
    return {
      label: "Безлимит",
      tooltip: `Безлимитный трафик${used > 0 ? ` (использовано ${formatVaultBytes(used)})` : ""}`,
      usedBytes: used,
      totalBytes: null,
      remainingBytes: null,
      isUnlimited: true,
    };
  }

  if (total != null && total > 0) {
    const remaining = Math.max(0, total - used);
    const label = used > 0 ? `${formatUsedSubscriptionBytes(used)} / ${formatVaultGb(total)}` : formatVaultGb(total);
    const tooltip = `Трафик подписки: ${used > 0 ? `использовано ${formatVaultBytes(used)} из ` : ""}${formatVaultGb(total)}${
      used > 0 ? ` (осталось ${formatVaultGb(remaining)})` : ""
    }`;
    return {
      label,
      tooltip,
      usedBytes: used,
      totalBytes: total,
      remainingBytes: remaining,
      isUnlimited: false,
    };
  }

  if (used > 0) {
    return {
      label: `Исп. ${formatVaultBytes(used)}`,
      tooltip: `Использовано трафика: ${formatVaultBytes(used)}`,
      usedBytes: used,
      totalBytes: null,
      remainingBytes: null,
      isUnlimited: false,
    };
  }

  return null;
}

export type VaultDaysBadgeInfo = {
  label: string;
  tooltip: string;
  status: "normal" | "urgent" | "expired";
  daysLeft: number;
  hoursLeft: number;
  expireMs: number;
};

/**
 * Разбор и форматирование оставшихся дней действия подписки (expire / expiry_notify_date / название триала)
 */
export function formatVaultSubscriptionDays(group: {
  sub_expire_at?: number | null;
  expiry_notify_date?: string | null;
  name?: string;
  created_at?: string;
}): VaultDaysBadgeInfo | null {
  let expireMs: number | null = null;

  if (group.sub_expire_at && Number.isFinite(group.sub_expire_at) && group.sub_expire_at > 0) {
    expireMs = group.sub_expire_at;
  } else if (group.expiry_notify_date && typeof group.expiry_notify_date === "string") {
    const parsed = Date.parse(
      group.expiry_notify_date.includes("T")
        ? group.expiry_notify_date
        : `${group.expiry_notify_date}T23:59:59.000Z`,
    );
    if (Number.isFinite(parsed) && parsed > 0) expireMs = parsed;
  } else if (group.name && typeof group.name === "string") {
    const m = /\((\d+)\s*(?:день|дня|дней|дн)/i.exec(group.name);
    if (m) {
      const days = parseInt(m[1]!, 10);
      const baseTime = group.created_at ? Date.parse(group.created_at) : Date.now();
      if (Number.isFinite(baseTime)) {
        expireMs = baseTime + days * 24 * 3600 * 1000;
      }
    }
  }

  if (expireMs == null) return null;

  const now = Date.now();
  const diffMs = expireMs - now;

  if (diffMs <= 0) {
    return {
      label: "Истекла",
      tooltip: `Срок действия подписки истёк ${formatCardDate(new Date(expireMs).toISOString())}`,
      status: "expired",
      daysLeft: 0,
      hoursLeft: 0,
      expireMs,
    };
  }

  const hoursLeft = Math.floor(diffMs / (3600 * 1000));
  const daysLeft = Math.ceil(diffMs / (24 * 3600 * 1000));
  const status: "normal" | "urgent" = daysLeft <= 2 ? "urgent" : "normal";

  const label =
    hoursLeft < 24
      ? hoursLeft <= 1
        ? "< 1 ч."
        : `${hoursLeft} ч.`
      : `${daysLeft} ${pluralRu(daysLeft, "день", "дня", "дней")}`;

  const dateStr = new Date(expireMs).toLocaleDateString("ru-RU", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const tooltip = `Срок действия: до ${dateStr} (${pluralRu(daysLeft, "остался", "осталось", "осталось")} ${daysLeft} ${pluralRu(daysLeft, "день", "дня", "дней")})`;

  return {
    label,
    tooltip,
    status,
    daysLeft,
    hoursLeft,
    expireMs,
  };
}
