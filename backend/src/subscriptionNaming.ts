import { publicBrandName } from "./publicBrand.js";
import { getUserMeta, listTriggerUserMetaEntries } from "./triggerMailingsStore.js";
import { readDailyGiftStore } from "./dailyGiftStore.js";
import { listPaymentSessionLogs } from "./paymentSessionLogStore.js";
import type { UserRow } from "./db.js";

/**
 * Очищает название тарифа до лаконичного вида:
 * - "Трафик 100 ГБ/мес, 30 дней" → "100 ГБ"
 * - "Трафик 250 ГБ/мес, 30 дней" → "250 ГБ"
 * - "Трафик безлимит, 30 дней" → "Безлимит"
 * - "Базовый", "Стандарт", "Премиум", "Тестовый" → оставляет как есть
 */
export function cleanTariffTitle(rawTitle: string): string {
  const t = String(rawTitle ?? "").trim();
  if (!t) return "Базовый";

  // Специфичные дефолтные шаблоны магазина
  const lower = t.toLowerCase();
  if (lower.includes("безлимит")) return "Безлимит";
  const gbMatch = /(\d+)\s*ГБ/i.exec(t);
  if (lower.startsWith("трафик ") && gbMatch) {
    return `${gbMatch[1]} ГБ`;
  }

  // Если в названии есть запятая (например: "Базовый, 30 дней"), отсекаем параметры срока
  const beforeComma = t.split(",")[0]?.trim() || t;
  // Убираем суффиксы "/мес", "/день"
  const cleaned = beforeComma.replace(/\/\s*(мес|месяц|дн|день)/i, "").trim();
  return cleaned || t;
}

/**
 * Возвращает имя бренда панели, по умолчанию "VPN".
 */
export function resolveSubscriptionBrand(): string {
  return publicBrandName("VPN");
}

/**
 * Генерирует стандартное название подписки: "Бренд - Тариф".
 * Если у пользователя уже есть подписка с таким именем, добавляет номер: " (2)", " (3)".
 */
export function generateSubscriptionName(opts: {
  tariff: string;
  brand?: string;
  existingNames?: string[];
}): string {
  const brand = (opts.brand || resolveSubscriptionBrand()).trim();
  const tariff = cleanTariffTitle(opts.tariff);
  const base = `${brand} - ${tariff}`;

  const existing = new Set((opts.existingNames ?? []).map((n) => n.trim().toLowerCase()));
  if (!existing.has(base.toLowerCase())) {
    return base;
  }

  let index = 2;
  while (existing.has(`${base} (${index})`.toLowerCase())) {
    index++;
  }
  return `${base} (${index})`;
}

/** Пакетная таблица Telegram @username по tg_chat_id (одно чтение каждого стора вместо N в списке). */
export function buildTelegramUsernameLookup(): Map<number, string> {
  const map = new Map<number, string>();
  try {
    const logs = listPaymentSessionLogs({ limit: 1000 });
    for (const l of logs) {
      if (!l.tg_user_id || !l.tg_username) continue;
      const clean = String(l.tg_username).trim().replace(/^@/, "");
      if (clean && !map.has(l.tg_user_id)) map.set(l.tg_user_id, clean);
    }
  } catch {
    /* ignore */
  }
  try {
    const store = readDailyGiftStore();
    for (const c of store.claims) {
      if (!c.tg_user_id || !c.tg_username) continue;
      const clean = String(c.tg_username).trim().replace(/^@/, "");
      if (clean) map.set(c.tg_user_id, clean);
    }
  } catch {
    /* ignore */
  }
  try {
    for (const { tg_chat_id, meta } of listTriggerUserMetaEntries()) {
      if (!meta.tg_username) continue;
      const clean = String(meta.tg_username).trim().replace(/^@/, "");
      if (clean) map.set(tg_chat_id, clean);
    }
  } catch {
    /* ignore */
  }
  return map;
}

export function getTelegramUsernameFromLookup(
  user: Pick<UserRow, "tg_id">,
  lookup: Map<number, string>,
): string | null {
  const tgIdStr = String(user.tg_id ?? "").trim();
  if (!tgIdStr) return null;
  const numId = Number(tgIdStr);
  if (!Number.isFinite(numId) || numId <= 0) return null;
  return lookup.get(numId) ?? null;
}

/**
 * Ищет Telegram username пользователя (@ник без символа @).
 */
export function getTelegramUsernameForUser(user: Pick<UserRow, "tg_id">): string | null {
  const tgIdStr = String(user.tg_id ?? "").trim();
  if (!tgIdStr) return null;
  const numId = Number(tgIdStr);
  if (!Number.isFinite(numId) || numId <= 0) return null;

  try {
    const meta = getUserMeta(numId);
    if (meta.tg_username && String(meta.tg_username).trim()) {
      return String(meta.tg_username).trim().replace(/^@/, "");
    }
  } catch {
    /* ignore */
  }

  try {
    const store = readDailyGiftStore();
    const claim = store.claims.find((c) => c.tg_user_id === numId && c.tg_username && String(c.tg_username).trim());
    if (claim?.tg_username) {
      return String(claim.tg_username).trim().replace(/^@/, "");
    }
  } catch {
    /* ignore */
  }

  try {
    const logs = listPaymentSessionLogs({ limit: 1000 });
    const found = logs.find((l) => l.tg_user_id === numId && l.tg_username && String(l.tg_username).trim());
    if (found?.tg_username) {
      return String(found.tg_username).trim().replace(/^@/, "");
    }
  } catch {
    /* ignore */
  }

  return null;
}

/**
 * Заголовок для приложений (Happ, Streisand, v2rayNG и др.):
 * "Бренд - Тариф @username" (если ник есть) либо "Бренд - Тариф".
 * Не содержит даты "до числа".
 */
export function formatAppProfileTitle(user: UserRow): string {
  const baseName = (user.name || user.email || resolveSubscriptionBrand()).trim();
  const nick = getTelegramUsernameForUser(user);
  if (nick) {
    return `${baseName} @${nick}`;
  }
  return baseName;
}
