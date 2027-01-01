import type { WebAppAccentId } from "./webAppAccents";

export type PanelTheme = "system" | "light" | "dark";
export type PanelLanguage = "ru" | "en" | "de";
export type PanelAccent = "blue" | "green" | "purple" | "orange" | "red" | string;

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

export type PanelWhitelistOffer = {
  enabled: boolean;
  text: string;
};

export const DEFAULT_WHITELIST_OFFER_TEXT = "Подключи обход глушилок всего за {price} рублей!";
export const DEFAULT_WHITELIST_OFFER: PanelWhitelistOffer = {
  enabled: false,
  text: DEFAULT_WHITELIST_OFFER_TEXT,
};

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

export const DEFAULT_DECOY_SHOP: PanelDecoyShop = {
  title: "Каталог услуг",
  brand: "Каталог",
  tagline: "Информация об услугах",
  intro: ["Каталог обновляется."],
  items: [{ name: "Консультация", description: "Условия по запросу", price: "По запросу" }],
  note: "",
  footer: "",
};

export type TelegramButtonColors = Record<
  | "menuHome"
  | "menuSubscription"
  | "menuPay"
  | "menuBuyGb"
  | "menuBuyDevice"
  | "menuAdminClients"
  | "deleteSubscription"
  | "createNewSubscription"
  | "pickSubscription"
  | "comboOffer"
  | "applyPromo"
  | "buyWhitelist"
  | "sendAppeal"
  | "askAi"
  | "inviteFriend",
  "primary" | "success" | "danger"
>;

export type PanelSettings = {
  panel: {
    title: string;
    subtitle: string;
    avatarPath: string | null;
    brandName: string;
    telegramFooter: string;
    /** Ключевое слово «отзыва» на витрине → /login (только мобильная кнопка). */
    shopReviewKeyword: string;
    subscriptionBanner: PanelSubscriptionBanner;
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
    /** Разворачивать Mini App на весь экран в Telegram Desktop / web. */
    webAppDesktopFullscreen: boolean;
    /** Вариант адаптации WebApp для ПК и iPad (1..4). */
    webAppDesktopLayout?: 1 | 2 | 3 | 4;
    /** Новый дизайн Telegram Mini App (всегда включён). */
    webAppNewDesign?: boolean;
    /** Палитра акцентного цвета Telegram Mini App (только в новом дизайне). */
    webAppAccent: WebAppAccentId;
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
    login2faEnabled: boolean;
    /** Вход в мобильную админку из Telegram WebApp (5 тапов по аватарке, только Admin ID). */
    webAppAdminPanelEnabled: boolean;
    buttonColors: TelegramButtonColors;
    aiAssistantEnabled: boolean;
    geminiModel: string;
    geminiHttpsProxy: string;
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
    trafficFillDailyGb?: number;
    /** Секретный URL-сегмент → страница входа (латиница, цифры, символы; без /). */
    panelAccessPath: string;
    /** Режим изоляции: бот и WebApp отключены, доступ в админку только по panelAccessPath. */
    panelDisabled: boolean;
  };
  vpnDisplay: {
    serverOrder: number[];
    entryOrder: string[];
  };
  aiAgents?: {
    deepseekModel: string;
    deepseekBaseUrl: string;
    deepseekPrompt: string;
  };
  updatedAt: number;
};

export type PanelSectionMeta = {
  key: PanelSectionKey;
  path: string;
  label: string;
  description: string;
};

export type PanelSettingsResponse = {
  settings: PanelSettings;
  meta: { sections: PanelSectionMeta[] };
  telegram: {
    webAppUrl?: string;
    botTokenConfigured: boolean;
    botTokenMasked: string;
    geminiApiKeyConfigured: boolean;
    geminiApiKeyMasked: string;
    adminIds: number[];
  };
  deepseek?: {
    apiKeyConfigured: boolean;
    apiKeyMasked: string;
  };
  usersDayminusApiKeyConfigured: boolean;
  usersDayminusApiKeyMasked: string;
  happWhitelistCryptLineConfigured?: boolean;
  happWhitelistCryptLineMasked?: string;
  avatarUrl: string | null;
};
