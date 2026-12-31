import type { PanelSectionKey, PanelSectionMeta } from "./panelSettingsTypes";

export const PANEL_NAV_SECTIONS: PanelSectionMeta[] = [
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

const PATH_TO_KEY: Record<string, PanelSectionKey> = {
  "/servers": "servers",
  "/users": "users",
  "/logs": "logs",
  "/subscription-shop": "subscription_shop",
  "/communications": "communications",
  "/statistics": "statistics",
  "/support-appeals": "support_appeals",
  "/referral-program": "referral_program",
  "/promo-codes": "promo_codes",
  "/config-vault": "config_vault",
  "/openflux": "config_vault",
  "/device-limit": "device_limit",
  "/webapp": "webapp",
  // legacy paths → единый раздел
  "/roulette-game": "webapp",
  "/daily-gift": "webapp",
  "/webapp-banners": "webapp",
};

function normPath(path: string): string {
  return path.replace(/\/$/, "") || path;
}

/** Раздел по пути, включая `/communications/mailings` → communications. */
export function sectionKeyForPath(path: string): PanelSectionKey | undefined {
  const p = normPath(path);
  const exact = PATH_TO_KEY[p];
  if (exact) return exact;
  let best: { key: PanelSectionKey; len: number } | null = null;
  for (const [base, key] of Object.entries(PATH_TO_KEY) as Array<[string, PanelSectionKey]>) {
    if (p === base || p.startsWith(`${base}/`)) {
      if (!best || base.length > best.len) best = { key, len: base.length };
    }
  }
  return best?.key;
}
