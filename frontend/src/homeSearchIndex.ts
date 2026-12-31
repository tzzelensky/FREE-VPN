import type { ServerDto, UserDto } from "./api";
import { ADMIN_HOME_PATH } from "./adminHomePath";
import { PANEL_NAV_SECTIONS } from "./panelNavUtils";
import { PANEL_SETTINGS_SEARCH_CATALOG, settingsHomePath } from "./panelSettingsSearchCatalog";
import type { PanelSectionKey } from "./panelSettingsTypes";
import { adminT } from "./i18n/adminI18n";

export { ADMIN_HOME_PATH };

export type HomeCatalogKind = "section" | "tab";
export type HomeSearchKind = HomeCatalogKind | "user" | "server" | "setting";

export type HomeCatalogEntry = {
  kind: HomeCatalogKind;
  sectionKey: PanelSectionKey;
  path: string;
  title: string;
  subtitle: string;
  keywords: string[];
};

export type HomeSearchHit = {
  kind: HomeSearchKind;
  path: string;
  title: string;
  subtitle: string;
  sectionKey?: PanelSectionKey;
  settingId?: string;
};

const SECTION_KEYWORDS: Record<PanelSectionKey, string[]> = {
  servers: ["vps", "узлы", "xray", "ssh", "ноды", "node", "роутеры", "wireguard", "openvpn", "cudy"],
  users: ["клиенты", "подписки", "клиент", "user", "telegram"],
  logs: ["xray", "error", "access", "ai", "журнал", "диагностика", "алерты", "доступность", "мониторинг", "система", "elk", "kibana", "audit", "действия", "запросы", "deepseek", "объяснение"],
  subscription_shop: ["тарифы", "магазин", "оплата", "shop", "цены", "подарок", "подарки", "pdf", "скрин", "скриншот", "чек", "чеки", "автопроверка", "сбер", "т-банк"],
  communications: ["рассылки", "опросы", "телеграм", "broadcast", "mailing"],
  statistics: ["статистика", "аналитика", "выручка", "открытия", "посещения", "бот", "webapp", "миниапп", "конверсия", "метрики", "tg", "телеграм", "средний чек"],
  support_appeals: ["поддержка", "тикеты", "жалобы", "tickets", "обращения", "помощник"],
  referral_program: ["рефералы", "друзья", "награды", "invite"],
  promo_codes: ["промокоды", "скидки", "купон", "promo"],
  config_vault: ["vless", "trojan", "hysteria", "hy2", "ключи", "конфиг", "vault", "сторонние", "бс", "whitelist", "глушилки", "happ", "белые", "openflux", "быстрые", "фильтр", "пинг", "latency", "задержка", "подписки", "ai", "gemini", "гемини", "автопоиск", "боты", "триалы", "тест", "пробный", "bot hunter", "hunter", "мультиаккаунт", "аккаунты", "mtproto", "аварийный", "автозапуск", "отказ", "failover", "каскад", "cascade", "kk-demo-vpn", "ру-мост", "мост", "балансировка"],
  device_limit: ["слоты", "лимит", "гаджеты", "device", "места"],
  webapp: [
    "баннеры",
    "реклама",
    "webapp",
    "миниапп",
    "промпт midjourney",
    "карусель",
    "banner",
    "подарок",
    "награда",
    "ежедневно",
    "gift",
    "рулетка",
    "игра",
    "призы",
    "дроппер",
  ],
};

