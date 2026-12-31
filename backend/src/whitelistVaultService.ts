import {
  countSaleWhitelistKeys,
  getWhitelistVaultSettings,
  isWhitelistPurchaseVisible,
  whitelistVaultStats,
} from "./whitelistVaultDb.js";
import { getTelegramAdminIds, getTelegramBotToken } from "./telegram/env.js";

export function telegramConfiguredForWhitelistVault(): boolean {
  return Boolean(getTelegramBotToken() && getTelegramAdminIds().length > 0);
}

export function getWhitelistVaultOverview() {
  const settings = getWhitelistVaultSettings();
  const saleKeys = countSaleWhitelistKeys();
  let purchase_warning: string | null = null;
  if (!settings.enabled) {
    purchase_warning = "Белые списки выключены. Покупка в Telegram-боте и Mini App скрыта.";
  } else if (!settings.purchase.sale_enabled) {
    purchase_warning =
      "Продажа белых списков выключена. Администратор может назначать белые списки вручную, но купить их нельзя.";
  } else if (saleKeys <= 0) {
    purchase_warning = "Нет активных VLESS-ключей белого списка для продажи. Покупка будет скрыта для пользователей.";
  } else if (settings.purchase.price_rub <= 0) {
    purchase_warning = "Укажите цену белых списков, иначе покупка будет скрыта.";
  }
  return {
    stats: whitelistVaultStats(),
    telegram_configured: telegramConfiguredForWhitelistVault(),
    settings,
    purchase_visible: isWhitelistPurchaseVisible(),
    sale_keys_count: saleKeys,
    check_all_running: false,
    disabled_warning: settings.enabled
      ? null
      : "Белые списки выключены. Пользователи не получают подписку с белым списком.",
    purchase_warning,
  };
}
