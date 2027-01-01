import { getPanelSettings } from "../panelSettings.js";
import { getTelegramBotToken, getTelegramWebAppUrl } from "./env.js";
import { configureMiniAppMenu } from "./api.js";

let applied: { token: string; url: string } | undefined;
let syncing = false;

export async function syncMiniAppMenu() {
  if (syncing || !process.env.FREE_VPN_RUNTIME) return;
  const url = getTelegramWebAppUrl();
  const token = getTelegramBotToken();
  if (!url || !token || getPanelSettings().security.panelDisabled) return;
  if (applied?.token === token && applied.url === url) return;
  syncing = true;
  try {
    await configureMiniAppMenu(url);
    applied = { token, url };
    console.log("[telegram] Mini App menu configured");
  } catch {
    console.warn("[telegram] Mini App menu setup failed, will retry");
  } finally {
    syncing = false;
  }
}
