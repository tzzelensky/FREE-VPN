import type { KeyboardEvent } from "react";
import type {
  TriggerAudience,
  TriggerMessageStepDto,
  TriggerStepStatsDto,
} from "../../api";

/* =========================================================================
 * 1. Metadata and configuration
 * ========================================================================= */

export type CampaignCategory = "funnel" | "retention" | "transactional" | "marketing";

export type CampaignLogicInfo = {
  icon: string;
  category: CampaignCategory;
  categoryLabel: string;
  triggerEvent: {
    title: string;
    description: string;
    tag: string;
  };
  audienceFilter: {
    title: string;
    description: string;
    tag: string;
  };
  cancellationRule: {
    title: string;
    description: string;
    tag: string;
  };
  cooldownRule: {
    title: string;
    description: string;
    tag: string;
  };
  allowedVariables: Array<{ tag: string; label: string }>;
};

export const CAMPAIGN_LOGIC_META: Record<string, CampaignLogicInfo> = {
  welcome_series: {
    icon: "👋",
    category: "funnel",
    categoryLabel: "Воронка",
    triggerEvent: {
      title: "Первый запуск бота (/start)",
      description: "Новый гость впервые запустил бота или перешёл по ссылке приглашения.",
      tag: "⚡ Client /start",
    },
    audienceFilter: {
      title: "Без активной подписки",
      description: "Пользователи, у которых никогда не было активной подписки и оплат.",
      tag: "🔍 New guests",
    },
    cancellationRule: {
      title: "Оплата подписки",
      description: "Оформление и оплата любого тарифа мгновенно отменяет оставшиеся шаги приветствия.",
      tag: "🛑 Payment cancels",
    },
    cooldownRule: {
      title: "1 раз на пользователя",
      description: "Приветственная серия запускается строго один раз в жизни аккаунта.",
      tag: "⏱️ Once per user",
    },
    allowedVariables: [
      { tag: "{{username}}", label: "Имя пользователя" },
      { tag: "{{panel_url}}", label: "Ссылка на кабинет" },
    ],
  },
  abandoned_purchase: {
    icon: "🛒",
    category: "funnel",
    categoryLabel: "Воронка",
    triggerEvent: {
      title: "Нажатие «Оплатить» без оплаты",
      description: "Пользователь открыл тарифы и начал оформление заказа, но не завершил транзакцию.",
      tag: "⚡ Checkout pending",
    },
    audienceFilter: {
      title: "Нет активной подписки",
      description: "Заказ находится в статусе ожидания оплаты; у клиента нет активного доступа.",
      tag: "🔍 Pending order",
    },
    cancellationRule: {
      title: "Успешная оплата тарифа",
      description: "Факт поступления средств мгновенно снимает задачу из очереди рассылки.",
      tag: "🛑 Paid = Cancel",
    },
    cooldownRule: {
      title: "Интервал 6 часов",
      description: "Защитный интервал: не чаще одного цикла напоминаний раз в 6 часов.",
      tag: "⏱️ Cooldown: 6h",
    },
    allowedVariables: [
      { tag: "{{username}}", label: "Имя пользователя" },
      { tag: "{{tariff_name}}", label: "Название тарифа" },
      { tag: "{{panel_url}}", label: "Ссылка на кабинет" },
    ],
  },
  subscription_expiry: {
    icon: "⏳",
    category: "retention",
    categoryLabel: "Удержание",
    triggerEvent: {
      title: "Приближение даты окончания",
      description: "Автоматический ежедневный крон сверяет дату окончания подписки каждого пользователя.",
      tag: "⚡ Daily cron check",
    },
    audienceFilter: {
      title: "Подписка истекает через N дней",
      description: "Пользователи с активной подпиской, до истечения которой осталось 7, 3, 1 день или 0 дней.",
      tag: "🔍 Expiring in N days",
    },
    cancellationRule: {
      title: "Продление подписки",
      description: "При продлении тарифа все оставшиеся предупреждения автоматически аннулируются.",
      tag: "🛑 Renewal cancels",
    },
    cooldownRule: {
      title: "1 отправка на шаг",
      description: "Каждый шаг (7 дней, 3 дня, 1 день, день окончания) отправляется строго 1 раз.",
      tag: "⏱️ Once per step",
    },
    allowedVariables: [
      { tag: "{{username}}", label: "Имя пользователя" },
      { tag: "{{expiry_date}}", label: "Дата окончания" },
      { tag: "{{tariff_name}}", label: "Тариф" },
      { tag: "{{panel_url}}", label: "Ссылка на кабинет" },
    ],
  },
  user_return: {
    icon: "🔄",
    category: "retention",
    categoryLabel: "Удержание",
    triggerEvent: {
      title: "Истечение подписки (+3, +7, +30 дн.)",
      description: "Фиксация наступления срока после отключения VPN без повторной оплаты.",
      tag: "⚡ Post-expiry cron",
    },
    audienceFilter: {
      title: "Истёкшая подписка",
      description: "Пользователи, у которых закончился оплаченный период и нет активных ключей.",
      tag: "🔍 Expired users",
    },
    cancellationRule: {
      title: "Возврат и оплата",
      description: "Оплата нового тарифа или продление немедленно отменяет последующие попытки возврата.",
      tag: "🛑 Resubscribed",
    },
    cooldownRule: {
      title: "3 этапа возврата",
      description: "Шаги отправляются через 3 дня, 7 дней и 30 дней после отключения.",
      tag: "⏱️ 3 / 7 / 30 days",
    },
    allowedVariables: [
      { tag: "{{username}}", label: "Имя пользователя" },
      { tag: "{{panel_url}}", label: "Ссылка на кабинет" },
    ],
  },
  inactivity: {
    icon: "💤",
    category: "retention",
    categoryLabel: "Удержание",
    triggerEvent: {
      title: "Долгое отсутствие в боте",
      description: "С момента последнего взаимодействия с ботом прошло 14, 30 или 60 дней.",
      tag: "⚡ Inactivity cron",
    },
    audienceFilter: {
      title: "Неактивные пользователи",
      description: "Пользователи без действий в боте и WebApp за выбранный период.",
      tag: "🔍 Inactive period",
    },
    cancellationRule: {
      title: "Любая активность",
      description: "Любой клик в боте (/start, меню, кнопка) сбрасывает счётчик неактивности.",
      tag: "🛑 Activity resets",
    },
    cooldownRule: {
      title: "Интервалы 14 / 30 / 60 дней",
      description: "Отправка каждого шага происходит ровно 1 раз при достижении порога дней.",
      tag: "⏱️ 14 / 30 / 60 days",
    },
    allowedVariables: [
      { tag: "{{username}}", label: "Имя пользователя" },
      { tag: "{{panel_url}}", label: "Ссылка на кабинет" },
    ],
  },
};

