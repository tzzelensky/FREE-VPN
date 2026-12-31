import { getPanelHappWhitelistLine } from "./panelSettings.js";

/**
 * Доп. строка подписки Happ (белые списки), подключается только при whitelist_happ_enabled у пользователя.
 * Читается из panel_secrets.json или env HAPP_WHITELIST_CRYPT_LINE (без зашитого payload в исходниках).
 */
export function getHappWhitelistSubscriptionLine(): string {
  return getPanelHappWhitelistLine();
}