const TABS: Array<Omit<HomeCatalogEntry, "kind"> & { kind?: "tab" }> = [
  {
    sectionKey: "servers",
    path: "/servers/routers",
    title: "Роутеры",
    subtitle: "Сервера",
    keywords: [
      "роутеры",
      "роутер",
      "router",
      "wireguard",
      "wg",
      "wg0",
      "openvpn",
      "ovpn",
      "cudy",
      "wr3000e",
      "keenetic",
      "mikrotik",
      "asus",
      "dpi",
      "handshake",
      "mtu",
    ],
  },
  {
    sectionKey: "servers",
    path: "/home#server-load",
    title: "Нагрузка на сервер",
    subtitle: "Главная",
    keywords: ["нагрузка", "cpu", "ram", "память", "heap", "rps", "latency", "задержка", "event loop", "elu", "диск", "трафик", "ошибки", "метрики", "мониторинг"],
  },
  { sectionKey: "support_appeals", path: "/support-appeals", title: "Обращения", subtitle: "Поддержка", keywords: ["тикеты", "сообщения", "обращения", "заявления", "ai", "первая линия", "автоответ", "deepseek"] },
  { sectionKey: "users", path: "/users/active", title: "Активные", subtitle: "Пользователи", keywords: ["клиенты", "подписки"] },
  { sectionKey: "users", path: "/users/inactive", title: "Неактивные", subtitle: "Пользователи", keywords: ["истёкшие", "отключённые"] },
  { sectionKey: "users", path: "/users/preview", title: "Превью WebApp", subtitle: "Пользователи", keywords: ["миниапп", "telegram", "webapp"] },
  { sectionKey: "logs", path: "/logs/error", title: "Error log", subtitle: "Логи", keywords: ["ошибки", "xray"] },
  { sectionKey: "logs", path: "/logs/access", title: "Access log", subtitle: "Логи", keywords: ["доступ", "xray"] },
  {
    sectionKey: "logs",
    path: "/logs/system",
    title: "Логи системы",
    subtitle: "Логи",
    keywords: ["система", "elk", "kibana", "аудит", "действия", "запросы", "deepseek", "ии", "объяснение", "kql"],
  },
  { sectionKey: "subscription_shop", path: "/subscription-shop/settings", title: "Тарифы", subtitle: "Подписки", keywords: ["планы", "цены", "докупка", "гб", "подарок", "подарки", "бонус дарителю"] },
  {
    sectionKey: "subscription_shop",
    path: "/subscription-shop/settings#shop-pdf-auto-check",
    title: "Автопроверка чеков (PDF и скриншоты)",
    subtitle: "Подписки",
    keywords: ["pdf", "скрин", "скриншот", "фото", "чек", "чека", "чеки", "автопроверка", "квитанция", "сбер", "т-банк", "тинькофф", "транзакция", "автоподтверждение"],
  },
  {
    sectionKey: "subscription_shop",
    path: "/subscription-shop/settings",
    title: "Подарок подписки",
    subtitle: "Подписки",
    keywords: ["подарок другу", "gift", "бонус дней", "дарителю"],
  },
  {
    sectionKey: "subscription_shop",
    path: "/subscription-shop/test",
    title: "Тестовая",
    subtitle: "Подписки",
    keywords: [
      "тестовая",
      "тест",
      "сбросить тестовые подписки",
      "eligibility",
      "опрос",
      "оценка",
      "feedback",
      "follow-up",
      "ивент тестовой",
      "отчёт",
    ],
  },
  {
    sectionKey: "subscription_shop",
    path: "/subscription-shop/test#shop-test-feedback-event",
    title: "Опрос после тестовой",
    subtitle: "Подписки",
    keywords: ["опрос", "оценка", "тест", "feedback", "follow-up", "ивент тестовой", "отчёт"],
  },
  { sectionKey: "subscription_shop", path: "/subscription-shop/payment-sessions", title: "Сессии оплаты", subtitle: "Подписки", keywords: ["платежи", "оплата"] },
  { sectionKey: "communications", path: "/communications/mailings", title: "Новая рассылка", subtitle: "Коммуникации", keywords: ["рассылки", "сообщения", "telegram", "ии"] },
  { sectionKey: "communications", path: "/communications/segments", title: "Сегменты рассылок", subtitle: "Коммуникации", keywords: ["сегмент", "аудитория", "фильтры"] },
  { sectionKey: "communications", path: "/communications/triggermailing", title: "Авто и триггеры", subtitle: "Коммуникации", keywords: ["авто", "триггеры", "воронки", "срок", "трафик", "события"] },
  { sectionKey: "communications", path: "/communications/surveys", title: "Опросы", subtitle: "Коммуникации", keywords: ["опрос", "голоса"] },
  { sectionKey: "communications", path: "/communications/history", title: "История и очередь рассылок", subtitle: "Коммуникации", keywords: ["журнал", "очередь", "запланированные", "история"] },
  { sectionKey: "statistics", path: "/statistics/overview", title: "Обзор статистики", subtitle: "Статистика", keywords: ["открытия", "бот", "webapp", "подписки", "график"] },
  { sectionKey: "statistics", path: "/statistics/revenue", title: "Выручка и оплаты", subtitle: "Статистика", keywords: ["выручка", "доход", "средний чек", "конверсия", "тарифы"] },
  { sectionKey: "statistics", path: "/statistics/visitors", title: "Посетители Telegram", subtitle: "Статистика", keywords: ["tg", "username", "открытия", "бот", "webapp"] },
  { sectionKey: "referral_program", path: "/referral-program/settings", title: "Настройки рефералов", subtitle: "Реферальная программа", keywords: [] },
  { sectionKey: "referral_program", path: "/referral-program/report", title: "Отчёт по рефералам", subtitle: "Реферальная программа", keywords: [] },
  { sectionKey: "promo_codes", path: "/promo-codes/promos", title: "Промокоды", subtitle: "Промоакции", keywords: ["купон", "код"] },
  { sectionKey: "promo_codes", path: "/promo-codes/discounts", title: "Скидки", subtitle: "Промоакции", keywords: ["очередь", "рулетка"] },
  { sectionKey: "config_vault", path: "/config-vault/keys", title: "Аварийный автопоиск триалов", subtitle: "Сторонние Конфиги", keywords: ["автопоиск", "триалы", "аварийный", "автозапуск", "отказ", "недоступны", "подписки", "failover", "bot hunter"] },
  { sectionKey: "config_vault", path: "/config-vault/keys", title: "Умный Авто-Каскад (KK-каскад)", subtitle: "Сторонние Конфиги", keywords: ["каскад", "cascade", "kk", "kk-vpn", "kk-demo-vpn", "ру-мост", "мост", "leastping", "id конфига", "триалы", "failover", "резервный", "автопереключение"] },
  { sectionKey: "config_vault", path: "/config-vault/keys", title: "Авто самый быстрый конфиг (AUTO-SPEED)", subtitle: "Сторонние Конфиги", keywords: ["auto-speed", "быстрый конфиг", "пинг", "ру сервер", "молния", "второй в списке", "авто"] },
  { sectionKey: "config_vault", path: "/config-vault/keys", title: "Конфиги и БС (Только для БС)", subtitle: "Сторонние Конфиги", keywords: ["whitelist", "бс", "конфиги"] },
  { sectionKey: "config_vault", path: "/config-vault/openflux", title: "OpenFlux туннели", subtitle: "Сторонние Конфиги", keywords: ["openflux", "туннели", "cups", "deepseek", "аварийный", "тспу", "яндекс", "mailru"] },
  { sectionKey: "config_vault", path: "/config-vault/purchase", title: "Продажа белых списков", subtitle: "Сторонние Конфиги", keywords: ["цена", "бс", "доступ"] },
  { sectionKey: "config_vault", path: "/config-vault/instruction", title: "Инструкция БС", subtitle: "Сторонние Конфиги", keywords: [] },
  { sectionKey: "config_vault", path: "/config-vault/history", title: "История покупок БС", subtitle: "Сторонние Конфиги", keywords: [] },
  { sectionKey: "webapp", path: "/webapp/banners", title: "Баннеры", subtitle: "Web-приложение", keywords: ["реклама", "карусель", "midjourney"] },
  { sectionKey: "webapp", path: "/webapp/daily-gift", title: "Ежедневный подарок", subtitle: "Web-приложение", keywords: ["подарок", "gift", "награда"] },
  { sectionKey: "webapp", path: "/webapp/roulette/roulette", title: "Рулетка", subtitle: "Web-приложение", keywords: ["колесо", "призы"] },
  { sectionKey: "webapp", path: "/webapp/roulette/tickets", title: "Билеты", subtitle: "Web-приложение", keywords: ["тикеты"] },
  { sectionKey: "webapp", path: "/webapp/roulette/reports", title: "Отчёты рулетки", subtitle: "Web-приложение", keywords: [] },
  { sectionKey: "device_limit", path: "/device-limit/settings", title: "Настройки устройств", subtitle: "Ограничение по устройствам", keywords: [] },
  { sectionKey: "device_limit", path: "/device-limit/subscriptions", title: "Подписки устройств", subtitle: "Ограничение по устройствам", keywords: [] },
  { sectionKey: "device_limit", path: "/device-limit/purchases", title: "Покупки мест", subtitle: "Ограничение по устройствам", keywords: ["слоты"] },
  { sectionKey: "device_limit", path: "/device-limit/events", title: "Журнал устройств", subtitle: "Ограничение по устройствам", keywords: [] },
  { sectionKey: "device_limit", path: "/device-limit/diagnose", title: "Диагностика устройств", subtitle: "Ограничение по устройствам", keywords: [] },
];

