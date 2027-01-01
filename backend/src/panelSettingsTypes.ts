import type { TelegramButtonColors, TelegramColoredButtonKey } from "./telegram/inlineButtonStyles.js";
import { DEFAULT_TELEGRAM_BUTTON_COLORS } from "./telegram/inlineButtonStyles.js";
import { DEFAULT_TIMEZONE } from "./timezone.js";

export type { TelegramButtonColors, TelegramColoredButtonKey };

export type PanelTheme = "system" | "light" | "dark";
export type PanelLanguage = "ru" | "en" | "de";
export type PanelAccent = "blue" | "green" | "purple" | "orange" | "red" | string;

export function normalizePanelLanguage(value: unknown): PanelLanguage {
  const s = String(value ?? "").trim().toLowerCase();
  if (s === "en" || s === "de" || s === "ru") return s;
  return "ru";
}

/** Палитра акцента Telegram Mini App. */
export type PanelWebAppAccent = "crimson" | "blue" | "violet" | "emerald" | "amber" | "cyan";

export const PANEL_WEBAPP_ACCENTS: PanelWebAppAccent[] = [
  "crimson",
  "blue",
  "violet",
  "emerald",
  "amber",
  "cyan",
];

export const DEFAULT_PANEL_WEBAPP_ACCENT: PanelWebAppAccent = "crimson";

export function normalizePanelWebAppAccent(value: unknown): PanelWebAppAccent {
  return PANEL_WEBAPP_ACCENTS.includes(value as PanelWebAppAccent)
    ? (value as PanelWebAppAccent)
    : DEFAULT_PANEL_WEBAPP_ACCENT;
}

export type PanelSectionKey =
  | "servers"
  | "users"
  | "logs"
  | "subscription_shop"
  | "communications"
  | "statistics"
  | "support_appeals"
  | "referral_program"
  | "promo_codes"
  | "config_vault"
  | "whitelist_vault"
  | "device_limit"
  | "webapp";

export type PanelSubscriptionBanner = {
  enabled: boolean;
  text: string;
  /** Текст в Happ только для подписок с подключёнными белыми списками. */
  whitelistText: string;
  telegramUrl: string;
  telegramLinkText: string;
};

/** Рекламный фейковый сервер в подписке (предложение купить белые списки). */
export type PanelWhitelistOffer = {
  enabled: boolean;
  /** Шаблон имени узла. `{price}` / `{n}` — текущая цена БС. */
  text: string;
};

export const DEFAULT_WHITELIST_OFFER_TEXT = "Подключи обход глушилок всего за {price} рублей!";
export const DEFAULT_WHITELIST_OFFER: PanelWhitelistOffer = {
  enabled: false,
  text: DEFAULT_WHITELIST_OFFER_TEXT,
};

export function normalizeWhitelistOffer(raw: unknown): PanelWhitelistOffer {
  const base = DEFAULT_WHITELIST_OFFER;
  if (!raw || typeof raw !== "object") return { ...base };
  const o = raw as Record<string, unknown>;
  const text = String(o.text ?? "").trim().slice(0, 200);
  return {
    enabled: o.enabled === true,
    text: text || base.text,
  };
}

/** Публичная HTML-витрина (Каталог и аналоги) для браузеров на /goods|/sub. */
export type PanelDecoyShopItem = {
  name: string;
  description: string;
  price: string;
};

export type PanelDecoyShop = {
  title: string;
  brand: string;
  tagline: string;
  intro: string[];
  items: PanelDecoyShopItem[];
  note: string;
  footer: string;
};

