import type { SettingsTabId } from "./components/panel-settings/types";
import { SETTINGS_NAV } from "./components/panel-settings/types";
import { PANEL_HINTS } from "./panelSettingsHints";

export type SettingsCollapsibleCard = "identity" | "decoy" | "subscription" | "sections" | "colors";

export type PanelSettingsSearchEntry = {
  id: string;
  tab: SettingsTabId;
  title: string;
  subtitle: string;
  keywords: string[];
  /** Collapsible card that must be expanded before the field is visible. */
  card?: SettingsCollapsibleCard;
};

export const SETTINGS_SEARCH_PARAM = "settings";

export function settingDomId(id: string): string {
  return `setting-${id}`;
}

export function settingsHomePath(id: string): string {
  return `/home?${SETTINGS_SEARCH_PARAM}=${encodeURIComponent(id)}`;
}

const TAB_LABEL: Record<SettingsTabId, string> = Object.fromEntries(
  SETTINGS_NAV.map((t) => [t.id, t.label]),
) as Record<SettingsTabId, string>;

function entry(
  id: string,
  tab: SettingsTabId,
  title: string,
  cardLabel: string,
  keywords: string[],
  card?: SettingsCollapsibleCard,
): PanelSettingsSearchEntry {
  return {
    id,
    tab,
    title,
    subtitle: `${TAB_LABEL[tab]} · ${cardLabel}`,
    keywords,
    card,
  };
}