export const DEFAULT_LOGIC_INFO: CampaignLogicInfo = {
  icon: "⚡",
  category: "transactional",
  categoryLabel: "Триггер",
  triggerEvent: {
    title: "Событие триггера",
    description: "Событие регистрируется бэкендом и ставится в очередь рассылки.",
    tag: "⚡ Event Trigger",
  },
  audienceFilter: {
    title: "Фильтр аудитории",
    description: "Проверка условий подписки и активности пользователя.",
    tag: "🔍 Audience Filter",
  },
  cancellationRule: {
    title: "Условие отмены",
    description: "Автоматическое снятие задачи при наступлении целевого действия.",
    tag: "🛑 Auto-cancel",
  },
  cooldownRule: {
    title: "Защитный интервал",
    description: "Ограничение частоты повторной отправки.",
    tag: "⏱️ Cooldown",
  },
  allowedVariables: [
    { tag: "{{username}}", label: "Имя пользователя" },
    { tag: "{{expiry_date}}", label: "Дата окончания" },
    { tag: "{{panel_url}}", label: "Ссылка на кабинет" },
  ],
};

export const CALLBACK_PRESETS: Array<{ id: string; label: string }> = [
  { id: "pay", label: "💳 Оплата / тарифы" },
  { id: "sub", label: "🔑 Моя подписка" },
  { id: "home", label: "🏠 Главное меню" },
  { id: "buygb", label: "⚡ Докупить ГБ" },
  { id: "wlmenu", label: "🛡️ Белые списки" },
  { id: "ref", label: "👥 Реферальная программа" },
  { id: "appeal_start", label: "💬 Поддержка" },
];

export const AUDIENCE_OPTIONS: Array<{ id: TriggerAudience; label: string }> = [
  { id: "all", label: "Все пользователи" },
  { id: "active", label: "Активные подписчики" },
  { id: "expired", label: "Истёкшая подписка" },
  { id: "new", label: "Новички (без оплат)" },
  { id: "paid", label: "Оплатившие" },
  { id: "unpaid", label: "Не оплатившие" },
];

export const DELAY_PRESETS_MINUTES = [
  { label: "15 мин", value: 15 },
  { label: "30 мин", value: 30 },
  { label: "1 час", value: 60 },
  { label: "6 часов", value: 360 },
  { label: "12 часов", value: 720 },
  { label: "24 часа", value: 1440 },
  { label: "48 часов", value: 2880 },
];