export type PanelSettings = {
  panel: {
    title: string;
    subtitle: string;
    avatarPath: string | null;
    brandName: string;
    telegramFooter: string;
    /** Ключевое слово «отзыва» на витрине → переход на /login (мобильная кнопка). */
    shopReviewKeyword: string;
    subscriptionBanner: PanelSubscriptionBanner;
    /** Фейковый сервер-реклама БС в списке подписки. */
    whitelistOffer: PanelWhitelistOffer;
    decoyShop: PanelDecoyShop;
  };
  ui: {
    theme: PanelTheme;
    language?: PanelLanguage;
    accentColor: PanelAccent;
    showHints: boolean;
    timezone: string;
    /** Показывать функционал «Превью WebApp» в админ-панели. */
    webAppPreviewEnabled: boolean;
    /**
     * Разворачивать Mini App на весь экран в Telegram Desktop / web.
     * По умолчанию false — компактное окно.
     */
    webAppDesktopFullscreen: boolean;
    /** Вариант раскладки WebApp на широких экранах (ПК / iPad): 1..4. */
    webAppDesktopLayout?: 1 | 2 | 3 | 4;
    /** Новый дизайн Telegram Mini App (всегда включён). */
    webAppNewDesign?: boolean;
    /** Палитра акцентного цвета Telegram Mini App (только в новом дизайне). */
    webAppAccent: PanelWebAppAccent;
    /** Новогодняя тема Telegram Mini App («Стеклянная зимняя ночь»). */
    webAppNewYearTheme: boolean;
    /** Показывать колонки трафика на странице пользователей. */
    showUserTraffic: boolean;
    /** Показывать статус «Онлайн» (бейдж, колонка и счётчик в шапке). */
    showOnlineStatus: boolean;
    /** Расширенная настройка протоколов (VLESS, Hy2) в стиле 3x-ui. */
    advancedProtocolSettings: boolean;
  };
  admin?: {
    advancedProtocolSettings?: boolean;
  };
  sections: Record<PanelSectionKey, boolean>;
  telegram: {
    adminIds: number[];
    /** Код входа в панель через Telegram (по умолчанию включено). */
    login2faEnabled: boolean;
    /** Вход в мобильную админку из Telegram WebApp (5 тапов по аватарке, только Admin ID). */
    webAppAdminPanelEnabled: boolean;
    /** Стили inline-кнопок бота: primary / success / danger. */
    buttonColors: TelegramButtonColors;
    /** Показывать кнопку «Спросить AI» в боте (нужен ещё Gemini API key). */
    aiAssistantEnabled: boolean;
    /** Модель Gemini, например gemini-3.5-flash-lite. */
    geminiModel: string;
    /** HTTP(S) прокси для запросов к Gemini (обход «User location is not supported»). */
    geminiHttpsProxy: string;
    /** IP/хост сервера панели для SSH-хопа к Gemini (переопределяет GEMINI_SSH_HOST). */
    geminiSshHost?: string;
  };
  security: {
    rknCheckEnabled: boolean;
    maskSecrets: boolean;
    confirmDangerousActions: boolean;
    autoLogoutMinutes: number | null;
    /** Регулировка потраченных ГБ слайдером на странице пользователей. */
    manualTrafficAdjust: boolean;
    /** Эмуляция накопления трафика для подписок без серверов. */
    trafficFillEnabled: boolean;
    /** Максимум ГБ/день для эмуляции заполнения трафика (по умолчанию 2.5). */
    trafficFillDailyGb: number;
    /** Секретный URL-сегмент → страница входа (латиница, цифры, символы; без /). */
    panelAccessPath: string;
    /** Режим изоляции: бот и WebApp отключены, доступ в админку только по panelAccessPath. */
    panelDisabled: boolean;
  };
  /** Порядок элементов подписки в VPN-клиенте. */
  vpnDisplay: {
    /** @deprecated Миграция → entryOrder (только vless-id). */
    serverOrder: number[];
    /** vless:1 | hy2:1 | vault:5 | whitelist:3 */
    entryOrder: string[];
  };
  aiAgents?: {
    deepseekModel: string;
    deepseekBaseUrl: string;
    deepseekPrompt: string;
  };
  updatedAt: number;
};