export const HOME_SEARCH_CATALOG: HomeCatalogEntry[] = [
  ...PANEL_NAV_SECTIONS.map((s) => ({
    kind: "section" as const,
    sectionKey: s.key,
    path: s.path,
    title: s.label,
    subtitle: s.description,
    keywords: SECTION_KEYWORDS[s.key],
  })),
  ...TABS.map((t) => ({
    kind: "tab" as const,
    sectionKey: t.sectionKey,
    path: t.path,
    title: t.title,
    subtitle: t.subtitle,
    keywords: t.keywords,
  })),
];

export function normalizeSearchText(value: string): string {
  return value.toLowerCase().replace(/ё/g, "е").trim();
}

function tokensOf(query: string): string[] {
  return normalizeSearchText(query)
    .split(/\s+/)
    .filter(Boolean);
}

function haystackOf(parts: Array<string | number | null | undefined>): string {
  return normalizeSearchText(parts.filter((p) => p != null && String(p).trim() !== "").join(" "));
}

function matchesTokens(haystack: string, tokens: string[]): boolean {
  return tokens.every((t) => haystack.includes(t));
}

export function userHomePath(user: UserDto): string {
  const tab = user.enable ? "active" : "inactive";
  return `/users/${tab}?user=${user.id}`;
}

export function searchHomeIndex(opts: {
  query: string;
  visibleKeys: Set<PanelSectionKey>;
  users: UserDto[];
  servers: ServerDto[];
}): HomeSearchHit[] {
  const tokens = tokensOf(opts.query);
  if (tokens.length === 0) return [];

  const catalogHits: HomeSearchHit[] = [];
  for (const entry of HOME_SEARCH_CATALOG) {
    if (!opts.visibleKeys.has(entry.sectionKey)) continue;
    const trTitle = adminT(entry.title);
    const trSubtitle = adminT(entry.subtitle);
    const hay = haystackOf([entry.title, trTitle, entry.subtitle, trSubtitle, ...entry.keywords, entry.sectionKey, entry.path]);
    if (!matchesTokens(hay, tokens)) continue;
    catalogHits.push({
      kind: entry.kind,
      path: entry.path,
      title: trTitle,
      subtitle: trSubtitle,
      sectionKey: entry.sectionKey,
    });
  }

  const settingHits: HomeSearchHit[] = [];
  for (const s of PANEL_SETTINGS_SEARCH_CATALOG) {
    const trTitle = adminT(s.title);
    const trSubtitle = adminT(s.subtitle);
    const hay = haystackOf([
      s.title,
      trTitle,
      s.subtitle,
      trSubtitle,
      s.id,
      ...s.keywords,
      "настройки",
      "settings",
      "einstellungen",
      s.tab,
    ]);
    if (!matchesTokens(hay, tokens)) continue;
    settingHits.push({
      kind: "setting",
      path: settingsHomePath(s.id),
      title: trTitle,
      subtitle: trSubtitle,
      settingId: s.id,
    });
    if (settingHits.length >= 12) break;
  }

  const userHits: HomeSearchHit[] = [];
  if (opts.visibleKeys.has("users")) {
    for (const u of opts.users) {
      const hay = haystackOf([u.id, u.name, u.tg_id, u.email, u.comment]);
      if (!matchesTokens(hay, tokens)) continue;
      userHits.push({
        kind: "user",
        path: userHomePath(u),
        title: u.name || adminT("Клиент #{id}", { id: u.id }),
        subtitle: u.tg_id ? `Telegram ${u.tg_id}` : `ID ${u.id}`,
        sectionKey: "users",
      });
      if (userHits.length >= 8) break;
    }
  }

  const serverHits: HomeSearchHit[] = [];
  if (opts.visibleKeys.has("servers")) {
    for (const s of opts.servers) {
      const hay = haystackOf([s.id, s.name, s.host, s.country_code, s.country_flag]);
      if (!matchesTokens(hay, tokens)) continue;
      serverHits.push({
        kind: "server",
        path: "/servers",
        title: s.name || s.host,
        subtitle: s.host,
        sectionKey: "servers",
      });
      if (serverHits.length >= 6) break;
    }
  }

  return [...catalogHits, ...settingHits, ...userHits, ...serverHits];
}