export const EXPIRY_BEFORE_PRESETS = [
  { label: "За 7 дней", value: 7 },
  { label: "За 3 дня", value: 3 },
  { label: "За 1 день", value: 1 },
  { label: "В день окончания (0 дн)", value: 0 },
];

export const EXPIRY_AFTER_PRESETS = [
  { label: "+1 день", value: 1 },
  { label: "+3 дня", value: 3 },
  { label: "+7 дней", value: 7 },
  { label: "+14 дней", value: 14 },
  { label: "+30 дней", value: 30 },
];

export const INACTIVITY_PRESETS = [
  { label: "14 дней", value: 14 },
  { label: "30 дней", value: 30 },
  { label: "60 дней", value: 60 },
];

/* =========================================================================
 * 2. Helpers
 * ========================================================================= */

export function scheduleLabel(step: TriggerMessageStepDto): string {
  switch (step.schedule_kind) {
    case "immediate":
      return "Мгновенно по событию";
    case "delay_minutes":
      if (step.schedule_value >= 1440) return `+${Math.round(step.schedule_value / 1440)} дн. (${step.schedule_value} мин)`;
      return step.schedule_value >= 60 ? `+${Math.round(step.schedule_value / 60)} ч (${step.schedule_value} мин)` : `+${step.schedule_value} мин`;
    case "days_before_expiry":
      return step.schedule_value === 0 ? "В день окончания (0 дн)" : `За ${step.schedule_value} дн. до окончания`;
    case "days_after_expiry":
      return `+${step.schedule_value} дн. после окончания`;
    case "days_inactive":
      return `${step.schedule_value} дн. без активности`;
    default:
      return "";
  }
}

export function calcConversion(stats: TriggerStepStatsDto): string {
  if (stats.delivered <= 0) return "—";
  return `${((stats.payments / stats.delivered) * 100).toFixed(1)}%`;
}

export function calcCtr(stats: TriggerStepStatsDto): string {
  if (stats.delivered <= 0) return "—";
  return `${((stats.clicks / stats.delivered) * 100).toFixed(1)}%`;
}

export function avgPaymentDelay(stats: TriggerStepStatsDto): string {
  if (stats.payment_delay_count <= 0) return "—";
  const h = stats.payment_delay_ms_sum / stats.payment_delay_count / 3600000;
  return h < 1 ? `${Math.round(h * 60)} мин` : `${h.toFixed(1)} ч`;
}

export function wrapTextareaSelection(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  wrap: [string, string],
): { next: string; selStart: number; selEnd: number } {
  const [open, close] = wrap;
  if (selectionStart !== selectionEnd) {
    const before = value.slice(0, selectionStart);
    const selected = value.slice(selectionStart, selectionEnd);
    const after = value.slice(selectionEnd);
    if (selected.startsWith(open) && selected.endsWith(close) && selected.length >= open.length + close.length) {
      const inner = selected.slice(open.length, selected.length - close.length);
      const next = before + inner + after;
      return { next, selStart: selectionStart, selEnd: selectionEnd - open.length - close.length };
    }
    const next = before + open + selected + close + after;
    return { next, selStart: selectionStart + open.length, selEnd: selectionEnd + open.length };
  }
  const next = value.slice(0, selectionStart) + open + close + value.slice(selectionEnd);
  const pos = selectionStart + open.length;
  return { next, selStart: pos, selEnd: pos };
}

export function insertVariableAtCursor(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  variableText: string,
): { next: string; pos: number } {
  const before = value.slice(0, selectionStart);
  const after = value.slice(selectionEnd);
  const next = before + variableText + after;
  const pos = selectionStart + variableText.length;
  return { next, pos };
}

export function isBoldShortcut(e: KeyboardEvent): boolean {
  return (e.ctrlKey || e.metaKey) && !e.altKey && (e.code === "KeyB" || e.key === "b" || e.key === "B");
}

export function ymdInTimezone(ts: number, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(ts),
  );
}

export function defaultHistoryDateRange(timeZone: string): { from: string; to: string } {
  const to = ymdInTimezone(Date.now(), timeZone);
  const [y, m, d] = to.split("-").map((x) => Number(x));
  const prev = Date.UTC(y, m - 1, d) - 86_400_000;
  const from = ymdInTimezone(prev, timeZone);
  return { from, to };
}

export function formatHistoryWhen(sentAt: string): string {
  const when = new Date(sentAt);
  return Number.isFinite(when.getTime())
    ? when.toLocaleString("ru-RU", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : sentAt;
}

/* =========================================================================
 * 3. Textarea with toolbar & variable chips
 * ========================================================================= */