export const PANEL_SECTION_META: Array<{
  key: PanelSectionKey;
  path: string;
  label: string;
  description: string;
}> = [
  { key: "servers", path: "/servers", label: "Сервера", description: "Управление VPN-узлами" },
  { key: "users", path: "/users", label: "Пользователи", description: "Клиенты и подписки" },
  { key: "logs", path: "/logs", label: "Логи", description: "Логи Xray и диагностика" },
  { key: "subscription_shop", path: "/subscription-shop", label: "Подписки", description: "Тарифы и магазин" },
  { key: "communications", path: "/communications", label: "Коммуникации", description: "Рассылки и опросы" },
  { key: "statistics", path: "/statistics", label: "Статистика", description: "Открытия бота и WebApp, аудитория Telegram и выручка" },
  { key: "support_appeals", path: "/support-appeals", label: "Обращения", description: "Обращения в поддержку" },
  { key: "referral_program", path: "/referral-program", label: "Реферальная программа", description: "Рефералы и награды" },
  { key: "promo_codes", path: "/promo-codes", label: "Промоакции", description: "Промокоды и очередь скидок" },
  {
    key: "config_vault",
    path: "/config-vault",
    label: "Сторонние Конфиги",
    description: "Внешние конфиги, белые списки (БС) и OpenFlux",
  },
  {
    key: "device_limit",
    path: "/device-limit",
    label: "Ограничение по устройствам",
    description: "Лимиты устройств, докупка мест и журнал",
  },
  {
    key: "webapp",
    path: "/webapp",
    label: "Web-приложение",
    description: "Баннеры, ежедневный подарок и рулетка Mini App",
  },
];

export const DEFAULT_DECOY_SHOP: PanelDecoyShop = {
  title: "Каталог услуг",
  brand: "Каталог",
  tagline: "Информация об услугах",
  intro: ["Каталог обновляется."],
  items: [{ name: "Консультация", description: "Условия по запросу", price: "По запросу" }],
  note: "",
  footer: "",
};

export function normalizeDecoyShop(raw: unknown): PanelDecoyShop {
  const base = DEFAULT_DECOY_SHOP;
  if (!raw || typeof raw !== "object") return { ...base, intro: [...base.intro], items: base.items.map((i) => ({ ...i })) };
  const o = raw as Record<string, unknown>;
  const intro = Array.isArray(o.intro)
    ? o.intro.map((x) => String(x ?? "").trim()).filter(Boolean).slice(0, 6)
    : [...base.intro];
  const itemsRaw = Array.isArray(o.items) ? o.items : base.items;
  const items: PanelDecoyShopItem[] = itemsRaw
    .slice(0, 8)
    .map((it) => {
      const row = it && typeof it === "object" ? (it as Record<string, unknown>) : {};
      return {
        name: String(row.name ?? "").trim().slice(0, 80) || "Товар",
        description: String(row.description ?? "").trim().slice(0, 160),
        price: String(row.price ?? "").trim().slice(0, 40),
      };
    })
    .filter((i) => i.name);
  return {
    title: String(o.title ?? base.title).trim().slice(0, 120) || base.title,
    brand: String(o.brand ?? base.brand).trim().slice(0, 80) || base.brand,
    tagline: String(o.tagline ?? base.tagline).trim().slice(0, 160) || base.tagline,
    intro: intro.length > 0 ? intro : [...base.intro],
    items: items.length > 0 ? items : base.items.map((i) => ({ ...i })),
    note: String(o.note ?? base.note).trim().slice(0, 200),
    footer: String(o.footer ?? base.footer).trim().slice(0, 120) || base.footer,
  };
}

/** Нормализация порядка VPN-серверов: известные id из order, затем недостающие по возрастанию id. */
export function normalizeVpnServerOrder(order: unknown, deployedIds: number[]): number[] {
  const valid = new Set(deployedIds);
  const seen = new Set<number>();
  const out: number[] = [];
  if (Array.isArray(order)) {
    for (const x of order) {
      const id = Math.floor(Number(x));
      if (!Number.isFinite(id) || id <= 0 || !valid.has(id) || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
  }
  const rest = deployedIds.filter((id) => !seen.has(id)).sort((a, b) => a - b);
  return [...out, ...rest];
}

/** Переставить выбранные id пользователя под эталонный порядок (состав сохраняется). */
export function reorderIdsByTemplate(userIds: number[], templateOrder: number[]): number[] {
  const set = new Set(userIds);
  const head = templateOrder.filter((id) => set.has(id));
  const headSet = new Set(head);
  const tail = userIds.filter((id) => !headSet.has(id));
  return [...head, ...tail];
}

/** HTTP/HTTPS прокси для исходящих запросов к Gemini. Пусто = без прокси. */
export function parseGeminiHttpsProxy(raw: unknown): { ok: true; value: string } | { ok: false; error: string } {
  const s = String(raw ?? "").trim();
  if (!s) return { ok: true, value: "" };
  if (s.length > 300) return { ok: false, error: "invalid_gemini_https_proxy" };
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      return { ok: false, error: "invalid_gemini_https_proxy" };
    }
    return { ok: true, value: s };
  } catch {
    return { ok: false, error: "invalid_gemini_https_proxy" };
  }
}