/** Individual settings fields + tab-level entries for home search. */
export const PANEL_SETTINGS_SEARCH_CATALOG: PanelSettingsSearchEntry[] = [
  // —— Tab roots ——
  {
    id: "panel-settings",
    tab: "brand",
    title: "Настройки панели",
    subtitle: "Общие настройки",
    keywords: ["настройки", "settings", "конфиг", "параметры", "панель"],
  },
  {
    id: "tab-brand",
    tab: "brand",
    title: "Бренд",
    subtitle: "Настройки · вкладка",
    keywords: ["бренд", "название", "логотип", "витрина", "идентичность"],
  },
  {
    id: "tab-navVpn",
    tab: "navVpn",
    title: "Протоколы и VPN",
    subtitle: "Настройки · вкладка",
    keywords: ["протоколы", "vpn", "меню", "разделы", "навигация", "vless", "hy2", "порядок"],
  },
  {
    id: "tab-bot",
    tab: "bot",
    title: "Бот",
    subtitle: "Настройки · вкладка",
    keywords: ["бот", "telegram", "токен", "gemini", "2fa"],
  },
  {
    id: "tab-aiAgents",
    tab: "aiAgents",
    title: "ИИ-агенты",
    subtitle: "Настройки · вкладка",
    keywords: ["ии", "агенты", "deepseek", "ai", "нейросеть", "автоответы", "чат поддержки", "модерация"],
  },
  {
    id: "tab-appearance",
    tab: "appearance",
    title: "Внешний вид",
    subtitle: "Настройки · вкладка",
    keywords: ["внешний", "вид", "тема", "акцент", "timezone", "пояс"],
  },
  {
    id: "tab-system",
    tab: "system",
    title: "Система",
    subtitle: "Настройки · вкладка",
    keywords: ["система", "безопасность", "пароль", "бэкап", "https", "обновление"],
  },

  // —— Brand ——
  entry("panelTitle", "brand", "Название панели", "Идентичность", ["title", "заголовок", "шапка", PANEL_HINTS.panelTitle], "identity"),
  entry("panelSubtitle", "brand", "Подпись / описание", "Идентичность", ["subtitle", "описание", PANEL_HINTS.panelSubtitle], "identity"),
  entry("brandName", "brand", "Название бренда для сообщений", "Идентичность", ["бренд", "рассылки", PANEL_HINTS.brandName], "identity"),
  entry("avatar", "brand", "Логотип", "Логотип", ["аватар", "логотип", "картинка", PANEL_HINTS.avatar]),
  entry(
    "subscriptionBanner",
    "brand",
    "Текст подписки",
    "Подписка и обслуживание",
    ["баннер", "happ", "подписка", PANEL_HINTS.subscriptionBanner],
    "subscription",
  ),
  entry(
    "subscriptionBannerText",
    "brand",
    "Текст в Happ / подписке",
    "Подписка и обслуживание",
    ["happ", "баннер", PANEL_HINTS.subscriptionBannerText],
    "subscription",
  ),
  entry(
    "subscriptionBannerWhitelistText",
    "brand",
    "Текст для белых списков (Happ)",
    "Подписка и обслуживание",
    ["бс", "whitelist", PANEL_HINTS.subscriptionBannerWhitelistText],
    "subscription",
  ),
  entry(
    "subscriptionBannerTelegram",
    "brand",
    "Ссылка Telegram (баннер)",
    "Подписка и обслуживание",
    ["поддержка", "telegram", PANEL_HINTS.subscriptionBannerTelegram],
    "subscription",
  ),
  entry(
    "subscriptionBannerLinkText",
    "brand",
    "Текст ссылки (баннер)",
    "Подписка и обслуживание",
    ["ссылка", PANEL_HINTS.subscriptionBannerLinkText],
    "subscription",
  ),
  entry(
    "whitelistOffer",
    "brand",
    "Предложение белых списков",
    "Подписка и обслуживание",
    ["бс", "whitelist", "фейк", "рф", PANEL_HINTS.whitelistOffer],
    "subscription",
  ),
  entry(
    "whitelistOfferText",
    "brand",
    "Текст предложения БС",
    "Подписка и обслуживание",
    ["бс", "price", PANEL_HINTS.whitelistOfferText],
    "subscription",
  ),

  // —— Nav / VPN ——
  entry("vpnDisplayIntro", "navVpn", "Отображение VPN", "Отображение VPN", [
    "vless",
    "hy2",
    "порядок",
    "серверы",
    PANEL_HINTS.vpnDisplayIntro,
  ]),
  entry("advancedProtocolSettings", "navVpn", "Расширенная настройка протоколов", "Протоколы", [
    "протоколы",
    "vless",
    "hy2",
    "hysteria",
    "3x-ui",
    "расширенные",
    "настройка",
    "obfs",
    "salamander",
    PANEL_HINTS.advancedProtocolSettings,
  ]),

  // —— Bot ——
  entry("botToken", "bot", "Telegram Bot Token", "Доступ", ["токен", "botfather", "бот", PANEL_HINTS.botToken]),
  entry("adminIds", "bot", "Telegram Admin ID", "Доступ", ["admin", "админ", "id", PANEL_HINTS.adminIds]),
  entry("geminiSshHost", "bot", "SSH-узел для Gemini", "Доступ", ["gemini", "ssh", "хоп", "hop", "host", PANEL_HINTS.geminiSshHost]),
  entry("login2faEnabled", "bot", "Двухфакторная аутентификация", "Уведомления", [
    "2fa",
    "двухфактор",
    "код",
    "логин",
    PANEL_HINTS.login2faEnabled,
  ]),
  entry("supportAppealsEnabled", "bot", "Прием обращений в поддержку", "Уведомления", [
    "обращения",
    "поддержка",
    "тикеты",
    "support",
    "appeals",
    "прием обращений",
    "ai",
    "автоответ",
    "первая линия",
    "deepseek",
  ]),
  entry("telegramButtonColors", "bot", "Цвета кнопок", "Цвета кнопок", [
    "цвета",
    "кнопки",
    "primary",
    "success",
    "danger",
    PANEL_HINTS.telegramButtonColors,
  ], "colors"),

  // —— Appearance ——
  entry("theme", "appearance", "Тема", "Тема и акцент", ["тема", "тёмная", "светлая", "dark", "light", PANEL_HINTS.theme]),
  entry("accent", "appearance", "Акцентный цвет", "Тема и акцент", ["акцент", "цвет", "color", PANEL_HINTS.accent]),
  entry("timezone", "appearance", "Часовой пояс", "Тема и акцент", ["timezone", "екб", "мск", "ереван", "пояс", PANEL_HINTS.timezone]),
  entry("showHints", "appearance", "Показывать подсказки", "Интерфейс", ["подсказки", "hints", PANEL_HINTS.showHints]),
  entry("webAppPreviewEnabled", "appearance", "Отображение Превью WebApp", "Интерфейс", [
    "превью",
    "webapp",
    "миниапп",
    PANEL_HINTS.webAppPreviewEnabled,
  ]),
  entry("webAppDesktopFullscreen", "appearance", "WebApp на весь экран (ПК)", "Интерфейс", [
    "fullscreen",
    "пк",
    "desktop",
    "весь экран",
    "webapp",
    "миниапп",
    PANEL_HINTS.webAppDesktopFullscreen,
  ]),
  entry("webAppDesktopLayout", "appearance", "Адаптация WebApp для ПК и iPad", "Интерфейс", [
    "раскладка",
    "адаптация",
    "ipad",
    "айпад",
    "пк",
    "desktop",
    "планшет",
    "колонки",
    "bento",
    "split",
    "sidebar",
    PANEL_HINTS.webAppDesktopLayout,
  ]),
  entry("showOnlineStatus", "appearance", "Отображать онлайн", "Интерфейс", [
    "онлайн",
    "online",
    "статус",
    "пользователи",
    PANEL_HINTS.showOnlineStatus,
  ]),
  entry("webAppAccent", "appearance", "Цвет WebApp", "Тема и акцент", [
    "webapp",
    "миниапп",
    "цвет",
    "палитра",
    "акцент",
    "клиент",
    PANEL_HINTS.webAppAccent,
  ]),
  entry("webAppNewYearTheme", "appearance", "Новогодняя тема WebApp", "Тема и акцент", [
    "новый год",
    "новогодняя",
    "зима",
    "снег",
    "снежинки",
    "гирлянда",
    "new year",
    "winter",
    "webapp",
    "миниапп",
    PANEL_HINTS.webAppNewYearTheme,
  ]),
  entry("showUserTraffic", "appearance", "Отображать трафик", "Интерфейс", [
    "трафик",
    "traffic",
    "колонки",
    PANEL_HINTS.showUserTraffic,
  ]),

  // —— AI Agents ——
  entry("deepseekApiKey", "aiAgents", "DeepSeek API-ключ", "ИИ-ассистент", [
    "deepseek",
    "api",
    "ключ",
    "token",
    "токен",
    "key",
  ]),
  entry("deepseekPrompt", "aiAgents", "Промпт / инструкции ИИ", "ИИ-ассистент", [
    "промпт",
    "prompt",
    "инструкции",
    "системный",
    "поведение",
    "deepseek",
  ]),
  entry("aiAssistantEnabled", "aiAgents", "AI-помощник в боте", "ИИ-ассистент", [
    "ai",
    "спросить",
    "помощник",
    "бот",
    "telegram",
    PANEL_HINTS.aiAssistantEnabled,
  ]),

  // —— System ——
  entry("language", "system", "Язык панели", "Язык интерфейса", [
    "язык",
    "language",
    "sprache",
    "english",
    "deutsch",
    "немецкий",
    "английский",
    "русский",
    "i18n",
    "локаль",
  ]),
  entry("maskSecrets", "system", "Маскировать секреты в UI", "Безопасность", ["маскировать", "секреты", "uuid", PANEL_HINTS.maskSecrets]),
  entry("confirmDangerous", "system", "Подтверждение опасных действий", "Безопасность", [
    "подтверждение",
    "удаление",
    PANEL_HINTS.confirmDangerous,
  ]),
  entry("rknCheckEnabled", "system", "Внешняя проверка IP панели (РКН)", "Безопасность", [
    "ркн", "rkn", "enterno.io", "индикатор", PANEL_HINTS.rknCheckEnabled,
  ]),
  entry("manualTrafficAdjust", "system", "Регулировка потраченных ГБ", "Безопасность", [
    "гб",
    "трафик",
    "шкала",
    PANEL_HINTS.manualTrafficAdjust,
  ]),
  entry("trafficFill", "system", "Заполнение трафика", "Безопасность", [
    "заполнение",
    "трафик",
    "эмуляция",
    "гб",
    PANEL_HINTS.trafficFill,
  ]),
  entry("autoLogout", "system", "Автовыход из панели", "Безопасность", ["автовыход", "logout", "таймаут", PANEL_HINTS.autoLogout]),
  entry("webAppAdminPanelEnabled", "system", "Вход в панель из WebApp", "Панель в Telegram WebApp", [
    "webapp",
    "миниапп",
    "админка",
    PANEL_HINTS.webAppAdminPanelEnabled,
  ]),
  entry("changePassword", "system", "Смена пароля", "Смена пароля", ["пароль", "password", "логин"]),
  entry("export", "system", "Экспорт настроек", "Резервные копии", ["экспорт", "backup", "json", PANEL_HINTS.export]),
  entry("import", "system", "Импорт настроек", "Резервные копии", ["импорт", "restore", PANEL_HINTS.import]),
  entry("reset", "system", "Сброс настроек", "Резервные копии", ["сброс", "reset", "заводские", PANEL_HINTS.reset]),
];

const BY_ID = new Map(PANEL_SETTINGS_SEARCH_CATALOG.map((e) => [e.id, e]));

export function findSettingById(id: string | null | undefined): PanelSettingsSearchEntry | undefined {
  if (!id) return undefined;
  return BY_ID.get(id);
}