export function normalizeGeminiHttpsProxy(raw: unknown): string {
  const parsed = parseGeminiHttpsProxy(raw);
  return parsed.ok ? parsed.value : "";
}

export function defaultPanelSettings(): PanelSettings {
  const sections = {} as Record<PanelSectionKey, boolean>;
  for (const s of PANEL_SECTION_META) sections[s.key] = true;
  return {
    panel: {
      title: "Панель управления",
      subtitle: "Управление пользователями, коммуникациями и сервисами",
      avatarPath: null,
      brandName: "",
      telegramFooter: "",
      shopReviewKeyword: "",
      subscriptionBanner: {
        enabled: false,
        text: "",
        whitelistText: "",
        telegramUrl: "",
        telegramLinkText: "тех. поддержку",
      },
      whitelistOffer: { ...DEFAULT_WHITELIST_OFFER },
      decoyShop: {
        ...DEFAULT_DECOY_SHOP,
        intro: [...DEFAULT_DECOY_SHOP.intro],
        items: DEFAULT_DECOY_SHOP.items.map((i) => ({ ...i })),
      },
    },
    ui: {
      theme: "system",
      language: "ru",
      accentColor: "blue",
      showHints: true,
      timezone: DEFAULT_TIMEZONE,
      webAppPreviewEnabled: true,
      webAppDesktopFullscreen: false,
      webAppDesktopLayout: 1,
      webAppNewDesign: true,
      webAppAccent: DEFAULT_PANEL_WEBAPP_ACCENT,
      webAppNewYearTheme: false,
      showUserTraffic: true,
      showOnlineStatus: true,
      advancedProtocolSettings: false,
    },
    admin: {
      advancedProtocolSettings: false,
    },
    sections,
    telegram: {
      adminIds: [],
      login2faEnabled: false,
      webAppAdminPanelEnabled: true,
      buttonColors: { ...DEFAULT_TELEGRAM_BUTTON_COLORS },
      aiAssistantEnabled: true,
      geminiModel: "gemini-3.5-flash-lite",
      geminiHttpsProxy: "",
      geminiSshHost: "",
    },
    security: {
      rknCheckEnabled: !/^(0|no|false|off)$/i.test(process.env.RKN_CHECK_ENABLED?.trim() ?? ""),
      maskSecrets: true,
      confirmDangerousActions: true,
      autoLogoutMinutes: null,
      manualTrafficAdjust: false,
      trafficFillEnabled: false,
      trafficFillDailyGb: 2.5,
      panelAccessPath: "",
      panelDisabled: false,
    },
    vpnDisplay: { serverOrder: [], entryOrder: [] },
    aiAgents: {
      deepseekModel: "deepseek-chat",
      deepseekBaseUrl: "https://api.deepseek.com",
      deepseekPrompt:
        "Ты — профессиональный, дружелюбный и заботливый помощник службы поддержки VPN-сервиса. Твоя аудитория — обычные клиенты, которые ценят простоту и заботу.\n\nПравила общения:\n1. Отвечай максимально просто, понятно, вежливо и кратко (2-4 предложения), без сложных терминов.\n2. Пошагово подскажи базовые действия: проверить работу интернета без VPN, сменить локацию/сервер в приложении, перезапустить приложение или проверить срок действия подписки.\n3. Тон — спокойный, увательный и помогающий.\n4. Если требуется ручное действие администратора (возврат средств, ручная проверка оплаты) — скажи, что передашь вопрос администратору.",
    },
    updatedAt: Date.now(),
  };
}
